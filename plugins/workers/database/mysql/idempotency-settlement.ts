/**
 * Settlement, quarantine, and inspection helpers for `ns_workers__worker_idempotency` on MySQL 8.
 *
 * @module
 */

import { and, eq, gt } from 'drizzle-orm';
import type { MySql2Database } from 'drizzle-orm/mysql2';
import {
  resolveWorkerIdempotencyKey,
  type WorkerIdempotencyAppliedMetadata,
  type WorkerIdempotencyClaim,
  type WorkerIdempotencyInput,
  type WorkerIdempotencyQuarantineRecord,
  type WorkerIdempotencyQuarantineResult,
} from '@netscript/plugin-workers-core/runtime';
import { workerIdempotency } from './schema.ts';
import type { WorkersMysqlSpaceHandle } from './store.ts';

export const RECEIPT_STATE = 'settled_receipt';
const MYSQL_MAX_KEY_LEN = 255;
const HASH_KEY_PREFIX = 'ns:key-sha256:';

async function sha256Hex(text: string): Promise<string> {
  const bytes = new TextEncoder().encode(text);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

export async function toMysqlWorkerStorageKey(logicalKey: string): Promise<string> {
  if (logicalKey.length <= MYSQL_MAX_KEY_LEN && !logicalKey.startsWith(HASH_KEY_PREFIX)) {
    return logicalKey;
  }
  return `${HASH_KEY_PREFIX}${await sha256Hex(logicalKey)}`;
}

export function serializeJson<T>(value: T): unknown {
  return JSON.parse(JSON.stringify(value));
}

export function parseJson(value: unknown): unknown {
  return typeof value === 'string' ? JSON.parse(value) : value;
}

export async function receiptRowKey(key: string, messageId: string): Promise<string> {
  return `ns:settled-receipt:${await sha256Hex(JSON.stringify([key, messageId]))}`;
}

export function isLiveAt(expiresAt: unknown, now: Date): boolean {
  if (!(expiresAt instanceof Date)) return true;
  return expiresAt.getTime() > now.getTime();
}

export function readMysqlAffectedRows(result: unknown): number {
  if (Array.isArray(result) && result.length > 0 && result[0] && typeof result[0] === 'object') {
    const first = result[0] as { affectedRows?: unknown };
    if (typeof first.affectedRows === 'number') return first.affectedRows;
  }
  if (result && typeof result === 'object' && 'affectedRows' in result) {
    const val = (result as { affectedRows?: unknown }).affectedRows;
    if (typeof val === 'number') return val;
  }
  return 0;
}

export async function findLiveReceipt(
  drizzleDb: MySql2Database,
  key: string,
  messageId: string,
  now: Date,
): Promise<Readonly<{ executionId: string | null; messageId: string | null }> | undefined> {
  const rKey = await receiptRowKey(key, messageId);
  const rows = await drizzleDb
    .select({
      executionId: workerIdempotency.executionId,
      messageId: workerIdempotency.messageId,
    })
    .from(workerIdempotency)
    .where(
      and(
        eq(workerIdempotency.key, rKey),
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
  space: WorkersMysqlSpaceHandle,
  record: WorkerIdempotencyQuarantineRecord,
  now: Date,
): Promise<WorkerIdempotencyQuarantineResult> {
  const storageKey = await toMysqlWorkerStorageKey(record.key);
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
      .where(eq(workerIdempotency.key, storageKey))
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
        key: storageKey,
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
      .onDuplicateKeyUpdate({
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
  space: WorkersMysqlSpaceHandle,
  input: WorkerIdempotencyInput,
  now: Date,
): Promise<WorkerIdempotencyClaim | null> {
  const resolved = await resolveWorkerIdempotencyKey(input);
  const storageKey = await toMysqlWorkerStorageKey(resolved.key);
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
      .where(eq(workerIdempotency.key, storageKey))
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
  space: WorkersMysqlSpaceHandle,
  key: string,
  receiptTtlMs: number,
  now: Date,
  executionId?: string,
  clearOptions?: Readonly<{ recordSettledReceipt?: boolean; settledMessageId?: string }>,
): Promise<void> {
  const recording = clearOptions?.recordSettledReceipt === true;
  const storageKey = await toMysqlWorkerStorageKey(key);
  await space.execute(async (drizzleDb) => {
    const rows = await drizzleDb
      .select()
      .from(workerIdempotency)
      .where(eq(workerIdempotency.key, storageKey))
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
          eq(workerIdempotency.key, storageKey),
          eq(workerIdempotency.pendingCompletion, true),
          eq(workerIdempotency.executionId, executionId),
        )
        : and(eq(workerIdempotency.key, storageKey), eq(workerIdempotency.pendingCompletion, true));
      await drizzleDb
        .update(workerIdempotency)
        .set({ pendingCompletion: false, updatedAt: now })
        .where(whereClause);
    }

    if (ownerMessageId) {
      const rKey = await receiptRowKey(key, ownerMessageId);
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
        .onDuplicateKeyUpdate({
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
