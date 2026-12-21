/**
 * Contract-bound version 1 router implementing all 28 procedures of
 * `@netscript/plugin-notifications-core/contracts/v1` (`S-B2`, `S-B4`, `S-H3`, `S-H4`).
 *
 * Every procedure's input, output, and error envelope is checked at compile time and runtime
 * against `notificationsContract`, and mounted through `@netscript/plugin/service`
 * (`assemblePluginContractRouter`) with `createContractAuthorizer`.
 *
 * @module
 */

import { type AnyRouter, implement } from '@orpc/server';
import type { KvStore } from '@netscript/kv';
import { assemblePluginContractRouter } from '@netscript/plugin/service';
import type { PluginCapabilities } from '@netscript/plugin/contract-base';
import { NotificationContractError } from '@netscript/plugin-notifications-core/contract';
import { notificationsContract } from '@netscript/plugin-notifications-core/contracts/v1';
import type {
  DeliveryOutcome,
  PushProjection,
} from '@netscript/plugin-notifications-core/domain/delivery';
import type {
  DeliveryLedgerOutcomeStatus,
  NotificationPlatform,
} from '@netscript/plugin-notifications-core/domain/target';
import type {
  NotificationClockPort,
  RegisteredPushProvider,
} from '@netscript/plugin-notifications-core/ports/providers';
import {
  type CapabilityProofVerifierPort,
  type NotificationCircuitBreakerPort,
  type NotificationRateBudgetPort,
  sha256Hex,
  type TargetAuthorityVerifierPort,
} from '@netscript/plugin-notifications-core/ports/security';
import type { NotificationStores } from '@netscript/plugin-notifications-core/ports/stores';
import {
  DEFAULT_MAX_BINDINGS_PER_CAPABILITY,
  DEFAULT_MAX_BINDINGS_PER_PRINCIPAL,
  type NotificationGatewaySurface,
  NotificationIdempotencyConflictError,
  projectWireInboxItem,
  projectWireLedgerEntry,
  projectWirePreferences,
  projectWireTargetBinding,
  simulateNotificationWindow,
} from '@netscript/plugin-notifications-core/server';
import type { Principal } from '@netscript/service/auth';
import {
  handleOperatorAbandonQuarantinedIntent,
  handleOperatorGetChannelHealth,
  handleOperatorListProviderHolds,
  handleOperatorListQuarantinedIntents,
  handleOperatorListSuppressions,
  handleOperatorReleaseProviderHold,
  handleOperatorReleaseQuarantinedIntent,
  handleOperatorRemoveSuppression,
} from './operator-handlers.ts';
import { resolvePrincipalIdentity } from './streams.ts';

/** Per-request oRPC context injected into every notifications procedure handler. */
export interface NotificationsRouterContext {
  /** Authenticated `@netscript/service` Principal (absent only on `authentication: 'none'` routes). */
  readonly principal?: Principal;
  /** Optional backing KV store (used for atomic test-send idempotency reservations when present). */
  readonly kv?: KvStore;
  /** Shared notifications store bundle. */
  readonly stores: NotificationStores;
  /** Registered push provider adapters keyed by provider name. */
  readonly providers: ReadonlyMap<string, RegisteredPushProvider>;
  /** Injectable Temporal clock port. */
  readonly clock: NotificationClockPort;
  /** Fail-closed live binding authority verifier (`S-H4`). */
  readonly authorityVerifier: TargetAuthorityVerifierPort;
  /** Optional scoped circuit breaker inspected by `operatorGetChannelHealth` (`#2917`). */
  readonly circuitBreaker?: NotificationCircuitBreakerPort;
  /** Optional account-free capability proof verifier. */
  readonly capabilityVerifier?: CapabilityProofVerifierPort;
  /** Optional rate-budget port enforced on test sends & capability enrollment (`S-H4`). */
  readonly rateBudget?: NotificationRateBudgetPort;
  /** Optional notification gateway wired for `dispatch`, `invokeAction`, and test sends. */
  readonly gateway?: NotificationGatewaySurface;
  /** Optional internal-caller predicate used for multi-tenant internal dispatch claims. */
  readonly isInternalCaller?: (principal: Principal) => boolean;
  /** Maximum bindings per principal (default `20`). */
  readonly maxBindingsPerPrincipal: number;
  /** Maximum bindings per capability grant (default `5`). */
  readonly maxBindingsPerCapability: number;
}

const NOTIFICATIONS_CAPABILITIES: PluginCapabilities = Object.freeze({
  pluginName: '@netscript/plugin-notifications',
  contractVersions: ['v1'],
  routeGroups: [
    'inbox',
    'preferences',
    'targets',
    'capability',
    'operator',
    'dispatch',
    'topics',
  ],
  capabilities: [
    'in-app-inbox',
    'webpush-rfc8291',
    'fcm-http-v1',
    'email-channel',
    'signed-delivery-webhooks',
    'operator-delivery-controls',
    'realtime-sse-proxy',
    'quiet-hours-temporal',
    'capability-targets',
    'operator-inspector',
  ],
});

const implementedContract = implement(notificationsContract);
const boundContract = implementedContract.$context<NotificationsRouterContext>();

function validationErrorData(message: string) {
  return {
    message,
    data: { formErrors: [message], fieldErrors: {} as Record<string, string[] | undefined> },
  };
}

function notFoundErrorData(resourceType: string, resourceId: string, message?: string) {
  return {
    ...(message ? { message } : {}),
    data: { resourceType, resourceId },
  };
}

function requireIdentity(
  context: NotificationsRouterContext,
  errors: {
    readonly UNAUTHORIZED: (opts: { readonly data: { readonly reason: string } }) => Error;
  },
) {
  if (!context.principal) {
    throw errors.UNAUTHORIZED({ data: { reason: 'authentication_required' } });
  }
  return resolvePrincipalIdentity(context.principal);
}

/**
 * Resolve the effective recipient `tenantKey` for `/dispatch`:
 * - Regular user sessions are strictly pinned to `identityTenantKey` (S-B2).
 * - Verified internal callers carrying an explicit multi-tenant claim (`claims.tenantKey === '*'`
 *   or `claims.tenantKeys: string[]`) may dispatch for any authorized tenant (`#2900`).
 */
function resolveDispatchTenantKey(params: {
  readonly principal: Principal;
  readonly identityTenantKey: string;
  readonly requestedTenantKey?: string;
  readonly isInternalCaller?: (principal: Principal) => boolean;
  readonly errors: {
    readonly FORBIDDEN: (opts: { readonly data: { readonly reason: string } }) => Error;
  };
}): string {
  const { principal, identityTenantKey, requestedTenantKey, isInternalCaller, errors } = params;
  const claims = principal.claims ?? {};
  const isInternal = Boolean(isInternalCaller?.(principal)) ||
    claims.audience === 'internal';
  const requested = requestedTenantKey?.trim();

  if (isInternal) {
    const rawTenantClaim = claims.tenantKey;
    if (rawTenantClaim === '*') {
      if (requested && requested.length > 0) return requested;
      const defaultTenant = typeof claims.defaultTenantKey === 'string' &&
          claims.defaultTenantKey.trim().length > 0
        ? claims.defaultTenantKey.trim()
        : 'default';
      return defaultTenant;
    }
    const rawTenantKeys = claims.tenantKeys;
    if (Array.isArray(rawTenantKeys)) {
      const allowed = rawTenantKeys
        .filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
        .map((v) => v.trim());
      if (allowed.includes('*')) {
        return requested && requested.length > 0
          ? requested
          : (allowed.find((v) => v !== '*') ?? 'default');
      }
      if (!requested) {
        return allowed[0] ?? identityTenantKey;
      }
      if (allowed.includes(requested)) {
        return requested;
      }
      throw errors.FORBIDDEN({ data: { reason: 'cross_tenant_dispatch_forbidden' } });
    }
  }

  if (requested !== undefined && requested !== identityTenantKey) {
    throw errors.FORBIDDEN({ data: { reason: 'cross_tenant_dispatch_forbidden' } });
  }
  return identityTenantKey;
}

async function resolvePrincipalScope(identity: {
  readonly tenantKey: string;
  readonly principalId: string;
}) {
  const recipientKey = await sha256Hex(`${identity.tenantKey}:principal:${identity.principalId}`);
  return {
    tenantKey: identity.tenantKey,
    principalId: identity.principalId,
    recipientKey,
  };
}

function projectOutcomeToWire(outcome: DeliveryOutcome): {
  readonly status: string;
  readonly provider?: string;
  readonly httpStatus?: number;
  readonly reasonCode?: string;
} {
  return {
    status: outcome.status,
    ...('provider' in outcome && outcome.provider ? { provider: outcome.provider } : {}),
    ...('httpStatus' in outcome && outcome.httpStatus !== undefined
      ? { httpStatus: outcome.httpStatus }
      : {}),
    ...('reasonCode' in outcome && outcome.reasonCode ? { reasonCode: outcome.reasonCode } : {}),
    ...('reason' in outcome && outcome.reason ? { reasonCode: outcome.reason } : {}),
  };
}

type TestSendWireOutcome = {
  readonly status: string;
  readonly provider?: string;
  readonly httpStatus?: number;
  readonly reasonCode?: string;
};

const inFlightTestSendsByStore = new WeakMap<
  NotificationStores,
  Map<string, Promise<TestSendWireOutcome>>
>();

/**
 * Execute a test push through the fenced delivery path: checks active status, endpoint
 * generation parity, live `TargetAuthorityVerifierPort` authorization, optional rate budget,
 * and writes a redacted ledger audit entry (`S-H4`).
 */
async function executeFencedTestPush(options: {
  readonly context: NotificationsRouterContext;
  readonly tenantKey: string;
  readonly bindingId: string;
  readonly idempotencyKey: string;
  readonly dryRun?: boolean;
  readonly requiredOwnerPrincipalId?: string;
  readonly errors: {
    readonly NOT_FOUND: (opts: {
      readonly message?: string;
      readonly data: { readonly resourceType: string; readonly resourceId: string };
    }) => Error;
    readonly FORBIDDEN: (opts: { readonly data: { readonly reason: string } }) => Error;
    readonly RATE_LIMITED: (
      opts: { readonly data: { readonly retryAfterSeconds?: number } },
    ) => Error;
  };
}): Promise<TestSendWireOutcome> {
  const {
    context,
    tenantKey,
    bindingId,
    idempotencyKey,
    dryRun,
    requiredOwnerPrincipalId,
    errors,
  } = options;
  const now = context.clock.now();

  // Item 8 security boundary: ALWAYS enforce binding lookup, principal ownership, active
  // endpoint generation parity, and live authority verification BEFORE joining any shared
  // singleflight promise!
  const binding = await context.stores.targets.getBindingById(tenantKey, bindingId);
  if (!binding || binding.status !== 'active') {
    throw errors.NOT_FOUND(
      notFoundErrorData('push_binding', bindingId, 'Push binding not found or inactive.'),
    );
  }
  if (
    requiredOwnerPrincipalId !== undefined &&
    (binding.owner.type !== 'principal' || binding.owner.principalId !== requiredOwnerPrincipalId)
  ) {
    throw errors.NOT_FOUND(
      notFoundErrorData('push_binding', bindingId, 'Push binding not found for principal.'),
    );
  }
  const endpoint = await context.stores.targets.getEndpointById(tenantKey, binding.endpointId);
  if (
    !endpoint ||
    endpoint.generation !== binding.endpointGeneration ||
    (endpoint.status !== 'active' && endpoint.status !== 'probation')
  ) {
    return { status: 'suppressed', reasonCode: 'stale_endpoint_generation' };
  }

  // S-H4: Mandatory fail-closed live authority verification before any test delivery
  const authResult = await context.authorityVerifier.verifyBindingAuthority(binding, now);
  if (!authResult.authorized) {
    return { status: 'suppressed', reasonCode: authResult.reason };
  }

  const mode = dryRun ? 'dry' : 'live';
  const singleFlightKey = `${tenantKey}\0${mode}\0${binding.id}\0${idempotencyKey}`;
  let storeMap = inFlightTestSendsByStore.get(context.stores);
  if (!storeMap) {
    storeMap = new Map();
    inFlightTestSendsByStore.set(context.stores, storeMap);
  }
  const existingInFlight = storeMap.get(singleFlightKey);
  if (existingInFlight) {
    return await existingInFlight;
  }
  const runPromise = executeFencedTestPushCore({
    context,
    tenantKey,
    binding,
    endpoint,
    authResult,
    now,
    idempotencyKey,
    dryRun,
    errors,
  });
  storeMap.set(singleFlightKey, runPromise);
  try {
    return await runPromise;
  } finally {
    if (storeMap.get(singleFlightKey) === runPromise) {
      storeMap.delete(singleFlightKey);
    }
  }
}

async function executeFencedTestPushCore(options: {
  readonly context: NotificationsRouterContext;
  readonly tenantKey: string;
  readonly binding: NonNullable<
    Awaited<ReturnType<NotificationStores['targets']['getBindingById']>>
  >;
  readonly endpoint: NonNullable<
    Awaited<ReturnType<NotificationStores['targets']['getEndpointById']>>
  >;
  readonly authResult: {
    readonly authorized: true;
    readonly effectiveExpiresAt?: Temporal.Instant;
  };
  readonly now: Temporal.Instant;
  readonly idempotencyKey: string;
  readonly dryRun?: boolean;
  readonly errors: {
    readonly RATE_LIMITED: (
      opts: { readonly data: { readonly retryAfterSeconds?: number } },
    ) => Error;
  };
}): Promise<TestSendWireOutcome> {
  const {
    context,
    tenantKey,
    binding,
    endpoint,
    authResult,
    now,
    idempotencyKey,
    dryRun,
    errors,
  } = options;

  const recipientDigest = await sha256Hex(
    binding.owner.type === 'principal'
      ? `${tenantKey}:principal:${binding.owner.principalId}`
      : JSON.stringify([
        tenantKey,
        'cap',
        binding.owner.capabilityScope,
        binding.owner.grantId,
      ]),
  );

  const mode = dryRun ? 'dry' : 'live';
  const deliveryId = await sha256Hex(`test:${tenantKey}:${mode}:${binding.id}:${idempotencyKey}`);
  const notificationId = `test_${deliveryId.slice(0, 16)}`;

  const TEST_SEND_IDEM_TTL_MS = 5 * 60 * 1_000;
  const TEST_SEND_CLAIM_STALE_MS = 60_000;

  type TestSendIdemRecord =
    | { readonly status: 'in_progress'; readonly claimedAtMs: number }
    | {
      readonly status: 'completed';
      readonly completedAtMs: number;
      readonly outcome: TestSendWireOutcome;
    };

  const idemKey = ['ns_notif_test_idem', tenantKey, mode, binding.id, idempotencyKey] as const;

  const isCompletedFresh = (rec: TestSendIdemRecord): boolean =>
    rec.status === 'completed' &&
    now.epochMilliseconds - rec.completedAtMs < TEST_SEND_IDEM_TTL_MS;

  const isClaimStale = (rec: TestSendIdemRecord): boolean =>
    rec.status === 'in_progress' &&
    now.epochMilliseconds - rec.claimedAtMs >= TEST_SEND_CLAIM_STALE_MS;

  const readLedgerReplay = async (): Promise<TestSendWireOutcome | undefined> => {
    const priorAttempts = await context.stores.ledger.listAttempts({
      tenantKey,
      notificationId,
      limit: 1,
    });
    if (priorAttempts.entries.length > 0) {
      const prev = priorAttempts.entries[0];
      if (now.epochMilliseconds - prev.recordedAt.epochMilliseconds >= TEST_SEND_IDEM_TTL_MS) {
        return undefined;
      }
      return {
        status: prev.outcomeStatus,
        ...(prev.provider ? { provider: prev.provider } : {}),
        ...(prev.httpStatus !== undefined ? { httpStatus: prev.httpStatus } : {}),
        ...(prev.reasonCode ? { reasonCode: prev.reasonCode } : {}),
      };
    }
    return undefined;
  };

  // Item 8 & H2: Atomic KV idempotency claim BEFORE provider dispatch so concurrent duplicates
  // with the same caller-supplied (tenantKey, mode, bindingId, idempotencyKey) invoke the provider
  // AT MOST ONCE within the short dedup TTL, while reclaiming expired records and stale in-flight
  // claims (>60s) cleanly via CAS.
  let ownsReservation = false;
  if (context.kv) {
    const existing = await context.kv.get<TestSendIdemRecord>(idemKey);
    if (existing?.value.status === 'completed' && isCompletedFresh(existing.value)) {
      return existing.value.outcome;
    }
    const reclaimableVersionstamp = existing &&
        (existing.value.status === 'completed' || isClaimStale(existing.value))
      ? existing.versionstamp
      : null;

    if (context.kv.atomic) {
      const claimRes = await context.kv.atomic(
        [{ key: idemKey, versionstamp: reclaimableVersionstamp }],
        [{
          type: 'set',
          key: idemKey,
          value: {
            status: 'in_progress',
            claimedAtMs: now.epochMilliseconds,
          } satisfies TestSendIdemRecord,
          expireIn: TEST_SEND_CLAIM_STALE_MS,
        }],
      );
      if (claimRes.ok) {
        ownsReservation = true;
      } else {
        // Cross-process duplicate — poll KV up to 10s for the winner's completed outcome
        for (let wait = 0; wait < 400; wait++) {
          const cur = await context.kv.get<TestSendIdemRecord>(idemKey);
          if (cur?.value.status === 'completed' && isCompletedFresh(cur.value)) {
            return cur.value.outcome;
          }
          if (!cur || isClaimStale(cur.value)) break;
          await new Promise<void>((r) => setTimeout(r, 25));
        }
        const ledgerReplay = await readLedgerReplay();
        if (ledgerReplay) return ledgerReplay;
        return {
          status: 'deferred',
          provider: endpoint.provider,
          reasonCode: 'idempotency_in_progress',
        };
      }
    } else {
      if (existing?.value.status === 'in_progress' && !isClaimStale(existing.value)) {
        return {
          status: 'deferred',
          provider: endpoint.provider,
          reasonCode: 'idempotency_in_progress',
        };
      }
      await context.kv.set(
        idemKey,
        {
          status: 'in_progress',
          claimedAtMs: now.epochMilliseconds,
        } satisfies TestSendIdemRecord,
        { expireIn: TEST_SEND_CLAIM_STALE_MS },
      );
      ownsReservation = true;
    }
  } else {
    const ledgerReplay = await readLedgerReplay();
    if (ledgerReplay) return ledgerReplay;
  }

  const releaseReservation = async (): Promise<void> => {
    if (ownsReservation && context.kv) {
      await context.kv.delete(idemKey);
      ownsReservation = false;
    }
  };
  const completeReservation = async (
    outcome: TestSendWireOutcome,
  ): Promise<TestSendWireOutcome> => {
    if (ownsReservation && context.kv) {
      await context.kv.set(
        idemKey,
        {
          status: 'completed',
          completedAtMs: context.clock.now().epochMilliseconds,
          outcome,
        } satisfies TestSendIdemRecord,
        { expireIn: TEST_SEND_IDEM_TTL_MS },
      );
      ownsReservation = false;
    }
    return outcome;
  };

  // Enforce per-tenant / recipient rate budget when configured
  if (context.rateBudget) {
    const budget = await context.rateBudget.checkAndConsume({
      tenantKey,
      recipientKey: recipientDigest,
      channel: 'push',
      now,
    });
    if (!budget.allowed) {
      await releaseReservation();
      throw errors.RATE_LIMITED({
        data: {
          retryAfterSeconds: budget.retryAfter
            ? Math.ceil(budget.retryAfter.total({ unit: 'seconds' }))
            : 60,
        },
      });
    }
  }

  const provider = context.providers.get(endpoint.provider);
  if (!provider) {
    return await completeReservation({
      status: 'invalid_config',
      provider: endpoint.provider,
      reasonCode: 'provider_unregistered',
    });
  }

  if (dryRun) {
    await context.stores.ledger.appendAttempt({
      id: `ldg_${crypto.randomUUID().replaceAll('-', '')}`,
      deliveryId,
      notificationId,
      tenantKey,
      recipientDigest,
      channel: 'push',
      provider: endpoint.provider,
      outcomeStatus: 'suppressed',
      reasonCode: 'dry_run',
      ttlSeconds: 300,
      attemptNumber: 1,
      recordedAt: now,
    });
    return await completeReservation({
      status: 'suppressed',
      provider: endpoint.provider,
      reasonCode: 'dry_run',
    });
  }

  const effectiveDeadline = authResult.effectiveExpiresAt &&
      Temporal.Instant.compare(authResult.effectiveExpiresAt, now.add({ seconds: 300 })) < 0
    ? authResult.effectiveExpiresAt
    : now.add({ seconds: 300 });
  const ttlSeconds = Math.max(
    1,
    Math.floor((effectiveDeadline.epochMilliseconds - now.epochMilliseconds) / 1000),
  );
  if (Temporal.Instant.compare(effectiveDeadline, now) <= 0) {
    return await completeReservation({
      status: 'suppressed',
      provider: endpoint.provider,
      reasonCode: 'ttl_expired',
    });
  }

  const testPayload: PushProjection = {
    mode: 'standard',
    title: 'NetScript test notification',
    body: 'Push delivery is connected for this device.',
    tag: 'netscript-test',
  };

  let outcome: DeliveryOutcome;
  try {
    outcome = await provider.sendUnknown({
      deliveryId,
      idempotencyKey,
      address: endpoint.address,
      endpointGeneration: endpoint.generation,
      credentialVersion: endpoint.credentialVersion,
      payload: testPayload,
      ttlSeconds,
      effectiveDeadline,
      urgency: 'normal',
    });
  } catch (err) {
    await completeReservation({
      status: 'ambiguous_outcome',
      provider: endpoint.provider,
      reasonCode: 'transport_exception',
    });
    throw err;
  }

  // Apply CAS endpoint outcome transitions & record redacted audit ledger entry
  const settledNow = context.clock.now();
  if (outcome.status === 'accepted') {
    await context.stores.targets.applyEndpointOutcome({
      tenantKey,
      endpointId: endpoint.id,
      expectedGeneration: endpoint.generation,
      event: { type: 'accepted', attemptStartedAt: now },
      now: settledNow,
    });
  } else if (outcome.status === 'unregistered') {
    await context.stores.targets.applyEndpointOutcome({
      tenantKey,
      endpointId: endpoint.id,
      expectedGeneration: endpoint.generation,
      event: { type: 'unregistered' },
      now: settledNow,
    });
  }

  const relayOrigin = typeof endpoint.address === 'object' &&
      endpoint.address !== null &&
      'endpoint' in endpoint.address &&
      typeof (endpoint.address as { readonly endpoint?: unknown }).endpoint === 'string'
    ? (() => {
      try {
        return new URL((endpoint.address as { readonly endpoint: string }).endpoint).origin;
      } catch {
        return undefined;
      }
    })()
    : endpoint.provider === 'fcm'
    ? 'https://fcm.googleapis.com'
    : undefined;

  await context.stores.ledger.appendAttempt({
    id: `ldg_${crypto.randomUUID().replaceAll('-', '')}`,
    deliveryId,
    notificationId,
    tenantKey,
    recipientDigest,
    channel: 'push',
    provider: endpoint.provider,
    ...(relayOrigin ? { relayOrigin } : {}),
    ...('httpStatus' in outcome && outcome.httpStatus !== undefined
      ? { httpStatus: outcome.httpStatus }
      : {}),
    outcomeStatus: outcome.status,
    ...('reasonCode' in outcome && outcome.reasonCode ? { reasonCode: outcome.reasonCode } : {}),
    ttlSeconds,
    attemptNumber: 1,
    recordedAt: settledNow,
  });

  return await completeReservation(projectOutcomeToWire(outcome));
}

const notificationsHandlers = {
  describe: boundContract.describe.handler(() => NOTIFICATIONS_CAPABILITIES),

  listInbox: boundContract.listInbox.handler(async ({ input, context, errors }) => {
    const identity = requireIdentity(context, errors);
    const scope = await resolvePrincipalScope(identity);
    const page = await context.stores.inbox.list({
      scope,
      tab: input.tab ?? 'all',
      cursor: input.cursor ?? null,
      limit: input.limit ?? 25,
      includeCounts: input.includeCounts === true,
      now: context.clock.now(),
    });
    return {
      items: page.items.map(projectWireInboxItem),
      nextCursor: page.nextCursor ?? null,
      ...(page.counts ? { counts: page.counts } : {}),
    };
  }),

  getInboxCounts: boundContract.getInboxCounts.handler(async ({ context, errors }) => {
    const identity = requireIdentity(context, errors);
    const scope = await resolvePrincipalScope(identity);
    return await context.stores.inbox.getCounts(scope);
  }),

  markSeen: boundContract.markSeen.handler(async ({ input, context, errors }) => {
    const identity = requireIdentity(context, errors);
    const scope = await resolvePrincipalScope(identity);
    const updatedCount = await context.stores.inbox.markSeen(scope, input.ids, context.clock.now());
    return { ok: true, updatedCount };
  }),

  markRead: boundContract.markRead.handler(async ({ input, context, errors }) => {
    const identity = requireIdentity(context, errors);
    const scope = await resolvePrincipalScope(identity);
    const updatedCount = await context.stores.inbox.markRead(scope, input.ids, context.clock.now());
    return { ok: true, updatedCount };
  }),

  markUnread: boundContract.markUnread.handler(async ({ input, context, errors }) => {
    const identity = requireIdentity(context, errors);
    const scope = await resolvePrincipalScope(identity);
    const updatedCount = await context.stores.inbox.markUnread(
      scope,
      input.ids,
      context.clock.now(),
    );
    return { ok: true, updatedCount };
  }),

  markAllRead: boundContract.markAllRead.handler(async ({ context, errors }) => {
    const identity = requireIdentity(context, errors);
    const scope = await resolvePrincipalScope(identity);
    const updatedCount = await context.stores.inbox.markAllRead(scope, context.clock.now());
    return { ok: true, updatedCount };
  }),

  archive: boundContract.archive.handler(async ({ input, context, errors }) => {
    const identity = requireIdentity(context, errors);
    const scope = await resolvePrincipalScope(identity);
    const updatedCount = await context.stores.inbox.archive(scope, input.ids, context.clock.now());
    return { ok: true, updatedCount };
  }),

  unarchive: boundContract.unarchive.handler(async ({ input, context, errors }) => {
    const identity = requireIdentity(context, errors);
    const scope = await resolvePrincipalScope(identity);
    const updatedCount = await context.stores.inbox.unarchive(
      scope,
      input.ids,
      context.clock.now(),
    );
    return { ok: true, updatedCount };
  }),

  snooze: boundContract.snooze.handler(async ({ input, context, errors }) => {
    const identity = requireIdentity(context, errors);
    const scope = await resolvePrincipalScope(identity);
    const now = context.clock.now();
    let until: Temporal.Instant;
    try {
      until = Temporal.Instant.from(input.snoozedUntil);
    } catch {
      throw errors.VALIDATION_ERROR(
        validationErrorData('Invalid snoozedUntil ISO-8601 instant.'),
      );
    }
    if (Temporal.Instant.compare(until, now) <= 0) {
      throw errors.VALIDATION_ERROR(validationErrorData('snoozedUntil must be in the future.'));
    }
    const item = await context.stores.inbox.snooze(scope, input.id, until, now);
    if (!item) {
      throw errors.NOT_FOUND(
        notFoundErrorData('inbox_item', input.id, 'Inbox notification not found.'),
      );
    }
    return { item: projectWireInboxItem(item) };
  }),

  unsnooze: boundContract.unsnooze.handler(async ({ input, context, errors }) => {
    const identity = requireIdentity(context, errors);
    const scope = await resolvePrincipalScope(identity);
    const item = await context.stores.inbox.unsnooze(scope, input.id, context.clock.now());
    if (!item) {
      throw errors.NOT_FOUND(
        notFoundErrorData('inbox_item', input.id, 'Inbox notification not found.'),
      );
    }
    return { item: projectWireInboxItem(item) };
  }),

  invokeAction: boundContract.invokeAction.handler(async ({ input, context, errors }) => {
    const identity = requireIdentity(context, errors);
    if (!context.gateway) {
      throw errors.INTERNAL({
        message: 'Notification gateway is not configured for actions.',
        data: {},
      });
    }
    const res = await context.gateway.invokeAction({
      tenantKey: identity.tenantKey,
      principalId: identity.principalId,
      notificationId: input.notificationId,
      actionId: input.actionId,
      actionIdempotencyKey: input.actionIdempotencyKey,
      input: input.input,
    });
    if (!res.ok) {
      if (res.code === 'NOT_FOUND') {
        throw errors.NOT_FOUND(notFoundErrorData('inbox_item', input.notificationId, res.message));
      }
      if (res.code === 'IDEMPOTENCY_CONFLICT') {
        throw errors.IDEMPOTENCY_CONFLICT({ data: { existingId: input.notificationId } });
      }
      if (res.code === 'IN_PROGRESS') {
        throw errors.IDEMPOTENCY_CONFLICT({
          message: res.message,
          data: { existingId: input.notificationId },
        });
      }
      throw errors.VALIDATION_ERROR(validationErrorData(res.message));
    }
    return {
      ok: true,
      replayed: res.replayed,
      ...(res.summary !== undefined ? { summary: res.summary } : {}),
      item: projectWireInboxItem(res.item),
    };
  }),

  getPreferences: boundContract.getPreferences.handler(async ({ context, errors }) => {
    const identity = requireIdentity(context, errors);
    const scope = await resolvePrincipalScope(identity);
    const doc = await context.stores.preferences.getPreferences(scope);
    return projectWirePreferences(doc, context.clock.now());
  }),

  updatePreferences: boundContract.updatePreferences.handler(
    async ({ input, context, errors }) => {
      const identity = requireIdentity(context, errors);
      const scope = await resolvePrincipalScope(identity);
      const { expectedVersion, ...patch } = input;
      const res = await context.stores.preferences.updatePreferences(
        scope,
        {
          ...(patch.locale !== undefined ? { locale: patch.locale } : {}),
          ...(patch.globalMuted !== undefined ? { globalMuted: patch.globalMuted } : {}),
          ...(patch.channels !== undefined ? { channels: patch.channels } : {}),
          ...(patch.categories !== undefined ? { categories: patch.categories } : {}),
          ...(patch.quietHours !== undefined
            ? {
              quietHours: {
                enabled: patch.quietHours.enabled,
                timeZone: patch.quietHours.timeZone,
                startTime: patch.quietHours.startTime,
                endTime: patch.quietHours.endTime,
                daysOfWeek: patch.quietHours.daysOfWeek as readonly (
                  | 1
                  | 2
                  | 3
                  | 4
                  | 5
                  | 6
                  | 7
                )[],
              },
            }
            : {}),
        },
        expectedVersion,
        context.clock.now(),
      );
      if (!res.ok) {
        throw errors.PREFERENCES_VERSION_CONFLICT({
          data: { currentVersion: res.current.version },
        });
      }
      return projectWirePreferences(res.document, context.clock.now());
    },
  ),

  registerTarget: boundContract.registerTarget.handler(async ({ input, context, errors }) => {
    const identity = requireIdentity(context, errors);
    const provider = context.providers.get(input.provider);
    if (!provider) {
      throw errors.VALIDATION_ERROR(
        validationErrorData(`Push provider "${input.provider}" is not registered.`),
      );
    }
    const validated = await provider.validateUnknownAddress(input.address);
    if (!validated.valid) {
      throw errors.VALIDATION_ERROR(validationErrorData(validated.reason));
    }
    // S-H3: Carry verified sessionId and sessionExpiresAt through registration!
    const reg = await context.stores.targets.registerEndpointAndBinding({
      tenantKey: identity.tenantKey,
      provider: input.provider,
      addressDigest: validated.addressDigest,
      credentialVersion: validated.credentialVersion,
      address: validated.address,
      owner: {
        type: 'principal',
        principalId: identity.principalId,
        ...(identity.sessionId ? { sessionId: identity.sessionId } : {}),
        ...(identity.sessionExpiresAt ? { sessionExpiresAt: identity.sessionExpiresAt } : {}),
      },
      deviceId: input.deviceId,
      ...(input.deviceLabel !== undefined ? { deviceLabel: input.deviceLabel } : {}),
      ...(input.platform !== undefined ? { platform: input.platform } : {}),
      maxBindingsPerOwner: context.maxBindingsPerPrincipal,
      now: context.clock.now(),
    });
    if (!reg.ok) {
      throw errors.TARGET_CAP_EXCEEDED({
        data: { activeCount: reg.activeCount, cap: reg.cap },
      });
    }
    return projectWireTargetBinding(reg.binding, reg.endpoint);
  }),

  listTargets: boundContract.listTargets.handler(async ({ context, errors }) => {
    const identity = requireIdentity(context, errors);
    const active = await context.stores.targets.listActiveBindingsForOwner(identity.tenantKey, {
      type: 'principal',
      principalId: identity.principalId,
    });
    return {
      targets: active.map(({ binding, endpoint }) => projectWireTargetBinding(binding, endpoint)),
    };
  }),

  revokeTarget: boundContract.revokeTarget.handler(async ({ input, context, errors }) => {
    const identity = requireIdentity(context, errors);
    const binding = await context.stores.targets.getBindingById(identity.tenantKey, input.id);
    if (
      !binding ||
      binding.owner.type !== 'principal' ||
      binding.owner.principalId !== identity.principalId
    ) {
      return { revoked: false };
    }
    const res = await context.stores.targets.revokeBinding(
      identity.tenantKey,
      input.id,
      context.clock.now(),
    );
    if (res.revoked) {
      await context.stores.outbox.cancelPendingForOwner(identity.tenantKey, [input.id]);
    }
    return { revoked: res.revoked };
  }),

  sendTestTarget: boundContract.sendTestTarget.handler(async ({ input, context, errors }) => {
    const identity = requireIdentity(context, errors);
    return await executeFencedTestPush({
      context,
      tenantKey: identity.tenantKey,
      bindingId: input.id,
      idempotencyKey: input.idempotencyKey ?? crypto.randomUUID(),
      requiredOwnerPrincipalId: identity.principalId,
      errors,
    });
  }),

  capabilityTargetStatus: boundContract.capabilityTargetStatus.handler(
    async ({ input, context, errors }) => {
      if (!context.capabilityVerifier) {
        throw errors.FORBIDDEN({ data: { reason: 'capability_verifier_unavailable' } });
      }
      const verified = await context.capabilityVerifier.verifyCapabilityProof({
        capabilityScope: input.capabilityScope,
        operation: 'status',
        audience: 'notifications:capability',
        proof: input.proof,
        nonce: input.nonce,
        now: context.clock.now(),
      });
      if (!verified.valid) {
        throw errors.UNAUTHORIZED({ data: { reason: verified.reason } });
      }
      const active = await context.stores.targets.listActiveBindingsForOwner(verified.tenantKey, {
        type: 'capability',
        capabilityScope: input.capabilityScope,
        grantId: verified.grantId,
      });
      return {
        enrolled: active.length > 0,
        activeBindings: active.map(({ binding, endpoint }) =>
          projectWireTargetBinding(binding, endpoint)
        ),
      };
    },
  ),

  capabilityTargetRegister: boundContract.capabilityTargetRegister.handler(
    async ({ input, context, errors }) => {
      if (!context.capabilityVerifier) {
        throw errors.FORBIDDEN({ data: { reason: 'capability_verifier_unavailable' } });
      }
      const now = context.clock.now();
      // S-H4: Verify effect-bound capability proof BEFORE provider address validation!
      const verified = await context.capabilityVerifier.verifyCapabilityProof({
        capabilityScope: input.capabilityScope,
        operation: 'register',
        audience: 'notifications:capability',
        proof: input.proof,
        nonce: input.nonce,
        now,
      });
      if (!verified.valid) {
        throw errors.UNAUTHORIZED({ data: { reason: verified.reason } });
      }
      if (context.rateBudget) {
        const capKey = await sha256Hex(
          JSON.stringify([verified.tenantKey, 'cap', input.capabilityScope, verified.grantId]),
        );
        const budget = await context.rateBudget.checkAndConsume({
          tenantKey: verified.tenantKey,
          recipientKey: capKey,
          channel: 'push',
          now,
        });
        if (!budget.allowed) {
          throw errors.RATE_LIMITED({
            data: {
              retryAfterSeconds: budget.retryAfter
                ? Math.ceil(budget.retryAfter.total({ unit: 'seconds' }))
                : 60,
            },
          });
        }
      }
      const provider = context.providers.get(input.provider);
      if (!provider) {
        throw errors.VALIDATION_ERROR(
          validationErrorData(`Push provider "${input.provider}" is not registered.`),
        );
      }
      const validated = await provider.validateUnknownAddress(input.address);
      if (!validated.valid) {
        throw errors.VALIDATION_ERROR(validationErrorData(validated.reason));
      }
      const reg = await context.stores.targets.registerEndpointAndBinding({
        tenantKey: verified.tenantKey,
        provider: input.provider,
        addressDigest: validated.addressDigest,
        credentialVersion: validated.credentialVersion,
        address: validated.address,
        owner: {
          type: 'capability',
          capabilityScope: input.capabilityScope,
          grantId: verified.grantId,
          ...(verified.grantExpiresAt ? { grantExpiresAt: verified.grantExpiresAt } : {}),
        },
        deviceId: input.deviceId,
        ...(input.deviceLabel !== undefined ? { deviceLabel: input.deviceLabel } : {}),
        ...(input.platform !== undefined
          ? { platform: input.platform as NotificationPlatform }
          : {}),
        maxBindingsPerOwner: context.maxBindingsPerCapability,
        now,
      });
      if (!reg.ok) {
        throw errors.TARGET_CAP_EXCEEDED({
          data: { activeCount: reg.activeCount, cap: reg.cap },
        });
      }
      return projectWireTargetBinding(reg.binding, reg.endpoint);
    },
  ),

  capabilityTargetRevoke: boundContract.capabilityTargetRevoke.handler(
    async ({ input, context, errors }) => {
      if (!context.capabilityVerifier) {
        throw errors.FORBIDDEN({ data: { reason: 'capability_verifier_unavailable' } });
      }
      const verified = await context.capabilityVerifier.verifyCapabilityProof({
        capabilityScope: input.capabilityScope,
        operation: 'revoke',
        audience: 'notifications:capability',
        proof: input.proof,
        nonce: input.nonce,
        bindingId: input.bindingId,
        now: context.clock.now(),
      });
      if (!verified.valid) {
        throw errors.UNAUTHORIZED({ data: { reason: verified.reason } });
      }
      const binding = await context.stores.targets.getBindingById(
        verified.tenantKey,
        input.bindingId,
      );
      if (
        !binding ||
        binding.owner.type !== 'capability' ||
        binding.owner.capabilityScope !== input.capabilityScope ||
        binding.owner.grantId !== verified.grantId
      ) {
        return { revoked: false };
      }
      const res = await context.stores.targets.revokeBinding(
        verified.tenantKey,
        input.bindingId,
        context.clock.now(),
      );
      if (res.revoked) {
        await context.stores.outbox.cancelPendingForOwner(verified.tenantKey, [input.bindingId]);
      }
      return { revoked: res.revoked };
    },
  ),

  operatorListLedger: boundContract.operatorListLedger.handler(
    async ({ input, context, errors }) => {
      const identity = requireIdentity(context, errors);
      const page = await context.stores.ledger.listAttempts({
        tenantKey: identity.tenantKey,
        ...(input.notificationId ? { notificationId: input.notificationId } : {}),
        ...(input.channel ? { channel: input.channel } : {}),
        ...(input.provider ? { provider: input.provider } : {}),
        ...(input.outcomeStatus
          ? { outcomeStatus: input.outcomeStatus as DeliveryLedgerOutcomeStatus }
          : {}),
        cursor: input.cursor ?? null,
        limit: input.limit ?? 50,
      });
      return {
        entries: page.entries.map(projectWireLedgerEntry),
        nextCursor: page.nextCursor ?? null,
      };
    },
  ),

  operatorSimulateWindow: boundContract.operatorSimulateWindow.handler(
    ({ input, context, errors }) => {
      requireIdentity(context, errors);
      return simulateNotificationWindow(input);
    },
  ),

  operatorSendTest: boundContract.operatorSendTest.handler(async ({ input, context, errors }) => {
    const identity = requireIdentity(context, errors);
    // S-H4: Non-dry-run operator test sends require explicit confirmation matching RFC & Figma modal
    if (!input.dryRun && input.confirmed !== true) {
      throw errors.VALIDATION_ERROR(
        validationErrorData('Live operator test push requires explicit confirmed: true.'),
      );
    }
    return await executeFencedTestPush({
      context,
      tenantKey: identity.tenantKey,
      bindingId: input.bindingId,
      idempotencyKey: input.idempotencyKey ?? crypto.randomUUID(),
      dryRun: input.dryRun,
      errors,
    });
  }),

  operatorListSuppressions: boundContract.operatorListSuppressions.handler(
    async ({ input, context, errors }) => {
      const identity = requireIdentity(context, errors);
      return await handleOperatorListSuppressions(
        {
          stores: context.stores,
          clock: context.clock,
          ...(context.circuitBreaker ? { circuitBreaker: context.circuitBreaker } : {}),
          pushProviderNames: new Set(context.providers.keys()),
        },
        identity.tenantKey,
        input,
      );
    },
  ),

  operatorRemoveSuppression: boundContract.operatorRemoveSuppression.handler(
    async ({ input, context, errors }) => {
      const identity = requireIdentity(context, errors);
      return await handleOperatorRemoveSuppression(
        {
          stores: context.stores,
          clock: context.clock,
          ...(context.circuitBreaker ? { circuitBreaker: context.circuitBreaker } : {}),
          pushProviderNames: new Set(context.providers.keys()),
        },
        identity.tenantKey,
        input,
      );
    },
  ),

  operatorListProviderHolds: boundContract.operatorListProviderHolds.handler(
    async ({ input, context, errors }) => {
      const identity = requireIdentity(context, errors);
      return await handleOperatorListProviderHolds(
        {
          stores: context.stores,
          clock: context.clock,
          ...(context.circuitBreaker ? { circuitBreaker: context.circuitBreaker } : {}),
          pushProviderNames: new Set(context.providers.keys()),
        },
        identity.tenantKey,
        input,
      );
    },
  ),

  operatorReleaseProviderHold: boundContract.operatorReleaseProviderHold.handler(
    async ({ input, context, errors }) => {
      const identity = requireIdentity(context, errors);
      return await handleOperatorReleaseProviderHold(
        {
          stores: context.stores,
          clock: context.clock,
          ...(context.circuitBreaker ? { circuitBreaker: context.circuitBreaker } : {}),
          pushProviderNames: new Set(context.providers.keys()),
        },
        identity.tenantKey,
        input,
      );
    },
  ),

  operatorListQuarantinedIntents: boundContract.operatorListQuarantinedIntents.handler(
    async ({ input, context, errors }) => {
      const identity = requireIdentity(context, errors);
      return await handleOperatorListQuarantinedIntents(
        {
          stores: context.stores,
          clock: context.clock,
          ...(context.circuitBreaker ? { circuitBreaker: context.circuitBreaker } : {}),
          pushProviderNames: new Set(context.providers.keys()),
        },
        identity.tenantKey,
        input,
      );
    },
  ),

  operatorReleaseQuarantinedIntent: boundContract.operatorReleaseQuarantinedIntent.handler(
    async ({ input, context, errors }) => {
      const identity = requireIdentity(context, errors);
      const res = await handleOperatorReleaseQuarantinedIntent(
        {
          stores: context.stores,
          clock: context.clock,
          ...(context.circuitBreaker ? { circuitBreaker: context.circuitBreaker } : {}),
          pushProviderNames: new Set(context.providers.keys()),
        },
        identity.tenantKey,
        input,
      );
      if (!res.found) {
        throw errors.NOT_FOUND(
          notFoundErrorData(
            'quarantined_intent',
            input.deliveryId,
            'Quarantined delivery intent not found.',
          ),
        );
      }
      return { ok: true, deliveryId: res.deliveryId };
    },
  ),

  operatorAbandonQuarantinedIntent: boundContract.operatorAbandonQuarantinedIntent.handler(
    async ({ input, context, errors }) => {
      const identity = requireIdentity(context, errors);
      const res = await handleOperatorAbandonQuarantinedIntent(
        {
          stores: context.stores,
          clock: context.clock,
          ...(context.circuitBreaker ? { circuitBreaker: context.circuitBreaker } : {}),
          pushProviderNames: new Set(context.providers.keys()),
        },
        identity.tenantKey,
        input,
      );
      if (!res.found) {
        throw errors.NOT_FOUND(
          notFoundErrorData(
            'quarantined_intent',
            input.deliveryId,
            'Quarantined delivery intent not found.',
          ),
        );
      }
      return { ok: true, deliveryId: res.deliveryId };
    },
  ),

  operatorGetChannelHealth: boundContract.operatorGetChannelHealth.handler(
    async ({ input, context, errors }) => {
      const identity = requireIdentity(context, errors);
      return await handleOperatorGetChannelHealth(
        {
          stores: context.stores,
          clock: context.clock,
          ...(context.circuitBreaker ? { circuitBreaker: context.circuitBreaker } : {}),
          pushProviderNames: new Set(context.providers.keys()),
        },
        identity.tenantKey,
        input,
      );
    },
  ),

  dispatch: boundContract.dispatch.handler(async ({ input, context, errors }) => {
    const identity = requireIdentity(context, errors);
    if (!context.gateway) {
      throw errors.INTERNAL({
        message: 'Notification gateway is not configured for dispatch.',
        data: {},
      });
    }
    const targetTenantKey = resolveDispatchTenantKey({
      principal: context.principal!,
      identityTenantKey: identity.tenantKey,
      requestedTenantKey: input.recipient.tenantKey,
      isInternalCaller: context.isInternalCaller,
      errors,
    });

    const pinnedRecipient = input.recipient.type === 'principal'
      ? {
        type: 'principal' as const,
        tenantKey: targetTenantKey,
        principalId: input.recipient.principalId,
        ...(input.recipient.actorId ? { excludeActorId: input.recipient.actorId } : {}),
        ...(input.recipient.preferredBindingId
          ? { preferredBindingId: input.recipient.preferredBindingId }
          : {}),
      }
      : input.recipient.type === 'capability'
      ? {
        type: 'capability' as const,
        tenantKey: targetTenantKey,
        capabilityScope: input.recipient.capabilityScope,
        grantId: input.recipient.grantId,
        ...(input.recipient.preferredBindingId
          ? { preferredBindingId: input.recipient.preferredBindingId }
          : {}),
      }
      : {
        type: 'topic' as const,
        tenantKey: targetTenantKey,
        topicKey: input.recipient.topicKey,
        ...(input.recipient.excludeActorId
          ? { excludeActorId: input.recipient.excludeActorId }
          : {}),
      };

    // S-B4 / #2898: Forward delivery timing & window controls into gateway.send()!
    let deliveryOptions: Record<string, unknown> | undefined;
    if (
      input.ttlSeconds !== undefined ||
      input.expiresAtIso !== undefined ||
      input.urgency !== undefined ||
      input.collapseKey !== undefined ||
      input.respectQuietHours !== undefined ||
      input.respectTenantSchedule !== undefined ||
      input.deferOutsideWindow !== undefined
    ) {
      let expiresAt: Temporal.Instant | undefined;
      if (input.expiresAtIso !== undefined) {
        try {
          expiresAt = Temporal.Instant.from(input.expiresAtIso);
        } catch {
          throw errors.VALIDATION_ERROR(validationErrorData('Invalid expiresAtIso instant.'));
        }
      }
      deliveryOptions = {
        ...(input.ttlSeconds !== undefined
          ? { ttl: Temporal.Duration.from({ seconds: input.ttlSeconds }) }
          : {}),
        ...(expiresAt ? { expiresAt } : {}),
        ...(input.urgency ? { urgency: input.urgency } : {}),
        ...(input.collapseKey ? { collapseKey: input.collapseKey } : {}),
        ...(input.respectQuietHours !== undefined
          ? { respectQuietHours: input.respectQuietHours }
          : {}),
        ...(input.respectTenantSchedule !== undefined
          ? { respectTenantSchedule: input.respectTenantSchedule }
          : {}),
        ...(input.deferOutsideWindow !== undefined
          ? { deferOutsideWindow: input.deferOutsideWindow }
          : {}),
      };
    }

    try {
      const receipt = await context.gateway.sendUnknown({
        kind: input.kind,
        idempotencyKey: input.idempotencyKey,
        ...(input.locale ? { locale: input.locale } : {}),
        recipient: pinnedRecipient,
        ...(input.channels ? { channels: input.channels } : {}),
        payload: input.payload,
        ...(deliveryOptions ? { delivery: deliveryOptions } : {}),
      });
      return {
        status: receipt.status,
        notificationId: receipt.notificationId,
        ...(receipt.inboxItemId ? { inboxItemId: receipt.inboxItemId } : {}),
        queuedPushCount: receipt.queuedPushCount,
        ...(receipt.queuedByChannel ? { queuedByChannel: receipt.queuedByChannel } : {}),
        ...(receipt.fanoutTaskId ? { fanoutTaskId: receipt.fanoutTaskId } : {}),
        ...(receipt.suppressedReason ? { suppressedReason: receipt.suppressedReason } : {}),
        ...(receipt.skippedPushBindings
          ? {
            skippedPushBindings: {
              count: receipt.skippedPushBindings.count,
              providers: [...receipt.skippedPushBindings.providers],
            },
          }
          : {}),
      };
    } catch (err) {
      if (err instanceof NotificationIdempotencyConflictError) {
        throw errors.IDEMPOTENCY_CONFLICT({ data: { existingId: err.existingNotificationId } });
      }
      if (err instanceof NotificationContractError || err instanceof RangeError) {
        throw errors.VALIDATION_ERROR(validationErrorData(err.message));
      }
      throw err;
    }
  }),

  upsertTopic: boundContract.upsertTopic.handler(async ({ input, context, errors }) => {
    const identity = requireIdentity(context, errors);
    await context.stores.topics.upsertTopic(
      {
        tenantKey: identity.tenantKey,
        topicKey: input.topicKey,
        ...(input.label ? { label: input.label } : {}),
      },
      context.clock.now(),
    );
    return { ok: true };
  }),

  subscribeTopic: boundContract.subscribeTopic.handler(async ({ input, context, errors }) => {
    const identity = requireIdentity(context, errors);
    await context.stores.topics.subscribe(
      identity.tenantKey,
      input.topicKey,
      { type: 'principal', principalId: input.principalId },
      context.clock.now(),
    );
    return { ok: true };
  }),

  unsubscribeTopic: boundContract.unsubscribeTopic.handler(async ({ input, context, errors }) => {
    const identity = requireIdentity(context, errors);
    await context.stores.topics.unsubscribe(
      identity.tenantKey,
      input.topicKey,
      { type: 'principal', principalId: input.principalId },
    );
    return { ok: true };
  }),
};

/** Assembled version-prefixed oRPC router mounted by `createPluginService`. */
export const notificationsRouter: { readonly [version: string]: AnyRouter } =
  assemblePluginContractRouter(boundContract, {
    version: 'v1',
    namespace: 'notifications',
    handlers: notificationsHandlers,
  });

/** Default binding caps re-exported for host composition. */
export { DEFAULT_MAX_BINDINGS_PER_CAPABILITY, DEFAULT_MAX_BINDINGS_PER_PRINCIPAL };
