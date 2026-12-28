/**
 * Live PostgreSQL 18 migration store and port backed by session advisory locks.
 *
 * @example
 * ```ts
 * import { createPostgresMigrationStore } from '@netscript/database-drizzle-postgres/migrations';
 * const store = createPostgresMigrationStore({
 *   target: 'main',
 *   connection: 'postgres://postgres:secret@127.0.0.1:5432/app',
 * });
 * ```
 * @module
 */
import { createMigrationPort } from '@netscript/database-drizzle/migrations';
import {
  createPostgresMigrationStore as buildMigrationStore,
  type PostgresMigrationStoreOptions,
} from '../adapters/migration-store.ts';

export type { PostgresMigrationStoreOptions };

/**
 * Create a live PostgreSQL 18 `MigrationStore` backed by a dedicated session advisory lock,
 * non-mutating catalog inspection, extension preflight/installation under `migration_owner`,
 * and atomic DDL + `<space>.__ns_migrations` commits with `unknown_commit_outcome` classification.
 *
 * @param options Target identifier and `migration_owner` connection URL or lazy resolver.
 * @returns A `MigrationStore` with `AsyncDisposable` pool cleanup.
 * @example
 * ```ts
 * import { createPostgresMigrationStore } from '@netscript/database-drizzle-postgres/migrations';
 * const store = createPostgresMigrationStore({
 *   target: 'main',
 *   connection: 'postgres://postgres:secret@127.0.0.1:5432/app',
 * });
 * ```
 */
export function createPostgresMigrationStore(
  options: PostgresMigrationStoreOptions,
):
  & Parameters<(typeof import('@netscript/database-drizzle/migrations'))['createMigrationPort']>[0][
    'store'
  ]
  & AsyncDisposable {
  return buildMigrationStore(options);
}

/**
 * Create a live PostgreSQL 18 `MigrationPort` combining `@netscript/database-drizzle`'s
 * plan and hash orchestration with the advisory-locked PostgreSQL `MigrationStore`.
 *
 * @param options Target, `migration_owner` connection, validated spaces and operator extension approvals.
 * @returns A `MigrationPort` with `AsyncDisposable` cleanup.
 * @example
 * ```ts
 * import { createPostgresMigrationPort } from '@netscript/database-drizzle-postgres/migrations';
 * const port = createPostgresMigrationPort({
 *   target: 'main',
 *   connection: 'postgres://postgres:secret@127.0.0.1:5432/app',
 *   spaces: [],
 * });
 * ```
 */
export function createPostgresMigrationPort(
  options: PostgresMigrationStoreOptions & {
    readonly spaces: Parameters<
      (typeof import('@netscript/database-drizzle/migrations'))['createMigrationPort']
    >[0]['spaces'];
    readonly approvedExtensions?: Parameters<
      (typeof import('@netscript/database-drizzle/migrations'))['createMigrationPort']
    >[0]['approvedExtensions'];
  },
):
  & ReturnType<(typeof import('@netscript/database-drizzle/migrations'))['createMigrationPort']>
  & AsyncDisposable {
  const store = buildMigrationStore(options);
  const port = createMigrationPort({
    target: options.target,
    spaces: options.spaces,
    approvedExtensions: options.approvedExtensions,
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
