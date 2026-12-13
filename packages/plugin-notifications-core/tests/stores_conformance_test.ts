import { assert, assertEquals } from '@std/assert';
import {
  DenoKvAdapter,
  KvAtomicCommitUnconfirmedError,
  type KvStore,
  MemoryKvAdapter,
} from '@netscript/kv';
import { createKvNotificationStores } from '../src/adapters/kv/mod.ts';
import { DEFAULT_TENANT_KEY } from '../src/domain/target/mod.ts';
import {
  createDeterministicNotificationClock,
  verifyNotificationStoreConformance,
} from '../src/testing/mod.ts';

Deno.test('KV stores: passes canonical store conformance on MemoryKvAdapter', async () => {
  const res = await verifyNotificationStoreConformance(() =>
    createKvNotificationStores(new MemoryKvAdapter())
  );
  assertEquals(res.passed, 3);
});

Deno.test('KV stores: passes canonical store conformance on real DenoKvAdapter (:memory:)', async () => {
  const denoKv = await Deno.openKv(':memory:');
  try {
    const adapter = new DenoKvAdapter(denoKv);
    const res = await verifyNotificationStoreConformance(() => createKvNotificationStores(adapter));
    assertEquals(res.passed, 3);
  } finally {
    denoKv.close();
  }
});

Deno.test('KV stores: enforces per-owner binding caps (5 capability / 20 principal)', async () => {
  const clock = createDeterministicNotificationClock('2026-06-15T10:00:00Z');
  const stores = createKvNotificationStores(new MemoryKvAdapter());

  for (let i = 0; i < 5; i++) {
    const res = await stores.targets.registerEndpointAndBinding({
      tenantKey: DEFAULT_TENANT_KEY,
      provider: 'webpush',
      addressDigest: `cap-dig-${i}`,
      credentialVersion: 'v1',
      address: { endpoint: `https://fcm.googleapis.com/fcm/send/cap-${i}` },
      owner: { type: 'capability', capabilityScope: 'booking', grantId: 'g-1' },
      deviceId: `dev-cap-${i}`,
      maxBindingsPerOwner: 5,
      now: clock.now(),
    });
    assert(res.ok, `Binding ${i} must succeed`);
  }

  const sixth = await stores.targets.registerEndpointAndBinding({
    tenantKey: DEFAULT_TENANT_KEY,
    provider: 'webpush',
    addressDigest: 'cap-dig-5',
    credentialVersion: 'v1',
    address: { endpoint: 'https://fcm.googleapis.com/fcm/send/cap-5' },
    owner: { type: 'capability', capabilityScope: 'booking', grantId: 'g-1' },
    deviceId: 'dev-cap-5',
    maxBindingsPerOwner: 5,
    now: clock.now(),
  });
  assertEquals(sixth.ok, false);
  if (!sixth.ok) {
    assertEquals(sixth.code, 'TARGET_CAP_EXCEEDED');
    assertEquals(sixth.cap, 5);
  }
});

Deno.test('KV stores: preferences optimistic concurrency & action claim/replay/conflict', async () => {
  const clock = createDeterministicNotificationClock('2026-06-15T10:00:00Z');
  const stores = createKvNotificationStores(new MemoryKvAdapter());
  const scope = { tenantKey: DEFAULT_TENANT_KEY, principalId: 'u-1', recipientKey: 'rk-1' };

  // Preferences CAS
  const p1 = await stores.preferences.updatePreferences(
    scope,
    { globalMuted: true, locale: 'de-CH' },
    0,
    clock.now(),
  );
  assertEquals(p1.ok, true);
  if (p1.ok) assertEquals(p1.document.version, 1);

  const stale = await stores.preferences.updatePreferences(
    scope,
    { globalMuted: false },
    0,
    clock.now(),
  );
  assertEquals(stale.ok, false);
  if (!stale.ok) assertEquals(stale.code, 'PREFERENCES_VERSION_CONFLICT');

  // Action claim -> in_progress -> complete -> replay -> conflict
  const now = clock.now();
  await stores.inbox.append({
    id: 'ntf-act-1',
    version: 1,
    tenantKey: scope.tenantKey,
    recipientKey: scope.recipientKey,
    principalId: scope.principalId,
    contractVersion: 1,
    kind: 'booking.confirmed',
    category: 'bookings',
    severity: 'info',
    title: 'Booking #1',
    payload: {},
    actions: [{ id: 'accept', label: 'Accept', style: 'primary', state: 'idle' }],
    deliveredChannels: ['in_app'],
    createdAt: now,
    seenAt: null,
    readAt: null,
    archivedAt: null,
    snoozedUntil: null,
    updatedAt: now,
  });

  const c1 = await stores.inbox.claimActionInvocation({
    scope,
    notificationId: 'ntf-act-1',
    actionId: 'accept',
    actionIdempotencyKey: 'ak-1',
    requestFingerprint: 'fp-1',
    expectedContractVersion: 1,
    now,
  });
  assertEquals(c1.status, 'claimed');

  // Concurrent claim collides as in_progress
  const c2 = await stores.inbox.claimActionInvocation({
    scope,
    notificationId: 'ntf-act-1',
    actionId: 'accept',
    actionIdempotencyKey: 'ak-1',
    requestFingerprint: 'fp-1',
    expectedContractVersion: 1,
    now,
  });
  assertEquals(c2.status, 'in_progress');

  // Settle completed
  const settled = await stores.inbox.settleActionInvocation({
    scope,
    notificationId: 'ntf-act-1',
    actionId: 'accept',
    actionIdempotencyKey: 'ak-1',
    state: 'completed',
    summary: 'Accepted!',
    now: clock.advance({ seconds: 1 }),
  });
  assert(settled !== undefined);

  // Replay with same key & fingerprint returns replay_completed
  const replay = await stores.inbox.claimActionInvocation({
    scope,
    notificationId: 'ntf-act-1',
    actionId: 'accept',
    actionIdempotencyKey: 'ak-1',
    requestFingerprint: 'fp-1',
    expectedContractVersion: 1,
    now: clock.now(),
  });
  assertEquals(replay.status, 'replay_completed');

  // Replay with different input fingerprint returns conflict
  const conflict = await stores.inbox.claimActionInvocation({
    scope,
    notificationId: 'ntf-act-1',
    actionId: 'accept',
    actionIdempotencyKey: 'ak-1',
    requestFingerprint: 'fp-DIFFERENT',
    expectedContractVersion: 1,
    now: clock.now(),
  });
  assertEquals(conflict.status, 'conflict');
});

Deno.test('KV stores: KvAtomicCommitUnconfirmedError journals reconciling & reconciles idempotently', async () => {
  const clock = createDeterministicNotificationClock('2026-06-15T10:00:00Z');
  const baseKv = new MemoryKvAdapter();
  let atomicCalls = 0;

  // Wrap KvStore so the 2nd atomic commit (applyJournaledOperation after reserve) throws
  // KvAtomicCommitUnconfirmedError (simulating Redis reply-lost ambiguity)
  const flakyKv: KvStore = {
    get: <T = unknown>(key: Parameters<KvStore['get']>[0]) => baseKv.get<T>(key),
    set: (key, value, opts) => baseKv.set(key, value, opts),
    delete: (key) => baseKv.delete(key),
    has: (key) => baseKv.has(key),
    list: <T = unknown>(opts: Parameters<KvStore['list']>[0]) => baseKv.list<T>(opts),
    atomic: async (checks, mutations) => {
      atomicCalls++;
      if (atomicCalls === 2) {
        throw new KvAtomicCommitUnconfirmedError('execution_unconfirmed');
      }
      return await baseKv.atomic(checks, mutations);
    },
    close: () => baseKv.close(),
    [Symbol.asyncDispose]: () => baseKv[Symbol.asyncDispose](),
  };

  const stores = createKvNotificationStores(flakyKv);
  const now = clock.now();

  const res = await stores.unitOfWork.commitNotificationOperation({
    opId: 'op-redis-1',
    tenantKey: DEFAULT_TENANT_KEY,
    namespace: 'send',
    idempotencyKey: 'idem-redis-1',
    requestFingerprint: 'fp-redis',
    notificationId: 'ntf-redis-1',
    inboxItem: {
      id: 'ntf-redis-1',
      version: 1,
      tenantKey: DEFAULT_TENANT_KEY,
      recipientKey: 'rk-r',
      principalId: 'u-r',
      contractVersion: 1,
      kind: 'k',
      category: 'c',
      severity: 'info',
      title: 'Recovered item',
      payload: {},
      deliveredChannels: ['in_app'],
      createdAt: now,
      seenAt: null,
      readAt: null,
      archivedAt: null,
      snoozedUntil: null,
      updatedAt: now,
    },
    now,
  });
  assertEquals(res.status, 'committed');

  // Reconciler must finish applying the journaled operation cleanly
  const rec = await stores.unitOfWork.reconcilePendingOperations(clock.advance({ seconds: 2 }), 10);
  assertEquals(rec.reconciled, 1);

  const item = await stores.inbox.getById(
    { tenantKey: DEFAULT_TENANT_KEY, principalId: 'u-r', recipientKey: 'rk-r' },
    'ntf-redis-1',
  );
  assert(item !== undefined);
  assertEquals(item.title, 'Recovered item');

  // Second reconciliation is a no-op
  const rec2 = await stores.unitOfWork.reconcilePendingOperations(
    clock.advance({ seconds: 2 }),
    10,
  );
  assertEquals(rec2.reconciled, 0);
});

Deno.test('KV stores: eraseOwner deletes owner bindings, preserves shared endpoints, and sets erasure fence', async () => {
  const clock = createDeterministicNotificationClock('2026-06-15T10:00:00Z');
  const stores = createKvNotificationStores(new MemoryKvAdapter());
  const now = clock.now();

  // Register shared endpoint for user-1 and user-2, plus private endpoint for user-1
  const shared1 = await stores.targets.registerEndpointAndBinding({
    tenantKey: DEFAULT_TENANT_KEY,
    provider: 'webpush',
    addressDigest: 'shared-dig',
    credentialVersion: 'v1',
    address: { endpoint: 'https://fcm.googleapis.com/fcm/send/shared' },
    owner: { type: 'principal', principalId: 'user-1' },
    deviceId: 'dev-shared-1',
    maxBindingsPerOwner: 20,
    now,
  });
  assert(shared1.ok);

  const shared2 = await stores.targets.registerEndpointAndBinding({
    tenantKey: DEFAULT_TENANT_KEY,
    provider: 'webpush',
    addressDigest: 'shared-dig',
    credentialVersion: 'v1',
    address: { endpoint: 'https://fcm.googleapis.com/fcm/send/shared' },
    owner: { type: 'principal', principalId: 'user-2' },
    deviceId: 'dev-shared-2',
    maxBindingsPerOwner: 20,
    now,
  });
  assert(shared2.ok);

  const private1 = await stores.targets.registerEndpointAndBinding({
    tenantKey: DEFAULT_TENANT_KEY,
    provider: 'webpush',
    addressDigest: 'private-dig',
    credentialVersion: 'v1',
    address: { endpoint: 'https://fcm.googleapis.com/fcm/send/private' },
    owner: { type: 'principal', principalId: 'user-1' },
    deviceId: 'dev-private-1',
    maxBindingsPerOwner: 20,
    now,
  });
  assert(private1.ok);

  // Add inbox item, preferences, and topic subscription for user-1
  const scope1 = { tenantKey: DEFAULT_TENANT_KEY, principalId: 'user-1', recipientKey: 'rk-u1' };
  await stores.inbox.append({
    id: 'ntf-e1',
    version: 1,
    tenantKey: DEFAULT_TENANT_KEY,
    recipientKey: 'rk-u1',
    principalId: 'user-1',
    contractVersion: 1,
    kind: 'k',
    category: 'c',
    severity: 'info',
    title: 'Private',
    payload: {},
    deliveredChannels: ['in_app'],
    createdAt: now,
    seenAt: null,
    readAt: null,
    archivedAt: null,
    snoozedUntil: null,
    updatedAt: now,
  });
  await stores.preferences.updatePreferences(scope1, { globalMuted: true }, 0, now);
  await stores.topics.subscribe(
    DEFAULT_TENANT_KEY,
    'news',
    { type: 'principal', principalId: 'user-1' },
    now,
  );

  // Full erasure sequence (GDPR right-to-erasure)
  const eraseTime = clock.advance({ seconds: 10 });
  await stores.outbox.recordErasureFence(DEFAULT_TENANT_KEY, 'rk-u1', eraseTime);
  const deletedInbox = await stores.inbox.eraseRecipient(scope1);
  await stores.preferences.eraseRecipient(scope1);
  const erasedTopics = await stores.topics.eraseSubscriber(DEFAULT_TENANT_KEY, {
    type: 'principal',
    principalId: 'user-1',
  });
  const erasedTargets = await stores.targets.eraseOwner(DEFAULT_TENANT_KEY, {
    type: 'principal',
    principalId: 'user-1',
  });

  assertEquals(deletedInbox, 1);
  assertEquals(erasedTopics, 1);
  assertEquals(erasedTargets, 2);

  // Shared endpoint still exists for user-2; user-2's active binding intact
  const sharedStillThere = await stores.targets.getEndpointById(
    DEFAULT_TENANT_KEY,
    shared2.endpoint.id,
  );
  assert(sharedStillThere !== undefined);
  const user2Bindings = await stores.targets.listActiveBindingsForOwner(DEFAULT_TENANT_KEY, {
    type: 'principal',
    principalId: 'user-2',
  });
  assertEquals(user2Bindings.length, 1);

  // Erasure fence recorded
  const fence = await stores.outbox.getErasureFence(DEFAULT_TENANT_KEY, 'rk-u1');
  assert(fence !== undefined);
});

Deno.test('KV stores regression (B6/H3/H4/H8/bijective keys): concurrent cap, settled-intent safety, erasure-fence reconcile & action settle', async () => {
  const { encodeKvSegment } = await import('../src/adapters/kv/mod.ts');
  // Bijective KV key encoding: no collision between "a@b", "a_40b", and "a~40b"
  const k1 = encodeKvSegment('u', 'a@b');
  const k2 = encodeKvSegment('u', 'a_40b');
  const k3 = encodeKvSegment('u', 'a~40b');
  assert(k1 !== k2 && k1 !== k3 && k2 !== k3, 'encodeKvSegment must be bijective');

  const clock = createDeterministicNotificationClock('2026-06-15T10:00:00Z');
  const stores = createKvNotificationStores(new MemoryKvAdapter());

  // B6: 8 concurrent registrations against cap 5 -> at most 5 active bindings
  const concurrentRegs = await Promise.all(
    Array.from({ length: 8 }, (_, i) =>
      stores.targets.registerEndpointAndBinding({
        tenantKey: DEFAULT_TENANT_KEY,
        provider: 'webpush',
        addressDigest: `race-dig-${i}`,
        credentialVersion: 'v1',
        address: { endpoint: `https://fcm.googleapis.com/fcm/send/race-${i}` },
        owner: { type: 'capability', capabilityScope: 'booking', grantId: 'race-grant' },
        deviceId: `race-dev-${i}`,
        maxBindingsPerOwner: 5,
        now: clock.now(),
      })),
  );
  const succeeded = concurrentRegs.filter((r) => r.ok).length;
  assertEquals(succeeded, 5, 'Concurrent registrations must strictly enforce cap 5');

  // H8: Concurrent inbox markRead during action handler must NOT strand action in pending
  const scope = { tenantKey: DEFAULT_TENANT_KEY, principalId: 'u-h8', recipientKey: 'rk-h8' };
  const now = clock.now();
  await stores.inbox.append({
    id: 'ntf-h8',
    version: 1,
    tenantKey: scope.tenantKey,
    recipientKey: scope.recipientKey,
    principalId: scope.principalId,
    contractVersion: 1,
    kind: 'k',
    category: 'c',
    severity: 'info',
    title: 'Concurrent read test',
    payload: {},
    actions: [{ id: 'approve', label: 'Approve', style: 'primary', state: 'idle' }],
    deliveredChannels: ['in_app'],
    createdAt: now,
    seenAt: null,
    readAt: null,
    archivedAt: null,
    snoozedUntil: null,
    updatedAt: now,
  });
  const claimed = await stores.inbox.claimActionInvocation({
    scope,
    notificationId: 'ntf-h8',
    actionId: 'approve',
    actionIdempotencyKey: 'ak-h8',
    requestFingerprint: 'fp-h8',
    expectedContractVersion: 1,
    now,
  });
  assertEquals(claimed.status, 'claimed');
  // Concurrent read bumps inbox item version while action handler runs
  await stores.inbox.markRead(scope, ['ntf-h8'], clock.advance({ seconds: 1 }));
  const settled = await stores.inbox.settleActionInvocation({
    scope,
    notificationId: 'ntf-h8',
    actionId: 'approve',
    actionIdempotencyKey: 'ak-h8',
    state: 'completed',
    summary: 'Done',
    now: clock.advance({ seconds: 1 }),
  });
  assert(settled !== undefined, 'Action settle must succeed despite concurrent read');
  assertEquals(settled.actions?.[0].state, 'completed');

  // H4: Erased recipient before reconcile must NOT be resurrected
  const baseKv = new MemoryKvAdapter();
  let atomicCount = 0;
  const unconfirmedKv: KvStore = {
    get: <T = unknown>(key: Parameters<KvStore['get']>[0]) => baseKv.get<T>(key),
    set: (key, value, opts) => baseKv.set(key, value, opts),
    delete: (key) => baseKv.delete(key),
    has: (key) => baseKv.has(key),
    list: <T = unknown>(opts: Parameters<KvStore['list']>[0]) => baseKv.list<T>(opts),
    atomic: async (checks, mutations) => {
      atomicCount++;
      if (atomicCount === 2) {
        throw new KvAtomicCommitUnconfirmedError('execution_unconfirmed');
      }
      return await baseKv.atomic(checks, mutations);
    },
    close: () => baseKv.close(),
    [Symbol.asyncDispose]: () => baseKv[Symbol.asyncDispose](),
  };
  const h4Stores = createKvNotificationStores(unconfirmedKv);
  const t0 = clock.now();
  await h4Stores.unitOfWork.commitNotificationOperation({
    opId: 'op-h4',
    tenantKey: DEFAULT_TENANT_KEY,
    namespace: 'send',
    idempotencyKey: 'idem-h4',
    requestFingerprint: 'fp-h4',
    notificationId: 'ntf-h4',
    inboxItem: {
      id: 'ntf-h4',
      version: 1,
      tenantKey: DEFAULT_TENANT_KEY,
      recipientKey: 'rk-erased',
      principalId: 'u-erased',
      contractVersion: 1,
      kind: 'k',
      category: 'c',
      severity: 'info',
      title: 'Must not resurrect',
      payload: {},
      deliveredChannels: ['in_app'],
      createdAt: t0,
      seenAt: null,
      readAt: null,
      archivedAt: null,
      snoozedUntil: null,
      updatedAt: t0,
    },
    now: t0,
  });
  // Erase recipient BEFORE reconciler runs
  await h4Stores.outbox.recordErasureFence(
    DEFAULT_TENANT_KEY,
    'rk-erased',
    clock.advance({ seconds: 1 }),
  );
  await h4Stores.unitOfWork.reconcilePendingOperations(clock.advance({ seconds: 1 }), 10);
  const resurrected = await h4Stores.inbox.getById(
    { tenantKey: DEFAULT_TENANT_KEY, principalId: 'u-erased', recipientKey: 'rk-erased' },
    'ntf-h4',
  );
  assertEquals(resurrected, undefined, 'Erased recipient must NEVER be resurrected by reconcile');
});

Deno.test('S-H1: moved binding preserves active state on old endpoint rotation and >25 bindings rotate within KV check budget', async () => {
  const clock = createDeterministicNotificationClock('2026-06-15T10:00:00Z');
  const stores = createKvNotificationStores(new MemoryKvAdapter());
  const now = clock.now();

  // Register 26 distinct owners on shared endpoint A (exceeds inline batch of 20 to test bounded CAS cleanup)
  for (let i = 0; i < 26; i++) {
    const r = await stores.targets.registerEndpointAndBinding({
      tenantKey: DEFAULT_TENANT_KEY,
      provider: 'webpush',
      addressDigest: 'ep-A',
      credentialVersion: 'v1',
      address: { endpoint: 'https://fcm.googleapis.com/fcm/send/ep-a', key: 'k1' },
      owner: { type: 'principal', principalId: `owner-${i}` },
      deviceId: `dev-${i}`,
      maxBindingsPerOwner: 20,
      now,
    });
    assert(r.ok);
  }

  // Move owner-0's dev-0 onto endpoint B
  const moved = await stores.targets.registerEndpointAndBinding({
    tenantKey: DEFAULT_TENANT_KEY,
    provider: 'webpush',
    addressDigest: 'ep-B',
    credentialVersion: 'v1',
    address: { endpoint: 'https://fcm.googleapis.com/fcm/send/ep-b', key: 'kB' },
    owner: { type: 'principal', principalId: 'owner-0' },
    deviceId: 'dev-0',
    maxBindingsPerOwner: 20,
    now: clock.advance({ seconds: 1 }),
  });
  assert(moved.ok);

  // Rotate endpoint A (new key -> gen 2); MUST NOT invalidate owner-0's moved binding on endpoint B!
  const rotated = await stores.targets.registerEndpointAndBinding({
    tenantKey: DEFAULT_TENANT_KEY,
    provider: 'webpush',
    addressDigest: 'ep-A',
    credentialVersion: 'v1',
    address: { endpoint: 'https://fcm.googleapis.com/fcm/send/ep-a', key: 'k2-rotated' },
    owner: { type: 'principal', principalId: 'owner-new' },
    deviceId: 'dev-new',
    maxBindingsPerOwner: 20,
    now: clock.advance({ seconds: 1 }),
  });
  assert(rotated.ok);
  assertEquals(rotated.endpoint.generation, 2);

  // owner-0's moved binding on endpoint B MUST STILL BE ACTIVE
  const owner0Bindings = await stores.targets.listActiveBindingsForOwner(DEFAULT_TENANT_KEY, {
    type: 'principal',
    principalId: 'owner-0',
  });
  assertEquals(owner0Bindings.length, 1);
  assertEquals(owner0Bindings[0].binding.endpointId, moved.endpoint.id);

  // owner-25 (overflow >20) MUST have been invalidated in bounded CAS cleanup
  const owner25Bindings = await stores.targets.listActiveBindingsForOwner(DEFAULT_TENANT_KEY, {
    type: 'principal',
    principalId: 'owner-25',
  });
  assertEquals(owner25Bindings.length, 0);
});

Deno.test('S-H2: chunked 20-device journal commits cleanly and push-only erasure fence blocks reconciliation', async () => {
  const clock = createDeterministicNotificationClock('2026-06-15T10:00:00Z');
  const baseKv = new MemoryKvAdapter();
  const stores = createKvNotificationStores(baseKv);
  const now = clock.now();

  // 20 delivery intents with non-trivial payloads chunked cleanly
  const intents = Array.from({ length: 20 }, (_, i) => ({
    deliveryId: `dlv-chunk-${i}`,
    notificationId: 'ntf-chunk-1',
    idempotencyKey: 'idem-chunk-1',
    tenantKey: DEFAULT_TENANT_KEY,
    bindingId: `bnd-${i}`,
    bindingVersion: 1,
    endpointId: `ep-${i}`,
    endpointGeneration: 1,
    provider: 'webpush',
    credentialVersion: 'v1',
    payload: {
      mode: 'standard' as const,
      title: 'Device fanout ' + i,
      body: 'x'.repeat(2500),
    },
    urgency: 'normal' as const,
    expiresAt: now.add({ seconds: 3600 }),
    respectQuietHours: false,
    respectTenantSchedule: false,
    deferOutsideWindow: false,
    allowAmbiguousRetry: false,
    transitSkewAllowanceSeconds: 0,
    status: 'pending' as const,
    attemptVersion: 1,
    attemptCount: 0,
    maxAttempts: 3,
    nextAttemptAt: now,
    createdAt: now,
    updatedAt: now,
  }));

  const res = await stores.unitOfWork.commitNotificationOperation({
    opId: 'op-chunk-1',
    tenantKey: DEFAULT_TENANT_KEY,
    recipientKey: 'rk-chunk-1',
    namespace: 'send',
    idempotencyKey: 'idem-chunk-1',
    requestFingerprint: 'fp-chunk-1',
    notificationId: 'ntf-chunk-1',
    deliveryIntents: intents,
    now,
  });
  assertEquals(res.status, 'committed');
  const claimed = await stores.outbox.claimDueIntents(now, 25, 30_000);
  assertEquals(claimed.length, 20);

  // Push-only operation with erasure fence recorded before reconcile MUST NOT resurrect delivery intents
  await stores.outbox.recordErasureFence(
    DEFAULT_TENANT_KEY,
    'rk-erased-push',
    now.add({ seconds: 5 }),
  );
  const erasedRes = await stores.unitOfWork.commitNotificationOperation({
    opId: 'op-erased-push',
    tenantKey: DEFAULT_TENANT_KEY,
    recipientKey: 'rk-erased-push',
    namespace: 'send',
    idempotencyKey: 'idem-erased-push',
    requestFingerprint: 'fp-erased-push',
    notificationId: 'ntf-erased-push',
    deliveryIntents: [{ ...intents[0], deliveryId: 'dlv-must-not-exist' }],
    now,
  });
  assertEquals(erasedRes.status, 'committed');
  const afterErasure = await stores.outbox.claimDueIntents(now, 25, 30_000);
  assertEquals(afterErasure.some((d) => d.deliveryId === 'dlv-must-not-exist'), false);
});

Deno.test('S-H3: capability tuple escaping isolates scope/grantId pairs containing slashes', async () => {
  const clock = createDeterministicNotificationClock('2026-06-15T10:00:00Z');
  const stores = createKvNotificationStores(new MemoryKvAdapter());
  const now = clock.now();

  const r1 = await stores.targets.registerEndpointAndBinding({
    tenantKey: DEFAULT_TENANT_KEY,
    provider: 'webpush',
    addressDigest: 'cap-dig-1',
    credentialVersion: 'v1',
    address: { endpoint: 'https://fcm.googleapis.com/fcm/send/cap1' },
    owner: { type: 'capability', capabilityScope: 'a/b', grantId: 'c' },
    deviceId: 'dev-1',
    maxBindingsPerOwner: 5,
    now,
  });
  const r2 = await stores.targets.registerEndpointAndBinding({
    tenantKey: DEFAULT_TENANT_KEY,
    provider: 'webpush',
    addressDigest: 'cap-dig-2',
    credentialVersion: 'v1',
    address: { endpoint: 'https://fcm.googleapis.com/fcm/send/cap2' },
    owner: { type: 'capability', capabilityScope: 'a', grantId: 'b/c' },
    deviceId: 'dev-2',
    maxBindingsPerOwner: 5,
    now,
  });
  assert(r1.ok && r2.ok);

  const list1 = await stores.targets.listActiveBindingsForOwner(DEFAULT_TENANT_KEY, {
    type: 'capability',
    capabilityScope: 'a/b',
    grantId: 'c',
  });
  const list2 = await stores.targets.listActiveBindingsForOwner(DEFAULT_TENANT_KEY, {
    type: 'capability',
    capabilityScope: 'a',
    grantId: 'b/c',
  });
  assertEquals(list1.length, 1);
  assertEquals(list1[0].binding.id, r1.binding.id);
  assertEquals(list2.length, 1);
  assertEquals(list2[0].binding.id, r2.binding.id);
});

Deno.test('S-H5: action claim lease token prevents expired invocation from overwriting reclaimed successor', async () => {
  const clock = createDeterministicNotificationClock('2026-06-15T10:00:00Z');
  const stores = createKvNotificationStores(new MemoryKvAdapter());
  const now = clock.now();
  const scope = { tenantKey: DEFAULT_TENANT_KEY, principalId: 'u-act', recipientKey: 'rk-act' };

  await stores.inbox.append({
    id: 'ntf-act-1',
    version: 1,
    tenantKey: DEFAULT_TENANT_KEY,
    recipientKey: 'rk-act',
    principalId: 'u-act',
    contractVersion: 1,
    kind: 'k',
    category: 'c',
    severity: 'info',
    title: 'Action test',
    payload: {},
    deliveredChannels: ['in_app'],
    actions: [{ id: 'approve', label: 'Approve', style: 'primary', state: 'idle' }],
    createdAt: now,
    seenAt: null,
    readAt: null,
    archivedAt: null,
    snoozedUntil: null,
    updatedAt: now,
  });

  const c1 = await stores.inbox.claimActionInvocation({
    scope,
    notificationId: 'ntf-act-1',
    actionId: 'approve',
    actionIdempotencyKey: 'k-1',
    requestFingerprint: 'fp-1',
    expectedContractVersion: 1,
    now,
  });
  assertEquals(c1.status, 'claimed');

  // Different idempotency key while lock is active MUST return in_progress (exclusivity)
  const concurrentOtherKey = await stores.inbox.claimActionInvocation({
    scope,
    notificationId: 'ntf-act-1',
    actionId: 'approve',
    actionIdempotencyKey: 'k-2',
    requestFingerprint: 'fp-2',
    expectedContractVersion: 1,
    now: clock.advance({ seconds: 5 }),
  });
  assertEquals(concurrentOtherKey.status, 'in_progress');

  // After 30s lease expires, successor reclaims k-1 with a NEW claimToken
  const c2 = await stores.inbox.claimActionInvocation({
    scope,
    notificationId: 'ntf-act-1',
    actionId: 'approve',
    actionIdempotencyKey: 'k-1',
    requestFingerprint: 'fp-1',
    expectedContractVersion: 1,
    now: clock.advance({ seconds: 35 }),
  });
  assertEquals(c2.status, 'claimed');

  if (c1.status === 'claimed' && c2.status === 'claimed') {
    // Expired c1 trying to settle MUST be rejected by claimToken fence!
    const staleSettle = await stores.inbox.settleActionInvocation({
      scope,
      notificationId: 'ntf-act-1',
      actionId: 'approve',
      actionIdempotencyKey: 'k-1',
      claimToken: c1.claimToken,
      state: 'failed',
      summary: 'stale failure must not overwrite',
      now: clock.now(),
    });
    assertEquals(staleSettle, undefined);

    // Successor c2 settles cleanly
    const okSettle = await stores.inbox.settleActionInvocation({
      scope,
      notificationId: 'ntf-act-1',
      actionId: 'approve',
      actionIdempotencyKey: 'k-1',
      claimToken: c2.claimToken,
      state: 'completed',
      summary: 'Approved cleanly',
      now: clock.now(),
    });
    assert(okSettle !== undefined);
    assertEquals(okSettle.actions?.[0].state, 'completed');
    assertEquals(okSettle.actions?.[0].resultSummary, 'Approved cleanly');
  }
});
