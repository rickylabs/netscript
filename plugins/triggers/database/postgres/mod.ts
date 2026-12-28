/**
 * @module @netscript/plugin-triggers/database/postgres
 *
 * Compiled PostgreSQL 18 Drizzle database space (`ns_triggers`), event store,
 * idempotency store, DLQ store, and Drizzle Realtime dispatch handler for `@netscript/plugin-triggers`.
 *
 * @example
 * ```ts
 * import { nsTriggersSpace } from '@netscript/plugin-triggers/database/postgres';
 *
 * console.log(nsTriggersSpace.id); // 'ns_triggers'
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
  createDrizzlePostgresTriggerDlq as createDlqImpl,
  createDrizzlePostgresTriggerEventStore as createEventStoreImpl,
  createDrizzlePostgresTriggerIdempotency as createIdempotencyImpl,
  createRealtimeTriggerHandler as createRealtimeHandlerImpl,
  type DrizzlePostgresTriggerDlq as TriggerDlqImpl,
  type DrizzlePostgresTriggerDlqOptions as DlqOptionsImpl,
  type DrizzlePostgresTriggerEventStore as TriggerEventStoreImpl,
  type DrizzlePostgresTriggerIdempotency as TriggerIdempotencyImpl,
  type DrizzlePostgresTriggerIdempotencyOptions as IdempotencyOptionsImpl,
  type RealtimeTriggerHandlerResult as RealtimeResultImpl,
  type RealtimeTriggerRowEvent as RealtimeRowEventImpl,
  type TriggersPostgresSpaceHandle,
} from './store.ts';

/** Compiled PostgreSQL 18 space descriptor structurally assignable to `DbSpaceDescriptor`. */
export interface TriggersPostgresSpaceDescriptor {
  /** Logical space identifier (`'ns_triggers'`). */
  readonly id: string;
  /** Physical SQL dialect (`'postgres'`). */
  readonly dialect: 'postgres';
  /** Physical PostgreSQL schema name (`'ns_triggers'`). */
  readonly namespace: string;
  /** Drizzle table definitions owned by `ns_triggers`. */
  readonly schema: Readonly<Record<string, unknown>>;
  /** Direct space dependencies. */
  readonly dependsOn: readonly string[];
  /** Row-level security policy configuration. */
  readonly rls?: Readonly<{ readonly enabled: boolean }>;
  /** Ordered migration bundle. */
  readonly migrations: readonly {
    readonly id: string;
    readonly sql: string;
    readonly digest: string;
  }[];
  /** Required PostgreSQL extensions. */
  readonly extensions: readonly never[];
  /** Declared SQL views. */
  readonly views: readonly never[];
}

/** Compiled PostgreSQL 18 space descriptor for `ns_triggers`. */
export const nsTriggersSpace: TriggersPostgresSpaceDescriptor = Object.freeze({
  ...emittedSpace,
  dialect: 'postgres' as const,
  extensions: Object.freeze([]),
  views: Object.freeze([]),
});

/** Drizzle table map for `ns_triggers`. */
export const nsTriggersSchema: Readonly<Record<string, unknown>> = Object.freeze({
  ...schemaTables,
});

/** Ordered, SHA-256-digested PostgreSQL 18 migrations for `ns_triggers`. */
export const nsTriggersMigrations: readonly {
  readonly id: string;
  readonly sql: string;
  readonly digest: string;
}[] = emittedMigrations;

/** Server storage row type for `ns_triggers.trigger_events`. */
export type TriggerEventRow = EmittedTriggerEventRow;

/** Server storage row type for `ns_triggers.trigger_definitions`. */
export type TriggerDefinitionRow = EmittedTriggerDefinitionRow;

/** Server storage row type for `ns_triggers.trigger_dlq`. */
export type TriggerDlqRow = EmittedTriggerDlqRow;

/** Typed Drizzle PostgreSQL 18 trigger event store contract. */
export type DrizzlePostgresTriggerEventStore = TriggerEventStoreImpl;

/** Typed Drizzle PostgreSQL 18 trigger idempotency store contract. */
export type DrizzlePostgresTriggerIdempotency = TriggerIdempotencyImpl;

/** Typed Drizzle PostgreSQL 18 trigger DLQ store contract. */
export type DrizzlePostgresTriggerDlq = TriggerDlqImpl;

/** Options configuring the Drizzle PostgreSQL 18 trigger idempotency store. */
export type DrizzlePostgresTriggerIdempotencyOptions = IdempotencyOptionsImpl;

/** Options configuring the Drizzle PostgreSQL 18 trigger DLQ store. */
export type DrizzlePostgresTriggerDlqOptions = DlqOptionsImpl;

/** Minimal Drizzle Realtime row event shape consumed by trigger dispatch handlers. */
export type RealtimeTriggerRowEvent = RealtimeRowEventImpl;

/** Options wiring a Drizzle Realtime query stream into idempotent trigger dispatch. */
export interface RealtimeTriggerHandlerOptions<
  TEvent extends RealtimeTriggerRowEvent = RealtimeTriggerRowEvent,
> {
  /** Durable PostgreSQL trigger idempotency port. */
  readonly idempotency: DrizzlePostgresTriggerIdempotency;
  /** Optional trigger event store for persisting dispatched Realtime events. */
  readonly eventStore?: DrizzlePostgresTriggerEventStore;
  /** Registered trigger identifier. */
  readonly triggerId: string;
  /** Completed deduplication TTL in milliseconds. */
  readonly ttlMs?: number;
  /** Optional active-claim lease renewal cadence in milliseconds while `dispatch` runs. */
  readonly leaseRenewalIntervalMs?: number;
  /** Downstream trigger dispatch callback invoked once per `(event.pk, lsn)`. */
  readonly dispatch: (
    event: TEvent,
    lsn: string,
    triggerEvent: Readonly<{
      readonly id: string;
      readonly triggerId: string;
      readonly kind: string;
      readonly status: string;
      readonly idempotencyKey?: string;
    }>,
  ) => Promise<void>;
}

/** Result returned by one invocation of a Realtime trigger dispatch handler. */
export type RealtimeTriggerHandlerResult = RealtimeResultImpl;

/** Handler function directly attachable to `defineRealtimeQueries` subscriptions. */
export type RealtimeTriggerHandler<
  TEvent extends RealtimeTriggerRowEvent = RealtimeTriggerRowEvent,
> = (event: TEvent, lsn: string) => Promise<RealtimeTriggerHandlerResult>;

/** Create a typed Drizzle PostgreSQL 18 `TriggerEventStorePort` over `ns_triggers.trigger_events`. */
export function createDrizzlePostgresTriggerEventStore(
  space: {
    execute<T>(
      work: (db: unknown) => Promise<T>,
      options?: { readonly signal?: AbortSignal; readonly operationName?: string },
    ): Promise<T>;
  },
  now?: () => Date,
): DrizzlePostgresTriggerEventStore {
  return createEventStoreImpl(space as TriggersPostgresSpaceHandle, now);
}

/** Create a typed Drizzle PostgreSQL 18 `TriggerIdempotencyPort` over `ns_triggers.trigger_idempotency`. */
export function createDrizzlePostgresTriggerIdempotency(
  space: {
    execute<T>(
      work: (db: unknown) => Promise<T>,
      options?: { readonly signal?: AbortSignal; readonly operationName?: string },
    ): Promise<T>;
  },
  options?: DrizzlePostgresTriggerIdempotencyOptions,
): DrizzlePostgresTriggerIdempotency {
  return createIdempotencyImpl(space as TriggersPostgresSpaceHandle, options);
}

/** Create a typed Drizzle PostgreSQL 18 `TriggerDlqPort` over `ns_triggers.trigger_dlq`. */
export function createDrizzlePostgresTriggerDlq(
  space: {
    execute<T>(
      work: (db: unknown) => Promise<T>,
      options?: { readonly signal?: AbortSignal; readonly operationName?: string },
    ): Promise<T>;
  },
  options?: DrizzlePostgresTriggerDlqOptions,
): DrizzlePostgresTriggerDlq {
  return createDlqImpl(space as TriggersPostgresSpaceHandle, options);
}

/** Create a Drizzle Realtime trigger handler keyed idempotently on `(event.pk, lsn)`. */
export function createRealtimeTriggerHandler<
  TEvent extends RealtimeTriggerRowEvent = RealtimeTriggerRowEvent,
>(
  options: RealtimeTriggerHandlerOptions<TEvent>,
): RealtimeTriggerHandler<TEvent> {
  return createRealtimeHandlerImpl(options);
}
