/**
 * Public cryptographic primitives for `@netscript/push-webpush` (RFC 8291 `aes128gcm` &
 * RFC 8292 ES256 VAPID).
 *
 * @module
 */

export { concatBytes, decodeBase64Url, encodeBase64Url } from './base64url.ts';
export {
  AES128GCM_HEADER_BYTES,
  decryptWebPushPayload,
  DEFAULT_WEB_PUSH_RECORD_SIZE,
  type EncryptedWebPushPayload,
  encryptWebPushPayload,
  type EncryptWebPushPayloadInput,
  MAX_WEB_PUSH_WIRE_BYTES,
  type Rfc8291DeterministicOverrides,
  validateWebPushSubscriptionKeys,
} from './rfc8291.ts';
export {
  createVapidHeaderCache,
  DEFAULT_VAPID_LIFETIME_SECONDS,
  generateVapidKeyPair,
  type ImportedVapidCredentials,
  importVapidCredentials,
  MAX_VAPID_LIFETIME_SECONDS,
  signVapidAuthorizationHeader,
  validateVapidSubject,
  type VapidHeaderCache,
  type VapidKeyPairMaterial,
  verifyVapidAuthorizationHeader,
} from './vapid.ts';
