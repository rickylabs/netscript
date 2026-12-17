import { assertEquals, assertRejects, assertStrictEquals, assertThrows } from '@std/assert';
import { getGlobalTracingHelper } from '@prisma/instrumentation-contract';
import { disablePrismaTracing, enablePrismaTracing } from '../prisma-tracing.ts';
import { CommandRecoveryConfigurationError } from '../commands.ts';
import {
  createPostgresCommandOutboxRelayStore,
  createPostgresOutboxNotifier,
  createPostgresRelayListener,
  type PostgresCommandClient,
  type PostgresCommandRecoveryOptions,
  type TransactionClientPort,
} from '../commands-postgres.ts';

Deno.test('both relay modes name the Prisma bridge before issuing SQL on a root-like callback', async () => {
  let queries = 0;
  const client = {
    $transaction() {
      throw new Error('nested transaction');
    },
    $queryRawUnsafe(): never {
      queries++;
      throw new Error('unexpected SQL');
    },
    $executeRawUnsafe(): never {
      queries++;
      throw new Error('unexpected SQL');
    },
  };
  const transactions: TransactionClientPort<PostgresCommandClient> = {
    $transaction: (work) => work(client),
  };
  const options = { transactionTimeoutMs: 5000 };
  const legacy = createPostgresCommandOutboxRelayStore(transactions, options);
  const recovery = createPostgresCommandOutboxRelayStore(transactions, {
    ...options,
    recovery: true,
    root: client,
  });
  const claim = { limit: 1, leaseMs: 5000, claimToken: 'one' };
  const hint = 'prismaTransactions(prisma) from @netscript/database/commands/prisma';
  await assertRejects(() => legacy.claim({ ...claim, now: new Date() }), TypeError, hint);
  await assertRejects(
    () => recovery.claimDue({ ...claim, maxRecoveries: 1 }, new AbortController().signal),
    CommandRecoveryConfigurationError,
    hint,
  );
  assertEquals(queries, 0);
});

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

Deno.test('nextDue confirms exactly one compatible migrated empty result after cancellation checks', async () => {
  const empty = { migrated: true, compatible: true, deliveryInMs: null, pendingInMs: null };
  const failure = new Error('database unavailable');
  let observed = '';
  let confirmed = 0;
  let calls = 0;
  let result: unknown;
  const root = {
    $transaction(): never {
      throw new Error('unexpected transaction');
    },
    $queryRawUnsafe<T>(sql: string): Promise<T> {
      assertEquals(sql, observed);
      calls++;
      return result === failure ? Promise.reject(failure) : Promise.resolve(result as T);
    },
  };
  const store = createPostgresCommandOutboxRelayStore(root, {
    transactionTimeoutMs: 5000,
    recovery: true,
    root,
  });
  const host = new AbortController();
  const read = () => store.nextDue('letters', host.signal);
  enablePrismaTracing();
  try {
    Object.assign(getGlobalTracingHelper()!, {
      netscriptObserveNextDue<T>(sql: string, run: (empty: () => void) => Promise<T>) {
        observed = sql;
        return run(() => {
          confirmed++;
        });
      },
    });
    for (
      const rows of [
        [{ ...empty, deliveryInMs: 0 }],
        [{ ...empty, deliveryInMs: 5000 }],
        [{ ...empty, pendingInMs: 1 }],
        [{ ...empty, pendingInMs: 0 }],
        [{ ...empty, migrated: 'true' }],
        [{ ...empty, compatible: 1 }],
        [{ ...empty, deliveryInMs: undefined }],
        [empty, empty],
      ]
    ) {
      result = rows;
      await read();
    }
    result = [];
    await assertRejects(read, TypeError);
    result = [{ ...empty, migrated: false }];
    await assertRejects(read, CommandRecoveryConfigurationError, 'migration');
    result = [{ ...empty, compatible: false }];
    await assertRejects(read, CommandRecoveryConfigurationError, 'policy');
    result = failure;
    assertStrictEquals(await assertRejects(read), failure);
    result = [empty];
    const cancelled = read();
    host.abort();
    assertStrictEquals(await assertRejects(() => cancelled), host.signal.reason);
    await assertRejects(read, DOMException);
    assertEquals(confirmed, 0);
    assertEquals(calls, 13);
    assertEquals(await store.nextDue(null, new AbortController().signal), {
      deliveryInMs: null,
      pendingInMs: null,
    });
    assertEquals(confirmed, 1);
    assertEquals(calls, 14);
  } finally {
    disablePrismaTracing();
  }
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

Deno.test('stop during the root query cannot conceal migration, policy or database errors', async () => {
  for (const state of ['migration', 'policy', 'database', 'compatible']) {
    const host = new AbortController();
    const root = {
      $transaction(): never {
        throw new Error('unexpected transaction');
      },
      $queryRawUnsafe<T>(): Promise<T> {
        host.abort();
        if (state === 'database') return Promise.reject(new Error('database unavailable'));
        return Promise.resolve([{
          migrated: state !== 'migration',
          compatible: state !== 'policy',
          deliveryInMs: null,
          pendingInMs: null,
        }] as T);
      },
    };
    const store = createPostgresCommandOutboxRelayStore(root, {
      transactionTimeoutMs: 5000,
      root,
      recovery: true,
    });
    const query = () => store.nextDue('letters', host.signal);
    if (state === 'compatible') await assertRejects(query, DOMException);
    else await assertRejects(query, Error, state);
  }
});

Deno.test({
  name: 'cancelling a PostgreSQL subscription during startup preserves the host reason',
  ignore: Deno.build.os === 'windows',
  async fn() {
    // Hold the startup handshake open until the listener has really connected.
    const socket = await Deno.makeTempDir();
    const url = new URL('postgres://postgres@localhost/postgres');
    url.searchParams.set('host', socket);
    url.searchParams.set('port', '5432');
    try {
      using server = Deno.listen({ transport: 'unix', path: socket + '/.s.PGSQL.5432' });
      const host = new AbortController();
      const listener = createPostgresRelayListener({
        connectionString: url.href,
        channel: 'events',
      });
      const result = listener.listen(() => {}, host.signal);
      using client = await Promise.race([
        server.accept(),
        result.then(() => {
          throw new Error('Subscription resolved without a handshake');
        }),
      ]);
      host.abort(new Error('host shutdown'));
      client.close();
      const error = await assertRejects(() => result);
      assertStrictEquals(error, host.signal.reason);
    } finally {
      await Deno.remove(socket, { recursive: true });
    }
  },
});

Deno.test('invalid listener configuration omits connection details', () => {
  const error = assertThrows(
    () =>
      createPostgresRelayListener({
        connectionString: 'postgres://fixture:test-sentinel@localhost:99999/db',
        channel: 'test',
      }),
    TypeError,
    'PostgreSQL relay connection string required',
  );
  assertEquals(error.cause, undefined);
  assertEquals(String(error.stack).includes('test-sentinel'), false);
});
