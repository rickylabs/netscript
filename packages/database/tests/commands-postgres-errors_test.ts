import { assertEquals, assertInstanceOf, assertRejects, assertStrictEquals } from '@std/assert';
import { FakeTime } from 'jsr:@std/testing@1/time';
import { DbError } from '../src/contracts/mod.ts';
import { postgresCommandCode } from '../src/commands/adapters/postgres-command-errors.ts';
import { CommandStoreError } from '../commands.ts';
import {
  createPostgresCommandStore,
  type PostgresCommandClient,
  type ReceiptClaim,
} from '../commands-postgres.ts';

// Structurally identical to `postgres` (`postgres@4.3.0`) wire errors and Drizzle wrappers,
// matched by authentic driver/adapter shape rather than a single module instance.
class PostgresWireError extends Error {
  override name = 'PostgresError';
  severity: string;
  code: string;
  constructor(code: string, severity = 'ERROR') {
    super(`postgres ${code}`);
    this.severity = severity;
    this.code = code;
  }
}

class DrizzleQueryError extends Error {
  override name = 'DrizzleQueryError';
  override cause: unknown;
  constructor(cause: unknown) {
    super('drizzle query failed');
    this.cause = cause;
  }
}

class PostgresDriverConnectionError extends Error {
  override name = 'PostgresError';
  code: string;
  constructor(code: string) {
    super(`driver ${code}`);
    this.code = code;
  }
}

const postgresError = (sqlstate: string) => new PostgresWireError(sqlstate);

const claim: ReceiptClaim = {
  id: 'r1',
  scope: 's',
  commandName: 'c',
  commandVersion: 1,
  keyHash: 'k',
  requestHash: 'h',
  actorKind: 'system',
  actorSubject: 'worker',
  correlationId: 'corr',
  createdAt: new Date(0),
};

/** Root whose claim INSERT fails with `insertError`, or whose commit fails with `commitError`. */
function root(failure: { insertError?: unknown; commitError?: unknown }) {
  const business: PostgresCommandClient = {
    $queryRawUnsafe<T>(sql: string): Promise<T> {
      if (sql.includes('current_setting')) return Promise.resolve([{ value: '0' }] as T);
      if (sql.startsWith('INSERT') && 'insertError' in failure) {
        return Promise.reject(failure.insertError);
      }
      return Promise.resolve([{ id: 'r1' }] as T);
    },
    $executeRawUnsafe: () => Promise.resolve(1),
  };
  return {
    async $transaction<R>(work: (tx: PostgresCommandClient) => Promise<R>): Promise<R> {
      const value = await work(business);
      if ('commitError' in failure) throw failure.commitError;
      return value;
    },
  };
}

const store = (failure: { insertError?: unknown; commitError?: unknown }) =>
  createPostgresCommandStore(root(failure), { transactionTimeoutMs: 1000 });

for (
  const [label, error] of [
    ['PostgresError wire error', postgresError('55P03')],
    ['DrizzleQueryError wrapping PostgresError', new DrizzleQueryError(postgresError('55P03'))],
    [
      'DbError wrapping PostgresError',
      Object.assign(new DbError('db.connection.unavailable'), { cause: postgresError('55P03') }),
    ],
  ] as const
) {
  Deno.test(`authentic 55P03 ${label} is a busy claim`, async () => {
    const result = await store({ insertError: error }).transaction(
      { receiptClaimWaitMs: 25 },
      async (tx) => await tx.claimReceipt(claim),
    );
    assertEquals(result, { kind: 'busy', retryAfterMs: 25 });
  });
}

for (
  const [label, error] of [
    ['PostgresError 40001', postgresError('40001')],
    ['PostgresError 40P01', postgresError('40P01')],
    ['DrizzleQueryError wrapping 40001', new DrizzleQueryError(postgresError('40001'))],
    ['DbError db.tx.serialization_failure', new DbError('db.tx.serialization_failure')],
    ['DbError db.tx.deadlock_detected', new DbError('db.tx.deadlock_detected')],
  ] as const
) {
  Deno.test(`authentic ${label} at commit is a retryable store failure`, async () => {
    const failure = await assertRejects(
      () =>
        store({ commitError: error }).transaction(
          { receiptClaimWaitMs: 25 },
          () => Promise.resolve(1),
        ),
      CommandStoreError,
    );
    assertEquals(failure.failure, { kind: 'store_failure', retryable: true, phase: 'commit' });
    assertStrictEquals(failure.cause, error);
  });
}

for (
  const [label, error] of [
    ['an unrelated SQLSTATE', postgresError('23505')],
    ['an unnamed error carrying a SQLSTATE code', Object.assign(new Error('x'), { code: '40001' })],
    ['a Node EPERM error', Object.assign(new Error('eperm'), { code: 'EPERM' })],
    ['a Node EPIPE error', Object.assign(new Error('epipe'), { code: 'EPIPE' })],
    [
      'a PostgresError lookalike without severity',
      Object.assign(new Error('x'), { name: 'PostgresError', code: '40001' }),
    ],
    ['a plain object carrying a SQLSTATE code', {
      name: 'PostgresError',
      severity: 'ERROR',
      code: '40001',
    }],
    ['a thrown primitive', 'boom'],
    ['a thrown null', null],
  ] as const
) {
  Deno.test(`${label} at commit is a non-retryable store failure`, async () => {
    const failure = await assertRejects(
      () =>
        store({ commitError: error }).transaction(
          { receiptClaimWaitMs: 25 },
          () => Promise.resolve(1),
        ),
      CommandStoreError,
    );
    assertEquals(failure.failure, { kind: 'store_failure', retryable: false, phase: 'commit' });
  });
}

for (
  const [label, error] of [
    ['a SQLSTATE code', Object.assign(new Error('domain'), { code: '40001' })],
    ['a Node EPERM code', Object.assign(new Error('domain'), { code: 'EPERM' })],
    ['a Node EPIPE code', Object.assign(new Error('domain'), { code: 'EPIPE' })],
    [
      'a severity-less PostgresError lookalike',
      Object.assign(new Error('business'), {
        code: '40001',
        name: 'PostgresError',
      }),
    ],
    [
      'a non-Error plain object lookalike',
      { name: 'PostgresError', severity: 'ERROR', code: '40001' },
    ],
    [
      'a legacy Prisma-named lookalike',
      Object.assign(new Error('business'), {
        code: 'P2034',
        name: 'PrismaClientKnownRequestError',
        clientVersion: '7.10.0',
      }),
    ],
  ] as const
) {
  Deno.test(`business errors with ${label} pass through unclassified`, async () => {
    const thrown = await assertRejects(() =>
      store({}).transaction({ receiptClaimWaitMs: 25 }, () => Promise.reject(error))
    );
    assertStrictEquals(thrown, error);
  });
}

Deno.test('foreign-instance business-phase serialization failure is retryable', async () => {
  const error = postgresError('40001');
  const thrown = await assertRejects(() =>
    store({}).transaction({ receiptClaimWaitMs: 25 }, () => Promise.reject(error))
  );
  assertInstanceOf(thrown, CommandStoreError);
  assertEquals(thrown.failure, { kind: 'store_failure', retryable: true, phase: 'business' });
});

Deno.test('first receipt claim sets and restores the prior wait in two statements', async () => {
  const calls: { sql: string; values: unknown[] }[] = [];
  const business: PostgresCommandClient = {
    $queryRawUnsafe<T>(sql: string, ...values: unknown[]): Promise<T> {
      calls.push({ sql, values });
      return Promise.resolve((calls.length === 1 ? [{ value: '2s' }] : [{ id: claim.id }]) as T);
    },
    $executeRawUnsafe: () => Promise.resolve(1),
  };
  const commandStore = createPostgresCommandStore({
    $transaction: (work) => work(business),
  }, { transactionTimeoutMs: 5000 });
  await commandStore.transaction({ receiptClaimWaitMs: 25 }, async (tx) => {
    const decision = await tx.claimReceipt(claim);
    assertEquals(decision.kind, 'execute');
    assertEquals(calls.length, 2);
    assertEquals(calls[0].values, ['25ms']);
    assertEquals(calls[1].values.at(-1), '2s');
    await tx.completeReceipt({ receiptId: claim.id, responseJson: '{}', completedAt: new Date(1) });
  });
});

const request = { receiptClaimWaitMs: 25 };
const message = {
  id: 'event',
  executionId: claim.id,
  commandName: claim.commandName,
  commandVersion: claim.commandVersion,
  destination: 'worker',
  topic: 'job',
  payloadJson: '{}',
  dedupeKey: 'stable',
  correlationId: claim.correlationId,
  availableAt: claim.createdAt,
};
const completion = { receiptId: claim.id, responseJson: '{}', completedAt: new Date(1) };

Deno.test('combined completion hints once after commit even if the request aborts during commit', async () => {
  const requestController = new AbortController();
  const hints: boolean[] = [];
  let committed = false;
  const business: PostgresCommandClient = {
    $queryRawUnsafe<T>(sql: string): Promise<T> {
      const row = sql.includes('current_setting')
        ? { value: '0' }
        : sql.startsWith('INSERT')
        ? { id: claim.id }
        : { audits: 0, messages: 2 };
      return Promise.resolve([row] as T);
    },
    $executeRawUnsafe: () => Promise.resolve(1),
  };
  const commands = createPostgresCommandStore({
    async $transaction(work) {
      const value = await work(business);
      assertEquals(hints, []);
      requestController.abort();
      committed = true;
      return value;
    },
  }, {
    transactionTimeoutMs: 1000,
    notifyCommitted(signal) {
      hints.push(committed && !signal.aborted && signal !== requestController.signal);
      return Promise.resolve();
    },
  });
  await commands.transaction(request, async (tx) => {
    await tx.claimReceipt(claim);
    await tx.completeReceiptWithRecords!(completion, {
      audit: [],
      outbox: [message, { ...message, id: 'second' }],
    });
  }, requestController.signal);
  assertEquals(hints, [true]);
});

Deno.test('legacy appends hint once per transaction without waiting for or surfacing hint failures', async () => {
  const gate = Promise.withResolvers<void>();
  let hints = 0, executions = 0;
  const commands = createPostgresCommandStore(root({}), {
    transactionTimeoutMs: 1000,
    notifyCommitted() {
      hints++;
      if (hints === 1) return gate.promise;
      if (hints === 2) throw new Error('synchronous failure');
      return Promise.reject(new Error('asynchronous failure'));
    },
  });
  for (let i = 0; i < 3; i++) {
    const result = await commands.transaction(request, async (tx) => {
      executions++;
      await tx.appendOutbox([message]);
      await tx.appendOutbox([{ ...message, id: 'second' }]);
      await tx.appendOutbox([]);
      return 'committed';
    });
    assertEquals(result, 'committed');
  }
  gate.reject(new Error('late failure'));
  assertEquals([hints, executions], [3, 3]);
});

Deno.test('only outstanding hints receive a timeout after 100 ms', async () => {
  using time = new FakeTime();
  const pending = Promise.withResolvers<void>();
  const signals: AbortSignal[] = [];
  const commands = createPostgresCommandStore(root({}), {
    transactionTimeoutMs: 1000,
    notifyCommitted(signal) {
      signals.push(signal);
      return signals.length === 1 ? Promise.resolve() : pending.promise;
    },
  });
  for (let i = 0; i < 2; i++) {
    await commands.transaction(request, (tx) => tx.appendOutbox([message]));
  }
  time.tick(99);
  assertEquals(signals.map((signal) => signal.aborted), [false, false]);
  time.tick(1);
  assertEquals(signals.map((signal) => signal.aborted), [false, true]);
  assertEquals(signals[1].reason.name, 'TimeoutError');
  pending.resolve();
});

Deno.test('no hint for empty, refused, rolled back, busy or uncertain writes', async () => {
  let hints = 0;
  const options = {
    transactionTimeoutMs: 1000,
    notifyCommitted() {
      hints++;
      return Promise.resolve();
    },
  };
  const commands = createPostgresCommandStore(root({}), options);
  await commands.transaction(request, async (tx) => {
    await tx.claimReceipt(claim);
    await tx.completeReceiptWithRecords!(completion, { audit: [], outbox: [] });
    await tx.appendOutbox([]);
  });
  await assertRejects(() =>
    commands.transaction(request, async (tx) => {
      await tx.appendOutbox([message]);
      throw new Error('rollback');
    })
  );
  await assertRejects(() =>
    commands.transaction(request, async (tx) => {
      await tx.claimReceipt(claim);
      // The provider did not confirm the number of inserted rows.
      await tx.completeReceiptWithRecords!(completion, { audit: [], outbox: [message] });
    }), CommandStoreError);
  const busy = createPostgresCommandStore(root({ insertError: postgresError('55P03') }), options);
  await busy.transaction(request, async (tx) => {
    await tx.appendOutbox([message]);
    assertEquals((await tx.claimReceipt(claim)).kind, 'busy');
  });
  const uncertain = createPostgresCommandStore(
    root({ commitError: new Error('unknown') }),
    options,
  );
  await assertRejects(
    () => uncertain.transaction(request, (tx) => tx.appendOutbox([message])),
    CommandStoreError,
  );
  assertEquals(hints, 0);
});

Deno.test('receipt replay sends no hint and a suppressed standalone insert fails closed', async () => {
  let hints = 0;
  const business: PostgresCommandClient = {
    $queryRawUnsafe<T>(sql: string): Promise<T> {
      if (sql.includes('current_setting')) return Promise.resolve([{ value: '0' }] as T);
      if (sql.startsWith('INSERT')) return Promise.resolve([] as T);
      return Promise.resolve([{ ...claim, ...completion }] as T);
    },
    $executeRawUnsafe: () => Promise.resolve(0),
  };
  const commands = createPostgresCommandStore({ $transaction: (work) => work(business) }, {
    transactionTimeoutMs: 1000,
    notifyCommitted() {
      hints++;
      return Promise.resolve();
    },
  });
  const decision = await commands.transaction(request, (tx) => tx.claimReceipt(claim));
  assertEquals(decision.kind, 'replay');
  const error = await assertRejects(
    () => commands.transaction(request, (tx) => tx.appendOutbox([message])),
    CommandStoreError,
  );
  assertEquals(error.failure, { kind: 'store_failure', phase: 'flush', retryable: false });
  assertEquals(hints, 0);
});

Deno.test('a partial legacy append aborts the transaction even after an earlier insert', async () => {
  let hints = 0;
  const commands = createPostgresCommandStore(root({}), {
    transactionTimeoutMs: 1000,
    notifyCommitted() {
      hints++;
      return Promise.resolve();
    },
  });
  const error = await assertRejects(
    () =>
      commands.transaction(request, async (tx) => {
        await tx.appendOutbox([message]);
        // The provider acknowledges just one of the next two rows.
        await tx.appendOutbox([{ ...message, id: 'second' }, { ...message, id: 'third' }]);
      }),
    CommandStoreError,
  );
  assertEquals(error.failure, { kind: 'store_failure', phase: 'flush', retryable: false });
  assertEquals(hints, 0);
});

Deno.test('authentic connection/pool admission failure is retryable only at begin with no SQLSTATE', async () => {
  const timeout = new DbError('db.connection.timeout');
  const unavailable = new DbError('db.connection.unavailable');
  const invalidInput = new DbError('db.query.invalid_input');
  const queryFailed = new DbError('db.query.failed');
  const driverTimeout = new PostgresDriverConnectionError('CONNECT_TIMEOUT');
  const driverEnded = new PostgresDriverConnectionError('CONNECTION_ENDED');
  let entered = false;
  const work = () => {
    entered = true;
    return Promise.resolve(1);
  };
  for (
    const [cause, retryable] of [
      [timeout, true],
      [unavailable, true],
      [invalidInput, false],
      [queryFailed, false],
      [driverTimeout, true],
      [driverEnded, true],
      [
        Object.assign(new DbError('db.connection.timeout'), { cause: postgresError('23505') }),
        false,
      ],
      [new TypeError('command client is closed'), false],
      [Object.assign(new Error('unrelated'), { code: 'P2028' }), false],
      [Object.assign(new Error('unrelated'), { code: 'EPERM' }), false],
    ] as const
  ) {
    const failing = createPostgresCommandStore<PostgresCommandClient>({
      $transaction: () => Promise.reject(cause),
    }, { transactionTimeoutMs: 5000 });
    const error = await assertRejects(
      () => failing.transaction({ receiptClaimWaitMs: 25 }, work),
      CommandStoreError,
    );
    assertEquals(error.failure, { kind: 'store_failure', retryable, phase: 'begin' });
    assertEquals(entered, false);
  }
  for (const commitCause of [timeout, driverTimeout, driverEnded]) {
    const commit = await assertRejects(
      () => store({ commitError: commitCause }).transaction({ receiptClaimWaitMs: 25 }, work),
      CommandStoreError,
    );
    assertEquals(entered, true);
    assertEquals(commit.failure, { kind: 'store_failure', phase: 'commit', retryable: false });
  }
});

for (const side of ['audit', 'outbox'] as const) {
  Deno.test(`a caught partial ${side} append still refuses further writes and commit`, async () => {
    let hints = 0;
    const commands = createPostgresCommandStore(root({}), {
      transactionTimeoutMs: 1000,
      notifyCommitted() {
        hints++;
        return Promise.resolve();
      },
    });
    const audit = {
      id: 'audit',
      executionId: claim.id,
      commandName: claim.commandName,
      commandVersion: claim.commandVersion,
      action: 'rename',
      subjectType: 'project',
      subjectId: 'p',
      actorKind: 'system' as const,
      actorSubject: 'worker',
      correlationId: claim.correlationId,
      occurredAt: claim.createdAt,
    };
    let caught: unknown;
    let subsequent: unknown;
    const error = await assertRejects(
      () =>
        commands.transaction(request, async (tx) => {
          await tx.appendOutbox([message]);
          try {
            if (side === 'audit') {
              await tx.appendAudit([audit, { ...audit, id: 'second' }]);
            } else {
              await tx.appendOutbox([{ ...message, id: 'second' }, { ...message, id: 'third' }]);
            }
          } catch (cause) {
            caught = cause;
          }
          try {
            await tx.appendAudit([audit]);
          } catch (cause) {
            subsequent = cause;
          }
        }),
      CommandStoreError,
    );
    assertEquals(error.failure, { kind: 'store_failure', phase: 'flush', retryable: false });
    assertStrictEquals(error, caught);
    assertStrictEquals(subsequent, caught);
    assertEquals(hints, 0);
  });
}

Deno.test('caught combined count mismatch keeps its flush error through commit', async () => {
  const commands = createPostgresCommandStore(root({}), { transactionTimeoutMs: 1000 });
  let caught: unknown;
  const error = await assertRejects(() =>
    commands.transaction(request, async (tx) => {
      await tx.claimReceipt(claim);
      // The recording client returns a row without the required counts.
      caught = await assertRejects(
        () => tx.completeReceiptWithRecords!(completion, { audit: [], outbox: [message] }),
        CommandStoreError,
      );
    }), CommandStoreError);
  assertStrictEquals(error, caught);
  assertEquals(error.failure, { kind: 'store_failure', phase: 'flush', retryable: false });
});

Deno.test('callback cannot finish while a store append is still in flight', async () => {
  const gate = Promise.withResolvers<number>();
  const business: PostgresCommandClient = {
    $queryRawUnsafe: () => Promise.reject(new Error('unexpected query')),
    $executeRawUnsafe: () => gate.promise,
  };
  const commands = createPostgresCommandStore({
    $transaction: (work) => work(business),
  }, { transactionTimeoutMs: 1000 });
  let pending: Promise<void> | undefined;
  try {
    const error = await assertRejects(
      () =>
        commands.transaction(request, (tx) => {
          pending = tx.appendOutbox([message]);
          return Promise.resolve();
        }),
      CommandStoreError,
    );
    assertEquals(error.failure, { kind: 'store_failure', phase: 'flush', retryable: false });
  } finally {
    gate.resolve(1);
    await pending;
  }
});

Deno.test('combined counts use the submitted batch even if the caller reuses the array', async () => {
  const business: PostgresCommandClient = {
    $queryRawUnsafe<T>(sql: string): Promise<T> {
      const row = sql.includes('current_setting')
        ? { value: '0' }
        : sql.startsWith('INSERT')
        ? { id: claim.id }
        : { audits: 0, messages: 1 };
      return Promise.resolve([row] as T);
    },
    $executeRawUnsafe: () => Promise.reject(new Error('unexpected write')),
  };
  const commands = createPostgresCommandStore({
    $transaction: (work) => work(business),
  }, { transactionTimeoutMs: 1000 });
  const error = await assertRejects(
    () =>
      commands.transaction(request, async (tx) => {
        await tx.claimReceipt(claim);
        const outbox = [message, { ...message, id: 'second' }];
        const pending = tx.completeReceiptWithRecords!(completion, { audit: [], outbox });
        outbox.pop();
        await pending;
      }),
    CommandStoreError,
  );
  assertEquals(error.failure, { kind: 'store_failure', phase: 'flush', retryable: false });
});

Deno.test('postgresCommandCode walks up to 4 recognized .cause hops', () => {
  const leaf = Object.assign(new Error('serialization failure'), {
    name: 'PostgresError',
    severity: 'ERROR',
    code: '40001',
  });
  const hop1 = Object.assign(new Error('wrap1', { cause: leaf }), { name: 'DrizzleQueryError' });
  const hop2 = Object.assign(new Error('wrap2', { cause: hop1 }), { name: 'DbError' });
  const hop3 = Object.assign(new Error('wrap3', { cause: hop2 }), { name: 'DrizzleQueryError' });
  const hop4 = Object.assign(new Error('wrap4', { cause: hop3 }), { name: 'DbError' });
  const hop5 = Object.assign(new Error('wrap5', { cause: hop4 }), { name: 'DbError' });

  assertEquals(postgresCommandCode(hop4), '40001');
  assertEquals(postgresCommandCode(hop5), undefined);
});
