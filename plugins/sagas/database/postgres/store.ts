/**
 * Typed Drizzle PostgreSQL 18 runtime stores and read-model projection for `ns_sagas`.
 *
 * Commits saga state envelopes, correlation ownership, transition history, replay
 * markers, and `netscript_command_outbox` intents atomically in one PostgreSQL
 * transaction with zero `$queryRawUnsafe` calls.
 *
 * @module
 */

import { and, asc, desc, eq } from 'drizzle-orm';
import type { PostgresDatabase } from 'drizzle-orm/postgres';
import { z } from 'zod';
import {
  SAGA_DURABILITY_TIERS,
  SAGA_INSTANCE_STATUSES,
  type SagaCorrelationKey,
  type SagaId,
  type SagaInstanceId,
  type SagaState,
  type SagaStateEnvelope,
  type SagaTransitionRecord,
} from '@netscript/plugin-sagas-core/domain';
import type {
  SagaCorrelationIndexEntry,
  SagaStoreWriteOptions,
  SagaTransitionCommitRequest,
  SagaTransitionCommitResult,
  SagaTransitionStore,
} from '@netscript/plugin-sagas-core/ports';
import {
  SAGA_INSTANCE_PROJECTION_VERSION,
  type SagaInstanceProjection,
  type SagaInstanceProjectionPort,
} from '../../src/runtime/saga-instance-projection.ts';
import {
  netscriptCommandOutbox,
  sagaInstances,
  sagaRuntimeCommandAppliedKey,
  sagaRuntimeCorrelation,
  sagaRuntimeState,
  sagaRuntimeTransition,
} from './schema.ts';
import { space as emittedSpace } from './space.generated.ts';

/** Structural compiled space descriptor passed to `withSpaces(...)`. */
export interface SagasSpaceRef {
  readonly id: string;
  readonly dialect: 'postgres';
  readonly namespace: string;
  readonly schema: Readonly<Record<string, unknown>>;
  readonly dependsOn: readonly string[];
  readonly rls?: Readonly<{ readonly enabled: boolean }>;
  readonly migrations: readonly Readonly<{
    readonly id: string;
    readonly sql: string;
    readonly digest: string;
  }>[];
  readonly extensions: readonly never[];
  readonly views: readonly never[];
}

const sagasSpaceRef: SagasSpaceRef = Object.freeze({
  ...emittedSpace,
  dialect: 'postgres' as const,
  extensions: Object.freeze([]),
  views: Object.freeze([]),
});

/** Minimal Drizzle PostgreSQL space handle consumed by `ns_sagas` stores. */
export interface SagasPostgresSpaceHandle {
  /** Execute typed Drizzle queries inside the `ns_sagas` space. */
  execute<T>(
    work: (db: PostgresDatabase) => Promise<T>,
    options?: { readonly signal?: AbortSignal; readonly operationName?: string },
  ): Promise<T>;
}

/** Minimal Drizzle PostgreSQL database handle consumed by the atomic saga store. */
export interface SagasPostgresDatabaseHandle {
  /** Registered spaces containing `ns_sagas`. */
  readonly spaces: Readonly<{ readonly ns_sagas: SagasPostgresSpaceHandle }>;
  /** Execute a single atomic PostgreSQL transaction across the selected spaces. */
  withSpaces<T>(
    selectedSpaces: readonly SagasSpaceRef[],
    fn: (handles: Readonly<Record<string, PostgresDatabase>>) => Promise<T>,
    options?: { readonly signal?: AbortSignal; readonly operationName?: string },
  ): Promise<T>;
}

/** Options configuring the Drizzle PostgreSQL 18 atomic saga transition store. */
export interface DrizzlePostgresSagaTransitionStoreOptions {
  /** Finite transaction timeout in milliseconds (`1..60000`, default `5000`). */
  readonly transactionTimeoutMs?: number;
}

/** Atomic PostgreSQL 18 saga store with detached diagnostic reads. */
export interface DrizzlePostgresSagaTransitionStore extends SagaTransitionStore {
  /** Read state envelopes in instance-id order. */
  entries<TState extends SagaState = SagaState>(): Promise<readonly SagaStateEnvelope<TState>[]>;
  /** Read immutable transition history in ascending version order. */
  transitions<TState extends SagaState = SagaState>(
    instanceId: SagaInstanceId,
  ): Promise<readonly SagaTransitionRecord<TState>[]>;
}

/** Projected row stored in `ns_sagas.saga_instances`. */
export interface ProjectedSagaInstanceRecord {
  /** Saga instance identifier. */
  readonly id: string;
  /** Saga definition name. */
  readonly sagaName: string;
  /** Correlation identifier. */
  readonly correlationId: string;
  /** Optimistic concurrency version. */
  readonly version: number;
  /** Canonical lifecycle status. */
  readonly status: SagaStateEnvelope['metadata']['status'];
  /** Whether the saga reached `completed`. */
  readonly isCompleted: boolean;
  /** Projected JSON read model document. */
  readonly state: Record<string, unknown>;
  /** Creation timestamp. */
  readonly createdAt: Date;
  /** Last update timestamp. */
  readonly updatedAt: Date;
}

/** Filter options for listing projected saga instances from `ns_sagas.saga_instances`. */
export interface DrizzleSagaProjectionListOptions {
  /** Optional saga definition name filter. */
  readonly sagaName?: string;
  /** Optional canonical status filter. */
  readonly status?: SagaStateEnvelope['metadata']['status'];
  /** Optional maximum number of rows returned. */
  readonly limit?: number;
}

/** Drizzle PostgreSQL 18 implementation of {@link SagaInstanceProjectionPort} with read helpers. */
export interface DrizzlePostgresSagaProjection extends SagaInstanceProjectionPort {
  /** Look up one projected saga instance by `(sagaName, id)`. */
  findById(sagaName: string, id: string): Promise<ProjectedSagaInstanceRecord | undefined>;
  /** List projected saga instances ordered by most recent update. */
  list(options?: DrizzleSagaProjectionListOptions): Promise<readonly ProjectedSagaInstanceRecord[]>;
}

/** Runtime guard recognizing a Drizzle PostgreSQL database handle that includes `ns_sagas`. */
export function isDrizzleSagaDatabaseHandle(
  value: unknown,
): value is SagasPostgresDatabaseHandle {
  if (typeof value !== 'object' || value === null) return false;
  if (typeof Reflect.get(value, 'withSpaces') !== 'function') return false;
  const spaces = Reflect.get(value, 'spaces');
  if (typeof spaces !== 'object' || spaces === null) return false;
  const nsSagas = Reflect.get(spaces, 'ns_sagas');
  return typeof nsSagas === 'object' && nsSagas !== null &&
    typeof Reflect.get(nsSagas, 'execute') === 'function';
}

const metadataSchema = z.object({
  instanceId: z.string(),
  version: z.number().int().nonnegative(),
  status: z.enum(SAGA_INSTANCE_STATUSES),
  durability: z.enum(SAGA_DURABILITY_TIERS),
  createdAt: z.union([z.iso.datetime(), z.date()]),
  updatedAt: z.union([z.iso.datetime(), z.date()]),
  completedAt: z.union([z.iso.datetime(), z.date()]).optional(),
  traceparent: z.string().optional(),
  tracestate: z.string().optional(),
  compensationError: z.object({ name: z.string(), message: z.string() }).optional(),
}).passthrough();

const envelopeSchema = z.object({
  metadata: metadataSchema,
  state: z.record(z.string(), z.unknown()),
});

const historySchema = z.object({
  version: z.number().int().positive(),
  transition: z.object({
    from: z.record(z.string(), z.unknown()),
    to: z.record(z.string(), z.unknown()),
    status: metadataSchema.shape.status,
    occurredAt: z.union([z.iso.datetime(), z.date()]),
    message: z.object({
      type: z.string(),
      payload: z.unknown(),
      occurredAt: z.union([z.iso.datetime(), z.date()]).optional(),
    }).passthrough(),
  }),
});

function toDate(value: string | Date): Date {
  return value instanceof Date ? value : new Date(value);
}

function serializeJson<T>(value: T): unknown {
  return JSON.parse(JSON.stringify(value));
}

function hydrateEnvelope<TState extends SagaState>(value: unknown): SagaStateEnvelope<TState> {
  const parsed = envelopeSchema.parse(value);
  const metadata = parsed.metadata;
  return {
    metadata: {
      ...metadata,
      instanceId: metadata.instanceId as SagaInstanceId,
      createdAt: toDate(metadata.createdAt),
      updatedAt: toDate(metadata.updatedAt),
      ...(metadata.completedAt !== undefined
        ? { completedAt: toDate(metadata.completedAt) }
        : { completedAt: undefined }),
    },
    state: parsed.state as TState,
  };
}

function hydrateHistory<TState extends SagaState>(value: unknown): SagaTransitionRecord<TState> {
  const parsed = historySchema.parse(value);
  return {
    version: parsed.version,
    transition: {
      ...parsed.transition,
      from: parsed.transition.from as TState,
      to: parsed.transition.to as TState,
      occurredAt: toDate(parsed.transition.occurredAt),
      message: {
        ...parsed.transition.message,
        ...(parsed.transition.message.occurredAt !== undefined
          ? { occurredAt: toDate(parsed.transition.message.occurredAt) }
          : { occurredAt: undefined }),
      },
    },
  };
}

async function writeStateRow(
  tx: PostgresDatabase,
  envelope: SagaStateEnvelope,
  sagaId: string,
  expectedVersion?: number,
): Promise<void> {
  const now = new Date();
  const payload = serializeJson(envelope);
  let rows: { instanceId: unknown }[];
  if (expectedVersion === undefined) {
    rows = await tx
      .insert(sagaRuntimeState)
      .values({
        instanceId: envelope.metadata.instanceId,
        sagaId,
        version: envelope.metadata.version,
        envelope: payload,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: sagaRuntimeState.instanceId,
        set: {
          sagaId,
          version: envelope.metadata.version,
          envelope: payload,
          updatedAt: now,
        },
      })
      .returning({ instanceId: sagaRuntimeState.instanceId });
  } else if (expectedVersion === 0) {
    rows = await tx
      .insert(sagaRuntimeState)
      .values({
        instanceId: envelope.metadata.instanceId,
        sagaId,
        version: envelope.metadata.version,
        envelope: payload,
        updatedAt: now,
      })
      .onConflictDoNothing()
      .returning({ instanceId: sagaRuntimeState.instanceId });
  } else {
    rows = await tx
      .update(sagaRuntimeState)
      .set({
        version: envelope.metadata.version,
        envelope: payload,
        updatedAt: now,
      })
      .where(
        and(
          eq(sagaRuntimeState.instanceId, envelope.metadata.instanceId),
          eq(sagaRuntimeState.sagaId, sagaId),
          eq(sagaRuntimeState.version, expectedVersion),
        ),
      )
      .returning({ instanceId: sagaRuntimeState.instanceId });
  }
  if (rows.length !== 1) {
    throw new Error('Atomic saga version mismatch.');
  }
}

async function writeCorrelationRow(
  tx: PostgresDatabase,
  entry: SagaCorrelationIndexEntry,
): Promise<void> {
  const now = new Date();
  const rows = await tx
    .insert(sagaRuntimeCorrelation)
    .values({
      id: crypto.randomUUID(),
      sagaId: entry.sagaId,
      correlationKey: entry.correlationKey,
      instanceId: entry.instanceId,
      updatedAt: now,
    })
    .onConflictDoUpdate({
      target: [sagaRuntimeCorrelation.sagaId, sagaRuntimeCorrelation.correlationKey],
      set: { updatedAt: now },
      setWhere: eq(sagaRuntimeCorrelation.instanceId, entry.instanceId),
    })
    .returning({ instanceId: sagaRuntimeCorrelation.instanceId });
  if (rows.length !== 1) {
    throw new Error('Atomic saga correlation ownership conflict.');
  }
}

/**
 * Create an atomic Drizzle PostgreSQL 18 `SagaTransitionStore` over `ns_sagas`.
 *
 * Commits state envelopes, correlations, transition history, applied-key replay
 * markers, and `netscript_command_outbox` records in one PostgreSQL transaction.
 */
export function createDrizzlePostgresSagaTransitionStore(
  db: SagasPostgresDatabaseHandle,
  options: DrizzlePostgresSagaTransitionStoreOptions = {},
): DrizzlePostgresSagaTransitionStore {
  const timeoutMs = options.transactionTimeoutMs ?? 5000;
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 60_000) {
    throw new TypeError('Atomic saga store requires a finite transaction timeout (1..60000 ms).');
  }

  const space = db.spaces.ns_sagas;

  return {
    id: 'drizzle-postgres-saga-transition-store',
    transitionCommitCapabilities: Object.freeze({
      transitionOutbox: 'same_commit' as const,
      optimisticVersion: true as const,
      replay: 'same_commit' as const,
    }),

    async commitTransition(
      request: SagaTransitionCommitRequest,
      signal?: AbortSignal,
    ): Promise<SagaTransitionCommitResult> {
      signal?.throwIfAborted();
      const timeoutSignal = AbortSignal.timeout(timeoutMs);
      const effectiveSignal = signal ? AbortSignal.any([signal, timeoutSignal]) : timeoutSignal;
      const { envelope, correlation, record, commands, expectedVersion, appliedKeyHash } = request;

      return await db.withSpaces(
        [sagasSpaceRef],
        async (handles) => {
          const tx = handles.ns_sagas!;
          effectiveSignal.throwIfAborted();

          if (appliedKeyHash !== undefined) {
            const marked = await tx
              .insert(sagaRuntimeCommandAppliedKey)
              .values({
                instanceId: envelope.metadata.instanceId,
                keyHash: appliedKeyHash,
              })
              .onConflictDoNothing()
              .returning({ instanceId: sagaRuntimeCommandAppliedKey.instanceId });
            if (marked.length === 0) {
              return { committed: false };
            }
          }

          effectiveSignal.throwIfAborted();
          await writeStateRow(tx, envelope, correlation.sagaId, expectedVersion);

          effectiveSignal.throwIfAborted();
          await writeCorrelationRow(tx, correlation);

          effectiveSignal.throwIfAborted();
          await tx.insert(sagaRuntimeTransition).values({
            instanceId: envelope.metadata.instanceId,
            version: record.version,
            record: serializeJson(record),
          });

          effectiveSignal.throwIfAborted();
          if (commands.length > 0) {
            await tx.insert(netscriptCommandOutbox).values(
              commands.map((cmd) => ({
                id: cmd.id,
                executionId: cmd.executionId,
                commandName: cmd.commandName,
                commandVersion: cmd.commandVersion,
                destination: cmd.destination,
                topic: cmd.topic,
                payloadJson: cmd.payloadJson,
                dedupeKey: cmd.dedupeKey,
                correlationId: cmd.correlationId,
                traceparent: cmd.traceparent ?? null,
                tracestate: cmd.tracestate ?? null,
                availableAt: cmd.availableAt,
              })),
            );
          }

          return { committed: true };
        },
        { signal: effectiveSignal },
      );
    },

    async hasAppliedTransition(instanceId: SagaInstanceId, keyHash: string): Promise<boolean> {
      const rows = await space.execute((drizzleDb) =>
        drizzleDb
          .select({ instanceId: sagaRuntimeCommandAppliedKey.instanceId })
          .from(sagaRuntimeCommandAppliedKey)
          .where(
            and(
              eq(sagaRuntimeCommandAppliedKey.instanceId, instanceId),
              eq(sagaRuntimeCommandAppliedKey.keyHash, keyHash),
            ),
          )
      );
      return rows.length > 0;
    },

    async load<TState extends SagaState>(
      instanceId: SagaInstanceId,
    ): Promise<SagaStateEnvelope<TState> | undefined> {
      const rows = await space.execute((drizzleDb) =>
        drizzleDb
          .select({ envelope: sagaRuntimeState.envelope })
          .from(sagaRuntimeState)
          .where(eq(sagaRuntimeState.instanceId, instanceId))
      );
      return rows[0] ? hydrateEnvelope<TState>(rows[0].envelope) : undefined;
    },

    async save<TState extends SagaState>(
      envelope: SagaStateEnvelope<TState>,
      writeOptions: SagaStoreWriteOptions = {},
    ): Promise<void> {
      const sagaId = String(envelope.metadata.instanceId).split(':')[0] ?? 'unknown';
      await space.execute((drizzleDb) =>
        writeStateRow(drizzleDb, envelope, sagaId, writeOptions.expectedVersion)
      );
    },

    async appendTransition<TState extends SagaState>(
      instanceId: SagaInstanceId,
      record: SagaTransitionRecord<TState>,
    ): Promise<void> {
      await space.execute(async (drizzleDb) => {
        await drizzleDb.insert(sagaRuntimeTransition).values({
          instanceId,
          version: record.version,
          record: serializeJson(record),
        });
      });
    },

    async findByCorrelation(
      sagaId: SagaId,
      correlationKey: SagaCorrelationKey,
    ): Promise<SagaInstanceId | undefined> {
      const rows = await space.execute((drizzleDb) =>
        drizzleDb
          .select({ instanceId: sagaRuntimeCorrelation.instanceId })
          .from(sagaRuntimeCorrelation)
          .where(
            and(
              eq(sagaRuntimeCorrelation.sagaId, sagaId),
              eq(sagaRuntimeCorrelation.correlationKey, correlationKey),
            ),
          )
      );
      return rows[0]?.instanceId as SagaInstanceId | undefined;
    },

    async saveCorrelation(entry: SagaCorrelationIndexEntry): Promise<void> {
      await space.execute((drizzleDb) => writeCorrelationRow(drizzleDb, entry));
    },

    async delete(instanceId: SagaInstanceId): Promise<void> {
      await db.withSpaces([sagasSpaceRef], async (handles) => {
        const tx = handles.ns_sagas!;
        await tx
          .delete(sagaRuntimeCorrelation)
          .where(eq(sagaRuntimeCorrelation.instanceId, instanceId));
        await tx
          .delete(sagaRuntimeTransition)
          .where(eq(sagaRuntimeTransition.instanceId, instanceId));
        await tx
          .delete(sagaRuntimeState)
          .where(eq(sagaRuntimeState.instanceId, instanceId));
      });
    },

    async entries<TState extends SagaState = SagaState>(): Promise<
      readonly SagaStateEnvelope<TState>[]
    > {
      const rows = await space.execute((drizzleDb) =>
        drizzleDb
          .select({ envelope: sagaRuntimeState.envelope })
          .from(sagaRuntimeState)
          .orderBy(asc(sagaRuntimeState.instanceId))
      );
      return Object.freeze(rows.map((row) => hydrateEnvelope<TState>(row.envelope)));
    },

    async transitions<TState extends SagaState = SagaState>(
      instanceId: SagaInstanceId,
    ): Promise<readonly SagaTransitionRecord<TState>[]> {
      const rows = await space.execute((drizzleDb) =>
        drizzleDb
          .select({ record: sagaRuntimeTransition.record })
          .from(sagaRuntimeTransition)
          .where(eq(sagaRuntimeTransition.instanceId, instanceId))
          .orderBy(asc(sagaRuntimeTransition.version))
      );
      return Object.freeze(rows.map((row) => hydrateHistory<TState>(row.record)));
    },
  };
}

/**
 * Create a Drizzle PostgreSQL 18 `SagaInstanceProjectionPort` backed by `ns_sagas.saga_instances`,
 * with concrete read helpers `findById` and `list`.
 */
export function createDrizzlePostgresSagaProjection(
  space: SagasPostgresSpaceHandle,
): DrizzlePostgresSagaProjection {
  return {
    async upsert(projection: SagaInstanceProjection): Promise<void> {
      const metadata = projection.envelope.metadata;
      const createdAt = metadata.createdAt instanceof Date
        ? metadata.createdAt
        : new Date(metadata.createdAt);
      const updatedAt = metadata.updatedAt instanceof Date
        ? metadata.updatedAt
        : new Date(metadata.updatedAt);
      const doc = {
        projectionVersion: SAGA_INSTANCE_PROJECTION_VERSION,
        sagaName: projection.sagaId,
        sagaId: projection.sagaId,
        instanceId: projection.instanceId,
        correlationId: projection.correlationKey,
        correlationKey: projection.correlationKey,
        state: projection.envelope.state,
        status: metadata.status,
        version: metadata.version,
        lastMessageType: projection.transition.transition.message.type,
        createdAt: createdAt.toISOString(),
        updatedAt: updatedAt.toISOString(),
      };
      await space.execute(async (drizzleDb) => {
        await drizzleDb
          .insert(sagaInstances)
          .values({
            id: projection.instanceId,
            sagaName: projection.sagaId,
            correlationId: projection.correlationKey,
            version: metadata.version,
            status: metadata.status,
            isCompleted: metadata.status === 'completed',
            state: serializeJson(doc),
            createdAt,
            updatedAt,
          })
          .onConflictDoUpdate({
            target: [sagaInstances.sagaName, sagaInstances.id],
            set: {
              correlationId: projection.correlationKey,
              version: metadata.version,
              status: metadata.status,
              isCompleted: metadata.status === 'completed',
              state: serializeJson(doc),
              updatedAt,
            },
          });
      });
    },

    async findById(
      sagaName: string,
      id: string,
    ): Promise<ProjectedSagaInstanceRecord | undefined> {
      const rows = await space.execute((drizzleDb) =>
        drizzleDb
          .select()
          .from(sagaInstances)
          .where(and(eq(sagaInstances.sagaName, sagaName), eq(sagaInstances.id, id)))
      );
      const row = rows[0];
      return row ? mapProjectedRow(row) : undefined;
    },

    async list(
      options: DrizzleSagaProjectionListOptions = {},
    ): Promise<readonly ProjectedSagaInstanceRecord[]> {
      const rows = await space.execute((drizzleDb) => {
        const filters = [];
        if (options.sagaName !== undefined) {
          filters.push(eq(sagaInstances.sagaName, options.sagaName));
        }
        if (options.status !== undefined) {
          filters.push(eq(sagaInstances.status, options.status));
        }
        const base = drizzleDb
          .select()
          .from(sagaInstances)
          .where(filters.length > 0 ? and(...filters) : undefined)
          .orderBy(desc(sagaInstances.updatedAt));
        return options.limit !== undefined ? base.limit(options.limit) : base;
      });
      return Object.freeze(rows.map(mapProjectedRow));
    },
  };
}

function mapProjectedRow(row: Record<string, unknown>): ProjectedSagaInstanceRecord {
  return {
    id: String(row.id),
    sagaName: String(row.sagaName),
    correlationId: String(row.correlationId),
    version: Number(row.version),
    status: String(row.status) as SagaStateEnvelope['metadata']['status'],
    isCompleted: Boolean(row.isCompleted),
    state: (row.state && typeof row.state === 'object' ? row.state : {}) as Record<string, unknown>,
    createdAt: row.createdAt instanceof Date ? row.createdAt : new Date(String(row.createdAt)),
    updatedAt: row.updatedAt instanceof Date ? row.updatedAt : new Date(String(row.updatedAt)),
  };
}
