import {
  type CommandOutboxRecoveryStore,
  CommandRecoveryConfigurationError,
} from '../../../ports/command-outbox-recovery.ts';
import { identity, instant } from './postgres-relay-values.ts';
import {
  type PostgresCommandRecoveryOptions,
  postgresRelayRecovery,
} from './postgres-relay-recovery.ts';
import {
  COMMAND_RETENTION_DEFAULT_DAYS,
  COMMAND_RETENTION_MAX_PAGE_SIZE,
  type CommandOutboxRetentionStore,
} from '../../../ports/command-outbox-retention.ts';
import {
  type ClaimedCommandOutboxRow,
  COMMAND_RELAY_FAILURE_CLASSES,
  type CommandOutboxRelayStore,
} from '../../../ports/command-outbox-relay.ts';
import type { TransactionClientPort } from '../../../ports/transaction-client.ts';
import type { PostgresCommandClient } from '../ports/postgres-command-client.ts';
import type { PostgresCommandStoreOptions } from './create-postgres-command-store.ts';
import { postgresCommandTables } from './postgres-command-tables.ts';
import { postgresRelayStatements } from './postgres-relay-statements.ts';

type RawClaim = Omit<ClaimedCommandOutboxRow, 'traceparent' | 'tracestate'> & {
  traceparent: string | null;
  tracestate: string | null;
};
/** Opt into store-time leases, terminal notification recovery and batched settlement. */
export function createPostgresCommandOutboxRelayStore<TTx extends PostgresCommandClient>(
  root: TransactionClientPort<TTx>,
  options: PostgresCommandRecoveryOptions,
): CommandOutboxRecoveryStore;
/**
 * Bind raw outbox leasing to the consumer's reviewed PostgreSQL migration and true callback.
 *
 * One atomic SKIP LOCKED statement claims due rows. Every settlement compares row id,
 * token, expiry and unpublished/nonterminal state. Normalized acceptance and publication
 * share one write. Construction does no IO or DDL; the consumer owns driver permissions,
 * migration and root lifecycle. In-flight cancellation relies on the explicit finite timeout.
 *
 * @example
 * ```ts
 * import { createPostgresCommandOutboxRelayStore, type PostgresCommandClient } from '@netscript/database/commands/postgres';
 * import type { TransactionClientPort } from '@netscript/database/commands';
 * declare const client: TransactionClientPort<PostgresCommandClient>;
 * const store = createPostgresCommandOutboxRelayStore(client, { transactionTimeoutMs: 5000 });
 * await store.claim({ limit: 8, leaseMs: 10000, now: new Date(), claimToken: crypto.randomUUID() });
 * ```
 */
export function createPostgresCommandOutboxRelayStore<TTx extends PostgresCommandClient>(
  root: TransactionClientPort<TTx>,
  options: PostgresCommandStoreOptions & { recovery?: false },
): CommandOutboxRelayStore & CommandOutboxRetentionStore;
export function createPostgresCommandOutboxRelayStore<TTx extends PostgresCommandClient>(
  root: TransactionClientPort<TTx>,
  options: PostgresCommandStoreOptions & { recovery?: false } | PostgresCommandRecoveryOptions,
): (CommandOutboxRelayStore & CommandOutboxRetentionStore) | CommandOutboxRecoveryStore {
  if (
    typeof root?.$transaction !== 'function' ||
    (options.recovery !== undefined && typeof options.recovery !== 'boolean')
  ) {
    throw new TypeError('Invalid command relay transaction boundary');
  }
  const timeout = options.transactionTimeoutMs;
  const BoundaryError = options.recovery ? CommandRecoveryConfigurationError : TypeError;
  if (!Number.isSafeInteger(timeout) || timeout < 1 || timeout > 60000) {
    throw new TypeError('[netscript.command.relay.store] finite transaction timeout required');
  }
  const { outbox } = postgresCommandTables(options.schema);
  const bridgeHint =
    '[netscript.command.relay.store] root client refused. Use createPostgresCommandClient(...) from @netscript/database/commands/postgres or pass a transaction-scoped client without root lifecycle methods.';
  // An idle recovery poll only uses options.root, so the callback guard may never run.
  // A custom transaction port can share the query client without exposing pool lifecycle methods.
  if (
    options.recovery &&
    (['$transaction', 'close', '$queryRawUnsafe'].every((key) =>
      typeof Reflect.get(root, key) === 'function'
    ) || ['begin', 'end', 'reserve'].every((key) => typeof Reflect.get(root, key) === 'function'))
  ) {
    throw new CommandRecoveryConfigurationError(bridgeHint);
  }
  function checkpoint(signal?: AbortSignal): void {
    signal?.throwIfAborted();
  }
  async function transaction<T>(work: (tx: TTx) => Promise<T>, signal?: AbortSignal): Promise<T> {
    checkpoint(signal);
    let entered = false;
    return await root.$transaction(async (tx) => {
      if (entered) throw new TypeError('[netscript.command.relay.store] callback reentry refused');
      entered = true;
      if (Object.is(tx, root)) throw new BoundaryError(bridgeHint);
      for (
        const key of [
          '$transaction',
          'begin',
          'end',
          'close',
          'reserve',
          'listen',
          Symbol.asyncDispose,
        ] as const
      ) {
        if (typeof Reflect.get(tx, key) === 'function') {
          throw new BoundaryError(bridgeHint);
        }
      }
      checkpoint(signal);
      const result = await work(tx);
      checkpoint(signal);
      return result;
    }, { timeout, isolationLevel: 'ReadCommitted' });
  }
  const retention: CommandOutboxRetentionStore = {
    async pruneSettled(request, signal) {
      const now = instant(request.now);
      const days = request.completedRetentionDays ?? COMMAND_RETENTION_DEFAULT_DAYS;
      if (
        !Number.isFinite(days) || days <= 0 || !Number.isSafeInteger(request.limit) ||
        request.limit < 1 || request.limit > COMMAND_RETENTION_MAX_PAGE_SIZE
      ) {
        throw new RangeError(
          'Command retention requires positive finite days and a page of 1..100.',
        );
      }
      const cutoff = instant(new Date(now.getTime() - days * 86_400_000));
      const after = request.afterId === undefined ? '' : identity(request.afterId);
      return await transaction(async (tx) => {
        // Page before testing eligibility so pending rows cannot cause an unbounded scan.
        const page = await tx.$queryRawUnsafe<{ id: string }[]>(
          `SELECT id FROM ${outbox} WHERE id > $1 ORDER BY id LIMIT $2`,
          after,
          request.limit,
        );
        checkpoint(signal);
        // JSON field access also works before the additive migration. Even maintenance
        // via the legacy factory must leave pending notifications untouched.
        const deleted = page.length
          ? await tx.$executeRawUnsafe(
            `DELETE FROM ${outbox} AS message WHERE id = ANY($1::text[])
 AND (published_at < $2 OR terminal_at < $2)
 AND claim_token IS NULL AND claim_until IS NULL
 AND to_jsonb(message)->>'terminal_policy' IS NULL
 AND to_jsonb(message)->>'parked_at' IS NULL`,
            page.map((row) => row.id),
            cutoff,
          )
          : 0;
        return Object.freeze({
          scanned: page.length,
          deleted,
          ...(page.length === request.limit ? { nextAfterId: page.at(-1)!.id } : {}),
        });
      }, signal);
    },
  };
  if (options.recovery === true) {
    return postgresRelayRecovery(options, transaction, retention, postgresRelayStatements(outbox));
  }
  return Object.freeze<CommandOutboxRelayStore & CommandOutboxRetentionStore>({
    ...retention,
    async claim(request, signal) {
      const now = instant(request.now), token = identity(request.claimToken);
      if (
        !Number.isSafeInteger(request.limit) || request.limit < 1 || request.limit > 64 ||
        !Number.isSafeInteger(request.leaseMs) || request.leaseMs < 1 || request.leaseMs > 60000
      ) {
        throw new TypeError('[netscript.command.relay.store] bounded claim policy required');
      }
      const until = instant(new Date(now.getTime() + request.leaseMs));
      return await transaction(async (tx) => {
        const rows = await tx.$queryRawUnsafe<RawClaim[]>(
          `
WITH due AS (
 SELECT id FROM ${outbox} AS message
 WHERE published_at IS NULL AND terminal_at IS NULL AND available_at <= $1
 AND (claim_until IS NULL OR claim_until <= $1)
 AND to_jsonb(message)->>'parked_at' IS NULL
 ORDER BY available_at, id LIMIT $2 FOR UPDATE SKIP LOCKED
)
UPDATE ${outbox} AS message
SET claim_token=$3, claim_until=$4, attempt_count=message.attempt_count+1
FROM due WHERE message.id=due.id
RETURNING message.id, execution_id AS "executionId", command_name AS "commandName",
 command_version AS "commandVersion", destination, topic, payload_json AS "payloadJson",
 dedupe_key AS "dedupeKey", correlation_id AS "correlationId", traceparent, tracestate,
 attempt_count AS "attemptCount", claim_token AS "claimToken", claim_until AS "claimUntil"`,
          now,
          request.limit,
          token,
          until,
        );
        return Object.freeze(rows.map(({ traceparent, tracestate, ...row }) =>
          Object.freeze({
            ...row,
            claimUntil: new Date(row.claimUntil.getTime()),
            ...(traceparent === null ? {} : { traceparent }),
            ...(tracestate === null ? {} : { tracestate }),
          })
        ));
      }, signal);
    },
    async markPublished(request, signal) {
      const id = identity(request.id),
        token = identity(request.claimToken),
        now = instant(request.publishedAt);
      const acceptanceId = request.acceptance === undefined
        ? null
        : identity(request.acceptance.identity);
      const acceptedAt = request.acceptance === undefined
        ? null
        : instant(request.acceptance.acceptedAt);
      return await transaction(async (tx) =>
        (await tx.$executeRawUnsafe(
          `
UPDATE ${outbox} SET published_at=$3, acceptance_identity=$4, accepted_at=$5,
 claim_token=NULL, claim_until=NULL
WHERE id=$1 AND claim_token=$2 AND claim_until > $3
 AND published_at IS NULL AND terminal_at IS NULL`,
          id,
          token,
          now,
          acceptanceId,
          acceptedAt,
        )) === 1, signal);
    },
    async release(request, signal) {
      const id = identity(request.id),
        token = identity(request.claimToken),
        now = instant(request.now);
      if (!COMMAND_RELAY_FAILURE_CLASSES.includes(request.failure)) {
        throw new TypeError('[netscript.command.relay.store] finite failure required');
      }
      if (request.disposition !== 'retry' && request.disposition !== 'terminal') {
        throw new TypeError('[netscript.command.relay.store] invalid disposition');
      }
      const at = instant(request.disposition === 'retry' ? request.retryAt : request.terminalAt);
      if (
        request.disposition === 'retry'
          ? at.getTime() <= now.getTime()
          : at.getTime() !== now.getTime()
      ) {
        throw new TypeError('[netscript.command.relay.store] invalid release instant');
      }
      const statement = request.disposition === 'retry' ? 'available_at=$4' : 'terminal_at=$4';
      return await transaction(async (tx) =>
        (await tx.$executeRawUnsafe(
          `
UPDATE ${outbox} SET ${statement}, last_failure=$5, claim_token=NULL, claim_until=NULL
WHERE id=$1 AND claim_token=$2 AND claim_until > $3
 AND published_at IS NULL AND terminal_at IS NULL`,
          id,
          token,
          now,
          at,
          request.failure,
        )) === 1, signal);
    },
  });
}
