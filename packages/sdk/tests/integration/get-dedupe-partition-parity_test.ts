import { policyMeta, routeMeta } from '@netscript/contracts';
import { assert, assertEquals, assertNotEquals } from '@std/assert';
import { oc } from '@orpc/contract';
import { implement } from '@orpc/server';
import { z } from 'zod';
import { createService } from '@netscript/service';
import { buildServiceRpcPath } from '@netscript/service/rpc-path';
import { CacheQuery } from '../../src/cache/mod.ts';
import { createHttpClientLink } from '../../src/client/http-client-link.ts';
import {
  createLocaleSdkClientContribution,
  createServiceClient,
  defineSdkClientContribution,
  safe,
} from '../../src/client/mod.ts';
import {
  captureInProcessRootSnapshot,
  createInProcessServiceClient,
} from '../../src/in-process/mod.ts';
import { resetInProcessRootSnapshotForTest } from '../../src/in-process/root-snapshot.ts';
import { resolveTransportPolicy } from '../../src/internal/transport-policy.ts';
import { MemoryCacheStore } from '../test-helpers.ts';

function deferred<T = void>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

async function waitWithTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number,
  describeTimeout: () => string,
): Promise<T> {
  let timerId: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_resolve, reject) => {
        timerId = setTimeout(() => reject(new Error(describeTimeout())), timeoutMs);
      }),
    ]);
  } finally {
    if (timerId !== undefined) clearTimeout(timerId);
  }
}

const getContract = {
  readItem: oc
    .meta(routeMeta({ method: 'GET' }))
    .input(z.object({ id: z.string(), hold: z.boolean().optional() }))
    .output(z.object({ id: z.string(), sequence: z.number() })),
  readNoStoreMeta: oc
    .meta(routeMeta({ method: 'GET' }))
    .meta(policyMeta({ cache: 'no-store' }))
    .input(z.object({ id: z.string() }))
    .output(z.object({ id: z.string(), sequence: z.number() })),
  readForceCache: oc
    .meta(routeMeta({ method: 'GET' }))
    .meta(policyMeta({ cache: 'force-cache' }))
    .input(z.object({ id: z.string() }))
    .output(z.object({ id: z.string(), sequence: z.number() })),
};

const sameHeaderPartitionContrib = defineSdkClientContribution<{ partition: string }>()({
  protocol: { family: 'netscript.sdk-client', major: 1 },
  id: 'dedupe:same-header-partition',
  context: { partition: 'required' },
  headerKeys: ['x-tenant-mode'],
  responseCache: {
    mode: 'partitioned',
    partition: ({ context }) => context.partition,
  },
  prepare: () => ({ headers: { 'x-tenant-mode': 'standard' } }),
});

const directOnlySameHeaderContrib = defineSdkClientContribution<{ caller: string }>()({
  protocol: { family: 'netscript.sdk-client', major: 1 },
  id: 'dedupe:direct-only-same-header',
  context: { caller: 'required' },
  headerKeys: ['x-direct-mode'],
  responseCache: { mode: 'direct-only' },
  prepare: () => ({ headers: { 'x-direct-mode': 'constant' } }),
});

const failingPartitionContrib = defineSdkClientContribution<{ tag: string }>()({
  protocol: { family: 'netscript.sdk-client', major: 1 },
  id: 'dedupe:bad-partition',
  context: { tag: 'required' },
  headerKeys: ['x-tag-mode'],
  responseCache: {
    mode: 'partitioned',
    partition: () => {
      throw new Error('partition-unavailable');
    },
  },
  prepare: () => ({ headers: { 'x-tag-mode': 'constant' } }),
});

Deno.test('GET deduplication keys by RFC 0001 partition across HTTP and in-process (distinct partitions & direct-only never coalesce; same partition coalesces safely)', async () => {
  resetInProcessRootSnapshotForTest();
  captureInProcessRootSnapshot();

  let seq = 0;
  let entries = 0;
  let holdGate = deferred<void>();

  const os = implement(getContract);
  const rpcPath = buildServiceRpcPath({ routerName: 'items' });
  const running = await createService(
    os.router({
      readItem: os.readItem.handler(async ({ input }) => {
        entries += 1;
        const current = ++seq;
        await holdGate.promise;
        return { id: input.id, sequence: current };
      }),
      readNoStoreMeta: os.readNoStoreMeta.handler(async ({ input }) => {
        entries += 1;
        const current = ++seq;
        await holdGate.promise;
        return { id: input.id, sequence: current };
      }),
      readForceCache: os.readForceCache.handler(async ({ input }) => {
        entries += 1;
        const current = ++seq;
        await holdGate.promise;
        return { id: input.id, sequence: current };
      }),
    }),
    { name: 'items' },
  )
    .withRPC({ rpcPath })
    .serve({ port: 0, hostname: 'localhost', handleSignals: false });

  const httpOrigin = `http://localhost:${running.addr.port}`;
  const httpBase = {
    contract: getContract,
    serviceName: 'items',
    propagateTraceContext: false,
    resolveServiceUrl: () => httpOrigin,
  };
  const inProcBase = {
    contract: getContract,
    serviceName: 'items',
    propagateTraceContext: false,
    app: running.app,
  };
  const resetGate = (): void => {
    entries = 0;
    holdGate = deferred<void>();
  };
  const releaseAfterTick = async (): Promise<void> => {
    await new Promise((r) => setTimeout(r, 20));
    holdGate.resolve();
  };

  try {
    for (const mode of ['http', 'in-process'] as const) {
      // 1. Concurrent unsignalled GET from two distinct partitions with identical headers -> 2 entries.
      resetGate();
      const partContribs = [sameHeaderPartitionContrib] as const;
      const partClient = mode === 'http'
        ? createServiceClient({ ...httpBase, contributions: partContribs })
        : createInProcessServiceClient({ ...inProcBase, contributions: partContribs });

      const cache = new CacheQuery(new MemoryCacheStore());
      const distinctA = cache.query(
        ['items', 'readItem', 'id-1', '$netscript.sdk-context', 'part-A'],
        {
          queryFn: () => partClient.readItem({ id: 'id-1' }, { context: { partition: 'part-A' } }),
        },
      );
      const distinctB = cache.query(
        ['items', 'readItem', 'id-1', '$netscript.sdk-context', 'part-B'],
        {
          queryFn: () => partClient.readItem({ id: 'id-1' }, { context: { partition: 'part-B' } }),
        },
      );
      await releaseAfterTick();
      const [outA, outB] = await Promise.all([distinctA, distinctB]);
      assertEquals(entries, 2, `${mode}: distinct partitions must execute independently`);
      assertNotEquals(outA.sequence, outB.sequence);

      // 2. Concurrent unsignalled GET from the SAME partition with identical headers -> coalesces (1 entry).
      resetGate();
      const same1 = partClient.readItem({ id: 'id-2' }, { context: { partition: 'part-A' } });
      const same2 = partClient.readItem({ id: 'id-2' }, { context: { partition: 'part-A' } });
      await releaseAfterTick();
      const [sameOut1, sameOut2] = await Promise.all([same1, same2]);
      assertEquals(entries, 1, `${mode}: same-partition unsignalled GET should coalesce`);
      assertEquals(sameOut1, sameOut2);

      // 3. Canonicalized same-partition locale ('en-US' vs 'en-us') coalesces (1 entry).
      resetGate();
      const localeContribs = [createLocaleSdkClientContribution()] as const;
      const localeClient = mode === 'http'
        ? createServiceClient({ ...httpBase, contributions: localeContribs })
        : createInProcessServiceClient({ ...inProcBase, contributions: localeContribs });
      const loc1 = localeClient.readItem({ id: 'loc-1' }, { context: { locale: 'en-US' } });
      const loc2 = localeClient.readItem({ id: 'loc-1' }, { context: { locale: 'en-us' } });
      await releaseAfterTick();
      const [locOut1, locOut2] = await Promise.all([loc1, loc2]);
      assertEquals(entries, 1, `${mode}: canonicalized identical locale partition should coalesce`);
      assertEquals(locOut1, locOut2);

      // 4. direct-only contribution with identical headers NEVER coalesces (2 entries).
      resetGate();
      const directContribs = [directOnlySameHeaderContrib] as const;
      const directClient = mode === 'http'
        ? createServiceClient({ ...httpBase, contributions: directContribs })
        : createInProcessServiceClient({ ...inProcBase, contributions: directContribs });
      const dir1 = directClient.readItem({ id: 'dir-1' }, { context: { caller: 'alice' } });
      const dir2 = directClient.readItem({ id: 'dir-1' }, { context: { caller: 'bob' } });
      await releaseAfterTick();
      const [dirOut1, dirOut2] = await Promise.all([dir1, dir2]);
      assertEquals(entries, 2, `${mode}: direct-only GET calls must never coalesce`);
      assertNotEquals(dirOut1.sequence, dirOut2.sequence);

      // 5. Failing partition() fails closed on deduplication (never coalesces, 2 entries).
      resetGate();
      const badPartContribs = [failingPartitionContrib] as const;
      const badPartClient = mode === 'http'
        ? createServiceClient({ ...httpBase, contributions: badPartContribs })
        : createInProcessServiceClient({ ...inProcBase, contributions: badPartContribs });
      const bad1 = badPartClient.readItem({ id: 'bad-1' }, { context: { tag: 'a' } });
      const bad2 = badPartClient.readItem({ id: 'bad-1' }, { context: { tag: 'b' } });
      await releaseAfterTick();
      const [badOut1, badOut2] = await Promise.all([bad1, bad2]);
      assertEquals(entries, 2, `${mode}: unresolvable partition must fail closed on dedupe`);
      assertNotEquals(badOut1.sequence, badOut2.sequence);

      // 6. cache: 'no-store' (explicit & metadata) never coalesces; force-cache coalesces within its group.
      resetGate();
      const ns1 = partClient.readItem(
        { id: 'ns-1' },
        { context: { partition: 'part-A', cache: 'no-store' } },
      );
      const ns2 = partClient.readItem(
        { id: 'ns-1' },
        { context: { partition: 'part-A', cache: 'default' } },
      );
      await releaseAfterTick();
      const [nsOut1, nsOut2] = await Promise.all([ns1, ns2]);
      assertEquals(entries, 2, `${mode}: no-store must not coalesce with default`);
      assertNotEquals(nsOut1.sequence, nsOut2.sequence);

      resetGate();
      const meta1 = partClient.readNoStoreMeta({ id: 'ns-meta' }, {
        context: { partition: 'part-A' },
      });
      const meta2 = partClient.readNoStoreMeta({ id: 'ns-meta' }, {
        context: { partition: 'part-A' },
      });
      await releaseAfterTick();
      const [metaOut1, metaOut2] = await Promise.all([meta1, meta2]);
      assertEquals(entries, 2, `${mode}: metadata policy.cache=no-store must not coalesce`);
      assertNotEquals(metaOut1.sequence, metaOut2.sequence);

      resetGate();
      const fc1 = partClient.readForceCache({ id: 'fc-1' }, { context: { partition: 'part-A' } });
      const fc2 = partClient.readForceCache({ id: 'fc-1' }, { context: { partition: 'part-A' } });
      const fcOtherPart = partClient.readForceCache({ id: 'fc-1' }, {
        context: { partition: 'part-B' },
      });
      await releaseAfterTick();
      const [fcOut1, fcOut2, fcOtherOut] = await Promise.all([fc1, fc2, fcOtherPart]);
      assertEquals(
        entries,
        2,
        `${mode}: force-cache coalesces within partition but not across partitions`,
      );
      assertEquals(fcOut1, fcOut2);
      assertNotEquals(fcOut1.sequence, fcOtherOut.sequence);

      // 7. Explicit non-default/force-cache directives (e.g. 'reload') bypass dedupe cleanly.
      resetGate();
      const rel1 = partClient.readItem(
        { id: 'rel-1' },
        { context: { partition: 'part-A', cache: 'reload' } },
      );
      const rel2 = partClient.readItem(
        { id: 'rel-1' },
        { context: { partition: 'part-A', cache: 'default' } },
      );
      await releaseAfterTick();
      const [relOut1, relOut2] = await Promise.all([rel1, rel2]);
      assertEquals(entries, 2, `${mode}: cache=reload must not coalesce with default`);
      assertNotEquals(relOut1.sequence, relOut2.sequence);
    }
  } finally {
    holdGate.resolve();
    await running.stop();
    resetInProcessRootSnapshotForTest();
  }
});

Deno.test('GET cache: no-store and AbortSignal reach fetch intact and abort independently of concurrent unsignalled peers across HTTP and in-process', async () => {
  resetInProcessRootSnapshotForTest();
  captureInProcessRootSnapshot();

  // 1. Direct fetch boundary inspection proves init.cache and init.signal arrive intact on GET.
  const observedInits: Array<{
    readonly cache: RequestCache | undefined;
    readonly signal: AbortSignal | null | undefined;
  }> = [];
  const envKey = 'services__inspect-get__http__0';
  const prevEnv = Deno.env.get(envKey);
  Deno.env.set(envKey, 'https://inspect.example.test');
  try {
    const link = createHttpClientLink({
      transportPolicy: resolveTransportPolicy(getContract),
      serviceName: 'inspect-get',
      protocol: 'http',
      rpcPath: '/api/rpc/v1/inspect-get',
      propagateTraceContext: false,
      getTraceHeaders: () => ({}),
      contributions: [sameHeaderPartitionContrib] as const,
      fetch: (_req, init) => {
        observedInits.push({ cache: init?.cache, signal: init?.signal });
        return Promise.resolve(
          new Response(JSON.stringify({ json: { id: 'probe', sequence: observedInits.length } }), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          }),
        );
      },
    });

    const explicitCtrl = new AbortController();
    await link.call(['readItem'], { id: 'probe' }, {
      context: { partition: 'p1', cache: 'no-store', signal: explicitCtrl.signal },
    });
    await link.call(['readNoStoreMeta'], { id: 'probe' }, {
      context: { partition: 'p1' },
    });
    await link.call(['readForceCache'], { id: 'probe' }, {
      context: { partition: 'p1', signal: explicitCtrl.signal },
    });
    await link.call(['readItem'], { id: 'probe' }, {
      context: { partition: 'p1', cache: 'reload' },
    });

    assertEquals(observedInits[0], { cache: 'no-store', signal: explicitCtrl.signal });
    assertEquals(observedInits[1], { cache: 'no-store', signal: undefined });
    assertEquals(observedInits[2], { cache: 'force-cache', signal: explicitCtrl.signal });
    assertEquals(observedInits[3], { cache: 'reload', signal: undefined });
  } finally {
    if (prevEnv === undefined) Deno.env.delete(envKey);
    else Deno.env.set(envKey, prevEnv);
  }

  // 2. Concurrent signalled GET + unsignalled GET with IDENTICAL input, headers, partition, and
  //    cache='default' across HTTP & in-process: must NOT coalesce; aborting the signalled caller
  //    immediately cancels its handler without cancelling or waiting on the unsignalled peer.
  let seq = 0;
  let handlerEntries = 0;
  let bothEntered = deferred<void>();
  let anyAborted = deferred<void>();
  let releaseAll = deferred<void>();

  const os = implement(getContract);
  const rpcPath = buildServiceRpcPath({ routerName: 'items-abort' });
  const running = await createService(
    os.router({
      readItem: os.readItem.handler(async ({ input, signal }) => {
        const current = ++seq;
        handlerEntries += 1;
        if (signal?.aborted) {
          anyAborted.resolve();
        } else {
          signal?.addEventListener('abort', () => anyAborted.resolve(), { once: true });
        }
        if (handlerEntries >= 2) {
          bothEntered.resolve();
        }
        await releaseAll.promise;
        return { id: input.id, sequence: current };
      }),
      readNoStoreMeta: os.readNoStoreMeta.handler(({ input }) => ({
        id: input.id,
        sequence: ++seq,
      })),
      readForceCache: os.readForceCache.handler(({ input }) => ({ id: input.id, sequence: ++seq })),
    }),
    { name: 'items-abort' },
  )
    .withRPC({ rpcPath })
    .serve({ port: 0, hostname: 'localhost', handleSignals: false });

  try {
    const httpOrigin = `http://localhost:${running.addr.port}`;
    const abortContribs = [sameHeaderPartitionContrib] as const;
    for (const mode of ['http', 'in-process'] as const) {
      handlerEntries = 0;
      bothEntered = deferred<void>();
      anyAborted = deferred<void>();
      releaseAll = deferred<void>();

      const client = mode === 'http'
        ? createServiceClient({
          contract: getContract,
          serviceName: 'items-abort',
          propagateTraceContext: false,
          resolveServiceUrl: () => httpOrigin,
          contributions: abortContribs,
        })
        : createInProcessServiceClient({
          contract: getContract,
          serviceName: 'items-abort',
          propagateTraceContext: false,
          app: running.app,
          contributions: abortContribs,
        });

      const ctrl = new AbortController();
      const abortReason = new Error(`get-abort-${mode}`);
      // Identical input, headers, partition, and default cache: only `signal` differs.
      const signalledCall = safe(
        client.readItem(
          { id: 'same-get' },
          { context: { partition: 'part-A', signal: ctrl.signal } },
        ),
      );
      const unsignalledPeer = client.readItem(
        { id: 'same-get' },
        { context: { partition: 'part-A' } },
      );

      try {
        await waitWithTimeout(
          bothEntered.promise,
          1_500,
          () =>
            `${mode}: timed out waiting for 2 independent handler entries (observed ${handlerEntries}; signalled GET may have coalesced)`,
        );
        assertEquals(
          handlerEntries,
          2,
          `${mode}: signalled GET must not coalesce with unsignalled peer`,
        );

        ctrl.abort(abortReason);
        await waitWithTimeout(
          anyAborted.promise,
          1_500,
          () => `${mode}: timed out waiting for server handler abort notification`,
        );

        // Signalled caller MUST reject BEFORE releaseAll is released.
        const signalledResult = await waitWithTimeout(
          signalledCall,
          1_500,
          () => `${mode}: timed out waiting for signalled GET rejection before peer release`,
        );
        assertEquals(signalledResult.isSuccess, false);
        if (!signalledResult.isSuccess) {
          assert(String(signalledResult.error).includes(abortReason.message));
        }

        // Unsignalled peer MUST complete normally once released.
        releaseAll.resolve();
        const peerOut = await waitWithTimeout(
          unsignalledPeer,
          1_500,
          () => `${mode}: timed out waiting for unsignalled peer completion`,
        );
        assertEquals(peerOut.id, 'same-get');
        await new Promise((r) => setTimeout(r, 20));
      } finally {
        releaseAll.resolve();
        await Promise.allSettled([signalledCall, unsignalledPeer]);
      }
    }
  } finally {
    await running.stop();
    resetInProcessRootSnapshotForTest();
  }
});
