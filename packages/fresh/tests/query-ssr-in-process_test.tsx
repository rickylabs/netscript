import { assert, assertEquals } from '@std/assert';
import { accessMeta, baseContract, routeMeta } from '@netscript/contracts';
import { createServiceClient, defineSdkClientContribution } from '@netscript/sdk/client';
import {
  captureInProcessRootSnapshot,
  createInProcessServiceClient,
} from '@netscript/sdk/in-process';
import { createNetScriptQueryClient, createServiceQueryUtils } from '@netscript/sdk/query-client';
import { createService } from '@netscript/service';
import { buildServiceRpcPath } from '@netscript/service/rpc-path';
import { implement, os } from '@orpc/server';
import { QueryObserver } from '@tanstack/query-core';
import { z } from 'zod';
import { dehydrateQueryClient, hydrateFromDehydrated } from '../src/application/query/mod.ts';
import { withSsrQueryClient } from '../src/application/query-ssr/mod.ts';

Deno.test('in-process SSR and browser HTTP share query keys only within a contribution partition', async () => {
  const contract = {
    read: baseContract.meta(routeMeta({ method: 'GET', path: '/read' }))
      .meta(accessMeta({ authentication: 'none' }))
      .input(z.object({ id: z.number() }))
      .output(z.object({ id: z.number(), created: z.date() })),
  };
  const tenant = defineSdkClientContribution<{ tenant: string }>()({
    protocol: { family: 'netscript.sdk-client', major: 1 },
    id: 'test:tenant',
    context: { tenant: 'required' },
    headerKeys: ['x-tenant'],
    responseCache: { mode: 'partitioned', partition: ({ context }) => context.tenant },
    prepare: ({ context }) => ({ headers: { 'x-tenant': context.tenant } }),
  });
  const options = {
    contract,
    serviceName: 'orders',
    contributions: [tenant] as const,
    propagateTraceContext: false,
  };
  let calls = 0;
  const api = implement(contract);
  const router = api.router({
    read: api.read.handler(({ input }) => {
      calls++;
      return { id: input.id, created: new Date(1234) };
    }),
  });
  const rpcPath = buildServiceRpcPath({ routerName: options.serviceName });
  const app = createService(router, { name: options.serviceName }).withRPC({ rpcPath }).build();
  const loader = createInProcessServiceClient({
    ...options,
    app,
    rootSnapshot: captureInProcessRootSnapshot(),
  });
  const browser = createServiceClient({
    ...options,
    resolveServiceUrl: () => {
      throw new Error('unexpected HTTP request');
    },
  });
  const serverRead = createServiceQueryUtils(loader, { prefix: 'history' }).read;
  const browserRead = createServiceQueryUtils(browser, { prefix: 'history' }).read;
  const args = { input: { id: 7 }, context: { tenant: 'alpha' } };
  const key = browserRead.queryKey(args);
  const snapshot = await withSsrQueryClient(async (client) => {
    const query = serverRead.queryOptions(args);
    assertEquals(query.queryKey, key);
    await client.fetchQuery(query);
    return JSON.stringify(dehydrateQueryClient(client));
  });
  const target = createNetScriptQueryClient({ retry: false });
  try {
    hydrateFromDehydrated(target, JSON.parse(snapshot));
    const value = await target.fetchQuery({
      ...browserRead.queryOptions(args),
      staleTime: Infinity,
    });
    assert(value.created instanceof Date);
    assertEquals(value, { id: 7, created: new Date(1234) });
    assertEquals(calls, 1);
    const otherKey = browserRead.queryKey({ ...args, context: { tenant: 'beta' } });
    assertEquals(target.getQueryState(otherKey), undefined);
  } finally {
    target.clear();
  }
});

Deno.test('cancelling a Fresh loader aborts its in-process procedure before disposal', async () => {
  const contract = {
    read: baseContract.meta(routeMeta({ method: 'GET', path: '/read' }))
      .meta(accessMeta({ authentication: 'none' })).output(z.string()),
  };
  const parent = new AbortController();
  const reason = new Error('visitor left');
  const api = implement(contract);
  const stopped = Promise.withResolvers<boolean>();

  const router = api.router({
    read: api.read.handler(async ({ signal }) => {
      assert(signal);
      signal.addEventListener('abort', () => stopped.resolve(true), { once: true });
      parent.abort(reason);
      await stopped.promise;
      signal.throwIfAborted();
      return 'unexpected';
    }),
  });
  const serviceName = 'pending';
  const rpcPath = buildServiceRpcPath({ routerName: serviceName });
  const app = createService(router, { name: serviceName }).withRPC({ rpcPath }).build();
  const client = createInProcessServiceClient({
    contract,
    serviceName,
    app,
    rootSnapshot: captureInProcessRootSnapshot(),
    propagateTraceContext: false,
  });
  const read = createServiceQueryUtils(client, { prefix: 'history' }).read;
  const guard = setTimeout(() => stopped.resolve(false), 5000);
  try {
    await withSsrQueryClient({ signal: parent.signal, deadlineMs: 5000 }, async (qc) => {
      await qc.prefetchQuery(read.queryOptions());
      assertEquals(qc.signal.reason, reason);
      assert(await stopped.promise, 'Procedure did not abort');
      assertEquals(qc.getQueryData(read.queryKey()), undefined);
    });
  } finally {
    clearTimeout(guard);
  }
});

Deno.test('hydrated live queries reconnect on mount even when the first SSR value is fresh', async () => {
  let calls = 0;
  const contract = {
    watch: os.handler(async function* () {
      const epoch = ++calls;
      yield epoch * 10;
      yield epoch * 10 + 1;
    }),
  };
  const serviceName = 'ticks';
  const rpcPath = buildServiceRpcPath({ routerName: serviceName });
  const app = createService(contract, { name: serviceName }).withRPC({ rpcPath }).build();
  const client = createInProcessServiceClient({
    contract,
    serviceName,
    app,
    rootSnapshot: captureInProcessRootSnapshot(),
    propagateTraceContext: false,
  });
  const live = createServiceQueryUtils(client, { prefix: 'ticks' }).watch.liveOptions();
  const snapshot = await withSsrQueryClient(async (qc) => {
    assertEquals(await qc.fetchQuery(live), 10);
    return JSON.stringify(dehydrateQueryClient(qc));
  });
  const target = createNetScriptQueryClient({ retry: false });
  const next = createServiceQueryUtils(client, { prefix: 'ticks', ssrStreaming: 'client' })
    .watch.liveOptions();
  try {
    hydrateFromDehydrated(target, JSON.parse(snapshot));
    assertEquals(target.getQueryData(next.queryKey), 10);
    const observer = new QueryObserver(target, { ...next, staleTime: Infinity });
    const received = Promise.withResolvers<number | undefined>();
    const guard = setTimeout(
      () => received.reject(new Error('Live query did not reconnect')),
      5000,
    );
    const unsubscribe = observer.subscribe((result) => {
      if (result.isError) received.reject(result.error);
      if (result.fetchStatus === 'idle') received.resolve(result.data);
    });
    try {
      assertEquals(await received.promise, 21);
      assertEquals(calls, 2);
    } finally {
      clearTimeout(guard);
      unsubscribe();
    }
  } finally {
    target.clear();
  }
});
