/**
 * @module @netscript/plugin-sagas/database/sqlite
 *
 * Compiled SQLite and Turso Drizzle database spaces (`ns_sagas`), atomic transition/outbox
 * store, and read-model projection for `@netscript/plugin-sagas`.
 *
 * Exports both `nsSagasSpace` (`dialect: 'sqlite'`) and `nsSagasTursoSpace` (`dialect: 'turso'`)
 * sharing the same `sqliteTable` schema and migrations.
 *
 * @example
 * ```ts
 * import { nsSagasSpace, nsSagasTursoSpace } from '@netscript/plugin-sagas/database/sqlite';
 *
 * console.log(nsSagasSpace.dialect, nsSagasTursoSpace.dialect); // 'sqlite', 'turso'
 * ```
 */

import {
  NetScriptCommandOutboxSchema as emittedOutboxSchema,
  type NetScriptCommandOutboxSchemaValue,
  SagaInstanceSchema as emittedSagaInstanceSchema,
  type SagaInstanceSchemaValue,
} from './dto.ts';
import { migrations as emittedMigrations } from './migrations.generated.ts';
import * as schemaTables from './schema.ts';
import {
  type NetScriptCommandOutboxRow as EmittedOutboxRow,
  type SagaInstanceRow as EmittedSagaInstanceRow,
  space as emittedSpace,
} from './space.generated.ts';
import {
  createDrizzleSqliteSagaProjection as createProjectionImpl,
  createDrizzleSqliteSagaTransitionStore as createStoreImpl,
  type DrizzleSagaProjectionListOptions as ListOptionsImpl,
  type DrizzleSqliteSagaProjection as ProjectionImpl,
  type DrizzleSqliteSagaTransitionStore as StoreImpl,
  type DrizzleSqliteSagaTransitionStoreOptions as StoreOptionsImpl,
  type ProjectedSagaInstanceRecord as ProjectedRecordImpl,
  type SagasSqliteDatabaseHandle,
  type SagasSqliteSpaceHandle,
} from './store.ts';

/** Ordered SQL migration entry bundled inside `ns_sagas`. */
export interface SagasSpaceMigration {
  /** Unique local migration step identifier. */
  readonly id: string;
  /** Normalized SQLite/Turso migration SQL. */
  readonly sql: string;
  /** Lower-case SHA-256 hex digest of `sql`. */
  readonly digest: string;
}

/** Compiled SQLite space descriptor structurally assignable to `DbSpaceDescriptor`. */
export interface SagasSqliteSpaceDescriptor {
  /** Logical space identifier (`'ns_sagas'`). */
  readonly id: string;
  /** Physical SQL dialect (`'sqlite'`). */
  readonly dialect: 'sqlite';
  /** Physical SQLite table prefix namespace (`'ns_sagas__'`). */
  readonly namespace: string;
  /** Drizzle table definitions owned by `ns_sagas`. */
  readonly schema: Readonly<Record<string, unknown>>;
  /** Direct space dependencies. */
  readonly dependsOn: readonly string[];
  /** Ordered migration bundle. */
  readonly migrations: readonly SagasSpaceMigration[];
  /** Required PostgreSQL extensions (always empty on SQLite). */
  readonly extensions: readonly never[];
  /** Declared SQL views. */
  readonly views: readonly never[];
}

/** Compiled Turso space descriptor structurally assignable to `DbSpaceDescriptor`. */
export interface SagasTursoSpaceDescriptor {
  /** Logical space identifier (`'ns_sagas'`). */
  readonly id: string;
  /** Physical SQL dialect (`'turso'`). */
  readonly dialect: 'turso';
  /** Physical Turso table prefix namespace (`'ns_sagas__'`). */
  readonly namespace: string;
  /** Drizzle table definitions owned by `ns_sagas`. */
  readonly schema: Readonly<Record<string, unknown>>;
  /** Direct space dependencies. */
  readonly dependsOn: readonly string[];
  /** Ordered migration bundle. */
  readonly migrations: readonly SagasSpaceMigration[];
  /** Required PostgreSQL extensions (always empty on Turso). */
  readonly extensions: readonly never[];
  /** Declared SQL views. */
  readonly views: readonly never[];
}

/** Structural validator contract exposed by emitted saga wire DTO schemas. */
export interface SagasDtoValidator<T> {
  /** Parse and return a validated DTO, throwing on invalid input. */
  parse(input: unknown): T;
  /** Parse without throwing, returning a discriminated validation outcome. */
  safeParse(
    input: unknown,
  ): { readonly success: true; readonly data: T } | {
    readonly success: false;
    readonly error: unknown;
  };
}

/** Compiled SQLite space descriptor for `ns_sagas`. */
export const nsSagasSpace: SagasSqliteSpaceDescriptor = Object.freeze({
  ...emittedSpace,
  dialect: 'sqlite' as const,
  extensions: Object.freeze([]),
  views: Object.freeze([]),
});

/** Compiled Turso space descriptor for `ns_sagas` sharing SQLite tables and migrations. */
export const nsSagasTursoSpace: SagasTursoSpaceDescriptor = Object.freeze({
  ...emittedSpace,
  dialect: 'turso' as const,
  extensions: Object.freeze([]),
  views: Object.freeze([]),
});

/** Drizzle table map for `ns_sagas`. */
export const nsSagasSchema: Readonly<Record<string, unknown>> = Object.freeze({ ...schemaTables });

/** Ordered, SHA-256-digested SQLite/Turso migrations for `ns_sagas`. */
export const nsSagasMigrations: readonly SagasSpaceMigration[] = emittedMigrations;

/** Pure Zod wire DTO validator for `ns_sagas__saga_instances`. */
export const SagaInstanceSchema: SagasDtoValidator<SagaInstanceDto> = emittedSagaInstanceSchema;

/** Pure Zod wire DTO validator for `ns_sagas__netscript_command_outbox`. */
export const NetScriptCommandOutboxSchema: SagasDtoValidator<NetScriptCommandOutboxDto> =
  emittedOutboxSchema;

/** Validated wire DTO for `ns_sagas__saga_instances`. */
export type SagaInstanceDto = SagaInstanceSchemaValue;

/** Validated wire DTO for `ns_sagas__netscript_command_outbox`. */
export type NetScriptCommandOutboxDto = NetScriptCommandOutboxSchemaValue;

/** Server storage row type for `ns_sagas__saga_instances`. */
export type SagaInstanceRow = EmittedSagaInstanceRow;

/** Server storage row type for `ns_sagas__netscript_command_outbox`. */
export type NetScriptCommandOutboxRow = EmittedOutboxRow;

/** Options configuring the Drizzle SQLite/Turso atomic saga transition store. */
export type DrizzleSqliteSagaTransitionStoreOptions = StoreOptionsImpl;

/** Atomic Drizzle SQLite/Turso saga transition store contract. */
export type DrizzleSqliteSagaTransitionStore = StoreImpl;

/** Filter options for listing projected saga instances. */
export type DrizzleSagaProjectionListOptions = ListOptionsImpl;

/** Projected row returned from `ns_sagas__saga_instances`. */
export type ProjectedSagaInstanceRecord = ProjectedRecordImpl;

/** Drizzle SQLite/Turso saga instance projection with read helpers. */
export type DrizzleSqliteSagaProjection = ProjectionImpl;

/** Create an atomic Drizzle SQLite or Turso saga transition/outbox store over `ns_sagas`. */
export function createDrizzleSqliteSagaTransitionStore(
  db: {
    readonly spaces: Readonly<
      Record<
        string,
        {
          readonly descriptor?: Readonly<{ readonly dialect?: string }>;
          execute<T>(
            work: (db: unknown) => Promise<T>,
            options?: { readonly signal?: AbortSignal; readonly operationName?: string },
          ): Promise<T>;
        } | undefined
      >
    >;
    withSpaces<T>(
      selectedSpaces: readonly (SagasSqliteSpaceDescriptor | SagasTursoSpaceDescriptor)[],
      fn: (handles: Readonly<Record<string, unknown>>) => Promise<T>,
      options?: { readonly signal?: AbortSignal; readonly operationName?: string },
    ): Promise<T>;
  },
  options?: DrizzleSqliteSagaTransitionStoreOptions,
): DrizzleSqliteSagaTransitionStore {
  return createStoreImpl(db as SagasSqliteDatabaseHandle, options);
}

/** Create a Drizzle SQLite or Turso saga instance projection over `ns_sagas__saga_instances`. */
export function createDrizzleSqliteSagaProjection(
  space: {
    execute<T>(
      work: (db: unknown) => Promise<T>,
      options?: { readonly signal?: AbortSignal; readonly operationName?: string },
    ): Promise<T>;
  },
): DrizzleSqliteSagaProjection {
  return createProjectionImpl(space as SagasSqliteSpaceHandle);
}
