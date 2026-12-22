/**
 * @module @netscript/plugin-workers/database/mysql
 *
 * Compiled MySQL 8 Drizzle database space (`ns_workers`), job storage, and
 * worker idempotency store for `@netscript/plugin-workers`.
 *
 * @example
 * ```ts
 * import { nsWorkersSpace } from '@netscript/plugin-workers/database/mysql';
 *
 * console.log(nsWorkersSpace.id, nsWorkersSpace.dialect); // 'ns_workers', 'mysql'
 * ```
 */

import { migrations as emittedMigrations } from './migrations.generated.ts';
import * as schemaTables from './schema.ts';
import {
  type JobDefinitionRow as EmittedJobDefinitionRow,
  type JobExecutionHistoryRow as EmittedJobExecutionHistoryRow,
  space as emittedSpace,
  type TaskDefinitionRow as EmittedTaskDefinitionRow,
} from './space.generated.ts';
import {
  createDrizzleMysqlJobStorage as createJobStorageImpl,
  createDrizzleMysqlWorkerIdempotency as createIdempotencyImpl,
  type DrizzleMysqlJobStorage as JobStorageImpl,
  type DrizzleMysqlWorkerIdempotency as WorkerIdempotencyImpl,
  type DrizzleMysqlWorkerIdempotencyOptions as IdempotencyOptionsImpl,
  type WorkersMysqlSpaceHandle,
} from './store.ts';

/** Ordered SQL migration entry bundled inside `ns_workers`. */
export interface WorkersSpaceMigration {
  /** Unique local migration step identifier. */
  readonly id: string;
  /** Normalized MySQL migration SQL. */
  readonly sql: string;
  /** Lower-case SHA-256 hex digest of `sql`. */
  readonly digest: string;
}

/** Compiled MySQL 8 space descriptor structurally assignable to `DbSpaceDescriptor`. */
export interface WorkersMysqlSpaceDescriptor {
  /** Logical space identifier (`'ns_workers'`). */
  readonly id: string;
  /** Physical SQL dialect (`'mysql'`). */
  readonly dialect: 'mysql';
  /** Physical MySQL table prefix namespace (`'ns_workers__'`). */
  readonly namespace: string;
  /** Drizzle table definitions owned by `ns_workers`. */
  readonly schema: Readonly<Record<string, unknown>>;
  /** Direct space dependencies. */
  readonly dependsOn: readonly string[];
  /** Ordered migration bundle. */
  readonly migrations: readonly WorkersSpaceMigration[];
  /** Required PostgreSQL extensions (always empty on MySQL). */
  readonly extensions: readonly never[];
  /** Declared SQL views. */
  readonly views: readonly never[];
}

/** Compiled MySQL 8 space descriptor for `ns_workers`. */
export const nsWorkersSpace: WorkersMysqlSpaceDescriptor = Object.freeze({
  ...emittedSpace,
  dialect: 'mysql' as const,
  extensions: Object.freeze([]),
  views: Object.freeze([]),
});

/** Drizzle table map for `ns_workers`. */
export const nsWorkersSchema: Readonly<Record<string, unknown>> = Object.freeze({
  ...schemaTables,
});

/** Ordered, SHA-256-digested MySQL 8 migrations for `ns_workers`. */
export const nsWorkersMigrations: readonly WorkersSpaceMigration[] = emittedMigrations;

/** Server storage row type for `ns_workers__job_definitions`. */
export type JobDefinitionRow = EmittedJobDefinitionRow;

/** Server storage row type for `ns_workers__task_definitions`. */
export type TaskDefinitionRow = EmittedTaskDefinitionRow;

/** Server storage row type for `ns_workers__job_execution_history`. */
export type JobExecutionHistoryRow = EmittedJobExecutionHistoryRow;

/** Typed Drizzle MySQL 8 job storage adapter contract. */
export type DrizzleMysqlJobStorage = JobStorageImpl;

/** Typed Drizzle MySQL 8 worker idempotency adapter contract. */
export type DrizzleMysqlWorkerIdempotency = WorkerIdempotencyImpl;

/** Options configuring the Drizzle MySQL 8 worker idempotency store. */
export type DrizzleMysqlWorkerIdempotencyOptions = IdempotencyOptionsImpl;

/** Create a typed Drizzle MySQL 8 `RuntimeJobStoragePort` over `ns_workers`. */
export function createDrizzleMysqlJobStorage(
  space: {
    execute<T>(
      work: (db: unknown) => Promise<T>,
      options?: { readonly signal?: AbortSignal; readonly operationName?: string },
    ): Promise<T>;
  },
): DrizzleMysqlJobStorage {
  return createJobStorageImpl(space as WorkersMysqlSpaceHandle);
}

/** Create a typed Drizzle MySQL 8 `WorkerIdempotencyPort` over `ns_workers__worker_idempotency`. */
export function createDrizzleMysqlWorkerIdempotency(
  space: {
    execute<T>(
      work: (db: unknown) => Promise<T>,
      options?: { readonly signal?: AbortSignal; readonly operationName?: string },
    ): Promise<T>;
  },
  options?: DrizzleMysqlWorkerIdempotencyOptions,
): DrizzleMysqlWorkerIdempotency {
  return createIdempotencyImpl(space as WorkersMysqlSpaceHandle, options);
}
