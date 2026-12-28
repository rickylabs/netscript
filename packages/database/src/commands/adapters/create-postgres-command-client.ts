/**
 * First-party PostgreSQL command transaction bridge backed by `postgres` (`postgres@4.3.0`).
 *
 * Construction opens no sockets or connections; the pool initializes lazily on first query
 * or transaction and shuts down idempotently on `close()` / `[Symbol.asyncDispose]()`.
 *
 * @module
 */
import postgres from 'postgres';
import { normalizePostgresConnectionString } from '../../../connection-strings/postgres.ts';
import type { DbDriverErrorMapper } from '../../contracts/mod.ts';
import type { IsolationLevel, TransactionOptions } from '../../../ports/transaction-options.ts';
import type { TransactionClientPort } from '../../../ports/transaction-client.ts';
import type { PostgresCommandClient } from '../ports/postgres-command-client.ts';
import {
  resolveCommandDeadlineError,
  resolveCommandDriverError,
} from './postgres-command-client-errors.ts';
import type { PostgresCommandRecoveryOptions } from './postgres-relay-recovery.ts';

const SEARCH_PATH_PATTERN = /^[A-Za-z_][A-Za-z0-9_]{0,62}(?:\s*,\s*[A-Za-z_][A-Za-z0-9_]{0,62})*$/;

const ISOLATION_MODES: Readonly<Record<Exclude<IsolationLevel, 'Snapshot'>, string>> = {
  ReadUncommitted: 'read uncommitted',
  ReadCommitted: 'read committed',
  RepeatableRead: 'repeatable read',
  Serializable: 'serializable',
};

/** Options for {@link createPostgresCommandClient}. */
export type PostgresCommandClientOptions =
  & (
    | Readonly<{
      /** PostgreSQL URI or Npgsql ADO.NET key=value connection string. */
      connectionString: string;
      socketPath?: never;
      host?: never;
      port?: never;
      database?: never;
      username?: never;
      password?: never;
    }>
    | Readonly<{
      connectionString?: never;
      /** Unix domain socket directory (for example `/tmp/pgsock`). */
      socketPath?: string;
      /** TCP hostname (required when `socketPath` is omitted). */
      host?: string;
      /** TCP or Unix socket port (defaults to `5432`). */
      port?: number;
      /** Database name. */
      database: string;
      /** Database login name. */
      username?: string;
      /** Database password. */
      password?: string;
    }>
  )
  & Readonly<{
    /** Maximum number of pooled connections (defaults to `10`). */
    max?: number;
    /** Connect timeout in seconds (defaults to `5`). */
    connectTimeoutSeconds?: number;
    /** Optional PostgreSQL `search_path` (comma-separated unquoted identifiers, e.g. `ns_sagas`). */
    searchPath?: string;
    /**
     * Optional synchronous error mapper invoked at the driver boundary for connection wait
     * (`acquire`), transaction deadline (`transaction`), `begin`, `query`, and `commit` failures.
     */
    mapError?: DbDriverErrorMapper;
  }>;

/** Owned PostgreSQL command client exposing separated transaction and root surfaces. */
export interface PostgresCommandClientHandle {
  /**
   * Transaction-only boundary for `createPostgresCommandStore` and
   * `createPostgresCommandOutboxRelayStore`.
   */
  readonly transactions: TransactionClientPort<PostgresCommandClient>;
  /**
   * Autocommit root handle for `createPostgresCommandOutboxRelayStore(..., { recovery: true, root })`
   * and `createPostgresOutboxNotifier(root, channel)`.
   */
  readonly root: PostgresCommandRecoveryOptions['root'];
  /** Gracefully close the underlying connection pool (idempotent). */
  close(): Promise<void>;
  /** Async disposal alias for {@link close}. */
  [Symbol.asyncDispose](): Promise<void>;
}

type SqlParam = postgres.ParameterOrJSON<never>;

/** Minimal structural pool surface used internally and by unit tests. */
export interface PostgresCommandPoolLike {
  unsafe(
    query: string,
    params?: readonly SqlParam[],
  ): Promise<Iterable<unknown> & { count?: number }>;
  begin<TResult>(
    options: string,
    cb: (tx: {
      unsafe(
        query: string,
        params?: readonly SqlParam[],
      ): Promise<Iterable<unknown> & { count?: number }>;
    }) => Promise<TResult>,
  ): Promise<TResult>;
  end(options?: { timeout?: number }): Promise<void>;
}

function validatePositiveInt(value: number | undefined, name: string, fallback: number): number {
  const resolved = value ?? fallback;
  if (!Number.isSafeInteger(resolved) || resolved < 1) {
    throw new RangeError(`[netscript.command.postgres] ${name} must be a positive integer`);
  }
  return resolved;
}

function validateSearchPath(searchPath: string | undefined): string | undefined {
  if (searchPath === undefined) return undefined;
  const trimmed = searchPath.trim();
  if (!trimmed || !SEARCH_PATH_PATTERN.test(trimmed)) {
    throw new TypeError(
      '[netscript.command.postgres] searchPath must be a comma-separated list of valid PostgreSQL identifiers',
    );
  }
  return trimmed;
}

function isolationSql(isolationLevel: IsolationLevel | undefined): string {
  if (isolationLevel === undefined) return 'read committed';
  if (isolationLevel === 'Snapshot') {
    throw new TypeError(
      '[netscript.command.postgres] Snapshot isolation is not supported on PostgreSQL',
    );
  }
  const mode = ISOLATION_MODES[isolationLevel];
  if (mode === undefined) {
    throw new TypeError(
      `[netscript.command.postgres] unsupported isolation level: ${String(isolationLevel)}`,
    );
  }
  return mode;
}

function validateBoundedMs(value: number | undefined, label: string): number | undefined {
  if (value === undefined) return undefined;
  if (!Number.isSafeInteger(value) || value < 1 || value > 60000) {
    throw new TypeError(
      `[netscript.command.postgres] transaction ${label} must be an integer between 1 and 60000 ms`,
    );
  }
  return value;
}

function normalizeDriverValues(values: readonly unknown[]): SqlParam[] {
  return values as SqlParam[];
}

/** Package-internal builder separating lazy pool acquisition from transaction/deadline invariants. */
export function createBoundPostgresCommandClient(
  openPool: () => PostgresCommandPoolLike,
  options?: { readonly mapError?: DbDriverErrorMapper },
): PostgresCommandClientHandle {
  const mapError = options?.mapError;
  let pool: PostgresCommandPoolLike | undefined;
  let closed = false;
  let closing: Promise<void> | undefined;

  function requirePool(): PostgresCommandPoolLike {
    if (closed) {
      // Non-retryable TypeError distinguishes caller-initiated shutdown from transient pool loss.
      throw new TypeError('[netscript.command.postgres] command client is closed');
    }
    pool ??= openPool();
    return pool;
  }

  const transactions: TransactionClientPort<PostgresCommandClient> = Object.freeze({
    async $transaction<TResult>(
      work: (tx: PostgresCommandClient) => Promise<TResult>,
      txOptions?: TransactionOptions,
    ): Promise<TResult> {
      const isolation = isolationSql(txOptions?.isolationLevel);
      const timeoutMs = validateBoundedMs(txOptions?.timeout, 'timeout');
      const maxWaitMs = validateBoundedMs(txOptions?.maxWait, 'maxWait');
      const activePool = requirePool();

      let entered = false;
      let admitted = false;
      let admissionExpired = false;
      let workResolved = false;
      let waitTimer: ReturnType<typeof setTimeout> | undefined;

      const beginPromise = activePool.begin(`isolation level ${isolation}`, async (rawTx) => {
        if (entered) {
          throw new TypeError('[netscript.command.postgres] transaction callback reentry refused');
        }
        entered = true;
        admitted = true;
        if (waitTimer !== undefined) {
          clearTimeout(waitTimer);
          waitTimer = undefined;
        }
        if (admissionExpired) {
          // Admission already timed out; abort immediately so the driver rolls back cleanly
          // without invoking the caller's work callback.
          throw resolveCommandDeadlineError(
            mapError,
            'acquire',
            'Connection pool wait timed out',
          );
        }

        let active = true;
        let timedOut = false;
        const deadline = timeoutMs !== undefined ? performance.now() + timeoutMs : undefined;
        let txTimer: ReturnType<typeof setTimeout> | undefined;

        const txDeadlineError = (): Error =>
          resolveCommandDeadlineError(
            mapError,
            'transaction',
            'Transaction deadline exceeded',
          );

        const assertActive = (): void => {
          if (timedOut) {
            throw txDeadlineError();
          }
          if (!active) {
            throw new TypeError('[netscript.command.postgres] inactive transaction client');
          }
          if (deadline !== undefined && performance.now() > deadline) {
            active = false;
            timedOut = true;
            throw txDeadlineError();
          }
        };

        if (timeoutMs !== undefined) {
          try {
            await rawTx.unsafe(`SET LOCAL statement_timeout = '${timeoutMs}ms'`);
            await rawTx.unsafe(`SET LOCAL idle_in_transaction_session_timeout = '${timeoutMs}ms'`);
          } catch (error) {
            throw resolveCommandDriverError(mapError, error, 'begin');
          }
        }

        const scopedClient: PostgresCommandClient = Object.freeze({
          async $queryRawUnsafe<T = unknown>(query: string, ...values: unknown[]): Promise<T> {
            assertActive();
            try {
              const rows = await rawTx.unsafe(query, normalizeDriverValues(values));
              return Array.from(rows) as T;
            } catch (error) {
              throw resolveCommandDriverError(mapError, error, 'query');
            }
          },
          async $executeRawUnsafe(query: string, ...values: unknown[]): Promise<number> {
            assertActive();
            try {
              const outcome = await rawTx.unsafe(query, normalizeDriverValues(values));
              return Number(outcome.count ?? 0);
            } catch (error) {
              throw resolveCommandDriverError(mapError, error, 'query');
            }
          },
        });

        try {
          let outcome: TResult;
          if (deadline === undefined) {
            outcome = await work(scopedClient);
          } else {
            const remainingMs = Math.max(0, deadline - performance.now());
            if (remainingMs === 0) {
              active = false;
              timedOut = true;
              throw txDeadlineError();
            }
            const workPromise = Promise.resolve().then(() => work(scopedClient));
            // Prevent unhandled rejection if timeout settles before work rejects.
            workPromise.catch(() => {});
            const deadlinePromise = new Promise<never>((_, reject) => {
              txTimer = setTimeout(() => {
                active = false;
                timedOut = true;
                reject(txDeadlineError());
              }, remainingMs);
            });
            outcome = await Promise.race([workPromise, deadlinePromise]);
          }
          workResolved = true;
          return outcome;
        } finally {
          active = false;
          if (txTimer !== undefined) {
            clearTimeout(txTimer);
            txTimer = undefined;
          }
        }
      });

      const handleOuterError = (error: unknown): never => {
        if (!entered) {
          throw resolveCommandDriverError(mapError, error, 'begin');
        }
        if (workResolved && !admissionExpired) {
          throw resolveCommandDriverError(mapError, error, 'commit');
        }
        throw error;
      };

      if (maxWaitMs === undefined) {
        try {
          return await beginPromise as TResult;
        } catch (error) {
          return handleOuterError(error);
        }
      }

      // Prevent unhandled rejection if admission expires before beginPromise settles.
      beginPromise.catch(() => {});
      const waitPromise = new Promise<never>((_, reject) => {
        waitTimer = setTimeout(() => {
          if (!admitted) {
            admissionExpired = true;
            reject(
              resolveCommandDeadlineError(
                mapError,
                'acquire',
                'Connection pool wait timed out',
              ),
            );
          }
        }, maxWaitMs);
      });

      try {
        return await Promise.race([beginPromise, waitPromise]) as TResult;
      } catch (error) {
        if (admissionExpired) throw error;
        return handleOuterError(error);
      } finally {
        if (waitTimer !== undefined) {
          clearTimeout(waitTimer);
          waitTimer = undefined;
        }
      }
    },
  });

  const root: PostgresCommandRecoveryOptions['root'] = Object.freeze({
    async $queryRawUnsafe<T = unknown>(query: string, ...values: unknown[]): Promise<T> {
      const activePool = requirePool();
      try {
        const rows = await activePool.unsafe(query, normalizeDriverValues(values));
        return Array.from(rows) as T;
      } catch (error) {
        throw resolveCommandDriverError(mapError, error, 'query');
      }
    },
    $transaction<TResult>(
      work: (tx: PostgresCommandClient) => Promise<TResult>,
    ): Promise<TResult> {
      return transactions.$transaction(work);
    },
  });

  function close(): Promise<void> {
    closed = true;
    const activePool = pool;
    pool = undefined;
    if (closing !== undefined) return closing;
    if (activePool === undefined) return Promise.resolve();
    closing = activePool.end({ timeout: 5 }).catch(() => {});
    return closing;
  }

  return Object.freeze({
    transactions,
    root,
    close,
    [Symbol.asyncDispose](): Promise<void> {
      return close();
    },
  });
}

/**
 * Create a lazy, isolated PostgreSQL client bridge for `@netscript/database/commands/postgres`.
 *
 * Opens zero connections on construction. Exposes separate `transactions` and `root` surfaces so
 * business callbacks receive only `$queryRawUnsafe` / `$executeRawUnsafe` without root lifecycle
 * methods, while outbox recovery and `LISTEN/NOTIFY` share the same pool.
 *
 * @example
 * ```ts
 * import {
 *   createPostgresCommandClient,
 *   createPostgresCommandStore,
 * } from '@netscript/database/commands/postgres';
 *
 * const client = createPostgresCommandClient({
 *   connectionString: 'postgres://postgres:postgres@127.0.0.1:5432/app',
 *   searchPath: 'public',
 * });
 * const store = createPostgresCommandStore(client.transactions, { transactionTimeoutMs: 5000 });
 * await client.close();
 * ```
 */
export function createPostgresCommandClient(
  options: PostgresCommandClientOptions,
): PostgresCommandClientHandle {
  const max = validatePositiveInt(options.max, 'max', 10);
  const connectTimeout = validatePositiveInt(
    options.connectTimeoutSeconds,
    'connectTimeoutSeconds',
    5,
  );
  const searchPath = validateSearchPath(options.searchPath);
  if (options.mapError !== undefined && typeof options.mapError !== 'function') {
    throw new TypeError('[netscript.command.postgres] mapError must be a function');
  }
  const normalizedUri = options.connectionString !== undefined
    ? normalizePostgresConnectionString(options.connectionString)
    : undefined;

  if (normalizedUri === undefined) {
    if (!options.socketPath && !options.host) {
      throw new TypeError(
        '[netscript.command.postgres] provide connectionString, socketPath, or host',
      );
    }
    if (typeof options.database !== 'string' || !options.database.trim()) {
      throw new TypeError('[netscript.command.postgres] database is required');
    }
    if (
      options.port !== undefined &&
      (!Number.isSafeInteger(options.port) || options.port < 1 || options.port > 65535)
    ) {
      throw new RangeError(
        '[netscript.command.postgres] port must be an integer between 1 and 65535',
      );
    }
  }

  return createBoundPostgresCommandClient(() => {
    const baseOptions: postgres.Options<Record<string, never>> = {
      max,
      connect_timeout: connectTimeout,
      fetch_types: false,
      onnotice: () => {},
      ...(searchPath !== undefined ? { connection: { search_path: searchPath } } : {}),
    };
    const instance = normalizedUri !== undefined ? postgres(normalizedUri, baseOptions) : postgres({
      ...baseOptions,
      ...(options.socketPath !== undefined ? { path: options.socketPath } : { host: options.host }),
      port: options.port ?? 5432,
      database: options.database,
      ...(options.username !== undefined ? { username: options.username } : {}),
      ...(options.password !== undefined ? { password: options.password } : {}),
    });
    return {
      async unsafe(query: string, params?: readonly SqlParam[]) {
        return await instance.unsafe(query, params ? [...params] : undefined);
      },
      async begin<TResult>(
        txMode: string,
        cb: (tx: {
          unsafe(
            query: string,
            params?: readonly SqlParam[],
          ): Promise<Iterable<unknown> & { count?: number }>;
        }) => Promise<TResult>,
      ): Promise<TResult> {
        let captured!: TResult;
        await instance.begin(txMode, async (rawTx) => {
          captured = await cb({
            async unsafe(query: string, params?: readonly SqlParam[]) {
              return await rawTx.unsafe(query, params ? [...params] : undefined);
            },
          });
        });
        return captured;
      },
      async end(endOptions?: { timeout?: number }): Promise<void> {
        await instance.end(endOptions);
      },
    };
  }, { mapError: options.mapError });
}
