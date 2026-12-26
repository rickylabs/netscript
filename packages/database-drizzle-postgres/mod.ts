/**
 * Connect NetScript spaces to PostgreSQL 18 with pure-TypeScript wire transport,
 * scoped transactions, three-principal RLS enforcement and audited system access.
 *
 * @example
 * ```ts
 * import { defineDatabase, defineDbSpace, postgres } from '@netscript/database-drizzle-postgres';
 * const space = defineDbSpace('catalog', { schema: {} });
 * const database = defineDatabase({
 *   targets: { main: postgres({ connection: 'postgres://app:secret@127.0.0.1:5432/app' }) },
 *   spaces: { main: [space] },
 * });
 * ```
 * @module
 */
import { defineDbSpace as coreDefineDbSpace } from '@netscript/database-drizzle';
import { createPostgresAuditSink } from './src/adapters/audit-sink.ts';
import {
  compilePreparedQuery,
  createGuardedDrizzleDatabase,
  createParallelDrizzleDatabase,
} from './src/adapters/guarded-connection.ts';
import { createNativePostgresPool } from './src/adapters/postgres-pool.ts';
import {
  buildPostgresDatabaseDefinition,
  createPostgresTarget,
  type PostgresAppDatabaseConfig,
  type PostgresDatabaseDefinition,
  type PostgresDatabaseHandle,
  type PostgresRuntimeAdapters,
  type PostgresSpaceHandle,
  type PostgresTargetConfig,
  type PostgresTargetOptions,
  unwrapPostgresDrizzle,
} from './src/application/database.ts';
import { buildSystemDbCapability } from './src/application/system-db.ts';
import type { SystemDbAuditEntry, SystemDbRunOptions } from './src/domain/audit.ts';
import {
  fromAspire,
  postgresCapabilities,
  resolvePostgresConnection,
} from './src/domain/capabilities.ts';
import { mapPostgresError } from './src/domain/errors.ts';
import type { SystemDbAuditSink, SystemDbCapability } from './src/ports/audit.ts';

const RUNTIME_ADAPTERS: PostgresRuntimeAdapters<
  InstanceType<(typeof import('drizzle-orm/postgres'))['PostgresDatabase']>
> = Object.freeze({
  createPool: createNativePostgresPool,
  createGuardedDb: createGuardedDrizzleDatabase,
  createParallelDb: createParallelDrizzleDatabase,
  compilePreparedQuery,
});

/**
 * Declare a validated PostgreSQL Drizzle space with schema, dependencies, views,
 * extensions, RLS policy and bundled migrations.
 *
 * @param id Stable logical space identifier matching its PostgreSQL schema name.
 * @param options Space schema, dependencies, RLS policy, views, extensions and migrations.
 * @returns An immutable validated `DbSpaceDescriptor`.
 * @example
 * ```ts
 * import { defineDbSpace } from '@netscript/database-drizzle-postgres';
 * const space = defineDbSpace('catalog', { schema: {} });
 * ```
 */
export function defineDbSpace<S extends object>(
  id: string,
  options:
    & Omit<
      Parameters<(typeof import('@netscript/database-drizzle'))['defineDbSpace']>[1],
      'schema'
    >
    & { readonly schema: S },
):
  & Omit<ReturnType<(typeof import('@netscript/database-drizzle'))['defineDbSpace']>, 'schema'>
  & { readonly schema: S } {
  return coreDefineDbSpace(id, options);
}

/**
 * Configure a PostgreSQL 18 target for `defineDatabase` or `defineAppDatabase`.
 *
 * @param options Connection string or `fromAspire(...)`, pool sizing, hooks and telemetry.
 * @returns An immutable PostgreSQL target configuration.
 * @example
 * ```ts
 * import { fromAspire, postgres } from '@netscript/database-drizzle-postgres';
 * const main = postgres({ connection: fromAspire('main'), max: 10 });
 * ```
 */
export function postgres(options: PostgresTargetOptions): PostgresTargetConfig {
  return createPostgresTarget(options);
}

/**
 * Compose PostgreSQL targets and spaces explicitly at the workspace composition root.
 *
 * @param config Explicit target map and per-target ordered space list.
 * @returns A lazy database definition with `connect()`.
 * @example
 * ```ts
 * import { defineDatabase, defineDbSpace, postgres } from '@netscript/database-drizzle-postgres';
 * const space = defineDbSpace('orders', { schema: {} });
 * const database = defineDatabase({
 *   targets: { main: postgres({ connection: 'postgres://app:secret@127.0.0.1:5432/app' }) },
 *   spaces: { main: [space] },
 * });
 * ```
 */
export function defineDatabase<
  TSpaces extends Record<
    string,
    ReturnType<(typeof import('@netscript/database-drizzle'))['defineDbSpace']>
  > = Record<string, ReturnType<(typeof import('@netscript/database-drizzle'))['defineDbSpace']>>,
>(config: {
  readonly targets: Readonly<Record<string, PostgresTargetConfig>>;
  readonly spaces: Readonly<
    Record<
      string,
      readonly ReturnType<(typeof import('@netscript/database-drizzle'))['defineDbSpace']>[]
    >
  >;
}): PostgresDatabaseDefinition<
  TSpaces,
  InstanceType<(typeof import('drizzle-orm/postgres'))['PostgresDatabase']>
> {
  return buildPostgresDatabaseDefinition<
    TSpaces,
    InstanceType<(typeof import('drizzle-orm/postgres'))['PostgresDatabase']>
  >(config, RUNTIME_ADAPTERS);
}

/**
 * L1 single-space composition helper wrapping `defineDatabase`.
 *
 * @param config Target configuration and single PostgreSQL space.
 * @returns A lazy database definition with `connect()`.
 * @example
 * ```ts
 * import { defineAppDatabase, defineDbSpace, postgres } from '@netscript/database-drizzle-postgres';
 * const space = defineDbSpace('orders', { schema: {} });
 * const database = defineAppDatabase({
 *   target: postgres({ connection: 'postgres://app:secret@127.0.0.1:5432/app' }),
 *   space,
 * });
 * ```
 */
export function defineAppDatabase<S extends object>(
  config: PostgresAppDatabaseConfig<S>,
): PostgresDatabaseDefinition<
  Record<
    string,
    & Omit<ReturnType<(typeof import('@netscript/database-drizzle'))['defineDbSpace']>, 'schema'>
    & { readonly schema: S }
  >,
  InstanceType<(typeof import('drizzle-orm/postgres'))['PostgresDatabase']>
> {
  const targetName = config.targetName ?? 'main';
  return buildPostgresDatabaseDefinition<
    Record<
      string,
      & Omit<ReturnType<(typeof import('@netscript/database-drizzle'))['defineDbSpace']>, 'schema'>
      & { readonly schema: S }
    >,
    InstanceType<(typeof import('drizzle-orm/postgres'))['PostgresDatabase']>
  >(
    {
      targets: { [targetName]: config.target },
      spaces: { [targetName]: [config.space] },
    },
    RUNTIME_ADAPTERS,
  );
}

/**
 * Unwrap a lifetime-fenced Drizzle `PostgresDatabase` for one space inside an active transaction.
 *
 * @param db Connected PostgreSQL database handle.
 * @param space Space descriptor authorized in the transaction handle.
 * @param tx Opaque transaction handle from `TransactionPort.transaction(...)`.
 * @param options Optional telemetry operation key.
 * @returns A Drizzle `PostgresDatabase` bound to the active transaction's physical connection.
 * @example
 * ```ts
 * import { defineAppDatabase, defineDbSpace, postgres, unwrapDrizzle } from '@netscript/database-drizzle-postgres';
 * const space = defineDbSpace('orders', { schema: {} });
 * async function run() {
 *   const db = await defineAppDatabase({
 *     target: postgres({ connection: 'postgres://app:secret@127.0.0.1:5432/app' }),
 *     space,
 *   }).connect();
 *   await db.transaction(async (tx) => {
 *     unwrapDrizzle(db, space, tx);
 *   });
 * }
 * ```
 */
export function unwrapDrizzle(
  db: PostgresDatabaseHandle<
    Record<string, ReturnType<(typeof import('@netscript/database-drizzle'))['defineDbSpace']>>,
    InstanceType<(typeof import('drizzle-orm/postgres'))['PostgresDatabase']>
  >,
  space: ReturnType<(typeof import('@netscript/database-drizzle'))['defineDbSpace']>,
  tx: Parameters<
    Parameters<
      ReturnType<(typeof import('@netscript/database/runtime'))['createTransactionScope']>['run']
    >[2]
  >[0],
  options?: { readonly operationName?: string },
): InstanceType<(typeof import('drizzle-orm/postgres'))['PostgresDatabase']> {
  return unwrapPostgresDrizzle<
    InstanceType<(typeof import('drizzle-orm/postgres'))['PostgresDatabase']>
  >(db, space, tx, options);
}

/**
 * Create a separately injected `SystemDbCapability` for privileged cross-tenant work
 * backed by an explicit operation allowlist and durable audit sink.
 *
 * @param options Logical target, privileged PostgreSQL connection, allowlist and durable audit sink.
 * @returns A `SystemDbCapability` with `AsyncDisposable` pool cleanup.
 * @example
 * ```ts
 * import { createSystemDbCapability, type SystemDbAuditSink } from '@netscript/database-drizzle-postgres';
 * const sink: SystemDbAuditSink = { record: () => Promise.resolve() };
 * const sys = createSystemDbCapability({
 *   target: 'main',
 *   connection: 'postgres://postgres:secret@127.0.0.1:5432/app',
 *   allowedOperations: ['workers.claim_loop'],
 *   auditSink: sink,
 * });
 * ```
 */
export function createSystemDbCapability(options: {
  readonly target: string;
  readonly connection: string | (() => string);
  readonly allowedOperations: readonly string[];
  readonly auditSink: SystemDbAuditSink;
}): SystemDbCapability & AsyncDisposable {
  const url = resolvePostgresConnection(options.connection, options.target);
  const pool = createNativePostgresPool({ target: options.target, url, max: 4 });
  const capability = buildSystemDbCapability({
    target: options.target,
    pool,
    allowedOperations: options.allowedOperations,
    auditSink: options.auditSink,
  });
  return {
    target: capability.target,
    run: capability.run,
    async [Symbol.asyncDispose](): Promise<void> {
      await pool.end();
    },
  };
}

export { createPostgresAuditSink, fromAspire, mapPostgresError, postgresCapabilities };
export type {
  PostgresAppDatabaseConfig,
  PostgresDatabaseDefinition,
  PostgresDatabaseHandle,
  PostgresSpaceHandle,
  PostgresTargetConfig,
  PostgresTargetOptions,
  SystemDbAuditEntry,
  SystemDbAuditSink,
  SystemDbCapability,
  SystemDbRunOptions,
};
