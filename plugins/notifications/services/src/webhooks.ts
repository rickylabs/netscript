/**
 * Public signed delivery-status webhook raw route helper for `plugins/notifications`
 * (RFC 0021 §4.3 / §4.5.2, `#2917` point 4).
 *
 * Mounted outside `/api` (canonical path `/webhooks/notifications/:provider`) so
 * `@netscript/service` session authentication does not block provider callbacks; ingress security
 * is enforced exclusively through cryptographic signature verification (`WebhookVerifierLike`).
 *
 * @module
 */

import type { PluginRawRoute } from '@netscript/plugin/service';
import type { DeliveryLedgerOutcomeStatus } from '@netscript/plugin-notifications-core/domain/target';
import type { NotificationClockPort } from '@netscript/plugin-notifications-core/ports/providers';
import type { NotificationStores } from '@netscript/plugin-notifications-core/ports/stores';
import { deriveProviderAccountId } from '@netscript/plugin-notifications-core/server';

/** Canonical public webhook route path mounted outside `/api` session auth (`#2917` point 4). */
export const DEFAULT_NOTIFICATIONS_WEBHOOK_PATH: string = '/webhooks/notifications/:provider';

/** Structural secret reference compatible with `@netscript/email` `SecretRef` without coupling. */
export type WebhookSecretRefLike =
  | { readonly kind: 'env'; readonly name: string }
  | { readonly kind: 'file'; readonly path: string }
  | { readonly kind: 'handle'; readonly id: string };

/** Structural secret resolver compatible with `@netscript/email` `SecretResolver`. */
export interface WebhookSecretResolverLike {
  readonly resolve: (ref: WebhookSecretRefLike, signal?: AbortSignal) => Promise<string>;
}

/** Structural normalized delivery webhook event compatible with `@netscript/email` / SMS verifiers. */
export interface WebhookDeliveryEventLike {
  readonly eventId: string;
  readonly provider: string;
  readonly providerMessageId: string;
  readonly recipientDigest?: string;
  readonly recipientAttribution?: 'exact' | 'ambiguous_multi_recipient';
  readonly type:
    | 'queued'
    | 'provider_accepted'
    | 'delivered'
    | 'deferred'
    | 'bounced_soft'
    | 'bounced_hard'
    | 'complained'
    | 'failed'
    | 'undelivered'
    | 'opt_out'
    | 'carrier_stop';
  readonly occurredAt: Temporal.Instant;
  readonly reasonCode?: string;
}

/** Structural webhook verifier compatible with `@netscript/email` & `@netscript/sms` verifiers. */
export interface WebhookVerifierLike {
  readonly provider: string;
  readonly verify: (input: {
    readonly rawBody: string;
    readonly headers: Headers;
    readonly secret: WebhookSecretRefLike;
    readonly digestPepper: WebhookSecretRefLike;
    readonly secrets: WebhookSecretResolverLike;
    readonly now: Temporal.Instant;
    readonly maxSkewSeconds?: number;
    /** Canonical request URL passed to providers requiring URL-bound signatures (e.g. Twilio). */
    readonly requestUrl?: string;
    readonly signal?: AbortSignal;
  }) => Promise<
    | {
      readonly ok: true;
      readonly provider: string;
      readonly events: readonly WebhookDeliveryEventLike[];
    }
    | {
      readonly ok: false;
      readonly reason:
        | 'missing_signature'
        | 'invalid_signature'
        | 'timestamp_out_of_window'
        | 'invalid_payload';
    }
  >;
}

/** Per-provider signing secret and account binding for {@linkcode createNotificationsWebhookRoute}. */
export interface NotificationsWebhookProviderBinding {
  /** Notification channel served by this provider (`'email'` or `'sms'`). */
  readonly channel: 'email' | 'sms';
  /** Cryptographic signature verifier (e.g., `birdEmailWebhookVerifier`, `resendWebhookVerifier`). */
  readonly verifier: WebhookVerifierLike;
  /** Webhook signing secret reference bound to this provider/account route (never in query params). */
  readonly secret: WebhookSecretRefLike;
  /**
   * Explicit `providerAccountId` matching the outbound adapter's account identifier.
   * When omitted, derived deterministically via `deriveProviderAccountId(routeIdentity ?? provider)`.
   */
  readonly providerAccountId?: string;
  /** Outbound transport `routeIdentity` (e.g. `bird:eu1:workspace-1`) used to derive `providerAccountId`. */
  readonly routeIdentity?: string;
  /** Optional per-provider timestamp replay window in seconds (default `300`). */
  readonly maxSkewSeconds?: number;
}

/** Context passed to `onUncorrelatedEvent` when a verified event has no notification correlation. */
export interface UncorrelatedWebhookEventContext {
  readonly channel: 'email' | 'sms';
  readonly provider: string;
  readonly providerAccountId: string;
  readonly event: WebhookDeliveryEventLike;
  readonly receivedAt: Temporal.Instant;
}

/** Options constructing {@linkcode createNotificationsWebhookRoute}. */
export interface CreateNotificationsWebhookRouteOptions {
  /** Shared notifications store bundle (uses `webhookDedupe`, `messageCorrelations`, `suppressions`, `ledger`). */
  readonly stores: NotificationStores;
  /** Secret resolver used to resolve webhook signing secrets and `digestPepper`. */
  readonly secrets: WebhookSecretResolverLike;
  /** Keyed HMAC digest pepper reference matching the processor's `digestPepper`. */
  readonly digestPepper: WebhookSecretRefLike;
  /** Map from URL `:provider` parameter (e.g. `'bird'`, `'resend'`) to its verifier & secret binding. */
  readonly providers: Readonly<Record<string, NotificationsWebhookProviderBinding>>;
  /**
   * Public HTTP route path mounted via `rawRoutes` (default `'/webhooks/notifications/:provider'`).
   * Must sit outside `/api` so `@netscript/service` session auth does not block signed provider callbacks.
   */
  readonly path?: string;
  /** Optional injectable clock port (defaults to `Temporal.Now.instant()`). */
  readonly clock?: NotificationClockPort;
  /** Maximum raw request body bytes read before rejecting with HTTP 413 (default `262_144`). */
  readonly maxBodyBytes?: number;
  /**
   * Optional callback invoked BEFORE ignoring/quarantining an authenticated webhook event whose
   * `(provider, providerAccountId, providerMessageId)` has no notification correlation record
   * (e.g., direct Layer 1 auth/verification sends, `#2917` point 4).
   */
  readonly onUncorrelatedEvent?: (
    ctx: UncorrelatedWebhookEventContext,
  ) => Promise<void> | void;
  /** Optional structured warning logger. */
  readonly logger?: {
    readonly warn: (message: string, meta?: Readonly<Record<string, unknown>>) => void;
  };
}

function mapWebhookEventToLedgerStatus(
  type: WebhookDeliveryEventLike['type'],
): DeliveryLedgerOutcomeStatus {
  switch (type) {
    case 'queued':
    case 'provider_accepted':
      return 'accepted';
    case 'delivered':
      return 'delivered';
    case 'deferred':
      return 'deferred';
    case 'bounced_soft':
      return 'bounced_soft';
    case 'bounced_hard':
      return 'bounced_hard';
    case 'complained':
      return 'complained';
    case 'opt_out':
    case 'carrier_stop':
      return 'suppressed';
    case 'failed':
    case 'undelivered':
      return 'undelivered';
  }
}

async function readBoundedRawBody(
  request: Request,
  maxBytes: number,
): Promise<{ readonly ok: true; readonly body: string } | { readonly ok: false }> {
  const contentLength = request.headers.get('content-length');
  if (contentLength !== null) {
    const parsed = Number.parseInt(contentLength, 10);
    if (Number.isFinite(parsed) && parsed > maxBytes) {
      return { ok: false };
    }
  }
  const buf = await request.arrayBuffer();
  if (buf.byteLength > maxBytes) {
    return { ok: false };
  }
  return { ok: true, body: new TextDecoder().decode(buf) };
}

/**
 * Create a public signature-verified `PluginRawRoute` for delivery-status webhooks (`#2917` point 4).
 *
 * Pass the returned route in `rawRoutes` on `createNotificationsServiceApp` /
 * `startNotificationsService` / `NotificationsHostHooks`. Because the default path
 * `/webhooks/notifications/:provider` sits outside `/api`, `@netscript/service` session
 * authentication does not intercept provider callbacks; every request MUST pass cryptographic
 * signature verification before any state is read or mutated.
 */
export function createNotificationsWebhookRoute(
  options: CreateNotificationsWebhookRouteOptions,
): PluginRawRoute {
  const path = options.path ?? DEFAULT_NOTIFICATIONS_WEBHOOK_PATH;
  if (!path.startsWith('/')) {
    throw new Error(`Notifications webhook route path must start with "/", got "${path}".`);
  }
  const maxBodyBytes = Math.max(1_024, options.maxBodyBytes ?? 262_144);
  const clock: NotificationClockPort = options.clock ?? {
    now: () => Temporal.Now.instant(),
    monotonicMs: () => performance.now(),
  };

  return {
    method: 'post',
    path,
    handler: async (c) => {
      const providerKeys = Object.keys(options.providers);
      const paramProvider = c.req.param('provider')?.trim();
      const resolvedProviderKey = paramProvider && paramProvider.length > 0
        ? paramProvider
        : providerKeys.length === 1
        ? providerKeys[0]
        : undefined;
      const binding = resolvedProviderKey ? options.providers[resolvedProviderKey] : undefined;
      if (!binding) {
        return c.json({ ok: false, error: 'unknown_provider' }, 404);
      }

      const raw = await readBoundedRawBody(c.req.raw, maxBodyBytes);
      if (!raw.ok) {
        return c.json({ ok: false, error: 'payload_too_large' }, 413);
      }

      const now = clock.now();
      const signal = c.req.raw.signal;
      const verified = await binding.verifier.verify({
        rawBody: raw.body,
        headers: c.req.raw.headers,
        secret: binding.secret,
        digestPepper: options.digestPepper,
        secrets: options.secrets,
        now,
        requestUrl: c.req.url,
        ...(binding.maxSkewSeconds !== undefined ? { maxSkewSeconds: binding.maxSkewSeconds } : {}),
        signal,
      });

      if (!verified.ok) {
        const status = verified.reason === 'invalid_payload' ? 400 : 401;
        return c.json({ ok: false, error: verified.reason }, status);
      }

      const providerAccountId = binding.providerAccountId?.trim() ||
        deriveProviderAccountId(binding.routeIdentity ?? verified.provider);

      let processed = 0;
      let deduplicated = 0;
      let uncorrelated = 0;

      for (const event of verified.events) {
        // 1. Idempotent event deduplication per (provider, providerAccountId, eventId)
        if (options.stores.webhookDedupe) {
          const claimed = await options.stores.webhookDedupe.claimEvent(
            {
              provider: verified.provider,
              providerAccountId,
              eventId: event.eventId,
              now,
            },
            signal,
          );
          if (!claimed) {
            deduplicated += 1;
            continue;
          }
        }

        // 2. Tenant-bound correlation lookup
        const correlation = options.stores.messageCorrelations
          ? await options.stores.messageCorrelations.findByProviderMessageId(
            {
              provider: verified.provider,
              providerAccountId,
              providerMessageId: event.providerMessageId,
            },
            signal,
          )
          : undefined;

        if (!correlation) {
          uncorrelated += 1;
          if (options.onUncorrelatedEvent) {
            await options.onUncorrelatedEvent({
              channel: binding.channel,
              provider: verified.provider,
              providerAccountId,
              event,
              receivedAt: now,
            });
          } else {
            options.logger?.warn('notifications.webhook.uncorrelated_event', {
              channel: binding.channel,
              provider: verified.provider,
              providerAccountId,
              eventId: event.eventId,
              eventType: event.type,
            });
          }
          continue;
        }

        // 3. Hierarchical suppression updates (exact attribution ONLY; never suppress on ambiguous multi-recipient)
        const exactAttribution = event.recipientAttribution !== 'ambiguous_multi_recipient';
        const suppressionDigest = event.recipientDigest ?? correlation.recipientDigest;
        if (options.stores.suppressions && exactAttribution && suppressionDigest) {
          if (event.type === 'bounced_hard') {
            // Hard bounce suppresses across all_channels, channel, and category scopes
            const scopes = [
              { level: 'all_channels' as const },
              { level: 'channel' as const, channel: correlation.channel },
              {
                level: 'category' as const,
                channel: correlation.channel,
                category: correlation.category,
              },
            ] as const;
            for (const scope of scopes) {
              await options.stores.suppressions.recordSuppression(
                {
                  tenantKey: correlation.tenantKey,
                  channel: correlation.channel,
                  recipientDigest: suppressionDigest,
                  reason: 'hard_bounce',
                  scope,
                  sourceProvider: verified.provider,
                  sourceEventId: event.eventId,
                  createdAt: now,
                },
                signal,
              );
            }
          } else if (event.type === 'complained') {
            const scopes = [
              { level: 'channel' as const, channel: correlation.channel },
              {
                level: 'category' as const,
                channel: correlation.channel,
                category: correlation.category,
              },
            ] as const;
            for (const scope of scopes) {
              await options.stores.suppressions.recordSuppression(
                {
                  tenantKey: correlation.tenantKey,
                  channel: correlation.channel,
                  recipientDigest: suppressionDigest,
                  reason: 'complaint',
                  scope,
                  sourceProvider: verified.provider,
                  sourceEventId: event.eventId,
                  createdAt: now,
                },
                signal,
              );
            }
          } else if (event.type === 'carrier_stop' || event.type === 'opt_out') {
            await options.stores.suppressions.recordSuppression(
              {
                tenantKey: correlation.tenantKey,
                channel: correlation.channel,
                recipientDigest: suppressionDigest,
                reason: 'carrier_stop',
                scope: { level: 'channel', channel: correlation.channel },
                sourceProvider: verified.provider,
                sourceEventId: event.eventId,
                createdAt: now,
              },
              signal,
            );
          }
        }

        // 4. Append redacted immutable receipt entry to the delivery ledger
        await options.stores.ledger.appendAttempt(
          {
            id: `rcpt_${crypto.randomUUID().replaceAll('-', '')}`,
            deliveryId: correlation.deliveryId,
            notificationId: correlation.notificationId,
            tenantKey: correlation.tenantKey,
            recipientDigest: correlation.recipientDigest,
            channel: correlation.channel,
            provider: verified.provider,
            providerMessageId: event.providerMessageId,
            entryKind: 'receipt',
            outcomeStatus: mapWebhookEventToLedgerStatus(event.type),
            ...(event.reasonCode ? { reasonCode: event.reasonCode } : {}),
            ttlSeconds: 0,
            attemptNumber: 0,
            recordedAt: event.occurredAt,
          },
          signal,
        );
        processed += 1;
      }

      return c.json({
        ok: true,
        provider: verified.provider,
        processed,
        deduplicated,
        uncorrelated,
      }, 200);
    },
  };
}
