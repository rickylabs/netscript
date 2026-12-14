/**
 * Conformance testing kit: deterministic clock, in-memory stores (over `MemoryKvAdapter`),
 * fake push provider, store/provider conformance runners, and RFC 8291 Appendix A helpers.
 *
 * @module
 */

import { assert, assertEquals } from '@std/assert';
import { MemoryKvAdapter } from '@netscript/kv';
import { z } from 'zod';
import { createKvNotificationStores } from '../adapters/kv/mod.ts';
import type { DeliveryOutcome } from '../domain/delivery/mod.ts';
import { DEFAULT_TENANT_KEY } from '../domain/target/mod.ts';
import {
  type NotificationClockPort,
  type PushDispatchEnvelope,
  type RegisteredPushProvider,
  registerPushProvider,
} from '../ports/providers/mod.ts';
import { sha256Hex } from '../ports/security/mod.ts';
import type { NotificationStores } from '../ports/stores/mod.ts';

export {
  decodeBase64Url,
  decryptAes128GcmForTest,
  encodeBase64Url,
  RFC8291_APPENDIX_A_VECTOR,
  verifyVapidAuthorizationForTest,
} from './rfc8291-vector.ts';

/** Deterministic controllable `Temporal.Instant` clock for tests. */
export interface DeterministicNotificationClock extends NotificationClockPort {
  readonly advance: (duration: Temporal.DurationLike) => Temporal.Instant;
  readonly set: (instant: Temporal.Instant) => void;
}

/** Create a deterministic controllable clock starting at `initialIso`. */
export function createDeterministicNotificationClock(
  initialIso: string = '2026-06-15T10:00:00Z',
): DeterministicNotificationClock {
  let current = Temporal.Instant.from(initialIso);
  let mono = 0;
  return {
    now: () => current,
    monotonicMs: () => mono,
    advance: (duration) => {
      const next = current.add(duration);
      mono += Math.max(0, next.epochMilliseconds - current.epochMilliseconds);
      current = next;
      return current;
    },
    set: (instant) => {
      current = instant;
    },
  };
}

/** Create in-memory {@linkcode NotificationStores} sharing the exact KV codec & CAS codepath. */
export function createInMemoryNotificationStores(): NotificationStores {
  return createKvNotificationStores(new MemoryKvAdapter());
}

/** Controllable fake push provider capturing all dispatched envelopes. */
export interface FakePushProviderHandle {
  readonly provider: RegisteredPushProvider;
  readonly requests: PushDispatchEnvelope<{ readonly token: string }>[];
  readonly setNextOutcome: (outcome: DeliveryOutcome) => void;
}

/** Create a deterministic fake push provider registered via {@linkcode registerPushProvider}. */
export function createFakePushProvider(
  providerName: string = 'fake-push',
  clock: NotificationClockPort = createDeterministicNotificationClock(),
): FakePushProviderHandle {
  const requests: PushDispatchEnvelope<{ readonly token: string }>[] = [];
  let nextOutcome: DeliveryOutcome | null = null;
  const schema = z.object({ token: z.string().min(1) });

  const provider = registerPushProvider({
    provider: providerName,
    addressSchema: schema,
    validateAddress: async (address) => ({
      valid: true,
      addressDigest: await sha256Hex(address.token),
      credentialVersion: 'v1',
    }),
    send: (request) => {
      requests.push(request);
      if (nextOutcome) {
        const out = nextOutcome;
        nextOutcome = null;
        return Promise.resolve(out);
      }
      return Promise.resolve({
        status: 'accepted',
        provider: providerName,
        httpStatus: 201,
        relayOrigin: 'https://push.test.invalid',
        acceptedAt: clock.now(),
      });
    },
    health: () => Promise.resolve({ ok: true, provider: providerName }),
  });

  return {
    provider,
    requests,
    setNextOutcome: (outcome) => {
      nextOutcome = outcome;
    },
  };
}

/** Run the canonical store conformance suite verifying generation fencing, snooze CAS & idempotency. */
export async function verifyNotificationStoreConformance(
  createStores: () => NotificationStores | Promise<NotificationStores>,
): Promise<{ readonly passed: number }> {
  const clock = createDeterministicNotificationClock('2026-06-15T10:00:00Z');
  const stores = await createStores();
  let passed = 0;

  // 1. Generation-pinned binding isolation on recycled token (A-B4)
  const r1 = await stores.targets.registerEndpointAndBinding({
    tenantKey: DEFAULT_TENANT_KEY,
    provider: 'webpush',
    addressDigest: 'digest-1',
    credentialVersion: 'v1',
    address: { endpoint: 'https://fcm.googleapis.com/fcm/send/a' },
    owner: { type: 'principal', principalId: 'user-a' },
    deviceId: 'dev-1',
    maxBindingsPerOwner: 20,
    now: clock.now(),
  });
  assert(r1.ok, 'Initial registration must succeed');
  assertEquals(r1.endpoint.generation, 1);

  await stores.targets.applyEndpointOutcome({
    tenantKey: DEFAULT_TENANT_KEY,
    endpointId: r1.endpoint.id,
    expectedGeneration: 1,
    event: { type: 'unregistered' },
    now: clock.advance({ seconds: 10 }),
  });

  const r2 = await stores.targets.registerEndpointAndBinding({
    tenantKey: DEFAULT_TENANT_KEY,
    provider: 'webpush',
    addressDigest: 'digest-1',
    credentialVersion: 'v1',
    address: { endpoint: 'https://fcm.googleapis.com/fcm/send/a' },
    owner: { type: 'principal', principalId: 'user-b' },
    deviceId: 'dev-2',
    maxBindingsPerOwner: 20,
    now: clock.advance({ seconds: 10 }),
  });
  assert(r2.ok, 'Recycled token registration must succeed');
  assertEquals(r2.endpoint.generation, 2);

  const userABindings = await stores.targets.listActiveBindingsForOwner(DEFAULT_TENANT_KEY, {
    type: 'principal',
    principalId: 'user-a',
  });
  assertEquals(userABindings.length, 0, 'Retired gen-1 owner must NOT be reactivated on gen-2');
  const userBBindings = await stores.targets.listActiveBindingsForOwner(DEFAULT_TENANT_KEY, {
    type: 'principal',
    principalId: 'user-b',
  });
  assertEquals(userBBindings.length, 1);
  passed++;

  // 2. Snooze resurface CAS rejects stale claim after manual archive (A-H6)
  const scope = { tenantKey: DEFAULT_TENANT_KEY, principalId: 'user-s', recipientKey: 'rec-s' };
  const now = clock.now();
  await stores.inbox.append({
    id: 'ntf-snooze-1',
    version: 1,
    tenantKey: scope.tenantKey,
    recipientKey: scope.recipientKey,
    principalId: scope.principalId,
    contractVersion: 1,
    kind: 'test.kind',
    category: 'general',
    severity: 'info',
    title: 'Snooze test',
    payload: {},
    deliveredChannels: ['in_app'],
    createdAt: now,
    seenAt: null,
    readAt: now,
    archivedAt: null,
    snoozedUntil: now.add({ minutes: 5 }),
    updatedAt: now,
  });
  clock.advance({ minutes: 10 });
  const claims = await stores.inbox.claimDueSnoozes(clock.now(), 10, 30_000);
  assertEquals(claims.length, 1);
  await stores.inbox.archive(scope, ['ntf-snooze-1'], clock.now());
  const resurface = await stores.inbox.resurfaceIfDue(claims[0], clock.now());
  assertEquals(resurface.resurfaced, false, 'Stale snooze claim must no-op after archive');
  passed++;

  // 3. Unit-of-work idempotency replay vs fingerprint conflict (A-H7)
  const c1 = await stores.unitOfWork.commitNotificationOperation({
    opId: 'op-1',
    tenantKey: DEFAULT_TENANT_KEY,
    namespace: 'send',
    idempotencyKey: 'k-1',
    requestFingerprint: 'fp-a',
    notificationId: 'ntf-1',
    now: clock.now(),
  });
  assertEquals(c1.status, 'committed');
  const c2 = await stores.unitOfWork.commitNotificationOperation({
    opId: 'op-2',
    tenantKey: DEFAULT_TENANT_KEY,
    namespace: 'send',
    idempotencyKey: 'k-1',
    requestFingerprint: 'fp-a',
    notificationId: 'ntf-2',
    now: clock.now(),
  });
  assertEquals(c2.status, 'duplicate_replay');
  if (c2.status === 'duplicate_replay') {
    assertEquals(c2.notificationId, 'ntf-1');
  }
  const c3 = await stores.unitOfWork.commitNotificationOperation({
    opId: 'op-3',
    tenantKey: DEFAULT_TENANT_KEY,
    namespace: 'send',
    idempotencyKey: 'k-1',
    requestFingerprint: 'fp-b',
    notificationId: 'ntf-3',
    now: clock.now(),
  });
  assertEquals(c3.status, 'idempotency_conflict');
  passed++;

  return { passed };
}
