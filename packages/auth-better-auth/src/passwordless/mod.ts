/**
 * `@netscript/auth-better-auth/passwordless` — Hardened Better Auth passwordless sign-in wrappers
 * for Magic Link, Email OTP, and SMS OTP over Layer 1 `@netscript/email` and `@netscript/sms`
 * transports (RFC 0022). Zero dependency on `@netscript/plugin-notifications-core`.
 *
 * @module
 */

export { createNetscriptEmailOtpPlugin } from './email-otp.ts';
export { createNetscriptMagicLinkPlugin } from './magic-link.ts';
export { createNetscriptPhoneOtpPlugin } from './phone-otp.ts';
export {
  buildMagicLinkInterstitialUrl,
  formatWebOtpCode,
  isPhoneAllowedByCountryPolicy,
  isValidE164,
} from './utils.ts';
export type {
  AuthAuditReasonCode,
  AuthDeliveryContext,
  BackgroundTaskHandler,
  EmailAddressLike,
  EmailTransportLike,
  MagicLinkInterstitialConfig,
  NetscriptEmailOtpPluginOptions,
  NetscriptMagicLinkPluginOptions,
  NetscriptPhoneOtpPluginOptions,
  PhoneCountryPolicy,
  RedactedAuthDeliveryAuditEvent,
  SecretRefLike,
  SecretResolverLike,
  SmsNumberLookupLike,
  SmsTransportLike,
  StructuralAuthTransportOutcome,
  TransportClockLike,
} from './types.ts';
