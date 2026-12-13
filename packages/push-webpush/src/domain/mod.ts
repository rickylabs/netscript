/**
 * Domain types, zero-dependency Standard Schema validator, and default W3C Web Push relay
 * allowlist for `@netscript/push-webpush`.
 *
 * @module
 */

import type { StandardSchemaV1 } from '@standard-schema/spec';

/** Default W3C Web Push relay host allowlist (Chrome/FCM, Firefox, Safari/APNs Web Push, Edge/WNS). */
export const DEFAULT_WEBPUSH_RELAY_ALLOWLIST: readonly string[] = [
  'fcm.googleapis.com',
  'updates.push.services.mozilla.com',
  'web.push.apple.com',
  '*.push.apple.com',
  '*.notify.windows.com',
];

/** Maximum response body bytes read from a push relay (`64 KiB`). */
export const MAX_WEBPUSH_RESPONSE_BYTES: number = 65_536;

/** Default HTTP request timeout in milliseconds (`10_000`). */
export const DEFAULT_WEBPUSH_TIMEOUT_MS: number = 10_000;

/** Subscription keys extracted from `PushSubscription.toJSON().keys`. */
export interface WebPushSubscriptionKeys {
  /** Base64url-encoded 65-byte uncompressed P-256 public key (`0x04 || X || Y`). */
  readonly p256dh: string;
  /** Base64url-encoded 16-byte authentication secret. */
  readonly auth: string;
}

/** Validated W3C Web Push subscription address (`PushSubscriptionJSON` subset). */
export interface WebPushAddress {
  /** HTTPS push relay endpoint URL. */
  readonly endpoint: string;
  /** Subscriber encryption key material. */
  readonly keys: WebPushSubscriptionKeys;
  /** Optional browser-reported subscription expiration time in milliseconds. */
  readonly expirationTime?: number | null;
}

/** Zero-dependency `StandardSchemaV1` validating {@linkcode WebPushAddress} structure. */
export const WebPushAddressSchema: StandardSchemaV1<WebPushAddress, WebPushAddress> = {
  '~standard': {
    version: 1,
    vendor: 'netscript',
    validate: (value: unknown) => {
      if (typeof value !== 'object' || value === null || Array.isArray(value)) {
        return { issues: [{ message: 'WebPushAddress must be an object.' }] };
      }
      const record = value as Record<string, unknown>;
      if (typeof record.endpoint !== 'string' || record.endpoint.trim().length === 0) {
        return {
          issues: [{ path: ['endpoint'], message: 'endpoint must be a non-empty string.' }],
        };
      }
      if (
        typeof record.keys !== 'object' ||
        record.keys === null ||
        Array.isArray(record.keys)
      ) {
        return { issues: [{ path: ['keys'], message: 'keys must be an object.' }] };
      }
      const keys = record.keys as Record<string, unknown>;
      if (typeof keys.p256dh !== 'string' || keys.p256dh.length < 80) {
        return {
          issues: [{
            path: ['keys', 'p256dh'],
            message: 'keys.p256dh must be a base64url P-256 public key.',
          }],
        };
      }
      if (typeof keys.auth !== 'string' || keys.auth.length < 20) {
        return {
          issues: [{
            path: ['keys', 'auth'],
            message: 'keys.auth must be a base64url 16-byte secret.',
          }],
        };
      }
      const expirationTime = record.expirationTime;
      if (
        expirationTime !== undefined &&
        expirationTime !== null &&
        (typeof expirationTime !== 'number' || !Number.isFinite(expirationTime))
      ) {
        return {
          issues: [{
            path: ['expirationTime'],
            message: 'expirationTime must be a finite number or null.',
          }],
        };
      }
      return {
        value: {
          endpoint: record.endpoint,
          keys: { p256dh: keys.p256dh, auth: keys.auth },
          ...(expirationTime !== undefined ? { expirationTime } : {}),
        },
      };
    },
  },
};
