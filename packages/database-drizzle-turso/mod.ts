/**
 * Connect NetScript spaces to Turso across Local (multiprocess WAL), Sync
 * (embedded replica with explicit pull/push) and zero-FFI External (serverless HTTP) modes.
 *
 * @example
 * ```ts
 * import { defineAppDatabase, defineDbSpace, turso } from '@netscript/database-drizzle-turso';
 * const space = defineDbSpace('catalog', { schema: {} });
 * const database = defineAppDatabase({
 *   target: turso({ mode: 'Local', connection: ':memory:' }),
 *   space,
 * });
 * ```
 * @module
 */
import { defineDbSpace as coreDefineDbSpace } from '@netscript/database-drizzle';
import { createGuardedTursoDatabase } from './src/adapters/guarded-connection.ts';
import { openTursoConnection } from './src/adapters/turso-driver.ts';
import {
  buildTursoDatabaseDefinition,
  createTursoTarget,
  type TursoAppDatabaseConfig,
  type TursoDatabaseDefinition,
  type TursoDatabaseHandle,
  type TursoRuntimeAdapters,
  type TursoSpaceHandle,
  type TursoTargetConfig,
  type TursoTargetOptions,
  unwrapTursoDrizzle,
} from './src/application/database.ts';
import {
  fromAspire,
  tursoCapabilities,
  type TursoMode,
  type TursoSyncHandle,
  type TursoSyncPolicy,
  type TursoSyncStatus,
} from './src/domain/capabilities.ts';
import { mapTursoError } from './src/domain/errors.ts';

const RUNTIME_ADAPTERS: TursoRuntimeAdapters<
  InstanceType<(typeof import('drizzle-orm/sqlite-proxy'))['SqliteRemoteDatabase']>
> = Object.freeze({
  openConnection: openTursoConnection,
  createGuardedDb: createGuardedTursoDatabase,
});

/**
 * Declare a validated Turso Drizzle space defaulting to `dialect: 'turso'` with
 * `<space>__` physical prefix enforcement.
 *
 * @param id Stable logical space identifier (tables/indexes/views carry `<id>__`).
 * @param options Space schema, dependencies, views, triggers and bundled migrations.
 * @returns An immutable validated `DbSpaceDescriptor`.
 * @example
 * ```ts
 * import { defineDbSpace } from '@netscript/database-drizzle-turso';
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
  return coreDefineDbSpace(id, { dialect: 'turso', ...options });
}

/**
 * Configure a Turso target (`Local`, `Sync`, or zero-FFI `External`) for
 * `defineDatabase` or `defineAppDatabase`. Refuses WASM drivers fail-closed.
 *
 * @param options Mode, connection path/URL or `fromAspire(...)`, optional sync policy and hooks.
 * @returns An immutable Turso target configuration.
 * @example
 * ```ts
 * import { fromAspire, turso } from '@netscript/database-drizzle-turso';
 * const main = turso({ mode: 'External', connection: fromAspire('main') });
 * ```
 */
export function turso(options: TursoTargetOptions): TursoTargetConfig {
  return createTursoTarget(options);
}

/**
 * Compose Turso targets and spaces explicitly at the workspace composition root.
 *
 * @param config Explicit target map and per-target ordered space list.
 * @returns A lazy database definition with `connect()`.
 * @example
 * ```ts
 * import { defineDatabase, defineDbSpace, turso } from '@netscript/database-drizzle-turso';
 * const space = defineDbSpace('orders', { schema: {} });
 * const database = defineDatabase({
 *   targets: { main: turso({ mode: 'Local', connection: ':memory:' }) },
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
  readonly targets: Readonly<Record<string, TursoTargetConfig>>;
  readonly spaces: Readonly<
    Record<
      string,
      readonly ReturnType<(typeof import('@netscript/database-drizzle'))['defineDbSpace']>[]
    >
  >;
}): TursoDatabaseDefinition<
  TSpaces,
  InstanceType<(typeof import('drizzle-orm/sqlite-proxy'))['SqliteRemoteDatabase']>
> {
  return buildTursoDatabaseDefinition<
    TSpaces,
    InstanceType<(typeof import('drizzle-orm/sqlite-proxy'))['SqliteRemoteDatabase']>
  >(config, RUNTIME_ADAPTERS);
}

/**
 * L1 single-space composition helper wrapping `defineDatabase`.
 *
 * @param config Target configuration and single Turso space.
 * @returns A lazy database definition with `connect()`.
 * @example
 * ```ts
 * import { defineAppDatabase, defineDbSpace, turso } from '@netscript/database-drizzle-turso';
 * const space = defineDbSpace('orders', { schema: {} });
 * const database = defineAppDatabase({
 *   target: turso({ mode: 'Local', connection: ':memory:' }),
 *   space,
 * });
 * ```
 */
export function defineAppDatabase<S extends object>(
  config: TursoAppDatabaseConfig<S>,
): TursoDatabaseDefinition<
  Record<
    string,
    & Omit<ReturnType<(typeof import('@netscript/database-drizzle'))['defineDbSpace']>, 'schema'>
    & { readonly schema: S }
  >,
  InstanceType<(typeof import('drizzle-orm/sqlite-proxy'))['SqliteRemoteDatabase']>
> {
  const targetName = config.targetName ?? 'main';
  return buildTursoDatabaseDefinition<
    Record<
      string,
      & Omit<ReturnType<(typeof import('@netscript/database-drizzle'))['defineDbSpace']>, 'schema'>
      & { readonly schema: S }
    >,
    InstanceType<(typeof import('drizzle-orm/sqlite-proxy'))['SqliteRemoteDatabase']>
  >(
    {
      targets: { [targetName]: config.target },
      spaces: { [targetName]: [config.space] },
    },
    RUNTIME_ADAPTERS,
  );
}

/**
 * Unwrap a lifetime-fenced Drizzle `SqliteRemoteDatabase` for one space inside an active transaction.
 *
 * @param db Connected Turso database handle.
 * @param space Space descriptor authorized in the transaction handle.
 * @param tx Opaque transaction handle from `db.transaction(...)`.
 * @param options Optional telemetry operation key.
 * @returns A Drizzle `SqliteRemoteDatabase` bound to the active transaction's exclusive lease.
 * @example
 * ```ts
 * import { defineAppDatabase, defineDbSpace, turso, unwrapDrizzle } from '@netscript/database-drizzle-turso';
 * const space = defineDbSpace('orders', { schema: {} });
 * async function run() {
 *   await using db = await defineAppDatabase({
 *     target: turso({ mode: 'Local', connection: ':memory:' }),
 *     space,
 *   }).connect();
 *   await db.transaction(async (tx) => {
 *     unwrapDrizzle(db, space, tx);
 *   });
 * }
 * ```
 */
export function unwrapDrizzle(
  db: TursoDatabaseHandle<
    Record<string, ReturnType<(typeof import('@netscript/database-drizzle'))['defineDbSpace']>>,
    InstanceType<(typeof import('drizzle-orm/sqlite-proxy'))['SqliteRemoteDatabase']>
  >,
  space: ReturnType<(typeof import('@netscript/database-drizzle'))['defineDbSpace']>,
  tx: Parameters<
    Parameters<
      ReturnType<(typeof import('@netscript/database/runtime'))['createTransactionScope']>['run']
    >[2]
  >[0],
  options?: { readonly operationName?: string },
): InstanceType<(typeof import('drizzle-orm/sqlite-proxy'))['SqliteRemoteDatabase']> {
  return unwrapTursoDrizzle<
    InstanceType<(typeof import('drizzle-orm/sqlite-proxy'))['SqliteRemoteDatabase']>
  >(db, space, tx, options);
}

export { fromAspire, mapTursoError, tursoCapabilities };
export type {
  TursoAppDatabaseConfig,
  TursoDatabaseDefinition,
  TursoDatabaseHandle,
  TursoMode,
  TursoSpaceHandle,
  TursoSyncHandle,
  TursoSyncPolicy,
  TursoSyncStatus,
  TursoTargetConfig,
  TursoTargetOptions,
};
