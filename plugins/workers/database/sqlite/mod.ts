/**
 * @module @netscript/plugin-workers/database/sqlite
 *
 * Compiled SQLite and Turso Drizzle database spaces (`ns_workers`), job storage, and
 * worker idempotency store for `@netscript/plugin-workers`.
 *
 * Exports both `nsWorkersSpace` (`dialect: 'sqlite'`) and `nsWorkersTursoSpace` (`dialect: 'turso'`)
 * sharing the same `sqliteTable` schema and migrations.
 *
 * @example
 * ```ts
 * import { nsWorkersSpace, nsWorkersTursoSpace } from '@netscript/plugin-workers/database/sqlite';
 *
 * console.log(nsWorkersSpace.dialect, nsWorkersTursoSpace.dialect); // 'sqlite', 'turso'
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
  createDrizzleSqliteJobStorage as createJobStorageImpl,
  createDrizzleSqliteWorkerIdempotency as createIdempotencyImpl,
  type DrizzleSqliteJobStorage as JobStorageImpl,
  type DrizzleSqliteWorkerIdempotency as WorkerIdempotencyImpl,
  type DrizzleSqliteWorkerIdempotencyOptions as IdempotencyOptionsImpl,
  type WorkersSqliteSpaceHandle,
} from './store.ts';

/** Ordered SQL migration entry bundled inside `ns_workers`. */
export interface WorkersSpaceMigration {
  /** Unique local migration step identifier. */
  readonly id: string;
  /** Normalized SQLite/Turso migration SQL. */
  readonly sql: string;
  /** Lower-case SHA-256 hex digest of `sql`. */
  readonly digest: string;
}

/** Compiled SQLite space descriptor structurally assignable to `DbSpaceDescriptor`. */
export interface WorkersSqliteSpaceDescriptor {
  /** Logical space identifier (`'ns_workers'`). */
  readonly id: string;
  /** Physical SQL dialect (`'sqlite'`). */
  readonly dialect: 'sqlite';
  /** Physical SQLite table prefix namespace (`'ns_workers__'`). */
  readonly namespace: string;
  /** Drizzle table definitions owned by `ns_workers`. */
  readonly schema: Readonly<Record<string, unknown>>;
  /** Direct space dependencies. */
  readonly dependsOn: readonly string[];
  /** Ordered migration bundle. */
  readonly migrations: readonly WorkersSpaceMigration[];
  /** Required PostgreSQL extensions (always empty on SQLite). */
  readonly extensions: readonly never[];
  /** Declared SQL views. */
  readonly views: readonly never[];
}

/** Compiled Turso space descriptor structurally assignable to `DbSpaceDescriptor`. */
export interface WorkersTursoSpaceDescriptor {
  /** Logical space identifier (`'ns_workers'`). */
  readonly id: string;
  /** Physical SQL dialect (`'turso'`). */
  readonly dialect: 'turso';
  /** Physical Turso table prefix namespace (`'ns_workers__'`). */
  readonly namespace: string;
  /** Drizzle table definitions owned by `ns_workers`. */
  readonly schema: Readonly<Record<string, unknown>>;
  /** Direct space dependencies. */
  readonly dependsOn: readonly string[];
  /** Ordered migration bundle. */
  readonly migrations: readonly WorkersSpaceMigration[];
  /** Required PostgreSQL extensions (always empty on Turso). */
  readonly extensions: readonly never[];
  /** Declared SQL views. */
  readonly views: readonly never[];
}

/** Compiled SQLite space descriptor for `ns_workers`. */
export const nsWorkersSpace: WorkersSqliteSpaceDescriptor = Object.freeze({
  ...emittedSpace,
  dialect: 'sqlite' as const,
  extensions: Object.freeze([]),
  views: Object.freeze([]),
});

/** Compiled Turso space descriptor for `ns_workers` sharing SQLite tables and migrations. */
export const nsWorkersTursoSpace: WorkersTursoSpaceDescriptor = Object.freeze({
  ...emittedSpace,
  dialect: 'turso' as const,
  extensions: Object.freeze([]),
  views: Object.freeze([]),
});

/** Drizzle table map for `ns_workers`. */
export const nsWorkersSchema: Readonly<Record<string, unknown>> = Object.freeze({
  ...schemaTables,
});

/** Ordered, SHA-256-digested SQLite/Turso migrations for `ns_workers`. */
export const nsWorkersMigrations: readonly WorkersSpaceMigration[] = emittedMigrations;

/** Server storage row type for `ns_workers__job_definitions`. */
export type JobDefinitionRow = EmittedJobDefinitionRow;

/** Server storage row type for `ns_workers__task_definitions`. */
export type TaskDefinitionRow = EmittedTaskDefinitionRow;

/** Server storage row type for `ns_workers__job_execution_history`. */
export type JobExecutionHistoryRow = EmittedJobExecutionHistoryRow;

/** Typed Drizzle SQLite/Turso job storage adapter contract. */
export type DrizzleSqliteJobStorage = JobStorageImpl;

/** Typed Drizzle SQLite/Turso worker idempotency adapter contract. */
export type DrizzleSqliteWorkerIdempotency = WorkerIdempotencyImpl;

/** Options configuring the Drizzle SQLite/Turso worker idempotency store. */
export type DrizzleSqliteWorkerIdempotencyOptions = IdempotencyOptionsImpl;

/** Create a typed Drizzle SQLite or Turso `RuntimeJobStoragePort` over `ns_workers`. */
export function createDrizzleSqliteJobStorage(
  space: {
    execute<T>(
      work: (db: unknown) => Promise<T>,
      options?: { readonly signal?: AbortSignal; readonly operationName?: string },
    ): Promise<T>;
  },
): DrizzleSqliteJobStorage {
  return createJobStorageImpl(space as WorkersSqliteSpaceHandle);
}

/** Create a typed Drizzle SQLite or Turso `WorkerIdempotencyPort` over `ns_workers__worker_idempotency`. */
export function createDrizzleSqliteWorkerIdempotency(
  space: {
    execute<T>(
      work: (db: unknown) => Promise<T>,
      options?: { readonly signal?: AbortSignal; readonly operationName?: string },
    ): Promise<T>;
  },
  options?: DrizzleSqliteWorkerIdempotencyOptions,
): DrizzleSqliteWorkerIdempotency {
  return createIdempotencyImpl(space as WorkersSqliteSpaceHandle, options);
}
