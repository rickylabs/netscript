/**
 * Typed Drizzle SQLite and Turso trigger idempotency store backed by `ns_triggers__trigger_idempotency`.
 *
 * @module
 */

import { and, eq, lte } from 'drizzle-orm';
import {
  DEFAULT_TRIGGER_ACTIVE_CLAIM_TTL_MS,
  type TriggerIdempotencyTerminalStatus,
} from '@netscript/plugin-triggers-core/domain';
import type {
  TriggerIdempotencyClaim,
  TriggerIdempotencyKeyInput,
  TriggerIdempotencyPort,
} from '@netscript/plugin-triggers-core/ports';
import { triggerIdempotency } from './schema.ts';
import type { TriggersSqliteSpaceHandle } from './store.ts';

const DEFAULT_ACTIVE_CLAIM_TTL_MS = DEFAULT_TRIGGER_ACTIVE_CLAIM_TTL_MS;

/** Typed Drizzle SQLite/Turso trigger idempotency store implementing {@link TriggerIdempotencyPort}. */
export interface DrizzleSqliteTriggerIdempotency extends TriggerIdempotencyPort {
  /** Resolve and claim an idempotency key, distinguishing completed replays from active claims. */
  resolveKey(
    input: TriggerIdempotencyKeyInput,
  ): Promise<TriggerIdempotencyClaim & Readonly<{ alreadyCompleted?: boolean }>>;
}

/** Options configuring the SQLite/Turso trigger idempotency store. */
export interface DrizzleSqliteTriggerIdempotencyOptions {
  /** Active claim lease TTL in milliseconds (default: 3 seconds). */
  readonly activeClaimTtlMs?: number;
  /** Clock provider for expiry checks. */
  readonly now?: () => Date;
}

async function sha256Hex(text: string): Promise<string> {
  const bytes = new TextEncoder().encode(text);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

function toTerminalStatus(state: unknown): TriggerIdempotencyTerminalStatus | undefined {
  if (state === 'completed' || state === 'dlq' || state === 'deferred') {
    return state;
  }
  return undefined;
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

/** Create a typed Drizzle SQLite/Turso `TriggerIdempotencyPort` over `ns_triggers__trigger_idempotency`. */
export function createDrizzleSqliteTriggerIdempotency(
  space: TriggersSqliteSpaceHandle,
  options: DrizzleSqliteTriggerIdempotencyOptions = {},
): DrizzleSqliteTriggerIdempotency {
  const activeClaimTtlMs = options.activeClaimTtlMs ?? DEFAULT_ACTIVE_CLAIM_TTL_MS;
  const nowFn = options.now ?? (() => new Date());
  const ownedTokens = new Map<string, string>();

  return {
    activeClaimTtlMs,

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
      const token = crypto.randomUUID();

      const inserted = await space.execute((drizzleDb) =>
        drizzleDb
          .insert(triggerIdempotency)
          .values({
            key,
            state: 'claimed',
            ownerToken: token,
            expiresAt,
            createdAt: now,
            updatedAt: now,
          })
          .onConflictDoUpdate({
            target: triggerIdempotency.key,
            set: {
              state: 'claimed',
              ownerToken: token,
              expiresAt,
              updatedAt: now,
            },
            setWhere: lte(triggerIdempotency.expiresAt, now),
          })
          .returning({ key: triggerIdempotency.key })
      );

      if (inserted.length === 1) {
        ownedTokens.set(key, token);
        return { claimed: true, key, source };
      }

      const existingRows = await space.execute((drizzleDb) =>
        drizzleDb
          .select({ state: triggerIdempotency.state, expiresAt: triggerIdempotency.expiresAt })
          .from(triggerIdempotency)
          .where(eq(triggerIdempotency.key, key))
          .limit(1)
      );
      const existing = existingRows[0];
      const expiresMs = existing?.expiresAt instanceof Date
        ? existing.expiresAt.getTime()
        : Number(existing?.expiresAt ?? 0);
      const terminalStatus = toTerminalStatus(existing?.state);
      const alreadyCompleted = terminalStatus !== undefined && expiresMs > now.getTime();
      return alreadyCompleted
        ? { claimed: false, key, source, alreadyCompleted: true, terminalStatus }
        : { claimed: false, key, source, alreadyCompleted: false };
    },

    async markCompleted(
      key: string,
      ttlMs: number,
      terminalStatus: TriggerIdempotencyTerminalStatus = 'completed',
    ): Promise<void> {
      const token = ownedTokens.get(key);
      ownedTokens.delete(key);
      if (token === undefined) return;
      const now = nowFn();
      const expiresAt = new Date(now.getTime() + ttlMs);
      await space.execute(async (drizzleDb) => {
        await drizzleDb
          .update(triggerIdempotency)
          .set({ state: terminalStatus, ownerToken: null, expiresAt, updatedAt: now })
          .where(and(
            eq(triggerIdempotency.key, key),
            eq(triggerIdempotency.state, 'claimed'),
            eq(triggerIdempotency.ownerToken, token),
          ));
      });
    },

    async release(key: string): Promise<void> {
      const token = ownedTokens.get(key);
      ownedTokens.delete(key);
      if (token === undefined) return;
      await space.execute(async (drizzleDb) => {
        await drizzleDb
          .delete(triggerIdempotency)
          .where(and(
            eq(triggerIdempotency.key, key),
            eq(triggerIdempotency.state, 'claimed'),
            eq(triggerIdempotency.ownerToken, token),
          ));
      });
    },

    async renew(key: string): Promise<boolean> {
      const token = ownedTokens.get(key);
      if (token === undefined) return false;
      const now = nowFn();
      const expiresAt = new Date(now.getTime() + activeClaimTtlMs);
      const updated = await space.execute((drizzleDb) =>
        drizzleDb
          .update(triggerIdempotency)
          .set({ expiresAt, updatedAt: now })
          .where(and(
            eq(triggerIdempotency.key, key),
            eq(triggerIdempotency.state, 'claimed'),
            eq(triggerIdempotency.ownerToken, token),
          ))
          .returning({ key: triggerIdempotency.key })
      );
      if (updated.length !== 1) {
        ownedTokens.delete(key);
        return false;
      }
      return true;
    },
  };
}
