/**
 * Typed Drizzle MySQL 8 runtime stores and read-model projection for `ns_sagas`.
 *
 * @module
 */

import { and, asc, eq } from 'drizzle-orm';
import type { MySql2Database } from 'drizzle-orm/mysql2';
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
  markMysqlAppliedKey,
  writeMysqlCorrelationRow,
  writeMysqlOutboxCommands,
  writeMysqlStateRow,
} from './outbox-store.ts';
import {
  sagaRuntimeCommandAppliedKey,
  sagaRuntimeCorrelation,
  sagaRuntimeState,
  sagaRuntimeTransition,
} from './schema.ts';
import { space as emittedSpace } from './space.generated.ts';

export {
  createDrizzleMysqlSagaProjection,
  type DrizzleMysqlSagaProjection,
  type DrizzleSagaProjectionListOptions,
  type ProjectedSagaInstanceRecord,
} from './projection.ts';

/** Structural compiled space descriptor passed to `withSpaces(...)`. */
export interface SagasMysqlSpaceRef {
  readonly id: string;
  readonly dialect: 'mysql';
  readonly namespace: string;
  readonly schema: Readonly<Record<string, unknown>>;
  readonly dependsOn: readonly string[];
  readonly migrations: readonly Readonly<{
    readonly id: string;
    readonly sql: string;
    readonly digest: string;
  }>[];
  readonly extensions: readonly never[];
  readonly views: readonly never[];
}

const sagasSpaceRef: SagasMysqlSpaceRef = Object.freeze({
  ...emittedSpace,
  dialect: 'mysql' as const,
  extensions: Object.freeze([]),
  views: Object.freeze([]),
});

/** Minimal Drizzle MySQL space handle consumed by `ns_sagas` stores. */
export interface SagasMysqlSpaceHandle {
  /** Execute typed Drizzle queries inside the `ns_sagas` space. */
  execute<T>(
    work: (db: MySql2Database) => Promise<T>,
    options?: { readonly signal?: AbortSignal; readonly operationName?: string },
  ): Promise<T>;
}

/** Minimal Drizzle MySQL database handle consumed by the atomic saga store. */
export interface SagasMysqlDatabaseHandle {
  /** Registered spaces containing `ns_sagas`. */
  readonly spaces: Readonly<Record<string, SagasMysqlSpaceHandle | undefined>>;
  /** Execute a single atomic MySQL transaction across the selected spaces. */
  withSpaces<T>(
    selectedSpaces: readonly SagasMysqlSpaceRef[],
    fn: (handles: Readonly<Record<string, MySql2Database>>) => Promise<T>,
    options?: { readonly signal?: AbortSignal; readonly operationName?: string },
  ): Promise<T>;
}

/** Options configuring the Drizzle MySQL 8 atomic saga transition store. */
export interface DrizzleMysqlSagaTransitionStoreOptions {
  /** Finite transaction timeout in milliseconds (`1..60000`, default `5000`). */
  readonly transactionTimeoutMs?: number;
}

/** Atomic MySQL 8 saga store with detached diagnostic reads. */
export interface DrizzleMysqlSagaTransitionStore extends SagaTransitionStore {
  /** Read state envelopes in instance-id order. */
  entries<TState extends SagaState = SagaState>(): Promise<readonly SagaStateEnvelope<TState>[]>;
  /** Read immutable transition history in ascending version order. */
  transitions<TState extends SagaState = SagaState>(
    instanceId: SagaInstanceId,
  ): Promise<readonly SagaTransitionRecord<TState>[]>;
}

/** Create an atomic Drizzle MySQL 8 `SagaTransitionStore` over `ns_sagas`. */
export function createDrizzleMysqlSagaTransitionStore(
  db: SagasMysqlDatabaseHandle,
  options: DrizzleMysqlSagaTransitionStoreOptions = {},
): DrizzleMysqlSagaTransitionStore {
  const timeoutMs = options.transactionTimeoutMs ?? 5000;
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 60_000) {
    throw new TypeError('Atomic saga store requires a finite transaction timeout (1..60000 ms).');
  }
  const space = db.spaces.ns_sagas;
  if (!space) {
    throw new TypeError('Drizzle saga transition store requires the ns_sagas space handle.');
  }

  return {
    id: 'drizzle-mysql-saga-transition-store',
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
              const marked = await markMysqlAppliedKey(
                tx,
                envelope.metadata.instanceId,
                appliedKeyHash,
              );
              if (!marked) return { committed: false };
            }
            effectiveSignal.throwIfAborted();
            try {
              await writeMysqlStateRow(tx, envelope, correlation.sagaId, expectedVersion);
              effectiveSignal.throwIfAborted();
              await writeMysqlCorrelationRow(tx, correlation);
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
            await writeMysqlOutboxCommands(tx, commands);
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
            await writeMysqlStateRow(drizzleDb, envelope, sagaId, writeOptions.expectedVersion);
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
            await writeMysqlCorrelationRow(drizzleDb, entry);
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
