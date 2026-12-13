/**
 * Portable versioned KV persistence DTO codecs and colon-free ASCII key helpers.
 *
 * Never persists raw `Temporal.Instant` or `Temporal.Duration` objects into KV (native Deno KV
 * rejects structured-cloning Temporal values).
 *
 * @module
 */

import type {
  DeliveryIntentRecord,
  DeliveryLedgerEntry,
  InboxItemRecord,
  InboxPreferencesDocument,
  NotificationBindingOwner,
  NotificationBindingRecord,
  PushEndpointRecord,
} from '../../domain/target/mod.ts';
import type { FanoutTaskRecord } from '../../ports/stores/mod.ts';

/**
 * Bijectively encode an arbitrary string into a colon-free, non-numeric ASCII KV key segment.
 *
 * Escapes `~` (`~7E`) and percent-encoded octets (`%XX` -> `~XX`) so distinct strings like
 * `"a@b"` and `"a~40b"` or `"a_40b"` never collide.
 */
export function encodeKvSegment(prefix: string, raw: string): string {
  const safe = encodeURIComponent(raw)
    .replaceAll('~', '~7E')
    .replaceAll(':', '%3A')
    .replaceAll('%', '~');
  return `${prefix}_${safe}`;
}

/** Format a `Temporal.Instant` as a 16-digit zero-padded UTC epoch-millisecond ASCII sort key. */
export function formatSortableTimestamp(instant: Temporal.Instant): string {
  const ms = Math.max(0, instant.epochMilliseconds);
  return `ts_${String(ms).padStart(16, '0')}`;
}

/** Serialize a `Temporal.Instant` as an ISO-8601 UTC string. */
export function encodeInstant(instant: Temporal.Instant): string {
  return instant.toString();
}

/** Deserialize an ISO-8601 UTC string into a `Temporal.Instant`. */
export function decodeInstant(iso: string): Temporal.Instant {
  return Temporal.Instant.from(iso);
}

/** Persisted KV DTO for {@linkcode PushEndpointRecord}. */
export interface PersistedEndpointDto {
  readonly _v: 1;
  readonly id: string;
  readonly tenantKey: string;
  readonly provider: string;
  readonly addressDigest: string;
  readonly generation: number;
  readonly credentialVersion: string;
  readonly address: unknown;
  readonly status: PushEndpointRecord['status'];
  readonly generationActivatedAtIso: string;
  readonly consecutive404Count: number;
  readonly first404AtIso?: string;
  readonly last404AtIso?: string;
  readonly lastAcceptedAtIso?: string;
  readonly createdAtIso: string;
  readonly updatedAtIso: string;
}

/** Encode a {@linkcode PushEndpointRecord} for KV storage. */
export function toEndpointDto(record: PushEndpointRecord): PersistedEndpointDto {
  return {
    _v: 1,
    id: record.id,
    tenantKey: record.tenantKey,
    provider: record.provider,
    addressDigest: record.addressDigest,
    generation: record.generation,
    credentialVersion: record.credentialVersion,
    address: record.address,
    status: record.status,
    generationActivatedAtIso: encodeInstant(record.generationActivatedAt),
    consecutive404Count: record.consecutive404Count,
    ...(record.first404At ? { first404AtIso: encodeInstant(record.first404At) } : {}),
    ...(record.last404At ? { last404AtIso: encodeInstant(record.last404At) } : {}),
    ...(record.lastAcceptedAt ? { lastAcceptedAtIso: encodeInstant(record.lastAcceptedAt) } : {}),
    createdAtIso: encodeInstant(record.createdAt),
    updatedAtIso: encodeInstant(record.updatedAt),
  };
}

/** Decode a {@linkcode PersistedEndpointDto} back into a domain record. */
export function fromEndpointDto(dto: PersistedEndpointDto): PushEndpointRecord {
  return {
    id: dto.id,
    tenantKey: dto.tenantKey,
    provider: dto.provider,
    addressDigest: dto.addressDigest,
    generation: dto.generation,
    credentialVersion: dto.credentialVersion,
    address: dto.address,
    status: dto.status,
    generationActivatedAt: decodeInstant(dto.generationActivatedAtIso),
    consecutive404Count: dto.consecutive404Count,
    ...(dto.first404AtIso ? { first404At: decodeInstant(dto.first404AtIso) } : {}),
    ...(dto.last404AtIso ? { last404At: decodeInstant(dto.last404AtIso) } : {}),
    ...(dto.lastAcceptedAtIso ? { lastAcceptedAt: decodeInstant(dto.lastAcceptedAtIso) } : {}),
    createdAt: decodeInstant(dto.createdAtIso),
    updatedAt: decodeInstant(dto.updatedAtIso),
  };
}

/** Persisted KV DTO for {@linkcode NotificationBindingRecord}. */
export interface PersistedBindingDto {
  readonly _v: 1;
  readonly id: string;
  readonly version: number;
  readonly tenantKey: string;
  readonly endpointId: string;
  readonly endpointGeneration: number;
  readonly owner:
    | {
      readonly type: 'principal';
      readonly principalId: string;
      readonly sessionId?: string;
      readonly sessionExpiresAtIso?: string;
    }
    | {
      readonly type: 'capability';
      readonly capabilityScope: string;
      readonly grantId: string;
      readonly grantExpiresAtIso?: string;
    };
  readonly deviceId: string;
  readonly deviceLabel?: string;
  readonly platform?: NotificationBindingRecord['platform'];
  readonly status: NotificationBindingRecord['status'];
  readonly createdAtIso: string;
  readonly updatedAtIso: string;
}

/** Encode a {@linkcode NotificationBindingRecord} for KV storage. */
export function toBindingDto(record: NotificationBindingRecord): PersistedBindingDto {
  const owner = record.owner.type === 'principal'
    ? {
      type: 'principal' as const,
      principalId: record.owner.principalId,
      ...(record.owner.sessionId ? { sessionId: record.owner.sessionId } : {}),
      ...(record.owner.sessionExpiresAt
        ? { sessionExpiresAtIso: encodeInstant(record.owner.sessionExpiresAt) }
        : {}),
    }
    : {
      type: 'capability' as const,
      capabilityScope: record.owner.capabilityScope,
      grantId: record.owner.grantId,
      ...(record.owner.grantExpiresAt
        ? { grantExpiresAtIso: encodeInstant(record.owner.grantExpiresAt) }
        : {}),
    };
  return {
    _v: 1,
    id: record.id,
    version: record.version,
    tenantKey: record.tenantKey,
    endpointId: record.endpointId,
    endpointGeneration: record.endpointGeneration,
    owner,
    deviceId: record.deviceId,
    ...(record.deviceLabel ? { deviceLabel: record.deviceLabel } : {}),
    ...(record.platform ? { platform: record.platform } : {}),
    status: record.status,
    createdAtIso: encodeInstant(record.createdAt),
    updatedAtIso: encodeInstant(record.updatedAt),
  };
}

/** Decode a {@linkcode PersistedBindingDto} back into a domain record. */
export function fromBindingDto(dto: PersistedBindingDto): NotificationBindingRecord {
  const owner: NotificationBindingOwner = dto.owner.type === 'principal'
    ? {
      type: 'principal',
      principalId: dto.owner.principalId,
      ...(dto.owner.sessionId ? { sessionId: dto.owner.sessionId } : {}),
      ...(dto.owner.sessionExpiresAtIso
        ? { sessionExpiresAt: decodeInstant(dto.owner.sessionExpiresAtIso) }
        : {}),
    }
    : {
      type: 'capability',
      capabilityScope: dto.owner.capabilityScope,
      grantId: dto.owner.grantId,
      ...(dto.owner.grantExpiresAtIso
        ? { grantExpiresAt: decodeInstant(dto.owner.grantExpiresAtIso) }
        : {}),
    };
  return {
    id: dto.id,
    version: dto.version,
    tenantKey: dto.tenantKey,
    endpointId: dto.endpointId,
    endpointGeneration: dto.endpointGeneration,
    owner,
    deviceId: dto.deviceId,
    ...(dto.deviceLabel ? { deviceLabel: dto.deviceLabel } : {}),
    ...(dto.platform ? { platform: dto.platform } : {}),
    status: dto.status,
    createdAt: decodeInstant(dto.createdAtIso),
    updatedAt: decodeInstant(dto.updatedAtIso),
  };
}

/** Persisted KV DTO for {@linkcode InboxItemRecord}. */
export interface PersistedInboxItemDto {
  readonly _v: 1;
  readonly id: string;
  readonly version: number;
  readonly tenantKey: string;
  readonly recipientKey: string;
  readonly principalId: string;
  readonly contractVersion: number;
  readonly kind: string;
  readonly category: string;
  readonly severity: InboxItemRecord['severity'];
  readonly title: string;
  readonly body?: string;
  readonly href?: string;
  readonly icon?: string;
  readonly avatarUrl?: string;
  readonly groupKey?: string;
  readonly tags?: readonly string[];
  readonly payload: Readonly<Record<string, unknown>>;
  readonly actions?: readonly {
    readonly id: string;
    readonly label: string;
    readonly style: 'primary' | 'secondary' | 'destructive';
    readonly confirm?: boolean;
    readonly state: 'idle' | 'pending' | 'completed' | 'failed';
    readonly resultSummary?: string;
    readonly updatedAtIso?: string;
  }[];
  readonly deliveredChannels: InboxItemRecord['deliveredChannels'];
  readonly createdAtIso: string;
  readonly seenAtIso: string | null;
  readonly readAtIso: string | null;
  readonly archivedAtIso: string | null;
  readonly snoozedUntilIso: string | null;
  readonly snoozeLeaseToken?: string;
  readonly snoozeLeaseUntilMs?: number;
  readonly updatedAtIso: string;
}

/** Encode an {@linkcode InboxItemRecord} for KV storage. */
export function toInboxItemDto(
  record: InboxItemRecord,
  snoozeLease?: { readonly token: string; readonly untilMs: number },
): PersistedInboxItemDto {
  return {
    _v: 1,
    id: record.id,
    version: record.version,
    tenantKey: record.tenantKey,
    recipientKey: record.recipientKey,
    principalId: record.principalId,
    contractVersion: record.contractVersion,
    kind: record.kind,
    category: record.category,
    severity: record.severity,
    title: record.title,
    ...(record.body !== undefined ? { body: record.body } : {}),
    ...(record.href !== undefined ? { href: record.href } : {}),
    ...(record.icon !== undefined ? { icon: record.icon } : {}),
    ...(record.avatarUrl !== undefined ? { avatarUrl: record.avatarUrl } : {}),
    ...(record.groupKey !== undefined ? { groupKey: record.groupKey } : {}),
    ...(record.tags !== undefined ? { tags: record.tags } : {}),
    payload: record.payload,
    ...(record.actions
      ? {
        actions: record.actions.map((a) => ({
          id: a.id,
          label: a.label,
          style: a.style,
          ...(a.confirm !== undefined ? { confirm: a.confirm } : {}),
          state: a.state,
          ...(a.resultSummary !== undefined ? { resultSummary: a.resultSummary } : {}),
          ...(a.updatedAt ? { updatedAtIso: encodeInstant(a.updatedAt) } : {}),
        })),
      }
      : {}),
    deliveredChannels: record.deliveredChannels,
    createdAtIso: encodeInstant(record.createdAt),
    seenAtIso: record.seenAt ? encodeInstant(record.seenAt) : null,
    readAtIso: record.readAt ? encodeInstant(record.readAt) : null,
    archivedAtIso: record.archivedAt ? encodeInstant(record.archivedAt) : null,
    snoozedUntilIso: record.snoozedUntil ? encodeInstant(record.snoozedUntil) : null,
    ...(snoozeLease
      ? { snoozeLeaseToken: snoozeLease.token, snoozeLeaseUntilMs: snoozeLease.untilMs }
      : {}),
    updatedAtIso: encodeInstant(record.updatedAt),
  };
}

/** Decode a {@linkcode PersistedInboxItemDto} back into a domain record. */
export function fromInboxItemDto(dto: PersistedInboxItemDto): InboxItemRecord {
  return {
    id: dto.id,
    version: dto.version,
    tenantKey: dto.tenantKey,
    recipientKey: dto.recipientKey,
    principalId: dto.principalId,
    contractVersion: dto.contractVersion,
    kind: dto.kind,
    category: dto.category,
    severity: dto.severity,
    title: dto.title,
    ...(dto.body !== undefined ? { body: dto.body } : {}),
    ...(dto.href !== undefined ? { href: dto.href } : {}),
    ...(dto.icon !== undefined ? { icon: dto.icon } : {}),
    ...(dto.avatarUrl !== undefined ? { avatarUrl: dto.avatarUrl } : {}),
    ...(dto.groupKey !== undefined ? { groupKey: dto.groupKey } : {}),
    ...(dto.tags !== undefined ? { tags: dto.tags } : {}),
    payload: dto.payload,
    ...(dto.actions
      ? {
        actions: dto.actions.map((a) => ({
          id: a.id,
          label: a.label,
          style: a.style,
          ...(a.confirm !== undefined ? { confirm: a.confirm } : {}),
          state: a.state,
          ...(a.resultSummary !== undefined ? { resultSummary: a.resultSummary } : {}),
          ...(a.updatedAtIso ? { updatedAt: decodeInstant(a.updatedAtIso) } : {}),
        })),
      }
      : {}),
    deliveredChannels: dto.deliveredChannels,
    createdAt: decodeInstant(dto.createdAtIso),
    seenAt: dto.seenAtIso ? decodeInstant(dto.seenAtIso) : null,
    readAt: dto.readAtIso ? decodeInstant(dto.readAtIso) : null,
    archivedAt: dto.archivedAtIso ? decodeInstant(dto.archivedAtIso) : null,
    snoozedUntil: dto.snoozedUntilIso ? decodeInstant(dto.snoozedUntilIso) : null,
    updatedAt: decodeInstant(dto.updatedAtIso),
  };
}

/** Persisted KV DTO for {@linkcode InboxPreferencesDocument}. */
export interface PersistedPreferencesDto {
  readonly _v: 1;
  readonly schemaVersion: 1;
  readonly version: number;
  readonly locale?: string;
  readonly globalMuted: boolean;
  readonly channels: InboxPreferencesDocument['channels'];
  readonly categories: InboxPreferencesDocument['categories'];
  readonly quietHours?: InboxPreferencesDocument['quietHours'];
  readonly updatedAtIso: string;
}

/** Encode preferences for KV storage. */
export function toPreferencesDto(doc: InboxPreferencesDocument): PersistedPreferencesDto {
  return {
    _v: 1,
    schemaVersion: 1,
    version: doc.version,
    ...(doc.locale ? { locale: doc.locale } : {}),
    globalMuted: doc.globalMuted,
    channels: doc.channels,
    categories: doc.categories,
    ...(doc.quietHours ? { quietHours: doc.quietHours } : {}),
    updatedAtIso: encodeInstant(doc.updatedAt),
  };
}

/** Decode preferences from KV storage. */
export function fromPreferencesDto(dto: PersistedPreferencesDto): InboxPreferencesDocument {
  return {
    schemaVersion: 1,
    version: dto.version,
    ...(dto.locale ? { locale: dto.locale } : {}),
    globalMuted: dto.globalMuted,
    channels: dto.channels,
    categories: dto.categories,
    ...(dto.quietHours ? { quietHours: dto.quietHours } : {}),
    updatedAt: decodeInstant(dto.updatedAtIso),
  };
}

/** Persisted KV DTO for {@linkcode DeliveryIntentRecord}. */
export interface PersistedIntentDto {
  readonly _v: 1;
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
  readonly payload: DeliveryIntentRecord['payload'];
  readonly urgency: DeliveryIntentRecord['urgency'];
  readonly collapseKey?: string;
  readonly correlationId?: string;
  readonly expiresAtIso: string;
  readonly respectQuietHours: boolean;
  readonly respectTenantSchedule: boolean;
  readonly deferOutsideWindow: boolean;
  readonly allowAmbiguousRetry: boolean;
  readonly transitSkewAllowanceSeconds: number;
  readonly status: DeliveryIntentRecord['status'];
  readonly attemptVersion: number;
  readonly attemptCount: number;
  readonly maxAttempts: number;
  readonly leaseToken?: string;
  readonly leaseExpiresAtIso?: string;
  readonly nextAttemptAtIso: string;
  readonly lastOutcomeStatus?: string;
  readonly createdAtIso: string;
  readonly updatedAtIso: string;
}

/** Encode a {@linkcode DeliveryIntentRecord} for KV storage. */
export function toIntentDto(record: DeliveryIntentRecord): PersistedIntentDto {
  return {
    _v: 1,
    deliveryId: record.deliveryId,
    notificationId: record.notificationId,
    idempotencyKey: record.idempotencyKey,
    tenantKey: record.tenantKey,
    bindingId: record.bindingId,
    bindingVersion: record.bindingVersion,
    endpointId: record.endpointId,
    endpointGeneration: record.endpointGeneration,
    provider: record.provider,
    credentialVersion: record.credentialVersion,
    payload: record.payload,
    urgency: record.urgency,
    ...(record.collapseKey ? { collapseKey: record.collapseKey } : {}),
    ...(record.correlationId ? { correlationId: record.correlationId } : {}),
    expiresAtIso: encodeInstant(record.expiresAt),
    respectQuietHours: record.respectQuietHours,
    respectTenantSchedule: record.respectTenantSchedule,
    deferOutsideWindow: record.deferOutsideWindow,
    allowAmbiguousRetry: record.allowAmbiguousRetry,
    transitSkewAllowanceSeconds: record.transitSkewAllowanceSeconds,
    status: record.status,
    attemptVersion: record.attemptVersion,
    attemptCount: record.attemptCount,
    maxAttempts: record.maxAttempts,
    ...(record.leaseToken ? { leaseToken: record.leaseToken } : {}),
    ...(record.leaseExpiresAt ? { leaseExpiresAtIso: encodeInstant(record.leaseExpiresAt) } : {}),
    nextAttemptAtIso: encodeInstant(record.nextAttemptAt),
    ...(record.lastOutcome ? { lastOutcomeStatus: record.lastOutcome.status } : {}),
    createdAtIso: encodeInstant(record.createdAt),
    updatedAtIso: encodeInstant(record.updatedAt),
  };
}

/** Decode a {@linkcode PersistedIntentDto} back into a domain record. */
export function fromIntentDto(dto: PersistedIntentDto): DeliveryIntentRecord {
  return {
    deliveryId: dto.deliveryId,
    notificationId: dto.notificationId,
    idempotencyKey: dto.idempotencyKey,
    tenantKey: dto.tenantKey,
    bindingId: dto.bindingId,
    bindingVersion: dto.bindingVersion,
    endpointId: dto.endpointId,
    endpointGeneration: dto.endpointGeneration,
    provider: dto.provider,
    credentialVersion: dto.credentialVersion,
    payload: dto.payload,
    urgency: dto.urgency,
    ...(dto.collapseKey ? { collapseKey: dto.collapseKey } : {}),
    ...(dto.correlationId ? { correlationId: dto.correlationId } : {}),
    expiresAt: decodeInstant(dto.expiresAtIso),
    respectQuietHours: dto.respectQuietHours,
    respectTenantSchedule: dto.respectTenantSchedule,
    deferOutsideWindow: dto.deferOutsideWindow,
    allowAmbiguousRetry: dto.allowAmbiguousRetry,
    transitSkewAllowanceSeconds: dto.transitSkewAllowanceSeconds,
    status: dto.status,
    attemptVersion: dto.attemptVersion,
    attemptCount: dto.attemptCount,
    maxAttempts: dto.maxAttempts,
    ...(dto.leaseToken ? { leaseToken: dto.leaseToken } : {}),
    ...(dto.leaseExpiresAtIso ? { leaseExpiresAt: decodeInstant(dto.leaseExpiresAtIso) } : {}),
    nextAttemptAt: decodeInstant(dto.nextAttemptAtIso),
    createdAt: decodeInstant(dto.createdAtIso),
    updatedAt: decodeInstant(dto.updatedAtIso),
  };
}

/** Persisted KV DTO for {@linkcode DeliveryLedgerEntry}. */
export interface PersistedLedgerDto {
  readonly _v: 1;
  readonly id: string;
  readonly deliveryId: string;
  readonly notificationId: string;
  readonly tenantKey: string;
  readonly recipientDigest: string;
  readonly channel: DeliveryLedgerEntry['channel'];
  readonly provider?: string;
  readonly relayOrigin?: string;
  readonly httpStatus?: number;
  readonly outcomeStatus: DeliveryLedgerEntry['outcomeStatus'];
  readonly reasonCode?: string;
  readonly ttlSeconds?: number;
  readonly attemptNumber: number;
  readonly traceId?: string;
  readonly recordedAtIso: string;
}

/** Encode a {@linkcode DeliveryLedgerEntry} for KV storage. */
export function toLedgerDto(entry: DeliveryLedgerEntry): PersistedLedgerDto {
  return {
    _v: 1,
    id: entry.id,
    deliveryId: entry.deliveryId,
    notificationId: entry.notificationId,
    tenantKey: entry.tenantKey,
    recipientDigest: entry.recipientDigest,
    channel: entry.channel,
    ...(entry.provider ? { provider: entry.provider } : {}),
    ...(entry.relayOrigin ? { relayOrigin: entry.relayOrigin } : {}),
    ...(entry.httpStatus !== undefined ? { httpStatus: entry.httpStatus } : {}),
    outcomeStatus: entry.outcomeStatus,
    ...(entry.reasonCode ? { reasonCode: entry.reasonCode } : {}),
    ...(entry.ttlSeconds !== undefined ? { ttlSeconds: entry.ttlSeconds } : {}),
    attemptNumber: entry.attemptNumber,
    ...(entry.traceId ? { traceId: entry.traceId } : {}),
    recordedAtIso: encodeInstant(entry.recordedAt),
  };
}

/** Decode a {@linkcode PersistedLedgerDto} back into a domain entry. */
export function fromLedgerDto(dto: PersistedLedgerDto): DeliveryLedgerEntry {
  return {
    id: dto.id,
    deliveryId: dto.deliveryId,
    notificationId: dto.notificationId,
    tenantKey: dto.tenantKey,
    recipientDigest: dto.recipientDigest,
    channel: dto.channel,
    ...(dto.provider ? { provider: dto.provider } : {}),
    ...(dto.relayOrigin ? { relayOrigin: dto.relayOrigin } : {}),
    ...(dto.httpStatus !== undefined ? { httpStatus: dto.httpStatus } : {}),
    outcomeStatus: dto.outcomeStatus,
    ...(dto.reasonCode ? { reasonCode: dto.reasonCode } : {}),
    ...(dto.ttlSeconds !== undefined ? { ttlSeconds: dto.ttlSeconds } : {}),
    attemptNumber: dto.attemptNumber,
    ...(dto.traceId ? { traceId: dto.traceId } : {}),
    recordedAt: decodeInstant(dto.recordedAtIso),
  };
}

/** Persisted KV DTO for {@linkcode FanoutTaskRecord}. */
export interface PersistedFanoutDto {
  readonly _v: 1;
  readonly taskId: string;
  readonly tenantKey: string;
  readonly topicKey: string;
  readonly notificationId: string;
  readonly idempotencyKey: string;
  readonly payloadJson: string;
  readonly cursor: string | null;
  readonly status: 'pending' | 'completed' | 'expired';
  readonly version?: number;
  readonly leaseToken?: string;
  readonly leaseExpiresAtIso?: string;
  readonly expiresAtIso?: string;
  readonly createdAtIso: string;
  readonly updatedAtIso: string;
}

/** Encode a {@linkcode FanoutTaskRecord} for KV storage. */
export function toFanoutDto(task: FanoutTaskRecord): PersistedFanoutDto {
  return {
    _v: 1,
    taskId: task.taskId,
    tenantKey: task.tenantKey,
    topicKey: task.topicKey,
    notificationId: task.notificationId,
    idempotencyKey: task.idempotencyKey,
    payloadJson: task.payloadJson,
    cursor: task.cursor ?? null,
    status: task.status,
    version: task.version ?? 1,
    ...(task.leaseToken ? { leaseToken: task.leaseToken } : {}),
    ...(task.leaseExpiresAt ? { leaseExpiresAtIso: encodeInstant(task.leaseExpiresAt) } : {}),
    ...(task.expiresAt ? { expiresAtIso: encodeInstant(task.expiresAt) } : {}),
    createdAtIso: encodeInstant(task.createdAt),
    updatedAtIso: encodeInstant(task.updatedAt),
  };
}

/** Decode a {@linkcode PersistedFanoutDto} back into a domain record. */
export function fromFanoutDto(dto: PersistedFanoutDto): FanoutTaskRecord {
  return {
    taskId: dto.taskId,
    tenantKey: dto.tenantKey,
    topicKey: dto.topicKey,
    notificationId: dto.notificationId,
    idempotencyKey: dto.idempotencyKey,
    payloadJson: dto.payloadJson,
    cursor: dto.cursor,
    status: dto.status,
    version: dto.version ?? 1,
    ...(dto.leaseToken ? { leaseToken: dto.leaseToken } : {}),
    ...(dto.leaseExpiresAtIso ? { leaseExpiresAt: decodeInstant(dto.leaseExpiresAtIso) } : {}),
    ...(dto.expiresAtIso ? { expiresAt: decodeInstant(dto.expiresAtIso) } : {}),
    createdAt: decodeInstant(dto.createdAtIso),
    updatedAt: decodeInstant(dto.updatedAtIso),
  };
}
