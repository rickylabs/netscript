/**
 * Typed Drizzle SQL Server 2022+ saga instance projection backed by `[ns_sagas].[saga_instances]`.
 *
 * @module
 */

import { and, desc, eq, sql } from 'drizzle-orm';
import type { SagaStateEnvelope } from '@netscript/plugin-sagas-core/domain';
import {
  SAGA_INSTANCE_PROJECTION_VERSION,
  type SagaInstanceProjection,
  type SagaInstanceProjectionPort,
  sagaInstanceReadModel,
} from '../../src/runtime/saga-instance-projection.ts';
import { parseJsonColumn, serializeJsonString } from './codec.ts';
import { sagaInstances } from './schema.ts';
import type { SagasMssqlSpaceHandle } from './store.ts';

/** Projected row stored in `[ns_sagas].[saga_instances]`. */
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

/** Filter options for listing projected saga instances from `[ns_sagas].[saga_instances]`. */
export interface DrizzleSagaProjectionListOptions {
  /** Optional saga definition name filter. */
  readonly sagaName?: string;
  /** Optional canonical status filter. */
  readonly status?: SagaStateEnvelope['metadata']['status'];
  /** Optional maximum number of rows returned. */
  readonly limit?: number;
}

/** Drizzle SQL Server implementation of {@link SagaInstanceProjectionPort} with read helpers. */
export interface DrizzleMssqlSagaProjection extends SagaInstanceProjectionPort {
  /** Look up one projected saga instance by `(sagaName, id)`. */
  findById(sagaName: string, id: string): Promise<ProjectedSagaInstanceRecord | undefined>;
  /** List projected saga instances ordered by most recent update. */
  list(options?: DrizzleSagaProjectionListOptions): Promise<readonly ProjectedSagaInstanceRecord[]>;
}

async function deterministicHistoryId(
  sagaId: string,
  instanceId: string,
  version: number,
): Promise<string> {
  const digest = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(`ns_sagas:history:${sagaId}:${instanceId}:${version}`),
  );
  const bytes = new Uint8Array(digest.slice(0, 16));
  bytes[6] = (bytes[6]! & 0x0f) | 0x40;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${
    hex.slice(20, 32)
  }`;
}

function mapProjectedRow(row: Record<string, unknown>): ProjectedSagaInstanceRecord {
  const rawState = parseJsonColumn(row.state);
  return {
    id: String(row.id),
    sagaName: String(row.sagaName),
    correlationId: String(row.correlationId),
    version: Number(row.version),
    status: String(row.status) as SagaStateEnvelope['metadata']['status'],
    isCompleted: Boolean(row.isCompleted),
    state: (rawState && typeof rawState === 'object' ? rawState : {}) as Record<string, unknown>,
    createdAt: row.createdAt instanceof Date ? row.createdAt : new Date(String(row.createdAt)),
    updatedAt: row.updatedAt instanceof Date ? row.updatedAt : new Date(String(row.updatedAt)),
  };
}

/** Create a Drizzle SQL Server `SagaInstanceProjectionPort` backed by `[ns_sagas].[saga_instances]`. */
export function createDrizzleMssqlSagaProjection(
  space: SagasMssqlSpaceHandle,
): DrizzleMssqlSagaProjection {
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
        ...sagaInstanceReadModel(projection, projection.transition.transition.message.type),
        projectionVersion: SAGA_INSTANCE_PROJECTION_VERSION,
      };
      const transition = projection.transition.transition;
      const transitionAt = transition.occurredAt instanceof Date
        ? transition.occurredAt
        : new Date(transition.occurredAt);
      const outcome = metadata.status === 'failed'
        ? 'error'
        : metadata.status === 'compensated'
        ? 'compensated'
        : 'success';
      const historyId = await deterministicHistoryId(
        projection.sagaId,
        projection.instanceId,
        projection.transition.version,
      );
      const isCompleted = metadata.status === 'completed';
      const stateJson = serializeJsonString(doc);
      const prevJson = serializeJsonString(transition.from);
      const nextJson = serializeJsonString(transition.to);

      await space.execute(async (drizzleDb) => {
        await drizzleDb.execute(sql`
          MERGE [ns_sagas].[saga_instances] WITH (HOLDLOCK) AS t
          USING (SELECT ${projection.sagaId} AS [saga_name], ${projection.instanceId} AS [id]) AS s
          ON t.[saga_name] = s.[saga_name] AND t.[id] = s.[id]
          WHEN MATCHED THEN
            UPDATE SET [correlation_id] = ${projection.correlationKey}, [version] = ${metadata.version},
              [status] = ${metadata.status}, [is_completed] = ${isCompleted}, [state] = ${stateJson}, [updated_at] = ${updatedAt}
          WHEN NOT MATCHED THEN
            INSERT ([id], [saga_name], [correlation_id], [version], [status], [is_completed], [state], [created_at], [updated_at])
            VALUES (${projection.instanceId}, ${projection.sagaId}, ${projection.correlationKey}, ${metadata.version},
              ${metadata.status}, ${isCompleted}, ${stateJson}, ${createdAt}, ${updatedAt});
        `);
        await drizzleDb.execute(sql`
          MERGE [ns_sagas].[saga_execution_history] WITH (HOLDLOCK) AS t
          USING (SELECT ${historyId} AS [id]) AS s
          ON t.[id] = s.[id]
          WHEN NOT MATCHED THEN
            INSERT ([id], [saga_name], [saga_id], [correlation_id], [message_type], [message_id], [previous_state], [new_state], [outcome], [error], [duration], [transition_at])
            VALUES (${historyId}, ${projection.sagaId}, ${projection.instanceId}, ${projection.correlationKey},
              ${transition.message.type}, ${
          transition.message.id ?? null
        }, ${prevJson}, ${nextJson}, ${outcome}, NULL, NULL, ${transitionAt});
        `);
      });
    },

    async findById(
      sagaName: string,
      id: string,
    ): Promise<ProjectedSagaInstanceRecord | undefined> {
      const rows = await space.execute(async (drizzleDb) =>
        await drizzleDb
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
      const rows = await space.execute(async (drizzleDb) => {
        const filters = [];
        if (options.sagaName !== undefined) {
          filters.push(eq(sagaInstances.sagaName, options.sagaName));
        }
        if (options.status !== undefined) {
          filters.push(eq(sagaInstances.status, options.status));
        }
        const whereClause = filters.length > 0 ? and(...filters) : undefined;
        if (options.limit !== undefined) {
          return await drizzleDb
            .select()
            .top(options.limit)
            .from(sagaInstances)
            .where(whereClause)
            .orderBy(desc(sagaInstances.updatedAt));
        }
        return await drizzleDb
          .select()
          .from(sagaInstances)
          .where(whereClause)
          .orderBy(desc(sagaInstances.updatedAt));
      });
      return Object.freeze(rows.map(mapProjectedRow));
    },
  };
}
