import { assert, assertEquals, assertRejects } from '@std/assert';
import { stub } from '@std/testing/mock';
import { FakeTime } from '@std/testing/time';
import { acquireMigrationLock } from '../src/adapters/migration-lock.ts';
import type { PostgresClientPort } from '../src/ports/pool.ts';

/** A connection whose lock another runner holds until `free` says otherwise. */
function waiting(free: () => boolean, onSettings: () => void = () => {}): PostgresClientPort {
  return {
    rawConnection: {},
    backendPid: 1,
    closed: false,
    inTransaction: false,
    query<Row>(sql: string) {
      if (sql.includes('pg_settings')) onSettings();
      const rows: readonly unknown[] = sql.includes('try_advisory') ? [{ locked: free() }] : [];
      return Promise.resolve({ rows: rows as readonly Row[], rowCount: rows.length });
    },
    commit: () => Promise.resolve({ outcome: 'committed' }),
    rollback: () => Promise.resolve(true),
    runInstrumented: (_name, _scope, work) => Promise.resolve(work()),
    destroy: () => Promise.resolve(),
  };
}

Deno.test('a runner asks as often after a long wait as after a short one', async () => {
  using time = new FakeTime();
  const chances = [0, 1, 0.5, 0, 1];
  using _random = stub(Math, 'random', () => chances.shift() ?? 0);
  const asked: number[] = [];
  const start = Date.now();
  const client = waiting(() => asked.push(Date.now() - start) > 5);
  const run = acquireMigrationLock(client, [1, 2], 'main');
  for (let i = 0; i < 20 && asked.length < 6; i++) await time.nextAsync();
  await run;
  assertEquals(asked, [0, 50, 550, 825, 875, 1375]);
});

Deno.test('a run cancelled between two questions does not wait any longer', async () => {
  using _time = new FakeTime();
  const cancel = new AbortController();
  const client = waiting(() => false, () => cancel.abort());
  // The clock stands still, so a pause would never end.
  const error = await assertRejects(
    () => acquireMigrationLock(client, [1, 2], 'main', cancel.signal),
    DOMException,
  );
  assertEquals(error.name, 'AbortError');
  assert(cancel.signal.aborted);
});
