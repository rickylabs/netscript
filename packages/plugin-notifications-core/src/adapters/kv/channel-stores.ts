/**
 * KV-backed RFC 0021 Layer 2 channel stores: hierarchical suppressions, distributed provider
 * wallet/quota holds, tenant-bound provider message correlation, and webhook event deduplication.
 *
 * @module
 */

import type { KvKey, KvStore } from '@netscript/kv';
import type {
  NotificationMessageCorrelationPort,
  NotificationMessageCorrelationRecord,
  NotificationProviderHoldPort,
  NotificationProviderHoldRecord,
  NotificationSuppressionRecord,
  NotificationSuppressionScope,
  NotificationSuppressionStorePort,
  WebhookEventDedupePort,
} from '../../ports/stores/channels.ts';

function scopeKeySegment(scope: NotificationSuppressionScope): string {
  if (scope.level === 'all_channels') return 'all_channels';
  if (scope.level === 'channel') return `channel:${scope.channel}`;
  return `category:${scope.channel}:${scope.category}`;
}

interface PersistedSuppressionDto {
  readonly tenantKey: string;
  readonly channel: 'email' | 'sms';
  readonly recipientDigest: string;
  readonly reason: NotificationSuppressionRecord['reason'];
  readonly scope: NotificationSuppressionScope;
  readonly sourceProvider?: string;
  readonly sourceEventId?: string;
  readonly createdAtIso: string;
}

interface PersistedHoldDto {
  readonly tenantKey: string;
  readonly channel: 'email' | 'sms';
  readonly provider: string;
  readonly routeIdentity: string;
  readonly reasonCode: 'wallet_exhausted' | 'quota_exhausted';
  readonly holdUntilIso: string;
  readonly updatedAtIso: string;
}

interface PersistedCorrelationDto {
  readonly provider: string;
  readonly providerAccountId: string;
  readonly providerMessageId: string;
  readonly tenantKey: string;
  readonly channel: 'email' | 'sms';
  readonly notificationId: string;
  readonly deliveryId: string;
  readonly category: string;
  readonly recipientDigest: string;
  readonly createdAtIso: string;
}

/** Create KV-backed RFC 0021 Layer 2 channel stores sharing the same key prefix. */
export function createKvNotificationChannelStores(
  kv: KvStore,
  prefix: KvKey,
): {
  readonly suppressions: NotificationSuppressionStorePort;
  readonly providerHolds: NotificationProviderHoldPort;
  readonly messageCorrelations: NotificationMessageCorrelationPort;
  readonly webhookDedupe: WebhookEventDedupePort;
} {
  const supKey = (
    tenantKey: string,
    channel: 'email' | 'sms',
    recipientDigest: string,
    scope: NotificationSuppressionScope,
  ): KvKey => [
    ...prefix,
    'suppressions',
    tenantKey,
    channel,
    recipientDigest,
    scopeKeySegment(scope),
  ];

  const holdKey = (
    tenantKey: string,
    channel: 'email' | 'sms',
    provider: string,
    routeIdentity: string,
  ): KvKey => [...prefix, 'provider_holds', tenantKey, channel, provider, routeIdentity];

  const corrKey = (
    provider: string,
    providerAccountId: string,
    providerMessageId: string,
  ): KvKey => [...prefix, 'msg_corr', provider, providerAccountId, providerMessageId];

  const dedupeKey = (
    provider: string,
    providerAccountId: string,
    eventId: string,
  ): KvKey => [...prefix, 'wh_dedupe', provider, providerAccountId, eventId];

  const fromSup = (dto: PersistedSuppressionDto): NotificationSuppressionRecord => ({
    tenantKey: dto.tenantKey,
    channel: dto.channel,
    recipientDigest: dto.recipientDigest,
    reason: dto.reason,
    scope: dto.scope,
    ...(dto.sourceProvider ? { sourceProvider: dto.sourceProvider } : {}),
    ...(dto.sourceEventId ? { sourceEventId: dto.sourceEventId } : {}),
    createdAt: Temporal.Instant.from(dto.createdAtIso),
  });

  const fromHold = (dto: PersistedHoldDto): NotificationProviderHoldRecord => ({
    tenantKey: dto.tenantKey,
    channel: dto.channel,
    provider: dto.provider,
    routeIdentity: dto.routeIdentity,
    reasonCode: dto.reasonCode,
    holdUntil: Temporal.Instant.from(dto.holdUntilIso),
    updatedAt: Temporal.Instant.from(dto.updatedAtIso),
  });

  const suppressions: NotificationSuppressionStorePort = {
    isSuppressed: async ({ tenantKey, channel, recipientDigest, category }) => {
      const candidates: NotificationSuppressionScope[] = [
        { level: 'all_channels' },
        { level: 'channel', channel },
        ...(category ? [{ level: 'category' as const, channel, category }] : []),
      ];
      for (const scope of candidates) {
        const entry = await kv.get<PersistedSuppressionDto>(
          supKey(tenantKey, channel, recipientDigest, scope),
        );
        if (entry?.value) return fromSup(entry.value);
      }
      return undefined;
    },

    recordSuppression: async (record) => {
      const dto: PersistedSuppressionDto = {
        tenantKey: record.tenantKey,
        channel: record.channel,
        recipientDigest: record.recipientDigest,
        reason: record.reason,
        scope: record.scope,
        ...(record.sourceProvider ? { sourceProvider: record.sourceProvider } : {}),
        ...(record.sourceEventId ? { sourceEventId: record.sourceEventId } : {}),
        createdAtIso: record.createdAt.toString(),
      };
      await kv.set(
        supKey(record.tenantKey, record.channel, record.recipientDigest, record.scope),
        dto,
      );
    },

    listSuppressions: async ({ tenantKey, channel, limit }) => {
      const base: KvKey = channel
        ? [...prefix, 'suppressions', tenantKey, channel]
        : [...prefix, 'suppressions', tenantKey];
      const items: NotificationSuppressionRecord[] = [];
      for await (const entry of kv.list<PersistedSuppressionDto>({ prefix: base })) {
        if (!entry.value) continue;
        items.push(fromSup(entry.value));
        if (items.length >= limit) break;
      }
      return { items, nextCursor: null };
    },

    removeSuppression: async ({ tenantKey, channel, recipientDigest, scope }) => {
      if (scope) {
        const k = supKey(tenantKey, channel, recipientDigest, scope);
        const existing = await kv.get<PersistedSuppressionDto>(k);
        if (!existing) return 0;
        await kv.delete(k);
        return 1;
      }
      let removed = 0;
      const base: KvKey = [...prefix, 'suppressions', tenantKey, channel, recipientDigest];
      for await (const entry of kv.list<PersistedSuppressionDto>({ prefix: base })) {
        await kv.delete(entry.key);
        removed += 1;
      }
      return removed;
    },
  };

  const providerHolds: NotificationProviderHoldPort = {
    setHold: async (record) => {
      const dto: PersistedHoldDto = {
        tenantKey: record.tenantKey,
        channel: record.channel,
        provider: record.provider,
        routeIdentity: record.routeIdentity,
        reasonCode: record.reasonCode,
        holdUntilIso: record.holdUntil.toString(),
        updatedAtIso: record.updatedAt.toString(),
      };
      await kv.set(
        holdKey(record.tenantKey, record.channel, record.provider, record.routeIdentity),
        dto,
      );
    },

    checkHold: async ({ tenantKey, channel, provider, routeIdentity, now }) => {
      const entry = await kv.get<PersistedHoldDto>(
        holdKey(tenantKey, channel, provider, routeIdentity),
      );
      if (!entry?.value) return undefined;
      const rec = fromHold(entry.value);
      return Temporal.Instant.compare(rec.holdUntil, now) > 0 ? rec : undefined;
    },

    listActiveHolds: async ({ tenantKey, channel, now }) => {
      const base: KvKey = channel
        ? [...prefix, 'provider_holds', tenantKey, channel]
        : [...prefix, 'provider_holds', tenantKey];
      const holds: NotificationProviderHoldRecord[] = [];
      for await (const entry of kv.list<PersistedHoldDto>({ prefix: base })) {
        if (!entry.value) continue;
        const rec = fromHold(entry.value);
        if (Temporal.Instant.compare(rec.holdUntil, now) > 0) {
          holds.push(rec);
        }
      }
      return holds;
    },

    releaseHold: async ({ tenantKey, channel, provider, routeIdentity }) => {
      const k = holdKey(tenantKey, channel, provider, routeIdentity);
      const existing = await kv.get<PersistedHoldDto>(k);
      if (!existing) return false;
      await kv.delete(k);
      return true;
    },
  };

  const messageCorrelations: NotificationMessageCorrelationPort = {
    recordCorrelation: async (record) => {
      const dto: PersistedCorrelationDto = {
        provider: record.provider,
        providerAccountId: record.providerAccountId,
        providerMessageId: record.providerMessageId,
        tenantKey: record.tenantKey,
        channel: record.channel,
        notificationId: record.notificationId,
        deliveryId: record.deliveryId,
        category: record.category,
        recipientDigest: record.recipientDigest,
        createdAtIso: record.createdAt.toString(),
      };
      await kv.set(
        corrKey(record.provider, record.providerAccountId, record.providerMessageId),
        dto,
      );
    },

    findByProviderMessageId: async ({ provider, providerAccountId, providerMessageId }) => {
      const entry = await kv.get<PersistedCorrelationDto>(
        corrKey(provider, providerAccountId, providerMessageId),
      );
      if (!entry?.value) return undefined;
      const d = entry.value;
      const rec: NotificationMessageCorrelationRecord = {
        provider: d.provider,
        providerAccountId: d.providerAccountId,
        providerMessageId: d.providerMessageId,
        tenantKey: d.tenantKey,
        channel: d.channel,
        notificationId: d.notificationId,
        deliveryId: d.deliveryId,
        category: d.category,
        recipientDigest: d.recipientDigest,
        createdAt: Temporal.Instant.from(d.createdAtIso),
      };
      return rec;
    },
  };

  const webhookDedupe: WebhookEventDedupePort = {
    claimEvent: async ({ provider, providerAccountId, eventId, now, ttlSeconds }) => {
      const k = dedupeKey(provider, providerAccountId, eventId);
      const existing = await kv.get<{ readonly claimedAtIso: string }>(k);
      if (existing) return false;
      if (typeof kv.atomic === 'function') {
        const res = await kv.atomic(
          [{ key: k, versionstamp: null }],
          [{
            type: 'set',
            key: k,
            value: { claimedAtIso: now.toString() },
            ...(ttlSeconds ? { ttlMs: ttlSeconds * 1_000 } : {}),
          }],
        );
        return res.ok;
      }
      await kv.set(k, { claimedAtIso: now.toString() });
      return true;
    },
  };

  return { suppressions, providerHolds, messageCorrelations, webhookDedupe };
}
