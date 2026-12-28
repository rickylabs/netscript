/**
 * Live Turso migration store and port supporting Local, Sync (remote-primary DDL with
 * offline refusal) and zero-FFI External targets using `<space>__ns_migrations` journals.
 *
 * @example
 * ```ts
 * import { createTursoMigrationStore } from '@netscript/database-drizzle-turso/migrations';
 * const store = createTursoMigrationStore({ target: 'main', mode: 'Local', connection: ':memory:' });
 * ```
 * @module
 */
import { createMigrationPort } from '@netscript/database-drizzle/migrations';
import {
  createTursoMigrationStore as buildMigrationStore,
  type TursoMigrationStoreOptions,
} from '../adapters/migration-store.ts';

export type { TursoMigrationStoreOptions };

/** Options for constructing a live Turso `MigrationPort`. */
export interface TursoMigrationPortOptions extends TursoMigrationStoreOptions {
  /** Validated Turso space descriptors whose bundled migrations will be planned and applied. */
  readonly spaces: Parameters<
    (typeof import('@netscript/database-drizzle/migrations'))['createMigrationPort']
  >[0]['spaces'];
}

/**
 * Create a live Turso `MigrationStore` supporting Local, Sync and External targets.
 *
 * @param options Target identifier, mode, connection location/URL and optional sync policy.
 * @returns A `MigrationStore` with `AsyncDisposable` cleanup.
 * @example
 * ```ts
 * import { createTursoMigrationStore } from '@netscript/database-drizzle-turso/migrations';
 * const store = createTursoMigrationStore({ target: 'main', mode: 'Local', connection: ':memory:' });
 * ```
 */
export function createTursoMigrationStore(
  options: TursoMigrationStoreOptions,
):
  & Parameters<(typeof import('@netscript/database-drizzle/migrations'))['createMigrationPort']>[0][
    'store'
  ]
  & AsyncDisposable {
  return buildMigrationStore(options);
}

/**
 * Create a live Turso `MigrationPort` combining `@netscript/database-drizzle`'s
 * plan and digest verification with Turso Local, Sync or External DDL commits.
 *
 * @param options Target identifier, mode, connection and validated Turso spaces.
 * @returns A `MigrationPort` with `AsyncDisposable` cleanup.
 * @example
 * ```ts
 * import { createTursoMigrationPort } from '@netscript/database-drizzle-turso/migrations';
 * const port = createTursoMigrationPort({ target: 'main', mode: 'Local', connection: ':memory:', spaces: [] });
 * ```
 */
export function createTursoMigrationPort(
  options: TursoMigrationPortOptions,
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
