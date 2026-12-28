/**
 * @module @netscript/plugin-triggers/database/sqlite
 *
 * Compiled SQLite and Turso Drizzle database spaces (`ns_triggers`), event store,
 * idempotency store, and DLQ store for `@netscript/plugin-triggers`.
 *
 * Exports both `nsTriggersSpace` (`dialect: 'sqlite'`) and `nsTriggersTursoSpace` (`dialect: 'turso'`)
 * sharing the same `sqliteTable` schema and migrations.
 *
 * @example
 * ```ts
 * import { nsTriggersSpace, nsTriggersTursoSpace } from '@netscript/plugin-triggers/database/sqlite';
 *
 * console.log(nsTriggersSpace.dialect, nsTriggersTursoSpace.dialect); // 'sqlite', 'turso'
 * ```
 */

import { migrations as emittedMigrations } from './migrations.generated.ts';
import * as schemaTables from './schema.ts';
import {
  space as emittedSpace,
  type TriggerDefinitionRow as EmittedTriggerDefinitionRow,
  type TriggerDlqRow as EmittedTriggerDlqRow,
  type TriggerEventRow as EmittedTriggerEventRow,
} from './space.generated.ts';
import {
  createDrizzleSqliteTriggerDlq as createDlqImpl,
  createDrizzleSqliteTriggerEventStore as createEventStoreImpl,
  createDrizzleSqliteTriggerIdempotency as createIdempotencyImpl,
  type DrizzleSqliteTriggerDlq as TriggerDlqImpl,
  type DrizzleSqliteTriggerDlqOptions as DlqOptionsImpl,
  type DrizzleSqliteTriggerEventStore as TriggerEventStoreImpl,
  type DrizzleSqliteTriggerIdempotency as TriggerIdempotencyImpl,
  type DrizzleSqliteTriggerIdempotencyOptions as IdempotencyOptionsImpl,
  type TriggersSqliteSpaceHandle,
} from './store.ts';

/** Compiled SQLite space descriptor structurally assignable to `DbSpaceDescriptor`. */
export interface TriggersSqliteSpaceDescriptor {
  /** Logical space identifier (`'ns_triggers'`). */
  readonly id: string;
  /** Physical SQL dialect (`'sqlite'`). */
  readonly dialect: 'sqlite';
  /** Physical SQLite table prefix namespace (`'ns_triggers__'`). */
  readonly namespace: string;
  /** Drizzle table definitions owned by `ns_triggers`. */
  readonly schema: Readonly<Record<string, unknown>>;
  /** Direct space dependencies. */
  readonly dependsOn: readonly string[];
  /** Ordered migration bundle. */
  readonly migrations: readonly {
    readonly id: string;
    readonly sql: string;
    readonly digest: string;
  }[];
  /** Required PostgreSQL extensions (always empty on SQLite). */
  readonly extensions: readonly never[];
  /** Declared SQL views. */
  readonly views: readonly never[];
}

/** Compiled Turso space descriptor structurally assignable to `DbSpaceDescriptor`. */
export interface TriggersTursoSpaceDescriptor {
  /** Logical space identifier (`'ns_triggers'`). */
  readonly id: string;
  /** Physical SQL dialect (`'turso'`). */
  readonly dialect: 'turso';
  /** Physical Turso table prefix namespace (`'ns_triggers__'`). */
  readonly namespace: string;
  /** Drizzle table definitions owned by `ns_triggers`. */
  readonly schema: Readonly<Record<string, unknown>>;
  /** Direct space dependencies. */
  readonly dependsOn: readonly string[];
  /** Ordered migration bundle. */
  readonly migrations: readonly {
    readonly id: string;
    readonly sql: string;
    readonly digest: string;
  }[];
  /** Required PostgreSQL extensions (always empty on Turso). */
  readonly extensions: readonly never[];
  /** Declared SQL views. */
  readonly views: readonly never[];
}

/** Compiled SQLite space descriptor for `ns_triggers`. */
export const nsTriggersSpace: TriggersSqliteSpaceDescriptor = Object.freeze({
  ...emittedSpace,
  dialect: 'sqlite' as const,
  extensions: Object.freeze([]),
  views: Object.freeze([]),
});

/** Compiled Turso space descriptor for `ns_triggers` sharing SQLite tables and migrations. */
export const nsTriggersTursoSpace: TriggersTursoSpaceDescriptor = Object.freeze({
  ...emittedSpace,
  dialect: 'turso' as const,
  extensions: Object.freeze([]),
  views: Object.freeze([]),
});

/** Drizzle table map for `ns_triggers`. */
export const nsTriggersSchema: Readonly<Record<string, unknown>> = Object.freeze({
  ...schemaTables,
});

/** Ordered, SHA-256-digested SQLite/Turso migrations for `ns_triggers`. */
export const nsTriggersMigrations: readonly {
  readonly id: string;
  readonly sql: string;
  readonly digest: string;
}[] = emittedMigrations;

/** Server storage row type for `ns_triggers__trigger_events`. */
export type TriggerEventRow = EmittedTriggerEventRow;

/** Server storage row type for `ns_triggers__trigger_definitions`. */
export type TriggerDefinitionRow = EmittedTriggerDefinitionRow;

/** Server storage row type for `ns_triggers__trigger_dlq`. */
export type TriggerDlqRow = EmittedTriggerDlqRow;

/** Typed Drizzle SQLite/Turso trigger event store contract. */
export type DrizzleSqliteTriggerEventStore = TriggerEventStoreImpl;

/** Typed Drizzle SQLite/Turso trigger idempotency store contract. */
export type DrizzleSqliteTriggerIdempotency = TriggerIdempotencyImpl;

/** Typed Drizzle SQLite/Turso trigger DLQ store contract. */
export type DrizzleSqliteTriggerDlq = TriggerDlqImpl;

/** Options configuring the Drizzle SQLite/Turso trigger idempotency store. */
export type DrizzleSqliteTriggerIdempotencyOptions = IdempotencyOptionsImpl;

/** Options configuring the Drizzle SQLite/Turso trigger DLQ store. */
export type DrizzleSqliteTriggerDlqOptions = DlqOptionsImpl;

/** Create a typed Drizzle SQLite/Turso `TriggerEventStorePort` over `ns_triggers__trigger_events`. */
export function createDrizzleSqliteTriggerEventStore(
  space: {
    execute<T>(
      work: (db: unknown) => Promise<T>,
      options?: { readonly signal?: AbortSignal; readonly operationName?: string },
    ): Promise<T>;
  },
  now?: () => Date,
): DrizzleSqliteTriggerEventStore {
  return createEventStoreImpl(space as TriggersSqliteSpaceHandle, now);
}

/** Create a typed Drizzle SQLite/Turso `TriggerIdempotencyPort` over `ns_triggers__trigger_idempotency`. */
export function createDrizzleSqliteTriggerIdempotency(
  space: {
    execute<T>(
      work: (db: unknown) => Promise<T>,
      options?: { readonly signal?: AbortSignal; readonly operationName?: string },
    ): Promise<T>;
  },
  options?: DrizzleSqliteTriggerIdempotencyOptions,
): DrizzleSqliteTriggerIdempotency {
  return createIdempotencyImpl(space as TriggersSqliteSpaceHandle, options);
}

/** Create a typed Drizzle SQLite/Turso `TriggerDlqPort` over `ns_triggers__trigger_dlq`. */
export function createDrizzleSqliteTriggerDlq(
  space: {
    execute<T>(
      work: (db: unknown) => Promise<T>,
      options?: { readonly signal?: AbortSignal; readonly operationName?: string },
    ): Promise<T>;
  },
  options?: DrizzleSqliteTriggerDlqOptions,
): DrizzleSqliteTriggerDlq {
  return createDlqImpl(space as TriggersSqliteSpaceHandle, options);
}
