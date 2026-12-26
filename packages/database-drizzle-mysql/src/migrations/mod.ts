/**
 * Live MySQL 8.0/8.4 migration store and port backed by `GET_LOCK` serialization and
 * explicit `pending`/`applied` non-transactional DDL failure recovery in `<space>__ns_migrations`.
 *
 * @example
 * ```ts
 * import { createMysqlMigrationStore } from '@netscript/database-drizzle-mysql/migrations';
 * const store = createMysqlMigrationStore({
 *   target: 'main',
 *   connection: 'mysql://root:secret@127.0.0.1:3306/app',
 * });
 * ```
 * @module
 */
import { createMigrationPort } from '@netscript/database-drizzle/migrations';
import {
  createMysqlMigrationStore as buildMigrationStore,
  type MysqlMigrationStoreOptions,
} from '../adapters/migration-store.ts';

export type { MysqlMigrationStoreOptions };

/** Options for constructing a live MySQL `MigrationPort`. */
export interface MysqlMigrationPortOptions extends MysqlMigrationStoreOptions {
  /** Validated MySQL space descriptors whose bundled migrations will be planned and applied. */
  readonly spaces: Parameters<
    (typeof import('@netscript/database-drizzle/migrations'))['createMigrationPort']
  >[0]['spaces'];
}

/**
 * Create a live MySQL `MigrationStore` backed by `GET_LOCK` and `pending`/`applied`
 * non-transactional DDL recovery markers in `<space>__ns_migrations`.
 *
 * @param options Target identifier and MySQL connection URI/ADO.NET string or resolver.
 * @returns A `MigrationStore` with `AsyncDisposable` cleanup.
 * @example
 * ```ts
 * import { createMysqlMigrationStore } from '@netscript/database-drizzle-mysql/migrations';
 * const store = createMysqlMigrationStore({
 *   target: 'main',
 *   connection: 'mysql://root:secret@127.0.0.1:3306/app',
 * });
 * ```
 */
export function createMysqlMigrationStore(
  options: MysqlMigrationStoreOptions,
):
  & Parameters<(typeof import('@netscript/database-drizzle/migrations'))['createMigrationPort']>[0][
    'store'
  ]
  & AsyncDisposable {
  return buildMigrationStore(options);
}

/**
 * Create a live MySQL `MigrationPort` combining `@netscript/database-drizzle`'s
 * plan and digest verification with `GET_LOCK`-serialized MySQL DDL commits.
 *
 * @param options Target identifier, MySQL connection and validated MySQL spaces.
 * @returns A `MigrationPort` with `AsyncDisposable` cleanup.
 * @example
 * ```ts
 * import { createMysqlMigrationPort } from '@netscript/database-drizzle-mysql/migrations';
 * const port = createMysqlMigrationPort({
 *   target: 'main',
 *   connection: 'mysql://root:secret@127.0.0.1:3306/app',
 *   spaces: [],
 * });
 * ```
 */
export function createMysqlMigrationPort(
  options: MysqlMigrationPortOptions,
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
