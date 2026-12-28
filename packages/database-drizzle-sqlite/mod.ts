/**
 * Connect NetScript spaces to embedded SQLite via Deno's zero-FFI `node:sqlite`
 * driver with serialized async transactions, space prefixing and real-engine tests.
 *
 * @example
 * ```ts
 * import { defineAppDatabase, defineDbSpace, sqlite } from '@netscript/database-drizzle-sqlite';
 * const space = defineDbSpace('catalog', { dialect: 'sqlite', schema: {} });
 * const database = defineAppDatabase({
 *   target: sqlite({ connection: ':memory:' }),
 *   space,
 * });
 * ```
 * @module
 */
import { defineDbSpace as coreDefineDbSpace } from '@netscript/database-drizzle';
import { createGuardedSqliteDatabase } from './src/adapters/guarded-connection.ts';
import { openNodeSqliteConnection } from './src/adapters/node-sqlite.ts';
import {
  buildSqliteDatabaseDefinition,
  createSqliteTarget,
  type SqliteAppDatabaseConfig,
  type SqliteDatabaseDefinition,
  type SqliteDatabaseHandle,
  type SqliteRuntimeAdapters,
  type SqliteSpaceHandle,
  type SqliteTargetConfig,
  type SqliteTargetOptions,
  unwrapSqliteDrizzle,
} from './src/application/database.ts';
import { fromAspire, sqliteCapabilities } from './src/domain/capabilities.ts';
import { mapSqliteError } from './src/domain/errors.ts';

const RUNTIME_ADAPTERS: SqliteRuntimeAdapters<
  InstanceType<(typeof import('drizzle-orm/sqlite-proxy'))['SqliteRemoteDatabase']>
> = Object.freeze({
  openConnection: openNodeSqliteConnection,
  createGuardedDb: createGuardedSqliteDatabase,
});

/**
 * Declare a validated SQLite Drizzle space defaulting to `dialect: 'sqlite'` with
 * `<space>__` physical prefix enforcement.
 *
 * @param id Stable logical space identifier (tables/indexes/views carry `<id>__`).
 * @param options Space schema, dependencies, views, triggers and bundled migrations.
 * @returns An immutable validated `DbSpaceDescriptor`.
 * @example
 * ```ts
 * import { defineDbSpace } from '@netscript/database-drizzle-sqlite';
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
  return coreDefineDbSpace(id, { dialect: 'sqlite', ...options });
}

/**
 * Configure a zero-FFI `node:sqlite` target for `defineDatabase` or `defineAppDatabase`.
 *
 * @param options File path / `:memory:` / `fromAspire(...)`, busy timeout, hooks and telemetry.
 * @returns An immutable SQLite target configuration.
 * @example
 * ```ts
 * import { fromAspire, sqlite } from '@netscript/database-drizzle-sqlite';
 * const main = sqlite({ connection: fromAspire('main') });
 * ```
 */
export function sqlite(options: SqliteTargetOptions): SqliteTargetConfig {
  return createSqliteTarget(options);
}

/**
 * Compose SQLite targets and spaces explicitly at the workspace composition root.
 *
 * @param config Explicit target map and per-target ordered space list.
 * @returns A lazy database definition with `connect()`.
 * @example
 * ```ts
 * import { defineDatabase, defineDbSpace, sqlite } from '@netscript/database-drizzle-sqlite';
 * const space = defineDbSpace('orders', { schema: {} });
 * const database = defineDatabase({
 *   targets: { main: sqlite({ connection: ':memory:' }) },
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
  readonly targets: Readonly<Record<string, SqliteTargetConfig>>;
  readonly spaces: Readonly<
    Record<
      string,
      readonly ReturnType<(typeof import('@netscript/database-drizzle'))['defineDbSpace']>[]
    >
  >;
}): SqliteDatabaseDefinition<
  TSpaces,
  InstanceType<(typeof import('drizzle-orm/sqlite-proxy'))['SqliteRemoteDatabase']>
> {
  return buildSqliteDatabaseDefinition<
    TSpaces,
    InstanceType<(typeof import('drizzle-orm/sqlite-proxy'))['SqliteRemoteDatabase']>
  >(config, RUNTIME_ADAPTERS);
}

/**
 * L1 single-space composition helper wrapping `defineDatabase`.
 *
 * @param config Target configuration and single SQLite space.
 * @returns A lazy database definition with `connect()`.
 * @example
 * ```ts
 * import { defineAppDatabase, defineDbSpace, sqlite } from '@netscript/database-drizzle-sqlite';
 * const space = defineDbSpace('orders', { schema: {} });
 * const database = defineAppDatabase({
 *   target: sqlite({ connection: ':memory:' }),
 *   space,
 * });
 * ```
 */
export function defineAppDatabase<S extends object>(
  config: SqliteAppDatabaseConfig<S>,
): SqliteDatabaseDefinition<
  Record<
    string,
    & Omit<ReturnType<(typeof import('@netscript/database-drizzle'))['defineDbSpace']>, 'schema'>
    & { readonly schema: S }
  >,
  InstanceType<(typeof import('drizzle-orm/sqlite-proxy'))['SqliteRemoteDatabase']>
> {
  const targetName = config.targetName ?? 'main';
  return buildSqliteDatabaseDefinition<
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
 * @param db Connected SQLite database handle.
 * @param space Space descriptor authorized in the transaction handle.
 * @param tx Opaque transaction handle from `db.transaction(...)`.
 * @param options Optional telemetry operation key.
 * @returns A Drizzle `SqliteRemoteDatabase` bound to the active transaction's exclusive lease.
 * @example
 * ```ts
 * import { defineAppDatabase, defineDbSpace, sqlite, unwrapDrizzle } from '@netscript/database-drizzle-sqlite';
 * const space = defineDbSpace('orders', { schema: {} });
 * async function run() {
 *   await using db = await defineAppDatabase({
 *     target: sqlite({ connection: ':memory:' }),
 *     space,
 *   }).connect();
 *   await db.transaction(async (tx) => {
 *     unwrapDrizzle(db, space, tx);
 *   });
 * }
 * ```
 */
export function unwrapDrizzle(
  db: SqliteDatabaseHandle<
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
  return unwrapSqliteDrizzle<
    InstanceType<(typeof import('drizzle-orm/sqlite-proxy'))['SqliteRemoteDatabase']>
  >(db, space, tx, options);
}

export { fromAspire, mapSqliteError, sqliteCapabilities };
export type {
  SqliteAppDatabaseConfig,
  SqliteDatabaseDefinition,
  SqliteDatabaseHandle,
  SqliteSpaceHandle,
  SqliteTargetConfig,
  SqliteTargetOptions,
};
