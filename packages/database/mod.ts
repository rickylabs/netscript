/**
 * @netscript/database
 *
 * Narrow database ports, browser-safe error contracts, Aspire connection-string helpers,
 * PostgreSQL pool allocation math, and transaction helpers for NetScript.
 *
 * Concrete SQL database composition lives in `@netscript/database-drizzle` and the
 * per-dialect packages (`@netscript/database-drizzle-{postgres,mysql,mssql,turso,sqlite}`).
 *
 * @example
 * ```typescript
 * import { allocateConnections, buildPostgresConnectionString } from '@netscript/database';
 *
 * const url = buildPostgresConnectionString({
 *   host: 'localhost',
 *   port: 5432,
 *   database: 'app',
 *   user: 'app',
 *   password: 'secret',
 * });
 * const limits = allocateConnections({ total: 32, web: 4, relays: 1, relayTotal: 2, reserve: 1 });
 * console.log(url, limits.limitFor('web', 0));
 * ```
 *
 * @module
 */

// ============================================================================
// CONTRACT & NARROW PORT EXPORTS
// ============================================================================

export {
  type DbDriverErrorMapper,
  DbError,
  type DbErrorBoundaryContext,
  type DbErrorCode,
  type DbErrorDetails,
  type DbErrorPhase,
  type DbRpcCode,
  requireRow,
} from './src/contracts/mod.ts';

export {
  type DatabaseProvider,
  type DbCapabilities,
  type DbCdcPort,
  type DbConnectionPort,
  type DbDialect,
  type DbHealthPort,
  type DbOperations,
  type DbTelemetryPort,
  type DbTransactionHandle,
  type IsolationLevel,
  type MigrationPort,
  type SeedPort,
  type TransactionOptions,
  type TransactionPort,
  TX_BRAND,
} from './ports/mod.ts';

export type { TransactionClientPort } from './ports/transaction-client.ts';

// ============================================================================
// CONNECTION BUDGETING
// ============================================================================

export {
  allocateConnections,
  type Allocation,
  type ConnectionPlan,
} from './src/adapters/postgres-connection-allocation.ts';

// ============================================================================
// TRANSACTION HELPERS
// ============================================================================

import type { TransactionOptions } from './ports/transaction-options.ts';
import type { TransactionClientPort } from './ports/transaction-client.ts';

/**
 * Execute operations within an interactive transaction boundary.
 *
 * @param client - Transaction client port exposing `$transaction`
 * @param fn - Callback receiving the transaction-scoped client
 * @param options - Optional isolation level and timeout settings
 * @returns Result of the transaction callback
 *
 * @example
 * ```typescript
 * import { withTransaction } from '@netscript/database';
 * import type { TransactionClientPort } from '@netscript/database/commands';
 *
 * type Model<TData> = { create(args: { data: TData }): Promise<{ id: number }> };
 * declare const client: TransactionClientPort<{
 *   user: Model<{ name: string }>;
 *   order: Model<{ userId: number }>;
 * }>;
 *
 * const result = await withTransaction(client, async (tx) => {
 *   const user = await tx.user.create({ data: { name: 'John' } });
 *   const order = await tx.order.create({ data: { userId: user.id } });
 *   return { user, order };
 * });
 * ```
 */
export function withTransaction<T, TTx>(
  client: TransactionClientPort<TTx>,
  fn: (tx: TTx) => Promise<T>,
  options?: TransactionOptions,
): Promise<T> {
  return client.$transaction(fn, options);
}

// ============================================================================
// CONNECTION HELPERS
// ============================================================================

/**
 * Parse a database URI connection string.
 *
 * Supports PostgreSQL, MSSQL, and MySQL URI connection strings.
 *
 * @param connectionString - Database connection URI
 * @returns Parsed connection details
 */
export function parseConnectionString(connectionString: string): {
  protocol: string;
  host: string;
  port: number;
  database: string;
  user?: string;
  password?: string;
} {
  const url = new URL(connectionString);

  let defaultPort = 5432;
  if (url.protocol === 'sqlserver:' || url.protocol === 'mssql:') {
    defaultPort = 1433;
  } else if (url.protocol === 'mysql:') {
    defaultPort = 3306;
  }

  return {
    protocol: url.protocol.replace(':', ''),
    host: url.hostname,
    port: parseInt(url.port) || defaultPort,
    database: url.pathname.slice(1),
    user: url.username || undefined,
    password: url.password || undefined,
  };
}

/**
 * Build a PostgreSQL URI connection string from parts.
 *
 * @param parts - Connection parts
 * @returns PostgreSQL connection string
 */
export function buildPostgresConnectionString(parts: {
  host: string;
  port?: number;
  database: string;
  user?: string;
  password?: string;
  ssl?: boolean;
}): string {
  const { host, port = 5432, database, user, password, ssl } = parts;
  const auth = user ? (password ? `${user}:${password}@` : `${user}@`) : '';
  const sslParam = ssl ? '?sslmode=require' : '';
  return `postgresql://${auth}${host}:${port}/${database}${sslParam}`;
}

/**
 * Build a SQL Server connection string from parts.
 *
 * @param parts - Connection parts
 * @returns SQL Server connection string
 */
export function buildMssqlConnectionString(parts: {
  host: string;
  port?: number;
  database: string;
  user?: string;
  password?: string;
  instanceName?: string;
  trustServerCertificate?: boolean;
  encrypt?: boolean;
}): string {
  const {
    host,
    port = 1433,
    database,
    user,
    password,
    instanceName,
    trustServerCertificate,
    encrypt,
  } = parts;

  const server = instanceName ? `${host}\\${instanceName}` : `${host}:${port}`;
  const params: string[] = [`Database=${database}`];

  if (user) {
    params.push(`User Id=${user}`);
    if (password) {
      params.push(`Password=${password}`);
    }
  } else {
    params.push('Integrated Security=true');
  }

  if (trustServerCertificate !== undefined) {
    params.push(`TrustServerCertificate=${trustServerCertificate}`);
  }

  if (encrypt !== undefined) {
    params.push(`Encrypt=${encrypt}`);
  }

  return `sqlserver://${server};${params.join(';')}`;
}
