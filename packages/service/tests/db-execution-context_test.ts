import { assertEquals, assertExists, assertRejects } from '@std/assert';
import { createRouterClient, os } from '@orpc/server';
import { DbError } from '@netscript/database/contracts';
import type { DbHealthPort } from '@netscript/database/ports';
import { currentDbExecutionContext, withDbExecutionContext } from '@netscript/database/runtime';
import { createService, createServicePreset, healthChecks } from '../mod.ts';
import type { AuthenticatorPort, Principal } from '../src/auth/types.ts';
import { createDatabaseConnectivityStartupHook } from '../src/diagnostics/database-connectivity.ts';
import {
  disconnectServiceDatabases,
  registerServiceDatabases,
  type ServiceDatabaseResource,
} from '../src/builder/service-resources.ts';
import { getStartedServiceInternals } from '../src/runtime/started-service.ts';

function staticAuth(tokenMap: Record<string, Principal>): AuthenticatorPort {
  return {
    authenticate(req) {
      const auth = req.headers().get('authorization');
      const token = auth?.startsWith('Bearer ') ? auth.slice(7) : undefined;
      const principal = token ? tokenMap[token] : undefined;
      return Promise.resolve(
        principal ? { ok: true, principal: { ...principal } } : { ok: false, reason: 'invalid' },
      );
    },
  };
}

Deno.test('DbHealthPort works with healthChecks.database, startup hook, withDatabase, and stop() disposal', async () => {
  let closed = 0;
  let healthy = true;
  const db: DbHealthPort & { close(): Promise<void> } = {
    checkHealth() {
      return Promise.resolve(
        healthy
          ? { target: 'primary', healthy: true, durationMs: 3 }
          : { target: 'primary', healthy: false, code: 'db.connection.unavailable', durationMs: 5 },
      );
    },
    close() {
      closed += 1;
      return Promise.resolve();
    },
  };

  const check = healthChecks.database(db);
  assertEquals(await check.check(), { healthy: true, latency: 3 });

  healthy = false;
  assertEquals(await check.check(), {
    healthy: false,
    message: 'db.connection.unavailable',
    latency: 5,
  });

  healthy = true;
  await createDatabaseConnectivityStartupHook({ serviceName: 'orders', database: db })();

  const router = {
    ping: os.handler(() => ({ ok: true })),
  };
  const started = await createService(router, { name: 'orders' })
    .withDatabase(db)
    .withRPC()
    .withHealth()
    .start();

  try {
    const healthRes = await started.app.request('/health');
    assertEquals(healthRes.status, 200);
    const readyRes = await started.app.request('/health/ready');
    assertEquals(readyRes.status, 200);
    assertEquals(await readyRes.json(), { ready: true });

    healthy = false;
    const unhealthyReady = await started.app.request('/health/ready');
    assertEquals(unhealthyReady.status, 503);
    assertEquals(await unhealthyReady.json(), { ready: false });
  } finally {
    await started.stop();
  }
  assertEquals(closed, 1);
});

Deno.test('ServiceDatabaseResource supports close(), AsyncDisposable, and legacy $disconnect()', async () => {
  const calls: string[] = [];
  const resources = new Set<ServiceDatabaseResource>();

  const withClose = {
    close: () => {
      calls.push('close');
      return Promise.resolve();
    },
    $disconnect: () => {
      calls.push('legacy-ignored');
      return Promise.resolve();
    },
  };
  const withAsyncDispose = {
    [Symbol.asyncDispose]: () => {
      calls.push('asyncDispose');
      return Promise.resolve();
    },
  };
  const withDisconnect = {
    $disconnect: () => {
      calls.push('disconnect');
      return Promise.resolve();
    },
  };

  registerServiceDatabases(resources, { withClose, withAsyncDispose, withDisconnect });
  await disconnectServiceDatabases(resources);
  assertEquals(calls.sort(), ['asyncDispose', 'close', 'disconnect']);
});

Deno.test('dbExecutionContext binds identically across HTTP RPC, OpenAPI, createRouterClient, nested calls, and detached async iterators', async () => {
  const tenantA: Principal = {
    subject: 'user-a',
    scheme: 'bearer',
    scopes: ['orders:read'],
    roles: ['member'],
    claims: { tenantId: 'tenant-a' },
  };
  const tenantB: Principal = {
    subject: 'user-b',
    scheme: 'bearer',
    scopes: ['orders:read'],
    roles: ['member'],
    claims: { tenantId: 'tenant-b' },
  };

  let innerClient: {
    whoami: (input?: undefined) => Promise<{
      tenantId?: string;
      actorId?: string;
    }>;
  } | undefined;
  let innerClientB: {
    whoami: (input?: undefined) => Promise<{
      tenantId?: string;
      actorId?: string;
    }>;
  } | undefined;

  const router = {
    whoami: os.handler(() => {
      const ctx = currentDbExecutionContext();
      return { tenantId: ctx?.tenantId, actorId: ctx?.actorId };
    }),
    nestedSame: os.handler(async () => {
      return await innerClient!.whoami();
    }),
    nestedDifferent: os.handler(async () => {
      return await innerClientB!.whoami();
    }),
    stream: os.handler(async function* () {
      yield { duringPull: currentDbExecutionContext()?.tenantId ?? null };
    }),
  };

  const builder = createServicePreset(router, {
    name: 'orders',
    auth: {
      authn: {
        authenticator: staticAuth({ 'tok-a': tenantA, 'tok-b': tenantB }),
        allowAnonymous: ['/api/whoami-public'],
      },
    },
    dbExecutionContext: (principal) => ({
      tenantId: String(principal.claims.tenantId),
      actorId: principal.subject,
    }),
  });

  const started = await builder.start();
  try {
    // 1a. HTTP RPC
    const rpcRes = await started.app.request('/api/rpc/whoami', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-netscript-rpc-protocol': 'orpc-v2',
        authorization: 'Bearer tok-a',
      },
      body: JSON.stringify({ json: {} }),
    });
    assertEquals(rpcRes.status, 200);
    assertEquals(await rpcRes.json(), { json: { tenantId: 'tenant-a', actorId: 'user-a' } });

    // 1b. HTTP OpenAPI
    const restRes = await started.app.request('/api/whoami', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: 'Bearer tok-b',
      },
      body: JSON.stringify({}),
    });
    assertEquals(restRes.status, 200);
    assertEquals(await restRes.json(), { tenantId: 'tenant-b', actorId: 'user-b' });

    // Ambient context must be cleared after request settles
    assertEquals(currentDbExecutionContext(), undefined);

    // 2. Direct in-process createRouterClient + nested re-entrancy + mismatch fail-closed
    const internals = getStartedServiceInternals(started);
    assertExists(internals);
    const wrapped = internals.wrappedRouter as typeof router;
    innerClient = createRouterClient(wrapped, {
      context: { headers: { authorization: 'Bearer tok-a' } },
    }) as typeof innerClient;
    innerClientB = createRouterClient(wrapped, {
      context: { headers: { authorization: 'Bearer tok-b' } },
    }) as typeof innerClientB;

    const direct = await innerClient!.whoami();
    assertEquals(direct, { tenantId: 'tenant-a', actorId: 'user-a' });
    assertEquals(currentDbExecutionContext(), undefined);

    // Nested identical principal reuses active binding
    const nestedClient = createRouterClient(wrapped, {
      context: { headers: { authorization: 'Bearer tok-a' } },
    });
    const sameRes = await nestedClient.nestedSame(undefined);
    assertEquals(sameRes, { tenantId: 'tenant-a', actorId: 'user-a' });

    // Nested mismatched principal fails closed with DbError('db.tx.context_mismatch')
    await assertRejects(
      () => nestedClient.nestedDifferent(undefined),
      DbError,
      'db.tx.context_mismatch',
    );

    // 3. Detached async-iterator pull observes no stale ambient DbExecutionContext
    const iter = await nestedClient.stream(undefined);
    const first = await iter.next();
    assertEquals(first.done, false);
    assertEquals(first.value, { duringPull: null });
    await iter.return?.();

    // 4. Outer ambient DbExecutionContext still fails closed if handler tries to switch tenants
    await assertRejects(
      () =>
        withDbExecutionContext(
          { tenantId: 'tenant-a', actorId: 'user-a' },
          () => innerClientB!.whoami(),
        ),
      DbError,
      'db.tx.context_mismatch',
    );
  } finally {
    await started.stop();
  }
});

Deno.test('dbExecutionContext skips resolver when route is public / unauthenticated', async () => {
  let resolverCalls = 0;
  const router = {
    ping: os.handler(() => ({ ctx: currentDbExecutionContext() ?? null })),
  };
  const started = await createService(router, { name: 'public-orders' })
    .withDbExecutionContext(() => {
      resolverCalls += 1;
      return { tenantId: 'should-not-run' };
    })
    .withRPC()
    .start();

  try {
    const res = await started.app.request('/api/rpc/ping', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-netscript-rpc-protocol': 'orpc-v2',
      },
      body: JSON.stringify({ json: {} }),
    });
    assertEquals(res.status, 200);
    assertEquals(await res.json(), { json: { ctx: null } });
    assertEquals(resolverCalls, 0);
  } finally {
    await started.stop();
  }
});

Deno.test('dbExecutionContext detaches async-iterator pulls even without lifecycle/ownedScope (build() mode)', async () => {
  const tenantA: Principal = {
    subject: 'user-a',
    scheme: 'bearer',
    scopes: [],
    roles: [],
    claims: { tenantId: 'tenant-a' },
  };
  let duringInvoke: string | undefined;
  const router = {
    stream: os.handler(function () {
      duringInvoke = currentDbExecutionContext()?.tenantId;
      return (async function* () {
        yield { duringPull: currentDbExecutionContext()?.tenantId ?? null };
      })();
    }),
  };
  const { wrapRouterWithProcedurePipeline } = await import(
    '../src/middleware/procedure-pipeline.ts'
  );
  const wrapped = wrapRouterWithProcedurePipeline(router, {
    serviceId: Symbol('test-build-mode'),
    serviceName: 'build-mode',
    dbExecutionContext: (p) => ({ tenantId: String(p.claims.tenantId), actorId: p.subject }),
  });
  const client = createRouterClient(wrapped, { context: { principal: tenantA } });
  const iter = await client.stream(undefined);
  assertEquals(duringInvoke, 'tenant-a');
  const pull = await iter.next();
  assertEquals(pull.done, false);
  assertEquals(pull.value, { duringPull: null });
  await iter.return?.();
});
