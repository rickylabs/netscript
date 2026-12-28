import { DbError } from '@netscript/database/contracts';
import { callbackError, settleTransaction } from '@netscript/database/driver';
import type { DbTransactionHandle } from '@netscript/database/ports';
import { currentDbExecutionContext, type DbTransactionScope } from '@netscript/database/runtime';
import type { DbSpaceDescriptor } from '@netscript/database-drizzle';
import type { DbHooks } from '@netscript/database-drizzle/hooks';
import type { DbInstrumentation } from '@netscript/database-drizzle/telemetry';
import type { PostgresErrors } from '../domain/errors.ts';
import { quoteIdent, requireNonEmptyToken } from '../domain/identifiers.ts';
import { TENANT_SETTING_KEY } from '../domain/principals.ts';
import { assertNoActiveProbe, EFFECT_TX_PROBE_NAME } from '../domain/probes.ts';
import type { PostgresClientPort, PostgresPoolPort, PostgresQueryOptions } from '../ports/pool.ts';
import type { PostgresDatabaseHandle, PostgresRuntimeAdapters } from './types.ts';

export interface ActiveTargetRuntime {
  readonly target: string;
  readonly pool: PostgresPoolPort;
  readonly scope: DbTransactionScope;
  readonly hooks?: DbHooks;
  readonly telemetry?: DbInstrumentation;
  readonly defaultOperation?: string;
  readonly tenantRole: string;
  readonly errors: PostgresErrors;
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
    errors: rt.errors,
    assertActive: () => rt.scope.assertActive(tx, active.client.rawConnection, space.id),
    runNested: <T>(nestedWork: () => Promise<T>): Promise<T> =>
      runTargetTransaction(rt, [space.id], () => nestedWork(), { signal: tx.signal }),
  });
}

/** Connections with an open transaction. The frame of the callback ends before `COMMIT` does. */
const busy = new WeakSet<object>();

/** Check the spaces of a transaction and read the tenant that row-level security needs. */
function resolveTenant(
  rt: ActiveTargetRuntime,
  spaceIds: readonly string[],
): { readonly requiresRls: boolean; readonly tenantId?: string } {
  if (!spaceIds.length) {
    throw new DbError('db.tx.context_mismatch', { target: rt.target });
  }
  const requiresRls = spaceIds.some((id) => {
    const desc = rt.spacesById.get(id);
    if (!desc) throw new DbError('db.tx.context_mismatch', { target: rt.target, space: id });
    return desc.rls?.enabled === true;
  });
  if (!requiresRls) return { requiresRls };
  const ctx = currentDbExecutionContext();
  return { requiresRls, tenantId: requireNonEmptyToken(ctx?.tenantId, 'db.rls.denied', rt.target) };
}

async function bindTenant(
  rt: ActiveTargetRuntime,
  client: PostgresClientPort,
  tenantId: string,
  options: PostgresQueryOptions,
): Promise<void> {
  await client.query(`SET LOCAL ROLE ${quoteIdent(rt.tenantRole, 'tenantRole')}`, [], options);
  await client.query(
    'SELECT pg_catalog.set_config($1, $2, true)',
    [TENANT_SETTING_KEY, tenantId],
    options,
  );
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
    /** The connection must not serve another caller. */
    readonly onRetire: () => void;
  },
): Promise<T> {
  assertNoActiveProbe(EFFECT_TX_PROBE_NAME, rt.target);
  const { requiresRls, tenantId } = resolveTenant(rt, spaceIds);
  const { rawConnection } = client;
  if (busy.has(rawConnection)) throw new DbError('db.tx.context_mismatch', { target: rt.target });
  const { signal, operationName, onRetire } = options;
  const space = spaceIds[0]!;
  const location = { target: rt.target, space };
  const names = { space, rlsContext: requiresRls };
  let open = false;

  busy.add(rawConnection);
  try {
    return await settleTransaction<T>({
      signal,
      async run(done) {
        if (!rt.connectedClients.has(rawConnection)) {
          await rt.hooks?.observe('onConnect', location);
          rt.connectedClients.add(rawConnection);
        }
        return await rt.scope.run(rawConnection, spaceIds, async (tx) => {
          rt.activeByTx.set(tx, { client, rlsActive: requiresRls, operationName });
          const begin = { ...names, signal: tx.signal, phase: 'begin' } as const;
          await client.query('BEGIN', [], begin);
          if (tenantId) await bindTenant(rt, client, tenantId, begin);
          open = true;
          return done(await work(tx));
        }, signal);
      },
      commit: () => client.commit({ ...names, signal }),
      rollback: async () => open && await client.rollback({ signal }),
      retire: onRetire,
      observe: (phase) => Promise.resolve(rt.hooks?.observe(phase, location)),
    });
  } finally {
    busy.delete(rawConnection);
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
  const { requiresRls, tenantId } = resolveTenant(rt, spaceIds);
  const { signal, operationName } = options;

  const existing = rt.scope.current();
  if (existing) {
    const parent = rt.activeByTx.get(existing);
    if (!parent) throw new DbError('db.tx.context_mismatch', { target: rt.target });
    const { client } = parent;
    const savepoint = `ns_sp_${existing.depth + 1}`;
    const rlsActive = parent.rlsActive || requiresRls;
    const names = { space: spaceIds[0], rlsContext: rlsActive };
    return await rt.scope.run(client.rawConnection, spaceIds, async (tx) => {
      rt.activeByTx.set(tx, {
        client,
        rlsActive,
        operationName: operationName ?? parent.operationName,
      });
      const begin = { ...names, signal: tx.signal, phase: 'begin' } as const;
      await client.query(`SAVEPOINT ${savepoint}`, [], begin);
      try {
        if (tenantId && !parent.rlsActive) await bindTenant(rt, client, tenantId, begin);
        const value = await work(tx);
        await client.query(`RELEASE SAVEPOINT ${savepoint}`, [], { ...names, signal: tx.signal });
        return value;
      } catch (error) {
        // Without a confirmed rollback, the outer transaction could commit half of this one.
        const undone = await client.rollback({ signal: existing.signal, savepoint });
        if (!undone) await client.destroy();
        throw callbackError(error);
      }
    }, signal);
  }

  const checkoutStart = performance.now();
  const client = await rt.pool.acquire(signal);
  let retire = false;
  try {
    return await runTransactionOnClient(rt, client, spaceIds, work, {
      signal,
      operationName,
      onRetire: () => {
        retire = true;
      },
    });
  } finally {
    if (retire || client.closed || client.inTransaction) await client.destroy();
    rt.pool.release(client);
    rt.telemetry?.useTime(performance.now() - checkoutStart);
  }
}
