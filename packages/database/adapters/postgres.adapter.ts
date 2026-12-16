/**
 * PostgreSQL Database Adapter
 *
 * Adapter implementation for PostgreSQL using Prisma v7 driver adapters.
 *
 * @module
 */

import type {
  DatabaseAdapter,
  DatabaseConnectionOptions,
  DatabaseConnectionStatus,
} from '../ports/database-client.ts';
import { createPostgresDriverAdapter } from '../src/adapters/postgres-driver-factory.ts';

export {
  allocateConnections,
  type Allocation,
  type ConnectionPlan,
} from '../src/adapters/postgres-connection-allocation.ts';

/**
 * PostgreSQL-specific connection options
 */
export interface PostgresConnectionOptions extends DatabaseConnectionOptions {
  /** Schema to use */
  schema?: string;
  /** Application name for connection tracking */
  applicationName?: string;
  /**
   * Optional override for the Prisma 7 `adapterName` reported on the driver adapter.
   *
   * Defaults to `'@prisma/adapter-pg'`.
   */
  adapterName?: string;
}

/**
 * Connected PostgreSQL driver adapter returned by {@linkcode PostgresDriverAdapter.connect}.
 *
 * Structurally compatible with Prisma 7's `SqlDriverAdapter`.
 */
export interface PostgresConnectedDriverAdapter {
  /** Database provider identity. */
  readonly provider: 'postgres';
  /** Prisma 7 driver adapter package identifier (defaults to `'@prisma/adapter-pg'`). */
  readonly adapterName: string;
  /** Execute a parameterized SQL query and return rows and column metadata. */
  queryRaw(query: {
    sql: string;
    args: Array<unknown>;
    argTypes: Array<{
      // Mirrors `@prisma/driver-adapter-utils` `ArgType['scalarType']` to avoid JSR slow-type
      // leakage from npm types; verify on Prisma upgrades.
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
      dbType?: string;
      arity: 'scalar' | 'list';
    }>;
  }): Promise<{
    columnNames: Array<string>;
    // Mirrors `@prisma/driver-adapter-utils` `ColumnType` (`ColumnTypeEnum`) to avoid JSR
    // slow-type leakage from npm types; verify on Prisma upgrades.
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
    rows: Array<Array<unknown>>;
    lastInsertId?: string;
  }>;
  /** Execute a parameterized SQL statement and return affected row count. */
  executeRaw(query: {
    sql: string;
    args: Array<unknown>;
    argTypes: Array<{
      // Mirrors `@prisma/driver-adapter-utils` `ArgType['scalarType']` to avoid JSR slow-type
      // leakage from npm types; verify on Prisma upgrades.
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
      dbType?: string;
      arity: 'scalar' | 'list';
    }>;
  }): Promise<number>;
  /** Execute a SQL script containing one or more statements. */
  executeScript(script: string): Promise<void>;
  /** Start a database transaction with optional isolation level. */
  startTransaction(
    isolationLevel?:
      | 'READ UNCOMMITTED'
      | 'READ COMMITTED'
      | 'REPEATABLE READ'
      | 'SNAPSHOT'
      | 'SERIALIZABLE',
  ): Promise<{
    readonly provider: 'postgres' | 'mysql' | 'sqlite' | 'sqlserver';
    readonly adapterName: string;
    readonly options: { usePhantomQuery: boolean };
    queryRaw: PostgresConnectedDriverAdapter['queryRaw'];
    executeRaw: PostgresConnectedDriverAdapter['executeRaw'];
    commit(): Promise<void>;
    rollback(): Promise<void>;
    createSavepoint?(name: string): Promise<void>;
    rollbackToSavepoint?(name: string): Promise<void>;
    releaseSavepoint?(name: string): Promise<void>;
  }>;
  /** Return connection details used by Prisma (including `supportsRelationJoins`). */
  getConnectionInfo?(): {
    schemaName?: string;
    maxBindValues?: number;
    supportsRelationJoins: boolean;
  };
  /** Close the underlying connection pool and release resources. */
  dispose(): Promise<void>;
  /** Return the underlying `pg.Pool` driver instance when available. */
  underlyingDriver?(): unknown;
}

/**
 * Public structural type returned by PostgreSQL driver adapter factories.
 *
 * Structurally compatible with Prisma 7's `SqlDriverAdapterFactory` (`provider`,
 * `adapterName`, and `connect`, with optional `connectToShadowDb`) so callers can
 * pass `adapter.getDriverAdapter()` directly to `new PrismaClient({ adapter })`.
 */
export interface PostgresDriverAdapter {
  /** Database provider identity. */
  readonly provider: 'postgres';
  /** Prisma 7 driver adapter package identifier (defaults to `'@prisma/adapter-pg'`). */
  readonly adapterName: string;
  /** Open a Prisma driver connection. */
  connect(): Promise<PostgresConnectedDriverAdapter>;
  /** Open a shadow database connection when supported by the driver. */
  connectToShadowDb?(): Promise<PostgresConnectedDriverAdapter>;
}

/**
 * PostgreSQL Adapter
 *
 * Creates and manages PostgreSQL connections using Prisma's pg driver adapter.
 *
 * @example
 * ```typescript
 * import { PostgresAdapter } from '@netscript/database/adapters/postgres';
 * import { PrismaClient } from '@database';
 *
 * const adapter = new PostgresAdapter({
 *   connectionString: 'postgresql://user:pass@localhost:5432/mydb',
 * });
 *
 * const client = new PrismaClient({ adapter: adapter.getDriverAdapter() });
 * ```
 */
export class PostgresAdapter<
  TClient extends {
    $connect(): Promise<void>;
    $disconnect(): Promise<void>;
    $queryRaw: unknown;
    $queryRawUnsafe: unknown;
    $executeRaw: unknown;
    $executeRawUnsafe: unknown;
  },
> implements DatabaseAdapter<TClient> {
  /** Database provider identity for status reporting. */
  readonly provider = 'postgres' as const;

  private client: TClient | null = null;
  private driverAdapter: PostgresDriverAdapter | null = null;
  private readonly options: PostgresConnectionOptions;
  private lastConnected?: Date;

  /**
   * Create a PostgreSQL adapter from connection options.
   *
   * @param options - PostgreSQL connection options.
   */
  constructor(options: PostgresConnectionOptions) {
    this.options = options;
  }

  /**
   * Get the Prisma driver adapter for use in client initialization.
   *
   * Forwards `poolSize` (as `pg.PoolConfig.max`), `timeout` (as `connectionTimeoutMillis`),
   * `applicationName` (as `application_name`), `schema`, and `adapterName` cleanly to
   * `@prisma/adapter-pg`.
   */
  getDriverAdapter(): PostgresDriverAdapter {
    if (!this.driverAdapter) {
      const connectionString = this.buildConnectionString();
      this.driverAdapter = createPostgresDriverAdapter(connectionString, this.options);
    }
    return this.driverAdapter;
  }

  /**
   * Set the Prisma client instance
   * Call this after creating the PrismaClient with the driver adapter
   */
  setClient(client: TClient): void {
    this.client = client;
  }

  /** Return the configured Prisma client instance. */
  getClient(): TClient {
    if (!this.client) {
      throw new Error(
        'PostgreSQL client not initialized. Call setClient() with your PrismaClient instance.',
      );
    }
    return this.client;
  }

  /** Open the configured Prisma client connection. */
  async connect(): Promise<void> {
    if (!this.client) {
      throw new Error('PostgreSQL client not set. Call setClient() first.');
    }
    await this.client.$connect();
    this.lastConnected = new Date();
  }

  /** Close the configured Prisma client connection. */
  async disconnect(): Promise<void> {
    if (this.client) {
      await this.client.$disconnect();
    }
  }

  /** Probe the database connection with a lightweight query. */
  async healthCheck(): Promise<boolean> {
    try {
      const client = this.getClient();
      // Use type assertion for raw query
      const $queryRaw = client.$queryRaw as (
        strings: TemplateStringsArray,
        ...values: unknown[]
      ) => Promise<unknown>;
      await $queryRaw`SELECT 1`;
      return true;
    } catch {
      return false;
    }
  }

  /** Return a status snapshot for the current database connection. */
  async getStatus(): Promise<DatabaseConnectionStatus> {
    const healthy = await this.healthCheck();
    return {
      connected: healthy,
      provider: this.provider,
      database: this.options.database,
      host: this.options.host,
      lastConnected: this.lastConnected,
      error: healthy ? undefined : 'Connection failed',
    };
  }

  /** Execute a raw query through the configured Prisma client. */
  executeRaw<T = unknown>(query: string, ...params: unknown[]): Promise<T> {
    const client = this.getClient();
    const $queryRawUnsafe = client.$queryRawUnsafe as (
      query: string,
      ...params: unknown[]
    ) => Promise<T>;
    return $queryRawUnsafe(query, ...params);
  }

  /** Execute an unsafe raw command through the configured Prisma client. */
  executeRawUnsafe<T = unknown>(query: string, ...params: unknown[]): Promise<T> {
    const client = this.getClient();
    const $executeRawUnsafe = client.$executeRawUnsafe as (
      query: string,
      ...params: unknown[]
    ) => Promise<T>;
    return $executeRawUnsafe(query, ...params);
  }

  /**
   * Build connection string from options
   */
  private buildConnectionString(): string {
    if (this.options.connectionString) {
      return this.options.connectionString;
    }

    const { host, port = 5432, database, username, password, ssl, schema, applicationName } =
      this.options;

    if (!host || !database) {
      throw new Error('PostgreSQL connection requires host and database');
    }

    const auth = username ? (password ? `${username}:${password}@` : `${username}@`) : '';
    const params = new URLSearchParams();

    if (ssl === true || ssl === 'require') {
      params.set('sslmode', 'require');
    } else if (ssl === 'prefer') {
      params.set('sslmode', 'prefer');
    }

    if (schema) {
      params.set('schema', schema);
    }

    if (applicationName) {
      params.set('application_name', applicationName);
    }

    const queryString = params.toString();
    return `postgresql://${auth}${host}:${port}/${database}${queryString ? '?' + queryString : ''}`;
  }
}

/**
 * Create a PostgreSQL adapter
 */
export function createPostgresAdapter<
  TClient extends {
    $connect(): Promise<void>;
    $disconnect(): Promise<void>;
    $queryRaw: unknown;
    $queryRawUnsafe: unknown;
    $executeRaw: unknown;
    $executeRawUnsafe: unknown;
  },
>(options: PostgresConnectionOptions): PostgresAdapter<TClient> {
  return new PostgresAdapter<TClient>(options);
}

export type {
  DatabaseAdapter,
  DatabaseConnectionOptions,
  DatabaseConnectionStatus,
  DatabaseProvider,
} from '../ports/database-client.ts';
