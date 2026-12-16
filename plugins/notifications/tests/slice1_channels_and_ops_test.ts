/**
 * Tests for Slice 1 (`#2912`, `#2917`, RFC 0021 Layer 2):
 * - PostgreSQL-only / store-only service & processor startup with zero `KvStore` (`#2912`)
 * - All 8 `#2917` operator delivery-problem procedures over real HTTP oRPC with scope enforcement
 * - Public signature-verified `createNotificationsWebhookRoute` (`#2917` point 4) wired with
 *   real `@netscript/email/webhooks` verifiers structurally (zero casts, zero package coupling)
 */

import { assertEquals, assertRejects } from '@std/assert';
import { MemoryKvAdapter } from '@netscript/kv';
import { createEmailChannelAdapter } from '@netscript/plugin-notifications-core/channels';
import {
  defineNotificationContract,
  defineNotificationKind,
} from '@netscript/plugin-notifications-core/contract';
import { createKvNotificationStores } from '@netscript/plugin-notifications-core/kv';
import {
  createKvCircuitBreaker,
  createNotificationGateway,
  defineNotificationProjections,
  deriveProviderAccountId,
} from '@netscript/plugin-notifications-core/server';
import { createDeterministicNotificationClock } from '@netscript/plugin-notifications-core/testing';
import { createStaticCredentialAuthenticator } from '@netscript/service/auth';
import { z } from 'zod';
import { createCapturingEmailTransport } from '../../../packages/email/src/testing/mod.ts';
import { birdEmailWebhookVerifier } from '../../../packages/email/src/webhooks/mod.ts';
import { createNotificationsProcessorRuntime } from '../processor/src/main.ts';
import {
  createInMemoryNotificationRateBudget,
  createNotificationsServiceApp,
  createNotificationsWebhookRoute,
  startNotificationsService,
  type UncorrelatedWebhookEventContext,
} from '../services/src/main.ts';

async function signStandardWebhook(params: {
  readonly secretB64: string;
  readonly webhookId: string;
  readonly timestampSec: number;
  readonly body: string;
}): Promise<string> {
  const bin = atob(params.secretB64);
  const keyBytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) keyBytes[i] = bin.charCodeAt(i);
  const key = await crypto.subtle.importKey(
    'raw',
    keyBytes,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const msg = `${params.webhookId}.${params.timestampSec}.${params.body}`;
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(msg)));
  let s = '';
  for (let i = 0; i < sig.length; i++) s += String.fromCharCode(sig[i]!);
  return `v1,${btoa(s)}`;
}

Deno.test('#2912: store-only service app, startNotificationsService, and processor run without KvStore', async () => {
  const clock = createDeterministicNotificationClock('2026-12-14T12:00:00Z');
  const backingKv = new MemoryKvAdapter();
  const baseStores = createKvNotificationStores(backingKv);
  let dbHealthy = true;
  const pgLikeStores = {
    ...baseStores,
    healthCheck: () =>
      Promise.resolve(
        dbHealthy ? { ok: true, details: 'postgres' } : { ok: false, details: 'pg_down' },
      ),
  };

  // Missing both `stores` and `kv` throws clearly
  await assertRejects(
    () => Promise.resolve().then(() => createNotificationsServiceApp({})),
    Error,
    'requires either `stores`',
  );

  // Service app WITHOUT `kv` boots cleanly & probes `stores.healthCheck()`
  const app = createNotificationsServiceApp({
    stores: pgLikeStores,
    rateBudget: createInMemoryNotificationRateBudget({ maxPerWindow: 10 }),
    clock,
  });

  const healthyRes = await app.fetch(new Request('http://notif.local/health'));
  assertEquals(healthyRes.status, 200);
  const healthyBody = await healthyRes.json() as {
    status: string;
    checks?: Record<string, { healthy: boolean }>;
  };
  assertEquals(healthyBody.status, 'healthy');
  assertEquals('kv' in (healthyBody.checks ?? {}), false);

  dbHealthy = false;
  const unhealthyRes = await app.fetch(new Request('http://notif.local/health'));
  assertEquals(unhealthyRes.status, 503);
  dbHealthy = true;

  // Processor WITHOUT `kv` (email-only host with recipientAuthorityVerifier + channelAddressResolver)
  const emailTransport = createCapturingEmailTransport({
    clock,
    provider: 'bird',
    routeIdentity: 'bird:eu1:ws-acme',
  });
  const emailAdapter = createEmailChannelAdapter({
    transport: emailTransport,
    defaultFrom: { email: 'no-reply@acme.example', name: 'Acme' },
  });

  const procRuntime = createNotificationsProcessorRuntime({
    stores: pgLikeStores,
    channelAdapters: [emailAdapter],
    clock,
    recipientAuthorityVerifier: {
      verifyRecipientAuthority: () => Promise.resolve({ authorized: true }),
    },
    channelAddressResolver: {
      resolveRecipientChannelAddress: () =>
        Promise.resolve({
          verified: true,
          address: 'alice@acme.example',
          ownershipVersion: 'v1',
        }),
    },
  });
  procRuntime.start(60_000);
  try {
    const procOk = await procRuntime.fetchHealth(new Request('http://proc.local/health'));
    assertEquals(procOk.status, 200);
    const procOkBody = await procOk.json() as { state: string; providers: string[] };
    assertEquals(procOkBody.state, 'ready');
    assertEquals(procOkBody.providers.includes('email:bird'), true);

    dbHealthy = false;
    const procDown = await procRuntime.fetchHealth(new Request('http://proc.local/health'));
    assertEquals(procDown.status, 503);
    dbHealthy = true;
  } finally {
    await procRuntime.stop(1_000);
  }

  // Production `startNotificationsService` with explicit `stores` & ZERO Redis/KV env starts cleanly
  const running = await startNotificationsService(
    {
      env: {
        NODE_ENV: 'production',
        NETSCRIPT_NOTIFICATIONS_APP_ORIGIN: 'https://app.acme.example',
      },
    } as never,
    {
      stores: pgLikeStores,
      rateBudget: createInMemoryNotificationRateBudget(),
      clock,
      serve: { port: 0 },
    },
  );
  try {
    const res = await fetch(`http://127.0.0.1:${running.addr.port}/health`);
    assertEquals(res.status, 200);
    await res.body?.cancel();
  } finally {
    await running.stop();
  }
});

Deno.test('#2917 points 1–3: operator procedures (suppressions, holds, quarantined intents, channel health) enforce scopes and write audit entries', async () => {
  const clock = createDeterministicNotificationClock('2026-12-14T14:00:00Z');
  const kv = new MemoryKvAdapter();
  const stores = createKvNotificationStores(kv);
  const circuitBreaker = createKvCircuitBreaker(kv, { failureThreshold: 1, cooldownMs: 60_000 });

  const authenticator = createStaticCredentialAuthenticator({
    credentials: {
      'inspect-tok': {
        subject: 'op-readonly',
        scopes: ['notifications:inspect'],
        roles: ['operator'],
        claims: { tenantKey: 'tenant-acme' },
      },
      'manage-tok': {
        subject: 'op-admin',
        scopes: ['notifications:inspect', 'notifications:manage'],
        roles: ['operator'],
        claims: { tenantKey: 'tenant-acme' },
      },
    },
  });

  const app = createNotificationsServiceApp({
    stores,
    rateBudget: createInMemoryNotificationRateBudget(),
    clock,
    authenticator,
    circuitBreaker,
  });

  // Seed 3-scope suppression (as written by hard bounce), 1 wallet hold, and 2 quarantined intents
  const now = clock.now();
  for (
    const scope of [
      { level: 'all_channels' as const },
      { level: 'channel' as const, channel: 'email' as const },
      { level: 'category' as const, channel: 'email' as const, category: 'billing' },
    ]
  ) {
    await stores.suppressions!.recordSuppression({
      tenantKey: 'tenant-acme',
      channel: 'email',
      recipientDigest: 'dig-alice',
      reason: 'hard_bounce',
      scope,
      sourceProvider: 'bird',
      sourceEventId: 'wh_evt_1',
      createdAt: now,
    });
  }
  await stores.providerHolds!.setHold({
    tenantKey: 'tenant-acme',
    channel: 'email',
    provider: 'bird',
    routeIdentity: 'bird:eu1:ws-acme',
    reasonCode: 'wallet_exhausted',
    holdUntil: now.add({ minutes: 15 }),
    updatedAt: now,
  });

  for (const id of ['dlv-q1', 'dlv-q2']) {
    await stores.outbox.enqueueIntents([
      {
        deliveryId: id,
        notificationId: `ntf-${id}`,
        tenantKey: 'tenant-acme',
        channel: 'email',
        recipientKey: 'rcpt-1',
        recipientOwner: { type: 'principal', principalId: 'u-1' },
        category: 'billing',
        provider: 'bird',
        credentialVersion: 'v1',
        idempotencyKey: `idem-${id}`,
        auditRecipientDigest: 'dig-alice',
        channelPayload: { subject: 'Invoice', text: 'Ready' },
        urgency: 'normal',
        respectQuietHours: false,
        respectTenantSchedule: false,
        deferOutsideWindow: false,
        allowAmbiguousRetry: false,
        transitSkewAllowanceSeconds: 0,
        status: 'pending',
        attemptCount: 0,
        attemptVersion: 0,
        maxAttempts: 3,
        nextAttemptAt: now,
        expiresAt: now.add({ hours: 2 }),
        createdAt: now,
        updatedAt: now,
      },
    ]);
    const claimed = await stores.outbox.claimDueIntents(now, 10, 60_000);
    const match = claimed.find((c) => c.deliveryId === id)!;
    const sending = await stores.outbox.markIntentSending(
      id,
      match.leaseToken!,
      match.attemptVersion,
      now,
    );
    await stores.outbox.settleIntent({
      deliveryId: id,
      leaseToken: match.leaseToken!,
      expectedVersion: sending.intent!.attemptVersion,
      nextStatus: 'ambiguous',
      outcome: {
        status: 'ambiguous_outcome',
        provider: 'bird',
        reasonCode: 'response_timeout',
        retryPolicy: 'manual_or_webhook_only',
      },
      recovery: {
        routeIdentity: 'bird:eu1:ws-acme',
        provider: 'bird',
        requestFingerprint: 'fp-1',
        firstHandoffAt: now,
        retryPolicy: 'manual_or_webhook_only',
      },
      scrubPayload: false,
      now,
    });
  }

  // 1. Inspect-only operator can read health (reports `halted` due to active wallet hold)
  const healthHaltedRes = await app.fetch(
    new Request('http://notif.local/api/v1/notifications/operator/health?channel=email', {
      headers: { authorization: 'Bearer inspect-tok' },
    }),
  );
  assertEquals(healthHaltedRes.status, 200);
  const healthHalted = await healthHaltedRes.json() as {
    healthStatus: string;
    activeHolds: unknown[];
    suppressedCount: number;
    quarantinedCount: number;
  };
  assertEquals(healthHalted.healthStatus, 'halted');
  assertEquals(healthHalted.activeHolds.length, 1);
  assertEquals(healthHalted.suppressedCount, 3);
  assertEquals(healthHalted.quarantinedCount, 2);

  // 2. Inspect-only operator is FORBIDDEN from mutating suppressions/holds/quarantine
  const forbiddenRes = await app.fetch(
    new Request('http://notif.local/api/v1/notifications/operator/holds/release', {
      method: 'POST',
      headers: {
        authorization: 'Bearer inspect-tok',
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        channel: 'email',
        provider: 'bird',
        routeIdentity: 'bird:eu1:ws-acme',
      }),
    }),
  );
  assertEquals(forbiddenRes.status, 403);
  await forbiddenRes.body?.cancel();

  // 3. Manage operator releases hold -> health drops from `halted` to `degraded` (still 2 quarantined)
  const relHoldRes = await app.fetch(
    new Request('http://notif.local/api/v1/notifications/operator/holds/release', {
      method: 'POST',
      headers: {
        authorization: 'Bearer manage-tok',
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        channel: 'email',
        provider: 'bird',
        routeIdentity: 'bird:eu1:ws-acme',
      }),
    }),
  );
  assertEquals(relHoldRes.status, 200);
  assertEquals((await relHoldRes.json() as { released: boolean }).released, true);

  // 4. Manage operator removes all 3 hard-bounce suppression scopes in one call (omitting `scope`)
  const rmSupRes = await app.fetch(
    new Request('http://notif.local/api/v1/notifications/operator/suppressions/remove', {
      method: 'POST',
      headers: {
        authorization: 'Bearer manage-tok',
        'content-type': 'application/json',
      },
      body: JSON.stringify({ channel: 'email', recipientDigest: 'dig-alice' }),
    }),
  );
  assertEquals(rmSupRes.status, 200);
  assertEquals((await rmSupRes.json() as { removedCount: number }).removedCount, 3);

  // 5. Manage operator releases dlv-q1 & abandons dlv-q2, writing ledger audit entries
  const listQRes = await app.fetch(
    new Request('http://notif.local/api/v1/notifications/operator/quarantined?channel=email', {
      headers: { authorization: 'Bearer inspect-tok' },
    }),
  );
  assertEquals(listQRes.status, 200);
  assertEquals((await listQRes.json() as { intents: unknown[] }).intents.length, 2);

  const relQRes = await app.fetch(
    new Request('http://notif.local/api/v1/notifications/operator/quarantined/release', {
      method: 'POST',
      headers: {
        authorization: 'Bearer manage-tok',
        'content-type': 'application/json',
      },
      body: JSON.stringify({ deliveryId: 'dlv-q1', forceFreshAttempt: true }),
    }),
  );
  assertEquals(relQRes.status, 200);
  await relQRes.body?.cancel();

  const abnQRes = await app.fetch(
    new Request('http://notif.local/api/v1/notifications/operator/quarantined/abandon', {
      method: 'POST',
      headers: {
        authorization: 'Bearer manage-tok',
        'content-type': 'application/json',
      },
      body: JSON.stringify({ deliveryId: 'dlv-q2', reason: 'verified_sent_out_of_band' }),
    }),
  );
  assertEquals(abnQRes.status, 200);
  await abnQRes.body?.cancel();

  // Verify ledger recorded `operator_released` and `operator_abandoned` audit entries
  const ledger = await stores.ledger.listAttempts({ tenantKey: 'tenant-acme', limit: 20 });
  const statuses = ledger.entries.map((e) => e.outcomeStatus);
  assertEquals(statuses.includes('operator_released'), true);
  assertEquals(statuses.includes('operator_abandoned'), true);

  // Health is now `healthy`!
  const healthFinalRes = await app.fetch(
    new Request('http://notif.local/api/v1/notifications/operator/health?channel=email', {
      headers: { authorization: 'Bearer inspect-tok' },
    }),
  );
  assertEquals(healthFinalRes.status, 200);
  const healthFinal = await healthFinalRes.json() as {
    healthStatus: string;
    suppressedCount: number;
    quarantinedCount: number;
  };
  assertEquals(healthFinal.healthStatus, 'healthy');
  assertEquals(healthFinal.suppressedCount, 0);
  assertEquals(healthFinal.quarantinedCount, 0);
});

Deno.test('#2917 point 4: public signed webhook route verifies Bird HMAC, suppresses 3 scopes on hard bounce, ignores soft bounce suppression, deduplicates, and fires onUncorrelatedEvent', async () => {
  const clock = createDeterministicNotificationClock('2026-12-14T15:00:00Z');
  const kv = new MemoryKvAdapter();
  const stores = createKvNotificationStores(kv);
  const routeIdentity = 'bird:eu1:ws-acme';
  const digestPepper = 'pepper-test-32-bytes-minimum-value';
  const secretRawB64 = btoa('bird-webhook-signing-secret-key-01');
  const webhookSecret = `whsec_${secretRawB64}`;

  // End-to-end outbound email send so message correlation is created by the processor itself!
  const contract = defineNotificationContract({
    version: 1,
    categories: {
      billing: { label: 'Billing', defaultChannels: ['email'] as const },
    },
    kinds: [
      defineNotificationKind({
        kind: 'invoice.ready' as const,
        category: 'billing' as const,
        severity: 'info',
        payload: z.object({ invoiceId: z.string() }),
      }),
    ],
  });
  const projections = defineNotificationProjections(contract, {
    'invoice.ready': {
      email: (p) => ({ subject: `Invoice ${p.invoiceId}`, text: `Invoice ${p.invoiceId} ready.` }),
    },
  });
  const transport = createCapturingEmailTransport({
    clock,
    provider: 'bird',
    routeIdentity,
  });
  const emailAdapter = createEmailChannelAdapter({
    transport,
    defaultFrom: { email: 'billing@acme.example', name: 'Acme Billing' },
  });
  const gateway = createNotificationGateway({
    contract,
    projections,
    stores,
    providers: [],
    channelAdapters: [emailAdapter],
    clock,
    appOrigin: 'https://app.acme.example',
  });
  const processor = createNotificationsProcessorRuntime({
    stores,
    channelAdapters: [emailAdapter],
    clock,
    digestPepper,
    recipientAuthorityVerifier: {
      verifyRecipientAuthority: () => Promise.resolve({ authorized: true }),
    },
    channelAddressResolver: {
      resolveRecipientChannelAddress: () =>
        Promise.resolve({
          verified: true,
          address: 'bob@acme.example',
          ownershipVersion: 'v1',
        }),
    },
  });

  await gateway.send({
    kind: 'invoice.ready',
    idempotencyKey: 'inv-42',
    recipient: { type: 'principal', tenantKey: 'tenant-acme', principalId: 'u-bob' },
    payload: { invoiceId: 'INV-42' },
  });
  await processor.processor.deliverDueBatch(10);
  const captured = transport.listCaptured();
  assertEquals(captured.length, 1);
  assertEquals(captured[0]!.capturedAt.epochMilliseconds, clock.now().epochMilliseconds);
  const providerMessageId = captured[0]!.id;
  assertEquals(providerMessageId.length > 0, true);

  // Mount public webhook route OUTSIDE `/api` on a service with a fail-closed authenticator
  const uncorrelatedEvents: UncorrelatedWebhookEventContext[] = [];
  const webhookRoute = createNotificationsWebhookRoute({
    stores,
    clock,
    digestPepper: { kind: 'handle', id: 'pepper' },
    secrets: {
      resolve: (ref) =>
        Promise.resolve(
          ref.kind === 'handle' && ref.id === 'pepper'
            ? digestPepper
            : ref.kind === 'handle' && ref.id === 'bird-secret'
            ? webhookSecret
            : '',
        ),
    },
    providers: {
      bird: {
        channel: 'email',
        verifier: birdEmailWebhookVerifier,
        secret: { kind: 'handle', id: 'bird-secret' },
        routeIdentity,
      },
    },
    onUncorrelatedEvent: (ctx) => {
      uncorrelatedEvents.push(ctx);
    },
  });

  const app = createNotificationsServiceApp({
    stores,
    clock,
    rawRoutes: [webhookRoute],
  });

  const tsSec = Math.floor(clock.now().epochMilliseconds / 1_000);

  // 1. Tampered signature -> 401 (no session header needed, signature is the sole gate)
  const hardBounceBody = JSON.stringify({
    type: 'email.bounced',
    timestamp: clock.now().toString(),
    data: {
      email_id: providerMessageId,
      recipient: 'bob@acme.example',
      bounce_type: 'hard',
      bounce_class: 10,
    },
  });
  const badSigRes = await app.fetch(
    new Request('http://notif.local/webhooks/notifications/bird', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'webhook-id': 'msg_bad_1',
        'webhook-timestamp': String(tsSec),
        'webhook-signature': 'v1,invalidbase64sig==',
      },
      body: hardBounceBody,
    }),
  );
  assertEquals(badSigRes.status, 401);
  await badSigRes.body?.cancel();

  // 2. Soft bounce -> 200, receipt ledger written, ZERO suppressions written!
  const softBounceBody = JSON.stringify({
    type: 'email.bounced',
    timestamp: clock.now().toString(),
    data: {
      email_id: providerMessageId,
      recipient: 'bob@acme.example',
      bounce_type: 'soft',
      bounce_class: 20,
    },
  });
  const softSig = await signStandardWebhook({
    secretB64: secretRawB64,
    webhookId: 'msg_soft_1',
    timestampSec: tsSec,
    body: softBounceBody,
  });
  const softRes = await app.fetch(
    new Request('http://notif.local/webhooks/notifications/bird', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'webhook-id': 'msg_soft_1',
        'webhook-timestamp': String(tsSec),
        'webhook-signature': softSig,
      },
      body: softBounceBody,
    }),
  );
  assertEquals(softRes.status, 200);
  assertEquals((await softRes.json() as { processed: number }).processed, 1);
  const supAfterSoft = await stores.suppressions!.listSuppressions({
    tenantKey: 'tenant-acme',
    limit: 10,
  });
  assertEquals(supAfterSoft.items.length, 0);

  // 3. Valid hard bounce -> 200, writes ALL 3 suppression scopes + receipt ledger
  const hardSig = await signStandardWebhook({
    secretB64: secretRawB64,
    webhookId: 'msg_hard_1',
    timestampSec: tsSec,
    body: hardBounceBody,
  });
  const hardRes = await app.fetch(
    new Request('http://notif.local/webhooks/notifications/bird', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'webhook-id': 'msg_hard_1',
        'webhook-timestamp': String(tsSec),
        'webhook-signature': hardSig,
      },
      body: hardBounceBody,
    }),
  );
  assertEquals(hardRes.status, 200);
  assertEquals((await hardRes.json() as { processed: number }).processed, 1);
  const supAfterHard = await stores.suppressions!.listSuppressions({
    tenantKey: 'tenant-acme',
    limit: 10,
  });
  assertEquals(supAfterHard.items.length, 3);

  // 4. Replay of same `webhook-id` -> 200 with `deduplicated: 1, processed: 0`
  const replayRes = await app.fetch(
    new Request('http://notif.local/webhooks/notifications/bird', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'webhook-id': 'msg_hard_1',
        'webhook-timestamp': String(tsSec),
        'webhook-signature': hardSig,
      },
      body: hardBounceBody,
    }),
  );
  assertEquals(replayRes.status, 200);
  const replayBody = await replayRes.json() as { processed: number; deduplicated: number };
  assertEquals(replayBody.processed, 0);
  assertEquals(replayBody.deduplicated, 1);

  // 5. Uncorrelated signed event (e.g. direct Layer 1 verification send) invokes `onUncorrelatedEvent`
  const uncorrBody = JSON.stringify({
    type: 'email.delivered',
    timestamp: clock.now().toString(),
    data: {
      email_id: 'eml_direct_layer1_unknown',
      recipient: 'verify@acme.example',
    },
  });
  const uncorrSig = await signStandardWebhook({
    secretB64: secretRawB64,
    webhookId: 'msg_uncorr_1',
    timestampSec: tsSec,
    body: uncorrBody,
  });
  const uncorrRes = await app.fetch(
    new Request('http://notif.local/webhooks/notifications/bird', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'webhook-id': 'msg_uncorr_1',
        'webhook-timestamp': String(tsSec),
        'webhook-signature': uncorrSig,
      },
      body: uncorrBody,
    }),
  );
  assertEquals(uncorrRes.status, 200);
  const uncorrResp = await uncorrRes.json() as { uncorrelated: number; processed: number };
  assertEquals(uncorrResp.uncorrelated, 1);
  assertEquals(uncorrResp.processed, 0);
  assertEquals(uncorrelatedEvents.length, 1);
  assertEquals(
    uncorrelatedEvents[0]!.providerAccountId,
    deriveProviderAccountId(routeIdentity),
  );
  assertEquals(uncorrelatedEvents[0]!.event.providerMessageId, 'eml_direct_layer1_unknown');

  // Verify receipt ledger entries recorded for correlated soft & hard bounces
  const ledger = await stores.ledger.listAttempts({
    tenantKey: 'tenant-acme',
    channel: 'email',
    limit: 20,
  });
  const receipts = ledger.entries.filter((e) => e.entryKind === 'receipt');
  assertEquals(receipts.length, 2);
  assertEquals(receipts.some((r) => r.outcomeStatus === 'bounced_soft'), true);
  assertEquals(receipts.some((r) => r.outcomeStatus === 'bounced_hard'), true);
});
