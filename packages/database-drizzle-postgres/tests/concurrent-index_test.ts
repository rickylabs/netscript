import { assert, assertEquals, assertRejects } from '@std/assert';
import { DbError } from '@netscript/database/contracts';
import { commitConcurrentIndex } from '../src/adapters/concurrent-index.ts';
import type { PostgresClientPort } from '../src/ports/pool.ts';

const INDEX = { name: 'app.members_email', complete: true, sameTable: true, unique: false };
const STATEMENT = 'CREATE INDEX CONCURRENTLY IF NOT EXISTS members_email ON members (email)';

/** A connection that answers like PostgreSQL until `fail` throws for a statement. */
function connect(fail: (sql: string, params: readonly unknown[]) => void) {
  const sent: string[] = [];
  let closed = false;
  const client: PostgresClientPort = {
    rawConnection: {},
    backendPid: 1,
    get closed() {
      return closed;
    },
    inTransaction: false,
    query<Row>(sql: string, params: readonly unknown[] = []) {
      try {
        if (closed) throw new DbError('db.connection.unavailable');
        sent.push(sql.includes('set_config') ? `search_path=${params[0]}` : sql.trim());
        fail(sql, params);
      } catch (error) {
        return Promise.reject(error);
      }
      const rows: readonly unknown[] = sql.includes('current_setting')
        ? [{ path: '"$user", public' }]
        : sql.includes('to_regclass')
        ? [INDEX]
        : [];
      return Promise.resolve({ rows: rows as readonly Row[], rowCount: rows.length });
    },
    runInstrumented: (_name, _scope, work) => Promise.resolve(work()),
    destroy() {
      closed = true;
      return Promise.resolve();
    },
  };
  const run = (signal?: AbortSignal) =>
    commitConcurrentIndex({
      client,
      target: 'main',
      step: { namespace: 'app', id: '0002', digest: 'a'.repeat(64), statements: [STATEMENT] },
      statement: {
        action: 'create',
        index: 'members_email',
        table: 'members',
        unique: false,
        ifNotExists: true,
      },
      signal,
    });
  return { client, sent, run };
}

Deno.test('the statement runs between two transactions, and the entry follows the check', async () => {
  const { sent, run, client } = connect(() => {});
  await run();
  const short = sent.map((sql) =>
    sql.startsWith('search_path') ? sql : sql.split(/\s+/, 2).join(' ')
  );
  assertEquals(short, [
    'BEGIN',
    'CREATE SCHEMA',
    'SET LOCAL',
    'CREATE TABLE',
    'COMMIT',
    "SELECT pg_catalog.current_setting('search_path')",
    'search_path="app", pg_catalog',
    "SELECT pg_catalog.format('%I.%I',",
    'CREATE INDEX',
    "SELECT pg_catalog.format('%I.%I',",
    'INSERT INTO',
    'search_path="$user", public',
  ]);
  assertEquals(client.closed, false);
});

Deno.test('a connection lost after the statement leaves the outcome open', async () => {
  const cut = connect((sql) => {
    if (sql.startsWith('INSERT')) throw new DbError('db.connection.unavailable');
  });
  const error = await assertRejects(() => cut.run(), DbError);
  assertEquals(error.code, 'db.tx.unknown_commit_outcome');
  assertEquals(
    error.message,
    'Migration app.0002: The statement is complete, but the migration may not be recorded. ' +
      'Apply again. The next run checks the index first.',
  );
  assertEquals((error.cause as DbError).code, 'db.connection.unavailable');
});

Deno.test('a session that keeps the search path of the migration is not used again', async () => {
  const stuck = connect((sql, [path]) => {
    if (sql.includes('set_config') && path !== '"app", pg_catalog') {
      throw new DbError('db.connection.timeout');
    }
  });
  await stuck.run();
  assert(stuck.client.closed);
});

Deno.test('a cancelled statement gives up its session', async () => {
  const cancel = new AbortController();
  const slow = connect((sql) => {
    if (sql === STATEMENT) {
      cancel.abort();
      throw new DbError('db.connection.timeout');
    }
  });
  const error = await assertRejects(() => slow.run(cancel.signal), DOMException);
  assertEquals(error.name, 'AbortError');
  assert(slow.client.closed);
  assertEquals(slow.sent.at(-1), STATEMENT);
});

Deno.test('a run cancelled after the statement still says how to go on', async () => {
  const cancel = new AbortController();
  const late = connect((sql) => {
    if (sql.startsWith('INSERT')) {
      cancel.abort();
      throw new DbError('db.connection.unavailable');
    }
  });
  const error = await assertRejects(() => late.run(cancel.signal), DbError);
  assertEquals(error.code, 'db.tx.unknown_commit_outcome');
  assertEquals(error.nextAction, 'Apply again. The next run checks the index first.');
  assert(late.client.closed);
});
