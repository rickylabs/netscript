import { DbError } from '@netscript/database/contracts';
import type { DbHooks, DbQueryContext } from '@netscript/database-drizzle/hooks';
import type { DbInstrumentation } from '@netscript/database-drizzle/telemetry';
import type { PreparedQueryConfig } from 'drizzle-orm/pg-core';
import {
  type Connection,
  type PostgresBatchItem,
  type PostgresBatchOptions,
  type PostgresClient,
  type PostgresPreparedQuery,
  PostgresSession,
} from 'drizzle-orm/postgres';
import { knownPostgresError, mapPostgresError } from '../domain/errors.ts';
import { classifySqlOperation, extractCollection, hasWhereClause } from '../domain/sql-meta.ts';
import type { PostgresClientPort, PostgresPoolPort, PostgresQueryResult } from '../ports/pool.ts';
import {
  buildBatchMetrics,
  buildDriverQueryOpts,
  type DriverQueryResultLike,
  EMPTY_RELATIONS,
  extractPreparedMultiItems,
  mapMultiValue,
  SHARED_DIALECT,
} from './prepared-query.ts';

/** Per-dispatch guard verifying transaction lifetime, hooks, telemetry, and error sanitization. */
export interface DrizzleDispatchGuard {
  readonly target: string;
  readonly space: string;
  readonly rlsActive: boolean;
  readonly txDepth: number;
  readonly inTransaction?: boolean;
  readonly signal?: AbortSignal;
  readonly hooks?: DbHooks;
  readonly telemetry?: DbInstrumentation;
  readonly operationName?: string;
  readonly allowPipeline?: boolean;
  readonly allowParallel?: boolean;
  readonly pool?: PostgresPoolPort;
  readonly onInFlightDelta?: (delta: number) => void;
  assertActive(): void;
  runNested<T>(work: () => Promise<T>): Promise<T>;
}

/** Per-dispatch guard for non-transactional `space.parallel(...)` execution over a pool. */
export interface ParallelDispatchGuard {
  readonly target: string;
  readonly space: string;
  readonly signal?: AbortSignal;
  readonly hooks?: DbHooks;
  readonly telemetry?: DbInstrumentation;
  readonly operationName?: string;
  readonly onInFlightDelta?: (delta: number) => void;
  assertActive(): void;
}

/** Run a query in its span. Without telemetry, or without a name for the query, only run it. */
export function observedQuery<T>(
  client: PostgresClientPort | undefined,
  guard: Pick<DrizzleDispatchGuard, 'operationName' | 'rlsActive' | 'txDepth' | 'telemetry'>,
  query: DbQueryContext,
  statement: string | undefined,
  exec: () => PromiseLike<T>,
): PromiseLike<T> {
  const { operationName, rlsActive, txDepth, telemetry } = guard;
  const scope = { rlsActive, txDepth, statement, dialect: 'postgres' } as const;
  if (telemetry?.operation) {
    // The binding of a connection takes one query at a time, and a caller can send several.
    const name = telemetry.operation(query.space, query.operation, query.collection);
    if (!name) return exec();
    return telemetry.observe(name, scope, async () => {
      try {
        return await exec();
      } catch (error) {
        // The span of a failed query has the code that the caller gets, or `unknown` for an error without an entry.
        const context = { target: query.target, space: query.space, rlsContext: rlsActive };
        throw knownPostgresError(error, context) ?? error;
      }
    });
  }
  return operationName && client ? client.runInstrumented(operationName, scope, exec) : exec();
}

/**
 * Guarded `PostgresSession` subclass enforcing lifetime fencing, sanitized `DbError`
 * unwrapping, hooks, telemetry, and single-RTT `batch()` / `pipeline()` / `parallel()` execution.
 */
export class GuardedPostgresSession extends PostgresSession<typeof EMPTY_RELATIONS> {
  readonly #clientPort: PostgresClientPort | undefined;
  readonly #rawConn: Connection | undefined;
  readonly #guard: DrizzleDispatchGuard;

  constructor(
    guardedClient: PostgresClient,
    clientPort: PostgresClientPort | undefined,
    rawConn: Connection | undefined,
    guard: DrizzleDispatchGuard,
  ) {
    super(guardedClient, SHARED_DIALECT, EMPTY_RELATIONS, { paramsInErrors: false });
    this.#clientPort = clientPort;
    this.#rawConn = rawConn;
    this.#guard = guard;
  }

  override prepareQuery<T extends PreparedQueryConfig = PreparedQueryConfig>(
    query: Parameters<PostgresSession<typeof EMPTY_RELATIONS>['prepareQuery']>[0],
    mode: Parameters<PostgresSession<typeof EMPTY_RELATIONS>['prepareQuery']>[1],
    name: Parameters<PostgresSession<typeof EMPTY_RELATIONS>['prepareQuery']>[2],
    mapper: Parameters<PostgresSession<typeof EMPTY_RELATIONS>['prepareQuery']>[3],
    shape?: Parameters<PostgresSession<typeof EMPTY_RELATIONS>['prepareQuery']>[4],
  ): PostgresPreparedQuery<T> {
    const prepared = super.prepareQuery<T>(query, mode, name, mapper, shape);
    const origExecute = prepared.execute.bind(prepared);
    const guard = this.#guard;
    prepared.execute = async (placeholderValues?: Record<string, unknown>) => {
      try {
        return await origExecute(placeholderValues);
      } catch (error) {
        throw mapPostgresError(error, {
          target: guard.target,
          space: guard.space,
          rlsContext: guard.rlsActive,
        });
      }
    };
    return prepared;
  }

  override async batch<U extends PostgresBatchItem, T extends Readonly<[U, ...U[]]>>(
    queries: T,
    options?: PostgresBatchOptions,
  ): Promise<unknown[]> {
    const guard = this.#guard;
    guard.assertActive();
    if (queries.length === 0) return [];
    const rawConn = this.#rawConn;
    const clientPort = this.#clientPort;
    if (!rawConn || !clientPort) {
      throw new DbError('db.tx.context_mismatch', { target: guard.target, space: guard.space });
    }

    const items = extractPreparedMultiItems(queries);
    const trackMeta = guard.hooks !== undefined || guard.telemetry !== undefined;
    const contexts: DbQueryContext[] | undefined = trackMeta
      ? items.map((entry) => ({
        target: guard.target,
        space: guard.space,
        operation: classifySqlOperation(entry.sql),
        collection: extractCollection(entry.sql, guard.space),
        hasWhere: hasWhereClause(entry.sql),
      }))
      : undefined;

    if (guard.hooks && contexts) {
      for (const ctx of contexts) guard.hooks.query('beforeQuery', ctx);
    }

    const inActiveTx = Boolean(guard.inTransaction) || Boolean(clientPort.inTransaction) ||
      guard.txDepth > 0 || guard.rlsActive;
    if (
      inActiveTx &&
      options &&
      (options.isolation !== undefined ||
        options.readOnly !== undefined ||
        options.deferrable !== undefined ||
        options.snapshot !== undefined)
    ) {
      throw new DbError('db.tx.context_mismatch', { target: guard.target, space: guard.space });
    }

    const start = trackMeta ? performance.now() : 0;
    const metricsUnit: true | 'ms' | 'us' | undefined = options?.metrics === false
      ? undefined
      : options?.metrics;
    const t0 = metricsUnit ? performance.now() : 0;
    guard.onInFlightDelta?.(1);
    try {
      const runBatch = async (): Promise<{
        readonly rawResults: DriverQueryResultLike[];
        readonly metricsObj?: Record<string, unknown>;
      }> => {
        if (!inActiveTx && typeof rawConn.pipelinedTransaction === 'function') {
          const acquired = metricsUnit ? performance.now() : 0;
          const beforeCounters = metricsUnit ? rawConn._wireCounters : undefined;
          const beforeWrites = beforeCounters?.writes;
          const beforeRoundTrips = beforeCounters?.roundTrips;
          const rawResults = await rawConn.pipelinedTransaction(
            options,
            (conn) =>
              items.map((entry, idx) =>
                ((conn.query as (
                  s: string,
                  p?: readonly unknown[],
                  o?: Record<string, unknown>,
                ) => Promise<DriverQueryResultLike>)(
                  entry.sql,
                  entry.params,
                  buildDriverQueryOpts(entry, guard.signal, metricsUnit),
                )).catch((e: unknown) => {
                  if (typeof e === 'object' && e !== null && !('failedQueryIndex' in e)) {
                    (e as { failedQueryIndex?: number }).failedQueryIndex = idx;
                  }
                  throw e;
                })
              ),
          );
          if (
            metricsUnit &&
            beforeWrites !== undefined &&
            beforeRoundTrips !== undefined &&
            rawConn._wireCounters
          ) {
            const after = rawConn._wireCounters;
            const metricsObj = buildBatchMetrics(
              metricsUnit,
              t0,
              acquired,
              performance.now(),
              rawResults,
              {
                statements: items.length + (options?.snapshot == null ? 2 : 3),
                writes: after.writes - beforeWrites,
                roundTrips: after.roundTrips - beforeRoundTrips,
                backendPid: rawConn.backendKey?.pid,
              },
            );
            return { rawResults, metricsObj };
          }
          return { rawResults };
        }

        const issueAll = (): Promise<DriverQueryResultLike>[] =>
          items.map((entry) =>
            (rawConn.query as (
              s: string,
              p?: readonly unknown[],
              o?: Record<string, unknown>,
            ) => Promise<DriverQueryResultLike>)(
              entry.sql,
              entry.params,
              buildDriverQueryOpts(entry, guard.signal, metricsUnit),
            )
          );
        const promises = typeof rawConn._pipelined === 'function'
          ? rawConn._pipelined(issueAll)
          : issueAll();
        return { rawResults: await Promise.all(promises) };
      };

      const outcome = guard.telemetry && contexts
        ? await observedQuery(
          clientPort,
          guard,
          contexts[0]!,
          items.length === 1 ? items[0]!.sql : undefined,
          runBatch,
        )
        : await runBatch();

      const mapped = new Array<unknown>(items.length);
      for (let i = 0; i < items.length; ++i) {
        mapped[i] = mapMultiValue(items[i]!.prepared, outcome.rawResults[i]!);
      }
      if (outcome.metricsObj) {
        Object.assign(mapped, { metrics: outcome.metricsObj });
      }
      if (guard.hooks && contexts) {
        const durationMs = performance.now() - start;
        for (const ctx of contexts) guard.hooks.query('afterQuery', { ...ctx, durationMs });
      }
      return mapped;
    } catch (error) {
      if (guard.hooks && contexts) {
        const durationMs = performance.now() - start;
        for (const ctx of contexts) guard.hooks.query('onError', { ...ctx, durationMs });
      }
      throw mapPostgresError(error, {
        target: guard.target,
        space: guard.space,
        rlsContext: guard.rlsActive,
      });
    } finally {
      guard.onInFlightDelta?.(-1);
    }
  }

  override async pipeline<U extends PostgresBatchItem, T extends Readonly<[U, ...U[]]>>(
    queries: T,
  ): Promise<PromiseSettledResult<unknown>[]> {
    const guard = this.#guard;
    if (!guard.allowPipeline) {
      throw new DbError('db.tx.context_mismatch', { target: guard.target, space: guard.space });
    }
    guard.assertActive();
    if (queries.length === 0) return [];
    const rawConn = this.#rawConn;
    const clientPort = this.#clientPort;
    if (!rawConn || !clientPort) {
      throw new DbError('db.tx.context_mismatch', { target: guard.target, space: guard.space });
    }

    const items = extractPreparedMultiItems(queries);
    const trackMeta = guard.hooks !== undefined || guard.telemetry !== undefined;
    const contexts: DbQueryContext[] | undefined = trackMeta
      ? items.map((entry) => ({
        target: guard.target,
        space: guard.space,
        operation: classifySqlOperation(entry.sql),
        collection: extractCollection(entry.sql, guard.space),
        hasWhere: hasWhereClause(entry.sql),
      }))
      : undefined;

    if (guard.hooks && contexts) {
      for (const ctx of contexts) guard.hooks.query('beforeQuery', ctx);
    }

    const start = trackMeta ? performance.now() : 0;
    guard.onInFlightDelta?.(1);
    try {
      const issueAll = (): Promise<DriverQueryResultLike>[] =>
        items.map((entry) =>
          (rawConn.query as (
            s: string,
            p?: readonly unknown[],
            o?: Record<string, unknown>,
          ) => Promise<DriverQueryResultLike>)(
            entry.sql,
            entry.params,
            buildDriverQueryOpts(entry, guard.signal),
          )
        );
      const runPipe = () =>
        Promise.allSettled(
          typeof rawConn._pipelined === 'function' ? rawConn._pipelined(issueAll) : issueAll(),
        );
      const settled = guard.telemetry && contexts
        ? await observedQuery(clientPort, guard, contexts[0]!, undefined, runPipe)
        : await runPipe();

      const out = new Array<PromiseSettledResult<unknown>>(items.length);
      const durationMs = trackMeta ? performance.now() - start : 0;
      for (let i = 0; i < items.length; ++i) {
        const res = settled[i]!;
        if (res.status === 'rejected') {
          if (guard.hooks && contexts) {
            guard.hooks.query('onError', { ...contexts[i]!, durationMs });
          }
          out[i] = {
            status: 'rejected',
            reason: mapPostgresError(res.reason, {
              target: guard.target,
              space: guard.space,
              rlsContext: false,
            }),
          };
          continue;
        }
        try {
          const value = mapMultiValue(items[i]!.prepared, res.value);
          if (guard.hooks && contexts) {
            guard.hooks.query('afterQuery', { ...contexts[i]!, durationMs });
          }
          out[i] = { status: 'fulfilled', value };
        } catch (error) {
          if (guard.hooks && contexts) {
            guard.hooks.query('onError', { ...contexts[i]!, durationMs });
          }
          out[i] = {
            status: 'rejected',
            reason: mapPostgresError(error, {
              target: guard.target,
              space: guard.space,
              rlsContext: false,
            }),
          };
        }
      }
      return out;
    } finally {
      guard.onInFlightDelta?.(-1);
    }
  }

  override async parallel<U extends PostgresBatchItem, T extends Readonly<[U, ...U[]]>>(
    queries: T,
  ): Promise<PromiseSettledResult<unknown>[]> {
    const guard = this.#guard;
    if (!guard.allowParallel || !guard.pool) {
      throw new DbError('db.tx.context_mismatch', { target: guard.target, space: guard.space });
    }
    guard.assertActive();
    if (queries.length === 0) return [];

    const pool = guard.pool;
    const items = extractPreparedMultiItems(queries);
    const trackMeta = guard.hooks !== undefined || guard.telemetry !== undefined;

    guard.onInFlightDelta?.(1);
    try {
      return await Promise.allSettled(
        items.map(async (entry) => {
          guard.assertActive();
          const ctx: DbQueryContext | undefined = trackMeta
            ? {
              target: guard.target,
              space: guard.space,
              operation: classifySqlOperation(entry.sql),
              collection: extractCollection(entry.sql, guard.space),
              hasWhere: hasWhereClause(entry.sql),
            }
            : undefined;
          if (guard.hooks && ctx) guard.hooks.query('beforeQuery', ctx);
          const start = trackMeta ? performance.now() : 0;
          try {
            let result: PostgresQueryResult<unknown>;
            const mode = entry.mode === 'arrays' ? 'array' as const : 'object' as const;
            if (pool.queryPipelined && !guard.telemetry && !guard.signal) {
              result = await pool.queryPipelined(entry.sql, entry.params, {
                mode,
                name: entry.name,
                shape: entry.shape,
              });
            } else {
              const client = await pool.acquire(guard.signal);
              let retire = false;
              try {
                const run = () =>
                  client.query(entry.sql, entry.params, {
                    mode,
                    name: entry.name,
                    shape: entry.shape,
                    signal: guard.signal,
                  });
                result = guard.telemetry && ctx
                  ? await observedQuery(client, guard, ctx, entry.sql, run)
                  : await run();
              } catch (err) {
                if (guard.signal?.aborted || client.closed || client.inTransaction) retire = true;
                throw err;
              } finally {
                if (retire || guard.signal?.aborted || client.closed || client.inTransaction) {
                  await client.destroy();
                }
                pool.release(client);
              }
            }
            const value = mapMultiValue(entry.prepared, result);
            if (guard.hooks && ctx) {
              guard.hooks.query('afterQuery', { ...ctx, durationMs: performance.now() - start });
            }
            return value;
          } catch (error) {
            if (guard.hooks && ctx) {
              guard.hooks.query('onError', { ...ctx, durationMs: performance.now() - start });
            }
            throw mapPostgresError(error, {
              target: guard.target,
              space: guard.space,
              rlsContext: false,
            });
          }
        }),
      );
    } finally {
      guard.onInFlightDelta?.(-1);
    }
  }
}
