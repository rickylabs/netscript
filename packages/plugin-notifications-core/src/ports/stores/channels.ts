/**
 * Additive channel store ports for RFC 0021 Layer 2 address channels (`email`, `sms`) and `#2917`
 * operator delivery-problem controls: suppressions, distributed provider wallet holds, message
 * correlation, webhook deduplication, and quarantined intent management.
 *
 * @module
 */

import type { DeliveryRecoveryRecord } from '../../domain/target/types.ts';

/** Hierarchical suppression scope matching Layer 1 `EmailSuppressionScope` / `SmsSuppressionScope`. */
export type NotificationSuppressionScope =
  | { readonly level: 'all_channels' }
  | { readonly level: 'channel'; readonly channel: 'email' | 'sms' }
  | { readonly level: 'category'; readonly channel: 'email' | 'sms'; readonly category: string };

/** Suppression record persisted by {@linkcode NotificationSuppressionStorePort}. */
export interface NotificationSuppressionRecord {
  readonly tenantKey: string;
  readonly channel: 'email' | 'sms';
  readonly recipientDigest: string;
  readonly reason: 'hard_bounce' | 'complaint' | 'unsubscribe' | 'carrier_stop' | 'manual';
  readonly scope: NotificationSuppressionScope;
  readonly sourceProvider?: string;
  readonly sourceEventId?: string;
  readonly createdAt: Temporal.Instant;
}

/**
 * Suppression store port structurally compatible with Layer 1 `EmailSuppressionHook` /
 * `SmsSuppressionHook` via `asEmailSuppressionHook` / `asSmsSuppressionHook` (RFC 0021 §4.5.2).
 */
export interface NotificationSuppressionStorePort {
  readonly isSuppressed: (
    query: {
      readonly tenantKey: string;
      readonly channel: 'email' | 'sms';
      readonly recipientDigest: string;
      readonly category?: string;
    },
    signal?: AbortSignal,
  ) => Promise<NotificationSuppressionRecord | undefined>;
  readonly recordSuppression: (
    record: NotificationSuppressionRecord,
    signal?: AbortSignal,
  ) => Promise<void>;
  readonly listSuppressions: (
    query: {
      readonly tenantKey: string;
      readonly channel?: 'email' | 'sms';
      readonly cursor?: string | null;
      readonly limit: number;
    },
    signal?: AbortSignal,
  ) => Promise<{
    readonly items: readonly NotificationSuppressionRecord[];
    readonly nextCursor?: string | null;
  }>;
  /**
   * Remove suppression entry/entries for `(tenantKey, channel, recipientDigest)`.
   * When `scope` is omitted, removes ALL scopes (`all_channels`, `channel`, and every `category`
   * entry) for that `(tenantKey, channel, recipientDigest)` (`#2917` point 1).
   */
  readonly removeSuppression: (
    query: {
      readonly tenantKey: string;
      readonly channel: 'email' | 'sms';
      readonly recipientDigest: string;
      readonly scope?: NotificationSuppressionScope;
    },
    signal?: AbortSignal,
  ) => Promise<number>;
}

/** Distributed provider hold record (e.g. `402 wallet_exhausted` or `429 quota_exhausted`). */
export interface NotificationProviderHoldRecord {
  readonly tenantKey: string;
  readonly channel: 'email' | 'sms';
  readonly provider: string;
  readonly routeIdentity: string;
  readonly reasonCode: 'wallet_exhausted' | 'quota_exhausted';
  readonly holdUntil: Temporal.Instant;
  readonly updatedAt: Temporal.Instant;
}

/** Shared distributed hold port preventing cross-worker wallet-empty / quota-exhausted retry storms. */
export interface NotificationProviderHoldPort {
  readonly setHold: (record: NotificationProviderHoldRecord, signal?: AbortSignal) => Promise<void>;
  readonly checkHold: (
    query: {
      readonly tenantKey: string;
      readonly channel: 'email' | 'sms';
      readonly provider: string;
      readonly routeIdentity: string;
      readonly now: Temporal.Instant;
    },
    signal?: AbortSignal,
  ) => Promise<NotificationProviderHoldRecord | undefined>;
  readonly listActiveHolds: (
    query: {
      readonly tenantKey: string;
      readonly channel?: 'email' | 'sms';
      readonly now: Temporal.Instant;
    },
    signal?: AbortSignal,
  ) => Promise<readonly NotificationProviderHoldRecord[]>;
  readonly releaseHold: (
    query: {
      readonly tenantKey: string;
      readonly channel: 'email' | 'sms';
      readonly provider: string;
      readonly routeIdentity: string;
    },
    signal?: AbortSignal,
  ) => Promise<boolean>;
}

/** Durable correlation mapping `(provider, providerAccountId, providerMessageId)` to tenant/delivery. */
export interface NotificationMessageCorrelationRecord {
  readonly provider: string;
  readonly providerAccountId: string;
  readonly providerMessageId: string;
  readonly tenantKey: string;
  readonly channel: 'email' | 'sms';
  readonly notificationId: string;
  readonly deliveryId: string;
  readonly category: string;
  readonly recipientDigest: string;
  readonly createdAt: Temporal.Instant;
}

/** Tenant-bound correlation store ensuring webhooks never cross tenant boundaries. */
export interface NotificationMessageCorrelationPort {
  readonly recordCorrelation: (
    record: NotificationMessageCorrelationRecord,
    signal?: AbortSignal,
  ) => Promise<void>;
  readonly findByProviderMessageId: (
    query: {
      readonly provider: string;
      readonly providerAccountId: string;
      readonly providerMessageId: string;
    },
    signal?: AbortSignal,
  ) => Promise<NotificationMessageCorrelationRecord | undefined>;
}

/** Idempotent webhook delivery deduplication store (`webhook-id` / `svix-id`). */
export interface WebhookEventDedupePort {
  /** Atomically claim `(provider, providerAccountId, eventId)`. Returns `true` if first time seen. */
  readonly claimEvent: (
    input: {
      readonly provider: string;
      readonly providerAccountId: string;
      readonly eventId: string;
      readonly now: Temporal.Instant;
      readonly ttlSeconds?: number;
    },
    signal?: AbortSignal,
  ) => Promise<boolean>;
}

/** Redacted summary of a quarantined `ambiguous` delivery intent for operator review (`#2917`). */
export interface QuarantinedIntentSummary {
  readonly deliveryId: string;
  readonly notificationId: string;
  readonly tenantKey: string;
  readonly channel: 'push' | 'email' | 'sms';
  readonly provider: string;
  readonly auditRecipientDigest: string;
  readonly attemptCount: number;
  readonly reasonCode?: string;
  readonly recovery?: DeliveryRecoveryRecord;
  readonly expiresAt: Temporal.Instant;
  readonly updatedAt: Temporal.Instant;
}
