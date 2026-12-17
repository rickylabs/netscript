import { assertEquals, assertNotEquals, assertStrictEquals, assertThrows } from '@std/assert';
import { configure, createLogger, type Logger, type LogRecord } from '@netscript/logger';
import { Hono } from 'hono';
import { createCompositeAuthenticator } from '../../src/auth/composite-authenticator.ts';
import {
  type AuthRevocationEvent,
  createCachedAuthenticator,
  DEFAULT_AUTH_CACHE_MAX_ENTRIES,
} from '../../src/auth/cached-authenticator.ts';
import { createInstallationSecret } from '../../src/auth/internal-credential/installation-secret.ts';
import { deriveInternalCredential } from '../../src/auth/internal-credential/internal-credential.ts';
import {
  createInternalCredentialAuthenticator,
  isInternalServicePrincipal,
} from '../../src/auth/internal-credential/internal-credential-authenticator.ts';
import { createStaticCredentialAuthenticator } from '../../src/auth/static-credential-authenticator.ts';
import type { AuthenticatorPort, AuthnRequest, AuthnResult } from '../../src/auth/types.ts';
import { logInProcessAuthDecision } from '../../src/middleware/procedure-auth-audit.ts';
import { logHttpAuthDecision } from '../../src/runtime/http-auth-edge-state.ts';
import {
  hashAuditSubject,
  SUBJECT_HASH_CACHE_MAX_ENTRIES,
} from '../../src/runtime/subject-hash.ts';
import {
  brandVerifiedPrincipal,
  createRequestPrincipalScope,
} from '../../src/runtime/verified-principal.ts';

function request(headers: Record<string, string> = {}): AuthnRequest {
  const normalized = new Map(
    Object.entries(headers).map(([key, value]) => [key.toLowerCase(), value]),
  );
  const fullHeaders = new Headers(headers);
  return {
    method: 'GET',
    path: '/api/protected',
    header: (name) => normalized.get(name.toLowerCase()),
    headers: () => new Headers(fullHeaders),
    cookie: () => undefined,
  };
}

Deno.test('createCachedAuthenticator hits cache, preserves immutability, and yields fresh Principal instances', async () => {
  let calls = 0;
  let nowMs = 1_000;
  const upstream: AuthenticatorPort = {
    authenticate: () => {
      calls += 1;
      return {
        ok: true,
        principal: {
          subject: 'user:42',
          scopes: ['orders:read'],
          roles: ['member'],
          scheme: 'bearer',
          claims: { tenantId: 't-1' },
        },
      };
    },
  };

  const cached = createCachedAuthenticator(upstream, {
    ttlMs: 30_000,
    now: () => nowMs,
  });

  assertEquals(DEFAULT_AUTH_CACHE_MAX_ENTRIES, 4096);

  const first = await cached.authenticate(request({ authorization: 'Bearer tok-42' }));
  nowMs += 5_000;
  const second = await cached.authenticate(request({ authorization: 'Bearer tok-42' }));

  assertEquals(calls, 1);
  assertEquals(cached.size, 1);
  assertEquals(first.ok, true);
  assertEquals(second.ok, true);
  if (first.ok && second.ok) {
    assertEquals(first.principal, second.principal);
    assertNotEquals(first.principal, undefined);
    assertEquals(first.principal !== second.principal, true);
    assertEquals(Object.isFrozen(second.principal), true);
    assertEquals(Object.isFrozen(second.principal.scopes), true);
    assertEquals(Object.isFrozen(second.principal.claims), true);

    const scope1 = createRequestPrincipalScope();
    const scope2 = createRequestPrincipalScope();
    brandVerifiedPrincipal(first.principal, {
      serviceId: Symbol('svc'),
      serviceName: 'orders',
      authenticator: cached,
      verifiedAtMs: nowMs,
      requestScope: scope1,
    });
    brandVerifiedPrincipal(second.principal, {
      serviceId: Symbol('svc'),
      serviceName: 'orders',
      authenticator: cached,
      verifiedAtMs: nowMs,
      requestScope: scope2,
    });
    scope1.end();
    scope2.end();
  }
  cached.close();
});

Deno.test('createCachedAuthenticator fails closed on failures, Set-Cookie, responseHeaders, and expired or invalid claims.exp', async () => {
  let nowMs = 10_000;
  let calls = 0;
  let mode: 'fail' | 'cookie' | 'header' | 'invalid-exp' | 'expired-exp' | 'short-exp' = 'fail';

  const cached = createCachedAuthenticator(
    {
      authenticate: (): AuthnResult => {
        calls += 1;
        if (mode === 'fail') {
          return { ok: false, reason: 'invalid-credential' };
        }
        if (mode === 'cookie') {
          return {
            ok: true,
            principal: { subject: 'u:1', scopes: [], roles: [], scheme: 'bearer', claims: {} },
            setCookies: ['sid=rotated; HttpOnly'],
          };
        }
        if (mode === 'header') {
          return {
            ok: true,
            principal: { subject: 'u:1', scopes: [], roles: [], scheme: 'bearer', claims: {} },
            responseHeaders: { 'x-auth-refresh': '1' },
          };
        }
        if (mode === 'invalid-exp') {
          return {
            ok: true,
            principal: {
              subject: 'u:1',
              scopes: [],
              roles: [],
              scheme: 'bearer',
              claims: { exp: Number.NaN },
            },
          };
        }
        if (mode === 'expired-exp') {
          return {
            ok: true,
            principal: {
              subject: 'u:1',
              scopes: [],
              roles: [],
              scheme: 'bearer',
              claims: { exp: 9 },
            },
          };
        }
        return {
          ok: true,
          principal: {
            subject: 'u:1',
            scopes: [],
            roles: [],
            scheme: 'bearer',
            claims: { exp: 12 },
          },
        };
      },
    },
    { ttlMs: 60_000, now: () => nowMs },
  );

  for (
    const nextMode of ['fail', 'cookie', 'header', 'invalid-exp', 'expired-exp'] as const
  ) {
    mode = nextMode;
    await cached.authenticate(request({ authorization: 'Bearer tok-bypass' }));
    assertEquals(cached.size, 0);
  }
  assertEquals(calls, 5);

  mode = 'short-exp';
  await cached.authenticate(request({ authorization: 'Bearer tok-short' }));
  assertEquals(cached.size, 1);
  assertEquals(calls, 6);

  nowMs = 11_500;
  await cached.authenticate(request({ authorization: 'Bearer tok-short' }));
  assertEquals(calls, 6);

  nowMs = 12_000;
  await cached.authenticate(request({ authorization: 'Bearer tok-short' }));
  assertEquals(calls, 7);
  cached.close();
});

Deno.test('createCachedAuthenticator supports live revokeToken, revokeSubject, push hook, and in-flight revocation race protection', async () => {
  const listeners = new Set<(event: AuthRevocationEvent) => void>();
  const revokedTokens = new Set<string>();
  let calls = 0;
  let unsubscribed = false;
  let releaseInFlight: (() => void) | undefined;
  let holdRaceOnce = true;

  const cached = createCachedAuthenticator(
    {
      async authenticate(req): Promise<AuthnResult> {
        calls += 1;
        const authHeader = req.header('authorization');
        const token = authHeader?.replace(/^Bearer\s+/i, '') ?? req.header('x-api-key') ?? '';
        const wasRevokedBeforePause = revokedTokens.has(token);
        if (token === 'tok-race' && holdRaceOnce) {
          holdRaceOnce = false;
          await new Promise<void>((resolve) => {
            releaseInFlight = resolve;
          });
        }
        if (wasRevokedBeforePause) {
          return { ok: false, reason: 'revoked' };
        }
        return {
          ok: true,
          principal: {
            subject: token.startsWith('u1-') ? 'user:1' : 'user:2',
            scopes: ['read'],
            roles: [],
            scheme: authHeader ? 'bearer' : 'api-key',
            claims: {},
          },
        };
      },
    },
    {
      ttlMs: 60_000,
      subscribeRevocation: (listener) => {
        listeners.add(listener);
        return () => {
          unsubscribed = true;
          listeners.delete(listener);
        };
      },
    },
  );

  await cached.authenticate(request({ authorization: 'Bearer u1-bearer' }));
  await cached.authenticate(request({ 'x-api-key': 'u1-apikey' }));
  await cached.authenticate(request({ authorization: 'Bearer u2-bearer' }));
  assertEquals(calls, 3);
  assertEquals(cached.size, 3);

  revokedTokens.add('u1-bearer');
  assertEquals(cached.revokeToken('u1-bearer'), 1);
  const afterTokenRevoke = await cached.authenticate(
    request({ authorization: 'Bearer u1-bearer' }),
  );
  assertEquals(afterTokenRevoke, { ok: false, reason: 'revoked' });
  assertEquals(calls, 4);

  revokedTokens.add('u1-apikey');
  for (const listener of listeners) {
    listener({ type: 'subject', subject: 'user:1' });
  }
  const afterSubjectPush = await cached.authenticate(request({ 'x-api-key': 'u1-apikey' }));
  assertEquals(afterSubjectPush, { ok: false, reason: 'revoked' });
  assertEquals(calls, 5);

  const stillCached = await cached.authenticate(request({ authorization: 'Bearer u2-bearer' }));
  assertEquals(stillCached.ok, true);
  assertEquals(calls, 5);

  const inFlightPromise = cached.authenticate(request({ authorization: 'Bearer tok-race' }));
  cached.revokeToken('tok-race');
  revokedTokens.add('tok-race');
  releaseInFlight?.();
  await inFlightPromise;

  const afterRace = await cached.authenticate(request({ authorization: 'Bearer tok-race' }));
  assertEquals(afterRace, { ok: false, reason: 'revoked' });
  assertEquals(calls, 7);

  cached.close();
  assertEquals(unsubscribed, true);
  assertEquals(cached.size, 0);
});

Deno.test('createCachedAuthenticator evicts least-recently-used entries at maxEntries', async () => {
  let calls = 0;
  const cached = createCachedAuthenticator(
    {
      authenticate: (req): AuthnResult => {
        calls += 1;
        return {
          ok: true,
          principal: {
            subject: req.header('authorization') ?? 'anon',
            scopes: [],
            roles: [],
            scheme: 'bearer',
            claims: {},
          },
        };
      },
    },
    { maxEntries: 2, ttlMs: 60_000 },
  );

  await cached.authenticate(request({ authorization: 'Bearer A' }));
  await cached.authenticate(request({ authorization: 'Bearer B' }));
  await cached.authenticate(request({ authorization: 'Bearer A' }));
  await cached.authenticate(request({ authorization: 'Bearer C' }));

  assertEquals(cached.size, 2);
  assertEquals(calls, 3);

  await cached.authenticate(request({ authorization: 'Bearer A' }));
  await cached.authenticate(request({ authorization: 'Bearer C' }));
  assertEquals(calls, 3);

  await cached.authenticate(request({ authorization: 'Bearer B' }));
  assertEquals(calls, 4);
  cached.close();
});

Deno.test('createStaticCredentialAuthenticator verifies pre-hashed tokens in constant time and isolates binary claims', () => {
  const staticAuth = createStaticCredentialAuthenticator({
    credentials: {
      'token-alpha': {
        subject: 'service:alpha',
        scopes: ['read'],
        roles: ['service'],
        claims: { tenant: 'a', keyBytes: new Uint8Array([1, 2, 3]) },
      },
      'token-beta': {
        subject: 'service:beta',
      },
    },
  });

  const match1 = staticAuth.authenticate(request({ authorization: 'Bearer token-alpha' }));
  const match2 = staticAuth.authenticate(request({ 'x-api-key': 'token-alpha' }));
  const bad = staticAuth.authenticate(request({ authorization: 'Bearer token-wrong' }));

  assertEquals(bad, { ok: false, reason: 'invalid-credential' });
  assertEquals(match1 instanceof Promise, false);
  if (!(match1 instanceof Promise) && !(match2 instanceof Promise) && match1.ok && match2.ok) {
    assertStrictEquals(match1.principal !== match2.principal, true);
    assertStrictEquals(match1.principal.scheme, 'bearer');
    assertStrictEquals(match2.principal.scheme, 'api-key');
    const bytes1 = match1.principal.claims.keyBytes as Uint8Array;
    const bytes2 = match2.principal.claims.keyBytes as Uint8Array;
    bytes1[0] = 99;
    assertEquals(bytes2[0], 1);
  }
});

Deno.test('subject-hash skips disabled audit log levels and matches WebCrypto SHA-256 prefix', async () => {
  const encoder = new TextEncoder();
  const expectedDigest = new Uint8Array(
    await crypto.subtle.digest('SHA-256', encoder.encode('user:audit-1')),
  );
  const expectedPrefix = Array.from(expectedDigest.slice(0, 8))
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('');

  assertStrictEquals(hashAuditSubject('user:audit-1'), expectedPrefix);
  assertStrictEquals(hashAuditSubject('user:audit-1'), expectedPrefix);
  assertEquals(SUBJECT_HASH_CACHE_MAX_ENTRIES, 4096);

  const records: LogRecord[] = [];
  const logger = createLogger(['netscript', 'service', 'auth', 'test']);
  const principal = {
    subject: 'user:audit-1',
    scopes: [],
    roles: [],
    scheme: 'bearer' as const,
    claims: {},
  };

  await configure({
    reset: true,
    sinks: { memory: (record: LogRecord) => records.push(record) },
    loggers: [
      { category: ['netscript'], sinks: ['memory'], lowestLevel: 'error' },
      { category: ['logtape', 'meta'], sinks: [], lowestLevel: 'warning' },
    ],
  });

  try {
    logInProcessAuthDecision(
      {
        logger,
        requestId: 'req-1',
        serviceName: 'orders',
        procedureKey: 'orders.get',
      },
      { stage: 'authn', decision: 'allow', principal },
    );
    assertEquals(records.length, 0);

    await configure({
      reset: true,
      sinks: { memory: (record: LogRecord) => records.push(record) },
      loggers: [
        { category: ['netscript'], sinks: ['memory'], lowestLevel: 'warning' },
        { category: ['logtape', 'meta'], sinks: [], lowestLevel: 'warning' },
      ],
    });

    const app = new Hono<{ Variables: { logger: Logger } }>();
    app.get('/orders', (c) => {
      c.set('logger', logger);
      logHttpAuthDecision(c, { stage: 'authn', decision: 'allow', principal });
      logHttpAuthDecision(c, {
        stage: 'authz',
        decision: 'deny',
        principal,
        reason: 'forbidden',
      });
      return c.text('ok');
    });
    const res = await app.request('/orders');
    assertEquals(res.status, 200);
    assertEquals(records.length, 1);
    assertEquals(records[0]?.level, 'warning');
    assertEquals(records[0]?.properties.subjectHash, expectedPrefix);
  } finally {
    await configure({ reset: true, sinks: {}, loggers: [] });
  }
});

Deno.test('createCachedAuthenticator bypasses caching for internal service principals so WeakSet brand survives repeat requests', async () => {
  const secret = await createInstallationSecret('dev-secret-key-for-cached-auth-test-0001');
  const internalToken = await deriveInternalCredential(secret, 'orders');
  const internalAuth = createInternalCredentialAuthenticator({ secret, service: 'orders' });
  const userAuth = createStaticCredentialAuthenticator({
    credentials: {
      'user-tok': { subject: 'user:7', scopes: ['orders:read'] },
    },
  });
  const composite = createCompositeAuthenticator([internalAuth, userAuth]);
  const cached = createCachedAuthenticator(composite, { ttlMs: 60_000 });

  const intFirst = await cached.authenticate(request({ authorization: `Bearer ${internalToken}` }));
  const intSecond = await cached.authenticate(
    request({ authorization: `Bearer ${internalToken}` }),
  );
  assertEquals(intFirst.ok, true);
  assertEquals(intSecond.ok, true);
  if (intFirst.ok && intSecond.ok) {
    assertEquals(isInternalServicePrincipal(intFirst.principal), true);
    assertEquals(isInternalServicePrincipal(intSecond.principal), true);
  }
  assertEquals(cached.size, 0);

  const userFirst = await cached.authenticate(request({ authorization: 'Bearer user-tok' }));
  const userSecond = await cached.authenticate(request({ authorization: 'Bearer user-tok' }));
  assertEquals(userFirst.ok, true);
  assertEquals(userSecond.ok, true);
  if (userFirst.ok && userSecond.ok) {
    assertEquals(isInternalServicePrincipal(userFirst.principal), false);
    assertEquals(isInternalServicePrincipal(userSecond.principal), false);
  }
  assertEquals(cached.size, 1);

  const directCached = createCachedAuthenticator(internalAuth, { ttlMs: 60_000 });
  const direct1 = await directCached.authenticate(
    request({ authorization: `Bearer ${internalToken}` }),
  );
  const direct2 = await directCached.authenticate(
    request({ authorization: `Bearer ${internalToken}` }),
  );
  assertEquals(direct1.ok && isInternalServicePrincipal(direct1.principal), true);
  assertEquals(direct2.ok && isInternalServicePrincipal(direct2.principal), true);
  assertEquals(directCached.size, 0);

  cached.close();
  directCached.close();
});

Deno.test('static and cached authenticators isolate Date, Set, Map, and nested binary claims per request', async () => {
  const staticAuth = createStaticCredentialAuthenticator({
    credentials: {
      'tok-slots': {
        subject: 'user:slots',
        claims: {
          issuedAt: new Date(1_700_000_000_000),
          tags: new Set(['alpha']),
          meta: new Map([['buf', new Uint8Array([1, 2, 3])]]),
        },
      },
    },
  });
  const cached = createCachedAuthenticator(staticAuth, { ttlMs: 60_000 });

  const s1 = await staticAuth.authenticate(request({ authorization: 'Bearer tok-slots' }));
  assertEquals(s1.ok, true);
  if (s1.ok) {
    (s1.principal.claims.issuedAt as Date).setTime(0);
    (s1.principal.claims.tags as Set<string>).add('mutated');
    const buf = (s1.principal.claims.meta as Map<string, Uint8Array>).get('buf')!;
    buf[0] = 99;
  }

  const s2 = await staticAuth.authenticate(request({ authorization: 'Bearer tok-slots' }));
  assertEquals(s2.ok, true);
  if (s2.ok) {
    assertEquals((s2.principal.claims.issuedAt as Date).getTime(), 1_700_000_000_000);
    assertEquals([...(s2.principal.claims.tags as Set<string>)], ['alpha']);
    assertEquals(
      [...(s2.principal.claims.meta as Map<string, Uint8Array>).get('buf')!],
      [1, 2, 3],
    );
  }

  const c1 = await cached.authenticate(request({ authorization: 'Bearer tok-slots' }));
  assertEquals(c1.ok, true);
  if (c1.ok) {
    (c1.principal.claims.issuedAt as Date).setTime(123);
    (c1.principal.claims.tags as Set<string>).add('cached-mutated');
    (c1.principal.claims.meta as Map<string, Uint8Array>).set('extra', new Uint8Array([9]));
  }

  const c2 = await cached.authenticate(request({ authorization: 'Bearer tok-slots' }));
  assertEquals(c2.ok, true);
  if (c2.ok) {
    assertEquals((c2.principal.claims.issuedAt as Date).getTime(), 1_700_000_000_000);
    assertEquals([...(c2.principal.claims.tags as Set<string>)], ['alpha']);
    assertEquals((c2.principal.claims.meta as Map<string, Uint8Array>).has('extra'), false);
    assertEquals(
      [...(c2.principal.claims.meta as Map<string, Uint8Array>).get('buf')!],
      [1, 2, 3],
    );
  }
  cached.close();
});

Deno.test('createCachedAuthenticator prevents cookie/Bearer cross-scheme poisoning and dual-header cache smuggling', async () => {
  const bearerAuth = createStaticCredentialAuthenticator({
    credentials: { 'real-bearer': { subject: 'user:bearer', scopes: ['read'] } },
  });
  const cookieAuth: AuthenticatorPort = {
    authenticate(req) {
      if (req.header('cookie') === 'session=valid') {
        return {
          ok: true,
          principal: {
            subject: 'user:cookie-owner',
            scopes: ['admin'],
            roles: ['owner'],
            scheme: 'custom',
            claims: { sessionId: 'sess_1' },
          },
        };
      }
      return { ok: false, reason: 'missing-credential' };
    },
  };
  const trustedHeaderAuth: AuthenticatorPort = {
    authenticate(req) {
      const sub = req.header('x-forwarded-user');
      if (sub) {
        return {
          ok: true,
          principal: { subject: sub, scopes: [], roles: [], scheme: 'trusted-header', claims: {} },
        };
      }
      return { ok: false, reason: 'missing-credential' };
    },
  };

  const compositeWithCookie = createCompositeAuthenticator([bearerAuth, cookieAuth]);
  const cached = createCachedAuthenticator(compositeWithCookie, { ttlMs: 60_000 });

  // 1. Cookie + arbitrary Bearer must NOT cache cookie principal under "Bearer public"
  const cookieRes = await cached.authenticate(
    request({ authorization: 'Bearer public', cookie: 'session=valid' }),
  );
  assertEquals(cookieRes.ok, true);
  assertEquals(cached.size, 0);

  const bearerOnly = await cached.authenticate(request({ authorization: 'Bearer public' }));
  assertEquals(bearerOnly.ok, false);
  assertEquals(cached.size, 0);

  // 2. Trusted-header fallback without Cookie must NOT cache under Bearer due to scheme mismatch
  const compositeWithTrusted = createCompositeAuthenticator([bearerAuth, trustedHeaderAuth]);
  const cachedTrusted = createCachedAuthenticator(compositeWithTrusted, { ttlMs: 60_000 });
  const trustedRes = await cachedTrusted.authenticate(
    request({ authorization: 'Bearer spoof', 'x-forwarded-user': 'admin:1' }),
  );
  assertEquals(trustedRes.ok, true);
  assertEquals(cachedTrusted.size, 0);
  const afterSpoof = await cachedTrusted.authenticate(request({ authorization: 'Bearer spoof' }));
  assertEquals(afterSpoof.ok, false);

  // 3. Dual Authorization + x-api-key headers bypass cache
  const dualRes = await cached.authenticate(
    request({ authorization: 'Bearer wrong', 'x-api-key': 'real-bearer' }),
  );
  assertEquals(dualRes.ok, false);
  assertEquals(cached.size, 0);

  cached.close();
  cachedTrusted.close();
});

Deno.test('static and cached authenticators freeze nested arrays inside custom class instances in claims', async () => {
  class Context {
    permissions = ['read'];
    nested = { tags: ['alpha'] };
  }

  const staticAuth = createStaticCredentialAuthenticator({
    credentials: {
      'tok-class': {
        subject: 'user:ctx',
        claims: { context: new Context() },
      },
    },
  });
  const cached = createCachedAuthenticator(staticAuth, { ttlMs: 60_000 });

  const s1 = await staticAuth.authenticate(request({ authorization: 'Bearer tok-class' }));
  assertEquals(s1.ok, true);
  if (s1.ok) {
    const ctx = s1.principal.claims.context as {
      permissions: string[];
      nested: { tags: string[] };
    };
    assertThrows(() => ctx.permissions.push('admin'), TypeError);
    assertThrows(() => ctx.nested.tags.push('beta'), TypeError);
  }
  const s2 = await staticAuth.authenticate(request({ authorization: 'Bearer tok-class' }));
  assertEquals(s2.ok, true);
  if (s2.ok) {
    const ctx = s2.principal.claims.context as { permissions: string[] };
    assertEquals(ctx.permissions, ['read']);
  }

  const c1 = await cached.authenticate(request({ authorization: 'Bearer tok-class' }));
  assertEquals(c1.ok, true);
  if (c1.ok) {
    const ctx = c1.principal.claims.context as { permissions: string[] };
    assertThrows(() => ctx.permissions.push('mutated'), TypeError);
  }
  const c2 = await cached.authenticate(request({ authorization: 'Bearer tok-class' }));
  assertEquals(c2.ok, true);
  if (c2.ok) {
    const ctx = c2.principal.claims.context as { permissions: string[] };
    assertEquals(ctx.permissions, ['read']);
  }
  cached.close();
});

Deno.test('cached authentication counts slow lookups against the trust window', async () => {
  for (const duration of [5_000, 10_000, 10_001]) {
    let now = 0;
    let calls = 0;
    const cached = createCachedAuthenticator({
      authenticate() {
        calls++;
        now += duration;
        return Promise.resolve({
          ok: true as const,
          principal: { subject: 'user', scheme: 'bearer', roles: [], scopes: [], claims: {} },
        });
      },
    }, { ttlMs: 10_000, now: () => now });
    const req = request({ authorization: 'Bearer slow' });
    assertEquals((await cached.authenticate(req)).ok, true);
    assertEquals(cached.size, duration < 10_000 ? 1 : 0);
    if (duration < 10_000) {
      now = 9_999;
      await cached.authenticate(req);
      assertEquals(calls, 1);
      now++;
    }
    await cached.authenticate(req);
    assertEquals(calls, 2);
  }
});
