/**
 * Cross-dialect Drizzle read-side adapter implementing {@link SagaServiceDatabaseClient}
 * over `ns_sagas` across PostgreSQL, MySQL, SQL Server, SQLite, and Turso.
 *
 * @module
 */

import { and, type AnyColumn, asc, desc, eq, sql } from 'drizzle-orm';
import type { SagaInstanceStatus } from '@netscript/plugin-sagas-core/domain';
import {
  sagaExecutionHistory as pgHistory,
  sagaInstances as pgInstances,
} from '../../database/postgres/schema.ts';
import {
  sagaExecutionHistory as mysqlHistory,
  sagaInstances as mysqlInstances,
} from '../../database/mysql/schema.ts';
import {
  sagaExecutionHistory as mssqlHistory,
  sagaInstances as mssqlInstances,
} from '../../database/mssql/schema.ts';
import {
  sagaExecutionHistory as sqliteHistory,
  sagaInstances as sqliteInstances,
} from '../../database/sqlite/schema.ts';
import { resolveSagasSpaceDialect } from '../../src/runtime/drizzle-dialect-dispatch.ts';
import type {
  SagaHistoryEntry,
  SagaInstanceDbRecord,
  SagaInstanceOrderByInput,
  SagaInstanceWhereInput,
  SagaServiceDatabaseClient,
} from './routers/v1-types.ts';

interface SpaceLike {
  readonly descriptor?: Readonly<{ readonly dialect?: string }>;
  execute<T>(
    work: (db: unknown) => Promise<T>,
    options?: { readonly signal?: AbortSignal; readonly operationName?: string },
  ): Promise<T>;
}

interface InstancesTableLike {
  readonly id: AnyColumn;
  readonly sagaName: AnyColumn;
  readonly correlationId: AnyColumn;
  readonly status: AnyColumn;
  readonly isCompleted: AnyColumn;
  readonly createdAt: AnyColumn;
  readonly updatedAt: AnyColumn;
}

interface HistoryTableLike {
  readonly sagaName: AnyColumn;
  readonly correlationId: AnyColumn;
  readonly transitionAt: AnyColumn;
}

interface GenericSelectChain extends PromiseLike<Record<string, unknown>[]> {
  where(clause: unknown): GenericSelectChain;
  orderBy(...cols: unknown[]): GenericSelectChain;
  limit(n: number): GenericSelectChain;
  offset(n: number): GenericSelectChain & { fetch(n: number): Promise<Record<string, unknown>[]> };
}

interface GenericDrizzleRunner {
  select(fields?: Record<string, unknown>): {
    from(table: unknown): GenericSelectChain;
    top(n: number): { from(table: unknown): GenericSelectChain };
  };
}

function resolveTables(dialect: 'postgres' | 'mysql' | 'mssql' | 'sqlite' | 'turso'): {
  readonly instances: InstancesTableLike;
  readonly history: HistoryTableLike;
} {
  switch (dialect) {
    case 'postgres':
      return { instances: pgInstances, history: pgHistory };
    case 'mysql':
      return { instances: mysqlInstances, history: mysqlHistory };
    case 'mssql':
      return { instances: mssqlInstances, history: mssqlHistory };
    case 'sqlite':
    case 'turso':
      return { instances: sqliteInstances, history: sqliteHistory };
  }
}

function parseJsonObject(value: unknown): Record<string, unknown> | null {
  if (value == null) return null;
  const parsed = typeof value === 'string' ? JSON.parse(value) : value;
  return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null;
}

function toDate(value: unknown): Date {
  if (value instanceof Date) return value;
  if (typeof value === 'number') return new Date(value);
  return new Date(String(value));
}

function buildInstanceFilters(table: InstancesTableLike, where?: SagaInstanceWhereInput) {
  const filters = [];
  if (where?.sagaName !== undefined) filters.push(eq(table.sagaName, where.sagaName));
  if (where?.correlationId !== undefined) {
    filters.push(eq(table.correlationId, where.correlationId));
  }
  if (where?.status !== undefined) filters.push(eq(table.status, where.status));
  if (where?.isCompleted !== undefined) filters.push(eq(table.isCompleted, where.isCompleted));
  return filters.length > 0 ? and(...filters) : undefined;
}

function buildInstanceOrderBy(
  table: InstancesTableLike,
  orderBy: SagaInstanceOrderByInput,
): unknown[] {
  const clauses = Array.isArray(orderBy) ? orderBy : [orderBy];
  const cols: unknown[] = [];
  for (const clause of clauses) {
    if (clause.updatedAt !== undefined) {
      cols.push(clause.updatedAt === 'asc' ? asc(table.updatedAt) : desc(table.updatedAt));
    }
    if (clause.createdAt !== undefined) {
      cols.push(clause.createdAt === 'asc' ? asc(table.createdAt) : desc(table.createdAt));
    }
    if (clause.correlationId !== undefined) {
      cols.push(
        clause.correlationId === 'asc' ? asc(table.correlationId) : desc(table.correlationId),
      );
    }
  }
  return cols.length > 0 ? cols : [desc(table.createdAt)];
}

function mapInstanceRow(row: Record<string, unknown>): SagaInstanceDbRecord {
  return {
    id: String(row.id),
    sagaName: String(row.sagaName),
    correlationId: String(row.correlationId),
    version: Number(row.version),
    isCompleted: Boolean(row.isCompleted),
    status: (row.status != null ? String(row.status) : null) as SagaInstanceStatus | null,
    state: parseJsonObject(row.state) ?? {},
    createdAt: toDate(row.createdAt),
    updatedAt: toDate(row.updatedAt),
  };
}

function mapHistoryRow(row: Record<string, unknown>): SagaHistoryEntry {
  const transitionAt = toDate(row.transitionAt);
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
    previousState: parseJsonObject(row.previousState),
    newState: parseJsonObject(row.newState),
    transitionAt,
    createdAt: transitionAt,
    metadata: null,
  };
}

/** Create a cross-dialect read-side {@link SagaServiceDatabaseClient} backed by `ns_sagas`. */
export function createDrizzleSagaServiceDatabaseClient(
  space: SpaceLike,
): SagaServiceDatabaseClient {
  const dialect = resolveSagasSpaceDialect(space);
  const { instances, history } = resolveTables(dialect);
  const isMssql = dialect === 'mssql';
  const countExpr = isMssql ? sql<number>`CAST(COUNT(*) AS INT)` : sql<number>`COUNT(*)`;

  return Object.freeze({
    sagaInstance: Object.freeze({
      async findFirst(args: {
        where: { sagaName: string; correlationId: string };
      }): Promise<SagaInstanceDbRecord | null> {
        const clause = and(
          eq(instances.sagaName, args.where.sagaName),
          eq(instances.correlationId, args.where.correlationId),
        );
        const rows = await space.execute(async (rawDb) => {
          const db = rawDb as GenericDrizzleRunner;
          return isMssql
            ? await db.select().top(1).from(instances).where(clause)
            : await db.select().from(instances).where(clause).limit(1);
        });
        return rows[0] ? mapInstanceRow(rows[0]) : null;
      },

      async findMany(args: {
        where?: SagaInstanceWhereInput;
        orderBy: SagaInstanceOrderByInput;
        take?: number;
        skip?: number;
        select?: Readonly<Record<string, boolean>>;
      }): Promise<SagaInstanceDbRecord[]> {
        const rows = await space.execute(async (rawDb) => {
          const db = rawDb as GenericDrizzleRunner;
          const orderCols = buildInstanceOrderBy(instances, args.orderBy);
          const clause = buildInstanceFilters(instances, args.where);
          if (isMssql) {
            if (args.skip !== undefined && args.skip > 0) {
              const offsetChain = db.select().from(instances).where(clause).orderBy(...orderCols)
                .offset(args.skip);
              return args.take !== undefined
                ? await offsetChain.fetch(args.take)
                : await offsetChain;
            }
            if (args.take !== undefined) {
              return await db.select().top(args.take).from(instances).where(clause).orderBy(
                ...orderCols,
              );
            }
            return await db.select().from(instances).where(clause).orderBy(...orderCols);
          }
          const base = db.select().from(instances).where(clause).orderBy(...orderCols);
          const limited = args.take !== undefined ? base.limit(args.take) : base;
          return args.skip !== undefined ? await limited.offset(args.skip) : await limited;
        });
        return rows.map(mapInstanceRow);
      },

      async count(args: { where?: SagaInstanceWhereInput }): Promise<number> {
        const rows = await space.execute(async (rawDb) => {
          const db = rawDb as GenericDrizzleRunner;
          return await db
            .select({ count: countExpr })
            .from(instances)
            .where(buildInstanceFilters(instances, args.where));
        });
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
        const rows = await space.execute(async (rawDb) => {
          const db = rawDb as GenericDrizzleRunner;
          const filters = [];
          if (args.where.sagaName !== undefined) {
            filters.push(eq(history.sagaName, args.where.sagaName));
          }
          if (args.where.correlationId !== undefined) {
            filters.push(eq(history.correlationId, args.where.correlationId));
          }
          const clause = filters.length > 0 ? and(...filters) : undefined;
          const orderCol = args.orderBy.transitionAt === 'asc'
            ? asc(history.transitionAt)
            : desc(history.transitionAt);
          if (isMssql) {
            if (args.skip !== undefined && args.skip > 0) {
              const offsetChain = db.select().from(history).where(clause).orderBy(orderCol).offset(
                args.skip,
              );
              return args.take !== undefined
                ? await offsetChain.fetch(args.take)
                : await offsetChain;
            }
            if (args.take !== undefined) {
              return await db.select().top(args.take).from(history).where(clause).orderBy(orderCol);
            }
            return await db.select().from(history).where(clause).orderBy(orderCol);
          }
          const base = db.select().from(history).where(clause).orderBy(orderCol);
          const limited = args.take !== undefined ? base.limit(args.take) : base;
          return args.skip !== undefined ? await limited.offset(args.skip) : await limited;
        });
        return rows.map(mapHistoryRow);
      },

      async count(args: {
        where: Pick<SagaInstanceWhereInput, 'sagaName' | 'correlationId'>;
      }): Promise<number> {
        const rows = await space.execute(async (rawDb) => {
          const db = rawDb as GenericDrizzleRunner;
          const filters = [];
          if (args.where.sagaName !== undefined) {
            filters.push(eq(history.sagaName, args.where.sagaName));
          }
          if (args.where.correlationId !== undefined) {
            filters.push(eq(history.correlationId, args.where.correlationId));
          }
          return await db
            .select({ count: countExpr })
            .from(history)
            .where(filters.length > 0 ? and(...filters) : undefined);
        });
        return Number(rows[0]?.count ?? 0);
      },
    }),
  });
}
