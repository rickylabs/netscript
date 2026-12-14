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

Deno.test('G3: HTTP 502 and 504 return ambiguous_outcome, while 503 stays transient_error and Apple 404 BadPath returns probation', async () => {
  const clock = createDeterministicNotificationClock('2026-06-15T10:00:00Z');
  const vapid = await generateVapidKeyPair();
  const subMat = await createSubscriberKeyMaterial();
  let nextResponse: () => Response = () => new Response('Bad Gateway', { status: 502 });

  const provider = createWebPushProvider({
    publicKey: vapid.publicKey,
    privateKey: vapid.privateKey,
    subject: 'mailto:push@example.test',
    appOrigin: 'https://app.example.test',
    clock,
    fetch: () => Promise.resolve(nextResponse()),
  });

  const makeReq = (id: string, endpoint = 'https://fcm.googleapis.com/fcm/send/status-check') => ({
    deliveryId: id,
    idempotencyKey: id,
    endpointGeneration: 1,
    credentialVersion: 'v1',
    address: { endpoint, keys: subMat.keys },
    payload: { mode: 'standard' as const, title: 'Status test' },
    ttlSeconds: 60,
    effectiveDeadline: clock.now().add({ seconds: 60 }),
    urgency: 'normal' as const,
  });

  const out502 = await provider.sendUnknown(makeReq('dlv-502'));
  assertEquals(out502.status, 'ambiguous_outcome');
  if (out502.status === 'ambiguous_outcome') {
    assertEquals(out502.reasonCode, 'http_502');
    assertEquals(out502.httpStatus, 502);
    assertEquals(out502.relayOrigin, 'https://fcm.googleapis.com');
  }

  nextResponse = () => new Response('Gateway Timeout', { status: 504 });
  const out504 = await provider.sendUnknown(makeReq('dlv-504'));
  assertEquals(out504.status, 'ambiguous_outcome');
  if (out504.status === 'ambiguous_outcome') {
    assertEquals(out504.reasonCode, 'http_504');
    assertEquals(out504.httpStatus, 504);
    assertEquals(out504.relayOrigin, 'https://fcm.googleapis.com');
  }

  nextResponse = () =>
    new Response('Service Unavailable', { status: 503, headers: { 'Retry-After': '45' } });
  const out503 = await provider.sendUnknown(makeReq('dlv-503'));
  assertEquals(out503.status, 'transient_error');
  if (out503.status === 'transient_error') {
    assertEquals(out503.reasonCode, 'http_503');
    assertEquals(out503.httpStatus, 503);
    assertEquals(out503.retryAfter?.total({ unit: 'seconds' }), 45);
    assertEquals(out503.relayOrigin, 'https://fcm.googleapis.com');
  }

  nextResponse = () => new Response(JSON.stringify({ reason: 'BadPath' }), { status: 404 });
  const outApple404 = await provider.sendUnknown(
    makeReq('dlv-404', 'https://web.push.apple.com/QBS123'),
  );
  assertEquals(outApple404.status, 'probation');
  if (outApple404.status === 'probation') {
    assertEquals(outApple404.reasonCode, 'apple_bad_path');
  }
});

Deno.test('G2: VAPID overlap keyring signs per request.credentialVersion and fails closed on revoked or unknown versions', async () => {
  const { verifyVapidAuthorizationHeader } = await import('../mod.ts');
  const clock = createDeterministicNotificationClock('2026-06-15T10:00:00Z');
  const vapidV1 = await generateVapidKeyPair();
  const vapidV2 = await generateVapidKeyPair();
  const subMat = await createSubscriberKeyMaterial();
  const seenAuthHeaders: string[] = [];

  const provider = createWebPushProvider({
    publicKey: vapidV2.publicKey,
    privateKey: vapidV2.privateKey,
    keyVersion: 'v2',
    signingKeyRing: new Map([['v1', vapidV1]]),
    subject: 'mailto:push@example.test',
    appOrigin: 'https://app.example.test',
    clock,
    fetch: (_input, init) => {
      const h = new Headers(init?.headers).get('Authorization') ?? '';
      seenAuthHeaders.push(h);
      return Promise.resolve(new Response(null, { status: 201 }));
    },
  });

  // New enrollments pin to active keyVersion ('v2')
  const validated = await provider.validateUnknownAddress({
    endpoint: 'https://fcm.googleapis.com/fcm/send/new-enroll',
    keys: subMat.keys,
  });
  assertEquals(validated.valid, true);
  if (validated.valid) assertEquals(validated.credentialVersion, 'v2');

  const sendForVersion = (ver: string) =>
    provider.sendUnknown({
      deliveryId: `dlv-${ver}`,
      idempotencyKey: `idem-${ver}`,
      endpointGeneration: 1,
      credentialVersion: ver,
      address: { endpoint: 'https://fcm.googleapis.com/fcm/send/ring-sub', keys: subMat.keys },
      payload: { mode: 'standard', title: `Key ${ver}` },
      ttlSeconds: 60,
      effectiveDeadline: clock.now().add({ seconds: 60 }),
      urgency: 'normal',
    });

  // Existing v1 endpoint signs with v1 key; new v2 endpoint signs with v2 key
  assertEquals((await sendForVersion('v1')).status, 'accepted');
  assertEquals((await sendForVersion('v2')).status, 'accepted');
  assertEquals(seenAuthHeaders.length, 2);

  const verifyV1 = await verifyVapidAuthorizationHeader({
    authorizationHeader: seenAuthHeaders[0],
    expectedAudience: 'https://fcm.googleapis.com',
    expectedPublicKeyBase64Url: vapidV1.publicKey,
    now: clock.now(),
  });
  assertEquals(verifyV1.valid, true);

  const verifyV2 = await verifyVapidAuthorizationHeader({
    authorizationHeader: seenAuthHeaders[1],
    expectedAudience: 'https://fcm.googleapis.com',
    expectedPublicKeyBase64Url: vapidV2.publicKey,
    now: clock.now(),
  });
  assertEquals(verifyV2.valid, true);

  // Unknown version fails closed without touching network
  const unknownOut = await sendForVersion('v99');
  assertEquals(unknownOut.status, 'invalid_config');
  if (unknownOut.status === 'invalid_config') {
    assertEquals(unknownOut.reasonCode, 'vapid_key_version_unknown');
    assertEquals(unknownOut.attribution, 'credential');
  }
  assertEquals(seenAuthHeaders.length, 2);

  // Revoking compromised v1 immediately halts v1 delivery while v2 stays healthy and active
  let revokedFetchCalls = 0;
  const revokedProvider = createWebPushProvider({
    publicKey: vapidV2.publicKey,
    privateKey: vapidV2.privateKey,
    keyVersion: 'v2',
    signingKeyRing: new Map([['v1', vapidV1]]),
    revokedKeyVersions: new Set(['v1']),
    subject: 'mailto:push@example.test',
    appOrigin: 'https://app.example.test',
    clock,
    fetch: () => {
      revokedFetchCalls++;
      return Promise.resolve(new Response(null, { status: 201 }));
    },
  });

  assertEquals((await revokedProvider.health!()).ok, true);
  const v1Blocked = await revokedProvider.sendUnknown({
    deliveryId: 'dlv-revoked',
    idempotencyKey: 'idem-revoked',
    endpointGeneration: 1,
    credentialVersion: 'v1',
    address: { endpoint: 'https://fcm.googleapis.com/fcm/send/ring-sub', keys: subMat.keys },
    payload: { mode: 'standard', title: 'Blocked v1' },
    ttlSeconds: 60,
    effectiveDeadline: clock.now().add({ seconds: 60 }),
    urgency: 'normal',
  });
  assertEquals(v1Blocked.status, 'invalid_config');
  if (v1Blocked.status === 'invalid_config') {
    assertEquals(v1Blocked.reasonCode, 'vapid_key_revoked');
    assertEquals(v1Blocked.attribution, 'credential');
  }
  assertEquals(revokedFetchCalls, 0);

  const v2StillWorks = await revokedProvider.sendUnknown({
    deliveryId: 'dlv-v2-ok',
    idempotencyKey: 'idem-v2-ok',
    endpointGeneration: 1,
    credentialVersion: 'v2',
    address: { endpoint: 'https://fcm.googleapis.com/fcm/send/ring-sub', keys: subMat.keys },
    payload: { mode: 'standard', title: 'Allowed v2' },
    ttlSeconds: 60,
    effectiveDeadline: clock.now().add({ seconds: 60 }),
    urgency: 'normal',
  });
  assertEquals(v2StillWorks.status, 'accepted');
  assertEquals(revokedFetchCalls, 1);
});

Deno.test('#2904: normalizeWebPushTopic preserves RFC 8030 keys verbatim and deterministically digests colon/dot/long collapseKeys into valid Topic headers', async () => {
  const { normalizeWebPushTopic } = await import('../mod.ts');
  const clock = createDeterministicNotificationClock('2026-06-15T10:00:00Z');
  const vapid = await generateVapidKeyPair();
  const subMat = await createSubscriberKeyMaterial();

  // RFC 8030 compliant keys pass through verbatim
  assertEquals(await normalizeWebPushTopic('order_42'), 'order_42');
  assertEquals(await normalizeWebPushTopic('a-b_C9'), 'a-b_C9');

  // Non-RFC8030 contract keys (colon, dot, >32 chars) map deterministically to 32-char URL-safe digests
  const colonTopic = await normalizeWebPushTopic('invoice:1234');
  const colonTopicAgain = await normalizeWebPushTopic('invoice:1234');
  const dotTopic = await normalizeWebPushTopic('run.2026-12');
  const longTopic = await normalizeWebPushTopic('a'.repeat(64));

  assertEquals(colonTopic, colonTopicAgain);
  assert(/^[A-Za-z0-9_-]{32}$/.test(colonTopic));
  assert(/^[A-Za-z0-9_-]{32}$/.test(dotTopic));
  assert(/^[A-Za-z0-9_-]{32}$/.test(longTopic));
  assert(colonTopic !== dotTopic);

  const sentTopics: (string | null)[] = [];
  const provider = createWebPushProvider({
    publicKey: vapid.publicKey,
    privateKey: vapid.privateKey,
    subject: 'mailto:push@example.test',
    appOrigin: 'https://app.example.test',
    clock,
    fetch: (_input, init) => {
      const headers = new Headers(init?.headers);
      sentTopics.push(headers.get('Topic'));
      return Promise.resolve(new Response(null, { status: 201 }));
    },
  });

  for (const collapseKey of ['order_42', 'invoice:1234', 'run.2026-12', 'k'.repeat(64)]) {
    const out = await provider.sendUnknown({
      deliveryId: `dlv-${collapseKey}`,
      idempotencyKey: `idem-${collapseKey}`,
      endpointGeneration: 1,
      credentialVersion: 'v1',
      address: {
        endpoint: 'https://fcm.googleapis.com/fcm/send/topic-sub',
        keys: subMat.keys,
      },
      payload: { mode: 'standard', title: 'Topic check' },
      ttlSeconds: 60,
      effectiveDeadline: clock.now().add({ seconds: 60 }),
      urgency: 'normal',
      collapseKey,
    });
    assertEquals(out.status, 'accepted');
  }

  assertEquals(sentTopics[0], 'order_42');
  assertEquals(sentTopics[1], colonTopic);
  assertEquals(sentTopics[2], dotTopic);
  assert(/^[A-Za-z0-9_-]{32}$/.test(sentTopics[3] ?? ''));
});
