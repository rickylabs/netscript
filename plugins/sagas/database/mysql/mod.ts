/**
 * @module @netscript/plugin-sagas/database/mysql
 *
 * Compiled MySQL 8 Drizzle database space (`ns_sagas`), atomic transition/outbox
 * store, and read-model projection for `@netscript/plugin-sagas`.
 *
 * @example
 * ```ts
 * import { nsSagasSpace } from '@netscript/plugin-sagas/database/mysql';
 *
 * console.log(nsSagasSpace.id, nsSagasSpace.dialect); // 'ns_sagas', 'mysql'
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
  createDrizzleMysqlSagaProjection as createProjectionImpl,
  createDrizzleMysqlSagaTransitionStore as createStoreImpl,
  type DrizzleMysqlSagaProjection as ProjectionImpl,
  type DrizzleMysqlSagaTransitionStore as StoreImpl,
  type DrizzleMysqlSagaTransitionStoreOptions as StoreOptionsImpl,
  type DrizzleSagaProjectionListOptions as ListOptionsImpl,
  type ProjectedSagaInstanceRecord as ProjectedRecordImpl,
  type SagasMysqlDatabaseHandle,
  type SagasMysqlSpaceHandle,
} from './store.ts';

/** Ordered SQL migration entry bundled inside `ns_sagas`. */
export interface SagasSpaceMigration {
  /** Unique local migration step identifier. */
  readonly id: string;
  /** Normalized MySQL migration SQL. */
  readonly sql: string;
  /** Lower-case SHA-256 hex digest of `sql`. */
  readonly digest: string;
}

/** Compiled MySQL 8 space descriptor structurally assignable to `DbSpaceDescriptor`. */
export interface SagasMysqlSpaceDescriptor {
  /** Logical space identifier (`'ns_sagas'`). */
  readonly id: string;
  /** Physical SQL dialect (`'mysql'`). */
  readonly dialect: 'mysql';
  /** Physical MySQL table prefix namespace (`'ns_sagas__'`). */
  readonly namespace: string;
  /** Drizzle table definitions owned by `ns_sagas`. */
  readonly schema: Readonly<Record<string, unknown>>;
  /** Direct space dependencies. */
  readonly dependsOn: readonly string[];
  /** Ordered migration bundle. */
  readonly migrations: readonly SagasSpaceMigration[];
  /** Required PostgreSQL extensions (always empty on MySQL). */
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

/** Compiled MySQL 8 space descriptor for `ns_sagas`. */
export const nsSagasSpace: SagasMysqlSpaceDescriptor = Object.freeze({
  ...emittedSpace,
  dialect: 'mysql' as const,
  extensions: Object.freeze([]),
  views: Object.freeze([]),
});

/** Drizzle table map for `ns_sagas`. */
export const nsSagasSchema: Readonly<Record<string, unknown>> = Object.freeze({ ...schemaTables });

/** Ordered, SHA-256-digested MySQL 8 migrations for `ns_sagas`. */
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

/** Options configuring the Drizzle MySQL 8 atomic saga transition store. */
export type DrizzleMysqlSagaTransitionStoreOptions = StoreOptionsImpl;

/** Atomic Drizzle MySQL 8 saga transition store contract. */
export type DrizzleMysqlSagaTransitionStore = StoreImpl;

/** Filter options for listing projected saga instances. */
export type DrizzleSagaProjectionListOptions = ListOptionsImpl;

/** Projected row returned from `ns_sagas__saga_instances`. */
export type ProjectedSagaInstanceRecord = ProjectedRecordImpl;

/** Drizzle MySQL 8 saga instance projection with read helpers. */
export type DrizzleMysqlSagaProjection = ProjectionImpl;

/** Create an atomic Drizzle MySQL 8 saga transition/outbox store over `ns_sagas`. */
export function createDrizzleMysqlSagaTransitionStore(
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
      selectedSpaces: readonly SagasMysqlSpaceDescriptor[],
      fn: (handles: Readonly<Record<string, unknown>>) => Promise<T>,
      options?: { readonly signal?: AbortSignal; readonly operationName?: string },
    ): Promise<T>;
  },
  options?: DrizzleMysqlSagaTransitionStoreOptions,
): DrizzleMysqlSagaTransitionStore {
  return createStoreImpl(db as SagasMysqlDatabaseHandle, options);
}

/** Create a Drizzle MySQL 8 saga instance projection over `ns_sagas__saga_instances`. */
export function createDrizzleMysqlSagaProjection(
  space: {
    execute<T>(
      work: (db: unknown) => Promise<T>,
      options?: { readonly signal?: AbortSignal; readonly operationName?: string },
    ): Promise<T>;
  },
): DrizzleMysqlSagaProjection {
  return createProjectionImpl(space as SagasMysqlSpaceHandle);
}
