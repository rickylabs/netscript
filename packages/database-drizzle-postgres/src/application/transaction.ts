import { type DbDriverErrorMapper, DbError } from '@netscript/database/contracts';
import type { DbTransactionHandle } from '@netscript/database/ports';
import { currentDbExecutionContext, type DbTransactionScope } from '@netscript/database/runtime';
import type { DbSpaceDescriptor } from '@netscript/database-drizzle';
import type { DbHooks } from '@netscript/database-drizzle/hooks';
import type { DbInstrumentation } from '@netscript/database-drizzle/telemetry';
import {
  resolvePostgresCallbackError,
  resolvePostgresError,
} from '../domain/error-boundary.ts';
import { quoteIdent, requireNonEmptyToken } from '../domain/identifiers.ts';
import { TENANT_SETTING_KEY } from '../domain/principals.ts';
import { assertNoActiveProbe, EFFECT_TX_PROBE_NAME } from '../domain/probes.ts';
import type { PostgresClientPort, PostgresPoolPort } from '../ports/pool.ts';
import type { PostgresDatabaseHandle, PostgresRuntimeAdapters } from './types.ts';

export interface ActiveTargetRuntime {
  readonly target: string;
  readonly pool: PostgresPoolPort;
  readonly scope: DbTransactionScope;
  readonly hooks?: DbHooks;
  readonly telemetry?: DbInstrumentation;
  readonly defaultOperation?: string;
  readonly tenantRole: string;
  readonly mapError?: DbDriverErrorMapper;
  readonly spacesById: Map<string, DbSpaceDescriptor>;
  readonly connectedClients: WeakSet<object>;
  readonly activeByTx: WeakMap<
    DbTransactionHandle,
    {
      readonly client: PostgresClientPort;
      readonly rlsActive: boolean;
      readonly operationName?: string;
    }
  >;
}

export const RUNTIME_SYMBOL: unique symbol = Symbol('netscript.postgres.runtime');

function getRuntimeCarrier<TDriverDb>(
  db: PostgresDatabaseHandle<Record<string, DbSpaceDescriptor>, TDriverDb>,
): {
  readonly targets: Map<string, ActiveTargetRuntime>;
  readonly spaceTarget: Map<string, string>;
  readonly adapters: PostgresRuntimeAdapters<TDriverDb>;
} {
  const carrier = Reflect.get(db, RUNTIME_SYMBOL) as {
    readonly targets: Map<string, ActiveTargetRuntime>;
    readonly spaceTarget: Map<string, string>;
    readonly adapters: PostgresRuntimeAdapters<TDriverDb>;
  } | undefined;
  if (!carrier) throw new DbError('db.tx.context_mismatch');
  return carrier;
}

/**
 * Unwrap a lifetime-fenced Drizzle `PostgresDatabase` for one space from an active
 * `DbTransactionHandle`. Refuses expired, aborted, cross-target or unauthorized handles.
 */
export function unwrapPostgresDrizzle<TDriverDb = unknown>(
  db: PostgresDatabaseHandle<Record<string, DbSpaceDescriptor>, TDriverDb>,
  space: DbSpaceDescriptor,
  tx: DbTransactionHandle,
  options?: { readonly operationName?: string },
): TDriverDb {
  const carrier = getRuntimeCarrier(db);
  const targetName = carrier.spaceTarget.get(space.id);
  if (!targetName || tx.target !== targetName) {
    throw new DbError('db.tx.context_mismatch', { target: tx.target, space: space.id });
  }
  const rt = carrier.targets.get(targetName);
  if (!rt) throw new DbError('db.tx.context_mismatch', { target: targetName, space: space.id });
  const active = rt.activeByTx.get(tx);
  if (!active) throw new DbError('db.tx.context_mismatch', { target: targetName, space: space.id });
  rt.scope.assertActive(tx, active.client.rawConnection, space.id);

  return carrier.adapters.createGuardedDb(active.client, {
    target: targetName,
    space: space.id,
    rlsActive: active.rlsActive,
    txDepth: tx.depth,
    inTransaction: true,
    signal: tx.signal,
    hooks: rt.hooks,
    telemetry: rt.telemetry,
    operationName: options?.operationName ?? active.operationName ?? rt.defaultOperation,
    mapError: rt.mapError,
    assertActive: () => rt.scope.assertActive(tx, active.client.rawConnection, space.id),
    runNested: <T>(nestedWork: () => Promise<T>): Promise<T> =>
      runTargetTransaction(rt, [space.id], () => nestedWork(), { signal: tx.signal }),
  });
}

/**
 * Execute a PostgreSQL transaction (`BEGIN` .. `COMMIT` / `ROLLBACK`) directly on an
 * already-acquired `PostgresClientPort` (without acquiring a second pool connection).
 * Used both by `runTargetTransaction` and by `d.transaction(...)` inside `space.execute(...)`.
 */
export async function runTransactionOnClient<T>(
  rt: ActiveTargetRuntime,
  client: PostgresClientPort,
  spaceIds: readonly string[],
  work: (tx: DbTransactionHandle) => Promise<T>,
  options: {
    readonly signal?: AbortSignal;
    readonly operationName?: string;
    readonly onRetire?: () => void;
  } = {},
): Promise<{ readonly value: T; readonly retire: boolean }> {
  assertNoActiveProbe(EFFECT_TX_PROBE_NAME, rt.target);

  if (!spaceIds.length) {
    throw new DbError('db.tx.context_mismatch', { target: rt.target });
  }
  const requiresRls = spaceIds.some((id) => {
    const desc = rt.spacesById.get(id);
    if (!desc) throw new DbError('db.tx.context_mismatch', { target: rt.target, space: id });
    return desc.rls?.enabled === true;
  });

  let tenantId: string | undefined;
  if (requiresRls) {
    const ctx = currentDbExecutionContext();
    tenantId = requireNonEmptyToken(ctx?.tenantId, 'db.rls.denied', rt.target);
  }

  let retire = false;
  const markRetire = () => {
    retire = true;
    options.onRetire?.();
  };
  let committed = false;
  let rolledBack = false;

  try {
    if (!rt.connectedClients.has(client.rawConnection)) {
      if (rt.hooks) {
        await rt.hooks.observe('onConnect', { target: rt.target, space: spaceIds[0]! });
      }
      rt.connectedClients.add(client.rawConnection);
    }

    const result = await rt.scope.run(
      client.rawConnection,
      spaceIds,
      async (tx) => {
        rt.activeByTx.set(tx, {
          client,
          rlsActive: requiresRls,
          operationName: options.operationName,
        });
        try {
          await client.query('BEGIN', [], {
            signal: tx.signal,
            phase: 'begin',
            space: spaceIds[0],
            rlsContext: requiresRls,
          });
          if (requiresRls && tenantId) {
            await client.query(`SET LOCAL ROLE ${quoteIdent(rt.tenantRole, 'tenantRole')}`, [], {
              signal: tx.signal,
              phase: 'begin',
              space: spaceIds[0],
              rlsContext: requiresRls,
            });
            await client.query(
              'SELECT pg_catalog.set_config($1, $2, true)',
              [TENANT_SETTING_KEY, tenantId],
              {
                signal: tx.signal,
                phase: 'begin',
                space: spaceIds[0],
                rlsContext: requiresRls,
              },
            );
          }
        } catch (error) {
          markRetire();
          throw resolvePostgresError(error, {
            target: rt.target,
            space: spaceIds[0],
            phase: 'begin',
            rlsContext: requiresRls,
            mapError: rt.mapError,
          });
        }

        let value: T;
        try {
          value = await work(tx);
        } catch (error) {
          if (tx.signal.aborted || options.signal?.aborted || client.closed) {
            markRetire();
          } else {
            try {
              await client.query('ROLLBACK', [], {
                phase: 'rollback',
                space: spaceIds[0],
                rlsContext: requiresRls,
                skipErrorMapper: true,
              });
              rolledBack = true;
            } catch {
              markRetire();
            }
          }
          throw resolvePostgresCallbackError(error, {
            target: rt.target,
            space: spaceIds[0],
            rlsContext: requiresRls,
            mapError: rt.mapError,
          });
        }

        // Distinguish pre-COMMIT failures (nothing was sent to the server) from unknown commit outcome.
        if (client.closed) {
          markRetire();
          throw resolvePostgresError(new Error('Connection closed before commit'), {
            target: rt.target,
            space: spaceIds[0],
            phase: 'commit',
            commitPhase: false,
            rlsContext: requiresRls,
            forcedCode: 'db.connection.unavailable',
            mapError: rt.mapError,
          });
        }

        if (tx.signal.aborted || options.signal?.aborted) {
          markRetire();
          throw resolvePostgresError(
            new DOMException('Transaction aborted before commit', 'AbortError'),
            {
              target: rt.target,
              space: spaceIds[0],
              phase: 'commit',
              commitPhase: false,
              rlsContext: requiresRls,
              forcedCode: 'db.connection.timeout',
              mapError: rt.mapError,
            },
          );
        }

        try {
          await client.query('COMMIT', [], {
            signal: tx.signal,
            phase: 'commit',
            commitPhase: true,
            space: spaceIds[0],
            rlsContext: requiresRls,
          });
          committed = true;
        } catch (error) {
          markRetire();
          throw resolvePostgresError(error, {
            target: rt.target,
            space: spaceIds[0],
            phase: 'commit',
            commitPhase: true,
            rlsContext: requiresRls,
            mapError: rt.mapError,
          });
        }

        return value;
      },
      options.signal,
    );

    if (committed && rt.hooks) {
      await rt.hooks.observe('afterCommit', { target: rt.target, space: spaceIds[0]! });
    }
    return { value: result, retire };
  } catch (error) {
    if (!committed && !rolledBack && client.inTransaction && !retire) {
      try {
        await client.query('ROLLBACK', [], {
          phase: 'rollback',
          space: spaceIds[0],
          rlsContext: requiresRls,
          skipErrorMapper: true,
        });
        rolledBack = true;
      } catch {
        markRetire();
      }
    }
    if (rolledBack && rt.hooks) {
      await rt.hooks.observe('afterRollback', { target: rt.target, space: spaceIds[0]! });
    }
    throw error;
  }
}

/**
 * Execute an explicit or nested savepoint transaction on one checked-out connection
 * with fail-closed RLS binding, hook observation, and physical retirement on fault/abort.
 */
export async function runTargetTransaction<T>(
  rt: ActiveTargetRuntime,
  spaceIds: readonly string[],
  work: (tx: DbTransactionHandle) => Promise<T>,
  options: { readonly signal?: AbortSignal; readonly operationName?: string } = {},
): Promise<T> {
  assertNoActiveProbe(EFFECT_TX_PROBE_NAME, rt.target);

  if (!spaceIds.length) {
    throw new DbError('db.tx.context_mismatch', { target: rt.target });
  }
  const requiresRls = spaceIds.some((id) => {
    const desc = rt.spacesById.get(id);
    if (!desc) throw new DbError('db.tx.context_mismatch', { target: rt.target, space: id });
    return desc.rls?.enabled === true;
  });

  let tenantId: string | undefined;
  if (requiresRls) {
    const ctx = currentDbExecutionContext();
    tenantId = requireNonEmptyToken(ctx?.tenantId, 'db.rls.denied', rt.target);
  }

  const existing = rt.scope.current();
  if (existing) {
    const parentActive = rt.activeByTx.get(existing);
    if (!parentActive) throw new DbError('db.tx.context_mismatch', { target: rt.target });
    const spName = `ns_sp_${existing.depth + 1}`;
    return await rt.scope.run(
      parentActive.client.rawConnection,
      spaceIds,
      async (nestedTx) => {
        const nestedRls = parentActive.rlsActive || requiresRls;
        rt.activeByTx.set(nestedTx, {
          client: parentActive.client,
          rlsActive: nestedRls,
          operationName: options.operationName ?? parentActive.operationName,
        });
        let savepointCreated = false;
        try {
          await parentActive.client.query(`SAVEPOINT ${spName}`, [], {
            signal: nestedTx.signal,
            phase: 'begin',
            space: spaceIds[0],
            rlsContext: nestedRls,
          });
          savepointCreated = true;
          if (requiresRls && !parentActive.rlsActive && tenantId) {
            await parentActive.client.query(
              `SET LOCAL ROLE ${quoteIdent(rt.tenantRole, 'tenantRole')}`,
              [],
              {
                signal: nestedTx.signal,
                phase: 'begin',
                space: spaceIds[0],
                rlsContext: nestedRls,
              },
            );
            await parentActive.client.query(
              'SELECT pg_catalog.set_config($1, $2, true)',
              [TENANT_SETTING_KEY, tenantId],
              {
                signal: nestedTx.signal,
                phase: 'begin',
                space: spaceIds[0],
                rlsContext: nestedRls,
              },
            );
          }
        } catch (error) {
          if (savepointCreated) {
            try {
              await parentActive.client.query(`ROLLBACK TO SAVEPOINT ${spName}`, [], {
                phase: 'rollback',
                space: spaceIds[0],
                rlsContext: nestedRls,
                skipErrorMapper: true,
              });
            } catch {
              await parentActive.client.destroy();
            }
          }
          throw resolvePostgresError(error, {
            target: rt.target,
            space: spaceIds[0],
            phase: 'begin',
            rlsContext: nestedRls,
            mapError: rt.mapError,
          });
        }

        let result: T;
        try {
          result = await work(nestedTx);
        } catch (error) {
          try {
            await parentActive.client.query(`ROLLBACK TO SAVEPOINT ${spName}`, [], {
              phase: 'rollback',
              space: spaceIds[0],
              rlsContext: nestedRls,
              skipErrorMapper: true,
            });
          } catch {
            await parentActive.client.destroy();
          }
          throw resolvePostgresCallbackError(error, {
            target: rt.target,
            space: spaceIds[0],
            rlsContext: nestedRls,
            mapError: rt.mapError,
          });
        }

        try {
          await parentActive.client.query(`RELEASE SAVEPOINT ${spName}`, [], {
            signal: nestedTx.signal,
            phase: 'query',
            space: spaceIds[0],
            rlsContext: nestedRls,
          });
        } catch (error) {
          try {
            await parentActive.client.query(`ROLLBACK TO SAVEPOINT ${spName}`, [], {
              phase: 'rollback',
              space: spaceIds[0],
              rlsContext: nestedRls,
              skipErrorMapper: true,
            });
          } catch {
            await parentActive.client.destroy();
          }
          throw resolvePostgresError(error, {
            target: rt.target,
            space: spaceIds[0],
            phase: 'query',
            rlsContext: nestedRls,
            mapError: rt.mapError,
          });
        }
        return result;
      },
      options.signal,
    );
  }

  const checkoutStart = performance.now();
  const client = await rt.pool.acquire(options.signal);
  let retire = false;
  try {
    const outcome = await runTransactionOnClient(rt, client, spaceIds, work, {
      ...options,
      onRetire: () => {
        retire = true;
      },
    });
    retire = retire || outcome.retire;
    return outcome.value;
  } catch (error) {
    if (options.signal?.aborted || client.closed || client.inTransaction) {
      retire = true;
    }
    throw error;
  } finally {
    if (retire || options.signal?.aborted || client.closed || client.inTransaction) {
      await client.destroy();
    }
    rt.pool.release(client);
    rt.telemetry?.useTime(performance.now() - checkoutStart);
  }
}
