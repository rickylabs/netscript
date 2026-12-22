/**
 * Typed Drizzle PostgreSQL 18 saga instance projection backed by `ns_sagas.saga_instances`.
 *
 * @module
 */

import { and, desc, eq } from 'drizzle-orm';
import type { SagaStateEnvelope } from '@netscript/plugin-sagas-core/domain';
import {
  SAGA_INSTANCE_PROJECTION_VERSION,
  type SagaInstanceProjection,
  type SagaInstanceProjectionPort,
} from '../../src/runtime/saga-instance-projection.ts';
import { sagaInstances } from './schema.ts';
import type { SagasPostgresSpaceHandle } from './store.ts';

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

function serializeJson<T>(value: T): unknown {
  return JSON.parse(JSON.stringify(value));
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
