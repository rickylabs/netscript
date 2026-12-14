import { assertEquals, assertExists } from '@std/assert';
import { MemoryKvAdapter } from '@netscript/kv';
import { z } from 'zod';
import {
  asEmailSuppressionHook,
  createEmailChannelAdapter,
  type EmailTransportLike,
  mapTransportOutcomeToDeliveryOutcome,
  type StructuralTransportOutcome,
} from '../src/channels/mod.ts';
import { defineNotificationContract, defineNotificationKind } from '../src/contract/mod.ts';
import { createKvNotificationStores } from '../src/adapters/kv/mod.ts';
import {
  buildNotificationsPostgresSchemaUpgradeStatements,
  createPostgresNotificationRateBudget,
  NOTIFICATIONS_POSTGRES_SCHEMA_VERSION,
} from '../src/adapters/postgres/mod.ts';
import {
  computeCanonicalAddressDigest,
  createNotificationGateway,
  createNotificationProcessor,
  defineNotificationProjections,
} from '../src/server/mod.ts';
import type { EmailTransportPort } from '../../email/mod.ts';
import type { EmailSuppressionHook } from '../../email/src/webhooks/mod.ts';
import { createCapturingEmailTransport } from '../../email/src/testing/mod.ts';

// Compile-time structural assignability proof (RFC 0021 §4.5.3):
// @netscript/email EmailTransportPort -> EmailTransportLike (zero package dep in core!)
const _verifyTransportAssignability = (port: EmailTransportPort): EmailTransportLike => port;
void _verifyTransportAssignability;

// Compile-time structural assignability proof:
// asEmailSuppressionHook(store) -> EmailSuppressionHook
const _verifySuppressionAssignability = (
  hook: ReturnType<typeof asEmailSuppressionHook>,
): EmailSuppressionHook => hook;
void _verifySuppressionAssignability;

const TEST_CONTRACT = defineNotificationContract({
  version: 1,
  categories: {
    billing: { label: 'Billing', defaultChannels: ['in_app', 'email'] },
    receipts: { label: 'Receipts', defaultChannels: ['email'] },
  },
  kinds: [
    defineNotificationKind({
      kind: 'invoice.overdue',
      category: 'billing',
      severity: 'warning',
      payload: z.object({ invoiceId: z.string(), amount: z.string() }),
    }),
    defineNotificationKind({
      kind: 'receipt.emailed',
      category: 'receipts',
      severity: 'info',
      payload: z.object({ receiptId: z.string() }),
    }),
  ] as const,
});

const TEST_PROJECTIONS = defineNotificationProjections(TEST_CONTRACT, {
  'invoice.overdue': {
    inApp: (p) => ({ title: `Invoice ${String(p.invoiceId)} overdue`, body: String(p.amount) }),
    email: (p) => ({
      subject: `Invoice ${String(p.invoiceId)} overdue`,
      text: `Amount due: ${String(p.amount)}`,
      html: `<p>Amount due: ${String(p.amount)}</p>`,
    }),
  },
  'receipt.emailed': {
    email: (p) => ({
      subject: `Receipt ${String(p.receiptId)}`,
      text: `Thank you for payment (${String(p.receiptId)}).`,
    }),
  },
});

Deno.test('RFC 0021 Layer 2: email-only kind, verified address, suppression, wallet hold, quarantine & deep prefs merge', async () => {
  let now = Temporal.Instant.from('2026-12-14T12:00:00Z');
  const clock = { now: () => now, monotonicMs: () => now.epochMilliseconds };
  const kv = new MemoryKvAdapter();
  const stores = createKvNotificationStores(kv);
  const digestPepper = 'pepper-32-bytes-minimum-random-secret-key';

  // Health check works (#2912)
  assertEquals(await stores.healthCheck?.(), { ok: true });

  // 1. Deep per-channel preference merge never wipes sibling channel
  const scope = {
    tenantKey: 'tenant_acme',
    principalId: 'user_1',
    recipientKey: 'rcpt_user_1',
  };
  await stores.preferences.updatePreferences(
    scope,
    { categories: { billing: { push: false, email: true } } },
    undefined,
    now,
  );
  const updated = await stores.preferences.updatePreferences(
    scope,
    { categories: { billing: { email: false } } },
    1,
    now,
  );
  assertEquals(updated.ok, true);
  if (updated.ok) {
    assertEquals(updated.document.categories.billing?.push, false);
    assertEquals(updated.document.categories.billing?.email, false);
  }

  // 2. Real @netscript/email CapturingEmailTransport works seamlessly through createEmailChannelAdapter
  const capturing = createCapturingEmailTransport({
    verifiedFromDomains: ['acme.example'],
    clock: { now: () => now, monotonicMs: () => now.epochMilliseconds },
  });
  const emailAdapter = createEmailChannelAdapter({
    transport: capturing,
    defaultFrom: { email: 'alerts@acme.example', name: 'Acme Alerts' },
  });

  const gateway = createNotificationGateway({
    contract: TEST_CONTRACT,
    projections: TEST_PROJECTIONS,
    stores,
    providers: [],
    channelAdapters: [emailAdapter],
    clock,
    appOrigin: 'https://app.acme.example',
  });

  const processor = createNotificationProcessor({
    stores,
    providers: [],
    channelAdapters: [emailAdapter],
    clock,
    authorityVerifier: {
      verifyBindingAuthority: () => Promise.resolve({ authorized: true }),
    },
    recipientAuthorityVerifier: {
      verifyRecipientAuthority: () => Promise.resolve({ authorized: true }),
    },
    channelAddressResolver: {
      resolveRecipientChannelAddress: ({ owner }) => {
        if (owner.type === 'principal' && owner.principalId === 'user_verified') {
          return Promise.resolve({
            address: 'alice@customer.example',
            displayName: 'Alice',
            verified: true,
            ownershipVersion: 'v1_alice',
          });
        }
        if (owner.type === 'principal' && owner.principalId === 'user_unverified') {
          return Promise.resolve({
            address: 'bob@customer.example',
            verified: false,
          });
        }
        return Promise.resolve(undefined);
      },
    },
    digestPepper,
  });

  // Email-only kind commits with inboxItemId: undefined and queuedByChannel: { email: 1 }
  const receipt = await gateway.send({
    kind: 'receipt.emailed',
    idempotencyKey: 'rcpt-1',
    recipient: { type: 'principal', tenantKey: 'tenant_acme', principalId: 'user_verified' },
    payload: { receiptId: 'R-100' },
  });
  assertEquals(receipt.status, 'committed');
  assertEquals(receipt.inboxItemId, undefined);
  assertEquals(receipt.queuedPushCount, 0);
  assertEquals(receipt.queuedByChannel, { email: 1 });

  await processor.deliverDueBatch(10);
  assertEquals(capturing.listCaptured().length, 1);
  assertEquals(capturing.listCaptured()[0]?.subject, 'Receipt R-100');

  // Correlation recorded so signed webhooks can attribute bounces to tenant_acme!
  const corr = await stores.messageCorrelations?.findByProviderMessageId({
    provider: capturing.provider,
    providerAccountId: capturing.routeIdentity,
    providerMessageId: capturing.listCaptured()[0]!.id,
  });
  assertExists(corr);
  assertEquals(corr.tenantKey, 'tenant_acme');
  assertEquals(corr.channel, 'email');

  // 3. Unverified address settles as address_unverified and never sends
  await gateway.send({
    kind: 'receipt.emailed',
    idempotencyKey: 'rcpt-unverified',
    recipient: { type: 'principal', tenantKey: 'tenant_acme', principalId: 'user_unverified' },
    payload: { receiptId: 'R-101' },
  });
  await processor.deliverDueBatch(10);
  assertEquals(capturing.listCaptured().length, 1);
  const unvLedger = await stores.ledger.listAttempts({
    tenantKey: 'tenant_acme',
    channel: 'email',
    limit: 10,
  });
  assertEquals(
    unvLedger.entries.some((e) =>
      e.outcomeStatus === 'suppressed' && e.reasonCode === 'address_unverified'
    ),
    true,
  );

  // 4. Hard bounce suppression hook blocks future sends
  const hook = asEmailSuppressionHook(stores.suppressions!);
  const aliceDigest = await computeCanonicalAddressDigest(
    'email',
    'alice@customer.example',
    digestPepper,
  );
  await hook.recordSuppression({
    tenantKey: 'tenant_acme',
    channel: 'email',
    addressDigest: aliceDigest,
    reason: 'bounced_hard',
    scope: 'notification',
    provider: 'bird',
    occurredAt: now,
  });
  await stores.suppressions!.recordSuppression({
    tenantKey: 'tenant_acme',
    channel: 'email',
    recipientDigest: aliceDigest,
    reason: 'hard_bounce',
    scope: { level: 'channel', channel: 'email' },
    sourceProvider: 'bird',
    createdAt: now,
  });
  assertEquals(
    await hook.isSuppressed({
      tenantKey: 'tenant_acme',
      scope: 'notification',
      addressDigest: aliceDigest,
    }),
    true,
  );
  await gateway.send({
    kind: 'receipt.emailed',
    idempotencyKey: 'rcpt-suppressed',
    recipient: { type: 'principal', tenantKey: 'tenant_acme', principalId: 'user_verified' },
    payload: { receiptId: 'R-102' },
  });
  await processor.deliverDueBatch(10);
  assertEquals(capturing.listCaptured().length, 1); // Blocked by suppression!

  // Removing suppression (all scopes) removes both entries and allows sending again (#2917)
  const removed = await stores.suppressions!.removeSuppression({
    tenantKey: 'tenant_acme',
    channel: 'email',
    recipientDigest: aliceDigest,
  });
  assertEquals(removed, 2);

  // 5. Distributed 402 wallet hold defers without burning retry budget + rotates key after pre-handoff hold,
  //    and ambiguous send quarantines + can be listed/released/abandoned (#2917)
  const seenKeys: string[] = [];
  let mode: 'wallet_402' | 'ambiguous' | 'ok' = 'wallet_402';
  const stubTransport: EmailTransportLike = {
    provider: 'bird',
    routeIdentity: 'bird:eu1:acct1',
    capabilities: {
      providerIdempotencyKey: true,
      idempotencyWindow: Temporal.Duration.from({ hours: 3 }),
      statusReadback: true,
      signedWebhooks: true,
    },
    send: (msg): Promise<StructuralTransportOutcome> => {
      seenKeys.push(msg.idempotencyKey);
      if (mode === 'wallet_402') {
        return Promise.resolve({
          status: 'transient_error',
          provider: 'bird',
          routeIdentity: 'bird:eu1:acct1',
          reasonCode: 'wallet_exhausted',
          preHandoff: true,
          rejectedBy: 'provider',
          retryable: true,
          holdScope: 'tenant_provider',
          retryAfter: Temporal.Duration.from({ minutes: 5 }),
          httpStatus: 402,
        });
      }
      if (mode === 'ambiguous') {
        return Promise.resolve({
          status: 'ambiguous',
          provider: 'bird',
          routeIdentity: 'bird:eu1:acct1',
          idempotencyKey: msg.idempotencyKey,
          reasonCode: 'response_timeout',
          preHandoff: false,
          retryPolicy: 'manual_or_webhook_only',
        });
      }
      return Promise.resolve({
        status: 'provider_accepted',
        provider: 'bird',
        routeIdentity: 'bird:eu1:acct1',
        providerMessageId: 'em_ok_1',
        idempotencyKey: msg.idempotencyKey,
        acceptedAt: now,
        httpStatus: 202,
      });
    },
  };
  const birdAdapter = createEmailChannelAdapter({
    transport: stubTransport,
    defaultFrom: { email: 'alerts@acme.example' },
  });
  const birdGateway = createNotificationGateway({
    contract: TEST_CONTRACT,
    projections: TEST_PROJECTIONS,
    stores,
    providers: [],
    channelAdapters: [birdAdapter],
    clock,
    appOrigin: 'https://app.acme.example',
  });
  const birdProcessor = createNotificationProcessor({
    stores,
    providers: [],
    channelAdapters: [birdAdapter],
    clock,
    authorityVerifier: { verifyBindingAuthority: () => Promise.resolve({ authorized: true }) },
    recipientAuthorityVerifier: {
      verifyRecipientAuthority: () => Promise.resolve({ authorized: true }),
    },
    channelAddressResolver: {
      resolveRecipientChannelAddress: () =>
        Promise.resolve({ address: 'alice@customer.example', verified: true }),
    },
    digestPepper,
  });

  await birdGateway.send({
    kind: 'receipt.emailed',
    idempotencyKey: 'bird-hold-1',
    recipient: { type: 'principal', tenantKey: 'tenant_acme', principalId: 'user_verified' },
    payload: { receiptId: 'R-200' },
  });
  await birdProcessor.deliverDueBatch(10);
  const activeHolds = await stores.providerHolds!.listActiveHolds({
    tenantKey: 'tenant_acme',
    channel: 'email',
    now,
  });
  assertEquals(activeHolds.length, 1);
  assertEquals(activeHolds[0]?.reasonCode, 'wallet_exhausted');

  // Advance past 5m hold and switch to ambiguous -> key rotated past 402 cache, quarantined on ambiguous!
  now = now.add({ minutes: 6 });
  mode = 'ambiguous';
  await birdProcessor.deliverDueBatch(10);
  assertEquals(seenKeys.length, 2);
  assertEquals(seenKeys[0] !== seenKeys[1], true);

  const quarantined = await stores.outbox.listQuarantinedIntents!({
    tenantKey: 'tenant_acme',
    channel: 'email',
    limit: 10,
  });
  assertEquals(quarantined.length, 1);

  // Release with forceFreshAttempt -> delivers successfully on next batch!
  mode = 'ok';
  const rel = await stores.outbox.releaseQuarantinedIntent!({
    tenantKey: 'tenant_acme',
    deliveryId: quarantined[0]!.deliveryId,
    now,
    forceFreshAttempt: true,
  });
  assertEquals(rel.released, true);
  await birdProcessor.deliverDueBatch(10);
  assertEquals(
    (await stores.outbox.listQuarantinedIntents!({ tenantKey: 'tenant_acme', limit: 10 })).length,
    0,
  );
});

Deno.test('Postgres schema v2 upgrade statements & PostgreSQL rate budget (#2912)', async () => {
  assertEquals(NOTIFICATIONS_POSTGRES_SCHEMA_VERSION, 2);
  const upgrade = buildNotificationsPostgresSchemaUpgradeStatements({ from: 1, to: 2 });
  assertEquals(upgrade.some((s) => s.includes('ADD COLUMN IF NOT EXISTS channel')), true);
  assertEquals(upgrade.some((s) => s.includes('ALTER COLUMN binding_id DROP NOT NULL')), true);
  assertEquals(upgrade.some((s) => s.includes('ns_notif_rate_limits')), true);
  assertEquals(upgrade.some((s) => s.includes('ns_notif_suppressions')), true);

  // Unknown future transport outcome maps safely to ambiguous_outcome
  const mapped = mapTransportOutcomeToDeliveryOutcome(
    { status: 'future_unknown', provider: 'x' } as unknown as StructuralTransportOutcome,
  );
  assertEquals(mapped.status, 'ambiguous_outcome');

  // PostgreSQL rate budget enforces maxPerWindow (#2912)
  const counts = new Map<string, number>();
  const budget = createPostgresNotificationRateBudget(
    {
      query: (_sql, params = []) => {
        const k = params.join('|');
        const next = (counts.get(k) ?? 0) + 1;
        counts.set(k, next);
        return Promise.resolve([{ count: next }] as never);
      },
    },
    { maxPerWindow: 2, windowSeconds: 60 },
  );
  const now = Temporal.Instant.from('2026-12-14T12:00:00Z');
  assertEquals(
    await budget.checkAndConsume({ tenantKey: 't', recipientKey: 'r', channel: 'email', now }),
    { allowed: true },
  );
  assertEquals(
    await budget.checkAndConsume({ tenantKey: 't', recipientKey: 'r', channel: 'email', now }),
    { allowed: true },
  );
  const third = await budget.checkAndConsume({
    tenantKey: 't',
    recipientKey: 'r',
    channel: 'email',
    now,
  });
  assertEquals(third.allowed, false);
});
