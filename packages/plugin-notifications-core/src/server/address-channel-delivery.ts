/**
 * Address-channel (`email`, `sms`) delivery execution path for {@linkcode createNotificationProcessor}
 * (RFC 0021 §4.5.1–§4.5.3, `#2915`, `#2917`).
 *
 * Enforces erasure fencing, live tenant-scoped authority, verified versioned address resolution,
 * hierarchical suppression checks, distributed provider wallet holds without retry-budget burn,
 * `DeliveryRecoveryRecord` route/fingerprint/window pinning, and payload scrubbing on settlement.
 *
 * @module
 */

import type { RegisteredChannelAdapter } from '../channels/mod.ts';
import {
  type DeliveryOutcome,
  type DeliveryWindowSchedule,
  type EmailProjection,
  evaluateDeliveryWindow,
  type SmsProjection,
} from '../domain/delivery/mod.ts';
import type {
  AddressChannelDeliveryIntentRecord,
  DeliveryRecoveryRecord,
} from '../domain/target/mod.ts';
import type { NotificationClockPort } from '../ports/providers/mod.ts';
import {
  type NotificationCircuitBreakerPort,
  type RecipientAuthorityVerifierPort,
  type RecipientChannelAddressResolverPort,
  sha256Hex,
  type TenantSchedulePort,
} from '../ports/security/mod.ts';
import type { NotificationStores } from '../ports/stores/mod.ts';

/** Default tenant/provider wallet-hold duration when `Retry-After` is absent (15 minutes). */
export const DEFAULT_WALLET_HOLD_MS: number = 900_000;

/** Dependencies passed from `processor.ts` into {@linkcode processAddressChannelIntent}. */
export interface AddressChannelDeliveryDeps {
  readonly stores: NotificationStores;
  readonly channelAdapterMap: ReadonlyMap<'email' | 'sms', RegisteredChannelAdapter>;
  readonly clock: NotificationClockPort;
  readonly recipientAuthorityVerifier?: RecipientAuthorityVerifierPort;
  readonly channelAddressResolver?: RecipientChannelAddressResolverPort;
  readonly circuitBreaker?: NotificationCircuitBreakerPort;
  readonly tenantSchedule?: TenantSchedulePort;
  readonly baseBackoffMs: number;
  readonly defaultWalletHoldMs: number;
  readonly archiveSuppressesChannels: readonly ('push' | 'email' | 'sms')[];
  /** Optional host digest pepper matching webhook verifiers (recommended >= 32 random bytes). */
  readonly digestPepper?: string;
  readonly buildQuietHoursSchedule: (qh: {
    readonly enabled: boolean;
    readonly timeZone: string;
    readonly startTime: string;
    readonly endTime: string;
    readonly daysOfWeek: readonly (1 | 2 | 3 | 4 | 5 | 6 | 7)[];
  }) => DeliveryWindowSchedule;
}

/** Compute a canonical keyed HMAC-SHA-256 address digest when `pepper` is supplied, else SHA-256. */
export async function computeCanonicalAddressDigest(
  channel: 'email' | 'sms',
  rawAddress: string,
  pepper?: string,
): Promise<string> {
  const normalized = channel === 'email' ? rawAddress.trim().toLowerCase() : rawAddress.trim();
  if (!pepper) {
    return await sha256Hex(`${channel}:${normalized}`);
  }
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    enc.encode(pepper),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode(normalized));
  return Array.from(new Uint8Array(sig))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

/** Derive a stable non-secret `providerAccountId` from a transport `routeIdentity` (`#2917` point 4). */
export function deriveProviderAccountId(routeIdentity: string): string {
  return routeIdentity.trim() || 'default';
}

/** Process one claimed {@linkcode AddressChannelDeliveryIntentRecord} (`email` or `sms`). */
export async function processAddressChannelIntent(
  intent: AddressChannelDeliveryIntentRecord,
  deps: AddressChannelDeliveryDeps,
  signal?: AbortSignal,
): Promise<void> {
  const leaseToken = intent.leaseToken;
  if (!leaseToken) return;
  const { stores, clock } = deps;
  const now = clock.now();
  const attemptNumber = intent.attemptCount + 1;
  const retryBudgetUsed = intent.retryBudgetUsed ?? intent.attemptCount;
  let auditDigest = intent.auditRecipientDigest ?? intent.recipientKey.slice(0, 16);

  const recordLedger = async (
    outcome: DeliveryOutcome,
    providerMessageId?: string,
  ): Promise<void> => {
    await stores.ledger.appendAttempt(
      {
        id: `ldg_${crypto.randomUUID().replaceAll('-', '')}`,
        deliveryId: intent.deliveryId,
        notificationId: intent.notificationId,
        tenantKey: intent.tenantKey,
        recipientDigest: auditDigest,
        channel: intent.channel,
        entryKind: 'attempt',
        provider: 'provider' in outcome && outcome.provider ? outcome.provider : intent.provider,
        ...(providerMessageId
          ? { providerMessageId }
          : 'providerMessageId' in outcome && outcome.providerMessageId
          ? { providerMessageId: outcome.providerMessageId }
          : {}),
        ...('relayOrigin' in outcome && outcome.relayOrigin
          ? { relayOrigin: outcome.relayOrigin }
          : {}),
        ...('httpStatus' in outcome && outcome.httpStatus !== undefined
          ? { httpStatus: outcome.httpStatus }
          : {}),
        ...('segmentCount' in outcome && outcome.segmentCount !== undefined
          ? { segmentCount: outcome.segmentCount }
          : {}),
        outcomeStatus: outcome.status,
        ...('reasonCode' in outcome && outcome.reasonCode
          ? { reasonCode: outcome.reasonCode }
          : 'reason' in outcome
          ? { reasonCode: outcome.reason }
          : {}),
        attemptNumber,
        recordedAt: clock.now(),
      },
      signal,
    );
  };

  const settleTerminal = async (
    outcome: DeliveryOutcome,
    expectedVersion = intent.attemptVersion,
  ): Promise<void> => {
    await stores.outbox.settleIntent(
      {
        deliveryId: intent.deliveryId,
        leaseToken,
        expectedVersion,
        nextStatus: 'terminal',
        outcome,
        scrubPayload: true,
        now: clock.now(),
      },
      signal,
    );
    await recordLedger(outcome);
  };

  // 0. Check payload presence & deadline before any external lookups
  if (!intent.channelPayload) {
    await settleTerminal({ status: 'suppressed', reason: 'cancelled' });
    return;
  }
  if (Temporal.Instant.compare(now, intent.expiresAt) >= 0) {
    await settleTerminal({ status: 'suppressed', reason: 'ttl_expired' });
    return;
  }

  // 1. Erasure fence check (RFC 0021 §4.5.1)
  const erasedAt = await stores.outbox.getErasureFence(
    intent.tenantKey,
    intent.recipientKey,
    signal,
  );
  if (erasedAt && Temporal.Instant.compare(intent.createdAt, erasedAt) <= 0) {
    await settleTerminal({ status: 'suppressed', reason: 'cancelled' });
    return;
  }

  const adapter = deps.channelAdapterMap.get(intent.channel);
  if (!adapter) {
    await settleTerminal({
      status: 'invalid_config',
      provider: intent.provider,
      reasonCode: 'provider_unregistered',
      attribution: 'credential',
    });
    return;
  }

  // 2. Fail-closed live recipient authority verification (RFC 0021 §4.5.2)
  if (!deps.recipientAuthorityVerifier) {
    await settleTerminal({ status: 'suppressed', reason: 'authority_unavailable' });
    return;
  }
  let authResult: Awaited<ReturnType<RecipientAuthorityVerifierPort['verifyRecipientAuthority']>>;
  try {
    authResult = await deps.recipientAuthorityVerifier.verifyRecipientAuthority(
      {
        tenantKey: intent.tenantKey,
        owner: intent.recipientOwner,
        channel: intent.channel,
        now,
      },
      signal,
    );
  } catch {
    authResult = { authorized: false, reason: 'authority_unavailable' };
  }
  if (!authResult.authorized) {
    if (authResult.reason === 'authority_unavailable') {
      const deferralStep = Math.min(Math.max(0, Math.floor((intent.attemptVersion - 1) / 2)), 6);
      const delayMs = Math.min(300_000, deps.baseBackoffMs * Math.pow(2, deferralStep));
      const nextAttemptAt = now.add({ milliseconds: delayMs });
      if (Temporal.Instant.compare(nextAttemptAt, intent.expiresAt) < 0) {
        const outcome: DeliveryOutcome = {
          status: 'transient_error',
          provider: adapter.provider,
          reasonCode: 'authority_unavailable',
          retryAfter: Temporal.Duration.from({ milliseconds: delayMs }),
          holdScope: 'message',
        };
        await stores.outbox.settleIntent(
          {
            deliveryId: intent.deliveryId,
            leaseToken,
            expectedVersion: intent.attemptVersion,
            nextStatus: 'deferred',
            nextAttemptAt,
            outcome,
            now: clock.now(),
          },
          signal,
        );
        if (deferralStep === 0) await recordLedger(outcome);
        return;
      }
      await settleTerminal({ status: 'suppressed', reason: 'authority_unavailable' });
      return;
    }
    await settleTerminal({ status: 'suppressed', reason: 'session_or_grant_expired' });
    return;
  }

  // 3. Optional archive defense-in-depth (channel-scoped; defaults to push-only per RFC 0021 §4.5.2)
  if (
    intent.recipientOwner.type === 'principal' &&
    deps.archiveSuppressesChannels.includes(intent.channel)
  ) {
    const inboxItem = await stores.inbox.getById(
      {
        tenantKey: intent.tenantKey,
        principalId: intent.recipientOwner.principalId,
        recipientKey: intent.recipientKey,
      },
      intent.notificationId,
      signal,
    );
    if (inboxItem && inboxItem.archivedAt !== null && inboxItem.archivedAt !== undefined) {
      await settleTerminal({ status: 'suppressed', reason: 'notification_archived' });
      return;
    }
  }

  // 4. Live verified & versioned channel address resolution (RFC 0021 §4.5.2)
  if (!deps.channelAddressResolver) {
    await settleTerminal({ status: 'suppressed', reason: 'address_missing' });
    return;
  }
  const resolvedAddress = await deps.channelAddressResolver.resolveRecipientChannelAddress(
    {
      tenantKey: intent.tenantKey,
      owner: intent.recipientOwner,
      channel: intent.channel,
      now,
    },
    signal,
  );
  if (!resolvedAddress || resolvedAddress.address.trim().length === 0) {
    await settleTerminal({ status: 'suppressed', reason: 'address_missing' });
    return;
  }
  if (!resolvedAddress.verified) {
    await settleTerminal({ status: 'suppressed', reason: 'address_unverified' });
    return;
  }
  if (
    intent.recovery?.ownershipVersion !== undefined &&
    resolvedAddress.ownershipVersion !== intent.recovery.ownershipVersion
  ) {
    await settleTerminal({ status: 'suppressed', reason: 'ownership_changed' });
    return;
  }

  const recipientDigest = await computeCanonicalAddressDigest(
    intent.channel,
    resolvedAddress.address,
    deps.digestPepper,
  );
  auditDigest = recipientDigest.slice(0, 16);

  // 5. Hierarchical suppression check
  if (stores.suppressions) {
    const sup = await stores.suppressions.isSuppressed(
      {
        tenantKey: intent.tenantKey,
        channel: intent.channel,
        recipientDigest,
        category: intent.category,
      },
      signal,
    );
    if (sup) {
      await settleTerminal({ status: 'suppressed', reason: 'recipient_suppressed' });
      return;
    }
  }

  // 6. Quiet hours & tenant staffed-hours schedule evaluation
  const schedules: DeliveryWindowSchedule[] = [];
  if (intent.respectTenantSchedule && deps.tenantSchedule) {
    const ts = await deps.tenantSchedule.getStaffedHoursSchedule(
      intent.tenantKey,
      intent.category,
      signal,
    );
    if (ts) schedules.push(ts);
  }
  if (intent.respectQuietHours && intent.recipientOwner.type === 'principal') {
    const prefs = await stores.preferences.getPreferences(
      {
        tenantKey: intent.tenantKey,
        principalId: intent.recipientOwner.principalId,
        recipientKey: intent.recipientKey,
      },
      signal,
    );
    if (prefs?.quietHours?.enabled) {
      schedules.push(deps.buildQuietHoursSchedule(prefs.quietHours));
    }
  }
  if (schedules.length > 0) {
    const windowEval = evaluateDeliveryWindow({ now, schedules, expiresAt: intent.expiresAt });
    if (windowEval.state === 'invalid_schedule') {
      await settleTerminal({ status: 'suppressed', reason: 'schedule_invalid' });
      return;
    }
    if (windowEval.state === 'closed') {
      if (
        intent.deferOutsideWindow &&
        windowEval.nextOpenAt &&
        Temporal.Instant.compare(windowEval.nextOpenAt, intent.expiresAt) < 0
      ) {
        const outcome: DeliveryOutcome = { status: 'suppressed', reason: 'quiet_hours' };
        await stores.outbox.settleIntent(
          {
            deliveryId: intent.deliveryId,
            leaseToken,
            expectedVersion: intent.attemptVersion,
            nextStatus: 'deferred',
            nextAttemptAt: windowEval.nextOpenAt,
            outcome,
            now: clock.now(),
          },
          signal,
        );
        await recordLedger(outcome);
        return;
      }
      await settleTerminal({ status: 'suppressed', reason: 'quiet_hours' });
      return;
    }
  }

  // 7. Distributed tenant/provider wallet/quota hold check (does NOT burn retryBudgetUsed)
  if (stores.providerHolds) {
    const activeHold = await stores.providerHolds.checkHold(
      {
        tenantKey: intent.tenantKey,
        channel: intent.channel,
        provider: adapter.provider,
        routeIdentity: adapter.routeIdentity,
        now,
      },
      signal,
    );
    if (activeHold && Temporal.Instant.compare(activeHold.holdUntil, now) > 0) {
      if (Temporal.Instant.compare(activeHold.holdUntil, intent.expiresAt) >= 0) {
        await settleTerminal({ status: 'suppressed', reason: 'ttl_expired' });
        return;
      }
      const holdOutcome: DeliveryOutcome = {
        status: 'suppressed',
        reason: 'provider_wallet_hold',
      };
      if (stores.outbox.settleWalletHold) {
        await stores.outbox.settleWalletHold(
          {
            deliveryId: intent.deliveryId,
            leaseToken,
            expectedVersion: intent.attemptVersion,
            holdUntil: activeHold.holdUntil,
            outcome: holdOutcome,
            now: clock.now(),
          },
          signal,
        );
      } else {
        await stores.outbox.settleIntent(
          {
            deliveryId: intent.deliveryId,
            leaseToken,
            expectedVersion: intent.attemptVersion,
            nextStatus: 'deferred',
            nextAttemptAt: activeHold.holdUntil,
            outcome: holdOutcome,
            now: clock.now(),
          },
          signal,
        );
      }
      await recordLedger(holdOutcome);
      return;
    }
  }

  // 8. Scoped circuit breaker admission check
  const breakerScope = {
    provider: adapter.provider,
    credentialId: intent.credentialVersion,
    relayOrigin: adapter.routeIdentity,
  };
  let halfOpenLeaseToken: string | undefined;
  if (deps.circuitBreaker) {
    const admission = await deps.circuitBreaker.checkAdmission(breakerScope, now, signal);
    if (!admission.allowed) {
      const outcome: DeliveryOutcome = { status: 'suppressed', reason: 'circuit_open' };
      const retryAt = admission.retryAfter
        ? now.add(admission.retryAfter)
        : now.add({ seconds: 30 });
      if (
        Temporal.Instant.compare(retryAt, intent.expiresAt) < 0 &&
        retryBudgetUsed + 1 < intent.maxAttempts
      ) {
        await stores.outbox.settleIntent(
          {
            deliveryId: intent.deliveryId,
            leaseToken,
            expectedVersion: intent.attemptVersion,
            nextStatus: 'deferred',
            nextAttemptAt: retryAt,
            outcome,
            now: clock.now(),
          },
          signal,
        );
        await recordLedger(outcome);
        return;
      }
      await settleTerminal(outcome);
      return;
    }
    halfOpenLeaseToken = admission.halfOpenLeaseToken;
  }

  // 9. DeliveryRecoveryRecord replay gate (prevents cross-route failover & expired-window duplicates)
  const requestFingerprint = await sha256Hex(
    JSON.stringify([intent.tenantKey, intent.channel, recipientDigest, intent.channelPayload]),
  );
  if (intent.recovery) {
    const rec = intent.recovery;
    const deadlineOk = rec.idempotencyRetryDeadline !== undefined &&
      Temporal.Instant.compare(now, rec.idempotencyRetryDeadline) < 0;
    const canReplay = intent.allowAmbiguousRetry &&
      rec.retryPolicy === 'same_idempotency_key_only' &&
      rec.routeIdentity === adapter.routeIdentity &&
      rec.requestFingerprint === requestFingerprint &&
      deadlineOk;
    if (!canReplay) {
      const quarantinedOutcome: DeliveryOutcome = {
        status: 'ambiguous_outcome',
        provider: rec.provider,
        reasonCode: 'conflict_unverified',
        retryPolicy: 'manual_or_webhook_only',
        ...(rec.providerMessageId ? { providerMessageId: rec.providerMessageId } : {}),
        ...(rec.clientMessageId ? { clientMessageId: rec.clientMessageId } : {}),
      };
      await stores.outbox.settleIntent(
        {
          deliveryId: intent.deliveryId,
          leaseToken,
          expectedVersion: intent.attemptVersion,
          nextStatus: 'ambiguous',
          outcome: quarantinedOutcome,
          recovery: { ...rec, retryPolicy: 'manual_or_webhook_only' },
          scrubPayload: false,
          now: clock.now(),
        },
        signal,
      );
      await recordLedger(quarantinedOutcome);
      return;
    }
  }

  // Derive bounded <= 64 char outbound Idempotency-Key.
  // Reuse identical key across ambiguous retries; rotate after pre-handoff 402 wallet holds
  // so providers that cache 4xx rejections (e.g. Bird) re-evaluate after wallet top-up.
  const baseKeyHash = (await sha256Hex(`${intent.deliveryId}:${intent.idempotencyKey}`)).slice(
    0,
    44,
  );
  const wasPreHandoffHold = !intent.recovery &&
    ((intent.lastOutcome?.status === 'transient_error' &&
      intent.lastOutcome.holdScope === 'tenant_provider') ||
      (intent.lastOutcome?.status === 'suppressed' &&
        intent.lastOutcome.reason === 'provider_wallet_hold'));
  const outboundIdempotencyKey = wasPreHandoffHold
    ? `ntf_${baseKeyHash}_h${attemptNumber}`
    : `ntf_${baseKeyHash}`;

  // 10. Pre-send durability barrier (leased -> sending; store enforces erasure fence inside tx!)
  const sendingNow = clock.now();
  if (Temporal.Instant.compare(sendingNow, intent.expiresAt) >= 0) {
    await settleTerminal({ status: 'suppressed', reason: 'ttl_expired' });
    return;
  }
  const sendingMark = await stores.outbox.markIntentSending(
    intent.deliveryId,
    leaseToken,
    intent.attemptVersion,
    sendingNow,
    signal,
  );
  if (!sendingMark.ok || !sendingMark.intent) {
    return;
  }
  const sendingVersion = sendingMark.intent.attemptVersion;

  // 11. Dispatch over Layer 2 channel bridge
  const deliverRes = adapter.channel === 'email'
    ? await adapter.deliver(
      {
        tenantKey: intent.tenantKey,
        idempotencyKey: outboundIdempotencyKey,
        recipientAddress: resolvedAddress.address,
        ...(resolvedAddress.displayName
          ? { recipientDisplayName: resolvedAddress.displayName }
          : {}),
        projection: intent.channelPayload as EmailProjection,
        ...(resolvedAddress.locale ?? intent.locale
          ? { locale: intent.locale ?? resolvedAddress.locale }
          : {}),
        expiresAt: intent.expiresAt,
      },
      signal,
    )
    : await adapter.deliver(
      {
        tenantKey: intent.tenantKey,
        idempotencyKey: outboundIdempotencyKey,
        recipientAddress: resolvedAddress.address,
        projection: intent.channelPayload as SmsProjection,
        expiresAt: intent.expiresAt,
      },
      signal,
    );

  const settledNow = clock.now();
  const { outcome } = deliverRes;

  // 12. Settle outcome
  if (outcome.status === 'accepted') {
    if (deps.circuitBreaker) {
      await deps.circuitBreaker.recordSuccess(breakerScope, settledNow, halfOpenLeaseToken, signal);
    }
    if (stores.messageCorrelations && deliverRes.providerMessageId) {
      await stores.messageCorrelations.recordCorrelation(
        {
          provider: deliverRes.provider,
          providerAccountId: deriveProviderAccountId(deliverRes.routeIdentity),
          providerMessageId: deliverRes.providerMessageId,
          tenantKey: intent.tenantKey,
          channel: intent.channel,
          notificationId: intent.notificationId,
          deliveryId: intent.deliveryId,
          category: intent.category,
          recipientDigest,
          createdAt: settledNow,
        },
        signal,
      );
    }
    await stores.outbox.settleIntent(
      {
        deliveryId: intent.deliveryId,
        leaseToken,
        expectedVersion: sendingVersion,
        nextStatus: 'accepted',
        outcome,
        scrubPayload: true,
        now: settledNow,
      },
      signal,
    );
    await recordLedger(outcome, deliverRes.providerMessageId);
    return;
  }

  if (outcome.status === 'transient_error' && outcome.holdScope === 'tenant_provider') {
    const holdMs = outcome.retryAfter
      ? Math.max(1_000, Math.ceil(outcome.retryAfter.total({ unit: 'milliseconds' })))
      : deps.defaultWalletHoldMs;
    const holdUntil = settledNow.add({ milliseconds: holdMs });
    if (stores.providerHolds) {
      await stores.providerHolds.setHold(
        {
          tenantKey: intent.tenantKey,
          channel: intent.channel,
          provider: deliverRes.provider,
          routeIdentity: deliverRes.routeIdentity,
          reasonCode: outcome.reasonCode === 'quota_exhausted'
            ? 'quota_exhausted'
            : 'wallet_exhausted',
          holdUntil,
          updatedAt: settledNow,
        },
        signal,
      );
    }
    if (Temporal.Instant.compare(holdUntil, intent.expiresAt) >= 0) {
      await settleTerminal({ status: 'suppressed', reason: 'ttl_expired' }, sendingVersion);
      return;
    }
    if (stores.outbox.settleWalletHold) {
      await stores.outbox.settleWalletHold(
        {
          deliveryId: intent.deliveryId,
          leaseToken,
          expectedVersion: sendingVersion,
          holdUntil,
          outcome,
          now: settledNow,
        },
        signal,
      );
    } else {
      await stores.outbox.settleIntent(
        {
          deliveryId: intent.deliveryId,
          leaseToken,
          expectedVersion: sendingVersion,
          nextStatus: 'deferred',
          nextAttemptAt: holdUntil,
          outcome,
          now: settledNow,
        },
        signal,
      );
    }
    await recordLedger(outcome);
    return;
  }

  if (outcome.status === 'rate_limited' || outcome.status === 'transient_error') {
    const backoffMs = outcome.retryAfter
      ? Math.max(1_000, Math.ceil(outcome.retryAfter.total({ unit: 'milliseconds' })))
      : deps.baseBackoffMs * Math.pow(2, Math.min(retryBudgetUsed, 6));
    const nextAttemptAt = settledNow.add({ milliseconds: backoffMs });
    const canRetry = retryBudgetUsed + 1 < intent.maxAttempts &&
      Temporal.Instant.compare(nextAttemptAt, intent.expiresAt) < 0;
    await stores.outbox.settleIntent(
      {
        deliveryId: intent.deliveryId,
        leaseToken,
        expectedVersion: sendingVersion,
        nextStatus: canRetry ? 'deferred' : 'terminal',
        ...(canRetry ? { nextAttemptAt } : {}),
        outcome,
        scrubPayload: !canRetry,
        now: settledNow,
      },
      signal,
    );
    await recordLedger(outcome);
    return;
  }

  if (outcome.status === 'ambiguous_outcome') {
    const firstHandoffAt = intent.recovery?.firstHandoffAt ?? sendingNow;
    const windowDuration = outcome.idempotencyWindow ?? deliverRes.idempotencyWindow;
    const idempotencyRetryDeadline = intent.recovery?.idempotencyRetryDeadline ??
      (windowDuration ? firstHandoffAt.add(windowDuration) : undefined);
    const retryPolicy = outcome.retryPolicy ?? 'manual_or_webhook_only';
    const recovery: DeliveryRecoveryRecord = {
      routeIdentity: deliverRes.routeIdentity,
      provider: deliverRes.provider,
      requestFingerprint,
      ...(resolvedAddress.ownershipVersion
        ? { ownershipVersion: resolvedAddress.ownershipVersion }
        : {}),
      firstHandoffAt,
      ...(idempotencyRetryDeadline ? { idempotencyRetryDeadline } : {}),
      retryPolicy,
      ...(outcome.providerMessageId ? { providerMessageId: outcome.providerMessageId } : {}),
      ...(outcome.clientMessageId ? { clientMessageId: outcome.clientMessageId } : {}),
    };
    const nextAttemptAt = settledNow.add({
      milliseconds: deps.baseBackoffMs * Math.pow(2, Math.min(retryBudgetUsed, 6)),
    });
    const canRetry = intent.allowAmbiguousRetry &&
      retryPolicy === 'same_idempotency_key_only' &&
      idempotencyRetryDeadline !== undefined &&
      Temporal.Instant.compare(nextAttemptAt, idempotencyRetryDeadline) < 0 &&
      Temporal.Instant.compare(nextAttemptAt, intent.expiresAt) < 0 &&
      retryBudgetUsed + 1 < intent.maxAttempts;

    await stores.outbox.settleIntent(
      {
        deliveryId: intent.deliveryId,
        leaseToken,
        expectedVersion: sendingVersion,
        nextStatus: canRetry ? 'deferred' : 'ambiguous',
        ...(canRetry ? { nextAttemptAt } : {}),
        outcome,
        recovery,
        scrubPayload: false,
        now: settledNow,
      },
      signal,
    );
    await recordLedger(outcome, outcome.providerMessageId);
    return;
  }

  // invalid_config / invalid_target / payload_too_large / suppressed
  if (
    outcome.status === 'invalid_config' && outcome.attribution === 'credential' &&
    deps.circuitBreaker
  ) {
    await deps.circuitBreaker.recordCredentialFailure(
      breakerScope,
      1,
      settledNow,
      halfOpenLeaseToken,
      signal,
    );
  }
  await settleTerminal(outcome, sendingVersion);
}
