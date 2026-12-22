/**
 * Typed Drizzle PostgreSQL 18 runtime stores and read-model projection for `ns_sagas`.
 *
 * Commits saga state envelopes, correlation ownership, transition history, replay
 * markers, and `netscript_command_outbox` intents atomically in one PostgreSQL
 * transaction with zero `$queryRawUnsafe` calls.
 *
 * @module
 */

import { and, asc, eq } from 'drizzle-orm';
import type { PostgresDatabase } from 'drizzle-orm/postgres';
import type {
  SagaCorrelationKey,
  SagaId,
  SagaInstanceId,
  SagaState,
  SagaStateEnvelope,
  SagaTransitionRecord,
} from '@netscript/plugin-sagas-core/domain';
import type {
  SagaCorrelationIndexEntry,
  SagaStoreWriteOptions,
  SagaTransitionCommitRequest,
  SagaTransitionCommitResult,
  SagaTransitionStore,
} from '@netscript/plugin-sagas-core/ports';
import { snapshotTransitionCommit } from '@netscript/plugin-sagas-core/stores';
import { hydrateEnvelope, hydrateHistory, serializeJson } from './codec.ts';
import {
  netscriptCommandOutbox,
  sagaRuntimeCommandAppliedKey,
  sagaRuntimeCorrelation,
  sagaRuntimeState,
  sagaRuntimeTransition,
} from './schema.ts';
import { space as emittedSpace } from './space.generated.ts';

export {
  createDrizzlePostgresSagaProjection,
  type DrizzlePostgresSagaProjection,
  type DrizzleSagaProjectionListOptions,
  type ProjectedSagaInstanceRecord,
} from './projection.ts';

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
  readonly spaces: Readonly<Record<string, SagasPostgresSpaceHandle | undefined>>;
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

/** Runtime guard recognizing a Drizzle PostgreSQL database handle that includes `ns_sagas`. */
export function isDrizzleSagaDatabaseHandle(
  value: unknown,
): value is SagasPostgresDatabaseHandle & {
  readonly spaces: Readonly<{ readonly ns_sagas: SagasPostgresSpaceHandle }>;
} {
  if (typeof value !== 'object' || value === null) return false;
  if (typeof Reflect.get(value, 'withSpaces') !== 'function') return false;
  const spaces = Reflect.get(value, 'spaces');
  if (typeof spaces !== 'object' || spaces === null) return false;
  const nsSagas = Reflect.get(spaces, 'ns_sagas');
  return typeof nsSagas === 'object' && nsSagas !== null &&
    typeof Reflect.get(nsSagas, 'execute') === 'function';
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
  if (!space) {
    throw new TypeError('Drizzle saga transition store requires the ns_sagas space handle.');
  }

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
      const snapshot = snapshotTransitionCommit(request);
      const timeoutSignal = AbortSignal.timeout(timeoutMs);
      const effectiveSignal = signal ? AbortSignal.any([signal, timeoutSignal]) : timeoutSignal;
      const { envelope, correlation, record, commands, expectedVersion, appliedKeyHash } = snapshot;

      let domainConflict: Error | undefined;
      try {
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
            try {
              await writeStateRow(tx, envelope, correlation.sagaId, expectedVersion);
              effectiveSignal.throwIfAborted();
              await writeCorrelationRow(tx, correlation);
            } catch (conflictError) {
              if (
                conflictError instanceof Error &&
                conflictError.message.startsWith('Atomic saga ')
              ) {
                domainConflict = conflictError;
              }
              throw conflictError;
            }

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
      } catch (error) {
        if (domainConflict) throw domainConflict;
        throw error;
      }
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
      let conflict: Error | undefined;
      try {
        await space.execute(async (drizzleDb) => {
          try {
            await writeStateRow(drizzleDb, envelope, sagaId, writeOptions.expectedVersion);
          } catch (error) {
            if (error instanceof Error && error.message.startsWith('Atomic saga ')) {
              conflict = error;
            }
            throw error;
          }
        });
      } catch (error) {
        if (conflict) throw conflict;
        throw error;
      }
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
      let conflict: Error | undefined;
      try {
        await space.execute(async (drizzleDb) => {
          try {
            await writeCorrelationRow(drizzleDb, entry);
          } catch (error) {
            if (error instanceof Error && error.message.startsWith('Atomic saga ')) {
              conflict = error;
            }
            throw error;
          }
        });
      } catch (error) {
        if (conflict) throw conflict;
        throw error;
      }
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
