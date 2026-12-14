/**
 * `@netscript/push-webpush` — Sovereign W3C Web Push (RFC 8030 / RFC 8291 / RFC 8292 / Declarative
 * Web Push) adapter for NetScript built on pure Deno WebCrypto with zero npm runtime dependencies.
 *
 * @module
 */

export type {
  NotificationClockPort,
  RegisteredPushProvider,
} from '@netscript/plugin-notifications-core/ports/providers';
export {
  createWebPushProvider,
  type CreateWebPushProviderOptions,
  type IpPinnedRelayTransport,
  normalizeWebPushTopic,
} from './src/adapters/webpush.ts';
export {
  AES128GCM_HEADER_BYTES,
  decryptWebPushPayload,
  type EncryptedWebPushPayload,
  encryptWebPushPayload,
  type EncryptWebPushPayloadInput,
  generateVapidKeyPair,
  type ImportedVapidCredentials,
  importVapidCredentials,
  MAX_WEB_PUSH_WIRE_BYTES,
  type Rfc8291DeterministicOverrides,
  signVapidAuthorizationHeader,
  validateWebPushSubscriptionKeys,
  type VapidKeyPairMaterial,
  verifyVapidAuthorizationHeader,
} from './src/crypto/mod.ts';
export {
  DEFAULT_WEBPUSH_RELAY_ALLOWLIST,
  DEFAULT_WEBPUSH_TIMEOUT_MS,
  MAX_WEBPUSH_RESPONSE_BYTES,
  type WebPushAddress,
  WebPushAddressSchema,
  type WebPushSubscriptionKeys,
} from './src/domain/mod.ts';
