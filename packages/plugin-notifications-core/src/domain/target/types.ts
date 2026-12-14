/**
 * Recipient, endpoint, generation-pinned binding, inbox, preferences, outbox, and ledger domain types.
 *
 * @module
 */

import type { NotificationChannel, NotificationSeverity } from '../../contract/types.ts';
import type { DeliveryOutcome, PushProjection, PushUrgency } from '../delivery/types.ts';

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

/** Versioned notification preferences document (`schemaVersion: 1`). */
export interface InboxPreferencesDocument {
  readonly schemaVersion: 1;
  readonly version: number;
  readonly locale?: string;
  readonly globalMuted: boolean;
  readonly channels: Readonly<Record<NotificationChannel, boolean>>;
  readonly categories: Readonly<Record<string, Readonly<Record<NotificationChannel, boolean>>>>;
  readonly quietHours?: InboxQuietHoursConfig;
  readonly updatedAt: Temporal.Instant;
}

/** Partial patch applied to {@linkcode InboxPreferencesDocument}. */
export type InboxPreferencesPatch = Partial<
  Pick<
    InboxPreferencesDocument,
    'locale' | 'globalMuted' | 'channels' | 'categories' | 'quietHours'
  >
>;

/** Durable delivery intent states enforcing crash-safe lease fencing. */
export type DeliveryIntentStatus =
  | 'pending'
  | 'leased'
  | 'sending'
  | 'accepted'
  | 'terminal'
  | 'ambiguous'
  | 'deferred';

/** Durable push delivery intent queued in `NotificationOutboxStorePort`. */
export interface DeliveryIntentRecord {
  readonly deliveryId: string;
  readonly notificationId: string;
  readonly idempotencyKey: string;
  readonly tenantKey: string;
  readonly bindingId: string;
  readonly bindingVersion: number;
  readonly endpointId: string;
  readonly endpointGeneration: number;
  readonly provider: string;
  readonly credentialVersion: string;
  readonly payload: PushProjection;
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
  readonly maxAttempts: number;
  readonly leaseToken?: string;
  readonly leaseExpiresAt?: Temporal.Instant;
  readonly nextAttemptAt: Temporal.Instant;
  readonly lastOutcome?: DeliveryOutcome;
  readonly createdAt: Temporal.Instant;
  readonly updatedAt: Temporal.Instant;
}

/** Redacted immutable delivery ledger audit entry (zero secrets or raw endpoints/PII). */
export interface DeliveryLedgerEntry {
  readonly id: string;
  readonly deliveryId: string;
  readonly notificationId: string;
  readonly tenantKey: string;
  readonly recipientDigest: string;
  readonly channel: NotificationChannel;
  readonly provider?: string;
  readonly relayOrigin?: string;
  readonly httpStatus?: number;
  readonly outcomeStatus: DeliveryOutcome['status'];
  readonly reasonCode?: string;
  readonly ttlSeconds?: number;
  readonly attemptNumber: number;
  readonly traceId?: string;
  readonly recordedAt: Temporal.Instant;
}
