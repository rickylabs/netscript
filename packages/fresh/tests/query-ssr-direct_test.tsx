import { assert, assertEquals, assertFalse } from '@std/assert';
import { baseContract, routeMeta } from '@netscript/contracts';
import { type CacheProvider, resetCacheProvider, setCacheProvider } from '@netscript/sdk/cache';
import { createServiceClient, defineSdkClientContribution } from '@netscript/sdk/client';
import { createInProcessTransport } from '@netscript/sdk/in-process';
import { createDirectQueryFactory } from '@netscript/sdk/query';
import { createNetScriptQueryClient } from '@netscript/sdk/query-client';
import { createService } from '@netscript/service';
import { implement } from '@orpc/server';
import { render } from 'preact-render-to-string';
import { z } from 'zod';
import {
  dehydrateQueryClient,
  hydrateFromDehydrated,
  QueryHydrationScript,
} from '../src/application/query/mod.ts';
import { withSsrQueryClient } from '../src/application/query-ssr/mod.ts';

const contract = {
  list: baseContract.meta(routeMeta({ method: 'GET' })).input(z.object({ limit: z.number() }))
    .output(z.object({ owner: z.string(), limit: z.number() })),
};
const session = defineSdkClientContribution<{ session: string }>()({
  protocol: { family: 'netscript.sdk-client', major: 1 },
  id: 'test:session',
  context: { session: 'required' },
  headerKeys: ['x-session'],
  responseCache: { mode: 'direct-only' },
  prepare: ({ context }) => ({ headers: { 'x-session': context.session } }),
});
const users = [
  { id: 'user-a', session: 'fixture-session-a' },
  { id: 'user-b', session: 'fixture-session-b' },
] as const;
const input = { limit: 20 };

/** A service that answers with the user of the session header, and its direct-only client. */
function createMembers(beforeAnswer?: (signal?: AbortSignal) => Promise<void>) {
  const calls: string[] = [];
  const api = implement(contract).$context<{ owner: string }>();
  const app = createService(
    api.router({
      list: api.list.handler(async ({ context, input, signal }) => {
        calls.push(context.owner);
        await beforeAnswer?.(signal);
        return { owner: context.owner, limit: input.limit };
      }),
    }),
    { name: 'members' },
  ).withContext((context) => ({
    owner: users.find((user) => user.session === context.req.header('x-session'))?.id ?? 'nobody',
  })).withRPC({ rpcPath: '/api/rpc/v1/members' }).build();
  const client = createServiceClient({
    contract,
    serviceName: 'members',
    contributions: [session] as const,
    transport: createInProcessTransport({ app }),
  });
  return {
    calls,
    forUser: (id: string) => createDirectQueryFactory('members', contract, client, { scope: id }),
  };
}

/** Register a server cache that counts every use. */
function registerCountingProvider(): { calls: number } {
  const usage = { calls: 0 };
  const touch = <T,>(value: T): Promise<T> => {
    usage.calls++;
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

Deno.test('a direct query travels from the loader to its own scope in the browser', async () => {
  const usage = registerCountingProvider();
  try {
    const members = createMembers();
    const pages = await Promise.all(users.map((user) =>
      withSsrQueryClient(async (queryClient) => {
        await queryClient.prefetchQuery(
          members.forUser(user.id).list.queryOptions(input, { context: { session: user.session } }),
        );
        return render(<QueryHydrationScript state={dehydrateQueryClient(queryClient)} />);
      })
    ));
    assertEquals(members.calls.toSorted(), ['user-a', 'user-b']);

    for (const [index, user] of users.entries()) {
      const other = users[1 - index]!;
      const html = pages[index]!;
      assert(html.includes(user.id));
      assertFalse(html.includes(other.id));
      for (const { session } of users) assertFalse(html.includes(session));

      const state = JSON.parse(html.slice(html.indexOf('>') + 1, html.lastIndexOf('</script>')));
      const island = createNetScriptQueryClient({ retry: false });
      try {
        hydrateFromDehydrated(island, state);
        const own = members.forUser(user.id).list.queryOptions(input, {
          context: { session: user.session },
          staleTime: Infinity,
        });
        assertEquals(await island.fetchQuery(own), { owner: user.id, limit: 20 });
        assertEquals(
          island.getQueryState(members.forUser(other.id).list.clientKey(input)),
          undefined,
        );
      } finally {
        island.clear();
      }
    }
    assertEquals(members.calls.length, 2);
    assertEquals(usage.calls, 0);
  } finally {
    resetCacheProvider();
  }
});

Deno.test('the deadline of a loader aborts its direct call', async () => {
  const aborted = Promise.withResolvers<boolean>();
  const members = createMembers(async (signal) => {
    const guard = setTimeout(() => aborted.resolve(false), 5_000);
    signal?.addEventListener('abort', () => aborted.resolve(true), { once: true });
    await aborted.promise;
    clearTimeout(guard);
  });
  const [user] = users;
  const { list } = members.forUser(user.id);
  await withSsrQueryClient({ deadlineMs: 100 }, async (queryClient) => {
    await queryClient.prefetchQuery(
      list.queryOptions(input, { context: { session: user.session } }),
    );
    assertEquals(queryClient.getQueryData(list.clientKey(input)), undefined);
  });
  assert(await aborted.promise);
});

Deno.test('direct queries of two users stay apart in one query client', async () => {
  const members = createMembers();
  await withSsrQueryClient(async (queryClient) => {
    const answers = await Promise.all(users.map((user) =>
      queryClient.fetchQuery(
        members.forUser(user.id).list.queryOptions(input, { context: { session: user.session } }),
      )
    ));
    assertEquals(answers.map(({ owner }) => owner), ['user-a', 'user-b']);
    assertEquals(dehydrateQueryClient(queryClient).queries.length, 2);
  });
});
