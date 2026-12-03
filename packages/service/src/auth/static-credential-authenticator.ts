/**
 * Static credential authenticator for API-key and bearer-token services.
 *
 * @example
 * ```ts
 * import { createStaticCredentialAuthenticator } from "@netscript/service/auth";
 *
 * const authenticator = createStaticCredentialAuthenticator({
 *   credentials: {
 *     "secret-token": {
 *       subject: "service:billing",
 *       scopes: ["orders:read"],
 *       roles: ["service"],
 *     },
 *   },
 * });
 * ```
 *
 * @module
 */

import { createHash, timingSafeEqual } from 'node:crypto';
import type { AuthenticatorPort, AuthnRequest, AuthnResult, Principal } from './types.ts';

const CREDENTIAL_ENCODER = new TextEncoder();

/**
 * Recursively clones a plain claim record and deep-freezes the clone so
 * authenticators never share mutable claim references across requests.
 *
 * @internal
 */
export function deepCloneAndFreezeRecord(
  value: Readonly<Record<string, unknown>>,
): Readonly<Record<string, unknown>> {
  const seen = new WeakMap<object, unknown>();
  return cloneAndFreezeRecord(value, seen);
}

/**
 * Clones and freezes a string array (scopes or roles) so authenticators never
 * share mutable grant arrays across requests.
 *
 * @internal
 */
export function deepCloneAndFreezeStringArray(values: readonly string[]): readonly string[] {
  return Object.freeze([...values]);
}

/**
 * Deep-freezes nested objects and arrays in place without replacing object references.
 *
 * @internal
 */
export function deepFreezeInPlace(value: unknown): void {
  const seen = new WeakSet<object>();
  freezeInPlace(value, seen);
}

function cloneAndFreezeRecord(
  value: Readonly<Record<string, unknown>>,
  seen: WeakMap<object, unknown>,
): Readonly<Record<string, unknown>> {
  const proto = Object.getPrototypeOf(value);
  const cloned: Record<string, unknown> = proto === null ? Object.create(null) : {};
  seen.set(value, cloned);
  for (const key of Object.keys(value)) {
    Object.defineProperty(cloned, key, {
      value: cloneAndFreezeValue(Reflect.get(value, key), seen),
      enumerable: true,
      writable: false,
      configurable: false,
    });
  }
  return Object.freeze(cloned);
}

function cloneAndFreezeValue(value: unknown, seen: WeakMap<object, unknown>): unknown {
  if (typeof value !== 'object' || value === null) {
    return value;
  }
  if (seen.has(value)) {
    return seen.get(value);
  }
  if (Array.isArray(value)) {
    const cloned: unknown[] = [];
    seen.set(value, cloned);
    for (const item of value) {
      cloned.push(cloneAndFreezeValue(item, seen));
    }
    return Object.freeze(cloned);
  }
  if (value instanceof Date) {
    const cloned = new Date(value.getTime());
    seen.set(value, cloned);
    return Object.freeze(cloned);
  }
  if (value instanceof RegExp) {
    const cloned = new RegExp(value.source, value.flags);
    seen.set(value, cloned);
    return Object.freeze(cloned);
  }
  if (value instanceof URL) {
    const cloned = new URL(value.href);
    seen.set(value, cloned);
    return Object.freeze(cloned);
  }
  if (value instanceof Set) {
    const cloned = new Set<unknown>();
    seen.set(value, cloned);
    for (const item of value) {
      cloned.add(cloneAndFreezeValue(item, seen));
    }
    return Object.freeze(cloned);
  }
  if (value instanceof Map) {
    const cloned = new Map<unknown, unknown>();
    seen.set(value, cloned);
    for (const [k, v] of value) {
      cloned.set(cloneAndFreezeValue(k, seen), cloneAndFreezeValue(v, seen));
    }
    return Object.freeze(cloned);
  }
  if (ArrayBuffer.isView(value)) {
    // ArrayBufferView instances with elements throw TypeError on Object.freeze in V8;
    // return an isolated per-authentication clone so callers cannot share mutable bytes.
    const cloned = structuredClone(value);
    seen.set(value, cloned);
    return cloned;
  }
  if (value instanceof ArrayBuffer) {
    const cloned = value.slice(0);
    seen.set(value, cloned);
    return cloned;
  }
  const proto = Object.getPrototypeOf(value);
  if (proto === Object.prototype || proto === null) {
    const cloned: Record<string, unknown> = proto === null ? Object.create(null) : {};
    seen.set(value, cloned);
    for (const key of Object.keys(value)) {
      Object.defineProperty(cloned, key, {
        value: cloneAndFreezeValue(Reflect.get(value, key), seen),
        enumerable: true,
        writable: false,
        configurable: false,
      });
    }
    return Object.freeze(cloned);
  }
  try {
    const cloned = structuredClone(value);
    seen.set(value, cloned);
    deepFreezeInPlace(cloned);
    return cloned;
  } catch {
    deepFreezeInPlace(value);
    return value;
  }
}

function freezeInPlace(value: unknown, seen: WeakSet<object>): void {
  if (typeof value !== 'object' || value === null || seen.has(value)) {
    return;
  }
  seen.add(value);
  if (ArrayBuffer.isView(value) || value instanceof ArrayBuffer) {
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) {
      freezeInPlace(item, seen);
    }
  } else {
    for (const key of Reflect.ownKeys(value)) {
      const descriptor = Object.getOwnPropertyDescriptor(value, key);
      if (descriptor && 'value' in descriptor) {
        freezeInPlace(descriptor.value, seen);
      }
    }
  }
  if (!Object.isFrozen(value)) {
    Object.freeze(value);
  }
}

/** Principal attributes attached to a configured static credential. */
export interface StaticCredentialPrincipal {
  /** Stable subject identifier represented by this credential. */
  readonly subject: string;
  /** Granted scopes. */
  readonly scopes?: readonly string[];
  /** Granted roles. */
  readonly roles?: readonly string[];
  /** Opaque verified claims. */
  readonly claims?: Readonly<Record<string, unknown>>;
}

/** Options for creating a static credential authenticator. */
export interface StaticCredentialAuthenticatorOptions {
  /** Token-to-principal mapping accepted by the authenticator. */
  readonly credentials: Readonly<Record<string, StaticCredentialPrincipal>>;
  /** Scheme assigned to matched principals. Defaults to the presented credential scheme. */
  readonly scheme?: Principal['scheme'];
}

interface PrecomputedStaticCredential {
  readonly digest: Uint8Array;
  readonly subject: string;
  readonly scopes: readonly string[];
  readonly roles: readonly string[];
  readonly claims: Readonly<Record<string, unknown>>;
  readonly hasMutableBinaryClaims: boolean;
}

function digestCredential(credential: string): Uint8Array {
  return createHash('sha256').update(CREDENTIAL_ENCODER.encode(credential)).digest();
}

/**
 * Returns true if any nested value contains a mutable-slot built-in object
 * (`ArrayBuffer`, typed-array view, `Date`, `Set`, `Map`, `RegExp`, or `URL`).
 *
 * @internal
 */
export function containsMutableBinaryValue(
  value: unknown,
  seen: WeakSet<object> = new WeakSet<object>(),
): boolean {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  if (
    ArrayBuffer.isView(value) ||
    value instanceof ArrayBuffer ||
    value instanceof Date ||
    value instanceof Set ||
    value instanceof Map ||
    value instanceof RegExp ||
    value instanceof URL
  ) {
    return true;
  }
  if (seen.has(value)) {
    return false;
  }
  seen.add(value);
  if (Array.isArray(value)) {
    if (!Object.isFrozen(value)) {
      return true;
    }
    return value.some((item) => containsMutableBinaryValue(item, seen));
  }
  const proto = Object.getPrototypeOf(value);
  if (proto !== Object.prototype && proto !== null) {
    return true;
  }
  if (!Object.isFrozen(value)) {
    return true;
  }
  for (const key of Object.keys(value)) {
    if (containsMutableBinaryValue(Reflect.get(value, key), seen)) {
      return true;
    }
  }
  return false;
}

/** Creates an authenticator that accepts configured bearer tokens or API keys. */
export function createStaticCredentialAuthenticator(
  options: StaticCredentialAuthenticatorOptions,
): AuthenticatorPort {
  const precomputedEntries: PrecomputedStaticCredential[] = Object.entries(options.credentials)
    .map(([token, principal]) => {
      const frozenClaims = deepCloneAndFreezeRecord(principal.claims ?? {});
      return {
        digest: digestCredential(token),
        subject: principal.subject,
        scopes: deepCloneAndFreezeStringArray(principal.scopes ?? []),
        roles: deepCloneAndFreezeStringArray(principal.roles ?? []),
        claims: frozenClaims,
        hasMutableBinaryClaims: containsMutableBinaryValue(frozenClaims, new WeakSet<object>()),
      };
    });

  return {
    authenticate(request: AuthnRequest): AuthnResult {
      const presented = readPresentedCredential(request);
      if (!presented) {
        return { ok: false, reason: 'missing-credential' };
      }

      const presentedDigest = digestCredential(presented.token);
      let matched: PrecomputedStaticCredential | undefined;
      for (const entry of precomputedEntries) {
        if (timingSafeEqual(presentedDigest, entry.digest)) {
          matched = entry;
        }
      }

      if (!matched) {
        return { ok: false, reason: 'invalid-credential' };
      }

      return {
        ok: true,
        principal: Object.freeze({
          subject: matched.subject,
          scopes: matched.scopes,
          roles: matched.roles,
          scheme: options.scheme ?? presented.scheme,
          claims: matched.hasMutableBinaryClaims
            ? deepCloneAndFreezeRecord(matched.claims)
            : matched.claims,
        }),
      };
    },
  };
}

function readPresentedCredential(
  request: AuthnRequest,
): { readonly scheme: 'api-key' | 'bearer'; readonly token: string } | undefined {
  const authorization = request.header('authorization');
  if (authorization) {
    const match = /^Bearer\s+(.+)$/i.exec(authorization.trim());
    if (match?.[1]?.trim()) {
      return { scheme: 'bearer', token: match[1].trim() };
    }
    return undefined;
  }

  const apiKey = request.header('x-api-key')?.trim();
  if (apiKey) {
    return { scheme: 'api-key', token: apiKey };
  }

  return undefined;
}
