import type {
  ReceiptCompletion,
  StoredCommandAudit,
  StoredCommandOutbox,
} from '../../../ports/command-store.ts';
import type { PostgresCommandClient } from '../ports/postgres-command-client.ts';
import { CommandStoreError } from '../../../ports/command-store-error.ts';
import { postgresCommandFailure } from './postgres-command-errors.ts';
import type { PostgresCommandTables } from './postgres-command-tables.ts';

const completeSql = (receipt: string) =>
  `UPDATE ${receipt} SET response_json=$2,completed_at=$3
  WHERE id=$1 AND response_json IS NULL AND completed_at IS NULL`;

export async function completePostgresCommandReceipt(
  tx: PostgresCommandClient,
  tables: PostgresCommandTables,
  input: ReceiptCompletion,
  records?: Readonly<{
    audit: readonly StoredCommandAudit[];
    outbox: readonly StoredCommandOutbox[];
  }>,
): Promise<number> {
  const values: unknown[] = [input.receiptId, input.responseJson, input.completedAt];
  // Compare the result to the batches bound to this statement, even if the
  // caller reuses its arrays while PostgreSQL processes the request.
  const audits = records?.audit.length ?? 0;
  const messages = records?.outbox.length ?? 0;
  const combined = audits || messages;
  try {
    if (!records || !combined) {
      const count = await tx.$executeRawUnsafe(completeSql(tables.receipt), ...values);
      if (count !== 1) throw new CommandStoreError({ kind: 'receipt_corrupt', retryable: false });
      return 0;
    }
    // Gate both inserts on the owned, incomplete receipt. Do not touch an empty
    // destination (including its statement triggers or table locks).
    const writes = [`completed AS (${completeSql(tables.receipt)} RETURNING id)`];
    const guard = 'WHERE EXISTS (SELECT FROM completed) RETURNING 1';
    if (audits) {
      writes.push(`audit AS (${auditInsert(tables.audit, records.audit, values)} ${guard})`);
    }
    if (messages) {
      writes.push(`outbox AS (${outboxInsert(tables.outbox, records.outbox, values)} ${guard})`);
    }
    const result = await tx.$queryRawUnsafe<{ audits: number; messages: number }[]>(
      `WITH ${writes.join(', ')}
       SELECT ${audits ? '(SELECT count(*)::int FROM audit)' : '0'} AS audits,
              ${messages ? '(SELECT count(*)::int FROM outbox)' : '0'} AS messages
       FROM completed`,
      ...values,
    );
    if (result.length !== 1) {
      throw new CommandStoreError({ kind: 'receipt_corrupt', retryable: false });
    }
    if (result[0].audits !== audits || result[0].messages !== messages) {
      throw new CommandStoreError({ kind: 'store_failure', phase: 'flush', retryable: false });
    }
    return result[0].messages;
  } catch (cause) {
    if (cause instanceof CommandStoreError) throw cause;
    throw postgresCommandFailure(cause, combined ? 'flush' : 'complete');
  }
}

// Only the checked table name, parameter numbers and fixed SQL types enter the query text. Keep the
// same bound arrays for standalone appends and combined completions.
function column(values: unknown[], data: readonly unknown[], type = 'text'): string {
  return `$${values.push(data)}::${type}[]`;
}

export async function appendPostgresCommandAudit(
  tx: PostgresCommandClient,
  tables: PostgresCommandTables,
  records: readonly StoredCommandAudit[],
): Promise<void> {
  await appendRows(tx, tables.audit, records, auditInsert);
}

async function appendRows<Row>(
  tx: PostgresCommandClient,
  table: string,
  records: readonly Row[],
  statement: (table: string, records: readonly Row[], values: unknown[]) => string,
): Promise<number> {
  const expected = records.length;
  if (expected === 0) return 0;

  const values: unknown[] = [];
  let inserted: number;
  try {
    inserted = await tx.$executeRawUnsafe(statement(table, records, values), ...values);
  } catch (cause) {
    throw postgresCommandFailure(cause, 'flush');
  }
  // A BEFORE INSERT trigger can silently suppress a subset of either batch.
  if (inserted !== expected) {
    throw new CommandStoreError({ kind: 'store_failure', phase: 'flush', retryable: false });
  }
  return inserted;
}

function auditInsert(
  table: string,
  records: readonly StoredCommandAudit[],
  values: unknown[],
): string {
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

  const columns = [
    column(values, ids),
    column(values, executionIds),
    column(values, commandNames),
    column(values, commandVersions, 'int4'),
    column(values, actions),
    column(values, subjectTypes),
    column(values, subjectIds),
    column(values, actorKinds),
    column(values, actorSubjects),
    column(values, actorSchemes),
    column(values, correlationIds),
    column(values, dataJsons),
    column(values, occurredAts, 'timestamptz'),
  ];
  return `INSERT INTO ${table}
      (id,execution_id,command_name,command_version,action,subject_type,subject_id,actor_kind,actor_subject,actor_scheme,correlation_id,data_json,occurred_at)
      SELECT * FROM unnest(${columns.join(',')})`;
}

export function appendPostgresCommandOutbox(
  tx: PostgresCommandClient,
  tables: PostgresCommandTables,
  records: readonly StoredCommandOutbox[],
): Promise<number> {
  return appendRows(tx, tables.outbox, records, outboxInsert);
}

function outboxInsert(
  table: string,
  records: readonly StoredCommandOutbox[],
  values: unknown[],
): string {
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

  const columns = [
    column(values, ids),
    column(values, executionIds),
    column(values, commandNames),
    column(values, commandVersions, 'int4'),
    column(values, destinations),
    column(values, topics),
    column(values, payloadJsons),
    column(values, dedupeKeys),
    column(values, correlationIds),
    column(values, traceparents),
    column(values, tracestates),
    column(values, availableAts, 'timestamptz'),
  ];
  return `INSERT INTO ${table}
      (id,execution_id,command_name,command_version,destination,topic,payload_json,dedupe_key,correlation_id,traceparent,tracestate,available_at)
      SELECT * FROM unnest(${columns.join(',')})`;
}
