import { assertEquals, assertRejects, assertThrows } from '@std/assert';
import {
  createPostgresCommandOutboxRelayStore,
  createPostgresOutboxNotifier,
  createPostgresRelayListener,
  type PostgresCommandClient,
  type PostgresCommandRecoveryOptions,
  type TransactionClientPort,
} from '../commands-postgres.ts';

Deno.test('recovery nextDue uses one root query and rejects unapplied schema before claiming', async () => {
  let calls = 0;
  const root = {
    $queryRawUnsafe<T>(): Promise<T> {
      calls++;
      return Promise.reject(Object.assign(new Error(), { code: '42703' }));
    },
    $transaction(): never {
      throw new Error('unexpected transaction');
    },
  };
  const store = createPostgresCommandOutboxRelayStore(root, {
    transactionTimeoutMs: 5000,
    root,
    recovery: true,
  });
  const signal = new AbortController().signal;
  await assertRejects(() => store.nextDue(null, signal), Error, 'migration');
  await assertRejects(() => store.nextDue('é'.repeat(65), signal), TypeError);
  await assertRejects(() => store.nextDue(null, AbortSignal.abort()));
  assertEquals(calls, 1);
});

Deno.test('notifier coalesces one in-flight and one pending hint, closes before pool disposal', async () => {
  const query = Promise.withResolvers<never>();
  const args: unknown[][] = [];
  const root: PostgresCommandRecoveryOptions['root'] = {
    $transaction() {
      throw new Error('transaction opened');
    },
    $queryRawUnsafe<T>(sql: string, ...values: unknown[]): Promise<T> {
      args.push([sql, ...values]);
      return query.promise;
    },
  };
  for (const channel of ['', 'a'.repeat(64), 'bad"channel', '1column', 'a.b']) {
    assertThrows(() => createPostgresOutboxNotifier(root, channel), TypeError);
    assertThrows(
      () => createPostgresRelayListener({ connectionString: 'postgres://localhost/db', channel }),
      TypeError,
    );
  }
  const notify = createPostgresOutboxNotifier(root, 'events');
  const signal = new AbortController().signal;
  const first = notify(signal);
  const second = notify(signal);
  assertEquals(second === notify(signal), true);
  await Promise.resolve();
  assertEquals(args.length, 1);
  query.reject(new Error('database unavailable'));
  await Promise.all([first, second]);
  await notify.close();
  await notify(signal);
  assertEquals(args.length, 2);
  assertEquals(notify.dropped, 2);
  assertEquals(args.map((args) => args.slice(1)), [['events'], ['events']]);
});

Deno.test('a timed-out notifier keeps its physical slot until the query finishes', async () => {
  const gate = Promise.withResolvers<never>();
  let calls = 0;
  const notify = createPostgresOutboxNotifier({
    $transaction() {
      throw new Error('transaction opened');
    },
    $queryRawUnsafe() {
      calls++;
      return gate.promise;
    },
  }, 'events');
  const signal = new AbortController().signal;
  await notify(signal);
  const pending = notify(signal);
  let closed = false;
  const closing = notify.close().then(() => {
    closed = true;
  });
  await pending;
  assertEquals([calls, closed], [1, false]);
  gate.reject(new Error('disconnected'));
  await closing;
  assertEquals([calls, closed, notify.dropped], [1, true, 2]);
});

// Compile the old and new surfaces together. Callback clients cannot be roots.
function contracts(
  bridge: TransactionClientPort<PostgresCommandClient>,
  tx: PostgresCommandClient,
) {
  const options = { transactionTimeoutMs: 5000 };
  const legacy = createPostgresCommandOutboxRelayStore(bridge, options);
  // @ts-expect-error Legacy consumers cannot accidentally select the recovery protocol.
  legacy.nextDue(null, new AbortController().signal);
  // @ts-expect-error The callback client cannot own autocommit due checks.
  createPostgresCommandOutboxRelayStore(bridge, { ...options, recovery: true, root: tx });
  // @ts-expect-error Only a root client can notify after commit.
  createPostgresOutboxNotifier(tx, 'events');
}
void contracts;

Deno.test('same-turn notifier close drops scheduled and coalesced hints before physical dispatch', async () => {
  let calls = 0;
  const notify = createPostgresOutboxNotifier({
    $transaction() {
      throw new Error('unexpected transaction');
    },
    $queryRawUnsafe() {
      calls++;
      return Promise.reject(new Error('unexpected dispatch'));
    },
  }, 'events');
  const signal = new AbortController().signal;
  const done = [notify(signal), notify(signal), notify(signal), notify.close(), notify.close()];
  await Promise.all(done);
  assertEquals([calls, notify.dropped], [0, 2]);
});
