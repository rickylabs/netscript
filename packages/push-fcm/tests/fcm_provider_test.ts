import { assert, assertEquals } from '@std/assert';
import { createDeterministicNotificationClock } from '@netscript/plugin-notifications-core/testing';
import { isReservedFcmDataKey } from '../mod.ts';
import { createTestFcmProvider } from '../src/testing/mod.ts';

function toPkcs8Pem(der: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < der.length; i++) binary += String.fromCharCode(der[i]);
  const b64 = btoa(binary);
  const lines = b64.match(/.{1,64}/g) ?? [b64];
  return `-----BEGIN PRIVATE KEY-----\n${lines.join('\n')}\n-----END PRIVATE KEY-----`;
}

function decodeBase64Url(input: string): Uint8Array<ArrayBuffer> {
  const normalized = input.replaceAll('-', '+').replaceAll('_', '/');
  const pad = normalized.length % 4 === 0 ? '' : '='.repeat(4 - (normalized.length % 4));
  const binary = atob(normalized + pad);
  const out = new Uint8Array(new ArrayBuffer(binary.length));
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
  return out;
}

async function generateTestRsaServiceAccount() {
  const pair = await crypto.subtle.generateKey(
    {
      name: 'RSASSA-PKCS1-v1_5',
      modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: 'SHA-256',
    },
    true,
    ['sign', 'verify'],
  );
  const pkcs8 = new Uint8Array(await crypto.subtle.exportKey('pkcs8', pair.privateKey));
  return {
    publicKey: pair.publicKey,
    credentials: {
      projectId: 'netscript-test-proj',
      clientEmail: 'push-bot@netscript-test-proj.iam.gserviceaccount.com',
      privateKeyPem: toPkcs8Pem(pkcs8),
      privateKeyId: 'kid-test-1',
    },
  };
}

Deno.test('FCM HTTP v1: RS256 OAuth2 exchange, token|fid parity, expiry parity, silent push & error-code precedence', async () => {
  const { publicKey, credentials } = await generateTestRsaServiceAccount();
  const clock = createDeterministicNotificationClock('2026-06-15T10:00:00Z');

  let oauthHits = 0;
  let nextTokenSeq = 1;
  let nextSendBehavior:
    | { readonly type: 'ok' }
    | {
      readonly type: 'http';
      readonly status: number;
      readonly body: unknown;
      readonly retryAfter?: string;
    }
    | { readonly type: 'oauth_401_once' } = { type: 'ok' };
  let lastMessageReceived: Record<string, unknown> | null = null;
  let lastAuthHeader = '';

  const server = Deno.serve({ hostname: '127.0.0.1', port: 0, onListen: () => {} }, async (req) => {
    const url = new URL(req.url);

    if (url.pathname === '/token') {
      oauthHits++;
      const form = new URLSearchParams(await req.text());
      assertEquals(form.get('grant_type'), 'urn:ietf:params:oauth:grant-type:jwt-bearer');
      const assertion = form.get('assertion') ?? '';
      const parts = assertion.split('.');
      assertEquals(parts.length, 3);
      const sigOk = await crypto.subtle.verify(
        'RSASSA-PKCS1-v1_5',
        publicKey,
        decodeBase64Url(parts[2]),
        new TextEncoder().encode(`${parts[0]}.${parts[1]}`),
      );
      assert(sigOk, 'OAuth2 RS256 JWT signature must verify');
      const payload = JSON.parse(new TextDecoder().decode(decodeBase64Url(parts[1])));
      assertEquals(payload.iss, credentials.clientEmail);
      assertEquals(payload.exp - payload.iat, 3600);
      return Response.json({
        access_token: `ya29.test-token-${nextTokenSeq++}`,
        token_type: 'Bearer',
        expires_in: 3600,
      });
    }

    if (url.pathname === '/v1/projects/netscript-test-proj/messages:send') {
      lastAuthHeader = req.headers.get('authorization') ?? '';
      lastMessageReceived = JSON.parse(await req.text());

      if (nextSendBehavior.type === 'oauth_401_once') {
        nextSendBehavior = { type: 'ok' };
        return Response.json(
          { error: { code: 401, status: 'UNAUTHENTICATED', message: 'Invalid OAuth token' } },
          { status: 401 },
        );
      }

      if (nextSendBehavior.type === 'http') {
        const headers: Record<string, string> = {};
        if (nextSendBehavior.retryAfter) headers['Retry-After'] = nextSendBehavior.retryAfter;
        return Response.json(nextSendBehavior.body, { status: nextSendBehavior.status, headers });
      }

      return Response.json({ name: 'projects/netscript-test-proj/messages/0:12345' });
    }

    return new Response('not found', { status: 404 });
  });

  try {
    const baseUrl = `http://127.0.0.1:${server.addr.port}`;
    const provider = createTestFcmProvider({
      credentials,
      appOrigin: 'https://app.example.test',
      clock,
      apiBaseUrl: baseUrl,
      tokenUrl: `${baseUrl}/token`,
    });

    // 1. Validate both token and fid discriminated addresses
    const validToken = await provider.validateUnknownAddress({
      kind: 'token',
      token: 'dTokenExample1234567890_abc:APA91bExample',
    });
    assertEquals(validToken.valid, true);
    const validFid = await provider.validateUnknownAddress({
      kind: 'fid',
      fid: 'cFidExample1234567890',
    });
    assertEquals(validFid.valid, true);
    const badAddr = await provider.validateUnknownAddress({ kind: 'other', token: 'abc' });
    assertEquals(badAddr.valid, false);

    // 2. Send to FID with cross-platform expiry parity (Android + WebPush + APNs)
    const deadline = clock.now().add({ seconds: 300 });
    const fidRes = await provider.sendUnknown({
      deliveryId: 'dlv-fcm-1',
      idempotencyKey: 'idem-fcm-1',
      endpointGeneration: 1,
      credentialVersion: 'kid-test-1',
      address: { kind: 'fid', fid: 'cFidExample1234567890' },
      payload: {
        mode: 'standard',
        title: 'New booking',
        body: 'Tap to inspect',
        navigate: '/bookings/42',
        channelId: 'bookings_high',
        badge: 4,
        data: { bookingId: '42' },
      },
      ttlSeconds: 300,
      effectiveDeadline: deadline,
      urgency: 'high',
      collapseKey: 'booking-42',
    });
    assertEquals(fidRes.status, 'accepted');
    assertEquals(oauthHits, 1);
    assertEquals(lastAuthHeader, 'Bearer ya29.test-token-1');

    const msg = (lastMessageReceived as unknown as { message: Record<string, unknown> }).message;
    assertEquals(msg.fid, 'cFidExample1234567890');
    assert(!('token' in msg), 'Must emit strictly fid, never both token and fid');
    assertEquals((msg.android as Record<string, unknown>).ttl, '300s');
    assertEquals(
      ((msg.webpush as Record<string, unknown>).headers as Record<string, string>).TTL,
      '300',
    );
    assertEquals(
      ((msg.apns as Record<string, unknown>).headers as Record<string, string>)['apns-expiration'],
      String(Math.floor(deadline.epochMilliseconds / 1000)),
    );

    // 3. Silent data-only push omits notification and sets APNs background headers + content-available: 1
    const silentRes = await provider.sendUnknown({
      deliveryId: 'dlv-fcm-silent',
      idempotencyKey: 'idem-fcm-silent',
      endpointGeneration: 1,
      credentialVersion: 'kid-test-1',
      address: { kind: 'token', token: 'dTokenExample1234567890_abc:APA91bExample' },
      payload: { mode: 'standard', silent: true, data: { sync: 'inbox' } },
      ttlSeconds: 120,
      effectiveDeadline: clock.now().add({ seconds: 120 }),
      urgency: 'normal',
    });
    assertEquals(silentRes.status, 'accepted');
    assertEquals(oauthHits, 1, 'OAuth token must be reused from cache');
    const silentMsg =
      (lastMessageReceived as unknown as { message: Record<string, unknown> }).message;
    assertEquals(silentMsg.token, 'dTokenExample1234567890_abc:APA91bExample');
    assert(!('notification' in silentMsg));
    assertEquals(
      ((silentMsg.apns as Record<string, unknown>).headers as Record<string, string>)[
        'apns-priority'
      ],
      '5',
    );
    assertEquals(
      (((silentMsg.apns as Record<string, unknown>).payload as Record<string, unknown>)
        .aps as Record<string, number>)['content-available'],
      1,
    );

    // 4. Reserved data key & 4 KiB payload cap rejected pre-network
    assert(isReservedFcmDataKey('from'));
    assert(isReservedFcmDataKey('google.c.a.e'));
    assert(isReservedFcmDataKey('googleCustom'));
    assert(isReservedFcmDataKey('gcm.notification.e'));
    assert(isReservedFcmDataKey('gcmCustom'));
    const reservedRes = await provider.sendUnknown({
      deliveryId: 'dlv-reserved',
      idempotencyKey: 'idem-reserved',
      endpointGeneration: 1,
      credentialVersion: 'kid-test-1',
      address: { kind: 'fid', fid: 'cFidExample1234567890' },
      payload: { mode: 'standard', title: 'X', data: { 'google.bad': '1' } },
      ttlSeconds: 60,
      effectiveDeadline: clock.now().add({ seconds: 60 }),
      urgency: 'normal',
    });
    assertEquals(reservedRes.status, 'invalid_target');

    const hugeRes = await provider.sendUnknown({
      deliveryId: 'dlv-huge',
      idempotencyKey: 'idem-huge',
      endpointGeneration: 1,
      credentialVersion: 'kid-test-1',
      address: { kind: 'fid', fid: 'cFidExample1234567890' },
      payload: { mode: 'standard', title: 'Big', body: 'x'.repeat(4200) },
      ttlSeconds: 60,
      effectiveDeadline: clock.now().add({ seconds: 60 }),
      urgency: 'normal',
    });
    assertEquals(hugeRes.status, 'payload_too_large');

    // 5. Error-code-first precedence matrix
    // 5a. UNREGISTERED on 404 -> unregistered
    nextSendBehavior = {
      type: 'http',
      status: 404,
      body: {
        error: {
          code: 404,
          status: 'NOT_FOUND',
          details: [{
            '@type': 'type.googleapis.com/google.firebase.fcm.v1.FcmError',
            errorCode: 'UNREGISTERED',
          }],
        },
      },
    };
    const unreg = await provider.sendUnknown({
      deliveryId: 'dlv-unreg',
      idempotencyKey: 'idem-unreg',
      endpointGeneration: 2,
      credentialVersion: 'kid-test-1',
      address: { kind: 'fid', fid: 'cFidExample1234567890' },
      payload: { mode: 'standard', title: 'Hi' },
      ttlSeconds: 60,
      effectiveDeadline: clock.now().add({ seconds: 60 }),
      urgency: 'normal',
    });
    assertEquals(unreg.status, 'unregistered');

    // 5b. THIRD_PARTY_AUTH_ERROR on 401 -> invalid_config WITHOUT triggering OAuth refresh!
    const oauthBeforeThirdParty = oauthHits;
    nextSendBehavior = {
      type: 'http',
      status: 401,
      body: {
        error: {
          code: 401,
          details: [{ errorCode: 'THIRD_PARTY_AUTH_ERROR' }],
        },
      },
    };
    const thirdParty = await provider.sendUnknown({
      deliveryId: 'dlv-3p',
      idempotencyKey: 'idem-3p',
      endpointGeneration: 1,
      credentialVersion: 'kid-test-1',
      address: { kind: 'fid', fid: 'cFidExample1234567890' },
      payload: { mode: 'standard', title: 'Hi' },
      ttlSeconds: 60,
      effectiveDeadline: clock.now().add({ seconds: 60 }),
      urgency: 'normal',
    });
    assertEquals(thirdParty.status, 'invalid_config');
    assertEquals(oauthHits, oauthBeforeThirdParty, 'THIRD_PARTY_AUTH_ERROR must NOT refresh OAuth');

    // 5c. OAuth 401 (absent THIRD_PARTY_AUTH_ERROR) -> ONE forced OAuth refresh & succeeds!
    nextSendBehavior = { type: 'oauth_401_once' };
    const refreshedOk = await provider.sendUnknown({
      deliveryId: 'dlv-refresh',
      idempotencyKey: 'idem-refresh',
      endpointGeneration: 1,
      credentialVersion: 'kid-test-1',
      address: { kind: 'fid', fid: 'cFidExample1234567890' },
      payload: { mode: 'standard', title: 'Hi' },
      ttlSeconds: 60,
      effectiveDeadline: clock.now().add({ seconds: 60 }),
      urgency: 'normal',
    });
    assertEquals(refreshedOk.status, 'accepted');
    assertEquals(oauthHits, oauthBeforeThirdParty + 1);
    assertEquals(lastAuthHeader, 'Bearer ya29.test-token-2');

    // 5d. QUOTA_EXCEEDED without Retry-After -> rate_limited with min 60s backoff
    nextSendBehavior = {
      type: 'http',
      status: 429,
      body: { error: { code: 429, details: [{ errorCode: 'QUOTA_EXCEEDED' }] } },
    };
    const quota = await provider.sendUnknown({
      deliveryId: 'dlv-quota',
      idempotencyKey: 'idem-quota',
      endpointGeneration: 1,
      credentialVersion: 'kid-test-1',
      address: { kind: 'fid', fid: 'cFidExample1234567890' },
      payload: { mode: 'standard', title: 'Hi' },
      ttlSeconds: 60,
      effectiveDeadline: clock.now().add({ seconds: 60 }),
      urgency: 'normal',
    });
    assertEquals(quota.status, 'rate_limited');
    if (quota.status === 'rate_limited') {
      assertEquals(quota.retryAfter?.total({ unit: 'seconds' }), 60);
    }

    // 5e. Typed INTERNAL -> transient_error; unclassified 500 -> ambiguous_outcome
    nextSendBehavior = {
      type: 'http',
      status: 500,
      body: { error: { code: 500, details: [{ errorCode: 'INTERNAL' }] } },
    };
    const typedInternal = await provider.sendUnknown({
      deliveryId: 'dlv-int',
      idempotencyKey: 'idem-int',
      endpointGeneration: 1,
      credentialVersion: 'kid-test-1',
      address: { kind: 'fid', fid: 'cFidExample1234567890' },
      payload: { mode: 'standard', title: 'Hi' },
      ttlSeconds: 60,
      effectiveDeadline: clock.now().add({ seconds: 60 }),
      urgency: 'normal',
    });
    assertEquals(typedInternal.status, 'transient_error');

    nextSendBehavior = { type: 'http', status: 500, body: { error: { code: 500 } } };
    const unclassified500 = await provider.sendUnknown({
      deliveryId: 'dlv-500',
      idempotencyKey: 'idem-500',
      endpointGeneration: 1,
      credentialVersion: 'kid-test-1',
      address: { kind: 'fid', fid: 'cFidExample1234567890' },
      payload: { mode: 'standard', title: 'Hi' },
      ttlSeconds: 60,
      effectiveDeadline: clock.now().add({ seconds: 60 }),
      urgency: 'normal',
    });
    assertEquals(unclassified500.status, 'ambiguous_outcome');
  } finally {
    await server.shutdown();
  }
});
