import { routeMeta } from '@netscript/contracts';
import { AsyncLocalStorage } from 'node:async_hooks';
import { assertEquals, assertNotEquals } from '@std/assert';
import { oc } from '@orpc/contract';
import { implement } from '@orpc/server';
import { z } from 'zod';
import { createService } from '@netscript/service';
import { buildServiceRpcPath } from '@netscript/service/rpc-path';
import { CacheQuery } from '../../src/cache/mod.ts';
import { createServiceClient, defineSdkClientContribution, safe } from '../../src/client/mod.ts';
import {
  captureInProcessRootSnapshot,
  createInProcessServiceClient,
  type InProcessServiceApp,
} from '../../src/in-process/mod.ts';
import { resetInProcessRootSnapshotForTest } from '../../src/in-process/root-snapshot.ts';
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

Deno.test('Gate 1 lifecycle: withBodyLimit exact 413 payload & path parity, concurrent identical-header POST non-sharing, and both-transport abort-barrier with ALS detachment', async () => {
  resetInProcessRootSnapshotForTest();
  captureInProcessRootSnapshot();
  const abortAls = new AsyncLocalStorage<string>();

  // 1. withBodyLimit 413 exact payload + HTTP content-length path vs in-process streaming path.
  const limitContract = {
    upload: oc
      .meta(routeMeta({ method: 'POST' }))
      .input(z.object({ data: z.string() }))
      .output(z.object({ length: z.number() })),
  };
  const limitOs = implement(limitContract);
  const limitRpcPath = buildServiceRpcPath({ routerName: 'limiter' });
  const observedUploads: Array<{
    readonly hasContentLength: boolean;
    readonly status: number;
    readonly body: unknown;
  }> = [];

  const limitRunning = await createService(
    limitOs.router({
      upload: limitOs.upload.handler(({ input }) => ({ length: input.data.length })),
    }),
    { name: 'limiter' },
  )
    .use(async (c, next) => {
      const hasContentLength = c.req.raw.headers.has('content-length');
      await next();
      const body = c.res.status === 413 ? await c.res.clone().json() : null;
      observedUploads.push({ hasContentLength, status: c.res.status, body });
    })
    .withBodyLimit({ maxBytes: 64 })
    .withRPC({ rpcPath: limitRpcPath })
    .serve({ port: 0, hostname: 'localhost', handleSignals: false });

  try {
    const httpOrigin = `http://localhost:${limitRunning.addr.port}`;
    const httpClient = createServiceClient({
      contract: limitContract,
      serviceName: 'limiter',
      propagateTraceContext: false,
      resolveServiceUrl: () => httpOrigin,
    });
    const inProcClient = createInProcessServiceClient({
      contract: limitContract,
      serviceName: 'limiter',
      propagateTraceContext: false,
      app: limitRunning.app,
    });

    assertEquals(await httpClient.upload({ data: 'ok' }), { length: 2 });
    assertEquals(await inProcClient.upload({ data: 'ok' }), { length: 2 });

    observedUploads.length = 0;
    const httpOver = await safe(httpClient.upload({ data: 'x'.repeat(200) }));
    const inProcOver = await safe(inProcClient.upload({ data: 'x'.repeat(200) }));
    assertEquals(httpOver.isSuccess, false);
    assertEquals(inProcOver.isSuccess, false);
    if (!httpOver.isSuccess && !inProcOver.isSuccess) {
      assertEquals((httpOver.error as { status?: number }).status, 413);
      assertEquals((inProcOver.error as { status?: number }).status, 413);
    }

    const expected413 = {
      error: 'PAYLOAD_TOO_LARGE',
      message: 'Request body exceeds 64 bytes',
      maxBytes: 64,
    };
    assertEquals(observedUploads, [
      { hasContentLength: true, status: 413, body: expected413 },
      { hasContentLength: false, status: 413, body: expected413 },
    ]);
  } finally {
    await limitRunning.stop();
  }

  // 2. Concurrent identical-header two-partition POST non-sharing (handlerEntries === 2) +
  //    both-transport observable abort-lifecycle barrier suite + handler abort-callback ALS detachment.
  const barrierContract = {
    gatedPost: oc
      .meta(routeMeta({ method: 'POST' }))
      .input(z.object({ key: z.string(), hold: z.boolean() }))
      .output(z.object({ key: z.string(), sequence: z.number(), owner: z.string() })),
  };

  const sameHeaderContrib = defineSdkClientContribution<{ partition: string }>()({
    protocol: { family: 'netscript.sdk-client', major: 1 },
    id: 'parity:same-header',
    context: { partition: 'required' },
    headerKeys: ['x-tenant-mode'],
    responseCache: {
      mode: 'partitioned',
      partition: ({ context }) => context.partition,
    },
    prepare: () => ({ headers: { 'x-tenant-mode': 'standard' } }),
  });

  let postEntries = 0;
  let postHold = deferred<void>();
  let abortEntry = deferred<void>();
  let abortObserved = deferred<void>();
  let abortRelease = deferred<void>();
  let abortCallbackAls: string | undefined = 'unset';
  let seqCounter = 0;

  const barrierOs = implement(barrierContract);
  const barrierRpcPath = buildServiceRpcPath({ routerName: 'barrier' });
  const barrierRunning = await createService(
    barrierOs.router({
      gatedPost: barrierOs.gatedPost.handler(async ({ input, signal }) => {
        const seq = ++seqCounter;
        if (input.key === 'concurrent-post') {
          postEntries += 1;
          await postHold.promise;
          return { key: input.key, sequence: seq, owner: 'shared' };
        }
        if (input.hold) {
          if (signal?.aborted) {
            abortCallbackAls = abortAls.getStore();
            abortObserved.resolve();
          } else {
            signal?.addEventListener(
              'abort',
              () => {
                abortCallbackAls = abortAls.getStore();
                abortObserved.resolve();
              },
              { once: true },
            );
          }
          abortEntry.resolve();
          await abortRelease.promise;
        }
        return { key: input.key, sequence: seq, owner: 'barrier' };
      }),
    }),
    { name: 'barrier' },
  )
    .withRPC({ rpcPath: barrierRpcPath })
    .serve({ port: 0, hostname: 'localhost', handleSignals: false });

  try {
    const httpOrigin = `http://localhost:${barrierRunning.addr.port}`;

    for (const mode of ['http', 'in-process'] as const) {
      postEntries = 0;
      postHold = deferred<void>();
      const client = mode === 'http'
        ? createServiceClient({
          contract: barrierContract,
          serviceName: 'barrier',
          propagateTraceContext: false,
          resolveServiceUrl: () => httpOrigin,
          contributions: [sameHeaderContrib] as const,
        })
        : createInProcessServiceClient({
          contract: barrierContract,
          serviceName: 'barrier',
          propagateTraceContext: false,
          app: barrierRunning.app,
          contributions: [sameHeaderContrib] as const,
        });

      const cache = new CacheQuery(new MemoryCacheStore());
      const pA = cache.query(
        ['barrier', 'gatedPost', 'same', '$netscript.sdk-context', 'part-A'],
        {
          queryFn: () =>
            client.gatedPost(
              { key: 'concurrent-post', hold: false },
              { context: { partition: 'part-A' } },
            ),
        },
      );
      const pB = cache.query(
        ['barrier', 'gatedPost', 'same', '$netscript.sdk-context', 'part-B'],
        {
          queryFn: () =>
            client.gatedPost(
              { key: 'concurrent-post', hold: false },
              { context: { partition: 'part-B' } },
            ),
        },
      );
      await new Promise((r) => setTimeout(r, 20));
      postHold.resolve();
      const [rA, rB] = await Promise.all([pA, pB]);
      assertEquals(postEntries, 2);
      assertNotEquals(rA.sequence, rB.sequence);
    }

    for (const mode of ['http', 'in-process'] as const) {
      abortEntry = deferred<void>();
      abortObserved = deferred<void>();
      abortRelease = deferred<void>();
      abortCallbackAls = 'unset';

      let lateBodyCancels = 0;
      const instrumentedApp: InProcessServiceApp = {
        async fetch(req) {
          const res = await barrierRunning.app.fetch(req);
          if (req.signal.aborted && res.body !== null) {
            const rawReader = res.body.getReader();
            const tracked = new ReadableStream<Uint8Array>({
              async pull(c) {
                const chunk = await rawReader.read();
                if (chunk.done) c.close();
                else c.enqueue(chunk.value);
              },
              cancel(reason) {
                lateBodyCancels += 1;
                return rawReader.cancel(reason);
              },
            });
            return new Response(tracked, {
              status: res.status,
              statusText: res.statusText,
              headers: res.headers,
            });
          }
          return res;
        },
      };

      const client = mode === 'http'
        ? createServiceClient({
          contract: barrierContract,
          serviceName: 'barrier',
          propagateTraceContext: false,
          resolveServiceUrl: () => httpOrigin,
        })
        : createInProcessServiceClient({
          contract: barrierContract,
          serviceName: 'barrier',
          propagateTraceContext: false,
          app: instrumentedApp,
        });

      const cache = new CacheQuery(new MemoryCacheStore());
      const abortReason = new Error(`abort-barrier-${mode}`);
      const ctrl = new AbortController();
      const key = ['barrier', 'gatedPost', 'k-1'] as const;

      const abandonedSafe = safe(
        cache.query(key, {
          queryFn: () =>
            client.gatedPost({ key: 'k-1', hold: true }, { context: { signal: ctrl.signal } }),
        }),
      );

      await abortEntry.promise;
      // Abort inside an active caller ALS store to prove mounted handler abort callbacks stay detached.
      abortAls.run('abort-store', () => ctrl.abort(abortReason));
      await abortObserved.promise;
      assertEquals(abortCallbackAls, undefined);

      // Caller promise MUST reject BEFORE releaseBarrier is released.
      const abandonedOutcome = await abandonedSafe;
      assertEquals(abandonedOutcome.isSuccess, false);
      if (!abandonedOutcome.isSuccess) {
        assertEquals((abandonedOutcome.error as Error).message, abortReason.message);
      }
      assertEquals(await cache.getCachedData(key), null);

      // Fresh same-key call MUST succeed BEFORE releaseBarrier is released.
      const freshOut = await cache.query(key, {
        queryFn: () => client.gatedPost({ key: 'k-1', hold: false }),
      });
      assertEquals(freshOut.key, 'k-1');

      // Release abandoned handler and confirm no cache overwrite + 1 late-body cancel.
      abortRelease.resolve();
      await new Promise((r) => setTimeout(r, 25));
      const cachedAfter = await cache.getCachedData<typeof freshOut>(key);
      assertEquals(cachedAfter?.sequence, freshOut.sequence);
      if (mode === 'in-process') {
        assertEquals(lateBodyCancels, 1);
      }
    }
  } finally {
    await barrierRunning.stop();
    resetInProcessRootSnapshotForTest();
  }
});
