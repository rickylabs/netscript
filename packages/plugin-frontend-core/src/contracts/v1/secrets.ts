/**
 * Presence-only secret handles and the write-only secret submission protocol.
 *
 * A browser never receives a secret, and never receives a digest or fingerprint of one: either
 * would be an equality or offline-guessing oracle. A handle says only whether a value is set.
 *
 * @module
 */

/** The sentinel every redacted secret handle carries. */
export const REDACTED_SECRET_SENTINEL = '__NS_REDACTED_SECRET__' as const;

/**
 * The browser-visible stand-in for a secret: exactly three fields, none derived from the secret's
 * value.
 */
export interface RedactedSecretHandle {
  /** Brand marking the object as a secret handle. */
  readonly __nsSecretHandle: true;
  /** Always {@linkcode REDACTED_SECRET_SENTINEL}. */
  readonly sentinel: typeof REDACTED_SECRET_SENTINEL;
  /** Whether a value is stored. */
  readonly isSet: boolean;
}

/**
 * Create a frozen presence-only handle. It takes a boolean, not the secret, so no secret material
 * can reach the handle.
 *
 * @param isSet Whether a value is stored.
 * @returns A frozen {@linkcode RedactedSecretHandle}.
 *
 * @example Redact a stored token
 * ```ts
 * import { createRedactedSecretHandle } from '@netscript/plugin-frontend-core';
 *
 * const storedToken: string | undefined = 'example-value';
 * const handle = createRedactedSecretHandle(storedToken !== undefined && storedToken.length > 0);
 * console.log(JSON.stringify(handle));
 * // {"__nsSecretHandle":true,"sentinel":"__NS_REDACTED_SECRET__","isSet":true}
 * ```
 */
export function createRedactedSecretHandle(isSet: boolean): RedactedSecretHandle {
  return Object.freeze({
    __nsSecretHandle: true,
    sentinel: REDACTED_SECRET_SENTINEL,
    isSet,
  });
}

const HANDLE_KEYS: readonly string[] = ['__nsSecretHandle', 'isSet', 'sentinel'];

/**
 * Report whether `value` is exactly a presence-only handle: a plain object with exactly the three
 * handle fields, correctly typed, and nothing else. A handle-shaped object carrying any extra
 * property, enumerable or not (a digest, a fingerprint, a smuggled value), is rejected.
 *
 * @param value Any value about to cross a serialization boundary.
 * @returns `true` only for an exact presence-only handle.
 */
export function isRedactedSecretHandle(value: unknown): value is RedactedSecretHandle {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) return false;
  const keys = Reflect.ownKeys(value);
  if (keys.length !== HANDLE_KEYS.length) return false;
  if (!keys.every((key) => typeof key === 'string' && HANDLE_KEYS.includes(key))) return false;
  return Reflect.get(value, '__nsSecretHandle') === true &&
    Reflect.get(value, 'sentinel') === REDACTED_SECRET_SENTINEL &&
    typeof Reflect.get(value, 'isSet') === 'boolean';
}

/** Every {@linkcode SecretFieldSubmission} mode. */
export const SECRET_FIELD_SUBMISSION_MODES = [
  'keep',
  'replace',
  'clear',
  'unset',
  'invalid',
] as const;

/**
 * Server-side interpretation of a write-only secret field, the union
 * `resolveSecretFieldSubmission` from `@netscript/fresh-ui/interactive` returns.
 *
 * - `keep`: preserve the stored secret.
 * - `replace`: store `value`. Servers reject a value that echoes {@linkcode REDACTED_SECRET_SENTINEL}.
 * - `clear`: delete the stored secret; only an explicit clear produces it.
 * - `unset`: no secret was stored and none is submitted.
 * - `invalid`: the submission conflicts with itself; fail closed.
 */
export type SecretFieldSubmission =
  | {
    /** Preserve the stored secret. */
    readonly mode: 'keep';
  }
  | {
    /** Store a new secret. */
    readonly mode: 'replace';
    /** The new secret value. */
    readonly value: string;
  }
  | {
    /** Delete the stored secret. */
    readonly mode: 'clear';
  }
  | {
    /** Keep the field absent. */
    readonly mode: 'unset';
  }
  | {
    /** Reject the submission. */
    readonly mode: 'invalid';
    /** Why the submission was rejected. */
    readonly reason: string;
  };
