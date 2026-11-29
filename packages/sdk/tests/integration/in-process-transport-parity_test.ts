import { AsyncLocalStorage } from 'node:async_hooks';
import { assert, assertEquals, assertNotEquals } from '@std/assert';
import { eventIterator, oc } from '@orpc/contract';
import { implement, withEventMeta } from '@orpc/server';
import { z } from 'zod';
import { context as otelContext, propagation, trace } from 'npm:@opentelemetry/api@^1.9.1';
import { AsyncLocalStorageContextManager } from 'npm:@opentelemetry/context-async-hooks@^2.9.0';
import {
  BasicTracerProvider,
  InMemorySpanExporter,
  SimpleSpanProcessor,
} from 'npm:@opentelemetry/sdk-trace-base@^2.5.0';
import { W3CTraceContextPropagator } from 'npm:@opentelemetry/core@^2.7.1';
import {
  configure as configureLogger,
  getLogger,
  withContext as withLogContext,
} from '../../../../packages/logger/mod.ts';
import { createBearerSdkClientContribution } from '../../../../packages/plugin-auth-core/src/sdk/bearer-contribution.ts';
import { createService } from '@netscript/service';
import {
  createScopeAuthorizer,
  createStaticCredentialAuthenticator,
} from '@netscript/service/auth';
import { createInstallationSecret } from '@netscript/service/internal-credential';
import { createMemoryRateLimitStore } from '@netscript/service/rate-limit';
import { buildServiceRpcPath } from '@netscript/service/rpc-path';
import { CacheQuery, resetCacheProvider, setCacheProvider } from '../../src/cache/mod.ts';
import {
  createInternalCredentialSdkClientContribution,
  createServiceClient,
  defineSdkClientContribution,
  isDefinedError,
  safe,
  SdkClientContributionError,
  type SdkClientTransportDescriptor,
} from '../../src/client/mod.ts';
import {
  captureInProcessRootSnapshot,
  createInProcessServiceClient,
  createInProcessServiceRegistry,
  createInProcessTransport,
  type InProcessServiceApp,
  InProcessServiceError,
} from '../../src/in-process/mod.ts';
import { resetInProcessRootSnapshotForTest } from '../../src/in-process/client-link.ts';
import { defineServices } from '../../src/presets/mod.ts';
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

const vaultContract = {
  readSecret: oc
    .route({ method: 'GET' })
    .input(z.object({ id: z.string() }))
    .output(
      z.object({
        id: z.string(),
        owner: z.string(),
        path: z.string(),
        traceparent: z.string().nullable(),
        tracestate: z.string().nullable(),
      }),
    )
    .errors({
      VAULT_LOCKED: {
        status: 409,
        data: z.object({ vaultId: z.string(), reason: z.string() }),
      },
    }),
  gatedPost: oc
    .route({ method: 'POST' })
    .input(z.object({ key: z.string(), hold: z.boolean() }))
    .output(z.object({ key: z.string(), sequence: z.number(), owner: z.string() })),
};

const authPartitionContrib = defineSdkClientContribution<{
  token: string;
  partition: string;
}>()({
  protocol: { family: 'netscript.sdk-client', major: 1 },
  id: 'parity:vault-auth',
  context: { token: 'required', partition: 'required' },
  headerKeys: ['authorization'],
  responseCache: {
    mode: 'partitioned',
    partition: ({ context }) => context.partition,
  },
  prepare: ({ context }) => ({
    headers: { authorization: `Bearer ${context.token}` },
  }),
});

const directOnlyContrib = defineSdkClientContribution<{ token: string }>()({
  protocol: { family: 'netscript.sdk-client', major: 1 },
  id: 'parity:direct-only',
  context: { token: 'required' },
  headerKeys: ['authorization'],
  responseCache: { mode: 'direct-only' },
  prepare: ({ context }) => ({
    headers: { authorization: `Bearer ${context.token}` },
  }),
});

Deno.test('Gate 1: single ServiceApp HTTP-vs-in-process parity (path, A/B, 401/403, defined error, tracing, logger/ALS detachment, cache & queryUtils & direct-only)', async () => {
  resetInProcessRootSnapshotForTest();

  const ctxMgr = new AsyncLocalStorageContextManager().enable();
  otelContext.setGlobalContextManager(ctxMgr);
  propagation.setGlobalPropagator(new W3CTraceContextPropagator());
  const spanExporter = new InMemorySpanExporter();
  const provider = new BasicTracerProvider({
    spanProcessors: [new SimpleSpanProcessor(spanExporter)],
  });
  trace.setGlobalTracerProvider(provider);

  const calleeLogRecords: Array<Record<string, unknown>> = [];
  const callerCtrlLogRecords: Array<Record<string, unknown>> = [];
  captureInProcessRootSnapshot();
  const postLoadAls = new AsyncLocalStorage<string>();
  const calleeLogger = getLogger(['parity', 'callee']);
  const callerCtrlLogger = getLogger(['parity', 'caller-ctrl']);
  const observedAlsValues: Array<string | undefined> = [];

  const os = implement(vaultContract);
  const customApiPath = '/api/internal-rpc';
  const customApiVersion = 'v2';
  const customRouterName = 'vault-core';
  const rpcPath = buildServiceRpcPath({
    routerName: customRouterName,
    apiPath: customApiPath,
    apiVersion: customApiVersion,
  });

  const router = os.router({
    readSecret: os.readSecret.handler(({ input, context, errors }) => {
      const svc = context as {
        request: Request;
        principal?: { subject: string };
        traceHeaders?: { traceparent?: string; tracestate?: string };
      };
      observedAlsValues.push(postLoadAls.getStore());
      calleeLogger.info('read-secret-handled');
      if (input.id === 'locked') {
        throw errors.VAULT_LOCKED({
          message: 'Vault is sealed',
          data: { vaultId: input.id, reason: 'maintenance' },
        });
      }
      return {
        id: input.id,
        owner: svc.principal?.subject ?? 'anonymous',
        path: new URL(svc.request.url).pathname,
        traceparent: svc.traceHeaders?.traceparent ?? null,
        tracestate: svc.traceHeaders?.tracestate ?? null,
      };
    }),
    gatedPost: os.gatedPost.handler(({ input, context }) => {
      const svc = context as { principal?: { subject: string } };
      return { key: input.key, sequence: 1, owner: svc.principal?.subject ?? 'anonymous' };
    }),
  });

  const running = await createService(router, { name: 'vault' })
    .withContext((c) => ({ request: c.req.raw }))
    .withAuthn({
      authenticator: createStaticCredentialAuthenticator({
        credentials: {
          'tok-alice': { subject: 'alice', scopes: ['vault:read'], roles: ['reader'] },
          'tok-bob': { subject: 'bob', scopes: ['vault:read'], roles: ['reader'] },
          'tok-mallory': { subject: 'mallory', scopes: [], roles: [] },
        },
      }),
    })
    .withAuthz({
      authorizer: createScopeAuthorizer({
        rules: [{
          match: (req) => req.path.startsWith(rpcPath),
          requireScopes: ['vault:read'],
        }],
      }),
    })
    .withRPC({ rpcPath, traceContext: true })
    .serve({ port: 0, hostname: 'localhost', handleSignals: false });

  const httpOrigin = `http://localhost:${running.addr.port}`;

  try {
    // 1. Response, denial (401/403), VAULT_LOCKED defined error, RPC path, cache isolation, queryUtils, direct-only.
    const summaries: Record<string, unknown> = {};
    const queryKeySnapshots: Record<string, unknown> = {};

    for (const mode of ['http', 'in-process'] as const) {
      const store = new MemoryCacheStore();
      const cacheQuery = new CacheQuery(store);
      setCacheProvider(cacheQuery);

      const envKey = 'services__vault__http__0';
      const prevEnv = Deno.env.get(envKey);
      if (mode === 'http') {
        Deno.env.set(envKey, httpOrigin);
      } else {
        Deno.env.delete(envKey);
      }

      try {
        const transport = mode === 'http'
          ? { kind: 'http' as const }
          : createInProcessTransport({ app: running.app });

        const services = defineServices({
          vault: {
            contract: vaultContract,
            serviceName: 'vault',
            routerName: customRouterName,
            apiPath: customApiPath,
            apiVersion: customApiVersion,
            contributions: [authPartitionContrib] as const,
            transport,
          },
          directVault: {
            contract: vaultContract,
            serviceName: 'vault',
            routerName: customRouterName,
            apiPath: customApiPath,
            apiVersion: customApiVersion,
            contributions: [directOnlyContrib] as const,
            transport,
          },
        });

        assertEquals('directVault' in services.queries, false);
        assertEquals('directVault' in services.queryUtils, false);

        const ctxA = { token: 'tok-alice', partition: 'ctx-a' };
        const ctxB = { token: 'tok-bob', partition: 'ctx-b' };
        const ctx403 = { token: 'tok-mallory', partition: 'ctx-denied' };
        const ctx401 = { token: 'tok-invalid', partition: 'ctx-unauth' };

        const qKeyA = services.queryUtils.vault.readSecret.queryKey({
          input: { id: 's-1' },
          context: ctxA,
        });
        const qKeyB = services.queryUtils.vault.readSecret.queryKey({
          input: { id: 's-1' },
          context: ctxB,
        });
        assertNotEquals(qKeyA, qKeyB);
        queryKeySnapshots[mode] = { qKeyA, qKeyB };

        const resA = await services.queries.vault.readSecret({ id: 's-1' }, {
          context: ctxA,
        });
        const resB = await services.queries.vault.readSecret({ id: 's-1' }, {
          context: ctxB,
        });
        const deny401 = await safe(
          services.clients.vault.readSecret({ id: 's-1' }, { context: ctx401 }),
        );
        const deny403 = await safe(
          services.queries.vault.readSecret({ id: 's-1' }, { context: ctx403 }),
        );
        const definedErr = await safe(
          services.clients.vault.readSecret({ id: 'locked' }, { context: ctxA }),
        );
        const cached403 = await services.queries.vault.readSecret.getCachedData(
          { id: 's-1' },
          { context: ctx403 },
        );
        const cachedA = await services.queries.vault.readSecret.getCachedData(
          { id: 's-1' },
          { context: ctxA },
        );
        const cachedB = await services.queries.vault.readSecret.getCachedData(
          { id: 's-1' },
          { context: ctxB },
        );

        assertEquals(resA.path, `${rpcPath}/readSecret`);
        assertEquals(resA.owner, 'alice');
        assertEquals(resB.owner, 'bob');
        assertEquals(cachedA?.owner, 'alice');
        assertEquals(cachedB?.owner, 'bob');
        assertEquals(cached403, null);
        assertEquals(deny401.isSuccess, false);
        assertEquals(deny403.isSuccess, false);
        assertEquals(definedErr.isSuccess, false);
        if (!definedErr.isSuccess) {
          assertEquals(isDefinedError(definedErr.error), true);
          assertEquals(definedErr.isDefined, true);
          assertEquals((definedErr.error as { code?: string }).code, 'VAULT_LOCKED');
          assertEquals((definedErr.error as { status?: number }).status, 409);
          assertEquals((definedErr.error as { data?: unknown }).data, {
            vaultId: 'locked',
            reason: 'maintenance',
          });
        }

        summaries[mode] = {
          path: resA.path,
          ownerA: resA.owner,
          ownerB: resB.owner,
          deny401: !deny401.isSuccess
            ? {
              isDefined: deny401.isDefined,
              code: (deny401.error as { code?: string }).code,
              status: (deny401.error as { status?: number }).status,
            }
            : null,
          deny403: !deny403.isSuccess
            ? {
              isDefined: deny403.isDefined,
              code: (deny403.error as { code?: string }).code,
              status: (deny403.error as { status?: number }).status,
            }
            : null,
          definedErr: !definedErr.isSuccess
            ? {
              isDefined: definedErr.isDefined,
              code: (definedErr.error as { code?: string }).code,
              status: (definedErr.error as { status?: number }).status,
              data: (definedErr.error as { data?: unknown }).data,
            }
            : null,
          cached403IsNull: cached403 === null,
        };
      } finally {
        if (prevEnv === undefined) Deno.env.delete(envKey);
        else Deno.env.set(envKey, prevEnv);
        resetCacheProvider();
      }
    }

    assertEquals(summaries['http'], summaries['in-process']);
    assertEquals(queryKeySnapshots['http'], queryKeySnapshots['in-process']);

    // 2. W3C tracing (true & false) + @netscript/logger & user ALS detachment parity.
    // Configure LogTape after serve() so ServiceListener bootstrap does not replace test sinks.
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
        { category: ['parity', 'callee'], sinks: ['callee'], lowestLevel: 'info' },
        { category: ['parity', 'caller-ctrl'], sinks: ['callerCtrl'], lowestLevel: 'info' },
      ],
    });
    const tracer = trace.getTracer('parity-caller');
    for (const propagateTraceContext of [true, false]) {
      for (const mode of ['http', 'in-process'] as const) {
        spanExporter.reset();
        calleeLogRecords.length = 0;
        callerCtrlLogRecords.length = 0;
        observedAlsValues.length = 0;

        const client = mode === 'http'
          ? createServiceClient({
            contract: vaultContract,
            serviceName: 'vault',
            routerName: customRouterName,
            apiPath: customApiPath,
            apiVersion: customApiVersion,
            propagateTraceContext,
            resolveServiceUrl: () => httpOrigin,
            contributions: [authPartitionContrib] as const,
          })
          : createInProcessServiceClient({
            contract: vaultContract,
            serviceName: 'vault',
            routerName: customRouterName,
            apiPath: customApiPath,
            apiVersion: customApiVersion,
            propagateTraceContext,
            app: running.app,
            contributions: [authPartitionContrib] as const,
          });

        const parentCtx = propagation.extract(otelContext.active(), {
          traceparent: '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01',
          tracestate: 'ns=rfc0011',
        });

        const response = await otelContext.with(
          parentCtx,
          async () =>
            await tracer.startActiveSpan('caller.op', async (span) => {
              try {
                return await withLogContext(
                  { callerOnlyField: 'caller-log-ctx', callerTenant: 'tenant-secret' },
                  async () =>
                    await postLoadAls.run('caller-tx-ctx', async () => {
                      // Positive caller controls.
                      callerCtrlLogger.info('caller-ctrl-active');
                      assertEquals(postLoadAls.getStore(), 'caller-tx-ctx');
                      return await client.readSecret(
                        { id: 't-1' },
                        { context: { token: 'tok-alice', partition: 'ctx-a' } },
                      );
                    }),
                );
              } finally {
                span.end();
              }
            }),
        );

        const spans = spanExporter.getFinishedSpans();
        const callerSpan = spans.find((s) => s.name === 'caller.op')!;
        const clientSpan = spans.find((s) => s.name === 'rpc.client')!;
        const serverSpan = spans.find((s) => s.kind === 1)!;

        const spansById = new Map(spans.map((s) => [s.spanContext().spanId, s]));
        let ancestorId = clientSpan.parentSpanContext?.spanId;
        let underCaller = false;
        while (ancestorId !== undefined) {
          if (ancestorId === callerSpan.spanContext().spanId) {
            underCaller = true;
            break;
          }
          ancestorId = spansById.get(ancestorId)?.parentSpanContext?.spanId;
        }
        assertEquals(clientSpan.spanContext().traceId, callerSpan.spanContext().traceId);
        assertEquals(underCaller, true);
        if (propagateTraceContext) {
          assertEquals(serverSpan.spanContext().traceId, callerSpan.spanContext().traceId);
          assertEquals(serverSpan.parentSpanContext?.spanId, clientSpan.spanContext().spanId);
          assert(response.traceparent?.includes(clientSpan.spanContext().spanId));
          assertEquals(response.tracestate, 'ns=rfc0011');
        } else {
          assertNotEquals(serverSpan.spanContext().traceId, callerSpan.spanContext().traceId);
          assertEquals(serverSpan.parentSpanContext?.spanId ?? null, null);
          assertEquals(response.traceparent, null);
          assertEquals(response.tracestate, null);
        }

        assertEquals(callerCtrlLogRecords, [
          { callerOnlyField: 'caller-log-ctx', callerTenant: 'tenant-secret' },
        ]);
        assertEquals(observedAlsValues, [undefined]);
        assertEquals(calleeLogRecords, [{}]);
      }
    }
  } finally {
    await running.stop();
    await provider.shutdown();
    ctxMgr.disable();
    otelContext.disable();
    trace.disable();
    propagation.disable();
    resetInProcessRootSnapshotForTest();
  }
});

Deno.test('Gate 1: withBodyLimit streaming 413, concurrent identical-header POST non-sharing, and both-transport abort-barrier suite', async () => {
  resetInProcessRootSnapshotForTest();
  captureInProcessRootSnapshot();

  // 1. withBodyLimit streaming-path 413 PAYLOAD_TOO_LARGE parity.
  const limitContract = {
    upload: oc
      .route({ method: 'POST' })
      .input(z.object({ data: z.string() }))
      .output(z.object({ length: z.number() })),
  };
  const limitOs = implement(limitContract);
  const limitRpcPath = buildServiceRpcPath({ routerName: 'limiter' });
  const limitRunning = await createService(
    limitOs.router({
      upload: limitOs.upload.handler(({ input }) => ({ length: input.data.length })),
    }),
    { name: 'limiter' },
  )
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

    const httpOver = await safe(httpClient.upload({ data: 'x'.repeat(200) }));
    const inProcOver = await safe(inProcClient.upload({ data: 'x'.repeat(200) }));
    assertEquals(httpOver.isSuccess, false);
    assertEquals(inProcOver.isSuccess, false);
    if (!httpOver.isSuccess && !inProcOver.isSuccess) {
      assertEquals((httpOver.error as { status?: number }).status, 413);
      assertEquals((inProcOver.error as { status?: number }).status, 413);
    }
  } finally {
    await limitRunning.stop();
  }

  // 2. Concurrent identical-header two-partition POST non-sharing (handlerEntries === 2) +
  //    both-transport observable abort-lifecycle barrier suite.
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
  let seqCounter = 0;

  const barrierOs = implement(vaultContract);
  const barrierRpcPath = buildServiceRpcPath({ routerName: 'barrier' });
  const barrierRunning = await createService(
    barrierOs.router({
      readSecret: barrierOs.readSecret.handler(({ input }) => ({
        id: input.id,
        owner: 'n/a',
        path: `${barrierRpcPath}/readSecret`,
        traceparent: null,
        tracestate: null,
      })),
      gatedPost: barrierOs.gatedPost.handler(async ({ input, signal }) => {
        const seq = ++seqCounter;
        if (input.key === 'concurrent-post') {
          postEntries += 1;
          await postHold.promise;
          return { key: input.key, sequence: seq, owner: 'shared' };
        }
        if (input.hold) {
          if (signal?.aborted) {
            abortObserved.resolve();
          } else {
            signal?.addEventListener('abort', () => abortObserved.resolve(), { once: true });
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

    // (a) Concurrent identical-header POST non-sharing on BOTH HTTP and in-process.
    for (const mode of ['http', 'in-process'] as const) {
      postEntries = 0;
      postHold = deferred<void>();
      const client = mode === 'http'
        ? createServiceClient({
          contract: vaultContract,
          serviceName: 'barrier',
          propagateTraceContext: false,
          resolveServiceUrl: () => httpOrigin,
          contributions: [sameHeaderContrib] as const,
        })
        : createInProcessServiceClient({
          contract: vaultContract,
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

    // (b) Both-transport observable abort-lifecycle barrier suite.
    for (const mode of ['http', 'in-process'] as const) {
      abortEntry = deferred<void>();
      abortObserved = deferred<void>();
      abortRelease = deferred<void>();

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
          contract: vaultContract,
          serviceName: 'barrier',
          propagateTraceContext: false,
          resolveServiceUrl: () => httpOrigin,
        })
        : createInProcessServiceClient({
          contract: vaultContract,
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
      ctrl.abort(abortReason);
      await abortObserved.promise;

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

      // Release abandoned handler and confirm abandoned response never overwrites cache and cancels late body once.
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

Deno.test('Gate 2: credential trust, per-service origins, mid-epoch replacement, retained-descriptor control, unary retry + stream reconnect (contributed & zero-contribution), redirect refusal, near-2083 URL length, and withRateLimit boundaries', async () => {
  resetInProcessRootSnapshotForTest();
  captureInProcessRootSnapshot();

  const controlContract = {
    echo: oc
      .route({ method: 'GET' })
      .meta({ access: { authentication: 'required' } })
      .input(z.object({ text: z.string() }))
      .output(z.object({ text: z.string(), method: z.string(), appId: z.string() })),
    echoPost: oc
      .route({ method: 'POST' })
      .meta({ access: { authentication: 'required' } })
      .input(z.object({ text: z.string() }))
      .output(z.object({ text: z.string(), appId: z.string(), method: z.string() })),
    feed: oc
      .route({ method: 'POST' })
      .input(z.object({ topic: z.string() }))
      .output(
        eventIterator(
          z.object({ appId: z.string(), seq: z.number(), lastEventId: z.string().nullable() }),
        ),
      ),
  };

  const os = implement(controlContract);
  const rpcPath = buildServiceRpcPath({ routerName: 'echo' });

  // 1. Bearer & internal credential trust on in-process vs cleartext non-loopback HTTP refusal.
  const bearerContrib = createBearerSdkClientContribution<{ token: string }>({
    context: { token: 'required' },
    resolveCredential: ({ context }) => context.token,
    responseCache: { mode: 'direct-only' },
  });
  const internalContrib = createInternalCredentialSdkClientContribution({
    service: 'echo',
    secret: await createInstallationSecret('s'.repeat(32)),
  });

  const cleartextBearerClient = createServiceClient({
    contract: controlContract,
    serviceName: 'echo',
    propagateTraceContext: false,
    resolveServiceUrl: () => 'http://api.example.test',
    contributions: [bearerContrib] as const,
  });
  const cleartextBearerRes = await safe(
    cleartextBearerClient.echo({ text: 'hi' }, { context: { token: 'secret' } }),
  );
  assertEquals(cleartextBearerRes.isSuccess, false);
  if (!cleartextBearerRes.isSuccess) {
    assert(cleartextBearerRes.error instanceof SdkClientContributionError);
  }

  const cleartextInternalClient = createServiceClient({
    contract: controlContract,
    serviceName: 'echo',
    propagateTraceContext: false,
    resolveServiceUrl: () => 'http://api.example.test',
    contributions: [internalContrib] as const,
  });
  const cleartextInternalRes = await safe(
    cleartextInternalClient.echo({ text: 'hi' }, { context: {} }),
  );
  assertEquals(cleartextInternalRes.isSuccess, false);
  if (!cleartextInternalRes.isSuccess) {
    assert(cleartextInternalRes.error instanceof SdkClientContributionError);
  }

  const authHeaders: Array<string | null> = [];
  const trustedApp = createService(
    os.router({
      echo: os.echo.handler(({ input, context }) => {
        const req = (context as { request: Request }).request;
        authHeaders.push(req.headers.get('authorization'));
        return { text: input.text, method: req.method, appId: 'trusted' };
      }),
      echoPost: os.echoPost.handler(({ input, context }) => {
        const req = (context as { request: Request }).request;
        return { text: input.text, appId: 'trusted', method: req.method };
      }),
      feed: os.feed.handler(async function* () {
        yield withEventMeta({ appId: 'trusted', seq: 1, lastEventId: null }, { id: 't-1' });
      }),
    }),
    { name: 'echo' },
  )
    .withContext((c) => ({ request: c.req.raw }))
    .withRPC({ rpcPath })
    .build();

  const trustedBearerClient = createInProcessServiceClient({
    contract: controlContract,
    serviceName: 'echo',
    propagateTraceContext: false,
    app: trustedApp,
    contributions: [bearerContrib] as const,
  });
  assertEquals(
    (await trustedBearerClient.echo({ text: 'ok' }, { context: { token: 'trusted-tok' } })).appId,
    'trusted',
  );
  assertEquals(authHeaders.at(-1), 'Bearer trusted-tok');

  const trustedInternalClient = createInProcessServiceClient({
    contract: controlContract,
    serviceName: 'echo',
    propagateTraceContext: false,
    app: trustedApp,
    contributions: [internalContrib] as const,
  });
  assertEquals(
    (await trustedInternalClient.echo({ text: 'ok' }, { context: {} })).appId,
    'trusted',
  );
  const internalAuthHeader = authHeaders.at(-1);
  assert(
    typeof internalAuthHeader === 'string' && internalAuthHeader.startsWith('Bearer '),
  );

  // Per-service origin isolation observed by an origin-scoped contribution.
  const observedOrigins: string[] = [];
  const originContrib = defineSdkClientContribution<Record<string, never>>()({
    protocol: { family: 'netscript.sdk-client', major: 1 },
    id: 'parity:origin-aud',
    context: {},
    headerKeys: ['x-origin-aud'],
    responseCache: { mode: 'direct-only' },
    prepare: ({ transport }) => {
      assertEquals(transport.kind, 'http');
      assertEquals(transport.inProcess, true);
      assertEquals(transport.secure, true);
      observedOrigins.push(transport.origin.origin);
      return { headers: { 'x-origin-aud': transport.origin.hostname } };
    },
  });
  for (const svcName of ['echo', 'billing', 'echo_v2']) {
    const client = createInProcessServiceClient({
      contract: controlContract,
      serviceName: svcName,
      routerName: 'echo',
      propagateTraceContext: false,
      app: trustedApp,
      contributions: [originContrib] as const,
    });
    await client.echo({ text: 'origin' }, { context: {} });
  }
  assertEquals(observedOrigins[0], 'https://echo.in-process.localhost');
  assertEquals(observedOrigins[1], 'https://billing.in-process.localhost');
  assert(
    observedOrigins[2].startsWith('https://x-') &&
      observedOrigins[2].endsWith('.in-process.localhost'),
  );
  assertEquals(new Set(observedOrigins).size, 3);

  // 2. Mid-epoch { replace: true } race, retained-descriptor control, unary retry pinning,
  //    and eventIterator reconnect re-resolution (contributed AND zero-contribution).
  const registry = createInProcessServiceRegistry();
  const app1Seen: string[] = [];
  const app2Seen: string[] = [];
  let app1UnaryAttempts = 0;

  const app2 = createService(
    os.router({
      echo: os.echo.handler(({ input, context }) => {
        const req = (context as { request: Request }).request;
        app2Seen.push(req.headers.get('authorization') ?? '');
        return { text: input.text, method: req.method, appId: 'app-2' };
      }),
      echoPost: os.echoPost.handler(({ input, context }) => {
        const req = (context as { request: Request }).request;
        app2Seen.push(`post:${req.headers.get('authorization') ?? ''}`);
        return { text: input.text, appId: 'app-2', method: req.method };
      }),
      feed: os.feed.handler(async function* ({ context }) {
        const req = (context as { request: Request }).request;
        app2Seen.push(`feed:${req.headers.get('authorization') ?? ''}`);
        yield withEventMeta(
          { appId: 'app-2', seq: 2, lastEventId: req.headers.get('last-event-id') },
          { id: 'ev-2' },
        );
      }),
    }),
    { name: 'echo' },
  )
    .withContext((c) => ({ request: c.req.raw }))
    .withRPC({ rpcPath })
    .build();

  const app1Base = createService(
    os.router({
      echo: os.echo.handler(({ input, context }) => {
        const req = (context as { request: Request }).request;
        app1Seen.push(req.headers.get('authorization') ?? '');
        return { text: input.text, method: req.method, appId: 'app-1' };
      }),
      echoPost: os.echoPost.handler(({ input, context }) => {
        const req = (context as { request: Request }).request;
        app1Seen.push(`post:${req.headers.get('authorization') ?? ''}`);
        return { text: input.text, appId: 'app-1', method: req.method };
      }),
      feed: os.feed.handler(async function* ({ context }) {
        const req = (context as { request: Request }).request;
        app1Seen.push(`feed:${req.headers.get('authorization') ?? ''}`);
        yield withEventMeta(
          { appId: 'app-1', seq: 1, lastEventId: req.headers.get('last-event-id') },
          { id: 'ev-1', retry: 1 },
        );
        registry.register('echo', app2, { replace: true });
        throw new Error('app-1 stream dropped');
      }),
    }),
    { name: 'echo' },
  )
    .withContext((c) => ({ request: c.req.raw }))
    .withRPC({ rpcPath })
    .build();

  const app1: InProcessServiceApp = {
    fetch(request) {
      if (request.url.endsWith('/echoPost')) {
        app1UnaryAttempts += 1;
        if (app1UnaryAttempts === 1) {
          registry.register('echo', app2, { replace: true });
          return new Response(JSON.stringify({ message: 'transient-503' }), {
            status: 503,
            headers: { 'content-type': 'application/json' },
          });
        }
      }
      return app1Base.fetch(request);
    },
  };

  const retainedDescriptors: SdkClientTransportDescriptor[] = [];
  const prepEntered = deferred<void>();
  const prepRelease = deferred<void>();
  let prepareCalls = 0;
  const retainingContrib = defineSdkClientContribution<{
    tag: string;
    pause?: boolean;
    failPrepare?: boolean;
  }>()({
    protocol: { family: 'netscript.sdk-client', major: 1 },
    id: 'parity:retaining-auth',
    context: { tag: 'required', pause: 'optional', failPrepare: 'optional' },
    headerKeys: ['authorization'],
    responseCache: { mode: 'direct-only' },
    async prepare({ context, transport }) {
      prepareCalls += 1;
      retainedDescriptors.push(transport);
      if (context.failPrepare) throw new Error('intentional-prepare-failure');
      if (context.pause) {
        prepEntered.resolve();
        await prepRelease.promise;
      }
      return { headers: { authorization: `Bearer ${context.tag}#p${prepareCalls}` } };
    },
  });

  const pinnedClient = createInProcessServiceClient({
    contract: controlContract,
    serviceName: 'echo',
    propagateTraceContext: false,
    registry,
    contributions: [retainingContrib] as const,
  });

  // (2a) Mid-epoch replacement race during async prepare().
  registry.register('echo', app1);
  const epoch1Promise = pinnedClient.echo(
    { text: 'same' },
    { context: { tag: 'epoch-1-cred', pause: true } },
  );
  await prepEntered.promise;
  registry.register('echo', app2, { replace: true });
  const epoch2Promise = pinnedClient.echo(
    { text: 'same' },
    { context: { tag: 'epoch-2-cred' } },
  );
  prepRelease.resolve();
  const [epoch1Out, epoch2Out] = await Promise.all([epoch1Promise, epoch2Promise]);
  assertEquals(epoch1Out.appId, 'app-1');
  assertEquals(epoch2Out.appId, 'app-2');
  assert(app1Seen[0].includes('epoch-1-cred'));
  assert(app2Seen[0].includes('epoch-2-cred'));

  // (2b) Retained-descriptor control across throwing and aborted prepare().
  registry.register('echo', app1, { replace: true });
  const prepFail = await safe(
    pinnedClient.echo({ text: 'fail' }, { context: { tag: 'fail', failPrepare: true } }),
  );
  assertEquals(prepFail.isSuccess, false);
  const preAborted = new AbortController();
  preAborted.abort(new Error('abort-before-prep'));
  const prepAbort = await safe(
    pinnedClient.echo(
      { text: 'aborted' },
      { context: { tag: 'abort', signal: preAborted.signal } },
    ),
  );
  assertEquals(prepAbort.isSuccess, false);
  assert(retainedDescriptors.length >= 3);
  for (const descriptor of retainedDescriptors) {
    assertEquals(Object.isFrozen(descriptor), true);
    assertEquals(Object.getOwnPropertySymbols(descriptor).length, 0);
    assertEquals(descriptor.inProcess, true);
  }

  // (2c) Real shared-link unary retry stays pinned to app1 across mid-retry { replace: true }.
  registry.register('echo', app1, { replace: true });
  app1UnaryAttempts = 0;
  const app2PostsBefore = app2Seen.filter((s) => s.startsWith('post:')).length;
  const retryOut = await pinnedClient.echoPost(
    { text: 'retry-me' },
    { context: { tag: 'retry-epoch', retry: 1, retryDelay: 1 } },
  );
  assertEquals(retryOut.appId, 'app-1');
  assertEquals(app1UnaryAttempts, 2);
  assertEquals(registry.resolve('echo'), app2);
  assertEquals(app2Seen.filter((s) => s.startsWith('post:')).length, app2PostsBefore);

  // (2d) Real shared-link eventIterator reconnect re-resolves app2 and re-prepares headers.
  registry.register('echo', app1, { replace: true });
  const feedIter = await pinnedClient.feed(
    { topic: 'orders' },
    { context: { tag: 'stream-cred', retry: 1, retryDelay: 1 } },
  );
  const feedEvents: Array<{ appId: string; seq: number; lastEventId: string | null }> = [];
  for await (const ev of feedIter) {
    feedEvents.push(ev);
  }
  assertEquals(feedEvents, [
    { appId: 'app-1', seq: 1, lastEventId: null },
    { appId: 'app-2', seq: 2, lastEventId: 'ev-1' },
  ]);
  const app1FeedHeader = app1Seen.find((s) => s.startsWith('feed:'));
  const app2FeedHeader = app2Seen.find((s) => s.startsWith('feed:'));
  assertNotEquals(app1FeedHeader, app2FeedHeader);

  // (2e) Zero-contribution registry eventIterator reconnect ALSO re-resolves app2.
  const zeroContribClient = createInProcessServiceClient({
    contract: controlContract,
    serviceName: 'echo',
    propagateTraceContext: false,
    registry,
  });
  registry.register('echo', app1, { replace: true });
  const zeroIter = await zeroContribClient.feed(
    { topic: 'orders' },
    { context: { retry: 1, retryDelay: 1 } },
  );
  const zeroEvents: Array<{ appId: string; seq: number; lastEventId: string | null }> = [];
  for await (const ev of zeroIter) {
    zeroEvents.push(ev);
  }
  assertEquals(zeroEvents, [
    { appId: 'app-1', seq: 1, lastEventId: null },
    { appId: 'app-2', seq: 2, lastEventId: 'ev-1' },
  ]);

  // 3. Redirect refusal through createInProcessServiceClient (0 global fetch, 1 body cancel).
  let redirectCancels = 0;
  let outboundFetchCalls = 0;
  const origFetch = globalThis.fetch;
  globalThis.fetch = ((...args: Parameters<typeof fetch>) => {
    outboundFetchCalls += 1;
    return origFetch(...args);
  }) as typeof fetch;
  try {
    const redirectClient = createInProcessServiceClient({
      contract: controlContract,
      serviceName: 'echo',
      propagateTraceContext: false,
      app: {
        fetch: () =>
          new Response(
            new ReadableStream<Uint8Array>({
              cancel() {
                redirectCancels += 1;
                return Promise.reject(new Error('redir-cancel-boom'));
              },
            }),
            { status: 302, headers: { location: 'https://external.example.test/steal' } },
          ),
      },
      contributions: [bearerContrib] as const,
    });
    const redirRes = await safe(
      redirectClient.echo({ text: 'redir' }, { context: { token: 'do-not-follow' } }),
    );
    assertEquals(redirRes.isSuccess, false);
    if (!redirRes.isSuccess) {
      assert(redirRes.error instanceof InProcessServiceError);
      assertEquals(redirRes.error.code, 'IN_PROCESS_REDIRECT_UNSUPPORTED');
    }
    assertEquals(outboundFetchCalls, 0);
    assertEquals(redirectCancels, 1);
  } finally {
    globalThis.fetch = origFetch;
  }

  // 4. Near-2083 URL-length boundary controls (method-insensitive & method-sensitive authorizer + fixed POST parity).
  const lengthRunning = await createService(
    os.router({
      echo: os.echo.handler(({ input, context }) => ({
        text: input.text,
        method: (context as { request: Request }).request.method,
        appId: 'len',
      })),
      echoPost: os.echoPost.handler(({ input, context }) => ({
        text: input.text,
        appId: 'len',
        method: (context as { request: Request }).request.method,
      })),
      feed: os.feed.handler(async function* () {
        yield withEventMeta({ appId: 'len', seq: 1, lastEventId: null }, { id: 'l-1' });
      }),
    }),
    { name: 'echo' },
  )
    .withContext((c) => ({ request: c.req.raw }))
    .withRPC({ rpcPath })
    .serve({ port: 0, hostname: 'localhost', handleSignals: false });

  const msRunning = await createService(
    os.router({
      echo: os.echo.handler(({ input, context }) => ({
        text: input.text,
        method: (context as { request: Request }).request.method,
        appId: 'ms',
      })),
      echoPost: os.echoPost.handler(({ input, context }) => ({
        text: input.text,
        appId: 'ms',
        method: (context as { request: Request }).request.method,
      })),
      feed: os.feed.handler(async function* () {
        yield withEventMeta({ appId: 'ms', seq: 1, lastEventId: null }, { id: 'm-1' });
      }),
    }),
    { name: 'echo' },
  )
    .withContext((c) => ({ request: c.req.raw }))
    .withAuthn({
      authenticator: createStaticCredentialAuthenticator({
        credentials: {
          'tok-ms': { subject: 'reader', scopes: ['echo:read'], roles: [] },
        },
      }),
    })
    .withAuthz({
      authorizer: {
        authorize(req) {
          return req.method === 'GET'
            ? { allow: true }
            : { allow: false, reason: 'method_not_get' };
        },
      },
    })
    .withRPC({ rpcPath })
    .serve({ port: 0, hostname: 'localhost', handleSignals: false });

  try {
    const emptyQueryLen =
      `?data=${encodeURIComponent(JSON.stringify({ json: { text: '' } }))}`.length;
    const shortHttpOrigin = `http://localhost:${lengthRunning.addr.port}`;
    const payload = 'a'.repeat(
      2083 - (shortHttpOrigin.length + rpcPath.length + '/echo'.length + emptyQueryLen) - 1,
    );

    const httpLenClient = createServiceClient({
      contract: controlContract,
      serviceName: 'echo',
      propagateTraceContext: false,
      resolveServiceUrl: () => shortHttpOrigin,
    });
    const inProcLenClient = createInProcessServiceClient({
      contract: controlContract,
      serviceName: 'echo',
      propagateTraceContext: false,
      app: lengthRunning.app,
    });
    const httpLenOut = await httpLenClient.echo({ text: payload });
    const inProcLenOut = await inProcLenClient.echo({ text: payload });
    assertEquals(httpLenOut.text, inProcLenOut.text);
    assertEquals(httpLenOut.method, 'GET');
    assertEquals(inProcLenOut.method, 'POST');

    const msOrigin = `http://localhost:${msRunning.addr.port}`;
    const msPayload = 'b'.repeat(
      2083 - (msOrigin.length + rpcPath.length + '/echo'.length + emptyQueryLen) - 1,
    );

    const msHttp = createServiceClient({
      contract: controlContract,
      serviceName: 'echo',
      propagateTraceContext: false,
      resolveServiceUrl: () => msOrigin,
      contributions: [bearerContrib] as const,
    });
    const msInProc = createInProcessServiceClient({
      contract: controlContract,
      serviceName: 'echo',
      propagateTraceContext: false,
      app: msRunning.app,
      contributions: [bearerContrib] as const,
    });
    const msHttpRes = await safe(
      msHttp.echo({ text: msPayload }, { context: { token: 'tok-ms' } }),
    );
    const msInProcRes = await safe(
      msInProc.echo({ text: msPayload }, { context: { token: 'tok-ms' } }),
    );
    assertEquals(msHttpRes.isSuccess, true);
    assertEquals(msInProcRes.isSuccess, false);
    if (!msInProcRes.isSuccess) {
      assertEquals((msInProcRes.error as { status?: number }).status, 403);
    }

    // Holding verb constant via transportPolicy.method (() => 'POST') restores exact parity.
    const fixedHttp = createServiceClient({
      contract: controlContract,
      serviceName: 'echo',
      propagateTraceContext: false,
      resolveServiceUrl: () => msOrigin,
      transportPolicy: { method: () => 'POST' },
      contributions: [bearerContrib] as const,
    });
    const fixedInProc = createInProcessServiceClient({
      contract: controlContract,
      serviceName: 'echo',
      propagateTraceContext: false,
      app: msRunning.app,
      transportPolicy: { method: () => 'POST' },
      contributions: [bearerContrib] as const,
    });
    const fixedHttpRes = await safe(
      fixedHttp.echo({ text: msPayload }, { context: { token: 'tok-ms' } }),
    );
    const fixedInProcRes = await safe(
      fixedInProc.echo({ text: msPayload }, { context: { token: 'tok-ms' } }),
    );
    assertEquals(fixedHttpRes.isSuccess, false);
    assertEquals(fixedInProcRes.isSuccess, false);
    if (!fixedHttpRes.isSuccess && !fixedInProcRes.isSuccess) {
      assertEquals((fixedHttpRes.error as { status?: number }).status, 403);
      assertEquals((fixedInProcRes.error as { status?: number }).status, 403);
    }
  } finally {
    await lengthRunning.stop();
    await msRunning.stop();
  }

  // 5. withRateLimit boundary: default socket-keyed separate buckets vs logical-key shared 429 quota.
  const principalContrib = defineSdkClientContribution<{ principal: string }>()({
    protocol: { family: 'netscript.sdk-client', major: 1 },
    id: 'parity:principal',
    context: { principal: 'required' },
    headerKeys: ['x-principal'],
    responseCache: { mode: 'direct-only' },
    prepare: ({ context }) => ({ headers: { 'x-principal': context.principal } }),
  });

  const defaultRlRunning = await createService(
    os.router({
      echo: os.echo.handler(({ input, context }) => ({
        text: input.text,
        method: (context as { request: Request }).request.method,
        appId: 'rl-default',
      })),
      echoPost: os.echoPost.handler(({ input, context }) => ({
        text: input.text,
        appId: 'rl-default',
        method: (context as { request: Request }).request.method,
      })),
      feed: os.feed.handler(async function* () {
        yield withEventMeta({ appId: 'rl-default', seq: 1, lastEventId: null }, { id: 'r-1' });
      }),
    }),
    { name: 'echo' },
  )
    .withContext((c) => ({ request: c.req.raw }))
    .withRateLimit({
      routes: [`${rpcPath}/*`],
      limit: 1,
      windowMs: 60_000,
      store: createMemoryRateLimitStore(),
    })
    .withRPC({ rpcPath })
    .serve({ port: 0, hostname: 'localhost', handleSignals: false });

  const logicalRlRunning = await createService(
    os.router({
      echo: os.echo.handler(({ input, context }) => ({
        text: input.text,
        method: (context as { request: Request }).request.method,
        appId: 'rl-logical',
      })),
      echoPost: os.echoPost.handler(({ input, context }) => ({
        text: input.text,
        appId: 'rl-logical',
        method: (context as { request: Request }).request.method,
      })),
      feed: os.feed.handler(async function* () {
        yield withEventMeta({ appId: 'rl-logical', seq: 1, lastEventId: null }, { id: 'r-2' });
      }),
    }),
    { name: 'echo' },
  )
    .withContext((c) => ({ request: c.req.raw }))
    .withRateLimit({
      routes: [`${rpcPath}/*`],
      limit: 1,
      windowMs: 60_000,
      store: createMemoryRateLimitStore(),
      key: (c) => c.req.header('x-principal') ?? 'anon',
    })
    .withRPC({ rpcPath })
    .serve({ port: 0, hostname: 'localhost', handleSignals: false });

  try {
    // Default socket-keyed rate limit buckets HTTP and in-process separately.
    const defHttp = createServiceClient({
      contract: controlContract,
      serviceName: 'echo',
      propagateTraceContext: false,
      resolveServiceUrl: () => `http://localhost:${defaultRlRunning.addr.port}`,
    });
    const defInProc = createInProcessServiceClient({
      contract: controlContract,
      serviceName: 'echo',
      propagateTraceContext: false,
      app: defaultRlRunning.app,
    });

    assertEquals((await safe(defHttp.echoPost({ text: '1' }))).isSuccess, true);
    const defHttp2 = await safe(defHttp.echoPost({ text: '2' }));
    assertEquals(defHttp2.isSuccess, false);
    if (!defHttp2.isSuccess) assertEquals((defHttp2.error as { status?: number }).status, 429);

    assertEquals((await safe(defInProc.echoPost({ text: '3' }))).isSuccess, true);
    const defInProc2 = await safe(defInProc.echoPost({ text: '4' }));
    assertEquals(defInProc2.isSuccess, false);
    if (!defInProc2.isSuccess) assertEquals((defInProc2.error as { status?: number }).status, 429);

    // Logical-key rate limit shares exact quota across HTTP and in-process (429 + Retry-After).
    const logHttp = createServiceClient({
      contract: controlContract,
      serviceName: 'echo',
      propagateTraceContext: false,
      resolveServiceUrl: () => `http://localhost:${logicalRlRunning.addr.port}`,
      contributions: [principalContrib] as const,
    });
    const logInProc = createInProcessServiceClient({
      contract: controlContract,
      serviceName: 'echo',
      propagateTraceContext: false,
      app: logicalRlRunning.app,
      contributions: [principalContrib] as const,
    });

    assertEquals(
      (await safe(logHttp.echoPost({ text: '1' }, { context: { principal: 'user-42' } })))
        .isSuccess,
      true,
    );
    const shared429 = await safe(
      logInProc.echoPost({ text: '2' }, { context: { principal: 'user-42' } }),
    );
    assertEquals(shared429.isSuccess, false);
    if (!shared429.isSuccess) assertEquals((shared429.error as { status?: number }).status, 429);
    // Distinct logical caller still succeeds.
    assertEquals(
      (await safe(logInProc.echoPost({ text: '3' }, { context: { principal: 'user-99' } })))
        .isSuccess,
      true,
    );

    // Direct response header check confirms Retry-After is present on the logical 429.
    const raw429 = await logicalRlRunning.app.fetch(
      new Request(`https://echo.in-process.localhost${rpcPath}/echoPost`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-principal': 'user-42' },
        body: JSON.stringify({ json: { text: 'retry-after-check' } }),
      }),
    );
    assertEquals(raw429.status, 429);
    const retryAfter = raw429.headers.get('retry-after');
    assert(retryAfter !== null && Number(retryAfter) > 0);
    await raw429.body?.cancel();
  } finally {
    await defaultRlRunning.stop();
    await logicalRlRunning.stop();
    resetInProcessRootSnapshotForTest();
  }
});
