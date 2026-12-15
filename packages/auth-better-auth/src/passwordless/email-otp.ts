/**
 * Hardened NetScript wrapper around `better-auth`'s `emailOTP` plugin (RFC 0022 §4.2–§4.3).
 *
 * - Defaults `storeOTP` to keyed `HMAC-SHA-256(otpHashPepper, 'email_otp:' + otp)`, closing
 *   upstream `better-auth`'s plain and weak unsalted SHA-256 storage for 4–6 digit OTPs.
 * - Requires `backgroundTaskHandler` unless `allowAwaitedDispatch: true` is passed.
 * - Uses per-issuance `issuanceNonce` idempotency keys (preventing 6-digit OTP collisions within
 *   24h provider deduplication windows), captured `expiresAt`, pre-handoff expiry check + timeout
 *   clamping, `sensitivity: 'auth_secret'`, and zero-leak error isolation.
 *
 * @module
 */

import type { BetterAuthPlugin } from 'better-auth';
import { emailOTP } from 'better-auth/plugins';
import type { NetscriptEmailOtpPluginOptions } from './types.ts';
import {
  buildAuthDeliveryContext,
  createBoundedSendSignal,
  defaultAuthClock,
  emitRedactedAuditEvent,
  hmacSha256Hex,
  mapToAuthAuditReason,
  normalizeEmailForDigest,
  resolvePepperSafely,
  sanitizeProviderSlug,
} from './utils.ts';

/** Create a hardened NetScript email-OTP {@linkcode BetterAuthPlugin} over Layer 1 `EmailTransportLike`. */
export function createNetscriptEmailOtpPlugin(
  options: NetscriptEmailOtpPluginOptions,
): BetterAuthPlugin {
  const otpLength = options.otpLength ?? 6;
  if (otpLength !== 4 && otpLength !== 6 && otpLength !== 8) {
    throw new RangeError(`Email OTP otpLength must be 4, 6, or 8, got ${otpLength}.`);
  }
  const expiresInSeconds = options.expiresInSeconds ?? 300;
  if (!Number.isSafeInteger(expiresInSeconds) || expiresInSeconds < 60 || expiresInSeconds > 900) {
    throw new RangeError(
      `Email OTP expiresInSeconds must be an integer between 60 and 900, got ${expiresInSeconds}.`,
    );
  }
  const allowedAttempts = options.allowedAttempts ?? 3;
  if (!Number.isSafeInteger(allowedAttempts) || allowedAttempts < 1 || allowedAttempts > 5) {
    throw new RangeError(
      `Email OTP allowedAttempts must be an integer between 1 and 5, got ${allowedAttempts}.`,
    );
  }
  if (!options.backgroundTaskHandler && !options.allowAwaitedDispatch) {
    throw new RangeError(
      'createNetscriptEmailOtpPlugin requires backgroundTaskHandler (or explicit allowAwaitedDispatch: true).',
    );
  }
  const sendTimeoutMs = Math.max(500, options.sendTimeoutMs ?? 8_000);
  const clock = options.clock ?? defaultAuthClock();

  const storeOTP = options.storeOTP ?? {
    hash: async (otp: string): Promise<string> => {
      const pepper = await options.secrets.resolve(options.otpHashPepper);
      return await hmacSha256Hex(pepper, `email_otp:${otp}`);
    },
  };

  return emailOTP({
    otpLength,
    expiresIn: expiresInSeconds,
    allowedAttempts,
    storeOTP,
    disableSignUp: options.disableSignUp ?? false,
    sendVerificationOnSignUp: options.sendVerificationOnSignUp ?? false,
    overrideDefaultEmailVerification: options.overrideDefaultEmailVerification ?? false,
    ...(options.rateLimit ? { rateLimit: options.rateLimit } : {}),
    sendVerificationOTP: async (data, ctx) => {
      const headers = ctx?.headers;
      const issuedAt = clock.now();
      const expiresAt = issuedAt.add({ seconds: expiresInSeconds });
      const issuanceNonce = crypto.randomUUID();
      const deliveryCtx = buildAuthDeliveryContext(headers, options.resolveLocale);
      const rawEmail = data.email;
      const otp = data.otp;
      const otpType = data.type;

      const deliver = async (): Promise<void> => {
        let recipientDigest = 'unavailable';
        let providerSlug = 'unknown';
        try {
          const pepper = await resolvePepperSafely(options.digestPepper, options.secrets);
          if (!pepper) {
            await emitRedactedAuditEvent(options.onDeliveryOutcome, {
              flow: 'email_otp',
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
              flow: 'email_otp',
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
            otp,
            type: otpType,
            expiresInSeconds,
            locale: deliveryCtx.locale,
          });
          const idempotencyKey = await hmacSha256Hex(
            pepper,
            `email_otp:${deliveryCtx.tenantKey ?? 'default'}:${recipientDigest}:${issuanceNonce}`,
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
              flow: 'email_otp',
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
            flow: 'email_otp',
            channel: 'email',
            provider: providerSlug,
            recipientDigest,
            outcomeStatus: 'failed',
            reasonCode: 'internal_callback_error',
            recordedAt: clock.now(),
          });
        }
      };

      if (options.backgroundTaskHandler && !options.allowAwaitedDispatch) {
        options.backgroundTaskHandler(deliver());
        return;
      }
      await deliver();
    },
  });
}
