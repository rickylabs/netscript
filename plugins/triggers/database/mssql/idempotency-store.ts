/**
 * Typed Drizzle SQL Server 2022+ trigger idempotency store backed by `[ns_triggers].[trigger_idempotency]`.
 *
 * @module
 */

import { and, eq, sql } from 'drizzle-orm';
import type {
  TriggerIdempotencyClaim,
  TriggerIdempotencyKeyInput,
  TriggerIdempotencyPort,
} from '@netscript/plugin-triggers-core/ports';
import { triggerIdempotency } from './schema.ts';
import type { TriggersMssqlSpaceHandle } from './store.ts';

const DEFAULT_ACTIVE_CLAIM_TTL_MS = 15 * 60_000;

/** Typed Drizzle SQL Server trigger idempotency store implementing {@link TriggerIdempotencyPort}. */
export interface DrizzleMssqlTriggerIdempotency extends TriggerIdempotencyPort {
  /** Resolve and claim an idempotency key, distinguishing completed replays from active claims. */
  resolveKey(
    input: TriggerIdempotencyKeyInput,
  ): Promise<TriggerIdempotencyClaim & Readonly<{ alreadyCompleted?: boolean }>>;
}

/** Options configuring the SQL Server trigger idempotency store. */
export interface DrizzleMssqlTriggerIdempotencyOptions {
  /** Active claim lease TTL in milliseconds (default: 15 minutes). */
  readonly activeClaimTtlMs?: number;
  /** Clock provider for expiry checks. */
  readonly now?: () => Date;
}

function recordsetLength(result: unknown): number {
  if (Array.isArray(result)) return result.length;
  if (result && typeof result === 'object') {
    const rs = Reflect.get(result, 'recordset');
    if (Array.isArray(rs)) return rs.length;
  }
  return 0;
}

async function sha256Hex(text: string): Promise<string> {
  const bytes = new TextEncoder().encode(text);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

function readHeader(
  headers: Readonly<Record<string, string>> | undefined,
  name: string,
): string | undefined {
  if (!headers) return undefined;
  const target = name.toLowerCase();
  for (const [k, v] of Object.entries(headers)) {
    if (k.toLowerCase() === target && v.trim().length > 0) return v.trim();
  }
  return undefined;
}

/** Create a typed Drizzle SQL Server `TriggerIdempotencyPort` over `[ns_triggers].[trigger_idempotency]`. */
export function createDrizzleMssqlTriggerIdempotency(
  space: TriggersMssqlSpaceHandle,
  options: DrizzleMssqlTriggerIdempotencyOptions = {},
): DrizzleMssqlTriggerIdempotency {
  const activeClaimTtlMs = options.activeClaimTtlMs ?? DEFAULT_ACTIVE_CLAIM_TTL_MS;
  const nowFn = options.now ?? (() => new Date());

  return {
    async resolveKey(
      input: TriggerIdempotencyKeyInput,
    ): Promise<TriggerIdempotencyClaim & Readonly<{ alreadyCompleted?: boolean }>> {
      let rawKey: string;
      let source: TriggerIdempotencyClaim['source'];
      const callerKey = input.event.idempotencyKey?.trim();
      const headerKey = readHeader(
        input.requestHeaders ?? input.event.requestHeaders,
        'x-idempotency-key',
      ) ?? readHeader(input.requestHeaders ?? input.event.requestHeaders, 'idempotency-key');

      if (callerKey) {
        rawKey = callerKey;
        source = 'caller';
      } else if (headerKey) {
        rawKey = headerKey;
        source = 'request-header';
      } else {
        rawKey = await sha256Hex(JSON.stringify([input.event.triggerId, input.event.payload]));
        source = 'payload-hash';
      }

      const key = `${input.event.triggerId}:${source}:${rawKey}`;
      const now = nowFn();
      const expiresAt = new Date(now.getTime() + activeClaimTtlMs);

      return await space.execute(async (drizzleDb) => {
        const merged = await drizzleDb.execute(sql`
          MERGE [ns_triggers].[trigger_idempotency] WITH (HOLDLOCK) AS t
          USING (SELECT ${key} AS [key]) AS s
          ON t.[key] = s.[key]
          WHEN MATCHED AND t.[expires_at] <= ${now} THEN
            UPDATE SET [state] = N'claimed', [expires_at] = ${expiresAt}, [updated_at] = ${now}
          WHEN NOT MATCHED THEN
            INSERT ([key], [state], [expires_at], [created_at], [updated_at])
            VALUES (${key}, N'claimed', ${expiresAt}, ${now}, ${now})
          OUTPUT inserted.[key];
        `);
        if (recordsetLength(merged) === 1) {
          return { claimed: true, key, source };
        }
        const existingRows = await drizzleDb
          .select({ state: triggerIdempotency.state, expiresAt: triggerIdempotency.expiresAt })
          .top(1)
          .from(triggerIdempotency)
          .where(eq(triggerIdempotency.key, key));
        const existing = existingRows[0];
        const alreadyCompleted = existing?.state === 'completed' &&
          (!(existing.expiresAt instanceof Date) || existing.expiresAt.getTime() > now.getTime());
        return { claimed: false, key, source, alreadyCompleted };
      });
    },

    async markCompleted(key: string, ttlMs: number): Promise<void> {
      const now = nowFn();
      const expiresAt = new Date(now.getTime() + ttlMs);
      await space.execute(async (drizzleDb) => {
        await drizzleDb
          .update(triggerIdempotency)
          .set({ state: 'completed', expiresAt, updatedAt: now })
          .where(eq(triggerIdempotency.key, key));
      });
    },

    async release(key: string): Promise<void> {
      await space.execute(async (drizzleDb) => {
        await drizzleDb
          .delete(triggerIdempotency)
          .where(and(eq(triggerIdempotency.key, key), eq(triggerIdempotency.state, 'claimed')));
      });
    },
  };
}
