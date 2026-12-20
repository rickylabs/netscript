import { FakeTime } from '@std/testing/time';
import { assert, assertEquals, assertRejects, assertStrictEquals } from '@std/assert';
import { CommandRecoveryConfigurationError, CommandStoreError } from '@netscript/database/commands';
import {
  type CommandOutboxRecoveryStore,
  type CommandPendingRow,
  type CommandRecoveryRow,
  runCommandRelay,
  type RunCommandRelayOptions,
} from '../commands-relay.ts';

function delivery(claimToken: string): CommandRecoveryRow {
  return {
    id: 'e',
    executionId: 'execution',
    commandName: 'order.created',
    commandVersion: 1,
    destination: 'orders',
    topic: 'created',
    payloadJson: '{}',
    dedupeKey: 'key',
    correlationId: 'order',
    attemptCount: 3,
    failureCount: 2,
    claimToken,
    claimUntil: new Date(12345),
    remainingMs: 30000,
  };
}

function pending(
  claimToken: string,
  notificationAttempts = 1,
  replacedExpired = false,
): CommandPendingRow {
  return {
    ...delivery(claimToken),
    failure: 'rejected',
    notificationAttempts,
    replacedExpired,
  };
}

function fixture() {
  const host = new AbortController();
  const events: string[] = [];
  let scans = 0;
  const store: CommandOutboxRecoveryStore = {
    nextDue() {
      if (scans++) host.abort();
      return Promise.resolve({ deliveryInMs: 0, pendingInMs: null });
    },
    claimDue({ claimToken }) {
      return Promise.resolve([delivery(claimToken)]);
    },
    claimPending({ claimToken }) {
      return Promise.resolve([pending(claimToken)]);
    },
    settle(rows) {
      events.push(...rows.map((r) => r.result));
      return Promise.resolve(rows.map((r) => r.id));
    },
    settlePending(_, outcome) {
      events.push(typeof outcome === 'string' ? outcome : 'retry');
      return Promise.resolve(true);
    },
    pruneSettled() {
      throw new Error('unexpected prune');
    },
  };
  const sink = {
    id: 'orders',
    publish(_event: unknown, _signal: AbortSignal) {
      events.push('publish');
      return Promise.resolve();
    },
  };
  const options: RunCommandRelayOptions = {
    signal: host.signal,
    store,
    sinks: new Map([[sink.id, sink]]),
    retentionConfigured: true,
    terminalPolicy: 'letters',
    onTerminal() {
      events.push('callback');
      return Promise.resolve();
    },
    onAlert: (code) => events.push(code),
  };
  return { host, store, sink, events, options };
}

Deno.test('incomplete stop closes and awaits the listener exactly once even with a blocked sink', async () => {
  const f = fixture();
  const sink = Promise.withResolvers<void>(), closed = Promise.withResolvers<void>();
  const aborted = Promise.withResolvers<void>();
  f.sink.publish = (_, signal) => {
    signal.addEventListener('abort', () => aborted.resolve(), { once: true });
    f.host.abort();
    return sink.promise;
  };
  const done = runCommandRelay({
    ...f.options,
    drainMs: 1,
    wakeup: {
      listen() {
        return Promise.resolve(async () => {
          f.events.push('closing');
          await closed.promise;
          f.events.push('closed');
        });
      },
    },
  }).finally(() => f.events.push('exit'));
  const failure = assertRejects(() => done, Error, 'incomplete');
  try {
    await aborted.promise;
    await new Promise((resolve) => setTimeout(resolve, 0));
    assertEquals(f.events, ['incomplete-stop', 'closing']);
  } finally {
    closed.resolve();
    await failure;
    sink.resolve();
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
  assertEquals(f.events, ['incomplete-stop', 'closing', 'closed', 'exit']);
});

Deno.test('a subscription resolving after incomplete stop is still cleaned exactly once', async () => {
  const f = fixture();
  const listen = Promise.withResolvers<() => Promise<void>>();
  const closed = Promise.withResolvers<void>();
  const run = runCommandRelay({
    ...f.options,
    drainMs: 1,
    wakeup: {
      listen() {
        f.host.abort();
        return listen.promise;
      },
    },
  });
  await assertRejects(() => run, Error, 'incomplete');
  listen.resolve(() => {
    f.events.push('close');
    closed.resolve();
    return Promise.resolve();
  });
  await closed.promise;
  assertEquals(f.events, ['incomplete-stop', 'close']);
});

Deno.test('typed cancellation of scan, listener and both claim paths stops cleanly', async () => {
  for (const phase of ['scan', 'listen', 'delivery', 'pending']) {
    const f = fixture();
    let stopped = false;
    const cancel = (signal: AbortSignal) => {
      f.host.abort('deploy');
      stopped = signal.aborted;
      throw new CommandStoreError({ kind: 'aborted', retryable: true });
    };
    if (phase === 'scan') f.store.nextDue = (_, s) => cancel(s);
    if (phase === 'delivery') f.store.claimDue = (_, s) => cancel(s);
    if (phase === 'pending') {
      f.store.nextDue = () => Promise.resolve({ deliveryInMs: null, pendingInMs: 0 });
      f.store.claimPending = (_, s) => cancel(s);
    }
    await runCommandRelay(
      phase === 'listen' ? { ...f.options, wakeup: { listen: (_, s) => cancel(s) } } : f.options,
    );
    assert(stopped);
    assertEquals(f.events, []);
  }
});

Deno.test('acquisition honors the exact host reason and platform abort exceptions only on stop', async () => {
  for (const platform of [false, true]) {
    const f = fixture();
    f.store.nextDue = (_, signal) => {
      f.host.abort(new Error('host shutdown'));
      if (platform) throw new DOMException('interrupted', 'AbortError');
      signal.throwIfAborted();
      throw new Error('missing host signal');
    };
    await runCommandRelay(f.options);
    assertEquals(f.events, []);
  }
  const f = fixture();
  const scan = f.store.nextDue;
  f.store.nextDue = () => {
    f.store.nextDue = scan;
    throw new CommandStoreError({ kind: 'aborted', retryable: true });
  };
  await runCommandRelay({ ...f.options, maxRetryDelayMs: 1 });
  assertEquals(f.events, ['database', 'publish', 'published']);
});

Deno.test('abort-like strings, real failures and unsupported configuration stay visible during stop', async () => {
  for (
    const error of [
      new Error('aborted'),
      Object.assign(new Error(), { name: 'AbortError' }),
      Object.assign(new Error(), { failure: { kind: 'aborted' } }),
      new CommandStoreError({ kind: 'store_failure', retryable: true, phase: 'claim' }, {
        cause: new DOMException('', 'AbortError'),
      }),
      new CommandRecoveryConfigurationError('policy mismatch'),
    ]
  ) {
    const f = fixture();
    f.store.nextDue = () => {
      f.host.abort();
      throw error;
    };
    assertStrictEquals(await assertRejects(() => runCommandRelay(f.options)), error);
  }
  const f = fixture();
  const unsupported = new CommandStoreError({
    kind: 'store_failure',
    phase: 'claim',
    retryable: false,
  });
  f.store.nextDue = () => {
    f.store.nextDue = () => {
      f.host.abort();
      return Promise.resolve({ deliveryInMs: null, pendingInMs: null });
    };
    throw unsupported;
  };
  assertStrictEquals(
    await assertRejects(() => runCommandRelay({ ...f.options, maxRetryDelayMs: 1 })),
    unsupported,
  );
});

Deno.test('settlement failures including AbortError cannot be mistaken for scan cancellation', async () => {
  for (
    const error of [
      new DOMException('', 'AbortError'),
      new CommandStoreError({ kind: 'aborted', retryable: true }),
      new Error('commit failed'),
    ]
  ) {
    for (const isPending of [false, true]) {
      const f = fixture();
      f.store.nextDue = () =>
        Promise.resolve({ deliveryInMs: isPending ? null : 0, pendingInMs: isPending ? 0 : null });
      f.store.settle = f.store.settlePending = () => {
        f.host.abort();
        throw error;
      };
      assertStrictEquals(await assertRejects(() => runCommandRelay(f.options)), error);
    }
  }
});

Deno.test('a lease acquired across host stop gets a fenced unstarted release on the drain signal', async () => {
  for (const isPending of [true, false]) {
    const f = fixture();
    let claiming: AbortSignal | undefined, settling: AbortSignal | undefined;
    f.store.nextDue = () =>
      Promise.resolve({ deliveryInMs: isPending ? null : 0, pendingInMs: isPending ? 0 : null });
    f.store.claimDue = ({ claimToken }, s) => {
      claiming = s;
      f.host.abort();
      return Promise.resolve([delivery(claimToken)]);
    };
    f.store.claimPending = ({ claimToken }, s) => {
      claiming = s;
      f.host.abort();
      return Promise.resolve([pending(claimToken, 4)]);
    };
    const { settle, settlePending } = f.store;
    f.store.settle = (rows, p, s) => {
      settling = s;
      return settle(rows, p, s);
    };
    f.store.settlePending = (lease, outcome, s) => {
      settling = s;
      return settlePending(lease, outcome, s);
    };
    await runCommandRelay(f.options);
    assertEquals(f.events, ['unstarted']);
    assertStrictEquals(claiming, f.host.signal);
    assert(settling && settling !== claiming);
  }
});

Deno.test('notification threshold is charged once for a third error or a third expiry', async () => {
  for (
    const [attempts, replacedExpired, fail] of [
      [3, false, true],
      [4, false, true],
      [4, true, true],
      [4, true, false],
      [5, true, false],
    ] as const
  ) {
    const f = fixture();
    f.store.nextDue = () => Promise.resolve({ deliveryInMs: null, pendingInMs: 0 });
    f.store.claimPending = ({ claimToken }) =>
      Promise.resolve([pending(claimToken, attempts, replacedExpired)]);
    const counts: number[] = [];
    await runCommandRelay({
      ...f.options,
      terminalPolicy: 'letters',
      onTerminal() {
        f.host.abort();
        return fail ? Promise.reject(new Error()) : Promise.resolve();
      },
      retryDelayMs: (n) => {
        counts.push(n);
        return 100;
      },
    });
    assertEquals(counts, fail ? [attempts] : []);
    assertEquals(
      f.events.filter((v) => v === 'notification').length,
      Number(attempts === 3 || (attempts === 4 && replacedExpired)),
    );
  }
});

Deno.test('a spent dispatch budget refunds the claim and a lost retry fence cannot double charge', async () => {
  for (const budget of [500, 30000]) {
    const f = fixture();
    let scans = 0;
    f.store.nextDue = () => {
      if (scans++) f.host.abort();
      return Promise.resolve({ deliveryInMs: null, pendingInMs: 0 });
    };
    f.store.claimPending = ({ claimToken }) =>
      Promise.resolve([{ ...pending(claimToken, 3), remainingMs: budget }]);
    const settle = f.store.settlePending;
    f.store.settlePending = (lease, outcome, signal) =>
      budget === 500 ? settle(lease, outcome, signal) : Promise.resolve(false);
    await runCommandRelay({
      ...f.options,
      terminalPolicy: 'letters',
      onTerminal() {
        f.events.push('callback');
        return Promise.reject(new Error('callback failed'));
      },
    });
    assertEquals(f.events, budget === 500 ? ['unstarted'] : ['callback', 'lost-lease']);
  }
});

Deno.test('park-only progress rescans immediately, a lost claim tries the other due queue before throttling', async () => {
  for (const kind of ['park', 'both', 'empty', 'pending-only', 'reverse']) {
    const f = fixture();
    let scans = 0;
    f.store.nextDue = () => {
      if (scans++ === (kind === 'reverse' ? 2 : 1)) f.host.abort();
      return Promise.resolve({
        deliveryInMs: kind === 'pending-only' ? null : 0,
        pendingInMs: kind === 'park' ? null : 0,
      });
    };
    f.store.claimPending = ({ claimToken }) => {
      f.events.push('pending');
      return Promise.resolve(kind === 'reverse' ? [pending(claimToken)] : []);
    };
    f.store.claimDue = ({ claimToken, onParked }) => {
      f.events.push('delivery');
      if (kind === 'park') onParked?.('exhausted');
      return Promise.resolve(kind === 'both' ? [delivery(claimToken)] : []);
    };
    await runCommandRelay({
      ...f.options,
      scheduler: {
        monotonicMs: () => 0,
        sleep(ms, signal) {
          if (ms < 1000) {
            f.events.push('throttle');
            return Promise.resolve();
          }
          return new Promise((resolve) =>
            signal.addEventListener('abort', () => resolve(), { once: true })
          );
        },
      },
    });
    assertEquals(
      f.events,
      {
        park: ['delivery', 'parked'],
        both: ['pending', 'delivery', 'publish', 'published'],
        empty: ['pending', 'delivery', 'throttle'],
        reverse: ['pending', 'callback', 'ack', 'delivery', 'pending', 'callback', 'ack'],
        'pending-only': ['pending', 'throttle'],
      }[kind],
    );
  }
});

function schedule() {
  const base = Date.now();
  return {
    monotonicMs: () => Date.now() - base,
    sleep(ms: number, signal: AbortSignal) {
      return new Promise<void>((resolve) => {
        if (signal.aborted) return resolve();
        const t = setTimeout(finish, ms);
        function finish() {
          clearTimeout(t);
          signal.removeEventListener('abort', finish);
          resolve();
        }
        signal.addEventListener('abort', finish, { once: true });
      });
    },
  };
}
async function flushTasks() {
  for (let j = 0; j < 60; j++) await Promise.resolve();
}
Deno.test('a listener retry cannot suspend polling after initial outage', async () => {
  using clock = new FakeTime(1000);
  const f = fixture();
  let scans = 0, subs = 0, closes = 0;
  f.store.nextDue = () => {
    scans++;
    return Promise.resolve({ deliveryInMs: null, pendingInMs: null });
  };
  const running = runCommandRelay({
    ...f.options,
    scheduler: schedule(),
    wakeup: {
      listen(_, signal) {
        if (++subs === 1) return Promise.reject(new Error('initial refusal'));
        return new Promise<() => Promise<void>>((resolve) =>
          signal.addEventListener('abort', () => {
            resolve(() => {
              closes++;
              return Promise.resolve();
            });
          }, { once: true })
        );
      },
    },
  });
  await flushTasks();
  for (let i = 0; i < 3; i++) {
    clock.tick(1000);
    await flushTasks();
  }
  f.host.abort();
  await running;
  await flushTasks();
  assertEquals([subs, closes], [2, 1]);
  assert(scans >= 3);
});

for (const pendingOnly of [false, true]) {
  Deno.test(
    'confirmed response inside reserve is fenced by the store - ' +
      (pendingOnly ? 'terminal' : 'sink'),
    async () => {
      using clock = new FakeTime(1000);
      const f = fixture();
      const answer = Promise.withResolvers<void>();
      if (pendingOnly) {
        f.store.nextDue = () => Promise.resolve({ deliveryInMs: null, pendingInMs: 0 });
      }
      f.sink.publish = () => answer.promise;
      const run = runCommandRelay({
        ...f.options,
        scheduler: schedule(),
        onTerminal: () => answer.promise,
      });
      await flushTasks();
      clock.tick(29600);
      await flushTasks();
      f.host.abort();
      answer.resolve();
      await run;
      assertEquals(f.events, [pendingOnly ? 'ack' : 'published']);
    },
  );
}

Deno.test('cooperative sink sees an abort before the final shutdown deadline', async () => {
  using clock = new FakeTime(1000);
  const f = fixture();
  let abortedAt = -1;
  const scheduler = schedule();
  f.sink.publish = (_, signal) =>
    new Promise<void>((resolve) => {
      signal.addEventListener('abort', () => {
        abortedAt = scheduler.monotonicMs();
        resolve();
      }, { once: true });
    });
  const run = runCommandRelay({ ...f.options, scheduler, drainMs: 10000 }).then(
    () => true,
    () => false,
  );
  await flushTasks();
  f.host.abort();
  clock.tick(9500);
  await flushTasks();
  clock.tick(500);
  await flushTasks();
  const done = await run;
  assertEquals([abortedAt, done, f.events], [9500, true, ['published']]);
});
