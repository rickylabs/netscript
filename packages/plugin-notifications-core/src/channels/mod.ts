/**
 * Structural Layer 2 channel bridges (`@netscript/plugin-notifications-core/channels`, RFC 0021 §4.5.3).
 *
 * Zero static dependency on `@netscript/email` or `@netscript/sms`. Any Layer 1 transport
 * satisfying {@linkcode EmailTransportLike} or {@linkcode SmsTransportLike} plugs directly into
 * {@linkcode createEmailChannelAdapter} or {@linkcode createSmsChannelAdapter}.
 *
 * @module
 */

import type { DeliveryOutcome, EmailProjection, SmsProjection } from '../domain/delivery/types.ts';
import type {
  NotificationSuppressionScope,
  NotificationSuppressionStorePort,
} from '../ports/stores/channels.ts';

/** Maximum serialized byte budget for one durable address-channel outbox intent (48 KiB, RFC 0021 §4.5.1). */
export const MAX_DURABLE_INTENT_BYTES: number = 49_152;

/** Structural mirror of Layer 1 transport capabilities (zero static package coupling). */
export interface StructuralTransportCapabilities {
  readonly providerIdempotencyKey: boolean;
  readonly idempotencyWindow?: Temporal.Duration;
  readonly statusReadback: boolean;
  readonly signedWebhooks: boolean;
}

/** Structural mirror of Layer 1 transport send outcomes (zero static package coupling). */
export type StructuralTransportOutcome =
  | {
    readonly status: 'provider_accepted';
    readonly provider: string;
    readonly routeIdentity: string;
    readonly providerMessageId: string;
    readonly idempotencyKey: string;
    readonly acceptedAt: Temporal.Instant;
    readonly httpStatus?: number;
    readonly smtpCode?: number;
    readonly segmentCount?: number;
    readonly encoding?: 'gsm7' | 'ucs2';
  }
  | {
    readonly status: 'transient_error';
    readonly provider: string;
    readonly routeIdentity: string;
    readonly reasonCode: string;
    readonly preHandoff: true;
    readonly rejectedBy: 'local' | 'provider';
    readonly retryable: true;
    readonly holdScope?: 'message' | 'tenant_provider';
    readonly retryAfter?: Temporal.Duration;
    readonly httpStatus?: number;
    readonly smtpCode?: number;
  }
  | {
    readonly status: 'failed';
    readonly provider: string;
    readonly routeIdentity: string;
    readonly reasonCode: string;
    readonly preHandoff: true;
    readonly rejectedBy: 'local' | 'provider';
    readonly retryable: false;
    readonly httpStatus?: number;
    readonly smtpCode?: number;
  }
  | {
    readonly status: 'invalid_config';
    readonly provider: string;
    readonly routeIdentity: string;
    readonly reasonCode: string;
    readonly preHandoff: true;
    readonly rejectedBy: 'local' | 'provider';
    readonly retryable: false;
    readonly httpStatus?: number;
    readonly smtpCode?: number;
  }
  | {
    readonly status: 'ambiguous';
    readonly provider: string;
    readonly routeIdentity: string;
    readonly idempotencyKey: string;
    readonly reasonCode: string;
    readonly preHandoff: false;
    readonly retryPolicy:
      | 'same_idempotency_key_only'
      | 'reconcile_status_first'
      | 'manual_or_webhook_only';
    readonly idempotencyWindow?: Temporal.Duration;
    readonly providerMessageId?: string;
    readonly clientMessageId?: string;
    readonly httpStatus?: number;
    readonly smtpCode?: number;
  };

/** Structural supertype satisfied by `@netscript/email`'s `EmailTransportPort` and tenant router. */
export interface EmailTransportLike {
  readonly provider: string;
  readonly routeIdentity: string;
  readonly capabilities: StructuralTransportCapabilities;
  readonly send: (
    message: {
      readonly idempotencyKey: string;
      readonly tenantKey?: string;
      readonly from: { readonly email: string; readonly name?: string };
      readonly to: readonly { readonly email: string; readonly name?: string }[];
      readonly replyTo?: { readonly email: string; readonly name?: string };
      readonly subject: string;
      readonly text: string;
      readonly html?: string;
      readonly headers?: Readonly<Record<string, string>>;
      readonly tags?: Readonly<Record<string, string>>;
      readonly locale?: string;
      readonly expiresAt?: Temporal.Instant;
      readonly attachments?: readonly {
        readonly filename: string;
        readonly contentType: string;
        readonly content: Uint8Array;
        readonly disposition?: 'attachment' | 'inline';
        readonly contentId?: string;
      }[];
    },
    options?: { readonly signal?: AbortSignal },
  ) => Promise<StructuralTransportOutcome>;
}

/** Structural supertype satisfied by `@netscript/sms`'s `SmsTransportPort` and tenant router. */
export interface SmsTransportLike {
  readonly provider: string;
  readonly routeIdentity: string;
  readonly capabilities: StructuralTransportCapabilities;
  readonly send: (
    message: {
      readonly idempotencyKey: string;
      readonly tenantKey?: string;
      readonly to: string;
      readonly from?: string;
      readonly text: string;
      readonly maxSegments?: number;
      readonly expiresAt?: Temporal.Instant;
    },
    options?: { readonly signal?: AbortSignal },
  ) => Promise<StructuralTransportOutcome>;
}

/** Result returned by a Layer 2 channel adapter's `deliver()` method. */
export interface ChannelAdapterDeliverResult {
  readonly outcome: DeliveryOutcome;
  readonly routeIdentity: string;
  readonly provider: string;
  readonly providerMessageId?: string;
  readonly idempotencyWindow?: Temporal.Duration;
}

/** Registered Layer 2 email channel adapter. */
export interface EmailChannelAdapter {
  readonly channel: 'email';
  readonly provider: string;
  readonly routeIdentity: string;
  readonly capabilities: StructuralTransportCapabilities;
  readonly deliver: (
    input: {
      readonly tenantKey: string;
      readonly idempotencyKey: string;
      readonly recipientAddress: string;
      readonly recipientDisplayName?: string;
      readonly projection: EmailProjection;
      readonly locale?: string;
      readonly expiresAt: Temporal.Instant;
    },
    signal?: AbortSignal,
  ) => Promise<ChannelAdapterDeliverResult>;
}

/** Registered Layer 2 SMS channel adapter. */
export interface SmsChannelAdapter {
  readonly channel: 'sms';
  readonly provider: string;
  readonly routeIdentity: string;
  readonly capabilities: StructuralTransportCapabilities;
  readonly deliver: (
    input: {
      readonly tenantKey: string;
      readonly idempotencyKey: string;
      readonly recipientAddress: string;
      readonly projection: SmsProjection;
      readonly expiresAt: Temporal.Instant;
    },
    signal?: AbortSignal,
  ) => Promise<ChannelAdapterDeliverResult>;
}

/** Union of registered address-channel adapters accepted by `NotificationGateway` and `NotificationProcessor`. */
export type RegisteredChannelAdapter = EmailChannelAdapter | SmsChannelAdapter;

const KNOWN_AMBIGUOUS_REASONS = new Set<string>([
  'connection_reset_after_write',
  'response_timeout',
  'aborted',
  'http_500',
  'http_502',
  'http_504',
  'smtp_post_data_disconnect',
  'unparseable_success_response',
  'conflict_unverified',
  'unknown_transport_status',
  'abandoned_sending',
]);

/**
 * Exhaustive, lossless mapping from a Layer 1 {@linkcode StructuralTransportOutcome} to a Layer 2
 * {@linkcode DeliveryOutcome} (RFC 0021 §4.5.3). Unknown future statuses fail safely to
 * `ambiguous_outcome` (`manual_or_webhook_only`).
 */
export function mapTransportOutcomeToDeliveryOutcome(
  outcome: StructuralTransportOutcome,
): DeliveryOutcome {
  switch (outcome.status) {
    case 'provider_accepted':
      return {
        status: 'accepted',
        provider: outcome.provider,
        providerMessageId: outcome.providerMessageId,
        acceptedAt: outcome.acceptedAt,
        ...(outcome.httpStatus !== undefined ? { httpStatus: outcome.httpStatus } : {}),
        ...(outcome.smtpCode !== undefined ? { smtpCode: outcome.smtpCode } : {}),
        ...(outcome.segmentCount !== undefined ? { segmentCount: outcome.segmentCount } : {}),
        ...(outcome.encoding !== undefined ? { encoding: outcome.encoding } : {}),
      };

    case 'transient_error': {
      if (outcome.reasonCode === 'rate_limited' && outcome.httpStatus === 429) {
        return {
          status: 'rate_limited',
          provider: outcome.provider,
          httpStatus: 429,
          ...(outcome.retryAfter ? { retryAfter: outcome.retryAfter } : {}),
        };
      }
      return {
        status: 'transient_error',
        provider: outcome.provider,
        reasonCode: outcome.reasonCode || 'unknown_transient_reason',
        holdScope: outcome.holdScope ?? 'message',
        ...(outcome.httpStatus !== undefined ? { httpStatus: outcome.httpStatus } : {}),
        ...(outcome.smtpCode !== undefined ? { smtpCode: outcome.smtpCode } : {}),
        ...(outcome.retryAfter ? { retryAfter: outcome.retryAfter } : {}),
      };
    }

    case 'failed': {
      if (outcome.reasonCode === 'suppressed_recipient') {
        return { status: 'suppressed', reason: 'recipient_suppressed' };
      }
      if (outcome.reasonCode === 'expired_before_handoff') {
        return { status: 'suppressed', reason: 'ttl_expired' };
      }
      if (
        outcome.reasonCode === 'attachment_too_large' || outcome.reasonCode === 'payload_too_large'
      ) {
        return {
          status: 'payload_too_large',
          provider: outcome.provider,
          ...(outcome.httpStatus === 413 ? { httpStatus: 413 as const } : {}),
        };
      }
      const attribution = outcome.reasonCode === 'from_domain_unverified'
        ? 'credential' as const
        : outcome.reasonCode === 'header_injection' ||
            outcome.reasonCode === 'idempotency_payload_mismatch' ||
            outcome.reasonCode === 'segment_limit_exceeded'
        ? 'payload' as const
        : 'target' as const;
      return {
        status: 'invalid_target',
        provider: outcome.provider,
        reasonCode: outcome.reasonCode || 'unknown_failed_reason',
        attribution,
        ...(outcome.httpStatus !== undefined ? { httpStatus: outcome.httpStatus } : {}),
        ...(outcome.smtpCode !== undefined ? { smtpCode: outcome.smtpCode } : {}),
      };
    }

    case 'invalid_config':
      return {
        status: 'invalid_config',
        provider: outcome.provider,
        reasonCode: outcome.reasonCode || 'invalid_config',
        attribution: 'credential',
        ...(outcome.httpStatus !== undefined ? { httpStatus: outcome.httpStatus } : {}),
        ...(outcome.smtpCode !== undefined ? { smtpCode: outcome.smtpCode } : {}),
      };

    case 'ambiguous': {
      const reasonCode = KNOWN_AMBIGUOUS_REASONS.has(outcome.reasonCode)
        ? outcome.reasonCode as Extract<
          DeliveryOutcome,
          { readonly status: 'ambiguous_outcome' }
        >['reasonCode']
        : 'unknown_transport_status';
      return {
        status: 'ambiguous_outcome',
        provider: outcome.provider,
        reasonCode,
        retryPolicy: outcome.retryPolicy === 'same_idempotency_key_only'
          ? 'same_idempotency_key_only'
          : 'manual_or_webhook_only',
        ...(outcome.idempotencyWindow ? { idempotencyWindow: outcome.idempotencyWindow } : {}),
        ...(outcome.providerMessageId ? { providerMessageId: outcome.providerMessageId } : {}),
        ...(outcome.clientMessageId ? { clientMessageId: outcome.clientMessageId } : {}),
        ...(outcome.httpStatus !== undefined ? { httpStatus: outcome.httpStatus } : {}),
      };
    }

    default:
      return {
        status: 'ambiguous_outcome',
        provider: (outcome as { readonly provider?: string }).provider ?? 'unknown',
        reasonCode: 'unknown_transport_status',
        retryPolicy: 'manual_or_webhook_only',
      };
  }
}

function base64ToUint8Array(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

/** Options constructing {@linkcode createEmailChannelAdapter}. */
export interface CreateEmailChannelAdapterOptions {
  readonly transport: EmailTransportLike;
  /** Default sender address used when `projection.fromOverride` is omitted. */
  readonly defaultFrom: { readonly email: string; readonly name?: string };
  readonly defaultReplyTo?: { readonly email: string; readonly name?: string };
}

/** Create a thin Layer 2 email channel bridge over any Layer 1 {@linkcode EmailTransportLike}. */
export function createEmailChannelAdapter(
  options: CreateEmailChannelAdapterOptions,
): EmailChannelAdapter {
  const { transport, defaultFrom, defaultReplyTo } = options;
  return {
    channel: 'email',
    provider: transport.provider,
    get routeIdentity(): string {
      return transport.routeIdentity;
    },
    capabilities: transport.capabilities,
    deliver: async (input, signal) => {
      const { projection } = input;
      const from = projection.fromOverride ?? defaultFrom;
      const replyTo = projection.replyTo ? { email: projection.replyTo } : defaultReplyTo;
      const locale = projection.locale ?? input.locale;
      const attachments = projection.attachments?.map((att) => ({
        filename: att.filename,
        contentType: att.contentType,
        content: base64ToUint8Array(att.contentBase64),
        ...(att.disposition ? { disposition: att.disposition } : {}),
        ...(att.contentId ? { contentId: att.contentId } : {}),
      }));
      const rawTags = projection.tags
        ? Object.fromEntries(projection.tags.map((tag, i) => [`tag_${i}`, tag]))
        : undefined;
      const rawOutcome = await transport.send(
        {
          idempotencyKey: input.idempotencyKey,
          tenantKey: input.tenantKey,
          from,
          to: [{
            email: input.recipientAddress,
            ...(input.recipientDisplayName ? { name: input.recipientDisplayName } : {}),
          }],
          ...(replyTo ? { replyTo } : {}),
          subject: projection.subject,
          text: projection.text,
          ...(projection.html !== undefined ? { html: projection.html } : {}),
          ...(projection.headers ? { headers: projection.headers } : {}),
          ...(rawTags ? { tags: rawTags } : {}),
          ...(locale ? { locale } : {}),
          expiresAt: input.expiresAt,
          ...(attachments && attachments.length > 0 ? { attachments } : {}),
        },
        { signal },
      );
      return {
        outcome: mapTransportOutcomeToDeliveryOutcome(rawOutcome),
        routeIdentity: rawOutcome.routeIdentity,
        provider: rawOutcome.provider,
        ...(rawOutcome.status === 'provider_accepted' || rawOutcome.status === 'ambiguous'
          ? { providerMessageId: rawOutcome.providerMessageId }
          : {}),
        ...(rawOutcome.status === 'ambiguous' && rawOutcome.idempotencyWindow
          ? { idempotencyWindow: rawOutcome.idempotencyWindow }
          : transport.capabilities.idempotencyWindow
          ? { idempotencyWindow: transport.capabilities.idempotencyWindow }
          : {}),
      };
    },
  };
}

/** Options constructing {@linkcode createSmsChannelAdapter}. */
export interface CreateSmsChannelAdapterOptions {
  readonly transport: SmsTransportLike;
  readonly defaultSenderId?: string;
}

/** Create a thin Layer 2 SMS channel bridge over any Layer 1 {@linkcode SmsTransportLike}. */
export function createSmsChannelAdapter(
  options: CreateSmsChannelAdapterOptions,
): SmsChannelAdapter {
  const { transport, defaultSenderId } = options;
  return {
    channel: 'sms',
    provider: transport.provider,
    get routeIdentity(): string {
      return transport.routeIdentity;
    },
    capabilities: transport.capabilities,
    deliver: async (input, signal) => {
      const { projection } = input;
      const from = projection.senderId ?? defaultSenderId;
      const rawOutcome = await transport.send(
        {
          idempotencyKey: input.idempotencyKey,
          tenantKey: input.tenantKey,
          to: input.recipientAddress,
          ...(from ? { from } : {}),
          text: projection.text,
          ...(projection.maxSegments !== undefined ? { maxSegments: projection.maxSegments } : {}),
          expiresAt: input.expiresAt,
        },
        { signal },
      );
      return {
        outcome: mapTransportOutcomeToDeliveryOutcome(rawOutcome),
        routeIdentity: rawOutcome.routeIdentity,
        provider: rawOutcome.provider,
        ...(rawOutcome.status === 'provider_accepted' || rawOutcome.status === 'ambiguous'
          ? { providerMessageId: rawOutcome.providerMessageId }
          : {}),
        ...(rawOutcome.status === 'ambiguous' && rawOutcome.idempotencyWindow
          ? { idempotencyWindow: rawOutcome.idempotencyWindow }
          : transport.capabilities.idempotencyWindow
          ? { idempotencyWindow: transport.capabilities.idempotencyWindow }
          : {}),
      };
    },
  };
}

/** Hierarchical Layer 1 email suppression scope matching `@netscript/email`. */
export type StructuralEmailSuppressionScope = 'marketing' | 'notification' | 'transactional';

/** Structural mirror of `@netscript/email`'s `EmailSuppressionRecord`. */
export interface EmailSuppressionRecordView {
  readonly tenantKey: string;
  readonly channel: 'email';
  readonly scope: StructuralEmailSuppressionScope;
  readonly addressDigest: string;
  readonly reason: 'bounced_hard' | 'complained' | 'manual';
  readonly provider?: string;
  readonly providerMessageId?: string;
  readonly occurredAt: Temporal.Instant;
}

/** Structural mirror of `@netscript/email`'s `EmailSuppressionHook`. */
export interface EmailSuppressionHookView {
  readonly isSuppressed: (input: {
    readonly tenantKey: string;
    readonly scope: StructuralEmailSuppressionScope;
    readonly addressDigest: string;
    readonly signal?: AbortSignal;
  }) => Promise<boolean>;
  readonly recordSuppression: (
    record: EmailSuppressionRecordView,
    signal?: AbortSignal,
  ) => Promise<void>;
  readonly listSuppressions: (query: {
    readonly tenantKey: string;
    readonly scope?: StructuralEmailSuppressionScope;
    readonly cursor?: string | null;
    readonly limit?: number;
    readonly signal?: AbortSignal;
  }) => Promise<{
    readonly items: readonly EmailSuppressionRecordView[];
    readonly nextCursor: string | null;
  }>;
  readonly removeSuppression: (input: {
    readonly tenantKey: string;
    readonly scope: StructuralEmailSuppressionScope;
    readonly addressDigest: string;
    readonly signal?: AbortSignal;
  }) => Promise<boolean>;
}

/** Structural mirror of `@netscript/sms`'s `SmsSuppressionHook`. */
export interface SmsSuppressionHookView {
  readonly recordSuppression: (record: {
    readonly tenantKey: string;
    readonly recipientDigest: string;
    readonly reason: 'carrier_stop' | 'unsubscribe' | 'manual';
    readonly scope: NotificationSuppressionScope;
    readonly sourceProvider?: string;
    readonly sourceEventId?: string;
    readonly createdAt: Temporal.Instant;
  }) => Promise<void>;
  readonly isSuppressed: (query: {
    readonly tenantKey: string;
    readonly recipientDigest: string;
    readonly category?: string;
  }) => Promise<boolean>;
}

/** Adapt a {@linkcode NotificationSuppressionStorePort} to Layer 1's `EmailSuppressionHook` shape. */
export function asEmailSuppressionHook(
  store: NotificationSuppressionStorePort,
): EmailSuppressionHookView {
  const toLayer2Scope = (
    scope: StructuralEmailSuppressionScope,
  ): NotificationSuppressionScope => ({ level: 'category', channel: 'email', category: scope });

  return {
    isSuppressed: async ({ tenantKey, scope, addressDigest, signal }) =>
      (await store.isSuppressed(
        { tenantKey, channel: 'email', recipientDigest: addressDigest, category: scope },
        signal,
      )) !== undefined,
    recordSuppression: async (record, signal) => {
      const reason = record.reason === 'bounced_hard'
        ? 'hard_bounce'
        : record.reason === 'complained'
        ? 'complaint'
        : 'manual';
      await store.recordSuppression(
        {
          tenantKey: record.tenantKey,
          channel: 'email',
          recipientDigest: record.addressDigest,
          reason,
          scope: toLayer2Scope(record.scope),
          ...(record.provider ? { sourceProvider: record.provider } : {}),
          ...(record.providerMessageId ? { sourceEventId: record.providerMessageId } : {}),
          createdAt: record.occurredAt,
        },
        signal,
      );
    },
    listSuppressions: async ({ tenantKey, scope, cursor, limit, signal }) => {
      const res = await store.listSuppressions(
        { tenantKey, channel: 'email', cursor, limit: limit ?? 50 },
        signal,
      );
      const items: EmailSuppressionRecordView[] = [];
      for (const item of res.items) {
        const mappedScope: StructuralEmailSuppressionScope = item.scope.level === 'category' &&
            (item.scope.category === 'marketing' ||
              item.scope.category === 'notification' ||
              item.scope.category === 'transactional')
          ? item.scope.category
          : 'notification';
        if (scope && mappedScope !== scope) continue;
        items.push({
          tenantKey: item.tenantKey,
          channel: 'email',
          scope: mappedScope,
          addressDigest: item.recipientDigest,
          reason: item.reason === 'hard_bounce'
            ? 'bounced_hard'
            : item.reason === 'complaint'
            ? 'complained'
            : 'manual',
          ...(item.sourceProvider ? { provider: item.sourceProvider } : {}),
          ...(item.sourceEventId ? { providerMessageId: item.sourceEventId } : {}),
          occurredAt: item.createdAt,
        });
      }
      return { items, nextCursor: res.nextCursor ?? null };
    },
    removeSuppression: async ({ tenantKey, scope, addressDigest, signal }) => {
      const removed = await store.removeSuppression(
        {
          tenantKey,
          channel: 'email',
          recipientDigest: addressDigest,
          scope: toLayer2Scope(scope),
        },
        signal,
      );
      return removed > 0;
    },
  };
}

/** Adapt a {@linkcode NotificationSuppressionStorePort} to Layer 1's `SmsSuppressionHook` shape. */
export function asSmsSuppressionHook(
  store: NotificationSuppressionStorePort,
): SmsSuppressionHookView {
  return {
    recordSuppression: (record) => store.recordSuppression({ ...record, channel: 'sms' }),
    isSuppressed: async (query) =>
      (await store.isSuppressed({ ...query, channel: 'sms' })) !== undefined,
  };
}
