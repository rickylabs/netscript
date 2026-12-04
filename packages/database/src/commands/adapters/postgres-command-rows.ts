import type {
  ReceiptCompletion,
  StoredCommandAudit,
  StoredCommandOutbox,
} from '../../../ports/command-store.ts';
import type { PostgresCommandClient } from '../ports/postgres-command-client.ts';
import { CommandStoreError } from '../../../ports/command-store-error.ts';
import { postgresCommandFailure } from './postgres-command-errors.ts';

export async function completePostgresCommandReceipt(
  tx: PostgresCommandClient,
  input: ReceiptCompletion,
): Promise<void> {
  try {
    const count = await tx.$executeRawUnsafe(
      'UPDATE netscript_command_receipt SET response_json=$2,completed_at=$3 WHERE id=$1 AND response_json IS NULL AND completed_at IS NULL',
      input.receiptId,
      input.responseJson,
      input.completedAt,
    );
    if (count !== 1) throw new CommandStoreError({ kind: 'receipt_corrupt', retryable: false });
  } catch (cause) {
    if (cause instanceof CommandStoreError) throw cause;
    throw postgresCommandFailure(cause, 'complete');
  }
}

export async function appendPostgresCommandAudit(
  tx: PostgresCommandClient,
  records: readonly StoredCommandAudit[],
): Promise<void> {
  if (records.length === 0) return;

  const ids: string[] = [];
  const executionIds: string[] = [];
  const commandNames: string[] = [];
  const commandVersions: number[] = [];
  const actions: string[] = [];
  const subjectTypes: string[] = [];
  const subjectIds: string[] = [];
  const actorKinds: string[] = [];
  const actorSubjects: string[] = [];
  const actorSchemes: (string | null)[] = [];
  const correlationIds: string[] = [];
  const dataJsons: (string | null)[] = [];
  const occurredAts: Date[] = [];

  for (const r of records) {
    ids.push(r.id);
    executionIds.push(r.executionId);
    commandNames.push(r.commandName);
    commandVersions.push(r.commandVersion);
    actions.push(r.action);
    subjectTypes.push(r.subjectType);
    subjectIds.push(r.subjectId);
    actorKinds.push(r.actorKind);
    actorSubjects.push(r.actorSubject);
    actorSchemes.push(r.actorScheme ?? null);
    correlationIds.push(r.correlationId);
    dataJsons.push(r.dataJson ?? null);
    occurredAts.push(r.occurredAt);
  }

  try {
    await tx.$executeRawUnsafe(
      `INSERT INTO netscript_command_audit
      (id,execution_id,command_name,command_version,action,subject_type,subject_id,actor_kind,actor_subject,actor_scheme,correlation_id,data_json,occurred_at)
      SELECT * FROM unnest(
        $1::text[],$2::text[],$3::text[],$4::int4[],$5::text[],$6::text[],$7::text[],$8::text[],$9::text[],$10::text[],$11::text[],$12::text[],$13::timestamptz[]
      )`,
      ids,
      executionIds,
      commandNames,
      commandVersions,
      actions,
      subjectTypes,
      subjectIds,
      actorKinds,
      actorSubjects,
      actorSchemes,
      correlationIds,
      dataJsons,
      occurredAts,
    );
  } catch (cause) {
    throw postgresCommandFailure(cause, 'flush');
  }
}

export async function appendPostgresCommandOutbox(
  tx: PostgresCommandClient,
  records: readonly StoredCommandOutbox[],
): Promise<void> {
  if (records.length === 0) return;

  const ids: string[] = [];
  const executionIds: string[] = [];
  const commandNames: string[] = [];
  const commandVersions: number[] = [];
  const destinations: string[] = [];
  const topics: string[] = [];
  const payloadJsons: string[] = [];
  const dedupeKeys: string[] = [];
  const correlationIds: string[] = [];
  const traceparents: (string | null)[] = [];
  const tracestates: (string | null)[] = [];
  const availableAts: Date[] = [];

  for (const r of records) {
    ids.push(r.id);
    executionIds.push(r.executionId);
    commandNames.push(r.commandName);
    commandVersions.push(r.commandVersion);
    destinations.push(r.destination);
    topics.push(r.topic);
    payloadJsons.push(r.payloadJson);
    dedupeKeys.push(r.dedupeKey);
    correlationIds.push(r.correlationId);
    traceparents.push(r.traceparent ?? null);
    tracestates.push(r.tracestate ?? null);
    availableAts.push(r.availableAt);
  }

  try {
    await tx.$executeRawUnsafe(
      `INSERT INTO netscript_command_outbox
      (id,execution_id,command_name,command_version,destination,topic,payload_json,dedupe_key,correlation_id,traceparent,tracestate,available_at)
      SELECT * FROM unnest(
        $1::text[],$2::text[],$3::text[],$4::int4[],$5::text[],$6::text[],$7::text[],$8::text[],$9::text[],$10::text[],$11::text[],$12::timestamptz[]
      )`,
      ids,
      executionIds,
      commandNames,
      commandVersions,
      destinations,
      topics,
      payloadJsons,
      dedupeKeys,
      correlationIds,
      traceparents,
      tracestates,
      availableAts,
    );
  } catch (cause) {
    throw postgresCommandFailure(cause, 'flush');
  }
}
