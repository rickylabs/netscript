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
import { createInProcessFetch } from '../../src/in-process/fetch-adapter.ts';
import {
  resetInProcessRootSnapshotForTest,
  resolveInProcessOrigin,
} from '../../src/in-process/root-snapshot.ts';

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

Deno.test('fetch adapter detaches OTel, @netscript/logger, and post-load user ALS across fetch, handler abort callbacks, pull, abort cancel, consumer cancel, and late-body cancel', async () => {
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
      let handlerAbortSpan: unknown = 'unset';
      let pullSpan: unknown = 'unset';
      let abortCancelSpan: unknown = 'unset';
      let consumerCancelSpan: unknown = 'unset';
      let lateCancelSpan: unknown = 'unset';
      let fetchAls: string | undefined = 'unset';
      let handlerAbortAls: string | undefined = 'unset';
      let pullAls: string | undefined = 'unset';
      let abortCancelAls: string | undefined = 'unset';
      let consumerCancelAls: string | undefined = 'unset';
      let lateCancelAls: string | undefined = 'unset';
      let handlerAbortReason: unknown = 'unset';

      const inProcFetch = createInProcessFetch(
        {
          fetch(req) {
            fetchSpan = trace.getSpan(otelContext.active());
            fetchAls = postLoadAls.getStore();
            calleeLogger.info('callee-fetch');
            const kind = new URL(req.url).searchParams.get('kind');
            if (kind === 'abort') {
              req.signal.addEventListener('abort', () => {
                handlerAbortSpan = trace.getSpan(otelContext.active());
                handlerAbortAls = postLoadAls.getStore();
                handlerAbortReason = req.signal.reason;
                calleeLogger.info('callee-handler-abort');
              }, { once: true });
            }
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

      const expectedReason = new Error('stop-stream');
      await tracer.startActiveSpan('caller.outer', async (span) => {
        try {
          await withLogContext({ callerRequestId: 'req-1', callerTenant: 'tenant-A' }, async () => {
            await postLoadAls.run('caller-tx-scope', async () => {
              assert(trace.getSpan(otelContext.active()) !== undefined);
              callerCtrlLogger.info('caller-active');
              assertEquals(postLoadAls.getStore(), 'caller-tx-scope');

              const origin = resolveInProcessOrigin('orders').origin;
              const headers = propagate
                ? {
                  traceparent: `00-${span.spanContext().traceId}-${span.spanContext().spanId}-01`,
                }
                : undefined;

              // (i) Post-headers abort (including handler request.signal 'abort' callback detachment).
              const ctrl = new AbortController();
              const res1 = await inProcFetch(`${origin}/s?kind=abort`, {
                headers,
                signal: ctrl.signal,
              });
              const r1 = res1.body!.getReader();
              await r1.read();
              const pendingRead = r1.read();
              postLoadAls.run('abort-store', () => ctrl.abort(expectedReason));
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
      assertEquals(handlerAbortReason, expectedReason);
      assertEquals(fetchSpan, undefined);
      assertEquals(handlerAbortSpan, undefined);
      assertEquals(pullSpan, undefined);
      assertEquals(abortCancelSpan, undefined);
      assertEquals(consumerCancelSpan, undefined);
      assertEquals(lateCancelSpan, undefined);
      assertEquals(fetchAls, undefined);
      assertEquals(handlerAbortAls, undefined);
      assertEquals(pullAls, undefined);
      assertEquals(abortCancelAls, undefined);
      assertEquals(consumerCancelAls, undefined);
      assertEquals(lateCancelAls, undefined);
      assert(calleeLogRecords.length >= 7);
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

    // 6. Clean root capture prevents leakage even across lazy dynamic import inside Request 1.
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
              '../../src/in-process/fetch-adapter.ts?case=lazy-after-root'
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
