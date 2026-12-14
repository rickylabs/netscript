/**
 * Recipient, endpoint, generation-pinned binding, inbox, preferences, outbox, and ledger domain types.
 *
 * @module
 */

import type { NotificationChannel, NotificationSeverity } from '../../contract/types.ts';
import type {
  DeliveryOutcome,
  EmailProjection,
  PushProjection,
  PushUrgency,
  SmsProjection,
} from '../delivery/types.ts';

/** Canonical non-null tenant key used for single-tenant apps (prevents SQL NULL uniqueness issues). */
export const DEFAULT_TENANT_KEY = '__default__' as const;

/** Normalize an optional tenant key to a non-null tenant key. */
export function normalizeTenantKey(tenantKey?: string | null): string {
  if (!tenantKey || tenantKey.trim().length === 0) return DEFAULT_TENANT_KEY;
  return tenantKey.trim();
}

/** Transport-level lifecycle status of a {@linkcode PushEndpointRecord}. */
export type PushEndpointStatus = 'active' | 'probation' | 'retired' | 'invalid';

/** Authorization-level lifecycle status of a {@linkcode NotificationBindingRecord}. */
export type NotificationBindingStatus = 'active' | 'revoked' | 'invalidated';

/** Supported client platforms for push device display. */
export type NotificationPlatform =
  | 'web'
  | 'ios_pwa'
  | 'android_web'
  | 'android_native'
  | 'ios_native'
  | 'desktop';

/** Discriminated target recipient for `gateway.send()`. */
export type NotificationRecipient =
  | {
    readonly type: 'principal';
    readonly tenantKey?: string;
    readonly principalId: string;
    readonly teamId?: string;
    readonly sessionId?: string;
    readonly excludeActorId?: string;
    readonly preferredBindingId?: string;
  }
  | {
    readonly type: 'capability';
    readonly tenantKey?: string;
    readonly capabilityScope: string;
    readonly grantId: string;
    readonly expiresAt?: Temporal.Instant;
    readonly preferredBindingId?: string;
  }
  | {
    readonly type: 'topic';
    readonly tenantKey?: string;
    readonly topicKey: string;
    readonly excludeActorId?: string;
  };

/** Owner identity attached to a {@linkcode NotificationBindingRecord}. */
export type NotificationBindingOwner =
  | {
    readonly type: 'principal';
    readonly principalId: string;
    readonly sessionId?: string;
    readonly sessionExpiresAt?: Temporal.Instant;
  }
  | {
    readonly type: 'capability';
    readonly capabilityScope: string;
    readonly grantId: string;
    readonly grantExpiresAt?: Temporal.Instant;
  };

/** Transport-level push endpoint record with monotonic integer generation fencing. */
export interface PushEndpointRecord<TAddress = unknown> {
  readonly id: string;
  readonly tenantKey: string;
  readonly provider: string;
  readonly addressDigest: string;
  readonly generation: number;
  readonly credentialVersion: string;
  readonly address: TAddress;
  readonly status: PushEndpointStatus;
  readonly generationActivatedAt: Temporal.Instant;
  readonly consecutive404Count: number;
  readonly first404At?: Temporal.Instant;
  readonly last404At?: Temporal.Instant;
  readonly lastAcceptedAt?: Temporal.Instant;
  readonly createdAt: Temporal.Instant;
  readonly updatedAt: Temporal.Instant;
}

/** Authorization binding pinned strictly to `(endpointId, endpointGeneration)`. */
export interface NotificationBindingRecord {
  readonly id: string;
  readonly version: number;
  readonly tenantKey: string;
  readonly endpointId: string;
  readonly endpointGeneration: number;
  readonly owner: NotificationBindingOwner;
  readonly deviceId: string;
  readonly deviceLabel?: string;
  readonly platform?: NotificationPlatform;
  readonly status: NotificationBindingStatus;
  readonly createdAt: Temporal.Instant;
  readonly updatedAt: Temporal.Instant;
}

/** Result of ordinary server-side binding revocation (never exposes cross-tenant counts). */
export interface RevokeBindingResult {
  readonly revoked: boolean;
}

/** Action state persisted on an inbox item. */
export interface InboxItemActionRecord {
  readonly id: string;
  readonly label: string;
  readonly style: 'primary' | 'secondary' | 'destructive';
  readonly confirm?: boolean;
  readonly state: 'idle' | 'pending' | 'completed' | 'failed';
  readonly resultSummary?: string;
  readonly updatedAt?: Temporal.Instant;
}

/** Tab identifiers supported by inbox queries. */
export type InboxTabId = 'all' | 'unread' | 'snoozed' | 'archived';

/** Persisted in-app notification inbox record. */
export interface InboxItemRecord {
  readonly id: string;
  readonly version: number;
  readonly tenantKey: string;
  readonly recipientKey: string;
  readonly principalId: string;
  readonly contractVersion: number;
  readonly kind: string;
  readonly category: string;
  readonly severity: NotificationSeverity;
  readonly title: string;
  readonly body?: string;
  readonly href?: string;
  readonly icon?: string;
  readonly avatarUrl?: string;
  readonly groupKey?: string;
  readonly tags?: readonly string[];
  readonly payload: Readonly<Record<string, unknown>>;
  readonly actions?: readonly InboxItemActionRecord[];
  readonly deliveredChannels: readonly NotificationChannel[];
  readonly createdAt: Temporal.Instant;
  readonly seenAt?: Temporal.Instant | null;
  readonly readAt?: Temporal.Instant | null;
  readonly archivedAt?: Temporal.Instant | null;
  readonly snoozedUntil?: Temporal.Instant | null;
  readonly updatedAt: Temporal.Instant;
}

/** Per-tab inbox counters for a principal. */
export interface InboxCounts {
  readonly all: number;
  readonly unread: number;
  readonly snoozed: number;
  readonly archived: number;
}

/** Quiet-hours schedule configuration stored on recipient preferences. */
export interface InboxQuietHoursConfig {
  readonly enabled: boolean;
  readonly timeZone: string;
  readonly startTime: string;
  readonly endTime: string;
  readonly daysOfWeek: readonly (1 | 2 | 3 | 4 | 5 | 6 | 7)[];
}

/** Per-channel boolean preference toggles (push & in_app present on v1 docs; email & sms additive). */
export interface ChannelPreferenceToggles {
  readonly in_app: boolean;
  readonly push: boolean;
  readonly email?: boolean;
  readonly sms?: boolean;
}

/** Partial per-channel preference patch allowing deep merging of individual channels. */
export interface ChannelPreferencePatch {
  readonly in_app?: boolean;
  readonly push?: boolean;
  readonly email?: boolean;
  readonly sms?: boolean;
}

/** Versioned notification preferences document (`schemaVersion: 1`). */
export interface InboxPreferencesDocument {
  readonly schemaVersion: 1;
  readonly version: number;
  readonly locale?: string;
  readonly globalMuted: boolean;
  readonly channels: ChannelPreferenceToggles;
  readonly categories: Readonly<Record<string, ChannelPreferenceToggles>>;
  readonly quietHours?: InboxQuietHoursConfig;
  readonly updatedAt: Temporal.Instant;
}

/** Partial patch applied to {@linkcode InboxPreferencesDocument} (deep-merged per category channel). */
export interface InboxPreferencesPatch {
  readonly locale?: string;
  readonly globalMuted?: boolean;
  readonly channels?: ChannelPreferencePatch;
  readonly categories?: Readonly<Record<string, ChannelPreferencePatch>>;
  readonly quietHours?: InboxQuietHoursConfig;
}

/** Durable delivery intent states enforcing crash-safe lease fencing. */
export type DeliveryIntentStatus =
  | 'pending'
  | 'leased'
  | 'sending'
  | 'accepted'
  | 'terminal'
  | 'ambiguous'
  | 'deferred';

/** Recipient owner identity carried by an address-channel (`email` / `sms`) delivery intent. */
export type AddressChannelOwner =
  | {
    readonly type: 'principal';
    readonly principalId: string;
    readonly teamId?: string;
    readonly sessionId?: string;
  }
  | {
    readonly type: 'capability';
    readonly capabilityScope: string;
    readonly grantId: string;
    readonly expiresAt?: Temporal.Instant;
  };

/**
 * Durable route, fingerprint, and idempotency-window pinning record carried on an outbox intent
 * after an ambiguous handoff (RFC 0021 §4.5.1).
 */
export interface DeliveryRecoveryRecord {
  readonly routeIdentity: string;
  readonly provider: string;
  /** Keyed HMAC-SHA-256 fingerprint of the canonical outbound request body. */
  readonly requestFingerprint: string;
  /** Optional provider ownership version pinned at first dispatch for drift detection. */
  readonly ownershipVersion?: string;
  readonly firstHandoffAt: Temporal.Instant;
  readonly idempotencyRetryDeadline?: Temporal.Instant;
  readonly retryPolicy: 'same_idempotency_key_only' | 'manual_or_webhook_only';
  readonly providerMessageId?: string;
  readonly clientMessageId?: string;
}

/** Shared fields across both push and address-channel durable delivery intents. */
export interface BaseDeliveryIntentRecord {
  readonly deliveryId: string;
  readonly notificationId: string;
  readonly idempotencyKey: string;
  readonly tenantKey: string;
  /** Canonical recipient key (`sha256(tenantKey:principal:id)` or capability key) for erasure fencing. */
  readonly recipientKey?: string;
  /** Redacted non-PII recipient digest used by the abandoned-send reaper and audit ledger. */
  readonly auditRecipientDigest?: string;
  readonly provider: string;
  readonly credentialVersion: string;
  readonly urgency: PushUrgency;
  readonly collapseKey?: string;
  readonly correlationId?: string;
  readonly expiresAt: Temporal.Instant;
  readonly respectQuietHours: boolean;
  readonly respectTenantSchedule: boolean;
  readonly deferOutsideWindow: boolean;
  readonly allowAmbiguousRetry: boolean;
  readonly transitSkewAllowanceSeconds: number;
  readonly status: DeliveryIntentStatus;
  readonly attemptVersion: number;
  readonly attemptCount: number;
  /** Retry budget attempts consumed (excludes distributed wallet-hold deferrals). */
  readonly retryBudgetUsed?: number;
  readonly maxAttempts: number;
  readonly leaseToken?: string;
  readonly leaseExpiresAt?: Temporal.Instant;
  readonly nextAttemptAt: Temporal.Instant;
  readonly lastOutcome?: DeliveryOutcome;
  readonly recovery?: DeliveryRecoveryRecord;
  readonly createdAt: Temporal.Instant;
  readonly updatedAt: Temporal.Instant;
}

/** Durable push delivery intent queued in `NotificationOutboxStorePort` (v1/v2 compatible). */
export interface PushDeliveryIntentRecord extends BaseDeliveryIntentRecord {
  /** Discriminator (`undefined` on legacy v1 push intents, treated identically to `'push'`). */
  readonly channel?: 'push';
  readonly bindingId: string;
  readonly bindingVersion: number;
  readonly endpointId: string;
  readonly endpointGeneration: number;
  readonly payload: PushProjection;
}

/** Durable address-channel (`email` or `sms`) delivery intent queued in `NotificationOutboxStorePort`. */
export interface AddressChannelDeliveryIntentRecord extends BaseDeliveryIntentRecord {
  readonly channel: 'email' | 'sms';
  readonly recipientKey: string;
  readonly recipientOwner: AddressChannelOwner;
  readonly category: string;
  readonly locale?: string;
  /** Address-channel projection payload (scrubbed to `undefined` once settled terminal/accepted). */
  readonly channelPayload?: EmailProjection | SmsProjection;
}

/** Discriminated durable delivery intent queued in `NotificationOutboxStorePort`. */
export type DeliveryIntentRecord =
  | PushDeliveryIntentRecord
  | AddressChannelDeliveryIntentRecord;

/** Type guard distinguishing push intents (including legacy v1 push intents) from address-channel intents. */
export function isPushDeliveryIntent(
  intent: DeliveryIntentRecord,
): intent is PushDeliveryIntentRecord {
  return intent.channel === undefined || intent.channel === 'push';
}

/** Type guard distinguishing address-channel (`email` / `sms`) intents from push intents. */
export function isAddressChannelDeliveryIntent(
  intent: DeliveryIntentRecord,
): intent is AddressChannelDeliveryIntentRecord {
  return intent.channel === 'email' || intent.channel === 'sms';
}

/** Asynchronous delivery receipt statuses recorded from provider webhooks or status polling. */
export type DeliveryReceiptStatus =
  | 'delivered'
  | 'bounced_hard'
  | 'bounced_soft'
  | 'complained'
  | 'undelivered'
  | 'deferred'
  | 'operator_released'
  | 'operator_abandoned';

/** Unified ledger outcome status union covering synchronous attempts, async receipts, and operator actions. */
export type DeliveryLedgerOutcomeStatus = DeliveryOutcome['status'] | DeliveryReceiptStatus;

/** Redacted immutable delivery ledger audit entry (zero secrets or raw endpoints/PII). */
export interface DeliveryLedgerEntry {
  readonly id: string;
  readonly deliveryId: string;
  readonly notificationId: string;
  readonly tenantKey: string;
  readonly recipientDigest: string;
  readonly channel: NotificationChannel;
  readonly entryKind?: 'attempt' | 'receipt' | 'operator_action';
  readonly provider?: string;
  readonly providerMessageId?: string;
  readonly relayOrigin?: string;
  readonly httpStatus?: number;
  readonly outcomeStatus: DeliveryLedgerOutcomeStatus;
  readonly reasonCode?: string;
  readonly ttlSeconds?: number;
  readonly segmentCount?: number;
  readonly attemptNumber: number;
  readonly traceId?: string;
  readonly recordedAt: Temporal.Instant;
}
