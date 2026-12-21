import { strict as assert } from 'node:assert';
import { dirname, join } from 'node:path';
import { Effect, Option } from 'effect';
import * as Pg from '@effect/sql-pg/PgClient';
import { createPool } from 'drizzle-orm/postgres';
import { cluster } from '../../fixtures/postgres.ts';
import { type Callback } from './scope.ts';
import { blocking, type Driver, fixture } from './driver.ts';
import { disconnect } from './fault.ts';
import { journal, raw, recorder, surface } from './witness.ts';

const modes = [
  'commit',
  'rollback',
  'reject',
  'escape',
  'cancel',
  'lost-rollback',
  'lost-commit',
] as const;
type Mode = typeof modes[number];
type Log = ReturnType<typeof journal>;
type Admin = ReturnType<typeof createPool>;

async function until(check: () => Promise<boolean>) {
  const deadline = AbortSignal.timeout(2000);
  while (!await check()) {
    deadline.throwIfAborted();
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}
async function bounded<T>(work: Promise<T>) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      work,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('borrower deadline')), 2000);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

async function trial(driver: Driver, url: string, admin: Admin, log: Log, mode: Mode) {
  const proxy = mode.startsWith('lost-') ? disconnect(url) : undefined;
  const slot = fixture(driver, proxy?.url ?? url);
  const { attempts, capture, refuse } = recorder(log);
  const visible: (readonly number[])[] = [];
  const external = new AbortController();
  const id = 100 + modes.indexOf(mode);
  let pid = 0, next = 0, ownerCalls = 0, borrowerCalls = 0;
  const entered = Promise.withResolvers<void>();
  function view(ids: readonly number[], expected: number[]) {
    assert(Array.isArray(ids) && Object.isFrozen(ids));
    assert.deepEqual(ids, expected);
    assert.deepEqual(Reflect.ownKeys(ids), [...expected.map((_, i) => String(i)), 'length']);
    visible.push(ids);
  }
  function decision(api: unknown) {
    if (mode === 'reject') throw new Error('callback rejected');
    if (mode === 'escape') return api;
    return mode === 'rollback' || mode === 'lost-rollback' ? 'rollback' : 'commit';
  }
  const owner: Callback = driver === 'native'
    ? {
      driver,
      async run(api) {
        ownerCalls++;
        capture(api, driver);
        assert.equal(await api.ping(), 1);
        view(await api.ids(), [1]);
        assert.equal(await api.append(), undefined);
        view(await api.ids(), [1, id]);
        if (mode === 'cancel') {
          entered.resolve();
          await api.wait();
        }
        return decision(api);
      },
    }
    : {
      driver,
      run: (api) =>
        Effect.gen(function* () {
          ownerCalls++;
          assert(Option.isNone(yield* Effect.serviceOption(Pg.PgClient)));
          capture(api, driver);
          assert.equal(yield* api.ping(), 1);
          view(yield* api.ids(), [1]);
          assert.equal(yield* api.append(), undefined);
          view(yield* api.ids(), [1, id]);
          if (mode === 'cancel') {
            entered.resolve();
            yield* api.wait();
          }
          return decision(api);
        }),
    };
  const borrower: Callback = driver === 'native'
    ? {
      driver,
      async run(api) {
        borrowerCalls++;
        surface(api);
        assert.equal(await api.ping(), 1);
        view(await api.ids(), [2]);
        await refuse('tenant-B');
        view(await api.ids(), [2]);
        return 'commit';
      },
    }
    : {
      driver,
      run: (api) =>
        Effect.gen(function* () {
          borrowerCalls++;
          surface(api);
          assert.equal(yield* api.ping(), 1);
          view(yield* api.ids(), [2]);
          yield* Effect.promise(() => refuse('tenant-B'));
          view(yield* api.ids(), [2]);
          return 'commit';
        }),
    };
  const select = async (sql: string): Promise<Record<string, unknown>[]> =>
    (await admin.query(sql, [], { mode: 'object' })).rows;
  let blocked = false;
  async function exercise() {
    const tx = slot.transaction('tenant-sentinel-A', id, owner, external.signal, {
      acquired: (p) => {
        pid = p;
      },
      async sealed() {
        await refuse('before-terminal');
        proxy?.arm(mode === 'lost-commit' ? 'COMMIT' : 'ROLLBACK');
      },
      beforeRelease: () => refuse('before-release'),
    });
    if (mode === 'cancel') {
      try {
        await Promise.race([entered.promise, tx]);
        await until(async () => {
          const [row] = await select(
            'SELECT state,wait_event_type,wait_event,query FROM pg_stat_activity WHERE pid=' + pid,
          );
          return row?.state === 'active' && row.wait_event_type === 'Lock' &&
            row.wait_event === 'advisory' && row.query === blocking;
        });
        blocked = true;
        external.abort();
      } catch (error) {
        external.abort();
        await tx.catch(() => {});
        throw error;
      }
    }
    return await tx;
  }
  try {
    if (mode === 'cancel') await admin.query('SELECT pg_advisory_lock(19019)');
    const result = await exercise().finally(async () => {
      if (mode === 'cancel') await admin.query('SELECT pg_advisory_unlock(19019)');
    });
    const ownerSql = log.take(pid);
    const withheld = proxy?.evidence() ?? null;
    await refuse('after-return');
    const alive = async () =>
      (await select('SELECT pid FROM pg_stat_activity WHERE pid=' + pid)).length === 1;
    if (result.discard) await until(async () => !await alive());
    const retired = !await alive();
    const healthy = await bounded(
      slot.transaction('tenant-sentinel-B', 0, borrower, new AbortController().signal, {
        acquired: (p) => {
          next = p;
        },
        sealed: async () => {},
        beforeRelease: async () => {},
      }),
    );
    const borrowerSql = log.take(next);
    const persisted = (await select('SELECT id FROM parity.items WHERE id>=100 ORDER BY id')).map(
      (r) => r.id,
    );
    return {
      mode,
      ownerCalls,
      borrowerCalls,
      blocked,
      withheld,
      result,
      retired,
      replacement: pid !== next,
      healthy,
      visible,
      persisted,
      ownerSql,
      borrowerSql,
      attempts,
    };
  } finally {
    try {
      await slot.close();
    } finally {
      await proxy?.close();
    }
    await admin.query('DELETE FROM parity.items WHERE id>=100');
  }
}

await cluster(async (url) => {
  const admin = createPool({ url: url('postgres'), max: 1 });
  try {
    const data = Object.values((await admin.query('show data_directory')).rows[0])[0];
    assert(typeof data === 'string');
    const log = journal(join(dirname(data), 'pg.log'));
    await admin.query("ALTER ROLE tenant_runtime SET log_statement='all'");
    await admin.query("ALTER ROLE tenant_runtime SET log_error_verbosity='verbose'");
    await admin.query("ALTER ROLE tenant_runtime SET statement_timeout='5s'");
    const results = [];
    for (const driver of ['native', 'effect'] as const) {
      const tenant = url('tenant_runtime');
      const control = await raw(driver, tenant, log);
      const trials = [];
      for (const mode of modes) trials.push(await trial(driver, tenant, admin, log, mode));
      results.push({ driver, control, trials });
    }
    assert.deepEqual(log.take(), []);
    console.log(JSON.stringify({ server: '18.6', results }));
  } finally {
    await admin.end();
  }
});
