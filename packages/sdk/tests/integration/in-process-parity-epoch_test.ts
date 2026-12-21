import { accessMeta, routeMeta } from '@netscript/contracts';
import { assert, assertEquals, assertNotEquals } from '@std/assert';
import { eventIterator, oc } from '@orpc/contract';
import { implement, withEventMeta } from '@orpc/server';
import { z } from 'zod';
import { createBearerSdkClientContribution } from '../../../../packages/plugin-auth-core/src/sdk/bearer-contribution.ts';
import { createService } from '@netscript/service';
import { createInstallationSecret } from '@netscript/service/internal-credential';
import { buildServiceRpcPath } from '@netscript/service/rpc-path';
import {
  createInternalCredentialSdkClientContribution,
  createServiceClient,
  defineSdkClientContribution,
  safe,
  SdkClientContributionError,
  type SdkClientTransportDescriptor,
} from '../../src/client/mod.ts';
import {
  captureInProcessRootSnapshot,
  createInProcessServiceClient,
  createInProcessServiceRegistry,
  type InProcessServiceApp,
} from '../../src/in-process/mod.ts';
import { resetInProcessRootSnapshotForTest } from '../../src/in-process/root-snapshot.ts';

function deferred<T = void>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const controlContract = {
  echo: oc
    .meta(routeMeta({ method: 'GET' }))
    .meta(accessMeta({ authentication: 'required' }))
    .input(z.object({ text: z.string() }))
    .output(z.object({ text: z.string(), method: z.string(), appId: z.string() })),
  echoPost: oc
    .meta(routeMeta({ method: 'POST' }))
    .meta(accessMeta({ authentication: 'required' }))
    .input(z.object({ text: z.string() }))
    .output(z.object({ text: z.string(), appId: z.string(), method: z.string() })),
  feed: oc
    .meta(routeMeta({ method: 'POST' }))
    .input(z.object({ topic: z.string() }))
    .output(
      eventIterator(
        z.object({ appId: z.string(), seq: z.number(), lastEventId: z.string().nullable() }),
      ),
    ),
};

Deno.test('Gate 2 credentials & origins: bearer + internal trust, cleartext refusal, and distinct per-service origins including unpaired UTF-16 surrogates', async () => {
  resetInProcessRootSnapshotForTest();
  captureInProcessRootSnapshot();

  const os = implement(controlContract);
  const rpcPath = buildServiceRpcPath({ routerName: 'echo' });

  const bearerContrib = createBearerSdkClientContribution<{ token: string }>({
    context: { token: 'required' },
    resolveCredential: ({ context }) => context.token,
    responseCache: { mode: 'direct-only' },
  });
  const internalContrib = createInternalCredentialSdkClientContribution({
    service: 'echo',
    secret: await createInstallationSecret('s'.repeat(32)),
  });

  // Cleartext non-loopback HTTP refusal negative control.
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
  assert(typeof internalAuthHeader === 'string' && internalAuthHeader.startsWith('Bearer '));

  // Per-service origin isolation observed by an origin-scoped contribution (incl. 3-name surrogate control).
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

  const serviceNames = [
    'echo',
    'billing',
    'echo_v2',
    '\uD800',
    '\uD801',
    '\uFFFD',
  ];
  for (const svcName of serviceNames) {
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
  for (const hashedOrigin of observedOrigins.slice(2)) {
    assert(
      hashedOrigin.startsWith('https://x-') && hashedOrigin.endsWith('.in-process.localhost'),
      hashedOrigin,
    );
  }
  assertEquals(new Set(observedOrigins).size, serviceNames.length);
  resetInProcessRootSnapshotForTest();
});

Deno.test('Gate 2 epoch lifecycle: mid-epoch replace race, retained descriptors across success/fail/in-flight-abort, unary retry pinning, and contributed + zero-contribution stream reconnect', async () => {
  resetInProcessRootSnapshotForTest();
  captureInProcessRootSnapshot();

  const os = implement(controlContract);
  const rpcPath = buildServiceRpcPath({ routerName: 'echo' });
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

  const retainedByKind: Record<string, SdkClientTransportDescriptor[]> = {
    success: [],
    fail: [],
    'in-flight-abort': [],
  };
  const prepEntered = deferred<void>();
  const prepRelease = deferred<void>();
  const abortPrepEntered = deferred<void>();
  let prepareCalls = 0;

  const retainingContrib = defineSdkClientContribution<{
    tag: string;
    pause?: boolean;
    failPrepare?: boolean;
    waitAbort?: boolean;
  }>()({
    protocol: { family: 'netscript.sdk-client', major: 1 },
    id: 'parity:retaining-auth',
    context: {
      tag: 'required',
      pause: 'optional',
      failPrepare: 'optional',
      waitAbort: 'optional',
    },
    headerKeys: ['authorization'],
    responseCache: { mode: 'direct-only' },
    async prepare({ context, transport, signal }) {
      prepareCalls += 1;
      if (context.failPrepare) {
        retainedByKind.fail.push(transport);
        throw new Error('intentional-prepare-failure');
      }
      if (context.waitAbort) {
        retainedByKind['in-flight-abort'].push(transport);
        abortPrepEntered.resolve();
        await new Promise<never>((_resolve, reject) => {
          if (signal?.aborted) {
            reject(signal.reason);
            return;
          }
          signal?.addEventListener('abort', () => reject(signal.reason), { once: true });
        });
      }
      retainedByKind.success.push(transport);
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

  // (a) Mid-epoch replacement race during async prepare().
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

  // (b) Retained-descriptor control across success, throwing prepare(), and IN-FLIGHT aborted prepare().
  registry.register('echo', app1, { replace: true });
  const prepFail = await safe(
    pinnedClient.echo({ text: 'fail' }, { context: { tag: 'fail', failPrepare: true } }),
  );
  assertEquals(prepFail.isSuccess, false);

  const inFlightAbortCtrl = new AbortController();
  const inFlightAbortCall = safe(
    pinnedClient.echo(
      { text: 'abort-in-flight' },
      { context: { tag: 'abort', waitAbort: true, signal: inFlightAbortCtrl.signal } },
    ),
  );
  await abortPrepEntered.promise;
  inFlightAbortCtrl.abort(new Error('abort-during-prepare'));
  const prepAbort = await inFlightAbortCall;
  assertEquals(prepAbort.isSuccess, false);
  if (!prepAbort.isSuccess) {
    assert(String(prepAbort.error).includes('abort-during-prepare'));
  }

  // Replace app1 so only retained descriptors remain held by user code.
  registry.register('echo', app2, { replace: true });
  assertEquals(registry.resolve('echo'), app2);
  assert(retainedByKind.success.length >= 2);
  assertEquals(retainedByKind.fail.length, 1);
  assertEquals(retainedByKind['in-flight-abort'].length, 1);
  for (
    const descriptor of [
      ...retainedByKind.success,
      ...retainedByKind.fail,
      ...retainedByKind['in-flight-abort'],
    ]
  ) {
    assertEquals(Object.isFrozen(descriptor), true);
    assertEquals(Object.getOwnPropertySymbols(descriptor).length, 0);
    assertEquals(Object.keys(descriptor).sort(), [
      'inProcess',
      'kind',
      'origin',
      'rpcPath',
      'secure',
    ]);
    assertEquals(descriptor.inProcess, true);
  }

  // (c) Real shared-link unary retry stays pinned to app1 across mid-retry { replace: true }.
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

  // (d) Real shared-link eventIterator reconnect re-resolves app2 and re-prepares headers.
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

  // (e) Zero-contribution registry eventIterator reconnect ALSO re-resolves app2.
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

  resetInProcessRootSnapshotForTest();
});
