/**
 * Atomic SQL Server 2022+ write helpers for saga state, correlation ownership,
 * applied-key deduplication, and `[ns_sagas].[netscript_command_outbox]` intents.
 *
 * @module
 */

import { and, eq, sql } from 'drizzle-orm';
import type { NodeMsSqlDatabase } from 'drizzle-orm/node-mssql';
import type { SagaStateEnvelope } from '@netscript/plugin-sagas-core/domain';
import type {
  SagaCorrelationIndexEntry,
  SagaTransitionCommitRequest,
} from '@netscript/plugin-sagas-core/ports';
import { serializeJsonString } from './codec.ts';
import { netscriptCommandOutbox, sagaRuntimeState } from './schema.ts';

function recordsetCount(result: unknown): number {
  if (Array.isArray(result)) return result.length;
  if (result && typeof result === 'object') {
    const rs = Reflect.get(result, 'recordset');
    if (Array.isArray(rs)) return rs.length;
  }
  return 0;
}

/** Insert an applied-key marker atomically via `MERGE ... WITH (HOLDLOCK)`; returns `false` on replay. */
export async function markMssqlAppliedKey(
  tx: NodeMsSqlDatabase,
  instanceId: string,
  keyHash: string,
): Promise<boolean> {
  const res = await tx.execute(sql`
    MERGE [ns_sagas].[saga_runtime_command_applied_key] WITH (HOLDLOCK) AS t
    USING (SELECT ${instanceId} AS [instance_id], ${keyHash} AS [key_hash]) AS s
    ON t.[instance_id] = s.[instance_id] AND t.[key_hash] = s.[key_hash]
    WHEN NOT MATCHED THEN
      INSERT ([instance_id], [key_hash]) VALUES (s.[instance_id], s.[key_hash])
    OUTPUT inserted.[instance_id];
  `);
  return recordsetCount(res) === 1;
}

/** Write saga runtime state with optimistic concurrency enforcement on SQL Server. */
export async function writeMssqlStateRow(
  tx: NodeMsSqlDatabase,
  envelope: SagaStateEnvelope,
  sagaId: string,
  expectedVersion?: number,
): Promise<void> {
  const now = new Date();
  const payload = serializeJsonString(envelope);
  if (expectedVersion === undefined) {
    await tx.execute(sql`
      MERGE [ns_sagas].[saga_runtime_state] WITH (HOLDLOCK) AS t
      USING (SELECT ${envelope.metadata.instanceId} AS [instance_id]) AS s
      ON t.[instance_id] = s.[instance_id]
      WHEN MATCHED THEN
        UPDATE SET [saga_id] = ${sagaId}, [version] = ${envelope.metadata.version}, [envelope] = ${payload}, [updated_at] = ${now}
      WHEN NOT MATCHED THEN
        INSERT ([instance_id], [saga_id], [version], [envelope], [created_at], [updated_at])
        VALUES (${envelope.metadata.instanceId}, ${sagaId}, ${envelope.metadata.version}, ${payload}, ${now}, ${now});
    `);
    return;
  }
  if (expectedVersion === 0) {
    const res = await tx.execute(sql`
      MERGE [ns_sagas].[saga_runtime_state] WITH (HOLDLOCK) AS t
      USING (SELECT ${envelope.metadata.instanceId} AS [instance_id]) AS s
      ON t.[instance_id] = s.[instance_id]
      WHEN NOT MATCHED THEN
        INSERT ([instance_id], [saga_id], [version], [envelope], [created_at], [updated_at])
        VALUES (${envelope.metadata.instanceId}, ${sagaId}, ${envelope.metadata.version}, ${payload}, ${now}, ${now})
      OUTPUT inserted.[instance_id];
    `);
    if (recordsetCount(res) !== 1) {
      throw new Error('Atomic saga version mismatch.');
    }
    return;
  }
  const rows = await tx
    .update(sagaRuntimeState)
    .set({
      version: envelope.metadata.version,
      envelope: payload,
      updatedAt: now,
    })
    .where(
      and(
        eq(sagaRuntimeState.instanceId, envelope.metadata.instanceId),
        eq(sagaRuntimeState.sagaId, sagaId),
        eq(sagaRuntimeState.version, expectedVersion),
      ),
    )
    .output();
  if (rows.length !== 1) {
    throw new Error('Atomic saga version mismatch.');
  }
}

/** Claim or verify correlation ownership atomically via `MERGE ... WITH (HOLDLOCK)`. */
export async function writeMssqlCorrelationRow(
  tx: NodeMsSqlDatabase,
  entry: SagaCorrelationIndexEntry,
): Promise<void> {
  const now = new Date();
  const id = crypto.randomUUID();
  const res = await tx.execute(sql`
    MERGE [ns_sagas].[saga_runtime_correlation] WITH (HOLDLOCK) AS t
    USING (SELECT ${entry.sagaId} AS [saga_id], ${entry.correlationKey} AS [correlation_key]) AS s
    ON t.[saga_id] = s.[saga_id] AND t.[correlation_key] = s.[correlation_key]
    WHEN MATCHED AND t.[instance_id] = ${entry.instanceId} THEN
      UPDATE SET [updated_at] = ${now}
    WHEN NOT MATCHED THEN
      INSERT ([id], [saga_id], [correlation_key], [instance_id], [created_at], [updated_at])
      VALUES (${id}, ${entry.sagaId}, ${entry.correlationKey}, ${entry.instanceId}, ${now}, ${now})
    OUTPUT inserted.[instance_id];
  `);
  if (recordsetCount(res) !== 1) {
    throw new Error('Atomic saga correlation ownership conflict.');
  }
}

/** Append atomic command outbox records inside the saga transition transaction. */
export async function writeMssqlOutboxCommands(
  tx: NodeMsSqlDatabase,
  commands: NonNullable<SagaTransitionCommitRequest['commands']>,
): Promise<void> {
  if (commands.length === 0) return;
  await tx.insert(netscriptCommandOutbox).values(
    commands.map((cmd) => ({
      id: cmd.id,
      executionId: cmd.executionId,
      commandName: cmd.commandName,
      commandVersion: cmd.commandVersion,
      destination: cmd.destination,
      topic: cmd.topic,
      payloadJson: cmd.payloadJson,
      dedupeKey: cmd.dedupeKey,
      correlationId: cmd.correlationId,
      traceparent: cmd.traceparent ?? null,
      tracestate: cmd.tracestate ?? null,
      availableAt: cmd.availableAt,
    })),
  );
}
