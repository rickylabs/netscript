import { strict as assert } from 'node:assert';
import { Cause, Effect, Exit, ManagedRuntime, Option, Redacted } from 'effect';
import * as Pg from '@effect/sql-pg/PgClient';
import { sql } from 'drizzle-orm';
import { createPool, drizzle } from 'drizzle-orm/postgres';
import { makeWithDefaults } from 'drizzle-orm/effect-postgres';
import { type Deferred, type Fault, mismatch, type Native } from './scope.ts';
import type { Driver } from './driver.ts';

// Only the runtime principal has statement logging. Reject every unexpected failure.
// Keep actual statements, not just client-side dispatch counters.
export function journal(path: string) {
  const size = () => Deno.statSync(path).size;
  let cursor = size();
  function take(expectedPid?: number) {
    const bytes = Deno.readFileSync(path);
    const lines = new TextDecoder().decode(bytes.subarray(cursor)).split('\n');
    cursor = bytes.length;
    const events: string[] = [];
    for (const line of lines) {
      const record = /\[(\d+)\] (LOG|ERROR|STATEMENT):\s+(.*)$/.exec(line);
      if (!record) continue;
      const [, pid, level, message] = record;
      const statement = /^00000: (?:statement|execute [^:]+): (.+)$/i.exec(message);
      if (level === 'LOG' && !statement) continue;
      if (expectedPid !== undefined) assert.equal(Number(pid), expectedPid, 'unexpected backend');
      if (level === 'LOG') events.push(statement![1]);
      if (level === 'ERROR') {
        if (message.startsWith('42501: permission denied')) events.push('ERROR 42501');
        else {
          assert.equal(message, '57014: canceling statement due to user request');
          events.push('ERROR ' + message);
        }
      }
      if (level === 'STATEMENT') events.push('STATEMENT ' + message);
    }
    return events;
  }
  return { take, size };
}
type Journal = ReturnType<typeof journal>;

export async function raw(driver: Driver, url: string, log: Journal) {
  // Construct the actual lazy builder inside a Drizzle transaction. Force it only after exit.
  let late!: () => Promise<{ n: number }[]>;
  let ping!: () => Promise<unknown>;
  let denied!: () => Promise<unknown>;
  const one = { n: sql<number>`1` };
  const source = sql`(values (1)) as sample(n)`;
  const read = sql`SELECT id FROM parity.items ORDER BY id`;
  async function observe() {
    const transaction = log.take();
    assert.equal(await ping(), 1);
    const escaped = log.take();
    assert.deepEqual(await late(), [{ n: 1 }]);
    const builder = log.take();
    await assert.rejects(denied());
    const denial = log.take();
    return { transaction, escaped, builder, denial };
  }
  if (driver === 'native') {
    const pool = createPool({ url, max: 1 });
    try {
      await drizzle({ client: pool }).transaction((tx) => {
        const q = tx.select(one).from(source);
        late = async () => await q;
        ping = async () => Object.values((await tx.execute(sql`SELECT 1`)).rows[0])[0];
        denied = async () => await tx.execute(read);
        return Promise.resolve();
      });
      return await observe();
    } finally {
      await pool.end();
    }
  }
  const runtime = ManagedRuntime.make(Pg.layer({ url: Redacted.make(url), maxConnections: 1 }));
  try {
    const db = await runtime.runPromise(makeWithDefaults());
    await runtime.runPromise(db.transaction((tx) =>
      Effect.sync(() => {
        const q = tx.select(one).from(source);
        late = () =>
          runtime.runPromise(Effect.gen(function* () {
            return yield* q;
          }));
        ping = () =>
          runtime.runPromise(Effect.gen(function* () {
            return Object.values((yield* tx.execute(sql`SELECT 1`)).rows[0])[0];
          }));
        denied = () =>
          runtime.runPromise(Effect.gen(function* () {
            yield* tx.execute(read);
          }));
      })
    ));
    return await observe();
  } finally {
    await runtime.dispose();
  }
}

export function surface(api: Native | Deferred) {
  assert.equal(Object.getPrototypeOf(api), null);
  assert(Object.isFrozen(api));
  assert.deepEqual(Reflect.ownKeys(api).sort(), ['append', 'ids', 'ping', 'wait']);
  for (const fn of Object.values(api)) {
    assert(Object.isFrozen(fn));
    assert.deepEqual(Reflect.ownKeys(fn).sort(), ['length', 'name']);
    assert.equal(fn.length, 0);
  }
}
async function evaluate(program: Effect.Effect<unknown, Fault>) {
  const result = await Effect.runPromiseExit(program);
  if (Exit.isFailure(result)) throw Option.getOrThrow(Cause.findErrorOption(result.cause));
  return result.value;
}
export function recorder(log: Journal) {
  const calls = new Map<string, () => Promise<unknown>>();
  const attempts: { stage: string; operation: string; code: string; serverBytes: number }[] = [];
  function capture(api: Native | Deferred, driver: Driver) {
    surface(api);
    for (const key of ['ping', 'ids', 'append', 'wait'] as const) {
      if (driver === 'native') {
        const native = api as Native;
        calls.set('handle.' + key, () => native[key]());
        calls.set('extracted.' + key, native[key]);
      } else {
        const effect = api as Deferred;
        const method = effect[key], program = method();
        calls.set('handle.' + key, () => evaluate(effect[key]()));
        calls.set('extracted.' + key, () => evaluate(method.call(null)));
        calls.set('deferred.' + key, () => evaluate(program));
      }
    }
  }
  async function refuse(stage: string) {
    assert(calls.size > 0);
    for (const [operation, call] of calls) {
      const before = log.size();
      await assert.rejects(call.call({ tenant: 'B' }), (error) => error === mismatch);
      const serverBytes = log.size() - before;
      assert.equal(serverBytes, 0);
      attempts.push({ stage, operation, code: mismatch.code, serverBytes });
    }
  }
  return { capture, refuse, attempts };
}
