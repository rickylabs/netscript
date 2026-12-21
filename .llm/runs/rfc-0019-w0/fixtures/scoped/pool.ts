import { createPool } from "drizzle-orm/postgres";
import * as PgPool from "@effect/sql-pg/PgPool";
import { Cause, Effect, Exit, Option, Redacted, Scope } from "effect";

export type Driver = "native" | "effect";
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
  readonly driver: Driver;
  acquire(): Promise<Physical>;
  occupancy(): Promise<{ waiting: number; used: number; idle: number }>;
  close(): Promise<void>;
}

// Bound both attempts. If the entire generation cannot close, fail future
// acquisitions instead of allowing any connection from it to be used again.
async function boundedClose(close: () => Promise<void>) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      close(),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error("retirement timeout")), 900);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

// Pool.end() ejects queued waiters and closes all sessions. A client.end() failure
// cannot safely be followed by release(): a live client could otherwise be checked in.
export type NativeEnd = (close: () => Promise<void>) => Promise<void>;
export function native(
  url: string,
  end: NativeEnd = (close) => close(),
  acquireTimeout = 2000,
): Pool {
  const open = () =>
    createPool({
      url,
      max: 1,
      connectTimeout: 2000,
      acquireTimeoutMillis: acquireTimeout,
    });
  let pool = open(), closed = false;
  let replacement: Promise<void> | undefined;
  async function checkout() {
    for (;;) {
      await replacement;
      if (closed) throw new Error("closed");
      const source = pool;
      try {
        return { ...await source.connect(), source };
      } catch (error) {
        // Only an unfulfilled checkout may follow a retired generation. Never retry a callback.
        if (closed || source === pool && !replacement) throw error;
      }
    }
  }
  async function quarantine(source: typeof pool) {
    if (source !== pool || closed) return;
    replacement = (async () => {
      await boundedClose(() => source.end());
      if (!closed) pool = open();
    })();
    try {
      await replacement;
    } catch (error) {
      closed = true;
      throw error;
    } finally {
      replacement = undefined;
    }
  }
  return {
    driver: "native",
    async acquire() {
      const { client, release, source } = await checkout();
      return {
        async query(text, params, signal) {
          try {
            return await client.query(text, params, { mode: "object", signal });
          } finally {
            await client.cancelSettled;
          }
        },
        async values(text, params, signal) {
          try {
            return (await client.query(text, params, { mode: "array", signal }))
              .rows;
          } finally {
            await client.cancelSettled;
          }
        },
        async release(retire) {
          if (retire) {
            try {
              await boundedClose(() => end(() => client.end()));
            } catch {
              await quarantine(source);
              return;
            }
          }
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
    async close() {
      closed = true;
      if (replacement) await replacement;
      else await pool.end();
    },
  };
}

async function run<T, E>(
  work: Effect.Effect<T, E>,
  signal?: AbortSignal,
): Promise<T> {
  const result = await Effect.runPromiseExit(work, { signal });
  if (Exit.isSuccess(result)) return result.value;
  const failure = Cause.findErrorOption(result.cause);
  if (Option.isSome(failure)) throw failure.value;
  throw new DOMException("interrupted", "AbortError");
}
const close = (scope: Scope.Closeable) =>
  Effect.runPromise(Scope.close(scope, Exit.void));

export async function shared(
  driver: Driver,
  url: string,
  acquireTimeout = 2000,
  invalidate: (run: () => Promise<void>) => Promise<void> = (run) => run(),
): Promise<Pool> {
  if (driver === "native") return native(url, undefined, acquireTimeout);
  const owner = Scope.makeUnsafe();
  const pool = await run(Scope.provide(
    PgPool.make({
      url: Redacted.make(url),
      maxConnections: 1,
      minConnections: 0,
      multiplex: false,
      acquireTimeout,
    }),
    owner,
  )).catch(async (err) => {
    await close(owner);
    throw err;
  });
  let quarantined = false;
  return {
    driver: "effect",
    async acquire() {
      if (quarantined) throw new Error("pool quarantined");
      const lease = Scope.makeUnsafe();
      const conn = await run(Scope.provide(pool.reserve, lease)).catch(
        async (err) => {
          await close(lease);
          throw err;
        },
      );
      // An already queued reserve can wake when a failed pin closes. Never
      // expose it to the port, even if the driver returns the same backend.
      if (quarantined) {
        await close(lease);
        throw new Error("pool quarantined");
      }
      return {
        query: (text, params, signal) =>
          run(conn.query(text, params, false), signal),
        values: (text, params, signal) =>
          run(conn.queryValues(text, params, false), signal),
        async release(retire) {
          // Invalidate before the pin's finalizer can hand the base connection to another fiber.
          try {
            if (retire) {
              await boundedClose(() =>
                invalidate(() => run(pool.invalidate(conn)))
              );
            }
          } catch (error) {
            quarantined = true;
            throw error;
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
    close: () => {
      quarantined = true;
      return close(owner);
    },
  };
}
