/**
 * Typed Drizzle PostgreSQL 18 worker idempotency store backed by `ns_workers.worker_idempotency`.
 *
 * @module
 */

import { and, eq, lte, or, sql } from 'drizzle-orm';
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
  quarantineWorkerDelivery,
  serializeJson,
} from './idempotency-settlement.ts';
import { workerIdempotency } from './schema.ts';
import type { WorkersPostgresSpaceHandle } from './store.ts';

export {
  createRealtimeWorkerEnqueueHandler,
  type RealtimeWorkerEnqueueHandler,
  type RealtimeWorkerEnqueueOptions,
  type RealtimeWorkerEnqueueResult,
  type RealtimeWorkerRowEvent,
} from './realtime-handler.ts';

const DEFAULT_ACTIVE_TTL_MS = 15 * 60_000;
const DEFAULT_APPLIED_TTL_MS = 24 * 60 * 60_000;
const DEFAULT_RECEIPT_TTL_MS = 7 * 24 * 60 * 60_000;
const MAX_EXPIRY_MS = Number.MAX_SAFE_INTEGER;

/** Typed Drizzle PostgreSQL 18 worker idempotency store implementing {@link WorkerIdempotencyPort}. */
export interface DrizzlePostgresWorkerIdempotency extends WorkerIdempotencyPort {}

/** Options configuring the PostgreSQL worker idempotency store. */
export interface DrizzlePostgresWorkerIdempotencyOptions {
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

function readDeliveryCount(meta: unknown): number {
  if (meta && typeof meta === 'object' && 'deliveryCount' in meta) {
    const val = (meta as { deliveryCount?: unknown }).deliveryCount;
    if (typeof val === 'number' && Number.isSafeInteger(val) && val > 0) return val;
  }
  return 1;
}

/** Create a typed Drizzle PostgreSQL 18 `WorkerIdempotencyPort` backed by `ns_workers.worker_idempotency`. */
export function createDrizzlePostgresWorkerIdempotency(
  space: WorkersPostgresSpaceHandle,
  options: DrizzlePostgresWorkerIdempotencyOptions = {},
): DrizzlePostgresWorkerIdempotency {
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
      const now = nowFn();
      const expiresAt = new Date(now.getTime() + activeTtlMs);
      const token = crypto.randomUUID();
      const deliveryCount = input.deliveryCount ?? 1;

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

        const existingRows = await drizzleDb
          .select()
          .from(workerIdempotency)
          .where(eq(workerIdempotency.key, resolved.key))
          .limit(1);
        const existing = existingRows[0];

        if (existing) {
          if (existing.state === 'quarantined') {
            return {
              claimed: false,
              key: resolved.key,
              source: resolved.source,
              alreadyApplied: false,
              quarantined: true,
              quarantine: existing.quarantineRecord as WorkerIdempotencyQuarantineRecord,
            };
          }
          const live = isLiveAt(existing.expiresAt, now);
          if (existing.state === 'applied' && live) {
            return {
              claimed: false,
              key: resolved.key,
              source: resolved.source,
              alreadyApplied: true,
              ...(existing.executionId ? { appliedExecutionId: String(existing.executionId) } : {}),
              ...(existing.appliedMetadata
                ? { appliedMetadata: existing.appliedMetadata as WorkerIdempotencyAppliedMetadata }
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
                ? { appliedMetadata: existing.appliedMetadata as WorkerIdempotencyAppliedMetadata }
                : {}),
              ...(existing.messageId ? { appliedMessageId: String(existing.messageId) } : {}),
            };
          }
          const canLeaseTakeover = existing.state === 'claimed' &&
            Boolean(input.messageId) &&
            existing.messageId === input.messageId &&
            Number.isSafeInteger(input.deliveryCount) &&
            input.deliveryCount! > 1 &&
            input.deliveryCount! > readDeliveryCount(existing.appliedMetadata);
          if (existing.state === 'claimed' && live && !canLeaseTakeover) {
            return {
              claimed: false,
              key: resolved.key,
              source: resolved.source,
              alreadyApplied: false,
            };
          }
        }

        const allowTakeover = Boolean(input.messageId) &&
          Number.isSafeInteger(input.deliveryCount) &&
          input.deliveryCount! > 1;
        const takeoverCond = allowTakeover
          ? and(
            eq(workerIdempotency.state, 'claimed'),
            eq(workerIdempotency.messageId, input.messageId!),
            sql`COALESCE((${workerIdempotency.appliedMetadata}->>'deliveryCount')::int, 1) < ${deliveryCount}`,
          )
          : undefined;

        const inserted = await drizzleDb
          .insert(workerIdempotency)
          .values({
            key: resolved.key,
            state: 'claimed',
            ownerToken: token,
            concept: input.concept,
            targetId: input.targetId,
            executionId: null,
            messageId: input.messageId ?? null,
            appliedMetadata: { deliveryCount },
            pendingCompletion: false,
            expiresAt,
            createdAt: now,
            updatedAt: now,
          })
          .onConflictDoUpdate({
            target: workerIdempotency.key,
            set: {
              state: 'claimed',
              ownerToken: token,
              concept: input.concept,
              targetId: input.targetId,
              executionId: null,
              messageId: input.messageId ?? null,
              appliedMetadata: { deliveryCount },
              pendingCompletion: false,
              expiresAt,
              updatedAt: now,
            },
            setWhere: and(
              sql`${workerIdempotency.state} <> 'quarantined'`,
              eq(workerIdempotency.pendingCompletion, false),
              takeoverCond
                ? or(lte(workerIdempotency.expiresAt, now), takeoverCond)
                : lte(workerIdempotency.expiresAt, now),
            ),
          })
          .returning({ key: workerIdempotency.key });

        if (inserted.length === 1) {
          return {
            claimed: true,
            key: resolved.key,
            source: resolved.source,
            alreadyApplied: false,
            token,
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
      const now = nowFn();
      const ttlMs = resolveAppliedTtlMs(expiryMs('markApplied ttlMs', ttl), metadata, now);
      const expiresAt = new Date(now.getTime() + ttlMs);
      const trackPending = Boolean(metadata?.executionId);

      const applied = await space.execute(async (drizzleDb) => {
        if (token !== undefined) {
          let updated: readonly { key: unknown }[];
          try {
            updated = await drizzleDb
              .update(workerIdempotency)
              .set({
                state: 'applied',
                executionId: metadata?.executionId ?? null,
                appliedMetadata: metadata ? serializeJson(metadata) : null,
                pendingCompletion: trackPending,
                expiresAt,
                updatedAt: now,
              })
              .where(
                and(
                  eq(workerIdempotency.key, key),
                  eq(workerIdempotency.state, 'claimed'),
                  eq(workerIdempotency.ownerToken, token),
                ),
              )
              .returning({ key: workerIdempotency.key });
          } catch (error) {
            if (ttlMs > 0 || trackPending) {
              try {
                const existing = await drizzleDb
                  .select({
                    state: workerIdempotency.state,
                    pendingCompletion: workerIdempotency.pendingCompletion,
                    ownerToken: workerIdempotency.ownerToken,
                    executionId: workerIdempotency.executionId,
                  })
                  .from(workerIdempotency)
                  .where(eq(workerIdempotency.key, key))
                  .limit(1);
                const row = existing[0];
                if (
                  row &&
                  (row.state === 'applied' || row.pendingCompletion) &&
                  row.ownerToken === token &&
                  (metadata?.executionId === undefined || row.executionId === metadata.executionId)
                ) {
                  return true;
                }
              } catch {
                // Preserve the original write failure on read fault.
              }
            }
            throw error;
          }
          return updated.length === 1;
        }

        const updated = await drizzleDb
          .update(workerIdempotency)
          .set({
            state: 'applied',
            executionId: metadata?.executionId ?? null,
            appliedMetadata: metadata ? serializeJson(metadata) : null,
            pendingCompletion: trackPending,
            expiresAt,
            updatedAt: now,
          })
          .where(eq(workerIdempotency.key, key))
          .returning({ key: workerIdempotency.key });

        if (updated.length === 0 && (ttlMs > 0 || trackPending)) {
          await drizzleDb
            .insert(workerIdempotency)
            .values({
              key,
              state: 'applied',
              ownerToken: null,
              concept: 'job',
              targetId: 'unknown',
              executionId: metadata?.executionId ?? null,
              appliedMetadata: metadata ? serializeJson(metadata) : null,
              pendingCompletion: trackPending,
              expiresAt,
              createdAt: now,
              updatedAt: now,
            })
            .onConflictDoUpdate({
              target: workerIdempotency.key,
              set: {
                state: 'applied',
                executionId: metadata?.executionId ?? null,
                appliedMetadata: metadata ? serializeJson(metadata) : null,
                pendingCompletion: trackPending,
                expiresAt,
                updatedAt: now,
              },
            });
        }
        return true;
      });
      if (!applied) {
        throw new Error('Worker idempotency claim lost');
      }
    },

    async release(key: string, token?: string): Promise<void> {
      await space.execute(async (drizzleDb) => {
        const whereClause = token !== undefined
          ? and(
            eq(workerIdempotency.key, key),
            eq(workerIdempotency.state, 'claimed'),
            eq(workerIdempotency.ownerToken, token),
          )
          : and(eq(workerIdempotency.key, key), eq(workerIdempotency.state, 'claimed'));
        await drizzleDb.delete(workerIdempotency).where(whereClause);
      });
    },

    quarantine(
      record: WorkerIdempotencyQuarantineRecord,
    ): Promise<WorkerIdempotencyQuarantineResult> {
      return quarantineWorkerDelivery(space, record, nowFn());
    },

    async getQuarantined(key: string): Promise<WorkerIdempotencyQuarantineRecord | null> {
      const rows = await space.execute((drizzleDb) =>
        drizzleDb
          .select({ quarantineRecord: workerIdempotency.quarantineRecord })
          .from(workerIdempotency)
          .where(and(eq(workerIdempotency.key, key), eq(workerIdempotency.state, 'quarantined')))
          .limit(1)
      );
      return rows[0]?.quarantineRecord
        ? (rows[0].quarantineRecord as WorkerIdempotencyQuarantineRecord)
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
