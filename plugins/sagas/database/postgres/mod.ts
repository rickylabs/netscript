/**
 * @module @netscript/plugin-sagas/database/postgres
 *
 * Compiled PostgreSQL 18 Drizzle database space (`ns_sagas`), atomic transition/outbox
 * store, and read-model projection for `@netscript/plugin-sagas`.
 *
 * @example
 * ```ts
 * import { nsSagasSpace } from '@netscript/plugin-sagas/database/postgres';
 *
 * console.log(nsSagasSpace.id); // 'ns_sagas'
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
  createDrizzlePostgresSagaProjection as createProjectionImpl,
  createDrizzlePostgresSagaTransitionStore as createStoreImpl,
  type DrizzlePostgresSagaProjection as ProjectionImpl,
  type DrizzlePostgresSagaTransitionStore as StoreImpl,
  type DrizzlePostgresSagaTransitionStoreOptions as StoreOptionsImpl,
  type DrizzleSagaProjectionListOptions as ListOptionsImpl,
  isDrizzleSagaDatabaseHandle as isHandleImpl,
  type ProjectedSagaInstanceRecord as ProjectedRecordImpl,
  type SagasPostgresDatabaseHandle,
  type SagasPostgresSpaceHandle,
} from './store.ts';

/** Ordered SQL migration entry bundled inside `ns_sagas`. */
export interface SagasSpaceMigration {
  /** Unique local migration step identifier. */
  readonly id: string;
  /** Normalized PostgreSQL migration SQL. */
  readonly sql: string;
  /** Lower-case SHA-256 hex digest of `sql`. */
  readonly digest: string;
}

/** Compiled PostgreSQL 18 space descriptor structurally assignable to `DbSpaceDescriptor`. */
export interface SagasPostgresSpaceDescriptor {
  /** Logical space identifier (`'ns_sagas'`). */
  readonly id: string;
  /** Physical SQL dialect (`'postgres'`). */
  readonly dialect: 'postgres';
  /** Physical PostgreSQL schema name (`'ns_sagas'`). */
  readonly namespace: string;
  /** Drizzle table definitions owned by `ns_sagas`. */
  readonly schema: Readonly<Record<string, unknown>>;
  /** Direct space dependencies. */
  readonly dependsOn: readonly string[];
  /** Row-level security policy configuration. */
  readonly rls?: Readonly<{ readonly enabled: boolean }>;
  /** Ordered migration bundle. */
  readonly migrations: readonly SagasSpaceMigration[];
  /** Required PostgreSQL extensions. */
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

/** Compiled PostgreSQL 18 space descriptor for `ns_sagas`. */
export const nsSagasSpace: SagasPostgresSpaceDescriptor = Object.freeze({
  ...emittedSpace,
  dialect: 'postgres' as const,
  extensions: Object.freeze([]),
  views: Object.freeze([]),
});

/** Drizzle table map for `ns_sagas`. */
export const nsSagasSchema: Readonly<Record<string, unknown>> = Object.freeze({ ...schemaTables });

/** Ordered, SHA-256-digested PostgreSQL 18 migrations for `ns_sagas`. */
export const nsSagasMigrations: readonly SagasSpaceMigration[] = emittedMigrations;

/** Pure Zod wire DTO validator for `ns_sagas.saga_instances`. */
export const SagaInstanceSchema: SagasDtoValidator<SagaInstanceDto> = emittedSagaInstanceSchema;

/** Pure Zod wire DTO validator for `ns_sagas.netscript_command_outbox`. */
export const NetScriptCommandOutboxSchema: SagasDtoValidator<NetScriptCommandOutboxDto> =
  emittedOutboxSchema;

/** Validated wire DTO for `ns_sagas.saga_instances`. */
export type SagaInstanceDto = SagaInstanceSchemaValue;

/** Validated wire DTO for `ns_sagas.netscript_command_outbox`. */
export type NetScriptCommandOutboxDto = NetScriptCommandOutboxSchemaValue;

/** Server storage row type for `ns_sagas.saga_instances`. */
export type SagaInstanceRow = EmittedSagaInstanceRow;

/** Server storage row type for `ns_sagas.netscript_command_outbox`. */
export type NetScriptCommandOutboxRow = EmittedOutboxRow;

/** Options configuring the Drizzle PostgreSQL 18 atomic saga transition store. */
export type DrizzlePostgresSagaTransitionStoreOptions = StoreOptionsImpl;

/** Atomic Drizzle PostgreSQL 18 saga transition store contract. */
export type DrizzlePostgresSagaTransitionStore = StoreImpl;

/** Filter options for listing projected saga instances. */
export type DrizzleSagaProjectionListOptions = ListOptionsImpl;

/** Projected row returned from `ns_sagas.saga_instances`. */
export type ProjectedSagaInstanceRecord = ProjectedRecordImpl;

/** Drizzle PostgreSQL 18 saga instance projection with read helpers. */
export type DrizzlePostgresSagaProjection = ProjectionImpl;

/** Create an atomic Drizzle PostgreSQL 18 saga transition/outbox store over `ns_sagas`. */
export function createDrizzlePostgresSagaTransitionStore(
  db: {
    readonly spaces: Readonly<
      Record<
        string,
        {
          execute<T>(
            work: (db: unknown) => Promise<T>,
            options?: { readonly signal?: AbortSignal; readonly operationName?: string },
          ): Promise<T>;
        } | undefined
      >
    >;
    withSpaces<T>(
      selectedSpaces: readonly SagasPostgresSpaceDescriptor[],
      fn: (handles: Readonly<Record<string, unknown>>) => Promise<T>,
      options?: { readonly signal?: AbortSignal; readonly operationName?: string },
    ): Promise<T>;
  },
  options?: DrizzlePostgresSagaTransitionStoreOptions,
): DrizzlePostgresSagaTransitionStore {
  return createStoreImpl(db as SagasPostgresDatabaseHandle, options);
}

/** Create a Drizzle PostgreSQL 18 saga instance projection over `ns_sagas.saga_instances`. */
export function createDrizzlePostgresSagaProjection(
  space: {
    execute<T>(
      work: (db: unknown) => Promise<T>,
      options?: { readonly signal?: AbortSignal; readonly operationName?: string },
    ): Promise<T>;
  },
): DrizzlePostgresSagaProjection {
  return createProjectionImpl(space as SagasPostgresSpaceHandle);
}

/** Runtime guard recognizing a Drizzle PostgreSQL database handle containing `ns_sagas`. */
export function isDrizzleSagaDatabaseHandle(value: unknown): boolean {
  return isHandleImpl(value);
}
