/**
 * Server-only channel projection and action handler builders preserving per-kind payload and
 * per-action input types.
 *
 * @module
 */

import type {
  ActionInputOf,
  ActionsOfKind,
  AnyNotificationContract,
  KindNameOf,
  NotificationChannel,
  PayloadOfKind,
} from '../contract/types.ts';
import type {
  DeliveryWindowSchedule,
  EmailProjection,
  InAppProjection,
  NotificationProjectionContext,
  PushProjection,
  SmsProjection,
} from '../domain/delivery/types.ts';
import {
  computeClampedPushTtl,
  evaluateDeliveryWindow,
  resolveImmutableDeadline,
} from '../domain/delivery/schedule.ts';
import type {
  DeliveryLedgerEntry,
  InboxItemRecord,
  InboxPreferencesDocument,
  NotificationBindingRecord,
  PushEndpointRecord,
} from '../domain/target/types.ts';

/** Per-kind server-side channel projections map derived from a {@linkcode NotificationContract}. */
export type NotificationProjectionsMap<TContract extends AnyNotificationContract> = {
  readonly [K in KindNameOf<TContract>]: {
    readonly inApp?: (
      payload: PayloadOfKind<TContract, K>,
      ctx: NotificationProjectionContext,
    ) => InAppProjection;
    readonly push?: (
      payload: PayloadOfKind<TContract, K>,
      ctx: NotificationProjectionContext,
    ) => PushProjection;
    readonly email?: (
      payload: PayloadOfKind<TContract, K>,
      ctx: NotificationProjectionContext,
    ) => EmailProjection;
    readonly sms?: (
      payload: PayloadOfKind<TContract, K>,
      ctx: NotificationProjectionContext,
    ) => SmsProjection;
  };
};

/** Bind server-only channel projections (`inApp`, `push`, `email`, `sms`) to a browser-safe contract. */
export function defineNotificationProjections<TContract extends AnyNotificationContract>(
  _contract: TContract,
  projections: NotificationProjectionsMap<TContract>,
): NotificationProjectionsMap<TContract> {
  return Object.freeze({ ...projections });
}

/** Server-side context supplied to a notification action handler. */
export interface NotificationActionContext<TPayload, TInput> {
  readonly tenantKey: string;
  readonly principalId: string;
  readonly notificationId: string;
  readonly actionId: string;
  readonly actionIdempotencyKey: string;
  readonly payload: TPayload;
  readonly input: TInput;
  readonly now: Temporal.Instant;
  readonly signal?: AbortSignal;
}

/** Result returned by a notification action handler. */
export interface NotificationActionResult {
  readonly summary?: string;
  readonly data?: Readonly<Record<string, unknown>>;
}

/** Server-side handler function for one interactive notification action. */
export type NotificationActionHandler<TPayload, TInput> = (
  ctx: NotificationActionContext<TPayload, TInput>,
) => Promise<NotificationActionResult> | NotificationActionResult;

/** Per-kind, per-action handler map derived from a {@linkcode NotificationContract}. */
export type NotificationActionHandlersMap<TContract extends AnyNotificationContract> = {
  readonly [K in KindNameOf<TContract>]: {
    readonly [A in keyof ActionsOfKind<TContract, K>]: NotificationActionHandler<
      PayloadOfKind<TContract, K>,
      ActionInputOf<ActionsOfKind<TContract, K>[A]>
    >;
  };
};

/** Bind server-only action handlers to every action declared on a contract. */
export function defineNotificationActionHandlers<TContract extends AnyNotificationContract>(
  _contract: TContract,
  handlers: NotificationActionHandlersMap<TContract>,
): NotificationActionHandlersMap<TContract> {
  return Object.freeze({ ...handlers });
}

/** Wire-projected inbox item matching `WireInboxItemSchema` (strips internal tenant/recipient keys). */
export interface WireInboxItem {
  /** Notification identifier. */
  readonly id: string;
  /** Optimistic concurrency version. */
  readonly version: number;
  /** Contract schema version. */
  readonly contractVersion: number;
  /** Notification kind discriminator. */
  readonly kind: string;
  /** Logical category identifier. */
  readonly category: string;
  /** Visual severity token. */
  readonly severity: 'info' | 'success' | 'warning' | 'urgent';
  /** Display title. */
  readonly title: string;
  /** Optional display body. */
  readonly body?: string;
  /** Optional safe app navigation URL. */
  readonly href?: string;
  /** Optional icon token. */
  readonly icon?: string;
  /** Optional avatar URL. */
  readonly avatarUrl?: string;
  /** Creation ISO-8601 instant. */
  readonly createdAt: string;
  /** Seen ISO-8601 instant or `null`. */
  readonly seenAt: string | null;
  /** Read ISO-8601 instant or `null`. */
  readonly readAt: string | null;
  /** Archived ISO-8601 instant or `null`. */
  readonly archivedAt: string | null;
  /** Snooze expiry ISO-8601 instant or `null`. */
  readonly snoozedUntil: string | null;
  /** Channels that received or queued this notification. */
  readonly deliveredChannels: NotificationChannel[];
  /** Interactive actions declared for this item. */
  readonly actions?: {
    readonly id: string;
    readonly label: string;
    readonly style: 'primary' | 'secondary' | 'destructive';
    readonly confirm?: boolean;
    readonly state: 'idle' | 'pending' | 'completed' | 'failed';
    readonly resultSummary?: string;
  }[];
  /** Validated JSON payload. */
  readonly payload: Record<string, unknown>;
}

/** Project a stored {@linkcode InboxItemRecord} into a redacted wire DTO matching `WireInboxItemSchema`. */
export function projectWireInboxItem(item: InboxItemRecord): WireInboxItem {
  return {
    id: item.id,
    version: item.version,
    contractVersion: item.contractVersion,
    kind: item.kind,
    category: item.category,
    severity: item.severity,
    title: item.title,
    ...(item.body !== undefined ? { body: item.body } : {}),
    ...(item.href !== undefined ? { href: item.href } : {}),
    ...(item.icon !== undefined ? { icon: item.icon } : {}),
    ...(item.avatarUrl !== undefined ? { avatarUrl: item.avatarUrl } : {}),
    createdAt: item.createdAt.toString(),
    seenAt: item.seenAt ? item.seenAt.toString() : null,
    readAt: item.readAt ? item.readAt.toString() : null,
    archivedAt: item.archivedAt ? item.archivedAt.toString() : null,
    snoozedUntil: item.snoozedUntil ? item.snoozedUntil.toString() : null,
    deliveredChannels: [...item.deliveredChannels],
    ...(item.actions
      ? {
        actions: item.actions.map((a) => ({
          id: a.id,
          label: a.label,
          style: a.style,
          ...(a.confirm !== undefined ? { confirm: a.confirm } : {}),
          state: a.state,
          ...(a.resultSummary !== undefined ? { resultSummary: a.resultSummary } : {}),
        })),
      }
      : {}),
    payload: { ...item.payload },
  };
}

/** Wire-projected push binding matching `TargetBindingOutputSchema` (zero raw endpoint/keys). */
export interface WireTargetBinding {
  /** Binding identifier. */
  readonly bindingId: string;
  /** Logical device identifier. */
  readonly deviceId: string;
  /** Optional display label. */
  readonly deviceLabel?: string;
  /** Optional platform descriptor. */
  readonly platform?: string;
  /** Provider identifier (`'webpush'`, `'fcm'`, etc.). */
  readonly provider: string;
  /** Pinned endpoint generation. */
  readonly endpointGeneration: number;
  /** Current binding status. */
  readonly status: string;
  /** Last accepted or updated ISO-8601 timestamp or `null`. */
  readonly lastActiveAt: string | null;
}

/** Project a stored binding + endpoint into a redacted wire DTO matching `TargetBindingOutputSchema`. */
export function projectWireTargetBinding(
  binding: NotificationBindingRecord,
  endpoint: Pick<PushEndpointRecord, 'provider' | 'lastAcceptedAt'>,
): WireTargetBinding {
  const lastActive = endpoint.lastAcceptedAt ?? binding.updatedAt;
  return {
    bindingId: binding.id,
    deviceId: binding.deviceId,
    ...(binding.deviceLabel !== undefined ? { deviceLabel: binding.deviceLabel } : {}),
    ...(binding.platform !== undefined ? { platform: binding.platform } : {}),
    provider: endpoint.provider,
    endpointGeneration: binding.endpointGeneration,
    status: binding.status,
    lastActiveAt: lastActive ? lastActive.toString() : null,
  };
}

/** Wire-projected preferences document matching `PreferencesOutputSchema`. */
export interface WirePreferencesDocument {
  /** Schema version literal. */
  readonly schemaVersion: 1;
  /** Optimistic concurrency version. */
  readonly version: number;
  /** Optional BCP-47 locale. */
  readonly locale?: string;
  /** Global mute flag. */
  readonly globalMuted: boolean;
  /** Per-channel toggles. */
  readonly channels: {
    readonly in_app: boolean;
    readonly push: boolean;
    readonly email?: boolean;
    readonly sms?: boolean;
  };
  /** Per-category toggles. */
  readonly categories: Record<
    string,
    {
      readonly in_app: boolean;
      readonly push: boolean;
      readonly email?: boolean;
      readonly sms?: boolean;
    }
  >;
  /** Optional quiet-hours schedule. */
  readonly quietHours?: {
    readonly enabled: boolean;
    readonly timeZone: string;
    readonly startTime: string;
    readonly endTime: string;
    readonly daysOfWeek: number[];
  };
  /** Updated ISO-8601 instant. */
  readonly updatedAt: string;
}

/** Project stored or default {@linkcode InboxPreferencesDocument} into `PreferencesOutputSchema`. */
export function projectWirePreferences(
  doc: InboxPreferencesDocument | undefined,
  now: Temporal.Instant,
): WirePreferencesDocument {
  if (!doc) {
    return {
      schemaVersion: 1,
      version: 0,
      globalMuted: false,
      channels: { in_app: true, push: true },
      categories: {},
      updatedAt: now.toString(),
    };
  }
  const categories: Record<
    string,
    {
      readonly in_app: boolean;
      readonly push: boolean;
      readonly email?: boolean;
      readonly sms?: boolean;
    }
  > = {};
  for (const [key, val] of Object.entries(doc.categories)) {
    categories[key] = {
      in_app: val.in_app ?? true,
      push: val.push ?? true,
      ...(val.email !== undefined ? { email: val.email } : {}),
      ...(val.sms !== undefined ? { sms: val.sms } : {}),
    };
  }
  return {
    schemaVersion: 1,
    version: doc.version,
    ...(doc.locale !== undefined ? { locale: doc.locale } : {}),
    globalMuted: doc.globalMuted,
    channels: {
      in_app: doc.channels.in_app ?? true,
      push: doc.channels.push ?? true,
      ...(doc.channels.email !== undefined ? { email: doc.channels.email } : {}),
      ...(doc.channels.sms !== undefined ? { sms: doc.channels.sms } : {}),
    },
    categories,
    ...(doc.quietHours
      ? {
        quietHours: {
          enabled: doc.quietHours.enabled,
          timeZone: doc.quietHours.timeZone,
          startTime: doc.quietHours.startTime,
          endTime: doc.quietHours.endTime,
          daysOfWeek: [...doc.quietHours.daysOfWeek],
        },
      }
      : {}),
    updatedAt: doc.updatedAt.toString(),
  };
}

/** Wire-projected redacted delivery ledger entry matching `ListLedgerOutputSchema`. */
export interface WireLedgerEntry {
  /** Entry identifier. */
  readonly id: string;
  /** Delivery intent identifier. */
  readonly deliveryId: string;
  /** Notification identifier. */
  readonly notificationId: string;
  /** Redacted SHA-256 recipient digest. */
  readonly recipientDigest: string;
  /** Delivery channel. */
  readonly channel: NotificationChannel;
  /** Optional entry discriminator (`attempt`, `receipt`, `operator_action`). */
  readonly entryKind?: 'attempt' | 'receipt' | 'operator_action';
  /** Optional push/channel provider name. */
  readonly provider?: string;
  /** Optional provider message identifier. */
  readonly providerMessageId?: string;
  /** Optional relay origin (origin only). */
  readonly relayOrigin?: string;
  /** Optional upstream HTTP status code. */
  readonly httpStatus?: number;
  /** Typed delivery outcome status. */
  readonly outcomeStatus: string;
  /** Optional diagnostic reason code. */
  readonly reasonCode?: string;
  /** Optional transmitted TTL in seconds. */
  readonly ttlSeconds?: number;
  /** Optional SMS segment count. */
  readonly segmentCount?: number;
  /** 1-based attempt number. */
  readonly attemptNumber: number;
  /** Optional OpenTelemetry trace ID. */
  readonly traceId?: string;
  /** Recorded ISO-8601 instant. */
  readonly recordedAt: string;
}

/** Project a {@linkcode DeliveryLedgerEntry} into a redacted wire DTO. */
export function projectWireLedgerEntry(entry: DeliveryLedgerEntry): WireLedgerEntry {
  return {
    id: entry.id,
    deliveryId: entry.deliveryId,
    notificationId: entry.notificationId,
    recipientDigest: entry.recipientDigest,
    channel: entry.channel,
    ...(entry.entryKind !== undefined ? { entryKind: entry.entryKind } : {}),
    ...(entry.provider !== undefined ? { provider: entry.provider } : {}),
    ...(entry.providerMessageId !== undefined
      ? { providerMessageId: entry.providerMessageId }
      : {}),
    ...(entry.relayOrigin !== undefined ? { relayOrigin: entry.relayOrigin } : {}),
    ...(entry.httpStatus !== undefined ? { httpStatus: entry.httpStatus } : {}),
    outcomeStatus: entry.outcomeStatus,
    ...(entry.reasonCode !== undefined ? { reasonCode: entry.reasonCode } : {}),
    ...(entry.ttlSeconds !== undefined ? { ttlSeconds: entry.ttlSeconds } : {}),
    ...(entry.segmentCount !== undefined ? { segmentCount: entry.segmentCount } : {}),
    attemptNumber: entry.attemptNumber,
    ...(entry.traceId !== undefined ? { traceId: entry.traceId } : {}),
    recordedAt: entry.recordedAt.toString(),
  };
}

/** Wire result matching `SimulateWindowOutputSchema`. */
export interface WireSimulateWindowResult {
  /** Evaluated window state. */
  readonly state: 'open' | 'closed' | 'invalid_schedule';
  /** Window end ISO-8601 instant when open. */
  readonly windowEndIso?: string;
  /** Next open ISO-8601 instant when closed. */
  readonly nextOpenAtIso?: string;
  /** Clamped TTL in seconds when open and deadline permits. */
  readonly clampedTtlSeconds?: number;
  /** Optional explanatory reason when invalid or expired. */
  readonly reason?: string;
}

/** Simulate a delivery window & clamped TTL honoring skew allowance (`SimulateWindowOutputSchema`). */
export function simulateNotificationWindow(input: {
  readonly atIso: string;
  readonly timeZone: string;
  readonly ttlSeconds?: number;
  readonly expiresAtIso?: string;
  readonly transitSkewAllowanceSeconds?: number;
  readonly openIntervals?: readonly {
    readonly dayOfWeek: number;
    readonly startTime: string;
    readonly endTime: string;
  }[];
}): WireSimulateWindowResult {
  let at: Temporal.Instant;
  try {
    at = Temporal.Instant.from(input.atIso);
  } catch {
    return { state: 'invalid_schedule', reason: 'invalid_at_iso' };
  }

  let expiresAt: Temporal.Instant;
  try {
    expiresAt = resolveImmutableDeadline(at, {
      ...(input.ttlSeconds !== undefined
        ? { ttl: Temporal.Duration.from({ seconds: input.ttlSeconds }) }
        : {}),
      ...(input.expiresAtIso !== undefined
        ? { expiresAt: Temporal.Instant.from(input.expiresAtIso) }
        : {}),
    });
  } catch (err) {
    return {
      state: 'invalid_schedule',
      reason: err instanceof Error ? err.message : 'invalid_deadline',
    };
  }

  const schedule: DeliveryWindowSchedule = {
    timeZone: input.timeZone,
    openIntervals: (input.openIntervals ?? []).map((iv) => ({
      dayOfWeek: iv.dayOfWeek as 1 | 2 | 3 | 4 | 5 | 6 | 7,
      startTime: iv.startTime,
      endTime: iv.endTime,
    })),
  };

  const evaluated = evaluateDeliveryWindow({
    now: at,
    schedules: schedule.openIntervals.length > 0 ? [schedule] : [],
    expiresAt,
  });
  if (evaluated.state === 'invalid_schedule') {
    return { state: 'invalid_schedule', reason: evaluated.reason };
  }
  if (evaluated.state === 'closed') {
    return {
      state: 'closed',
      ...(evaluated.nextOpenAt ? { nextOpenAtIso: evaluated.nextOpenAt.toString() } : {}),
    };
  }
  const ttl = computeClampedPushTtl({
    now: at,
    expiresAt,
    windowEnd: evaluated.windowEnd,
    transitSkewAllowanceSeconds: input.transitSkewAllowanceSeconds ?? 0,
  });
  return {
    state: 'open',
    ...(evaluated.windowEnd ? { windowEndIso: evaluated.windowEnd.toString() } : {}),
    ...(ttl.ok ? { clampedTtlSeconds: ttl.ttlSeconds } : { reason: ttl.reason }),
  };
}
