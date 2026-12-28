/**
 * Settlement, quarantine, and inspection helpers for `[ns_workers].[worker_idempotency]` on SQL Server 2022+.
 *
 * @module
 */

import { and, eq, gt, sql } from 'drizzle-orm';
import type { NodeMsSqlDatabase } from 'drizzle-orm/node-mssql';
import {
  resolveWorkerIdempotencyKey,
  type WorkerIdempotencyAppliedMetadata,
  type WorkerIdempotencyClaim,
  type WorkerIdempotencyInput,
  type WorkerIdempotencyQuarantineRecord,
  type WorkerIdempotencyQuarantineResult,
} from '@netscript/plugin-workers-core/runtime';
import { workerIdempotency } from './schema.ts';
import type { WorkersMssqlSpaceHandle } from './store.ts';

export const RECEIPT_STATE = 'settled_receipt';
const MSSQL_MAX_KEY_LEN = 450;
const HASH_KEY_PREFIX = 'ns:key-sha256:';

async function sha256Hex(text: string): Promise<string> {
  const bytes = new TextEncoder().encode(text);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

export async function toMssqlWorkerStorageKey(logicalKey: string): Promise<string> {
  if (logicalKey.length <= MSSQL_MAX_KEY_LEN && !logicalKey.startsWith(HASH_KEY_PREFIX)) {
    return logicalKey;
  }
  return `${HASH_KEY_PREFIX}${await sha256Hex(logicalKey)}`;
}

export function serializeJsonString<T>(value: T): string {
  return JSON.stringify(value);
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

export function recordsetLength(result: unknown): number {
  if (Array.isArray(result)) return result.length;
  if (result && typeof result === 'object') {
    const rs = Reflect.get(result, 'recordset');
    if (Array.isArray(rs)) return rs.length;
  }
  return 0;
}

export async function findLiveReceipt(
  drizzleDb: NodeMsSqlDatabase,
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
    .top(1)
    .from(workerIdempotency)
    .where(
      and(
        eq(workerIdempotency.key, rKey),
        eq(workerIdempotency.state, RECEIPT_STATE),
        gt(workerIdempotency.expiresAt, now),
      ),
    );
  const row = rows[0];
  if (!row) return undefined;
  return {
    executionId: row.executionId != null ? String(row.executionId) : null,
    messageId: row.messageId != null ? String(row.messageId) : null,
  };
}

export async function quarantineWorkerDelivery(
  space: WorkersMssqlSpaceHandle,
  record: WorkerIdempotencyQuarantineRecord,
  now: Date,
): Promise<WorkerIdempotencyQuarantineResult> {
  const storageKey = await toMssqlWorkerStorageKey(record.key);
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
      .top(1)
      .from(workerIdempotency)
      .where(eq(workerIdempotency.key, storageKey));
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
    const qJson = serializeJsonString(record);
    await drizzleDb.execute(sql`
      MERGE [ns_workers].[worker_idempotency] WITH (HOLDLOCK) AS t
      USING (SELECT ${storageKey} AS [key]) AS s
      ON t.[key] = s.[key]
      WHEN MATCHED THEN
        UPDATE SET [state] = N'quarantined', [quarantine_record] = ${qJson}, [pending_completion] = 0, [expires_at] = NULL, [updated_at] = ${now}
      WHEN NOT MATCHED THEN
        INSERT ([key], [state], [owner_token], [concept], [target_id], [execution_id], [message_id], [quarantine_record], [pending_completion], [expires_at], [created_at], [updated_at])
        VALUES (${storageKey}, N'quarantined', ${
      record.token ?? null
    }, ${record.concept}, ${record.targetId}, ${record.executionId ?? null}, ${
      record.messageId ?? null
    }, ${qJson}, 0, NULL, ${now}, ${now});
    `);
    return { status: 'quarantined' as const, record };
  });
}

export async function inspectWorkerIdempotency(
  space: WorkersMssqlSpaceHandle,
  input: WorkerIdempotencyInput,
  now: Date,
): Promise<WorkerIdempotencyClaim | null> {
  const resolved = await resolveWorkerIdempotencyKey(input);
  const storageKey = await toMssqlWorkerStorageKey(resolved.key);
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
      .top(1)
      .from(workerIdempotency)
      .where(eq(workerIdempotency.key, storageKey));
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
  space: WorkersMssqlSpaceHandle,
  key: string,
  receiptTtlMs: number,
  now: Date,
  executionId?: string,
  clearOptions?: Readonly<{ recordSettledReceipt?: boolean; settledMessageId?: string }>,
): Promise<void> {
  const recording = clearOptions?.recordSettledReceipt === true;
  const storageKey = await toMssqlWorkerStorageKey(key);
  await space.execute(async (drizzleDb) => {
    const rows = await drizzleDb
      .select()
      .top(1)
      .from(workerIdempotency)
      .where(eq(workerIdempotency.key, storageKey));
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
      const concept = row?.concept ? String(row.concept) : 'job';
      const targetId = row?.targetId ? String(row.targetId) : 'unknown';
      await drizzleDb.execute(sql`
        MERGE [ns_workers].[worker_idempotency] WITH (HOLDLOCK) AS t
        USING (SELECT ${rKey} AS [key]) AS s
        ON t.[key] = s.[key]
        WHEN MATCHED THEN
          UPDATE SET [execution_id] = ${
        settledExecutionId ?? null
      }, [settled_message_id] = ${ownerMessageId}, [expires_at] = ${rExpiresAt}, [updated_at] = ${now}
        WHEN NOT MATCHED THEN
          INSERT ([key], [state], [owner_token], [concept], [target_id], [execution_id], [message_id], [settled_message_id], [pending_completion], [expires_at], [created_at], [updated_at])
          VALUES (${rKey}, ${RECEIPT_STATE}, NULL, ${concept}, ${targetId}, ${
        settledExecutionId ?? null
      }, ${ownerMessageId}, ${ownerMessageId}, 0, ${rExpiresAt}, ${now}, ${now});
      `);
    }
  });
}
