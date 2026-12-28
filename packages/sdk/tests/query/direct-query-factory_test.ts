import { type } from '@orpc/contract';
import { baseContract, routeMeta } from '@netscript/contracts';
import { implement } from '@orpc/server';
import { createService } from '@netscript/service';
import { QueryClient } from '@tanstack/query-core';
import { assertEquals, assertFalse, assertNotEquals, assertThrows } from '@std/assert';
import {
  type CacheProvider,
  resetCacheProvider,
  setCacheProvider,
} from '../../src/cache/cache-provider.ts';
import {
  createLocaleSdkClientContribution,
  createServiceClient,
  defineSdkClientContribution,
} from '../../src/client/mod.ts';
import { createInProcessTransport } from '../../src/in-process/mod.ts';
import { bridgeInvalidation } from '../../src/query-client/mod.ts';
import { createDirectQueryFactory, createQueryFactory } from '../../src/query/mod.ts';

interface Members {
  readonly owner: string;
  readonly limit: number;
}

const contract = {
  list: baseContract.meta(routeMeta({ method: 'GET' })).input(type<{ limit: number }>())
    .output(type<Members>()),
  invite: baseContract.meta(routeMeta({ method: 'POST' })).input(type<{ name: string }>())
    .output(type<Members>()),
};

const session = defineSdkClientContribution<{ session: string }>()({
  protocol: { family: 'netscript.sdk-client', major: 1 },
  id: 'test:session',
  context: { session: 'required' },
  headerKeys: ['x-session'],
  responseCache: { mode: 'direct-only' },
  prepare: ({ context }) => ({ headers: { 'x-session': context.session } }),
});

/** A direct-only client whose service answers with the name inside the session header. */
function createMembers() {
  const received: string[] = [];
  const api = implement(contract).$context<{ owner: string }>();
  const app = createService(
    api.router({
      list: api.list.handler(({ context, input }) => ({
        owner: context.owner,
        limit: input.limit,
      })),
      invite: api.invite.handler(({ context }) => ({ owner: context.owner, limit: 0 })),
    }),
    { name: 'members' },
  ).withContext((context) => {
    const owner = context.req.header('x-session') ?? 'nobody';
    received.push(owner);
    return { owner };
  }).withRPC({ rpcPath: '/api/rpc/v1/members' }).build();
  const client = createServiceClient({
    contract,
    serviceName: 'members',
    contributions: [session, createLocaleSdkClientContribution()] as const,
    transport: createInProcessTransport({ app }),
  });
  return { client, received };
}

/** Count every use of the process-wide server cache. */
function registerCountingProvider(): { calls: number } {
  const usage = { calls: 0 };
  const touch = <T>(value: T): Promise<T> => {
    usage.calls += 1;
    return Promise.resolve(value);
  };
  const provider: CacheProvider = {
    descriptor: { system: 'capture', tier: 'l1' },
    query: () => touch({ owner: 'cache', limit: 0 } as never),
    prefetch: () => touch(undefined),
    getCachedData: () => touch(null),
    getCachedEntry: () => touch(null),
    invalidateQueries: () => touch(undefined),
  };
  setCacheProvider(provider);
  return usage;
}

Deno.test('a direct factory calls the client while the process has a cache provider', async () => {
  const usage = registerCountingProvider();
  const { client, received } = createMembers();
  const members = createDirectQueryFactory('members', contract, client, { scope: 'user-a' });
  const request = { context: { session: 'alice' } };
  const input = { limit: 20 };
  try {
    assertEquals(await members.list(input, request), { owner: 'alice', limit: 20 });
    assertEquals(await members.list.queryOptions(input, request).queryFn(), {
      owner: 'alice',
      limit: 20,
    });
    assertEquals(await members.invite.mutationOptions(request).mutationFn({ name: 'Bo' }), {
      owner: 'alice',
      limit: 0,
    });
    assertEquals(received, ['alice', 'alice', 'alice']);
    assertEquals(usage.calls, 0);
  } finally {
    resetCacheProvider();
  }
});

Deno.test('a direct factory has no server-cache methods', () => {
  const { client } = createMembers();
  const members = createDirectQueryFactory('members', contract, client, { scope: 'user-a' });
  assertEquals(Object.keys(members), ['resource', 'list', 'invite']);
  assertEquals(Object.keys(members.list), ['queryOptions', 'mutationOptions', 'clientKey']);
  for (const method of ['invalidate', 'key', 'prefetch', 'getCachedData', 'getCachedEntry']) {
    assertFalse(method in members.list, method);
    assertFalse(method in members, method);
  }
});

Deno.test('the cached factory still refuses a direct-only client', () => {
  assertThrows(
    () => createQueryFactory('members', contract, createMembers().client),
    TypeError,
    'createDirectQueryFactory()',
  );
});

Deno.test('two principals in one query client keep separate entries', async () => {
  const { client, received } = createMembers();
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const principal = (scope: string, name: string) => {
    const { list } = createDirectQueryFactory('members', contract, client, { scope });
    return { list, options: list.queryOptions({ limit: 20 }, { context: { session: name } }) };
  };
  const a = principal('user-a', 'alice');
  const b = principal('user-b', 'bob');
  try {
    assertEquals((await queryClient.fetchQuery(a.options)).owner, 'alice');
    // The first answer is still fresh. The second principal must neither see nor reuse it.
    assertEquals(queryClient.getQueryData(b.options.queryKey), undefined);
    assertEquals((await queryClient.fetchQuery(b.options)).owner, 'bob');
    assertEquals((await queryClient.fetchQuery(a.options)).owner, 'alice');
    assertEquals(received, ['alice', 'bob']);

    // One principal's prefix reaches that principal only. The resource prefix reaches both.
    const matches = (queryKey: readonly unknown[]) =>
      queryClient.getQueryCache().findAll({ queryKey }).length;
    assertEquals(matches(a.list.clientKey()), 1);
    assertEquals(matches(a.list.clientKey({ limit: 20 })), 1);
    assertEquals(matches(a.list.clientKey({ limit: 21 })), 0);
    assertEquals(matches(bridgeInvalidation('members', 'list').queryKey), 2);
    queryClient.removeQueries({ queryKey: a.list.clientKey() });
    assertEquals(queryClient.getQueryData(a.options.queryKey), undefined);
    assertEquals(queryClient.getQueryData<Members>(b.options.queryKey)?.owner, 'bob');
  } finally {
    queryClient.clear();
  }
});

Deno.test('keys hold the scope and the declared partitions, never the credential', () => {
  const { client } = createMembers();
  const members = createDirectQueryFactory('members', contract, client, {
    scope: 'user-a',
    staleTime: 5_000,
  });
  const german = members.list.queryOptions({ limit: 20 }, {
    context: { session: 'credential-value', locale: 'de-CH' },
  });
  const french = members.list.queryOptions({ limit: 20 }, {
    context: { session: 'credential-value', locale: 'fr-CH' },
    staleTime: 0,
  });
  assertEquals<readonly unknown[]>(german.queryKey, [
    'members',
    'list',
    { input: { limit: 20 }, scope: 'user-a' },
    '$netscript.sdk-context',
    ['@netscript/sdk:locale', 'de-CH'],
  ]);
  assertNotEquals(german.queryKey, french.queryKey);
  assertEquals([german.staleTime, french.staleTime], [5_000, 0]);
  const mutation = members.invite.mutationOptions({ context: { session: 'credential-value' } });
  assertEquals(mutation.mutationKey, ['members', 'invite', { scope: 'user-a' }]);
  assertEquals(members.invite.clientKey(), mutation.mutationKey);
  assertFalse(JSON.stringify([german, french, mutation]).includes('credential-value'));
});

Deno.test('a scope must be 1 to 64 printable ASCII characters and is not repeated in the error', () => {
  const { client } = createMembers();
  const secret = 'x'.repeat(65);
  for (const scope of ['', secret, 'line\nbreak', 'é', 7, null, undefined]) {
    const error = assertThrows(
      () => createDirectQueryFactory('members', contract, client, { scope: scope as string }),
      TypeError,
      'scope',
    );
    assertFalse(error.message.includes(secret));
  }
  createDirectQueryFactory('members', contract, client, { scope: 'x'.repeat(64) });
});
