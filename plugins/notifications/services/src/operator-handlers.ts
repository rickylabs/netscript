/**
 * Operator delivery-problem procedure handlers for `plugins/notifications` (`#2917` points 1–3):
 * suppressions, distributed provider holds, quarantined ambiguous sends with immutable ledger
 * audit entries, and single-read tenant channel health summaries.
 *
 * @module
 */

import type { DeliveryLedgerOutcomeStatus } from '@netscript/plugin-notifications-core/domain/target';
import type { NotificationClockPort } from '@netscript/plugin-notifications-core/ports/providers';
import type { NotificationCircuitBreakerPort } from '@netscript/plugin-notifications-core/ports/security';
import type {
  NotificationProviderHoldRecord,
  NotificationStores,
  NotificationSuppressionRecord,
  NotificationSuppressionScope,
  QuarantinedIntentSummary,
} from '@netscript/plugin-notifications-core/ports/stores';

/** Minimal router context subset required by `#2917` operator handlers. */
export interface OperatorHandlerContext {
  readonly stores: NotificationStores;
  readonly clock: NotificationClockPort;
  readonly circuitBreaker?: NotificationCircuitBreakerPort;
  readonly pushProviderNames: ReadonlySet<string>;
}

const TERMINAL_FAILURE_STATUSES: ReadonlySet<DeliveryLedgerOutcomeStatus> = new Set([
  'invalid_target',
  'invalid_config',
  'unregistered',
  'payload_too_large',
  'bounced_hard',
  'complained',
  'undelivered',
  'ambiguous_outcome',
]);

function projectSuppression(rec: NotificationSuppressionRecord) {
  return {
    tenantKey: rec.tenantKey,
    channel: rec.channel,
    recipientDigest: rec.recipientDigest,
    reason: rec.reason,
    scope: rec.scope,
    ...(rec.sourceProvider ? { sourceProvider: rec.sourceProvider } : {}),
    ...(rec.sourceEventId ? { sourceEventId: rec.sourceEventId } : {}),
    createdAt: rec.createdAt.toString(),
  };
}

function projectProviderHold(hold: NotificationProviderHoldRecord) {
  return {
    tenantKey: hold.tenantKey,
    channel: hold.channel,
    provider: hold.provider,
    routeIdentity: hold.routeIdentity,
    reasonCode: hold.reasonCode,
    holdUntil: hold.holdUntil.toString(),
    updatedAt: hold.updatedAt.toString(),
  };
}

function projectQuarantinedIntent(item: QuarantinedIntentSummary) {
  return {
    deliveryId: item.deliveryId,
    notificationId: item.notificationId,
    channel: item.channel,
    provider: item.provider,
    auditRecipientDigest: item.auditRecipientDigest,
    attemptCount: item.attemptCount,
    ...(item.reasonCode ? { reasonCode: item.reasonCode } : {}),
    ...(item.recovery?.retryPolicy ? { retryPolicy: item.recovery.retryPolicy } : {}),
    ...(item.recovery?.providerMessageId
      ? { providerMessageId: item.recovery.providerMessageId }
      : {}),
    ...(item.recovery?.clientMessageId ? { clientMessageId: item.recovery.clientMessageId } : {}),
    expiresAt: item.expiresAt.toString(),
    updatedAt: item.updatedAt.toString(),
  };
}

export interface WireSuppressionItem {
  readonly tenantKey: string;
  readonly channel: 'email' | 'sms';
  readonly recipientDigest: string;
  readonly reason: NotificationSuppressionRecord['reason'];
  readonly scope: NotificationSuppressionScope;
  readonly sourceProvider?: string;
  readonly sourceEventId?: string;
  readonly createdAt: string;
}

export interface WireProviderHoldItem {
  readonly tenantKey: string;
  readonly channel: 'email' | 'sms';
  readonly provider: string;
  readonly routeIdentity: string;
  readonly reasonCode: 'wallet_exhausted' | 'quota_exhausted';
  readonly holdUntil: string;
  readonly updatedAt: string;
}

export interface WireQuarantinedIntentItem {
  readonly deliveryId: string;
  readonly notificationId: string;
  readonly channel: 'push' | 'email' | 'sms';
  readonly provider: string;
  readonly auditRecipientDigest: string;
  readonly attemptCount: number;
  readonly reasonCode?: string;
  readonly retryPolicy?: 'same_idempotency_key_only' | 'manual_or_webhook_only';
  readonly providerMessageId?: string;
  readonly clientMessageId?: string;
  readonly expiresAt: string;
  readonly updatedAt: string;
}

export interface WireChannelHealthSummary {
  readonly channel: 'push' | 'email' | 'sms';
  readonly healthStatus: 'healthy' | 'degraded' | 'halted';
  readonly openBreakers: {
    readonly provider: string;
    readonly credentialId: string;
    readonly relayOrigin: string;
    readonly state: 'open' | 'half_open';
    readonly failureCount: number;
    readonly cooldownUntil?: string;
  }[];
  readonly activeHolds: WireProviderHoldItem[];
  readonly suppressedCount: number;
  readonly quarantinedCount: number;
  readonly recentTerminalFailuresByReason: Record<string, number>;
}

/** List redacted suppressions for the operator's tenant (`#2917` point 1). */
export async function handleOperatorListSuppressions(
  ctx: OperatorHandlerContext,
  tenantKey: string,
  input: {
    readonly channel?: 'email' | 'sms';
    readonly cursor?: string | null;
    readonly limit?: number;
  },
): Promise<{ readonly items: WireSuppressionItem[]; readonly nextCursor: string | null }> {
  if (!ctx.stores.suppressions) {
    return { items: [], nextCursor: null };
  }
  const page = await ctx.stores.suppressions.listSuppressions({
    tenantKey,
    ...(input.channel ? { channel: input.channel } : {}),
    cursor: input.cursor ?? null,
    limit: input.limit ?? 50,
  });
  return {
    items: page.items.map(projectSuppression),
    nextCursor: page.nextCursor ?? null,
  };
}

/** Remove one or all suppression scopes for a `(tenantKey, channel, recipientDigest)` (`#2917` point 1). */
export async function handleOperatorRemoveSuppression(
  ctx: OperatorHandlerContext,
  tenantKey: string,
  input: {
    readonly channel: 'email' | 'sms';
    readonly recipientDigest: string;
    readonly scope?: NotificationSuppressionScope;
  },
): Promise<{ readonly ok: boolean; readonly removedCount: number }> {
  if (!ctx.stores.suppressions) {
    return { ok: true, removedCount: 0 };
  }
  const removedCount = await ctx.stores.suppressions.removeSuppression({
    tenantKey,
    channel: input.channel,
    recipientDigest: input.recipientDigest,
    ...(input.scope ? { scope: input.scope } : {}),
  });
  return { ok: true, removedCount };
}

/** List active distributed provider wallet/quota holds (`#2917` point 1). */
export async function handleOperatorListProviderHolds(
  ctx: OperatorHandlerContext,
  tenantKey: string,
  input: { readonly channel?: 'email' | 'sms' },
): Promise<{ readonly holds: WireProviderHoldItem[] }> {
  if (!ctx.stores.providerHolds) {
    return { holds: [] };
  }
  const holds = await ctx.stores.providerHolds.listActiveHolds({
    tenantKey,
    ...(input.channel ? { channel: input.channel } : {}),
    now: ctx.clock.now(),
  });
  return { holds: holds.map(projectProviderHold) };
}

/** Release a distributed provider wallet/quota hold after topping up or fixing quota (`#2917` point 1). */
export async function handleOperatorReleaseProviderHold(
  ctx: OperatorHandlerContext,
  tenantKey: string,
  input: {
    readonly channel: 'email' | 'sms';
    readonly provider: string;
    readonly routeIdentity: string;
  },
): Promise<{ readonly released: boolean }> {
  if (!ctx.stores.providerHolds) {
    return { released: false };
  }
  const released = await ctx.stores.providerHolds.releaseHold({
    tenantKey,
    channel: input.channel,
    provider: input.provider,
    routeIdentity: input.routeIdentity,
  });
  return { released };
}

/** List quarantined `ambiguous` intents awaiting operator review (`#2917` point 2). */
export async function handleOperatorListQuarantinedIntents(
  ctx: OperatorHandlerContext,
  tenantKey: string,
  input: {
    readonly channel?: 'push' | 'email' | 'sms';
    readonly limit?: number;
  },
): Promise<{ readonly intents: WireQuarantinedIntentItem[] }> {
  if (!ctx.stores.outbox.listQuarantinedIntents) {
    return { intents: [] };
  }
  const items = await ctx.stores.outbox.listQuarantinedIntents({
    tenantKey,
    ...(input.channel ? { channel: input.channel } : {}),
    limit: input.limit ?? 50,
  });
  return { intents: items.map(projectQuarantinedIntent) };
}

/** Release a quarantined `ambiguous` intent back to `pending` and append an audit ledger entry (`#2917` point 2). */
export async function handleOperatorReleaseQuarantinedIntent(
  ctx: OperatorHandlerContext,
  tenantKey: string,
  input: {
    readonly deliveryId: string;
    readonly forceFreshAttempt?: boolean;
  },
): Promise<{ readonly found: boolean; readonly deliveryId: string }> {
  if (!ctx.stores.outbox.releaseQuarantinedIntent) {
    return { found: false, deliveryId: input.deliveryId };
  }
  const now = ctx.clock.now();
  const res = await ctx.stores.outbox.releaseQuarantinedIntent({
    tenantKey,
    deliveryId: input.deliveryId,
    now,
    ...(input.forceFreshAttempt !== undefined
      ? { forceFreshAttempt: input.forceFreshAttempt }
      : {}),
  });
  if (!res.released) {
    return { found: false, deliveryId: input.deliveryId };
  }
  if (res.summary) {
    await ctx.stores.ledger.appendAttempt({
      id: `oprel_${crypto.randomUUID().replaceAll('-', '')}`,
      deliveryId: res.summary.deliveryId,
      notificationId: res.summary.notificationId,
      tenantKey,
      recipientDigest: res.summary.auditRecipientDigest,
      channel: res.summary.channel,
      provider: res.summary.provider,
      ...(res.summary.recovery?.providerMessageId
        ? { providerMessageId: res.summary.recovery.providerMessageId }
        : {}),
      outcomeStatus: 'operator_released',
      reasonCode: input.forceFreshAttempt
        ? 'operator_released_fresh'
        : 'operator_released_same_key',
      ttlSeconds: 0,
      attemptNumber: res.summary.attemptCount,
      recordedAt: now,
    });
  }
  return { found: true, deliveryId: input.deliveryId };
}

/** Permanently abandon a quarantined `ambiguous` intent and append an audit ledger entry (`#2917` point 2). */
export async function handleOperatorAbandonQuarantinedIntent(
  ctx: OperatorHandlerContext,
  tenantKey: string,
  input: {
    readonly deliveryId: string;
    readonly reason?: string;
  },
): Promise<{ readonly found: boolean; readonly deliveryId: string }> {
  if (!ctx.stores.outbox.abandonQuarantinedIntent) {
    return { found: false, deliveryId: input.deliveryId };
  }
  const now = ctx.clock.now();
  const res = await ctx.stores.outbox.abandonQuarantinedIntent({
    tenantKey,
    deliveryId: input.deliveryId,
    ...(input.reason ? { reason: input.reason } : {}),
    now,
  });
  if (!res.abandoned) {
    return { found: false, deliveryId: input.deliveryId };
  }
  if (res.summary) {
    await ctx.stores.ledger.appendAttempt({
      id: `opabn_${crypto.randomUUID().replaceAll('-', '')}`,
      deliveryId: res.summary.deliveryId,
      notificationId: res.summary.notificationId,
      tenantKey,
      recipientDigest: res.summary.auditRecipientDigest,
      channel: res.summary.channel,
      provider: res.summary.provider,
      ...(res.summary.recovery?.providerMessageId
        ? { providerMessageId: res.summary.recovery.providerMessageId }
        : {}),
      outcomeStatus: 'operator_abandoned',
      reasonCode: input.reason ?? 'operator_abandoned',
      ttlSeconds: 0,
      attemptNumber: res.summary.attemptCount,
      recordedAt: now,
    });
  }
  return { found: true, deliveryId: input.deliveryId };
}

/** Single-read tenant delivery-problem health summary (`#2917` point 3). */
export async function handleOperatorGetChannelHealth(
  ctx: OperatorHandlerContext,
  tenantKey: string,
  input: { readonly channel?: 'push' | 'email' | 'sms' },
): Promise<WireChannelHealthSummary> {
  const channel = input.channel ?? 'email';
  const now = ctx.clock.now();

  // 1. Open/half-open breakers scoped appropriately to the requested channel
  const allSnapshots = ctx.circuitBreaker ? await ctx.circuitBreaker.listSnapshots() : [];
  const openBreakers = allSnapshots
    .filter((snap) => snap.state === 'open' || snap.state === 'half_open')
    .filter((snap) => {
      const isPushProvider = ctx.pushProviderNames.has(snap.scope.provider) ||
        snap.scope.provider === 'webpush' ||
        snap.scope.provider === 'fcm';
      return channel === 'push' ? isPushProvider : !isPushProvider;
    })
    .map((snap) => ({
      provider: snap.scope.provider,
      credentialId: snap.scope.credentialId,
      relayOrigin: snap.scope.relayOrigin,
      state: snap.state as 'open' | 'half_open',
      failureCount: snap.failureCount,
      ...(snap.cooldownUntil ? { cooldownUntil: snap.cooldownUntil.toString() } : {}),
    }));

  // 2. Active distributed holds
  const activeHolds = channel !== 'push' && ctx.stores.providerHolds
    ? (await ctx.stores.providerHolds.listActiveHolds({ tenantKey, channel, now })).map(
      projectProviderHold,
    )
    : [];

  // 3. Suppressed address count (bounded pagination)
  let suppressedCount = 0;
  if (channel !== 'push' && ctx.stores.suppressions) {
    let cursor: string | null | undefined = null;
    for (let pageIdx = 0; pageIdx < 10; pageIdx++) {
      const page = await ctx.stores.suppressions.listSuppressions({
        tenantKey,
        channel,
        cursor,
        limit: 100,
      });
      suppressedCount += page.items.length;
      if (!page.nextCursor) break;
      cursor = page.nextCursor;
    }
  }

  // 4. Quarantined ambiguous sends count
  const quarantinedItems = ctx.stores.outbox.listQuarantinedIntents
    ? await ctx.stores.outbox.listQuarantinedIntents({ tenantKey, channel, limit: 100 })
    : [];
  const quarantinedCount = quarantinedItems.length;

  // 5. Recent terminal failures grouped by reason
  const recentLedger = await ctx.stores.ledger.listAttempts({
    tenantKey,
    channel,
    limit: 100,
  });
  const recentTerminalFailuresByReason: Record<string, number> = {};
  for (const entry of recentLedger.entries) {
    if (TERMINAL_FAILURE_STATUSES.has(entry.outcomeStatus)) {
      const key = entry.reasonCode ?? entry.outcomeStatus;
      recentTerminalFailuresByReason[key] = (recentTerminalFailuresByReason[key] ?? 0) + 1;
    }
  }

  const healthStatus: 'healthy' | 'degraded' | 'halted' = activeHolds.length > 0 ||
      openBreakers.some((b) => b.state === 'open')
    ? 'halted'
    : quarantinedCount > 0 ||
        openBreakers.length > 0 ||
        Object.keys(recentTerminalFailuresByReason).length > 0
    ? 'degraded'
    : 'healthy';

  return {
    channel,
    healthStatus,
    openBreakers,
    activeHolds,
    suppressedCount,
    quarantinedCount,
    recentTerminalFailuresByReason,
  };
}
