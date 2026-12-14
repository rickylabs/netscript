/**
 * `@netscript/push-fcm` — Firebase Cloud Messaging (FCM) HTTP v1 push provider adapter for
 * NetScript using pure Deno WebCrypto RS256 OAuth2 JWT exchange with zero npm runtime dependencies.
 *
 * @module
 */

export type {
  NotificationClockPort,
  RegisteredPushProvider,
} from '@netscript/plugin-notifications-core/ports/providers';
export { createFcmProvider, type CreateFcmProviderOptions } from './src/adapters/fcm.ts';
export {
  createFcmAccessTokenProvider,
  decodePkcs8Pem,
  type FcmAccessTokenProvider,
  importServiceAccountPrivateKey,
  signServiceAccountJwt,
} from './src/auth/oauth2.ts';
export {
  DEFAULT_FCM_API_BASE_URL,
  DEFAULT_FCM_TIMEOUT_MS,
  DEFAULT_FCM_TOKEN_URL,
  FCM_OAUTH_SCOPE,
  type FcmServiceAccountCredentials,
  type FcmTargetAddress,
  FcmTargetAddressSchema,
  isReservedFcmDataKey,
  MAX_FCM_PAYLOAD_BYTES,
  MAX_FCM_RESPONSE_BYTES,
  MIN_FCM_QUOTA_BACKOFF_SECONDS,
} from './src/domain/mod.ts';
