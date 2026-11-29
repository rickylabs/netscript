import { AsyncLocalStorage } from 'node:async_hooks';
import { assert, assertEquals, assertRejects, assertThrows } from '@std/assert';
import { context as otelContext, createContextKey, trace } from 'npm:@opentelemetry/api@^1.9.1';
import { AsyncLocalStorageContextManager } from 'npm:@opentelemetry/context-async-hooks@^2.9.0';
import { BasicTracerProvider } from 'npm:@opentelemetry/sdk-trace-base@^2.5.0';
import {
  configure as configureLogger,
  configureLogging,
  getLogger,
  withContext as withLogContext,
} from '../../../../packages/logger/mod.ts';
import {
  captureInProcessRootSnapshot,
  createInProcessTransport,
  InProcessServiceError,
} from '../../src/in-process/mod.ts';
import {
  createInProcessFetch,
  resetInProcessRootSnapshotForTest,
  resolveInProcessOrigin,
} from '../../src/in-process/client-link.ts';

const ACTIVE_STORE_PROBES_SYMBOL = Symbol.for('@netscript/async-context/active-store-probes');

function deferred<T = void>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function registerTempProbe(probe: {
  readonly name: string;
  readonly isActive: () => boolean;
}): () => void {
  let probes = Reflect.get(globalThis, ACTIVE_STORE_PROBES_SYMBOL) as
    | Set<unknown>
    | undefined;
  if (!(probes instanceof Set)) {
    probes = new Set<unknown>();
    Reflect.set(globalThis, ACTIVE_STORE_PROBES_SYMBOL, probes);
  }
  probes.add(probe);
  return () => {
    probes.delete(probe);
  };
}

Deno.test('fetch adapter terminal paths: EOF, pre-abort, sync setup abort, sync throw, null body', async () => {
  resetInProcessRootSnapshotForTest();
  captureInProcessRootSnapshot();

  // 1. Normal EOF unlocks source stream cleanly.
  let eofSrc!: ReadableStream<Uint8Array>;
  const eofFetch = createInProcessFetch(
    {
      fetch() {
        let sent = false;
        eofSrc = new ReadableStream<Uint8Array>({
          pull(c) {
            if (!sent) {
              sent = true;
              c.enqueue(new TextEncoder().encode('hello-eof'));
            } else {
              c.close();
            }
          },
        });
        return new Response(eofSrc);
      },
    },
    'echo',
  );
  const eofCtrl = new AbortController();
  const eofRes = await eofFetch('https://echo.in-process.localhost/eof', {
    signal: eofCtrl.signal,
  });
  assertEquals(await eofRes.text(), 'hello-eof');
  assertEquals(eofSrc.locked, false);

  // 2. Pre-aborted signal rejects immediately before entering app.fetch().
  let handlerEntered = false;
  const preAbortFetch = createInProcessFetch(
    {
      fetch() {
        handlerEntered = true;
        return new Response('should-not-run');
      },
    },
    'echo',
  );
  const preCtrl = new AbortController();
  preCtrl.abort(new Error('already-aborted'));
  await assertRejects(
    () => preAbortFetch('https://echo.in-process.localhost/pre', { signal: preCtrl.signal }),
    Error,
    'already-aborted',
  );
  assertEquals(handlerEntered, false);

  // 3. Synchronous abort inside app.fetch setup rejects caller and cancels returned body once.
  let syncAbortCancels = 0;
  const syncCtrl = new AbortController();
  const syncAbortFetch = createInProcessFetch(
    {
      fetch() {
        syncCtrl.abort(new Error('sync-setup-abort'));
        return new Response(
          new ReadableStream<Uint8Array>({
            cancel() {
              syncAbortCancels += 1;
            },
          }),
        );
      },
    },
    'echo',
  );
  await assertRejects(
    () => syncAbortFetch('https://echo.in-process.localhost/sync', { signal: syncCtrl.signal }),
    Error,
    'sync-setup-abort',
  );
  await new Promise((r) => setTimeout(r, 10));
  assertEquals(syncAbortCancels, 1);

  // 4. Synchronous throw from app.fetch converts to a rejected Promise on both signalled and unsignalled calls.
  const throwingFetch = createInProcessFetch(
    {
      fetch() {
        throw new Error('sync-app-boom');
      },
    },
    'echo',
  );
  await assertRejects(
    () => throwingFetch('https://echo.in-process.localhost/throw-unsignalled'),
    Error,
    'sync-app-boom',
  );
  await assertRejects(
    () =>
      throwingFetch('https://echo.in-process.localhost/throw-signalled', {
        signal: new AbortController().signal,
      }),
    Error,
    'sync-app-boom',
  );

  // 5. Null-body response passes through cleanly on both signalled and unsignalled calls.
  const nullBodyFetch = createInProcessFetch(
    { fetch: () => new Response(null, { status: 204 }) },
    'echo',
  );
  const nb1 = await nullBodyFetch('https://echo.in-process.localhost/null-1');
  assertEquals(nb1.status, 204);
  assertEquals(nb1.body, null);
  const nb2 = await nullBodyFetch('https://echo.in-process.localhost/null-2', {
    signal: new AbortController().signal,
  });
  assertEquals(nb2.status, 204);
  assertEquals(nb2.body, null);
});

Deno.test('fetch adapter unlocks source immediately on abort and consumer cancel even when source cancel() stalls or rejects', async () => {
  resetInProcessRootSnapshotForTest();
  captureInProcessRootSnapshot();

  // 1. Post-headers abort with stalled cancel().
  const stalledGate = deferred<void>();
  let stalledCancels = 0;
  let stalledSrc!: ReadableStream<Uint8Array>;
  const stalledAbortFetch = createInProcessFetch(
    {
      fetch() {
        stalledSrc = new ReadableStream<Uint8Array>({
          pull() {
            return new Promise(() => {});
          },
          cancel() {
            stalledCancels += 1;
            return stalledGate.promise;
          },
        });
        return new Response(stalledSrc);
      },
    },
    'echo',
  );
  const ctrl1 = new AbortController();
  const res1 = await stalledAbortFetch('https://echo.in-process.localhost/stalled-abort', {
    signal: ctrl1.signal,
  });
  const reader1 = res1.body!.getReader();
  const read1 = reader1.read();
  ctrl1.abort(new Error('stalled-abort-reason'));
  await assertRejects(() => read1, Error, 'stalled-abort-reason');
  // Must unlock BEFORE stalledGate resolves.
  assertEquals(stalledSrc.locked, false);
  assertEquals(stalledCancels, 1);
  stalledGate.resolve();
  await new Promise((r) => setTimeout(r, 10));

  // 2. Post-headers abort with rejecting cancel().
  let rejectCancels = 0;
  let rejectSrc!: ReadableStream<Uint8Array>;
  const rejectAbortFetch = createInProcessFetch(
    {
      fetch() {
        rejectSrc = new ReadableStream<Uint8Array>({
          pull() {
            return new Promise(() => {});
          },
          cancel() {
            rejectCancels += 1;
            return Promise.reject(new Error('cancel-explosion'));
          },
        });
        return new Response(rejectSrc);
      },
    },
    'echo',
  );
  const ctrl2 = new AbortController();
  const res2 = await rejectAbortFetch('https://echo.in-process.localhost/reject-abort', {
    signal: ctrl2.signal,
  });
  const reader2 = res2.body!.getReader();
  const read2 = reader2.read();
  ctrl2.abort(new Error('reject-abort-reason'));
  await assertRejects(() => read2, Error, 'reject-abort-reason');
  assertEquals(rejectSrc.locked, false);
  assertEquals(rejectCancels, 1);
  await new Promise((r) => setTimeout(r, 10));

  // 3. Consumer cancel with stalled and rejecting cancel().
  for (const mode of ['stalled', 'rejecting'] as const) {
    const gate = deferred<void>();
    let cancelCalls = 0;
    let src!: ReadableStream<Uint8Array>;
    const consumerFetch = createInProcessFetch(
      {
        fetch() {
          src = new ReadableStream<Uint8Array>({
            pull(c) {
              c.enqueue(new Uint8Array([1, 2, 3]));
            },
            cancel() {
              cancelCalls += 1;
              return mode === 'stalled' ? gate.promise : Promise.reject(new Error('consumer-err'));
            },
          });
          return new Response(src);
        },
      },
      'echo',
    );
    const ctrl = new AbortController();
    const res = await consumerFetch(`https://echo.in-process.localhost/consumer-${mode}`, {
      signal: ctrl.signal,
    });
    const reader = res.body!.getReader();
    const cancelPromise = reader.cancel('consumer-done');
    assertEquals(src.locked, false);
    assertEquals(cancelCalls, 1);
    if (mode === 'stalled') gate.resolve();
    await cancelPromise;
  }

  // 4. Source pull() error propagates and unlocks underlying stream.
  let errSrc!: ReadableStream<Uint8Array>;
  const sourceErrFetch = createInProcessFetch(
    {
      fetch() {
        errSrc = new ReadableStream<Uint8Array>({
          pull(c) {
            c.error(new Error('source-read-boom'));
          },
        });
        return new Response(errSrc);
      },
    },
    'echo',
  );
  const errRes = await sourceErrFetch('https://echo.in-process.localhost/src-err', {
    signal: new AbortController().signal,
  });
  await assertRejects(() => errRes.text(), Error, 'source-read-boom');
  assertEquals(errSrc.locked, false);

  // 5. Locked and disturbed bodies fail closed with IN_PROCESS_BODY_UNUSABLE (0 foreign cancels).
  let foreignCancelCalls = 0;
  let heldReader: ReadableStreamDefaultReader<Uint8Array> | undefined;
  const lockedFetch = createInProcessFetch(
    {
      fetch() {
        const body = new ReadableStream<Uint8Array>({
          pull() {},
          cancel() {
            foreignCancelCalls += 1;
          },
        });
        const res = new Response(body);
        heldReader = res.body!.getReader();
        return res;
      },
    },
    'echo',
  );
  for (const withSignal of [false, true]) {
    const init = withSignal ? { signal: new AbortController().signal } : undefined;
    const err = await assertRejects(
      () => lockedFetch('https://echo.in-process.localhost/locked', init),
      InProcessServiceError,
    );
    assertEquals(err.code, 'IN_PROCESS_BODY_UNUSABLE');
    assertEquals(err.serviceName, 'echo');
    heldReader?.releaseLock();
    heldReader = undefined;
  }
  assertEquals(foreignCancelCalls, 0);

  const disturbedFetch = createInProcessFetch(
    {
      async fetch() {
        const res = new Response('already-read');
        await res.text();
        return res;
      },
    },
    'echo',
  );
  for (const withSignal of [false, true]) {
    const init = withSignal ? { signal: new AbortController().signal } : undefined;
    const err = await assertRejects(
      () => disturbedFetch('https://echo.in-process.localhost/disturbed', init),
      InProcessServiceError,
    );
    assertEquals(err.code, 'IN_PROCESS_BODY_UNUSABLE');
  }

  // 6. Late app.fetch rejection after abort is absorbed with zero unhandled rejections.
  const lateGate = deferred<Response>();
  const lateRejectFetch = createInProcessFetch(
    { fetch: () => lateGate.promise },
    'echo',
  );
  const lateCtrl = new AbortController();
  const pending = lateRejectFetch('https://echo.in-process.localhost/late-reject', {
    signal: lateCtrl.signal,
  });
  lateCtrl.abort(new Error('caller-gave-up'));
  await assertRejects(() => pending, Error, 'caller-gave-up');
  lateGate.reject(new Error('late-handler-crash'));
  await new Promise((r) => setTimeout(r, 15));
});

Deno.test('fetch adapter refuses 301/302/303/307/308 redirects unconditionally across v1 Request and v2 (urlString, init) without global fetch', async () => {
  resetInProcessRootSnapshotForTest();
  captureInProcessRootSnapshot();

  const originalFetch = globalThis.fetch;
  let outboundFetchCalls = 0;
  globalThis.fetch = ((...args: Parameters<typeof fetch>) => {
    outboundFetchCalls += 1;
    return originalFetch(...args);
  }) as typeof fetch;

  try {
    for (const status of [301, 302, 303, 307, 308]) {
      let bodyCancels = 0;
      const redirectFetch = createInProcessFetch(
        {
          fetch() {
            return new Response(
              new ReadableStream<Uint8Array>({
                cancel() {
                  bodyCancels += 1;
                  return Promise.reject(new Error('redirect-cancel-boom'));
                },
              }),
              {
                status,
                headers: {
                  location: 'https://evil.example.test/steal?token=super-secret-query-value',
                },
              },
            );
          },
        },
        'orders',
      );

      // v1 Request input
      const v1Err = await assertRejects(
        () =>
          redirectFetch(new Request('https://orders.in-process.localhost/api/rpc/v1/orders/get')),
        InProcessServiceError,
      );
      assertEquals(v1Err.code, 'IN_PROCESS_REDIRECT_UNSUPPORTED');
      assertEquals(v1Err.serviceName, 'orders');
      assert(!v1Err.message.includes('super-secret-query-value'));

      // v2 (urlString, init) omitting redirect:'manual'
      const v2Err = await assertRejects(
        () =>
          redirectFetch('https://orders.in-process.localhost/api/rpc/v1/orders/get', {
            method: 'POST',
            headers: { authorization: 'Bearer v2-tok' },
          }),
        InProcessServiceError,
      );
      assertEquals(v2Err.code, 'IN_PROCESS_REDIRECT_UNSUPPORTED');
      assert(!v2Err.message.includes('super-secret-query-value'));
      assertEquals(bodyCancels, 2);
    }

    assertEquals(outboundFetchCalls, 0);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

Deno.test('fetch adapter detaches OTel spans, @netscript/logger context, and post-load user ALS across fetch, pull, abort cancel, consumer cancel, and late-body cancel', async () => {
  resetInProcessRootSnapshotForTest();

  const ctxMgr = new AsyncLocalStorageContextManager().enable();
  otelContext.setGlobalContextManager(ctxMgr);
  const provider = new BasicTracerProvider();
  trace.setGlobalTracerProvider(provider);
  const tracer = trace.getTracer('in-process-adapter-boundary');

  const calleeLogRecords: Array<Record<string, unknown>> = [];
  const callerCtrlLogRecords: Array<Record<string, unknown>> = [];
  await configureLogger({
    reset: true,
    contextLocalStorage: new AsyncLocalStorage(),
    sinks: {
      callee: (record) => {
        calleeLogRecords.push({ ...record.properties });
      },
      callerCtrl: (record) => {
        callerCtrlLogRecords.push({ ...record.properties });
      },
    },
    loggers: [
      { category: ['logtape', 'meta'], sinks: [], lowestLevel: 'fatal' },
      { category: ['sdk-test', 'callee'], sinks: ['callee'], lowestLevel: 'info' },
      { category: ['sdk-test', 'caller-ctrl'], sinks: ['callerCtrl'], lowestLevel: 'info' },
    ],
  });

  // Capture at clean composition root before constructing post-load user ALS.
  captureInProcessRootSnapshot();
  const postLoadAls = new AsyncLocalStorage<string>();
  const calleeLogger = getLogger(['sdk-test', 'callee']);
  const callerCtrlLogger = getLogger(['sdk-test', 'caller-ctrl']);

  try {
    for (const propagate of [false, true]) {
      calleeLogRecords.length = 0;
      callerCtrlLogRecords.length = 0;
      const lateGate = deferred<void>();
      let fetchSpan: unknown = 'unset';
      let pullSpan: unknown = 'unset';
      let abortCancelSpan: unknown = 'unset';
      let consumerCancelSpan: unknown = 'unset';
      let lateCancelSpan: unknown = 'unset';
      let fetchAls: string | undefined = 'unset';
      let pullAls: string | undefined = 'unset';
      let abortCancelAls: string | undefined = 'unset';
      let consumerCancelAls: string | undefined = 'unset';
      let lateCancelAls: string | undefined = 'unset';

      const inProcFetch = createInProcessFetch(
        {
          fetch(req) {
            fetchSpan = trace.getSpan(otelContext.active());
            fetchAls = postLoadAls.getStore();
            calleeLogger.info('callee-fetch');
            const kind = new URL(req.url).searchParams.get('kind');
            if (kind === 'late') {
              return lateGate.promise.then(() =>
                new Response(
                  new ReadableStream<Uint8Array>({
                    cancel() {
                      lateCancelSpan = trace.getSpan(otelContext.active());
                      lateCancelAls = postLoadAls.getStore();
                      calleeLogger.info('callee-late-cancel');
                    },
                  }),
                )
              );
            }
            let sent = false;
            return new Response(
              new ReadableStream<Uint8Array>({
                pull(c) {
                  pullSpan = trace.getSpan(otelContext.active());
                  pullAls = postLoadAls.getStore();
                  calleeLogger.info('callee-pull');
                  if (!sent) {
                    sent = true;
                    c.enqueue(new Uint8Array([9]));
                    return;
                  }
                  return new Promise(() => {});
                },
                cancel() {
                  const span = trace.getSpan(otelContext.active());
                  const alsVal = postLoadAls.getStore();
                  if (kind === 'abort') {
                    abortCancelSpan = span;
                    abortCancelAls = alsVal;
                    calleeLogger.info('callee-abort-cancel');
                  } else {
                    consumerCancelSpan = span;
                    consumerCancelAls = alsVal;
                    calleeLogger.info('callee-consumer-cancel');
                  }
                },
              }),
            );
          },
        },
        'orders',
      );

      await tracer.startActiveSpan('caller.outer', async (span) => {
        try {
          await withLogContext({ callerRequestId: 'req-1', callerTenant: 'tenant-A' }, async () => {
            await postLoadAls.run('caller-tx-scope', async () => {
              // Positive controls: caller span, log context, and user ALS are all active.
              assert(trace.getSpan(otelContext.active()) !== undefined);
              callerCtrlLogger.info('caller-active');
              assertEquals(postLoadAls.getStore(), 'caller-tx-scope');

              const origin = resolveInProcessOrigin('orders').origin;
              const headers = propagate
                ? {
                  traceparent: `00-${span.spanContext().traceId}-${span.spanContext().spanId}-01`,
                }
                : undefined;

              // (i) Post-headers abort.
              const ctrl = new AbortController();
              const res1 = await inProcFetch(`${origin}/s?kind=abort`, {
                headers,
                signal: ctrl.signal,
              });
              const r1 = res1.body!.getReader();
              await r1.read();
              const pendingRead = r1.read();
              ctrl.abort(new Error('stop-stream'));
              await assertRejects(() => pendingRead, Error, 'stop-stream');

              // (ii) Unsignalled stream + consumer cancel.
              const res2 = await inProcFetch(`${origin}/s?kind=consumer`, { headers });
              const r2 = res2.body!.getReader();
              await r2.read();
              await r2.cancel('done');

              // (iii) Late-body cancel after caller rejection.
              const lateCtrl = new AbortController();
              const lateReq = inProcFetch(`${origin}/s?kind=late`, {
                headers,
                signal: lateCtrl.signal,
              });
              lateCtrl.abort(new Error('stop-late'));
              await assertRejects(() => lateReq, Error, 'stop-late');
              lateGate.resolve();
              await new Promise((r) => setTimeout(r, 15));
            });
          });
        } finally {
          span.end();
        }
      });

      assertEquals(callerCtrlLogRecords, [{ callerRequestId: 'req-1', callerTenant: 'tenant-A' }]);
      assertEquals(fetchSpan, undefined);
      assertEquals(pullSpan, undefined);
      assertEquals(abortCancelSpan, undefined);
      assertEquals(consumerCancelSpan, undefined);
      assertEquals(lateCancelSpan, undefined);
      assertEquals(fetchAls, undefined);
      assertEquals(pullAls, undefined);
      assertEquals(abortCancelAls, undefined);
      assertEquals(consumerCancelAls, undefined);
      assertEquals(lateCancelAls, undefined);
      assert(calleeLogRecords.length >= 6);
      for (const rec of calleeLogRecords) {
        assertEquals(rec, {});
      }
    }
  } finally {
    await provider.shutdown();
    ctxMgr.disable();
    otelContext.disable();
    trace.disable();
    resetInProcessRootSnapshotForTest();
  }
});

Deno.test('composition-root capture prevents lazy-import cross-request leakage and fails closed inside active OTel, logger, or registered ALS scopes', async () => {
  resetInProcessRootSnapshotForTest();

  const ctxMgr = new AsyncLocalStorageContextManager().enable();
  otelContext.setGlobalContextManager(ctxMgr);
  const provider = new BasicTracerProvider();
  trace.setGlobalTracerProvider(provider);
  const tracer = trace.getTracer('fail-closed-root-guard');

  const logRecords: Array<Record<string, unknown>> = [];
  await configureLogger({
    reset: true,
    contextLocalStorage: new AsyncLocalStorage(),
    sinks: {
      mem: (record) => {
        logRecords.push({ ...record.properties });
      },
    },
    loggers: [
      { category: ['logtape', 'meta'], sinks: [], lowestLevel: 'fatal' },
      { category: ['sdk-test', 'lazy'], sinks: ['mem'], lowestLevel: 'info' },
    ],
  });
  const logger = getLogger(['sdk-test', 'lazy']);

  const authStorage = new AsyncLocalStorage<{ subject: string }>();
  const unregisterAuth = registerTempProbe({
    name: 'auth.requestContext',
    isActive: () => authStorage.getStore() !== undefined,
  });

  try {
    // 1. Fail-closed inside active OTel span.
    tracer.startActiveSpan('active-http-request', (span) => {
      try {
        const err1 = assertThrows(() => captureInProcessRootSnapshot(), InProcessServiceError);
        assertEquals(err1.code, 'IN_PROCESS_ROOT_CONTEXT_ACTIVE');
        assert(err1.message.includes('otel.activeSpan'), err1.message);

        const err2 = assertThrows(
          () => createInProcessTransport({ app: { fetch: () => new Response('ok') } }),
          InProcessServiceError,
        );
        assertEquals(err2.code, 'IN_PROCESS_ROOT_CONTEXT_ACTIVE');
      } finally {
        span.end();
      }
    });

    // 2. Fail-closed inside non-span OTel context value.
    const baggageKey = createContextKey('test.baggage');
    otelContext.with(otelContext.active().setValue(baggageKey, 'tenant-x'), () => {
      const err = assertThrows(() => captureInProcessRootSnapshot(), InProcessServiceError);
      assertEquals(err.code, 'IN_PROCESS_ROOT_CONTEXT_ACTIVE');
      assert(err.message.includes('otel.activeContext'), err.message);
    });

    // 3. Fail-closed inside active @netscript/logger ALS context (configured via configureLogging).
    await configureLogging({ level: 'fatal' });
    withLogContext({ requestId: 'active-log-req' }, () => {
      const err = assertThrows(() => captureInProcessRootSnapshot(), InProcessServiceError);
      assertEquals(err.code, 'IN_PROCESS_ROOT_CONTEXT_ACTIVE');
      assert(err.message.includes('@netscript/logger'), err.message);
    });
    // Restore memory-sink logger for the lazy-import capture check below.
    await configureLogger({
      reset: true,
      contextLocalStorage: new AsyncLocalStorage(),
      sinks: {
        mem: (record) => {
          logRecords.push({ ...record.properties });
        },
      },
      loggers: [
        { category: ['logtape', 'meta'], sinks: [], lowestLevel: 'fatal' },
        { category: ['sdk-test', 'lazy'], sinks: ['mem'], lowestLevel: 'info' },
      ],
    });

    // 4. Fail-closed inside custom registered probe (and throwing probe fails closed too).
    authStorage.run({ subject: 'alice' }, () => {
      const err = assertThrows(() => captureInProcessRootSnapshot(), InProcessServiceError);
      assertEquals(err.code, 'IN_PROCESS_ROOT_CONTEXT_ACTIVE');
      assert(err.message.includes('auth.requestContext'), err.message);
    });
    const unregisterThrowing = registerTempProbe({
      name: 'faulty.probe',
      isActive: () => {
        throw new Error('probe-boom');
      },
    });
    try {
      const err = assertThrows(() => captureInProcessRootSnapshot(), InProcessServiceError);
      assertEquals(err.code, 'IN_PROCESS_ROOT_CONTEXT_ACTIVE');
      assert(err.message.includes('faulty.probe'), err.message);
    } finally {
      unregisterThrowing();
    }

    // 5. Explicit rootSnapshot override succeeds without mutating global root slot.
    const customSnapshot = AsyncLocalStorage.snapshot();
    await authStorage.run({ subject: 'override-user' }, () => {
      const t = createInProcessTransport({
        app: { fetch: () => new Response('ok') },
        rootSnapshot: customSnapshot,
      });
      assertEquals(t, { kind: 'in-process', mode: 'direct' });
    });

    // 6. Clean root capture succeeds and prevents leakage even across lazy dynamic import inside Request 1.
    captureInProcessRootSnapshot();
    const userAls = new AsyncLocalStorage<string>();
    const observed: Array<{
      call: string;
      userStore: string | undefined;
      otelSpan: unknown;
    }> = [];

    let lazyFetch!: typeof globalThis.fetch;
    await tracer.startActiveSpan('req-1', async (span) => {
      try {
        await withLogContext({ tenant: 'tenant-A', requestId: 'req-1' }, async () => {
          await userAls.run('tenant-A-session', async () => {
            const lazyMod = await import(
              '../../src/in-process/client-link.ts?case=lazy-after-root'
            );
            lazyFetch = lazyMod.createInProcessFetch(
              {
                fetch(req) {
                  observed.push({
                    call: new URL(req.url).pathname,
                    userStore: userAls.getStore(),
                    otelSpan: trace.getSpan(otelContext.active()),
                  });
                  logger.info('callee-handled');
                  return new Response('ok');
                },
              },
              'orders',
            );
            const r1 = await lazyFetch('https://orders.in-process.localhost/req-1');
            await r1.text();
          });
        });
      } finally {
        span.end();
      }
    });

    await tracer.startActiveSpan('req-2', async (span) => {
      try {
        await withLogContext({ tenant: 'tenant-B', requestId: 'req-2' }, async () => {
          await userAls.run('tenant-B-session', async () => {
            const r2 = await lazyFetch('https://orders.in-process.localhost/req-2');
            await r2.text();
          });
        });
      } finally {
        span.end();
      }
    });

    const r3 = await lazyFetch('https://orders.in-process.localhost/req-3');
    await r3.text();

    assertEquals(observed, [
      { call: '/req-1', userStore: undefined, otelSpan: undefined },
      { call: '/req-2', userStore: undefined, otelSpan: undefined },
      { call: '/req-3', userStore: undefined, otelSpan: undefined },
    ]);
    assertEquals(logRecords, [{}, {}, {}]);
  } finally {
    unregisterAuth();
    await provider.shutdown();
    ctxMgr.disable();
    otelContext.disable();
    trace.disable();
    resetInProcessRootSnapshotForTest();
  }
});
