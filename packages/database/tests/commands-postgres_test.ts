import { assert, assertEquals, assertRejects, assertStrictEquals, assertThrows } from '@std/assert';
import {
  createPostgresCommandClient,
  createPostgresCommandStore,
  type PostgresCommandClient,
  type PostgresCommandClientHandle,
} from '../commands-postgres.ts';
import { CommandStoreError, type ReceiptClaim } from '../commands.ts';

function connectOptions(): Parameters<typeof createPostgresCommandClient>[0] | undefined {
  const url = Deno.env.get('COMMAND_POSTGRES_URL');
  if (url) return { connectionString: url };
  const socket = Deno.env.get('COMMAND_POSTGRES_SOCKET');
  if (!socket) return undefined;
  return {
    socketPath: socket,
    database: 'postgres',
    username: Deno.env.get('PGUSER'),
    port: Number(Deno.env.get('PGPORT') ?? '5432'),
  };
}

const hasPostgres = connectOptions() !== undefined;

function openClient(): PostgresCommandClientHandle {
  const opts = connectOptions();
  if (!opts) throw new Error('COMMAND_POSTGRES_URL or COMMAND_POSTGRES_SOCKET required');
  return createPostgresCommandClient(opts);
}

const base = {
  scope: 'provider.test',
  commandName: 'project.rename',
  commandVersion: 1,
  keyHash: 'a'.repeat(64),
  requestHash: 'b'.repeat(64),
  actorKind: 'system' as const,
  actorSubject: 'test',
  correlationId: 'test',
  createdAt: new Date(0),
};

function claim(key: string): ReceiptClaim {
  return { ...base, id: crypto.randomUUID(), keyHash: key.repeat(64) };
}

function latch() {
  return Promise.withResolvers<void>();
}

const request = { receiptClaimWaitMs: 1000 };

async function exec(client: PostgresCommandClientHandle, sql: string, ...values: unknown[]) {
  await client.root.$queryRawUnsafe(sql, ...values);
}

async function queryCount(client: PostgresCommandClientHandle, table: string): Promise<number> {
  const rows = await client.root.$queryRawUnsafe<{ count: string | number | bigint }[]>(
    `SELECT count(*) AS count FROM ${table}`,
  );
  return Number(rows[0].count);
}

async function reset(client: PostgresCommandClientHandle) {
  for (
    const table of [
      'netscript_command_receipt',
      'netscript_command_audit',
      'netscript_command_outbox',
      'project',
    ]
  ) {
    await exec(client, `DELETE FROM ${table}`);
  }
}

async function waitForReceiptLock(client: PostgresCommandClientHandle) {
  const until = performance.now() + 2000;
  while (performance.now() < until) {
    const waiting = await client.root.$queryRawUnsafe<{ count: string | number | bigint }[]>(
      "SELECT count(*) AS count FROM pg_stat_activity WHERE wait_event_type='Lock' AND query LIKE 'INSERT INTO netscript_command_receipt%'",
    );
    if (Number(waiting[0].count) > 0) return;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  throw new Error('follower did not reach the provider lock');
}

function complete(
  tx: {
    completeReceipt(input: {
      receiptId: string;
      responseJson: string;
      completedAt: Date;
    }): Promise<void>;
  },
  receiptId: string,
) {
  return tx.completeReceipt({ receiptId, responseJson: '{"ok":true}', completedAt: new Date(1) });
}

Deno.test({
  name:
    'PostgreSQL command client enforces isolation, revokes inactive tx handles, and refuses post-close writes',
  ignore: !hasPostgres,
  async fn() {
    await using client = openClient();
    await reset(client);

    // Snapshot isolation is refused before opening a transaction.
    await assertRejects(
      () =>
        client.transactions.$transaction(() => Promise.resolve(), { isolationLevel: 'Snapshot' }),
      TypeError,
      'Snapshot isolation is not supported',
    );

    // Transaction handle exposes only raw SQL methods and revokes after commit or rollback.
    const original = new Error('rollback');
    let captured: (() => Promise<unknown>)[] = [];
    for (const rollback of [false, true]) {
      const pending = client.transactions.$transaction(async (tx) => {
        for (
          const forbidden of ['close', '$transaction', '$connect', '$disconnect', 'begin', 'end']
        ) {
          assertEquals(Reflect.get(tx, forbidden), undefined, forbidden);
          assertEquals(Reflect.has(tx, forbidden), false, forbidden);
        }
        assert(Object.isFrozen(tx));
        assertEquals(await tx.$queryRawUnsafe<{ n: number }[]>('SELECT 1 AS n'), [{ n: 1 }]);
        captured = [
          () => tx.$queryRawUnsafe('SELECT 1'),
          () => tx.$executeRawUnsafe('SELECT 1'),
        ];
        if (rollback) throw original;
      });
      if (rollback) assertStrictEquals(await assertRejects(() => pending), original);
      else await pending;
      for (const call of captured) {
        await assertRejects(call, TypeError, 'inactive');
      }
    }

    // Passing a root-like object directly to createPostgresCommandStore fails before business work.
    let calls = 0;
    const unguardedRoot = {
      $transaction: client.transactions.$transaction.bind(client.transactions),
      $queryRawUnsafe: client.root.$queryRawUnsafe.bind(client.root),
      $executeRawUnsafe: () => Promise.resolve(0),
      close: () => Promise.resolve(),
    };
    const unguarded = createPostgresCommandStore(unguardedRoot, { transactionTimeoutMs: 5000 });
    await assertRejects(
      () =>
        unguarded.transaction(request, () => {
          calls++;
          return Promise.resolve();
        }),
      TypeError,
      'createPostgresCommandClient',
    );
    assertEquals(calls, 0);

    // Post-close operations fail closed with non-retryable TypeError.
    const disposable = openClient();
    await disposable.close();
    await assertRejects(
      () => disposable.transactions.$transaction(() => Promise.resolve()),
      TypeError,
      'closed',
    );
  },
});

Deno.test({
  name: 'PostgreSQL leader commit replays one winner and follower remains usable',
  ignore: !hasPostgres,
  async fn() {
    await using client = openClient();
    const store = createPostgresCommandStore(client.transactions, { transactionTimeoutMs: 5000 });
    await reset(client);
    const acquired = latch();
    const release = latch();
    const followerStarted = latch();
    const leaderClaim = claim('a');
    let leaderCalls = 0;
    let followerCalls = 0;

    const leader = store.transaction(request, async (tx) => {
      leaderCalls++;
      await tx.business.$queryRawUnsafe("SELECT set_config('lock_timeout', '1234ms', true)");
      const decision = await tx.claimReceipt(leaderClaim);
      assertEquals(decision.kind, 'execute');
      assertEquals(
        await tx.business.$queryRawUnsafe("SELECT current_setting('lock_timeout') AS value"),
        [{ value: '1234ms' }],
      );
      await tx.business.$executeRawUnsafe(
        'INSERT INTO project (id, name) VALUES ($1, $2)',
        'p',
        'winner',
      );
      acquired.resolve();
      await release.promise;
      await complete(tx, leaderClaim.id);
    });

    await acquired.promise;
    const follower = store.transaction(request, async (tx) => {
      followerCalls++;
      followerStarted.resolve();
      const result = await tx.claimReceipt({ ...leaderClaim, id: crypto.randomUUID() });
      assertEquals(result.kind, 'replay');
      if (result.kind === 'replay') assertEquals(result.receipt.responseJson, '{"ok":true}');
      const projects = await tx.business.$queryRawUnsafe<{ id: string }[]>(
        'SELECT id FROM project',
      );
      assertEquals(projects.length, 1);
      assertEquals(
        await tx.business.$queryRawUnsafe("SELECT current_setting('lock_timeout') AS value"),
        [{ value: '0' }],
      );
    });

    await followerStarted.promise;
    await waitForReceiptLock(client);
    release.resolve();
    await Promise.all([leader, follower]);
    assertEquals([leaderCalls, followerCalls], [1, 1]);
    assertEquals(await queryCount(client, 'netscript_command_receipt'), 1);

    const mismatch = await store.transaction(
      request,
      (tx) => tx.claimReceipt({ ...leaderClaim, requestHash: 'c'.repeat(64) }),
    );
    assertEquals(mismatch.kind, 'mismatch');
  },
});

Deno.test({
  name: 'PostgreSQL leader rollback lets waiting follower execute without replaying callbacks',
  ignore: !hasPostgres,
  async fn() {
    await using client = openClient();
    const store = createPostgresCommandStore(client.transactions, { transactionTimeoutMs: 5000 });
    await reset(client);
    const acquired = latch();
    const release = latch();
    const followerStarted = latch();
    const input = claim('d');
    const fault = new Error('rollback');
    let calls = 0;

    const leader = store.transaction(request, async (tx) => {
      await tx.claimReceipt(input);
      acquired.resolve();
      await release.promise;
      throw fault;
    });
    const leaderRejected = assertRejects(() => leader, Error, 'rollback');
    await acquired.promise;
    const follower = store.transaction(request, async (tx) => {
      calls++;
      followerStarted.resolve();
      const result = await tx.claimReceipt({ ...input, id: crypto.randomUUID() });
      assertEquals(result.kind, 'execute');
      if (result.kind === 'execute') await complete(tx, result.receiptId);
    });
    await followerStarted.promise;
    await waitForReceiptLock(client);
    release.resolve();
    await Promise.all([leaderRejected, follower]);
    assertEquals(calls, 1);
    assertEquals(await queryCount(client, 'netscript_command_receipt'), 1);
  },
});

Deno.test({
  name: 'PostgreSQL busy aborts the whole callback and leaves a clean next transaction',
  ignore: !hasPostgres,
  async fn() {
    await using client = openClient();
    const store = createPostgresCommandStore(client.transactions, { transactionTimeoutMs: 5000 });
    await reset(client);
    const acquired = latch();
    const release = latch();
    const input = claim('e');

    const leader = store.transaction(request, async (tx) => {
      await tx.claimReceipt(input);
      acquired.resolve();
      await release.promise;
      await complete(tx, input.id);
    });
    await acquired.promise;
    let calls = 0;
    try {
      const started = performance.now();
      const result = await store.transaction({ receiptClaimWaitMs: 25 }, async (tx) => {
        calls++;
        const decision = await tx.claimReceipt({ ...input, id: crypto.randomUUID() });
        assertEquals(decision.kind, 'busy');
        await assertRejects(() => tx.appendAudit([]), CommandStoreError);
        return decision;
      });
      assertEquals(result.kind, 'busy');
      assert(performance.now() - started < 3000);
      assertEquals(calls, 1);
      const clean = await store.transaction(
        request,
        async (tx) =>
          await tx.business.$queryRawUnsafe(
            "SELECT 1 AS value, current_setting('lock_timeout') AS timeout",
          ),
      );
      assertEquals(clean, [{ value: 1, timeout: '0' }]);
      const next = claim('f');
      await store.transaction(request, async (tx) => {
        const d = await tx.claimReceipt(next);
        assertEquals(d.kind, 'execute');
        await complete(tx, next.id);
      });
    } finally {
      release.resolve();
      await leader;
    }
  },
});

Deno.test({
  name: 'PostgreSQL all command rows share commit and rollback and incomplete claims cannot commit',
  ignore: !hasPostgres,
  async fn() {
    await using client = openClient();
    const store = createPostgresCommandStore(client.transactions, { transactionTimeoutMs: 5000 });
    await reset(client);
    const input = claim('1');
    const audit = {
      id: 'audit',
      executionId: 'execution',
      commandName: base.commandName,
      commandVersion: 1,
      action: 'rename',
      subjectType: 'project',
      subjectId: 'p',
      actorKind: 'system' as const,
      actorSubject: 'test',
      correlationId: 'test',
      occurredAt: new Date(0),
    };
    const outbox = {
      id: 'outbox',
      executionId: 'execution',
      commandName: base.commandName,
      commandVersion: 1,
      destination: 'worker',
      topic: 'project.v1',
      payloadJson: '{}',
      dedupeKey: 'stable',
      correlationId: 'test',
      availableAt: new Date(0),
    };
    const allCounts = () =>
      Promise.all([
        queryCount(client, 'project'),
        queryCount(client, 'netscript_command_receipt'),
        queryCount(client, 'netscript_command_audit'),
        queryCount(client, 'netscript_command_outbox'),
      ]);

    for (const seam of ['business', 'audit', 'outbox', 'complete', 'commit']) {
      const fault = new Error(seam);
      await assertRejects(
        () =>
          store.transaction(request, async (tx) => {
            await tx.claimReceipt(input);
            await tx.business.$executeRawUnsafe(
              'INSERT INTO project (id, name) VALUES ($1, $2)',
              'p',
              'value',
            );
            if (seam === 'business') throw fault;
            await tx.appendAudit([audit]);
            if (seam === 'audit') throw fault;
            await tx.appendOutbox([outbox]);
            if (seam === 'outbox') throw fault;
            await complete(tx, input.id);
            if (seam === 'complete' || seam === 'commit') throw fault;
          }),
        Error,
        seam,
      );
      assertEquals(await allCounts(), [0, 0, 0, 0]);
    }
    await assertRejects(
      () =>
        store.transaction(request, async (tx) => {
          await tx.claimReceipt(input);
        }),
      CommandStoreError,
    );
    assertEquals(await queryCount(client, 'netscript_command_receipt'), 0);
    await store.transaction(request, async (tx) => {
      await tx.claimReceipt(input);
      await tx.business.$executeRawUnsafe(
        'INSERT INTO project (id, name) VALUES ($1, $2)',
        'p',
        'value',
      );
      await tx.appendAudit([audit]);
      await tx.appendOutbox([outbox]);
      await complete(tx, input.id);
    });
    assertEquals(await allCounts(), [1, 1, 1, 1]);
  },
});

for (const side of ['audit', 'outbox'] as const) {
  Deno.test({
    name: `PostgreSQL suppressed ${side} row rolls back even when the callback catches it`,
    ignore: !hasPostgres,
    async fn() {
      await using client = openClient();
      await reset(client);
      let hints = 0;
      const producer = createPostgresCommandStore(client.transactions, {
        transactionTimeoutMs: 5000,
        notifyCommitted() {
          hints++;
          return Promise.resolve();
        },
      });
      const event = {
        executionId: 'execution',
        commandName: base.commandName,
        commandVersion: 1,
        destination: 'worker',
        topic: 'created',
        payloadJson: '{}',
        correlationId: 'test',
        availableAt: new Date(0),
      };
      let caught: unknown;
      const error = await assertRejects(
        () =>
          producer.transaction(request, async (tx) => {
            // Trigger and function live inside the transaction under test.
            await tx.business.$executeRawUnsafe(
              `CREATE FUNCTION skip_${side}() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RETURN NULL; END $$`,
            );
            await tx.business.$executeRawUnsafe(
              `CREATE TRIGGER skip_event BEFORE INSERT ON netscript_command_${side} FOR EACH ROW WHEN (NEW.id = 'skip') EXECUTE FUNCTION skip_${side}()`,
            );
            await tx.business.$executeRawUnsafe(
              'INSERT INTO project (id, name) VALUES ($1, $2)',
              'p',
              'must roll back',
            );
            await tx.appendOutbox([{ ...event, id: 'earlier', dedupeKey: 'first' }]);
            try {
              if (side === 'outbox') {
                await tx.appendOutbox([
                  { ...event, id: 'keep', dedupeKey: 'a' },
                  { ...event, id: 'skip', dedupeKey: 'b' },
                ]);
              } else {
                const audit = {
                  executionId: 'execution',
                  commandName: base.commandName,
                  commandVersion: 1,
                  actorKind: 'system' as const,
                  actorSubject: 'worker',
                  correlationId: 'test',
                  action: 'create',
                  subjectType: 'project',
                  subjectId: 'p',
                  occurredAt: new Date(0),
                };
                await tx.appendAudit([{ ...audit, id: 'keep' }, { ...audit, id: 'skip' }]);
              }
            } catch (cause) {
              caught = cause;
            }
          }),
        CommandStoreError,
      );
      assertStrictEquals(error, caught);
      assertEquals(await queryCount(client, 'netscript_command_audit'), 0);
      assertEquals(error.failure, { kind: 'store_failure', phase: 'flush', retryable: false });
      assertEquals(await queryCount(client, 'project'), 0);
      assertEquals(await queryCount(client, 'netscript_command_outbox'), 0);
      assertEquals(hints, 0);
    },
  });
}

Deno.test({
  name: 'PostgreSQL combined completion checks ownership, commits every row and replays only once',
  ignore: !hasPostgres,
  async fn() {
    await using client = openClient();
    const store = createPostgresCommandStore(client.transactions, { transactionTimeoutMs: 5000 });
    await reset(client);
    const input = claim('7');
    const completion = {
      receiptId: input.id,
      responseJson: '{"value":"✓"}',
      completedAt: new Date(23),
    };
    const shared = {
      executionId: input.id,
      commandName: input.commandName,
      commandVersion: 1,
      correlationId: 'original',
    };
    const audit = {
      ...shared,
      id: 'audit',
      actorKind: 'system' as const,
      actorSubject: 'worker',
      action: 'create',
      subjectType: 'project',
      subjectId: 'p',
      occurredAt: new Date(17),
    };
    const event = {
      ...shared,
      id: 'event',
      destination: 'worker',
      topic: 'created',
      payloadJson: '{"q":"$1"}',
      dedupeKey: 'key',
      availableAt: new Date(19),
    };
    const records = {
      audit: [audit, { ...audit, id: 'extra', actorScheme: 'test', dataJson: '{}' }],
      outbox: [event, { ...event, id: 'extra', dedupeKey: 'other', traceparent: 'test' }],
    };
    const counts = () =>
      Promise.all([
        queryCount(client, 'project'),
        queryCount(client, 'netscript_command_receipt'),
        queryCount(client, 'netscript_command_audit'),
        queryCount(client, 'netscript_command_outbox'),
      ]);

    for (const fault of ['foreign', 'missing', 'audit', 'outbox', 'rollback', 'commit']) {
      const error = await assertRejects(() =>
        store.transaction(request, async (tx) => {
          assert(tx.completeReceiptWithRecords);
          assertEquals((await tx.claimReceipt(input)).kind, 'execute');
          await tx.business.$executeRawUnsafe(
            'INSERT INTO project (id, name) VALUES ($1, $2)',
            'p',
            'one',
          );
          if (fault === 'commit') {
            await tx.business.$executeRawUnsafe(
              'INSERT INTO project (id, name) VALUES ($1, $2)',
              'q',
              'one',
            );
          }
          if (fault === 'missing') {
            await tx.business.$executeRawUnsafe(
              'DELETE FROM netscript_command_receipt WHERE id=$1',
              input.id,
            );
          }
          await tx.completeReceiptWithRecords(
            fault === 'foreign' ? { ...completion, receiptId: 'foreign' } : completion,
            {
              audit: fault === 'audit' ? [audit, audit] : records.audit,
              outbox: fault === 'outbox' ? [event, event] : records.outbox,
            },
          );
          if (fault === 'rollback') throw new Error('after completion');
        })
      );
      assert(error instanceof Error);
      if (fault === 'rollback') assertEquals(error.message, 'after completion');
      else {
        assert(error instanceof CommandStoreError);
        assertEquals(
          error.failure,
          fault === 'foreign' || fault === 'missing'
            ? { kind: 'receipt_corrupt', retryable: false }
            : {
              kind: 'store_failure',
              retryable: false,
              phase: fault === 'commit' ? 'commit' : 'flush',
            },
        );
      }
      assertEquals(await counts(), [0, 0, 0, 0]);
    }

    await store.transaction(request, async (tx) => {
      assert(tx.completeReceiptWithRecords);
      await tx.claimReceipt(input);
      await tx.business.$executeRawUnsafe(
        'INSERT INTO project (id, name) VALUES ($1, $2)',
        'p',
        'one',
      );
      await tx.completeReceiptWithRecords(completion, records);
      await assertRejects(() => tx.completeReceipt(completion), CommandStoreError);
    });
    assertEquals(await counts(), [1, 1, 2, 2]);
    const audits = await client.root.$queryRawUnsafe<Record<string, unknown>[]>(
      `SELECT id, execution_id AS "executionId", command_name AS "commandName",
              command_version AS "commandVersion", action, subject_type AS "subjectType",
              subject_id AS "subjectId", actor_kind AS "actorKind", actor_subject AS "actorSubject",
              actor_scheme AS "actorScheme", correlation_id AS "correlationId",
              data_json AS "dataJson", occurred_at AS "occurredAt"
       FROM netscript_command_audit ORDER BY id ASC`,
    );
    assertEquals(audits, [
      { ...audit, actorScheme: null, dataJson: null },
      { ...audit, id: 'extra', actorScheme: 'test', dataJson: '{}' },
    ]);
    const outboxes = await client.root.$queryRawUnsafe<Record<string, unknown>[]>(
      `SELECT id, traceparent, available_at AS "availableAt", payload_json AS "payloadJson",
              execution_id AS "executionId"
       FROM netscript_command_outbox ORDER BY id ASC`,
    );
    assertEquals(
      outboxes,
      records.outbox.map(({ id, availableAt, payloadJson, executionId }) => ({
        id,
        availableAt,
        payloadJson,
        executionId,
        traceparent: id === 'event' ? null : 'test',
      })),
    );
    await store.transaction(request, async (tx) => {
      await tx.business.$queryRawUnsafe("SELECT set_config('lock_timeout', '321ms', true)");
      const replay = await tx.claimReceipt({ ...input, id: 'retry' });
      assert(replay.kind === 'replay');
      assertEquals(replay.receipt, {
        id: input.id,
        responseJson: completion.responseJson,
        completedAt: completion.completedAt,
        commandVersion: input.commandVersion,
        requestHash: input.requestHash,
        correlationId: input.correlationId,
      });
      assertEquals(
        (await tx.claimReceipt({ ...input, id: 'other', commandVersion: 2 })).kind,
        'mismatch',
      );
      assertEquals(
        await tx.business.$queryRawUnsafe("SELECT current_setting('lock_timeout') AS value"),
        [{ value: '321ms' }],
      );
    });
    assertEquals(await counts(), [1, 1, 2, 2]);
  },
});

Deno.test({
  name: 'PostgreSQL serialization and deadlock surface retryable failures with one callback',
  ignore: !hasPostgres,
  async fn() {
    await using client = openClient();
    const store = createPostgresCommandStore(client.transactions, { transactionTimeoutMs: 5000 });
    await reset(client);
    await exec(client, "INSERT INTO project (id, name) VALUES ('a', 'start-a'), ('b', 'start-b')");
    const ready = latch();
    let entered = 0;
    let calls = 0;
    const writer = (name: string) =>
      store.transaction(
        { receiptClaimWaitMs: 1000, options: { isolationLevel: 'Serializable' } },
        async (tx) => {
          calls++;
          await tx.business.$queryRawUnsafe('SELECT id, name FROM project WHERE id = $1', 'a');
          if (++entered === 2) ready.resolve();
          await ready.promise;
          await tx.business.$executeRawUnsafe(
            'UPDATE project SET name = $1 WHERE id = $2',
            name,
            'a',
          );
        },
      );
    const results = await Promise.allSettled([writer('one'), writer('two')]);
    assertEquals(results.filter((r) => r.status === 'fulfilled').length, 1);
    assertEquals(calls, 2);
    const rejected = results.find((r) => r.status === 'rejected');
    assert(rejected?.status === 'rejected');
    assert(rejected.reason instanceof CommandStoreError);
    assertEquals(rejected.reason.failure, {
      kind: 'store_failure',
      retryable: true,
      phase: 'business',
    });

    const first = latch();
    const second = latch();
    calls = 0;
    const deadlockWriter = (
      id: string,
      other: string,
      held: ReturnType<typeof latch>,
      peer: ReturnType<typeof latch>,
    ) =>
      store.transaction(request, async (tx) => {
        calls++;
        await tx.business.$executeRawUnsafe("UPDATE project SET name = 'locked' WHERE id = $1", id);
        held.resolve();
        await peer.promise;
        await tx.business.$executeRawUnsafe(
          "UPDATE project SET name = 'other' WHERE id = $1",
          other,
        );
      });
    const deadlocks = await Promise.allSettled([
      deadlockWriter('a', 'b', first, second),
      deadlockWriter('b', 'a', second, first),
    ]);
    assertEquals(deadlocks.filter((r) => r.status === 'fulfilled').length, 1);
    assertEquals(calls, 2);
    const victim = deadlocks.find((r) => r.status === 'rejected');
    assert(victim?.status === 'rejected');
    assert(victim.reason instanceof CommandStoreError);
    assertEquals(victim.reason.failure.retryable, true);
    await store.transaction(request, async (tx) => {
      const rows = await tx.business.$queryRawUnsafe<{ id: string }[]>('SELECT id FROM project');
      assertEquals(rows.length, 2);
    });
  },
});

Deno.test({
  name:
    'PostgreSQL physical commit failure rolls back all rows and preserves business error identity',
  ignore: !hasPostgres,
  async fn() {
    await using client = openClient();
    const store = createPostgresCommandStore(client.transactions, { transactionTimeoutMs: 5000 });
    await reset(client);
    const input = claim('3');
    let calls = 0;
    const failure = await assertRejects(
      () =>
        store.transaction(request, async (tx) => {
          calls++;
          await tx.claimReceipt(input);
          await tx.business.$executeRawUnsafe(
            "INSERT INTO project (id, name) VALUES ('a', 'duplicate'), ('b', 'duplicate')",
          );
          await complete(tx, input.id);
        }),
      CommandStoreError,
    );
    assertEquals(failure.failure, { kind: 'store_failure', retryable: false, phase: 'commit' });
    assertEquals(calls, 1);
    assertEquals(
      await Promise.all([
        queryCount(client, 'project'),
        queryCount(client, 'netscript_command_receipt'),
      ]),
      [0, 0],
    );

    // Non-authentic plain error carrying SQLSTATE 40001 must NEVER be misclassified as retryable.
    const businessError = Object.assign(new Error('business'), {
      code: '40001',
      name: 'CustomBusinessError',
    });
    const caught = await store.transaction(request, () => Promise.reject(businessError)).catch((
      error,
    ) => error);
    assertStrictEquals(caught, businessError);
  },
});

Deno.test({
  name: 'PostgreSQL actual root write negative control survives a callback rollback',
  ignore: !hasPostgres,
  async fn() {
    await using client = openClient();
    const store = createPostgresCommandStore(client.transactions, { transactionTimeoutMs: 5000 });
    await reset(client);
    const input = claim('2');
    await assertRejects(
      () =>
        store.transaction(request, async (tx) => {
          await tx.claimReceipt(input);
          await exec(
            client,
            "INSERT INTO project (id, name) VALUES ('escaped', 'outside')",
          );
          throw new Error('negative control');
        }),
      Error,
      'negative control',
    );
    assertEquals(await queryCount(client, 'project'), 1);
    assertEquals(await queryCount(client, 'netscript_command_receipt'), 0);
    await reset(client);
  },
});

// Keep assertThrows imported for type-level contract tests if extended later.
void assertThrows;
void (undefined as unknown as PostgresCommandClient);
