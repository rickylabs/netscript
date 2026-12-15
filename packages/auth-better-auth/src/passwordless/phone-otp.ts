/**
 * Hardened NetScript Phase 2A wrapper around `better-auth`'s `phoneNumber` plugin
 * (RFC 0022 §4.2–§4.3).
 *
 * - Requires explicit `acknowledgeUpstreamPlaintextPhoneOtp: true` acknowledging that
 *   `better-auth@1.7.28`/`1.7.29` writes `${code}:0` in plaintext to `authVerification` before
 *   invoking send callbacks.
 * - Executes strict E.164 + longest-prefix country/NANP allow/deny synchronously in
 *   `phoneNumberValidator`, and executes `checkSendQuota` (HTTP 429) + optional `numberLookup`
 *   (HTTP 400) synchronously in `hooks.before` BEFORE OTP issuance.
 * - Formats origin-bound WebOTP `@<originHost> #<code>`, enforces `maxSegments: 1` &
 *   `allowUcs2: false` by default, binds per-issuance `issuanceNonce` + captured `expiresAt`,
 *   sets `sensitivity: 'auth_secret'`, detaches onto `backgroundTaskHandler`, and isolates errors.
 *
 * @module
 */

import type { BetterAuthPlugin } from 'better-auth';
import { APIError, createAuthMiddleware } from 'better-auth/api';
import { phoneNumber } from 'better-auth/plugins';
import type { NetscriptPhoneOtpPluginOptions } from './types.ts';
import {
  assertValidOriginHost,
  buildAuthDeliveryContext,
  createBoundedSendSignal,
  defaultAuthClock,
  emitRedactedAuditEvent,
  formatWebOtpCode,
  hmacSha256Hex,
  isPhoneAllowedByCountryPolicy,
  isValidE164,
  mapToAuthAuditReason,
  resolvePepperSafely,
  sanitizeProviderSlug,
  validatePhoneCountryPolicy,
} from './utils.ts';

/** Create a hardened NetScript Phase 2A phone-OTP {@linkcode BetterAuthPlugin} over Layer 1 `SmsTransportLike`. */
export function createNetscriptPhoneOtpPlugin(
  options: NetscriptPhoneOtpPluginOptions,
): BetterAuthPlugin {
  if (options.acknowledgeUpstreamPlaintextPhoneOtp !== true) {
    throw new RangeError(
      'createNetscriptPhoneOtpPlugin requires acknowledgeUpstreamPlaintextPhoneOtp: true because better-auth writes `${code}:0` in plaintext before calling sendOTP.',
    );
  }
  const originHost = assertValidOriginHost(options.originHost);
  validatePhoneCountryPolicy(options);

  const otpLength = options.otpLength ?? 6;
  if (otpLength !== 4 && otpLength !== 6) {
    throw new RangeError(`Phone OTP otpLength must be 4 or 6, got ${otpLength}.`);
  }
  const expiresInSeconds = options.expiresInSeconds ?? 300;
  if (!Number.isSafeInteger(expiresInSeconds) || expiresInSeconds < 60 || expiresInSeconds > 600) {
    throw new RangeError(
      `Phone OTP expiresInSeconds must be an integer between 60 and 600, got ${expiresInSeconds}.`,
    );
  }
  if (!options.backgroundTaskHandler && !options.allowAwaitedDispatch) {
    throw new RangeError(
      'createNetscriptPhoneOtpPlugin requires backgroundTaskHandler (or explicit allowAwaitedDispatch: true).',
    );
  }
  const sendTimeoutMs = Math.max(500, options.sendTimeoutMs ?? 8_000);
  const enforceSingleSegmentGsm7 = options.enforceSingleSegmentGsm7 ?? true;
  const clock = options.clock ?? defaultAuthClock();

  const dispatchSmsOtp = async (
    purpose: 'sign_in' | 'password_reset',
    rawPhone: string,
    code: string,
    headers: Headers | undefined,
  ): Promise<void> => {
    const flow = purpose === 'sign_in' ? 'phone_otp' : 'phone_password_reset_otp';
    const issuedAt = clock.now();
    const expiresAt = issuedAt.add({ seconds: expiresInSeconds });
    const issuanceNonce = crypto.randomUUID();
    const deliveryCtx = buildAuthDeliveryContext(headers, options.resolveLocale);
    const normalizedPhone = rawPhone.trim();

    const deliver = async (): Promise<void> => {
      let recipientDigest = 'unavailable';
      let providerSlug = 'unknown';
      try {
        const pepper = await resolvePepperSafely(options.digestPepper, options.secrets);
        if (!pepper) {
          await emitRedactedAuditEvent(options.onDeliveryOutcome, {
            flow,
            channel: 'sms',
            provider: 'unknown',
            recipientDigest,
            outcomeStatus: 'invalid_config',
            reasonCode: 'invalid_config',
            recordedAt: clock.now(),
          });
          return;
        }
        recipientDigest = await hmacSha256Hex(pepper, normalizedPhone);

        const transport = typeof options.transport === 'function'
          ? await options.transport(deliveryCtx)
          : options.transport;
        providerSlug = sanitizeProviderSlug(transport.provider);

        const remainingMs = expiresAt.epochMilliseconds - clock.now().epochMilliseconds;
        if (remainingMs <= 0) {
          await emitRedactedAuditEvent(options.onDeliveryOutcome, {
            flow,
            channel: 'sms',
            provider: providerSlug,
            recipientDigest,
            outcomeStatus: 'failed',
            reasonCode: 'expired_before_handoff',
            recordedAt: clock.now(),
          });
          return;
        }

        const from = typeof options.from === 'function' ? options.from(deliveryCtx) : options.from;
        const prefix = options.renderPrefix
          ? options.renderPrefix({
            code,
            purpose,
            expiresInSeconds,
            locale: deliveryCtx.locale,
          })
          : `Your verification code is ${code}.`;
        const text = formatWebOtpCode({ prefix, originHost, code });
        const idempotencyKey = await hmacSha256Hex(
          pepper,
          `${flow}:${deliveryCtx.tenantKey ?? 'default'}:${recipientDigest}:${issuanceNonce}`,
        );

        const bounded = createBoundedSendSignal(sendTimeoutMs, remainingMs);
        try {
          const outcome = await transport.send(
            {
              idempotencyKey,
              ...(deliveryCtx.tenantKey ? { tenantKey: deliveryCtx.tenantKey } : {}),
              from,
              to: normalizedPhone,
              text,
              category: 'otp',
              ...(enforceSingleSegmentGsm7 ? { maxSegments: 1, allowUcs2: false } : {}),
              sensitivity: 'auth_secret',
              expiresAt,
            },
            { signal: bounded.signal },
          );
          const reasonCode = mapToAuthAuditReason(outcome);
          await emitRedactedAuditEvent(options.onDeliveryOutcome, {
            flow,
            channel: 'sms',
            provider: sanitizeProviderSlug(outcome.provider),
            recipientDigest,
            outcomeStatus: outcome.status,
            ...(reasonCode ? { reasonCode } : {}),
            ...(outcome.status === 'provider_accepted' && outcome.segmentCount !== undefined
              ? { segmentCount: outcome.segmentCount }
              : {}),
            recordedAt: clock.now(),
          });
        } finally {
          bounded.cleanup();
        }
      } catch {
        await emitRedactedAuditEvent(options.onDeliveryOutcome, {
          flow,
          channel: 'sms',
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
  };

  const basePlugin = phoneNumber({
    otpLength,
    expiresIn: expiresInSeconds,
    requireVerification: options.requireVerification ?? true,
    ...(options.signUpOnVerification ? { signUpOnVerification: options.signUpOnVerification } : {}),
    phoneNumberValidator: (phone) => isPhoneAllowedByCountryPolicy(phone, options),
    sendOTP: async (data, ctx) => {
      await dispatchSmsOtp('sign_in', data.phoneNumber, data.code, ctx?.headers);
    },
    sendPasswordResetOTP: async (data, ctx) => {
      await dispatchSmsOtp('password_reset', data.phoneNumber, data.code, ctx?.headers);
    },
  });

  // Synchronous pre-issuance admission guard in Better Auth `hooks.before` (RFC 0022 §4.3)
  const preIssuanceGuard = createAuthMiddleware(async (ctx) => {
    const path = ctx.path;
    const purpose: 'sign_in' | 'password_reset' | undefined = path === '/phone-number/send-otp'
      ? 'sign_in'
      : path === '/phone-number/request-password-reset'
      ? 'password_reset'
      : undefined;
    if (!purpose) return;

    const flow = purpose === 'sign_in' ? 'phone_otp' : 'phone_password_reset_otp';
    const rawBody: unknown = ctx.body;
    const rawPhoneValue = typeof rawBody === 'object' && rawBody !== null
      ? Reflect.get(rawBody, 'phoneNumber')
      : undefined;
    const rawPhone = typeof rawPhoneValue === 'string' ? rawPhoneValue.trim() : '';
    if (!isValidE164(rawPhone) || !isPhoneAllowedByCountryPolicy(rawPhone, options)) {
      throw new APIError('BAD_REQUEST', {
        code: 'UNSUPPORTED_PHONE_COUNTRY',
        message: 'Phone number is invalid or outside allowed dialing regions.',
      });
    }

    const pepper = await resolvePepperSafely(options.digestPepper, options.secrets);
    if (!pepper) {
      throw new APIError('INTERNAL_SERVER_ERROR', {
        code: 'AUTH_DELIVERY_CONFIG_ERROR',
        message: 'SMS verification is temporarily unavailable.',
      });
    }
    const phoneDigest = await hmacSha256Hex(pepper, rawPhone);
    const now = clock.now();

    let quotaResult:
      | { readonly allowed: true }
      | { readonly allowed: false; readonly retryAfterSeconds?: number };
    try {
      quotaResult = await options.checkSendQuota({
        phoneDigest,
        purpose,
        requestHeaders: ctx.headers,
        now,
      });
    } catch {
      throw new APIError('TOO_MANY_REQUESTS', {
        code: 'SMS_QUOTA_UNAVAILABLE',
        message: 'Too many verification requests. Please try again later.',
      });
    }
    if (!quotaResult.allowed) {
      await emitRedactedAuditEvent(options.onDeliveryOutcome, {
        flow,
        channel: 'sms',
        provider: 'guard',
        recipientDigest: phoneDigest,
        outcomeStatus: 'blocked_by_guard',
        reasonCode: 'quota_guard_blocked',
        recordedAt: clock.now(),
      });
      throw new APIError('TOO_MANY_REQUESTS', {
        code: 'SMS_QUOTA_EXCEEDED',
        message: 'Too many verification requests. Please try again later.',
      });
    }

    if (options.numberLookup) {
      let lookupRes:
        | {
          readonly valid: true;
          readonly lineType?: 'mobile' | 'landline' | 'voip' | 'unknown';
          readonly countryCode?: string;
        }
        | { readonly valid: false; readonly reason: string };
      try {
        lookupRes = await options.numberLookup.lookup(rawPhone);
      } catch {
        lookupRes = { valid: false, reason: 'lookup_failed' };
      }
      if (!lookupRes.valid || lookupRes.lineType === 'voip' || lookupRes.lineType === 'landline') {
        await emitRedactedAuditEvent(options.onDeliveryOutcome, {
          flow,
          channel: 'sms',
          provider: 'guard',
          recipientDigest: phoneDigest,
          outcomeStatus: 'blocked_by_guard',
          reasonCode: 'number_lookup_blocked',
          recordedAt: clock.now(),
        });
        throw new APIError('BAD_REQUEST', {
          code: 'UNSUPPORTED_PHONE_NUMBER',
          message: 'Phone number cannot receive SMS verification codes.',
        });
      }
    }
  });

  const existingBefore = basePlugin.hooks?.before ?? [];
  return {
    ...basePlugin,
    hooks: {
      ...basePlugin.hooks,
      before: [
        {
          matcher: (ctx) =>
            ctx.path === '/phone-number/send-otp' ||
            ctx.path === '/phone-number/request-password-reset',
          handler: preIssuanceGuard,
        },
        ...existingBefore,
      ],
    },
  };
}
