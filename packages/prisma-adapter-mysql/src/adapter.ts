/**
 * Prisma MySQL Driver Adapter for Deno
 *
 * This adapter allows Prisma to use the dynamically imported npm
 * `mysql2/promise` driver instead of the npm `mariadb` package.
 *
 * It runs on Deno deployments that provide npm resolution and Node-compatible socket APIs.
 *
 * @module
 */

import type {
  ConnectionInfo,
  IsolationLevel,
  SqlDriverAdapter,
  SqlQuery,
  SqlQueryable,
  SqlResultSet,
  Transaction,
  TransactionOptions,
} from '@prisma/driver-adapter-utils';
import { Debug, DriverAdapterError } from '@prisma/driver-adapter-utils';
import type { QueryOptions } from 'mysql2/promise';

import {
  mapArg,
  mapColumnType,
  mapRowArray,
  MySqlColumnType,
  type MySqlFieldInfo,
} from './conversion.ts';
import { convertDriverError, isConnectionError } from './errors.ts';
import {
  DEFAULT_ALLOW_PUBLIC_KEY_RETRIEVAL,
  DEFAULT_MYSQL_POOL_SIZE,
  toMysql2PoolOptions,
} from './pool-options.ts';
import { isResultReturningSql } from './sql-detection.ts';
import type { MySqlCapabilities, MySqlConnectionConfig, PrismaMySqlOptions } from './types.ts';

export {
  DEFAULT_ALLOW_PUBLIC_KEY_RETRIEVAL,
  DEFAULT_MYSQL_POOL_SIZE,
  isResultReturningSql,
  toMysql2PoolOptions,
};

const PACKAGE_NAME = '@netscript/prisma-adapter-mysql';
const debug = Debug('prisma:driver-adapter:deno-mysql');

type ConnectionErrorNotifier = (error: unknown) => void;

function notifyConnectionError(
  options: PrismaMySqlOptions | undefined,
  error: unknown,
): void {
  if (!options?.onConnectionError || !isConnectionError(error)) {
    return;
  }

  try {
    options.onConnectionError(error as Error);
  } catch (callbackError) {
    debug('onConnectionError callback failed: %O', callbackError);
  }
}

function createConnectionErrorNotifier(
  options: PrismaMySqlOptions | undefined,
): ConnectionErrorNotifier {
  return (error: unknown): void => notifyConnectionError(options, error);
}

/**
 * Normalized result returned by the internal mysql2 queryable wrapper.
 */
export interface MysqlQueryResult {
  rows: unknown[][];
  fields: MySqlFieldInfo[];
}

interface MysqlQueryableClient {
  query(sql: string, values?: readonly unknown[]): Promise<MysqlQueryResult>;
  execute(
    sql: string,
    values?: readonly unknown[],
  ): Promise<Mysql2ExecuteResult & { rows?: unknown[] }>;
}

interface MysqlPoolClient extends MysqlQueryableClient {
  connect(): Promise<MysqlPoolClient>;
  useConnection<T>(fn: (connection: MysqlQueryableClient) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}

interface Mysql2ExecuteResult {
  affectedRows?: number;
  insertId?: number | bigint;
  lastInsertId?: number | bigint;
}

interface Mysql2Queryable {
  query(
    sqlOrOptions: string | QueryOptions,
    values?: readonly unknown[],
  ): Promise<readonly [unknown, readonly unknown[]]>;
  execute(
    sql: string,
    values?: readonly unknown[],
  ): Promise<readonly [unknown, readonly unknown[]]>;
}

/**
 * Minimal structural shape of a `mysql2/promise` pool connection.
 */
export interface Mysql2PoolConnectionLike extends Mysql2Queryable {
  release(): void;
}

/**
 * Minimal structural shape of a `mysql2/promise` pool.
 */
export interface Mysql2PoolLike extends Mysql2Queryable {
  getConnection(): Promise<Mysql2PoolConnectionLike>;
  end(): Promise<void>;
}

/**
 * Simple deferred promise for synchronization
 */
class Deferred<T> {
  promise: Promise<T>;
  resolve!: (value: T) => void;
  reject!: (reason?: unknown) => void;

  constructor() {
    this.promise = new Promise((resolve, reject) => {
      this.resolve = resolve;
      this.reject = reject;
    });
  }
}

/**
 * Internal interface for query results with metadata
 */
interface QueryResultWithMeta {
  rows: unknown[][];
  fields?: MySqlFieldInfo[];
  affectedRows?: number;
  lastInsertId?: number | bigint;
}

/**
 * Base queryable class implementing common query logic.
 */
class MySqlQueryable<TClient extends MysqlQueryableClient> implements SqlQueryable {
  readonly provider: 'mysql' = 'mysql';
  readonly adapterName: string = PACKAGE_NAME;

  constructor(
    protected client: TClient,
    protected getFields?: () => MySqlFieldInfo[] | undefined,
    protected readonly notifyConnectionError: ConnectionErrorNotifier = () => {},
  ) {}

  /**
   * Execute a raw SQL query and return results.
   */
  async queryRaw(query: SqlQuery): Promise<SqlResultSet> {
    const tag = '[js::query_raw]';
    debug(`${tag} %O`, query);

    const result = await this.performIO(query);

    const fields = result.fields ?? [];
    const columnNames = fields.map((f) => f.name);
    const columnTypes = fields.map(mapColumnType);

    // Map positional array rows returned by mysql2 (`rowsAsArray: true`)
    const rows = (result.rows ?? []).map((row) => mapRowArray(row, fields));

    return {
      columnNames,
      columnTypes,
      rows,
      lastInsertId: result.lastInsertId?.toString(),
    };
  }

  /**
   * Execute a raw SQL statement and return affected row count.
   */
  async executeRaw(query: SqlQuery): Promise<number> {
    const tag = '[js::execute_raw]';
    debug(`${tag} %O`, query);

    const result = await this.performIO(query);
    return result.affectedRows ?? 0;
  }

  /**
   * Perform the actual database I/O.
   */
  protected async performIO(query: SqlQuery): Promise<QueryResultWithMeta> {
    const { sql, args, argTypes } = query;

    try {
      // Map arguments to appropriate MySQL format
      const values = args.map((arg: unknown, i: number) => mapArg(arg, argTypes[i]));

      // The normalized client uses query() for result-returning statements (including
      // WITH ... SELECT CTEs) and execute() for statements that report affected rows.
      if (isResultReturningSql(sql)) {
        const { rows, fields } = await this.client.query(sql, values);

        return {
          rows,
          fields,
          affectedRows: 0,
        };
      } else {
        // execute() returns { affectedRows, lastInsertId }
        const result = await this.client.execute(sql, values) as {
          affectedRows?: number;
          lastInsertId?: number | bigint;
        };

        return {
          rows: [],
          fields: [],
          affectedRows: result.affectedRows ?? 0,
          lastInsertId: result.lastInsertId,
        };
      }
    } catch (e) {
      this.onError(e);
    }
  }

  /**
   * Handle errors from the database driver.
   */
  protected onError(error: unknown): never {
    debug('Error in performIO: %O', error);
    this.notifyConnectionError(error);
    throw new DriverAdapterError(convertDriverError(error));
  }
}

/**
 * Transaction implementation for MySQL.
 */
class MySqlTransaction extends MySqlQueryable<MysqlQueryableClient> implements Transaction {
  readonly options: TransactionOptions;
  private committed = false;
  private rolledBack = false;

  constructor(
    private conn: MysqlQueryableClient,
    options: TransactionOptions,
    private cleanup?: () => void,
    notifyConnectionError: ConnectionErrorNotifier = () => {},
  ) {
    super(conn, undefined, notifyConnectionError);
    this.options = options;
  }

  /**
   * Commit the transaction.
   */
  async commit(): Promise<void> {
    debug('[js::commit]');

    if (this.committed || this.rolledBack) {
      return;
    }

    try {
      await this.conn.execute('COMMIT');
      this.committed = true;
    } catch (error) {
      this.notifyConnectionError(error);
      throw error;
    } finally {
      this.cleanup?.();
    }
  }

  /**
   * Rollback the transaction.
   */
  async rollback(): Promise<void> {
    debug('[js::rollback]');

    if (this.committed || this.rolledBack) {
      return;
    }

    try {
      await this.conn.execute('ROLLBACK');
      this.rolledBack = true;
    } catch (error) {
      this.notifyConnectionError(error);
      throw error;
    } finally {
      this.cleanup?.();
    }
  }
}

/**
 * Main MySQL driver adapter for Prisma.
 *
 * This adapter wraps the normalized mysql2 pool client and implements Prisma's
 * `SqlDriverAdapter` interface. Applications receive it through
 * {@linkcode PrismaMySqlAdapterFactory.connect} rather than constructing it directly.
 */
export class PrismaMySqlAdapter extends MySqlQueryable<MysqlPoolClient>
  implements SqlDriverAdapter {
  constructor(
    client: MysqlPoolClient,
    private readonly capabilities: MySqlCapabilities,
    private readonly options: PrismaMySqlOptions | undefined = undefined,
  ) {
    super(client, undefined, createConnectionErrorNotifier(options));
  }

  /**
   * Execute a trusted SQL script.
   */
  async executeScript(script: string): Promise<void> {
    try {
      await this.client.query(script);
    } catch (error) {
      this.notifyConnectionError(error);
      throw error;
    }
  }

  /**
   * Get connection information.
   */
  getConnectionInfo(): ConnectionInfo {
    return {
      schemaName: this.options?.database,
      supportsRelationJoins: this.capabilities.supportsRelationJoins,
    };
  }

  /**
   * Start a new transaction.
   *
   * This implementation uses a deferred pattern to hold the connection
   * from the pool until the transaction is committed or rolled back.
   */
  async startTransaction(isolationLevel?: IsolationLevel): Promise<MySqlTransaction> {
    const options: TransactionOptions = {
      usePhantomQuery: false,
    };

    const tag = '[js::startTransaction]';
    debug('%s options: %O', tag, options);

    const client = this.client;

    // Deferred to signal when we have the connection ready
    const connectionReady = new Deferred<MysqlQueryableClient>();
    // Deferred to signal when the transaction should end (release connection)
    const transactionEnd = new Deferred<void>();

    // Start the connection lifecycle in the background
    const connectionLifecycle = client.useConnection(async (conn: MysqlQueryableClient) => {
      try {
        // Set isolation level if specified
        if (isolationLevel) {
          await conn.execute(`SET TRANSACTION ISOLATION LEVEL ${isolationLevel}`);
        }

        // Begin transaction
        await conn.execute('BEGIN');
        debug('%s BEGIN executed, connection ready', tag);

        // Signal that connection is ready
        connectionReady.resolve(conn);

        // Wait until the transaction ends (commit or rollback called)
        await transactionEnd.promise;
        debug('%s Transaction ended, releasing connection', tag);
      } catch (error) {
        connectionReady.reject(error);
        throw error;
      }
    });

    // Handle errors from the connection lifecycle
    connectionLifecycle.catch((error: unknown) => {
      debug('%s Connection lifecycle error: %O', tag, error);
      this.notifyConnectionError(error);
      // If connection wasn't ready yet, reject it
      connectionReady.reject(error);
    });

    // Wait for the connection to be ready
    const conn = await connectionReady.promise;

    // Create cleanup function that ends the transaction lifecycle
    const cleanup = () => {
      transactionEnd.resolve();
    };

    // Create and return the transaction object
    return new MySqlTransaction(conn, options, cleanup, this.notifyConnectionError);
  }

  /**
   * Dispose of the adapter and close connections.
   */
  async dispose(): Promise<void> {
    try {
      await this.client.close();
    } catch (error) {
      this.notifyConnectionError(error);
      throw error;
    }
  }

  /**
   * Get the underlying driver client.
   */
  underlyingDriver(): MysqlPoolClient {
    return this.client;
  }
}

/**
 * Query shape accepted by the Prisma MySQL adapter.
 */
export interface PrismaMySqlQuery {
  /** SQL statement to execute. */
  sql: string;
  /** Positional query arguments. */
  args: unknown[];
  /** Prisma argument metadata for each argument. */
  argTypes: Array<{
    /**
     * Prisma scalar type name.
     *
     * Mirrors `@prisma/driver-adapter-utils` `ArgType['scalarType']` to avoid JSR slow-type
     * leakage from npm types; verify on Prisma upgrades.
     */
    scalarType:
      | 'string'
      | 'int'
      | 'bigint'
      | 'float'
      | 'decimal'
      | 'boolean'
      | 'enum'
      | 'uuid'
      | 'json'
      | 'datetime'
      | 'bytes'
      | 'unknown';
    /** Database-specific type name. */
    dbType?: string;
    /** Whether the argument is a scalar or list. */
    arity: 'scalar' | 'list';
  }>;
}

/**
 * Result set returned by Prisma MySQL raw queries.
 */
export interface PrismaMySqlResultSet {
  /** Column names in result order. */
  columnNames: string[];
  /**
   * Prisma 7 column types in result order.
   *
   * Mirrors `@prisma/driver-adapter-utils` `ColumnType` (`ColumnTypeEnum`) to avoid JSR slow-type
   * leakage from npm types; verify on Prisma upgrades.
   */
  columnTypes: Array<
    | 0
    | 1
    | 2
    | 3
    | 4
    | 5
    | 6
    | 7
    | 8
    | 9
    | 10
    | 11
    | 12
    | 13
    | 14
    | 15
    | 64
    | 65
    | 66
    | 67
    | 68
    | 69
    | 70
    | 71
    | 72
    | 73
    | 74
    | 75
    | 76
    | 77
    | 78
    | 128
  >;
  /** Result rows in column order. */
  rows: unknown[][];
  /** Last inserted ID when reported by MySQL. */
  lastInsertId?: string;
}

/**
 * Transaction isolation levels accepted by the MySQL adapter.
 */
export type PrismaMySqlIsolationLevel =
  | 'READ UNCOMMITTED'
  | 'READ COMMITTED'
  | 'REPEATABLE READ'
  | 'SNAPSHOT'
  | 'SERIALIZABLE';

/**
 * Connection details reported to Prisma.
 */
export interface PrismaMySqlConnectionInfo {
  /** Database schema name. */
  schemaName?: string;
  /** Whether the server supports relation joins. */
  supportsRelationJoins: boolean;
}

/**
 * Options associated with a connected MySQL transaction.
 */
export interface PrismaMySqlTransactionOptions {
  /** Whether Prisma should issue a phantom query for transaction coordination. */
  usePhantomQuery: boolean;
}

/**
 * Connected transaction adapter returned by `startTransaction`.
 */
export interface PrismaMySqlTransactionAdapter {
  /** Database provider identity. */
  readonly provider: 'mysql';
  /** Adapter package name. */
  readonly adapterName: string;
  /** Prisma transaction options associated with this transaction. */
  readonly options: PrismaMySqlTransactionOptions;
  /** Execute a raw SQL query. */
  queryRaw(query: PrismaMySqlQuery): Promise<PrismaMySqlResultSet>;
  /** Execute a raw SQL statement and return affected rows. */
  executeRaw(query: PrismaMySqlQuery): Promise<number>;
  /** Commit the transaction. */
  commit(): Promise<void>;
  /** Roll back the transaction. */
  rollback(): Promise<void>;
}

/**
 * Connected MySQL adapter returned by {@linkcode PrismaMySqlAdapterFactory.connect}.
 */
export interface PrismaMySqlConnectedAdapter {
  /** Database provider identity. */
  readonly provider: 'mysql';
  /** Adapter package name. */
  readonly adapterName: string;
  /** Execute a raw SQL query. */
  queryRaw(query: PrismaMySqlQuery): Promise<PrismaMySqlResultSet>;
  /** Execute a raw SQL statement and return affected rows. */
  executeRaw(query: PrismaMySqlQuery): Promise<number>;
  /** Execute a trusted SQL script. */
  executeScript(script: string): Promise<void>;
  /** Return connection details used by Prisma. */
  getConnectionInfo(): PrismaMySqlConnectionInfo;
  /** Start a transaction. */
  startTransaction(
    isolationLevel?: PrismaMySqlIsolationLevel,
  ): Promise<PrismaMySqlTransactionAdapter>;
  /** Close the underlying driver resources. */
  dispose(): Promise<void>;
  /** Return the underlying driver object. */
  underlyingDriver(): unknown;
}

/**
 * Factory for creating Prisma MySQL adapter instances.
 */
export class PrismaMySqlAdapterFactory {
  /** Database provider identity. */
  readonly provider: 'mysql' = 'mysql';
  /** Adapter package name. */
  readonly adapterName: string = PACKAGE_NAME;

  #capabilities?: MySqlCapabilities;
  #config: MySqlConnectionConfig;
  #options?: PrismaMySqlOptions;

  /**
   * Create a MySQL adapter factory.
   *
   * @param config - MySQL connection configuration.
   * @param options - Adapter options passed to Prisma.
   */
  constructor(config: MySqlConnectionConfig, options?: PrismaMySqlOptions) {
    this.#config = config;
    this.#options = {
      ...options,
      database: options?.database ?? config.db,
    };
  }

  /**
   * Connect to the database and create an adapter instance.
   */
  async connect(): Promise<PrismaMySqlConnectedAdapter> {
    const { createPool } = await import('mysql2/promise');

    let client: MysqlPoolClient;
    try {
      const pool = createPool(toMysql2PoolOptions(this.#config));
      if (!isMysql2PoolLike(pool)) {
        throw new TypeError(
          'mysql2 promise pool does not expose query, execute, getConnection, and end methods',
        );
      }
      client = createMysql2Client(pool);
    } catch (error) {
      // Add context to pool construction and connection configuration errors.
      if (error instanceof Error && error.message.includes('connect')) {
        throw new Error(
          `Failed to connect to MySQL database: ${error.message}`,
        );
      }
      throw error;
    }

    // Detect server capabilities
    if (this.#capabilities === undefined) {
      this.#capabilities = await getCapabilities(client, this.#options);
    }

    return new PrismaMySqlAdapter(
      client,
      this.#capabilities,
      this.#options,
    );
  }
}

/**
 * Wrap a `mysql2/promise` pool into the internal normalized pool client.
 *
 * Uses per-query `rowsAsArray: true` and preserves mysql2's real `[rows, fields]` metadata.
 * This export is an internal source-level test seam and is not re-exported from the package root.
 */
export function createMysql2Client(pool: Mysql2PoolLike): MysqlPoolClient {
  return {
    connect(): Promise<MysqlPoolClient> {
      return Promise.resolve(this);
    },
    async query(sql: string, values?: readonly unknown[]): Promise<MysqlQueryResult> {
      const [rows, fields] = await pool.query(
        { sql, rowsAsArray: true },
        [...(values ?? [])],
      );
      return normalizeMysql2QueryResult(rows, fields);
    },
    async execute(
      sql: string,
      values?: readonly unknown[],
    ): Promise<Mysql2ExecuteResult & { rows?: unknown[] }> {
      const params = [...(values ?? [])];
      const [result] = shouldUseTextProtocolForExecute(sql)
        ? await pool.query(sql, params)
        : await pool.execute(sql, params);
      return {
        affectedRows: hasExecutionMetadata(result) ? result.affectedRows : undefined,
        lastInsertId: hasExecutionMetadata(result) ? result.insertId : undefined,
      };
    },
    async useConnection<T>(
      fn: (conn: MysqlQueryableClient) => Promise<T>,
    ): Promise<T> {
      const connection = await pool.getConnection();
      try {
        if (!isMysql2Queryable(connection)) {
          throw new TypeError(
            'mysql2 promise pool connection does not expose query and execute methods',
          );
        }
        return await fn(createMysql2Connection(connection));
      } finally {
        connection.release();
      }
    },
    async close(): Promise<void> {
      await pool.end();
    },
  };
}

function createMysql2Connection(connection: Mysql2PoolConnectionLike): MysqlQueryableClient {
  return {
    async query(sql: string, values?: readonly unknown[]): Promise<MysqlQueryResult> {
      const [rows, fields] = await connection.query(
        { sql, rowsAsArray: true },
        [...(values ?? [])],
      );
      return normalizeMysql2QueryResult(rows, fields);
    },
    async execute(
      sql: string,
      values?: readonly unknown[],
    ): Promise<Mysql2ExecuteResult & { rows?: unknown[] }> {
      const params = [...(values ?? [])];
      const [result] = shouldUseTextProtocolForExecute(sql)
        ? await connection.query(sql, params)
        : await connection.execute(sql, params);
      return {
        affectedRows: hasExecutionMetadata(result) ? result.affectedRows : undefined,
        lastInsertId: hasExecutionMetadata(result) ? result.insertId : undefined,
      };
    },
  };
}

function shouldUseTextProtocolForExecute(sql: string): boolean {
  const upper = sql.trimStart().toUpperCase();
  return upper.startsWith('BEGIN') ||
    upper.startsWith('START TRANSACTION') ||
    upper.startsWith('COMMIT') ||
    upper.startsWith('ROLLBACK') ||
    upper.startsWith('SET TRANSACTION') ||
    upper.startsWith('SAVEPOINT') ||
    upper.startsWith('RELEASE SAVEPOINT');
}

function normalizeMysql2QueryResult(
  rawRows: unknown,
  rawFields: readonly unknown[] | undefined,
): MysqlQueryResult {
  const rows: unknown[][] = Array.isArray(rawRows)
    ? rawRows.filter((row): row is unknown[] => Array.isArray(row))
    : [];
  const fields: MySqlFieldInfo[] = Array.isArray(rawFields)
    ? rawFields.filter(isRecord).map(normalizeFieldPacket)
    : [];
  return { rows, fields };
}

function normalizeFieldPacket(field: Record<string, unknown>): MySqlFieldInfo {
  const name = typeof field.name === 'string' ? field.name : '';
  const fieldType = typeof field.columnType === 'number'
    ? field.columnType
    : typeof field.type === 'number'
    ? field.type
    : MySqlColumnType.VAR_STRING;
  const fieldFlag = typeof field.flags === 'number' ? field.flags : 0;
  const encoding = typeof field.characterSet === 'number'
    ? field.characterSet
    : typeof field.charsetNr === 'number'
    ? field.charsetNr
    : 0;
  const fieldLen = typeof field.columnLength === 'number'
    ? field.columnLength
    : typeof field.length === 'number'
    ? field.length
    : 0;
  const decimals = typeof field.decimals === 'number' ? field.decimals : 0;

  return {
    catalog: '',
    schema: '',
    table: '',
    originTable: '',
    name,
    originName: '',
    encoding,
    fieldLen,
    fieldType,
    fieldFlag,
    decimals,
    defaultVal: '',
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isMysql2Queryable(value: unknown): value is Mysql2Queryable {
  return isRecord(value) && typeof value.query === 'function' &&
    typeof value.execute === 'function';
}

function isMysql2PoolLike(value: unknown): value is Mysql2PoolLike {
  return isRecord(value) &&
    typeof value.query === 'function' &&
    typeof value.execute === 'function' &&
    typeof value.getConnection === 'function' &&
    typeof value.end === 'function';
}

function hasExecutionMetadata(
  value: unknown,
): value is { affectedRows: number; insertId: number | bigint } {
  return isRecord(value) && typeof value.affectedRows === 'number' &&
    (typeof value.insertId === 'number' || typeof value.insertId === 'bigint');
}

/**
 * Detect MySQL server capabilities.
 */
export async function getCapabilities(
  client: MysqlQueryableClient,
  options: PrismaMySqlOptions | undefined = undefined,
): Promise<MySqlCapabilities> {
  const tag = '[js::getCapabilities]';

  try {
    const result = await client.query('SELECT VERSION() as version');
    const version = result.rows[0]?.[0];

    debug(`${tag} MySQL version: %s`, version);

    const capabilities = inferCapabilities(version);
    debug(`${tag} Inferred capabilities: %O`, capabilities);

    return capabilities;
  } catch (e) {
    debug(`${tag} Error while checking capabilities: %O`, e);
    notifyConnectionError(options, e);
    return { supportsRelationJoins: false };
  }
}

/**
 * Infer server capabilities from version string.
 */
export function inferCapabilities(version: unknown): MySqlCapabilities {
  if (typeof version !== 'string') {
    return { supportsRelationJoins: false };
  }

  const [versionStr, suffix] = version.split('-');
  const [major, minor, patch] = versionStr.split('.').map((n) => parseInt(n, 10));

  // No relation-joins support for mysql < 8.0.13 or mariadb
  const isMariaDB = suffix?.toLowerCase()?.includes('mariadb') ?? false;
  const supportsRelationJoins = !isMariaDB &&
    (major > 8 ||
      (major === 8 && (minor > 0 || (minor === 0 && patch >= 13))));

  return { supportsRelationJoins };
}

// Export the factory as the main export name
export { PrismaMySqlAdapterFactory as PrismaMySql };
