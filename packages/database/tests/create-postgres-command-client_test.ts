import { assert, assertEquals, assertRejects, assertThrows } from '@std/assert';
import {
  createPostgresCommandClient,
  createPostgresCommandOutboxRelayStore,
  createPostgresCommandStore,
  createPostgresOutboxNotifier,
  type PostgresCommandClient,
} from '../commands-postgres.ts';
import { CommandStoreError } from '../commands.ts';
import { DbError } from '../src/contracts/mod.ts';
import {
  createBoundPostgresCommandClient,
  type PostgresCommandPoolLike,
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

Deno.test('createBoundPostgresCommandClient enforces callback reentry, post-settlement expiry, maxWait, and transaction deadline', async () => {
  const statements: string[] = [];
  const rawTx = {
    unsafe(query: string) {
      statements.push(query);
      return Promise.resolve(Object.assign([], { count: 1 }));
    },
  };

  // 1. Callback reentry refused.
  const reentrantPool: PostgresCommandPoolLike = {
    unsafe: () => Promise.resolve([]),
    async begin(_opts, cb) {
      await cb(rawTx);
      return await cb(rawTx);
    },
    end: () => Promise.resolve(),
  };
  await using reentrant = createBoundPostgresCommandClient(() => reentrantPool);
  await assertRejects(
    () => reentrant.transactions.$transaction(() => Promise.resolve('ok')),
    TypeError,
    'reentry',
  );

  // 2. Post-settlement handle expiry (both commit and rollback) + SET LOCAL timeouts.
  const normalPool: PostgresCommandPoolLike = {
    unsafe: () => Promise.resolve([]),
    begin: (_opts, cb) => cb(rawTx),
    end: () => Promise.resolve(),
  };
  await using normal = createBoundPostgresCommandClient(() => normalPool);
  let escaped: PostgresCommandClient | undefined;
  await normal.transactions.$transaction(async (tx) => {
    escaped = tx;
    await tx.$queryRawUnsafe('SELECT 1');
  }, { timeout: 500 });
  assert(statements.includes("SET LOCAL statement_timeout = '500ms'"));
  assert(statements.includes("SET LOCAL idle_in_transaction_session_timeout = '500ms'"));
  assert(escaped !== undefined);
  await assertRejects(() => escaped!.$queryRawUnsafe('SELECT 1'), TypeError, 'inactive');
  await assertRejects(() => escaped!.$executeRawUnsafe('SELECT 1'), TypeError, 'inactive');

  let escapedRollback: PostgresCommandClient | undefined;
  await assertRejects(
    () =>
      normal.transactions.$transaction((tx) => {
        escapedRollback = tx;
        return Promise.reject(new Error('boom'));
      }),
    Error,
    'boom',
  );
  await assertRejects(() => escapedRollback!.$queryRawUnsafe('SELECT 1'), TypeError, 'inactive');

  // 3. maxWait aborts waiting admission before work runs, and late pool entry rolls back without calling work.
  const releaseAdmission = Promise.withResolvers<void>();
  let lateAdmissionError: unknown;
  let workCalls = 0;
  const congestedPool: PostgresCommandPoolLike = {
    unsafe: () => Promise.resolve([]),
    async begin(_opts, cb) {
      await releaseAdmission.promise;
      try {
        return await cb(rawTx);
      } catch (error) {
        lateAdmissionError = error;
        throw error;
      }
    },
    end: () => Promise.resolve(),
  };
  await using congested = createBoundPostgresCommandClient(() => congestedPool);
  const waitErr = await assertRejects(
    () =>
      congested.transactions.$transaction(() => {
        workCalls++;
        return Promise.resolve('never');
      }, { maxWait: 20 }),
    DbError,
  );
  assertEquals(waitErr.code, 'db.connection.timeout');
  releaseAdmission.resolve();
  await new Promise((r) => setTimeout(r, 15));
  assertEquals(workCalls, 0);
  assert(lateAdmissionError instanceof DbError);
  assertEquals(lateAdmissionError.code, 'db.connection.timeout');

  // 4. Overall transaction timeout aborts an idle callback even when no SQL statement is executing.
  let idleTimer: ReturnType<typeof setTimeout> | undefined;
  let capturedIdleTx: PostgresCommandClient | undefined;
  const idleErr = await assertRejects(
    () =>
      normal.transactions.$transaction((tx) => {
        capturedIdleTx = tx;
        return new Promise((resolve) => {
          idleTimer = setTimeout(() => resolve('too-late'), 500);
        });
      }, { timeout: 25 }),
    DbError,
  );
  if (idleTimer !== undefined) clearTimeout(idleTimer);
  assertEquals(idleErr.code, 'db.connection.timeout');
  assert(capturedIdleTx !== undefined);
  await assertRejects(() => capturedIdleTx!.$queryRawUnsafe('SELECT 1'), DbError);
});
