/**
 * Live zero-FFI `node:sqlite` migration store and port backed by `BEGIN IMMEDIATE`
 * atomic DDL transactions and `<space>__ns_migrations` journals.
 *
 * @example
 * ```ts
 * import { createSqliteMigrationStore } from '@netscript/database-drizzle-sqlite/migrations';
 * const store = createSqliteMigrationStore({ target: 'main', connection: ':memory:' });
 * ```
 * @module
 */
import { createMigrationPort } from '@netscript/database-drizzle/migrations';
import {
  createSqliteMigrationStore as buildMigrationStore,
  type SqliteMigrationStoreOptions,
} from '../adapters/migration-store.ts';

export type { SqliteMigrationStoreOptions };

/** Options for constructing a live SQLite `MigrationPort`. */
export interface SqliteMigrationPortOptions extends SqliteMigrationStoreOptions {
  /** Validated SQLite space descriptors whose bundled migrations will be planned and applied. */
  readonly spaces: Parameters<
    (typeof import('@netscript/database-drizzle/migrations'))['createMigrationPort']
  >[0]['spaces'];
}

/**
 * Create a live `node:sqlite` `MigrationStore` backed by serialized `BEGIN IMMEDIATE`
 * transactions and `<space>__ns_migrations` journals.
 *
 * @param options Target identifier and SQLite location or resolver.
 * @returns A `MigrationStore` with `AsyncDisposable` cleanup.
 * @example
 * ```ts
 * import { createSqliteMigrationStore } from '@netscript/database-drizzle-sqlite/migrations';
 * const store = createSqliteMigrationStore({ target: 'main', connection: ':memory:' });
 * ```
 */
export function createSqliteMigrationStore(
  options: SqliteMigrationStoreOptions,
):
  & Parameters<(typeof import('@netscript/database-drizzle/migrations'))['createMigrationPort']>[0][
    'store'
  ]
  & AsyncDisposable {
  return buildMigrationStore(options);
}

/**
 * Create a live `node:sqlite` `MigrationPort` combining `@netscript/database-drizzle`'s
 * plan and digest verification with atomic SQLite DDL commits.
 *
 * @param options Target identifier, SQLite location and validated SQLite spaces.
 * @returns A `MigrationPort` with `AsyncDisposable` cleanup.
 * @example
 * ```ts
 * import { createSqliteMigrationPort } from '@netscript/database-drizzle-sqlite/migrations';
 * const port = createSqliteMigrationPort({ target: 'main', connection: ':memory:', spaces: [] });
 * ```
 */
export function createSqliteMigrationPort(
  options: SqliteMigrationPortOptions,
):
  & ReturnType<(typeof import('@netscript/database-drizzle/migrations'))['createMigrationPort']>
  & AsyncDisposable {
  const store = buildMigrationStore(options);
  const port = createMigrationPort({
    target: options.target,
    spaces: options.spaces,
    store,
  });
  return {
    plan: port.plan,
    apply: port.apply,
    applyLatest: port.applyLatest,
    verifyNoDrift: port.verifyNoDrift,
    [Symbol.asyncDispose]: () => store[Symbol.asyncDispose](),
  };
}
