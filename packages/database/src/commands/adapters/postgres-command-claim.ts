import type {
  ReceiptClaim,
  ReceiptClaimResult,
  StoredCommandReceipt,
} from '../../../ports/command-store.ts';
import { CommandStoreError } from '../../../ports/command-store-error.ts';
import type { PostgresCommandClient } from '../ports/postgres-command-client.ts';
import { postgresCommandCode, postgresCommandFailure } from './postgres-command-errors.ts';
import type { PostgresCommandTables } from './postgres-command-tables.ts';

type Winner = Omit<StoredCommandReceipt, 'responseJson' | 'completedAt'> & {
  responseJson: string | null;
  completedAt: Date | null;
};

export async function postgresCommandClaim(
  tx: PostgresCommandClient,
  { receipt }: PostgresCommandTables,
  input: ReceiptClaim,
  waitMs: number,
): Promise<ReceiptClaimResult> {
  try {
    // Materialize the prior value before changing it. Separate this statement
    // from the INSERT so even acquiring its relation lock has a bounded wait.
    const [setting] = await tx.$queryRawUnsafe<{ value: string }[]>(
      `WITH prior AS MATERIALIZED (SELECT current_setting('lock_timeout') AS value)
       SELECT value, set_config('lock_timeout', $1, true) FROM prior`,
      `${waitMs}ms`,
    );
    const inserted = await tx.$queryRawUnsafe<{ id: string }[]>(
      `INSERT INTO ${receipt}
      (id,scope,command_name,command_version,key_hash,request_hash,actor_kind,actor_subject,correlation_id,created_at)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
      ON CONFLICT (scope,command_name,key_hash) DO NOTHING
      RETURNING id, set_config('lock_timeout', $11, true)`,
      input.id,
      input.scope,
      input.commandName,
      input.commandVersion,
      input.keyHash,
      input.requestHash,
      input.actorKind,
      input.actorSubject,
      input.correlationId,
      input.createdAt,
      setting.value,
    );
    if (inserted.length === 1) return { kind: 'execute', receiptId: inserted[0].id };
    // ON CONFLICT skipped RETURNING. Use a fresh statement snapshot for the
    // winner and restore the timeout before returning to the business callback.
    const [winner] = await tx.$queryRawUnsafe<Winner[]>(
      `SELECT id, request_hash AS "requestHash", command_version AS "commandVersion",
        response_json AS "responseJson", correlation_id AS "correlationId", completed_at AS "completedAt",
        set_config('lock_timeout', $4, true)
        FROM ${receipt} WHERE scope=$1 AND command_name=$2 AND key_hash=$3`,
      input.scope,
      input.commandName,
      input.keyHash,
      setting.value,
    );
    if (
      !winner || typeof winner.responseJson !== 'string' || !(winner.completedAt instanceof Date)
    ) {
      throw new CommandStoreError({ kind: 'receipt_corrupt', retryable: false });
    }
    return winner.requestHash === input.requestHash &&
        winner.commandVersion === input.commandVersion
      ? {
        kind: 'replay',
        receipt: {
          id: winner.id,
          requestHash: winner.requestHash,
          commandVersion: winner.commandVersion,
          correlationId: winner.correlationId,
          responseJson: winner.responseJson,
          completedAt: winner.completedAt,
        },
      }
      : { kind: 'mismatch' };
  } catch (cause) {
    // No finally-query: a timed-out PostgreSQL transaction is already aborted.
    if (postgresCommandCode(cause) === '55P03') return { kind: 'busy', retryAfterMs: waitMs };
    if (cause instanceof CommandStoreError) throw cause;
    throw postgresCommandFailure(cause, 'claim');
  }
}
