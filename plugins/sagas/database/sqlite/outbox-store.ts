/**
 * Atomic SQLite/Turso write helpers for saga state, correlation ownership,
 * applied-key deduplication, and `ns_sagas__netscript_command_outbox` intents.
 *
 * @module
 */

import { and, eq } from 'drizzle-orm';
import type { SqliteRemoteDatabase } from 'drizzle-orm/sqlite-proxy';
import type { SagaStateEnvelope } from '@netscript/plugin-sagas-core/domain';
import type {
  SagaCorrelationIndexEntry,
  SagaTransitionCommitRequest,
} from '@netscript/plugin-sagas-core/ports';
import { serializeJson } from './codec.ts';
import {
  netscriptCommandOutbox,
  sagaRuntimeCommandAppliedKey,
  sagaRuntimeCorrelation,
  sagaRuntimeState,
} from './schema.ts';

/** Insert an applied-key marker atomically; returns `false` on replay. */
export async function markSqliteAppliedKey(
  tx: SqliteRemoteDatabase,
  instanceId: string,
  keyHash: string,
): Promise<boolean> {
  const now = new Date();
  const marked = await tx
    .insert(sagaRuntimeCommandAppliedKey)
    .values({ instanceId, keyHash, createdAt: now })
    .onConflictDoNothing()
    .returning({ instanceId: sagaRuntimeCommandAppliedKey.instanceId });
  return marked.length === 1;
}

/** Write saga runtime state with optimistic concurrency enforcement on SQLite/Turso. */
export async function writeSqliteStateRow(
  tx: SqliteRemoteDatabase,
  envelope: SagaStateEnvelope,
  sagaId: string,
  expectedVersion?: number,
): Promise<void> {
  const now = new Date();
  const payload = serializeJson(envelope);
  let rows: { instanceId: unknown }[];
  if (expectedVersion === undefined) {
    rows = await tx
      .insert(sagaRuntimeState)
      .values({
        instanceId: envelope.metadata.instanceId,
        sagaId,
        version: envelope.metadata.version,
        envelope: payload,
        createdAt: now,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: sagaRuntimeState.instanceId,
        set: {
          sagaId,
          version: envelope.metadata.version,
          envelope: payload,
          updatedAt: now,
        },
      })
      .returning({ instanceId: sagaRuntimeState.instanceId });
  } else if (expectedVersion === 0) {
    rows = await tx
      .insert(sagaRuntimeState)
      .values({
        instanceId: envelope.metadata.instanceId,
        sagaId,
        version: envelope.metadata.version,
        envelope: payload,
        createdAt: now,
        updatedAt: now,
      })
      .onConflictDoNothing()
      .returning({ instanceId: sagaRuntimeState.instanceId });
  } else {
    rows = await tx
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
      .returning({ instanceId: sagaRuntimeState.instanceId });
  }
  if (rows.length !== 1) {
    throw new Error('Atomic saga version mismatch.');
  }
}

/** Claim or verify correlation ownership atomically within the enclosing transaction. */
export async function writeSqliteCorrelationRow(
  tx: SqliteRemoteDatabase,
  entry: SagaCorrelationIndexEntry,
): Promise<void> {
  const now = new Date();
  const rows = await tx
    .insert(sagaRuntimeCorrelation)
    .values({
      id: crypto.randomUUID(),
      sagaId: entry.sagaId,
      correlationKey: entry.correlationKey,
      instanceId: entry.instanceId,
      createdAt: now,
      updatedAt: now,
    })
    .onConflictDoUpdate({
      target: [sagaRuntimeCorrelation.sagaId, sagaRuntimeCorrelation.correlationKey],
      set: { updatedAt: now },
      setWhere: eq(sagaRuntimeCorrelation.instanceId, entry.instanceId),
    })
    .returning({ instanceId: sagaRuntimeCorrelation.instanceId });
  if (rows.length !== 1) {
    throw new Error('Atomic saga correlation ownership conflict.');
  }
}

/** Append atomic command outbox records inside the saga transition transaction. */
export async function writeSqliteOutboxCommands(
  tx: SqliteRemoteDatabase,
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
