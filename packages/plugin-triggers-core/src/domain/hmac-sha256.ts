import { createHmac, createSecretKey, type KeyObject, timingSafeEqual } from 'node:crypto';

/** Maximum number of HMAC `KeyObject` entries cached in process memory. */
export const HMAC_KEY_CACHE_MAX_ENTRIES = 256;

const HMAC_ENCODER = new TextEncoder();

/** Bounded LRU cache mapping HMAC secret strings to reusable `KeyObject` instances. */
export interface HmacKeyCache {
  /** Returns a cached or newly created `KeyObject` for `secret`, evicting the LRU entry when full. */
  getKey(secret: string): KeyObject;
  /** Clears all cached keys. */
  clear(): void;
  /** Number of secret keys currently retained in memory. */
  readonly size: number;
}

/** Creates a bounded LRU cache of HMAC `KeyObject` handles. */
export function createHmacKeyCache(
  maxEntries: number = HMAC_KEY_CACHE_MAX_ENTRIES,
): HmacKeyCache {
  if (!Number.isInteger(maxEntries) || maxEntries < 0) {
    throw new RangeError('HmacKeyCache maxEntries must be a non-negative integer.');
  }

  const keys = new Map<string, KeyObject>();

  return {
    getKey(secret: string): KeyObject {
      const cached = keys.get(secret);
      if (cached !== undefined) {
        keys.delete(secret);
        keys.set(secret, cached);
        return cached;
      }

      const created = createSecretKey(HMAC_ENCODER.encode(secret));
      if (maxEntries === 0) {
        return created;
      }

      if (keys.size >= maxEntries) {
        const oldestSecret = keys.keys().next().value;
        if (oldestSecret !== undefined) {
          keys.delete(oldestSecret);
        }
      }
      keys.set(secret, created);
      return created;
    },
    clear(): void {
      keys.clear();
    },
    get size(): number {
      return keys.size;
    },
  };
}

const DEFAULT_HMAC_KEY_CACHE = createHmacKeyCache();

/** Computes lowercase hex HMAC-SHA256 using a cached or pre-built `KeyObject`. */
export function signHmacSha256Hex(
  payload: string | Uint8Array,
  secret: string,
  precomputedKey?: KeyObject,
): string {
  const key = precomputedKey ?? DEFAULT_HMAC_KEY_CACHE.getKey(secret);
  const input = typeof payload === 'string' ? HMAC_ENCODER.encode(payload) : payload;
  return createHmac('sha256', key).update(input).digest('hex');
}

/** Verifies an inbound HMAC-SHA256 webhook signature header in constant time. */
export function verifyHmacSha256Signature(
  body: Uint8Array,
  secret: string,
  signatureHeader: string,
  precomputedKey?: KeyObject,
): boolean {
  const normalized = signatureHeader.trim().replace(/^sha256=/i, '').toLowerCase();
  if (normalized.length !== 64) {
    return false;
  }

  const expectedHex = signHmacSha256Hex(body, secret, precomputedKey);
  const presentedBytes = HMAC_ENCODER.encode(normalized);
  const expectedBytes = HMAC_ENCODER.encode(expectedHex);
  return presentedBytes.byteLength === expectedBytes.byteLength &&
    timingSafeEqual(presentedBytes, expectedBytes);
}
