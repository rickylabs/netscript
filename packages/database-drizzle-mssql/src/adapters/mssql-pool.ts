import type { MssqlConnectionSettings } from '@netscript/database/connection-strings/mssql';
import { DbError } from '@netscript/database/contracts';
import mssql from 'mssql';
import { mapMssqlError } from '../domain/errors.ts';
import type { MssqlPoolPort, MssqlTransactionPort } from '../ports/pool.ts';

/** Create a pure-TCP/TLS `mssql` (`tedious`) connection pool adapter. */
export function createMssqlPool(config: {
  readonly target: string;
  readonly settings: MssqlConnectionSettings;
  readonly max?: number;
  readonly min?: number;
}): MssqlPoolPort {
  const pool = new mssql.ConnectionPool({
    server: config.settings.server,
    port: config.settings.port,
    database: config.settings.database,
    user: config.settings.user,
    password: config.settings.password,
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

  async function ensureConnected(): Promise<void> {
    if (closed) {
      throw new DbError('db.connection.unavailable', { target: config.target });
    }
    if (pool.connected) return;
    if (!connectPromise) {
      connectPromise = pool.connect().catch((error: unknown) => {
        connectPromise = undefined;
        throw mapMssqlError(error, { target: config.target });
      });
    }
    await connectPromise;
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
    ): Promise<readonly T[]> {
      await ensureConnected();
      try {
        const req = pool.request();
        if (params) {
          for (const [key, val] of Object.entries(params)) {
            req.input(key, val);
          }
        }
        const res = await req.query(sqlText);
        return (res.recordset ?? []) as T[];
      } catch (error) {
        throw mapMssqlError(error, { target: config.target });
      }
    },
    async beginTransaction(): Promise<MssqlTransactionPort> {
      await ensureConnected();
      const tx = new mssql.Transaction(pool);
      try {
        await tx.begin();
      } catch (error) {
        throw mapMssqlError(error, { target: config.target });
      }
      let active = true;
      return {
        rawHandle: tx,
        get active() {
          return active;
        },
        async batch<T = Record<string, unknown>>(sqlText: string): Promise<readonly T[]> {
          if (!active) {
            throw new DbError('db.tx.context_mismatch', { target: config.target });
          }
          const req = tx.request();
          const res = await req.batch(sqlText);
          return (res.recordset ?? []) as T[];
        },
        async commit(): Promise<void> {
          if (!active) return;
          active = false;
          await tx.commit();
        },
        async rollback(): Promise<void> {
          if (!active) return;
          active = false;
          await tx.rollback();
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
