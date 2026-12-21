import { baseContract, routeMeta } from '@netscript/contracts';
import { assert, assertEquals, assertInstanceOf, assertRejects, assertThrows } from '@std/assert';
import { AsyncIteratorClass, TimeoutError } from '@orpc/client';
import { createServiceClient, defineSdkClientContribution } from '../../src/client/mod.ts';
import { withClientTimeouts } from '../../src/internal/client-timeouts.ts';
import { resolveTransportPolicy } from '../../src/internal/transport-policy.ts';

const contract = { read: baseContract.meta(routeMeta({ method: 'GET' })) };
const service = {
  contract,
  serviceName: 'examples',
  resolveServiceUrl: () => 'https://example.test',
};

Deno.test('timeout budgets reject values outside the portable timer range at construction', () => {
  for (const ms of [0, -1, 0.5, Infinity, NaN, 2 ** 31]) {
    assertThrows(
      () => createServiceClient({ ...service, transportPolicy: { timeout: ms } }),
      RangeError,
    );
    assertThrows(
      () => createServiceClient({ ...service, transportPolicy: { streamingTimeout: ms } }),
      RangeError,
    );
  }
});

Deno.test('deadlines isolate parallel GETs and keep an earlier caller abort reason', async () => {
  const original = globalThis.fetch;
  const signals: AbortSignal[] = [];
  const started = Promise.withResolvers<void>();
  try {
    globalThis.fetch = (_url, init) => {
      const signal = init?.signal;
      assert(signal);
      signals.push(signal);
      if (signals.length === 2) started.resolve();
      return new Promise((_resolve, reject) =>
        signal.addEventListener('abort', () => reject(signal.reason), { once: true })
      );
    };
    const client = createServiceClient({ ...service, transportPolicy: { timeout: 150 } });
    const caller = new AbortController();
    const first = assertRejects(() =>
      client.read(undefined, { context: { signal: caller.signal } })
    );
    const second = assertRejects(() => client.read(), TimeoutError);
    await started.promise;
    const reason = new Error('caller cancelled');
    caller.abort(reason);
    assertEquals(await first, reason);
    await second;
    assertEquals(signals.length, 2);
    assert(signals.every((signal) => signal.aborted));
  } finally {
    globalThis.fetch = original;
  }
});

Deno.test('a contribution-managed retry cannot restart the deadline during backoff', async () => {
  const original = globalThis.fetch;
  let attempts = 0;
  try {
    globalThis.fetch = () => {
      attempts++;
      return Promise.reject(new Error('unavailable'));
    };
    const contribution = defineSdkClientContribution()({
      protocol: { family: 'netscript.sdk-client', major: 1 },
      id: 'test:deadline',
      headerKeys: [],
      context: {},
      responseCache: { mode: 'direct-only' },
      prepare: () => ({}),
    });
    const client = createServiceClient({
      ...service,
      contributions: [contribution] as const,
      transportPolicy: { timeout: 100 },
    });
    await assertRejects(
      () => client.read(undefined, { context: { retry: 1, retryDelay: 60_000 } }),
      TimeoutError,
    );
    assertEquals(attempts, 1);
  } finally {
    globalThis.fetch = original;
  }
});

for (const finish of ['done', 'cancel', 'deadline'] as const) {
  Deno.test('iterator timeout cleans up on ' + finish, async () => {
    const policy = resolveTransportPolicy(contract, {
      transportPolicy: { streamingTimeout: finish === 'deadline' ? 50 : 60_000 },
    });
    let observed: AbortSignal | undefined;
    const link = withClientTimeouts({
      call(_path, _input, { signal }) {
        observed = signal;
        assert(signal);
        return Promise.resolve(
          new AsyncIteratorClass(
            () =>
              finish === 'done'
                ? Promise.resolve({ done: true as const, value: undefined })
                : new Promise<IteratorResult<string>>((_resolve, reject) =>
                  signal.addEventListener('abort', () => reject(signal.reason), { once: true })
                ),
            () => Promise.resolve(),
          ),
        );
      },
    }, policy);
    const it = await link.call(['read'], undefined, { context: {} });
    assertInstanceOf(it, AsyncIteratorClass);
    assert(observed);
    if (finish === 'deadline') {
      await assertRejects(() => it.next(), TimeoutError);
      assertInstanceOf(observed.reason, TimeoutError);
    } else {
      if (finish === 'cancel') await it.return();
      else assert((await it.next()).done);
      assert(!observed.aborted);
    }
  });
}

Deno.test('a stalled iterator that ignores the request signal is returned on deadline', async () => {
  const released = Promise.withResolvers<void>();
  let releases = 0;
  const policy = resolveTransportPolicy(contract, { transportPolicy: { streamingTimeout: 50 } });
  const link = withClientTimeouts({
    call: () =>
      Promise.resolve(
        new AsyncIteratorClass(
          () => new Promise<IteratorResult<string>>(() => {}),
          () => {
            releases++;
            released.resolve();
            return Promise.resolve();
          },
        ),
      ),
  }, policy);
  const iterator = await link.call(['read'], undefined, { context: {} });
  assertInstanceOf(iterator, AsyncIteratorClass);
  await assertRejects(() => iterator.next(), TimeoutError);
  await released.promise;
  assertEquals(releases, 1);
});

for (const finish of ['cancel', 'done', 'deadline', 'abort'] as const) {
  Deno.test('client readable stream releases its source on ' + finish, async () => {
    const caller = new AbortController();
    const policy = resolveTransportPolicy(contract, {
      transportPolicy: { streamingTimeout: finish === 'deadline' ? 50 : 60_000 },
    });
    const cancelled = Promise.withResolvers<unknown>();
    const link = withClientTimeouts({
      call: () =>
        Promise.resolve(
          new ReadableStream({
            start(controller) {
              if (finish === 'done') controller.close();
            },
            cancel(reason) {
              cancelled.resolve(reason);
            },
          }),
        ),
    }, policy);
    const stream = await link.call(['read'], undefined, { context: {}, signal: caller.signal });
    assertInstanceOf(stream, ReadableStream);
    const reader = stream.getReader();
    if (finish === 'done') assert((await reader.read()).done);
    else if (finish === 'cancel') {
      await reader.cancel('no more events');
      assertEquals(await cancelled.promise, 'no more events');
    } else {
      const pending = reader.read();
      if (finish === 'abort') caller.abort(new Error('caller'));
      const error = await assertRejects(() => pending);
      if (finish === 'deadline') assertInstanceOf(error, TimeoutError);
      else assertEquals(error, caller.signal.reason);
      assertEquals(await cancelled.promise, error);
    }
  });
}
