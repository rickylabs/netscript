import { assert, assertEquals, assertRejects, assertStrictEquals, assertThrows } from '@std/assert';
import {
  createPostgresCommandClient,
  createPostgresCommandOutboxRelayStore,
  createPostgresCommandStore,
  createPostgresOutboxNotifier,
  type PostgresCommandClient,
} from '../commands-postgres.ts';
import { CommandStoreError } from '../commands.ts';
import { type DbDriverErrorMapper, DbError } from '../src/contracts/mod.ts';
import {
  createBoundPostgresCommandClient,
  type PostgresCommandSession,
  type PostgresCommandStatement,
} from '../src/commands/adapters/create-postgres-command-client.ts';

Deno.test('createPostgresCommandClient opens no connection on construction and closes idempotently', async () => {
  // Unreachable port proves construction is strictly lazy and never opens a socket.
  const client = createPostgresCommandClient({
    connectionString: 'postgres://postgres:postgres@127.0.0.1:1/unreachable',
    max: 4,
    connectTimeoutSeconds: 2,
    searchPath: 'ns_sagas, public',
  });
  // Wiring command store, relay recovery store, and notifier also opens no sockets.
  const store = createPostgresCommandStore(client.transactions, { transactionTimeoutMs: 5000 });
  const relay = createPostgresCommandOutboxRelayStore(client.transactions, {
    transactionTimeoutMs: 5000,
    recovery: true,
    root: client.root,
  });
  const notifier = createPostgresOutboxNotifier(client.root, 'events');
  assertEquals(store.capabilities.provider, 'postgres');
  assertEquals(typeof relay.nextDue, 'function');
  assertEquals(notifier.dropped, 0);

  await notifier.close();
  await client.close();
  await client.close();
  await client[Symbol.asyncDispose]();
});

Deno.test('createPostgresCommandClient validates options and searchPath strictly', () => {
  assertThrows(
    () =>
      createPostgresCommandClient({
        connectionString: 'postgres://postgres:postgres@localhost:5432/app',
        searchPath: 'ns_sagas; DROP TABLE users;--',
      }),
    TypeError,
    'searchPath',
  );
  assertThrows(
    () =>
      createPostgresCommandClient({
        connectionString: 'postgres://postgres:postgres@localhost:5432/app',
        searchPath: '   ',
      }),
    TypeError,
    'searchPath',
  );
  assertThrows(
    () =>
      createPostgresCommandClient({
        connectionString: 'postgres://postgres:postgres@localhost:5432/app',
        max: 0,
      }),
    RangeError,
    'max',
  );
  assertThrows(
    () =>
      createPostgresCommandClient({
        database: 'app',
      }),
    TypeError,
    'connectionString',
  );
  assertThrows(
    () =>
      createPostgresCommandClient({
        host: '127.0.0.1',
        database: '   ',
      }),
    TypeError,
    'database',
  );
});

Deno.test('createPostgresCommandClient rejects Snapshot isolation, invalid bounds, and post-close operations as non-retryable', async () => {
  const client = createPostgresCommandClient({
    connectionString: 'postgres://postgres:postgres@127.0.0.1:1/unreachable',
  });
  await assertRejects(
    () =>
      client.transactions.$transaction(() => Promise.resolve(1), {
        isolationLevel: 'Snapshot',
      }),
    TypeError,
    'Snapshot',
  );
  await assertRejects(
    () =>
      client.transactions.$transaction(() => Promise.resolve(1), {
        timeout: 0,
      }),
    TypeError,
    'timeout',
  );
  await assertRejects(
    () =>
      client.transactions.$transaction(() => Promise.resolve(1), {
        maxWait: 0,
      }),
    TypeError,
    'maxWait',
  );

  await client.close();

  await assertRejects(
    () => client.root.$queryRawUnsafe('SELECT 1'),
    TypeError,
    'closed',
  );
  const store = createPostgresCommandStore(client.transactions, { transactionTimeoutMs: 5000 });
  const error = await assertRejects(
    () => store.transaction({ receiptClaimWaitMs: 25 }, () => Promise.resolve(1)),
    CommandStoreError,
  );
  // Intentional local close must NEVER be misclassified as retryable admission failure.
  assertEquals(error.failure, { kind: 'store_failure', retryable: false, phase: 'begin' });
});

/** A client on a driver that follows `script`. Nothing as an answer means one row and the tag. */
function connect(
  script: (sql: string) => unknown = () => {},
  options: { readonly mapError?: DbDriverErrorMapper; readonly unsent?: boolean } = {},
) {
  const sent: string[] = [];
  let cancelled = 0;
  let released = 0;
  function start<T>(work: () => Promise<T>) {
    return Object.assign(work(), {
      cancel: () => Promise.resolve(void cancelled++),
    });
  }
  const unsafe = (sql: string): PostgresCommandStatement =>
    Object.assign(
      start(async () => {
        sent.push(sql);
        const answer = await script(sql);
        return Object.assign([{ id: 1 }], { count: 1, command: sql.split(' ', 1)[0] }, answer);
      }),
      { state: options.unsent ? null : {} },
    );
  const session: PostgresCommandSession = { unsafe, release: () => void released++ };
  const client = createBoundPostgresCommandClient(() => ({
    unsafe,
    reserve: () => start(async () => (await script('RESERVE'), session)),
    end: () => Promise.resolve(),
  }), { mapError: options.mapError, rollbackWaitMs: 5 });
  return {
    client,
    transaction: client.transactions.$transaction,
    sent,
    cancelled: () => cancelled,
    released: () => released,
  };
}

/** An error as the driver `postgres` reports an answer of the server. */
function refusal(code: string, message = PRIVATE_TEXT, fields: object = {}): Error {
  return Object.assign(new Error(message), {
    name: 'PostgresError',
    severity: 'ERROR',
    code,
    query: PRIVATE_TEXT,
    ...fields,
  });
}

const PRIVATE_TEXT = 'private-text-of-the-server';
const silence = () => new Promise(() => {});

function assertSanitized(error: unknown): asserts error is DbError {
  assert(error instanceof DbError);
  assertEquals(error.cause, undefined);
  assertEquals(error.message, error.code);
  assert(!Deno.inspect(error, { showHidden: true }).includes(PRIVATE_TEXT));
}

Deno.test('a transaction of the command client sets its limits and ends with its callback', async () => {
  const { transaction, sent, released } = connect();
  let escaped: PostgresCommandClient | undefined;
  const result = await transaction(async (tx) => {
    escaped = tx;
    assertEquals(await tx.$queryRawUnsafe('SELECT 1'), [{ id: 1 }]);
    return await tx.$executeRawUnsafe('UPDATE items SET id = 1');
  }, { timeout: 500, isolationLevel: 'RepeatableRead' });
  assertEquals(result, 1);
  assertEquals(sent.splice(0), [
    'BEGIN ISOLATION LEVEL repeatable read',
    "SET LOCAL statement_timeout = '500ms'",
    "SET LOCAL idle_in_transaction_session_timeout = '500ms'",
    'SELECT 1',
    'UPDATE items SET id = 1',
    'COMMIT',
  ]);
  await assertRejects(() => escaped!.$queryRawUnsafe('SELECT 1'), TypeError, 'inactive');

  const reason = new Error('of the application');
  const caught = await assertRejects(() =>
    transaction((tx) => {
      escaped = tx;
      return Promise.reject(reason);
    })
  );
  assertStrictEquals(caught, reason);
  assertEquals(sent, ['BEGIN ISOLATION LEVEL read committed', 'ROLLBACK']);
  await assertRejects(() => escaped!.$executeRawUnsafe('SELECT 1'), TypeError, 'inactive');
  assertEquals(released(), 2);
});

Deno.test('a caller that waits too long for a connection gets a timeout and the pool its connection', async () => {
  const admission = Promise.withResolvers<void>();
  const { transaction, sent, cancelled, released } = connect((sql) =>
    sql === 'RESERVE' ? admission.promise : undefined
  );
  let calls = 0;
  const error = await assertRejects(
    () => transaction(() => Promise.resolve(calls++), { maxWait: 5 }),
    DbError,
  );
  assertEquals([error.code, cancelled()], ['db.connection.timeout', 1]);
  admission.resolve();
  await new Promise((resolve) => setTimeout(resolve, 0));
  assertEquals([released(), calls, sent], [1, 0, []]);
});

Deno.test('the deadline of a transaction covers its callback and its COMMIT', async () => {
  const idle = connect();
  let captured: PostgresCommandClient | undefined;
  const late = await assertRejects(
    () =>
      idle.transaction((tx) => {
        captured = tx;
        return silence();
      }, { timeout: 10 }),
    DbError,
  );
  assertEquals(late.code, 'db.connection.timeout');
  assertEquals(idle.sent.at(-1), 'ROLLBACK');
  assertStrictEquals(await assertRejects(() => captured!.$queryRawUnsafe('SELECT 1')), late);

  const quiet = connect((sql) => sql === 'COMMIT' ? silence() : undefined);
  const unknown = await assertRejects(
    () => quiet.transaction(() => Promise.resolve(1), { timeout: 10 }),
    DbError,
  );
  assertEquals([unknown.code, unknown.retryable], ['db.tx.unknown_commit_outcome', false]);
  assertEquals([quiet.cancelled(), quiet.released()], [1, 1]);
});

Deno.test('a ROLLBACK without an answer keeps the error of the application', async () => {
  const lost = Object.assign(new Error('closed'), { code: 'CONNECTION_CLOSED' });
  for (const answer of [silence, () => Promise.reject(lost)]) {
    const { transaction, released } = connect((sql) => sql === 'ROLLBACK' ? answer() : undefined);
    const reason = new Error('of the application');
    assertStrictEquals(
      await assertRejects(() => transaction(() => Promise.reject(reason))),
      reason,
    );
    assertEquals(released(), 1);
  }
});

Deno.test('the answer to COMMIT decides about the result of a command transaction', async () => {
  const lost = Object.assign(new Error(PRIVATE_TEXT), { code: 'CONNECTION_CLOSED' });
  const cases: ReadonlyArray<readonly [answer: Error, code: string, sqlState?: string]> = [
    [refusal('P0001'), 'db.query.failed', 'P0001'],
    [refusal('Z1234'), 'db.query.failed', 'Z1234'],
    [refusal('55P03'), 'db.connection.timeout', '55P03'],
    [refusal('40001'), 'db.tx.serialization_failure', '40001'],
    [refusal('23505'), 'db.constraint.unique', '23505'],
    [lost, 'db.tx.unknown_commit_outcome'],
  ];
  for (const [answer, code, sqlState] of cases) {
    const { transaction } = connect((sql) => {
      if (sql === 'COMMIT') throw answer;
    });
    const error = await assertRejects(() => transaction(() => Promise.resolve(1)));
    assertSanitized(error);
    assertEquals([error.code, error.sqlState], [code, sqlState]);
  }

  const unsent = connect((sql) => {
    if (sql === 'COMMIT') throw lost;
  }, { unsent: true });
  const error = await assertRejects(() => unsent.transaction(() => Promise.resolve(1)), DbError);
  assertEquals(error.code, 'db.connection.unavailable');
});

Deno.test('a COMMIT that PostgreSQL answers with ROLLBACK rejects with the failed statement', async () => {
  const script = (sql: string) => {
    if (sql === 'first') throw refusal('23505', PRIVATE_TEXT, { constraint_name: 'items_pk' });
    if (sql === 'second') throw refusal('25P02');
    return sql === 'COMMIT' ? { command: 'ROLLBACK' } : undefined;
  };
  const { transaction } = connect(script);
  const caught: unknown[] = [];
  const error = await assertRejects(() =>
    transaction(async (tx) => {
      for (const sql of ['first', 'second']) {
        await tx.$queryRawUnsafe(sql).catch((reason) => caught.push(reason));
      }
      return 1;
    })
  );
  assertSanitized(error);
  assertStrictEquals(error, caught[0]);
  assertEquals([error.sqlState, error.constraint], ['23505', 'items_pk']);

  // The callback can also abort the transaction without a failed statement.
  const bare = await assertRejects(() => connect(script).transaction(() => Promise.resolve(1)));
  assertSanitized(bare);
  assertEquals(bare.code, 'db.query.failed');
});

Deno.test('the hook of the command client sees each failure once, with its phase', async () => {
  const seen: string[] = [];
  const replaced = new Error('of the application');
  const mapError: DbDriverErrorMapper = (raw, { phase, defaultError }) => {
    const message = raw instanceof Error ? raw.message : '';
    seen.push(`${phase} ${defaultError.sqlState ?? defaultError.code} ${message}`);
    return replaced;
  };
  const cancelled = 'canceling statement due to user request';
  const run = async (
    script: (sql: string) => unknown,
    work: (tx: PostgresCommandClient) => Promise<unknown> = () => Promise.resolve(1),
    options = {},
  ) => {
    const { client } = connect(script, { mapError });
    assertStrictEquals(
      await assertRejects(() => client.transactions.$transaction(work, options)),
      replaced,
    );
  };
  const failing = (statement: string, error: Error) => (sql: string) => {
    if (sql.startsWith(statement)) throw error;
  };
  await run((sql) => sql === 'RESERVE' ? silence() : undefined, undefined, { maxWait: 5 });
  await run(failing('BEGIN', refusal('57P03', 'starting up')));
  await run(failing('SELECT', refusal('57014', cancelled)), (tx) => tx.$queryRawUnsafe('SELECT 1'));
  await run(() => {}, silence, { timeout: 5 });
  await run(failing('COMMIT', refusal('P0001', 'deferred')));
  await run(failing('COMMIT', Object.assign(new Error('closed'), { code: 'CONNECTION_CLOSED' })));
  const { client } = connect(failing('SELECT', refusal('42P01', 'missing')), { mapError });
  assertStrictEquals(await assertRejects(() => client.root.$queryRawUnsafe('SELECT 1')), replaced);
  assertEquals(seen, [
    'acquire db.connection.timeout Connection pool wait timed out',
    'begin 57P03 starting up',
    `query 57014 ${cancelled}`,
    'transaction db.connection.timeout Transaction deadline exceeded',
    'commit P0001 deferred',
    'commit db.tx.unknown_commit_outcome closed',
    'query 42P01 missing',
  ]);
});

Deno.test('an answer of the hook that is no error of the application gives the sanitized error', async () => {
  assertThrows(
    () =>
      createPostgresCommandClient({
        connectionString: 'postgres://app@localhost:5432/app',
        mapError: 'text' as never,
      }),
    TypeError,
    'mapError',
  );
  const answers: ReadonlyArray<(raw: unknown) => unknown> = [
    (raw) => raw,
    () => {
      throw new Error('of the hook');
    },
    () => Promise.reject(new Error('of the hook')),
    () => 'text',
    () => undefined,
  ];
  for (const answer of answers) {
    const { transaction } = connect((sql) => {
      if (sql === 'SELECT 1') throw refusal('23505');
    }, { mapError: answer as DbDriverErrorMapper });
    const error = await assertRejects(() => transaction((tx) => tx.$queryRawUnsafe('SELECT 1')));
    assertSanitized(error);
    assertEquals(error.code, 'db.constraint.unique');
  }
});
