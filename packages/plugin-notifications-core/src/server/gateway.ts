/**
 * Notification gateway: typed `send()`, recipient-scoped fingerprinted idempotency, immutable
 * deadline resolution, channel projection & URL validation, atomic action admission, and topic
 * fan-out enqueueing.
 *
 * @module
 */

import { MAX_DURABLE_INTENT_BYTES, type RegisteredChannelAdapter } from '../channels/mod.ts';
import {
  type AnyNotificationContract,
  findNotificationKind,
  type KindNameOf,
  type NotificationChannel,
  NotificationContractError,
  type PayloadOfKind,
  validateJsonSchema,
} from '../contract/mod.ts';
import {
  type DeliveryOptions,
  type EmailProjection,
  resolveImmutableDeadline,
  type SmsProjection,
} from '../domain/delivery/mod.ts';
import {
  type AddressChannelDeliveryIntentRecord,
  type AddressChannelOwner,
  type DeliveryIntentRecord,
  type InboxItemActionRecord,
  type InboxItemRecord,
  normalizeTenantKey,
  type NotificationRecipient,
} from '../domain/target/mod.ts';
import type { NotificationClockPort, RegisteredPushProvider } from '../ports/providers/mod.ts';
import {
  type NotificationRateBudgetPort,
  type RecipientPresencePort,
  resolveSafeAppUrl,
  sha256Hex,
} from '../ports/security/mod.ts';
import type { NotificationStores } from '../ports/stores/mod.ts';
import type { NotificationActionHandlersMap, NotificationProjectionsMap } from './projections.ts';
import { createNotificationsTelemetry, type NotificationsTelemetry } from './telemetry.ts';

/** Discriminated input to {@linkcode NotificationGateway.send}. */
export type SendNotificationInput<TContract extends AnyNotificationContract> = {
  readonly [K in KindNameOf<TContract>]: {
    readonly kind: K;
    readonly idempotencyKey: string;
    readonly locale?: string;
    readonly recipient: NotificationRecipient;
    readonly channels?: readonly NotificationChannel[];
    readonly payload: PayloadOfKind<TContract, K>;
    readonly delivery?: DeliveryOptions;
    readonly correlationId?: string;
    /** Optional origination timestamp for erasure-fence checks during async topic fan-out. */
    readonly originatedAt?: Temporal.Instant;
  };
}[KindNameOf<TContract>];

/** Runtime-validated untyped input to {@linkcode NotificationGatewaySurface.sendUnknown}. */
export interface SendUnknownNotificationInput {
  readonly kind: string;
  readonly idempotencyKey: string;
  readonly locale?: string;
  readonly recipient: NotificationRecipient;
  readonly channels?: readonly NotificationChannel[];
  readonly payload: unknown;
  readonly delivery?: DeliveryOptions;
  readonly correlationId?: string;
  /** Optional origination timestamp for erasure-fence checks during async topic fan-out. */
  readonly originatedAt?: Temporal.Instant;
}

/** Summary of active push bindings skipped because their provider is not enabled on this gateway. */
export interface SkippedPushBindingsSummary {
  readonly count: number;
  readonly providers: readonly string[];
}

/** Receipt returned by {@linkcode NotificationGateway.send}. */
export interface SendNotificationReceipt {
  readonly status: 'committed' | 'duplicate_replay' | 'suppressed';
  readonly notificationId: string;
  readonly inboxItemId?: string;
  readonly queuedPushCount: number;
  /** Per-channel queued durable intent counts (e.g. `{ push: 2, email: 1 }`). */
  readonly queuedByChannel?: Readonly<Partial<Record<'push' | 'email' | 'sms', number>>>;
  readonly fanoutTaskId?: string;
  readonly suppressedReason?: string;
  readonly pushSuppressedReason?: string;
  /** Present when one or more active push bindings were skipped due to an unconfigured provider. */
  readonly skippedPushBindings?: SkippedPushBindingsSummary;
}

/** Input to {@linkcode NotificationGateway.invokeAction}. */
export interface InvokeNotificationActionInput {
  readonly tenantKey?: string;
  readonly principalId: string;
  readonly notificationId: string;
  readonly actionId: string;
  readonly actionIdempotencyKey: string;
  readonly input?: unknown;
}

/** Result returned by {@linkcode NotificationGateway.invokeAction}. */
export type InvokeNotificationActionResult =
  | {
    readonly ok: true;
    readonly replayed: boolean;
    readonly summary?: string;
    readonly item: InboxItemRecord;
  }
  | {
    readonly ok: false;
    readonly code:
      | 'NOT_FOUND'
      | 'UNAVAILABLE'
      | 'IN_PROGRESS'
      | 'IDEMPOTENCY_CONFLICT'
      | 'VALIDATION_FAILED'
      | 'HANDLER_FAILED';
    readonly message: string;
  };

/** Realtime inbox publisher hook wired to `@netscript/plugin-streams-core` or custom transports. */
export interface InboxEventPublisherPort {
  readonly publish: (
    event: {
      readonly tenantKey: string;
      readonly recipientKey: string;
      readonly type:
        | 'notification.created'
        | 'notification.updated'
        | 'notification.read'
        | 'notification.unread'
        | 'notification.archived'
        | 'notification.unarchived'
        | 'notification.snoozed'
        | 'notification.unsnoozed'
        | 'notification.action_updated'
        | 'inbox.unread_count_changed';
      readonly notificationId?: string;
      readonly item?: InboxItemRecord;
      readonly recordedAt: Temporal.Instant;
    },
    signal?: AbortSignal,
  ) => Promise<void>;
}

/** Default maximum active push bindings per authenticated principal (RFC §4.2.2). */
export const DEFAULT_MAX_BINDINGS_PER_PRINCIPAL: number = 20;

/** Default maximum active push bindings per account-free capability grant (RFC §4.2.2). */
export const DEFAULT_MAX_BINDINGS_PER_CAPABILITY: number = 5;

/** Options constructing a {@linkcode NotificationGateway}. */
export interface CreateNotificationGatewayOptions<
  TContract extends AnyNotificationContract,
> {
  readonly contract: TContract;
  readonly projections: NotificationProjectionsMap<TContract>;
  readonly actionHandlers?: NotificationActionHandlersMap<TContract>;
  readonly stores: NotificationStores;
  readonly providers: readonly RegisteredPushProvider[];
  /**
   * Optional list of push provider names this gateway is allowed to enqueue delivery intents for
   * even when this process does not hold delivery credentials/adapters (e.g. a worker dispatching
   * into a shared store whose background processor delivers pushes). Combined with `providers`.
   */
  readonly enabledProviders?: readonly string[];
  /** Optional registered Layer 2 address-channel adapters (at most one per channel `'email'` / `'sms'`). */
  readonly channelAdapters?: readonly RegisteredChannelAdapter[];
  /**
   * Optional list of address channels (`'email'`, `'sms'`) this gateway may enqueue intents for
   * even when this process does not hold provider credentials (e.g. API/worker enqueuing for a
   * separate processor process). Combined with `channelAdapters`.
   */
  readonly enabledChannels?: readonly ('email' | 'sms')[];
  readonly clock: NotificationClockPort;
  /** Allowlisted origin used to validate relative/absolute `href` and Declarative `navigate` URLs. */
  readonly appOrigin: string;
  readonly defaultLocale?: string;
  readonly presence?: RecipientPresencePort;
  readonly rateBudget?: NotificationRateBudgetPort;
  readonly eventPublisher?: InboxEventPublisherPort;
  readonly telemetry?: NotificationsTelemetry;
  readonly maxDeliveryAttempts?: number;
  /** Optional structured logger for diagnostic warnings (e.g. skipped bindings for missing providers). */
  readonly logger?: {
    readonly warn: (message: string, meta?: Readonly<Record<string, unknown>>) => void;
  };
}

/** Input to {@linkcode NotificationGatewaySurface.cancelPendingPush}. */
export type CancelPendingPushInput =
  | {
    readonly tenantKey?: string;
    readonly notificationId: string;
    /** Optional explicit channels to cancel (default `['push']`). */
    readonly channels?: readonly NotificationChannel[];
  }
  | {
    readonly tenantKey?: string;
    readonly idempotencyKey: string;
    readonly recipient:
      | { readonly type: 'principal'; readonly principalId: string }
      | {
        readonly type: 'capability';
        readonly capabilityScope: string;
        readonly grantId: string;
      };
    /** Optional explicit channels to cancel (default `['push']`). */
    readonly channels?: readonly NotificationChannel[];
  };

/** Result of {@linkcode NotificationGatewaySurface.cancelPendingPush}. */
export interface CancelPendingPushResult {
  readonly notificationId?: string;
  readonly cancelledCount: number;
}

/** Input to {@linkcode NotificationGatewaySurface.findByIdempotencyKey}. */
export interface FindNotificationByIdempotencyKeyInput {
  readonly tenantKey?: string;
  readonly idempotencyKey: string;
  readonly recipient:
    | { readonly type: 'principal'; readonly principalId: string }
    | {
      readonly type: 'capability';
      readonly capabilityScope: string;
      readonly grantId: string;
    };
}

/** Read-only crash-reconciliation lookup returned by {@linkcode NotificationGatewaySurface.findByIdempotencyKey}. */
export interface FindNotificationByIdempotencyKeyResult {
  readonly notificationId: string;
  readonly status: 'journaled' | 'reconciling' | 'completed';
  readonly inboxItem?: InboxItemRecord;
}

/** Contract-erased runtime notification gateway surface (zero `any`). */
export interface NotificationGatewaySurface {
  /** Validate `kind` & `payload` at runtime against the bound contract and dispatch. */
  readonly sendUnknown: (
    input: SendUnknownNotificationInput,
    signal?: AbortSignal,
  ) => Promise<SendNotificationReceipt>;
  readonly invokeAction: (
    input: InvokeNotificationActionInput,
    signal?: AbortSignal,
  ) => Promise<InvokeNotificationActionResult>;
  /** Cancel pending and deferred push intents for one notification by `notificationId` or `idempotencyKey` (`#2908`). */
  readonly cancelPendingPush?: (
    input: CancelPendingPushInput,
    signal?: AbortSignal,
  ) => Promise<CancelPendingPushResult>;
  /** Read-only lookup by idempotency key for crash reconciliation without dispatching (`#2908`). */
  readonly findByIdempotencyKey?: (
    input: FindNotificationByIdempotencyKeyInput,
    signal?: AbortSignal,
  ) => Promise<FindNotificationByIdempotencyKeyResult | undefined>;
  /** Orchestrate GDPR right-to-erasure across erasure fence, inbox, prefs, topics, bindings & outbox. */
  readonly eraseOwnerData: (
    input: {
      readonly tenantKey?: string;
      readonly owner:
        | { readonly type: 'principal'; readonly principalId: string }
        | {
          readonly type: 'capability';
          readonly capabilityScope: string;
          readonly grantId: string;
        };
    },
    signal?: AbortSignal,
  ) => Promise<{
    readonly deletedInboxItems: number;
    readonly deletedTopicMemberships: number;
    readonly deletedBindings: number;
    readonly cancelledOutboxIntents: number;
  }>;
}

/** Typed notification gateway surface. */
export interface NotificationGateway<TContract extends AnyNotificationContract>
  extends NotificationGatewaySurface {
  readonly send: (
    input: SendNotificationInput<TContract>,
    signal?: AbortSignal,
  ) => Promise<SendNotificationReceipt>;
}

/** Error thrown when an idempotency key is reused with a different normalized request payload. */
export class NotificationIdempotencyConflictError extends Error {
  readonly code = 'IDEMPOTENCY_CONFLICT' as const;
  readonly existingNotificationId: string;

  constructor(existingNotificationId: string) {
    super(
      `Idempotency key already used for notification "${existingNotificationId}" with a different payload.`,
    );
    this.name = 'NotificationIdempotencyConflictError';
    this.existingNotificationId = existingNotificationId;
  }
}

function stableJson(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((v) => stableJson(v)).join(',')}]`;
  }
  const keys = Object.keys(value as Record<string, unknown>).sort();
  return `{${
    keys.map((k) => `${JSON.stringify(k)}:${stableJson((value as Record<string, unknown>)[k])}`)
      .join(',')
  }}`;
}

/** Create the server-side {@linkcode NotificationGateway} bound to one contract. */
export function createNotificationGateway<TContract extends AnyNotificationContract>(
  options: CreateNotificationGatewayOptions<TContract>,
): NotificationGateway<TContract> {
  const {
    contract,
    projections,
    actionHandlers,
    stores,
    providers,
    enabledProviders,
    channelAdapters = [],
    enabledChannels,
    clock,
    appOrigin,
    defaultLocale = 'en',
    presence,
    rateBudget,
    eventPublisher,
    telemetry = createNotificationsTelemetry(),
    maxDeliveryAttempts = 5,
    logger,
  } = options;

  const channelAdapterMap = new Map<'email' | 'sms', RegisteredChannelAdapter>();
  for (const adapter of channelAdapters) {
    if (channelAdapterMap.has(adapter.channel)) {
      throw new RangeError(
        `Duplicate channel adapter registered for "${adapter.channel}". At most one adapter per channel is allowed.`,
      );
    }
    channelAdapterMap.set(adapter.channel, adapter);
  }
  const enabledChannelSet = new Set<'email' | 'sms'>([
    ...channelAdapterMap.keys(),
    ...(enabledChannels ?? []),
  ]);

  const providerSet = new Set<string>([
    ...providers.map((p) => p.provider),
    ...(enabledProviders ?? []),
  ]);
  const warnedMissingProviders = new Set<string>();
  const publishedNotifications = new Set<string>();
  const MAX_PUBLISHED_CACHE = 10_000;
  const recordPublished = (id: string) => {
    if (publishedNotifications.size >= MAX_PUBLISHED_CACHE) {
      const oldest = publishedNotifications.values().next().value;
      if (oldest !== undefined) publishedNotifications.delete(oldest);
    }
    publishedNotifications.add(id);
  };

  const sendUnknown = async (
    input: SendUnknownNotificationInput,
    signal?: AbortSignal,
  ): Promise<SendNotificationReceipt> => {
    const tenantKey = normalizeTenantKey(input.recipient.tenantKey);
    return await telemetry.traceSend(
      { tenantKey, kind: input.kind, recipientType: input.recipient.type },
      async () => {
        const now = clock.now();
        const kindDef = findNotificationKind(contract, input.kind);
        if (!kindDef) {
          throw new NotificationContractError(
            'VALIDATION_FAILED',
            `Unknown notification kind "${input.kind}".`,
          );
        }

        // Validate & verify JSON round-tripping
        const validatedPayload = await validateJsonSchema(kindDef.payload, input.payload);

        // Resolve immutable deadline once at acceptance (rejects calendar Duration units)
        const immutableExpiresAt = resolveImmutableDeadline(now, input.delivery);

        const categoryDef = contract.categories[kindDef.category];
        const requestedChannels = input.channels ?? categoryDef.defaultChannels;
        if (input.recipient.type === 'capability' && requestedChannels.includes('in_app')) {
          throw new NotificationContractError(
            'VALIDATION_FAILED',
            'Capability recipients support push delivery only in Phase 1 (in_app channel is forbidden).',
          );
        }

        // Compute canonical fingerprint binding recipient, kind, channels, and payload
        const requestFingerprint = await sha256Hex(
          stableJson({
            contractVersion: contract.version,
            kind: input.kind,
            recipient: input.recipient,
            channels: [...requestedChannels].sort(),
            payload: validatedPayload,
          }),
        );

        const notificationId = `ntf_${crypto.randomUUID().replaceAll('-', '')}`;
        const opId = `op_${crypto.randomUUID().replaceAll('-', '')}`;

        // Topic fan-out is ALWAYS expanded asynchronously via outbox fanout task
        if (input.recipient.type === 'topic') {
          const fanoutTaskId = `fan_${crypto.randomUUID().replaceAll('-', '')}`;
          const commitRes = await stores.unitOfWork.commitNotificationOperation(
            {
              opId,
              tenantKey,
              namespace: 'send',
              idempotencyKey: `topic:${input.recipient.topicKey}:${input.idempotencyKey}`,
              requestFingerprint,
              notificationId,
              fanoutTask: {
                taskId: fanoutTaskId,
                tenantKey,
                topicKey: input.recipient.topicKey,
                notificationId,
                idempotencyKey: input.idempotencyKey,
                payloadJson: JSON.stringify({
                  kind: input.kind,
                  locale: input.locale,
                  channels: requestedChannels,
                  payload: validatedPayload,
                  excludeActorId: input.recipient.excludeActorId,
                  delivery: {
                    expiresAtIso: immutableExpiresAt.toString(),
                    urgency: input.delivery?.urgency ?? 'normal',
                    collapseKey: input.delivery?.collapseKey,
                    ...(input.delivery?.respectQuietHours !== undefined
                      ? { respectQuietHours: input.delivery.respectQuietHours }
                      : {}),
                    respectTenantSchedule: input.delivery?.respectTenantSchedule ?? false,
                    ...(input.delivery?.deferOutsideWindow !== undefined
                      ? { deferOutsideWindow: input.delivery.deferOutsideWindow }
                      : {}),
                    allowAmbiguousRetry: input.delivery?.allowAmbiguousRetry ?? false,
                    transitSkewAllowanceSeconds: input.delivery?.transitSkewAllowanceSeconds ?? 0,
                  },
                  correlationId: input.correlationId,
                }),
                cursor: null,
                status: 'pending',
                version: 1,
                expiresAt: immutableExpiresAt,
                createdAt: now,
                updatedAt: now,
              },
              now,
            },
            signal,
          );
          if (commitRes.status === 'idempotency_conflict') {
            throw new NotificationIdempotencyConflictError(commitRes.existingNotificationId);
          }
          return {
            status: commitRes.status === 'duplicate_replay' ? 'duplicate_replay' : 'committed',
            notificationId: commitRes.notificationId,
            queuedPushCount: 0,
            fanoutTaskId,
          };
        }

        // Actor self-exclusion check for principal recipients
        if (
          input.recipient.type === 'principal' &&
          input.recipient.excludeActorId &&
          input.recipient.excludeActorId === input.recipient.principalId
        ) {
          return {
            status: 'suppressed',
            notificationId,
            queuedPushCount: 0,
            suppressedReason: 'actor_excluded',
          };
        }

        const recipientKey = input.recipient.type === 'principal'
          ? await sha256Hex(`${tenantKey}:principal:${input.recipient.principalId}`)
          : await sha256Hex(
            JSON.stringify([
              tenantKey,
              'cap',
              input.recipient.capabilityScope,
              input.recipient.grantId,
            ]),
          );

        // Check erasure fence so in-flight fan-out never recreates erased recipients
        const erasedAt = await stores.outbox.getErasureFence(tenantKey, recipientKey, signal);
        if (
          erasedAt &&
          input.originatedAt &&
          Temporal.Instant.compare(input.originatedAt, erasedAt) <= 0
        ) {
          return {
            status: 'suppressed',
            notificationId,
            queuedPushCount: 0,
            suppressedReason: 'erasure_fenced',
          };
        }

        // Resolve recipient preferences & locale chain
        const prefs = input.recipient.type === 'principal'
          ? await stores.preferences.getPreferences(
            { tenantKey, principalId: input.recipient.principalId, recipientKey },
            signal,
          )
          : undefined;
        const resolvedLocale = input.locale ?? prefs?.locale ?? defaultLocale;

        const projFns = (projections as Record<
          string,
          {
            readonly inApp?: (
              p: unknown,
              ctx: {
                readonly locale: string;
                readonly tenantKey: string;
                readonly now: Temporal.Instant;
                readonly notificationId: string;
              },
            ) => {
              readonly title: string;
              readonly body?: string;
              readonly href?: string;
              readonly icon?: string;
              readonly avatarUrl?: string;
              readonly groupKey?: string;
              readonly tags?: readonly string[];
            };
            readonly push?: (
              p: unknown,
              ctx: {
                readonly locale: string;
                readonly tenantKey: string;
                readonly now: Temporal.Instant;
                readonly notificationId: string;
              },
            ) => import('../domain/delivery/types.ts').PushProjection;
            readonly email?: (
              p: unknown,
              ctx: {
                readonly locale: string;
                readonly tenantKey: string;
                readonly now: Temporal.Instant;
                readonly notificationId: string;
              },
            ) => EmailProjection;
            readonly sms?: (
              p: unknown,
              ctx: {
                readonly locale: string;
                readonly tenantKey: string;
                readonly now: Temporal.Instant;
                readonly notificationId: string;
              },
            ) => SmsProjection;
          }
        >)[input.kind];

        const projCtx = {
          locale: resolvedLocale,
          tenantKey,
          now,
          notificationId,
        };

        const isChannelAllowedByPrefs = (channel: NotificationChannel): boolean => {
          if (!prefs) return true;
          if (prefs.globalMuted) return false;
          if (prefs.channels[channel] === false) return false;
          const catPref = prefs.categories[kindDef.category];
          if (catPref && catPref[channel] === false) return false;
          return true;
        };

        let inboxItem: InboxItemRecord | undefined;
        const deliveryIntents: DeliveryIntentRecord[] = [];
        const deliveredChannels: NotificationChannel[] = [];

        // 1. In-App Inbox projection
        if (
          input.recipient.type === 'principal' &&
          requestedChannels.includes('in_app') &&
          projFns?.inApp &&
          isChannelAllowedByPrefs('in_app')
        ) {
          const inApp = projFns.inApp(validatedPayload, projCtx);
          if (inApp.href) {
            const safeHref = resolveSafeAppUrl(inApp.href, appOrigin);
            if (!safeHref.valid) {
              throw new NotificationContractError(
                'VALIDATION_FAILED',
                `Unsafe in-app href rejected: ${safeHref.reason}`,
              );
            }
          }
          const isSafeMediaUrl = (raw: string): boolean => {
            const trimmed = raw.trim();
            if (!trimmed || trimmed.startsWith('//')) return false;
            const sameOrigin = resolveSafeAppUrl(trimmed, appOrigin);
            if (sameOrigin.valid) return true;
            try {
              const parsed = new URL(trimmed);
              return parsed.protocol === 'https:' &&
                parsed.username.length === 0 &&
                parsed.password.length === 0;
            } catch {
              return false;
            }
          };
          if (inApp.avatarUrl !== undefined && !isSafeMediaUrl(inApp.avatarUrl)) {
            throw new NotificationContractError(
              'VALIDATION_FAILED',
              'Unsafe in-app avatarUrl rejected: expected https: or same-origin URL without credentials.',
            );
          }
          if (
            inApp.icon !== undefined &&
            (inApp.icon.includes(':') || inApp.icon.startsWith('/')) &&
            !isSafeMediaUrl(inApp.icon)
          ) {
            throw new NotificationContractError(
              'VALIDATION_FAILED',
              'Unsafe in-app icon URL rejected: expected https: or same-origin URL without credentials.',
            );
          }
          const actions: InboxItemActionRecord[] | undefined = kindDef.actions
            ? Object.entries(
              kindDef.actions as Readonly<
                Record<string, import('../contract/types.ts').AnyNotificationActionDef>
              >,
            ).map(([id, def]) => ({
              id,
              label: def.label,
              style: def.style,
              ...(def.confirm !== undefined ? { confirm: def.confirm } : {}),
              state: 'idle' as const,
            }))
            : undefined;

          deliveredChannels.push('in_app');
          inboxItem = {
            id: notificationId,
            version: 1,
            tenantKey,
            recipientKey,
            principalId: input.recipient.principalId,
            contractVersion: contract.version,
            kind: input.kind,
            category: kindDef.category,
            severity: kindDef.severity,
            title: inApp.title,
            ...(inApp.body !== undefined ? { body: inApp.body } : {}),
            ...(inApp.href !== undefined ? { href: inApp.href } : {}),
            ...(inApp.icon !== undefined ? { icon: inApp.icon } : {}),
            ...(inApp.avatarUrl !== undefined ? { avatarUrl: inApp.avatarUrl } : {}),
            ...(inApp.groupKey !== undefined ? { groupKey: inApp.groupKey } : {}),
            ...(inApp.tags !== undefined ? { tags: inApp.tags } : {}),
            payload: validatedPayload as Readonly<Record<string, unknown>>,
            ...(actions && actions.length > 0 ? { actions } : {}),
            deliveredChannels,
            createdAt: now,
            seenAt: null,
            readAt: null,
            archivedAt: null,
            snoozedUntil: null,
            updatedAt: now,
          };
        }

        // 2. Push channel intents
        let pushSuppressedReason: string | undefined;
        let skippedPushCount = 0;
        const skippedPushProviders = new Set<string>();
        if (requestedChannels.includes('push') && projFns?.push) {
          if (!isChannelAllowedByPrefs('push')) {
            pushSuppressedReason = 'preference_opted_out';
          } else if (
            input.recipient.type === 'principal' &&
            presence &&
            await presence.isSurfaceVisible(
              {
                tenantKey,
                principalId: input.recipient.principalId,
                href: inboxItem?.href,
                now,
              },
              signal,
            )
          ) {
            pushSuppressedReason = 'visible_surface_suppressed';
          } else {
            const budget = rateBudget
              ? await rateBudget.checkAndConsume(
                { tenantKey, recipientKey, channel: 'push', now },
                signal,
              )
              : { allowed: true as const };

            if (!budget.allowed) {
              pushSuppressedReason = 'rate_budget_exceeded';
            } else {
              const pushProj = projFns.push(validatedPayload, projCtx);
              let normalizedPushProj = pushProj;
              if (pushProj.mode === 'declarative') {
                const safeNav = resolveSafeAppUrl(pushProj.navigate, appOrigin);
                if (!safeNav.valid) {
                  throw new NotificationContractError(
                    'VALIDATION_FAILED',
                    `Unsafe Declarative Web Push navigate URL rejected: ${safeNav.reason}`,
                  );
                }
                normalizedPushProj = { ...pushProj, navigate: safeNav.href };
              } else if (pushProj.navigate) {
                const safeNav = resolveSafeAppUrl(pushProj.navigate, appOrigin);
                if (!safeNav.valid) {
                  throw new NotificationContractError(
                    'VALIDATION_FAILED',
                    `Unsafe push navigate URL rejected: ${safeNav.reason}`,
                  );
                }
                normalizedPushProj = { ...pushProj, navigate: safeNav.href };
              }

              const ownerLookup = input.recipient.type === 'principal'
                ? { type: 'principal' as const, principalId: input.recipient.principalId }
                : {
                  type: 'capability' as const,
                  capabilityScope: input.recipient.capabilityScope,
                  grantId: input.recipient.grantId,
                };

              const bindings = await stores.targets.listActiveBindingsForOwner(
                tenantKey,
                ownerLookup,
                signal,
              );
              const preferredId = input.recipient.preferredBindingId;
              const selectedBindings = preferredId
                ? bindings.filter((b) => b.binding.id === preferredId)
                : bindings;

              for (const { binding, endpoint } of selectedBindings) {
                if (!providerSet.has(endpoint.provider)) {
                  skippedPushCount += 1;
                  skippedPushProviders.add(endpoint.provider);
                  if (!warnedMissingProviders.has(endpoint.provider)) {
                    warnedMissingProviders.add(endpoint.provider);
                    const warnFn = logger?.warn ?? console.warn;
                    warnFn(
                      `[notifications-gateway] Skipping push binding for provider "${endpoint.provider}" because it is not registered in "providers" or "enabledProviders".`,
                      { provider: endpoint.provider, tenantKey, kind: input.kind },
                    );
                  }
                  continue;
                }
                const deliveryId = await sha256Hex(
                  `${notificationId}:${endpoint.id}:${endpoint.generation}:${binding.id}`,
                );
                deliveryIntents.push({
                  channel: 'push',
                  deliveryId,
                  notificationId,
                  idempotencyKey: input.idempotencyKey,
                  tenantKey,
                  recipientKey,
                  auditRecipientDigest: (await sha256Hex(`${tenantKey}:${binding.id}`)).slice(
                    0,
                    16,
                  ),
                  bindingId: binding.id,
                  bindingVersion: binding.version,
                  endpointId: endpoint.id,
                  endpointGeneration: endpoint.generation,
                  provider: endpoint.provider,
                  credentialVersion: endpoint.credentialVersion,
                  payload: normalizedPushProj,
                  urgency: input.delivery?.urgency ?? 'normal',
                  ...(input.delivery?.collapseKey
                    ? { collapseKey: input.delivery.collapseKey }
                    : {}),
                  ...(input.correlationId ? { correlationId: input.correlationId } : {}),
                  expiresAt: immutableExpiresAt,
                  respectQuietHours: input.delivery?.respectQuietHours ?? true,
                  respectTenantSchedule: input.delivery?.respectTenantSchedule ?? false,
                  deferOutsideWindow: input.delivery?.deferOutsideWindow ?? false,
                  allowAmbiguousRetry: input.delivery?.allowAmbiguousRetry ?? false,
                  transitSkewAllowanceSeconds: input.delivery?.transitSkewAllowanceSeconds ?? 0,
                  status: 'pending',
                  attemptVersion: 1,
                  attemptCount: 0,
                  maxAttempts: maxDeliveryAttempts,
                  nextAttemptAt: now,
                  createdAt: now,
                  updatedAt: now,
                });
              }

              if (deliveryIntents.length > 0 && inboxItem) {
                deliveredChannels.push('push');
                inboxItem = { ...inboxItem, deliveredChannels: [...deliveredChannels] };
              }
            }
          }
        }

        const queuedPushCount = deliveryIntents.length;
        const queuedByChannel: Partial<Record<'push' | 'email' | 'sms', number>> = {};
        if (queuedPushCount > 0) queuedByChannel.push = queuedPushCount;

        // 3. Address-channel intents (`email`, `sms`, RFC 0021 §4.5.1–§4.5.2)
        const addressOwner: AddressChannelOwner = input.recipient.type === 'principal'
          ? {
            type: 'principal',
            principalId: input.recipient.principalId,
            ...(input.recipient.teamId ? { teamId: input.recipient.teamId } : {}),
            ...(input.recipient.sessionId ? { sessionId: input.recipient.sessionId } : {}),
          }
          : {
            type: 'capability',
            capabilityScope: input.recipient.capabilityScope,
            grantId: input.recipient.grantId,
            ...(input.recipient.expiresAt ? { expiresAt: input.recipient.expiresAt } : {}),
          };

        for (const addrChannel of ['email', 'sms'] as const) {
          const projFn = addrChannel === 'email' ? projFns?.email : projFns?.sms;
          if (!requestedChannels.includes(addrChannel) || !projFn) continue;
          if (!isChannelAllowedByPrefs(addrChannel)) continue;
          if (!enabledChannelSet.has(addrChannel)) continue;
          const budget = rateBudget
            ? await rateBudget.checkAndConsume(
              { tenantKey, recipientKey, channel: addrChannel, now },
              signal,
            )
            : { allowed: true as const };
          if (!budget.allowed) continue;

          const channelPayload = projFn(validatedPayload, projCtx);
          const adapter = channelAdapterMap.get(addrChannel);
          const deliveryId = await sha256Hex(`${notificationId}:${addrChannel}:${recipientKey}`);
          // Per-channel quiet-hours & deferral defaults (RFC 0021 §4.5.2)
          const respectQuietHours = input.delivery?.respectQuietHours ??
            (addrChannel === 'email' ? false : true);
          const deferOutsideWindow = input.delivery?.deferOutsideWindow ?? true;

          const addrIntent: AddressChannelDeliveryIntentRecord = {
            channel: addrChannel,
            deliveryId,
            notificationId,
            idempotencyKey: input.idempotencyKey,
            tenantKey,
            recipientKey,
            auditRecipientDigest: recipientKey.slice(0, 16),
            recipientOwner: addressOwner,
            category: kindDef.category,
            locale: resolvedLocale,
            provider: adapter?.provider ?? addrChannel,
            credentialVersion: 'default',
            channelPayload,
            urgency: input.delivery?.urgency ?? 'normal',
            ...(input.delivery?.collapseKey ? { collapseKey: input.delivery.collapseKey } : {}),
            ...(input.correlationId ? { correlationId: input.correlationId } : {}),
            expiresAt: immutableExpiresAt,
            respectQuietHours,
            respectTenantSchedule: input.delivery?.respectTenantSchedule ?? false,
            deferOutsideWindow,
            allowAmbiguousRetry: input.delivery?.allowAmbiguousRetry ?? false,
            transitSkewAllowanceSeconds: input.delivery?.transitSkewAllowanceSeconds ?? 0,
            status: 'pending',
            attemptVersion: 1,
            attemptCount: 0,
            retryBudgetUsed: 0,
            maxAttempts: maxDeliveryAttempts,
            nextAttemptAt: now,
            createdAt: now,
            updatedAt: now,
          };

          const encodedBytes = new TextEncoder().encode(JSON.stringify(addrIntent)).byteLength;
          if (encodedBytes > MAX_DURABLE_INTENT_BYTES) {
            throw new NotificationContractError(
              'VALIDATION_FAILED',
              `Durable ${addrChannel} intent (${encodedBytes} bytes) exceeds ${MAX_DURABLE_INTENT_BYTES}-byte limit.`,
            );
          }

          deliveryIntents.push(addrIntent);
          queuedByChannel[addrChannel] = (queuedByChannel[addrChannel] ?? 0) + 1;
          if (!deliveredChannels.includes(addrChannel)) {
            deliveredChannels.push(addrChannel);
            if (inboxItem) {
              inboxItem = { ...inboxItem, deliveredChannels: [...deliveredChannels] };
            }
          }
        }

        const skippedPushBindings: SkippedPushBindingsSummary | undefined = skippedPushCount > 0
          ? {
            count: skippedPushCount,
            providers: [...skippedPushProviders].sort(),
          }
          : undefined;

        if (!inboxItem && deliveryIntents.length === 0) {
          return {
            status: 'suppressed',
            notificationId,
            queuedPushCount: 0,
            suppressedReason: pushSuppressedReason ??
              (skippedPushBindings ? 'push_provider_not_enabled' : 'no_eligible_channels'),
            ...(skippedPushBindings ? { skippedPushBindings } : {}),
          };
        }

        const commitRes = await stores.unitOfWork.commitNotificationOperation(
          {
            opId,
            tenantKey,
            recipientKey,
            namespace: 'send',
            idempotencyKey: `${recipientKey}:${input.idempotencyKey}`,
            requestFingerprint,
            notificationId,
            ...(inboxItem ? { inboxItem } : {}),
            ...(deliveryIntents.length > 0 ? { deliveryIntents } : {}),
            now,
          },
          signal,
        );

        if (commitRes.status === 'idempotency_conflict') {
          throw new NotificationIdempotencyConflictError(commitRes.existingNotificationId);
        }

        if (eventPublisher && inboxItem) {
          if (commitRes.status === 'committed') {
            await eventPublisher.publish(
              {
                tenantKey,
                recipientKey,
                type: 'notification.created',
                notificationId: inboxItem.id,
                item: inboxItem,
                recordedAt: now,
              },
              signal,
            );
            recordPublished(inboxItem.id);
          } else if (
            commitRes.status === 'duplicate_replay' &&
            !publishedNotifications.has(commitRes.notificationId) &&
            input.recipient.type === 'principal'
          ) {
            const committedItem = await stores.inbox.getById(
              {
                tenantKey,
                principalId: input.recipient.principalId,
                recipientKey,
              },
              commitRes.notificationId,
              signal,
            );
            if (committedItem) {
              await eventPublisher.publish(
                {
                  tenantKey,
                  recipientKey,
                  type: 'notification.created',
                  notificationId: committedItem.id,
                  item: committedItem,
                  recordedAt: now,
                },
                signal,
              );
              recordPublished(committedItem.id);
            }
          }
        }

        return {
          status: commitRes.status === 'duplicate_replay' ? 'duplicate_replay' : 'committed',
          notificationId: commitRes.notificationId,
          ...(inboxItem ? { inboxItemId: commitRes.notificationId } : {}),
          queuedPushCount,
          ...(Object.keys(queuedByChannel).length > 0 ? { queuedByChannel } : {}),
          ...(pushSuppressedReason ? { pushSuppressedReason } : {}),
          ...(skippedPushBindings ? { skippedPushBindings } : {}),
        };
      },
    );
  };

  const computeRecipientKey = async (
    tenantKey: string,
    recipient:
      | { readonly type: 'principal'; readonly principalId: string }
      | {
        readonly type: 'capability';
        readonly capabilityScope: string;
        readonly grantId: string;
      },
  ): Promise<string> =>
    recipient.type === 'principal'
      ? await sha256Hex(`${tenantKey}:principal:${recipient.principalId}`)
      : await sha256Hex(
        JSON.stringify([tenantKey, 'cap', recipient.capabilityScope, recipient.grantId]),
      );

  return {
    send: (input, signal) => sendUnknown(input, signal),
    sendUnknown,

    findByIdempotencyKey: async (input, signal) => {
      if (!stores.unitOfWork.lookupNotificationOperation) return undefined;
      const tenantKey = normalizeTenantKey(input.tenantKey);
      const recipientKey = await computeRecipientKey(tenantKey, input.recipient);
      const found = await stores.unitOfWork.lookupNotificationOperation(
        tenantKey,
        'send',
        `${recipientKey}:${input.idempotencyKey}`,
        signal,
      );
      if (!found) return undefined;
      const inboxItem = input.recipient.type === 'principal'
        ? await stores.inbox.getById(
          { tenantKey, principalId: input.recipient.principalId, recipientKey },
          found.notificationId,
          signal,
        )
        : undefined;
      return {
        notificationId: found.notificationId,
        status: found.status,
        ...(inboxItem ? { inboxItem } : {}),
      };
    },

    cancelPendingPush: async (input, signal) => {
      if (!stores.outbox.cancelPendingForNotification) {
        return { cancelledCount: 0 };
      }
      const tenantKey = normalizeTenantKey(input.tenantKey);
      let notificationId: string | undefined;
      if ('notificationId' in input) {
        notificationId = input.notificationId;
      } else if (stores.unitOfWork.lookupNotificationOperation) {
        const recipientKey = await computeRecipientKey(tenantKey, input.recipient);
        const found = await stores.unitOfWork.lookupNotificationOperation(
          tenantKey,
          'send',
          `${recipientKey}:${input.idempotencyKey}`,
          signal,
        );
        notificationId = found?.notificationId;
      }
      if (!notificationId) {
        return { cancelledCount: 0 };
      }
      const cancelledCount = await stores.outbox.cancelPendingForNotification(
        tenantKey,
        notificationId,
        signal,
        { channels: input.channels ?? ['push'] },
      );
      return { notificationId, cancelledCount };
    },

    invokeAction: async (input, signal) => {
      const tenantKey = normalizeTenantKey(input.tenantKey);
      const now = clock.now();
      const recipientKey = await sha256Hex(`${tenantKey}:principal:${input.principalId}`);
      const scope = { tenantKey, principalId: input.principalId, recipientKey };

      const existing = await stores.inbox.getById(scope, input.notificationId, signal);
      if (!existing) {
        return { ok: false, code: 'NOT_FOUND', message: 'Notification not found.' };
      }

      const kindDef = findNotificationKind(contract, existing.kind);
      if (!kindDef || existing.contractVersion !== contract.version) {
        return {
          ok: false,
          code: 'UNAVAILABLE',
          message: 'Notification kind or contract version is no longer executable.',
        };
      }

      const actionDef = kindDef.actions?.[input.actionId];
      if (!actionDef) {
        return {
          ok: false,
          code: 'UNAVAILABLE',
          message: `Action "${input.actionId}" is not declared on kind "${existing.kind}".`,
        };
      }

      let validatedInput: unknown = undefined;
      if (actionDef.input) {
        try {
          validatedInput = await validateJsonSchema(actionDef.input, input.input);
        } catch (err) {
          return {
            ok: false,
            code: 'VALIDATION_FAILED',
            message: err instanceof Error ? err.message : 'Action input validation failed.',
          };
        }
      }

      const requestFingerprint = await sha256Hex(
        stableJson({
          notificationId: input.notificationId,
          actionId: input.actionId,
          input: validatedInput ?? null,
        }),
      );

      const claim = await stores.inbox.claimActionInvocation(
        {
          scope,
          notificationId: input.notificationId,
          actionId: input.actionId,
          actionIdempotencyKey: input.actionIdempotencyKey,
          requestFingerprint,
          expectedContractVersion: contract.version,
          now,
        },
        signal,
      );

      if (claim.status === 'not_found') {
        return { ok: false, code: 'NOT_FOUND', message: 'Notification not found.' };
      }
      if (claim.status === 'unavailable') {
        return { ok: false, code: 'UNAVAILABLE', message: 'Action is unavailable.' };
      }
      if (claim.status === 'in_progress') {
        return { ok: false, code: 'IN_PROGRESS', message: 'Action execution already in progress.' };
      }
      if (claim.status === 'conflict') {
        return {
          ok: false,
          code: 'IDEMPOTENCY_CONFLICT',
          message: 'Action idempotency key already used with different input.',
        };
      }
      if (claim.status === 'replay_completed') {
        return {
          ok: true,
          replayed: true,
          summary: claim.summary,
          item: claim.item,
        };
      }

      const handler = (actionHandlers as
        | Record<
          string,
          Record<
            string,
            (ctx: {
              readonly tenantKey: string;
              readonly principalId: string;
              readonly notificationId: string;
              readonly actionId: string;
              readonly actionIdempotencyKey: string;
              readonly payload: unknown;
              readonly input: unknown;
              readonly now: Temporal.Instant;
              readonly signal?: AbortSignal;
            }) => Promise<{ readonly summary?: string }> | { readonly summary?: string }
          >
        >
        | undefined)?.[existing.kind]?.[input.actionId];

      if (!handler) {
        await stores.inbox.settleActionInvocation(
          {
            scope,
            notificationId: input.notificationId,
            actionId: input.actionId,
            actionIdempotencyKey: input.actionIdempotencyKey,
            claimToken: claim.claimToken,
            state: 'failed',
            summary: 'No server action handler registered.',
            now: clock.now(),
          },
          signal,
        );
        return {
          ok: false,
          code: 'UNAVAILABLE',
          message: `No handler registered for "${existing.kind}.${input.actionId}".`,
        };
      }

      try {
        const result = await handler({
          tenantKey,
          principalId: input.principalId,
          notificationId: input.notificationId,
          actionId: input.actionId,
          actionIdempotencyKey: input.actionIdempotencyKey,
          payload: existing.payload,
          input: validatedInput,
          now,
          signal,
        });
        const settled = await stores.inbox.settleActionInvocation(
          {
            scope,
            notificationId: input.notificationId,
            actionId: input.actionId,
            actionIdempotencyKey: input.actionIdempotencyKey,
            claimToken: claim.claimToken,
            state: 'completed',
            summary: result.summary,
            now: clock.now(),
          },
          signal,
        );
        if (settled && eventPublisher) {
          await eventPublisher.publish(
            {
              tenantKey,
              recipientKey,
              type: 'notification.action_updated',
              notificationId: settled.id,
              item: settled,
              recordedAt: clock.now(),
            },
            signal,
          );
        }
        return {
          ok: true,
          replayed: false,
          summary: result.summary,
          item: settled ?? claim.item,
        };
      } catch (err) {
        const failed = await stores.inbox.settleActionInvocation(
          {
            scope,
            notificationId: input.notificationId,
            actionId: input.actionId,
            actionIdempotencyKey: input.actionIdempotencyKey,
            claimToken: claim.claimToken,
            state: 'failed',
            summary: err instanceof Error ? err.name : 'ActionFailed',
            now: clock.now(),
          },
          signal,
        );
        if (failed && eventPublisher) {
          await eventPublisher.publish(
            {
              tenantKey,
              recipientKey,
              type: 'notification.action_updated',
              notificationId: failed.id,
              item: failed,
              recordedAt: clock.now(),
            },
            signal,
          );
        }
        return {
          ok: false,
          code: 'HANDLER_FAILED',
          message: 'Action handler execution failed.',
        };
      }
    },

    eraseOwnerData: async (input, signal) => {
      const tenantKey = normalizeTenantKey(input.tenantKey);
      const now = clock.now();
      const recipientKey = input.owner.type === 'principal'
        ? await sha256Hex(`${tenantKey}:principal:${input.owner.principalId}`)
        : await sha256Hex(
          JSON.stringify([
            tenantKey,
            'cap',
            input.owner.capabilityScope,
            input.owner.grantId,
          ]),
        );

      // 1. Write erasure fence first so concurrent fan-out & reconcilers cannot resurrect data
      await stores.outbox.recordErasureFence(tenantKey, recipientKey, now, signal);

      // 2. Collect active binding IDs so queued outbox intents for this owner are cancelled
      const activeBindings = await stores.targets.listActiveBindingsForOwner(
        tenantKey,
        input.owner,
        signal,
      );
      const bindingIds = activeBindings.map((entry) => entry.binding.id);
      const cancelledPushIntents = bindingIds.length > 0
        ? await stores.outbox.cancelPendingForOwner(tenantKey, bindingIds, signal)
        : 0;
      const cancelledChannelIntents = stores.outbox.cancelAndScrubForRecipient
        ? await stores.outbox.cancelAndScrubForRecipient(tenantKey, recipientKey, now, signal)
        : 0;
      const cancelledOutboxIntents = cancelledPushIntents + cancelledChannelIntents;

      // 3. Delete inbox, preferences, topic memberships, and bindings/orphan endpoints
      let deletedInboxItems = 0;
      let deletedTopicMemberships = 0;
      if (input.owner.type === 'principal') {
        const scope = { tenantKey, principalId: input.owner.principalId, recipientKey };
        deletedInboxItems = await stores.inbox.eraseRecipient(scope, signal);
        await stores.preferences.eraseRecipient(scope, signal);
        deletedTopicMemberships = await stores.topics.eraseSubscriber(
          tenantKey,
          { type: 'principal', principalId: input.owner.principalId },
          signal,
        );
      }
      const deletedBindings = await stores.targets.eraseOwner(tenantKey, input.owner, signal);

      return {
        deletedInboxItems,
        deletedTopicMemberships,
        deletedBindings,
        cancelledOutboxIntents,
      };
    },
  };
}
