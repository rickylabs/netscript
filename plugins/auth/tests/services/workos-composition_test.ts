import { assert, assertEquals } from '@std/assert';
import { DenoKvAdapter } from '@netscript/kv';
import { createWorkosRevocationStore } from '@netscript/auth-workos';
import { createAuthServiceBackendRegistry } from '../../services/src/backend-registry.ts';
import type { AuthPluginServiceContext } from '../../services/src/init.ts';
import createAuthService from '../../services/src/main.ts';
import {
  sessionClient,
  sessionRequest,
} from '../../../../packages/auth-workos/tests/testing/revocation-fixture.ts';

Deno.test('shipped WorkOS registry and main share the host KV, cookie policy, worker and service logger', async () => {
  await using kv = new DenoKvAdapter(await Deno.openKv(':memory:'));
  const entered = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const logs: Array<{ message: string; fields: Record<string, unknown> }> = [];
  const env = {
    PORT: '0',
    NETSCRIPT_AUTH_BACKEND: 'workos',
    WORKOS_COOKIE_PASSWORD: 'x'.repeat(32),
    NETSCRIPT_AUTH_COOKIE_NAME: 'configured_session',
    WORKOS_ACCESS_TOKEN_MAX_LIFETIME_MS: '3600000',
  };
  let lists = 0;
  const client = sessionClient(Math.floor(Date.now() / 1000) - 60);
  const store = createWorkosRevocationStore(kv);
  await store.revokeSubject('alice', new Date().toISOString());
  const workos: NonNullable<AuthPluginServiceContext['workos']> = {
    userManagement: {
      loadSealedSession(options) {
        assertEquals(options.cookiePassword, env.WORKOS_COOKIE_PASSWORD);
        return client.userManagement.loadSealedSession(options);
      },
      async listSessions(subject, options) {
        assertEquals(subject, 'alice');
        assertEquals(options.limit, 50);
        if (++lists === 1) throw new Error('provider-secret-must-not-leak');
        entered.resolve();
        await release.promise;
        return {
          data: [{ id: 'a', userId: 'alice', createdAt: new Date('2026-01-01T00:00:00.000Z') }],
          listMetadata: {},
        };
      },
      revokeSession: () => Promise.resolve(),
    },
  };
  const registry = await createAuthServiceBackendRegistry({ env, kv, workos });
  assertEquals(registry.cookieName, env.NETSCRIPT_AUTH_COOKIE_NAME);
  assert(registry.background);
  const ctx: AuthPluginServiceContext = {
    env,
    kv,
    workos,
    db: {
      getClient: () => {
        throw new Error('WorkOS auth must not request the host SQL client.');
      },
    },
    contracts: {},
    logger: {
      error: (message: string, fields: Record<string, unknown>) => logs.push({ message, fields }),
    },
  };
  const service = await createAuthService(ctx);
  try {
    await entered.promise; // Only main starts the worker; no application request has occurred.
    assertEquals(
      (await registry.resolveBackend().authenticate(sessionRequest('alice:b'))).ok,
      false,
    );
    assertEquals((await registry.resolveBackend().authenticate(sessionRequest('bob:c'))).ok, true);
    const origin = `http://127.0.0.1:${service.addr.port}`;
    const me = await fetch(`${origin}/api/v1/auth/me`, {
      headers: { cookie: 'configured_session=bob:c' },
    });
    assertEquals((await me.json()).authenticated, true);
    const wrong = await fetch(`${origin}/api/v1/auth/me`, {
      headers: { cookie: 'wos-session=bob:c' },
    });
    assertEquals((await wrong.json()).authenticated, false);
    const stopped = service.stop();
    // The runtime signal hook is proven separately; this releases the held SDK page for manual drain.
    release.resolve();
    await stopped;
  } finally {
    release.resolve();
    await service.stop();
  }
  assertEquals(lists, 2);
  assertEquals(await store.isRevoked('alice', 'a', Date.parse('2026-01-01T00:00:00.000Z')), true);
  assertEquals(logs, [{
    message: 'WorkOS revocation worker retrying after failure.',
    fields: {
      component: 'workos-revocation',
      stage: 'delivery',
    },
  }]);
});

Deno.test('shipped WorkOS registry preserves in-process user, populates /me, refreshes expired cookies, supports single-session signout, and strips PII from durable streams', async () => {
  const { emitSessionRevoked } = await import('../../streams/server.ts');
  await using kv = new DenoKvAdapter(await Deno.openKv(':memory:'));
  const nowSec = Math.floor(Date.now() / 1000);
  const validJwt = `h.${btoa(JSON.stringify({ iat: nowSec - 10, exp: nowSec + 3600 }))}.s`;
  const richUser = {
    id: 'user_ada',
    email: 'ada@example.com',
    emailVerified: true,
    name: 'Ada Lovelace',
    firstName: 'Ada',
    lastName: 'Lovelace',
    profilePictureUrl: 'https://cdn.example.com/ada.png',
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
    updatedAt: new Date('2026-01-01T00:00:00.000Z'),
    externalId: 'ext_secret',
    metadata: { internalTier: 'vip' },
  };
  const revokedSessions: string[] = [];
  const env = {
    PORT: '0',
    NETSCRIPT_AUTH_BACKEND: 'workos',
    WORKOS_COOKIE_PASSWORD: 'x'.repeat(32),
    NETSCRIPT_AUTH_COOKIE_NAME: 'wos-session',
  };
  const workos: NonNullable<AuthPluginServiceContext['workos']> = {
    userManagement: {
      loadSealedSession: ({ sessionData }) => ({
        authenticate: () => {
          if (sessionData === 'expired-cookie') {
            return Promise.resolve({ authenticated: false as const, reason: 'invalid_jwt' });
          }
          return Promise.resolve({
            authenticated: true as const,
            accessToken: validJwt,
            sessionId: sessionData === 'sess_other' ? 'sess_other' : 'sess_ada',
            user: richUser,
          });
        },
        refresh: () =>
          Promise.resolve({
            authenticated: true as const,
            sessionId: 'sess_ada',
            sealedSession: 'rotated-cookie',
            session: { accessToken: validJwt },
            user: richUser,
          }),
      }),
      listSessions: () => Promise.resolve({ data: [], listMetadata: {} }),
      revokeSession: ({ sessionId }) => {
        revokedSessions.push(sessionId);
        return Promise.resolve();
      },
    },
  };
  const registry = await createAuthServiceBackendRegistry({ env, kv, workos });
  const backend = registry.resolveBackend();
  assertEquals(backend.mayEmitSetCookies, true);

  // In-process principal keeps the full raw SDK User.
  const authn = await backend.authenticate(sessionRequest('user_ada:sess_ada'));
  assert(authn.ok);
  assertEquals(authn.principal.claims.workosUser, richUser);

  // Stream producer strips workosUser, accessTokenClaims, and PII before upserting.
  const { MemoryStreamProducer } = await import('@netscript/plugin-streams-core/testing');
  const session = await backend.sessions.getSession({ token: 'sess_ada' });
  assert(session);
  const producer = new MemoryStreamProducer();
  emitSessionRevoked(session, { producer });
  const upserts = producer.events().filter((event) =>
    event.operation === 'upsert' && event.entityType === 'authSession'
  );
  assertEquals(upserts.length, 1);
  const streamSession = upserts[0].value as { readonly claims: Record<string, unknown> };
  assertEquals(streamSession.claims.workosUser, undefined);
  assertEquals(streamSession.claims.accessTokenClaims, undefined);
  assertEquals(streamSession.claims.email, undefined);
  assertEquals(streamSession.claims.name, undefined);
  assertEquals(streamSession.claims.metadata, undefined);
  assertEquals(streamSession.claims.externalId, undefined);

  const serviceCtx: AuthPluginServiceContext = {
    env,
    kv,
    workos,
    db: { getClient: () => Promise.resolve(undefined) },
    contracts: {},
    logger: {},
  };
  const service = await createAuthService(serviceCtx);
  try {
    const origin = `http://127.0.0.1:${service.addr.port}`;
    // Expired cookie triggers refresh:'on-expiry' on /me, emits Set-Cookie, and populates user profile.
    const me = await fetch(`${origin}/api/v1/auth/me`, {
      headers: { cookie: 'wos-session=expired-cookie' },
    });
    assertEquals(me.status, 200);
    const setCookies = me.headers.getSetCookie();
    assert(setCookies.some((c) => c.startsWith('wos-session=rotated-cookie;')));
    const meBody = await me.json();
    assertEquals(meBody.authenticated, true);
    assertEquals(meBody.user.displayName, 'Ada Lovelace');
    assertEquals(meBody.user.email, 'ada@example.com');
    assertEquals(meBody.user.emailVerified, true);
    assertEquals(meBody.user.imageUrl, 'https://cdn.example.com/ada.png');
    assertEquals(meBody.session.claims.workosUser.metadata, undefined);
    assertEquals(meBody.session.claims.workosUser.externalId, undefined);
    assertEquals(meBody.session.claims.workosUser.createdAt, '2026-01-01T00:00:00.000Z');

    // Single-session signout revokes only sess_ada while leaving sess_other active.
    const signoutRes = await fetch(`${origin}/api/v1/auth/signout`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: 'wos-session=rotated-cookie' },
      body: JSON.stringify({}),
    });
    assertEquals(signoutRes.status, 200);
    assertEquals((await signoutRes.json()).signedOut, true);
    assertEquals(revokedSessions, ['sess_ada']);
    const afterSignout = await fetch(`${origin}/api/v1/auth/me`, {
      headers: { cookie: 'wos-session=rotated-cookie' },
    });
    assertEquals((await afterSignout.json()).authenticated, false);
    const sibling = await fetch(`${origin}/api/v1/auth/me`, {
      headers: { cookie: 'wos-session=sess_other' },
    });
    assertEquals((await sibling.json()).authenticated, true);
  } finally {
    await service.stop();
  }
});

Deno.test('shipped WorkOS registry accepts raw AuthKit bearer JWTs on /me, splits comma WORKOS_ISSUER, and validates API env options', async () => {
  const { assertRejects } = await import('@std/assert');
  await using kv = new DenoKvAdapter(await Deno.openKv(':memory:'));
  const keyPair = await crypto.subtle.generateKey(
    {
      name: 'RSASSA-PKCS1-v1_5',
      modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: 'SHA-256',
    },
    true,
    ['sign', 'verify'],
  );
  const jwk = await crypto.subtle.exportKey('jwk', keyPair.publicKey);
  const jwksServer = Deno.serve(
    { port: 0 },
    () => Response.json({ keys: [{ ...jwk, kid: 'k1', alg: 'RS256', use: 'sig' }] }),
  );
  const toBase64Url = (bytes: Uint8Array): string =>
    btoa(String.fromCharCode(...bytes))
      .replaceAll('+', '-')
      .replaceAll('/', '_')
      .replaceAll('=', '');
  const signRs256 = async (payload: Record<string, unknown>): Promise<string> => {
    const enc = new TextEncoder();
    const header = toBase64Url(enc.encode(JSON.stringify({ alg: 'RS256', kid: 'k1', typ: 'JWT' })));
    const body = toBase64Url(enc.encode(JSON.stringify(payload)));
    const sig = new Uint8Array(
      await crypto.subtle.sign(
        'RSASSA-PKCS1-v1_5',
        keyPair.privateKey,
        enc.encode(`${header}.${body}`),
      ),
    );
    return `${header}.${body}.${toBase64Url(sig)}`;
  };
  try {
    const baseEnv = {
      PORT: '0',
      NETSCRIPT_AUTH_BACKEND: 'workos',
      WORKOS_API_KEY: 'sk_test_123',
      WORKOS_CLIENT_ID: 'client_123',
      WORKOS_COOKIE_PASSWORD: 'x'.repeat(32),
      WORKOS_API_HOSTNAME: '127.0.0.1',
      WORKOS_API_HTTPS: 'false',
      WORKOS_API_PORT: String(jwksServer.addr.port),
      WORKOS_ISSUER:
        'https://issuer-a.example.test, https://api.workos.com/user_management/client_123',
    };

    await assertRejects(
      () =>
        createAuthServiceBackendRegistry({
          env: { ...baseEnv, WORKOS_API_HTTPS: 'yes' },
          kv,
        }),
      RangeError,
      'WORKOS_API_HTTPS',
    );
    await assertRejects(
      () =>
        createAuthServiceBackendRegistry({
          env: { ...baseEnv, WORKOS_API_PORT: '70000' },
          kv,
        }),
      RangeError,
      'WORKOS_API_PORT',
    );

    const service = await createAuthService({
      env: baseEnv,
      kv,
      db: { getClient: () => Promise.resolve(undefined) },
      contracts: {},
      logger: {},
    });
    try {
      const nowSec = Math.floor(Date.now() / 1000);
      const token = await signRs256({
        sub: 'user_jwt_1',
        sid: 'sess_jwt_1',
        iss: 'https://api.workos.com/user_management/client_123',
        iat: nowSec,
        exp: nowSec + 300,
        auth_time: nowSec - 5,
        client_id: 'client_123',
        org_id: 'org_jwt',
        permissions: ['docs:read'],
      });

      const origin = `http://127.0.0.1:${service.addr.port}`;
      const res = await fetch(`${origin}/api/v1/auth/me`, {
        headers: { authorization: `Bearer ${token}` },
      });
      assertEquals(res.status, 200);
      const body = await res.json();
      assertEquals(body.authenticated, true);
      assertEquals(body.user.id, 'user_jwt_1');
      assertEquals(body.session.id, 'sess_jwt_1');
      assertEquals(body.session.scopes, ['docs:read']);
    } finally {
      await service.stop();
    }
  } finally {
    await jwksServer.shutdown();
  }
});

Deno.test('WorkOS dual-credential requests enforce consistent bearer-first precedence on /me, /session, and /signout', async () => {
  await using kv = new DenoKvAdapter(await Deno.openKv(':memory:'));
  const keyPair = await crypto.subtle.generateKey(
    {
      name: 'RSASSA-PKCS1-v1_5',
      modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: 'SHA-256',
    },
    true,
    ['sign', 'verify'],
  );
  const jwk = await crypto.subtle.exportKey('jwk', keyPair.publicKey);
  const jwksServer = Deno.serve(
    { port: 0 },
    () => Response.json({ keys: [{ ...jwk, kid: 'k1', alg: 'RS256', use: 'sig' }] }),
  );
  const toBase64Url = (bytes: Uint8Array): string =>
    btoa(String.fromCharCode(...bytes))
      .replaceAll('+', '-')
      .replaceAll('/', '_')
      .replaceAll('=', '');
  const signRs256 = async (payload: Record<string, unknown>): Promise<string> => {
    const enc = new TextEncoder();
    const header = toBase64Url(enc.encode(JSON.stringify({ alg: 'RS256', kid: 'k1', typ: 'JWT' })));
    const body = toBase64Url(enc.encode(JSON.stringify(payload)));
    const sig = new Uint8Array(
      await crypto.subtle.sign(
        'RSASSA-PKCS1-v1_5',
        keyPair.privateKey,
        enc.encode(`${header}.${body}`),
      ),
    );
    return `${header}.${body}.${toBase64Url(sig)}`;
  };
  try {
    const nowSec = Math.floor(Date.now() / 1000);
    const aliceJwt = `h.${btoa(JSON.stringify({ iat: nowSec - 10, exp: nowSec + 3600 }))}.s`;
    const bobJwt = await signRs256({
      sub: 'user_bob',
      sid: 'sess_bob',
      iss: 'https://api.workos.com/user_management/client_123',
      iat: nowSec,
      exp: nowSec + 300,
      auth_time: nowSec - 5,
      client_id: 'client_123',
    });
    const { WorkOS } = await import('@workos-inc/node');
    const sdk = new WorkOS('sk_test_123', {
      clientId: 'client_123',
      apiHostname: '127.0.0.1',
      port: jwksServer.addr.port,
      https: false,
    });
    const revokedUpstream: string[] = [];
    let aliceRefreshes = 0;
    const workos: NonNullable<AuthPluginServiceContext['workos']> = {
      userManagement: {
        loadSealedSession: ({ sessionData }) => ({
          authenticate: () => {
            if (sessionData === 'alice-expired') {
              return Promise.resolve({ authenticated: false as const, reason: 'invalid_jwt' });
            }
            if (sessionData === 'alice-cookie') {
              return Promise.resolve({
                authenticated: true as const,
                accessToken: aliceJwt,
                sessionId: 'sess_alice',
                user: { id: 'user_alice' },
              });
            }
            return Promise.resolve({
              authenticated: false as const,
              reason: 'invalid_session_cookie',
            });
          },
          refresh: () => {
            aliceRefreshes++;
            return Promise.resolve({
              authenticated: true as const,
              sessionId: 'sess_alice',
              sealedSession: 'alice-rotated',
              session: { accessToken: aliceJwt },
              user: { id: 'user_alice' },
            });
          },
        }),
        verifyAccessToken: (token: string) => sdk.userManagement.verifyAccessToken(token),
        listSessions: () => Promise.resolve({ data: [], listMetadata: {} }),
        revokeSession: ({ sessionId }) => {
          revokedUpstream.push(sessionId);
          return Promise.resolve();
        },
      },
    } as NonNullable<AuthPluginServiceContext['workos']>;

    const dualCtx: AuthPluginServiceContext = {
      env: {
        PORT: '0',
        NETSCRIPT_AUTH_BACKEND: 'workos',
        WORKOS_CLIENT_ID: 'client_123',
        WORKOS_COOKIE_PASSWORD: 'x'.repeat(32),
        NETSCRIPT_AUTH_COOKIE_NAME: 'wos-session',
      },
      kv,
      workos,
      db: { getClient: () => Promise.resolve(undefined) },
      contracts: {},
      logger: {},
    };
    const service = await createAuthService(dualCtx);
    try {
      const origin = `http://127.0.0.1:${service.addr.port}`;
      // Dual-credential (Alice's expired cookie + Bob's valid JWT): Bob wins on /me and /session,
      // and Alice's cookie is never refreshed or emitted in Set-Cookie.
      const dualHeaders = {
        cookie: 'wos-session=alice-expired',
        authorization: `Bearer ${bobJwt}`,
      };
      const meRes = await fetch(`${origin}/api/v1/auth/me`, { headers: dualHeaders });
      assertEquals(meRes.status, 200);
      assertEquals(meRes.headers.getSetCookie(), []);
      assertEquals(aliceRefreshes, 0);
      const meBody = await meRes.json();
      assertEquals(meBody.authenticated, true);
      assertEquals(meBody.user.id, 'user_bob');
      assertEquals(meBody.session.id, 'sess_bob');

      const sessRes = await fetch(`${origin}/api/v1/auth/session`, { headers: dualHeaders });
      assertEquals(sessRes.status, 200);
      assertEquals((await sessRes.json()).session.id, 'sess_bob');

      // Invalid bearer + Alice's valid cookie must NOT fall back to Alice.
      const invalidDual = {
        cookie: 'wos-session=alice-cookie',
        authorization: 'Bearer not-a-valid-token',
      };
      assertEquals(
        (await (await fetch(`${origin}/api/v1/auth/me`, { headers: invalidDual })).json())
          .authenticated,
        false,
      );
      assertEquals(
        (await (await fetch(`${origin}/api/v1/auth/session`, { headers: invalidDual })).json())
          .authenticated,
        false,
      );

      // Malformed authorization header is not a bearer credential: falls back to Alice's cookie on both.
      for (const badAuth of ['Bearer', 'Basic abc', 'Bearer a b', 'Bearer a,b']) {
        const headers = { cookie: 'wos-session=alice-cookie', authorization: badAuth };
        assertEquals(
          (await (await fetch(`${origin}/api/v1/auth/me`, { headers })).json()).session.id,
          'sess_alice',
        );
        assertEquals(
          (await (await fetch(`${origin}/api/v1/auth/session`, { headers })).json()).session.id,
          'sess_alice',
        );
      }

      // Dual-credential /signout (Alice's valid cookie + Bob's valid JWT): revokes Bob's session cleanly
      // and leaves Alice's cookie session untouched.
      const signoutRes = await fetch(`${origin}/api/v1/auth/signout`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          cookie: 'wos-session=alice-cookie',
          authorization: `Bearer ${bobJwt}`,
        },
        body: JSON.stringify({}),
      });
      assertEquals(signoutRes.status, 200);
      assertEquals((await signoutRes.json()).signedOut, true);
      assertEquals(revokedUpstream, ['sess_bob']);

      // Bob is now revoked; Alice's cookie session remains active.
      assertEquals(
        (await (await fetch(`${origin}/api/v1/auth/me`, {
          headers: { authorization: `Bearer ${bobJwt}` },
        })).json()).authenticated,
        false,
      );
      assertEquals(
        (await (await fetch(`${origin}/api/v1/auth/me`, {
          headers: { cookie: 'wos-session=alice-cookie' },
        })).json()).user.id,
        'user_alice',
      );
    } finally {
      await service.stop();
    }
  } finally {
    await jwksServer.shutdown();
  }
});

for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  Deno.test(`shipped main drains its shutdown hook on ${signal}`, async () => {
    const child = new Deno.Command(Deno.execPath(), {
      args: ['run', '--unstable-kv', '-A', 'plugins/auth/tests/testing/workos-shutdown-fixture.ts'],
      stdin: 'piped',
      stdout: 'piped',
      stderr: 'piped',
    }).spawn();
    const lines = child.stdout.pipeThrough(new TextDecoderStream()).pipeThrough(
      new TransformStream<string, string>({
        transform(chunk, controller) {
          controller.enqueue(chunk);
        },
      }),
    ).getReader();
    let text = '';
    try {
      while (!text.includes('worker-started\n')) {
        const result = await lines.read();
        assert(!result.done, text);
        text += result.value;
      }
      child.kill(signal);
      const writer = child.stdin.getWriter();
      await writer.write(new TextEncoder().encode('release\n'));
      await writer.close();
      while (true) {
        const result = await lines.read();
        if (result.done) break;
        text += result.value;
      }
      const status = await child.status;
      assertEquals(status.code, 0, text);
      assert(text.includes('worker-drained\n'), text);
    } finally {
      lines.releaseLock();
      if (!(await child.status).success) {
        const error = await new Response(child.stderr).text();
        console.error(error);
      } else await child.stderr.cancel();
    }
  });
}
