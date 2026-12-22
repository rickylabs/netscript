/**
 * Multi-dialect Drizzle dispatch for `@netscript/plugin-sagas`.
 *
 * Detects the bound dialect from `db.spaces.ns_sagas.descriptor?.dialect`
 * (defaulting to `'postgres'` when omitted by legacy test doubles) and lazily
 * loads the matching dialect store and projection module so unused drivers are
 * never imported.
 *
 * @module
 */

import type { SagaTransitionStore } from '@netscript/plugin-sagas-core/ports';
import type { SagaInstanceProjectionPort } from './saga-instance-projection.ts';

/** Structural multi-dialect Drizzle database handle carrying `ns_sagas`. */
export interface DrizzleSagasDatabaseHandleLike {
  readonly spaces: Readonly<{
    readonly ns_sagas: Readonly<{
      readonly descriptor?: Readonly<{ readonly dialect?: string }>;
      execute<T>(
        work: (db: unknown) => Promise<T>,
        options?: { readonly signal?: AbortSignal; readonly operationName?: string },
      ): Promise<T>;
    }>;
  }>;
  withSpaces<T>(
    selectedSpaces: readonly unknown[],
    fn: (handles: Readonly<Record<string, unknown>>) => Promise<T>,
    options?: { readonly signal?: AbortSignal; readonly operationName?: string },
  ): Promise<T>;
}

/** Recognize any Drizzle database handle exposing `withSpaces` and `spaces.ns_sagas.execute`. */
export function isMultiDialectDrizzleSagaDatabaseHandle(
  value: unknown,
): value is DrizzleSagasDatabaseHandleLike {
  if (typeof value !== 'object' || value === null) return false;
  if (typeof Reflect.get(value, 'withSpaces') !== 'function') return false;
  const spaces = Reflect.get(value, 'spaces');
  if (typeof spaces !== 'object' || spaces === null) return false;
  const nsSagas = Reflect.get(spaces, 'ns_sagas');
  return typeof nsSagas === 'object' && nsSagas !== null &&
    typeof Reflect.get(nsSagas, 'execute') === 'function';
}

/** Resolve the SQL dialect of a Drizzle `ns_sagas` space handle (`'postgres'` default). */
export function resolveSagasSpaceDialect(
  space: Readonly<{ readonly descriptor?: Readonly<{ readonly dialect?: string }> }>,
): 'postgres' | 'mysql' | 'mssql' | 'sqlite' | 'turso' {
  const dialect = space.descriptor?.dialect ?? 'postgres';
  switch (dialect) {
    case 'postgres':
    case 'mysql':
    case 'mssql':
    case 'sqlite':
    case 'turso':
      return dialect;
    default:
      throw new Error(`Unsupported Drizzle saga dialect: ${dialect}`);
  }
}

/** Lazily instantiate the dialect-matched Drizzle `SagaTransitionStore`. */
export async function createMultiDialectDrizzleSagaTransitionStore(
  db: DrizzleSagasDatabaseHandleLike,
): Promise<SagaTransitionStore> {
  const dialect = resolveSagasSpaceDialect(db.spaces.ns_sagas);
  switch (dialect) {
    case 'postgres': {
      const mod = await import('../../database/postgres/mod.ts');
      return mod.createDrizzlePostgresSagaTransitionStore(db);
    }
    case 'mysql': {
      const mod = await import('../../database/mysql/mod.ts');
      return mod.createDrizzleMysqlSagaTransitionStore(db);
    }
    case 'mssql': {
      const mod = await import('../../database/mssql/mod.ts');
      return mod.createDrizzleMssqlSagaTransitionStore(db);
    }
    case 'sqlite':
    case 'turso': {
      const mod = await import('../../database/sqlite/mod.ts');
      return mod.createDrizzleSqliteSagaTransitionStore(db);
    }
  }
}

/** Lazily instantiate the dialect-matched Drizzle `SagaInstanceProjectionPort`. */
export async function createMultiDialectDrizzleSagaProjection(
  space: DrizzleSagasDatabaseHandleLike['spaces']['ns_sagas'],
): Promise<SagaInstanceProjectionPort> {
  const dialect = resolveSagasSpaceDialect(space);
  switch (dialect) {
    case 'postgres': {
      const mod = await import('../../database/postgres/mod.ts');
      return mod.createDrizzlePostgresSagaProjection(space);
    }
    case 'mysql': {
      const mod = await import('../../database/mysql/mod.ts');
      return mod.createDrizzleMysqlSagaProjection(space);
    }
    case 'mssql': {
      const mod = await import('../../database/mssql/mod.ts');
      return mod.createDrizzleMssqlSagaProjection(space);
    }
    case 'sqlite':
    case 'turso': {
      const mod = await import('../../database/sqlite/mod.ts');
      return mod.createDrizzleSqliteSagaProjection(space);
    }
  }
}
