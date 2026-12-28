/**
 * Typed Drizzle SQL Server 2022+ worker idempotency store backed by `[ns_workers].[worker_idempotency]`.
 *
 * @module
 */

import { and, eq, sql } from 'drizzle-orm';
import {
  resolveAppliedTtlMs,
  resolveWorkerIdempotencyKey,
  type WorkerIdempotencyAppliedMetadata,
  type WorkerIdempotencyClaim,
  type WorkerIdempotencyInput,
  type WorkerIdempotencyPort,
  type WorkerIdempotencyQuarantineRecord,
  type WorkerIdempotencyQuarantineResult,
} from '@netscript/plugin-workers-core/runtime';
import {
  clearWorkerPendingCompletion,
  findLiveReceipt,
  inspectWorkerIdempotency,
  isLiveAt,
  parseJson,
  quarantineWorkerDelivery,
  recordsetLength,
  serializeJsonString,
  toMssqlWorkerStorageKey,
} from './idempotency-settlement.ts';
import { workerIdempotency } from './schema.ts';
import type { WorkersMssqlSpaceHandle } from './store.ts';

const DEFAULT_ACTIVE_TTL_MS = 15 * 60_000;
const DEFAULT_APPLIED_TTL_MS = 24 * 60 * 60_000;
const DEFAULT_RECEIPT_TTL_MS = 7 * 24 * 60 * 60_000;
const MAX_EXPIRY_MS = Number.MAX_SAFE_INTEGER;

/** Typed Drizzle SQL Server worker idempotency store implementing {@link WorkerIdempotencyPort}. */
export interface DrizzleMssqlWorkerIdempotency extends WorkerIdempotencyPort {}

/** Options configuring the SQL Server worker idempotency store. */
export interface DrizzleMssqlWorkerIdempotencyOptions {
  /** Active claim lease TTL in milliseconds (default: 15 minutes). */
  readonly activeTtlMs?: number;
  /** Applied deduplication window in milliseconds (default: 24 hours). */
  readonly appliedTtlMs?: number;
  /** Settled-receipt retention in milliseconds (default: 7 days, >= max(active, applied)). */
  readonly receiptTtlMs?: number;
  /** Clock provider for expiry timestamps. */
  readonly now?: () => Date;
}

function expiryMs(name: string, value: number): number {
  const whole = Math.ceil(value);
  if (!Number.isFinite(value) || value < 0 || whole > MAX_EXPIRY_MS) {
    throw new TypeError(
      `${name} must be a finite millisecond value between 0 and ${MAX_EXPIRY_MS}.`,
    );
  }
  return whole;
}

/** Create a typed Drizzle SQL Server `WorkerIdempotencyPort` backed by `[ns_workers].[worker_idempotency]`. */
export function createDrizzleMssqlWorkerIdempotency(
  space: WorkersMssqlSpaceHandle,
  options: DrizzleMssqlWorkerIdempotencyOptions = {},
): DrizzleMssqlWorkerIdempotency {
  const activeTtlMs = expiryMs('activeTtlMs', options.activeTtlMs ?? DEFAULT_ACTIVE_TTL_MS);
  const appliedTtlMs = expiryMs('appliedTtlMs', options.appliedTtlMs ?? DEFAULT_APPLIED_TTL_MS);
  const rawReceiptTtlMs = expiryMs('receiptTtlMs', options.receiptTtlMs ?? 0);
  const receiptTtlMs = Math.max(
    rawReceiptTtlMs > 0 ? rawReceiptTtlMs : DEFAULT_RECEIPT_TTL_MS,
    appliedTtlMs,
    activeTtlMs,
  );
  const nowFn = options.now ?? (() => new Date());
  const recoveryScope = {};

  return {
    recoveryScope,

    async claim(input: WorkerIdempotencyInput): Promise<WorkerIdempotencyClaim> {
      const resolved = await resolveWorkerIdempotencyKey(input);
      const storageKey = await toMssqlWorkerStorageKey(resolved.key);
      const now = nowFn();
      const expiresAt = new Date(now.getTime() + activeTtlMs);
      const token = crypto.randomUUID();
      const deliveryCount = input.deliveryCount ?? 1;
      const metaJson = serializeJsonString({ deliveryCount });
      const allowTakeover = Boolean(input.messageId) &&
        Number.isSafeInteger(input.deliveryCount) &&
        input.deliveryCount! > 1;

      return await space.execute(async (drizzleDb) => {
        if (input.messageId) {
          const receipt = await findLiveReceipt(drizzleDb, resolved.key, input.messageId, now);
          if (receipt) {
            return {
              claimed: false,
              key: resolved.key,
              source: resolved.source,
              alreadyApplied: true,
              receiptSettled: true,
              ...(receipt.messageId ? { appliedMessageId: String(receipt.messageId) } : {}),
              ...(receipt.executionId ? { appliedExecutionId: String(receipt.executionId) } : {}),
            };
          }
        }

        const merged = allowTakeover
          ? await drizzleDb.execute(sql`
            MERGE [ns_workers].[worker_idempotency] WITH (HOLDLOCK) AS t
            USING (SELECT ${storageKey} AS [key]) AS s
            ON t.[key] = s.[key]
            WHEN MATCHED
              AND t.[state] <> N'quarantined'
              AND t.[pending_completion] = 0
              AND (
                t.[expires_at] <= ${now}
                OR (
                  t.[state] = N'claimed'
                  AND t.[message_id] = ${input.messageId!}
                  AND COALESCE(TRY_CAST(JSON_VALUE(t.[applied_metadata], '$.deliveryCount') AS INT), 1) < ${deliveryCount}
                )
              )
            THEN UPDATE SET
              [state] = N'claimed', [owner_token] = ${token}, [concept] = ${input.concept},
              [target_id] = ${input.targetId}, [execution_id] = NULL, [message_id] = ${
            input.messageId ?? null
          },
              [applied_metadata] = ${metaJson}, [pending_completion] = 0, [expires_at] = ${expiresAt}, [updated_at] = ${now}
            WHEN NOT MATCHED THEN
              INSERT ([key], [state], [owner_token], [concept], [target_id], [execution_id], [message_id], [applied_metadata], [pending_completion], [expires_at], [created_at], [updated_at])
              VALUES (${storageKey}, N'claimed', ${token}, ${input.concept}, ${input.targetId}, NULL, ${
            input.messageId ?? null
          }, ${metaJson}, 0, ${expiresAt}, ${now}, ${now})
            OUTPUT inserted.[key];
          `)
          : await drizzleDb.execute(sql`
            MERGE [ns_workers].[worker_idempotency] WITH (HOLDLOCK) AS t
            USING (SELECT ${storageKey} AS [key]) AS s
            ON t.[key] = s.[key]
            WHEN MATCHED
              AND t.[state] <> N'quarantined'
              AND t.[pending_completion] = 0
              AND t.[expires_at] <= ${now}
            THEN UPDATE SET
              [state] = N'claimed', [owner_token] = ${token}, [concept] = ${input.concept},
              [target_id] = ${input.targetId}, [execution_id] = NULL, [message_id] = ${
            input.messageId ?? null
          },
              [applied_metadata] = ${metaJson}, [pending_completion] = 0, [expires_at] = ${expiresAt}, [updated_at] = ${now}
            WHEN NOT MATCHED THEN
              INSERT ([key], [state], [owner_token], [concept], [target_id], [execution_id], [message_id], [applied_metadata], [pending_completion], [expires_at], [created_at], [updated_at])
              VALUES (${storageKey}, N'claimed', ${token}, ${input.concept}, ${input.targetId}, NULL, ${
            input.messageId ?? null
          }, ${metaJson}, 0, ${expiresAt}, ${now}, ${now})
            OUTPUT inserted.[key];
          `);

        if (recordsetLength(merged) === 1) {
          return {
            claimed: true,
            key: resolved.key,
            source: resolved.source,
            alreadyApplied: false,
            token,
          };
        }

        const existingRows = await drizzleDb
          .select()
          .top(1)
          .from(workerIdempotency)
          .where(eq(workerIdempotency.key, storageKey));
        const existing = existingRows[0];
        if (!existing) {
          return {
            claimed: false,
            key: resolved.key,
            source: resolved.source,
            alreadyApplied: false,
          };
        }
        if (existing.state === 'quarantined') {
          return {
            claimed: false,
            key: resolved.key,
            source: resolved.source,
            alreadyApplied: false,
            quarantined: true,
            quarantine: parseJson(existing.quarantineRecord) as WorkerIdempotencyQuarantineRecord,
          };
        }
        if (existing.state === 'applied' && isLiveAt(existing.expiresAt, now)) {
          return {
            claimed: false,
            key: resolved.key,
            source: resolved.source,
            alreadyApplied: true,
            ...(existing.executionId ? { appliedExecutionId: String(existing.executionId) } : {}),
            ...(existing.appliedMetadata
              ? {
                appliedMetadata: parseJson(
                  existing.appliedMetadata,
                ) as WorkerIdempotencyAppliedMetadata,
              }
              : {}),
            ...(existing.messageId ? { appliedMessageId: String(existing.messageId) } : {}),
          };
        }
        if (existing.pendingCompletion) {
          return {
            claimed: false,
            key: resolved.key,
            source: resolved.source,
            alreadyApplied: true,
            pendingCompletionOnly: true,
            ...(existing.executionId ? { appliedExecutionId: String(existing.executionId) } : {}),
            ...(existing.appliedMetadata
              ? {
                appliedMetadata: parseJson(
                  existing.appliedMetadata,
                ) as WorkerIdempotencyAppliedMetadata,
              }
              : {}),
            ...(existing.messageId ? { appliedMessageId: String(existing.messageId) } : {}),
          };
        }
        return {
          claimed: false,
          key: resolved.key,
          source: resolved.source,
          alreadyApplied: false,
        };
      });
    },

    async markApplied(
      key: string,
      ttl: number = appliedTtlMs,
      token?: string,
      metadata?: WorkerIdempotencyAppliedMetadata,
    ): Promise<void> {
      const storageKey = await toMssqlWorkerStorageKey(key);
      const now = nowFn();
      const ttlMs = resolveAppliedTtlMs(expiryMs('markApplied ttlMs', ttl), metadata, now);
      const expiresAt = new Date(now.getTime() + ttlMs);
      const trackPending = Boolean(metadata?.executionId);
      const metaJson = metadata ? serializeJsonString(metadata) : null;

      const applied = await space.execute(async (drizzleDb) => {
        if (token !== undefined) {
          const updated = await drizzleDb
            .update(workerIdempotency)
            .set({
              state: 'applied',
              executionId: metadata?.executionId ?? null,
              appliedMetadata: metaJson,
              pendingCompletion: trackPending,
              expiresAt,
              updatedAt: now,
            })
            .where(
              and(
                eq(workerIdempotency.key, storageKey),
                eq(workerIdempotency.state, 'claimed'),
                eq(workerIdempotency.ownerToken, token),
              ),
            )
            .output();
          return updated.length === 1;
        }
        const updated = await drizzleDb
          .update(workerIdempotency)
          .set({
            state: 'applied',
            executionId: metadata?.executionId ?? null,
            appliedMetadata: metaJson,
            pendingCompletion: trackPending,
            expiresAt,
            updatedAt: now,
          })
          .where(eq(workerIdempotency.key, storageKey))
          .output();
        if (updated.length === 0 && (ttlMs > 0 || trackPending)) {
          await drizzleDb.execute(sql`
            MERGE [ns_workers].[worker_idempotency] WITH (HOLDLOCK) AS t
            USING (SELECT ${storageKey} AS [key]) AS s
            ON t.[key] = s.[key]
            WHEN MATCHED THEN
              UPDATE SET [state] = N'applied', [execution_id] = ${
            metadata?.executionId ?? null
          }, [applied_metadata] = ${metaJson}, [pending_completion] = ${trackPending}, [expires_at] = ${expiresAt}, [updated_at] = ${now}
            WHEN NOT MATCHED THEN
              INSERT ([key], [state], [owner_token], [concept], [target_id], [execution_id], [applied_metadata], [pending_completion], [expires_at], [created_at], [updated_at])
              VALUES (${storageKey}, N'applied', NULL, N'job', N'unknown', ${
            metadata?.executionId ?? null
          }, ${metaJson}, ${trackPending}, ${expiresAt}, ${now}, ${now});
          `);
        }
        return true;
      });
      if (!applied) throw new Error('Worker idempotency claim lost');
    },

    async release(key: string, token?: string): Promise<void> {
      const storageKey = await toMssqlWorkerStorageKey(key);
      await space.execute(async (drizzleDb) => {
        const whereClause = token !== undefined
          ? and(
            eq(workerIdempotency.key, storageKey),
            eq(workerIdempotency.state, 'claimed'),
            eq(workerIdempotency.ownerToken, token),
          )
          : and(eq(workerIdempotency.key, storageKey), eq(workerIdempotency.state, 'claimed'));
        await drizzleDb.delete(workerIdempotency).where(whereClause);
      });
    },

    quarantine(
      record: WorkerIdempotencyQuarantineRecord,
    ): Promise<WorkerIdempotencyQuarantineResult> {
      return quarantineWorkerDelivery(space, record, nowFn());
    },

    async getQuarantined(key: string): Promise<WorkerIdempotencyQuarantineRecord | null> {
      const storageKey = await toMssqlWorkerStorageKey(key);
      const rows = await space.execute(async (drizzleDb) =>
        await drizzleDb
          .select({ quarantineRecord: workerIdempotency.quarantineRecord })
          .top(1)
          .from(workerIdempotency)
          .where(
            and(eq(workerIdempotency.key, storageKey), eq(workerIdempotency.state, 'quarantined')),
          )
      );
      return rows[0]?.quarantineRecord
        ? (parseJson(rows[0].quarantineRecord) as WorkerIdempotencyQuarantineRecord)
        : null;
    },

    inspect(input: WorkerIdempotencyInput): Promise<WorkerIdempotencyClaim | null> {
      return inspectWorkerIdempotency(space, input, nowFn());
    },

    clearPendingCompletion(
      key: string,
      executionId?: string,
      clearOptions?: Readonly<{ recordSettledReceipt?: boolean; settledMessageId?: string }>,
    ): Promise<void> {
      return clearWorkerPendingCompletion(
        space,
        key,
        receiptTtlMs,
        nowFn(),
        executionId,
        clearOptions,
      );
    },
  };
}
