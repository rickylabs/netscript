/**
 * Connect NetScript spaces to MySQL 8.0 and 8.4 over `mysql2` with space-prefixed tables,
 * `GET_LOCK` non-transactional DDL recovery journals, `FOR UPDATE SKIP LOCKED` and tests.
 *
 * @example
 * ```ts
 * import { defineAppDatabase, defineDbSpace, mysql } from '@netscript/database-drizzle-mysql';
 * const space = defineDbSpace('catalog', { schema: {} });
 * const database = defineAppDatabase({
 *   target: mysql({ connection: 'mysql://app:secret@127.0.0.1:3306/app' }),
 *   space,
 * });
 * ```
 * @module
 */
import { defineDbSpace as coreDefineDbSpace } from '@netscript/database-drizzle';
import { createGuardedMysqlDatabase } from './src/adapters/guarded-connection.ts';
import { createMysql2Pool } from './src/adapters/mysql-pool.ts';
import {
  buildMysqlDatabaseDefinition,
  createMysqlTarget,
  type MysqlAppDatabaseConfig,
  type MysqlDatabaseDefinition,
  type MysqlDatabaseHandle,
  type MysqlRuntimeAdapters,
  type MysqlSpaceHandle,
  type MysqlTargetConfig,
  type MysqlTargetOptions,
  unwrapMysqlDrizzle,
} from './src/application/database.ts';
import { fromAspire, mysqlCapabilities } from './src/domain/capabilities.ts';
import { mapMysqlError } from './src/domain/errors.ts';

const RUNTIME_ADAPTERS: MysqlRuntimeAdapters<
  InstanceType<(typeof import('drizzle-orm/mysql2'))['MySql2Database']>
> = Object.freeze({
  createPool: createMysql2Pool,
  createGuardedDb: createGuardedMysqlDatabase,
});

/**
 * Declare a validated MySQL Drizzle space defaulting to `dialect: 'mysql'` with
 * `<space>__` physical prefix enforcement.
 *
 * @param id Stable logical space identifier (tables/indexes/views carry `<id>__`).
 * @param options Space schema, dependencies, views, triggers and bundled migrations.
 * @returns An immutable validated `DbSpaceDescriptor`.
 * @example
 * ```ts
 * import { defineDbSpace } from '@netscript/database-drizzle-mysql';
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
  return coreDefineDbSpace(id, { dialect: 'mysql', ...options });
}

/**
 * Configure a MySQL 8.0/8.4 target for `defineDatabase` or `defineAppDatabase`.
 *
 * @param options Connection URI / Aspire ADO.NET string / `fromAspire(...)`, pool sizing and hooks.
 * @returns An immutable MySQL target configuration.
 * @example
 * ```ts
 * import { fromAspire, mysql } from '@netscript/database-drizzle-mysql';
 * const main = mysql({ connection: fromAspire('main'), max: 10 });
 * ```
 */
export function mysql(options: MysqlTargetOptions): MysqlTargetConfig {
  return createMysqlTarget(options);
}

/**
 * Compose MySQL targets and spaces explicitly at the workspace composition root.
 *
 * @param config Explicit target map and per-target ordered space list.
 * @returns A lazy database definition with `connect()`.
 * @example
 * ```ts
 * import { defineDatabase, defineDbSpace, mysql } from '@netscript/database-drizzle-mysql';
 * const space = defineDbSpace('orders', { schema: {} });
 * const database = defineDatabase({
 *   targets: { main: mysql({ connection: 'mysql://app:secret@127.0.0.1:3306/app' }) },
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
  readonly targets: Readonly<Record<string, MysqlTargetConfig>>;
  readonly spaces: Readonly<
    Record<
      string,
      readonly ReturnType<(typeof import('@netscript/database-drizzle'))['defineDbSpace']>[]
    >
  >;
}): MysqlDatabaseDefinition<
  TSpaces,
  InstanceType<(typeof import('drizzle-orm/mysql2'))['MySql2Database']>
> {
  return buildMysqlDatabaseDefinition<
    TSpaces,
    InstanceType<(typeof import('drizzle-orm/mysql2'))['MySql2Database']>
  >(config, RUNTIME_ADAPTERS);
}

/**
 * L1 single-space composition helper wrapping `defineDatabase`.
 *
 * @param config Target configuration and single MySQL space.
 * @returns A lazy database definition with `connect()`.
 * @example
 * ```ts
 * import { defineAppDatabase, defineDbSpace, mysql } from '@netscript/database-drizzle-mysql';
 * const space = defineDbSpace('orders', { schema: {} });
 * const database = defineAppDatabase({
 *   target: mysql({ connection: 'mysql://app:secret@127.0.0.1:3306/app' }),
 *   space,
 * });
 * ```
 */
export function defineAppDatabase<S extends object>(
  config: MysqlAppDatabaseConfig<S>,
): MysqlDatabaseDefinition<
  Record<
    string,
    & Omit<ReturnType<(typeof import('@netscript/database-drizzle'))['defineDbSpace']>, 'schema'>
    & { readonly schema: S }
  >,
  InstanceType<(typeof import('drizzle-orm/mysql2'))['MySql2Database']>
> {
  const targetName = config.targetName ?? 'main';
  return buildMysqlDatabaseDefinition<
    Record<
      string,
      & Omit<ReturnType<(typeof import('@netscript/database-drizzle'))['defineDbSpace']>, 'schema'>
      & { readonly schema: S }
    >,
    InstanceType<(typeof import('drizzle-orm/mysql2'))['MySql2Database']>
  >(
    {
      targets: { [targetName]: config.target },
      spaces: { [targetName]: [config.space] },
    },
    RUNTIME_ADAPTERS,
  );
}

/**
 * Unwrap a lifetime-fenced Drizzle `MySql2Database` for one space inside an active transaction.
 *
 * @param db Connected MySQL database handle.
 * @param space Space descriptor authorized in the transaction handle.
 * @param tx Opaque transaction handle from `db.transaction(...)`.
 * @param options Optional telemetry operation key.
 * @returns A Drizzle `MySql2Database` bound to the active transaction's physical connection.
 * @example
 * ```ts
 * import { defineAppDatabase, defineDbSpace, mysql, unwrapDrizzle } from '@netscript/database-drizzle-mysql';
 * const space = defineDbSpace('orders', { schema: {} });
 * async function run() {
 *   await using db = await defineAppDatabase({
 *     target: mysql({ connection: 'mysql://app:secret@127.0.0.1:3306/app' }),
 *     space,
 *   }).connect();
 *   await db.transaction(async (tx) => {
 *     unwrapDrizzle(db, space, tx);
 *   });
 * }
 * ```
 */
export function unwrapDrizzle(
  db: MysqlDatabaseHandle<
    Record<string, ReturnType<(typeof import('@netscript/database-drizzle'))['defineDbSpace']>>,
    InstanceType<(typeof import('drizzle-orm/mysql2'))['MySql2Database']>
  >,
  space: ReturnType<(typeof import('@netscript/database-drizzle'))['defineDbSpace']>,
  tx: Parameters<
    Parameters<
      ReturnType<(typeof import('@netscript/database/runtime'))['createTransactionScope']>['run']
    >[2]
  >[0],
  options?: { readonly operationName?: string },
): InstanceType<(typeof import('drizzle-orm/mysql2'))['MySql2Database']> {
  return unwrapMysqlDrizzle<
    InstanceType<(typeof import('drizzle-orm/mysql2'))['MySql2Database']>
  >(db, space, tx, options);
}

export { fromAspire, mapMysqlError, mysqlCapabilities };
export type {
  MysqlAppDatabaseConfig,
  MysqlDatabaseDefinition,
  MysqlDatabaseHandle,
  MysqlSpaceHandle,
  MysqlTargetConfig,
  MysqlTargetOptions,
};
