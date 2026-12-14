/**
 * Pure WebCrypto RFC 8292 ES256 VAPID key generation, import, signing, verification, and
 * `(aud, keyVersion)` JWT caching.
 *
 * @module
 */

import { decodeBase64Url, encodeBase64Url, toCryptoBuffer } from './base64url.ts';

const TEXT_ENCODER = new TextEncoder();
const TEXT_DECODER = new TextDecoder();

/** Maximum allowed VAPID token lifetime per RFC 8292 §2 (24 hours minus 300s skew margin). */
export const MAX_VAPID_LIFETIME_SECONDS: number = 86_100;

/** Default VAPID token lifetime (12 hours). */
export const DEFAULT_VAPID_LIFETIME_SECONDS: number = 43_200;

/** Early refresh margin for cached VAPID JWTs (300 seconds / 5 minutes before expiry per RFC §4.3.2). */
const VAPID_REFRESH_MARGIN_SECONDS = 300;

/** Generated or imported VAPID key pair strings suitable for secrets management. */
export interface VapidKeyPairMaterial {
  /** Base64url-encoded 65-byte uncompressed P-256 public key (`applicationServerKey`). */
  readonly publicKey: string;
  /** Base64url-encoded 32-byte raw P-256 private scalar `d`. */
  readonly privateKey: string;
}

/** Imported WebCrypto VAPID signing credentials. */
export interface ImportedVapidCredentials {
  /** RFC 8292 `sub` claim (`mailto:` or `https://`). */
  readonly subject: string;
  /** Logical key version tag used for credential rotation and circuit-breaker scoping. */
  readonly keyVersion: string;
  /** Base64url-encoded 65-byte uncompressed P-256 public key. */
  readonly publicKeyBase64Url: string;
  /** WebCrypto ECDSA P-256 private signing key. */
  readonly privateKey: CryptoKey;
  /** WebCrypto ECDSA P-256 public verification key. */
  readonly publicKey: CryptoKey;
}

/** Validate an RFC 8292 VAPID `sub` contact URI (`mailto:` or `https://`). */
export function validateVapidSubject(subject: string): void {
  if (subject.startsWith('mailto:')) {
    const addr = subject.slice('mailto:'.length);
    if (!addr.includes('@') || addr.length < 3 || /\s/.test(addr)) {
      throw new TypeError('Invalid VAPID mailto: subject.');
    }
    return;
  }
  let parsed: URL;
  try {
    parsed = new URL(subject);
  } catch {
    throw new TypeError('VAPID subject must be a valid mailto: or https:// URI.');
  }
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password) {
    throw new TypeError('VAPID subject URL must use https:// without embedded credentials.');
  }
}

/** Generate a fresh P-256 ES256 VAPID key pair using WebCrypto. */
export async function generateVapidKeyPair(): Promise<VapidKeyPairMaterial> {
  const pair = await crypto.subtle.generateKey(
    { name: 'ECDSA', namedCurve: 'P-256' },
    true,
    ['sign', 'verify'],
  );
  const rawPub = new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey));
  const jwkPriv = await crypto.subtle.exportKey('jwk', pair.privateKey);
  if (!jwkPriv.d) {
    throw new Error('Failed to export P-256 private scalar d.');
  }
  return {
    publicKey: encodeBase64Url(rawPub),
    privateKey: jwkPriv.d,
  };
}

/** Import raw base64url VAPID public/private keys into WebCrypto ECDSA keys. */
export async function importVapidCredentials(input: {
  /** Base64url-encoded 65-byte uncompressed P-256 public key (`0x04 || X || Y`). */
  readonly publicKey: string;
  /** Base64url-encoded 32-byte raw P-256 private scalar `d`. */
  readonly privateKey: string;
  /** RFC 8292 `sub` contact URI (`mailto:` or `https://`). */
  readonly subject: string;
  /** Optional credential version tag (default `'v1'`). */
  readonly keyVersion?: string;
}): Promise<ImportedVapidCredentials> {
  validateVapidSubject(input.subject);

  const pubBytes = decodeBase64Url(input.publicKey);
  if (pubBytes.byteLength !== 65 || pubBytes[0] !== 0x04) {
    throw new TypeError('VAPID publicKey must be a 65-byte uncompressed P-256 point.');
  }
  const privBytes = decodeBase64Url(input.privateKey);
  if (privBytes.byteLength !== 32) {
    throw new TypeError('VAPID privateKey must be a 32-byte P-256 private scalar.');
  }

  const x = encodeBase64Url(pubBytes.slice(1, 33));
  const y = encodeBase64Url(pubBytes.slice(33, 65));
  const d = encodeBase64Url(privBytes);

  const privateKey = await crypto.subtle.importKey(
    'jwk',
    { kty: 'EC', crv: 'P-256', x, y, d, ext: false },
    { name: 'ECDSA', namedCurve: 'P-256' },
    false,
    ['sign'],
  );
  const publicKey = await crypto.subtle.importKey(
    'jwk',
    { kty: 'EC', crv: 'P-256', x, y, ext: true },
    { name: 'ECDSA', namedCurve: 'P-256' },
    true,
    ['verify'],
  );

  // Cryptographically prove the private scalar `d` matches the supplied public key `(x, y)`
  const probePayload = toCryptoBuffer(TEXT_ENCODER.encode('netscript-vapid-keypair-check'));
  const probeSig = await crypto.subtle.sign(
    { name: 'ECDSA', hash: 'SHA-256' },
    privateKey,
    probePayload,
  );
  const matches = await crypto.subtle.verify(
    { name: 'ECDSA', hash: 'SHA-256' },
    publicKey,
    probeSig,
    probePayload,
  );
  if (!matches) {
    throw new TypeError('VAPID publicKey and privateKey do not form a matching P-256 key pair.');
  }

  return {
    subject: input.subject,
    keyVersion: input.keyVersion ?? 'v1',
    publicKeyBase64Url: encodeBase64Url(pubBytes),
    privateKey,
    publicKey,
  };
}

/** Sign an RFC 8292 `Authorization: vapid t=<jwt>, k=<pub>` header value for one relay origin. */
export async function signVapidAuthorizationHeader(input: {
  /** Push relay origin (`https://<host>`). */
  readonly audience: string;
  /** Imported VAPID signing credentials. */
  readonly credentials: ImportedVapidCredentials;
  /** Current instant from injected clock (zero ambient `Date`). */
  readonly now: Temporal.Instant;
  /** Token lifetime in seconds (clamped to `60..86400`, default `43200`). */
  readonly lifetimeSeconds?: number;
}): Promise<{ readonly header: string; readonly expiresAt: Temporal.Instant }> {
  const lifetime = Math.min(
    MAX_VAPID_LIFETIME_SECONDS,
    Math.max(60, Math.floor(input.lifetimeSeconds ?? DEFAULT_VAPID_LIFETIME_SECONDS)),
  );
  const expiresAt = input.now.add({ seconds: lifetime });
  const expSeconds = Math.floor(expiresAt.epochMilliseconds / 1000);

  const headerPart = encodeBase64Url(
    TEXT_ENCODER.encode(JSON.stringify({ typ: 'JWT', alg: 'ES256' })),
  );
  const payloadPart = encodeBase64Url(
    TEXT_ENCODER.encode(
      JSON.stringify({
        aud: input.audience,
        exp: expSeconds,
        sub: input.credentials.subject,
      }),
    ),
  );
  const signingInput = `${headerPart}.${payloadPart}`;
  const signature = new Uint8Array(
    await crypto.subtle.sign(
      { name: 'ECDSA', hash: 'SHA-256' },
      input.credentials.privateKey,
      toCryptoBuffer(TEXT_ENCODER.encode(signingInput)),
    ),
  );
  const jwt = `${signingInput}.${encodeBase64Url(signature)}`;
  return {
    header: `vapid t=${jwt}, k=${input.credentials.publicKeyBase64Url}`,
    expiresAt,
  };
}

/** Verify an RFC 8292 `Authorization: vapid t=<jwt>, k=<pub>` header (for conformance tests). */
export async function verifyVapidAuthorizationHeader(input: {
  /** Raw `Authorization` header value. */
  readonly authorizationHeader: string;
  /** Expected relay origin (`aud`). */
  readonly expectedAudience: string;
  /** Expected base64url VAPID public key. */
  readonly expectedPublicKeyBase64Url: string;
  /** Current instant for `exp` validation. */
  readonly now: Temporal.Instant;
}): Promise<{ readonly valid: boolean; readonly subject?: string; readonly reason?: string }> {
  const match = /^vapid\s+t=([A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+),\s*k=([A-Za-z0-9_-]+)$/
    .exec(input.authorizationHeader.trim());
  if (!match) {
    return { valid: false, reason: 'Malformed vapid Authorization header.' };
  }
  const [, jwt, keyParam] = match;
  if (keyParam !== input.expectedPublicKeyBase64Url) {
    return { valid: false, reason: 'VAPID public key parameter mismatch.' };
  }
  const parts = jwt.split('.');
  if (parts.length !== 3) {
    return { valid: false, reason: 'Malformed JWT.' };
  }
  const [hB64, pB64, sB64] = parts;
  let headerObj: { readonly typ?: string; readonly alg?: string };
  let payloadObj: { readonly aud?: string; readonly exp?: number; readonly sub?: string };
  try {
    headerObj = JSON.parse(TEXT_DECODER.decode(decodeBase64Url(hB64)));
    payloadObj = JSON.parse(TEXT_DECODER.decode(decodeBase64Url(pB64)));
  } catch {
    return { valid: false, reason: 'Unparseable JWT JSON.' };
  }
  if (headerObj.alg !== 'ES256') {
    return { valid: false, reason: `Expected alg ES256, got ${String(headerObj.alg)}.` };
  }
  if (payloadObj.aud !== input.expectedAudience) {
    return { valid: false, reason: `Audience mismatch: ${String(payloadObj.aud)}.` };
  }
  const nowSec = Math.floor(input.now.epochMilliseconds / 1000);
  if (typeof payloadObj.exp !== 'number' || payloadObj.exp <= nowSec) {
    return { valid: false, reason: 'VAPID token expired.' };
  }
  const pubBytes = decodeBase64Url(keyParam);
  const pubKey = await crypto.subtle.importKey(
    'raw',
    toCryptoBuffer(pubBytes),
    { name: 'ECDSA', namedCurve: 'P-256' },
    false,
    ['verify'],
  );
  const sigBytes = decodeBase64Url(sB64);
  const ok = await crypto.subtle.verify(
    { name: 'ECDSA', hash: 'SHA-256' },
    pubKey,
    toCryptoBuffer(sigBytes),
    toCryptoBuffer(TEXT_ENCODER.encode(`${hB64}.${pB64}`)),
  );
  return ok
    ? { valid: true, ...(payloadObj.sub ? { subject: payloadObj.sub } : {}) }
    : { valid: false, reason: 'ECDSA signature verification failed.' };
}

/** Bounded `(audience, keyVersion)` cache for signed RFC 8292 VAPID Authorization headers. */
export interface VapidHeaderCache {
  /** Return a cached or freshly signed `Authorization` header valid at `now`. */
  readonly getHeader: (
    audience: string,
    credentials: ImportedVapidCredentials,
    now: Temporal.Instant,
  ) => Promise<string>;
}

const MAX_VAPID_CACHE_ENTRIES = 256;

/** Create a bounded LRU `(aud, keyVersion)` VAPID JWT cache. */
export function createVapidHeaderCache(lifetimeSeconds?: number): VapidHeaderCache {
  const entries = new Map<string, { readonly header: string; readonly refreshAfterMs: number }>();

  return {
    getHeader: async (audience, credentials, now) => {
      const cacheKey = `${audience}|${credentials.keyVersion}`;
      const existing = entries.get(cacheKey);
      if (existing && now.epochMilliseconds < existing.refreshAfterMs) {
        entries.delete(cacheKey);
        entries.set(cacheKey, existing);
        return existing.header;
      }
      if (existing) entries.delete(cacheKey);
      if (entries.size >= MAX_VAPID_CACHE_ENTRIES) {
        const oldestKey = entries.keys().next().value;
        if (oldestKey !== undefined) entries.delete(oldestKey);
      }
      const signed = await signVapidAuthorizationHeader({
        audience,
        credentials,
        now,
        lifetimeSeconds,
      });
      entries.set(cacheKey, {
        header: signed.header,
        refreshAfterMs: signed.expiresAt.epochMilliseconds - VAPID_REFRESH_MARGIN_SECONDS * 1000,
      });
      return signed.header;
    },
  };
}
