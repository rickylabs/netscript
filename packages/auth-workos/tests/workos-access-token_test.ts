import { assert, assertEquals, assertRejects, assertThrows } from '@std/assert';
import { createWorkosAccessTokenAuthenticator, WorkosProviderUnavailableError } from '../mod.ts';
import type { AuthnRequest } from '@netscript/service/auth';
import { exportJWK, generateKeyPair, SignJWT } from 'jose';
import { WorkOS } from '@workos-inc/node';

const DEFAULT_ISSUER = 'https://api.workos.com/user_management/client_123';

function mintUserJwt(
  privateKey: CryptoKey,
  claims: Record<string, unknown> = {},
  options: {
    readonly sub?: string;
    readonly iss?: string;
    readonly aud?: string | string[];
    readonly exp?: string | number;
    readonly iat?: number;
    readonly kid?: string;
    readonly alg?: string;
  } = {},
): Promise<string> {
  const nowSec = Math.floor(Date.now() / 1000);
  const jwt = new SignJWT({
    sid: 'sess_123',
    auth_time: nowSec - 10,
    client_id: 'client_123',
    ...claims,
  })
    .setProtectedHeader({ alg: options.alg ?? 'RS256', kid: options.kid ?? 'test-key' })
    .setSubject(options.sub ?? 'user_123')
    .setIssuer(options.iss ?? DEFAULT_ISSUER)
    .setIssuedAt(options.iat ?? nowSec)
    .setExpirationTime(options.exp ?? '5m');
  if (options.aud !== undefined) {
    jwt.setAudience(options.aud);
  }
  return jwt.sign(privateKey);
}

Deno.test('createWorkosAccessTokenAuthenticator accepts default AuthKit tokens without aud and enforces client_id', async () => {
  const { publicKey, privateKey } = await generateKeyPair('RS256');
  const jwk = await exportJWK(publicKey);
  const server = Deno.serve({ port: 0 }, () =>
    Response.json({
      keys: [{ ...jwk, kid: 'test-key', alg: 'RS256', use: 'sig' }],
    }));

  try {
    // Default WorkOS AuthKit user access token: carries client_id, sid, auth_time, iat, exp, iss; omits aud.
    const token = await mintUserJwt(privateKey, {
      org_id: 'org_123',
      role: 'admin',
      roles: ['member'],
      permissions: ['users:read'],
      feature_flags: ['beta'],
      // Attempt to spoof verified identifiers through custom claims; sid/org_id must win.
      sessionId: 'spoofed_session',
      organizationId: 'spoofed_org',
    });

    const authenticator = createWorkosAccessTokenAuthenticator({
      clientId: 'client_123',
      issuer: DEFAULT_ISSUER,
      jwksUrl: `http://127.0.0.1:${server.addr.port}/jwks`,
    });

    const result = await authenticator.authenticate(requestWithAuthorization(`Bearer ${token}`));

    assert(result.ok);
    assertEquals(result.principal.subject, 'user_123');
    assertEquals(result.principal.scopes, ['users:read']);
    assertEquals(result.principal.roles, ['admin', 'member']);
    assertEquals(result.principal.scheme, 'custom');
    assertEquals(result.principal.claims.organizationId, 'org_123');
    assertEquals(result.principal.claims.sessionId, 'sess_123');
    assertEquals(result.principal.claims.org_id, 'org_123');
    assertEquals(result.principal.claims.sid, 'sess_123');
    assertEquals(result.principal.claims.feature_flags, ['beta']);

    // Explicit audience option enforces aud for JWT-template users.
    const audAuthenticator = createWorkosAccessTokenAuthenticator({
      clientId: 'client_123',
      audience: 'https://api.example.test',
      jwksUrl: `http://127.0.0.1:${server.addr.port}/jwks`,
    });
    assertEquals(
      await audAuthenticator.authenticate(requestWithAuthorization(`Bearer ${token}`)),
      { ok: false, reason: 'workos_bearer_token_invalid' },
    );
    const templatedToken = await mintUserJwt(privateKey, {}, { aud: 'https://api.example.test' });
    const templatedResult = await audAuthenticator.authenticate(
      requestWithAuthorization(`Bearer ${templatedToken}`),
    );
    assert(templatedResult.ok);
    assertEquals(templatedResult.principal.subject, 'user_123');
  } finally {
    await server.shutdown();
  }
});

Deno.test('createWorkosAccessTokenAuthenticator rejects M2M, third-party Connect, agent, widget, and expired tokens', async () => {
  const { publicKey, privateKey } = await generateKeyPair('RS256');
  const jwk = await exportJWK(publicKey);
  const server = Deno.serve(
    { port: 0 },
    () => Response.json({ keys: [{ ...jwk, kid: 'test-key', alg: 'RS256', use: 'sig' }] }),
  );
  try {
    assertThrows(
      () => createWorkosAccessTokenAuthenticator({ clientId: '' }),
      RangeError,
    );
    assertThrows(
      () => createWorkosAccessTokenAuthenticator({ clientId: 'client_123', issuer: '' }),
      RangeError,
    );
    assertThrows(
      () => createWorkosAccessTokenAuthenticator({ clientId: 'client_123', issuer: [] }),
      RangeError,
    );
    assertThrows(
      () => createWorkosAccessTokenAuthenticator({ clientId: 'client_123', audience: '' }),
      RangeError,
    );
    assertThrows(
      () => createWorkosAccessTokenAuthenticator({ clientId: 'client_123', algorithms: [] }),
      RangeError,
    );

    const authenticator = createWorkosAccessTokenAuthenticator({
      clientId: 'client_123',
      issuer: ['https://issuer-a.example.test', DEFAULT_ISSUER],
      jwksUrl: `http://127.0.0.1:${server.addr.port}/jwks`,
    });

    // Explicit sub_profile: 'user' is accepted.
    const userToken = await mintUserJwt(privateKey, { sub_profile: 'user' });
    const userResult = await authenticator.authenticate(
      requestWithAuthorization(`Bearer ${userToken}`),
    );
    assert(userResult.ok);

    // M2M token: carries aud === clientId and sub === client_M2M, no sid/auth_time/client_id.
    const m2mToken = await new SignJWT({ scope: 'read:all' })
      .setProtectedHeader({ alg: 'RS256', kid: 'test-key' })
      .setSubject('client_M2M')
      .setAudience('client_123')
      .setIssuer(DEFAULT_ISSUER)
      .setIssuedAt()
      .setExpirationTime('5m')
      .sign(privateKey);
    assertEquals(
      await authenticator.authenticate(requestWithAuthorization(`Bearer ${m2mToken}`)),
      { ok: false, reason: 'workos_bearer_token_invalid' },
    );

    // Third-party Connect token: valid user claims, but minted for another client_id.
    const connectToken = await mintUserJwt(privateKey, { client_id: 'client_other_app' });
    assertEquals(
      await authenticator.authenticate(requestWithAuthorization(`Bearer ${connectToken}`)),
      { ok: false, reason: 'workos_bearer_token_invalid' },
    );

    // Agent token: sub_profile !== 'user'.
    const agentToken = await mintUserJwt(privateKey, { sub_profile: 'agent' });
    assertEquals(
      await authenticator.authenticate(requestWithAuthorization(`Bearer ${agentToken}`)),
      { ok: false, reason: 'workos_bearer_token_invalid' },
    );

    // Widget session token: carries sub_type.
    const widgetToken = await mintUserJwt(privateKey, { sub_type: 'widget' });
    assertEquals(
      await authenticator.authenticate(requestWithAuthorization(`Bearer ${widgetToken}`)),
      { ok: false, reason: 'workos_bearer_token_invalid' },
    );

    // Missing auth_time.
    const missingAuthTime = await new SignJWT({ sid: 'sess_1', client_id: 'client_123' })
      .setProtectedHeader({ alg: 'RS256', kid: 'test-key' })
      .setSubject('user_123')
      .setIssuer(DEFAULT_ISSUER)
      .setIssuedAt()
      .setExpirationTime('5m')
      .sign(privateKey);
    assertEquals(
      await authenticator.authenticate(requestWithAuthorization(`Bearer ${missingAuthTime}`)),
      { ok: false, reason: 'workos_bearer_token_invalid' },
    );

    // Untrusted issuer.
    const wrongIssuerToken = await mintUserJwt(privateKey, {}, {
      iss: 'https://untrusted.example.test',
    });
    assertEquals(
      await authenticator.authenticate(requestWithAuthorization(`Bearer ${wrongIssuerToken}`)),
      { ok: false, reason: 'workos_bearer_token_invalid' },
    );

    // Expired token maps to stable expired reason without raw jose text.
    const past = Math.floor(Date.now() / 1000) - 120;
    const expiredToken = await mintUserJwt(privateKey, {}, { iat: past - 60, exp: past });
    assertEquals(
      await authenticator.authenticate(requestWithAuthorization(`Bearer ${expiredToken}`)),
      { ok: false, reason: 'workos_bearer_token_expired' },
    );

    // Non-RS256 token rejected by default algorithm allowlist.
    const hsToken = await new SignJWT({
      sid: 'sess_hs',
      auth_time: Math.floor(Date.now() / 1000),
      client_id: 'client_123',
    })
      .setProtectedHeader({ alg: 'HS256' })
      .setSubject('user_123')
      .setIssuer(DEFAULT_ISSUER)
      .setIssuedAt()
      .setExpirationTime('5m')
      .sign(new TextEncoder().encode('super-secret-key'));
    assertEquals(
      await authenticator.authenticate(requestWithAuthorization(`Bearer ${hsToken}`)),
      { ok: false, reason: 'workos_bearer_token_invalid' },
    );
  } finally {
    await server.shutdown();
  }
});

Deno.test('createWorkosAccessTokenAuthenticator separates missing/invalid tokens from JWKS outages (503)', async () => {
  const { privateKey } = await generateKeyPair('RS256');
  const authenticator = createWorkosAccessTokenAuthenticator({
    clientId: 'client_123',
    jwksUrl: 'http://127.0.0.1:1/jwks',
  });

  assertEquals(await authenticator.authenticate(requestWithAuthorization(undefined)), {
    ok: false,
    reason: 'workos_bearer_token_missing',
  });

  // Malformed JWT fails locally before hitting JWKS.
  assertEquals(await authenticator.authenticate(requestWithAuthorization('Bearer invalid')), {
    ok: false,
    reason: 'workos_bearer_token_invalid',
  });

  // Well-formed JWT hitting an unreachable JWKS endpoint throws WorkosProviderUnavailableError
  // without leaking raw fetch errors into a 401 body.
  const signed = await mintUserJwt(privateKey);
  const error = await assertRejects(
    async () => await authenticator.authenticate(requestWithAuthorization(`Bearer ${signed}`)),
    WorkosProviderUnavailableError,
  );
  assertEquals(error.code, 'workos_jwks_unavailable');
  assertEquals(error.message, 'WorkOS JWKS verification service unavailable.');
});

Deno.test('createWorkosAccessTokenAuthenticator delegates to WorkOS v12 SDK verifyAccessToken and enforces client_id', async () => {
  const { publicKey, privateKey } = await generateKeyPair('RS256');
  const jwk = await exportJWK(publicKey);
  const server = Deno.serve(
    { port: 0 },
    () => Response.json({ keys: [{ ...jwk, kid: 'test-key', alg: 'RS256', use: 'sig' }] }),
  );
  try {
    const workos = new WorkOS('sk_test_123', {
      clientId: 'client_123',
      apiHostname: '127.0.0.1',
      port: server.addr.port,
      https: false,
      issuer: DEFAULT_ISSUER,
    });

    assertThrows(
      () =>
        createWorkosAccessTokenAuthenticator({
          clientId: 'client_123',
          workos,
          jwksUrl: 'https://example.test/jwks',
        }),
      RangeError,
    );

    const authenticator = createWorkosAccessTokenAuthenticator({
      clientId: 'client_123',
      workos,
    });

    const validToken = await mintUserJwt(privateKey, { org_id: 'org_sdk', role: 'owner' });
    const ok = await authenticator.authenticate(requestWithAuthorization(`Bearer ${validToken}`));
    assert(ok.ok);
    assertEquals(ok.principal.subject, 'user_123');
    assertEquals(ok.principal.claims.organizationId, 'org_sdk');
    assertEquals(ok.principal.claims.sessionId, 'sess_123');

    // Third-party Connect token is accepted by SDK verifyAccessToken alone, but rejected by our client_id check.
    const otherAppToken = await mintUserJwt(privateKey, { client_id: 'client_third_party' });
    assertEquals(
      await authenticator.authenticate(requestWithAuthorization(`Bearer ${otherAppToken}`)),
      { ok: false, reason: 'workos_bearer_token_invalid' },
    );
  } finally {
    await server.shutdown();
  }
});

Deno.test('WorkOS bearer fence refuses two unexpired signed tokens and preserves unrelated subjects', async () => {
  const { DenoKvAdapter } = await import('@netscript/kv');
  const { createWorkosRevocationStore } = await import('../mod.ts');
  await using kv = new DenoKvAdapter(await Deno.openKv(':memory:'));
  const revocations = createWorkosRevocationStore(kv);
  const { publicKey, privateKey } = await generateKeyPair('RS256');
  const jwk = await exportJWK(publicKey);
  const server = Deno.serve(
    { port: 0 },
    () => Response.json({ keys: [{ ...jwk, kid: 'fence', alg: 'RS256', use: 'sig' }] }),
  );
  try {
    const authenticator = createWorkosAccessTokenAuthenticator({
      clientId: 'client_123',
      jwksUrl: `http://127.0.0.1:${server.addr.port}/jwks`,
      revocations,
    });
    const token = (subject: string, sid: string) =>
      mintUserJwt(privateKey, { sid }, { sub: subject, kid: 'fence', exp: '1h' });
    const alice = [await token('alice', 'a'), await token('alice', 'b')];
    const bob = await token('bob', 'c');
    for (const value of [...alice, bob]) {
      assert((await authenticator.authenticate(requestWithAuthorization(`Bearer ${value}`))).ok);
    }
    await revocations.revokeSubject('alice', new Date().toISOString());
    for (const value of alice) {
      assertEquals(
        (await authenticator.authenticate(requestWithAuthorization(`Bearer ${value}`))).ok,
        false,
      );
    }
    assert((await authenticator.authenticate(requestWithAuthorization(`Bearer ${bob}`))).ok);
  } finally {
    await server.shutdown();
  }
});

function requestWithAuthorization(value: string | undefined): AuthnRequest {
  return {
    header: (name: string) => name.toLowerCase() === 'authorization' ? value : undefined,
    headers: () => new Headers(value ? { authorization: value } : {}),
    cookie: () => undefined,
    method: 'GET',
    path: '/private',
  };
}
