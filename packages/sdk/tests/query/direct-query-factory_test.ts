import { type } from '@orpc/contract';
import { baseContract, routeMeta } from '@netscript/contracts';
import { implement } from '@orpc/server';
import { createService } from '@netscript/service';
import { hashKey, partialMatchKey, QueryClient } from '@tanstack/query-core';
import {
  assert,
  assertEquals,
  assertFalse,
  assertNotEquals,
  assertRejects,
  assertThrows,
} from '@std/assert';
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
import type { SdkClientTransportPolicy } from '../../src/ports/mod.ts';
import { bridgeInvalidation, createServiceQueryUtils } from '../../src/query-client/mod.ts';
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
  whoami: baseContract.meta(routeMeta({ method: 'GET' })).output(type<{ owner: string }>()),
};
const publicMembers = { contract, serviceName: 'members' };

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
  let onList: ((signal: AbortSignal | undefined) => Promise<void>) | undefined;
  const api = implement(contract).$context<{ owner: string }>();
  const app = createService(
    api.router({
      list: api.list.handler(async ({ context, input, signal }) => {
        await onList?.(signal);
        return { owner: context.owner, limit: input.limit };
      }),
      whoami: api.whoami.handler(({ context }) => ({ owner: context.owner })),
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
  /** Keep `list` calls open until their signal aborts, or for five seconds at most. */
  const hold = () => {
    const started = Promise.withResolvers<void>();
    const aborted = Promise.withResolvers<boolean>();
    onList = async (signal) => {
      started.resolve();
      const guard = setTimeout(() => aborted.resolve(false), 5_000);
      signal?.addEventListener('abort', () => aborted.resolve(true), { once: true });
      await aborted.promise;
      clearTimeout(guard);
    };
    return { started: started.promise, aborted: aborted.promise };
  };
  return { client, received, hold };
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
  assertEquals(Object.keys(members), ['resource', 'list', 'invite', 'whoami']);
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

    queryClient.removeQueries({ queryKey: a.list.clientKey() });
    assertEquals(queryClient.getQueryData(a.options.queryKey), undefined);
    assertEquals(queryClient.getQueryData<Members>(b.options.queryKey)?.owner, 'bob');
  } finally {
    queryClient.clear();
  }
});

Deno.test('a shared key never reaches the entries of a signed-in user', () => {
  const { client } = createMembers();
  const shared = createQueryFactory('members', contract, createServiceClient(publicMembers));
  const direct = (scope: string) =>
    createDirectQueryFactory('members', contract, client, { scope });
  const [a, b] = [direct('user-a'), direct('user-b')];
  const input = { limit: 20 };
  const request = { context: { session: 'alice' } };
  const queryClient = new QueryClient();
  const owners = (queryKey: readonly unknown[]) =>
    queryClient.getQueriesData<Members>({ queryKey }).map(([, data]) => data?.owner);
  const seed = (queryKey: readonly unknown[], owner: string) =>
    queryClient.setQueryData<Members>(queryKey, { owner, limit: 20 });
  try {
    seed(shared.list.queryOptions(input).queryKey, 'shared');
    seed(a.list.queryOptions(input, request).queryKey, 'alice');
    seed(b.list.queryOptions(input, request).queryKey, 'bob');

    // The key of a shared query reads and writes the shared entry only.
    assertEquals(owners(shared.list.clientKey(input)), ['shared']);
    queryClient.setQueriesData<Members>({ queryKey: shared.list.clientKey(input) }, {
      owner: 'changed',
      limit: 20,
    });
    // The invalidation of an action reaches the shared entry and every scope.
    assertEquals(owners(bridgeInvalidation('members', 'list').queryKey), [
      'changed',
      'alice',
      'bob',
    ]);
    // The key of one scope reaches that scope only.
    assertEquals(owners(a.list.clientKey()), ['alice']);
    assertEquals(owners(a.list.clientKey(input)), ['alice']);
    assertEquals(owners(a.list.clientKey({ limit: 21 })), []);
  } finally {
    queryClient.clear();
  }
});

Deno.test('the key of an action differs from its query without input', () => {
  const client = createServiceClient(publicMembers);
  const { whoami } = createDirectQueryFactory('members', contract, client, { scope: 'user-a' });
  const { queryKey } = whoami.queryOptions(undefined);
  assertNotEquals(hashKey(whoami.clientKey()), hashKey(queryKey));
  assert(partialMatchKey(queryKey, whoami.clientKey()));
});

Deno.test('cancelling a query or aborting its context stops the direct call', async () => {
  for (const cancelBy of ['query client', 'context'] as const) {
    const { client, hold } = createMembers();
    const held = hold();
    const members = createDirectQueryFactory('members', contract, client, { scope: 'user-a' });
    const caller = new AbortController();
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const options = members.list.queryOptions({ limit: 20 }, {
      context: { session: 'alice', signal: caller.signal },
    });
    try {
      const outcome = assertRejects(() => queryClient.fetchQuery(options));
      await held.started;
      if (cancelBy === 'context') caller.abort();
      else await queryClient.cancelQueries({ queryKey: members.list.clientKey() });
      await outcome;
      assert(await held.aborted, `${cancelBy} did not reach the service`);
    } finally {
      queryClient.clear();
    }
  }
});

Deno.test('a nested part of a client keeps the cache policy of the client', () => {
  const nested = { rooms: contract, archive: { rooms: contract } };
  const create = (transportPolicy?: SdkClientTransportPolicy) =>
    createServiceClient({
      contract: nested,
      serviceName: 'members',
      contributions: [createLocaleSdkClientContribution()] as const,
      transportPolicy,
    });
  const input = { limit: 20 };
  const german = { context: { locale: 'de-CH' } };
  const suffix = ['$netscript.sdk-context', ['@netscript/sdk:locale', 'de-CH']];
  const { rooms, archive } = create();
  for (const part of [rooms, archive.rooms]) {
    const direct = createDirectQueryFactory('rooms', contract, part, { scope: 'user-a' });
    const shared = createQueryFactory('rooms', contract, part);
    const utils = createServiceQueryUtils(part, { prefix: 'rooms' });
    for (
      const key of [
        direct.list.queryOptions(input, german).queryKey,
        shared.list.queryOptions(input, german).queryKey,
        utils.list.queryKey({ input, ...german }),
      ]
    ) assertEquals(key.slice(-2), suffix);
    assertNotEquals(
      shared.list.key(input, german),
      shared.list.key(input, { context: { locale: 'fr-CH' } }),
    );
    const single = createServiceQueryUtils(part.list, { prefix: 'rooms-list' });
    assertEquals(single.queryKey({ input, ...german }).slice(-2), suffix);
  }

  const cookieJar = () => new Request('https://example.test');
  for (const policy of [{ credentials: 'include' }, { cookieJar }] as const) {
    const client = create(policy);
    for (const part of [client.rooms, client.archive.rooms]) {
      for (
        const share of [
          () => createQueryFactory('rooms', contract, part),
          () => createServiceQueryUtils(part),
          () => createServiceQueryUtils(part.list),
        ]
      ) assertThrows(share, TypeError, 'createDirectQueryFactory()');
      createDirectQueryFactory('rooms', contract, part, { scope: 'user-a' });
    }
  }
});

Deno.test('a direct factory covers the procedures at the first level of the contract', () => {
  const nested = { ...contract, rooms: contract };
  const client = createServiceClient({ contract: nested, serviceName: 'members' });
  assertEquals(
    Object.keys(createDirectQueryFactory('members', nested, client, { scope: 'user-a' })),
    ['resource', 'list', 'invite', 'whoami'],
  );
  const router = { rooms: contract };
  assertThrows(
    () =>
      createDirectQueryFactory(
        'members',
        router,
        createServiceClient({ contract: router, serviceName: 'members' }),
        { scope: 'user-a' },
      ),
    TypeError,
    'contract.rooms with client.rooms',
  );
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
    '$netscript.scope',
    'user-a',
    { input: { limit: 20 } },
    '$netscript.sdk-context',
    ['@netscript/sdk:locale', 'de-CH'],
  ]);
  assertNotEquals(german.queryKey, french.queryKey);
  assertEquals([german.staleTime, french.staleTime], [5_000, 0]);
  const mutation = members.invite.mutationOptions({ context: { session: 'credential-value' } });
  assertEquals(mutation.mutationKey, ['members', 'invite', '$netscript.scope', 'user-a']);
  assertEquals(members.invite.clientKey(), mutation.mutationKey);
  assertFalse(JSON.stringify([german, french, mutation]).includes('credential-value'));
});

Deno.test('a scope is 1 to 256 printable ASCII characters and is not repeated in the error', () => {
  const { client } = createMembers();
  const secret = 'x'.repeat(257);
  for (const scope of ['', ' ', '   ', secret, 'line\nbreak', 'é', 7, null, undefined]) {
    const error = assertThrows(
      () => createDirectQueryFactory('members', contract, client, { scope: scope as string }),
      TypeError,
      'scope',
    );
    assertFalse(error.message.includes(secret));
  }
  // Two UUIDs, such as an account and a user.
  const scope = `${crypto.randomUUID()}:${crypto.randomUUID()}`;
  createDirectQueryFactory('members', contract, client, { scope });
  createDirectQueryFactory('members', contract, client, { scope: 'x'.repeat(256) });
  assertThrows(
    () => Reflect.apply(createDirectQueryFactory, undefined, ['members', contract, client]),
    TypeError,
    'needs a scope',
  );
});
