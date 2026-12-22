/**
 * @module @netscript/plugin-sagas/database/mssql
 *
 * Compiled SQL Server 2022+ Drizzle database space (`ns_sagas`), atomic transition/outbox
 * store, and read-model projection for `@netscript/plugin-sagas`.
 *
 * @example
 * ```ts
 * import { nsSagasSpace } from '@netscript/plugin-sagas/database/mssql';
 *
 * console.log(nsSagasSpace.id, nsSagasSpace.dialect); // 'ns_sagas', 'mssql'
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
  createDrizzleMssqlSagaProjection as createProjectionImpl,
  createDrizzleMssqlSagaTransitionStore as createStoreImpl,
  type DrizzleMssqlSagaProjection as ProjectionImpl,
  type DrizzleMssqlSagaTransitionStore as StoreImpl,
  type DrizzleMssqlSagaTransitionStoreOptions as StoreOptionsImpl,
  type DrizzleSagaProjectionListOptions as ListOptionsImpl,
  type ProjectedSagaInstanceRecord as ProjectedRecordImpl,
  type SagasMssqlDatabaseHandle,
  type SagasMssqlSpaceHandle,
} from './store.ts';

/** Ordered SQL migration entry bundled inside `ns_sagas`. */
export interface SagasSpaceMigration {
  /** Unique local migration step identifier. */
  readonly id: string;
  /** Normalized SQL Server migration SQL. */
  readonly sql: string;
  /** Lower-case SHA-256 hex digest of `sql`. */
  readonly digest: string;
}

/** Compiled SQL Server 2022+ space descriptor structurally assignable to `DbSpaceDescriptor`. */
export interface SagasMssqlSpaceDescriptor {
  /** Logical space identifier (`'ns_sagas'`). */
  readonly id: string;
  /** Physical SQL dialect (`'mssql'`). */
  readonly dialect: 'mssql';
  /** Physical SQL Server schema name (`'ns_sagas'`). */
  readonly namespace: string;
  /** Drizzle table definitions owned by `ns_sagas`. */
  readonly schema: Readonly<Record<string, unknown>>;
  /** Direct space dependencies. */
  readonly dependsOn: readonly string[];
  /** Ordered migration bundle. */
  readonly migrations: readonly SagasSpaceMigration[];
  /** Required PostgreSQL extensions (always empty on SQL Server). */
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

/** Compiled SQL Server 2022+ space descriptor for `ns_sagas`. */
export const nsSagasSpace: SagasMssqlSpaceDescriptor = Object.freeze({
  ...emittedSpace,
  dialect: 'mssql' as const,
  extensions: Object.freeze([]),
  views: Object.freeze([]),
});

/** Drizzle table map for `ns_sagas`. */
export const nsSagasSchema: Readonly<Record<string, unknown>> = Object.freeze({ ...schemaTables });

/** Ordered, SHA-256-digested SQL Server migrations for `ns_sagas`. */
export const nsSagasMigrations: readonly SagasSpaceMigration[] = emittedMigrations;

/** Pure Zod wire DTO validator for `[ns_sagas].[saga_instances]`. */
export const SagaInstanceSchema: SagasDtoValidator<SagaInstanceDto> = emittedSagaInstanceSchema;

/** Pure Zod wire DTO validator for `[ns_sagas].[netscript_command_outbox]`. */
export const NetScriptCommandOutboxSchema: SagasDtoValidator<NetScriptCommandOutboxDto> =
  emittedOutboxSchema;

/** Validated wire DTO for `[ns_sagas].[saga_instances]`. */
export type SagaInstanceDto = SagaInstanceSchemaValue;

/** Validated wire DTO for `[ns_sagas].[netscript_command_outbox]`. */
export type NetScriptCommandOutboxDto = NetScriptCommandOutboxSchemaValue;

/** Server storage row type for `[ns_sagas].[saga_instances]`. */
export type SagaInstanceRow = EmittedSagaInstanceRow;

/** Server storage row type for `[ns_sagas].[netscript_command_outbox]`. */
export type NetScriptCommandOutboxRow = EmittedOutboxRow;

/** Options configuring the Drizzle SQL Server atomic saga transition store. */
export type DrizzleMssqlSagaTransitionStoreOptions = StoreOptionsImpl;

/** Atomic Drizzle SQL Server saga transition store contract. */
export type DrizzleMssqlSagaTransitionStore = StoreImpl;

/** Filter options for listing projected saga instances. */
export type DrizzleSagaProjectionListOptions = ListOptionsImpl;

/** Projected row returned from `[ns_sagas].[saga_instances]`. */
export type ProjectedSagaInstanceRecord = ProjectedRecordImpl;

/** Drizzle SQL Server saga instance projection with read helpers. */
export type DrizzleMssqlSagaProjection = ProjectionImpl;

/** Create an atomic Drizzle SQL Server saga transition/outbox store over `ns_sagas`. */
export function createDrizzleMssqlSagaTransitionStore(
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
      selectedSpaces: readonly SagasMssqlSpaceDescriptor[],
      fn: (handles: Readonly<Record<string, unknown>>) => Promise<T>,
      options?: { readonly signal?: AbortSignal; readonly operationName?: string },
    ): Promise<T>;
  },
  options?: DrizzleMssqlSagaTransitionStoreOptions,
): DrizzleMssqlSagaTransitionStore {
  return createStoreImpl(db as SagasMssqlDatabaseHandle, options);
}

/** Create a Drizzle SQL Server saga instance projection over `[ns_sagas].[saga_instances]`. */
export function createDrizzleMssqlSagaProjection(
  space: {
    execute<T>(
      work: (db: unknown) => Promise<T>,
      options?: { readonly signal?: AbortSignal; readonly operationName?: string },
    ): Promise<T>;
  },
): DrizzleMssqlSagaProjection {
  return createProjectionImpl(space as SagasMssqlSpaceHandle);
}
