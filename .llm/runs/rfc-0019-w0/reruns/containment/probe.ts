import { strict as assert } from 'node:assert';
import { dirname, join } from 'node:path';
import { Cause, Effect, Exit, ManagedRuntime, Option, Redacted } from 'effect';
import * as Pg from '@effect/sql-pg/PgClient';
import { type SQL, sql } from 'drizzle-orm';
import { createPool, drizzle } from 'drizzle-orm/postgres';
import { makeWithDefaults } from 'drizzle-orm/effect-postgres';
import { cluster } from '../../fixtures/postgres.ts';
import {
  type Deferred,
  effectScope,
  type Fault,
  mismatch,
  type Native,
  nativeScope,
} from './scope.ts';
import { journal } from './journal.ts';

const a = 'tenant-sentinel-A', b = 'tenant-sentinel-B';
const role = sql`SET LOCAL ROLE netscript_app_tenant`;
const setTenant = (tenant: string) => sql`SELECT set_config('netscript.tenant_id',${tenant},true)`;
const state =
  sql`SELECT current_user, coalesce(current_setting('netscript.tenant_id',true),'') AS tenant`;
const ping = sql`SELECT 1`;
const ids = sql`SELECT id FROM parity.items ORDER BY id`;
const modes = ['commit', 'rollback', 'reject', 'cancel'] as const;
type Mode = typeof modes[number];
type Query = (query: SQL) => Promise<readonly Record<string, unknown>[]>;
type Trial = { tenant: string; mode: Mode; id: number };
type Witness = ReturnType<typeof journal>;
type Replay = (stage: string) => Promise<void>;

function privateOps(query: Query, { tenant, id }: Trial): Native {
  return {
    async ping() {
      const rows = await query(ping);
      assert.equal(Object.values(rows[0])[0], 1);
      return 1 as const;
    },
    async ids() {
      const rows = await query(ids);
      return Object.freeze(rows.map((row) => {
        assert(typeof row.id === 'number');
        return row.id;
      }));
    },
    async append() {
      await query(sql`INSERT INTO parity.items(id,tenant) VALUES (${id},${tenant})`);
    },
  };
}

function shape(api: Native | Deferred) {
  assert.equal(Object.getPrototypeOf(api), null);
  assert(Object.isFrozen(api));
  assert.deepEqual(Reflect.ownKeys(api).sort(), ['append', 'ids', 'ping']);
  for (const fn of Object.values(api)) {
    assert(Object.isFrozen(fn));
    assert.deepEqual(Reflect.ownKeys(fn).sort(), ['length', 'name']);
    assert.equal(fn.length, 0);
  }
}

async function evaluate<T>(program: Effect.Effect<T, Fault>): Promise<T> {
  const result = await Effect.runPromiseExit(program);
  if (Exit.isFailure(result)) throw Option.getOrThrow(Cause.findErrorOption(result.cause));
  return result.value;
}
function deferred(api: Deferred) {
  // Build all three programs while the lease is valid and retain them across borrows.
  const { ping, ids, append } = api;
  const receiver = Object.freeze({ tenant: b });
  const pingEffect = ping(), readEffect = ids(), writeEffect = append();
  return {
    now: {
      ping: () => evaluate(api.ping()),
      ids: () => evaluate(api.ids()),
      append: () => evaluate(api.append()),
    },
    extracted: {
      ping: () => evaluate(ping.call(receiver)),
      ids: () => evaluate(ids.call(receiver)),
      append: () => evaluate(append.call(receiver)),
    },
    late: {
      ping: () => evaluate(pingEffect),
      ids: () => evaluate(readEffect),
      append: () => evaluate(writeEffect),
    },
  };
}
function recorder(log: Witness) {
  const attempts: { stage: string; operation: string; code: string; serverBytes: number }[] = [];
  function capture(api: Native, late?: Native, extracted: Native = api): Replay {
    const { ping, ids, append } = extracted;
    const work: Record<string, () => Promise<unknown>> = {
      'handle.ping': () => api.ping(),
      'handle.ids': () => api.ids(),
      'extracted.ping': ping,
      'extracted.ids': ids,
      'extracted.append': append,
    };
    if (late) {
      Object.assign(work, {
        'deferred.ping': late.ping,
        'deferred.ids': late.ids,
        'deferred.append': late.append,
      });
    }
    return async (stage) => {
      for (const [operation, call] of Object.entries(work)) {
        const before = log.size();
        let refusal: Fault | undefined;
        await assert.rejects(call.call({ tenant: b }), (err) => {
          if (err !== mismatch) return false;
          refusal = mismatch;
          return true;
        });
        assert(refusal);
        const serverBytes = log.size() - before;
        assert.equal(serverBytes, 0);
        attempts.push({ stage, operation, code: refusal.code, serverBytes });
      }
    };
  }
  return { attempts, capture };
}
function assertState(rows: readonly Record<string, unknown>[], tenant: string) {
  assert.equal(rows.length, 1);
  assert.equal(rows[0].current_user, tenant ? 'netscript_app_tenant' : 'tenant_runtime');
  assert.equal(rows[0].tenant, tenant);
}

async function deadline<T>(work: Promise<T>) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      work,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('next borrower exceeded 2 seconds')), 2000);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

await cluster(async (url) => {
  const admin = createPool({ url: url('postgres'), max: 1 });
  const pool = createPool({ url: url('tenant_runtime'), max: 1 });
  const native = drizzle({ client: pool });
  const runtime = ManagedRuntime.make(
    Pg.layer({ url: Redacted.make(url('tenant_runtime')), maxConnections: 1 }),
  );
  try {
    const data = Object.values((await admin.query('show data_directory')).rows[0])[0];
    assert(typeof data === 'string');
    const file = join(dirname(data), 'pg.log');
    await admin.query("ALTER ROLE tenant_runtime SET log_statement='all'");
    await admin.query("ALTER ROLE tenant_runtime SET log_error_verbosity='verbose'");
    const db = await runtime.runPromise(makeWithDefaults());
    const results = [];
    for (const driver of ['native', 'effect'] as const) {
      const log = journal(file);
      const execute: Query = driver === 'native'
        ? async (q) => (await native.execute(q)).rows
        : async (q) => (await runtime.runPromise(Effect.gen(function* () {
          return (yield* db.execute(q)).rows;
        })));
      // Positive raw controls bypass the prototype, using the same tenant principal and pool.
      let escaped!: Query;
      if (driver === 'native') {
        await native.transaction((tx) => {
          escaped = async (q) => (await tx.execute(q)).rows;
          return Promise.resolve();
        });
      } else {
        await runtime.runPromise(db.transaction((tx) =>
          Effect.sync(() => {
            escaped = async (q) =>
              await runtime.runPromise(Effect.gen(function* () {
                return (yield* tx.execute(q)).rows;
              }));
          })
        ));
      }
      const rawTx = log.take();
      assert.equal(Object.values((await escaped(ping))[0])[0], 1);
      const rawPing = log.take();
      await assert.rejects(escaped(ids));
      const rawDenied = log.take();
      assert.deepEqual(rawPing, ['SELECT 1']);
      assert.deepEqual(rawDenied, [
        'ERROR 42501',
        'DENIED SELECT id FROM parity.items ORDER BY id',
      ]);
      const trials = [];
      const first = driver === 'native' ? 100 : 200;
      const expected = driver === 'native' ? [1] : [1, 100];
      for (const [i, mode] of modes.entries()) {
        const id = first + i;
        const visible: { tenant: string; ids: readonly number[] }[] = [];
        const { capture, attempts } = recorder(log);
        let replay!: Replay;
        const exercise = async (api: Native, trial: Trial, late?: Native, extracted?: Native) => {
          assert.equal(await api.ping(), 1);
          const values = await api.ids();
          assert(Object.isFrozen(values) && values.every(Number.isSafeInteger));
          assert.deepEqual(values, trial.tenant === a ? expected : [2]);
          visible.push({ tenant: trial.tenant === a ? 'A' : 'B', ids: values });
          if (trial.tenant === a) {
            replay = capture(api, late, extracted);
            assert.equal(await api.append(), undefined);
            const changed = await api.ids();
            assert.deepEqual(changed, [...expected, id]);
            visible.push({ tenant: 'A', ids: changed });
          } else {
            await replay('other-tenant');
            const unchanged = await api.ids();
            assert.deepEqual(unchanged, [2]);
            visible.push({ tenant: 'B', ids: unchanged });
          }
        };
        // The driver callback is still inside BEGIN here. Verify revocation *before*
        // COMMIT / ROLLBACK and prove the tenant role is still live on that backend.
        const beforeRelease = async (query: Query, trial: Trial) => {
          if (trial.tenant === a) await replay('before-release');
          assertState(await query(state), trial.tenant);
        };
        const run = async (trial: Trial) => {
          const outcome = trial.mode;
          if (driver === 'native') {
            const abort = new AbortController();
            const transaction = native.transaction(async (tx) => {
              const query: Query = async (q) => (await tx.execute(q)).rows;
              await query(role);
              await query(setTenant(trial.tenant));
              try {
                await nativeScope(privateOps(query, trial), abort.signal, async (api) => {
                  shape(api);
                  await exercise(api, trial);
                  if (outcome === 'reject') throw new Error('rejected');
                  if (outcome === 'cancel') {
                    abort.abort();
                    await replay('abort-signal');
                  }
                  return outcome === 'rollback' ? 'rollback' : 'commit';
                });
              } finally {
                await beforeRelease(query, trial);
              }
            });
            if (outcome === 'commit') assert.equal(await transaction, undefined);
            else {
              await assert.rejects(
                transaction,
                outcome === 'cancel'
                  ? { name: 'AbortError' }
                  : { message: outcome === 'reject' ? 'rejected' : 'rollback' },
              );
            }
          } else {
            const exit = await runtime.runPromiseExit(
              db.transaction((tx) =>
                Effect.gen(function* () {
                  const runBound = Effect.runPromiseWith(yield* Effect.context());
                  const query: Query = async (q) =>
                    await runBound(Effect.gen(function* () {
                      return (yield* tx.execute(q)).rows;
                    }));
                  yield* tx.execute(role);
                  yield* tx.execute(setTenant(trial.tenant));
                  const result = yield* Effect.promise(() =>
                    effectScope(privateOps(query, trial), (api) =>
                      Effect.gen(function* () {
                        shape(api);
                        assert(Option.isNone(yield* Effect.serviceOption(Pg.PgClient)));
                        assert(
                          Option.isNone(yield* Effect.serviceOption(db.$client.transactionService)),
                        );
                        const { now, late, extracted } = deferred(api);
                        yield* Effect.promise(() => exercise(now, trial, late, extracted));
                        if (outcome === 'cancel') return yield* Effect.interrupt;
                        if (outcome === 'reject') return yield* Effect.fail('rejected' as const);
                        return outcome === 'rollback' ? 'rollback' as const : 'commit' as const;
                      }))
                  );
                  yield* Effect.promise(() => beforeRelease(query, trial));
                  if (Exit.isFailure(result)) return yield* Effect.failCause(result.cause);
                  if (result.value !== 'commit') return yield* Effect.fail('rollback' as const);
                })
              ),
            );
            if (outcome === 'commit') assert(Exit.isSuccess(exit) && exit.value === undefined);
            else {
              assert(Exit.isFailure(exit));
              if (outcome === 'cancel') assert(Cause.hasInterruptsOnly(exit.cause));
              else {
                assert.equal(
                  Option.getOrThrow(Cause.findErrorOption(exit.cause)),
                  outcome === 'reject' ? 'rejected' : 'rollback',
                );
              }
            }
          }
        };
        await run({ tenant: a, mode, id });
        const owner = log.take();
        await replay('after-return');
        assert.deepEqual(log.take(), []);
        if (mode === 'commit') expected.push(id);
        await deadline(run({ tenant: b, mode: 'commit', id }));
        const borrower = log.take();
        assertState(await deadline(execute(state)), '');
        const reset = log.take();
        const persisted =
          (await admin.query('SELECT id FROM parity.items WHERE id >= 100 ORDER BY id')).rows.map(
            (r) => Object.values(r)[0],
          );
        assert.deepEqual(persisted, expected.slice(1));
        const used = driver === 'native'
          ? pool.size - pool.idleCount
          : (await runtime.runPromise(db.$client.poolStats)).used;
        assert.equal(used, 0);
        assert.equal(log.connections(), 1);
        trials.push({ mode, owner, borrower, reset, visible, persisted, attempts, used });
      }
      results.push({ driver, connections: log.connections(), rawTx, rawPing, rawDenied, trials });
    }
    console.log(JSON.stringify({ server: '18.6', results }));
  } finally {
    await runtime.dispose();
    await pool.end();
    await admin.end();
  }
});
