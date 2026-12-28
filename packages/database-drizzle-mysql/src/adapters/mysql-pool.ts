import type { MysqlConnectionSettings } from '@netscript/database/connection-strings/mysql';
import type { CommitResult } from '@netscript/database/driver';
import { createPool, type Pool, type PoolConnection, type PoolOptions } from 'mysql2/promise';
import { raceWithAbort } from '../domain/abort.ts';
import { createMysqlErrors, isMysqlRefusal, type MysqlErrors } from '../domain/errors.ts';
import type { MysqlClientPort, MysqlPoolPort, MysqlQueryOptions } from '../ports/pool.ts';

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

/** The part of a `mysql2/promise` pool that this adapter uses. */
export type Mysql2Pool = Pick<Pool, 'getConnection' | 'end'>;

function connectionClosed(): Error {
  return Object.assign(new Error('The connection is closed.'), { code: 'POOL_CLOSED' });
}

/** Create a `mysql2/promise` pool adapter enforcing Aspire `sslMode` and safe retirement. */
export function createMysql2Pool(config: {
  readonly target: string;
  readonly settings: MysqlConnectionSettings;
  readonly max?: number;
  readonly errors?: MysqlErrors;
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
  return adaptMysql2Pool(pool, config.errors ?? createMysqlErrors(config.target));
}

/** Bind the port to an existing pool. */
export function adaptMysql2Pool(pool: Mysql2Pool, errors: MysqlErrors): MysqlPoolPort {
  let ended = false;
  const rawByClient = new WeakMap<MysqlClientPort, PoolConnection>();

  return {
    async acquire(signal?: AbortSignal): Promise<MysqlClientPort> {
      let conn: PoolConnection;
      try {
        signal?.throwIfAborted();
        const pending = pool.getConnection();
        conn = await raceWithAbort(pending, signal, () => {
          void pending.then((late) => late.destroy()).catch(() => {});
        });
      } catch (error) {
        throw errors.translate(error, { phase: 'acquire', signal });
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
          options: MysqlQueryOptions = {},
        ): Promise<readonly T[]> {
          const { signal, space, phase = 'query' } = options;
          try {
            if (closed) throw connectionClosed();
            const [rows] = await raceWithAbort(
              conn.query(sqlText, [...params]),
              signal,
              destroyConn,
            );
            return Array.isArray(rows) ? (rows as T[]) : [];
          } catch (error) {
            throw errors.translate(error, { phase, space, signal });
          }
        },
        async commit(site: Omit<MysqlQueryOptions, 'phase'> = {}): Promise<CommitResult> {
          const { signal } = site;
          if (closed || signal?.aborted) {
            const reason = signal?.aborted ? signal.reason : connectionClosed();
            return errors.commitFailed('not_sent', reason, site);
          }
          try {
            await raceWithAbort(conn.query('COMMIT'), signal, destroyConn);
            inTransaction = false;
            return { outcome: 'committed' };
          } catch (error) {
            destroyConn();
            return errors.commitFailed(isMysqlRefusal(error) ? 'refused' : 'unknown', error, site);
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
