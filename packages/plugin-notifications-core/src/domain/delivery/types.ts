/**
 * Delivery envelope, projection, schedule, and outcome domain types.
 *
 * Strictly uses native `Temporal` types (zero ambient `Date`).
 *
 * @module
 */

/** Push delivery urgency levels aligned with RFC 8030 §5.3. */
export type PushUrgency = 'very-low' | 'low' | 'normal' | 'high';

/** In-App Inbox rendered projection produced on the server from a typed payload. */
export interface InAppProjection {
  /** Primary display title. */
  readonly title: string;
  /** Optional secondary body copy. */
  readonly body?: string;
  /** Optional safe relative or allowlisted click-through URL. */
  readonly href?: string;
  /** Optional icon token or allowlisted HTTPS URL. */
  readonly icon?: string;
  /** Optional avatar allowlisted HTTPS URL. */
  readonly avatarUrl?: string;
  /** Optional grouping key for related items. */
  readonly groupKey?: string;
  /** Optional filter tags. */
  readonly tags?: readonly string[];
}

/**
 * Discriminated push wake projection ensuring Declarative Web Push (`web_push: 8030`) carries
 * mandatory `title` and `navigate` fields.
 */
export type PushProjection =
  | {
    /** Declarative Web Push mode (`"web_push": 8030`). */
    readonly mode: 'declarative';
    /** Required visible lock-screen title (keep zero-PII where required). */
    readonly title: string;
    /** Required navigation URL (relative path resolved against allowlisted `appOrigin`, or absolute HTTPS on `appOrigin`). */
    readonly navigate: string;
    /** Optional lock-screen body copy. */
    readonly body?: string;
    /** Optional BCP-47 language tag. */
    readonly lang?: string;
    /** Optional pending/UI replacement tag (never an idempotency key). */
    readonly tag?: string;
    /** Optional top-level `app_badge` hint (WebKit/Safari implementation extension). */
    readonly appBadge?: number;
    /** Top-level `mutable` boolean; omitted unless `true`. */
    readonly mutable?: boolean;
    /** Optional Android notification channel ID or APNs category. */
    readonly channelId?: string;
    /** Optional explicitly allowlisted non-secret key-value map for native push handlers. */
    readonly data?: Readonly<Record<string, string>>;
  }
  | {
    /** Standard push mode (FCM / APNs / legacy SW push). */
    readonly mode: 'standard';
    /** Optional visible title (omitted on silent data-only pushes). */
    readonly title?: string;
    /** Optional visible body copy. */
    readonly body?: string;
    /** Optional navigation URL. */
    readonly navigate?: string;
    /** Optional BCP-47 language tag. */
    readonly lang?: string;
    /** Optional replacement tag. */
    readonly tag?: string;
    /** Optional numeric badge count. */
    readonly badge?: number;
    /** Optional Android notification channel ID. */
    readonly channelId?: string;
    /** Data-only silent push (native FCM/APNs only; disallowed on Web Push). */
    readonly silent?: boolean;
    /** Optional string key-value payload data. */
    readonly data?: Readonly<Record<string, string>>;
  };

/** Email attachment passed from a notification email projection. */
export interface EmailProjectionAttachment {
  readonly filename: string;
  readonly contentType: string;
  /** Base64-encoded content (JSON-round-trippable for durable outbox intents). */
  readonly contentBase64: string;
  readonly disposition?: 'attachment' | 'inline';
  readonly contentId?: string;
}

/** Server-rendered Email projection produced from a typed notification payload (RFC 0021 §4.5.1). */
export interface EmailProjection {
  readonly subject: string;
  readonly text: string;
  readonly html?: string;
  readonly replyTo?: string;
  readonly headers?: Readonly<Record<string, string>>;
  readonly fromOverride?: { readonly email: string; readonly name?: string };
  readonly tags?: readonly string[];
  readonly locale?: string;
  readonly attachments?: readonly EmailProjectionAttachment[];
}

/** Server-rendered SMS projection produced from a typed notification payload (RFC 0021 §4.5.1). */
export interface SmsProjection {
  readonly text: string;
  readonly senderId?: string;
  readonly maxSegments?: number;
}

/** Server-side context supplied to channel projection functions. */
export interface NotificationProjectionContext {
  /** Resolved BCP-47 locale string. */
  readonly locale: string;
  /** Normalized non-null tenant key. */
  readonly tenantKey: string;
  /** Injected dispatch timestamp. */
  readonly now: Temporal.Instant;
  /** Stable notification ID. */
  readonly notificationId: string;
}

/** Caller delivery controls attached to `gateway.send()`. */
export interface DeliveryOptions {
  /** Relative TTL using strictly positive time-only units (`hours`, `minutes`, `seconds`, `milliseconds`). */
  readonly ttl?: Temporal.Duration;
  /** Explicit absolute expiry instant (intersected with `ttl` into an immutable deadline at acceptance). */
  readonly expiresAt?: Temporal.Instant;
  /** Delivery urgency (default `'normal'`). */
  readonly urgency?: PushUrgency;
  /** Pending-message replacement key (`Topic` / `collapse_key` / `apns-collapse-id`). */
  readonly collapseKey?: string;
  /** Honor recipient quiet hours when `true` (default `true`). */
  readonly respectQuietHours?: boolean;
  /** Honor tenant staffed-hours schedule when `true` (default `false`). */
  readonly respectTenantSchedule?: boolean;
  /** Defer outside-window pushes to the next open window instead of suppressing immediately. */
  readonly deferOutsideWindow?: boolean;
  /** Explicit opt-in allowing retries on ambiguous outcomes (default `false`). */
  readonly allowAmbiguousRetry?: boolean;
  /** Transit skew safety margin subtracted when computing clamped push TTL (default `0`). */
  readonly transitSkewAllowanceSeconds?: number;
}

/** Attribution classifying whether a failure belongs to a target, credential, or payload. */
export type DeliveryFailureAttribution = 'target' | 'credential' | 'payload';

/** Standardized provider-neutral outcome for every notification delivery attempt (RFC 0020 + RFC 0021 §4.5.3). */
export type DeliveryOutcome =
  | {
    readonly status: 'accepted';
    readonly provider: string;
    readonly httpStatus?: number;
    readonly smtpCode?: number;
    readonly providerMessageId?: string;
    readonly relayOrigin?: string;
    readonly segmentCount?: number;
    readonly encoding?: 'gsm7' | 'ucs2';
    readonly acceptedAt: Temporal.Instant;
  }
  | {
    readonly status: 'unregistered';
    readonly provider: string;
    readonly httpStatus: number;
    readonly reasonCode: string;
    readonly relayOrigin: string;
    readonly endpointGeneration: number;
  }
  | {
    readonly status: 'probation';
    readonly provider: string;
    readonly httpStatus: number;
    readonly reasonCode: string;
    readonly relayOrigin: string;
    readonly endpointGeneration: number;
  }
  | {
    readonly status: 'rate_limited';
    readonly provider: string;
    readonly httpStatus: 429;
    readonly retryAfter?: Temporal.Duration;
    readonly relayOrigin?: string;
  }
  | {
    readonly status: 'payload_too_large';
    readonly provider: string;
    readonly httpStatus?: 413;
    readonly actualBytes?: number;
    readonly maxBytes?: number;
  }
  | {
    readonly status: 'invalid_target' | 'invalid_config';
    readonly provider: string;
    readonly reasonCode: string;
    readonly attribution: DeliveryFailureAttribution;
    readonly httpStatus?: number;
    readonly smtpCode?: number;
    readonly relayOrigin?: string;
  }
  | {
    readonly status: 'transient_error';
    readonly provider: string;
    readonly reasonCode: string;
    readonly httpStatus?: number;
    readonly smtpCode?: number;
    readonly retryAfter?: Temporal.Duration;
    readonly holdScope?: 'message' | 'tenant_provider';
    readonly relayOrigin?: string;
  }
  | {
    readonly status: 'ambiguous_outcome';
    readonly provider: string;
    readonly reasonCode:
      | 'connection_reset_after_write'
      | 'response_timeout'
      | 'aborted'
      | 'http_500'
      | 'http_502'
      | 'http_504'
      | 'smtp_post_data_disconnect'
      | 'unparseable_success_response'
      | 'conflict_unverified'
      | 'unknown_transport_status'
      | 'abandoned_sending';
    readonly retryPolicy?: 'same_idempotency_key_only' | 'manual_or_webhook_only';
    readonly idempotencyWindow?: Temporal.Duration;
    readonly providerMessageId?: string;
    readonly clientMessageId?: string;
    readonly httpStatus?: number;
    readonly relayOrigin?: string;
  }
  | {
    readonly status: 'suppressed';
    readonly reason:
      | 'quiet_hours'
      | 'ttl_expired'
      | 'schedule_invalid'
      | 'preference_opted_out'
      | 'actor_excluded'
      | 'visible_surface_suppressed'
      | 'session_or_grant_expired'
      | 'authority_unavailable'
      | 'circuit_open'
      | 'rate_budget_exceeded'
      | 'notification_archived'
      | 'cancelled'
      | 'recipient_suppressed'
      | 'address_unverified'
      | 'address_missing'
      | 'ownership_changed'
      | 'provider_wallet_hold';
  };

/** Recurring weekly open-interval entry (`dayOfWeek`: ISO `1` Mon .. `7` Sun). */
export interface WeeklyWindowInterval {
  /** ISO day of week (`1` = Monday .. `7` = Sunday). */
  readonly dayOfWeek: 1 | 2 | 3 | 4 | 5 | 6 | 7;
  /** Local wall start time (`HH:MM`). */
  readonly startTime: string;
  /** Local wall end time (`HH:MM`; if `<= startTime`, spans overnight into next local day). */
  readonly endTime: string;
}

/** Explicit half-open closure/holiday interval (`[start, end)`). */
export interface ClosedInstantInterval {
  readonly start: Temporal.Instant;
  readonly end: Temporal.Instant;
}

/** Recurring open-window schedule evaluated in an explicit IANA time zone. */
export interface DeliveryWindowSchedule {
  /** Valid IANA time zone identifier (e.g. `'Europe/Zurich'`). */
  readonly timeZone: string;
  /** Recurring open intervals. */
  readonly openIntervals: readonly WeeklyWindowInterval[];
  /** Optional explicit half-open closures (holidays, maintenance). */
  readonly closures?: readonly ClosedInstantInterval[];
  /** Optional daily local wall-clock bounding box (e.g. `[08:00, 19:00)`). */
  readonly dailyBounds?: { readonly startTime: string; readonly endTime: string };
  /** When `true`, any ambiguous/non-existent DST boundary returns `invalid_schedule` instead of deterministic boundary resolution. */
  readonly strictDstReject?: boolean;
}

/** Result of evaluating one or more intersected delivery schedules at `now`. */
export type DeliveryWindowEvaluation =
  | {
    readonly state: 'open';
    /** Exact instant when the current open interval ends. */
    readonly windowEnd: Temporal.Instant;
  }
  | {
    readonly state: 'closed';
    /** Earliest next open instant within the search horizon, if any. */
    readonly nextOpenAt?: Temporal.Instant;
  }
  | {
    readonly state: 'invalid_schedule';
    readonly reason: string;
  };
