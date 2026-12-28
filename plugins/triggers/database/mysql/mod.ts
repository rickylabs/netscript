/**
 * @module @netscript/plugin-triggers/database/mysql
 *
 * Compiled MySQL 8 Drizzle database space (`ns_triggers`), event store,
 * idempotency store, and DLQ store for `@netscript/plugin-triggers`.
 *
 * @example
 * ```ts
 * import { nsTriggersSpace } from '@netscript/plugin-triggers/database/mysql';
 *
 * console.log(nsTriggersSpace.id, nsTriggersSpace.dialect); // 'ns_triggers', 'mysql'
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
  createDrizzleMysqlTriggerDlq as createDlqImpl,
  createDrizzleMysqlTriggerEventStore as createEventStoreImpl,
  createDrizzleMysqlTriggerIdempotency as createIdempotencyImpl,
  type DrizzleMysqlTriggerDlq as TriggerDlqImpl,
  type DrizzleMysqlTriggerDlqOptions as DlqOptionsImpl,
  type DrizzleMysqlTriggerEventStore as TriggerEventStoreImpl,
  type DrizzleMysqlTriggerIdempotency as TriggerIdempotencyImpl,
  type DrizzleMysqlTriggerIdempotencyOptions as IdempotencyOptionsImpl,
  type TriggersMysqlSpaceHandle,
} from './store.ts';

/** Compiled MySQL 8 space descriptor structurally assignable to `DbSpaceDescriptor`. */
export interface TriggersMysqlSpaceDescriptor {
  /** Logical space identifier (`'ns_triggers'`). */
  readonly id: string;
  /** Physical SQL dialect (`'mysql'`). */
  readonly dialect: 'mysql';
  /** Physical MySQL table prefix namespace (`'ns_triggers__'`). */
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
  /** Required PostgreSQL extensions (always empty on MySQL). */
  readonly extensions: readonly never[];
  /** Declared SQL views. */
  readonly views: readonly never[];
}

/** Compiled MySQL 8 space descriptor for `ns_triggers`. */
export const nsTriggersSpace: TriggersMysqlSpaceDescriptor = Object.freeze({
  ...emittedSpace,
  dialect: 'mysql' as const,
  extensions: Object.freeze([]),
  views: Object.freeze([]),
});

/** Drizzle table map for `ns_triggers`. */
export const nsTriggersSchema: Readonly<Record<string, unknown>> = Object.freeze({
  ...schemaTables,
});

/** Ordered, SHA-256-digested MySQL 8 migrations for `ns_triggers`. */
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

/** Typed Drizzle MySQL 8 trigger event store contract. */
export type DrizzleMysqlTriggerEventStore = TriggerEventStoreImpl;

/** Typed Drizzle MySQL 8 trigger idempotency store contract. */
export type DrizzleMysqlTriggerIdempotency = TriggerIdempotencyImpl;

/** Typed Drizzle MySQL 8 trigger DLQ store contract. */
export type DrizzleMysqlTriggerDlq = TriggerDlqImpl;

/** Options configuring the Drizzle MySQL 8 trigger idempotency store. */
export type DrizzleMysqlTriggerIdempotencyOptions = IdempotencyOptionsImpl;

/** Options configuring the Drizzle MySQL 8 trigger DLQ store. */
export type DrizzleMysqlTriggerDlqOptions = DlqOptionsImpl;

/** Create a typed Drizzle MySQL 8 `TriggerEventStorePort` over `ns_triggers__trigger_events`. */
export function createDrizzleMysqlTriggerEventStore(
  space: {
    execute<T>(
      work: (db: unknown) => Promise<T>,
      options?: { readonly signal?: AbortSignal; readonly operationName?: string },
    ): Promise<T>;
  },
  now?: () => Date,
): DrizzleMysqlTriggerEventStore {
  return createEventStoreImpl(space as TriggersMysqlSpaceHandle, now);
}

/** Create a typed Drizzle MySQL 8 `TriggerIdempotencyPort` over `ns_triggers__trigger_idempotency`. */
export function createDrizzleMysqlTriggerIdempotency(
  space: {
    execute<T>(
      work: (db: unknown) => Promise<T>,
      options?: { readonly signal?: AbortSignal; readonly operationName?: string },
    ): Promise<T>;
  },
  options?: DrizzleMysqlTriggerIdempotencyOptions,
): DrizzleMysqlTriggerIdempotency {
  return createIdempotencyImpl(space as TriggersMysqlSpaceHandle, options);
}

/** Create a typed Drizzle MySQL 8 `TriggerDlqPort` over `ns_triggers__trigger_dlq`. */
export function createDrizzleMysqlTriggerDlq(
  space: {
    execute<T>(
      work: (db: unknown) => Promise<T>,
      options?: { readonly signal?: AbortSignal; readonly operationName?: string },
    ): Promise<T>;
  },
  options?: DrizzleMysqlTriggerDlqOptions,
): DrizzleMysqlTriggerDlq {
  return createDlqImpl(space as TriggersMysqlSpaceHandle, options);
}
