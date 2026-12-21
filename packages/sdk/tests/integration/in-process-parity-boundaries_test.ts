import { accessMeta, routeMeta } from '@netscript/contracts';
import { assert, assertEquals } from '@std/assert';
import { oc } from '@orpc/contract';
import { implement } from '@orpc/server';
import { z } from 'zod';
import { createBearerSdkClientContribution } from '../../../../packages/plugin-auth-core/src/sdk/bearer-contribution.ts';
import { createService } from '@netscript/service';
import { createStaticCredentialAuthenticator } from '@netscript/service/auth';
import { createMemoryRateLimitStore } from '@netscript/service/rate-limit';
import { buildServiceRpcPath } from '@netscript/service/rpc-path';
import { createServiceClient, defineSdkClientContribution, safe } from '../../src/client/mod.ts';
import {
  captureInProcessRootSnapshot,
  createInProcessServiceClient,
  createInProcessTransport,
  InProcessServiceError,
} from '../../src/in-process/mod.ts';
import { createInProcessFetch } from '../../src/in-process/fetch-adapter.ts';
import { resetInProcessRootSnapshotForTest } from '../../src/in-process/root-snapshot.ts';
import { defineServices } from '../../src/presets/mod.ts';

const boundaryContract = {
  echo: oc
    .meta(routeMeta({ method: 'GET' }))
    .meta(accessMeta({ authentication: 'required' }))
    .input(z.object({ text: z.string() }))
    .output(z.object({ text: z.string(), length: z.number(), appId: z.string() })),
  echoPost: oc
    .meta(routeMeta({ method: 'POST' }))
    .meta(accessMeta({ authentication: 'required' }))
    .input(z.object({ text: z.string() }))
    .output(z.object({ text: z.string(), appId: z.string() })),
};

Deno.test('Gate 2 boundaries: redirect refusal, near-2083 URL-length decoded-body & cache-key parity, and withRateLimit 429 + Retry-After across both transports', async () => {
  resetInProcessRootSnapshotForTest();
  captureInProcessRootSnapshot();

  const os = implement(boundaryContract);
  const rpcPath = buildServiceRpcPath({ routerName: 'echo' });
  const bearerContrib = createBearerSdkClientContribution<{ token: string }>({
    context: { token: 'required' },
    resolveCredential: ({ context }) => context.token,
    responseCache: { mode: 'direct-only' },
  });

  // 1. Redirect refusal through createInProcessServiceClient (0 global fetch, 1 body cancel).
  let redirectCancels = 0;
  let outboundFetchCalls = 0;
  const origFetch = globalThis.fetch;
  globalThis.fetch = ((...args: Parameters<typeof fetch>) => {
    outboundFetchCalls += 1;
    return origFetch(...args);
  }) as typeof fetch;
  try {
    const redirectClient = createInProcessServiceClient({
      contract: boundaryContract,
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

  // 2. Near-2083 URL-length boundary controls (method-insensitive decoded-body + cache-key parity,
  //    plus method-sensitive GET-only 403 divergence and transportPolicy.method POST parity).
  const observedLengthMethods: string[] = [];
  const lengthRunning = await createService(
    os.router({
      echo: os.echo.handler(({ input, context }) => {
        observedLengthMethods.push((context as { request: Request }).request.method);
        return { text: input.text, length: input.text.length, appId: 'len' };
      }),
      echoPost: os.echoPost.handler(({ input }) => ({ text: input.text, appId: 'len' })),
    }),
    { name: 'echo' },
  )
    .withContext((c) => ({ request: c.req.raw }))
    .withRPC({ rpcPath })
    .serve({ port: 0, hostname: 'localhost', handleSignals: false });

  const msRunning = await createService(
    os.router({
      echo: os.echo.handler(({ input }) => ({
        text: input.text,
        length: input.text.length,
        appId: 'ms',
      })),
      echoPost: os.echoPost.handler(({ input }) => ({ text: input.text, appId: 'ms' })),
    }),
    { name: 'echo' },
  )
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

    const envKey = 'services__echo__http__0';
    const prevEnv = Deno.env.get(envKey);
    Deno.env.set(envKey, shortHttpOrigin);
    try {
      const httpServices = defineServices({
        echo: {
          contract: boundaryContract,
          serviceName: 'echo',
          propagateTraceContext: false,
        },
      });
      const inProcServices = defineServices({
        echo: {
          contract: boundaryContract,
          serviceName: 'echo',
          propagateTraceContext: false,
          transport: createInProcessTransport({ app: lengthRunning.app }),
        },
      });

      const httpLenOut = await httpServices.clients.echo.echo({ text: payload });
      const inProcLenOut = await inProcServices.clients.echo.echo({ text: payload });
      assertEquals(observedLengthMethods, ['GET', 'POST']);
      // Full decoded response and cache keys stay byte-identical despite overflow verb fallback.
      assertEquals(httpLenOut, inProcLenOut);
      assertEquals(JSON.stringify(httpLenOut), JSON.stringify(inProcLenOut));
      assertEquals(
        httpServices.queries.echo.echo.key({ text: payload }),
        inProcServices.queries.echo.echo.key({ text: payload }),
      );
      assertEquals(
        httpServices.queryUtils.echo.echo.queryKey({ input: { text: payload } }),
        inProcServices.queryUtils.echo.echo.queryKey({ input: { text: payload } }),
      );
    } finally {
      if (prevEnv === undefined) Deno.env.delete(envKey);
      else Deno.env.set(envKey, prevEnv);
    }

    const msOrigin = `http://localhost:${msRunning.addr.port}`;
    const msPayload = 'b'.repeat(
      2083 - (msOrigin.length + rpcPath.length + '/echo'.length + emptyQueryLen) - 1,
    );

    const msHttp = createServiceClient({
      contract: boundaryContract,
      serviceName: 'echo',
      propagateTraceContext: false,
      resolveServiceUrl: () => msOrigin,
      contributions: [bearerContrib] as const,
    });
    const msInProc = createInProcessServiceClient({
      contract: boundaryContract,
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
      contract: boundaryContract,
      serviceName: 'echo',
      propagateTraceContext: false,
      resolveServiceUrl: () => msOrigin,
      transportPolicy: { method: () => 'POST' },
      contributions: [bearerContrib] as const,
    });
    const fixedInProc = createInProcessServiceClient({
      contract: boundaryContract,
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

  // 3. withRateLimit boundary: default socket-keyed separate buckets vs logical-key shared quota
  //    with 429 + Retry-After observed across BOTH HTTP and in-process transports.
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
      echo: os.echo.handler(({ input }) => ({
        text: input.text,
        length: input.text.length,
        appId: 'rl-default',
      })),
      echoPost: os.echoPost.handler(({ input }) => ({ text: input.text, appId: 'rl-default' })),
    }),
    { name: 'echo' },
  )
    .withRateLimit({
      routes: [`${rpcPath}/*`],
      limit: 1,
      windowMs: 60_000,
      store: createMemoryRateLimitStore(),
    })
    .withRPC({ rpcPath })
    .serve({ port: 0, hostname: 'localhost', handleSignals: false });

  const logicalObserved429: Array<{ readonly status: number; readonly retryAfter: string | null }> =
    [];
  const logicalRlRunning = await createService(
    os.router({
      echo: os.echo.handler(({ input }) => ({
        text: input.text,
        length: input.text.length,
        appId: 'rl-logical',
      })),
      echoPost: os.echoPost.handler(({ input }) => ({ text: input.text, appId: 'rl-logical' })),
    }),
    { name: 'echo' },
  )
    .use(async (c, next) => {
      await next();
      if (c.res.status === 429) {
        logicalObserved429.push({
          status: c.res.status,
          retryAfter: c.res.headers.get('retry-after'),
        });
      }
    })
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
    const defHttp = createServiceClient({
      contract: boundaryContract,
      serviceName: 'echo',
      propagateTraceContext: false,
      resolveServiceUrl: () => `http://localhost:${defaultRlRunning.addr.port}`,
    });
    const defInProc = createInProcessServiceClient({
      contract: boundaryContract,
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

    const logicalHttpOrigin = `http://localhost:${logicalRlRunning.addr.port}`;
    const logHttp = createServiceClient({
      contract: boundaryContract,
      serviceName: 'echo',
      propagateTraceContext: false,
      resolveServiceUrl: () => logicalHttpOrigin,
      contributions: [principalContrib] as const,
    });
    const logInProc = createInProcessServiceClient({
      contract: boundaryContract,
      serviceName: 'echo',
      propagateTraceContext: false,
      app: logicalRlRunning.app,
      contributions: [principalContrib] as const,
    });

    // Call 1 (HTTP, user-42) consumes quota; Call 2 (in-process) & Call 3 (HTTP) both hit shared 429.
    assertEquals(
      (await safe(logHttp.echoPost({ text: '1' }, { context: { principal: 'user-42' } })))
        .isSuccess,
      true,
    );
    const inProc429 = await safe(
      logInProc.echoPost({ text: '2' }, { context: { principal: 'user-42' } }),
    );
    const http429 = await safe(
      logHttp.echoPost({ text: '3' }, { context: { principal: 'user-42' } }),
    );
    assertEquals(inProc429.isSuccess, false);
    assertEquals(http429.isSuccess, false);
    if (!inProc429.isSuccess) assertEquals((inProc429.error as { status?: number }).status, 429);
    if (!http429.isSuccess) assertEquals((http429.error as { status?: number }).status, 429);
    assertEquals(logicalObserved429.length, 2);
    for (const entry of logicalObserved429) {
      assertEquals(entry.status, 429);
      assert(entry.retryAfter !== null && Number(entry.retryAfter) > 0);
    }

    // Distinct logical caller still succeeds.
    assertEquals(
      (await safe(logInProc.echoPost({ text: '4' }, { context: { principal: 'user-99' } })))
        .isSuccess,
      true,
    );

    // Client-side response header check confirms Retry-After survives BOTH HTTP and in-process Fetch.
    const inProcFetch = createInProcessFetch(logicalRlRunning.app, 'echo');
    const httpRaw429 = await fetch(`${logicalHttpOrigin}${rpcPath}/echoPost`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-principal': 'user-42' },
      body: JSON.stringify({ json: { text: 'retry-after-http' } }),
    });
    const inProcRaw429 = await inProcFetch(`https://echo.in-process.localhost${rpcPath}/echoPost`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-principal': 'user-42' },
      body: JSON.stringify({ json: { text: 'retry-after-inproc' } }),
    });
    assertEquals(httpRaw429.status, 429);
    assertEquals(inProcRaw429.status, 429);
    const httpRetryAfter = httpRaw429.headers.get('retry-after');
    const inProcRetryAfter = inProcRaw429.headers.get('retry-after');
    assert(httpRetryAfter !== null && Number(httpRetryAfter) > 0);
    assert(inProcRetryAfter !== null && Number(inProcRetryAfter) > 0);
    await httpRaw429.body?.cancel();
    await inProcRaw429.body?.cancel();
  } finally {
    await defaultRlRunning.stop();
    await logicalRlRunning.stop();
    resetInProcessRootSnapshotForTest();
  }
});
