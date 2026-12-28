/**
 * @module @netscript/plugin-workers/database/postgres
 *
 * Compiled PostgreSQL 18 Drizzle database space (`ns_workers`), job storage,
 * worker idempotency store, and Drizzle Realtime enqueue handler for `@netscript/plugin-workers`.
 *
 * @example
 * ```ts
 * import { nsWorkersSpace } from '@netscript/plugin-workers/database/postgres';
 *
 * console.log(nsWorkersSpace.id); // 'ns_workers'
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
  createDrizzlePostgresJobStorage as createJobStorageImpl,
  createDrizzlePostgresWorkerIdempotency as createIdempotencyImpl,
  createRealtimeWorkerEnqueueHandler as createRealtimeHandlerImpl,
  type DrizzlePostgresJobStorage as JobStorageImpl,
  type DrizzlePostgresWorkerIdempotency as WorkerIdempotencyImpl,
  type DrizzlePostgresWorkerIdempotencyOptions as IdempotencyOptionsImpl,
  type RealtimeWorkerEnqueueResult as RealtimeResultImpl,
  type RealtimeWorkerRowEvent as RealtimeRowEventImpl,
  type WorkersPostgresSpaceHandle,
} from './store.ts';

/** Ordered SQL migration entry bundled inside `ns_workers`. */
export interface WorkersSpaceMigration {
  /** Unique local migration step identifier. */
  readonly id: string;
  /** Normalized PostgreSQL migration SQL. */
  readonly sql: string;
  /** Lower-case SHA-256 hex digest of `sql`. */
  readonly digest: string;
}

/** Compiled PostgreSQL 18 space descriptor structurally assignable to `DbSpaceDescriptor`. */
export interface WorkersPostgresSpaceDescriptor {
  /** Logical space identifier (`'ns_workers'`). */
  readonly id: string;
  /** Physical SQL dialect (`'postgres'`). */
  readonly dialect: 'postgres';
  /** Physical PostgreSQL schema name (`'ns_workers'`). */
  readonly namespace: string;
  /** Drizzle table definitions owned by `ns_workers`. */
  readonly schema: Readonly<Record<string, unknown>>;
  /** Direct space dependencies. */
  readonly dependsOn: readonly string[];
  /** Row-level security policy configuration. */
  readonly rls?: Readonly<{ readonly enabled: boolean }>;
  /** Ordered migration bundle. */
  readonly migrations: readonly WorkersSpaceMigration[];
  /** Required PostgreSQL extensions. */
  readonly extensions: readonly never[];
  /** Declared SQL views. */
  readonly views: readonly never[];
}

/** Compiled PostgreSQL 18 space descriptor for `ns_workers`. */
export const nsWorkersSpace: WorkersPostgresSpaceDescriptor = Object.freeze({
  ...emittedSpace,
  dialect: 'postgres' as const,
  extensions: Object.freeze([]),
  views: Object.freeze([]),
});

/** Drizzle table map for `ns_workers`. */
export const nsWorkersSchema: Readonly<Record<string, unknown>> = Object.freeze({
  ...schemaTables,
});

/** Ordered, SHA-256-digested PostgreSQL 18 migrations for `ns_workers`. */
export const nsWorkersMigrations: readonly WorkersSpaceMigration[] = emittedMigrations;

/** Server storage row type for `ns_workers.job_definitions`. */
export type JobDefinitionRow = EmittedJobDefinitionRow;

/** Server storage row type for `ns_workers.task_definitions`. */
export type TaskDefinitionRow = EmittedTaskDefinitionRow;

/** Server storage row type for `ns_workers.job_execution_history`. */
export type JobExecutionHistoryRow = EmittedJobExecutionHistoryRow;

/** Typed Drizzle PostgreSQL 18 job storage adapter contract. */
export type DrizzlePostgresJobStorage = JobStorageImpl;

/** Typed Drizzle PostgreSQL 18 worker idempotency adapter contract. */
export type DrizzlePostgresWorkerIdempotency = WorkerIdempotencyImpl;

/** Options configuring the Drizzle PostgreSQL 18 worker idempotency store. */
export type DrizzlePostgresWorkerIdempotencyOptions = IdempotencyOptionsImpl;

/** Minimal Drizzle Realtime row event shape consumed by worker enqueue handlers. */
export type RealtimeWorkerRowEvent = RealtimeRowEventImpl;

/** Options wiring a Drizzle Realtime query stream into idempotent worker job enqueuing. */
export interface RealtimeWorkerEnqueueOptions<
  TEvent extends RealtimeWorkerRowEvent = RealtimeWorkerRowEvent,
> {
  /** Durable PostgreSQL worker idempotency port. */
  readonly idempotency: DrizzlePostgresWorkerIdempotency;
  /** Target worker job identifier. */
  readonly jobId: string;
  /** Applied deduplication TTL in milliseconds. */
  readonly ttlMs?: number;
  /** Side-effect callback that enqueues the worker job once per `(event.pk, lsn)`. */
  readonly enqueue: (event: TEvent, lsn: string, idempotencyKey: string) => Promise<void>;
}

/** Result returned by one invocation of a Realtime worker enqueue handler. */
export type RealtimeWorkerEnqueueResult = RealtimeResultImpl;

/** Handler function directly attachable to `defineRealtimeQueries` subscriptions. */
export type RealtimeWorkerEnqueueHandler<
  TEvent extends RealtimeWorkerRowEvent = RealtimeWorkerRowEvent,
> = (event: TEvent, lsn: string) => Promise<RealtimeWorkerEnqueueResult>;

/** Create a typed Drizzle PostgreSQL 18 `RuntimeJobStoragePort` over `ns_workers`. */
export function createDrizzlePostgresJobStorage(
  space: {
    execute<T>(
      work: (db: unknown) => Promise<T>,
      options?: { readonly signal?: AbortSignal; readonly operationName?: string },
    ): Promise<T>;
  },
): DrizzlePostgresJobStorage {
  return createJobStorageImpl(space as WorkersPostgresSpaceHandle);
}

/** Create a typed Drizzle PostgreSQL 18 `WorkerIdempotencyPort` over `ns_workers.worker_idempotency`. */
export function createDrizzlePostgresWorkerIdempotency(
  space: {
    execute<T>(
      work: (db: unknown) => Promise<T>,
      options?: { readonly signal?: AbortSignal; readonly operationName?: string },
    ): Promise<T>;
  },
  options?: DrizzlePostgresWorkerIdempotencyOptions,
): DrizzlePostgresWorkerIdempotency {
  return createIdempotencyImpl(space as WorkersPostgresSpaceHandle, options);
}

/** Create a Drizzle Realtime worker enqueue handler keyed idempotently on `(event.pk, lsn)`. */
export function createRealtimeWorkerEnqueueHandler<
  TEvent extends RealtimeWorkerRowEvent = RealtimeWorkerRowEvent,
>(
  options: RealtimeWorkerEnqueueOptions<TEvent>,
): RealtimeWorkerEnqueueHandler<TEvent> {
  return createRealtimeHandlerImpl(options);
}
