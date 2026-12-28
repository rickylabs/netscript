import { AsyncLocalStorage } from 'node:async_hooks';
import { assert, assertEquals, assertExists, assertRejects, assertThrows } from '@std/assert';
import { getRootContext, withContext } from '@netscript/telemetry/context';
import { context as otelContext, ROOT_CONTEXT, trace } from 'npm:@opentelemetry/api@^1.10.0';
import { AsyncLocalStorageContextManager } from 'npm:@opentelemetry/context-async-hooks@^3.2.0';
import {
  createRouterClient,
  eventIterator,
  getEventMeta,
  implement,
  ORPCError,
  withEventMeta,
} from '@orpc/server';
import { z } from 'zod';
import { accessMeta, baseContract, routeMeta } from '@netscript/contracts';
import {
  type ActiveAsyncStoreProbe,
  AsyncContextRootCaptureError,
  type AuthenticatorPort,
  createContractAuthorizer,
  createService,
  type Principal,
} from '../mod.ts';
import { createStaticCredentialAuthenticator } from '../src/auth/mod.ts';
import { hasVerifiedPrincipalBrand } from '../src/runtime/verified-principal.ts';
import {
  ACTIVE_ASYNC_STORE_PROBES_SYMBOL,
  captureCleanAsyncRootOrThrow,
  wrapDetachedAsyncIterator,
} from '../src/runtime/async-context-isolation.ts';
import { getStartedServiceInternals } from '../src/runtime/started-service.ts';

Deno.test('Stage 1b lifecycle: captureCleanAsyncRootOrThrow rejects active ALS probes, active spans, and non-span OTel context', async () => {
  const localAls = new AsyncLocalStorage<string>();
  const probe: ActiveAsyncStoreProbe = {
    name: 'test.stage1b.als',
    isActive: () => localAls.getStore() !== undefined,
  };
  const existing: unknown = Reflect.get(globalThis, ACTIVE_ASYNC_STORE_PROBES_SYMBOL);
  const registry = existing instanceof Set
    ? (existing as Set<ActiveAsyncStoreProbe>)
    : new Set<ActiveAsyncStoreProbe>();
  if (!(existing instanceof Set)) {
    Reflect.set(globalThis, ACTIVE_ASYNC_STORE_PROBES_SYMBOL, registry);
  }
  registry.add(probe);
  otelContext.disable();
  const otelManager = new AsyncLocalStorageContextManager().enable();
  otelContext.setGlobalContextManager(otelManager);

  try {
    const runner = captureCleanAsyncRootOrThrow();
    assertEquals(runner.runDetached(() => localAls.getStore()), undefined);

    localAls.run('tenant-poison', () => {
      const err = assertThrows(() => captureCleanAsyncRootOrThrow(), AsyncContextRootCaptureError);
      assertEquals(err.code, 'ASYNC_CONTEXT_ROOT_CAPTURE_FAILED');
      assert(err.activeSources.includes('test.stage1b.als'));
    });

    const nonSpanCtx = getRootContext().setValue(Symbol('non-span'), 'ambient-baggage');
    withContext(nonSpanCtx, () => {
      const err = assertThrows(() => captureCleanAsyncRootOrThrow(), AsyncContextRootCaptureError);
      assert(err.activeSources.includes('@opentelemetry/api.activeContext'));
    });

    const spanCtx = trace.setSpanContext(ROOT_CONTEXT, {
      traceId: '11111111111111111111111111111111',
      spanId: '2222222222222222',
      traceFlags: 1,
    });
    withContext(spanCtx, () => {
      const err = assertThrows(() => captureCleanAsyncRootOrThrow(), AsyncContextRootCaptureError);
      assert(err.activeSources.includes('@opentelemetry/api.activeSpan'));
    });

    await localAls.run('tenant-in-start', async () => {
      const builder = createService({}, { name: 'poisoned-start' }).withRPC();
      await assertRejects(() => builder.start(), AsyncContextRootCaptureError);
    });
  } finally {
    otelContext.disable();
    otelManager.disable();
    registry.delete(probe);
  }
});

Deno.test('Stage 1b lifecycle: start() drains in-flight work, rolls back startup failures, and deduplicates reentrant stop()', async () => {
  // 1. Failed startup hook rolls back registered onShutdown hooks and disconnects databases.
  const rollbackEvents: string[] = [];
  const rollbackDb = {
    checkHealth: () => Promise.resolve({ target: 'primary', healthy: true, durationMs: 1 }),
    close: () => {
      rollbackEvents.push('db-disconnected');
      return Promise.resolve();
    },
  };
  const failingBuilder = createService({}, { name: 'startup-rollback' })
    .withDatabase(rollbackDb)
    .onStartup(() => {
      rollbackEvents.push('startup-1');
      return Promise.resolve();
    })
    .onStartup(() => {
      rollbackEvents.push('startup-2-throws');
      return Promise.reject(new Error('boom-startup'));
    })
    .onShutdown(({ reason }) => {
      rollbackEvents.push(`shutdown-1:${reason}`);
    })
    .onShutdown(({ reason }) => {
      rollbackEvents.push(`shutdown-2:${reason}`);
    })
    .withRPC();

  await assertRejects(() => failingBuilder.start(), Error, 'boom-startup');
  assertEquals(rollbackEvents, [
    'startup-1',
    'startup-2-throws',
    'shutdown-2:startup-failure',
    'shutdown-1:startup-failure',
    'db-disconnected',
  ]);

  // 2. Normal start -> drain -> reverse onShutdown -> DB disconnect + reentrant abort-listener stop().
  const events: string[] = [];
  const gate = Promise.withResolvers<void>();
  const entered = Promise.withResolvers<void>();
  const contract = {
    slow: baseContract
      .meta(routeMeta({ method: 'POST', path: '/slow' }))
      .meta(accessMeta({ authentication: 'none' }))
      .output(z.object({ done: z.boolean() })),
  };
  const impl = implement(contract);
  const router = impl.router({
    slow: impl.slow.handler(async () => {
      entered.resolve();
      await gate.promise;
      events.push('handler-finished');
      return { done: true };
    }),
  });
  let dbDisconnects = 0;
  const fakeDb = {
    checkHealth: () => Promise.resolve({ target: 'primary', healthy: true, durationMs: 1 }),
    close: () => {
      dbDisconnects += 1;
      events.push('db-disconnected');
      return Promise.resolve();
    },
  };

  const builder = createService(router, { name: 'lifecycle-service' })
    .withDatabase(fakeDb)
    .onStartup(() => {
      events.push('startup-1');
      return Promise.resolve();
    })
    .onShutdown(() => {
      events.push('shutdown-1');
    })
    .onShutdown(() => {
      events.push('shutdown-2');
    })
    .withRPC();

  const started = await builder.start({ drainTimeoutMs: 5_000 });
  assertEquals(started.name, 'lifecycle-service');
  await assertRejects(() => builder.start(), Error, 'already called');

  // Reentrant stop() invoked synchronously from shutdownSignal abort listener shares exact promise!
  const internals = getStartedServiceInternals(started);
  assertExists(internals);
  let reentrantStopPromise: Promise<void> | undefined;
  internals.tracker.shutdownSignal.addEventListener('abort', () => {
    reentrantStopPromise = started.stop();
  }, { once: true });

  const inFlightPromise = started.app.request('/api/rpc/slow', {
    method: 'POST',
    headers: { 'X-NetScript-RPC-Protocol': 'orpc-v2', 'content-type': 'application/json' },
    body: JSON.stringify({ json: {} }),
  });
  await entered.promise;

  const stopPromise1 = started.stop();
  const stopPromise2 = started.stop();
  assert(reentrantStopPromise === stopPromise1, 'reentrant stop() must share exact promise');
  assert(stopPromise2 === stopPromise1);

  const rejected = await started.app.request('/api/rpc/slow', {
    method: 'POST',
    headers: { 'X-NetScript-RPC-Protocol': 'orpc-v2', 'content-type': 'application/json' },
    body: JSON.stringify({ json: {} }),
  });
  assertEquals(rejected.status, 503);

  gate.resolve();
  assertEquals((await inFlightPromise).status, 200);
  await Promise.all([stopPromise1, stopPromise2, reentrantStopPromise]);
  assertEquals(dbDisconnects, 1);
  assertEquals(events, [
    'startup-1',
    'handler-finished',
    'shutdown-2',
    'shutdown-1',
    'db-disconnected',
  ]);

  const builtFirst = createService({}, { name: 'built-first' }).withRPC();
  builtFirst.build();
  await assertRejects(() => builtFirst.start(), Error, 'must be called before build()');
});

Deno.test('Stage 1b lifecycle: drain deadline aborts handler signal, runs shutdown hooks, blocks late authn & timed-out streams', async () => {
  // 1. Timed-out stream sees aborted handler signal, both shutdown hooks still run,
  //    and subsequent pulls throw 503 instead of yielding after DB disposal.
  const hookEvents: string[] = [];
  let observedSignal: AbortSignal | undefined;
  let dbDisconnected = false;
  const streamContract = {
    hung: baseContract
      .meta(routeMeta({ method: 'GET', path: '/hung' }))
      .meta(accessMeta({ authentication: 'none' }))
      .output(eventIterator(z.object({ seq: z.number().int() }))),
  };
  const impl = implement(streamContract);
  const router = impl.router({
    hung: impl.hung.handler(async function* ({ signal }) {
      observedSignal = signal;
      yield { seq: 1 };
      await new Promise<void>((resolve) => {
        if (signal?.aborted) {
          resolve();
          return;
        }
        signal?.addEventListener('abort', () => resolve(), { once: true });
      });
      if (!dbDisconnected) {
        yield { seq: 2 };
      }
    }),
  });
  const fakeDb = {
    checkHealth: () => Promise.resolve({ target: 'primary', healthy: true, durationMs: 1 }),
    close: () => {
      dbDisconnected = true;
      hookEvents.push('db-disconnected');
      return Promise.resolve();
    },
  };
  const externalAbort = new AbortController();
  const started = await createService(router, { name: 'drain-deadline' })
    .withDatabase(fakeDb)
    .onShutdown(() => {
      hookEvents.push('shutdown-1');
    })
    .onShutdown(() => {
      hookEvents.push('shutdown-2');
    })
    .withRPC()
    .start({ drainTimeoutMs: 20, signal: externalAbort.signal });

  const internals = getStartedServiceInternals(started);
  assertExists(internals);
  const client = createRouterClient(internals.wrappedRouter as typeof router, { context: {} });
  const iter = await client.hung();
  const first = await iter.next();
  assertEquals(first.done, false);
  assertExists(observedSignal);
  assertEquals(observedSignal.aborted, false);

  externalAbort.abort('operator');
  await started.stop();

  assertEquals(observedSignal.aborted, true, 'handler signal must abort on stop()');
  assertEquals(hookEvents, ['shutdown-2', 'shutdown-1', 'db-disconnected']);
  await assertRejects(() => iter.next(), ORPCError, 'Service closed before stream completed');

  // 2. Already-admitted HTTP request whose async authn wakes up AFTER closing/DB disposal returns 503.
  const authEntered = Promise.withResolvers<void>();
  const authRelease = Promise.withResolvers<void>();
  let handlerCalledAfterClose = false;
  const staticAuth = createStaticCredentialAuthenticator({
    scheme: 'bearer',
    credentials: { 'tok-1': { subject: 'user:alice', scopes: ['read'], roles: [] } },
  });
  const slowAuth: AuthenticatorPort = {
    async authenticate(request) {
      authEntered.resolve();
      await authRelease.promise;
      return await staticAuth.authenticate(request);
    },
  };
  const protectedContract = {
    op: baseContract
      .meta(routeMeta({ method: 'POST', path: '/op' }))
      .meta(accessMeta({ authentication: 'required', authorization: { scopes: ['read'] } }))
      .output(z.object({ ok: z.boolean() })),
  };
  const pImpl = implement(protectedContract);
  const pRouter = pImpl.router({
    op: pImpl.op.handler(() => {
      handlerCalledAfterClose = true;
      return { ok: true };
    }),
  });
  const startedLate = await createService(pRouter, { name: 'late-authn' })
    .withAuthn({ authenticator: slowAuth })
    .withAuthz({ authorizer: createContractAuthorizer(protectedContract) })
    .withRPC()
    .start({ drainTimeoutMs: 20 });

  const lateResPromise = startedLate.app.request('/api/rpc/op', {
    method: 'POST',
    headers: {
      'X-NetScript-RPC-Protocol': 'orpc-v2',
      'content-type': 'application/json',
      authorization: 'Bearer tok-1',
    },
    body: JSON.stringify({ json: {} }),
  });
  await authEntered.promise;
  const stopLate = startedLate.stop();
  await stopLate;
  authRelease.resolve();
  const lateRes = await lateResPromise;
  assertEquals(lateRes.status, 503);
  assertEquals(handlerCalledAfterClose, false);
});

Deno.test('Stage 1b lifecycle: streaming isolates ALS, keeps return() done:false & in-process principal scope until settlement', async () => {
  const consumerAls = new AsyncLocalStorage<string>();
  const staticAuth = createStaticCredentialAuthenticator({
    scheme: 'bearer',
    credentials: { 'alice-token': { subject: 'user:alice', scopes: ['orders:read'], roles: [] } },
  });
  const contract = {
    streamEvents: baseContract
      .meta(routeMeta({ method: 'GET', path: '/stream' }))
      .meta(accessMeta({ authentication: 'required', authorization: { scopes: ['orders:read'] } }))
      .output(
        eventIterator(
          z.object({
            seq: z.number().int(),
            als: z.string().nullable(),
            brandAlive: z.boolean(),
          }),
        ),
      ),
  };
  const impl = implement(contract).$context<{ principal?: Principal }>();
  let capturedPrincipal: Principal | undefined;
  const streamLog: string[] = [];
  const rawRouter = impl.router({
    streamEvents: impl.streamEvents.handler(async function* ({ context }) {
      capturedPrincipal = context.principal;
      try {
        for (let seq = 1; seq <= 2; seq += 1) {
          const brandAlive = context.principal
            ? hasVerifiedPrincipalBrand(context.principal)
            : false;
          yield withEventMeta(
            { seq, als: consumerAls.getStore() ?? null, brandAlive },
            { id: `evt-${seq}`, retry: 2500 },
          );
        }
      } finally {
        streamLog.push(`finally:${consumerAls.getStore() ?? 'clean'}`);
      }
    }),
  });

  const started = await createService(rawRouter, { name: 'stream-isolation' })
    .withAuthn({ authenticator: staticAuth })
    .withAuthz({ authorizer: createContractAuthorizer(contract) })
    .withRPC()
    .start();

  try {
    const internals = getStartedServiceInternals(started);
    assertExists(internals);
    const client = createRouterClient(internals.wrappedRouter as typeof rawRouter, {
      context: { headers: { authorization: 'Bearer alice-token' } } as Record<string, unknown>,
    });

    const iter = await consumerAls.run('caller-open', () => client.streamEvents());
    assertEquals(internals.tracker.inFlightCount(), 1);
    const step1 = await consumerAls.run('caller-pull-1', () => iter.next());
    if (step1.done) throw new Error('expected first item');
    assertEquals(step1.value, { seq: 1, als: null, brandAlive: true });
    assertEquals(getEventMeta(step1.value), { id: 'evt-1', retry: 2500 });

    const step2 = await consumerAls.run('caller-pull-2', () => iter.next());
    if (step2.done) throw new Error('expected second item');
    assertEquals(step2.value, { seq: 2, als: null, brandAlive: true });

    const endStep = await consumerAls.run('caller-end', () => iter.next());
    assertEquals(endStep.done, true);
    assertEquals(internals.tracker.inFlightCount(), 0);
    assertExists(capturedPrincipal);
    assertEquals(hasVerifiedPrincipalBrand(capturedPrincipal), false);

    // await using ([Symbol.asyncDispose]) isolates consumer ALS and releases slot.
    streamLog.length = 0;
    await consumerAls.run('caller-dispose', async () => {
      await using iterDispose = await client.streamEvents() as
        & AsyncIterableIterator<unknown>
        & AsyncDisposable;
      await iterDispose.next();
    });
    assertEquals(streamLog, ['finally:clean']);
    assertEquals(internals.tracker.inFlightCount(), 0);

    // Direct wrapDetachedAsyncIterator: return() yielding { done: false } keeps slot until done: true,
    // and throw() detaches both catch and finally blocks.
    const cleanupGen = (async function* () {
      try {
        yield 'first';
      } finally {
        yield 'cleanup-frame';
      }
    })();
    let settledCount = 0;
    const detachedCleanup = wrapDetachedAsyncIterator(
      cleanupGen,
      (fn) => internals.tracker.cleanAsyncRoot.runDetached(fn),
      () => {
        settledCount += 1;
      },
    );
    assertEquals((await detachedCleanup.next()).value, 'first');
    const returnStep = await detachedCleanup.return!();
    assertEquals(returnStep, { done: false, value: 'cleanup-frame' });
    assertEquals(settledCount, 0, 'return() with done:false must NOT release slot early');
    assertEquals((await detachedCleanup.next()).done, true);
    assertEquals(settledCount, 1);

    const directLog: string[] = [];
    const throwGen = (async function* () {
      try {
        yield 1;
      } catch (err) {
        directLog.push(`throw:${consumerAls.getStore() ?? 'clean'}:${String(err)}`);
        throw err;
      } finally {
        directLog.push(`finally:${consumerAls.getStore() ?? 'clean'}`);
      }
    })();
    const detachedThrow = wrapDetachedAsyncIterator(
      throwGen,
      (fn) => internals.tracker.cleanAsyncRoot.runDetached(fn),
    );
    await detachedThrow.next();
    await assertRejects(
      () => consumerAls.run('caller-throw', () => detachedThrow.throw!(new Error('boom'))),
      Error,
      'boom',
    );
    assertEquals(directLog, ['throw:clean:Error: boom', 'finally:clean']);
  } finally {
    await started.stop();
  }
});
