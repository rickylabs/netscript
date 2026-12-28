import type { MssqlConnectionSettings } from '@netscript/database/connection-strings/mssql';
import { DbError } from '@netscript/database/contracts';
import mssql from 'mssql';
import { mapMssqlError, markMssqlDriverError } from '../domain/errors.ts';
import type { MssqlPoolPort, MssqlTransactionPort } from '../ports/pool.ts';

function raceWithSignal<T>(
  work: Promise<T>,
  signal: AbortSignal | undefined,
  target: string,
  onAbort?: () => void,
): Promise<T> {
  if (!signal) return work;
  if (signal.aborted) {
    try {
      onAbort?.();
    } catch {
      // Best-effort abort cleanup.
    }
    work.catch(() => {});
    return Promise.reject(new DbError('db.connection.timeout', { target }));
  }
  return new Promise<T>((resolve, reject) => {
    let settled = false;
    const handleAbort = () => {
      if (settled) return;
      settled = true;
      try {
        onAbort?.();
      } catch {
        // Best-effort abort cleanup.
      }
      reject(new DbError('db.connection.timeout', { target }));
    };
    signal.addEventListener('abort', handleAbort, { once: true });
    work.then(
      (val) => {
        if (settled) return;
        settled = true;
        signal.removeEventListener('abort', handleAbort);
        resolve(val);
      },
      (err) => {
        if (settled) return;
        settled = true;
        signal.removeEventListener('abort', handleAbort);
        reject(err);
      },
    );
  });
}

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
}): MssqlPoolPort {
  const requestTimeout = Math.max(1000, Math.floor(config.requestTimeoutMs ?? 30_000));
  let lastLoginErrorNumber: number | undefined;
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
    // tedious strips token.number when wrapping Login7 server errors in ConnectionError('ELOGIN').
    // Preserve the server error number (e.g. 18456 sign-in failure vs 40613/983 transient) here.
    beforeConnect(conn: unknown) {
      if (typeof conn !== 'object' || conn === null) return;
      const on = Reflect.get(conn, 'on');
      if (typeof on !== 'function') return;
      (on as (event: string, listener: (arg: unknown) => void) => void).call(
        conn,
        'errorMessage',
        (token: unknown) => {
          if (typeof token !== 'object' || token === null) return;
          const num = Reflect.get(token, 'number');
          if (typeof num !== 'number') return;
          lastLoginErrorNumber = num;
          queueMicrotask(() => {
            const loginErr = Reflect.get(conn, 'loginError');
            if (
              typeof loginErr === 'object' && loginErr !== null &&
              Reflect.get(loginErr, 'number') === undefined
            ) {
              try {
                Reflect.set(loginErr, 'number', num);
              } catch {
                // Ignore non-extensible error instances; pool.connect catch carries lastLoginErrorNumber.
              }
            }
          });
        },
      );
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
      (lastLoginErrorNumber = undefined,
        connectPromise = pool.connect().then(
          (connected: mssql.ConnectionPool) => {
            lastLoginErrorNumber = undefined;
            return connected;
          },
          (error: unknown) => {
            connectPromise = undefined;
            const loginNum = lastLoginErrorNumber;
            lastLoginErrorNumber = undefined;
            const enriched = loginNum !== undefined &&
                typeof error === 'object' && error !== null &&
                Reflect.get(error, 'code') === 'ELOGIN' &&
                Reflect.get(error, 'number') === undefined
              ? Object.assign(new Error('MSSQL login error', { cause: error }), {
                code: 'ELOGIN',
                number: loginNum,
              })
              : error;
            throw mapMssqlError(enriched, { target: config.target });
          },
        ));
    await raceWithSignal(pending, signal, config.target);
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
      signal?: AbortSignal,
    ): Promise<readonly T[]> {
      await ensureConnected(signal);
      const req = pool.request();
      if (params) {
        for (const [key, val] of Object.entries(params)) {
          req.input(key, val);
        }
      }
      try {
        const res = await raceWithSignal<mssql.IResult<T>>(
          req.query<T>(sqlText),
          signal,
          config.target,
          () => {
            try {
              req.cancel();
            } catch {
              // Ignore cancel errors on already-closed requests.
            }
          },
        );
        return (res.recordset ?? []) as T[];
      } catch (error) {
        markMssqlDriverError(error);
        throw mapMssqlError(error, { target: config.target });
      }
    },
    async beginTransaction(signal?: AbortSignal): Promise<MssqlTransactionPort> {
      await ensureConnected(signal);
      const tx = new mssql.Transaction(pool);
      try {
        await raceWithSignal(tx.begin(), signal, config.target, () => {
          forceCloseAcquiredConnection(tx);
        });
      } catch (error) {
        markMssqlDriverError(error);
        throw mapMssqlError(error, { target: config.target });
      }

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
                    if (!active || retired) {
                      throw new DbError('db.tx.context_mismatch', { target: config.target });
                    }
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

      return {
        rawHandle: serializedHandle,
        get active() {
          return active && !retired;
        },
        async batch<T = Record<string, unknown>>(
          sqlText: string,
          opSignal?: AbortSignal,
        ): Promise<readonly T[]> {
          return await serialize(async () => {
            if (!active || retired) {
              throw new DbError('db.tx.context_mismatch', { target: config.target });
            }
            const req = tx.request();
            activeRequest = req;
            try {
              const res = await raceWithSignal<mssql.IResult<T>>(
                req.batch<T>(sqlText),
                opSignal,
                config.target,
                () => retireSync(),
              );
              return (res.recordset ?? []) as T[];
            } catch (error) {
              throw mapMssqlError(error, { target: config.target });
            } finally {
              if (activeRequest === req) activeRequest = undefined;
            }
          });
        },
        async commit(opSignal?: AbortSignal): Promise<void> {
          await serialize(async () => {
            if (!active || retired) return;
            try {
              await raceWithSignal(
                tx.commit(),
                opSignal,
                config.target,
                () => retireSync(),
              );
              active = false;
            } catch (error) {
              retireSync();
              throw mapMssqlError(error, { target: config.target, commitPhase: true });
            }
          });
        },
        async rollback(): Promise<void> {
          await serialize(async () => {
            if (!active || retired) return;
            try {
              await tx.rollback();
              active = false;
            } catch (error) {
              retireSync();
              throw mapMssqlError(error, { target: config.target });
            }
          });
        },
        retire(): Promise<void> {
          retireSync();
          return Promise.resolve();
        },
      };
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
