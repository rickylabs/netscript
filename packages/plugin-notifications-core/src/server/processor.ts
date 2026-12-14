/**
 * Background processor implementing the four Doctrine-08 supervised loops:
 * 1. `outbox.deliver` (lease-fenced `leased -> sending -> settled` crash-safe delivery + breaker + CAS endpoint transitions)
 * 2. `fanout.expand` (chunked topic fan-out + pending unit-of-work reconciliation)
 * 3. `snooze.resurface` (CAS due snooze resurfacing + SSE publish)
 * 4. `retention.prune` (bounded inbox & ledger pruning)
 *
 * @module
 */

import type { RegisteredChannelAdapter } from '../channels/mod.ts';
import {
  computeClampedPushTtl,
  type DeliveryOutcome,
  type DeliveryWindowSchedule,
  evaluateDeliveryWindow,
} from '../domain/delivery/mod.ts';
import { type DeliveryIntentRecord, isAddressChannelDeliveryIntent } from '../domain/target/mod.ts';
import type { NotificationClockPort, RegisteredPushProvider } from '../ports/providers/mod.ts';
import {
  type NotificationCircuitBreakerPort,
  type RecipientAuthorityVerifierPort,
  type RecipientChannelAddressResolverPort,
  sha256Hex,
  type TargetAuthorityVerifierPort,
  type TenantSchedulePort,
} from '../ports/security/mod.ts';
import type { NotificationStores } from '../ports/stores/mod.ts';
import { DEFAULT_WALLET_HOLD_MS, processAddressChannelIntent } from './address-channel-delivery.ts';
import type { InboxEventPublisherPort } from './gateway.ts';
import { createNotificationsTelemetry, type NotificationsTelemetry } from './telemetry.ts';

/** Options constructing {@linkcode createNotificationProcessor}. */
export interface CreateNotificationProcessorOptions {
  readonly stores: NotificationStores;
  readonly providers: readonly RegisteredPushProvider[];
  /** Optional registered Layer 2 address-channel adapters (`email`, `sms`, at most one per channel). */
  readonly channelAdapters?: readonly RegisteredChannelAdapter[];
  readonly clock: NotificationClockPort;
  readonly authorityVerifier: TargetAuthorityVerifierPort;
  /** Optional live recipient authority verifier required when processing `email` / `sms` intents. */
  readonly recipientAuthorityVerifier?: RecipientAuthorityVerifierPort;
  /** Optional live verified address resolver required when processing `email` / `sms` intents. */
  readonly channelAddressResolver?: RecipientChannelAddressResolverPort;
  /** Optional HMAC digest pepper matching webhook verifiers for address suppression/correlation digests. */
  readonly digestPepper?: string;
  /** Default tenant/provider wallet-hold duration in ms when `Retry-After` is absent (default `900_000`). */
  readonly defaultWalletHoldMs?: number;
  /** Channels whose pending intents are suppressed when the inbox item is archived (default `['push']`). */
  readonly archiveSuppressesChannels?: readonly ('push' | 'email' | 'sms')[];
  readonly circuitBreaker?: NotificationCircuitBreakerPort;
  readonly tenantSchedule?: TenantSchedulePort;
  readonly eventPublisher?: InboxEventPublisherPort;
  readonly telemetry?: NotificationsTelemetry;
  /** Maximum concurrent in-flight push dispatches per batch (default `10`). */
  readonly maxInFlightDeliveries?: number;
  /** Intent lease duration in milliseconds (default `60_000`, exceeding worst-case provider send). */
  readonly leaseDurationMs?: number;
  /** Base exponential backoff delay in milliseconds (default `5_000`). */
  readonly baseBackoffMs?: number;
  /** Optional structured logger for isolated intent/loop error reporting. */
  readonly logger?: {
    readonly warn: (message: string, meta?: Readonly<Record<string, unknown>>) => void;
  };
  /** Optional topic fan-out dispatcher invoked per subscriber during `fanout.expand`. */
  readonly onFanoutSubscriber?: (
    input: {
      readonly tenantKey: string;
      readonly principalId: string;
      readonly notificationId: string;
      readonly idempotencyKey: string;
      readonly payloadJson: string;
      readonly originatedAt: Temporal.Instant;
    },
    signal?: AbortSignal,
  ) => Promise<void>;
  /** Retention window for inbox & ledger pruning (default 90 days in hours). */
  readonly retentionHours?: number;
}

/** Supervised notification processor with single-tick testability and start/stop lifecycle. */
export interface NotificationProcessor {
  readonly deliverDueBatch: (
    limit?: number,
    signal?: AbortSignal,
  ) => Promise<{ readonly processed: number; readonly reapedAmbiguous: number }>;
  readonly expandFanoutBatch: (
    limit?: number,
    signal?: AbortSignal,
  ) => Promise<{ readonly reconciled: number; readonly expandedSubscribers: number }>;
  readonly resurfaceDueSnoozes: (
    limit?: number,
    signal?: AbortSignal,
  ) => Promise<{ readonly resurfaced: number }>;
  readonly pruneRetention: (
    limit?: number,
    signal?: AbortSignal,
  ) => Promise<{ readonly inboxDeleted: number; readonly ledgerDeleted: number }>;
  readonly start: (intervalMs?: number) => void;
  readonly stop: (drainTimeoutMs?: number) => Promise<void>;
}

function buildQuietHoursSchedule(
  qh: {
    readonly enabled: boolean;
    readonly timeZone: string;
    readonly startTime: string;
    readonly endTime: string;
    readonly daysOfWeek: readonly (1 | 2 | 3 | 4 | 5 | 6 | 7)[];
  },
): DeliveryWindowSchedule {
  // Quiet hours suppress ONLY on the listed `daysOfWeek` during `[startTime, endTime)`.
  // Every non-quiet day remains open 24h (`00:00`..`24:00`). Overnight quiet windows
  // (`startTime > endTime`) suppress `[startTime, 24:00)` on day `d` and `[00:00, endTime)`
  // on the following ISO day `next(d)`.
  const quietDays = new Set<number>(qh.daysOfWeek);
  const allDays: readonly (1 | 2 | 3 | 4 | 5 | 6 | 7)[] = [1, 2, 3, 4, 5, 6, 7];
  const overnight = qh.startTime > qh.endTime;
  const sameTime = qh.startTime === qh.endTime;
  const openIntervals: {
    readonly dayOfWeek: 1 | 2 | 3 | 4 | 5 | 6 | 7;
    readonly startTime: string;
    readonly endTime: string;
  }[] = [];

  for (const d of allDays) {
    const prevDay = d === 1 ? 7 : ((d - 1) as 1 | 2 | 3 | 4 | 5 | 6 | 7);
    const quietToday = quietDays.has(d);
    const quietCarryoverFromPrev = overnight && quietDays.has(prevDay);

    if (sameTime) {
      if (!quietToday) {
        openIntervals.push({ dayOfWeek: d, startTime: '00:00', endTime: '24:00' });
      }
      continue;
    }

    if (!overnight) {
      // Same-day quiet window `[startTime, endTime)` on `d`
      if (!quietToday) {
        openIntervals.push({ dayOfWeek: d, startTime: '00:00', endTime: '24:00' });
      } else {
        if (qh.startTime > '00:00') {
          openIntervals.push({ dayOfWeek: d, startTime: '00:00', endTime: qh.startTime });
        }
        if (qh.endTime < '24:00') {
          openIntervals.push({ dayOfWeek: d, startTime: qh.endTime, endTime: '24:00' });
        }
      }
    } else {
      // Overnight quiet window: blocked `[00:00, endTime)` if prevDay quiet, and `[startTime, 24:00)` if today quiet
      const openStart = quietCarryoverFromPrev ? qh.endTime : '00:00';
      const openEnd = quietToday ? qh.startTime : '24:00';
      if (openStart < openEnd) {
        openIntervals.push({ dayOfWeek: d, startTime: openStart, endTime: openEnd });
      }
    }
  }

  return {
    timeZone: qh.timeZone,
    openIntervals,
  };
}

/** Create the supervised four-loop notification background processor. */
export function createNotificationProcessor(
  options: CreateNotificationProcessorOptions,
): NotificationProcessor {
  const {
    stores,
    providers,
    channelAdapters = [],
    clock,
    authorityVerifier,
    recipientAuthorityVerifier,
    channelAddressResolver,
    digestPepper,
    defaultWalletHoldMs = DEFAULT_WALLET_HOLD_MS,
    archiveSuppressesChannels = ['push'],
    circuitBreaker,
    tenantSchedule,
    eventPublisher,
    telemetry = createNotificationsTelemetry(),
    maxInFlightDeliveries = 10,
    leaseDurationMs = 60_000,
    baseBackoffMs = 5_000,
    logger,
    onFanoutSubscriber,
    retentionHours = 90 * 24,
  } = options;

  const channelAdapterMap = new Map<'email' | 'sms', RegisteredChannelAdapter>();
  for (const adapter of channelAdapters) {
    if (channelAdapterMap.has(adapter.channel)) {
      throw new RangeError(
        `Duplicate channel adapter registered for "${adapter.channel}". At most one adapter per channel is allowed.`,
      );
    }
    channelAdapterMap.set(adapter.channel, adapter);
  }

  const providerMap = new Map<string, RegisteredPushProvider>();
  const versionedProviderMap = new Map<string, RegisteredPushProvider>();
  for (const p of providers) {
    providerMap.set(p.provider, p);
    if (p.credentialVersion) {
      versionedProviderMap.set(`${p.provider}:${p.credentialVersion}`, p);
    }
  }
  let loopController: AbortController | null = null;
  let activeLoopPromise: Promise<void> | null = null;

  async function processSingleIntent(
    intent: DeliveryIntentRecord,
    signal?: AbortSignal,
  ): Promise<void> {
    if (isAddressChannelDeliveryIntent(intent)) {
      await processAddressChannelIntent(
        intent,
        {
          stores,
          channelAdapterMap,
          clock,
          recipientAuthorityVerifier,
          channelAddressResolver,
          circuitBreaker,
          tenantSchedule,
          baseBackoffMs,
          defaultWalletHoldMs,
          archiveSuppressesChannels,
          digestPepper,
          buildQuietHoursSchedule,
        },
        signal,
      );
      return;
    }
    const leaseToken = intent.leaseToken;
    if (!leaseToken) return;
    const now = clock.now();
    const attemptNumber = intent.attemptCount + 1;

    const recordLedger = async (outcome: DeliveryOutcome, ttlSeconds?: number): Promise<void> => {
      const recipientDigest = await sha256Hex(`${intent.tenantKey}:${intent.bindingId}`);
      await stores.ledger.appendAttempt(
        {
          id: `ldg_${crypto.randomUUID().replaceAll('-', '')}`,
          deliveryId: intent.deliveryId,
          notificationId: intent.notificationId,
          tenantKey: intent.tenantKey,
          recipientDigest: recipientDigest.slice(0, 16),
          channel: 'push',
          provider: intent.provider,
          ...('relayOrigin' in outcome && outcome.relayOrigin
            ? { relayOrigin: outcome.relayOrigin }
            : {}),
          ...('httpStatus' in outcome && outcome.httpStatus !== undefined
            ? { httpStatus: outcome.httpStatus }
            : {}),
          outcomeStatus: outcome.status,
          ...('reasonCode' in outcome && outcome.reasonCode
            ? { reasonCode: outcome.reasonCode }
            : 'reason' in outcome
            ? { reasonCode: outcome.reason }
            : {}),
          ...(ttlSeconds !== undefined ? { ttlSeconds } : {}),
          attemptNumber,
          recordedAt: clock.now(),
        },
        signal,
      );
    };

    const settleTerminal = async (outcome: DeliveryOutcome, ttlSeconds?: number): Promise<void> => {
      await stores.outbox.settleIntent(
        {
          deliveryId: intent.deliveryId,
          leaseToken,
          expectedVersion: intent.attemptVersion,
          nextStatus: 'terminal',
          outcome,
          now: clock.now(),
        },
        signal,
      );
      await recordLedger(outcome, ttlSeconds);
    };

    // 1. Revalidate binding activity and endpoint generation (A-B4).
    // Note: session-refresh bumps `binding.version` without revoking the binding; live authority
    // verification below enforces authorization while generation pinning isolates recycled tokens.
    const binding = await stores.targets.getBindingById(intent.tenantKey, intent.bindingId, signal);
    const endpoint = await stores.targets.getEndpointById(
      intent.tenantKey,
      intent.endpointId,
      signal,
    );
    if (
      !binding ||
      binding.status !== 'active' ||
      binding.endpointId !== intent.endpointId ||
      binding.endpointGeneration !== intent.endpointGeneration ||
      !endpoint ||
      endpoint.generation !== intent.endpointGeneration ||
      (endpoint.status !== 'active' && endpoint.status !== 'probation')
    ) {
      await settleTerminal({ status: 'suppressed', reason: 'session_or_grant_expired' });
      return;
    }

    // 2. Authoritative live authority check (fail-closed, A-B6)
    let authResult: Awaited<ReturnType<TargetAuthorityVerifierPort['verifyBindingAuthority']>>;
    try {
      authResult = await authorityVerifier.verifyBindingAuthority(binding, now, signal);
    } catch {
      authResult = { authorized: false, reason: 'authority_unavailable' };
    }
    if (!authResult.authorized) {
      // M2: Transient authority outages defer with exponential backoff until expiresAt (never
      // sending unauthorized and never permanently dropping pushes as session_or_grant_expired).
      if (authResult.reason === 'authority_unavailable') {
        // `attemptVersion` advances on every lease+settle cycle even before `markIntentSending`,
        // so derive the backoff step from it to guarantee genuine exponential backoff.
        const deferralStep = Math.min(Math.max(0, Math.floor((intent.attemptVersion - 1) / 2)), 6);
        const delayMs = Math.min(300_000, baseBackoffMs * Math.pow(2, deferralStep));
        const nextAttemptAt = now.add({ milliseconds: delayMs });
        if (Temporal.Instant.compare(nextAttemptAt, intent.expiresAt) < 0) {
          const outcome: DeliveryOutcome = {
            status: 'transient_error',
            provider: intent.provider,
            reasonCode: 'authority_unavailable',
            retryAfter: Temporal.Duration.from({ milliseconds: delayMs }),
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
          // Record the initial outage deferral in the ledger without spamming on repeat retries
          if (deferralStep === 0) {
            await recordLedger(outcome);
          }
          return;
        }
        await settleTerminal({ status: 'suppressed', reason: 'authority_unavailable' });
        return;
      }
      await stores.targets.revokeBinding(intent.tenantKey, binding.id, now, signal);
      await settleTerminal({ status: 'suppressed', reason: 'session_or_grant_expired' });
      return;
    }

    // 2b. Defense-in-depth (#2908): if the corresponding inbox item was archived before send
    // (including intents already leased or deferred under a custom store), suppress immediately.
    let principalRecipientKey: string | undefined;
    if (binding.owner.type === 'principal') {
      principalRecipientKey = await sha256Hex(
        `${intent.tenantKey}:principal:${binding.owner.principalId}`,
      );
      const inboxItem = await stores.inbox.getById(
        {
          tenantKey: intent.tenantKey,
          principalId: binding.owner.principalId,
          recipientKey: principalRecipientKey,
        },
        intent.notificationId,
        signal,
      );
      if (inboxItem && inboxItem.archivedAt !== null && inboxItem.archivedAt !== undefined) {
        await settleTerminal({ status: 'suppressed', reason: 'notification_archived' });
        return;
      }
    }

    // 3. Evaluate schedules (tenant staffed hours x recipient quiet hours)
    const schedules: DeliveryWindowSchedule[] = [];
    if (intent.respectTenantSchedule && tenantSchedule) {
      const ts = await tenantSchedule.getStaffedHoursSchedule(intent.tenantKey, undefined, signal);
      if (ts) schedules.push(ts);
    }
    if (intent.respectQuietHours && binding.owner.type === 'principal') {
      const recipientKey = principalRecipientKey ?? await sha256Hex(
        `${intent.tenantKey}:principal:${binding.owner.principalId}`,
      );
      const prefs = await stores.preferences.getPreferences(
        { tenantKey: intent.tenantKey, principalId: binding.owner.principalId, recipientKey },
        signal,
      );
      if (prefs?.quietHours?.enabled) {
        schedules.push(buildQuietHoursSchedule(prefs.quietHours));
      }
    }

    const windowEval = evaluateDeliveryWindow({
      now,
      schedules,
      expiresAt: intent.expiresAt,
    });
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

    // 4. Compute clamped TTL against immutable deadline, windowEnd, and live authority expiry
    const ttlResult = computeClampedPushTtl({
      now,
      expiresAt: intent.expiresAt,
      windowEnd: windowEval.windowEnd,
      authorityExpiresAt: authResult.effectiveExpiresAt,
      transitSkewAllowanceSeconds: intent.transitSkewAllowanceSeconds,
    });
    if (!ttlResult.ok) {
      await settleTerminal({ status: 'suppressed', reason: 'ttl_expired' });
      return;
    }

    const provider = versionedProviderMap.get(`${intent.provider}:${endpoint.credentialVersion}`) ??
      providerMap.get(intent.provider);
    if (!provider) {
      await settleTerminal({
        status: 'invalid_config',
        provider: intent.provider,
        reasonCode: 'provider_unregistered',
        attribution: 'credential',
      });
      return;
    }

    // 5. Check scoped circuit breaker before crossing pre-send durability barrier
    const relayOrigin = typeof endpoint.address === 'object' &&
        endpoint.address !== null &&
        'endpoint' in endpoint.address &&
        typeof (endpoint.address as { readonly endpoint?: unknown }).endpoint === 'string'
      ? (() => {
        try {
          return new URL((endpoint.address as { readonly endpoint: string }).endpoint).origin;
        } catch {
          return intent.provider;
        }
      })()
      : intent.provider;

    const breakerScope = {
      provider: intent.provider,
      credentialId: endpoint.credentialVersion,
      relayOrigin,
    };
    let halfOpenLeaseToken: string | undefined;
    if (circuitBreaker) {
      const admission = await circuitBreaker.checkAdmission(breakerScope, now, signal);
      if (!admission.allowed) {
        const outcome: DeliveryOutcome = { status: 'suppressed', reason: 'circuit_open' };
        const retryAt = admission.retryAfter
          ? now.add(admission.retryAfter)
          : now.add({ seconds: 30 });
        if (
          Temporal.Instant.compare(retryAt, intent.expiresAt) < 0 &&
          attemptNumber < intent.maxAttempts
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
          await recordLedger(outcome, ttlResult.ttlSeconds);
          return;
        }
        await settleTerminal(outcome, ttlResult.ttlSeconds);
        return;
      }
      halfOpenLeaseToken = admission.halfOpenLeaseToken;
    }

    // 6. Re-sample fresh clock after authority/store/breaker I/O before crossing pre-send barrier (S-H8)
    const sendingNow = clock.now();
    const freshTtl = computeClampedPushTtl({
      now: sendingNow,
      expiresAt: intent.expiresAt,
      windowEnd: windowEval.windowEnd,
      authorityExpiresAt: authResult.effectiveExpiresAt,
      transitSkewAllowanceSeconds: intent.transitSkewAllowanceSeconds,
    });
    if (!freshTtl.ok) {
      await settleTerminal({ status: 'suppressed', reason: 'ttl_expired' });
      return;
    }

    // Pre-send durability barrier: leased -> sending BEFORE network dispatch (A-B2)
    const sendingMark = await stores.outbox.markIntentSending(
      intent.deliveryId,
      leaseToken,
      intent.attemptVersion,
      sendingNow,
      signal,
    );
    if (!sendingMark.ok || !sendingMark.intent) {
      return; // Lease lost before dispatch
    }
    const sendingVersion = sendingMark.intent.attemptVersion;
    const attemptStartedAt = clock.now();

    // 7. Execute provider dispatch
    const outcome = await telemetry.tracePushAttempt(
      {
        provider: intent.provider,
        deliveryId: intent.deliveryId,
        attemptNumber,
        ttlSeconds: freshTtl.ttlSeconds,
      },
      () =>
        provider.sendUnknown(
          {
            deliveryId: intent.deliveryId,
            idempotencyKey: intent.idempotencyKey,
            address: endpoint.address,
            endpointGeneration: endpoint.generation,
            credentialVersion: endpoint.credentialVersion,
            payload: intent.payload,
            ttlSeconds: freshTtl.ttlSeconds,
            effectiveDeadline: freshTtl.effectiveDeadline,
            urgency: intent.urgency,
            ...(intent.collapseKey ? { collapseKey: intent.collapseKey } : {}),
            ...(intent.correlationId ? { correlationId: intent.correlationId } : {}),
          },
          signal,
        ),
    );

    const settledNow = clock.now();

    // 8. Apply CAS endpoint transitions & scoped circuit breaker updates
    if (outcome.status === 'accepted') {
      await stores.targets.applyEndpointOutcome(
        {
          tenantKey: intent.tenantKey,
          endpointId: endpoint.id,
          expectedGeneration: endpoint.generation,
          event: { type: 'accepted', attemptStartedAt },
          now: settledNow,
        },
        signal,
      );
      if (circuitBreaker) {
        const res = await circuitBreaker.recordSuccess(
          breakerScope,
          settledNow,
          halfOpenLeaseToken,
          signal,
        );
        if (res.transitionedFromOpen) {
          // S-M2: Restore probation endpoints strictly within the recovered breaker's full scope
          await stores.targets.restoreProbationEndpoints(
            '*',
            intent.provider,
            endpoint.credentialVersion,
            settledNow,
            signal,
            relayOrigin,
          );
        }
      }
      await stores.outbox.settleIntent(
        {
          deliveryId: intent.deliveryId,
          leaseToken,
          expectedVersion: sendingVersion,
          nextStatus: 'accepted',
          outcome,
          now: settledNow,
        },
        signal,
      );
      await recordLedger(outcome, ttlResult.ttlSeconds);
      return;
    }

    if (outcome.status === 'unregistered') {
      await stores.targets.applyEndpointOutcome(
        {
          tenantKey: intent.tenantKey,
          endpointId: endpoint.id,
          expectedGeneration: endpoint.generation,
          event: { type: 'unregistered' },
          now: settledNow,
        },
        signal,
      );
      await stores.outbox.settleIntent(
        {
          deliveryId: intent.deliveryId,
          leaseToken,
          expectedVersion: sendingVersion,
          nextStatus: 'terminal',
          outcome,
          now: settledNow,
        },
        signal,
      );
      await recordLedger(outcome, ttlResult.ttlSeconds);
      return;
    }

    if (outcome.status === 'probation') {
      await stores.targets.applyEndpointOutcome(
        {
          tenantKey: intent.tenantKey,
          endpointId: endpoint.id,
          expectedGeneration: endpoint.generation,
          event: { type: 'bare_404' },
          now: settledNow,
        },
        signal,
      );
      await stores.outbox.settleIntent(
        {
          deliveryId: intent.deliveryId,
          leaseToken,
          expectedVersion: sendingVersion,
          nextStatus: 'terminal',
          outcome,
          now: settledNow,
        },
        signal,
      );
      await recordLedger(outcome, ttlResult.ttlSeconds);
      return;
    }

    if (outcome.status === 'invalid_target' || outcome.status === 'invalid_config') {
      if (outcome.attribution === 'target') {
        await stores.targets.applyEndpointOutcome(
          {
            tenantKey: intent.tenantKey,
            endpointId: endpoint.id,
            expectedGeneration: endpoint.generation,
            event: { type: 'target_invalid' },
            now: settledNow,
          },
          signal,
        );
      } else if (outcome.attribution === 'credential' && circuitBreaker) {
        const activeCount = await stores.targets.countActiveEndpointsForCredential(
          intent.provider,
          endpoint.credentialVersion,
          signal,
        );
        await circuitBreaker.recordCredentialFailure(
          breakerScope,
          activeCount,
          settledNow,
          halfOpenLeaseToken,
          signal,
        );
      }
      await stores.outbox.settleIntent(
        {
          deliveryId: intent.deliveryId,
          leaseToken,
          expectedVersion: sendingVersion,
          nextStatus: 'terminal',
          outcome,
          now: settledNow,
        },
        signal,
      );
      await recordLedger(outcome, ttlResult.ttlSeconds);
      return;
    }

    if (outcome.status === 'rate_limited' || outcome.status === 'transient_error') {
      const backoffMs = outcome.retryAfter
        ? Math.max(1_000, Math.ceil(outcome.retryAfter.total({ unit: 'milliseconds' })))
        : baseBackoffMs * Math.pow(2, Math.min(attemptNumber - 1, 6));
      const nextAttemptAt = settledNow.add({ milliseconds: backoffMs });
      const canRetry = attemptNumber < intent.maxAttempts &&
        Temporal.Instant.compare(nextAttemptAt, intent.expiresAt) < 0;
      await stores.outbox.settleIntent(
        {
          deliveryId: intent.deliveryId,
          leaseToken,
          expectedVersion: sendingVersion,
          nextStatus: canRetry ? 'deferred' : 'terminal',
          ...(canRetry ? { nextAttemptAt } : {}),
          outcome,
          now: settledNow,
        },
        signal,
      );
      await recordLedger(outcome, ttlResult.ttlSeconds);
      return;
    }

    if (outcome.status === 'ambiguous_outcome') {
      const canRetry = intent.allowAmbiguousRetry && attemptNumber < intent.maxAttempts;
      const nextAttemptAt = settledNow.add({
        milliseconds: baseBackoffMs * Math.pow(2, Math.min(attemptNumber - 1, 6)),
      });
      await stores.outbox.settleIntent(
        {
          deliveryId: intent.deliveryId,
          leaseToken,
          expectedVersion: sendingVersion,
          nextStatus: canRetry && Temporal.Instant.compare(nextAttemptAt, intent.expiresAt) < 0
            ? 'deferred'
            : 'ambiguous',
          ...(canRetry ? { nextAttemptAt } : {}),
          outcome,
          now: settledNow,
        },
        signal,
      );
      await recordLedger(outcome, ttlResult.ttlSeconds);
      return;
    }

    // payload_too_large / suppressed
    await stores.outbox.settleIntent(
      {
        deliveryId: intent.deliveryId,
        leaseToken,
        expectedVersion: sendingVersion,
        nextStatus: 'terminal',
        outcome,
        now: settledNow,
      },
      signal,
    );
    await recordLedger(outcome, ttlResult.ttlSeconds);
  }

  const processorApi: NotificationProcessor = {
    deliverDueBatch: async (limit = 25, signal) => {
      const now = clock.now();
      const reaped = await stores.outbox.reapAbandonedSendingIntents(now, limit, signal);
      for (const abandoned of reaped) {
        const channel = abandoned.channel ?? 'push';
        const recipientDigest = abandoned.auditRecipientDigest ??
          (isAddressChannelDeliveryIntent(abandoned)
            ? abandoned.recipientKey.slice(0, 16)
            : (await sha256Hex(`${abandoned.tenantKey}:${abandoned.bindingId}`)).slice(0, 16));
        await stores.ledger.appendAttempt(
          {
            id: `ldg_${crypto.randomUUID().replaceAll('-', '')}`,
            deliveryId: abandoned.deliveryId,
            notificationId: abandoned.notificationId,
            tenantKey: abandoned.tenantKey,
            recipientDigest,
            channel,
            entryKind: 'attempt',
            provider: abandoned.provider,
            outcomeStatus: 'ambiguous_outcome',
            reasonCode: 'abandoned_sending',
            attemptNumber: abandoned.attemptCount,
            recordedAt: now,
          },
          signal,
        );
      }

      const claimed = await stores.outbox.claimDueIntents(now, limit, leaseDurationMs, signal);
      const chunks: DeliveryIntentRecord[][] = [];
      for (let i = 0; i < claimed.length; i += maxInFlightDeliveries) {
        chunks.push(claimed.slice(i, i + maxInFlightDeliveries));
      }
      for (const chunk of chunks) {
        await Promise.all(
          chunk.map((intent) =>
            processSingleIntent(intent, signal).catch((err) => {
              // Isolate single-intent adapter/store errors so sibling deliveries proceed
              logger?.warn('notifications.processor.intent_error', {
                deliveryId: intent.deliveryId,
                provider: intent.provider,
                error: err instanceof Error ? err.message : String(err),
              });
            })
          ),
        );
      }
      return { processed: claimed.length, reapedAmbiguous: reaped.length };
    },

    expandFanoutBatch: async (limit = 25, signal) => {
      const now = clock.now();
      const rec = await stores.unitOfWork.reconcilePendingOperations(now, limit, signal);
      // S-H6: NEVER claim or advance fan-out tasks when no subscriber callback is configured!
      if (!onFanoutSubscriber) {
        return { reconciled: rec.reconciled, expandedSubscribers: 0 };
      }
      const tasks = stores.outbox.claimPendingFanoutTasks
        ? await stores.outbox.claimPendingFanoutTasks(now, limit, leaseDurationMs, signal)
        : await stores.outbox.listPendingFanoutTasks(limit, signal);
      let expandedSubscribers = 0;
      for (const task of tasks) {
        // S-H6: Terminalize expired fan-out tasks cleanly instead of throwing & head-of-line blocking
        let taskExpired = false;
        if (task.expiresAt && Temporal.Instant.compare(task.expiresAt, clock.now()) <= 0) {
          taskExpired = true;
        } else {
          try {
            const parsed = JSON.parse(task.payloadJson) as {
              readonly delivery?: { readonly expiresAtIso?: string };
            };
            if (
              parsed.delivery?.expiresAtIso &&
              Temporal.Instant.compare(
                  Temporal.Instant.from(parsed.delivery.expiresAtIso),
                  clock.now(),
                ) <= 0
            ) {
              taskExpired = true;
            }
          } catch {
            // Keep processing if payloadJson does not carry delivery.expiresAtIso
          }
        }
        if (taskExpired) {
          await stores.outbox.advanceFanoutTask(
            task.taskId,
            task.cursor ?? null,
            true,
            clock.now(),
            signal,
            {
              leaseToken: task.leaseToken,
              expectedVersion: task.version,
              terminalStatus: 'expired',
            },
          );
          continue;
        }

        const page = await stores.topics.listSubscribers(
          task.tenantKey,
          task.topicKey,
          task.cursor,
          25,
          signal,
        );
        for (const sub of page.subscribers) {
          await onFanoutSubscriber(
            {
              tenantKey: task.tenantKey,
              principalId: sub.principalId,
              notificationId: task.notificationId,
              // S-H6: Scope subscriber idempotency key to durable parent task & topic
              idempotencyKey:
                `${task.taskId}:${task.topicKey}:${task.idempotencyKey}:sub:${sub.principalId}`,
              payloadJson: task.payloadJson,
              originatedAt: task.createdAt,
            },
            signal,
          );
          expandedSubscribers++;
        }
        await stores.outbox.advanceFanoutTask(
          task.taskId,
          page.nextCursor ?? null,
          !page.nextCursor,
          clock.now(),
          signal,
          {
            leaseToken: task.leaseToken,
            expectedVersion: task.version,
          },
        );
      }
      return { reconciled: rec.reconciled, expandedSubscribers };
    },

    resurfaceDueSnoozes: async (limit = 50, signal) => {
      const now = clock.now();
      const claims = await stores.inbox.claimDueSnoozes(now, limit, leaseDurationMs, signal);
      let resurfaced = 0;
      for (const claim of claims) {
        const res = await stores.inbox.resurfaceIfDue(claim, clock.now(), signal);
        if (res.resurfaced && res.item) {
          resurfaced++;
          if (eventPublisher) {
            await eventPublisher.publish(
              {
                tenantKey: res.item.tenantKey,
                recipientKey: res.item.recipientKey,
                type: 'notification.unsnoozed',
                notificationId: res.item.id,
                item: res.item,
                recordedAt: clock.now(),
              },
              signal,
            );
          }
        }
      }
      return { resurfaced };
    },

    pruneRetention: async (limit = 100, signal) => {
      const cutoff = clock.now().subtract({ hours: retentionHours });
      const inboxDeleted = await stores.inbox.deleteByRetention(cutoff, limit, signal);
      const ledgerDeleted = await stores.ledger.deleteByRetention(cutoff, limit, signal);
      return { inboxDeleted, ledgerDeleted };
    },

    start: (intervalMs = 5_000) => {
      if (loopController) return;
      loopController = new AbortController();
      const signal = loopController.signal;
      let tick = 0;

      const sleepWithAbort = (ms: number): Promise<void> => {
        if (clock.sleep) return clock.sleep(ms, signal);
        return new Promise<void>((resolve, reject) => {
          if (signal.aborted) {
            reject(new DOMException('Aborted', 'AbortError'));
            return;
          }
          const onAbort = () => {
            clearTimeout(timer);
            reject(new DOMException('Aborted', 'AbortError'));
          };
          const timer = setTimeout(() => {
            signal.removeEventListener('abort', onAbort);
            resolve();
          }, ms);
          signal.addEventListener('abort', onAbort, { once: true });
        });
      };

      const runLoop = async () => {
        while (!signal.aborted) {
          tick++;
          // Run all four Doctrine-08 supervised loops independently so one failure never starves others
          try {
            await processorApi.expandFanoutBatch(25, signal);
          } catch (err) {
            if (!signal.aborted) {
              logger?.warn('notifications.processor.loop_error', {
                loop: 'fanout.expand',
                error: err instanceof Error ? err.message : String(err),
              });
            }
          }
          try {
            await processorApi.deliverDueBatch(25, signal);
          } catch (err) {
            if (!signal.aborted) {
              logger?.warn('notifications.processor.loop_error', {
                loop: 'outbox.deliver',
                error: err instanceof Error ? err.message : String(err),
              });
            }
          }
          try {
            await processorApi.resurfaceDueSnoozes(50, signal);
          } catch (err) {
            if (!signal.aborted) {
              logger?.warn('notifications.processor.loop_error', {
                loop: 'snooze.resurface',
                error: err instanceof Error ? err.message : String(err),
              });
            }
          }
          if (tick % 12 === 1) {
            try {
              await processorApi.pruneRetention(100, signal);
            } catch (err) {
              if (!signal.aborted) {
                logger?.warn('notifications.processor.loop_error', {
                  loop: 'retention.prune',
                  error: err instanceof Error ? err.message : String(err),
                });
              }
            }
          }
          try {
            await sleepWithAbort(intervalMs);
          } catch {
            break;
          }
        }
      };
      activeLoopPromise = runLoop();
    },

    stop: async (drainTimeoutMs = 5_000) => {
      if (!loopController) return;
      loopController.abort();
      loopController = null;
      if (activeLoopPromise) {
        const p = activeLoopPromise;
        activeLoopPromise = null;
        let timer: ReturnType<typeof setTimeout> | undefined;
        await Promise.race([
          p,
          new Promise<void>((resolve) => {
            timer = setTimeout(resolve, drainTimeoutMs);
          }),
        ]);
        if (timer !== undefined) clearTimeout(timer);
      }
    },
  };
  return processorApi;
}
