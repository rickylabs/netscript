/**
 * Drizzle PostgreSQL 18 read-side adapter implementing {@link SagaServiceDatabaseClient}
 * over `ns_sagas.saga_instances` and `ns_sagas.saga_execution_history`.
 *
 * @module
 */

import { and, asc, desc, eq, sql } from 'drizzle-orm';
import type { SagaInstanceStatus } from '@netscript/plugin-sagas-core/domain';
import { sagaExecutionHistory, sagaInstances } from '../../database/postgres/schema.ts';
import type { SagasPostgresSpaceHandle } from '../../database/postgres/store.ts';
import type {
  PrismaRecord,
  SagaHistoryEntry,
  SagaInstanceWhereInput,
  SagaServiceDatabaseClient,
} from './routers/v1-types.ts';

function buildInstanceFilters(where?: SagaInstanceWhereInput) {
  const filters = [];
  if (where?.sagaName !== undefined) {
    filters.push(eq(sagaInstances.sagaName, where.sagaName));
  }
  if (where?.correlationId !== undefined) {
    filters.push(eq(sagaInstances.correlationId, where.correlationId));
  }
  if (where?.status !== undefined) {
    filters.push(eq(sagaInstances.status, where.status));
  }
  if (where?.isCompleted !== undefined) {
    filters.push(eq(sagaInstances.isCompleted, where.isCompleted));
  }
  return filters.length > 0 ? and(...filters) : undefined;
}

function mapInstanceRow(row: Record<string, unknown>): PrismaRecord {
  return {
    id: String(row.id),
    sagaName: String(row.sagaName),
    correlationId: String(row.correlationId),
    version: Number(row.version),
    isCompleted: Boolean(row.isCompleted),
    status: (row.status != null ? String(row.status) : null) as SagaInstanceStatus | null,
    state: (row.state && typeof row.state === 'object' ? row.state : {}) as Record<string, unknown>,
    createdAt: row.createdAt instanceof Date ? row.createdAt : new Date(String(row.createdAt)),
    updatedAt: row.updatedAt instanceof Date ? row.updatedAt : new Date(String(row.updatedAt)),
  };
}

function mapHistoryRow(row: Record<string, unknown>): SagaHistoryEntry {
  const transitionAt = row.transitionAt instanceof Date
    ? row.transitionAt
    : new Date(String(row.transitionAt));
  return {
    id: String(row.id),
    sagaName: String(row.sagaName),
    sagaId: String(row.sagaId),
    correlationId: String(row.correlationId),
    stepName: String(row.messageType),
    messageType: String(row.messageType),
    messageId: row.messageId != null ? String(row.messageId) : null,
    outcome: row.outcome != null ? String(row.outcome) : null,
    error: row.error != null ? String(row.error) : null,
    duration: row.duration != null ? Number(row.duration) : null,
    previousState: row.previousState && typeof row.previousState === 'object'
      ? (row.previousState as Record<string, unknown>)
      : null,
    newState: row.newState && typeof row.newState === 'object'
      ? (row.newState as Record<string, unknown>)
      : null,
    transitionAt,
    createdAt: transitionAt,
    metadata: null,
  };
}

/** Create a read-side {@link SagaServiceDatabaseClient} backed by `ns_sagas` on PostgreSQL 18. */
export function createDrizzleSagaServiceDatabaseClient(
  space: SagasPostgresSpaceHandle,
): SagaServiceDatabaseClient {
  return Object.freeze({
    sagaInstance: Object.freeze({
      async findFirst(args: {
        where: { sagaName: string; correlationId: string };
      }): Promise<PrismaRecord | null> {
        const rows = await space.execute((drizzleDb) =>
          drizzleDb
            .select()
            .from(sagaInstances)
            .where(
              and(
                eq(sagaInstances.sagaName, args.where.sagaName),
                eq(sagaInstances.correlationId, args.where.correlationId),
              ),
            )
            .limit(1)
        );
        return rows[0] ? mapInstanceRow(rows[0]) : null;
      },

      async findMany(args: {
        where?: SagaInstanceWhereInput;
        orderBy: { createdAt?: 'asc' | 'desc' };
        take?: number;
        skip?: number;
      }): Promise<PrismaRecord[]> {
        const rows = await space.execute((drizzleDb) => {
          const orderCol = args.orderBy.createdAt === 'asc'
            ? asc(sagaInstances.createdAt)
            : desc(sagaInstances.createdAt);
          const base = drizzleDb
            .select()
            .from(sagaInstances)
            .where(buildInstanceFilters(args.where))
            .orderBy(orderCol);
          const limited = args.take !== undefined ? base.limit(args.take) : base;
          return args.skip !== undefined ? limited.offset(args.skip) : limited;
        });
        return rows.map(mapInstanceRow);
      },

      async count(args: { where?: SagaInstanceWhereInput }): Promise<number> {
        const rows = await space.execute((drizzleDb) =>
          drizzleDb
            .select({ count: sql<number>`count(*)::int` })
            .from(sagaInstances)
            .where(buildInstanceFilters(args.where))
        );
        return Number(rows[0]?.count ?? 0);
      },
    }),

    sagaExecutionHistory: Object.freeze({
      async findMany(args: {
        where: Pick<SagaInstanceWhereInput, 'sagaName' | 'correlationId'>;
        orderBy: { transitionAt: 'asc' | 'desc' };
        take?: number;
        skip?: number;
      }): Promise<SagaHistoryEntry[]> {
        const rows = await space.execute((drizzleDb) => {
          const filters = [];
          if (args.where.sagaName !== undefined) {
            filters.push(eq(sagaExecutionHistory.sagaName, args.where.sagaName));
          }
          if (args.where.correlationId !== undefined) {
            filters.push(eq(sagaExecutionHistory.correlationId, args.where.correlationId));
          }
          const orderCol = args.orderBy.transitionAt === 'asc'
            ? asc(sagaExecutionHistory.transitionAt)
            : desc(sagaExecutionHistory.transitionAt);
          const base = drizzleDb
            .select()
            .from(sagaExecutionHistory)
            .where(filters.length > 0 ? and(...filters) : undefined)
            .orderBy(orderCol);
          const limited = args.take !== undefined ? base.limit(args.take) : base;
          return args.skip !== undefined ? limited.offset(args.skip) : limited;
        });
        return rows.map(mapHistoryRow);
      },

      async count(args: {
        where: Pick<SagaInstanceWhereInput, 'sagaName' | 'correlationId'>;
      }): Promise<number> {
        const rows = await space.execute((drizzleDb) => {
          const filters = [];
          if (args.where.sagaName !== undefined) {
            filters.push(eq(sagaExecutionHistory.sagaName, args.where.sagaName));
          }
          if (args.where.correlationId !== undefined) {
            filters.push(eq(sagaExecutionHistory.correlationId, args.where.correlationId));
          }
          return drizzleDb
            .select({ count: sql<number>`count(*)::int` })
            .from(sagaExecutionHistory)
            .where(filters.length > 0 ? and(...filters) : undefined);
        });
        return Number(rows[0]?.count ?? 0);
      },
    }),
  });
}
