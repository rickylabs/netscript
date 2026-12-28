/**
 * Database ports for servers and adapters.
 *
 * @example
 * ```ts
 * import type { DbHealthPort } from '@netscript/database/ports';
 * declare const health: DbHealthPort;
 * await health.checkHealth({ timeoutMs: 500 });
 * ```
 *
 * @module
 */

export type {
  DatabaseProvider,
  IsolationLevel,
  TransactionOptions,
} from './transaction-options.ts';

export {
  type DbCapabilities,
  type DbCdcPort,
  type DbConnectionPort,
  type DbDialect,
  type DbHealthPort,
  type DbTelemetryPort,
  type DbTransactionHandle,
  type MigrationPort,
  type SeedPort,
  type TransactionPort,
  TX_BRAND,
} from '../src/ports/kernel.ts';
export type { DbOperations } from '../src/ports/operations.ts';
