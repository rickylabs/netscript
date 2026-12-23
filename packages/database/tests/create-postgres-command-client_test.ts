import { assertEquals, assertRejects, assertThrows } from '@std/assert';
import {
  createPostgresCommandClient,
  createPostgresCommandOutboxRelayStore,
  createPostgresCommandStore,
  createPostgresOutboxNotifier,
} from '../commands-postgres.ts';
import { CommandStoreError } from '../commands.ts';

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

Deno.test('createPostgresCommandClient rejects Snapshot isolation and post-close operations as non-retryable', async () => {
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
