import { routeMeta } from '@netscript/contracts';
import { AsyncLocalStorage } from 'node:async_hooks';
import { assert, assertEquals, assertNotEquals } from '@std/assert';
import { oc } from '@orpc/contract';
import { implement } from '@orpc/server';
import { z } from 'zod';
import { context as otelContext, propagation, trace } from 'npm:@opentelemetry/api@^1.9.1';
import { AsyncLocalStorageContextManager } from 'npm:@opentelemetry/context-async-hooks@^3.2.0';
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
import { createService } from '@netscript/service';
import {
  createScopeAuthorizer,
  createStaticCredentialAuthenticator,
} from '@netscript/service/auth';
import { buildServiceRpcPath } from '@netscript/service/rpc-path';
import { CacheQuery, resetCacheProvider, setCacheProvider } from '../../src/cache/mod.ts';
import {
  createServiceClient,
  defineSdkClientContribution,
  isDefinedError,
  safe,
} from '../../src/client/mod.ts';
import {
  captureInProcessRootSnapshot,
  createInProcessServiceClient,
  createInProcessTransport,
} from '../../src/in-process/mod.ts';
import { resetInProcessRootSnapshotForTest } from '../../src/in-process/root-snapshot.ts';
import { defineServices } from '../../src/presets/mod.ts';
import { MemoryCacheStore } from '../test-helpers.ts';

const vaultContract = {
  readSecret: oc
    .meta(routeMeta({ method: 'GET' }))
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

Deno.test('Gate 1 core: single ServiceApp HTTP-vs-in-process parity (path, A/B, 401/403, defined error, tracing, logger/ALS detachment, cache & queryUtils & direct-only)', async () => {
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
