/**
 * Live SQL Server 2022+ migration store and port backed by session-owned `sp_getapplock`
 * and atomic per-step DDL transactions into `[<space>].[__ns_migrations]`.
 *
 * @example
 * ```ts
 * import { createMssqlMigrationStore } from '@netscript/database-drizzle-mssql/migrations';
 * const store = createMssqlMigrationStore({
 *   target: 'main',
 *   connection: 'Server=127.0.0.1,1433;Database=app;User ID=sa;Password=secret;Encrypt=true;TrustServerCertificate=true',
 * });
 * ```
 * @module
 */
import { createMigrationPort } from '@netscript/database-drizzle/migrations';
import {
  createMssqlMigrationStore as buildMigrationStore,
  type MssqlMigrationStoreOptions,
} from '../adapters/migration-store.ts';

export type { MssqlMigrationStoreOptions };

/** Options for constructing a live SQL Server `MigrationPort`. */
export interface MssqlMigrationPortOptions extends MssqlMigrationStoreOptions {
  /** Validated SQL Server space descriptors whose bundled migrations will be planned and applied. */
  readonly spaces: Parameters<
    (typeof import('@netscript/database-drizzle/migrations'))['createMigrationPort']
  >[0]['spaces'];
}

/**
 * Create a live SQL Server `MigrationStore` backed by `sp_getapplock` and atomic
 * DDL commits into `[<space>].[__ns_migrations]`.
 *
 * @param options Target identifier and SQL Server connection string or resolver.
 * @returns A `MigrationStore` with `AsyncDisposable` cleanup.
 * @example
 * ```ts
 * import { createMssqlMigrationStore } from '@netscript/database-drizzle-mssql/migrations';
 * const store = createMssqlMigrationStore({
 *   target: 'main',
 *   connection: 'Server=127.0.0.1,1433;Database=app;User ID=sa;Password=secret;Encrypt=true;TrustServerCertificate=true',
 * });
 * ```
 */
export function createMssqlMigrationStore(
  options: MssqlMigrationStoreOptions,
):
  & Parameters<(typeof import('@netscript/database-drizzle/migrations'))['createMigrationPort']>[0][
    'store'
  ]
  & AsyncDisposable {
  return buildMigrationStore(options);
}

/**
 * Create a live SQL Server `MigrationPort` combining `@netscript/database-drizzle`'s
 * plan and digest verification with transactional `sp_getapplock` DDL commits.
 *
 * @param options Target identifier, SQL Server connection and validated SQL Server spaces.
 * @returns A `MigrationPort` with `AsyncDisposable` cleanup.
 * @example
 * ```ts
 * import { createMssqlMigrationPort } from '@netscript/database-drizzle-mssql/migrations';
 * const port = createMssqlMigrationPort({
 *   target: 'main',
 *   connection: 'Server=127.0.0.1,1433;Database=app;User ID=sa;Password=secret;Encrypt=true;TrustServerCertificate=true',
 *   spaces: [],
 * });
 * ```
 */
export function createMssqlMigrationPort(
  options: MssqlMigrationPortOptions,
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
