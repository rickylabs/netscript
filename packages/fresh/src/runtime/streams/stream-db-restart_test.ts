/** `restart()` for each status at the native read boundary. @module */

import { assert, assertEquals, assertRejects } from '@std/assert';
import { DurableStream } from '@durable-streams/client';
import {
  createStreamDBRecoveryAdapter,
  type StreamDBRecovery,
  type StreamDBRecoveryWait,
} from './stream-db-recovery-adapter.ts';

interface Read {
  readonly offset: string | null;
  readonly live: string | null;
  readonly signal: AbortSignal;
}

type Reply = (read: Read) => Response | Promise<Response>;

/** One timer turn, so that a read loop without an end cannot block the test. */
function turn(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

const immediate: StreamDBRecoveryWait = turn;

function batch(offset: string, items: unknown[] = [], headers: HeadersInit = {}): Response {
  return new Response(JSON.stringify(items), {
    headers: {
      'content-type': 'application/json',
      'stream-next-offset': offset,
      'stream-up-to-date': 'true',
      ...headers,
    },
  });
}

/** A request without an answer that ends only with its signal, like a quiet long poll. */
function open({ signal }: Read): Promise<Response> {
  return new Promise((_, reject) => {
    if (signal.aborted) return reject(signal.reason);
    signal.addEventListener('abort', () => reject(signal.reason), { once: true });
  });
}

function offline(): Promise<Response> {
  return Promise.reject(new TypeError('offline'));
}

/** Drive the adapter with one scripted reply per request; the last reply repeats. */
function start(
  replies: Reply[],
  options: { maxRetries?: number } = {},
  wait: StreamDBRecoveryWait = immediate,
) {
  const reads: Read[] = [];
  const items: unknown[] = [];
  const statuses: string[] = [];
  const native = new DurableStream({
    url: 'https://streams.example.test/v1/stream/netscript/restart',
    warnOnHttp: false,
    backoffOptions: { initialDelay: 1, maxDelay: 1, multiplier: 1, maxRetries: 0 },
    async fetch(input, init) {
      const url = new URL(String(input));
      const read = {
        offset: url.searchParams.get('offset'),
        live: url.searchParams.get('live'),
        signal: init!.signal!,
      };
      reads.push(read);
      const reply = replies[Math.min(reads.length, replies.length) - 1];
      await turn();
      return reply(read);
    },
  });
  const recovery = createStreamDBRecoveryAdapter(native, options, wait);
  recovery.onStatusChange((status) => statuses.push(status));
  const session = recovery.stream.stream();
  void session.then((response) =>
    response.subscribeJson((received) => {
      items.push(...received.items);
    }), () => {});
  return { recovery, session, reads, items, statuses };
}

async function until(predicate: () => boolean): Promise<void> {
  for (let attempt = 0; attempt < 500 && !predicate(); attempt++) {
    await new Promise((resolve) => setTimeout(resolve, 1));
  }
  assert(predicate(), 'The expected state did not arrive.');
}

/** Let every pending microtask and one timer turn finish. */
function settled(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 10));
}

function test(name: string, action: () => Promise<void>): void {
  Deno.test(name, async () => {
    const original = console.error;
    console.error = () => {};
    try {
      await action();
    } finally {
      console.error = original;
    }
  });
}

function stopped(recovery: StreamDBRecovery): void {
  recovery.stop();
  assertEquals(recovery.status, 'stopped');
}

test('restart before the first read starts nothing', async () => {
  let requests = 0;
  const recovery = createStreamDBRecoveryAdapter(
    new DurableStream({
      url: 'https://streams.example.test/idle',
      fetch: () => {
        requests++;
        return offline();
      },
    }),
  );
  assertEquals(recovery.restart(), false);
  await settled();
  assertEquals([recovery.status, requests], ['idle', 0]);
  stopped(recovery);
});

test('restart during a retry replaces its request and refills the budget', async () => {
  const { recovery, reads, statuses } = start([offline, open, offline], { maxRetries: 1 });
  await until(() => reads.length === 2);
  assertEquals(recovery.status, 'retrying');
  assert(recovery.restart());
  assert(reads[1].signal.aborted);
  await until(() => recovery.status === 'failed');
  assertEquals(reads.length, 4);
  assertEquals(statuses, ['connecting', 'retrying', 'connecting', 'retrying', 'failed']);
  stopped(recovery);
});

test('restart while the first request is open sends no second request', async () => {
  const { recovery, reads, statuses } = start([open]);
  await until(() => reads.length === 1);
  assert(recovery.restart());
  assert(recovery.restart());
  await settled();
  assertEquals(reads.length, 1);
  assertEquals(reads[0].signal.aborted, false);
  assertEquals(statuses, ['connecting']);
  stopped(recovery);
});

test('two restarts of a live stream replace its long poll by one read at the same offset', async () => {
  const { recovery, reads, items, statuses } = start([
    () => batch('01', ['a']),
    open,
    () => batch('02', ['b']),
    open,
  ]);
  await until(() => reads.length === 2);
  assertEquals([reads[1].offset, reads[1].live], ['01', 'long-poll']);
  assert(recovery.restart());
  assert(recovery.restart());
  assert(reads[1].signal.aborted);
  await until(() => reads.length === 4);
  await settled();
  assertEquals(reads.map(({ offset, live }) => [offset, live]), [
    ['-1', null],
    ['01', 'long-poll'],
    // Without `live` the server answers at once, also when there is no new event.
    ['01', null],
    ['02', 'long-poll'],
  ]);
  assertEquals(items, ['a', 'b']);
  assertEquals(statuses, ['connecting', 'live', 'connecting', 'live']);
  stopped(recovery);
});

test('restart during a backoff connects at once with a new budget', async () => {
  let waits = 0;
  const { recovery, reads, statuses } = start(
    [() => batch('01', ['a']), offline, () => batch('01'), open],
    { maxRetries: 1 },
    (_, signal) => {
      waits++;
      return new Promise((_, reject) => {
        signal.addEventListener('abort', () => reject(signal.reason), { once: true });
      });
    },
  );
  await until(() => waits === 1);
  assertEquals(recovery.status, 'retrying');
  assert(recovery.restart());
  await until(() => reads.length === 4);
  assertEquals(reads.map(({ offset }) => offset), ['-1', '01', '01', '01']);
  assertEquals(statuses, ['connecting', 'live', 'retrying', 'connecting', 'live']);
  stopped(recovery);
});

test('restart after a used-up budget continues from the consumed offset', async () => {
  const { recovery, session, reads, items, statuses } = start([
    () => batch('01', ['a']),
    offline,
    offline,
    () => batch('02', ['b']),
    open,
  ], { maxRetries: 1 });
  await until(() => recovery.status === 'failed');
  await settled();
  assertEquals(reads.length, 3);
  assert(recovery.restart());
  assert(recovery.restart());
  await until(() => reads.length === 5);
  assertEquals(items, ['a', 'b']);
  assertEquals(reads.map(({ offset }) => offset), ['-1', '01', '01', '01', '02']);
  assertEquals(statuses, ['connecting', 'live', 'retrying', 'failed', 'connecting', 'live']);
  assertEquals((await session).offset, '02');
  stopped(recovery);
});

test('restart continues a consumer that never connected', async () => {
  const { recovery, session, reads, items } = start([
    () => new Response(null, { status: 401 }),
    () => batch('01', ['a']),
    open,
  ]);
  await assertRejects(() => recovery.orFailure(session));
  assertEquals([reads.length, recovery.status], [1, 'failed']);
  await assertRejects(() => recovery.orFailure(session));
  assert(recovery.restart());
  await recovery.orFailure(session);
  await until(() => items.length === 1);
  assertEquals(reads.map(({ offset }) => offset).slice(0, 2), ['-1', '-1']);
  stopped(recovery);
});

test('restart inside the failed notification continues the same consumer', async () => {
  const { recovery, reads, items } = start([offline, () => batch('01', ['a']), open], {
    maxRetries: 0,
  });
  recovery.onStatusChange((status) => {
    if (status === 'failed') recovery.restart();
  });
  await until(() => reads.length === 3);
  assertEquals(items, ['a']);
  stopped(recovery);
});

test('restart drops a body that did not arrive completely', async () => {
  let sent!: () => void;
  const partial = new Promise<void>((resolve) => sent = resolve);
  const { recovery, reads, items } = start([
    () => batch('01', ['a']),
    ({ signal }) => {
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(new TextEncoder().encode('["b"]'));
          // A body that ends without an error must not pass as a complete one.
          signal.addEventListener('abort', () => controller.close(), { once: true });
          sent();
        },
      });
      return new Response(body, {
        headers: { 'content-type': 'application/json', 'stream-next-offset': '09' },
      });
    },
    () => batch('02', ['b']),
    open,
  ]);
  await partial;
  await settled();
  assert(recovery.restart());
  await until(() => reads.length === 4);
  assertEquals(reads.map(({ offset }) => offset), ['-1', '01', '01', '02']);
  assertEquals(items, ['a', 'b']);
  stopped(recovery);
});

test('restart asks a server that refused the offset for the same offset again', async () => {
  const refuse = () => new Response(null, { status: 400 });
  const { recovery, reads, items } = start([() => batch('05', ['a']), refuse]);
  await until(() => recovery.status === 'failed');
  assert(recovery.restart());
  await until(() => reads.length === 3 && recovery.status === 'failed');
  assertEquals(reads.map(({ offset }) => offset), ['-1', '05', '05']);
  assertEquals(items, ['a']);
  stopped(recovery);
});

test('restart is refused when the server no longer holds the consumed offset', async () => {
  const lost: Reply[] = [
    () => new Response(null, { status: 410 }),
    // A stream that was deleted and created again ends before the consumed offset.
    () => batch('02'),
    () => batch('02', ['skipped-one-before']),
  ];
  for (const reply of lost) {
    const { recovery, session, reads, items } = start([() => batch('05', ['a']), reply]);
    await until(() => recovery.status === 'failed');
    await assertRejects(() => session.then((response) => response.closed));
    assertEquals(recovery.restart(), false);
    await settled();
    assertEquals([reads.length, items, recovery.status], [2, ['a'], 'failed']);
    stopped(recovery);
  }
});

test('restart is refused after the producer closed the stream', async () => {
  const { recovery, session, reads, statuses } = start([
    () => batch('01', ['a'], { 'stream-closed': 'true' }),
  ]);
  await session.then((response) => response.closed);
  assertEquals(recovery.restart(), false);
  await settled();
  recovery.stop();
  assertEquals([reads.length, statuses], [1, ['connecting', 'live', 'stopped']]);
});

test('restart after stop is refused and no later status arrives', async () => {
  const { recovery, reads, statuses } = start([() => batch('01'), open]);
  await until(() => reads.length === 2);
  recovery.stop();
  assertEquals(recovery.restart(), false);
  await settled();
  assertEquals(reads.length, 2);
  assertEquals(statuses, ['connecting', 'live', 'stopped']);
});

test('an outage of a quiet stream ends in live with the next completed long poll', async () => {
  let release!: () => void;
  const released = new Promise<void>((resolve) => release = resolve);
  const { recovery, reads, statuses } = start([
    () => batch('01', ['a']),
    offline,
    () => batch('01'),
    async () => {
      await released;
      return batch('01');
    },
    open,
  ]);
  await until(() => reads.length === 4);
  // The read without `live` succeeded, but whether long polls work is not known yet.
  assertEquals(reads.map(({ live }) => live), [null, 'long-poll', null, 'long-poll']);
  assertEquals(recovery.status, 'retrying');
  release();
  await until(() => recovery.status === 'live');
  assertEquals(statuses, ['connecting', 'live', 'retrying', 'live']);
  stopped(recovery);
});

test('events in the first read after an outage end it in live at once', async () => {
  const { recovery, reads, items, statuses } = start([
    () => batch('01', ['a']),
    offline,
    () => batch('02', ['b']),
    open,
  ]);
  await until(() => reads.length === 4);
  assertEquals([items, recovery.status], [['a', 'b'], 'live']);
  assertEquals(statuses, ['connecting', 'live', 'retrying', 'live']);
  stopped(recovery);
});

test('one short error after the recovery of a quiet stream does not end in failed', async () => {
  const unavailable = () => new Response(null, { status: 503 });
  const { recovery, reads, statuses } = start([
    () => batch('01'),
    unavailable,
    unavailable,
    // The outage took every retry, and the stream has no new event.
    () => batch('01'),
    unavailable,
    () => batch('01'),
    () => batch('01'),
    open,
  ], { maxRetries: 2 });
  await until(() => reads.length === 8 || recovery.status === 'failed');
  assertEquals(recovery.status, 'live');
  assertEquals(statuses, ['connecting', 'live', 'retrying', 'live']);
  stopped(recovery);
});

test('an outage has one budget, also when it starts with a long poll', async () => {
  const delays: number[] = [];
  const { recovery, reads } = start([() => batch('01'), offline], { maxRetries: 3 }, (ms) => {
    delays.push(ms);
    return turn();
  });
  await until(() => recovery.status === 'failed');
  assertEquals(reads.length, 5);
  assertEquals(delays, [100, 200, 400]);
  stopped(recovery);
});

test('long polls that always fail use up their budget and never report live', async () => {
  const { recovery, reads, statuses } = start([
    (read) => read.live === null ? batch('01') : new Response(null, { status: 504 }),
  ], { maxRetries: 2 });
  await until(() => recovery.status === 'failed');
  assertEquals(reads.filter(({ live }) => live === 'long-poll').length, 3);
  assertEquals(statuses, ['connecting', 'live', 'retrying', 'failed']);
  assert(recovery.restart());
  const before = reads.length;
  await until(() => reads.length > before && recovery.status === 'failed');
  assertEquals(reads.filter(({ live }) => live === 'long-poll').length, 6);
  stopped(recovery);
});

test('restart is refused from the batch that closes the stream', async () => {
  const native = new DurableStream({
    url: 'https://streams.example.test/v1/stream/netscript/closed',
    fetch: () => Promise.resolve(batch('01', ['a'], { 'stream-closed': 'true' })),
  });
  const recovery = createStreamDBRecoveryAdapter(native, {}, immediate);
  const statuses: string[] = [];
  const restarts: boolean[] = [];
  recovery.onStatusChange((status) => {
    statuses.push(status);
    if (status === 'live') restarts.push(recovery.restart());
  });
  const session = await recovery.stream.stream();
  session.subscribeJson(() => {
    restarts.push(recovery.restart());
  });
  await session.closed;
  assertEquals(restarts, [false, false]);
  assertEquals(statuses, ['connecting', 'live', 'stopped']);
  stopped(recovery);
});

test('a final failure rejects every caller that already waits', async () => {
  const broken = new Error('clock broken');
  const { recovery, session } = start([offline], {}, () => Promise.reject(broken));
  const never = new Promise<never>(() => {});
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<string>((resolve) => {
    timer = setTimeout(() => resolve('still waiting'), 1_000);
  });
  const outcome = (pending: Promise<unknown>) =>
    Promise.race([recovery.orFailure(pending).catch((error) => error), late]);
  try {
    assertEquals(await Promise.all([outcome(session), outcome(never)]), [broken, broken]);
  } finally {
    clearTimeout(timer);
  }
  assertEquals([recovery.status, recovery.restart()], ['failed', false]);
  stopped(recovery);
});

test('failed names its cause and whether restart continues the stream', async () => {
  const cases: [Reply[], boolean, number | string][] = [
    [[() => batch('05'), () => new Response(null, { status: 401 })], true, 401],
    [[() => batch('05'), () => new Response(null, { status: 400 })], true, 400],
    [[() => batch('05'), offline], true, 'TypeError'],
    [[() => batch('05'), () => new Response(null, { status: 410 })], false, 410],
    [[() => batch('05'), () => batch('02')], false, 'StreamPositionLostError'],
  ];
  for (const [replies, restartable, cause] of cases) {
    const { recovery } = start(replies, { maxRetries: 0 });
    const calls: unknown[][] = [];
    const restarts: boolean[] = [];
    recovery.onStatusChange((...call) => {
      calls.push(call);
      if (call[0] === 'failed' && restarts.length === 0) restarts.push(recovery.restart());
    });
    await until(() => calls.some(([status]) => status === 'failed'));
    const [failed] = calls.filter(([status]) => status === 'failed');
    const failure = failed[1] as { error: Error & { status?: number }; restartable: boolean };
    assertEquals(failure.restartable, restartable);
    assertEquals(failure.error.status ?? failure.error.name, cause);
    assertEquals(restarts, [restartable], 'The value agrees with the result of restart().');
    for (const call of calls) assertEquals(call.length, call[0] === 'failed' ? 2 : 1);
    recovery.stop();
  }
});
