import { assert, assertEquals } from '@std/assert';
import { createDeterministicNotificationClock } from '@netscript/plugin-notifications-core/testing';
import { createWebPushProvider } from '../mod.ts';
import {
  decryptWebPushPayload,
  encodeBase64Url,
  generateVapidKeyPair,
  verifyVapidAuthorizationHeader,
} from '../src/crypto/mod.ts';
import { createTestWebPushProvider } from '../src/testing/mod.ts';

async function createSubscriberKeyMaterial() {
  const pair = await crypto.subtle.generateKey(
    { name: 'ECDH', namedCurve: 'P-256' },
    true,
    ['deriveBits'],
  );
  const uaPublicBytes = new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey));
  const authSecretBytes = crypto.getRandomValues(new Uint8Array(16));
  return {
    uaPrivateKey: pair.privateKey,
    uaPublicBytes,
    authSecretBytes,
    keys: {
      p256dh: encodeBase64Url(uaPublicBytes),
      auth: encodeBase64Url(authSecretBytes),
    },
  };
}

Deno.test('SSRF & relay allowlist matrix: production createWebPushProvider rejects 26+ hostile URLs', async () => {
  const vapid = await generateVapidKeyPair();
  const clock = createDeterministicNotificationClock('2026-06-15T10:00:00Z');
  const sub = await createSubscriberKeyMaterial();

  const provider = createWebPushProvider({
    publicKey: vapid.publicKey,
    privateKey: vapid.privateKey,
    subject: 'mailto:security@example.test',
    appOrigin: 'https://app.example.test',
    clock,
  });

  // Allowlisted relays succeed
  for (
    const okUrl of [
      'https://fcm.googleapis.com/fcm/send/abc123',
      'https://updates.push.services.mozilla.com/wpush/v2/xyz',
      'https://web.push.apple.com/QAA123',
      'https://us-east.push.apple.com/QAA123',
      'https://wns2-bl2p.notify.windows.com/w/?token=abc',
    ]
  ) {
    const res = await provider.validateUnknownAddress({ endpoint: okUrl, keys: sub.keys });
    assertEquals(res.valid, true, `Expected allowlisted relay to pass: ${okUrl}`);
  }

  // 26 hostile / non-allowlisted endpoints MUST all be rejected
  const hostileUrls = [
    'http://fcm.googleapis.com/fcm/send/abc', // cleartext http
    'https://127.0.0.1/push',
    'http://127.0.0.1:8080/push',
    'https://localhost/push',
    'http://localhost:3000/push',
    'https://[::1]/push',
    'https://[::ffff:127.0.0.1]/push',
    'https://169.254.169.254/latest/meta-data/', // AWS/GCP IMDS
    'https://10.0.0.1/push',
    'https://172.16.0.1/push',
    'https://192.168.1.1/push',
    'https://0.0.0.0/push',
    'https://100.64.0.1/push',
    'https://fcm.googleapis.com:8443/fcm/send/abc', // non-default port
    'https://user:pass@fcm.googleapis.com/fcm/send/abc', // embedded credentials
    'https://evil.example.com/push', // non-allowlisted domain
    'https://evil-fcm.googleapis.com/push', // suffix spoofing
    'https://fcm.googleapis.com.evil.com/push', // prefix spoofing
    'https://push.apple.com/bare-root', // wildcard *.push.apple.com must not match bare apex
    'https://notify.windows.com/bare-root', // wildcard *.notify.windows.com must not match bare apex
    'https://metadata.google.internal/computeMetadata/v1/',
    'ftp://fcm.googleapis.com/fcm/send/abc',
    'file:///etc/passwd',
    'javascript:alert(1)',
    'https://fcm.googleapis.com\\@evil.com/push',
    'https://fcm.googleapis.com./fcm/send/trailing-dot', // H7 trailing-dot host rejected
    'not-a-url-at-all',
  ];

  for (const badUrl of hostileUrls) {
    const res = await provider.validateUnknownAddress({ endpoint: badUrl, keys: sub.keys });
    assertEquals(res.valid, false, `Hostile endpoint MUST be rejected: ${badUrl}`);
  }
});

Deno.test('Loopback E2E: encrypted Declarative Web Push, ES256 VAPID verification, redirect trap & status matrix', async () => {
  const vapid = await generateVapidKeyPair();
  const clock = createDeterministicNotificationClock('2026-06-15T10:00:00Z');
  const sub = await createSubscriberKeyMaterial();

  let redirectTargetHits = 0;
  let lastVerifiedDeclarativeJson: Record<string, unknown> | null = null;
  let lastHeaders: Record<string, string> = {};

  const server = Deno.serve({ hostname: '127.0.0.1', port: 0, onListen: () => {} }, async (req) => {
    const url = new URL(req.url);

    if (url.pathname === '/secret-redirect-target') {
      redirectTargetHits++;
      return new Response('should never be reached', { status: 200 });
    }

    if (url.pathname.startsWith('/redirect/')) {
      const code = Number(url.pathname.split('/')[2]);
      return new Response(null, {
        status: code,
        headers: {
          Location: `${url.origin}/secret-redirect-target?token=REDIRECT_SENTINEL_SECRET`,
        },
      });
    }

    if (url.pathname.startsWith('/status/')) {
      const code = Number(url.pathname.split('/')[2]);
      const headers: Record<string, string> = {};
      if (code === 429) headers['Retry-After'] = '90';
      return new Response(`status ${code}`, { status: code, headers });
    }

    if (url.pathname === '/push-ok') {
      const auth = req.headers.get('authorization') ?? '';
      const vapidCheck = await verifyVapidAuthorizationHeader({
        authorizationHeader: auth,
        expectedAudience: url.origin,
        expectedPublicKeyBase64Url: vapid.publicKey,
        now: clock.now(),
      });
      if (!vapidCheck.valid) {
        return new Response(`bad vapid: ${vapidCheck.reason}`, { status: 401 });
      }
      lastHeaders = {
        contentEncoding: req.headers.get('content-encoding') ?? '',
        contentType: req.headers.get('content-type') ?? '',
        ttl: req.headers.get('ttl') ?? '',
        urgency: req.headers.get('urgency') ?? '',
        topic: req.headers.get('topic') ?? '',
      };
      const rawCiphertext = new Uint8Array(await req.arrayBuffer());
      const decrypted = await decryptWebPushPayload({
        body: rawCiphertext,
        uaPrivateKey: sub.uaPrivateKey,
        uaPublicBytes: sub.uaPublicBytes,
        authSecretBytes: sub.authSecretBytes,
      });
      lastVerifiedDeclarativeJson = JSON.parse(new TextDecoder().decode(decrypted));
      return new Response(null, { status: 201 });
    }

    return new Response('not found', { status: 404 });
  });

  try {
    const baseUrl = `http://127.0.0.1:${server.addr.port}`;
    const provider = createTestWebPushProvider({
      publicKey: vapid.publicKey,
      privateKey: vapid.privateKey,
      subject: 'mailto:push@example.test',
      appOrigin: 'https://app.example.test',
      clock,
    });

    // 1. Happy path Declarative Web Push round-trip
    const okOutcome = await provider.sendUnknown({
      deliveryId: 'dlv-1',
      idempotencyKey: 'idem-1',
      endpointGeneration: 1,
      credentialVersion: 'v1',
      address: { endpoint: `${baseUrl}/push-ok`, keys: sub.keys },
      payload: {
        mode: 'declarative',
        title: 'New appointment request',
        body: 'Tap to review in inbox',
        navigate: '/bookings/b-1',
        mutable: true,
        appBadge: 3,
      },
      ttlSeconds: 600,
      effectiveDeadline: clock.now().add({ seconds: 600 }),
      urgency: 'high',
      collapseKey: 'booking-b1',
    });
    assertEquals(okOutcome.status, 'accepted');
    assertEquals(lastHeaders.contentEncoding, 'aes128gcm');
    assertEquals(lastHeaders.contentType, 'application/octet-stream');
    assertEquals(lastHeaders.ttl, '600');
    assertEquals(lastHeaders.urgency, 'high');
    assertEquals(lastHeaders.topic, 'booking-b1');
    assertEquals(lastVerifiedDeclarativeJson, {
      web_push: 8030,
      notification: {
        title: 'New appointment request',
        body: 'Tap to review in inbox',
        navigate: 'https://app.example.test/bookings/b-1',
      },
      mutable: true,
      app_badge: 3,
    });

    // 2. Redirect trap (301/302/307/308): ZERO hits on target, ZERO Location secret leak
    for (const code of [301, 302, 307, 308]) {
      const redirOutcome = await provider.sendUnknown({
        deliveryId: `dlv-redir-${code}`,
        idempotencyKey: `idem-redir-${code}`,
        endpointGeneration: 1,
        credentialVersion: 'v1',
        address: { endpoint: `${baseUrl}/redirect/${code}`, keys: sub.keys },
        payload: { mode: 'declarative', title: 'Test', navigate: '/' },
        ttlSeconds: 60,
        effectiveDeadline: clock.now().add({ seconds: 60 }),
        urgency: 'normal',
      });
      assertEquals(redirOutcome.status, 'invalid_target', `HTTP ${code} must be blocked`);
      assert(!JSON.stringify(redirOutcome).includes('REDIRECT_SENTINEL_SECRET'));
    }
    assertEquals(redirectTargetHits, 0, 'Redirect target must NEVER be contacted');

    // 3. Status mapping matrix
    const statusExpectations: Array<[number, string]> = [
      [410, 'unregistered'],
      [404, 'probation'],
      [401, 'invalid_config'],
      [403, 'invalid_target'], // H7: bare 403 attributes to subscription/target, not tenant credentials
      [413, 'payload_too_large'],
      [429, 'rate_limited'],
      [503, 'transient_error'],
      [500, 'ambiguous_outcome'],
    ];
    for (const [code, expectedStatus] of statusExpectations) {
      const out = await provider.sendUnknown({
        deliveryId: `dlv-st-${code}`,
        idempotencyKey: `idem-st-${code}`,
        endpointGeneration: 1,
        credentialVersion: 'v1',
        address: { endpoint: `${baseUrl}/status/${code}`, keys: sub.keys },
        payload: { mode: 'declarative', title: 'Status test', navigate: '/' },
        ttlSeconds: 60,
        effectiveDeadline: clock.now().add({ seconds: 60 }),
        urgency: 'normal',
      });
      assertEquals(out.status, expectedStatus, `HTTP ${code} -> expected ${expectedStatus}`);
      if (code === 429 && out.status === 'rate_limited') {
        assertEquals(out.retryAfter?.total({ unit: 'seconds' }), 90);
      }
    }

    // 4. Silent push rejected on Web Push
    const silentRes = await provider.sendUnknown({
      deliveryId: 'dlv-silent',
      idempotencyKey: 'idem-silent',
      endpointGeneration: 1,
      credentialVersion: 'v1',
      address: { endpoint: `${baseUrl}/push-ok`, keys: sub.keys },
      payload: { mode: 'standard', silent: true, data: { k: 'v' } },
      ttlSeconds: 60,
      effectiveDeadline: clock.now().add({ seconds: 60 }),
      urgency: 'normal',
    });
    assertEquals(silentRes.status, 'invalid_config');
  } finally {
    await server.shutdown();
  }
});

Deno.test('S-H7: custom Web Push relay allowlist requires ipPinned customOriginTransport', async () => {
  const clock = createDeterministicNotificationClock('2026-06-15T10:00:00Z');
  const vapid = await generateVapidKeyPair();

  let threw = false;
  try {
    createWebPushProvider({
      publicKey: vapid.publicKey,
      privateKey: vapid.privateKey,
      subject: 'mailto:push@example.test',
      appOrigin: 'https://app.example.test',
      additionalRelayAllowlist: ['push.custom-relay.example'],
      clock,
    });
  } catch (err) {
    threw = err instanceof TypeError && err.message.includes('ipPinned');
  }
  assertEquals(
    threw,
    true,
    'Custom relay allowlist without ipPinned transport MUST throw TypeError',
  );

  // With explicit ipPinned customOriginTransport, construction succeeds and routes through it
  let customTransportCalled = false;
  const provider = createWebPushProvider({
    publicKey: vapid.publicKey,
    privateKey: vapid.privateKey,
    subject: 'mailto:push@example.test',
    appOrigin: 'https://app.example.test',
    additionalRelayAllowlist: ['push.custom-relay.example'],
    customOriginTransport: {
      ipPinned: true,
      fetch: () => {
        customTransportCalled = true;
        return Promise.resolve(new Response(null, { status: 201 }));
      },
    },
    clock,
  });
  const subMat = await createSubscriberKeyMaterial();
  const out = await provider.sendUnknown({
    deliveryId: 'dlv-custom-1',
    idempotencyKey: 'idem-custom-1',
    endpointGeneration: 1,
    credentialVersion: 'v1',
    address: { endpoint: 'https://push.custom-relay.example/sub/1', keys: subMat.keys },
    payload: { mode: 'standard', title: 'Custom relay test' },
    ttlSeconds: 60,
    effectiveDeadline: clock.now().add({ seconds: 60 }),
    urgency: 'normal',
  });
  assertEquals(out.status, 'accepted');
  assertEquals(customTransportCalled, true);
});

Deno.test('S-H8: Web Push recomputes TTL right before transport and suppresses expired intent without calling fetch', async () => {
  const clock = createDeterministicNotificationClock('2026-06-15T10:00:00Z');
  const vapid = await generateVapidKeyPair();
  const subMat = await createSubscriberKeyMaterial();
  let fetchCalled = false;
  const provider = createWebPushProvider({
    publicKey: vapid.publicKey,
    privateKey: vapid.privateKey,
    subject: 'mailto:push@example.test',
    appOrigin: 'https://app.example.test',
    clock,
    fetch: () => {
      fetchCalled = true;
      return Promise.resolve(new Response(null, { status: 201 }));
    },
  });

  const out = await provider.sendUnknown({
    deliveryId: 'dlv-expired-1',
    idempotencyKey: 'idem-expired-1',
    endpointGeneration: 1,
    credentialVersion: 'v1',
    address: { endpoint: 'https://fcm.googleapis.com/fcm/send/ttl-recheck', keys: subMat.keys },
    payload: { mode: 'standard', title: 'Should not send' },
    ttlSeconds: 60,
    effectiveDeadline: clock.now().subtract({ seconds: 1 }),
    urgency: 'normal',
  });
  assertEquals(out.status, 'suppressed');
  assertEquals(fetchCalled, false);
});
