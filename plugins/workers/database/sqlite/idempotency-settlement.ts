/**
 * Settlement, quarantine, and inspection helpers for `ns_workers__worker_idempotency` on SQLite/Turso.
 *
 * @module
 */

import { and, eq, gt } from 'drizzle-orm';
import type { SqliteRemoteDatabase } from 'drizzle-orm/sqlite-proxy';
import {
  resolveWorkerIdempotencyKey,
  type WorkerIdempotencyAppliedMetadata,
  type WorkerIdempotencyClaim,
  type WorkerIdempotencyInput,
  type WorkerIdempotencyQuarantineRecord,
  type WorkerIdempotencyQuarantineResult,
} from '@netscript/plugin-workers-core/runtime';
import { workerIdempotency } from './schema.ts';
import type { WorkersSqliteSpaceHandle } from './store.ts';

export const RECEIPT_STATE = 'settled_receipt';

export function serializeJson<T>(value: T): unknown {
  return JSON.parse(JSON.stringify(value));
}

export function parseJson(value: unknown): unknown {
  return typeof value === 'string' ? JSON.parse(value) : value;
}

export function receiptRowKey(key: string, messageId: string): string {
  return `ns:settled-receipt:${JSON.stringify([key, messageId])}`;
}

export function isLiveAt(expiresAt: unknown, now: Date): boolean {
  if (expiresAt instanceof Date) return expiresAt.getTime() > now.getTime();
  if (typeof expiresAt === 'number') return expiresAt > now.getTime();
  return true;
}

export async function findLiveReceipt(
  drizzleDb: SqliteRemoteDatabase,
  key: string,
  messageId: string,
  now: Date,
): Promise<Readonly<{ executionId: string | null; messageId: string | null }> | undefined> {
  const rows = await drizzleDb
    .select({
      executionId: workerIdempotency.executionId,
      messageId: workerIdempotency.messageId,
    })
    .from(workerIdempotency)
    .where(
      and(
        eq(workerIdempotency.key, receiptRowKey(key, messageId)),
        eq(workerIdempotency.state, RECEIPT_STATE),
        gt(workerIdempotency.expiresAt, now),
      ),
    )
    .limit(1);
  const row = rows[0];
  if (!row) return undefined;
  return {
    executionId: row.executionId != null ? String(row.executionId) : null,
    messageId: row.messageId != null ? String(row.messageId) : null,
  };
}

export async function quarantineWorkerDelivery(
  space: WorkersSqliteSpaceHandle,
  record: WorkerIdempotencyQuarantineRecord,
  now: Date,
): Promise<WorkerIdempotencyQuarantineResult> {
  return await space.execute(async (drizzleDb) => {
    if (record.messageId) {
      const receipt = await findLiveReceipt(drizzleDb, record.key, record.messageId, now);
      if (receipt) {
        return {
          status: 'already_applied' as const,
          ...(receipt.executionId ? { appliedExecutionId: String(receipt.executionId) } : {}),
        };
      }
    }
    const existing = await drizzleDb
      .select()
      .from(workerIdempotency)
      .where(eq(workerIdempotency.key, record.key))
      .limit(1);
    const row = existing[0];
    if (
      row && ((row.state === 'applied' && isLiveAt(row.expiresAt, now)) || row.pendingCompletion)
    ) {
      return {
        status: 'already_applied' as const,
        ...(row.executionId ? { appliedExecutionId: String(row.executionId) } : {}),
        ...(row.appliedMetadata
          ? { appliedMetadata: parseJson(row.appliedMetadata) as WorkerIdempotencyAppliedMetadata }
          : {}),
      };
    }
    await drizzleDb
      .insert(workerIdempotency)
      .values({
        key: record.key,
        state: 'quarantined',
        ownerToken: record.token ?? null,
        concept: record.concept,
        targetId: record.targetId,
        executionId: record.executionId ?? null,
        messageId: record.messageId ?? null,
        quarantineRecord: serializeJson(record),
        pendingCompletion: false,
        expiresAt: null,
        createdAt: now,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: workerIdempotency.key,
        set: {
          state: 'quarantined',
          quarantineRecord: serializeJson(record),
          pendingCompletion: false,
          expiresAt: null,
          updatedAt: now,
        },
      });
    return { status: 'quarantined' as const, record };
  });
}

export async function inspectWorkerIdempotency(
  space: WorkersSqliteSpaceHandle,
  input: WorkerIdempotencyInput,
  now: Date,
): Promise<WorkerIdempotencyClaim | null> {
  const resolved = await resolveWorkerIdempotencyKey(input);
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
    const rows = await drizzleDb
      .select()
      .from(workerIdempotency)
      .where(eq(workerIdempotency.key, resolved.key))
      .limit(1);
    const row = rows[0];
    if (!row) return null;
    if (row.state === 'quarantined') {
      return {
        claimed: false,
        key: resolved.key,
        source: resolved.source,
        alreadyApplied: false,
        quarantined: true,
        quarantine: parseJson(row.quarantineRecord) as WorkerIdempotencyQuarantineRecord,
      };
    }
    if (row.state === 'applied' && isLiveAt(row.expiresAt, now)) {
      return {
        claimed: false,
        key: resolved.key,
        source: resolved.source,
        alreadyApplied: true,
        ...(row.executionId ? { appliedExecutionId: String(row.executionId) } : {}),
        ...(row.appliedMetadata
          ? { appliedMetadata: parseJson(row.appliedMetadata) as WorkerIdempotencyAppliedMetadata }
          : {}),
        ...(row.messageId ? { appliedMessageId: String(row.messageId) } : {}),
      };
    }
    if (row.pendingCompletion) {
      return {
        claimed: false,
        key: resolved.key,
        source: resolved.source,
        alreadyApplied: true,
        pendingCompletionOnly: true,
        ...(row.executionId ? { appliedExecutionId: String(row.executionId) } : {}),
        ...(row.appliedMetadata
          ? { appliedMetadata: parseJson(row.appliedMetadata) as WorkerIdempotencyAppliedMetadata }
          : {}),
        ...(row.messageId ? { appliedMessageId: String(row.messageId) } : {}),
      };
    }
    return null;
  });
}

export async function clearWorkerPendingCompletion(
  space: WorkersSqliteSpaceHandle,
  key: string,
  receiptTtlMs: number,
  now: Date,
  executionId?: string,
  clearOptions?: Readonly<{ recordSettledReceipt?: boolean; settledMessageId?: string }>,
): Promise<void> {
  const recording = clearOptions?.recordSettledReceipt === true;
  await space.execute(async (drizzleDb) => {
    const rows = await drizzleDb
      .select()
      .from(workerIdempotency)
      .where(eq(workerIdempotency.key, key))
      .limit(1);
    const row = rows[0];
    const hasPending = Boolean(row?.pendingCompletion);
    const hasLiveApplied = Boolean(row && row.state === 'applied' && isLiveAt(row.expiresAt, now));
    const matchesExecution = row !== undefined &&
      (executionId === undefined || row.executionId === executionId);

    if (hasPending && !matchesExecution) return;

    const marker = (hasPending || (recording && hasLiveApplied)) && matchesExecution
      ? row
      : undefined;
    const ownerMessageId = recording
      ? (marker?.messageId ? String(marker.messageId) : clearOptions?.settledMessageId)
      : undefined;
    const settledExecutionId = marker?.executionId ? String(marker.executionId) : executionId;

    if (hasPending) {
      const whereClause = executionId !== undefined
        ? and(
          eq(workerIdempotency.key, key),
          eq(workerIdempotency.pendingCompletion, true),
          eq(workerIdempotency.executionId, executionId),
        )
        : and(eq(workerIdempotency.key, key), eq(workerIdempotency.pendingCompletion, true));
      await drizzleDb
        .update(workerIdempotency)
        .set({ pendingCompletion: false, updatedAt: now })
        .where(whereClause);
    }

    if (ownerMessageId) {
      const rKey = receiptRowKey(key, ownerMessageId);
      const rExpiresAt = new Date(now.getTime() + receiptTtlMs);
      await drizzleDb
        .insert(workerIdempotency)
        .values({
          key: rKey,
          state: RECEIPT_STATE,
          ownerToken: null,
          concept: row?.concept ? String(row.concept) : 'job',
          targetId: row?.targetId ? String(row.targetId) : 'unknown',
          executionId: settledExecutionId ?? null,
          messageId: ownerMessageId,
          settledMessageId: ownerMessageId,
          pendingCompletion: false,
          expiresAt: rExpiresAt,
          createdAt: now,
          updatedAt: now,
        })
        .onConflictDoUpdate({
          target: workerIdempotency.key,
          set: {
            executionId: settledExecutionId ?? null,
            settledMessageId: ownerMessageId,
            expiresAt: rExpiresAt,
            updatedAt: now,
          },
        });
    }
  });
}
