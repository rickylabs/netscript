import { DbError } from '@netscript/database/contracts';
import type { DbSpaceDescriptor } from '@netscript/database-drizzle';
import type { DbQueryContext } from '@netscript/database-drizzle/hooks';
import {
  markPostgresDriverError,
  resolvePostgresBoundary,
  resolvePostgresCallbackError,
  resolvePostgresError,
} from '../domain/error-boundary.ts';
import { assertNoActiveProbe, EFFECT_TX_PROBE_NAME } from '../domain/probes.ts';
import { classifySqlOperation, extractCollection, hasWhereClause } from '../domain/sql-meta.ts';
import type { PostgresClientPort } from '../ports/pool.ts';
import {
  type ActiveTargetRuntime,
  runTargetTransaction,
  runTransactionOnClient,
  unwrapPostgresDrizzle,
} from './transaction.ts';
import type {
  PostgresDatabaseHandle,
  PostgresRuntimeAdapters,
  PostgresSpaceHandle,
} from './types.ts';

/** Build an immutable space-scoped handle with `execute`, `pipeline`, `parallel`, and `prepare`. */
export function buildPostgresSpaceHandle<
  TSpaces extends Record<string, DbSpaceDescriptor>,
  TDriverDb,
>(params: {
  readonly handle: PostgresDatabaseHandle<TSpaces, TDriverDb>;
  readonly rt: ActiveTargetRuntime;
  readonly targetName: string;
  readonly descriptor: DbSpaceDescriptor;
  readonly adapters: PostgresRuntimeAdapters<TDriverDb>;
}): PostgresSpaceHandle<object, TDriverDb> {
  const { handle, rt, targetName, descriptor, adapters } = params;

  const executeOnCheckedOutClient = async <T>(
    work: (drizzleDb: TDriverDb) => Promise<T>,
    execOpts:
      | { readonly signal?: AbortSignal; readonly operationName?: string }
      | undefined,
    allowPipeline: boolean,
  ): Promise<T> => {
    const checkoutStart = performance.now();
    const client = await rt.pool.acquire(execOpts?.signal);
    let retire = false;
    const signal = execOpts?.signal;
    try {
      if (!rt.connectedClients.has(client.rawConnection)) {
        if (rt.hooks) {
          await rt.hooks.observe('onConnect', { target: targetName, space: descriptor.id });
        }
        rt.connectedClients.add(client.rawConnection);
      }
      let live = true;
      let inFlight = 0;
      const guarded = adapters.createGuardedDb(client, {
        target: targetName,
        space: descriptor.id,
        rlsActive: false,
        txDepth: 0,
        signal,
        hooks: rt.hooks,
        telemetry: rt.telemetry,
        operationName: execOpts?.operationName ?? rt.defaultOperation,
        allowPipeline,
        allowParallel: false,
        mapError: rt.mapError,
        onInFlightDelta: (delta: number) => {
          inFlight += delta;
        },
        assertActive: () => {
          if (!live || signal?.aborted) {
            throw new DbError('db.tx.context_mismatch', {
              target: targetName,
              space: descriptor.id,
            });
          }
        },
        runNested: <R>(nested: () => Promise<R>): Promise<R> => {
          if (rt.scope.current()) {
            return runTargetTransaction(rt, [descriptor.id], () => nested(), { signal });
          }
          return runTransactionOnClient(rt, client, [descriptor.id], () => nested(), {
            signal,
            onRetire: () => {
              retire = true;
            },
          })
            .then(
              (res) => {
                if (res.retire) retire = true;
                return res.value;
              },
              (err) => {
                if (client.closed || client.inTransaction) retire = true;
                throw err;
              },
            );
        },
      });
      try {
        return await work(guarded);
      } finally {
        live = false;
        if (inFlight > 0) retire = true;
      }
    } catch (error) {
      if (signal?.aborted || client.closed || client.inTransaction) {
        retire = true;
      }
      throw resolvePostgresCallbackError(error, {
        target: targetName,
        space: descriptor.id,
        mapError: rt.mapError,
      });
    } finally {
      if (retire || signal?.aborted || client.closed || client.inTransaction) {
        await client.destroy();
      }
      rt.pool.release(client);
      rt.telemetry?.useTime(performance.now() - checkoutStart);
    }
  };

  return Object.freeze({
    descriptor,
    target: targetName,
    async execute<T>(
      work: (drizzleDb: TDriverDb) => Promise<T>,
      execOpts?: { readonly signal?: AbortSignal; readonly operationName?: string },
    ): Promise<T> {
      assertNoActiveProbe(EFFECT_TX_PROBE_NAME, targetName);
      const existingTx = rt.scope.current();
      if (existingTx) {
        const guarded = unwrapPostgresDrizzle<TDriverDb>(handle, descriptor, existingTx, {
          operationName: execOpts?.operationName,
        });
        return await work(guarded);
      }
      if (descriptor.rls?.enabled) {
        return await runTargetTransaction(
          rt,
          [descriptor.id],
          (tx) =>
            work(
              unwrapPostgresDrizzle<TDriverDb>(handle, descriptor, tx, {
                operationName: execOpts?.operationName,
              }),
            ),
          execOpts,
        );
      }
      return await executeOnCheckedOutClient(work, execOpts, false);
    },
    pipeline<T>(work: (drizzleDb: TDriverDb) => Promise<T>): Promise<T> {
      assertNoActiveProbe(EFFECT_TX_PROBE_NAME, targetName);
      if (rt.scope.current()) {
        return Promise.reject(
          new DbError('db.tx.context_mismatch', { target: targetName, space: descriptor.id }),
        );
      }
      if (descriptor.rls?.enabled) {
        return Promise.reject(
          new DbError('db.capability.unsupported', { target: targetName, space: descriptor.id }),
        );
      }
      return executeOnCheckedOutClient(work, undefined, true);
    },
    async parallel<T>(work: (drizzleDb: TDriverDb) => Promise<T>): Promise<T> {
      assertNoActiveProbe(EFFECT_TX_PROBE_NAME, targetName);
      if (rt.scope.current()) {
        throw new DbError('db.tx.context_mismatch', { target: targetName, space: descriptor.id });
      }
      if (descriptor.rls?.enabled) {
        throw new DbError('db.capability.unsupported', {
          target: targetName,
          space: descriptor.id,
        });
      }
      if (!adapters.createParallelDb) {
        return await executeOnCheckedOutClient(work, undefined, false);
      }
      let live = true;
      const parallelDb = adapters.createParallelDb(rt.pool, {
        target: targetName,
        space: descriptor.id,
        hooks: rt.hooks,
        telemetry: rt.telemetry,
        operationName: rt.defaultOperation,
        mapError: rt.mapError,
        assertActive: () => {
          if (!live) {
            throw new DbError('db.tx.context_mismatch', {
              target: targetName,
              space: descriptor.id,
            });
          }
        },
      });
      try {
        return await work(parallelDb);
      } catch (error) {
        throw resolvePostgresCallbackError(error, {
          target: targetName,
          space: descriptor.id,
          mapError: rt.mapError,
        });
      } finally {
        live = false;
      }
    },
    prepare<
      TPrepared extends {
        execute(placeholderValues?: Record<string, unknown>): Promise<unknown>;
      },
    >(build: (drizzleDb: TDriverDb) => TPrepared) {
      if (!adapters.compilePreparedQuery) {
        throw new DbError('db.capability.unsupported', {
          target: targetName,
          space: descriptor.id,
        });
      }
      const compiled = adapters.compilePreparedQuery(build);
      const queryMode = compiled.mode === 'arrays' ? 'array' as const : 'object' as const;
      const trackMeta = rt.hooks !== undefined || rt.telemetry !== undefined;
      const baseCtx: DbQueryContext | undefined = trackMeta
        ? {
          target: targetName,
          space: descriptor.id,
          operation: classifySqlOperation(compiled.sql),
          collection: extractCollection(compiled.sql, descriptor.id),
          hasWhere: hasWhereClause(compiled.sql),
        }
        : undefined;
      const telemetryOpName = baseCtx
        ? rt.telemetry?.operation?.(baseCtx.space, baseCtx.operation, baseCtx.collection)
        : undefined;

      const runOnClient = async (
        client: PostgresClientPort,
        queryParams: readonly unknown[],
        rlsActive: boolean,
        txDepth: number,
        signal: AbortSignal | undefined,
        operationName: string | undefined,
      ): Promise<Awaited<ReturnType<TPrepared['execute']>>> => {
        if (rt.hooks && baseCtx) rt.hooks.query('beforeQuery', baseCtx);
        const start = trackMeta ? performance.now() : 0;
        const execQuery = () =>
          client.query(compiled.sql, queryParams, {
            mode: queryMode,
            name: compiled.name,
            shape: compiled.shape,
            space: descriptor.id,
            rlsContext: rlsActive,
            phase: 'query',
            ...(signal ? { signal } : {}),
          });
        try {
          const scope = {
            rlsActive,
            txDepth,
            statement: compiled.sql,
            dialect: 'postgres',
          } as const;
          let raw;
          if (rt.telemetry?.operation) {
            if (telemetryOpName) {
              let customError: { readonly error: unknown } | undefined;
              try {
                raw = await rt.telemetry.observe(telemetryOpName, scope, async () => {
                  try {
                    return await execQuery();
                  } catch (error) {
                    markPostgresDriverError(error);
                    const outcome = resolvePostgresBoundary(error, {
                      target: targetName,
                      space: descriptor.id,
                      rlsContext: rlsActive,
                      phase: 'query',
                      mapError: rt.mapError,
                    });
                    if (outcome.thrown !== outcome.defaultError) {
                      customError = { error: outcome.thrown };
                    }
                    throw outcome.defaultError;
                  }
                });
              } catch (error) {
                if (customError !== undefined) throw customError.error;
                throw error;
              }
            } else {
              raw = await execQuery();
            }
          } else if (operationName && rt.telemetry) {
            raw = await client.runInstrumented(operationName, scope, execQuery);
          } else {
            raw = await execQuery();
          }
          const mapped = compiled.mapResult(raw) as Awaited<ReturnType<TPrepared['execute']>>;
          if (rt.hooks && baseCtx) {
            rt.hooks.query('afterQuery', { ...baseCtx, durationMs: performance.now() - start });
          }
          return mapped;
        } catch (error) {
          if (rt.hooks && baseCtx) {
            rt.hooks.query('onError', { ...baseCtx, durationMs: performance.now() - start });
          }
          markPostgresDriverError(error);
          throw resolvePostgresError(error, {
            target: targetName,
            space: descriptor.id,
            rlsContext: rlsActive,
            phase: 'query',
            mapError: rt.mapError,
          });
        }
      };

      return {
        name: compiled.name,
        async execute(
          placeholderValues?: Record<string, unknown>,
          execOpts?: { readonly signal?: AbortSignal; readonly operationName?: string },
        ): Promise<Awaited<ReturnType<TPrepared['execute']>>> {
          assertNoActiveProbe(EFFECT_TX_PROBE_NAME, targetName);
          const queryParams = compiled.fillParams(placeholderValues);
          const existingTx = rt.scope.current();
          if (existingTx) {
            const active = rt.activeByTx.get(existingTx);
            if (!active) {
              throw new DbError('db.tx.context_mismatch', {
                target: targetName,
                space: descriptor.id,
              });
            }
            rt.scope.assertActive(existingTx, active.client.rawConnection, descriptor.id);
            return await runOnClient(
              active.client,
              queryParams,
              active.rlsActive,
              existingTx.depth,
              execOpts?.signal ?? existingTx.signal,
              execOpts?.operationName ?? active.operationName ?? rt.defaultOperation,
            );
          }
          if (descriptor.rls?.enabled) {
            return await runTargetTransaction(
              rt,
              [descriptor.id],
              (tx) => {
                const active = rt.activeByTx.get(tx);
                if (!active) {
                  throw new DbError('db.tx.context_mismatch', {
                    target: targetName,
                    space: descriptor.id,
                  });
                }
                return runOnClient(
                  active.client,
                  queryParams,
                  true,
                  tx.depth,
                  execOpts?.signal ?? tx.signal,
                  execOpts?.operationName ?? active.operationName ?? rt.defaultOperation,
                );
              },
              execOpts,
            );
          }
          if (!rt.hooks && !rt.telemetry && !execOpts?.signal && rt.pool.queryPipelined) {
            try {
              const raw = await rt.pool.queryPipelined(compiled.sql, queryParams, {
                mode: queryMode,
                name: compiled.name,
                shape: compiled.shape,
                space: descriptor.id,
                phase: 'query',
              });
              return compiled.mapResult(raw) as Awaited<ReturnType<TPrepared['execute']>>;
            } catch (error) {
              markPostgresDriverError(error);
              throw resolvePostgresError(error, {
                target: targetName,
                space: descriptor.id,
                phase: 'query',
                mapError: rt.mapError,
              });
            }
          }
          const checkoutStart = performance.now();
          const signal = execOpts?.signal;
          const client = await rt.pool.acquire(signal);
          let retire = false;
          try {
            if (!rt.connectedClients.has(client.rawConnection)) {
              if (rt.hooks) {
                await rt.hooks.observe('onConnect', { target: targetName, space: descriptor.id });
              }
              rt.connectedClients.add(client.rawConnection);
            }
            return await runOnClient(
              client,
              queryParams,
              false,
              0,
              signal,
              execOpts?.operationName ?? rt.defaultOperation,
            );
          } catch (error) {
            if (signal?.aborted || client.closed || client.inTransaction) retire = true;
            throw resolvePostgresError(error, {
              target: targetName,
              space: descriptor.id,
              phase: 'query',
              mapError: rt.mapError,
            });
          } finally {
            if (retire || signal?.aborted || client.closed || client.inTransaction) {
              await client.destroy();
            }
            rt.pool.release(client);
            rt.telemetry?.useTime(performance.now() - checkoutStart);
          }
        },
        bind(placeholderValues?: Record<string, unknown>) {
          return compiled.bind(placeholderValues) as TPrepared extends {
            bind(placeholderValues?: Record<string, unknown>): infer TBound;
          } ? TBound
            : unknown;
        },
      };
    },
  });
}
