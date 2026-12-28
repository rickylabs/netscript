import { assert, assertEquals, assertRejects } from '@std/assert';
import {
  type CommandOutboxRecoveryStore,
  type CommandOutboxSettlement,
  type CommandPendingRow,
  type CommandRecoveryRow,
  type CommandRelayDelivery,
  type CommandTerminalEvent,
  runCommandRelay,
  type RunCommandRelayOptions,
} from '../commands-relay.ts';
import { CommandRecoveryConfigurationError } from '@netscript/database/commands';
import { createOtelCommandTelemetryPort } from '@netscript/telemetry/commands';
import { injectContext } from '@netscript/telemetry/context';
import { recording } from '../../telemetry/tests/commands/native-fixture.ts';

const parent = '00-' + 'a'.repeat(32) + '-' + 'b'.repeat(16) + '-01';
function row(id = 'event'): CommandRecoveryRow {
  return {
    id,
    executionId: 'execution',
    commandName: 'project.rename',
    commandVersion: 1,
    destination: 'audit',
    topic: 'job.rename',
    payloadJson: '{"name":"safe"}',
    dedupeKey: 'stable',
    correlationId: 'correlation',
    traceparent: parent,
    attemptCount: 5,
    claimToken: 'lease',
    claimUntil: new Date(0),
    failureCount: 2,
    remainingMs: 30000,
  };
}
function fixture(events = [row()]) {
  const host = new AbortController();
  const batches: (readonly CommandOutboxSettlement[])[] = [];
  const delivered: CommandRelayDelivery[] = [];
  const alerts: string[] = [];
  const queue = [...events];
  const limits: number[] = [];
  const store: CommandOutboxRecoveryStore = {
    nextDue() {
      if (!queue.length) host.abort();
      return Promise.resolve({ deliveryInMs: queue.length ? 0 : null, pendingInMs: null });
    },
    claimDue({ claimToken, limit }) {
      limits.push(limit);
      return Promise.resolve(queue.splice(0, limit).map((r) => ({ ...r, claimToken })));
    },
    settle(rows) {
      batches.push(rows);
      return Promise.resolve(rows.map((r) => r.id));
    },
    claimPending() {
      throw new Error('unexpected pending claim');
    },
    settlePending() {
      throw new Error('unexpected ack');
    },
    pruneSettled() {
      throw new Error('no built-in pruning');
    },
  };
  const sink = {
    id: 'audit',
    publish(event: CommandRelayDelivery, _signal: AbortSignal): Promise<void> {
      delivered.push(event);
      return Promise.resolve();
    },
  };
  const sinks = new Map([['audit', sink]]);
  const options: RunCommandRelayOptions = {
    store,
    sinks,
    signal: host.signal,
    onAlert: (code) => alerts.push(code),
    retentionConfigured: true,
  };
  return { host, store, options, sink, sinks, alerts, batches, delivered, limits };
}

Deno.test('runner rejects legacy stores, unmatched policy, invalid budgets and registries before IO', async () => {
  const f = fixture();
  let calls = 0;
  f.store.nextDue = () => {
    calls++;
    throw new CommandRecoveryConfigurationError();
  };
  for (
    const invalid of [
      { store: { claim() {} } },
      { terminalPolicy: 'x' },
      { onTerminal: () => Promise.resolve() },
      { onTerminal: () => Promise.resolve(), terminalPolicy: 'é'.repeat(65) },
      { sinks: new Map() },
      { sinks: new Map([['other', f.sink]]) },
      { concurrency: 5, batchSize: 4 },
      { leaseMs: 1999 },
      { maxRecoveries: 0 },
      { maxFailures: 10001 },
      { drainMs: 0 },
      { maxRetryDelayMs: 86400001 },
      { scheduler: {} },
      { telemetry: {} },
      { provider: 'postgres' },
    ]
  ) {
    await assertRejects(() =>
      runCommandRelay({ ...f.options, ...invalid } as RunCommandRelayOptions)
    );
  }
  assertEquals(calls, 0);
  await assertRejects(() => runCommandRelay(f.options), CommandRecoveryConfigurationError);
  assertEquals(calls, 1);
});

Deno.test('runner surfaces a missing bridge on claim without a database retry', async () => {
  const f = fixture();
  const cause = new CommandRecoveryConfigurationError('Use createPostgresCommandClient(url)');
  let claims = 0;
  f.store.claimDue = () => {
    claims++;
    throw cause;
  };
  const error = await assertRejects(
    () =>
      runCommandRelay({
        ...f.options,
        onAlert(code) {
          f.alerts.push(code);
          f.host.abort();
        },
      }),
    CommandRecoveryConfigurationError,
    'createPostgresCommandClient(url)',
  );
  assert(error === cause);
  assertEquals(claims, 1);
  assertEquals(f.alerts, []);
  assertEquals(f.delivered, []);
});

Deno.test('runner settles 64 successes in four 16-slot waves or sixteen default waves', async () => {
  for (const concurrency of [16, 4]) {
    const f = fixture(Array.from({ length: 64 }, (_, i) => row(String(i))));
    const done = runCommandRelay(concurrency === 4 ? f.options : { ...f.options, concurrency });
    f.sinks.clear();
    await done;
    assertEquals(f.limits, Array(64 / concurrency).fill(concurrency));
    assertEquals(f.batches.length, 64 / concurrency);
    assertEquals(f.batches.flat().filter((r) => r.result === 'published').length, 64);
    assertEquals(f.delivered.length, 64);
    assertEquals(f.delivered[0].attempt, 5);
    assertEquals(f.delivered[0].trace?.traceparent, parent);
  }
});

Deno.test('restores the persisted parent and records a failed retry in a producer span', async () => {
  await recording(async (tracer, exporter) => {
    const f = fixture();
    const telemetry = createOtelCommandTelemetryPort({
      tracer,
      definitions: [{ name: 'project.rename', definitionVersion: 1 }],
    });
    let active: string | undefined;
    f.sink.publish = () => {
      active = injectContext().traceparent;
      return Promise.reject(new Error('private'));
    };
    await runCommandRelay({ ...f.options, telemetry, provider: 'postgres' });
    const spans = exporter.getFinishedSpans();
    const relay = spans.find((s) => s.name === 'command.outbox.relay')!;
    const publish = spans.find((s) => s.name === 'command.outbox.publish')!;
    assertEquals(relay.parentSpanContext?.spanId, 'b'.repeat(16));
    assertEquals(publish.parentSpanContext?.spanId, relay.spanContext().spanId);
    assertEquals(active, '00-' + 'a'.repeat(32) + '-' + publish.spanContext().spanId + '-01');
    assertEquals(publish.status.code, 2);
    assert(!JSON.stringify(publish.attributes).includes('private'));
  });
});

Deno.test('retry delay receives verified failure count with skew in either direction and invalid policy falls back', async () => {
  for (const skew of [-5000, 5000]) {
    const f = fixture();
    let count = 0;
    f.sink.publish = () => Promise.reject(new Error());
    await runCommandRelay({
      ...f.options,
      clock: { now: () => new Date(skew) },
      maxRetryDelayMs: 20,
      retryDelayMs: (n) => {
        count = n;
        return 21;
      },
    });
    assertEquals(count, 3);
    assertEquals(f.alerts, ['invalid-delay']);
    const outcome = f.batches[0][0];
    assert(
      outcome.result === 'failed' && outcome.failure === 'unavailable' &&
        outcome.retryDelayMs !== null,
    );
    assert(outcome.retryDelayMs > 0 && outcome.retryDelayMs <= 20);
  }
});

Deno.test('host shutdown drains started handlers, releases unstarted rows and never charges interruption', async () => {
  const f = fixture([row(), row('queued')]);
  let current = 0, aborted = true;
  f.sink.publish = async (_, signal) => {
    f.host.abort();
    await Promise.resolve();
    current += 500;
    aborted = signal.aborted;
  };
  await runCommandRelay({
    ...f.options,
    scheduler: {
      monotonicMs: () => current,
      sleep: (_, signal) =>
        new Promise((resolve) => signal.addEventListener('abort', () => resolve(), { once: true })),
    },
  });
  assert(!aborted);
  assertEquals(f.batches[0].map((r) => r.result), ['published', 'unstarted']);
});

Deno.test('lease budget includes claim transport and tracing and leaves late effects ambiguous', async () => {
  for (const phase of ['transport', 'trace', 'sink']) {
    const f = fixture();
    let current = 0;
    const claim = f.store.claimDue;
    f.store.claimDue = (o, s) => {
      if (phase === 'transport') current = 29500;
      return claim(o, s);
    };
    let calls = 0;
    f.sink.publish = () => {
      calls++;
      current = 29500;
      return Promise.reject(new Error('lost response'));
    };
    await runCommandRelay({
      ...f.options,
      provider: 'postgres',
      telemetry: {
        traceRelay: (_, work) => work({ finish() {} }),
        tracePublish: async (_, work) => {
          await Promise.resolve();
          if (phase === 'trace') current = 29500;
          return await work({ finish() {} });
        },
      },
      scheduler: {
        monotonicMs: () => current,
        sleep: (_, signal) =>
          new Promise((resolve) =>
            signal.addEventListener('abort', () => resolve(), { once: true })
          ),
      },
    });
    assertEquals(calls, phase === 'sink' ? 1 : 0);
    assertEquals(f.batches.flat().map((r) => r.result), phase === 'sink' ? [] : ['unstarted']);
  }
});

Deno.test('pending callback retries independently and quarantines undecodable rows without bytes', async () => {
  const f = fixture([]);
  const callbacks: CommandTerminalEvent[] = [];
  const results: unknown[] = [];
  const queue: CommandPendingRow[] = [
    { ...row(), failure: 'rejected', notificationAttempts: 3 },
    { ...row('poison'), failure: 'misconfigured', payloadJson: 'private', notificationAttempts: 1 },
  ];
  f.store.nextDue = () => {
    if (!queue.length) f.host.abort();
    return Promise.resolve({ deliveryInMs: null, pendingInMs: 0 });
  };
  f.store.claimPending = ({ claimToken }) =>
    Promise.resolve(queue.splice(0).map((r) => ({ ...r, claimToken })));
  f.store.settlePending = ({ id }, outcome) => {
    results.push([id, outcome]);
    return Promise.resolve(true);
  };
  await runCommandRelay({
    ...f.options,
    terminalPolicy: 'dead-letter',
    retryDelayMs: (n) => n * 100,
    onTerminal: (event) => {
      callbacks.push(event);
      return event.decoded ? Promise.reject(new Error()) : Promise.resolve();
    },
  });
  assertEquals(callbacks, [
    {
      id: 'event',
      destination: 'audit',
      attempt: 5,
      failure: 'rejected',
      decoded: true,
      topic: 'job.rename',
      payload: { name: 'safe' },
    },
    { id: 'poison', destination: 'audit', attempt: 5, failure: 'misconfigured', decoded: false },
  ]);
  assert(Object.isFrozen(callbacks[0].payload));
  assertEquals(results, [['event', { retryDelayMs: 300 }], ['poison', 'ack']]);
  assertEquals(f.alerts, ['notification']);
  assertEquals(f.limits, []);
});

Deno.test('coalesces wakes during scan, resubscribes after outage and closes on stop', async () => {
  const f = fixture([]);
  const steps: string[] = [];
  let wake = () => {}, current = 0, scans = 0, subscriptions = 0;
  f.store.nextDue = () => {
    steps.push('scan');
    if (++scans === 1) throw new Error('disconnected');
    if (scans === 2) {
      wake();
      wake();
    }
    if (scans === 3) f.host.abort();
    return Promise.resolve({ deliveryInMs: null, pendingInMs: null });
  };
  await runCommandRelay({
    ...f.options,
    wakeup: {
      listen(fn) {
        steps.push('listen');
        if (++subscriptions === 1) throw new Error('down');
        wake = fn;
        return Promise.resolve(() => {
          steps.push('close');
          return Promise.resolve();
        });
      },
    },
    scheduler: {
      monotonicMs: () => current,
      sleep(ms, signal) {
        if (ms === 10000 || ms === 9500) {
          return new Promise((resolve) =>
            signal.addEventListener('abort', () => resolve(), { once: true })
          );
        }
        steps.push('sleep');
        current += 1000;
        return Promise.resolve();
      },
    },
  });
  assertEquals(steps, ['listen', 'scan', 'sleep', 'listen', 'scan', 'scan', 'close']);
  assertEquals(f.alerts, ['subscription', 'database']);
});

Deno.test('lost settlement never authorizes release or retry of an already accepted effect', async () => {
  for (const throws of [true, false]) {
    const f = fixture();
    let calls = 0;
    f.store.settle = () => {
      calls++;
      if (throws) throw new Error('lost');
      return Promise.resolve([]);
    };
    await runCommandRelay({ ...f.options, maxRetryDelayMs: 1 });
    assertEquals(f.alerts, [throws ? 'database' : 'lost-lease']);
    assertEquals([calls, f.delivered.length], [1, 1]);
  }
});

Deno.test('uncooperative sink causes incomplete shutdown and cannot settle late', async () => {
  const f = fixture();
  const done = Promise.withResolvers<void>();
  const ended = Promise.withResolvers<void>();
  f.sink.publish = (_, signal) => {
    signal.addEventListener('abort', () => ended.resolve(), { once: true });
    f.host.abort();
    return done.promise;
  };
  await assertRejects(() => runCommandRelay({ ...f.options, drainMs: 1 }), Error, 'incomplete');
  await ended.promise;
  done.resolve();
  await new Promise((resolve) => setTimeout(resolve, 0));
  assertEquals(f.batches, []);
  assertEquals(f.alerts, ['incomplete-stop']);
});

Deno.test('ambiguous timeout and malformed acceptance never release or consume the failure budget', async () => {
  for (const timeout of [false, true]) {
    const f = fixture();
    const sinks: RunCommandRelayOptions['sinks'] = new Map([['audit', {
      id: 'audit',
      publish: () =>
        timeout
          ? Promise.reject(new Error('lost'))
          : Promise.resolve({ identity: '', acceptedAt: new Date() }),
    }]]);
    await runCommandRelay({ ...f.options, sinks, classify: () => 'timeout' });
    assertEquals(f.batches, []);
  }
});

Deno.test('idle scans sleep a second, wake earlier for known retries and never open a claim', async () => {
  const f = fixture([]);
  const waits: number[] = [];
  const schedule = [{ deliveryInMs: null, pendingInMs: null }, {
    deliveryInMs: 450,
    pendingInMs: 15,
  }];
  f.store.nextDue = () => {
    const due = schedule.shift();
    if (!due) f.host.abort('host shutdown');
    return Promise.resolve(due ?? { deliveryInMs: null, pendingInMs: null });
  };
  await runCommandRelay({
    ...f.options,
    terminalPolicy: 'test',
    onTerminal: () => Promise.resolve(),
    scheduler: {
      monotonicMs: () => 0,
      sleep: (ms, signal) => {
        if (ms === 10000 || ms === 9500) {
          return new Promise((resolve) =>
            signal.addEventListener('abort', () => resolve(), { once: true })
          );
        }
        waits.push(ms);
        return Promise.resolve();
      },
    },
  });
  assertEquals(waits, [1000, 15]);
  assertEquals(f.limits, []);
});
