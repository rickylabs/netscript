import type {
  CommandStorePort,
  CommandTransaction,
  CommandTransactionRequest,
  ReceiptCompletion,
  StoredCommandAudit,
  StoredCommandOutbox,
} from '../../../ports/command-store.ts';
import type { TransactionClientPort } from '../../../ports/transaction-client.ts';
import { createCommandStoreCapabilities } from '../../../ports/command-store-capabilities.ts';
import { CommandStoreError } from '../../../ports/command-store-error.ts';
import type { PostgresCommandClient } from '../ports/postgres-command-client.ts';
import { postgresCommandClaim } from './postgres-command-claim.ts';
import {
  appendPostgresCommandAudit,
  appendPostgresCommandOutbox,
  completePostgresCommandReceipt,
} from './postgres-command-rows.ts';
import { isPostgresCommandFailure, postgresCommandFailure } from './postgres-command-errors.ts';
import { postgresCommandTables } from './postgres-command-tables.ts';

/** Explicit finite transaction timeout; network connections remain consumer-owned. */
export type PostgresCommandStoreOptions = Readonly<{
  /** Default timeout, between one millisecond and one minute. */
  transactionTimeoutMs: number;
  /**
   * PostgreSQL schema that holds the command tables, for example a plugin's own schema.
   * One case-sensitive identifier of letters, digits and underscores. Without it the
   * connection's `search_path` finds the tables.
   */
  schema?: string;
}>;

class BusyRollback extends Error {}

async function hintAfterCommit(notify: (signal: AbortSignal) => Promise<void>): Promise<void> {
  const controller = new AbortController();
  const timer = setTimeout(() => {
    controller.abort(new DOMException('Outbox hint timed out', 'TimeoutError'));
  }, 100);
  try {
    await notify(controller.signal);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Bind a PostgreSQL command store to the consumer's actual generated transaction callback.
 *
 * Requires the reviewed receipt/audit/outbox migration. No connection, migration, queue
 * or driver starts on import/construction. Values are parameters. The optional
 * `schema` is the only configurable identifier; it is checked and quoted.
 * Cooperative cancellation checks framework steps; in-flight queries rely on the finite
 * provider transaction timeout. The consumer owns network/environment permissions.
 *
 * @example
 * ```ts
 * import { createPostgresCommandStore, type PostgresCommandClient } from '@netscript/database/commands/postgres';
 * import type { TransactionClientPort } from '@netscript/database/commands';
 * declare const root: TransactionClientPort<PostgresCommandClient>;
 * const store = createPostgresCommandStore(root, { transactionTimeoutMs: 5000 });
 * await store.transaction({ receiptClaimWaitMs: 1 }, async () => 'read-only');
 * ```
 */
export function createPostgresCommandStore<TTx extends PostgresCommandClient>(
  root: TransactionClientPort<TTx>,
  options: PostgresCommandStoreOptions & {
    /** Best-effort wake after a commit with new events. The caller owns and drains the notifier. */
    readonly notifyCommitted?: (signal: AbortSignal) => Promise<void>;
  },
): CommandStorePort<TTx> {
  const { transactionTimeoutMs: timeout, notifyCommitted } = options;
  if (notifyCommitted !== undefined && typeof notifyCommitted !== 'function') {
    throw new TypeError('[netscript.command.store] notifyCommitted must be a function');
  }
  if (!Number.isSafeInteger(timeout) || timeout < 1 || timeout > 60000) {
    throw new TypeError('[netscript.command.store] finite transaction timeout required');
  }
  const tables = postgresCommandTables(options.schema);
  const capabilities = createCommandStoreCapabilities({
    provider: 'postgres',
    transactionModel: 'interactive',
    sideRecordAtomicity: 'same_commit',
    callbackAttempts: 'one',
    cancellation: 'cooperative',
    selectableIsolationLevels: [
      'ReadUncommitted',
      'ReadCommitted',
      'RepeatableRead',
      'Serializable',
    ],
    defaultIsolation: 'ReadCommitted',
    receiptClaimWait: { minimumMs: 1, maximumMs: 60000, granularityMs: 1 },
  });
  return Object.freeze({
    capabilities,
    async transaction<TResult>(
      request: CommandTransactionRequest,
      work: (transaction: CommandTransaction<TTx>) => Promise<TResult>,
      signal?: AbortSignal,
    ): Promise<TResult> {
      const wait = request.receiptClaimWaitMs;
      const effectiveTimeout = request.options?.timeout ?? timeout;
      if (
        !Number.isSafeInteger(wait) || wait < 1 || wait > 60000 ||
        !Number.isSafeInteger(effectiveTimeout) || effectiveTimeout < 1 ||
        effectiveTimeout > 60000 ||
        (request.options?.isolationLevel &&
          !capabilities.selectableIsolationLevels.includes(request.options.isolationLevel))
      ) {
        throw new TypeError('[netscript.command.store] invalid transaction policy');
      }
      if (signal?.aborted) throw new CommandStoreError({ kind: 'aborted', retryable: true });
      if (
        ['$transaction', 'close', '$queryRawUnsafe'].every((key) =>
          typeof Reflect.get(root, key) === 'function'
        ) || ['begin', 'end', 'reserve'].every((key) =>
          typeof Reflect.get(root, key) === 'function'
        )
      ) {
        throw new TypeError(
          '[netscript.command.store] root client refused. Use createPostgresCommandClient(...) from @netscript/database/commands/postgres or pass a transaction-scoped client without root lifecycle methods.',
        );
      }
      let invoked = false, wroteOutbox = false;
      let result: TResult;
      let callbackError: Readonly<{ cause: unknown }> | undefined;
      let busyResult: Readonly<{ value: TResult }> | undefined;
      try {
        result = await root.$transaction(async (business) => {
          if (invoked) throw new TypeError('[netscript.command.store] callback reentry refused');
          invoked = true;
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
            if (typeof Reflect.get(business, key) === 'function') {
              const cause = new TypeError(
                '[netscript.command.store] root operation in callback client. Use createPostgresCommandClient(...) from @netscript/database/commands/postgres or pass a transaction-scoped client without root lifecycle methods.',
              );
              callbackError = { cause };
              throw cause;
            }
          }
          let active = true, busy = false;
          let inFlight = 0;
          const pending = new Set<string>();
          // A suppressed insert leaves the database transaction usable. Preserve
          // the first failure even if the caller catches it and returns normally.
          let writeFailure: { cause: unknown } | undefined;
          function failWrite(cause: unknown): never {
            writeFailure ??= { cause };
            throw cause;
          }
          function checkpoint(stepSignal?: AbortSignal): void {
            if (writeFailure) throw writeFailure.cause;
            if (!active || busy || signal?.aborted || stepSignal?.aborted) {
              throw new CommandStoreError({ kind: 'aborted', retryable: true });
            }
          }
          async function complete(
            completion: ReceiptCompletion,
            stepSignal?: AbortSignal,
            rows?: Readonly<
              { audit: readonly StoredCommandAudit[]; outbox: readonly StoredCommandOutbox[] }
            >,
          ): Promise<void> {
            checkpoint(stepSignal);
            if (!pending.has(completion.receiptId)) {
              throw new CommandStoreError({ kind: 'receipt_corrupt', retryable: false });
            }
            inFlight++;
            try {
              const inserted = await completePostgresCommandReceipt(
                business,
                tables,
                completion,
                rows,
              );
              if (inserted > 0) wroteOutbox = true;
              pending.delete(completion.receiptId);
            } catch (cause) {
              failWrite(cause);
            } finally {
              inFlight--;
            }
          }
          const tx: CommandTransaction<TTx> = {
            business,
            async claimReceipt(claim, stepSignal) {
              checkpoint(stepSignal);
              inFlight++;
              try {
                const result = await postgresCommandClaim(business, tables, claim, wait);
                if (result.kind === 'busy') busy = true;
                else if (result.kind === 'execute') pending.add(result.receiptId);
                return result;
              } catch (cause) {
                return failWrite(cause);
              } finally {
                inFlight--;
              }
            },
            completeReceipt: complete,
            completeReceiptWithRecords(completion, rows, stepSignal) {
              return complete(completion, stepSignal, rows);
            },
            async appendAudit(rows, stepSignal) {
              checkpoint(stepSignal);
              inFlight++;
              try {
                await appendPostgresCommandAudit(business, tables, rows);
              } catch (cause) {
                failWrite(cause);
              } finally {
                inFlight--;
              }
            },
            async appendOutbox(rows, stepSignal) {
              checkpoint(stepSignal);
              inFlight++;
              try {
                const inserted = await appendPostgresCommandOutbox(business, tables, rows);
                if (inserted > 0) wroteOutbox = true;
              } catch (cause) {
                failWrite(cause);
              } finally {
                inFlight--;
              }
            },
          };
          try {
            const value = await work(Object.freeze(tx));
            if (busy) {
              busyResult = { value };
              throw new BusyRollback();
            }
            checkpoint();
            // Never ask the driver to commit before all row counts are known.
            if (inFlight) {
              throw new CommandStoreError({
                kind: 'store_failure',
                phase: 'flush',
                retryable: false,
              });
            }
            if (pending.size) {
              throw new CommandStoreError({ kind: 'receipt_corrupt', retryable: false });
            }
            return value;
          } catch (cause) {
            callbackError = { cause };
            throw cause;
          } finally {
            active = false;
          }
        }, {
          ...request.options,
          timeout: effectiveTimeout,
          isolationLevel: request.options?.isolationLevel ?? 'ReadCommitted',
        });
      } catch (cause) {
        if (cause instanceof BusyRollback && busyResult) return busyResult.value;
        if (callbackError?.cause === cause) {
          if (isPostgresCommandFailure(cause)) throw postgresCommandFailure(cause, 'business');
          throw cause;
        }
        if (cause instanceof CommandStoreError) throw cause;
        throw postgresCommandFailure(cause, invoked ? 'commit' : 'begin');
      }
      if (wroteOutbox && notifyCommitted) {
        // The commit is final. A cancelled request or failed hint must not change its outcome.
        void hintAfterCommit(notifyCommitted).catch(() => {});
      }
      return result;
    },
  });
}
