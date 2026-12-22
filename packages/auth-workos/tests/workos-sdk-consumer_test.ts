import { assert, assertEquals, assertRejects, assertStrictEquals } from '@std/assert';
import {
  type AuthenticateWithSessionCookieSuccessResponse,
  type RefreshSessionResponse,
  type User,
  WorkOS,
} from '@workos-inc/node';
import {
  type AuthnRequest,
  createWorkosAuthenticator,
  createWorkosBackend,
  createWorkosRevocationStore,
  WorkosProviderUnavailableError,
  type WorkosRevocationClient,
  type WorkosSessionClient,
} from '@netscript/auth-workos';
import { DenoKvAdapter } from '@netscript/kv';
import { exportJWK, generateKeyPair, SignJWT } from 'jose';

Deno.test('real WorkOS SDK client is accepted by sealed-session and revocation ports', async () => {
  const workos = new WorkOS('sk_test_123', { clientId: 'client_123' });
  const sessionClient: WorkosSessionClient<User> = workos;
  const revocationClient: WorkosRevocationClient = workos;
  assertStrictEquals(sessionClient, workos);
  assertStrictEquals(revocationClient, workos);
  const cookiePassword = 'x'.repeat(32);
  const backend = createWorkosBackend({ workos, cookiePassword });
  const authenticator = createWorkosAuthenticator({ workos, cookiePassword });
  assertEquals(backend.mayEmitSetCookies, undefined);
  assertEquals(authenticator.mayEmitSetCookies, undefined);
  assertEquals(await backend.authenticate(request), {
    ok: false,
    reason: 'workos_session_cookie_missing',
  });
  assertEquals(await authenticator.authenticate(request), {
    ok: false,
    reason: 'workos_session_cookie_missing',
  });
});

const user: User = {
  object: 'user',
  id: 'user_123',
  email: 'ada@example.com',
  emailVerified: true,
  profilePictureUrl: 'https://cdn.example.com/ada.png',
  name: 'Ada Lovelace',
  firstName: 'Ada',
  lastName: 'Lovelace',
  lastSignInAt: null,
  locale: 'en',
  createdAt: new Date('2026-01-01T00:00:00.000Z'),
  updatedAt: new Date('2026-01-01T00:00:00.000Z'),
  externalId: 'external_123',
  metadata: { team: 'engineering' },
};
const authenticated: AuthenticateWithSessionCookieSuccessResponse = {
  authenticated: true,
  accessToken: `header.${btoa(JSON.stringify({ iat: 1767225600, exp: 1767312000 }))}.signature`,
  authenticationMethod: 'Password',
  sessionId: 'sess_before',
  organizationId: 'org_123',
  role: 'admin',
  roles: ['member'],
  permissions: ['users:read'],
  entitlements: ['billing'],
  featureFlags: ['beta'],
  user,
};
const refreshed: Extract<RefreshSessionResponse, { authenticated: true }> = {
  ...authenticated,
  sessionId: 'sess_after',
  role: 'editor',
  roles: ['member'],
  permissions: ['users:write'],
  sealedSession: 'rotated-session',
  user: { ...user, metadata: { team: 'platform' } },
};
const request: AuthnRequest = {
  header: () => undefined,
  headers: () => new Headers(),
  cookie: () => '',
  method: 'GET',
  path: '/private',
};

Deno.test('SDK authentication keeps full user in-process, projects safe AuthSession claims, and exposes exp/mayEmitSetCookies', async () => {
  const workos = {
    userManagement: {
      loadSealedSession: () => ({
        authenticate: () => Promise.resolve(authenticated),
        refresh: (
          options?: Parameters<
            ReturnType<WorkOS['userManagement']['loadSealedSession']>['refresh']
          >[0],
        ) => {
          assertEquals(options, { cookiePassword: 'x'.repeat(32), organizationId: 'org_123' });
          return Promise.resolve(refreshed);
        },
      }),
    },
  };
  const backend = createWorkosBackend({ workos, cookiePassword: 'x'.repeat(32) });
  const credentialRequest: AuthnRequest = { ...request, cookie: () => 'sealed-session' };
  const result = await backend.authenticate(credentialRequest);
  assert(result.ok);
  assertEquals(result.principal.subject, user.id);
  assertEquals(result.principal.roles, ['admin', 'member']);
  assertEquals(result.principal.scopes, authenticated.permissions);
  assertStrictEquals(result.principal.claims.workosUser, user);
  assertEquals(result.principal.claims.exp, 1767312000);

  const session = await backend.sessions.getSession({ token: 'sealed-session' });
  assert(session);
  assertEquals(session.id, authenticated.sessionId);
  assertEquals(session.userId, user.id);
  assertEquals(session.issuedAt, '2026-01-01T00:00:00.000Z');
  assertEquals(session.expiresAt, '2026-01-02T00:00:00.000Z');
  // Session claims project an allowlist (ISO dates, no metadata or externalId) plus safe /me profile fields.
  assertEquals(session.claims.name, 'Ada Lovelace');
  assertEquals(session.claims.email, 'ada@example.com');
  assertEquals(session.claims.email_verified, true);
  assertEquals(session.claims.picture, 'https://cdn.example.com/ada.png');
  assertEquals(session.claims.workosUser, {
    id: 'user_123',
    email: 'ada@example.com',
    emailVerified: true,
    name: 'Ada Lovelace',
    firstName: 'Ada',
    lastName: 'Lovelace',
    profilePictureUrl: 'https://cdn.example.com/ada.png',
    locale: 'en',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    lastSignInAt: null,
  });

  const mapped = backend.principalMapper.mapSessionToPrincipal(session).principal;
  assertEquals(mapped.subject, result.principal.subject);
  assertEquals(mapped.roles, result.principal.roles);
  assertEquals(mapped.scopes, result.principal.scopes);
  assertEquals(mapped.claims.sessionId, authenticated.sessionId);
  assertEquals(mapped.claims.organizationId, authenticated.organizationId);

  const authenticator = createWorkosAuthenticator({
    workos,
    cookiePassword: 'x'.repeat(32),
    refresh: 'always',
  });
  assertEquals(authenticator.mayEmitSetCookies, true);
  const rotated = await authenticator.authenticate(credentialRequest);
  assert(rotated.ok);
  assertEquals(rotated.principal.subject, user.id);
  assertEquals(rotated.principal.roles, ['editor', 'member']);
  assertEquals(rotated.principal.scopes, refreshed.permissions);
  assertEquals(rotated.principal.claims.sessionId, refreshed.sessionId);
  assertEquals(rotated.principal.claims.organizationId, refreshed.organizationId);
  assertEquals(rotated.principal.claims.authenticationMethod, refreshed.authenticationMethod);
  assertEquals(rotated.principal.claims.entitlements, refreshed.entitlements);
  assertEquals(rotated.principal.claims.featureFlags, refreshed.featureFlags);
  assertStrictEquals(rotated.principal.claims.workosUser, refreshed.user);
  assertEquals(rotated.setCookies, [
    'wos-session=rotated-session; Path=/; HttpOnly; SameSite=Lax; Secure',
  ]);
});

Deno.test('refresh always preserves verified principal on transient failures and rejects terminal failures', async () => {
  const retryableFailure: Extract<RefreshSessionResponse, { authenticated: false }> = {
    authenticated: false,
    reason: 'rate_limit_exceeded' as Extract<
      RefreshSessionResponse,
      { retryable: true }
    >['reason'],
    retryable: true,
    retryAfter: 30,
  };
  const terminalFailure: Extract<RefreshSessionResponse, { authenticated: false }> = {
    authenticated: false,
    reason: 'invalid_grant' as Extract<
      RefreshSessionResponse,
      { retryable: false }
    >['reason'],
    retryable: false,
  };

  for (const mode of ['retryable', 'thrown'] as const) {
    const authenticator = createWorkosAuthenticator({
      workos: {
        userManagement: {
          loadSealedSession: () => ({
            authenticate: () => Promise.resolve(authenticated),
            refresh: () =>
              mode === 'retryable'
                ? Promise.resolve(retryableFailure)
                : Promise.reject(new Error('<html>503 Service Temporarily Unavailable</html>')),
          }),
        },
      },
      cookiePassword: 'x'.repeat(32),
      refresh: 'always',
    });
    const result = await authenticator.authenticate({ ...request, cookie: () => 'sealed-session' });
    assert(result.ok);
    assertEquals(result.principal.subject, user.id);
    assertEquals(result.principal.claims.sessionId, authenticated.sessionId);
    assertEquals(result.setCookies, undefined);
  }

  const terminalAuth = createWorkosAuthenticator({
    workos: {
      userManagement: {
        loadSealedSession: () => ({
          authenticate: () => Promise.resolve(authenticated),
          refresh: () => Promise.resolve(terminalFailure),
        }),
      },
    },
    cookiePassword: 'x'.repeat(32),
    refresh: 'always',
  });
  assertEquals(
    await terminalAuth.authenticate({ ...request, cookie: () => 'sealed-session' }),
    { ok: false, reason: 'workos_invalid_grant' },
  );
});

Deno.test('refresh on-expiry recovers invalid_jwt, skips refresh when valid, and throws 503 on transient outage', async () => {
  let refreshCalls = 0;
  const freshAuth = createWorkosAuthenticator({
    workos: {
      userManagement: {
        loadSealedSession: () => ({
          authenticate: () => Promise.resolve(authenticated),
          refresh: () => {
            refreshCalls++;
            return Promise.resolve(refreshed);
          },
        }),
      },
    },
    cookiePassword: 'x'.repeat(32),
    refresh: 'on-expiry',
  });
  assertEquals(freshAuth.mayEmitSetCookies, true);
  const validResult = await freshAuth.authenticate({ ...request, cookie: () => 'sealed' });
  assert(validResult.ok);
  assertEquals(refreshCalls, 0);
  assertEquals(validResult.setCookies, undefined);

  const expiredAuth = createWorkosAuthenticator({
    workos: {
      userManagement: {
        loadSealedSession: () => ({
          authenticate: () => Promise.resolve({ authenticated: false, reason: 'invalid_jwt' }),
          refresh: () => {
            refreshCalls++;
            return Promise.resolve({
              ...refreshed,
              session: { accessToken: authenticated.accessToken },
            });
          },
        }),
      },
    },
    cookiePassword: 'x'.repeat(32),
    refresh: 'on-expiry',
  });
  const recovered = await expiredAuth.authenticate({ ...request, cookie: () => 'expired-sealed' });
  assert(recovered.ok);
  assertEquals(refreshCalls, 1);
  assertEquals(recovered.principal.claims.sessionId, 'sess_after');
  assertEquals(recovered.principal.claims.exp, 1767312000);
  assertEquals(recovered.setCookies, [
    'wos-session=rotated-session; Path=/; HttpOnly; SameSite=Lax; Secure',
  ]);

  const outageAuth = createWorkosAuthenticator({
    workos: {
      userManagement: {
        loadSealedSession: () => ({
          authenticate: () => Promise.resolve({ authenticated: false, reason: 'invalid_jwt' }),
          refresh: () =>
            Promise.resolve({
              authenticated: false,
              reason: 'server_error',
              retryable: true,
            }),
        }),
      },
    },
    cookiePassword: 'x'.repeat(32),
    refresh: 'on-expiry',
  });
  const err = await assertRejects(
    async () => await outageAuth.authenticate({ ...request, cookie: () => 'expired-sealed' }),
    WorkosProviderUnavailableError,
  );
  assertEquals(err.code, 'workos_refresh_unavailable');
});

Deno.test('createWorkosBackend supports single-session revocation and raw AuthKit bearer JWTs', async () => {
  await using kv = new DenoKvAdapter(await Deno.openKv(':memory:'));
  const revocations = createWorkosRevocationStore(kv);
  const { publicKey, privateKey } = await generateKeyPair('RS256');
  const jwk = await exportJWK(publicKey);
  const server = Deno.serve(
    { port: 0 },
    () => Response.json({ keys: [{ ...jwk, kid: 'k1', alg: 'RS256', use: 'sig' }] }),
  );
  const revokedUpstream: string[] = [];
  try {
    const backend = createWorkosBackend({
      cookiePassword: 'x'.repeat(32),
      clientId: 'client_123',
      jwksUrl: `http://127.0.0.1:${server.addr.port}/jwks`,
      revocations,
      workos: {
        userManagement: {
          loadSealedSession: ({ sessionData }) => ({
            authenticate: () =>
              Promise.resolve({
                ...authenticated,
                sessionId: sessionData,
              }),
            refresh: () => Promise.resolve(refreshed),
          }),
          revokeSession: ({ sessionId }) => {
            revokedUpstream.push(sessionId);
            return Promise.resolve();
          },
          listSessions: () => Promise.resolve({ data: [], listMetadata: {} }),
        },
      } as WorkosSessionClient<User> & WorkosRevocationClient,
    });

    const nowSec = Math.floor(Date.now() / 1000);
    const bearerJwt = await new SignJWT({
      sid: 'sess_bearer',
      auth_time: nowSec - 5,
      client_id: 'client_123',
      org_id: 'org_bearer',
      permissions: ['items:read'],
    })
      .setProtectedHeader({ alg: 'RS256', kid: 'k1' })
      .setSubject('user_123')
      .setIssuer('https://api.workos.com/user_management/client_123')
      .setIssuedAt(nowSec)
      .setExpirationTime('5m')
      .sign(privateKey);

    const bearerReq: AuthnRequest = {
      ...request,
      header: (name) => name.toLowerCase() === 'authorization' ? `Bearer ${bearerJwt}` : undefined,
      headers: () => new Headers({ authorization: `Bearer ${bearerJwt}` }),
    };

    const bearerAuth = await backend.authenticate(bearerReq);
    assert(bearerAuth.ok);
    assertEquals(bearerAuth.principal.claims.sessionId, 'sess_bearer');

    const bearerSession = await backend.sessions.getSession({ token: bearerJwt });
    assert(bearerSession);
    assertEquals(bearerSession.id, 'sess_bearer');
    assertEquals(bearerSession.subject, 'user_123');
    assertEquals(bearerSession.scopes, ['items:read']);

    // Revoking sess_bearer fences it immediately without touching sibling cookie session sess_keep.
    const revoked = await backend.sessions.revokeSession('sess_bearer');
    assertEquals(revoked.state, 'revoked');
    assertEquals(revokedUpstream, ['sess_bearer']);
    assertEquals(await backend.sessions.getSession({ token: bearerJwt }), undefined);
    assertEquals(await backend.authenticate(bearerReq), {
      ok: false,
      reason: 'workos_subject_revoked',
    });
    assert((await backend.authenticate({ ...request, cookie: () => 'sess_keep' })).ok);
  } finally {
    await server.shutdown();
  }
});
