/**
 * @module @netscript/plugin-triggers/database/mssql
 *
 * Compiled SQL Server 2022+ Drizzle database space (`ns_triggers`), event store,
 * idempotency store, and DLQ store for `@netscript/plugin-triggers`.
 *
 * @example
 * ```ts
 * import { nsTriggersSpace } from '@netscript/plugin-triggers/database/mssql';
 *
 * console.log(nsTriggersSpace.id, nsTriggersSpace.dialect); // 'ns_triggers', 'mssql'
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
  createDrizzleMssqlTriggerDlq as createDlqImpl,
  createDrizzleMssqlTriggerEventStore as createEventStoreImpl,
  createDrizzleMssqlTriggerIdempotency as createIdempotencyImpl,
  type DrizzleMssqlTriggerDlq as TriggerDlqImpl,
  type DrizzleMssqlTriggerDlqOptions as DlqOptionsImpl,
  type DrizzleMssqlTriggerEventStore as TriggerEventStoreImpl,
  type DrizzleMssqlTriggerIdempotency as TriggerIdempotencyImpl,
  type DrizzleMssqlTriggerIdempotencyOptions as IdempotencyOptionsImpl,
  type TriggersMssqlSpaceHandle,
} from './store.ts';

/** Compiled SQL Server 2022+ space descriptor structurally assignable to `DbSpaceDescriptor`. */
export interface TriggersMssqlSpaceDescriptor {
  /** Logical space identifier (`'ns_triggers'`). */
  readonly id: string;
  /** Physical SQL dialect (`'mssql'`). */
  readonly dialect: 'mssql';
  /** Physical SQL Server schema name (`'ns_triggers'`). */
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
  /** Required PostgreSQL extensions (always empty on SQL Server). */
  readonly extensions: readonly never[];
  /** Declared SQL views. */
  readonly views: readonly never[];
}

/** Compiled SQL Server 2022+ space descriptor for `ns_triggers`. */
export const nsTriggersSpace: TriggersMssqlSpaceDescriptor = Object.freeze({
  ...emittedSpace,
  dialect: 'mssql' as const,
  extensions: Object.freeze([]),
  views: Object.freeze([]),
});

/** Drizzle table map for `ns_triggers`. */
export const nsTriggersSchema: Readonly<Record<string, unknown>> = Object.freeze({
  ...schemaTables,
});

/** Ordered, SHA-256-digested SQL Server migrations for `ns_triggers`. */
export const nsTriggersMigrations: readonly {
  readonly id: string;
  readonly sql: string;
  readonly digest: string;
}[] = emittedMigrations;

/** Server storage row type for `[ns_triggers].[trigger_events]`. */
export type TriggerEventRow = EmittedTriggerEventRow;

/** Server storage row type for `[ns_triggers].[trigger_definitions]`. */
export type TriggerDefinitionRow = EmittedTriggerDefinitionRow;

/** Server storage row type for `[ns_triggers].[trigger_dlq]`. */
export type TriggerDlqRow = EmittedTriggerDlqRow;

/** Typed Drizzle SQL Server trigger event store contract. */
export type DrizzleMssqlTriggerEventStore = TriggerEventStoreImpl;

/** Typed Drizzle SQL Server trigger idempotency store contract. */
export type DrizzleMssqlTriggerIdempotency = TriggerIdempotencyImpl;

/** Typed Drizzle SQL Server trigger DLQ store contract. */
export type DrizzleMssqlTriggerDlq = TriggerDlqImpl;

/** Options configuring the Drizzle SQL Server trigger idempotency store. */
export type DrizzleMssqlTriggerIdempotencyOptions = IdempotencyOptionsImpl;

/** Options configuring the Drizzle SQL Server trigger DLQ store. */
export type DrizzleMssqlTriggerDlqOptions = DlqOptionsImpl;

/** Create a typed Drizzle SQL Server `TriggerEventStorePort` over `[ns_triggers].[trigger_events]`. */
export function createDrizzleMssqlTriggerEventStore(
  space: {
    execute<T>(
      work: (db: unknown) => Promise<T>,
      options?: { readonly signal?: AbortSignal; readonly operationName?: string },
    ): Promise<T>;
  },
  now?: () => Date,
): DrizzleMssqlTriggerEventStore {
  return createEventStoreImpl(space as TriggersMssqlSpaceHandle, now);
}

/** Create a typed Drizzle SQL Server `TriggerIdempotencyPort` over `[ns_triggers].[trigger_idempotency]`. */
export function createDrizzleMssqlTriggerIdempotency(
  space: {
    execute<T>(
      work: (db: unknown) => Promise<T>,
      options?: { readonly signal?: AbortSignal; readonly operationName?: string },
    ): Promise<T>;
  },
  options?: DrizzleMssqlTriggerIdempotencyOptions,
): DrizzleMssqlTriggerIdempotency {
  return createIdempotencyImpl(space as TriggersMssqlSpaceHandle, options);
}

/** Create a typed Drizzle SQL Server `TriggerDlqPort` over `[ns_triggers].[trigger_dlq]`. */
export function createDrizzleMssqlTriggerDlq(
  space: {
    execute<T>(
      work: (db: unknown) => Promise<T>,
      options?: { readonly signal?: AbortSignal; readonly operationName?: string },
    ): Promise<T>;
  },
  options?: DrizzleMssqlTriggerDlqOptions,
): DrizzleMssqlTriggerDlq {
  return createDlqImpl(space as TriggersMssqlSpaceHandle, options);
}
