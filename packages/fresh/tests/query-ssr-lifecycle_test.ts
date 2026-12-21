import { focusManager, onlineManager } from '@tanstack/query-core';
import {
  assert,
  assertEquals,
  assertFalse,
  assertNotStrictEquals,
  assertRejects,
  assertStrictEquals,
  assertThrows,
} from '@std/assert';
import { createRouterClient, os } from '@orpc/server';
import {
  createSsrQueryClient,
  type SsrQueryFnClient,
  withSsrQueryClient,
} from '../src/application/query-ssr/mod.ts';

Deno.test('concurrent SSR loaders retain fast siblings and isolate identical query keys', async () => {
  const key = ['orders'] as const;
  const barrier = Promise.withResolvers<void>();
  let first: SsrQueryFnClient | undefined;
  const load = (tenant: string) =>
    withSsrQueryClient(async (qc) => {
      const data = await qc.fetchQuery({
        queryKey: key,
        queryFn: ({ client }) => {
          if (tenant === 'alice') first = client;
          else assertNotStrictEquals(client, first);
          return tenant;
        },
      });
      if (tenant === 'bob') barrier.resolve();
      await barrier.promise;
      await qc.prefetchQuery({
        queryKey: ['slow'],
        queryFn: () => new Promise((resolve) => setTimeout(() => resolve('ready'), 10)),
      });
      assertEquals(qc.getQueryData(key), data);
      return data;
    });
  assertEquals(await Promise.all([load('alice'), load('bob')]), ['alice', 'bob']);
  assert(first);
  assertEquals(first.getQueryCache().getAll(), []);
});

Deno.test('SSR loaders reject invalid deadlines and preserve parent cancellation and partial data', async () => {
  for (const deadlineMs of [0, -1, Infinity, NaN, 2 ** 31]) {
    assertThrows(() => createSsrQueryClient({ deadlineMs }), RangeError);
  }
  const parent = new AbortController();
  await using qc = createSsrQueryClient({ signal: parent.signal, deadlineMs: 60_000 });
  qc.setQueryData(['ok'], 42);
  const reason = new Error('visitor left');
  parent.abort(reason);
  let calls = 0;
  const opts = { queryKey: ['after'], queryFn: () => ++calls };
  assertStrictEquals(qc.signal.reason, reason);
  assertStrictEquals(await assertRejects(() => qc.fetchQuery(opts)), reason);
  assertStrictEquals(await assertRejects(() => qc.ensureQueryData(opts)), reason);
  await qc.prefetchQuery(opts);
  assertEquals(qc.getQueryData(['ok']), 42);
  assertThrows(() => qc.setQueryData(['ok'], 0), Error, 'visitor left');
  assertEquals(calls, 0);
});

Deno.test('SSR never starts queued callbacks after closure and shares a reentrant disposal promise', async () => {
  const qc = createSsrQueryClient();
  let nested: Promise<void> | undefined;
  qc.signal.addEventListener('abort', () => {
    nested = qc.dispose();
  }, { once: true });
  let calls = 0;
  const fetch = qc.fetchQuery({ queryKey: ['q'], queryFn: () => ++calls }).catch((error) => error);
  const prefetch = qc.prefetchQuery({ queryKey: ['p'], queryFn: () => ++calls });
  const closing = qc.dispose();
  assertStrictEquals(closing, nested);
  assertStrictEquals(closing, qc.dispose());
  await Promise.all([closing, fetch, prefetch]);
  assertEquals(calls, 0);
  assertEquals(qc.signal.reason.name, 'AbortError');
});

Deno.test('SSR disposal awaits cooperative oRPC cleanup for both query and prefetch', async () => {
  let entered = 0;
  let completed = 0;
  const ready = Promise.withResolvers<void>();
  const client = createRouterClient({
    read: os.handler(async ({ signal }) => {
      assert(signal);
      if (++entered === 2) ready.resolve();
      try {
        await new Promise<void>((resolve) =>
          signal.addEventListener('abort', () => resolve(), { once: true })
        );
        signal.throwIfAborted();
        return 'unexpected';
      } finally {
        await new Promise((resolve) => setTimeout(resolve, 10));
        ++completed;
      }
    }),
  });
  const qc = createSsrQueryClient();
  const queryFn = ({ signal }: { signal: AbortSignal }) => client.read(undefined, { signal });
  const first = qc.fetchQuery({ queryKey: ['first'], queryFn }).catch((error) => error);
  const second = qc.prefetchQuery({ queryKey: ['second'], queryFn });
  await ready.promise;
  await qc.dispose();
  assertEquals(completed, 2);
  await Promise.all([first, second]);
});

Deno.test('SSR timeouts stop in-flight work and disable retries even when requested', async () => {
  let attempts = 0;
  await using qc = createSsrQueryClient({ deadlineMs: 150 });
  const failing = Object.freeze({
    queryKey: ['fail'],
    retry: 5,
    retryDelay: 1000,
    queryFn: () => {
      attempts++;
      throw new Error('unavailable');
    },
  });
  await assertRejects(() => qc.fetchQuery(failing), Error, 'unavailable');
  assertEquals(attempts, 1);
  assertFalse(qc.signal.aborted);
  await qc.prefetchQuery({
    queryKey: ['slow'],
    queryFn: ({ signal }) =>
      new Promise((_, reject) => {
        signal.addEventListener('abort', () => reject(signal.reason), { once: true });
      }),
  });
  assertEquals(qc.signal.reason.name, 'TimeoutError');
});

Deno.test('SSR blocks retained cache and mutation handles after loader failure', async () => {
  let captured: SsrQueryFnClient | undefined;
  let calls = 0;
  const failure = new Error('loader failed');
  const error = await assertRejects(() =>
    withSsrQueryClient(async (qc) => {
      await qc.fetchQuery({
        queryKey: ['capture'],
        queryFn: ({ client }) => {
          captured = client;
          return 1;
        },
      });
      const client = captured!;
      const query = client.getQueryCache().find({ queryKey: ['capture'] })!;
      const mutations = client.getMutationCache();
      const mutation = mutations.build(client, {
        mutationKey: ['write'],
        mutationFn: () => Promise.resolve(++calls),
      });
      await qc.dispose();
      assertThrows(() => query.setData(2), DOMException);
      assertThrows(() => query.invalidate(), DOMException);
      assertThrows(
        () => client.getQueryCache().build(client, { queryKey: ['late'] }),
        DOMException,
      );
      assertThrows(() => mutations.add(mutation), DOMException);
      await assertRejects(() => mutation.execute(undefined), DOMException);
      await assertRejects(
        () => client.fetchQuery({ queryKey: ['late'], queryFn: () => ++calls }),
        DOMException,
      );
      throw failure;
    })
  );
  assertStrictEquals(error, failure);
  assertEquals(calls, 0);
  assertEquals(captured?.getQueryCache().getAll(), []);
});

Deno.test('SSR supports infinite queries and rejects callback contexts the client cannot supply', async () => {
  await using qc = createSsrQueryClient();
  const opts = {
    queryKey: ['pages'],
    initialPageParam: 0,
    getNextPageParam: () => undefined,
    queryFn: ({ pageParam }: { pageParam: number }) => pageParam + 1,
  };
  assertEquals((await qc.ensureInfiniteQueryData(opts)).pages, [1]);
  async function assertContextTypes() {
    const queryFn = ({ client }: { client: SsrQueryFnClient & { extra(): number } }) =>
      client.extra();
    // @ts-expect-error The client has no application-specific extra method.
    await qc.fetchQuery({ queryKey: ['invalid'], queryFn });
    // @ts-expect-error Infinite query functions receive the same client type.
    await qc.prefetchInfiniteQuery({ ...opts, queryFn });
  }
  void assertContextTypes;
});

for (const mode of ['dispose', 'abort', 'timeout'] as const) {
  Deno.test('SSR drains nested client mounts on ' + mode, async () => {
    const parent = new AbortController();
    await using qc = createSsrQueryClient({
      signal: parent.signal,
      deadlineMs: mode === 'timeout' ? 70 : undefined,
    });
    const focused = focusManager.hasListeners();
    const online = onlineManager.hasListeners();
    const client = await qc.fetchQuery({ queryKey: ['client'], queryFn: ({ client }) => client });
    client.unmount();
    client.mount();
    client.mount();
    client.unmount();
    client.mount();
    assert(focusManager.hasListeners());
    assert(onlineManager.hasListeners());
    const closed = new Promise<void>((resolve) =>
      qc.signal.addEventListener('abort', () => resolve(), { once: true })
    );
    if (mode === 'abort') parent.abort();
    if (mode === 'dispose') await qc.dispose();
    await closed;
    assertEquals(focusManager.hasListeners(), focused);
    assertEquals(onlineManager.hasListeners(), online);
    assertThrows(() => client.mount(), DOMException);
    client.unmount();
  });
}
