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
import { type DbDriverErrorMapper, DbError } from '../../contracts/mod.ts';
import {
  classifyPostgresError,
  type CommitResult,
  createDriverErrors,
  driverFailure,
  isPostgresRefusal,
  settleTransaction,
} from '../../driver/mod.ts';
import type { IsolationLevel, TransactionOptions } from '../../../ports/transaction-options.ts';
import type { TransactionClientPort } from '../../../ports/transaction-client.ts';
import type { PostgresCommandClient } from '../ports/postgres-command-client.ts';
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
     * Replace a `DbError` of this client with an error of the application. See
     * {@link DbDriverErrorMapper}.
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

type PostgresCommandRows = Iterable<unknown> & { count?: number; command?: string };

/** A statement in flight. */
export interface PostgresCommandStatement extends Promise<PostgresCommandRows> {
  cancel(): Promise<void>;
  /** The driver sets it when a connection takes the statement. `null` means it was never sent. */
  readonly state?: unknown;
}

/** One connection for one transaction. */
export interface PostgresCommandSession {
  unsafe(query: string, params?: SqlParam[]): PostgresCommandStatement;
  /** Give the connection back. The driver closes it when a transaction is still open on it. */
  release(): void;
}

/** The part of a `postgres` instance that this client uses. */
export interface PostgresCommandPoolLike {
  unsafe(query: string, params?: SqlParam[]): Promise<PostgresCommandRows>;
  reserve(): Promise<PostgresCommandSession> & { cancel(): Promise<void> };
  end(options?: { timeout?: number }): Promise<void>;
}

/** The driver closes a connection that does not answer a cancelled statement in this time, too. */
const ROLLBACK_WAIT_MS = 5_000;

const ACQUIRE = Object.freeze({ phase: 'acquire' });
const BEGIN = Object.freeze({ phase: 'begin' });
const QUERY = Object.freeze({ phase: 'query' });
const TRANSACTION = Object.freeze({ phase: 'transaction' });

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

function timeoutError(message: string): DOMException {
  return new DOMException(message, 'TimeoutError');
}

function cancel(work: { cancel(): Promise<void> } | undefined): void {
  void work?.cancel().catch(() => {});
}

/** Nothing when the time is over. A late result or failure is dropped. */
async function within<T>(work: Promise<T>, waitMs: number): Promise<T | undefined> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const wait = new Promise<undefined>((resolve) => {
    timer = setTimeout(resolve, waitMs);
  });
  try {
    return await Promise.race([work, wait]);
  } finally {
    clearTimeout(timer);
  }
}

/** Package-internal builder separating lazy pool acquisition from transaction/deadline invariants. */
export function createBoundPostgresCommandClient(
  openPool: () => PostgresCommandPoolLike,
  options?: { readonly mapError?: DbDriverErrorMapper; readonly rollbackWaitMs?: number },
): PostgresCommandClientHandle {
  const rollbackWaitMs = options?.rollbackWaitMs ?? ROLLBACK_WAIT_MS;
  const errors = createDriverErrors({
    classify: (raw) => classifyPostgresError(raw) ?? new DbError('db.query.failed'),
    mapError: options?.mapError,
  });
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

  async function acquire(
    from: PostgresCommandPoolLike,
    maxWaitMs: number | undefined,
  ): Promise<PostgresCommandSession> {
    const lease = from.reserve();
    let session: PostgresCommandSession | undefined;
    try {
      session = await (maxWaitMs === undefined ? lease : within(lease, maxWaitMs));
    } catch (error) {
      throw errors.translate(error, ACQUIRE);
    }
    if (session) return session;
    lease.then((late) => late.release(), () => {});
    cancel(lease);
    throw errors.translate(timeoutError('Connection pool wait timed out'), ACQUIRE);
  }

  async function runTransaction<TResult>(
    session: PostgresCommandSession,
    isolation: string,
    timeoutMs: number | undefined,
    work: (tx: PostgresCommandClient) => Promise<TResult>,
  ): Promise<TResult> {
    const deadline = timeoutMs === undefined ? Infinity : performance.now() + timeoutMs;
    let active = true;
    let expired: Error | undefined;
    /** The refused statement that aborted the transaction. */
    let aborted: Error | undefined;
    let latest: PostgresCommandStatement | undefined;

    const expire = (): Error => {
      active = false;
      return expired ??= errors.translate(
        timeoutError('Transaction deadline exceeded'),
        TRANSACTION,
      );
    };

    async function control(statement: string): Promise<void> {
      try {
        await (latest = session.unsafe(statement));
      } catch (error) {
        throw expired ?? errors.translate(error, BEGIN);
      }
      if (expired) throw expired;
    }

    async function send(query: string, values: unknown[]): Promise<PostgresCommandRows> {
      if (expired) throw expired;
      if (!active) {
        throw new TypeError('[netscript.command.postgres] inactive transaction client');
      }
      if (performance.now() > deadline) throw expire();
      try {
        return await (latest = session.unsafe(query, values as SqlParam[]));
      } catch (error) {
        // The deadline cancels the statement, so both are the same failure.
        if (expired) throw expired;
        const failure = errors.translate(error, QUERY);
        // PostgreSQL answers 25P02 to each statement after the one that aborted the transaction.
        const { sqlState } = driverFailure(failure)?.defaultError ?? {};
        if (sqlState !== '25P02' && isPostgresRefusal(error)) aborted = failure;
        throw failure;
      }
    }

    const scopedClient: PostgresCommandClient = Object.freeze({
      async $queryRawUnsafe<T = unknown>(query: string, ...values: unknown[]): Promise<T> {
        return Array.from(await send(query, values)) as T;
      },
      async $executeRawUnsafe(query: string, ...values: unknown[]): Promise<number> {
        return Number((await send(query, values)).count ?? 0);
      },
    });

    async function perform(done: (value: TResult) => TResult): Promise<void> {
      await control(`BEGIN ISOLATION LEVEL ${isolation}`);
      if (timeoutMs !== undefined) {
        await control(`SET LOCAL statement_timeout = '${timeoutMs}ms'`);
        await control(`SET LOCAL idle_in_transaction_session_timeout = '${timeoutMs}ms'`);
      }
      done(await work(scopedClient));
    }

    async function commit(): Promise<CommitResult> {
      active = false;
      const remainingMs = deadline - performance.now();
      if (expired || remainingMs <= 0) return { outcome: 'not_sent', error: expire() };
      const statement = session.unsafe('COMMIT');
      let answer: PostgresCommandRows | undefined;
      try {
        answer = await (timeoutMs === undefined ? statement : within(statement, remainingMs));
      } catch (error) {
        const outcome = isPostgresRefusal(error)
          ? 'refused'
          : statement.state === null
          ? 'not_sent'
          : 'unknown';
        return errors.commitFailed(outcome, error, {});
      }
      if (!answer) {
        cancel(statement);
        return errors.commitFailed('unknown', timeoutError('COMMIT was not answered in time'), {});
      }
      if (answer.command === 'COMMIT') return { outcome: 'committed' };
      if (aborted) return { outcome: 'refused', error: aborted };
      return errors.commitFailed('refused', new Error('PostgreSQL rolled back instead'), {});
    }

    async function rollback(): Promise<boolean> {
      active = false;
      const statement = session.unsafe('ROLLBACK');
      try {
        if (await within(statement, rollbackWaitMs)) return true;
        cancel(statement);
      } catch {
        // The driver closes a connection whose transaction did not end.
      }
      return false;
    }

    if (timeoutMs === undefined) return await settleTransaction({ run: perform, commit, rollback });

    const late = Promise.withResolvers<never>();
    late.promise.catch(() => {});
    const timer = setTimeout(() => {
      late.reject(expire());
      cancel(latest);
    }, timeoutMs);
    return await settleTransaction({
      async run(done: (value: TResult) => TResult) {
        try {
          await Promise.race([late.promise, perform(done)]);
        } finally {
          clearTimeout(timer);
        }
      },
      commit,
      rollback,
    });
  }

  const transactions: TransactionClientPort<PostgresCommandClient> = Object.freeze({
    async $transaction<TResult>(
      work: (tx: PostgresCommandClient) => Promise<TResult>,
      txOptions?: TransactionOptions,
    ): Promise<TResult> {
      const isolation = isolationSql(txOptions?.isolationLevel);
      const timeoutMs = validateBoundedMs(txOptions?.timeout, 'timeout');
      const maxWaitMs = validateBoundedMs(txOptions?.maxWait, 'maxWait');
      const session = await acquire(requirePool(), maxWaitMs);
      try {
        return await runTransaction(session, isolation, timeoutMs, work);
      } finally {
        session.release();
      }
    },
  });

  const root: PostgresCommandRecoveryOptions['root'] = Object.freeze({
    async $queryRawUnsafe<T = unknown>(query: string, ...values: unknown[]): Promise<T> {
      const activePool = requirePool();
      try {
        return Array.from(await activePool.unsafe(query, values as SqlParam[])) as T;
      } catch (error) {
        throw errors.translate(error, QUERY);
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
    return normalizedUri !== undefined ? postgres(normalizedUri, baseOptions) : postgres({
      ...baseOptions,
      ...(options.socketPath !== undefined ? { path: options.socketPath } : { host: options.host }),
      port: options.port ?? 5432,
      database: options.database,
      ...(options.username !== undefined ? { username: options.username } : {}),
      ...(options.password !== undefined ? { password: options.password } : {}),
    });
  }, { mapError: options.mapError });
}
