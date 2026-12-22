/**
 * Atomic MySQL 8 write helpers for saga state, correlation ownership, applied-key
 * deduplication, and `ns_sagas__netscript_command_outbox` intents.
 *
 * @module
 */

import { and, eq } from 'drizzle-orm';
import type { MySql2Database } from 'drizzle-orm/mysql2';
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

function affectedRows(result: unknown): number {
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

function assertMaxLen(name: string, value: string, max: number): void {
  if (value.length > max) {
    throw new RangeError(`MySQL ${name} exceeds maximum length of ${max} characters.`);
  }
}

/** Insert an applied-key marker atomically; returns `false` if already applied. */
export async function markMysqlAppliedKey(
  tx: MySql2Database,
  instanceId: string,
  keyHash: string,
): Promise<boolean> {
  assertMaxLen('instanceId', instanceId, 200);
  assertMaxLen('keyHash', keyHash, 64);
  const res = await tx
    .insert(sagaRuntimeCommandAppliedKey)
    .ignore()
    .values({ instanceId, keyHash });
  return affectedRows(res) === 1;
}

/** Write saga runtime state with optimistic concurrency enforcement on MySQL. */
export async function writeMysqlStateRow(
  tx: MySql2Database,
  envelope: SagaStateEnvelope,
  sagaId: string,
  expectedVersion?: number,
): Promise<void> {
  const now = new Date();
  const payload = serializeJson(envelope);
  if (expectedVersion === undefined) {
    await tx
      .insert(sagaRuntimeState)
      .values({
        instanceId: envelope.metadata.instanceId,
        sagaId,
        version: envelope.metadata.version,
        envelope: payload,
        updatedAt: now,
      })
      .onDuplicateKeyUpdate({
        set: {
          sagaId,
          version: envelope.metadata.version,
          envelope: payload,
          updatedAt: now,
        },
      });
    return;
  }
  if (expectedVersion === 0) {
    assertMaxLen('instanceId', envelope.metadata.instanceId, 200);
    assertMaxLen('sagaId', sagaId, 100);
    const res = await tx
      .insert(sagaRuntimeState)
      .ignore()
      .values({
        instanceId: envelope.metadata.instanceId,
        sagaId,
        version: envelope.metadata.version,
        envelope: payload,
        updatedAt: now,
      });
    if (affectedRows(res) !== 1) {
      throw new Error('Atomic saga version mismatch.');
    }
    return;
  }
  const res = await tx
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
    );
  if (affectedRows(res) !== 1) {
    throw new Error('Atomic saga version mismatch.');
  }
}

/** Claim or verify correlation ownership atomically within the enclosing transaction. */
export async function writeMysqlCorrelationRow(
  tx: MySql2Database,
  entry: SagaCorrelationIndexEntry,
): Promise<void> {
  assertMaxLen('sagaId', entry.sagaId, 100);
  assertMaxLen('correlationKey', entry.correlationKey, 200);
  assertMaxLen('instanceId', entry.instanceId, 200);
  const now = new Date();
  const inserted = await tx
    .insert(sagaRuntimeCorrelation)
    .ignore()
    .values({
      id: crypto.randomUUID(),
      sagaId: entry.sagaId,
      correlationKey: entry.correlationKey,
      instanceId: entry.instanceId,
      updatedAt: now,
    });
  if (affectedRows(inserted) === 1) return;

  const existing = await tx
    .select({ instanceId: sagaRuntimeCorrelation.instanceId })
    .from(sagaRuntimeCorrelation)
    .where(
      and(
        eq(sagaRuntimeCorrelation.sagaId, entry.sagaId),
        eq(sagaRuntimeCorrelation.correlationKey, entry.correlationKey),
      ),
    )
    .limit(1);
  if (existing[0]?.instanceId !== entry.instanceId) {
    throw new Error('Atomic saga correlation ownership conflict.');
  }
  await tx
    .update(sagaRuntimeCorrelation)
    .set({ updatedAt: now })
    .where(
      and(
        eq(sagaRuntimeCorrelation.sagaId, entry.sagaId),
        eq(sagaRuntimeCorrelation.correlationKey, entry.correlationKey),
        eq(sagaRuntimeCorrelation.instanceId, entry.instanceId),
      ),
    );
}

/** Append atomic command outbox records inside the saga transition transaction. */
export async function writeMysqlOutboxCommands(
  tx: MySql2Database,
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
