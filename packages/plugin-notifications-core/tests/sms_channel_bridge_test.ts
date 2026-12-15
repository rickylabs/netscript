import { assertEquals } from '@std/assert';
import { MemoryKvAdapter } from '@netscript/kv';
import { z } from 'zod';
import {
  asSmsSuppressionHook,
  createSmsChannelAdapter,
  type SmsTransportLike,
} from '../src/channels/mod.ts';
import { defineNotificationContract, defineNotificationKind } from '../src/contract/mod.ts';
import { createKvNotificationStores } from '../src/adapters/kv/mod.ts';
import {
  computeCanonicalAddressDigest,
  createNotificationGateway,
  createNotificationProcessor,
  defineNotificationProjections,
} from '../src/server/mod.ts';
import type { SmsTransportPort } from '../../sms/mod.ts';
import type { TenantSmsRouter } from '../../sms/src/application/routing.ts';
import type { SmsSuppressionHook } from '../../sms/src/webhooks/mod.ts';
import { createCapturingSmsTransport } from '../../sms/src/testing/mod.ts';

// Compile-time structural assignability proofs (RFC 0021 §4.5.3):
// @netscript/sms SmsTransportPort & TenantSmsRouter -> SmsTransportLike (zero casts, zero core dep!)
const _verifySmsTransportAssignability = (port: SmsTransportPort): SmsTransportLike => port;
const _verifySmsRouterAssignability = (router: TenantSmsRouter): SmsTransportLike => router;
void _verifySmsTransportAssignability;
void _verifySmsRouterAssignability;

// Compile-time structural assignability proof:
// asSmsSuppressionHook(store) -> SmsSuppressionHook
const _verifySmsSuppressionAssignability = (
  hook: ReturnType<typeof asSmsSuppressionHook>,
): SmsSuppressionHook => hook;
void _verifySmsSuppressionAssignability;

const SMS_CONTRACT = defineNotificationContract({
  version: 1,
  categories: {
    reminders: { label: 'Reminders', defaultChannels: ['sms'] },
  },
  kinds: [
    defineNotificationKind({
      kind: 'booking.reminder',
      category: 'reminders',
      severity: 'info',
      payload: z.object({ bookingId: z.string(), slot: z.string() }),
    }),
  ] as const,
});

const SMS_PROJECTIONS = defineNotificationProjections(SMS_CONTRACT, {
  'booking.reminder': {
    sms: (p) => ({
      text: `Reminder: booking ${String(p.bookingId)} at ${String(p.slot)}.`,
      maxSegments: 1,
    }),
  },
});

Deno.test('RFC 0021 Slice 2 Layer 2: SMS-only kind, delivery, 402 wallet hold, and carrier_stop suppression', async () => {
  const now = Temporal.Instant.from('2026-12-14T12:00:00Z');
  const clock = { now: () => now, monotonicMs: () => now.epochMilliseconds };
  const kv = new MemoryKvAdapter();
  const stores = createKvNotificationStores(kv);
  const digestPepper = 'sms-test-pepper-0123456789abcdef01234567';

  const capturing = createCapturingSmsTransport({
    provider: 'bird',
    routeIdentity: 'bird:eu1:sms-acct',
    defaultFrom: 'AcmeBook',
    clock,
  });
  const smsAdapter = createSmsChannelAdapter({
    transport: capturing,
    defaultSenderId: 'AcmeBook',
  });

  const gateway = createNotificationGateway({
    contract: SMS_CONTRACT,
    projections: SMS_PROJECTIONS,
    stores,
    providers: [],
    channelAdapters: [smsAdapter],
    clock,
    appOrigin: 'https://app.acme.example',
  });

  const processor = createNotificationProcessor({
    stores,
    providers: [],
    channelAdapters: [smsAdapter],
    authorityVerifier: {
      verifyBindingAuthority: () => Promise.resolve({ authorized: true }),
    },
    recipientAuthorityVerifier: {
      verifyRecipientAuthority: () => Promise.resolve({ authorized: true }),
    },
    channelAddressResolver: {
      resolveRecipientChannelAddress: ({ channel }) => {
        if (channel !== 'sms') return Promise.resolve(undefined);
        return Promise.resolve({
          address: '+41791234567',
          verified: true,
          ownershipVersion: 'v1',
        });
      },
    },
    digestPepper,
    clock,
  });

  // 1. SMS-only notification commits with inboxItemId: undefined and delivers cleanly
  const sent = await gateway.send({
    recipient: { type: 'principal', tenantKey: 'tenant_acme', principalId: 'cust_1' },
    kind: 'booking.reminder',
    payload: { bookingId: 'BK-42', slot: '14:00' },
    idempotencyKey: 'sms-send-1',
  });
  assertEquals(sent.inboxItemId, undefined);
  assertEquals(sent.queuedByChannel?.sms, 1);

  await processor.deliverDueBatch(10);
  assertEquals(capturing.captured.length, 1);
  assertEquals(capturing.captured[0]!.to, '+41791234567');
  assertEquals(capturing.captured[0]!.from, 'AcmeBook');
  assertEquals(capturing.captured[0]!.text, 'Reminder: booking BK-42 at 14:00.');

  // 2. 402 WalletInsufficientBalance activates distributed tenant_provider hold without burning retry budget
  capturing.queueNextOutcome({
    status: 'transient_error',
    provider: 'bird',
    routeIdentity: 'bird:eu1:sms-acct',
    reasonCode: 'wallet_exhausted',
    preHandoff: true,
    rejectedBy: 'provider',
    retryable: true,
    holdScope: 'tenant_provider',
    httpStatus: 402,
  });
  await gateway.send({
    recipient: { type: 'principal', tenantKey: 'tenant_acme', principalId: 'cust_1' },
    kind: 'booking.reminder',
    payload: { bookingId: 'BK-43', slot: '15:00' },
    idempotencyKey: 'sms-send-2',
  });
  await processor.deliverDueBatch(10);
  const activeHold = await stores.providerHolds?.checkHold({
    channel: 'sms',
    provider: 'bird',
    tenantKey: 'tenant_acme',
    routeIdentity: 'bird:eu1:sms-acct',
    now,
  });
  assertEquals(activeHold?.reasonCode, 'wallet_exhausted');

  // 3. Carrier STOP suppression recorded via asSmsSuppressionHook blocks subsequent sends pre-handoff
  await stores.providerHolds?.releaseHold({
    channel: 'sms',
    provider: 'bird',
    tenantKey: 'tenant_acme',
    routeIdentity: 'bird:eu1:sms-acct',
  });
  const hook = asSmsSuppressionHook(stores.suppressions!);
  const phoneDigest = await computeCanonicalAddressDigest('sms', '+41791234567', digestPepper);
  await hook.recordSuppression({
    tenantKey: 'tenant_acme',
    recipientDigest: phoneDigest,
    reason: 'carrier_stop',
    scope: { level: 'channel', channel: 'sms' },
    sourceProvider: 'bird',
    sourceEventId: 'stop-evt-1',
    createdAt: now,
  });
  assertEquals(
    await hook.isSuppressed({ tenantKey: 'tenant_acme', recipientDigest: phoneDigest }),
    true,
  );

  const countBefore = capturing.captured.length;
  await gateway.send({
    recipient: { type: 'principal', tenantKey: 'tenant_acme', principalId: 'cust_1' },
    kind: 'booking.reminder',
    payload: { bookingId: 'BK-44', slot: '16:00' },
    idempotencyKey: 'sms-send-3',
  });
  await processor.deliverDueBatch(10);
  assertEquals(capturing.captured.length, countBefore);
});
