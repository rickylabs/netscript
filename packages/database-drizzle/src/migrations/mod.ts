/**
 * Review migration changes before applying them under a target lock.
 *
 * @example
 * ```ts
 * import { migrationDigest } from '@netscript/database-drizzle/migrations';
 * const digest = await migrationDigest('CREATE SCHEMA sales;');
 * ```
 * @module
 */
export {
  createMigrationPort,
  type DrizzleMigrationPort,
} from '../application/create-migration-port.ts';
export { migrationDigest } from '../domain/digest.ts';
export { MigrationStepError } from '../application/migration-step-error.ts';
export type { ConcurrentIndexStatement } from '../domain/migration-mode.ts';
export { splitPostgresSql, splitSqlForDialect } from '../domain/split.ts';
export type { DbOperations, MigrationPort } from '@netscript/database/ports';
export type {
  ApprovedExtension,
  ExtensionInstall,
  ExtensionRequirement,
  ExtensionState,
  MigrationReader,
  MigrationRegistration,
  MigrationSession,
  MigrationSpace,
  MigrationState,
  MigrationStep,
  MigrationStore,
} from '../ports/migration-store.ts';
