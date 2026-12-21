import { createPool } from 'drizzle-orm/postgres';
import * as PgPool from '@effect/sql-pg/PgPool';
import { Cause, Effect, Exit, Option, Redacted, Scope } from 'effect';

export type Driver = 'native' | 'effect';
type Row = Record<string, unknown>;
export interface Physical {
  query(
    text: string,
    params: unknown[],
    signal: AbortSignal,
  ): Promise<{ command: string | null; rows: readonly Row[] }>;
  values(
    text: string,
    params: unknown[],
    signal: AbortSignal,
  ): Promise<readonly (readonly unknown[])[]>;
  release(retire: boolean): Promise<void>;
}
export interface Pool {
  acquire(): Promise<Physical>;
  occupancy(): Promise<{ waiting: number; used: number; idle: number }>;
  close(): Promise<void>;
}

function native(url: string): Pool {
  const pool = createPool({ url, max: 1, connectTimeout: 2000, acquireTimeoutMillis: 2000 });
  return {
    async acquire() {
      const { client, release } = await pool.connect();
      return {
        async query(text, params, signal) {
          try {
            return await client.query(text, params, { mode: 'object', signal });
          } finally {
            await client.cancelSettled;
          }
        },
        async values(text, params, signal) {
          try {
            return (await client.query(text, params, { mode: 'array', signal })).rows;
          } finally {
            await client.cancelSettled;
          }
        },
        async release(retire) {
          if (retire) await client.end();
          release();
        },
      };
    },
    occupancy: () =>
      Promise.resolve({
        waiting: pool.waiting,
        used: pool.size - pool.idleCount,
        idle: pool.idleCount,
      }),
    close: () => pool.end(),
  };
}

async function run<T, E>(work: Effect.Effect<T, E>, signal?: AbortSignal): Promise<T> {
  const result = await Effect.runPromiseExit(work, { signal });
  if (Exit.isSuccess(result)) return result.value;
  const failure = Cause.findErrorOption(result.cause);
  if (Option.isSome(failure)) throw failure.value;
  throw new DOMException('interrupted', 'AbortError');
}
const close = (scope: Scope.Closeable) => Effect.runPromise(Scope.close(scope, Exit.void));

export async function shared(driver: Driver, url: string): Promise<Pool> {
  if (driver === 'native') return native(url);
  const owner = Scope.makeUnsafe();
  const pool = await run(Scope.provide(
    PgPool.make({
      url: Redacted.make(url),
      maxConnections: 1,
      minConnections: 0,
      multiplex: false,
      acquireTimeout: 2000,
    }),
    owner,
  )).catch(async (err) => {
    await close(owner);
    throw err;
  });
  return {
    async acquire() {
      const lease = Scope.makeUnsafe();
      const conn = await run(Scope.provide(pool.reserve, lease)).catch(async (err) => {
        await close(lease);
        throw err;
      });
      return {
        query: (text, params, signal) => run(conn.query(text, params, false), signal),
        values: (text, params, signal) => run(conn.queryValues(text, params, false), signal),
        async release(retire) {
          // Invalidate before the pin's finalizer can hand the base connection to another fiber.
          try {
            if (retire) await run(pool.invalidate(conn));
          } finally {
            await close(lease);
          }
        },
      };
    },
    async occupancy() {
      const stats = await run(pool.stats);
      return { waiting: stats.pending, used: stats.used, idle: stats.idle };
    },
    close: () => close(owner),
  };
}
