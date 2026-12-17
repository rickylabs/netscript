import { assert, assertEquals, assertRejects, assertThrows } from '@std/assert';
import {
  type ClaimedCommandOutboxRow,
  type CommandOutboxPublication,
  type CommandOutboxRelayOptions,
  type CommandOutboxRelayStore,
  type CommandOutboxRelease,
  CommandRelayError,
  type CommandRelayFailureClass,
  createCommandOutboxRelay,
} from '../commands-relay.ts';
const parent = '00-' + 'a'.repeat(32) + '-' + 'b'.repeat(16) + '-01';
function row(id = 'message'): ClaimedCommandOutboxRow {
  return {
    id,
    executionId: 'execution',
    commandName: 'project.rename',
    commandVersion: 1,
    destination: 'sink',
    topic: 'job.rename',
    payloadJson: '{"name":"safe"}',
    dedupeKey: 'stable',
    correlationId: 'correlation',
    traceparent: parent,
    attemptCount: 1,
    claimToken: 'lease',
    claimUntil: new Date(2000),
  };
}
function fixture(rows: readonly ClaimedCommandOutboxRow[] = [row()]) {
  const releases: CommandOutboxRelease[] = [],
    publications: CommandOutboxPublication[] = [],
    claims: string[] = [],
    events: string[] = [];
  let pending = [...rows];
  let current = 1000;
  const store: CommandOutboxRelayStore = {
    claim(request) {
      claims.push(request.claimToken);
      events.push('claim');
      const selected = pending.slice(0, request.limit);
      pending = pending.slice(request.limit);
      return Promise.resolve(selected.map((r) => ({ ...r, claimToken: request.claimToken })));
    },
    markPublished(request) {
      events.push('mark');
      publications.push(request);
      return Promise.resolve(true);
    },
    release(request) {
      releases.push(request);
      return Promise.resolve(true);
    },
  };
  const options: CommandOutboxRelayOptions = {
    store,
    sinks: new Map([['sink', {
      id: 'sink',
      publish() {
        events.push('publish');
        return Promise.resolve({ identity: 'run', acceptedAt: new Date(1000) });
      },
    }]]),
    clock: { now: () => new Date(current) },
    ids: { next: () => `generation-${claims.length}` },
    batchSize: 4,
    concurrency: 2,
    leaseMs: 100,
    maxAttempts: 3,
    maxRetryDelayMs: 1000,
    classify: () => 'unavailable',
    retryAt: (_attempt, now) => new Date(now.getTime() + 10),
  };
  return {
    options,
    store,
    releases,
    publications,
    claims,
    events,
    setTime(value: number) {
      current = value;
    },
    add(record: ClaimedCommandOutboxRow) {
      pending.push(record);
    },
  };
}
Deno.test('relay decodes canonical payload and W3C before publication and refuses corrupt rows or missing sinks', async () => {
  const f = fixture([row('json'), row('trace'), row('missing')]);
  const records = [{ ...row('json'), payloadJson: '{"b":2,"a":1}' }, {
    ...row('trace'),
    traceparent: 'invalid',
  }, { ...row('missing'), destination: 'absent' }];
  const g = fixture(records);
  const relay = createCommandOutboxRelay(g.options);
  assertEquals(await relay.drainOnce(), 0);
  assertEquals(g.publications.length, 0);
  assertEquals(g.releases.length, 3);
  assertEquals(g.events, ['claim']);
  assert(g.releases.every((r) => r.failure === 'misconfigured'));
  await relay.stop();
  assertThrows(() => createCommandOutboxRelay({ ...f.options, batchSize: 0 }), TypeError);
});
Deno.test('relay publishes before settlement with copied registry fresh generations and normalized acceptance', async () => {
  const f = fixture();
  const sinks = new Map(f.options.sinks);
  let seen: unknown;
  sinks.set('sink', {
    id: 'sink',
    publish(message) {
      seen = message;
      f.events.push('publish');
      return Promise.resolve({ identity: 'run', acceptedAt: new Date(1000) });
    },
  });
  const relay = createCommandOutboxRelay({ ...f.options, sinks });
  sinks.clear();
  assertEquals(await relay.drainOnce(), 1);
  assertEquals(f.events, ['claim', 'publish', 'mark']);
  assertEquals(seen, {
    id: 'message',
    destination: 'sink',
    topic: 'job.rename',
    payload: { name: 'safe' },
    dedupeKey: 'stable',
    correlationId: 'correlation',
    trace: { traceparent: parent },
  });
  assertEquals(f.publications[0].acceptance, { identity: 'run', acceptedAt: new Date(1000) });
  f.add(row('next'));
  assertEquals(await relay.drainOnce(), 1);
  assertEquals(f.claims, ['generation-0', 'generation-1']);
  await relay.stop();
});
Deno.test('relay publication then settlement crash redelivers stable key with explicitly idempotent downstream persistence', async () => {
  const f = fixture();
  const accepted: string[] = [], applied = new Set<string>();
  let fail = true;
  f.store.markPublished = async () => {
    if (fail) throw new Error('commit acknowledgement lost');
    return await Promise.resolve(true);
  };
  const sink = {
    id: 'sink',
    publish(message: { dedupeKey: string }) {
      accepted.push(message.dedupeKey);
      applied.add(message.dedupeKey);
      return Promise.resolve();
    },
  };
  const relay = createCommandOutboxRelay({ ...f.options, sinks: new Map([['sink', sink]]) });
  await assertRejects(() => relay.drainOnce(), Error, 'acknowledgement lost');
  assertEquals(f.releases.length, 0);
  assertEquals(accepted, ['stable']);
  f.setTime(2100);
  f.add({ ...row(), attemptCount: 2, claimUntil: new Date(2200) });
  fail = false;
  assertEquals(await relay.drainOnce(), 1);
  assertEquals(accepted, ['stable', 'stable']);
  assertEquals(applied.size, 1);
  await relay.stop();
  const before = fixture();
  before.store.claim = () => {
    throw new Error('claim unavailable');
  };
  const untouched = createCommandOutboxRelay(before.options);
  await assertRejects(() => untouched.drainOnce(), Error, 'claim unavailable');
  assertEquals(before.events, []);
  await untouched.stop();
});
Deno.test('relay bounds retry attempts failure classes malformed receipts and invalid backoff without losing ownership', async () => {
  for (const mode of ['reject', 'receipt', 'classifier', 'retry', 'exhausted']) {
    const f = fixture([{ ...row(), attemptCount: mode === 'exhausted' ? 3 : 1 }]);
    const relay = createCommandOutboxRelay({
      ...f.options,
      sinks: new Map([['sink', {
        id: 'sink',
        publish() {
          if (mode === 'receipt') {
            return Promise.resolve({ identity: '', acceptedAt: new Date(NaN) });
          }
          throw mode === 'reject' || mode === 'exhausted'
            ? new CommandRelayError('rejected')
            : new Error('private detail');
        },
      }]]),
      classify: (): CommandRelayFailureClass => {
        const broken: { failure: CommandRelayFailureClass } = { failure: 'unavailable' };
        if (mode === 'classifier') Reflect.set(broken, 'failure', 'open');
        return broken.failure;
      },
      retryAt: () => mode === 'retry' ? new Date(999) : new Date(1010),
    });
    assertEquals(await relay.drainOnce(), 0);
    assertEquals(f.publications.length, 0);
    assertEquals(f.releases.length, 1);
    const release = f.releases[0];
    assertEquals(
      release.failure,
      mode === 'receipt'
        ? 'invalid_response'
        : mode === 'classifier' || mode === 'retry'
        ? 'misconfigured'
        : mode === 'reject' || mode === 'exhausted'
        ? 'rejected'
        : 'unavailable',
    );
    assertEquals(
      release.disposition,
      mode === 'exhausted' || mode === 'retry' ? 'terminal' : 'retry',
    );
    assertEquals(release.now, new Date(1000));
    await relay.stop();
  }
});
Deno.test('relay stop aborts publishers and awaits all overlapping drains under one concurrency ceiling', async () => {
  const f = fixture([
    row('one'),
    row('two'),
    row('three'),
    row('four'),
    row('five'),
    row('six'),
    row('seven'),
    row('eight'),
  ]);
  const started = Promise.withResolvers<void>(), finish = Promise.withResolvers<void>();
  let running = 0, maximum = 0, published = 0;
  const signals: AbortSignal[] = [];
  const relay = createCommandOutboxRelay({
    ...f.options,
    sinks: new Map([['sink', {
      id: 'sink',
      async publish(_message, signal) {
        assert(signal);
        signals.push(signal);
        running++;
        published++;
        maximum = Math.max(maximum, running);
        if (running === 2) started.resolve();
        await finish.promise;
        running--;
      },
    }]]),
  });
  const first = relay.drainOnce(), second = relay.drainOnce();
  await started.promise;
  let stopped = false;
  const stopping = relay.stop().then(() => {
    stopped = true;
  });
  await Promise.resolve();
  assertEquals(stopped, false);
  assert(signals.every((s) => s.aborted));
  assertEquals(f.releases.map((r) => r.id), ['three', 'four']);
  finish.resolve();
  await Promise.all([first, second, stopping]);
  assertEquals(stopped, true);
  assertEquals(maximum, 2);
  assertEquals(published, 2);
  assertEquals(f.claims.length, 1);
  assertEquals(f.releases.length, 2);
  assertEquals(await relay.drainOnce(), 0);
  assertEquals(f.publications.length, 0);
});
Deno.test('relay observer failures preserve exactly one publication and finite privacy-safe tracing inputs', async () => {
  const f = fixture();
  let calls = 0;
  const starts: unknown[] = [];
  const observer = {
    async traceRelay<T>(
      start: unknown,
      operation: (span: { finish(): void }) => Promise<T>,
    ): Promise<T> {
      starts.push(start);
      const result = await operation({
        finish() {
          throw new Error('observer');
        },
      });
      throw Object.assign(new Error('end'), { result });
    },
    async tracePublish<T>(
      start: unknown,
      operation: (span: { finish(): void }) => Promise<T>,
    ): Promise<T> {
      calls++;
      starts.push(start);
      return await operation({
        finish() {
          throw new Error('observer');
        },
      });
    },
  };
  const relay = createCommandOutboxRelay({
    ...f.options,
    provider: 'postgres',
    telemetry: observer,
  });
  assertEquals(await relay.drainOnce(), 1);
  assertEquals(calls, 1);
  assertEquals(f.events, ['claim', 'publish', 'mark']);
  assertEquals(starts, [{
    name: 'project.rename',
    definitionVersion: 1,
    provider: 'postgres',
    isolation: 'default',
    idempotency: 'claimed',
  }, {
    name: 'project.rename',
    definitionVersion: 1,
    provider: 'postgres',
    isolation: 'default',
    idempotency: 'claimed',
  }]);
  await relay.stop();
});

Deno.test('interrupted relay attempts remain recoverable even after the final claim', async () => {
  for (const attemptCount of [1, 3, 4]) {
    for (const rejects of [false, true]) {
      const f = fixture([{ ...row(), attemptCount }]);
      const started = Promise.withResolvers<void>();
      const relay = createCommandOutboxRelay({
        ...f.options,
        sinks: new Map([['sink', {
          id: 'sink',
          async publish(_message, signal) {
            assert(signal);
            started.resolve();
            await new Promise<void>((resolve) =>
              signal.addEventListener('abort', () => resolve(), { once: true })
            );
            if (rejects) throw signal.reason;
          },
        }]]),
        retryAt() {
          throw new Error('shutdown must not consult retry policy');
        },
      });
      const drain = relay.drainOnce();
      await Promise.race([
        started.promise,
        drain.then(() => {
          throw new Error('skipped sink');
        }),
      ]);
      await relay.stop();
      assertEquals(await drain, 0);
      assertEquals(f.releases, []);
      assertEquals(f.publications, []);

      f.setTime(2100);
      f.add({ ...row(), attemptCount: attemptCount + 1, claimUntil: new Date(2200) });
      const replacement = createCommandOutboxRelay(f.options);
      assertEquals(await replacement.drainOnce(), 1);
      assertEquals(f.publications[0]?.id, 'message');
      assertEquals(f.publications[0]?.claimToken, 'generation-1');
      await replacement.stop();
    }
  }
});

Deno.test('a failed redelivery after lease loss retains the actual failure', async () => {
  const f = fixture([{ ...row(), attemptCount: 4 }]);
  const relay = createCommandOutboxRelay({
    ...f.options,
    sinks: new Map([['sink', {
      id: 'sink',
      publish() {
        throw new CommandRelayError('rejected');
      },
    }]]),
  });
  assertEquals(await relay.drainOnce(), 0);
  assertEquals(f.releases[0]?.disposition, 'terminal');
  assertEquals(f.releases[0]?.failure, 'rejected');
  await relay.stop();
});

Deno.test('live drains allow the final recovery and stop beyond the total claim ceiling', async () => {
  for (const maxAttempts of [3, 10_000]) {
    const last = maxAttempts + 3;
    const f = fixture([
      { ...row('last'), attemptCount: last },
      { ...row('over'), attemptCount: last + 1 },
      { ...row('many'), attemptCount: last + 5000 },
    ]);
    const relay = createCommandOutboxRelay({ ...f.options, maxAttempts });
    assertEquals(await relay.drainOnce(), 1);
    assertEquals(f.publications.map((r) => r.id), ['last']);
    assertEquals(f.events.filter((e) => e === 'publish').length, 1);
    assertEquals(f.releases.map((r) => [r.id, r.disposition, r.failure]).sort(), [
      ['many', 'terminal', 'timeout'],
      ['over', 'terminal', 'timeout'],
    ]);
    await relay.stop();
  }
});

Deno.test('shutdown while claiming retries even at or above the safety ceiling', async () => {
  const f = fixture(
    [3, 1024, 1025, 5000].map((attemptCount) => ({ ...row(String(attemptCount)), attemptCount })),
  );
  const claimed = Promise.withResolvers<void>(), resume = Promise.withResolvers<void>();
  const original = f.store.claim;
  f.store.claim = async (request) => {
    const result = await original(request);
    claimed.resolve();
    await resume.promise;
    return result;
  };
  const relay = createCommandOutboxRelay({
    ...f.options,
    retryAt() {
      throw new Error('no backoff on stop');
    },
  });
  const draining = relay.drainOnce();
  await claimed.promise;
  const stop = relay.stop();
  resume.resolve();
  await stop;
  assertEquals(await draining, 0);
  assertEquals(f.events, ['claim']);
  assertEquals(
    f.releases,
    ['3', '1024', '1025', '5000'].map((id) => ({
      id,
      claimToken: 'generation-0',
      now: new Date(1000),
      failure: 'unavailable',
      disposition: 'retry',
      retryAt: new Date(1001),
    })),
  );
});

Deno.test('one failed return cannot strand the batch or overwrite stale and expired claims', async () => {
  const f = fixture([row('uncertain'), row('fails'), row('taken'), row('live'), {
    ...row('expired'),
    claimUntil: new Date(1000),
  }]);
  const started = Promise.withResolvers<void>(), finish = Promise.withResolvers<void>();
  const owners = new Map([['taken', 'other'], ['live', 'generation-0']]);
  const calls: string[] = [];
  const returned = Promise.withResolvers<void>();
  f.store.release = (r, signal) => {
    assertEquals(signal, undefined);
    calls.push(r.id);
    if (r.id === 'fails') throw new Error('return failed');
    if (owners.get(r.id) !== r.claimToken) return Promise.resolve(false);
    owners.delete(r.id);
    returned.resolve();
    return Promise.resolve(true);
  };
  const relay = createCommandOutboxRelay({
    ...f.options,
    batchSize: 5,
    concurrency: 1,
    sinks: new Map([['sink', {
      id: 'sink',
      publish() {
        started.resolve();
        return finish.promise;
      },
    }]]),
  });
  const drain = relay.drainOnce();
  await started.promise;
  const stop = relay.stop();
  await returned.promise;
  assertEquals(calls, ['fails', 'taken', 'live']);
  assertEquals([...owners], [['taken', 'other']]);
  finish.resolve();
  await assertRejects(() => drain, Error, 'return failed');
  await stop;
  assertEquals(f.publications, []);
  assertEquals(calls, ['fails', 'taken', 'live']);
});

Deno.test('queued dispatch and settlement require time strictly before claim expiry', async () => {
  for (const time of [1999, 2000, 2001]) {
    const f = fixture([row('first'), row('queued')]);
    const ids: string[] = [];
    const relay = createCommandOutboxRelay({
      ...f.options,
      concurrency: 1,
      sinks: new Map([['sink', {
        id: 'sink',
        publish(message) {
          ids.push(message.id);
          f.setTime(time);
          return Promise.resolve();
        },
      }]]),
    });
    assertEquals(await relay.drainOnce(), time < 2000 ? 2 : 0);
    assertEquals(ids, time < 2000 ? ['first', 'queued'] : ['first']);
    assertEquals(f.publications.length, time < 2000 ? 2 : 0);
    assertEquals(f.releases, []);
    await relay.stop();
  }
});

Deno.test('time spent in async telemetry can expire a lease before dispatch', async () => {
  for (const time of [1999, 2000]) {
    const f = fixture();
    const relay = createCommandOutboxRelay({
      ...f.options,
      provider: 'postgres',
      telemetry: {
        traceRelay(_start, invoke) {
          return invoke({ finish() {} });
        },
        async tracePublish(_start, invoke) {
          await Promise.resolve();
          f.setTime(time);
          return await invoke({ finish() {} });
        },
      },
    });
    assertEquals(await relay.drainOnce(), time < 2000 ? 1 : 0);
    assertEquals(f.events, time < 2000 ? ['claim', 'publish', 'mark'] : ['claim']);
    assertEquals(f.releases, []);
    await relay.stop();
  }
});

Deno.test('shutdown returns a large unused batch within the concurrency bound while publishers block', async () => {
  for (const concurrency of [1, 3]) {
    const f = fixture(Array.from({ length: 64 }, (_, i) => row(String(i))));
    const started = Promise.withResolvers<void>(), finish = Promise.withResolvers<void>();
    const returned = Promise.withResolvers<void>();
    let running = 0, peak = 0, published = 0;
    const times: number[] = [];
    f.store.release = async (r) => {
      peak = Math.max(++running, peak);
      times.push(r.now.getTime());
      f.setTime(1000 + times.length);
      await Promise.resolve();
      running--;
      if (times.length === 64 - concurrency) returned.resolve();
      return true;
    };
    const relay = createCommandOutboxRelay({
      ...f.options,
      batchSize: 64,
      concurrency,
      sinks: new Map([['sink', {
        id: 'sink',
        publish() {
          if (++published === concurrency) started.resolve();
          return finish.promise;
        },
      }]]),
    });
    const drain = relay.drainOnce();
    await started.promise;
    const stop = relay.stop();
    await returned.promise;
    assertEquals(peak, concurrency);
    assertEquals(times, Array.from({ length: 64 - concurrency }, (_, i) => 1000 + i));
    finish.resolve();
    await stop;
    assertEquals(await drain, 0);
    assertEquals(published, concurrency);
    assertEquals(f.publications, []);
  }
});

Deno.test('slow sinks stop dispatching after three recovery claims beyond maxAttempts', async () => {
  for (const reject of [false, true]) {
    const f = fixture([]);
    let now = 1000, calls = 0;
    const relay = createCommandOutboxRelay({
      ...f.options,
      sinks: new Map([['sink', {
        id: 'sink',
        publish(message) {
          assertEquals(message.id, 'message');
          calls++;
          now += 101;
          f.setTime(now);
          if (reject) throw new CommandRelayError('rejected');
          return Promise.resolve({ identity: 'accepted', acceptedAt: new Date(now) });
        },
      }]]),
    });
    for (let attemptCount = 1; attemptCount <= 7; attemptCount++) {
      f.add({ ...row(), attemptCount, claimUntil: new Date(now + 100) });
      assertEquals(await relay.drainOnce(), 0);
    }
    await relay.stop();
    assertEquals(calls, 6);
    assertEquals(f.publications.length, 0);
    assertEquals(f.releases.map((r) => [r.disposition, r.failure, r.claimToken]), [
      ['terminal', 'timeout', 'generation-6'],
    ]);
  }
});

Deno.test('stop settles only checked live acceptance and respects a lost token', async () => {
  for (const mode of ['live', 'expired', 'invalid', 'lost', 'caller', 'throws']) {
    const f = fixture();
    const entered = Promise.withResolvers<void>();
    const finish = Promise.withResolvers<void>();
    const caller = new AbortController();
    const relay = createCommandOutboxRelay({
      ...f.options,
      store: {
        ...f.store,
        async markPublished(request, signal) {
          assert(signal && !signal.aborted);
          assertEquals(request.claimToken, 'generation-0');
          assertEquals(request.acceptance, { identity: 'checked', acceptedAt: new Date(1010) });
          await f.store.markPublished(request, signal);
          if (mode === 'throws') throw new Error('uncertain settlement');
          return mode !== 'lost';
        },
      },
      sinks: new Map([['sink', {
        id: 'sink',
        async publish(_event, signal) {
          entered.resolve();
          await finish.promise;
          assert(signal?.aborted);
          return { identity: mode === 'invalid' ? '' : 'checked', acceptedAt: new Date(1010) };
        },
      }]]),
    });
    const drain = relay.drainOnce(caller.signal);
    await entered.promise;
    if (mode === 'expired') f.setTime(2000);
    else f.setTime(1011);
    if (mode === 'caller') caller.abort();
    const stopped = mode === 'caller' ? undefined : relay.stop();
    finish.resolve();
    if (mode === 'throws') await assertRejects(() => drain, Error, 'uncertain settlement');
    else assertEquals(await drain, mode === 'live' ? 1 : 0);
    await (stopped ?? relay.stop());
    assertEquals(f.publications.length, ['live', 'lost', 'throws'].includes(mode) ? 1 : 0);
    assertEquals(f.releases, []);
  }
});
