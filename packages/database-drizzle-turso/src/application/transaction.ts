import { DbError } from '@netscript/database/contracts';
import { callbackError, settleTransaction } from '@netscript/database/driver';
import type { DbTransactionHandle } from '@netscript/database/ports';
import type { DbTransactionScope } from '@netscript/database/runtime';
import type { DbSpaceDescriptor } from '@netscript/database-drizzle';
import type { DbHooks } from '@netscript/database-drizzle/hooks';
import type { DbInstrumentation } from '@netscript/database-drizzle/telemetry';
import {
  assertNotWasmDriver,
  normalizeTursoLocalPath,
  normalizeTursoRemoteUrl,
  resolveOptionalToken,
  resolveRequiredString,
} from '../domain/capabilities.ts';
import type { TursoErrors } from '../domain/errors.ts';
import type { TursoConnectionPort } from '../ports/connection.ts';
import type { TursoDatabaseHandle, TursoRuntimeAdapters, TursoTargetConfig } from './types.ts';

export function resolveTursoConnectArgs(
  name: string,
  targetCfg: TursoTargetConfig,
): Parameters<TursoRuntimeAdapters['openConnection']>[0] {
  const cfg = targetCfg.options;
  const rawConn = resolveRequiredString(cfg.connection, name);
  assertNotWasmDriver(cfg.driver, rawConn, name);
  if (targetCfg.mode === 'External') {
    return {
      target: name,
      mode: targetCfg.mode,
      location: normalizeTursoRemoteUrl(rawConn, name),
      authToken: resolveOptionalToken(cfg.authToken),
    };
  }
  const location = normalizeTursoLocalPath(rawConn, name);
  if (targetCfg.mode === 'Sync') {
    if (location === ':memory:') throw new DbError('db.capability.unsupported', { target: name });
    return {
      target: name,
      mode: targetCfg.mode,
      location,
      remoteUrl: normalizeTursoRemoteUrl(resolveRequiredString(cfg.sync!.remoteUrl, name), name),
      authToken: resolveOptionalToken(cfg.sync!.authToken ?? cfg.authToken),
      pullOnConnect: cfg.sync?.pullOnConnect,
    };
  }
  return {
    target: name,
    mode: targetCfg.mode,
    location,
    busyTimeoutMs: cfg.busyTimeoutMs,
    multiprocessWal: cfg.multiprocessWal,
  };
}

export interface ActiveTursoTarget {
  readonly target: string;
  readonly connection: TursoConnectionPort;
  readonly scope: DbTransactionScope;
  readonly hooks?: DbHooks;
  readonly telemetry?: DbInstrumentation;
  readonly defaultOperation?: string;
  readonly errors: TursoErrors;
  readonly spacesById: Map<string, DbSpaceDescriptor>;
  connectedObserved: boolean;
  readonly activeByTx: WeakMap<
    DbTransactionHandle,
    {
      readonly exclusive: TursoConnectionPort;
      readonly operationName?: string;
    }
  >;
}

const ABORTED_ROLLBACK_WAIT_MS = 1_000;

export const RUNTIME_SYMBOL: unique symbol = Symbol('netscript.turso.runtime');

function getRuntimeCarrier<TDriverDb>(
  db: TursoDatabaseHandle<Record<string, DbSpaceDescriptor>, TDriverDb>,
): {
  readonly targets: Map<string, ActiveTursoTarget>;
  readonly spaceTarget: Map<string, string>;
  readonly adapters: TursoRuntimeAdapters<TDriverDb>;
} {
  const carrier = Reflect.get(db, RUNTIME_SYMBOL) as {
    readonly targets: Map<string, ActiveTursoTarget>;
    readonly spaceTarget: Map<string, string>;
    readonly adapters: TursoRuntimeAdapters<TDriverDb>;
  } | undefined;
  if (!carrier) throw new DbError('db.tx.context_mismatch');
  return carrier;
}

/** Unwrap a lifetime-fenced Drizzle Turso handle inside an active transaction. */
export function unwrapTursoDrizzle<TDriverDb = unknown>(
  db: TursoDatabaseHandle<Record<string, DbSpaceDescriptor>, TDriverDb>,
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
  rt.scope.assertActive(tx, active.exclusive.rawConnection, space.id);

  return carrier.adapters.createGuardedDb(active.exclusive, {
    target: targetName,
    space: space.id,
    txDepth: tx.depth,
    signal: tx.signal,
    hooks: rt.hooks,
    telemetry: rt.telemetry,
    operationName: options?.operationName ?? active.operationName ?? rt.defaultOperation,
    errors: rt.errors,
    assertActive: () => rt.scope.assertActive(tx, active.exclusive.rawConnection, space.id),
    runNested: <T>(nestedWork: (txDb: TDriverDb) => Promise<T>): Promise<T> =>
      runTursoTransaction(
        rt,
        [space.id],
        (nestedTx) =>
          nestedWork(
            unwrapTursoDrizzle<TDriverDb>(db, space, nestedTx, {
              operationName: options?.operationName,
            }),
          ),
        { signal: tx.signal, operationName: options?.operationName },
      ),
  });
}

/** Execute an explicit or nested savepoint transaction on one serialized Turso connection. */
export async function runTursoTransaction<T>(
  rt: ActiveTursoTarget,
  spaceIds: readonly string[],
  work: (tx: DbTransactionHandle) => Promise<T>,
  options: { readonly signal?: AbortSignal; readonly operationName?: string } = {},
): Promise<T> {
  if (!spaceIds.length) {
    throw new DbError('db.tx.context_mismatch', { target: rt.target });
  }
  for (const id of spaceIds) {
    if (!rt.spacesById.has(id)) {
      throw new DbError('db.tx.context_mismatch', { target: rt.target, space: id });
    }
  }

  const { signal, operationName } = options;
  const space = spaceIds[0]!;
  const location = { target: rt.target, space };

  const existing = rt.scope.current();
  if (existing) {
    const parent = rt.activeByTx.get(existing);
    if (!parent) throw new DbError('db.tx.context_mismatch', { target: rt.target });
    const { exclusive } = parent;
    const savepoint = `ns_sp_${existing.depth + 1}`;
    return await rt.scope.run(exclusive.rawConnection, spaceIds, async (tx) => {
      rt.activeByTx.set(tx, { exclusive, operationName: operationName ?? parent.operationName });
      const begin = { signal: tx.signal, phase: 'begin', space } as const;
      await exclusive.exec(`SAVEPOINT ${savepoint}`, begin);
      try {
        const value = await work(tx);
        await exclusive.exec(`RELEASE SAVEPOINT ${savepoint}`, { signal: tx.signal, space });
        return value;
      } catch (error) {
        try {
          await exclusive.exec(`ROLLBACK TO SAVEPOINT ${savepoint}`);
          await exclusive.exec(`RELEASE SAVEPOINT ${savepoint}`);
        } catch {
          // Preserve the originating failure.
        }
        throw callbackError(error);
      }
    }, signal);
  }

  const checkoutStart = performance.now();
  return await rt.connection.withExclusive(async (exclusive) => {
    try {
      return await settleTransaction<T>({
        signal,
        async run(done) {
          if (!rt.connectedObserved) {
            await rt.hooks?.observe('onConnect', location);
            rt.connectedObserved = true;
          }
          return await rt.scope.run(exclusive.rawConnection, spaceIds, async (tx) => {
            rt.activeByTx.set(tx, { exclusive, operationName });
            // An aborted BEGIN can still reach the server, and then there is something to undo.
            exclusive.inTransaction = true;
            await exclusive.exec(
              exclusive.mode === 'External' ? 'BEGIN' : 'BEGIN IMMEDIATE',
              { signal: tx.signal, phase: 'begin', space },
            );
            return done(await work(tx));
          }, signal);
        },
        commit: () => exclusive.commit({ signal, space }),
        async rollback() {
          if (!exclusive.inTransaction) return false;
          try {
            // The caller has given up. Do not keep it waiting for a server that is gone.
            const wait = signal?.aborted
              ? AbortSignal.timeout(ABORTED_ROLLBACK_WAIT_MS)
              : undefined;
            await exclusive.exec('ROLLBACK', { signal: wait });
            return true;
          } catch {
            return false;
          } finally {
            exclusive.inTransaction = false;
          }
        },
        observe: (phase) => Promise.resolve(rt.hooks?.observe(phase, location)),
      });
    } finally {
      rt.telemetry?.useTime(performance.now() - checkoutStart);
    }
  }, { signal, space });
}
