import {
  assertEquals,
  assertFalse,
  assertRejects,
  assertStringIncludes,
  assertThrows,
} from '@std/assert';

import { isUsersListRequest } from '../../../src/application/gates/scaffold/service-client-browser-diagnostics.ts';
import {
  probeIslandHydration,
  probeResourceQueryRefetch,
  receiptFromIslandInteraction,
  type ResourceQueryRefetchObservation,
} from '../../../src/application/gates/scaffold/runtime/probe-island-hydration.ts';

Deno.test('hydration receipt requires the generated resource surface and QueryClient', () => {
  assertEquals(
    receiptFromIslandInteraction({
      queryClientFound: true,
      listQueryFound: true,
      freshIslandElement: 'div',
    }),
    {
      islandHydrated: true,
      freshIslandElement: 'div',
    },
  );
});

Deno.test('hydration receipt rejects an absent generated result surface', () => {
  assertThrows(
    () =>
      receiptFromIslandInteraction({
        queryClientFound: true,
        listQueryFound: true,
        freshIslandElement: null,
      }),
    Error,
    'surface was not rendered',
  );
});

Deno.test('hydration receipt rejects a server-rendered resource without a browser QueryClient', () => {
  assertThrows(
    () =>
      receiptFromIslandInteraction({
        queryClientFound: false,
        listQueryFound: false,
        freshIslandElement: 'div',
      }),
    Error,
    'QueryClient was not reachable',
  );
  assertThrows(
    () =>
      receiptFromIslandInteraction({
        queryClientFound: true,
        listQueryFound: false,
        freshIslandElement: 'div',
      }),
    Error,
    'users.list query was not present',
  );
});

Deno.test('hydration probe targets the generated people resource', async () => {
  const requested: string[] = [];
  const receipt = await probeIslandHydration(
    '/workspace/project',
    'inventory-web',
    '/workspace/apphost.mts',
    {
      resolveLiveUrls: () => Promise.resolve(['http://localhost:41234/']),
      interact: (url) => {
        requested.push(url);
        return Promise.resolve({
          queryClientFound: true,
          listQueryFound: true,
          freshIslandElement: 'div',
        });
      },
    },
  );

  assertEquals(requested, ['http://localhost:41234/people']);
  assertEquals(receipt, { islandHydrated: true, freshIslandElement: 'div' });
});

Deno.test('resource query refetch requires the hydrated list query, one request, and success', async () => {
  const evidence: ResourceQueryRefetchObservation = {
    queryClientFound: true,
    listQueryFound: true,
    baselineListRequestCount: 0,
    finalListRequestCount: 1,
    refetchStatus: 200,
  };
  const probe = (observed: ResourceQueryRefetchObservation) =>
    probeResourceQueryRefetch('/workspace/project', 'inventory-web', '/workspace/apphost.mts', {
      resolveLiveUrls: () => Promise.resolve(['http://localhost:41234/']),
      interact: () => Promise.resolve(observed),
    });
  await probe(evidence);
  await assertRejects(
    () => probe({ ...evidence, queryClientFound: false }),
    Error,
    'QueryClient was not reachable',
  );
  await assertRejects(
    () => probe({ ...evidence, listQueryFound: false }),
    Error,
    'users.list query was not present',
  );
  await assertRejects(
    () => probe({ ...evidence, finalListRequestCount: 2 }),
    Error,
    'expected 1',
  );
  await assertRejects(
    () => probe({ ...evidence, refetchStatus: 500 }),
    Error,
    'returned 500',
  );
});

Deno.test('resource query refetch probe targets the generated people resource', async () => {
  const requested: string[] = [];
  const evidence = await probeResourceQueryRefetch(
    '/workspace/project',
    'inventory-web',
    '/workspace/apphost.mts',
    {
      resolveLiveUrls: () => Promise.resolve(['http://localhost:41234/']),
      interact: (url) => {
        requested.push(url);
        return Promise.resolve({
          queryClientFound: true,
          listQueryFound: true,
          baselineListRequestCount: 2,
          finalListRequestCount: 3,
          refetchStatus: 204,
        });
      },
    },
  );

  assertEquals(requested, ['http://localhost:41234/people']);
  assertEquals(evidence.finalListRequestCount, 3);
});

Deno.test('browser hydration and refetch use the public shared query singleton', async () => {
  const source = await Deno.readTextFile(
    new URL(
      '../../../src/application/gates/scaffold/runtime/probe-island-hydration.ts',
      import.meta.url,
    ),
  );
  assertStringIncludes(source, "const QUERY_MODULE_PATH = '/@id/@netscript/fresh/query';");
  assertStringIncludes(source, 'queryModuleResolverExpression(QUERY_MODULE_PATH)');
  const observation = await Deno.readTextFile(
    new URL(
      '../../../src/application/gates/scaffold/runtime/island-hydration-observation.ts',
      import.meta.url,
    ),
  );
  assertStringIncludes(observation, "performance.getEntriesByType('resource')");
  assertStringIncludes(observation, '/\\\\/application\\\\/query\\\\/mod\\\\.ts(?:\\\\?|$)/');
  assertStringIncludes(observation, "typeof module.getIslandQueryClient === 'function'");
  assertStringIncludes(source, 'queryClient.invalidateQueries');
  assertFalse(source.includes('new WeakSet'));
});

Deno.test('hydration probe fails closed and persists negative evidence when Chromium is unavailable', async () => {
  const persisted: unknown[] = [];
  await assertRejects(
    () =>
      probeIslandHydration('/workspace/project', 'inventory-web', '/workspace/apphost.mts', {
        resolveLiveUrls: () => Promise.resolve(['http://localhost:41234/']),
        interact: () =>
          Promise.reject(new Error('No supported headless Chrome/Chromium executable')),
        persist: (receipt) => {
          persisted.push(receipt);
          return Promise.resolve();
        },
      }),
    Error,
    'No supported headless Chrome/Chromium executable',
  );
  assertEquals(persisted, [{ islandHydrated: false, freshIslandElement: null }]);
});

Deno.test('refetch counts both GET and POST list calls but skips a protocol preflight', () => {
  const url = 'https://api.example.test/api/rpc/v1/users/list?data=1';
  const list = ['OPTIONS', 'GET', 'POST'].map((method) => ({ url, method }));
  assertEquals(list.filter(isUsersListRequest), list.slice(1));
  assertEquals([list[0], list[1], list[1]].filter(isUsersListRequest).length, 2);
  assertFalse(isUsersListRequest({ url: url.replace('/list', '/listAll'), method: 'GET' }));
  assertFalse(isUsersListRequest({ url: 'invalid', method: 'GET' }));
});
