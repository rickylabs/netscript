import type { MssqlConnectionSettings } from '@netscript/database/connection-strings/mssql';
import { DbError } from '@netscript/database/contracts';
import type { CommitResult } from '@netscript/database/driver';
import mssql from 'mssql';
import { raceWithAbort } from '../domain/abort.ts';
import {
  createMssqlErrors,
  isMssqlRefusal,
  isMssqlUnsent,
  type MssqlErrors,
} from '../domain/errors.ts';
import type { MssqlPoolPort, MssqlQueryOptions, MssqlTransactionPort } from '../ports/pool.ts';

function forceCloseAcquiredConnection(tx: mssql.Transaction): void {
  try {
    const conn = Reflect.get(tx, '_acquiredConnection') as
      | { close?: () => void; cancel?: () => void }
      | undefined;
    if (conn) {
      if (typeof conn.cancel === 'function') conn.cancel();
      if (typeof conn.close === 'function') conn.close();
    }
  } catch {
    // Best-effort teardown of poisoned TDS socket.
  }
}

/** Create a pure-TCP/TLS `mssql` (`tedious`) connection pool adapter. */
export function createMssqlPool(config: {
  readonly target: string;
  readonly settings: MssqlConnectionSettings;
  readonly max?: number;
  readonly min?: number;
  readonly requestTimeoutMs?: number;
  readonly errors?: MssqlErrors;
}): MssqlPoolPort {
  const errors = config.errors ?? createMssqlErrors(config.target);
  const requestTimeout = Math.max(1000, Math.floor(config.requestTimeoutMs ?? 30_000));
  const pool = new mssql.ConnectionPool({
    server: config.settings.server,
    port: config.settings.port,
    database: config.settings.database,
    user: config.settings.user,
    password: config.settings.password,
    requestTimeout,
    options: {
      encrypt: config.settings.options.encrypt,
      trustServerCertificate: config.settings.options.trustServerCertificate,
    },
    pool: {
      max: config.max ?? 10,
      min: config.min ?? 0,
    },
  });

  let closed = false;
  let connectPromise: Promise<mssql.ConnectionPool> | undefined;

  async function ensureConnected(signal?: AbortSignal): Promise<void> {
    if (closed) {
      throw new DbError('db.connection.unavailable', { target: config.target });
    }
    if (pool.connected) return;
    const pending = connectPromise ??
      (connectPromise = pool.connect().catch((error: unknown) => {
        connectPromise = undefined;
        throw error;
      }));
    try {
      await raceWithAbort(pending, signal, () => {});
    } catch (error) {
      throw errors.translate(error, { phase: 'acquire', signal });
    }
  }

  return {
    rawPool: pool,
    get closed() {
      return closed;
    },
    ensureConnected,
    async query<T = Record<string, unknown>>(
      sqlText: string,
      params?: Readonly<Record<string, unknown>>,
      options: MssqlQueryOptions = {},
    ): Promise<readonly T[]> {
      const { signal, space, phase = 'query' } = options;
      await ensureConnected(signal);
      const req = pool.request();
      if (params) {
        for (const [key, val] of Object.entries(params)) {
          req.input(key, val);
        }
      }
      try {
        const res = await raceWithAbort<mssql.IResult<T>>(req.query<T>(sqlText), signal, () => {
          try {
            req.cancel();
          } catch {
            // Ignore cancel errors on already-closed requests.
          }
        });
        return (res.recordset ?? []) as T[];
      } catch (error) {
        throw errors.translate(error, { phase, space, signal });
      }
    },
    async beginTransaction(options: MssqlQueryOptions = {}): Promise<MssqlTransactionPort> {
      const { signal, space } = options;
      await ensureConnected(signal);
      const tx = new mssql.Transaction(pool);
      try {
        await raceWithAbort(tx.begin(), signal, () => forceCloseAcquiredConnection(tx));
      } catch (error) {
        throw errors.translate(error, { phase: 'begin', space, signal });
      }
      return adaptMssqlTransaction(tx, config.target, errors);
    },
    async close(): Promise<void> {
      if (closed) return;
      closed = true;
      if (connectPromise || pool.connected) {
        try {
          await pool.close();
        } catch {
          // Idempotent close.
        }
      }
    },
  };
}

/** Bind the port to a transaction that has begun. */
export function adaptMssqlTransaction(
  tx: mssql.Transaction,
  target: string,
  errors: MssqlErrors,
): MssqlTransactionPort {
  let active = true;
  let retired = false;
  let activeRequest: mssql.Request | undefined;
  let chain: Promise<void> = Promise.resolve();

  function serialize<R>(work: () => Promise<R>): Promise<R> {
    const next = chain.then(work, work);
    chain = next.then(() => undefined, () => undefined);
    return next;
  }

  function retireSync(): void {
    if (retired) return;
    retired = true;
    active = false;
    try {
      activeRequest?.cancel();
    } catch {
      // Ignore cancel error during forced retire.
    }
    forceCloseAcquiredConnection(tx);
    // Release tarn resource reference without returning a live open transaction.
    void tx.rollback().catch(() => {});
  }

  // Serialized request facade preventing concurrent `EREQINPROG` inside `Promise.all`
  // on a single TDS transaction connection.
  const serializedHandle: Pick<mssql.Transaction, 'request'> = {
    request(): mssql.Request {
      const rawReq = tx.request();
      return new Proxy(rawReq, {
        get(targetObj, prop, receiver) {
          if (prop === 'query' || prop === 'batch') {
            return (...args: readonly unknown[]) =>
              serialize(async () => {
                if (!active || retired) throw ended();
                activeRequest = targetObj;
                try {
                  return await (
                    Reflect.get(targetObj, prop) as (
                      ...a: readonly unknown[]
                    ) => Promise<unknown>
                  ).apply(targetObj, [...args]);
                } finally {
                  if (activeRequest === targetObj) activeRequest = undefined;
                }
              });
          }
          const value = Reflect.get(targetObj, prop, receiver);
          return typeof value === 'function' ? value.bind(targetObj) : value;
        },
      });
    },
  };

  function ended(): DbError {
    return new DbError('db.tx.context_mismatch', { target });
  }

  return {
    rawHandle: serializedHandle,
    get active() {
      return active && !retired;
    },
    async batch<T = Record<string, unknown>>(
      sqlText: string,
      options: MssqlQueryOptions = {},
    ): Promise<readonly T[]> {
      const { signal, space, phase = 'query' } = options;
      return await serialize(async () => {
        if (!active || retired) throw ended();
        const req = tx.request();
        activeRequest = req;
        try {
          const res = await raceWithAbort<mssql.IResult<T>>(
            req.batch<T>(sqlText),
            signal,
            retireSync,
          );
          return (res.recordset ?? []) as T[];
        } catch (error) {
          throw errors.translate(error, { phase, space, signal });
        } finally {
          if (activeRequest === req) activeRequest = undefined;
        }
      });
    },
    async commit(site: Omit<MssqlQueryOptions, 'phase'> = {}): Promise<CommitResult> {
      const { signal } = site;
      return await serialize(async () => {
        if (!active || retired || signal?.aborted) {
          const reason = signal?.aborted ? signal.reason : ended();
          return errors.commitFailed('not_sent', reason, site);
        }
        try {
          await raceWithAbort(tx.commit(), signal, retireSync);
          active = false;
          return { outcome: 'committed' } as const;
        } catch (error) {
          if (isMssqlUnsent(error)) return errors.commitFailed('not_sent', error, site);
          retireSync();
          const outcome = isMssqlRefusal(error) ? 'refused' : 'unknown';
          return errors.commitFailed(outcome, error, site);
        }
      });
    },
    async rollback(): Promise<boolean> {
      return await serialize(async () => {
        if (!active || retired) return false;
        try {
          await tx.rollback();
          active = false;
          return true;
        } catch {
          retireSync();
          return false;
        }
      });
    },
    retire(): Promise<void> {
      retireSync();
      return Promise.resolve();
    },
  };
}
