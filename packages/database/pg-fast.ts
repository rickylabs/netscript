/**
 * @module @netscript/database/pg-fast
 *
 * Opt-in high-throughput PostgreSQL client powered by `postgres` (`postgres@4.3.0`)
 * with PgBouncer transaction-mode safety guards (`prepare: false`).
 *
 * @example
 * ```ts
 * import { createPgFastClient } from '@netscript/database/pg-fast';
 *
 * const sql = createPgFastClient({
 *   connectionString: 'postgres://user:pass@localhost:6432/app?pgbouncer=true',
 * });
 * await sql.end();
 * ```
 */

export {
  createPgFastClient,
  type PgFastOptions,
  type PgFastParameter,
  type PgFastPoolingMode,
  type PgFastResolvedConfig,
  type PgFastRow,
  type PgFastSqlClient,
  type PgFastSslOption,
  resolvePgFastConfig,
} from './src/adapters/pg-fast.ts';
