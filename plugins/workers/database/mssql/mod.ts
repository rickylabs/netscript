/**
 * @module @netscript/plugin-workers/database/mssql
 *
 * Compiled SQL Server 2022+ Drizzle database space (`ns_workers`), job storage, and
 * worker idempotency store for `@netscript/plugin-workers`.
 *
 * @example
 * ```ts
 * import { nsWorkersSpace } from '@netscript/plugin-workers/database/mssql';
 *
 * console.log(nsWorkersSpace.id, nsWorkersSpace.dialect); // 'ns_workers', 'mssql'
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
  createDrizzleMssqlJobStorage as createJobStorageImpl,
  createDrizzleMssqlWorkerIdempotency as createIdempotencyImpl,
  type DrizzleMssqlJobStorage as JobStorageImpl,
  type DrizzleMssqlWorkerIdempotency as WorkerIdempotencyImpl,
  type DrizzleMssqlWorkerIdempotencyOptions as IdempotencyOptionsImpl,
  type WorkersMssqlSpaceHandle,
} from './store.ts';

/** Ordered SQL migration entry bundled inside `ns_workers`. */
export interface WorkersSpaceMigration {
  /** Unique local migration step identifier. */
  readonly id: string;
  /** Normalized SQL Server migration SQL. */
  readonly sql: string;
  /** Lower-case SHA-256 hex digest of `sql`. */
  readonly digest: string;
}

/** Compiled SQL Server 2022+ space descriptor structurally assignable to `DbSpaceDescriptor`. */
export interface WorkersMssqlSpaceDescriptor {
  /** Logical space identifier (`'ns_workers'`). */
  readonly id: string;
  /** Physical SQL dialect (`'mssql'`). */
  readonly dialect: 'mssql';
  /** Physical SQL Server schema name (`'ns_workers'`). */
  readonly namespace: string;
  /** Drizzle table definitions owned by `ns_workers`. */
  readonly schema: Readonly<Record<string, unknown>>;
  /** Direct space dependencies. */
  readonly dependsOn: readonly string[];
  /** Ordered migration bundle. */
  readonly migrations: readonly WorkersSpaceMigration[];
  /** Required PostgreSQL extensions (always empty on SQL Server). */
  readonly extensions: readonly never[];
  /** Declared SQL views. */
  readonly views: readonly never[];
}

/** Compiled SQL Server 2022+ space descriptor for `ns_workers`. */
export const nsWorkersSpace: WorkersMssqlSpaceDescriptor = Object.freeze({
  ...emittedSpace,
  dialect: 'mssql' as const,
  extensions: Object.freeze([]),
  views: Object.freeze([]),
});

/** Drizzle table map for `ns_workers`. */
export const nsWorkersSchema: Readonly<Record<string, unknown>> = Object.freeze({
  ...schemaTables,
});

/** Ordered, SHA-256-digested SQL Server migrations for `ns_workers`. */
export const nsWorkersMigrations: readonly WorkersSpaceMigration[] = emittedMigrations;

/** Server storage row type for `[ns_workers].[job_definitions]`. */
export type JobDefinitionRow = EmittedJobDefinitionRow;

/** Server storage row type for `[ns_workers].[task_definitions]`. */
export type TaskDefinitionRow = EmittedTaskDefinitionRow;

/** Server storage row type for `[ns_workers].[job_execution_history]`. */
export type JobExecutionHistoryRow = EmittedJobExecutionHistoryRow;

/** Typed Drizzle SQL Server job storage adapter contract. */
export type DrizzleMssqlJobStorage = JobStorageImpl;

/** Typed Drizzle SQL Server worker idempotency adapter contract. */
export type DrizzleMssqlWorkerIdempotency = WorkerIdempotencyImpl;

/** Options configuring the Drizzle SQL Server worker idempotency store. */
export type DrizzleMssqlWorkerIdempotencyOptions = IdempotencyOptionsImpl;

/** Create a typed Drizzle SQL Server `RuntimeJobStoragePort` over `ns_workers`. */
export function createDrizzleMssqlJobStorage(
  space: {
    execute<T>(
      work: (db: unknown) => Promise<T>,
      options?: { readonly signal?: AbortSignal; readonly operationName?: string },
    ): Promise<T>;
  },
): DrizzleMssqlJobStorage {
  return createJobStorageImpl(space as WorkersMssqlSpaceHandle);
}

/** Create a typed Drizzle SQL Server `WorkerIdempotencyPort` over `[ns_workers].[worker_idempotency]`. */
export function createDrizzleMssqlWorkerIdempotency(
  space: {
    execute<T>(
      work: (db: unknown) => Promise<T>,
      options?: { readonly signal?: AbortSignal; readonly operationName?: string },
    ): Promise<T>;
  },
  options?: DrizzleMssqlWorkerIdempotencyOptions,
): DrizzleMssqlWorkerIdempotency {
  return createIdempotencyImpl(space as WorkersMssqlSpaceHandle, options);
}
