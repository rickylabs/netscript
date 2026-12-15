import { assertEquals, assertNotEquals, assertThrows } from '@std/assert';
import { BIRD_IDEMPOTENCY_WINDOW, createBirdSmsTransport } from '../src/adapters/bird/mod.ts';
import { createTwilioSmsTransport } from '../src/adapters/twilio/mod.ts';
import {
  createStaticSecretResolver,
  createTenantSmsRouter,
  planSmsTransportRecovery,
  withSmsTransportResilience,
} from '../src/application/routing.ts';
import { uint8ArrayToBase64 } from '../src/domain/http.ts';
import {
  analyzeSmsSegments,
  digestPhoneNumber,
  formatWebOtpSms,
  normalizeE164PhoneNumber,
  normalizeToGsm7,
  validateAlphanumericSenderId,
  validateE164PhoneNumber,
} from '../src/domain/text.ts';
import {
  createCapturingSmsTransport,
  createFixedTransportClock,
  verifySmsTransportCoreConformance,
} from '../src/testing/mod.ts';
import {
  birdSmsWebhookVerifier,
  twilioWebhookVerifier,
  verifyBirdSmsWebhook,
  verifyTwilioWebhook,
} from '../src/webhooks/mod.ts';

async function hmacBase64(
  alg: 'SHA-256' | 'SHA-1',
  keyBytes: Uint8Array,
  message: string,
): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw',
    new Uint8Array(keyBytes).buffer,
    { name: 'HMAC', hash: alg },
    false,
    ['sign'],
  );
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(message));
  return uint8ArrayToBase64(new Uint8Array(sig));
}

Deno.test('GSM-7 and UCS-2 exact single-vs-multipart segment packing (RFC 0021 §4.4)', () => {
  // GSM-7: 152 + 2 ('€') = 154 <= 160 => 1 segment
  assertEquals(analyzeSmsSegments(`${'A'.repeat(152)}€`), {
    encoding: 'gsm7',
    units: 154,
    segments: 1,
  });

  // GSM-7 boundary trap: 152 + 2 ('€') + 152 = 306 septets => 3 segments (cannot split '€' across 153)
  assertEquals(analyzeSmsSegments(`${'A'.repeat(152)}€${'B'.repeat(152)}`), {
    encoding: 'gsm7',
    units: 306,
    segments: 3,
  });

  // UCS-2: 66 + 2 ('😀') = 68 <= 70 => 1 segment
  const ucsSingle = analyzeSmsSegments(`${'A'.repeat(66)}😀`);
  assertEquals(ucsSingle.encoding, 'ucs2');
  assertEquals(ucsSingle.units, 68);
  assertEquals(ucsSingle.segments, 1);

  // UCS-2 boundary trap: 66 + 2 ('😀') + 66 = 134 UTF-16 units => 3 segments (cannot split surrogate pair across 67)
  const ucsMulti = analyzeSmsSegments(`${'A'.repeat(66)}😀${'B'.repeat(66)}`);
  assertEquals(ucsMulti.encoding, 'ucs2');
  assertEquals(ucsMulti.units, 134);
  assertEquals(ucsMulti.segments, 3);
});

Deno.test('normalizeToGsm7, E.164, alphanumeric sender, WebOTP, and keyed phone digest', async () => {
  const normalized = normalizeToGsm7('“Bonjour” — ça va… cœur\u00A0100€');
  assertEquals(normalized, '"Bonjour" - ca va... coeur 100€');
  assertEquals(analyzeSmsSegments(normalized).encoding, 'gsm7');
  assertEquals(normalizeToGsm7('ça', { lowercaseCedillaPolicy: 'C_cedilla' }), 'Ça');

  assertEquals(validateE164PhoneNumber('+41791234567'), true);
  assertEquals(validateE164PhoneNumber('0791234567'), false);
  assertEquals(normalizeE164PhoneNumber(' +41791234567 '), '+41791234567');
  assertEquals(validateAlphanumericSenderId('AcmeAuth'), true);
  assertEquals(validateAlphanumericSenderId('123456'), false);
  assertEquals(validateAlphanumericSenderId('TooLongSenderId'), false);

  const webOtp = formatWebOtpSms({
    messagePrefix: 'Your Acme sign-in code is 123456.',
    originHost: 'app.acme.example',
    code: '123456',
  });
  assertEquals(webOtp, 'Your Acme sign-in code is 123456.\n\n@app.acme.example #123456');
  assertThrows(
    () => formatWebOtpSms({ messagePrefix: 'Hi', originHost: 'https://bad', code: '123456' }),
    RangeError,
  );
  assertThrows(
    () => formatWebOtpSms({ messagePrefix: 'Hi', originHost: 'app.acme.example', code: 'ABC123' }),
    RangeError,
  );
  assertEquals(
    formatWebOtpSms({
      messagePrefix: 'Code',
      originHost: 'app.acme.example',
      code: 'ABC123',
      allowAlphanumericCode: true,
    }),
    'Code\n\n@app.acme.example #ABC123',
  );

  const d1 = await digestPhoneNumber('+41791234567', 'pepper-a-0123456789abcdef');
  const d2 = await digestPhoneNumber('+41791234567', 'pepper-b-0123456789abcdef');
  assertEquals(d1.length, 64);
  assertNotEquals(d1, d2);
});

Deno.test('Bird Platform API v1 SMS adapter: wire contract, 402 hold, 409, 421, and status readback', async () => {
  const secrets = createStaticSecretResolver({ BIRD_KEY: 'bird-live-secret' });
  const clock = createFixedTransportClock();

  // Rejects legacy api.bird.com at construction
  assertThrows(
    () =>
      createBirdSmsTransport({
        baseUrl: 'https://api.bird.com',
        apiKey: { kind: 'env', name: 'BIRD_KEY' },
        secrets,
      }),
    RangeError,
    'Legacy api.bird.com',
  );

  const requests: Array<{ url: string; headers: Headers; body: string }> = [];
  const responses: Response[] = [
    new Response(
      JSON.stringify({
        id: 'sms_01JXYZ',
        direction: 'outbound',
        content_type: 'sms',
        status: 'accepted',
      }),
      { status: 202, headers: { 'Content-Type': 'application/json' } },
    ),
    new Response(
      JSON.stringify({
        type: 'billing_error',
        code: 'E07001',
        name: 'WalletInsufficientBalance',
      }),
      { status: 402, headers: { 'Content-Type': 'application/json' } },
    ),
    new Response(
      JSON.stringify({ code: 'E01005', name: 'IdempotencyKeyReuse' }),
      { status: 409 },
    ),
    new Response(
      JSON.stringify({ code: 'E01004', name: 'RequestInProgress' }),
      { status: 409, headers: { 'Retry-After': '15' } },
    ),
    new Response('{}', { status: 421 }),
    new Response('upstream error', { status: 502 }),
    new Response(
      JSON.stringify({
        id: 'sms_01JXYZ',
        status: 'delivered',
        segment_count: 2,
        updated_at: '2026-12-14T12:01:00Z',
      }),
      { status: 200 },
    ),
  ];

  const transport = createBirdSmsTransport({
    region: 'eu1',
    apiKey: { kind: 'env', name: 'BIRD_KEY' },
    secrets,
    defaultFrom: 'AcmeAuth',
    clock,
    fetch: (input, init) => {
      requests.push({
        url: String(input),
        headers: new Headers(init?.headers),
        body: typeof init?.body === 'string' ? init.body : '',
      });
      return Promise.resolve(responses.shift()!);
    },
  });

  assertEquals(transport.capabilities.idempotencyWindow, BIRD_IDEMPOTENCY_WINDOW);

  // 1. 202 Accepted — verifies `text` (NOT `body`) and `Idempotency-Key`
  const accepted = await transport.send({
    idempotencyKey: 'bird-key-1',
    to: '+41791234567',
    text: 'Your code is 123456',
    category: 'otp',
  });
  assertEquals(accepted.status, 'provider_accepted');
  if (accepted.status === 'provider_accepted') {
    assertEquals(accepted.providerMessageId, 'sms_01JXYZ');
    assertEquals(accepted.segmentCount, 1);
    assertEquals(accepted.encoding, 'gsm7');
  }
  assertEquals(requests[0]!.url, 'https://eu1.platform.bird.com/v1/sms/messages');
  assertEquals(requests[0]!.headers.get('idempotency-key'), 'bird-key-1');
  const sentPayload = JSON.parse(requests[0]!.body);
  assertEquals(sentPayload.text, 'Your code is 123456');
  assertEquals('body' in sentPayload, false);

  // 2. 402 WalletInsufficientBalance => tenant_provider hold
  const wallet = await transport.send({
    idempotencyKey: 'bird-key-2',
    to: '+41791234567',
    text: 'Hello',
  });
  assertEquals(wallet.status, 'transient_error');
  if (wallet.status === 'transient_error') {
    assertEquals(wallet.reasonCode, 'wallet_exhausted');
    assertEquals(wallet.holdScope, 'tenant_provider');
    assertEquals(wallet.preHandoff, true);
  }

  // 3. 409 E01005 => idempotency_payload_mismatch
  const reuse = await transport.send({
    idempotencyKey: 'bird-key-3',
    to: '+41791234567',
    text: 'Hello',
  });
  assertEquals(reuse.status, 'failed');
  if (reuse.status === 'failed') {
    assertEquals(reuse.reasonCode, 'idempotency_payload_mismatch');
  }

  // 4. 409 E01004 => idempotency_in_flight
  const inFlight = await transport.send({
    idempotencyKey: 'bird-key-4',
    to: '+41791234567',
    text: 'Hello',
  });
  assertEquals(inFlight.status, 'transient_error');
  if (inFlight.status === 'transient_error') {
    assertEquals(inFlight.reasonCode, 'idempotency_in_flight');
    assertEquals(inFlight.retryAfter?.seconds, 15);
  }

  // 5. 421 => wrong_region
  const wrongRegion = await transport.send({
    idempotencyKey: 'bird-key-5',
    to: '+41791234567',
    text: 'Hello',
  });
  assertEquals(wrongRegion.status, 'invalid_config');
  if (wrongRegion.status === 'invalid_config') {
    assertEquals(wrongRegion.reasonCode, 'wrong_region');
  }

  // 6. 502 => ambiguous same_idempotency_key_only (PT3H)
  const ambig = await transport.send({
    idempotencyKey: 'bird-key-6',
    to: '+41791234567',
    text: 'Hello',
  });
  assertEquals(ambig.status, 'ambiguous');
  if (ambig.status === 'ambiguous') {
    assertEquals(ambig.retryPolicy, 'same_idempotency_key_only');
    assertEquals(ambig.idempotencyWindow, BIRD_IDEMPOTENCY_WINDOW);
  }

  // 7. getMessageStatus readback
  const status = await transport.getMessageStatus({
    provider: 'bird',
    providerMessageId: 'sms_01JXYZ',
  });
  assertEquals(status.status, 'delivered');
  assertEquals(status.segmentCount, 2);
});

Deno.test('Twilio REST SMS adapter: Basic auth, error codes, ambiguous policy, and status readback', async () => {
  const accountSid = `AC${'0'.repeat(32)}`;
  const secrets = createStaticSecretResolver({ TWILIO_TOKEN: 'twilio-secret-token' });
  const clock = createFixedTransportClock();

  const requests: Array<{ url: string; auth: string | null; body: string }> = [];
  const responses: Response[] = [
    new Response(JSON.stringify({ sid: 'SM12345', num_segments: '1' }), { status: 201 }),
    new Response(JSON.stringify({ code: 21211, message: 'Invalid To' }), { status: 400 }),
    new Response(JSON.stringify({ code: 21610, message: 'Unsubscribed' }), { status: 400 }),
    new Response(JSON.stringify({ code: 21606, message: 'Invalid From' }), { status: 400 }),
    new Response('server error', { status: 500 }),
    new Response(
      JSON.stringify({
        sid: 'SM12345',
        status: 'delivered',
        num_segments: '2',
        date_updated: 'Mon, 14 Dec 2026 12:05:00 +0000',
      }),
      { status: 200 },
    ),
  ];

  const transport = createTwilioSmsTransport({
    accountSid,
    authSecret: { kind: 'env', name: 'TWILIO_TOKEN' },
    secrets,
    defaultFrom: '+41445001234',
    statusCallbackUrl: 'https://hooks.acme.example/sms/twilio',
    clock,
    fetch: (input, init) => {
      const headers = new Headers(init?.headers);
      requests.push({
        url: String(input),
        auth: headers.get('authorization'),
        body: typeof init?.body === 'string' ? init.body : '',
      });
      return Promise.resolve(responses.shift()!);
    },
  });

  assertEquals(transport.capabilities.providerIdempotencyKey, false);
  assertEquals(transport.capabilities.signedWebhooks, true);

  const ok = await transport.send({
    idempotencyKey: 'tw-1',
    to: '+41791234567',
    text: 'Booking confirmed',
  });
  assertEquals(ok.status, 'provider_accepted');
  assertEquals(
    requests[0]!.url,
    `https://api.twilio.com/2010-04-01/Accounts/${accountSid}/Messages.json`,
  );
  assertEquals(requests[0]!.auth?.startsWith('Basic '), true);
  const form = new URLSearchParams(requests[0]!.body);
  assertEquals(form.get('To'), '+41791234567');
  assertEquals(form.get('From'), '+41445001234');
  assertEquals(form.get('Body'), 'Booking confirmed');
  assertEquals(form.get('StatusCallback'), 'https://hooks.acme.example/sms/twilio');

  const r21211 = await transport.send({ idempotencyKey: 'tw-2', to: '+41791234567', text: 'Hi' });
  assertEquals(r21211.status === 'failed' && r21211.reasonCode === 'invalid_recipient', true);

  const r21610 = await transport.send({ idempotencyKey: 'tw-3', to: '+41791234567', text: 'Hi' });
  assertEquals(r21610.status === 'failed' && r21610.reasonCode === 'suppressed_recipient', true);

  const r21606 = await transport.send({ idempotencyKey: 'tw-4', to: '+41791234567', text: 'Hi' });
  assertEquals(
    r21606.status === 'invalid_config' && r21606.reasonCode === 'misconfigured_sender',
    true,
  );

  const r500 = await transport.send({ idempotencyKey: 'tw-5', to: '+41791234567', text: 'Hi' });
  assertEquals(
    r500.status === 'ambiguous' && r500.retryPolicy === 'manual_or_webhook_only',
    true,
  );

  const status = await transport.getMessageStatus({
    provider: 'twilio',
    providerMessageId: 'SM12345',
  });
  assertEquals(status.status, 'delivered');
  assertEquals(status.segmentCount, 2);
});

Deno.test('Signed SMS webhooks: Bird Standard Webhooks and Twilio outbound status vs inbound STOP', async () => {
  const now = Temporal.Instant.from('2026-12-14T12:00:00Z');
  const pepper = 'test-pepper-0123456789abcdef0123456789';
  const rawWhKey = new TextEncoder().encode('bird-webhook-signing-key-32bytes');
  const birdSecret = `whsec_${uint8ArrayToBase64(rawWhKey)}`;
  const twilioToken = 'twilio-account-auth-token';
  const secrets = createStaticSecretResolver({
    BIRD_WH: birdSecret,
    TWILIO_AUTH: twilioToken,
    PEPPER: pepper,
  });

  // 1. Bird sms.opt_out (inbound STOP: `from` is subscriber, `to` is tenant)
  const birdBody = JSON.stringify({
    type: 'sms.opt_out',
    data: {
      id: 'sms_stop_1',
      from: '+41791234567',
      to: '+41445001234',
      occurred_at: '2026-12-14T11:59:30Z',
    },
  });
  const ts = String(Math.floor(now.epochMilliseconds / 1_000));
  const birdSig = await hmacBase64('SHA-256', rawWhKey, `msg_1.${ts}.${birdBody}`);
  const birdRes = await birdSmsWebhookVerifier.verify({
    rawBody: birdBody,
    headers: new Headers({
      'webhook-id': 'msg_1',
      'webhook-timestamp': ts,
      'webhook-signature': `v1,${birdSig}`,
    }),
    secret: { kind: 'env', name: 'BIRD_WH' },
    digestPepper: { kind: 'env', name: 'PEPPER' },
    secrets,
    now,
  });
  assertEquals(birdRes.ok, true);
  if (birdRes.ok) {
    assertEquals(birdRes.events.length, 1);
    assertEquals(birdRes.events[0]!.type, 'opt_out');
    assertEquals(
      birdRes.events[0]!.recipientDigest,
      await digestPhoneNumber('+41791234567', pepper),
    );
  }

  // Tampered Bird signature fails closed
  const badBird = await verifyBirdSmsWebhook({
    rawBody: birdBody + ' ',
    headers: new Headers({
      'webhook-id': 'msg_1',
      'webhook-timestamp': ts,
      'webhook-signature': `v1,${birdSig}`,
    }),
    secret: { kind: 'env', name: 'BIRD_WH' },
    digestPepper: { kind: 'env', name: 'PEPPER' },
    secrets,
    now,
  });
  assertEquals(badBird, { ok: false, reason: 'invalid_signature' });

  // 2. Twilio outbound status callback (`To` is subscriber)
  const requestUrl = 'https://hooks.acme.example/api/v1/notifications/webhooks/sms/twilio';
  const outboundBody =
    'From=%2B41445001234&MessageSid=SM999&MessageStatus=delivered&NumSegments=2&To=%2B41791234567';
  const outboundCanonical =
    `${requestUrl}From+41445001234MessageSidSM999MessageStatusdeliveredNumSegments2To+41791234567`;
  const outboundSig = await hmacBase64(
    'SHA-1',
    new TextEncoder().encode(twilioToken),
    outboundCanonical,
  );
  const twOut = await twilioWebhookVerifier.verify({
    rawBody: outboundBody,
    headers: new Headers({ 'x-twilio-signature': outboundSig }),
    secret: { kind: 'env', name: 'TWILIO_AUTH' },
    digestPepper: { kind: 'env', name: 'PEPPER' },
    secrets,
    now,
    requestUrl,
  });
  assertEquals(twOut.ok, true);
  if (twOut.ok) {
    assertEquals(twOut.events[0]!.type, 'delivered');
    assertEquals(twOut.events[0]!.eventId, 'status:SM999:delivered');
    assertEquals(twOut.events[0]!.segmentCount, 2);
    assertEquals(
      twOut.events[0]!.recipientDigest,
      await digestPhoneNumber('+41791234567', pepper),
    );
  }

  // 3. Twilio inbound STOP (`From` is subscriber, `To` is tenant receiver)
  const stopBody =
    'Body=STOP&From=%2B41791234567&MessageSid=SM888&OptOutType=STOP&To=%2B41445001234';
  const stopCanonical =
    `${requestUrl}BodySTOPFrom+41791234567MessageSidSM888OptOutTypeSTOPTo+41445001234`;
  const stopSig = await hmacBase64(
    'SHA-1',
    new TextEncoder().encode(twilioToken),
    stopCanonical,
  );
  const twStop = await verifyTwilioWebhook({
    rawBody: stopBody,
    headers: new Headers({ 'x-twilio-signature': stopSig }),
    secret: { kind: 'env', name: 'TWILIO_AUTH' },
    digestPepper: { kind: 'env', name: 'PEPPER' },
    secrets,
    now,
    requestUrl,
  });
  assertEquals(twStop.ok, true);
  if (twStop.ok) {
    assertEquals(twStop.events[0]!.type, 'opt_out');
    assertEquals(twStop.events[0]!.eventId, 'inbound:SM888:opt_out');
    assertEquals(
      twStop.events[0]!.recipientDigest,
      await digestPhoneNumber('+41791234567', pepper),
    );
  }
});

Deno.test('Tenant SMS router, pure recovery planner, resilience wrapper, auth_secret redaction, and conformance', async () => {
  const clock = createFixedTransportClock();
  let resolves = 0;
  const tA = createCapturingSmsTransport({
    provider: 'bird',
    routeIdentity: 'bird:eu1:aaa',
    defaultFrom: 'AcmeA',
    clock,
  });
  const tB = createCapturingSmsTransport({
    provider: 'twilio',
    routeIdentity: 'twilio:api:bbb',
    defaultFrom: '+41445001234',
    clock,
  });

  const router = createTenantSmsRouter({
    clock,
    cacheTtlMs: 60_000,
    resolve: (tenantKey) => {
      resolves += 1;
      return tenantKey === 'tenant-a' ? tA : tB;
    },
  });

  const sent = await router.send({
    idempotencyKey: 'otp-redacted-1',
    tenantKey: 'tenant-a',
    to: '+41791234567',
    text: 'Secret code 998877',
    sensitivity: 'auth_secret',
  });
  assertEquals(sent.status, 'provider_accepted');
  assertEquals(tA.captured[0]!.text, '[REDACTED:auth_secret]');
  assertEquals(resolves, 1);

  // Cached hit does not re-resolve; explicit invalidate forces refresh
  await router.send({
    idempotencyKey: 'std-2',
    tenantKey: 'tenant-a',
    to: '+41791234567',
    text: 'Regular message',
  });
  assertEquals(resolves, 1);
  router.invalidate('tenant-a');
  await router.send({
    idempotencyKey: 'std-3',
    tenantKey: 'tenant-a',
    to: '+41791234567',
    text: 'After invalidation',
  });
  assertEquals(resolves, 2);

  // Recovery planner: wallet_exhausted holds tenant/provider without consuming retry budget
  const holdDecision = planSmsTransportRecovery(
    {
      status: 'transient_error',
      provider: 'bird',
      routeIdentity: 'bird:eu1:aaa',
      reasonCode: 'wallet_exhausted',
      preHandoff: true,
      rejectedBy: 'provider',
      retryable: true,
      holdScope: 'tenant_provider',
    },
    { retryBudgetUsed: 0, maxAttempts: 3 },
    clock.now(),
  );
  assertEquals(holdDecision.action, 'hold_tenant_provider');
  if (holdDecision.action === 'hold_tenant_provider') {
    assertEquals(holdDecision.consumeRetryBudget, false);
  }

  // Recovery planner: ambiguous rejects route_identity_mismatch (zero failover!)
  const mismatchDecision = planSmsTransportRecovery(
    {
      status: 'ambiguous',
      provider: 'bird',
      routeIdentity: 'bird:eu1:new-route',
      idempotencyKey: 'k-1',
      reasonCode: 'http_5xx',
      preHandoff: false,
      retryPolicy: 'same_idempotency_key_only',
      idempotencyWindow: BIRD_IDEMPOTENCY_WINDOW,
    },
    {
      retryBudgetUsed: 0,
      maxAttempts: 3,
      allowAmbiguousRetry: true,
      pinnedRouteIdentity: 'bird:eu1:aaa',
      firstHandoffAt: clock.now(),
    },
    clock.now(),
  );
  assertEquals(mismatchDecision.action, 'quarantine_ambiguous');
  if (mismatchDecision.action === 'quarantine_ambiguous') {
    assertEquals(mismatchDecision.quarantineReason, 'route_identity_mismatch');
  }

  // Standalone resilience wrapper opens circuit after threshold
  const resilient = withSmsTransportResilience(tB, { failureThreshold: 2, clock });
  tB.queueNextOutcome({
    status: 'ambiguous',
    provider: 'twilio',
    routeIdentity: 'twilio:api:bbb',
    idempotencyKey: 'r-1',
    reasonCode: 'http_5xx',
    preHandoff: false,
    retryPolicy: 'manual_or_webhook_only',
  });
  tB.queueNextOutcome({
    status: 'ambiguous',
    provider: 'twilio',
    routeIdentity: 'twilio:api:bbb',
    idempotencyKey: 'r-2',
    reasonCode: 'http_5xx',
    preHandoff: false,
    retryPolicy: 'manual_or_webhook_only',
  });
  await resilient.send({ idempotencyKey: 'r-1', to: '+41791234567', text: 'One' });
  await resilient.send({ idempotencyKey: 'r-2', to: '+41791234567', text: 'Two' });
  const circuitOpen = await resilient.send({
    idempotencyKey: 'r-3',
    to: '+41791234567',
    text: 'Three',
  });
  assertEquals(
    circuitOpen.status === 'transient_error' && circuitOpen.reasonCode === 'provider_unavailable',
    true,
  );

  // Core conformance suite passes for Capturing, Bird, and Twilio
  await verifySmsTransportCoreConformance(
    () => createCapturingSmsTransport({ clock }),
    { validFrom: 'AcmeAuth', now: clock.now() },
  );
  const secrets = createStaticSecretResolver({ K: 'secret' });
  await verifySmsTransportCoreConformance(
    () =>
      createBirdSmsTransport({
        region: 'eu1',
        apiKey: { kind: 'env', name: 'K' },
        secrets,
        clock,
        fetch: () =>
          Promise.resolve(new Response(JSON.stringify({ id: 'sms_ok' }), { status: 202 })),
      }),
    { validFrom: 'AcmeAuth', now: clock.now() },
  );
  await verifySmsTransportCoreConformance(
    () =>
      createTwilioSmsTransport({
        accountSid: `AC${'0'.repeat(32)}`,
        authSecret: { kind: 'env', name: 'K' },
        secrets,
        clock,
        fetch: () =>
          Promise.resolve(new Response(JSON.stringify({ sid: 'SM_ok' }), { status: 201 })),
      }),
    { validFrom: '+41445001234', now: clock.now() },
  );
});
