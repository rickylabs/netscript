import { assert, assertEquals, assertRejects } from '@std/assert';
import { MemoryKvAdapter } from '@netscript/kv';
import { z } from 'zod';
import { createKvNotificationStores } from '../src/adapters/kv/mod.ts';
import {
  defineNotificationContract,
  defineNotificationKind,
  NotificationContractError,
} from '../src/contract/mod.ts';
import { notificationsContractV1 } from '../src/contracts/v1/mod.ts';
import { DEFAULT_TENANT_KEY } from '../src/domain/target/mod.ts';
import { sha256Hex, type TargetAuthorityVerifierPort } from '../src/ports/security/mod.ts';
import { createNotificationsClient } from '../src/sdk/mod.ts';
import {
  createKvCircuitBreaker,
  createNotificationGateway,
  createNotificationProcessor,
  defineNotificationActionHandlers,
  defineNotificationProjections,
  type InboxEventPublisherPort,
  NotificationIdempotencyConflictError,
} from '../src/server/mod.ts';
import {
  createDeterministicNotificationClock,
  createFakePushProvider,
} from '../src/testing/mod.ts';

function createTestContract() {
  const bookingConfirmed = defineNotificationKind({
    kind: 'booking.confirmed',
    category: 'bookings',
    severity: 'success',
    payload: z.object({
      bookingId: z.string(),
      customer: z.string(),
    }),
    actions: {
      acknowledge: {
        label: 'Acknowledge',
        style: 'primary',
      },
    },
  });

  const contract = defineNotificationContract({
    version: 1,
    categories: {
      bookings: {
        label: 'Bookings',
        defaultChannels: ['in_app', 'push'],
      },
    },
    kinds: [bookingConfirmed],
  });

  const projections = defineNotificationProjections(contract, {
    'booking.confirmed': {
      inApp: (p) => ({
        title: `Booking ${p.bookingId}`,
        body: `Confirmed for ${p.customer}`,
        href: `/bookings/${p.bookingId}`,
      }),
      push: (p) => ({
        mode: 'declarative',
        title: `Booking ${p.bookingId}`,
        navigate: `/bookings/${p.bookingId}`,
      }),
    },
  });

  const actionHandlers = defineNotificationActionHandlers(contract, {
    'booking.confirmed': {
      acknowledge: ({ payload }) => Promise.resolve({ summary: `ack:${payload.bookingId}` }),
    },
  });

  return { contract, projections, actionHandlers };
}

Deno.test('Gateway + Processor: end-to-end in-app + push delivery, idempotency, and action invocation', async () => {
  const clock = createDeterministicNotificationClock('2026-06-15T10:00:00Z');
  const kv = new MemoryKvAdapter();
  const stores = createKvNotificationStores(kv);
  const mockPush = createFakePushProvider('webpush', clock);
  const { contract, projections, actionHandlers } = createTestContract();
  const publishedEvents: string[] = [];

  const eventPublisher: InboxEventPublisherPort = {
    publish: (ev) => {
      publishedEvents.push(ev.type);
      return Promise.resolve();
    },
  };

  const gateway = createNotificationGateway({
    contract,
    projections,
    actionHandlers,
    stores,
    providers: [mockPush.provider],
    clock,
    eventPublisher,
    appOrigin: 'https://app.example.test',
  });

  // Register a push device for user-1
  const validated = await mockPush.provider.validateUnknownAddress({ token: 'sub-token-1' });
  assert(validated.valid);
  const reg = await stores.targets.registerEndpointAndBinding({
    tenantKey: DEFAULT_TENANT_KEY,
    provider: 'webpush',
    addressDigest: validated.addressDigest,
    credentialVersion: validated.credentialVersion,
    address: validated.address,
    owner: { type: 'principal', principalId: 'user-1' },
    deviceId: 'dev-1',
    maxBindingsPerOwner: 20,
    now: clock.now(),
  });
  assertEquals(reg.ok, true);

  // Send notification
  const receipt = await gateway.send({
    kind: 'booking.confirmed',
    idempotencyKey: 'send-1',
    recipient: { type: 'principal', principalId: 'user-1' },
    payload: { bookingId: 'B-42', customer: 'Ada' },
  });
  assertEquals(receipt.status, 'committed');
  assertEquals(receipt.queuedPushCount, 1);
  assert(receipt.inboxItemId !== undefined);
  assertEquals(publishedEvents, ['notification.created']);

  // Replay with identical payload returns duplicate_replay
  const replay = await gateway.send({
    kind: 'booking.confirmed',
    idempotencyKey: 'send-1',
    recipient: { type: 'principal', principalId: 'user-1' },
    payload: { bookingId: 'B-42', customer: 'Ada' },
  });
  assertEquals(replay.status, 'duplicate_replay');
  assertEquals(replay.notificationId, receipt.notificationId);

  // Conflict with different payload throws NotificationIdempotencyConflictError
  await assertRejects(
    () =>
      gateway.send({
        kind: 'booking.confirmed',
        idempotencyKey: 'send-1',
        recipient: { type: 'principal', principalId: 'user-1' },
        payload: { bookingId: 'B-99', customer: 'Grace' },
      }),
    NotificationIdempotencyConflictError,
  );

  // Actor self-exclusion suppresses send
  const excluded = await gateway.send({
    kind: 'booking.confirmed',
    idempotencyKey: 'send-self',
    recipient: { type: 'principal', principalId: 'user-1', excludeActorId: 'user-1' },
    payload: { bookingId: 'B-43', customer: 'Self' },
  });
  assertEquals(excluded.status, 'suppressed');
  assertEquals(excluded.suppressedReason, 'actor_excluded');

  // Capability recipient rejects in_app channel
  await assertRejects(
    () =>
      gateway.send({
        kind: 'booking.confirmed',
        idempotencyKey: 'send-cap-bad',
        recipient: { type: 'capability', capabilityScope: 'booking', grantId: 'g-1' },
        channels: ['in_app'],
        payload: { bookingId: 'B-44', customer: 'Guest' },
      }),
    NotificationContractError,
    'push delivery only',
  );

  // Run processor to deliver queued push intent
  const verifier: TargetAuthorityVerifierPort = {
    verifyBindingAuthority: () => Promise.resolve({ authorized: true }),
  };
  const processor = createNotificationProcessor({
    stores,
    providers: [mockPush.provider],
    clock,
    authorityVerifier: verifier,
    eventPublisher,
  });

  const batch = await processor.deliverDueBatch(10);
  assertEquals(batch.processed, 1);
  assertEquals(batch.reapedAmbiguous, 0);
  assertEquals(mockPush.requests.length, 1);
  assertEquals(mockPush.requests[0].payload.mode, 'declarative');

  // Verify ledger recorded attempt without raw address tokens
  const ledger = await stores.ledger.listAttempts({ tenantKey: DEFAULT_TENANT_KEY, limit: 10 });
  assertEquals(ledger.entries.length, 1);
  assertEquals(ledger.entries[0].outcomeStatus, 'accepted');
  assert(!JSON.stringify(ledger.entries[0]).includes('sub-token-1'));

  // Invoke interactive action on inbox item
  const actRes = await gateway.invokeAction({
    principalId: 'user-1',
    notificationId: receipt.notificationId,
    actionId: 'acknowledge',
    actionIdempotencyKey: 'act-key-1',
  });
  assertEquals(actRes.ok, true);
  if (actRes.ok) {
    assertEquals(actRes.replayed, false);
    assertEquals(actRes.summary, 'ack:B-42');
  }
});

Deno.test('Processor: abandoned sending intents are reaped to ambiguous with zero auto-resends', async () => {
  const clock = createDeterministicNotificationClock('2026-06-15T10:00:00Z');
  const stores = createKvNotificationStores(new MemoryKvAdapter());
  const mockPush = createFakePushProvider('webpush', clock);
  const { contract, projections } = createTestContract();

  const gateway = createNotificationGateway({
    contract,
    projections,
    stores,
    providers: [mockPush.provider],
    clock,
    appOrigin: 'https://app.example.test',
  });

  await stores.targets.registerEndpointAndBinding({
    tenantKey: DEFAULT_TENANT_KEY,
    provider: 'webpush',
    addressDigest: 'crash-dig-1',
    credentialVersion: 'v1',
    address: { token: 'sub-crash-1' },
    owner: { type: 'principal', principalId: 'user-c' },
    deviceId: 'dev-c',
    maxBindingsPerOwner: 20,
    now: clock.now(),
  });
  await gateway.send({
    kind: 'booking.confirmed',
    idempotencyKey: 'send-crash',
    recipient: { type: 'principal', principalId: 'user-c' },
    payload: { bookingId: 'B-C', customer: 'Crash' },
  });

  // Simulate worker crash right after durable markIntentSending barrier
  const claimed = await stores.outbox.claimDueIntents(clock.now(), 10, 30_000);
  assertEquals(claimed.length, 1);
  const marked = await stores.outbox.markIntentSending(
    claimed[0].deliveryId,
    claimed[0].leaseToken!,
    claimed[0].attemptVersion,
    clock.now(),
  );
  assertEquals(marked.ok, true);

  // Advance past lease expiry; processor reaps to ambiguous & MUST NOT call provider
  clock.advance({ seconds: 45 });
  const processor = createNotificationProcessor({
    stores,
    providers: [mockPush.provider],
    clock,
    authorityVerifier: { verifyBindingAuthority: () => Promise.resolve({ authorized: true }) },
  });

  const res = await processor.deliverDueBatch(10);
  assertEquals(res.reapedAmbiguous, 1);
  assertEquals(res.processed, 0);
  assertEquals(mockPush.requests.length, 0);
});

Deno.test('Processor: fail-closed live authority verifier revokes unauthorized bindings before send', async () => {
  const clock = createDeterministicNotificationClock('2026-06-15T10:00:00Z');
  const stores = createKvNotificationStores(new MemoryKvAdapter());
  const mockPush = createFakePushProvider('webpush', clock);
  const { contract, projections } = createTestContract();

  const gateway = createNotificationGateway({
    contract,
    projections,
    stores,
    providers: [mockPush.provider],
    clock,
    appOrigin: 'https://app.example.test',
  });

  await stores.targets.registerEndpointAndBinding({
    tenantKey: DEFAULT_TENANT_KEY,
    provider: 'webpush',
    addressDigest: 'rev-dig-1',
    credentialVersion: 'v1',
    address: { token: 'sub-revoked-1' },
    owner: { type: 'principal', principalId: 'user-rev' },
    deviceId: 'dev-rev',
    maxBindingsPerOwner: 20,
    now: clock.now(),
  });
  await gateway.send({
    kind: 'booking.confirmed',
    idempotencyKey: 'send-rev',
    recipient: { type: 'principal', principalId: 'user-rev' },
    payload: { bookingId: 'B-R', customer: 'Rev' },
  });

  const processor = createNotificationProcessor({
    stores,
    providers: [mockPush.provider],
    clock,
    authorityVerifier: {
      verifyBindingAuthority: () =>
        Promise.resolve({ authorized: false, reason: 'session_revoked' }),
    },
  });

  await processor.deliverDueBatch(10);
  assertEquals(mockPush.requests.length, 0, 'Must never dispatch push for revoked authority');

  const active = await stores.targets.listActiveBindingsForOwner(DEFAULT_TENANT_KEY, {
    type: 'principal',
    principalId: 'user-rev',
  });
  assertEquals(active.length, 0, 'Unauthorized binding must be revoked');
});

Deno.test('Processor: unregistered provider outcome retires endpoint & active bindings', async () => {
  const clock = createDeterministicNotificationClock('2026-06-15T10:00:00Z');
  const stores = createKvNotificationStores(new MemoryKvAdapter());
  const mockPush = createFakePushProvider('webpush', clock);
  const { contract, projections } = createTestContract();

  const gateway = createNotificationGateway({
    contract,
    projections,
    stores,
    providers: [mockPush.provider],
    clock,
    appOrigin: 'https://app.example.test',
  });

  await stores.targets.registerEndpointAndBinding({
    tenantKey: DEFAULT_TENANT_KEY,
    provider: 'webpush',
    addressDigest: 'dead-dig-1',
    credentialVersion: 'v1',
    address: { token: 'sub-dead-1' },
    owner: { type: 'principal', principalId: 'user-dead' },
    deviceId: 'dev-dead',
    maxBindingsPerOwner: 20,
    now: clock.now(),
  });
  await gateway.send({
    kind: 'booking.confirmed',
    idempotencyKey: 'send-dead',
    recipient: { type: 'principal', principalId: 'user-dead' },
    payload: { bookingId: 'B-D', customer: 'Dead' },
  });

  mockPush.setNextOutcome({
    status: 'unregistered',
    provider: 'webpush',
    httpStatus: 410,
    reasonCode: 'gone',
    relayOrigin: 'https://push.test.invalid',
    endpointGeneration: 1,
  });

  const processor = createNotificationProcessor({
    stores,
    providers: [mockPush.provider],
    clock,
    authorityVerifier: { verifyBindingAuthority: () => Promise.resolve({ authorized: true }) },
  });

  await processor.deliverDueBatch(10);
  const active = await stores.targets.listActiveBindingsForOwner(DEFAULT_TENANT_KEY, {
    type: 'principal',
    principalId: 'user-dead',
  });
  assertEquals(active.length, 0, '410 Gone must retire endpoint and bindings');
});

Deno.test('Circuit Breaker: small-tenant threshold scaling, half-open probe lease & recovery', async () => {
  const clock = createDeterministicNotificationClock('2026-06-15T10:00:00Z');
  const kv = new MemoryKvAdapter();
  const breaker = createKvCircuitBreaker(kv, {
    failureThreshold: 3,
    cooldownMs: 60_000,
    halfOpenLeaseMs: 15_000,
  });

  const scope = {
    provider: 'webpush',
    credentialId: 'v1',
    relayOrigin: 'https://fcm.googleapis.com',
  };

  // Multi-endpoint tenant (10 endpoints) requires 3 credential failures to trip
  await breaker.recordCredentialFailure(scope, 10, clock.now());
  await breaker.recordCredentialFailure(scope, 10, clock.advance({ seconds: 1 }));
  assertEquals((await breaker.checkAdmission(scope, clock.now())).allowed, true);

  // 3rd failure opens breaker
  const opened = await breaker.recordCredentialFailure(scope, 10, clock.advance({ seconds: 1 }));
  assertEquals(opened.state, 'open');
  assertEquals((await breaker.checkAdmission(scope, clock.now())).allowed, false);

  // Advance past cooldown -> single half-open probe granted, second concurrent probe denied
  clock.advance({ seconds: 65 });
  const probe1 = await breaker.checkAdmission(scope, clock.now());
  assertEquals(probe1.allowed, true);
  if (probe1.allowed) {
    assert(probe1.halfOpenLeaseToken !== undefined);
    const probe2 = await breaker.checkAdmission(scope, clock.now());
    assertEquals(probe2.allowed, false);

    // Probe succeeds -> closes breaker and reports transitionedFromOpen
    const closed = await breaker.recordSuccess(scope, clock.now(), probe1.halfOpenLeaseToken);
    assertEquals(closed.transitionedFromOpen, true);
    assertEquals((await breaker.checkAdmission(scope, clock.now())).allowed, true);
  }
});

Deno.test('Gateway + Processor: topic fanout expands subscribers & respects erasure fence', async () => {
  const clock = createDeterministicNotificationClock('2026-06-15T10:00:00Z');
  const stores = createKvNotificationStores(new MemoryKvAdapter());
  const mockPush = createFakePushProvider('webpush', clock);
  const { contract, projections } = createTestContract();

  const gateway = createNotificationGateway({
    contract,
    projections,
    stores,
    providers: [mockPush.provider],
    clock,
    appOrigin: 'https://app.example.test',
  });

  const rk2 = await sha256Hex(`${DEFAULT_TENANT_KEY}:principal:sub-2`);
  await stores.topics.subscribe(
    DEFAULT_TENANT_KEY,
    'shop.alerts',
    { type: 'principal', principalId: 'sub-1' },
    clock.now(),
  );
  await stores.topics.subscribe(
    DEFAULT_TENANT_KEY,
    'shop.alerts',
    { type: 'principal', principalId: 'sub-2' },
    clock.now(),
  );

  const topicReceipt = await gateway.send({
    kind: 'booking.confirmed',
    idempotencyKey: 'topic-send-1',
    recipient: { type: 'topic', topicKey: 'shop.alerts' },
    payload: { bookingId: 'B-T1', customer: 'Team' },
  });
  assert(topicReceipt.fanoutTaskId !== undefined);

  // Erase sub-2 BEFORE fanout expands
  await stores.outbox.recordErasureFence(DEFAULT_TENANT_KEY, rk2, clock.advance({ seconds: 5 }));
  await stores.topics.eraseSubscriber(DEFAULT_TENANT_KEY, {
    type: 'principal',
    principalId: 'sub-2',
  });

  // Late fanout send whose originatedAt <= erasedAt must be suppressed by erasure fence
  const suppressedByFence = await gateway.send({
    kind: 'booking.confirmed',
    idempotencyKey: 'late-fanout-sub-2',
    recipient: { type: 'principal', principalId: 'sub-2' },
    payload: { bookingId: 'B-T1', customer: 'Team' },
    originatedAt: Temporal.Instant.from('2026-06-15T10:00:00Z'),
  });
  assertEquals(suppressedByFence.status, 'suppressed');
  assertEquals(suppressedByFence.suppressedReason, 'erasure_fenced');

  const deliveredSubs: string[] = [];
  const processor = createNotificationProcessor({
    stores,
    providers: [mockPush.provider],
    clock,
    authorityVerifier: { verifyBindingAuthority: () => Promise.resolve({ authorized: true }) },
    onFanoutSubscriber: async (entry) => {
      const parsed = JSON.parse(entry.payloadJson) as {
        kind: 'booking.confirmed';
        payload: { bookingId: string; customer: string };
      };
      await gateway.send({
        kind: parsed.kind,
        idempotencyKey: entry.idempotencyKey,
        recipient: { type: 'principal', principalId: entry.principalId },
        payload: parsed.payload,
        originatedAt: entry.originatedAt,
      });
      deliveredSubs.push(entry.principalId);
    },
  });

  const exp = await processor.expandFanoutBatch(10);
  assertEquals(exp.expandedSubscribers, 1);
  assertEquals(deliveredSubs, ['sub-1']);
});

Deno.test('Closed oRPC contract v1 & browser SDK client: verify route surface and stream control offset', () => {
  assert('describe' in notificationsContractV1);
  assert('listInbox' in notificationsContractV1);
  assert('getInboxCounts' in notificationsContractV1);
  assert('markSeen' in notificationsContractV1);
  assert('markRead' in notificationsContractV1);
  assert('markUnread' in notificationsContractV1);
  assert('markAllRead' in notificationsContractV1);
  assert('archive' in notificationsContractV1);
  assert('unarchive' in notificationsContractV1);
  assert('snooze' in notificationsContractV1);
  assert('unsnooze' in notificationsContractV1);
  assert('invokeAction' in notificationsContractV1);
  assert('getPreferences' in notificationsContractV1);
  assert('updatePreferences' in notificationsContractV1);
  assert('listTargets' in notificationsContractV1);
  assert('registerTarget' in notificationsContractV1);
  assert('revokeTarget' in notificationsContractV1);
  assert('capabilityTargetStatus' in notificationsContractV1);
  assert('capabilityTargetRegister' in notificationsContractV1);
  assert('capabilityTargetRevoke' in notificationsContractV1);
  assert('operatorListLedger' in notificationsContractV1);
  assert('operatorSimulateWindow' in notificationsContractV1);
  assert('operatorSendTest' in notificationsContractV1);
  assert('dispatch' in notificationsContractV1);
  assert('upsertTopic' in notificationsContractV1);
  assert('subscribeTopic' in notificationsContractV1);
  assert('unsubscribeTopic' in notificationsContractV1);

  const client = createNotificationsClient({
    baseUrl: 'https://app.example.test',
    fetch: () => Promise.resolve(new Response(JSON.stringify({ unreadCount: 3 }), { status: 200 })),
  });
  assert(typeof client.request === 'function');
  assert(typeof client.openStream === 'function');
});

Deno.test('Processor regression (B5/B8/session-refresh/recipient-idempotency): start() delivers pushes, weekend quiet hours stay open', async () => {
  // Saturday 2026-06-20 12:00 UTC (14:00 Zurich)
  const clock = createDeterministicNotificationClock('2026-06-20T12:00:00Z');
  const stores = createKvNotificationStores(new MemoryKvAdapter());
  const mockPush = createFakePushProvider('webpush', clock);
  const { contract, projections } = createTestContract();

  const gateway = createNotificationGateway({
    contract,
    projections,
    stores,
    providers: [mockPush.provider],
    clock,
    appOrigin: 'https://app.example.test',
  });

  // B8: User sets weekday-only quiet hours [1..5] 22:00-07:00 -> Saturday MUST be open!
  const rk = await sha256Hex(`${DEFAULT_TENANT_KEY}:principal:user-wknd`);
  await stores.preferences.updatePreferences(
    { tenantKey: DEFAULT_TENANT_KEY, principalId: 'user-wknd', recipientKey: rk },
    {
      quietHours: {
        enabled: true,
        timeZone: 'Europe/Zurich',
        startTime: '22:00',
        endTime: '07:00',
        daysOfWeek: [1, 2, 3, 4, 5],
      },
    },
    0,
    clock.now(),
  );

  const reg = await stores.targets.registerEndpointAndBinding({
    tenantKey: DEFAULT_TENANT_KEY,
    provider: 'webpush',
    addressDigest: 'wknd-dig',
    credentialVersion: 'v1',
    address: { token: 'sub-wknd' },
    owner: { type: 'principal', principalId: 'user-wknd' },
    deviceId: 'dev-wknd',
    maxBindingsPerOwner: 20,
    now: clock.now(),
  });
  assert(reg.ok);

  // Recipient-scoped idempotency: two different recipients reusing "order-123" must NOT conflict
  const rA = await gateway.send({
    kind: 'booking.confirmed',
    idempotencyKey: 'order-123',
    recipient: { type: 'principal', principalId: 'user-wknd' },
    payload: { bookingId: 'B-1', customer: 'Weekend' },
  });
  assertEquals(rA.status, 'committed');
  const rB = await gateway.send({
    kind: 'booking.confirmed',
    idempotencyKey: 'order-123',
    recipient: { type: 'principal', principalId: 'user-other' },
    payload: { bookingId: 'B-2', customer: 'Other' },
  });
  assertEquals(rB.status, 'committed');

  // Session refresh bumps binding version; queued push must STILL deliver (not be suppressed!)
  await stores.targets.refreshSessionBinding(
    DEFAULT_TENANT_KEY,
    reg.binding.id,
    clock.now().add({ hours: 2 }),
    clock.now(),
  );

  // B5: processor.start() without clock.sleep MUST actually run deliverDueBatch!
  const processor = createNotificationProcessor({
    stores,
    providers: [mockPush.provider],
    clock,
    authorityVerifier: { verifyBindingAuthority: () => Promise.resolve({ authorized: true }) },
  });
  processor.start(25);
  try {
    // Give the started background loop a short moment to deliver
    for (let i = 0; i < 20 && mockPush.requests.length === 0; i++) {
      await new Promise((r) => setTimeout(r, 15));
    }
    assertEquals(
      mockPush.requests.length,
      1,
      'Started processor loop must deliver push on Saturday despite weekday quiet hours & session refresh',
    );
  } finally {
    await processor.stop(1_000);
  }
});

Deno.test('Stage 5 regressions (M2, H1 SDK offset): authority_unavailable defers with backoff & recovers; SDK defaults stream offset to now', async () => {
  const clock = createDeterministicNotificationClock('2026-06-20T12:00:00Z');
  const stores = createKvNotificationStores(new MemoryKvAdapter());
  const mockPush = createFakePushProvider('webpush', clock);
  const { contract, projections } = createTestContract();

  const gateway = createNotificationGateway({
    contract,
    projections,
    stores,
    providers: [mockPush.provider],
    clock,
    appOrigin: 'https://app.example.test',
  });

  const reg = await stores.targets.registerEndpointAndBinding({
    tenantKey: DEFAULT_TENANT_KEY,
    provider: 'webpush',
    addressDigest: 'm2-dig',
    credentialVersion: 'v1',
    address: { token: 'sub-m2' },
    owner: { type: 'principal', principalId: 'user-m2' },
    deviceId: 'dev-m2',
    maxBindingsPerOwner: 20,
    now: clock.now(),
  });
  assert(reg.ok);

  const sent = await gateway.send({
    kind: 'booking.confirmed',
    idempotencyKey: 'm2-key-1',
    recipient: { type: 'principal', principalId: 'user-m2' },
    payload: { bookingId: 'B-M2', customer: 'Alice' },
  });
  assertEquals(sent.status, 'committed');

  let authorityHealthy = false;
  const processor = createNotificationProcessor({
    stores,
    providers: [mockPush.provider],
    clock,
    authorityVerifier: {
      verifyBindingAuthority: () => {
        if (!authorityHealthy) {
          return Promise.reject(new Error('auth service transient 503'));
        }
        return Promise.resolve({ authorized: true });
      },
    },
  });

  // First pass during outage: MUST NOT send, MUST NOT revoke, MUST defer with authority_unavailable
  await processor.deliverDueBatch(10);
  assertEquals(mockPush.requests.length, 0);
  const ledgerAfterOutage = await stores.ledger.listAttempts({
    tenantKey: DEFAULT_TENANT_KEY,
    notificationId: sent.notificationId,
    limit: 10,
  });
  assertEquals(ledgerAfterOutage.entries.length, 1);
  assertEquals(ledgerAfterOutage.entries[0].outcomeStatus, 'transient_error');
  assertEquals(ledgerAfterOutage.entries[0].reasonCode, 'authority_unavailable');

  // Binding remains active; advance past backoff and restore authority -> push delivers cleanly!
  const bindingAfterOutage = await stores.targets.getBindingById(
    DEFAULT_TENANT_KEY,
    reg.binding.id,
  );
  assertEquals(bindingAfterOutage?.status, 'active');
  authorityHealthy = true;
  clock.advance({ seconds: 10 });
  await processor.deliverDueBatch(10);
  assertEquals(mockPush.requests.length, 1, 'Deferred push must deliver once authority recovers');

  // H1 SDK half: initial openStream without saved offset must pass ?offset=now
  const seenUrls: string[] = [];
  const client = createNotificationsClient({
    baseUrl: 'https://app.example.test/api/v1/notifications',
    streamUrl: 'https://app.example.test/api/v1/notifications/inbox/stream',
    fetch: (input) => {
      seenUrls.push(
        typeof input === 'string' ? input : input instanceof URL ? input.href : input.url,
      );
      return Promise.resolve(new Response('', { status: 401 }));
    },
  });
  await client.openStream(
    {
      onControlOffset: () => {},
      onData: () => {},
      onUnauthorized: () => {},
      onResyncRequired: () => {},
    },
    new AbortController().signal,
  );
  assertEquals(seenUrls.length, 1);
  assertEquals(new URL(seenUrls[0]).searchParams.get('offset'), 'now');
});

Deno.test('G5 + G2: capability recipient honors preferredBindingId and processor routes by (provider, credentialVersion)', async () => {
  const clock = createDeterministicNotificationClock('2026-06-15T10:00:00Z');
  const stores = createKvNotificationStores(new MemoryKvAdapter());
  const mockV1 = createFakePushProvider('webpush', clock);
  const mockV2 = createFakePushProvider('webpush', clock);
  const providerV1 = { ...mockV1.provider, credentialVersion: 'v1' };
  const providerV2 = { ...mockV2.provider, credentialVersion: 'v2' };
  const { contract, projections } = createTestContract();

  // Enroll two devices under the same booking-scoped capability grant, pinned to v1 and v2
  const regPhone = await stores.targets.registerEndpointAndBinding({
    tenantKey: DEFAULT_TENANT_KEY,
    provider: 'webpush',
    addressDigest: 'digest-cap-phone',
    credentialVersion: 'v1',
    address: { token: 'cap-phone' },
    owner: { type: 'capability', capabilityScope: 'booking', grantId: 'bk_42' },
    deviceId: 'dev_phone',
    maxBindingsPerOwner: 5,
    now: clock.now(),
  });
  const regTablet = await stores.targets.registerEndpointAndBinding({
    tenantKey: DEFAULT_TENANT_KEY,
    provider: 'webpush',
    addressDigest: 'digest-cap-tablet',
    credentialVersion: 'v2',
    address: { token: 'cap-tablet' },
    owner: { type: 'capability', capabilityScope: 'booking', grantId: 'bk_42' },
    deviceId: 'dev_tablet',
    maxBindingsPerOwner: 5,
    now: clock.now(),
  });
  assertEquals(regPhone.ok, true);
  assertEquals(regTablet.ok, true);
  if (!regPhone.ok || !regTablet.ok) throw new Error('expected ok');

  const gateway = createNotificationGateway({
    contract,
    projections,
    stores,
    providers: [providerV1, providerV2],
    clock,
    appOrigin: 'https://app.example.test',
  });

  // Target ONLY the v1 phone binding via preferredBindingId on a capability recipient
  const receipt = await gateway.send({
    kind: 'booking.confirmed',
    idempotencyKey: 'cap-pref-1',
    channels: ['push'],
    recipient: {
      type: 'capability',
      capabilityScope: 'booking',
      grantId: 'bk_42',
      preferredBindingId: regPhone.binding.id,
    },
    payload: { bookingId: 'bk_42', customer: 'Alice' },
  });
  assertEquals(receipt.status, 'committed');
  assertEquals(receipt.queuedPushCount, 1);

  const processor = createNotificationProcessor({
    stores,
    providers: [providerV1, providerV2],
    clock,
    authorityVerifier: {
      verifyBindingAuthority: () => Promise.resolve({ authorized: true }),
    },
  });

  await processor.deliverDueBatch(10);
  assertEquals(mockV1.requests.length, 1);
  assertEquals(mockV2.requests.length, 0);
  assertEquals(mockV1.requests[0].credentialVersion, 'v1');
});

Deno.test('#2903: Gateway reports skippedPushBindings, warns once per missing provider, and honors enabledProviders without credentials', async () => {
  const clock = createDeterministicNotificationClock('2026-06-15T10:00:00Z');
  const stores = createKvNotificationStores(new MemoryKvAdapter());
  const { contract, projections } = createTestContract();
  const warnings: {
    readonly message: string;
    readonly meta?: Readonly<Record<string, unknown>>;
  }[] = [];

  await stores.targets.registerEndpointAndBinding({
    tenantKey: DEFAULT_TENANT_KEY,
    provider: 'webpush',
    addressDigest: 'worker-skip-1',
    credentialVersion: 'v1',
    address: { endpoint: 'https://fcm.googleapis.com/fcm/send/skip-1' },
    owner: { type: 'principal', principalId: 'user-skip' },
    deviceId: 'dev-skip',
    maxBindingsPerOwner: 20,
    now: clock.now(),
  });

  // Worker gateway without providers or enabledProviders -> skips cleanly, surfaces summary, warns once
  const noProviderGateway = createNotificationGateway({
    contract,
    projections,
    stores,
    providers: [],
    clock,
    appOrigin: 'https://app.example.test',
    logger: {
      warn: (message, meta) => warnings.push({ message, meta }),
    },
  });

  const r1 = await noProviderGateway.send({
    kind: 'booking.confirmed',
    idempotencyKey: 'skip-1',
    recipient: { type: 'principal', principalId: 'user-skip' },
    payload: { bookingId: 'B-1', customer: 'Alice' },
  });
  assertEquals(r1.status, 'committed');
  assertEquals(r1.queuedPushCount, 0);
  assertEquals(r1.skippedPushBindings, { count: 1, providers: ['webpush'] });
  assertEquals(warnings.length, 1);

  const r2 = await noProviderGateway.send({
    kind: 'booking.confirmed',
    idempotencyKey: 'skip-2',
    recipient: { type: 'principal', principalId: 'user-skip' },
    payload: { bookingId: 'B-2', customer: 'Alice' },
  });
  assertEquals(r2.skippedPushBindings, { count: 1, providers: ['webpush'] });
  assertEquals(warnings.length, 1, 'Missing-provider warning must fire once per provider');

  // Push-only send with unconfigured provider reports push_provider_not_enabled + skippedPushBindings
  const pushOnly = await noProviderGateway.send({
    kind: 'booking.confirmed',
    idempotencyKey: 'skip-push-only',
    channels: ['push'],
    recipient: { type: 'principal', principalId: 'user-skip' },
    payload: { bookingId: 'B-3', customer: 'Alice' },
  });
  assertEquals(pushOnly.status, 'suppressed');
  assertEquals(pushOnly.suppressedReason, 'push_provider_not_enabled');
  assertEquals(pushOnly.skippedPushBindings, { count: 1, providers: ['webpush'] });

  // Worker gateway with enabledProviders: ['webpush'] (no VAPID creds!) enqueues push intents cleanly
  const workerGateway = createNotificationGateway({
    contract,
    projections,
    stores,
    providers: [],
    enabledProviders: ['webpush'],
    clock,
    appOrigin: 'https://app.example.test',
  });
  const r3 = await workerGateway.send({
    kind: 'booking.confirmed',
    idempotencyKey: 'enabled-1',
    recipient: { type: 'principal', principalId: 'user-skip' },
    payload: { bookingId: 'B-4', customer: 'Alice' },
  });
  assertEquals(r3.status, 'committed');
  assertEquals(r3.queuedPushCount, 1);
  assertEquals(r3.skippedPushBindings, undefined);
});

Deno.test('#2905: Gateway republishes notification.created on idempotent replay after a failed initial publish', async () => {
  const clock = createDeterministicNotificationClock('2026-06-15T10:00:00Z');
  const stores = createKvNotificationStores(new MemoryKvAdapter());
  const { contract, projections } = createTestContract();
  let shouldFail = true;
  const publishedIds: string[] = [];

  const gateway = createNotificationGateway({
    contract,
    projections,
    stores,
    providers: [],
    clock,
    appOrigin: 'https://app.example.test',
    eventPublisher: {
      publish: (event) => {
        if (shouldFail) {
          shouldFail = false;
          return Promise.reject(new Error('stream_down'));
        }
        if (event.notificationId) publishedIds.push(event.notificationId);
        return Promise.resolve();
      },
    },
  });

  // First attempt commits to store, then fails to publish SSE event
  let threw = false;
  try {
    await gateway.send({
      kind: 'booking.confirmed',
      idempotencyKey: 'replay-pub-1',
      recipient: { type: 'principal', principalId: 'user-rp' },
      payload: { bookingId: 'B-RP', customer: 'Alice' },
    });
  } catch (err) {
    threw = err instanceof Error && err.message === 'stream_down';
  }
  assert(threw);
  assertEquals(publishedIds.length, 0);

  // Replay recovers and publishes the committed notification.created event
  const replay1 = await gateway.send({
    kind: 'booking.confirmed',
    idempotencyKey: 'replay-pub-1',
    recipient: { type: 'principal', principalId: 'user-rp' },
    payload: { bookingId: 'B-RP', customer: 'Alice' },
  });
  assertEquals(replay1.status, 'duplicate_replay');
  assertEquals(replay1.inboxItemId, replay1.notificationId);
  assertEquals(publishedIds, [replay1.notificationId]);

  // Subsequent replay after successful publish does NOT duplicate the event
  const replay2 = await gateway.send({
    kind: 'booking.confirmed',
    idempotencyKey: 'replay-pub-1',
    recipient: { type: 'principal', principalId: 'user-rp' },
    payload: { bookingId: 'B-RP', customer: 'Alice' },
  });
  assertEquals(replay2.status, 'duplicate_replay');
  assertEquals(publishedIds.length, 1);
});

Deno.test('#2905: SDK pollFallbackIntervalMs emits resync.required when SSE is absent or disconnected, and pauses when SSE connects', async () => {
  const { createPluginInboxDataSource } = await import('../src/sdk/mod.ts');
  const { contract } = createTestContract();

  // Case 1: No streamUrl -> polls periodically until teardown
  const eventsNoStream: string[] = [];
  const dsNoStream = createPluginInboxDataSource(
    {
      baseUrl: 'https://api.example.test/api/v1/notifications',
      request: <T>() => Promise.resolve({} as T),
      openStream: () => Promise.resolve(),
    },
    contract,
    { pollFallbackIntervalMs: 15 },
  );
  const unsub1 = dsNoStream.subscribe((ev) => eventsNoStream.push(ev.type));
  await new Promise((r) => setTimeout(r, 60));
  unsub1();
  dsNoStream.teardown();
  assert(
    eventsNoStream.filter((e) => e === 'resync.required').length >= 1,
    'pollFallbackIntervalMs must emit resync.required when streamUrl is absent',
  );

  // Case 2: Stream fails once -> enters fallback polling, then stops polling once SSE connects
  let streamAttempt = 0;
  let releaseSecondStream!: () => void;
  const secondStreamDone = new Promise<void>((resolve) => {
    releaseSecondStream = resolve;
  });
  const eventsWithStream: string[] = [];
  const dsWithStream = createPluginInboxDataSource(
    {
      baseUrl: 'https://api.example.test/api/v1/notifications',
      streamUrl: 'https://api.example.test/api/v1/notifications/inbox/stream',
      request: <T>() => Promise.resolve({} as T),
      openStream: async (handlers, signal) => {
        streamAttempt++;
        if (streamAttempt === 1) {
          throw new Error('sse_offline');
        }
        handlers.onControlOffset?.('off-1');
        await Promise.race([
          secondStreamDone,
          new Promise<void>((resolve) => signal?.addEventListener('abort', () => resolve())),
        ]);
      },
    },
    contract,
    { pollFallbackIntervalMs: 15 },
  );
  const unsub2 = dsWithStream.subscribe((ev) => eventsWithStream.push(ev.type));
  await new Promise((r) => setTimeout(r, 70));
  assert(
    eventsWithStream.filter((e) => e === 'resync.required').length >= 1,
    'Disconnected SSE must trigger pollFallbackIntervalMs resync events during backoff',
  );
  unsub2();
  releaseSecondStream();
  dsWithStream.teardown();
});

Deno.test('#2908: Archiving cancels queued/deferred push intents atomically, processor suppresses leased archived intents, and gateway exposes cancelPendingPush & findByIdempotencyKey', async () => {
  const { sha256Hex } = await import('../src/ports/security/mod.ts');
  const clock = createDeterministicNotificationClock('2026-06-15T10:00:00Z');
  const stores = createKvNotificationStores(new MemoryKvAdapter());
  const mockPush = createFakePushProvider('webpush', clock);
  const { contract, projections } = createTestContract();

  await stores.targets.registerEndpointAndBinding({
    tenantKey: DEFAULT_TENANT_KEY,
    provider: 'webpush',
    addressDigest: 'arch-2908-dig',
    credentialVersion: 'v1',
    address: { token: 'arch-2908-tok' },
    owner: { type: 'principal', principalId: 'user-arch' },
    deviceId: 'dev-arch',
    maxBindingsPerOwner: 20,
    now: clock.now(),
  });

  const gateway = createNotificationGateway({
    contract,
    projections,
    stores,
    providers: [mockPush.provider],
    clock,
    appOrigin: 'https://app.example.test',
  });
  const processor = createNotificationProcessor({
    stores,
    providers: [mockPush.provider],
    clock,
    authorityVerifier: { verifyBindingAuthority: () => Promise.resolve({ authorized: true }) },
  });

  const recipientKey = await sha256Hex(`${DEFAULT_TENANT_KEY}:principal:user-arch`);
  const scope = { tenantKey: DEFAULT_TENANT_KEY, principalId: 'user-arch', recipientKey };

  // 1. Archive cancels queued push intent atomically so processor delivers 0 pushes
  const r1 = await gateway.send({
    kind: 'booking.confirmed',
    idempotencyKey: 'arch-cancel-1',
    recipient: { type: 'principal', principalId: 'user-arch' },
    payload: { bookingId: 'B-1', customer: 'Alice' },
  });
  assertEquals(r1.status, 'committed');
  assertEquals(r1.queuedPushCount, 1);

  // Read-only crash reconciliation lookup by idempotencyKey without sending
  const found = await gateway.findByIdempotencyKey!({
    idempotencyKey: 'arch-cancel-1',
    recipient: { type: 'principal', principalId: 'user-arch' },
  });
  assertEquals(found?.notificationId, r1.notificationId);
  assertEquals(found?.status, 'completed');
  assertEquals(found?.inboxItem?.id, r1.notificationId);

  const missing = await gateway.findByIdempotencyKey!({
    idempotencyKey: 'never-sent',
    recipient: { type: 'principal', principalId: 'user-arch' },
  });
  assertEquals(missing, undefined);

  assertEquals(
    await stores.inbox.archive(scope, [r1.notificationId], clock.advance({ seconds: 5 })),
    1,
  );
  await processor.deliverDueBatch(10);
  assertEquals(mockPush.requests.length, 0, 'Archived notification push must not be delivered');

  // 2. Explicit gateway.cancelPendingPush by idempotencyKey cancels queued push without archiving
  const r2 = await gateway.send({
    kind: 'booking.confirmed',
    idempotencyKey: 'manual-cancel-2',
    recipient: { type: 'principal', principalId: 'user-arch' },
    payload: { bookingId: 'B-2', customer: 'Alice' },
  });
  assertEquals(r2.queuedPushCount, 1);
  const cancelled = await gateway.cancelPendingPush!({
    idempotencyKey: 'manual-cancel-2',
    recipient: { type: 'principal', principalId: 'user-arch' },
  });
  assertEquals(cancelled.notificationId, r2.notificationId);
  assertEquals(cancelled.cancelledCount, 1);
  await processor.deliverDueBatch(10);
  assertEquals(mockPush.requests.length, 0);

  // 3. Defense-in-depth: archive with { cancelPendingPush: false } STILL suppressed by processor before send
  const r3 = await gateway.send({
    kind: 'booking.confirmed',
    idempotencyKey: 'proc-guard-3',
    recipient: { type: 'principal', principalId: 'user-arch' },
    payload: { bookingId: 'B-3', customer: 'Alice' },
  });
  assertEquals(
    await stores.inbox.archive(
      scope,
      [r3.notificationId],
      clock.advance({ seconds: 1 }),
      undefined,
      {
        cancelPendingPush: false,
      },
    ),
    1,
  );
  await processor.deliverDueBatch(10);
  assertEquals(
    mockPush.requests.length,
    0,
    'Processor must suppress archived item even if intent stayed queued',
  );
  const ledger = await stores.ledger.listAttempts({
    tenantKey: DEFAULT_TENANT_KEY,
    notificationId: r3.notificationId,
    limit: 5,
  });
  assertEquals(ledger.entries[0]?.outcomeStatus, 'suppressed');
  assertEquals(ledger.entries[0]?.reasonCode, 'notification_archived');
});
