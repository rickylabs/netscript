import { strict as assert } from 'node:assert';
import { Effect, ManagedRuntime, Redacted } from 'effect';
import * as Pg from '@effect/sql-pg/PgClient';
import { sql } from 'drizzle-orm';
import { integer, pgSchema, text } from 'drizzle-orm/pg-core';
import { createPool, drizzle } from 'drizzle-orm/postgres';
import { makeWithDefaults } from 'drizzle-orm/effect-postgres';
import { type Callback, type Private, scoped } from './scope.ts';

export type Driver = Callback['driver'];
type Tenant = 'tenant-sentinel-A' | 'tenant-sentinel-B';
const items = pgSchema('parity').table('items', {
  id: integer().primaryKey(),
  tenant: text().notNull(),
});
export const blocking = 'SELECT pg_advisory_xact_lock(19019)';
const state =
  "SELECT pg_backend_pid() AS pid, current_user, coalesce(current_setting('netscript.tenant_id',true),'') AS tenant";
type Row = Record<string, unknown>;
type Session = {
  query: (
    text: string,
    signal?: AbortSignal,
  ) => Promise<{ rows: readonly Row[]; command: string | null }>;
  read: (signal: AbortSignal) => Promise<readonly Row[]>;
  append: (id: number, tenant: Tenant, signal: AbortSignal) => Promise<void>;
  release: (discard: boolean) => Promise<void>;
};
function operations(session: Session, id: number, tenant: Tenant): Private {
  return {
    async ping(signal) {
      const { rows } = await session.query('SELECT 1', signal);
      assert.equal(Object.values(rows[0])[0], 1);
      return 1;
    },
    async ids(signal) {
      const rows = await session.read(signal);
      return Object.freeze(rows.map(({ id }) => {
        assert(typeof id === 'number' && Number.isSafeInteger(id));
        return id;
      }));
    },
    async append(signal) {
      await session.append(id, tenant, signal);
    },
    async wait(signal) {
      await session.query(blocking, signal);
    },
  };
}
function nativeSlot(url: string) {
  const pool = createPool({ url, max: 1 });
  // Compile with Drizzle. Dispatch only on the reserved client to carry the AbortSignal.
  const db = drizzle({ client: pool });
  async function acquire(): Promise<Session> {
    const { client, release } = await pool.connect();
    async function execute(text: string, params: unknown[], signal?: AbortSignal) {
      try {
        return await client.query(text, params, { mode: 'object', signal });
      } finally {
        await client.cancelSettled;
      }
    }
    return {
      query: (text, signal) => execute(text, [], signal),
      async read(signal) {
        const q = db.select({ id: items.id }).from(items).orderBy(items.id).toSQL();
        return (await execute(q.sql, q.params, signal)).rows;
      },
      async append(id, tenant, signal) {
        const q = db.insert(items).values({ id, tenant }).toSQL();
        await execute(q.sql, q.params, signal);
      },
      async release(discard) {
        if (discard) await client.end();
        release();
        assert.equal(pool.size, discard ? 0 : 1);
        assert.equal(pool.idleCount, discard ? 0 : 1);
      },
    };
  }
  return { acquire, close: () => pool.end() };
}

function effectSlot(url: string) {
  // A single reserved PgClient owned by this runtime. A shared layer cannot guarantee
  // retirement of the specific session after an interrupt that the server acknowledged.
  async function open() {
    const runtime = ManagedRuntime.make(Pg.layerFrom(Pg.makeClient({ url: Redacted.make(url) })));
    try {
      const db = await runtime.runPromise(makeWithDefaults());
      return { runtime, db };
    } catch (error) {
      await runtime.dispose();
      throw error;
    }
  }
  let slot: Awaited<ReturnType<typeof open>> | undefined;
  async function close() {
    const old = slot;
    slot = undefined;
    await old?.runtime.dispose();
  }
  async function acquire(): Promise<Session> {
    const { runtime, db } = slot ??= await open();
    return {
      query: (text, signal) =>
        runtime.runPromise(
          Effect.gen(function* () {
            return yield* db.execute(sql.raw(text));
          }),
          { signal },
        ),
      read: (signal) =>
        runtime.runPromise(
          Effect.gen(function* () {
            return yield* db.select({ id: items.id }).from(items).orderBy(items.id);
          }),
          { signal },
        ),
      async append(id, tenant, signal) {
        await runtime.runPromise(
          Effect.gen(function* () {
            yield* db.insert(items).values({ id, tenant });
          }),
          { signal },
        );
      },
      async release(discard) {
        if (discard) await close();
      },
    };
  }
  return { acquire, close };
}

// Private test instrumentation. No callback sees hooks, PID, pool or transaction commands.
type Hooks = {
  acquired: (pid: number) => void;
  sealed: () => Promise<void>;
  beforeRelease: () => Promise<void>;
};
export function fixture(driver: Driver, url: string) {
  const slot = driver === 'native' ? nativeSlot(url) : effectSlot(url);
  let busy = false;
  async function transaction(
    tenant: Tenant,
    id: number,
    callback: Callback,
    signal: AbortSignal,
    hooks: Hooks,
  ) {
    assert.equal(driver, callback.driver);
    assert(tenant === 'tenant-sentinel-A' || tenant === 'tenant-sentinel-B');
    signal.throwIfAborted();
    assert(!busy, 'overlapping reservations are unsupported');
    busy = true;
    let discard = true;
    let session: Session | undefined;
    try {
      session = await slot.acquire();
      const [initial] = (await session.query(state)).rows;
      assert.equal(initial.current_user, 'tenant_runtime');
      assert.equal(initial.tenant, '');
      assert(typeof initial.pid === 'number');
      hooks.acquired(initial.pid);
      await session.query('BEGIN');
      await session.query('SET LOCAL ROLE netscript_app_tenant');
      await session.query(
        tenant === 'tenant-sentinel-A'
          ? "SELECT set_config('netscript.tenant_id','tenant-sentinel-A',true)"
          : "SELECT set_config('netscript.tenant_id','tenant-sentinel-B',true)",
      );
      const result = await scoped(operations(session, id, tenant), callback, signal);
      await hooks.sealed();
      const terminal = result.decision === 'commit' && !signal.aborted ? 'COMMIT' : 'ROLLBACK';
      let outcome: string;
      try {
        const response = await session.query(terminal);
        assert.equal(response.command, terminal);
        outcome = signal.aborted && terminal === 'ROLLBACK' && result.decision !== 'interrupted'
          ? 'aborted'
          : result.decision;
        discard = result.discard || signal.aborted;
      } catch {
        // No replay or compensating command after a missing acknowledgement.
        outcome = terminal === 'COMMIT'
          ? 'db.tx.unknown_commit_outcome'
          : 'db.connection.unavailable';
      }
      await hooks.beforeRelease();
      discard ||= signal.aborted;
      return Object.freeze({
        outcome,
        retryable: outcome === 'db.connection.unavailable',
        discard,
      });
    } finally {
      // Fail closed if retiring the session itself fails.
      await session?.release(discard);
      busy = false;
    }
  }
  return { transaction, close: slot.close };
}
