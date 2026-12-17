/**
 * Opt-in bounded LRU + TTL verified-token authenticator cache with live
 * token/subject revocation hooks.
 *
 * @example
 * ```ts
 * import {
 *   createCachedAuthenticator,
 *   createStaticCredentialAuthenticator,
 * } from "@netscript/service/auth";
 *
 * const base = createStaticCredentialAuthenticator({
 *   credentials: { "secret": { subject: "user:1", scopes: ["read"] } },
 * });
 * const cached = createCachedAuthenticator(base, { ttlMs: 30_000, maxEntries: 4096 });
 * ```
 *
 * @module
 */

import { createHash } from 'node:crypto';
import {
  DEFAULT_MAX_TRUST_TTL_MS,
  validatePrincipalExpiry,
} from '../runtime/verified-principal.ts';
import { isInternalServicePrincipal } from './internal-credential/internal-credential-authenticator.ts';
import {
  containsMutableBinaryValue,
  deepCloneAndFreezeRecord,
  deepCloneAndFreezeStringArray,
} from './static-credential-authenticator.ts';
import type { AuthenticatorPort, AuthnRequest, AuthnResult, Principal } from './types.ts';

/** Default maximum number of verified credentials retained by {@link createCachedAuthenticator}. */
export const DEFAULT_AUTH_CACHE_MAX_ENTRIES = 4096;

/** Default cache entry lifetime in milliseconds (60 seconds). */
export const DEFAULT_AUTH_CACHE_TTL_MS = 60_000;

const KEY_ENCODER = new TextEncoder();

/** Credential tuple extracted from an {@link AuthnRequest} for cache keying. */
export interface ExtractedAuthCredential {
  /** Normalized authentication scheme (e.g. `"bearer"` or `"api-key"`). */
  readonly scheme: string;
  /** Raw presented credential string hashed before entering cache storage. */
  readonly token: string;
}

/** Revocation push event handled synchronously by {@link CachedAuthenticator}. */
export type AuthRevocationEvent =
  | { readonly type: 'token'; readonly token: string; readonly scheme?: string }
  | { readonly type: 'subject'; readonly subject: string }
  | { readonly type: 'all' };

/** Configuration options for {@link createCachedAuthenticator}. */
export interface CachedAuthenticatorOptions {
  /** Maximum cached credential entries before LRU eviction (default: 4096). */
  readonly maxEntries?: number;
  /** Maximum lifetime in milliseconds from the start of authentication (default: 60000). */
  readonly ttlMs?: number;
  /** Maximum ambient trust ceiling applied when `claims.exp` is absent (default: 300000). */
  readonly maxTrustTtlMs?: number;
  /** Custom credential extractor for non-Bearer / non-API-key auth schemes. */
  readonly extractCredential?: (request: AuthnRequest) => ExtractedAuthCredential | undefined;
  /** Optional clock provider in epoch milliseconds (default: `Date.now`). */
  readonly now?: () => number;
  /** Optional push subscription for immediate in-memory token/subject revocation. */
  readonly subscribeRevocation?: (
    listener: (event: AuthRevocationEvent) => void,
  ) => () => void;
}

/** Authenticator wrapper exposing synchronous revocation and cache controls. */
export interface CachedAuthenticator extends AuthenticatorPort {
  /** Immediately evicts cached entries matching `token` (optionally scoped to `scheme`). */
  revokeToken(token: string, scheme?: string): number;
  /** Immediately evicts all cached entries belonging to `subject`. */
  revokeSubject(subject: string): number;
  /** Clears all cached credential entries and bumps the invalidation epoch. */
  clear(): void;
  /** Unsubscribes any revocation listener and clears cached entries. */
  close(): void;
  /** Disposes the cache and active revocation subscription. */
  [Symbol.dispose](): void;
  /** Current number of cached entries retained in memory. */
  readonly size: number;
}

interface CachedPrincipalEntry {
  readonly cacheKey: string;
  readonly tokenDigest: string;
  readonly subject: string;
  readonly scopes: readonly string[];
  readonly roles: readonly string[];
  readonly scheme: Principal['scheme'];
  readonly claims: Readonly<Record<string, unknown>>;
  readonly hasMutableBinaryClaims: boolean;
  readonly expiresAtMs: number;
}

function sha256Hex(input: string): string {
  return createHash('sha256').update(KEY_ENCODER.encode(input)).digest('hex');
}

function defaultExtractCredential(request: AuthnRequest): ExtractedAuthCredential | undefined {
  // Never extract a cache key when cookies or multiple credential headers coexist:
  // fallback/session authenticators (e.g. cookies) could authenticate another header's value.
  if (request.header('cookie')?.trim()) {
    return undefined;
  }

  const authorization = request.header('authorization')?.trim();
  const apiKey = request.header('x-api-key')?.trim();
  if (authorization && apiKey) {
    return undefined;
  }

  if (authorization) {
    const match = /^Bearer\s+(.+)$/i.exec(authorization);
    const token = match?.[1]?.trim();
    return token ? { scheme: 'bearer', token } : undefined;
  }

  if (apiKey) {
    return { scheme: 'api-key', token: apiKey };
  }

  return undefined;
}

function isPromiseLike<T>(value: T | Promise<T>): value is Promise<T> {
  return typeof value === 'object' && value !== null && 'then' in value;
}

function materializePrincipal(entry: CachedPrincipalEntry): Principal {
  return Object.freeze({
    subject: entry.subject,
    scopes: entry.scopes,
    roles: entry.roles,
    scheme: entry.scheme,
    claims: entry.hasMutableBinaryClaims ? deepCloneAndFreezeRecord(entry.claims) : entry.claims,
  });
}

/**
 * Wraps an {@link AuthenticatorPort} with a bounded, fail-closed verified-token
 * LRU/TTL cache and synchronous token/subject revocation.
 *
 * Never caches failed authentications, responses carrying `Set-Cookie` or
 * `responseHeaders`, credentials with invalid or expired `claims.exp`, or
 * (under the default extractor) requests carrying `Cookie`, ambiguous dual
 * credential headers, or principals whose `scheme` does not match the
 * extracted credential scheme.
 *
 * @param authenticator Upstream authenticator delegated on cache misses.
 * @param options Optional cache sizing, TTL, clock, extractor, and revocation hook settings.
 * @returns Cached authenticator port exposing {@link CachedAuthenticator.revokeToken},
 * {@link CachedAuthenticator.revokeSubject}, {@link CachedAuthenticator.clear}, and
 * {@link CachedAuthenticator.close}.
 * @example
 * ```ts
 * import {
 *   createCachedAuthenticator,
 *   type AuthenticatorPort,
 * } from "@netscript/service/auth";
 *
 * declare const upstreamAuth: AuthenticatorPort;
 * const cached = createCachedAuthenticator(upstreamAuth, { ttlMs: 15_000 });
 * cached.revokeSubject("user:42");
 * cached.close();
 * ```
 */
export function createCachedAuthenticator(
  authenticator: AuthenticatorPort,
  options: CachedAuthenticatorOptions = {},
): CachedAuthenticator {
  const maxEntries = options.maxEntries ?? DEFAULT_AUTH_CACHE_MAX_ENTRIES;
  const ttlMs = options.ttlMs ?? DEFAULT_AUTH_CACHE_TTL_MS;
  const maxTrustTtlMs = options.maxTrustTtlMs ?? DEFAULT_MAX_TRUST_TTL_MS;
  const usingDefaultExtractor = options.extractCredential === undefined;
  const extractCredential = options.extractCredential ?? defaultExtractCredential;
  const now = options.now ?? Date.now;

  if (!Number.isInteger(maxEntries) || maxEntries < 0) {
    throw new RangeError('CachedAuthenticator maxEntries must be a non-negative integer.');
  }
  if (!Number.isFinite(ttlMs) || ttlMs < 0) {
    throw new RangeError('CachedAuthenticator ttlMs must be a non-negative finite number.');
  }
  if (!Number.isFinite(maxTrustTtlMs) || maxTrustTtlMs <= 0) {
    throw new RangeError('CachedAuthenticator maxTrustTtlMs must be a positive finite number.');
  }

  const entries = new Map<string, CachedPrincipalEntry>();
  const keysBySubject = new Map<string, Set<string>>();
  const keysByTokenDigest = new Map<string, Set<string>>();
  let revocationEpoch = 0;

  const deleteEntry = (cacheKey: string): boolean => {
    const existing = entries.get(cacheKey);
    if (!existing) {
      return false;
    }
    entries.delete(cacheKey);

    const subjectKeys = keysBySubject.get(existing.subject);
    if (subjectKeys) {
      subjectKeys.delete(cacheKey);
      if (subjectKeys.size === 0) {
        keysBySubject.delete(existing.subject);
      }
    }

    const tokenKeys = keysByTokenDigest.get(existing.tokenDigest);
    if (tokenKeys) {
      tokenKeys.delete(cacheKey);
      if (tokenKeys.size === 0) {
        keysByTokenDigest.delete(existing.tokenDigest);
      }
    }
    return true;
  };

  const storeEntry = (
    cacheKey: string,
    tokenDigest: string,
    extractedScheme: string,
    result: Extract<AuthnResult, { readonly ok: true }>,
    callEpoch: number,
    startedAtMs: number,
  ): void => {
    if (
      maxEntries === 0 ||
      ttlMs === 0 ||
      callEpoch !== revocationEpoch ||
      isInternalServicePrincipal(result.principal)
    ) {
      return;
    }
    if (usingDefaultExtractor && result.principal.scheme !== extractedScheme) {
      return;
    }
    if (result.responseHeaders !== undefined || result.setCookies !== undefined) {
      return;
    }

    const nowMs = now();
    const trustCapMs = Math.min(ttlMs, maxTrustTtlMs);
    const expiry = validatePrincipalExpiry(result.principal, startedAtMs, trustCapMs);
    if (!expiry.ok || !(nowMs < expiry.expiresAtMs)) {
      return;
    }

    deleteEntry(cacheKey);
    while (entries.size >= maxEntries) {
      const oldestKey = entries.keys().next().value;
      if (oldestKey === undefined) {
        break;
      }
      deleteEntry(oldestKey);
    }

    const frozenClaims = deepCloneAndFreezeRecord(result.principal.claims);
    const entry: CachedPrincipalEntry = {
      cacheKey,
      tokenDigest,
      subject: result.principal.subject,
      scopes: deepCloneAndFreezeStringArray(result.principal.scopes),
      roles: deepCloneAndFreezeStringArray(result.principal.roles),
      scheme: result.principal.scheme,
      claims: frozenClaims,
      hasMutableBinaryClaims: containsMutableBinaryValue(frozenClaims),
      expiresAtMs: expiry.expiresAtMs,
    };

    entries.set(cacheKey, entry);

    let subjectKeys = keysBySubject.get(entry.subject);
    if (!subjectKeys) {
      subjectKeys = new Set<string>();
      keysBySubject.set(entry.subject, subjectKeys);
    }
    subjectKeys.add(cacheKey);

    let tokenKeys = keysByTokenDigest.get(tokenDigest);
    if (!tokenKeys) {
      tokenKeys = new Set<string>();
      keysByTokenDigest.set(tokenDigest, tokenKeys);
    }
    tokenKeys.add(cacheKey);
  };

  const revokeToken = (token: string, scheme?: string): number => {
    revocationEpoch += 1;
    if (scheme !== undefined) {
      const normalized = `${scheme.toLowerCase()}:${token}`;
      return deleteEntry(sha256Hex(normalized)) ? 1 : 0;
    }

    const tokenDigest = sha256Hex(token);
    const matchingKeys = keysByTokenDigest.get(tokenDigest);
    if (!matchingKeys) {
      return 0;
    }
    let removed = 0;
    for (const cacheKey of [...matchingKeys]) {
      if (deleteEntry(cacheKey)) {
        removed += 1;
      }
    }
    return removed;
  };

  const revokeSubject = (subject: string): number => {
    revocationEpoch += 1;
    const matchingKeys = keysBySubject.get(subject);
    if (!matchingKeys) {
      return 0;
    }
    let removed = 0;
    for (const cacheKey of [...matchingKeys]) {
      if (deleteEntry(cacheKey)) {
        removed += 1;
      }
    }
    return removed;
  };

  const clear = (): void => {
    revocationEpoch += 1;
    entries.clear();
    keysBySubject.clear();
    keysByTokenDigest.clear();
  };

  const unsubscribe = options.subscribeRevocation?.((event) => {
    if (event.type === 'token') {
      revokeToken(event.token, event.scheme);
    } else if (event.type === 'subject') {
      revokeSubject(event.subject);
    } else {
      clear();
    }
  });

  const close = (): void => {
    unsubscribe?.();
    clear();
  };

  return {
    mayEmitSetCookies: authenticator.mayEmitSetCookies,
    mayEmitResponseHeaders: authenticator.mayEmitResponseHeaders,
    authenticate(request: AuthnRequest): Promise<AuthnResult> | AuthnResult {
      if (maxEntries === 0 || ttlMs === 0) {
        return authenticator.authenticate(request);
      }

      const credential = extractCredential(request);
      if (!credential) {
        return authenticator.authenticate(request);
      }

      const scheme = credential.scheme.toLowerCase();
      const cacheKey = sha256Hex(`${scheme}:${credential.token}`);
      const existing = entries.get(cacheKey);
      if (existing) {
        const nowMs = now();
        if (nowMs < existing.expiresAtMs) {
          entries.delete(cacheKey);
          entries.set(cacheKey, existing);
          return {
            ok: true,
            principal: materializePrincipal(existing),
          };
        }
        deleteEntry(cacheKey);
      }

      const tokenDigest = sha256Hex(credential.token);
      const callEpoch = revocationEpoch;
      const startedAtMs = now();
      const upstream = authenticator.authenticate(request);

      if (!isPromiseLike(upstream)) {
        if (upstream.ok) {
          storeEntry(cacheKey, tokenDigest, scheme, upstream, callEpoch, startedAtMs);
        }
        return upstream;
      }

      return upstream.then((resolved) => {
        if (resolved.ok) {
          storeEntry(cacheKey, tokenDigest, scheme, resolved, callEpoch, startedAtMs);
        }
        return resolved;
      });
    },
    revokeToken,
    revokeSubject,
    clear,
    close,
    [Symbol.dispose]: close,
    get size(): number {
      return entries.size;
    },
  };
}
