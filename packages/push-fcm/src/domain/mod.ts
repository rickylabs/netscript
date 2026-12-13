/**
 * Domain types, zero-dependency Standard Schema validator, and payload/key hygiene rules for
 * `@netscript/push-fcm`.
 *
 * @module
 */

import type { StandardSchemaV1 } from '@standard-schema/spec';

/** Production Google OAuth2 token endpoint. */
export const DEFAULT_FCM_TOKEN_URL: string = 'https://oauth2.googleapis.com/token';

/** Production FCM HTTP v1 API base origin. */
export const DEFAULT_FCM_API_BASE_URL: string = 'https://fcm.googleapis.com';

/** OAuth2 scope required by FCM HTTP v1. */
export const FCM_OAUTH_SCOPE: string = 'https://www.googleapis.com/auth/firebase.messaging';

/** Maximum FCM HTTP v1 payload size in bytes (`4096`). */
export const MAX_FCM_PAYLOAD_BYTES: number = 4096;

/** Maximum response body bytes read from FCM / OAuth2 endpoints (`64 KiB`). */
export const MAX_FCM_RESPONSE_BYTES: number = 65_536;

/** Default HTTP request timeout in milliseconds (`10_000`). */
export const DEFAULT_FCM_TIMEOUT_MS: number = 10_000;

/** Minimum `QUOTA_EXCEEDED` backoff duration in seconds when `Retry-After` is absent (`60`). */
export const MIN_FCM_QUOTA_BACKOFF_SECONDS: number = 60;

/** Discriminated FCM target address supporting legacy registration tokens and modern FIDs. */
export type FcmTargetAddress =
  | {
    /** Classic FCM registration token. */
    readonly kind: 'token';
    /** Non-empty registration token string. */
    readonly token: string;
  }
  | {
    /** Firebase Installation ID (Google's current non-deprecated target identifier). */
    readonly kind: 'fid';
    /** Non-empty Firebase Installation ID string. */
    readonly fid: string;
  };

/** Google service account credentials required to mint RS256 OAuth2 access tokens. */
export interface FcmServiceAccountCredentials {
  /** Firebase / GCP project ID (e.g. `'my-app-prod'`). */
  readonly projectId: string;
  /** Service account email (`client_email`). */
  readonly clientEmail: string;
  /** PKCS#8 PEM-encoded RSA private key (`-----BEGIN PRIVATE KEY-----...`). */
  readonly privateKeyPem: string;
  /** Optional key identifier (`private_key_id`) used in JWT `kid` and token cache scoping. */
  readonly privateKeyId?: string;
}

const TOKEN_CHAR_PATTERN = /^[A-Za-z0-9_.:-]+$/;

/** Zero-dependency `StandardSchemaV1` validating {@linkcode FcmTargetAddress}. */
export const FcmTargetAddressSchema: StandardSchemaV1<FcmTargetAddress, FcmTargetAddress> = {
  '~standard': {
    version: 1,
    vendor: 'netscript',
    validate: (value: unknown) => {
      if (typeof value !== 'object' || value === null || Array.isArray(value)) {
        return { issues: [{ message: 'FcmTargetAddress must be an object.' }] };
      }
      const rec = value as Record<string, unknown>;
      if (rec.kind === 'token') {
        if (
          typeof rec.token !== 'string' ||
          rec.token.length < 16 ||
          rec.token.length > 4096 ||
          !TOKEN_CHAR_PATTERN.test(rec.token)
        ) {
          return {
            issues: [{
              path: ['token'],
              message: 'FCM token must be a 16..4096 char non-whitespace token string.',
            }],
          };
        }
        return { value: { kind: 'token', token: rec.token } };
      }
      if (rec.kind === 'fid') {
        if (
          typeof rec.fid !== 'string' ||
          rec.fid.length < 11 ||
          rec.fid.length > 256 ||
          !TOKEN_CHAR_PATTERN.test(rec.fid)
        ) {
          return {
            issues: [{
              path: ['fid'],
              message: 'FCM fid must be an 11..256 char Firebase Installation ID.',
            }],
          };
        }
        return { value: { kind: 'fid', fid: rec.fid } };
      }
      return {
        issues: [{
          path: ['kind'],
          message: 'FcmTargetAddress.kind must be "token" or "fid".',
        }],
      };
    },
  },
};

/** Check whether a key is reserved by Firebase Cloud Messaging (`from`, `message_type`, `notification`, `google*`, `gcm*`). */
export function isReservedFcmDataKey(key: string): boolean {
  const lower = key.toLowerCase();
  if (lower === 'from' || lower === 'message_type' || lower === 'notification') return true;
  if (lower.startsWith('google') || lower.startsWith('gcm')) return true;
  return false;
}
