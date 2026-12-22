/**
 * Conformance-tested Better Auth adapter for SQL Server 2022+ backed by a NetScript
 * Drizzle space handle (`@netscript/database-drizzle-mssql`).
 *
 * Uses `createAdapterFactory` from `better-auth/adapters` and executes strictly
 * through standard Drizzle MSSQL query-builder statements (`select`/`insert`/`update`/`delete`
 * with `OUTPUT INSERTED.*` / `OUTPUT DELETED.*`) inside `space.execute(...)`, with
 * zero relational `db.query.*` calls and zero eager `mssql` driver imports.
 *
 * @module
 */

import { AsyncLocalStorage } from 'node:async_hooks';
import { DbError } from '@netscript/database/contracts';
import { asc, desc, eq, inArray, sql } from 'drizzle-orm';
import type { BetterAuthOptions } from 'better-auth';
import {
  type CleanedWhere,
  createAdapterFactory,
  type CustomAdapter,
  type JoinConfig,
} from 'better-auth/adapters';
import type { BetterAuthExtensionSpaceLike, BetterAuthSpaceHandleLike } from './drizzle-bridge.ts';
import { mergeAuthSchemas } from './drizzle-bridge.ts';
import {
  buildMssqlSelectMap,
  buildMssqlWhere,
  firstMssqlColumn,
  hydrateMssqlJoins,
  isMssqlQueryRunner,
  isRecordObject,
  isTypedRow,
  isTypedRowList,
  mapFieldsToTable,
  type MssqlDrizzleQueryRunner,
  readMssqlAffectedRows,
  resolveMssqlColumn,
  resolveMssqlTable,
} from './mssql-where.ts';

/** Options controlling the SQL Server Better Auth adapter factory. */
export interface MssqlBetterAuthAdapterOptions {
  /** Enable Better Auth adapter debug logs. */
  readonly debugLogs?: boolean;
  /** Use plural table names when resolving models. */
  readonly usePlural?: boolean;
  /** Enable Better Auth transaction callbacks. */
  readonly transaction?: boolean;
}

/**
 * Create a Better Auth `AdapterFactory` backed by a NetScript SQL Server Drizzle space.
 *
 * Every statement executes through `space.execute(...)` (or the active transaction
 * handle pinned via `AsyncLocalStorage`), preserving hooks, telemetry, and closed
 * `DbError` handling without using `drizzle-orm/node-mssql`'s gated RQBv2 surface.
 */
export function createMssqlDrizzleBetterAuthAdapter(
  space: BetterAuthSpaceHandleLike,
  extensionSpaces?: readonly BetterAuthExtensionSpaceLike[],
  options: MssqlBetterAuthAdapterOptions = {},
): ReturnType<typeof createAdapterFactory> {
  const mergedSchema = mergeAuthSchemas(space, extensionSpaces);
  const activeTx = new AsyncLocalStorage<MssqlDrizzleQueryRunner>();

  function runDb<T>(work: (db: MssqlDrizzleQueryRunner) => Promise<T>): Promise<T> {
    const pinned = activeTx.getStore();
    if (pinned) return work(pinned);
    return space.execute((db) => {
      if (!isMssqlQueryRunner(db)) {
        throw new DbError('db.tx.context_mismatch', { space: space.descriptor.id });
      }
      return work(db);
    });
  }

  function hydrateJoins(
    db: MssqlDrizzleQueryRunner,
    rows: Record<string, unknown>[],
    join: JoinConfig | undefined,
    getFieldName: (input: { model: string; field: string }) => string,
  ): Promise<Record<string, unknown>[]> {
    return hydrateMssqlJoins(
      (targetTable, toCol, keys) => db.select().from(targetTable).where(inArray(toCol, keys)),
      mergedSchema,
      rows,
      join,
      getFieldName,
      options.usePlural,
    );
  }

  type AdapterTxConfig = Parameters<typeof createAdapterFactory>[0]['config']['transaction'];
  type AdapterTxCallback = Extract<
    NonNullable<AdapterTxConfig>,
    (...args: never[]) => unknown
  >;
  type AdapterTxArg = Parameters<Parameters<AdapterTxCallback>[0]>[0];

  // Reference updated on invocation so `transaction` callbacks receive the wrapped adapter.
  let txAdapter: AdapterTxArg | undefined;

  const runTransaction: AdapterTxConfig = options.transaction === false
    ? false
    : async <R>(callback: (trx: AdapterTxArg) => Promise<R>): Promise<R> => {
      return await runDb((db) =>
        db.transaction((tx) => activeTx.run(tx, () => callback(txAdapter!)))
      );
    };

  const factory = createAdapterFactory({
    config: {
      adapterId: 'netscript-drizzle-mssql',
      adapterName: 'NetScript Drizzle SQL Server Adapter',
      usePlural: options.usePlural ?? false,
      debugLogs: options.debugLogs ?? false,
      supportsDates: true,
      supportsBooleans: true,
      supportsJSON: false,
      supportsArrays: false,
      supportsNumericIds: true,
      transaction: runTransaction,
    },
    adapter: ({ getFieldName }): CustomAdapter => {
      const resolveField = (modelKey: string, model: string) => (field: string): string =>
        getFieldName({ model: modelKey || model, field });

      return {
        async create<T extends Record<string, unknown>>({
          model,
          modelKey,
          data,
        }: {
          model: string;
          modelKey?: string;
          data: T;
        }): Promise<T> {
          const table = resolveMssqlTable(mergedSchema, model, modelKey, options.usePlural);
          const fieldResolver = resolveField(modelKey ?? model, model);
          const values = mapFieldsToTable(table, data, fieldResolver);
          const rows = await runDb((db) => db.insert(table).output().values(values));
          const created = rows[0] ?? values;
          if (!isTypedRow<T>(created)) {
            throw new DbError('db.query.not_found', { space: model });
          }
          return created;
        },

        async findOne<T>({
          model,
          modelKey,
          where,
          select,
          join,
        }: {
          model: string;
          modelKey?: string;
          where: CleanedWhere[];
          select?: string[];
          join?: JoinConfig;
        }): Promise<T | null> {
          const table = resolveMssqlTable(mergedSchema, model, modelKey, options.usePlural);
          const fieldResolver = resolveField(modelKey ?? model, model);
          const clause = buildMssqlWhere(table, where, fieldResolver);
          const selectMap = buildMssqlSelectMap(table, select, fieldResolver);
          const rows = await runDb(async (db) => {
            const base = selectMap ? db.select(selectMap) : db.select();
            const found = await base.top(1).from(table).where(clause);
            return await hydrateJoins(db, found, join, getFieldName);
          });
          return isTypedRow<T>(rows[0]) ? rows[0] : null;
        },

        async findMany<T>({
          model,
          modelKey,
          where,
          limit,
          select,
          sortBy,
          offset,
          join,
        }: {
          model: string;
          modelKey?: string;
          where?: CleanedWhere[];
          limit: number;
          select?: string[];
          sortBy?: { field: string; direction: 'asc' | 'desc' };
          offset?: number;
          join?: JoinConfig;
        }): Promise<T[]> {
          const table = resolveMssqlTable(mergedSchema, model, modelKey, options.usePlural);
          const fieldResolver = resolveField(modelKey ?? model, model);
          const clause = buildMssqlWhere(table, where, fieldResolver);
          const selectMap = buildMssqlSelectMap(table, select, fieldResolver);
          const orderCol = sortBy
            ? resolveMssqlColumn(table, fieldResolver(sortBy.field), sortBy.field)
            : firstMssqlColumn(table);
          const orderExpr = sortBy?.direction === 'desc' ? desc(orderCol) : asc(orderCol);

          const rows = await runDb(async (db) => {
            const base = selectMap ? db.select(selectMap) : db.select();
            let found: Record<string, unknown>[];
            if (offset !== undefined && offset > 0) {
              found = await base
                .from(table)
                .where(clause)
                .orderBy(orderExpr)
                .offset(offset)
                .fetch(limit);
            } else {
              const query = base.top(limit).from(table).where(clause);
              found = await (sortBy ? query.orderBy(orderExpr) : query);
            }
            return await hydrateJoins(db, found, join, getFieldName);
          });
          return isTypedRowList<T>(rows) ? rows : [];
        },

        async count({
          model,
          modelKey,
          where,
        }: {
          model: string;
          modelKey?: string;
          where?: CleanedWhere[];
        }): Promise<number> {
          const table = resolveMssqlTable(mergedSchema, model, modelKey, options.usePlural);
          const fieldResolver = resolveField(modelKey ?? model, model);
          const clause = buildMssqlWhere(table, where, fieldResolver);
          const rows = await runDb(async (db) =>
            await db
              .select({ total: sql<number>`CAST(COUNT(*) AS INT)` })
              .from(table)
              .where(clause)
          );
          return Number(rows[0]?.total ?? 0);
        },

        async update<T>({
          model,
          modelKey,
          where,
          update: patch,
        }: {
          model: string;
          modelKey?: string;
          where: CleanedWhere[];
          update: T;
        }): Promise<T | null> {
          if (where.length === 0) return null;
          const table = resolveMssqlTable(mergedSchema, model, modelKey, options.usePlural);
          const fieldResolver = resolveField(modelKey ?? model, model);
          const clause = buildMssqlWhere(table, where, fieldResolver);
          const values = mapFieldsToTable(
            table,
            isRecordObject(patch) ? patch : {},
            fieldResolver,
          );
          const rows = await runDb(async (db) => {
            const pkCol = firstMssqlColumn(table);
            const target = await db.select({ pk: pkCol }).top(1).from(table).where(clause);
            if (target.length === 0) return [];
            return await db.update(table).set(values).output().where(eq(pkCol, target[0]!.pk));
          });
          return isTypedRow<T>(rows[0]) ? rows[0] : null;
        },

        async updateMany({
          model,
          modelKey,
          where,
          update: patch,
        }: {
          model: string;
          modelKey?: string;
          where: CleanedWhere[];
          update: Record<string, unknown>;
        }): Promise<number> {
          const table = resolveMssqlTable(mergedSchema, model, modelKey, options.usePlural);
          const fieldResolver = resolveField(modelKey ?? model, model);
          const clause = buildMssqlWhere(table, where, fieldResolver);
          const values = mapFieldsToTable(table, patch, fieldResolver);
          const res = await runDb((db) => db.update(table).set(values).where(clause).execute());
          return readMssqlAffectedRows(res);
        },

        async delete({
          model,
          modelKey,
          where,
        }: {
          model: string;
          modelKey?: string;
          where: CleanedWhere[];
        }): Promise<void> {
          if (where.length === 0) return;
          const table = resolveMssqlTable(mergedSchema, model, modelKey, options.usePlural);
          const fieldResolver = resolveField(modelKey ?? model, model);
          const clause = buildMssqlWhere(table, where, fieldResolver);
          await runDb((db) => db.delete(table).where(clause).execute());
        },

        async deleteMany({
          model,
          modelKey,
          where,
        }: {
          model: string;
          modelKey?: string;
          where: CleanedWhere[];
        }): Promise<number> {
          const table = resolveMssqlTable(mergedSchema, model, modelKey, options.usePlural);
          const fieldResolver = resolveField(modelKey ?? model, model);
          const clause = buildMssqlWhere(table, where, fieldResolver);
          const res = await runDb((db) => db.delete(table).where(clause).execute());
          return readMssqlAffectedRows(res);
        },

        async consumeOne<T>({
          model,
          modelKey,
          where,
        }: {
          model: string;
          modelKey?: string;
          where: CleanedWhere[];
        }): Promise<T | null> {
          if (where.length === 0) return null;
          const table = resolveMssqlTable(mergedSchema, model, modelKey, options.usePlural);
          const fieldResolver = resolveField(modelKey ?? model, model);
          const clause = buildMssqlWhere(table, where, fieldResolver);
          const rows = await runDb((db) =>
            db.transaction(async (tx) => {
              const pkCol = firstMssqlColumn(table);
              const target = await tx.select({ pk: pkCol }).top(1).from(table).where(clause);
              if (target.length === 0) return [];
              const combined = clause
                ? sql`${eq(pkCol, target[0]!.pk)} AND (${clause})`
                : eq(pkCol, target[0]!.pk);
              return await tx.delete(table).output().where(combined);
            })
          );
          return isTypedRow<T>(rows[0]) ? rows[0] : null;
        },

        async incrementOne<T>({
          model,
          modelKey,
          where,
          increment,
          set,
        }: {
          model: string;
          modelKey?: string;
          where: CleanedWhere[];
          increment: Record<string, number>;
          set?: Record<string, unknown>;
        }): Promise<T | null> {
          if (where.length === 0) return null;
          const table = resolveMssqlTable(mergedSchema, model, modelKey, options.usePlural);
          const fieldResolver = resolveField(modelKey ?? model, model);
          const clause = buildMssqlWhere(table, where, fieldResolver);
          const updates: Record<string, unknown> = set
            ? mapFieldsToTable(table, set, fieldResolver)
            : {};
          for (const [field, delta] of Object.entries(increment)) {
            const resolved = fieldResolver(field);
            const col = resolveMssqlColumn(table, resolved, field);
            updates[resolved] = sql`${col} + ${delta}`;
          }
          const rows = await runDb((db) =>
            db.transaction(async (tx) => {
              const pkCol = firstMssqlColumn(table);
              const target = await tx.select({ pk: pkCol }).top(1).from(table).where(clause);
              if (target.length === 0) return [];
              const combined = clause
                ? sql`${eq(pkCol, target[0]!.pk)} AND (${clause})`
                : eq(pkCol, target[0]!.pk);
              return await tx.update(table).set(updates).output().where(combined);
            })
          );
          return isTypedRow<T>(rows[0]) ? rows[0] : null;
        },
      };
    },
  });

  return (betterAuthOptions: BetterAuthOptions) => {
    const built = factory(betterAuthOptions);
    txAdapter = built;
    return built;
  };
}
