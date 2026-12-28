import type { MysqlConnectionSettings } from '@netscript/database/connection-strings/mysql';
import { DbError } from '@netscript/database/contracts';
import { createPool, type PoolConnection, type PoolOptions } from 'mysql2/promise';
import { mapMysqlError, markMysqlDriverError } from '../domain/errors.ts';
import type { MysqlClientPort, MysqlPoolPort } from '../ports/pool.ts';

function sslOption(
  sslMode: MysqlConnectionSettings['sslMode'],
): PoolOptions['ssl'] | undefined {
  switch (sslMode) {
    case undefined:
    case 'disabled':
    case 'preferred':
      return undefined;
    case 'required':
      return { rejectUnauthorized: false };
    case 'verify-ca':
    case 'verify-full':
      return { rejectUnauthorized: true };
  }
}

function raceWithAbort<T>(
  work: Promise<T>,
  signal: AbortSignal | undefined,
  target: string,
  onAbort: () => void,
): Promise<T> {
  if (!signal) return work;
  if (signal.aborted) {
    onAbort();
    work.catch(() => {});
    return Promise.reject(new DbError('db.connection.timeout', { target }));
  }
  return new Promise<T>((resolve, reject) => {
    let settled = false;
    const handleAbort = () => {
      if (settled) return;
      settled = true;
      onAbort();
      reject(new DbError('db.connection.timeout', { target }));
    };
    signal.addEventListener('abort', handleAbort, { once: true });
    work.then(
      (value) => {
        if (settled) return;
        settled = true;
        signal.removeEventListener('abort', handleAbort);
        resolve(value);
      },
      (error) => {
        if (settled) return;
        settled = true;
        signal.removeEventListener('abort', handleAbort);
        reject(error);
      },
    );
  });
}

/** Create a `mysql2/promise` pool adapter enforcing Aspire `sslMode` and safe retirement. */
export function createMysql2Pool(config: {
  readonly target: string;
  readonly settings: MysqlConnectionSettings;
  readonly max?: number;
}): MysqlPoolPort {
  const ssl = sslOption(config.settings.sslMode);
  const pool = createPool({
    host: config.settings.host,
    port: config.settings.port,
    database: config.settings.database || undefined,
    user: config.settings.user || undefined,
    password: config.settings.password || undefined,
    connectionLimit: config.max ?? 10,
    waitForConnections: true,
    ...(ssl ? { ssl } : {}),
  });

  let ended = false;
  const rawByClient = new WeakMap<MysqlClientPort, PoolConnection>();

  return {
    async acquire(signal?: AbortSignal): Promise<MysqlClientPort> {
      if (signal?.aborted) {
        throw new DbError('db.connection.timeout', { target: config.target });
      }
      let conn: PoolConnection;
      let abortedDuringAcquire = false;
      const pendingConn = pool.getConnection();
      try {
        conn = await raceWithAbort(pendingConn, signal, config.target, () => {
          abortedDuringAcquire = true;
          void pendingConn.then(
            (lateConn) => {
              try {
                lateConn.destroy();
              } catch {
                // Best-effort cleanup of late checkout.
              }
            },
            () => {},
          );
        });
      } catch (error) {
        markMysqlDriverError(error);
        throw mapMysqlError(error, { target: config.target });
      }
      if (abortedDuringAcquire || signal?.aborted) {
        try {
          conn.destroy();
        } catch {
          // Best-effort cleanup.
        }
        throw new DbError('db.connection.timeout', { target: config.target });
      }
      let closed = false;
      let inTransaction = false;
      const destroyConn = (): void => {
        if (!closed) {
          closed = true;
          inTransaction = false;
          try {
            conn.destroy();
          } catch {
            // Idempotent destroy.
          }
        }
      };
      const client: MysqlClientPort = {
        rawConnection: conn,
        get closed() {
          return closed;
        },
        get inTransaction() {
          return inTransaction;
        },
        set inTransaction(value: boolean) {
          inTransaction = value;
        },
        async query<T = Record<string, unknown>>(
          sqlText: string,
          params: readonly unknown[] = [],
          querySignal?: AbortSignal,
          commitPhase?: boolean,
        ): Promise<readonly T[]> {
          if (closed) {
            throw new DbError('db.connection.unavailable', { target: config.target });
          }
          try {
            const [rows] = await raceWithAbort(
              conn.query(sqlText, [...params]),
              querySignal,
              config.target,
              destroyConn,
            );
            return Array.isArray(rows) ? (rows as T[]) : [];
          } catch (error) {
            markMysqlDriverError(error);
            throw mapMysqlError(error, { target: config.target, commitPhase });
          }
        },
        destroy(): Promise<void> {
          destroyConn();
          return Promise.resolve();
        },
      };
      rawByClient.set(client, conn);
      return client;
    },
    release(client: MysqlClientPort): void {
      const conn = rawByClient.get(client);
      if (!conn) return;
      rawByClient.delete(client);
      if (!client.closed) {
        try {
          conn.release();
        } catch {
          conn.destroy();
        }
      }
    },
    async end(): Promise<void> {
      if (ended) return;
      ended = true;
      await pool.end();
    },
  };
}
