import { routeMeta } from '@netscript/contracts';
import { assert, assertEquals, assertNotEquals, assertRejects, assertThrows } from '@std/assert';
import { oc } from '@orpc/contract';
import { z } from 'zod';
import {
  createServiceClient,
  defineSdkClientContribution,
  type ServiceClientTransport,
} from '../../src/client/mod.ts';
import { getServiceClientContributionRuntime } from '../../src/internal/client-contributions/cache-policy.ts';
import {
  clearInProcessServices,
  createInProcessServiceClient,
  createInProcessServiceRegistry,
  createInProcessTransport,
  type InProcessServiceApp,
  InProcessServiceError,
  registerInProcessService,
  resolveInProcessService,
  unregisterInProcessService,
} from '../../src/in-process/mod.ts';
import {
  resetInProcessRootSnapshotForTest,
  resolveInProcessOrigin,
} from '../../src/in-process/root-snapshot.ts';
import { attachSdkClientTransportFactory } from '../../src/internal/client-transport-symbol.ts';

const echoContract = {
  ping: oc
    .meta(routeMeta({ method: 'POST', path: '/ping' }))
    .input(z.object({ msg: z.string() }))
    .output(z.object({ pong: z.string() })),
};

const okApp: InProcessServiceApp = {
  fetch: () => Response.json({ json: { pong: 'ok' } }),
};

const altApp: InProcessServiceApp = {
  fetch: () => Response.json({ json: { pong: 'alt' } }),
};

Deno.test('default process-scoped registry enforces duplicate, replace, unregister, clear, and invalid guards', () => {
  clearInProcessServices();
  try {
    registerInProcessService('orders', okApp);
    assertEquals(resolveInProcessService('orders'), okApp);

    const dupErr = assertThrows(
      () => registerInProcessService('orders', altApp),
      InProcessServiceError,
    );
    assertEquals(dupErr.code, 'IN_PROCESS_SERVICE_DUPLICATE');
    assertEquals(dupErr.serviceName, 'orders');
    assert(dupErr.message.includes('orders'));

    registerInProcessService('orders', altApp, { replace: true });
    assertEquals(resolveInProcessService('orders'), altApp);

    assertEquals(unregisterInProcessService('orders'), true);
    assertEquals(unregisterInProcessService('orders'), false);

    const missingErr = assertThrows(
      () => resolveInProcessService('orders'),
      InProcessServiceError,
    );
    assertEquals(missingErr.code, 'IN_PROCESS_SERVICE_NOT_FOUND');
    assertEquals(missingErr.serviceName, 'orders');
    assert(missingErr.message.includes('orders'));

    registerInProcessService('billing', okApp);
    clearInProcessServices();
    const afterClear = assertThrows(
      () => resolveInProcessService('billing'),
      InProcessServiceError,
    );
    assertEquals(afterClear.code, 'IN_PROCESS_SERVICE_NOT_FOUND');
  } finally {
    clearInProcessServices();
  }
});

Deno.test('scoped registries isolate lookups and validate service names and app shapes', () => {
  const regA = createInProcessServiceRegistry();
  const regB = createInProcessServiceRegistry();

  regA.register('orders', okApp);
  regB.register('orders', altApp);

  assertEquals(regA.has('orders'), true);
  assertEquals(regB.has('orders'), true);
  assertEquals(regA.resolve('orders'), okApp);
  assertEquals(regB.resolve('orders'), altApp);

  regA.clear();
  assertEquals(regA.has('orders'), false);
  assertEquals(regB.resolve('orders'), altApp);

  for (const badName of ['', ' ', ' orders', 'orders ', '\torders\n', 123 as unknown as string]) {
    const regErr = assertThrows(
      () => regA.register(badName, okApp),
      InProcessServiceError,
    );
    assertEquals(regErr.code, 'IN_PROCESS_SERVICE_INVALID');

    const resErr = assertThrows(
      () => regA.resolve(badName),
      InProcessServiceError,
    );
    assertEquals(resErr.code, 'IN_PROCESS_SERVICE_INVALID');
  }

  for (
    const badApp of [
      null,
      undefined,
      'not-an-app',
      42,
      {},
      { fetch: 'not-a-function' },
    ] as unknown as InProcessServiceApp[]
  ) {
    const appErr = assertThrows(
      () => regA.register('orders', badApp),
      InProcessServiceError,
    );
    assertEquals(appErr.code, 'IN_PROCESS_SERVICE_INVALID');
    assertEquals(appErr.serviceName, 'orders');
  }
});

Deno.test('missing registry service fails with IN_PROCESS_SERVICE_NOT_FOUND before contribution prepare()', async () => {
  let prepareCalls = 0;
  const trackingContrib = defineSdkClientContribution<{ tag: string }>()({
    protocol: { family: 'netscript.sdk-client', major: 1 },
    id: 'test:missing-order',
    context: { tag: 'required' },
    headerKeys: ['x-tag'],
    responseCache: { mode: 'direct-only' },
    prepare: ({ context }) => {
      prepareCalls += 1;
      return { headers: { 'x-tag': context.tag } };
    },
  });

  const emptyRegistry = createInProcessServiceRegistry();
  const client = createInProcessServiceClient({
    contract: echoContract,
    serviceName: 'unregistered-service',
    registry: emptyRegistry,
    contributions: [trackingContrib] as const,
  });

  const err = await assertRejects(
    () => client.ping({ msg: 'hello' }, { context: { tag: 't1' } }),
    InProcessServiceError,
  );
  assertEquals(err.code, 'IN_PROCESS_SERVICE_NOT_FOUND');
  assertEquals(err.serviceName, 'unregistered-service');
  assert(err.message.includes('unregistered-service'));
  assertEquals(prepareCalls, 0);
});

Deno.test('construction-time validation rejects every invalid transport combination', () => {
  resetInProcessRootSnapshotForTest();
  const registry = createInProcessServiceRegistry();

  // 1. Non-object or invalid transport kind -> TypeError naming http and in-process.
  for (
    const malformed of [
      null,
      42,
      'in-process',
      [],
      new Map(),
      {},
      { kind: 'websocket' },
    ] as unknown as ServiceClientTransport[]
  ) {
    const err = assertThrows(
      () =>
        createServiceClient({
          contract: echoContract,
          serviceName: 'echo',
          transport: malformed,
        }),
      TypeError,
    );
    assert(err.message.includes('http') && err.message.includes('in-process'), err.message);
  }

  // 2. Hand-constructed { kind: 'in-process' } lacking internal factory symbol -> TypeError.
  const forgedErr = assertThrows(
    () =>
      createServiceClient({
        contract: echoContract,
        serviceName: 'echo',
        transport: { kind: 'in-process', mode: 'direct' },
      }),
    TypeError,
  );
  assert(
    forgedErr.message.includes('createInProcessTransport') &&
      forgedErr.message.includes('createInProcessServiceClient'),
    forgedErr.message,
  );

  // 3. createInProcessTransport with both app and registry -> TypeError.
  assertThrows(
    () =>
      createInProcessTransport(
        {
          app: okApp,
          registry,
        } as unknown as Parameters<typeof createInProcessTransport>[0],
      ),
    TypeError,
  );

  // 4. createInProcessTransport with invalid app -> InProcessServiceError(IN_PROCESS_SERVICE_INVALID).
  for (const invalidApp of [null, {}, { fetch: 123 }] as unknown as InProcessServiceApp[]) {
    const err = assertThrows(
      () => createInProcessTransport({ app: invalidApp }),
      InProcessServiceError,
    );
    assertEquals(err.code, 'IN_PROCESS_SERVICE_INVALID');
  }

  // 5. createInProcessTransport with invalid registry -> TypeError.
  for (
    const invalidRegistry of [
      null,
      {},
      { resolve: 'nope' },
    ] as unknown as Parameters<typeof createInProcessTransport>[0][]
  ) {
    assertThrows(
      () =>
        createInProcessTransport(
          {
            registry: invalidRegistry,
          } as unknown as Parameters<typeof createInProcessTransport>[0],
        ),
      TypeError,
    );
  }

  // 6. transport.kind === 'in-process' combined with resolveServiceUrl -> TypeError.
  assertThrows(
    () =>
      createServiceClient({
        contract: echoContract,
        serviceName: 'echo',
        transport: createInProcessTransport({ app: okApp }),
        resolveServiceUrl: () => 'http://localhost:9999',
      }),
    TypeError,
  );

  // 7. transport.kind === 'http' with unexpected app, registry, or mode fields -> TypeError.
  for (
    const badHttp of [
      { kind: 'http', app: okApp },
      { kind: 'http', registry },
      { kind: 'http', mode: 'direct' },
      { kind: 'http', app: undefined },
    ] as unknown as ServiceClientTransport[]
  ) {
    assertThrows(
      () =>
        createServiceClient({
          contract: echoContract,
          serviceName: 'echo',
          transport: badHttp,
        }),
      TypeError,
    );
  }

  // 8. createInProcessServiceClient rejects mutually exclusive app + registry, invalid app, and resolveServiceUrl.
  assertThrows(
    () =>
      createInProcessServiceClient(
        {
          contract: echoContract,
          serviceName: 'echo',
          app: okApp,
          registry,
        } as unknown as Parameters<typeof createInProcessServiceClient>[0],
      ),
    TypeError,
  );
  const badClientAppErr = assertThrows(
    () =>
      createInProcessServiceClient({
        contract: echoContract,
        serviceName: 'echo',
        app: {} as unknown as InProcessServiceApp,
      }),
    InProcessServiceError,
  );
  assertEquals(badClientAppErr.code, 'IN_PROCESS_SERVICE_INVALID');
  assertThrows(
    () =>
      createInProcessServiceClient(
        {
          contract: echoContract,
          serviceName: 'echo',
          app: okApp,
          resolveServiceUrl: () => 'http://localhost:9999',
        } as unknown as Parameters<typeof createInProcessServiceClient>[0],
      ),
    TypeError,
  );

  // Valid explicit HTTP literal { kind: 'http' } succeeds cleanly.
  const explicitHttpClient = createServiceClient({
    contract: echoContract,
    serviceName: 'echo',
    transport: { kind: 'http' },
  });
  assert(explicitHttpClient !== undefined);

  // Frozen transport handle exposes expected diagnostic properties and zero enumerable symbols.
  const directHandle = createInProcessTransport({ app: okApp });
  assertEquals(Object.isFrozen(directHandle), true);
  assertEquals(directHandle, { kind: 'in-process', mode: 'direct' });
  assertEquals(Object.keys(directHandle), ['kind', 'mode']);

  const registryHandle = createInProcessTransport({ registry });
  assertEquals(Object.isFrozen(registryHandle), true);
  assertEquals(registryHandle, { kind: 'in-process', mode: 'registry' });
});

Deno.test('resolveInProcessOrigin maps distinct service names (including x-, xn--, and >63 chars) to collision-free .in-process.localhost origins', () => {
  const echo = resolveInProcessOrigin('echo');
  const billing = resolveInProcessOrigin('billing');
  const singleChar = resolveInProcessOrigin('a');
  const upperOrders = resolveInProcessOrigin('Orders');
  const underscored = resolveInProcessOrigin('echo_v2');
  const reservedPrefix = resolveInProcessOrigin('x-echo');
  const invalidPunycode = resolveInProcessOrigin('xn--zzzz');
  const validPunycode = resolveInProcessOrigin('xn--bcher-kva');
  const longName = resolveInProcessOrigin('a'.repeat(80));
  const surrogateHigh1 = resolveInProcessOrigin('\uD800');
  const surrogateHigh2 = resolveInProcessOrigin('\uD801');
  const replacementChar = resolveInProcessOrigin('\uFFFD');

  assertEquals(echo.origin, 'https://echo.in-process.localhost');
  assertEquals(billing.origin, 'https://billing.in-process.localhost');
  assertEquals(singleChar.origin, 'https://a.in-process.localhost');
  assert(upperOrders.hostname.startsWith('x-'));
  assert(underscored.hostname.startsWith('x-'));
  assert(reservedPrefix.hostname.startsWith('x-'));
  assert(invalidPunycode.hostname.startsWith('x-'));
  assert(validPunycode.hostname.startsWith('x-'));
  assert(longName.hostname.startsWith('x-'));
  assert(surrogateHigh1.hostname.startsWith('x-'));
  assert(surrogateHigh2.hostname.startsWith('x-'));
  assert(replacementChar.hostname.startsWith('x-'));

  // Regression: distinct unpaired UTF-16 surrogates and U+FFFD must never collide.
  assertNotEquals(surrogateHigh1.origin, surrogateHigh2.origin);
  assertNotEquals(surrogateHigh1.origin, replacementChar.origin);
  assertNotEquals(surrogateHigh2.origin, replacementChar.origin);

  const all = [
    echo,
    billing,
    singleChar,
    upperOrders,
    underscored,
    reservedPrefix,
    invalidPunycode,
    validPunycode,
    longName,
    surrogateHigh1,
    surrogateHigh2,
    replacementChar,
  ];
  assertEquals(new Set(all.map((u) => u.origin)).size, all.length);
  for (const url of all) {
    assertEquals(url.protocol, 'https:');
    assert(url.hostname.endsWith('.in-process.localhost'));
    const label = url.hostname.slice(0, -'.in-process.localhost'.length);
    assert(label.length >= 1 && label.length <= 63);
  }
  assertNotEquals(echo.origin, billing.origin);
});

Deno.test('SDK_CLIENT_TRANSPORT_FACTORY seam remains open for additive non-HTTP transports and preserves contribution runtime registration', async () => {
  const seenInputs: string[] = [];
  const customTransport = attachSdkClientTransportFactory(
    { kind: 'future-router' } as unknown as ServiceClientTransport,
    () => ({
      call(_path, input) {
        const msg = (input as { msg: string }).msg;
        seenInputs.push(msg);
        return Promise.resolve({ pong: `router:${msg}` });
      },
    }),
  );

  const directOnlyContrib = defineSdkClientContribution<{ token: string }>()({
    protocol: { family: 'netscript.sdk-client', major: 1 },
    id: 'test:seam-direct',
    context: { token: 'required' },
    headerKeys: ['authorization'],
    responseCache: { mode: 'direct-only' },
    prepare: ({ context }) => ({ headers: { authorization: `Bearer ${context.token}` } }),
  });

  const client = createServiceClient({
    contract: echoContract,
    serviceName: 'echo',
    transport: customTransport,
    contributions: [directOnlyContrib] as const,
  });

  const out = await client.ping({ msg: 'hello' }, { context: { token: 't' } });
  assertEquals(out, { pong: 'router:hello' });
  assertEquals(seenInputs, ['hello']);
  assertEquals(getServiceClientContributionRuntime(client)?.directOnly, true);
});
