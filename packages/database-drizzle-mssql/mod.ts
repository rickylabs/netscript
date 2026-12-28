/**
 * Connect NetScript spaces to SQL Server 2022+ over pure-TCP/TLS `node-mssql` with
 * native `mssqlSchema` isolation, transactional `sp_getapplock` migrations and tests.
 *
 * @example
 * ```ts
 * import { defineAppDatabase, defineDbSpace, mssql } from '@netscript/database-drizzle-mssql';
 * const space = defineDbSpace('catalog', { schema: {} });
 * const database = defineAppDatabase({
 *   target: mssql({ connection: 'Server=127.0.0.1,1433;Database=app;User ID=sa;Password=secret;Encrypt=true;TrustServerCertificate=true' }),
 *   space,
 * });
 * ```
 * @module
 */
import { defineDbSpace as coreDefineDbSpace } from '@netscript/database-drizzle';
import { createGuardedMssqlDatabase } from './src/adapters/guarded-connection.ts';
import { createMssqlPool } from './src/adapters/mssql-pool.ts';
import {
  buildMssqlDatabaseDefinition,
  createMssqlTarget,
  type MssqlAppDatabaseConfig,
  type MssqlDatabaseDefinition,
  type MssqlDatabaseHandle,
  type MssqlRuntimeAdapters,
  type MssqlSpaceHandle,
  type MssqlTargetConfig,
  type MssqlTargetOptions,
  unwrapMssqlDrizzle,
} from './src/application/database.ts';
import { fromAspire, mssqlCapabilities } from './src/domain/capabilities.ts';
import { mapMssqlError } from './src/domain/errors.ts';

const RUNTIME_ADAPTERS: MssqlRuntimeAdapters<
  Omit<ReturnType<(typeof import('drizzle-orm/node-mssql'))['drizzle']>, '$client'>
> = Object.freeze({
  createPool: createMssqlPool,
  createGuardedDb: createGuardedMssqlDatabase,
});

/**
 * Declare a validated SQL Server Drizzle space defaulting to `dialect: 'mssql'`
 * mapped 1:1 to a SQL Server schema (`mssqlSchema('<id>')`).
 *
 * @param id Stable logical space identifier matching its SQL Server schema name.
 * @param options Space schema, dependencies, views and bundled migrations.
 * @returns An immutable validated `DbSpaceDescriptor`.
 * @example
 * ```ts
 * import { defineDbSpace } from '@netscript/database-drizzle-mssql';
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
  return coreDefineDbSpace(id, { dialect: 'mssql', ...options });
}

/**
 * Configure a SQL Server 2022+ target for `defineDatabase` or `defineAppDatabase`.
 *
 * @param options ADO.NET connection string / URI / `fromAspire(...)`, pool sizing and hooks.
 * @returns An immutable SQL Server target configuration.
 * @example
 * ```ts
 * import { fromAspire, mssql } from '@netscript/database-drizzle-mssql';
 * const main = mssql({ connection: fromAspire('main'), max: 10 });
 * ```
 */
export function mssql(options: MssqlTargetOptions): MssqlTargetConfig {
  return createMssqlTarget(options);
}

/**
 * Compose SQL Server targets and spaces explicitly at the workspace composition root.
 *
 * @param config Explicit target map and per-target ordered space list.
 * @returns A lazy database definition with `connect()`.
 * @example
 * ```ts
 * import { defineDatabase, defineDbSpace, mssql } from '@netscript/database-drizzle-mssql';
 * const space = defineDbSpace('orders', { schema: {} });
 * const database = defineDatabase({
 *   targets: {
 *     main: mssql({ connection: 'Server=127.0.0.1,1433;Database=app;User ID=sa;Password=secret;Encrypt=true;TrustServerCertificate=true' }),
 *   },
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
  readonly targets: Readonly<Record<string, MssqlTargetConfig>>;
  readonly spaces: Readonly<
    Record<
      string,
      readonly ReturnType<(typeof import('@netscript/database-drizzle'))['defineDbSpace']>[]
    >
  >;
}): MssqlDatabaseDefinition<
  TSpaces,
  Omit<ReturnType<(typeof import('drizzle-orm/node-mssql'))['drizzle']>, '$client'>
> {
  return buildMssqlDatabaseDefinition<
    TSpaces,
    Omit<ReturnType<(typeof import('drizzle-orm/node-mssql'))['drizzle']>, '$client'>
  >(config, RUNTIME_ADAPTERS);
}

/**
 * L1 single-space composition helper wrapping `defineDatabase`.
 *
 * @param config Target configuration and single SQL Server space.
 * @returns A lazy database definition with `connect()`.
 * @example
 * ```ts
 * import { defineAppDatabase, defineDbSpace, mssql } from '@netscript/database-drizzle-mssql';
 * const space = defineDbSpace('orders', { schema: {} });
 * const database = defineAppDatabase({
 *   target: mssql({ connection: 'Server=127.0.0.1,1433;Database=app;User ID=sa;Password=secret;Encrypt=true;TrustServerCertificate=true' }),
 *   space,
 * });
 * ```
 */
export function defineAppDatabase<S extends object>(
  config: MssqlAppDatabaseConfig<S>,
): MssqlDatabaseDefinition<
  Record<
    string,
    & Omit<ReturnType<(typeof import('@netscript/database-drizzle'))['defineDbSpace']>, 'schema'>
    & { readonly schema: S }
  >,
  Omit<ReturnType<(typeof import('drizzle-orm/node-mssql'))['drizzle']>, '$client'>
> {
  const targetName = config.targetName ?? 'main';
  return buildMssqlDatabaseDefinition<
    Record<
      string,
      & Omit<ReturnType<(typeof import('@netscript/database-drizzle'))['defineDbSpace']>, 'schema'>
      & { readonly schema: S }
    >,
    Omit<ReturnType<(typeof import('drizzle-orm/node-mssql'))['drizzle']>, '$client'>
  >(
    {
      targets: { [targetName]: config.target },
      spaces: { [targetName]: [config.space] },
    },
    RUNTIME_ADAPTERS,
  );
}

/**
 * Unwrap a lifetime-fenced Drizzle `NodeMsSqlDatabase` for one space inside an active transaction.
 *
 * @param db Connected SQL Server database handle.
 * @param space Space descriptor authorized in the transaction handle.
 * @param tx Opaque transaction handle from `db.transaction(...)`.
 * @param options Optional telemetry operation key.
 * @returns A Drizzle `NodeMsSqlDatabase` bound to the active pinned transaction connection.
 * @example
 * ```ts
 * import { defineAppDatabase, defineDbSpace, mssql, unwrapDrizzle } from '@netscript/database-drizzle-mssql';
 * const space = defineDbSpace('orders', { schema: {} });
 * async function run() {
 *   await using db = await defineAppDatabase({
 *     target: mssql({ connection: 'Server=127.0.0.1,1433;Database=app;User ID=sa;Password=secret;Encrypt=true;TrustServerCertificate=true' }),
 *     space,
 *   }).connect();
 *   await db.transaction(async (tx) => {
 *     unwrapDrizzle(db, space, tx);
 *   });
 * }
 * ```
 */
export function unwrapDrizzle(
  db: MssqlDatabaseHandle<
    Record<string, ReturnType<(typeof import('@netscript/database-drizzle'))['defineDbSpace']>>,
    Omit<ReturnType<(typeof import('drizzle-orm/node-mssql'))['drizzle']>, '$client'>
  >,
  space: ReturnType<(typeof import('@netscript/database-drizzle'))['defineDbSpace']>,
  tx: Parameters<
    Parameters<
      ReturnType<(typeof import('@netscript/database/runtime'))['createTransactionScope']>['run']
    >[2]
  >[0],
  options?: { readonly operationName?: string },
): Omit<ReturnType<(typeof import('drizzle-orm/node-mssql'))['drizzle']>, '$client'> {
  return unwrapMssqlDrizzle<
    Omit<ReturnType<(typeof import('drizzle-orm/node-mssql'))['drizzle']>, '$client'>
  >(db, space, tx, options);
}

export { fromAspire, mapMssqlError, mssqlCapabilities };
export type {
  MssqlAppDatabaseConfig,
  MssqlDatabaseDefinition,
  MssqlDatabaseHandle,
  MssqlSpaceHandle,
  MssqlTargetConfig,
  MssqlTargetOptions,
};
