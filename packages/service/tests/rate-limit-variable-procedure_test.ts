import { assert, assertEquals, assertExists, assertRejects } from '@std/assert';
import { call, createRouterClient, implement, ORPCError } from '@orpc/server';
import { accessMeta, baseContract, routeMeta } from '@netscript/contracts';
import { z } from 'zod';
import { createService, type Principal } from '@netscript/service';
import {
  createContractAuthorizer,
  createStaticCredentialAuthenticator,
} from '@netscript/service/auth';
import type { VariableOptions, VariableWindowStore } from '@netscript/service/rate-limit';
import { getStartedServiceInternals } from '../src/runtime/started-service.ts';

const contract = {
  read: baseContract.meta(routeMeta({ method: 'POST', path: '/read' }))
    .meta(accessMeta({ authentication: 'required', authorization: { scopes: ['read'] } }))
    .input(z.object({ id: z.string().min(1) })).output(z.string()),
  ping: baseContract.meta(routeMeta({ method: 'POST', path: '/ping' }))
    .meta(accessMeta({ authentication: 'none' })).output(z.string()),
};
function router() {
  const api = implement(contract).$context<{
    headers?: Record<string, string>;
    principal?: Principal;
    clientAddress?: string;
  }>();
  return api.router({
    read: api.read.handler(({ input }) => input.id),
    ping: api.ping.handler(() => 'pong'),
  });
}
function service(options: VariableOptions) {
  const credentials = {
    basic: { subject: 'a:b', claims: { tenantId: 'c', quota: 20 }, roles: [], scopes: ['read'] },
    pro: { subject: 'a:b', claims: { tenantId: 'd', quota: 100 }, roles: [], scopes: ['read'] },
    blocked: { subject: 'x', claims: {}, roles: [], scopes: [] },
  };
  return createService(router(), { name: 'quota' })
    .withAuthn({
      authenticator: createStaticCredentialAuthenticator({ scheme: 'bearer', credentials }),
    })
    .withAuthz({ authorizer: createContractAuthorizer(contract) })
    .withProcedureRateLimit(options)
    .withRPC();
}
function request(token = '', id = '1') {
  return {
    method: 'POST',
    headers: {
      'X-NetScript-RPC-Protocol': 'orpc-v2',
      'content-type': 'application/json',
      ...(token && { authorization: 'Bearer ' + token }),
    },
    body: JSON.stringify({ json: { id } }),
  };
}
const stamp = { resetAt: 60_000, observedAt: 58_001 };
const forged: Principal = {
  subject: 'admin',
  scheme: 'custom',
  roles: [],
  scopes: ['read'],
  claims: { quota: 900 },
};

Deno.test('HTTP and local procedures reserve once after auth, before schema validation, using verified identity', async () => {
  const reservations: { key: string; limit: number }[] = [];
  let resolves = 0;
  let exhausted = false;
  const store: VariableWindowStore = {
    supportsVariableFixedWindow: true,
    reserve(req) {
      reservations.push(req);
      return Promise.resolve(
        exhausted ? { ...stamp, allowed: false, reason: 'quota' } : { ...stamp, allowed: true },
      );
    },
  };
  const started = await service({
    store,
    windowMs: 60_000,
    anonymous: 1,
    limit: ({ principal }) => {
      resolves++;
      return Number(principal.claims.quota);
    },
    key: () => 'same',
  }).start();
  try {
    const internals = getStartedServiceInternals(started);
    assertExists(internals);
    const wrapped = internals.wrappedRouter as ReturnType<typeof router>;
    const { app } = started;
    const read = '/api/rpc/read';
    assertEquals((await app.request(read, request())).status, 401);
    assertEquals((await app.request(read, request('blocked'))).status, 403);
    const unauthorized = await assertRejects(
      () => call(wrapped.read, { id: '1' }, { context: { principal: forged } }),
      ORPCError,
    );
    assertEquals(unauthorized.code, 'UNAUTHORIZED');
    assertEquals(resolves, 0);
    assertEquals(reservations.length, 0);
    assertEquals((await app.request(read, request('basic', ''))).status, 400);
    assertEquals((await app.request(read, request('pro'))).status, 200);
    const client = createRouterClient(wrapped, {
      context: { headers: { authorization: 'Bearer basic' }, principal: forged },
    });
    assertEquals(await client.read({ id: '2' }), '2');
    assertEquals(reservations[0].key, reservations[2].key);
    assert(reservations[0].key !== reservations[1].key);

    exhausted = true;
    const denied = await assertRejects(() => client.read({ id: '' }), ORPCError);
    assertEquals(denied.code, 'RATE_LIMITED');
    assertEquals(denied.data, { retryAfter: 2, limit: 20 });
    for (const path of [read, '/api/read']) {
      const response = await app.request(path, request('pro', ''));
      assertEquals(response.status, 429);
      assertEquals(response.headers.get('retry-after'), '2');
    }
    exhausted = false;
    assertEquals(await client.ping(), 'pong');
    assertEquals(resolves, 6);
    assertEquals(reservations.map((r) => r.limit), [20, 100, 20, 20, 100, 100, 1]);
  } finally {
    await started.stop();
  }
});

Deno.test('anonymous budgets ignore forged identity and HTTP address, honor proxy trust, and never admit protected routes', async () => {
  const keys: string[] = [];
  const store: VariableWindowStore = {
    supportsVariableFixedWindow: true,
    reserve(req) {
      keys.push(req.key);
      return Promise.resolve({ ...stamp, allowed: true });
    },
  };
  for (const anonymous of [1, 'deny'] as const) {
    const app = createService(router(), { name: 'public' })
      .withContext((c) => ({ principal: forged, clientAddress: c.req.header('x-forwarded-for') }))
      .withProcedureRateLimit({
        store,
        windowMs: 60_000,
        anonymous,
        limit: () => {
          throw new Error('unverified principal');
        },
        trustProxy: (ip) => ip === '127.0.0.1',
      }).withRPC().build();
    assertEquals((await app.request('/api/rpc/read', request())).status, 401);
    for (const hostname of [undefined, '192.0.2.1', '127.0.0.1']) {
      for (const ip of ['192.0.2.2', '192.0.2.3']) {
        const response = await app.request('/api/rpc/ping', {
          ...request(),
          headers: { ...request().headers, 'x-forwarded-for': ip },
        }, hostname ? { remoteAddr: { hostname, port: 1234, transport: 'tcp' } } : undefined);
        assertEquals(response.status, anonymous === 'deny' ? 401 : 200);
      }
    }
  }
  assertEquals(keys.length, 6);
  assertEquals(keys[0], keys[1]);
  assertEquals(keys[2], keys[3]);
  assertEquals(new Set(keys).size, 4);
});

Deno.test('RPC redacts invalid policy, contention, capacity and unconfirmed writes without retries', async () => {
  for (const outcome of ['invalid', 'contention', 'capacity', 'unconfirmed'] as const) {
    let attempts = 0;
    const app = service({
      store: {
        supportsVariableFixedWindow: true,
        reserve() {
          attempts++;
          if (outcome === 'contention' || outcome === 'capacity') {
            return Promise.resolve({ ...stamp, allowed: false, reason: outcome });
          }
          throw new Error('private storage address');
        },
      },
      windowMs: 60_000,
      anonymous: 'deny',
      limit: () => {
        if (outcome === 'invalid') throw new Error('private policy detail');
        return 1;
      },
    }).build();
    const response = await app.request('/api/rpc/read', request('pro'));
    assertEquals(response.status, outcome === 'invalid' ? 500 : 503);
    assert(!response.headers.has('retry-after'));
    assert(!(await response.text()).includes('private'));
    assertEquals(attempts, outcome === 'invalid' ? 0 : 1);
  }
});
