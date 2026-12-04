/**
 * High-throughput PostgreSQL client powered by `postgres` (`postgres@4.2.0`)
 * with PgBouncer transaction-mode safety guards.
 *
 * Designed as an opt-in subpath (`@netscript/database/pg-fast`) for raw SQL
 * workloads alongside `@netscript/database/adapters/postgres` (`PrismaPg`).
 * Root `packages/database/mod.ts` exports remain unchanged.
 *
 * @example
 * ```ts
 * import { createPgFastClient } from '@netscript/database/pg-fast';
 *
 * const sql = createPgFastClient({
 *   connectionString: 'postgres://user:pass@127.0.0.1:6432/app?pgbouncer=true',
 * });
 * const rows = await sql.unsafe<{ id: string }>('SELECT id FROM items LIMIT 10');
 * await sql.end();
 * ```
 *
 * @module
 */

import postgres from 'postgres';
import { normalizePostgresConnectionString } from './postgres-connection-string.ts';

/** Pooling behavior determining prepared-statement defaults for {@link createPgFastClient}. */
export type PgFastPoolingMode = 'session' | 'transaction';

/** Primitive/binary SQL parameter scalar accepted by {@link PgFastSqlClient}. */
export type PgFastParameter = string | number | boolean | bigint | Date | Uint8Array | null;

/** Row representation returned by {@link PgFastSqlClient} queries. */
export type PgFastRow = Readonly<Record<string, unknown>>;

/** Supported TLS options forwarded to the `postgres` driver. */
export type PgFastSslOption = boolean | 'require' | 'prefer' | 'allow' | 'verify-full';

/** Options for configuring {@link createPgFastClient} and {@link resolvePgFastConfig}. */
export interface PgFastOptions {
  /** PostgreSQL URI or ADO.NET/Npgsql key=value connection string. */
  readonly connectionString: string;
  /**
   * Connection pooling mode. `"transaction"` disables server-side prepared
   * statements (`prepare: false`) so PgBouncer transaction pooling stays safe.
   * Defaults to `"transaction"` when `?pgbouncer=true` is present, else `"session"`.
   */
  readonly poolingMode?: PgFastPoolingMode;
  /**
   * Explicit override for PostgreSQL prepared statements. Cannot be `true` when
   * `poolingMode` is `"transaction"` or `?pgbouncer=true` is present.
   */
  readonly prepare?: boolean;
  /** Maximum number of pooled connections (default: `10`). */
  readonly max?: number;
  /** Idle connection timeout in seconds. */
  readonly idleTimeoutSeconds?: number;
  /** TCP/handshake connect timeout in seconds. */
  readonly connectTimeoutSeconds?: number;
  /** Maximum lifetime of a connection in seconds. */
  readonly maxLifetimeSeconds?: number;
  /** Optional TLS mode forwarded to `postgres`. */
  readonly ssl?: PgFastSslOption;
}

/** Resolved driver configuration produced by {@link resolvePgFastConfig}. */
export interface PgFastResolvedConfig {
  /** Normalized PostgreSQL connection URI. */
  readonly connectionString: string;
  /** Effective pooling mode (`"session"` or `"transaction"`). */
  readonly poolingMode: PgFastPoolingMode;
  /** Whether `?pgbouncer=true` was detected on the connection URI. */
  readonly pgbouncerDetected: boolean;
  /** Effective prepared-statement flag passed to `postgres`. */
  readonly prepare: boolean;
  /** Effective maximum pool size passed to `postgres`. */
  readonly max: number;
  /** Effective idle connection timeout in seconds, when configured. */
  readonly idleTimeoutSeconds?: number;
  /** Effective connect timeout in seconds, when configured. */
  readonly connectTimeoutSeconds?: number;
  /** Effective max connection lifetime in seconds, when configured. */
  readonly maxLifetimeSeconds?: number;
  /** Effective TLS setting, when configured. */
  readonly ssl?: PgFastSslOption;
}

/** Minimal structural direct-SQL PostgreSQL client returned by {@link createPgFastClient}. */
export interface PgFastSqlClient {
  /** Whether prepared statements are enabled on this client. */
  readonly prepare: boolean;
  /** Effective pooling mode configured for this client. */
  readonly poolingMode: PgFastPoolingMode;
  /** Executes a parameterized tagged-template SQL query. */
  query<T extends PgFastRow = PgFastRow>(
    strings: TemplateStringsArray,
    ...values: readonly PgFastParameter[]
  ): Promise<readonly T[]>;
  /** Executes a parameterized raw SQL statement using `$1, $2, ...` placeholders. */
  unsafe<T extends PgFastRow = PgFastRow>(
    statement: string,
    parameters?: readonly PgFastParameter[],
  ): Promise<readonly T[]>;
  /** Executes `work` inside a single SQL transaction and commits on completion. */
  begin<T>(work: (tx: PgFastSqlClient) => Promise<T>): Promise<T>;
  /** Gracefully closes all pooled sockets. */
  end(options?: { readonly timeoutSeconds?: number }): Promise<void>;
  /** Async disposal alias closing the pool immediately. */
  [Symbol.asyncDispose](): Promise<void>;
}

const DEFAULT_MAX_CONNECTIONS = 10;

function stripPgBouncerQueryParam(normalizedUri: string): string {
  const parsed = new URL(normalizedUri);
  for (const key of [...parsed.searchParams.keys()]) {
    if (key.toLowerCase() === 'pgbouncer') {
      parsed.searchParams.delete(key);
    }
  }
  return parsed.href;
}

function hasPgBouncerParam(normalizedUri: string): boolean {
  const parsed = new URL(normalizedUri);
  for (const [key, value] of parsed.searchParams.entries()) {
    if (key.toLowerCase() === 'pgbouncer') {
      const normalized = value.trim().toLowerCase();
      return normalized === 'true' || normalized === '1';
    }
  }
  return false;
}

/**
 * Resolves and validates `pg-fast` connection and PgBouncer transaction-mode defaults.
 *
 * Automatically detects `?pgbouncer=true` in the connection URL and defaults
 * `poolingMode` to `"transaction"` and `prepare` to `false`.
 *
 * @param options Connection string and optional pooling/prepared-statement overrides.
 * @returns Normalized driver settings ready for {@link createPgFastClient}.
 * @throws {RangeError} When `prepare: true` is paired with transaction pooling or `max` is invalid.
 * @example
 * ```ts
 * const cfg = resolvePgFastConfig({
 *   connectionString: 'postgres://user:pass@pgbouncer:6432/app?pgbouncer=true',
 * });
 * // cfg.prepare === false, cfg.poolingMode === 'transaction'
 * ```
 */
export function resolvePgFastConfig(options: PgFastOptions): PgFastResolvedConfig {
  const connectionString = normalizePostgresConnectionString(options.connectionString);
  const pgbouncerDetected = hasPgBouncerParam(connectionString);
  const poolingMode: PgFastPoolingMode = options.poolingMode ??
    (pgbouncerDetected ? 'transaction' : 'session');
  const max = options.max ?? DEFAULT_MAX_CONNECTIONS;
  if (!Number.isInteger(max) || max <= 0) {
    throw new RangeError(`pg-fast max pool size must be a positive integer, got ${max}`);
  }

  const requiresUnprepared = poolingMode === 'transaction' || pgbouncerDetected;
  if (requiresUnprepared && options.prepare === true) {
    throw new RangeError(
      'pg-fast cannot enable prepared statements (prepare: true) under transaction pooling or ?pgbouncer=true.',
    );
  }

  const prepare = options.prepare ?? !requiresUnprepared;
  return Object.freeze({
    connectionString,
    poolingMode,
    pgbouncerDetected,
    prepare,
    max,
    ...(options.idleTimeoutSeconds !== undefined
      ? { idleTimeoutSeconds: options.idleTimeoutSeconds }
      : {}),
    ...(options.connectTimeoutSeconds !== undefined
      ? { connectTimeoutSeconds: options.connectTimeoutSeconds }
      : {}),
    ...(options.maxLifetimeSeconds !== undefined
      ? { maxLifetimeSeconds: options.maxLifetimeSeconds }
      : {}),
    ...(options.ssl !== undefined ? { ssl: options.ssl } : {}),
  });
}

type PgFastExecutor = {
  (
    strings: TemplateStringsArray,
    ...values: readonly PgFastParameter[]
  ): postgres.PendingQuery<PgFastRow[]>;
  unsafe(
    query: string,
    parameters?: PgFastParameter[],
  ): postgres.PendingQuery<PgFastRow[]>;
  begin<T>(cb: (sql: postgres.TransactionSql) => T | Promise<T>): Promise<unknown>;
};

function wrapSqlClient(
  sql: PgFastExecutor,
  prepare: boolean,
  poolingMode: PgFastPoolingMode,
  onEnd: (options?: { readonly timeoutSeconds?: number }) => Promise<void>,
): PgFastSqlClient {
  return {
    prepare,
    poolingMode,
    async query<T extends PgFastRow = PgFastRow>(
      strings: TemplateStringsArray,
      ...values: readonly PgFastParameter[]
    ): Promise<readonly T[]> {
      const rows = await sql(strings, ...values);
      return rows as readonly T[];
    },
    async unsafe<T extends PgFastRow = PgFastRow>(
      statement: string,
      parameters: readonly PgFastParameter[] = [],
    ): Promise<readonly T[]> {
      const rows = await sql.unsafe(statement, [...parameters]);
      return rows as readonly T[];
    },
    async begin<T>(work: (tx: PgFastSqlClient) => Promise<T>): Promise<T> {
      return await sql.begin(async (tx) => {
        const txClient = wrapSqlClient(
          tx as PgFastExecutor,
          prepare,
          poolingMode,
          () => Promise.resolve(),
        );
        return await work(txClient);
      }) as T;
    },
    end: onEnd,
    async [Symbol.asyncDispose](): Promise<void> {
      await onEnd({ timeoutSeconds: 0 });
    },
  };
}

/**
 * Creates an opt-in high-throughput `postgres` (`postgres@4.2.0`) SQL client.
 *
 * Automatically disables prepared statements (`prepare: false`) when
 * `poolingMode === 'transaction'` or when `?pgbouncer=true` is present in the
 * connection URI.
 *
 * @param options Connection string and pool tuning options.
 * @returns Closeable {@link PgFastSqlClient} instance.
 * @example
 * ```ts
 * const client = createPgFastClient({
 *   connectionString: 'postgres://postgres:postgres@127.0.0.1:5432/app',
 *   poolingMode: 'transaction',
 * });
 * await client.end({ timeoutSeconds: 0 });
 * ```
 */
export function createPgFastClient(options: PgFastOptions): PgFastSqlClient {
  const resolved = resolvePgFastConfig(options);
  const driver = postgres(stripPgBouncerQueryParam(resolved.connectionString), {
    prepare: resolved.prepare,
    max: resolved.max,
    ...(resolved.idleTimeoutSeconds !== undefined
      ? { idle_timeout: resolved.idleTimeoutSeconds }
      : {}),
    ...(resolved.connectTimeoutSeconds !== undefined
      ? { connect_timeout: resolved.connectTimeoutSeconds }
      : {}),
    ...(resolved.maxLifetimeSeconds !== undefined
      ? { max_lifetime: resolved.maxLifetimeSeconds }
      : {}),
    ...(resolved.ssl !== undefined ? { ssl: resolved.ssl } : {}),
  });

  return wrapSqlClient(
    driver as PgFastExecutor,
    resolved.prepare,
    resolved.poolingMode,
    (endOptions) => driver.end(endOptions ? { timeout: endOptions.timeoutSeconds } : undefined),
  );
}
