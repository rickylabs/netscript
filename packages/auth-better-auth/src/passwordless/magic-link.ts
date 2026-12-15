/**
 * Hardened NetScript wrapper around `better-auth`'s `magicLink` plugin (RFC 0022 §4.2–§4.3).
 *
 * - Enforces `storeToken: 'hashed'` (or custom hasher; plaintext unrepresentable).
 * - Rewrites emailed URLs onto a scanner-safe fragment-carried confirmation interstitial when
 *   `confirmInterstitial` is configured (`#token=...` never in GET query string).
 * - Uses per-issuance cryptographic `issuanceNonce` idempotency keys, captured `expiresAt`,
 *   pre-handoff expiry check + timeout clamping, `sensitivity: 'auth_secret'`, detached dispatch,
 *   and zero-leak error isolation.
 *
 * @module
 */

import type { BetterAuthPlugin } from 'better-auth';
import { magicLink } from 'better-auth/plugins';
import type { NetscriptMagicLinkPluginOptions } from './types.ts';
import {
  assertValidInterstitialConfig,
  buildAuthDeliveryContext,
  buildMagicLinkInterstitialUrl,
  createBoundedSendSignal,
  defaultAuthClock,
  emitRedactedAuditEvent,
  hmacSha256Hex,
  mapToAuthAuditReason,
  normalizeEmailForDigest,
  resolvePepperSafely,
  sanitizeProviderSlug,
} from './utils.ts';

/** Create a hardened NetScript magic-link {@linkcode BetterAuthPlugin} over Layer 1 `EmailTransportLike`. */
export function createNetscriptMagicLinkPlugin(
  options: NetscriptMagicLinkPluginOptions,
): BetterAuthPlugin {
  const expiresInSeconds = options.expiresInSeconds ?? 300;
  if (!Number.isSafeInteger(expiresInSeconds) || expiresInSeconds < 60 || expiresInSeconds > 1800) {
    throw new RangeError(
      `Magic-link expiresInSeconds must be an integer between 60 and 1800, got ${expiresInSeconds}.`,
    );
  }
  const sendTimeoutMs = Math.max(500, options.sendTimeoutMs ?? 8_000);
  const dispatchMode = options.dispatchMode ?? (options.disableSignUp ? 'detached' : 'awaited');
  if (dispatchMode === 'detached' && !options.backgroundTaskHandler) {
    throw new RangeError(
      'createNetscriptMagicLinkPlugin requires backgroundTaskHandler when dispatchMode is "detached".',
    );
  }
  const interstitial = options.confirmInterstitial
    ? assertValidInterstitialConfig(options.confirmInterstitial)
    : undefined;
  const clock = options.clock ?? defaultAuthClock();

  const storeToken = options.storeToken ?? 'hashed';

  return magicLink({
    expiresIn: expiresInSeconds,
    disableSignUp: options.disableSignUp ?? false,
    storeToken,
    ...(options.rateLimit ? { rateLimit: options.rateLimit } : {}),
    sendMagicLink: async (data, ctx) => {
      const headers = ctx?.headers;
      const issuedAt = clock.now();
      const expiresAt = issuedAt.add({ seconds: expiresInSeconds });
      const issuanceNonce = crypto.randomUUID();
      const deliveryCtx = buildAuthDeliveryContext(headers, options.resolveLocale);
      const rawEmail = data.email;
      const actionUrl = interstitial
        ? buildMagicLinkInterstitialUrl(data.url, interstitial)
        : data.url;

      const deliver = async (): Promise<void> => {
        let recipientDigest = 'unavailable';
        let providerSlug = 'unknown';
        try {
          const pepper = await resolvePepperSafely(options.digestPepper, options.secrets);
          if (!pepper) {
            await emitRedactedAuditEvent(options.onDeliveryOutcome, {
              flow: 'magic_link',
              channel: 'email',
              provider: 'unknown',
              recipientDigest,
              outcomeStatus: 'invalid_config',
              reasonCode: 'invalid_config',
              recordedAt: clock.now(),
            });
            return;
          }
          const normalizedEmail = normalizeEmailForDigest(rawEmail);
          recipientDigest = await hmacSha256Hex(pepper, normalizedEmail);

          const transport = typeof options.transport === 'function'
            ? await options.transport(deliveryCtx)
            : options.transport;
          providerSlug = sanitizeProviderSlug(transport.provider);

          const remainingMs = expiresAt.epochMilliseconds - clock.now().epochMilliseconds;
          if (remainingMs <= 0) {
            await emitRedactedAuditEvent(options.onDeliveryOutcome, {
              flow: 'magic_link',
              channel: 'email',
              provider: providerSlug,
              recipientDigest,
              outcomeStatus: 'failed',
              reasonCode: 'expired_before_handoff',
              recordedAt: clock.now(),
            });
            return;
          }

          const from = typeof options.from === 'function'
            ? options.from(deliveryCtx)
            : options.from;
          const rendered = options.renderMessage({
            actionUrl,
            expiresInSeconds,
            locale: deliveryCtx.locale,
          });
          const idempotencyKey = await hmacSha256Hex(
            pepper,
            `magic_link:${deliveryCtx.tenantKey ?? 'default'}:${recipientDigest}:${issuanceNonce}`,
          );

          const bounded = createBoundedSendSignal(sendTimeoutMs, remainingMs);
          try {
            const outcome = await transport.send(
              {
                idempotencyKey,
                ...(deliveryCtx.tenantKey ? { tenantKey: deliveryCtx.tenantKey } : {}),
                from,
                to: [{ email: normalizedEmail }],
                subject: rendered.subject,
                text: rendered.text,
                ...(rendered.html !== undefined ? { html: rendered.html } : {}),
                locale: deliveryCtx.locale,
                sensitivity: 'auth_secret',
                expiresAt,
              },
              { signal: bounded.signal },
            );
            const reasonCode = mapToAuthAuditReason(outcome);
            await emitRedactedAuditEvent(options.onDeliveryOutcome, {
              flow: 'magic_link',
              channel: 'email',
              provider: sanitizeProviderSlug(outcome.provider),
              recipientDigest,
              outcomeStatus: outcome.status,
              ...(reasonCode ? { reasonCode } : {}),
              recordedAt: clock.now(),
            });
          } finally {
            bounded.cleanup();
          }
        } catch {
          await emitRedactedAuditEvent(options.onDeliveryOutcome, {
            flow: 'magic_link',
            channel: 'email',
            provider: providerSlug,
            recipientDigest,
            outcomeStatus: 'failed',
            reasonCode: 'internal_callback_error',
            recordedAt: clock.now(),
          });
        }
      };

      if (dispatchMode === 'detached') {
        options.backgroundTaskHandler!(deliver());
        return;
      }
      await deliver();
    },
  });
}
