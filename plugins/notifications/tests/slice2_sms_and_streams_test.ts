import { assertEquals, assertNotEquals } from '@std/assert';
import { MemoryKvAdapter } from '@netscript/kv';
import { createKvNotificationStores } from '@netscript/plugin-notifications-core/kv';
import {
  computeCanonicalAddressDigest,
  deriveProviderAccountId,
} from '@netscript/plugin-notifications-core/server';
import type { StreamProducerTransportPort } from '@netscript/plugin-streams-core';
import { createStaticSecretResolver } from '../../../packages/sms/src/application/routing.ts';
import { uint8ArrayToBase64 } from '../../../packages/sms/src/domain/http.ts';
import {
  birdSmsWebhookVerifier,
  twilioWebhookVerifier,
} from '../../../packages/sms/src/webhooks/mod.ts';
import { createNotificationsServiceApp } from '../services/src/main.ts';
import { createNotificationsStreamsPublisher } from '../services/src/streams.ts';
import {
  createNotificationsWebhookRoute,
  type WebhookVerifierLike,
} from '../services/src/webhooks.ts';

// Compile-time proof: @netscript/sms webhook verifiers assign directly to WebhookVerifierLike (ZERO casts!)
const _birdVerifierCheck: WebhookVerifierLike = birdSmsWebhookVerifier;
const _twilioVerifierCheck: WebhookVerifierLike = twilioWebhookVerifier;
void _birdVerifierCheck;
void _twilioVerifierCheck;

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

Deno.test('RFC 0021 Slice 2: createNotificationsWebhookRoute verifies Bird & Twilio SMS webhooks and suppresses STOP', async () => {
  const now = Temporal.Instant.from('2026-12-14T12:00:00Z');
  const clock = { now: () => now, monotonicMs: () => now.epochMilliseconds };
  const kv = new MemoryKvAdapter();
  const stores = createKvNotificationStores(kv);
  const pepper = 'webhook-sms-pepper-0123456789abcdef0123';
  const rawBirdKey = new TextEncoder().encode('bird-sms-webhook-key-32bytes-ok!');
  const birdSecret = `whsec_${uint8ArrayToBase64(rawBirdKey)}`;
  const twilioToken = 'twilio-auth-token-secret';
  const secrets = createStaticSecretResolver({
    BIRD_WH: birdSecret,
    TWILIO_AUTH: twilioToken,
    PEPPER: pepper,
  });

  const phoneDigest = await computeCanonicalAddressDigest('sms', '+41791234567', pepper);
  const birdAccountId = deriveProviderAccountId('bird:eu1:acct');
  const twilioAccountId = deriveProviderAccountId('twilio:api:acct');

  await stores.messageCorrelations!.recordCorrelation({
    provider: 'bird',
    providerAccountId: birdAccountId,
    providerMessageId: 'sms_bird_1',
    tenantKey: 'tenant_acme',
    channel: 'sms',
    notificationId: 'notif_1',
    deliveryId: 'deliv_1',
    recipientDigest: phoneDigest,
    category: 'reminders',
    createdAt: now,
  });
  await stores.messageCorrelations!.recordCorrelation({
    provider: 'twilio',
    providerAccountId: twilioAccountId,
    providerMessageId: 'SM_twilio_1',
    tenantKey: 'tenant_acme',
    channel: 'sms',
    notificationId: 'notif_2',
    deliveryId: 'deliv_2',
    recipientDigest: phoneDigest,
    category: 'reminders',
    createdAt: now,
  });

  const route = createNotificationsWebhookRoute({
    stores,
    secrets,
    digestPepper: { kind: 'env', name: 'PEPPER' },
    clock,
    providers: {
      'sms-bird': {
        channel: 'sms',
        verifier: birdSmsWebhookVerifier,
        secret: { kind: 'env', name: 'BIRD_WH' },
        routeIdentity: 'bird:eu1:acct',
      },
      'sms-twilio': {
        channel: 'sms',
        verifier: twilioWebhookVerifier,
        secret: { kind: 'env', name: 'TWILIO_AUTH' },
        routeIdentity: 'twilio:api:acct',
      },
    },
  });

  const serviceApp = createNotificationsServiceApp({
    stores,
    clock,
    rawRoutes: [route],
  });

  // 1. Bird SMS opt_out suppresses recipient on channel 'sms'
  const birdBody = JSON.stringify({
    type: 'sms.opt_out',
    data: {
      id: 'sms_bird_1',
      from: '+41791234567',
      to: '+41445001234',
      occurred_at: '2026-12-14T12:00:00Z',
    },
  });
  const ts = String(Math.floor(now.epochMilliseconds / 1_000));
  const birdSig = await hmacBase64('SHA-256', rawBirdKey, `wh_sms_1.${ts}.${birdBody}`);
  const birdRes = await serviceApp.fetch(
    new Request('https://hooks.acme.example/webhooks/notifications/sms-bird', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'webhook-id': 'wh_sms_1',
        'webhook-timestamp': ts,
        'webhook-signature': `v1,${birdSig}`,
      },
      body: birdBody,
    }),
  );
  assertEquals(birdRes.status, 200);
  const suppressed = await stores.suppressions!.isSuppressed({
    tenantKey: 'tenant_acme',
    channel: 'sms',
    recipientDigest: phoneDigest,
  });
  assertEquals(suppressed?.reason, 'carrier_stop');

  // 2. Twilio outbound status callback uses canonical c.req.url and records delivered receipt
  const twilioUrl = 'https://hooks.acme.example/webhooks/notifications/sms-twilio';
  const twilioBody =
    'From=%2B41445001234&MessageSid=SM_twilio_1&MessageStatus=delivered&NumSegments=1&To=%2B41791234567';
  const twilioCanonical =
    `${twilioUrl}From+41445001234MessageSidSM_twilio_1MessageStatusdeliveredNumSegments1To+41791234567`;
  const twilioSig = await hmacBase64(
    'SHA-1',
    new TextEncoder().encode(twilioToken),
    twilioCanonical,
  );
  const twRes = await serviceApp.fetch(
    new Request(twilioUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        'x-twilio-signature': twilioSig,
      },
      body: twilioBody,
    }),
  );
  assertEquals(twRes.status, 200);
  const attempts = await stores.ledger.listAttempts({
    tenantKey: 'tenant_acme',
    notificationId: 'notif_2',
    channel: 'sms',
    limit: 10,
  });
  assertEquals(
    attempts.entries.some((a) => a.entryKind === 'receipt' && a.outcomeStatus === 'delivered'),
    true,
  );
});

Deno.test('#2925: createNotificationsStreamsPublisher forwards initialEpoch & transport and isolates default producerId per instance', async () => {
  const prevUrl = Deno.env.get('DURABLE_STREAMS_URL');
  const prevSecret = Deno.env.get('STREAMS_SECRET');
  Deno.env.set('DURABLE_STREAMS_URL', 'http://127.0.0.1:4437');
  Deno.env.set('STREAMS_SECRET', 'test-streams-secret-0123456789');

  try {
    const observedAppends: Array<{ producerId: string; epoch: number; streamUrl: string }> = [];
    const makeTransport = (): StreamProducerTransportPort => ({
      connect: () => Promise.resolve({ ok: true, value: undefined }),
      append: (input) => {
        observedAppends.push({
          producerId: input.identity.producerId,
          epoch: input.identity.epoch,
          streamUrl: input.url,
        });
        return Promise.resolve({ ok: true, value: { duplicate: false } });
      },
      close: () => Promise.resolve({ ok: true, value: { duplicate: false } }),
    });

    const now = Temporal.Instant.from('2026-12-14T12:00:00Z');
    const pubExplicit = createNotificationsStreamsPublisher({
      producerId: 'notifications-stable',
      initialEpoch: 7,
      transport: makeTransport(),
    });
    await pubExplicit.publish({
      tenantKey: 'tenant_a',
      recipientKey: 'rcpt_1',
      type: 'notification.created',
      notificationId: 'n1',
      recordedAt: now,
    });

    assertEquals(observedAppends.length, 1);
    assertEquals(observedAppends[0]!.producerId, 'notifications-stable');
    assertEquals(observedAppends[0]!.epoch, 7);

    // Two default publishers (simulating restart or two replicas) get distinct producerIds
    const pubDefault1 = createNotificationsStreamsPublisher({ transport: makeTransport() });
    const pubDefault2 = createNotificationsStreamsPublisher({ transport: makeTransport() });
    await pubDefault1.publish({
      tenantKey: 'tenant_b',
      recipientKey: 'rcpt_2',
      type: 'notification.created',
      notificationId: 'n2',
      recordedAt: now,
    });
    await pubDefault2.publish({
      tenantKey: 'tenant_c',
      recipientKey: 'rcpt_3',
      type: 'notification.created',
      notificationId: 'n3',
      recordedAt: now,
    });
    assertEquals(observedAppends.length, 3);
    assertNotEquals(observedAppends[1]!.producerId, observedAppends[2]!.producerId);
    assertEquals(observedAppends[1]!.producerId.startsWith('notifications-api-'), true);
    assertEquals(observedAppends[2]!.producerId.startsWith('notifications-api-'), true);
  } finally {
    if (prevUrl === undefined) Deno.env.delete('DURABLE_STREAMS_URL');
    else Deno.env.set('DURABLE_STREAMS_URL', prevUrl);
    if (prevSecret === undefined) Deno.env.delete('STREAMS_SECRET');
    else Deno.env.set('STREAMS_SECRET', prevSecret);
  }
});
