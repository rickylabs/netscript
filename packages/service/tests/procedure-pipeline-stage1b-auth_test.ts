import { assert, assertEquals, assertExists, assertThrows } from '@std/assert';
import { configure, type LogRecord, resetLogging } from '@netscript/logger';
import { isDefinedError, safe } from '@orpc/client';
import { call, implement, type ORPCError, os } from '@orpc/server';
import { z } from 'zod';
import { accessMeta, baseContract, routeMeta } from '@netscript/contracts';
import {
  type AuthenticatorPort,
  type AuthnRequest,
  type AuthnResult,
  type AuthnSideEffects,
  createContractAuthorizer,
  createService,
  type MatchAwareAuthorizerPort,
  type Principal,
  type ProcedureAuthorizerPort,
} from '../mod.ts';
import {
  createCompositeAuthenticator,
  createStaticCredentialAuthenticator,
} from '../src/auth/mod.ts';
import { getStartedServiceInternals } from '../src/runtime/started-service.ts';
import { createMemoryRateLimitStore, type RateLimitStore } from '../src/rate-limit/mod.ts';

const OrdersContract = {
  health: baseContract
    .meta(routeMeta({ method: 'GET', path: '/orders/health' }))
    .meta(accessMeta({ authentication: 'none' }))
    .output(z.object({ ok: z.boolean() })),
  unmarkedOp: baseContract
    .meta(routeMeta({ method: 'POST', path: '/orders/unmarked' }))
    .input(z.object({ value: z.string().min(1) }))
    .output(z.object({ echoed: z.string(), subject: z.string() })),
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

function createTestAuth(extraAuthenticators: readonly AuthenticatorPort[] = []) {
  const staticAuth = createStaticCredentialAuthenticator({
    scheme: 'bearer',
    credentials: {
      'alice-token': { subject: 'user:alice', scopes: ['orders:read'], roles: ['member'] },
      'bob-noscope': { subject: 'user:bob', scopes: [], roles: ['member'] },
    },
  });
  const composite = createCompositeAuthenticator([...extraAuthenticators, staticAuth]);
  const calls = { count: 0, requests: [] as AuthnRequest[] };
  const authenticator: AuthenticatorPort = {
    mayEmitSetCookies: composite.mayEmitSetCookies,
    mayEmitResponseHeaders: composite.mayEmitResponseHeaders,
    async authenticate(request: AuthnRequest): Promise<AuthnResult> {
      calls.count += 1;
      calls.requests.push(request);
      return await composite.authenticate(request);
    },
  };
  return { authenticator, calls };
}

Deno.test('Stage 1b auth: ProcedureAuthorizerPort runs strictly once on HTTP & direct calls, rejects dual fallbacks, and blocks undocumented leaves', async () => {
  const dualFallback: MatchAwareAuthorizerPort & ProcedureAuthorizerPort = {
    authorize: () => ({ allow: true }),
    authorizeMatch: () => ({ matched: true, decision: { allow: true } }),
    authorizeProcedure: () => ({ matched: true, decision: { allow: true } }),
  };
  assertThrows(
    () => createContractAuthorizer(OrdersContract, { fallback: dualFallback }),
    TypeError,
    'cannot implement both authorizeMatch and authorizeProcedure',
  );

  // Stateful allow-on-odd-call fallback proves HTTP invokes authorizeProcedure ONCE per request!
  let fallbackCalls = 0;
  const seenPaths: string[] = [];
  const procedureFallback: ProcedureAuthorizerPort = {
    authorizeProcedure({ principal, procedurePath }) {
      fallbackCalls += 1;
      const joined = procedurePath.join('.');
      seenPaths.push(joined);
      if (joined === 'unmarkedOp') {
        const allow = principal.scopes.includes('orders:read') && fallbackCalls % 2 === 1;
        return {
          matched: true,
          decision: allow
            ? { allow: true }
            : { allow: false, reason: 'authz.missing-scope:orders:read' },
        };
      }
      return { matched: true, decision: { allow: true } };
    },
  };

  const { authenticator } = createTestAuth();
  const impl = implement(OrdersContract).$context<{ principal?: Principal }>();
  const rawRouter = {
    ...impl.router({
      health: impl.health.handler(() => ({ ok: true })),
      unmarkedOp: impl.unmarkedOp.handler(({ input, context }) => ({
        echoed: input.value,
        subject: context.principal?.subject ?? 'anon',
      })),
      getOrder: impl.getOrder.handler(({ input, context }) => ({
        orderId: input.orderId,
        subject: context.principal?.subject ?? 'anon',
      })),
      internalReindex: impl.internalReindex.handler(({ context }) => ({
        accepted: true,
        subject: context.principal?.subject ?? 'anon',
      })),
    }),
    undocumentedLeaf: os.handler(() => ({ leaked: true })),
  };

  const started = await createService(rawRouter, { name: 'proc-fallback' })
    .withAuthn({ authenticator })
    .withAuthz({
      authorizer: createContractAuthorizer(OrdersContract, { fallback: procedureFallback }),
    })
    .withRPC()
    .start();

  try {
    // Call #1 (odd): HTTP RPC must invoke fallback ONCE and succeed 200!
    const rpcAlice = await started.app.request('/api/rpc/unmarkedOp', {
      method: 'POST',
      headers: {
        'X-NetScript-RPC-Protocol': 'orpc-v2',
        'content-type': 'application/json',
        authorization: 'Bearer alice-token',
      },
      body: JSON.stringify({ json: { value: 'hello' } }),
    });
    assertEquals(rpcAlice.status, 200);
    assertEquals(fallbackCalls, 1);
    assertEquals((await rpcAlice.json()).json, { echoed: 'hello', subject: 'user:alice' });

    // Call #2 (even -> denied): HTTP OpenAPI invokes fallback ONCE (count -> 2).
    const restBob = await started.app.request('/api/orders/unmarked', {
      method: 'POST',
      headers: {
        'X-NetScript-RPC-Protocol': 'orpc-v2',
        'content-type': 'application/json',
        authorization: 'Bearer bob-noscope',
      },
      body: JSON.stringify({ value: 'bob' }),
    });
    assertEquals(restBob.status, 403);
    assertEquals(fallbackCalls, 2);

    // Call #3 (odd -> allowed): Direct wrapped router invokes fallback ONCE (count -> 3).
    const internals = getStartedServiceInternals(started);
    assertExists(internals);
    const wrapped = internals.wrappedRouter as typeof rawRouter;

    const directAlice = await call(wrapped.unmarkedOp, { value: 'direct' }, {
      context: { headers: { authorization: 'Bearer alice-token' } } as Record<string, unknown>,
    });
    assertEquals(directAlice, { echoed: 'direct', subject: 'user:alice' });
    assertEquals(fallbackCalls, 3);
    assertEquals(seenPaths, ['unmarkedOp', 'unmarkedOp', 'unmarkedOp']);

    // Undocumented router leaf NOT in contract MUST fail closed without invoking fallback!
    const undoc = await safe(
      call(wrapped.undocumentedLeaf, undefined, {
        context: { headers: { authorization: 'Bearer alice-token' } } as Record<string, unknown>,
      }),
    );
    assertEquals(undoc.isSuccess, false);
    assertEquals((undoc.error as ORPCError<string, unknown>).code, 'FORBIDDEN');
    assertEquals((undoc.error as ORPCError<string, unknown>).message, 'authz.no-matching-rule');
    assertEquals(fallbackCalls, 3, 'undocumented leaf must never reach ProcedureAuthorizerPort');
  } finally {
    await started.stop();
  }
});

Deno.test('Stage 1b auth: shared raw leaf mounted on public and restricted paths never inherits public policy', async () => {
  const sharedContract = {
    open: baseContract
      .meta(routeMeta({ method: 'POST', path: '/open' }))
      .meta(accessMeta({ authentication: 'none' }))
      .output(z.object({ ok: z.boolean() })),
    restricted: baseContract
      .meta(routeMeta({ method: 'POST', path: '/restricted' }))
      .meta(accessMeta({
        authentication: 'required',
        authorization: { scopes: ['orders:read'] },
      }))
      .output(z.object({ ok: z.boolean() })),
  };
  const sharedLeaf = os.handler(() => ({ ok: true }));
  const rawRouter = {
    open: sharedLeaf,
    restricted: sharedLeaf,
  };
  const { authenticator } = createTestAuth();

  const started = await createService(rawRouter, { name: 'shared-leaf-policy' })
    .withAuthn({ authenticator })
    .withAuthz({ authorizer: createContractAuthorizer(sharedContract) })
    .withRPC()
    .start();

  try {
    const internals = getStartedServiceInternals(started);
    assertExists(internals);
    const wrapped = internals.wrappedRouter as typeof rawRouter;

    // Public path succeeds anonymously on both HTTP and bare call().
    assertEquals(
      (await started.app.request('/api/rpc/open', {
        method: 'POST',
        headers: { 'X-NetScript-RPC-Protocol': 'orpc-v2', 'content-type': 'application/json' },
        body: JSON.stringify({ json: {} }),
      })).status,
      200,
    );
    assertEquals(await call(wrapped.open, undefined, { context: {} }), { ok: true });

    // Restricted path sharing the exact same raw leaf fails closed on BOTH HTTP and bare call()!
    assertEquals(
      (await started.app.request('/api/rpc/restricted', {
        method: 'POST',
        headers: { 'X-NetScript-RPC-Protocol': 'orpc-v2', 'content-type': 'application/json' },
        body: JSON.stringify({ json: {} }),
      })).status,
      401,
    );
    const directAnon = await safe(call(wrapped.restricted, undefined, { context: {} }));
    assertEquals(directAnon.isSuccess, false);
    assertEquals((directAnon.error as ORPCError<string, unknown>).code, 'UNAUTHORIZED');

    const directNoScope = await safe(
      call(wrapped.restricted, undefined, {
        context: { headers: { authorization: 'Bearer bob-noscope' } } as Record<string, unknown>,
      }),
    );
    assertEquals(directNoScope.isSuccess, false);
    assertEquals((directNoScope.error as ORPCError<string, unknown>).code, 'FORBIDDEN');

    const directAllowed = await call(wrapped.restricted, undefined, {
      context: { headers: { authorization: 'Bearer alice-token' } } as Record<string, unknown>,
    });
    assertEquals(directAllowed, { ok: true });
  } finally {
    await started.stop();
  }
});

Deno.test('Stage 1b auth: pre-/post-authenticate cookie sinks, auth-before-validation/quota, IN_PROCESS audit logs, custom isInternalCaller, and public omission', async () => {
  const records: LogRecord[] = [];
  await configure({
    reset: true,
    sinks: { memory: (record: LogRecord) => records.push(record) },
    loggers: [
      { category: ['netscript'], sinks: ['memory'], lowestLevel: 'debug' },
      { category: ['logtape', 'meta'], sinks: [], lowestLevel: 'warning' },
    ],
  });

  try {
    let refreshTokenBurned = 0;
    const cookieRotatingAuth: AuthenticatorPort = {
      mayEmitSetCookies: true,
      authenticate(request: AuthnRequest): AuthnResult {
        if (!request.cookie('sid')) return { ok: false, reason: 'missing-credential' };
        refreshTokenBurned += 1;
        return {
          ok: true,
          principal: Object.freeze({
            subject: 'user:cookie-session',
            scopes: ['orders:read'],
            roles: ['member'],
            scheme: 'custom',
            claims: Object.freeze({ tenantId: 'tenant-c' }),
          }),
          setCookies: ['sid=rotated-token; HttpOnly; Path=/'],
          responseHeaders: { 'x-auth-rotated': '1' },
        };
      },
    };
    const { authenticator, calls } = createTestAuth([cookieRotatingAuth]);
    let quotaConsumes = 0;
    const backing = createMemoryRateLimitStore();
    const countingStore: RateLimitStore = {
      consume: (req) => {
        quotaConsumes += 1;
        return backing.consume(req);
      },
    };

    const impl = implement(OrdersContract).$context<{ principal?: Principal }>();
    const rawRouter = impl.router({
      health: impl.health.handler(() => ({ ok: true })),
      unmarkedOp: impl.unmarkedOp.handler(({ input, context }) => ({
        echoed: input.value,
        subject: context.principal?.subject ?? 'anon',
      })),
      getOrder: impl.getOrder.handler(({ input, context }) => ({
        orderId: input.orderId,
        subject: context.principal?.subject ?? 'anon',
      })),
      internalReindex: impl.internalReindex.handler(({ context }) => ({
        accepted: true,
        subject: context.principal?.subject ?? 'anon',
      })),
    });

    const started = await createService(rawRouter, { name: 'orders' })
      .withAuthn({ authenticator })
      .withAuthz({
        authorizer: createContractAuthorizer(OrdersContract, {
          isInternalCaller: (p) => p.subject === 'user:alice',
        }),
      })
      .withProcedureRateLimit({ limit: 10, windowMs: 60_000, store: countingStore })
      .withRPC()
      .start();

    try {
      const internals = getStartedServiceInternals(started);
      assertExists(internals);
      const wrapped = internals.wrappedRouter as typeof rawRouter;

      // 1. Pre-authenticate() cookie sink check blocks BEFORE authenticate().
      const noSink = await safe(
        call(wrapped.getOrder, { orderId: 'o-1' }, {
          context: { headers: { cookie: 'sid=single-use-1' } } as Record<string, unknown>,
        }),
      );
      assertEquals(noSink.isSuccess, false);
      assertEquals(
        (noSink.error as ORPCError<string, unknown>).message,
        'authn.set-cookies-sink-required',
      );
      assertEquals(refreshTokenBurned, 0);
      assertEquals(calls.count, 0);

      // 2. Atomic post-authenticate() check invokes NEITHER sink when responseHeaders sink missing.
      const receivedCookies: string[] = [];
      const partialSink = await safe(
        call(wrapped.getOrder, { orderId: 'o-1' }, {
          context: {
            headers: { cookie: 'sid=single-use-2' },
            authnSideEffects: {
              onSetCookies: (cookies) => receivedCookies.push(...cookies),
            } satisfies AuthnSideEffects,
          } as Record<string, unknown>,
        }),
      );
      assertEquals(partialSink.isSuccess, false);
      assertEquals(
        (partialSink.error as ORPCError<string, unknown>).message,
        'authn.response-headers-sink-required',
      );
      assertEquals(receivedCookies, []);

      // 3. Providing both sinks forwards both cookies and responseHeaders.
      const capturedHeaders: Array<Readonly<Record<string, string>>> = [];
      assertEquals(
        await call(wrapped.getOrder, { orderId: 'o-ok' }, {
          context: {
            headers: { cookie: 'sid=single-use-3' },
            authnSideEffects: {
              onSetCookies: (cookies) => receivedCookies.push(...cookies),
              onResponseHeaders: (headers) => capturedHeaders.push(headers),
            } satisfies AuthnSideEffects,
          } as Record<string, unknown>,
        }),
        { orderId: 'o-ok', subject: 'user:cookie-session' },
      );
      assertEquals(receivedCookies, ['sid=rotated-token; HttpOnly; Path=/']);
      assertEquals(capturedHeaders, [{ 'x-auth-rotated': '1' }]);

      // 4. Auth runs BEFORE Zod input validation and BEFORE procedure rate limit.
      const quotaBefore = quotaConsumes;
      const unauthInvalid = await safe(
        call(wrapped.getOrder, { orderId: '' }, {
          context: { headers: {}, authnSideEffects: { onSetCookies: () => {} } } as Record<
            string,
            unknown
          >,
        }),
      );
      assertEquals(unauthInvalid.isSuccess, false);
      assert(isDefinedError(unauthInvalid.error));
      assertEquals(unauthInvalid.error.code, 'UNAUTHORIZED');
      assertEquals(quotaConsumes, quotaBefore);

      // 5. Unmarked procedure denies 403 authz.no-matching-rule with IN_PROCESS audit log.
      const unmarked = await safe(
        call(wrapped.unmarkedOp, { value: 'x' }, {
          context: {
            headers: { authorization: 'Bearer alice-token' },
            authnSideEffects: { onSetCookies: () => {} },
          } as Record<string, unknown>,
        }),
      );
      assertEquals(unmarked.isSuccess, false);
      assert(isDefinedError(unmarked.error));
      assertEquals(unmarked.error.code, 'FORBIDDEN');
      assertEquals(unmarked.error.message, 'authz.no-matching-rule');

      const audit = records.find((r) =>
        r.properties.transport === 'in-process' &&
        r.properties.stage === 'authz' &&
        r.properties.procedure === 'unmarkedOp' &&
        r.properties.decision === 'deny'
      );
      assertExists(audit);
      assertEquals(audit.properties.method, 'IN_PROCESS');
      assertEquals(audit.properties.path, 'orpc://orders/unmarkedOp');
      assert(typeof audit.properties.requestId === 'string');
      assert(typeof audit.properties.subjectHash === 'string');

      // 6. Custom isInternalCaller parity across HTTP and direct call().
      assertEquals(
        await call(wrapped.internalReindex, { batchId: 'b-1' }, {
          context: {
            headers: { authorization: 'Bearer alice-token' },
            authnSideEffects: { onSetCookies: () => {} },
          } as Record<string, unknown>,
        }),
        { accepted: true, subject: 'user:alice' },
      );
      const bobInternal = await safe(
        call(wrapped.internalReindex, { batchId: 'b-1' }, {
          context: {
            headers: { authorization: 'Bearer bob-noscope' },
            authnSideEffects: { onSetCookies: () => {} },
          } as Record<string, unknown>,
        }),
      );
      assertEquals(bobInternal.isSuccess, false);
      assert(isDefinedError(bobInternal.error));
      assertEquals(bobInternal.error.code, 'FORBIDDEN');
      assertEquals(bobInternal.error.message, 'authz.internal-audience');
    } finally {
      await started.stop();
    }

    // 7. Public service (neither withAuthn nor withAuthz) leaves unmarked procedures 200.
    const publicStarted = await createService(rawRouter, { name: 'public-svc' }).withRPC().start();
    try {
      const pubInternals = getStartedServiceInternals(publicStarted);
      assertExists(pubInternals);
      const pubWrapped = pubInternals.wrappedRouter as typeof rawRouter;
      assertEquals(await call(pubWrapped.unmarkedOp, { value: 'ok' }, { context: {} }), {
        echoed: 'ok',
        subject: 'anon',
      });
    } finally {
      await publicStarted.stop();
    }
  } finally {
    await resetLogging();
  }
});
