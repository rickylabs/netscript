import { assert, assertEquals, assertExists, assertThrows } from '@std/assert';
import { isDefinedError, safe } from '@orpc/client';
import { call, implement } from '@orpc/server';
import { z } from 'zod';
import { accessMeta, baseContract, routeMeta } from '@netscript/contracts';
import {
  type AuthenticatorPort,
  type AuthnRequest,
  createContractAuthorizer,
  createService,
  type Principal,
} from '../mod.ts';
import {
  createCompositeAuthenticator,
  createInstallationSecret,
  createInternalCredentialAuthenticator,
  createStaticCredentialAuthenticator,
  deriveInternalCredential,
  isInternalServicePrincipal,
} from '../src/auth/mod.ts';
import {
  brandVerifiedPrincipal,
  createRequestPrincipalScope,
  hasVerifiedPrincipalBrand,
  isVerifiedPrincipalTrusted,
} from '../src/runtime/verified-principal.ts';
import { getStartedServiceInternals } from '../src/runtime/started-service.ts';

const OrdersContract = {
  getOrder: baseContract
    .meta(routeMeta({ method: 'POST', path: '/orders/get' }))
    .meta(accessMeta({
      authentication: 'required',
      authorization: { scopes: ['orders:read'], roles: ['member'] },
    }))
    .input(z.object({ orderId: z.string().min(1) }))
    .output(z.object({ orderId: z.string(), subject: z.string() })),
  internalReindex: baseContract
    .meta(routeMeta({ method: 'POST', path: '/orders/internal/reindex' }))
    .meta(accessMeta({ authentication: 'required', audience: 'internal' }))
    .input(z.object({ batchId: z.string().min(1) }))
    .output(z.object({ accepted: z.boolean(), subject: z.string() })),
};

function makeReq(token: string): AuthnRequest {
  return {
    method: 'IN_PROCESS',
    path: 'orpc://orders/getOrder',
    header: (name) => name.toLowerCase() === 'authorization' ? `Bearer ${token}` : undefined,
    headers: () => new Headers({ authorization: `Bearer ${token}` }),
    cookie: () => undefined,
  };
}

Deno.test('Stage 1b principal: authenticators isolate plain and opaque claims (Date, Set, Map, Uint8Array) without crashing', async () => {
  const secret = await createInstallationSecret(new Uint8Array(32).fill(9));
  const ordersInternalAuth = createInternalCredentialAuthenticator({
    secret,
    service: 'orders',
    scopes: ['orders:read'],
    roles: ['service'],
  });
  const ordersInternalToken = await deriveInternalCredential(secret, 'orders');

  const staticAuth = createStaticCredentialAuthenticator({
    scheme: 'bearer',
    credentials: {
      'tok-1': {
        subject: 'user:1',
        scopes: ['orders:read'],
        roles: ['member'],
        claims: {
          tenantId: 't1',
          nested: { flag: true },
          issuedAt: new Date('2026-01-01T00:00:00.000Z'),
          tags: new Set(['alpha']),
          meta: new Map([['k', 'v']]),
          rawBytes: new Uint8Array([1, 2, 3]),
        },
      },
    },
  });

  const res1 = await staticAuth.authenticate(makeReq('tok-1'));
  const res2 = await staticAuth.authenticate(makeReq('tok-1'));
  assert(res1.ok && res2.ok);
  assert(res1.principal !== res2.principal);
  assert(res1.principal.claims !== res2.principal.claims);
  assert(Object.isFrozen(res1.principal));
  assert(Object.isFrozen(res1.principal.claims));
  assert(Object.isFrozen(res1.principal.claims.nested));
  assertThrows(() => {
    (res1.principal.claims as Record<string, unknown>).audience = 'billing';
  }, TypeError);

  // Mutating opaque claim instances (Date, Set, Map, Uint8Array) on auth #1 must NEVER affect auth #2!
  (res1.principal.claims.issuedAt as Date).setTime(0);
  (res1.principal.claims.tags as Set<string>).add('mutated');
  (res1.principal.claims.meta as Map<string, string>).set('k', 'evil');
  (res1.principal.claims.rawBytes as Uint8Array)[0] = 99;

  assertEquals((res2.principal.claims.issuedAt as Date).toISOString(), '2026-01-01T00:00:00.000Z');
  assertEquals([...(res2.principal.claims.tags as Set<string>)], ['alpha']);
  assertEquals((res2.principal.claims.meta as Map<string, string>).get('k'), 'v');
  assertEquals([...(res2.principal.claims.rawBytes as Uint8Array)], [1, 2, 3]);

  // Internal authenticator preserves INTERNAL_PRINCIPALS identity and freezes claims.
  const intRes = await ordersInternalAuth.authenticate(makeReq(ordersInternalToken));
  assert(intRes.ok);
  assert(isInternalServicePrincipal(intRes.principal));
  assert(Object.isFrozen(intRes.principal.claims));
  assertThrows(() => {
    (intRes.principal.claims as Record<string, unknown>).audience = 'billing';
  }, TypeError);
});

Deno.test('Stage 1b principal: brandVerifiedPrincipal seals grants, rejects overlapping/getter brands, blocks cross-service & internal replay', async () => {
  const secret = await createInstallationSecret(new Uint8Array(32).fill(7));
  const ordersInternalAuth = createInternalCredentialAuthenticator({
    secret,
    service: 'orders',
    scopes: ['orders:read'],
    roles: ['service'],
  });
  const billingInternalAuth = createInternalCredentialAuthenticator({
    secret,
    service: 'billing',
    scopes: ['billing:write'],
    roles: ['service'],
  });
  const ordersInternalToken = await deriveInternalCredential(secret, 'orders');

  const staticAuth = createStaticCredentialAuthenticator({
    scheme: 'bearer',
    credentials: { 'tok-1': { subject: 'user:1', scopes: ['orders:read'], roles: ['member'] } },
  });
  const serviceA = Symbol('orders');
  const serviceB = Symbol('billing');

  // 1. Custom mutable principal is sealed on branding so reassigning scopes/roles/claims throws.
  const mutableCustomPrincipal: Principal = {
    subject: 'user:mutable',
    scopes: [],
    roles: ['member'],
    scheme: 'custom',
    claims: { bytes: new Uint8Array([4, 5]) },
  };
  const customScope = createRequestPrincipalScope();
  brandVerifiedPrincipal(mutableCustomPrincipal, {
    serviceId: serviceA,
    serviceName: 'orders',
    authenticator: staticAuth,
    verifiedAtMs: 1_000,
    requestScope: customScope,
  });
  assert(Object.isFrozen(mutableCustomPrincipal));
  assertThrows(() => {
    (mutableCustomPrincipal as { scopes: readonly string[] }).scopes = ['orders:read'];
  }, TypeError);
  customScope.end();
  assertEquals(hasVerifiedPrincipalBrand(mutableCustomPrincipal), false);

  // 2. Accessor-backed principal authorization properties are rejected before branding.
  let dynamicScopes = ['none'];
  const getterPrincipal = {
    subject: 'user:getter',
    get scopes() {
      return dynamicScopes;
    },
    roles: ['member'],
    scheme: 'custom' as const,
    claims: {},
  };
  const getterScope = createRequestPrincipalScope();
  assertThrows(
    () =>
      brandVerifiedPrincipal(getterPrincipal, {
        serviceId: serviceA,
        serviceName: 'orders',
        authenticator: staticAuth,
        verifiedAtMs: 1_000,
        requestScope: getterScope,
      }),
    Error,
    'own data property',
  );
  getterScope.end();
  dynamicScopes = ['admin'];
  void dynamicScopes;

  // 3. Overlapping live brand rejected; cross-service trust opt-in; internal audience never delegated.
  const res1 = await staticAuth.authenticate(makeReq('tok-1'));
  assert(res1.ok);
  const scope1 = createRequestPrincipalScope();
  brandVerifiedPrincipal(res1.principal, {
    serviceId: serviceA,
    serviceName: 'orders',
    authenticator: staticAuth,
    verifiedAtMs: 1_000,
    maxTrustTtlMs: 60_000,
    requestScope: scope1,
  });
  const scope2 = createRequestPrincipalScope();
  assertThrows(
    () =>
      brandVerifiedPrincipal(res1.principal, {
        serviceId: serviceA,
        serviceName: 'orders',
        authenticator: staticAuth,
        verifiedAtMs: 1_500,
        requestScope: scope2,
      }),
    Error,
    'Overlapping live verified principal brand',
  );
  scope2.end();

  assertEquals(
    isVerifiedPrincipalTrusted(res1.principal, {
      serviceId: serviceB,
      serviceName: 'billing',
      nowMs: 2_000,
      requireInternalAudience: false,
      usesDefaultInternalPredicate: true,
    }).trusted,
    false,
  );
  assertEquals(
    isVerifiedPrincipalTrusted(res1.principal, {
      serviceId: serviceB,
      serviceName: 'billing',
      nowMs: 2_000,
      requireInternalAudience: false,
      usesDefaultInternalPredicate: true,
      trustSharedPrincipal: true,
      trustedVerifiers: new Set([staticAuth]),
    }).trusted,
    true,
  );
  scope1.end();
  assertEquals(hasVerifiedPrincipalBrand(res1.principal), false);

  const intRes = await ordersInternalAuth.authenticate(makeReq(ordersInternalToken));
  assert(intRes.ok);
  const intScope = createRequestPrincipalScope();
  brandVerifiedPrincipal(intRes.principal, {
    serviceId: serviceA,
    serviceName: 'orders',
    authenticator: ordersInternalAuth,
    verifiedAtMs: 1_000,
    requestScope: intScope,
  });
  assertEquals(
    isVerifiedPrincipalTrusted(intRes.principal, {
      serviceId: serviceB,
      serviceName: 'billing',
      nowMs: 2_000,
      requireInternalAudience: true,
      usesDefaultInternalPredicate: true,
      trustSharedPrincipal: true,
      trustedVerifiers: new Set([ordersInternalAuth, billingInternalAuth]),
    }).trusted,
    false,
  );
  intScope.end();

  // 4. Revocation hook invalidates immediately.
  const res2 = await staticAuth.authenticate(makeReq('tok-1'));
  assert(res2.ok);
  let revoked = false;
  const revScope = createRequestPrincipalScope();
  brandVerifiedPrincipal(res2.principal, {
    serviceId: serviceA,
    serviceName: 'orders',
    authenticator: staticAuth,
    verifiedAtMs: 1_000,
    requestScope: revScope,
    isRevoked: () => revoked,
  });
  assertEquals(
    isVerifiedPrincipalTrusted(res2.principal, {
      serviceId: serviceA,
      serviceName: 'orders',
      nowMs: 2_000,
      requireInternalAudience: false,
      usesDefaultInternalPredicate: true,
    }).trusted,
    true,
  );
  revoked = true;
  assertEquals(
    isVerifiedPrincipalTrusted(res2.principal, {
      serviceId: serviceA,
      serviceName: 'orders',
      nowMs: 2_000,
      requireInternalAudience: false,
      usesDefaultInternalPredicate: true,
    }).trusted,
    false,
  );
  revScope.end();
});

Deno.test('Stage 1b principal: fresh NaN/expired exp fails closed once on HTTP and in-process, and HTTP preserves single-authn', async () => {
  let authCalls = 0;
  let cookiesEmitted = 0;
  const baseStatic = createStaticCredentialAuthenticator({
    scheme: 'bearer',
    credentials: {
      'alice-token': { subject: 'user:alice', scopes: ['orders:read'], roles: ['member'] },
      'nan-exp': {
        subject: 'user:nan',
        scopes: ['orders:read'],
        roles: ['member'],
        claims: { exp: Number.NaN },
      },
      'past-exp': {
        subject: 'user:past',
        scopes: ['orders:read'],
        roles: ['member'],
        claims: { exp: 1 },
      },
    },
  });
  const authenticator: AuthenticatorPort = {
    async authenticate(req) {
      authCalls += 1;
      const res = await baseStatic.authenticate(req);
      if (res.ok && res.principal.subject !== 'user:alice') {
        return { ...res, setCookies: ['sid=should-not-emit; HttpOnly'] };
      }
      return res;
    },
  };

  let capturedPrincipal: Principal | undefined;
  let handlerHits = 0;
  const impl = implement(OrdersContract).$context<{ principal?: Principal }>();
  const rawRouter = impl.router({
    getOrder: impl.getOrder.handler(({ input, context }) => {
      handlerHits += 1;
      capturedPrincipal = context.principal;
      return { orderId: input.orderId, subject: context.principal?.subject ?? 'anon' };
    }),
    internalReindex: impl.internalReindex.handler(({ context }) => ({
      accepted: true,
      subject: context.principal?.subject ?? 'anon',
    })),
  });

  const started = await createService(rawRouter, { name: 'orders' })
    .withAuthn({ authenticator })
    .withAuthz({ authorizer: createContractAuthorizer(OrdersContract) })
    .withRPC()
    .start();

  try {
    const internals = getStartedServiceInternals(started);
    assertExists(internals);
    const wrapped = internals.wrappedRouter as typeof rawRouter;

    // 1. Fresh NaN and expired claims.exp reject in-process BEFORE handler AND BEFORE cookie sink!
    for (const badTok of ['nan-exp', 'past-exp']) {
      const directBad = await safe(
        call(wrapped.getOrder, { orderId: 'o-1' }, {
          context: {
            headers: { authorization: `Bearer ${badTok}` },
            authnSideEffects: {
              onSetCookies: () => {
                cookiesEmitted += 1;
              },
            },
          } as Record<string, unknown>,
        }),
      );
      assertEquals(directBad.isSuccess, false);
      assert(isDefinedError(directBad.error));
      assertEquals(directBad.error.code, 'UNAUTHORIZED');
    }
    assertEquals(handlerHits, 0);
    assertEquals(cookiesEmitted, 0);

    // 2. Fresh NaN claims.exp rejects ONCE at HTTP edge with Hono 401 envelope (no 2nd IN_PROCESS auth!).
    authCalls = 0;
    const httpNan = await started.app.request('/api/rpc/getOrder', {
      method: 'POST',
      headers: {
        'X-NetScript-RPC-Protocol': 'orpc-v2',
        'content-type': 'application/json',
        authorization: 'Bearer nan-exp',
      },
      body: JSON.stringify({ json: { orderId: 'o-2' } }),
    });
    assertEquals(httpNan.status, 401);
    assertEquals(authCalls, 1, 'HTTP must authenticate strictly once on invalid exp');
    assertEquals(httpNan.headers.get('set-cookie'), null);
    assertEquals(await httpNan.json(), { error: 'UNAUTHORIZED', message: 'invalid-expiry' });

    // 3. Valid HTTP call authenticates strictly once and clears brand in finally (post-request replay fails 401).
    authCalls = 0;
    const httpOk = await started.app.request('/api/rpc/getOrder', {
      method: 'POST',
      headers: {
        'X-NetScript-RPC-Protocol': 'orpc-v2',
        'content-type': 'application/json',
        authorization: 'Bearer alice-token',
      },
      body: JSON.stringify({ json: { orderId: 'o-3' } }),
    });
    assertEquals(httpOk.status, 200);
    assertEquals(authCalls, 1);
    assertExists(capturedPrincipal);
    assertEquals(hasVerifiedPrincipalBrand(capturedPrincipal), false);

    const replay = await safe(
      call(wrapped.getOrder, { orderId: 'o-4' }, {
        context: { principal: capturedPrincipal } as Record<string, unknown>,
      }),
    );
    assertEquals(replay.isSuccess, false);
    assert(isDefinedError(replay.error));
    assertEquals(replay.error.code, 'UNAUTHORIZED');

    // 4. Composite authenticator preserves capability flags.
    const composite = createCompositeAuthenticator([
      {
        mayEmitSetCookies: true,
        mayEmitResponseHeaders: true,
        authenticate: () => ({ ok: false, reason: 'missing-credential' }),
      },
      baseStatic,
    ]);
    assertEquals(composite.mayEmitSetCookies, true);
    assertEquals(composite.mayEmitResponseHeaders, true);
  } finally {
    await started.stop();
  }
});
