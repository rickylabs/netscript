import { assert, assertEquals, assertRejects, assertThrows } from '@std/assert';
import { CommandRecoveryConfigurationError } from '../commands.ts';
import {
  createPostgresCommandClient,
  createPostgresCommandOutboxRelayStore,
  createPostgresOutboxNotifier,
  createPostgresRelayListener,
  type PostgresCommandClient,
  type PostgresCommandClientHandle,
} from '../commands-postgres.ts';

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
const recoveryEnabled = hasPostgres && Deno.env.get('COMMAND_POSTGRES_RECOVERY') === '1';

function openClient(): PostgresCommandClientHandle {
  const opts = connectOptions();
  if (!opts) throw new Error('COMMAND_POSTGRES_URL or COMMAND_POSTGRES_SOCKET required');
  return createPostgresCommandClient(opts);
}

function listenerConnectionString(): string {
  const url = Deno.env.get('COMMAND_POSTGRES_URL');
  if (url) return url;
  const socket = Deno.env.get('COMMAND_POSTGRES_SOCKET');
  if (!socket) throw new Error('COMMAND_POSTGRES_URL or COMMAND_POSTGRES_SOCKET required');
  const parsed = new URL('postgres://localhost/postgres');
  parsed.username = Deno.env.get('PGUSER') ?? 'postgres';
  parsed.searchParams.set('host', socket);
  parsed.searchParams.set('port', Deno.env.get('PGPORT') ?? '5432');
  return parsed.href;
}

const now = new Date(1000);
const base = {
  executionId: 'execution',
  commandName: 'project.rename',
  commandVersion: 1,
  destination: 'worker',
  topic: 'job.rename',
  payloadJson: '{}',
  dedupeKey: 'stable',
  correlationId: 'correlation',
  availableAt: new Date(0),
};

interface OutboxSeed {
  id: string;
  availableAt?: Date;
  publishedAt?: Date | null;
  terminalAt?: Date | null;
  claimToken?: string | null;
  claimUntil?: Date | null;
}

async function reset(client: PostgresCommandClientHandle) {
  await client.root.$queryRawUnsafe('DELETE FROM netscript_command_outbox');
}

async function seedOutbox(client: PostgresCommandClientHandle, rows: readonly OutboxSeed[]) {
  for (const row of rows) {
    await client.root.$queryRawUnsafe(
      `INSERT INTO netscript_command_outbox (
        id, execution_id, command_name, command_version, destination, topic,
        payload_json, dedupe_key, correlation_id, available_at,
        published_at, terminal_at, claim_token, claim_until
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)`,
      row.id,
      base.executionId,
      base.commandName,
      base.commandVersion,
      base.destination,
      base.topic,
      base.payloadJson,
      base.dedupeKey,
      base.correlationId,
      row.availableAt ?? base.availableAt,
      row.publishedAt ?? null,
      row.terminalAt ?? null,
      row.claimToken ?? null,
      row.claimUntil ?? null,
    );
  }
}

interface OutboxRow {
  id: string;
  dedupeKey: string;
  availableAt: Date;
  publishedAt: Date | null;
  terminalAt: Date | null;
  acceptanceIdentity: string | null;
  acceptedAt: Date | null;
  claimToken: string | null;
  claimUntil: Date | null;
  lastFailure: string | null;
}

async function readOutboxRow(client: PostgresCommandClientHandle, id: string): Promise<OutboxRow> {
  const rows = await client.root.$queryRawUnsafe<OutboxRow[]>(
    `SELECT id, dedupe_key AS "dedupeKey", available_at AS "availableAt",
            published_at AS "publishedAt", terminal_at AS "terminalAt",
            acceptance_identity AS "acceptanceIdentity", accepted_at AS "acceptedAt",
            claim_token AS "claimToken", claim_until AS "claimUntil",
            last_failure AS "lastFailure"
     FROM netscript_command_outbox WHERE id = $1`,
    id,
  );
  assert(rows[0], `Expected outbox row ${id}`);
  return rows[0];
}

Deno.test({
  name: 'PostgreSQL relay claims are bounded disjoint due-only and preserve stable identity',
  ignore: !hasPostgres,
  async fn() {
    await using client = openClient();
    const store = createPostgresCommandOutboxRelayStore(client.transactions, {
      transactionTimeoutMs: 5000,
    });
    const claim = (claimToken: string, at = now, limit = 2) =>
      store.claim({ claimToken, now: at, leaseMs: 100, limit });

    await reset(client);
    await seedOutbox(client, [
      { id: 'a' },
      { id: 'b' },
      { id: 'c' },
      { id: 'future', availableAt: new Date(5000) },
      { id: 'published', publishedAt: new Date(0) },
      { id: 'terminal', terminalAt: new Date(0) },
      { id: 'held', claimToken: 'other', claimUntil: new Date(5000) },
    ]);
    const batches = await Promise.all([claim('one'), claim('two')]);
    const rows = batches.flat();
    assertEquals(rows.length, 3);
    assertEquals(new Set(rows.map((r) => r.id)).size, 3);
    assert(batches.every((batch) => batch.length <= 2));
    assertEquals(rows.map((r) => r.id).sort(), ['a', 'b', 'c']);
    for (const row of rows) {
      assertEquals(row.dedupeKey, 'stable');
      assertEquals(row.attemptCount, 1);
      assertEquals(row.claimUntil, new Date(1100));
      assertEquals(row.commandName, 'project.rename');
    }
    assertEquals((await claim('three')).length, 0);
    await reset(client);
  },
});

Deno.test({
  name:
    'PostgreSQL relay live-token publication atomically stores checked acceptance and refuses stale expiry',
  ignore: !hasPostgres,
  async fn() {
    await using client = openClient();
    const store = createPostgresCommandOutboxRelayStore(client.transactions, {
      transactionTimeoutMs: 5000,
    });
    const claim = (claimToken: string, at = now, limit = 2) =>
      store.claim({ claimToken, now: at, leaseMs: 100, limit });

    await reset(client);
    await seedOutbox(client, [{ id: 'a' }]);
    const [first] = await claim('first');
    assert(first);
    const expired = { id: first.id, claimToken: first.claimToken, publishedAt: new Date(1100) };
    assertEquals(await store.markPublished(expired), false);
    const [replacement] = await claim('replacement', new Date(1100));
    assertEquals(replacement.attemptCount, 2);
    assertEquals(await store.markPublished({ ...expired, publishedAt: new Date(1101) }), false);
    const valid = {
      id: 'a',
      claimToken: 'replacement',
      publishedAt: new Date(1101),
      acceptance: { identity: 'run-accepted', acceptedAt: new Date(1100) },
    };
    await assertRejects(
      () =>
        store.markPublished({ ...valid, acceptance: { identity: '', acceptedAt: new Date(1100) } }),
      TypeError,
    );
    await assertRejects(
      () =>
        store.markPublished({
          ...valid,
          acceptance: { identity: 'run-accepted', acceptedAt: new Date(NaN) },
        }),
      TypeError,
    );
    assertEquals((await readOutboxRow(client, 'a')).publishedAt, null);
    assertEquals(await store.markPublished(valid), true);
    const row = await readOutboxRow(client, 'a');
    assertEquals(
      [row.publishedAt, row.acceptanceIdentity, row.acceptedAt, row.claimToken, row.claimUntil],
      [new Date(1101), 'run-accepted', new Date(1100), null, null],
    );
    assertEquals(await store.markPublished(valid), false);
    assertEquals((await claim('again', new Date(2000))).length, 0);
    await reset(client);
  },
});

Deno.test({
  name:
    'PostgreSQL relay retries clear leases retain ids and terminal release fences every generation',
  ignore: !hasPostgres,
  async fn() {
    await using client = openClient();
    const store = createPostgresCommandOutboxRelayStore(client.transactions, {
      transactionTimeoutMs: 5000,
    });
    const claim = (claimToken: string, at = now, limit = 2) =>
      store.claim({ claimToken, now: at, leaseMs: 100, limit });

    await reset(client);
    await seedOutbox(client, [{ id: 'a' }]);
    await claim('first');
    const release = {
      id: 'a',
      claimToken: 'first',
      now: new Date(1001),
      failure: 'unavailable' as const,
      disposition: 'retry' as const,
      retryAt: new Date(1500),
    };
    assertEquals(await store.release({ ...release, claimToken: 'wrong' }), false);
    assertEquals(await store.release({ ...release, now: new Date(1100) }), false);
    assertEquals(await store.release(release), true);
    const retry = await readOutboxRow(client, 'a');
    assertEquals(
      [
        retry.id,
        retry.dedupeKey,
        retry.availableAt,
        retry.claimToken,
        retry.claimUntil,
        retry.lastFailure,
      ],
      ['a', 'stable', new Date(1500), null, null, 'unavailable'],
    );
    assertEquals((await claim('early', new Date(1499))).length, 0);
    const [second] = await claim('second', new Date(1500));
    assertEquals(second.attemptCount, 2);
    assertEquals(await store.release(release), false);
    assertEquals(
      await store.release({
        id: 'a',
        claimToken: 'second',
        now: new Date(1501),
        failure: 'rejected',
        disposition: 'terminal',
        terminalAt: new Date(1501),
      }),
      true,
    );
    const terminal = await readOutboxRow(client, 'a');
    assertEquals(
      [terminal.terminalAt, terminal.claimToken, terminal.claimUntil, terminal.lastFailure],
      [new Date(1501), null, null, 'rejected'],
    );
    assertEquals((await claim('after', new Date(2000))).length, 0);
    await assertRejects(() => claim('', now), TypeError);
    await assertRejects(
      () => store.claim({ limit: 65, leaseMs: 100, now, claimToken: 'bounded' }),
      TypeError,
    );
    const signal = AbortSignal.abort();
    await assertRejects(
      () => store.claim({ limit: 1, leaseMs: 100, now, claimToken: 'aborted' }, signal),
    );
    await reset(client);
  },
});

const policy = { maxFailures: 2, terminalPolicy: 'dead-letter' };
const generation = (claimToken: string) => ({
  limit: 64,
  claimToken,
  leaseMs: 30000,
  maxRecoveries: 1,
});

function expireRow(client: PostgresCommandClientHandle, id: string) {
  return client.root.$queryRawUnsafe(
    "UPDATE netscript_command_outbox SET claim_until=clock_timestamp()-interval '1 second' WHERE id=$1",
    id,
  );
}

Deno.test({
  name: 'Recovery refuses an unbridged root client before the first idle poll',
  ignore: !recoveryEnabled,
  async fn() {
    await using client = openClient();
    const unbridgedRoot = {
      $transaction: client.transactions.$transaction.bind(client.transactions),
      $queryRawUnsafe: client.root.$queryRawUnsafe.bind(client.root),
      $executeRawUnsafe: () => Promise.resolve(0),
      close: () => Promise.resolve(),
    };
    assertThrows(
      () =>
        createPostgresCommandOutboxRelayStore(unbridgedRoot, {
          transactionTimeoutMs: 5000,
          recovery: true,
          root: client.root,
        }),
      CommandRecoveryConfigurationError,
      'createPostgresCommandClient',
    );
  },
});

Deno.test({
  name: 'Recovery batches mixed generations, refusal, acceptance and duplicates on two replicas',
  ignore: !recoveryEnabled,
  async fn() {
    await using client = openClient();
    const signal = new AbortController().signal;
    const parked: string[] = [];
    const connect = () =>
      createPostgresCommandOutboxRelayStore(client.transactions, {
        transactionTimeoutMs: 5000,
        root: client.root,
        recovery: true,
      });
    const recovery = connect();
    const due = () => recovery.nextDue(policy.terminalPolicy, signal);
    const prune = () => recovery.pruneSettled({ now: new Date(4102444800000), limit: 100 });

    await reset(client);
    assertEquals(await due(), { deliveryInMs: null, pendingInMs: null });
    const ids = Array.from({ length: 64 }, (_, i) => String(i));
    await seedOutbox(client, ids.map((id) => ({ id })));
    assertEquals(await due(), { deliveryInMs: 0, pendingInMs: null });
    const rows = (await Promise.all(
      ['a', 'b'].map((claimToken) =>
        connect().claimDue({ ...generation(claimToken), limit: 32 }, signal)
      ),
    )).flat();
    assertEquals(new Set(rows.map((r) => r.id)).size, 64);
    assert(rows.every((row) => row.remainingMs > 0 && row.failureCount === 0));
    assert((await due()).deliveryInMs! > 0);
    const publish = rows.map((row) => ({
      ...row,
      result: 'published' as const,
      acceptance: { identity: 'job-' + row.id, acceptedAt: new Date(1000 + Number(row.id)) },
    }));
    await assertRejects(() => recovery.settle([publish[0], publish[0]], policy, signal), TypeError);
    const old = publish[0];
    await expireRow(client, old.id);
    const [expired] = await client.root.$queryRawUnsafe<{ claimUntil: Date }[]>(
      `SELECT claim_until AT TIME ZONE 'UTC' AS "claimUntil" FROM netscript_command_outbox WHERE id=$1`,
      old.id,
    );
    assertEquals(
      await recovery.settle([{ ...old, claimUntil: expired.claimUntil }], policy, signal),
      [],
    );
    const [replacement] = await recovery.claimDue(generation('replacement'), signal);
    assertEquals(
      [replacement.id, replacement.dedupeKey, replacement.attemptCount, replacement.failureCount],
      [old.id, 'stable', 2, 0],
    );
    const changed = await recovery.settle(publish, policy, signal);
    assertEquals([...changed].sort(), ids.filter((id) => id !== old.id).sort());
    assertEquals(await recovery.settle(publish, policy, signal), []);
    assertEquals(await recovery.settle([{ ...replacement, result: 'unstarted' }], policy, signal), [
      old.id,
    ]);
    const [returned] = await recovery.claimDue(generation('returned'), signal);
    assertEquals([returned.attemptCount, returned.failureCount], [3, 0]);
    await expireRow(client, returned.id);
    assertEquals(
      await recovery.claimDue({
        ...generation('exhausted'),
        onParked: (id) => parked.push(id),
      }, signal),
      [],
    );
    assertEquals(parked, [old.id]);
    assertEquals(await due(), { deliveryInMs: null, pendingInMs: null });
    for (
      const row of await client.root.$queryRawUnsafe<
        { id: string; acceptanceIdentity: string; acceptedAt: Date }[]
      >(
        `SELECT id, acceptance_identity AS "acceptanceIdentity", accepted_at AT TIME ZONE 'UTC' AS "acceptedAt" FROM netscript_command_outbox`,
      )
    ) {
      if (row.id === old.id) continue;
      assertEquals(
        [row.acceptanceIdentity, row.acceptedAt],
        ['job-' + row.id, new Date(1000 + Number(row.id))],
      );
    }
    assertEquals((await prune()).deleted, 63);
    const remaining = await client.root.$queryRawUnsafe<{ id: string }[]>(
      'SELECT id FROM netscript_command_outbox',
    );
    assertEquals(remaining.map((row) => row.id), [old.id]);
    await reset(client);
  },
});

Deno.test({
  name: 'Terminal and notification recovery survive final lease loss, restart, retry and retention',
  ignore: !recoveryEnabled,
  async fn() {
    await using client = openClient();
    const signal = new AbortController().signal;
    const legacyStore = createPostgresCommandOutboxRelayStore(client.transactions, {
      transactionTimeoutMs: 5000,
    });
    const connect = () =>
      createPostgresCommandOutboxRelayStore(client.transactions, {
        transactionTimeoutMs: 5000,
        root: client.root,
        recovery: true,
      });
    const recovery = connect();
    const due = () => recovery.nextDue(policy.terminalPolicy, signal);
    const pending = (token: string) =>
      connect().claimPending(
        { ...generation(token), terminalPolicy: policy.terminalPolicy },
        signal,
      );
    const prune = () => recovery.pruneSettled({ now: new Date(4102444800000), limit: 100 });

    await reset(client);
    await seedOutbox(client, [{ id: 'event' }]);
    const [first] = await recovery.claimDue(generation('first'), signal);
    const fail = {
      result: 'failed' as const,
      failure: 'unavailable' as const,
      retryDelayMs: 60000,
    };
    await recovery.settle([{ ...first, ...fail }], policy, signal);
    const delayMs = (await due()).deliveryInMs!;
    assert(delayMs > 0 && delayMs <= 60000);
    await client.root.$queryRawUnsafe(
      'UPDATE netscript_command_outbox SET available_at = $1 WHERE id = $2',
      new Date(0),
      first.id,
    );
    const [last] = await recovery.claimDue(generation('last'), signal);
    assertEquals(last.failureCount, 1);
    await expireRow(client, last.id);
    const [again] = await connect().claimDue(generation('again'), signal);
    assertEquals([again.attemptCount, again.failureCount], [3, 1]);
    assertEquals(await recovery.settle([{ ...last, ...fail }], policy, signal), []);
    assertEquals(await recovery.settle([{ ...again, ...fail }], policy, signal), ['event']);
    assertEquals(await due(), { deliveryInMs: null, pendingInMs: 0 });
    await assertRejects(() => connect().nextDue(null, signal), Error, 'policy');
    await assertRejects(() => connect().nextDue('other', signal), Error, 'policy');
    assertEquals((await prune()).deleted, 0);
    assertEquals(
      (await legacyStore.pruneSettled({ now: new Date(4102444800000), limit: 100 })).deleted,
      0,
    );
    const callbacks = (await Promise.all([pending('n1'), pending('n2')])).flat();
    assertEquals(callbacks.length, 1);
    const [callback] = callbacks;
    assertEquals(
      [
        callback.attemptCount,
        callback.failureCount,
        callback.failure,
        callback.notificationAttempts,
      ],
      [3, 2, 'unavailable', 1],
    );
    assert((await due()).pendingInMs! > 0);
    await expireRow(client, callback.id);
    const [expired] = await client.root.$queryRawUnsafe<{ claimUntil: Date }[]>(
      `SELECT claim_until AT TIME ZONE 'UTC' AS "claimUntil" FROM netscript_command_outbox WHERE id=$1`,
      callback.id,
    );
    assertEquals(
      await recovery.settlePending({ ...callback, claimUntil: expired.claimUntil }, 'ack', signal),
      false,
    );
    assertEquals(await recovery.claimDue(generation('never-republish'), signal), []);
    assertEquals((await prune()).deleted, 0);
    const [repeat] = await pending('repeat');
    assertEquals([repeat.id, repeat.notificationAttempts], ['event', 2]);
    assertEquals(await recovery.settlePending(callback, 'ack', signal), false);
    assertEquals(await recovery.settlePending(repeat, { retryDelayMs: 60000 }, signal), true);
    assert((await due()).pendingInMs! > 0);
    assertEquals(await pending('early'), []);
    await client.root.$queryRawUnsafe(
      "UPDATE netscript_command_outbox SET notification_at=clock_timestamp()-interval '1 second'",
    );
    const [retry] = await pending('retry');
    assertEquals(retry.notificationAttempts, 3);
    assertEquals(await recovery.settlePending(retry, 'ack', signal), true);
    assertEquals(await recovery.settlePending(retry, 'ack', signal), false);
    assertEquals(await connect().nextDue(null, signal), { deliveryInMs: null, pendingInMs: null });
    assertEquals((await prune()).deleted, 1);
  },
});

Deno.test({
  name: 'Backward clock steps cannot increase delivery or callback budgets',
  ignore: !recoveryEnabled,
  async fn() {
    await using client = openClient();
    const signal = new AbortController().signal;
    const recovery = createPostgresCommandOutboxRelayStore(client.transactions, {
      transactionTimeoutMs: 5000,
      root: client.root,
      recovery: true,
    });
    const pending = (token: string) =>
      recovery.claimPending(
        { ...generation(token), terminalPolicy: policy.terminalPolicy },
        signal,
      );

    await reset(client);
    await seedOutbox(client, [{ id: 'clock-step' }]);
    await client.root.$queryRawUnsafe(`CREATE FUNCTION shift_relay_expiry() RETURNS trigger
      LANGUAGE plpgsql AS $$ BEGIN
        NEW.claim_until := NEW.claim_until + interval '1 minute';
        RETURN NEW;
      END $$`);
    try {
      await client.root.$queryRawUnsafe(
        `CREATE TRIGGER shift_expiry BEFORE UPDATE ON netscript_command_outbox
        FOR EACH ROW WHEN (NEW.id = 'clock-step' AND NEW.claim_token IS NOT NULL)
        EXECUTE FUNCTION shift_relay_expiry()`,
      );
      const claim = generation('shifted-delivery');
      const [delivery] = await recovery.claimDue(claim, signal);
      assertEquals(
        await recovery.settle(
          [{ ...delivery, result: 'failed', failure: 'misconfigured', retryDelayMs: null }],
          policy,
          signal,
        ),
        ['clock-step'],
      );
      const [callback] = await pending('shifted-callback');
      assertEquals(await recovery.settlePending(callback, 'ack', signal), true);
      assertEquals([delivery.remainingMs, callback.remainingMs], [claim.leaseMs, claim.leaseMs]);
    } finally {
      await client.root.$queryRawUnsafe(
        'DROP TRIGGER IF EXISTS shift_expiry ON netscript_command_outbox',
      );
      await client.root.$queryRawUnsafe('DROP FUNCTION IF EXISTS shift_relay_expiry()');
    }
  },
});

Deno.test({
  name: 'Host cancellation after claim SQL rolls back delivery and callback ownership',
  ignore: !recoveryEnabled,
  async fn() {
    await using client = openClient();
    const signal = new AbortController().signal;
    const recovery = createPostgresCommandOutboxRelayStore(client.transactions, {
      transactionTimeoutMs: 5000,
      root: client.root,
      recovery: true,
    });
    const due = () => recovery.nextDue(policy.terminalPolicy, signal);
    const pending = (token: string) =>
      recovery.claimPending(
        { ...generation(token), terminalPolicy: policy.terminalPolicy },
        signal,
      );
    const prune = () => recovery.pruneSettled({ now: new Date(4102444800000), limit: 100 });

    await reset(client);
    await seedOutbox(client, [{ id: 'cancel' }]);
    function interrupt(host: AbortController) {
      return createPostgresCommandOutboxRelayStore<PostgresCommandClient>({
        $transaction(work, options) {
          return client.transactions.$transaction(
            (tx) =>
              work({
                async $queryRawUnsafe<T>(sql: string, ...values: unknown[]) {
                  const result = await tx.$queryRawUnsafe<T>(sql, ...values);
                  host.abort();
                  return result;
                },
                $executeRawUnsafe: (sql, ...values) => tx.$executeRawUnsafe(sql, ...values),
              }),
            options,
          );
        },
      }, { root: client.root, recovery: true, transactionTimeoutMs: 5000 });
    }
    const stopDelivery = new AbortController();
    await assertRejects(
      () => interrupt(stopDelivery).claimDue(generation('abort-delivery'), stopDelivery.signal),
      DOMException,
    );
    assertEquals(await due(), { deliveryInMs: 0, pendingInMs: null });
    const [row] = await recovery.claimDue(generation('delivery'), signal);
    assertEquals([row.attemptCount, row.failureCount], [1, 0]);
    await recovery.settle(
      [{ ...row, result: 'failed', failure: 'misconfigured', retryDelayMs: null }],
      policy,
      signal,
    );
    const stopCallback = new AbortController();
    await assertRejects(
      () =>
        interrupt(stopCallback).claimPending(
          { ...generation('abort-callback'), terminalPolicy: policy.terminalPolicy },
          stopCallback.signal,
        ),
      DOMException,
    );
    assertEquals(await due(), { deliveryInMs: null, pendingInMs: 0 });
    assertEquals((await prune()).deleted, 0);
    const [callback] = await pending('callback');
    assertEquals([callback.notificationAttempts, callback.replacedExpired], [1, false]);
    assertEquals(await recovery.settlePending(callback, 'ack', signal), true);
    assertEquals((await prune()).deleted, 1);
  },
});

Deno.test({
  name: 'Pending shutdown refunds only its live claim and retains prior expiry and retry history',
  ignore: !recoveryEnabled,
  async fn() {
    await using client = openClient();
    const signal = new AbortController().signal;
    const recovery = createPostgresCommandOutboxRelayStore(client.transactions, {
      transactionTimeoutMs: 5000,
      root: client.root,
      recovery: true,
    });
    const due = () => recovery.nextDue(policy.terminalPolicy, signal);
    const pending = (token: string) =>
      recovery.claimPending(
        { ...generation(token), terminalPolicy: policy.terminalPolicy },
        signal,
      );
    const prune = () => recovery.pruneSettled({ now: new Date(4102444800000), limit: 100 });

    await reset(client);
    await seedOutbox(client, [{ id: 'shutdown' }]);
    const [delivery] = await recovery.claimDue(generation('delivery'), signal);
    await recovery.settle(
      [{ ...delivery, result: 'failed', failure: 'misconfigured', retryDelayMs: null }],
      policy,
      signal,
    );
    const release = (lease: typeof delivery) => recovery.settlePending(lease, 'unstarted', signal);
    for (let i = 0; i < 4; i++) {
      const [unused] = await pending('shutdown-' + i);
      assertEquals(unused.notificationAttempts, 1);
      assertEquals(await release(unused), true);
      assertEquals(await release(unused), false);
      assertEquals(await due(), { deliveryInMs: null, pendingInMs: 0 });
      assertEquals((await prune()).deleted, 0);
    }
    const [failure] = await pending('real-error');
    assertEquals(await recovery.settlePending(failure, { retryDelayMs: 60000 }, signal), true);
    await client.root.$queryRawUnsafe(
      "UPDATE netscript_command_outbox SET notification_at=clock_timestamp()-interval '1 second'",
    );
    const [interrupted] = await pending('interrupted');
    assertEquals(interrupted.notificationAttempts, 2);
    await expireRow(client, interrupted.id);
    const [expired] = await client.root.$queryRawUnsafe<{ claimUntil: Date }[]>(
      `SELECT claim_until AT TIME ZONE 'UTC' AS "claimUntil" FROM netscript_command_outbox WHERE id=$1`,
      interrupted.id,
    );
    assertEquals(await release({ ...interrupted, claimUntil: expired.claimUntil }), false);
    const [replacement] = await pending('replacement');
    assertEquals(replacement.notificationAttempts, 3);
    assertEquals(replacement.replacedExpired, true);
    assertEquals(await release(interrupted), false);
    assertEquals(await release(replacement), true);
    assertEquals((await prune()).deleted, 0);
    const [actual] = await pending('actual');
    assertEquals(actual.notificationAttempts, 3);
    assertEquals(actual.replacedExpired, false);
    assertEquals(await recovery.settlePending(actual, 'ack', signal), true);
    assertEquals((await prune()).deleted, 1);
  },
});

Deno.test({
  name: 'PostgreSQL listener subscribes, receives a payload-free root hint and closes',
  ignore: !recoveryEnabled,
  async fn() {
    await using client = openClient();
    const channel = 'private_relay';
    const listener = createPostgresRelayListener({
      connectionString: listenerConnectionString(),
      channel,
    });
    const notify = createPostgresOutboxNotifier(client.root, channel);
    const host = new AbortController();
    const received = Promise.withResolvers<void>();
    let subscribed = false;
    const close = await listener.listen(() => {
      if (subscribed) received.resolve();
    }, host.signal);
    subscribed = true;
    const timer = setTimeout(() => received.reject(new Error('No notification')), 5000);
    try {
      await notify(host.signal);
      assertEquals(notify.dropped, 0);
      await received.promise;
    } finally {
      clearTimeout(timer);
      host.abort();
      await close();
      await notify.close();
    }
  },
});
