/**
 * Presence-only secret handles and the write-only secret submission protocol.
 *
 * A browser never receives a secret, and never receives a digest or fingerprint of one: either
 * would be an equality or offline-guessing oracle. A handle says only whether a value is set.
 *
 * @module
 */

import { ContributionContractError } from '@netscript/devtools-core';

/**
 * The sentinel every redacted secret handle carries.
 *
 * @example Reject a submission that echoes the sentinel
 * ```ts
 * import { REDACTED_SECRET_SENTINEL } from '@netscript/plugin-frontend-core';
 *
 * const submitted: string = '__NS_REDACTED_SECRET__';
 * console.log(submitted === REDACTED_SECRET_SENTINEL ? 'keep' : 'replace'); // keep
 * ```
 */
export const REDACTED_SECRET_SENTINEL = '__NS_REDACTED_SECRET__' as const;

/**
 * The browser-visible stand-in for a secret: exactly three fields, none derived from the secret's
 * value.
 *
 * @example A presence-only handle
 * ```ts
 * import { createRedactedSecretHandle, type RedactedSecretHandle } from '@netscript/plugin-frontend-core';
 *
 * const handle: RedactedSecretHandle = createRedactedSecretHandle(false);
 * console.log(handle.isSet); // false
 * ```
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
 * can reach the handle. Any other input is rejected with a fixed message that never echoes it.
 *
 * @param isSet Whether a value is stored.
 * @returns A frozen {@linkcode RedactedSecretHandle}.
 * @throws {TypeError} When `isSet` is not a boolean primitive.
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
  if (typeof isSet !== 'boolean') throw new TypeError('isSet must be a boolean');
  return Object.freeze({
    __nsSecretHandle: true,
    sentinel: REDACTED_SECRET_SENTINEL,
    isSet,
  });
}

const HANDLE_KEYS: readonly string[] = ['__nsSecretHandle', 'isSet', 'sentinel'];

/**
 * Report whether `value` is exactly a presence-only handle: a plain object whose own properties
 * are exactly the three handle fields, each an enumerable data property with the right value.
 * Accessors are rejected without being invoked. A handle-shaped object carrying any extra
 * property, enumerable or not (a digest, a fingerprint, a smuggled value), is rejected.
 *
 * @param value Any value about to cross a serialization boundary.
 * @returns `true` only for an exact presence-only handle.
 *
 * @example Reject a handle that smuggles a digest
 * ```ts
 * import { createRedactedSecretHandle, isRedactedSecretHandle } from '@netscript/plugin-frontend-core';
 *
 * const handle = createRedactedSecretHandle(true);
 * console.log(isRedactedSecretHandle(handle)); // true
 * console.log(isRedactedSecretHandle({ ...handle, digest: 'sha256:00' })); // false
 * ```
 */
export function isRedactedSecretHandle(value: unknown): value is RedactedSecretHandle {
  return readHandlePresence(value) !== undefined;
}

/**
 * Re-create a received handle as a fresh, frozen, canonical handle before serializing it. The
 * received object is never serialized itself, so later mutation or extra state on it cannot
 * cross the boundary.
 *
 * @param value A value that should be an exact presence-only handle.
 * @returns A fresh frozen handle with the same `isSet`.
 * @throws {TypeError} With a fixed message, never echoing `value`, when it is not an exact handle.
 *
 * @example Serialize a canonical copy
 * ```ts
 * import { REDACTED_SECRET_SENTINEL, snapshotRedactedSecretHandle } from '@netscript/plugin-frontend-core';
 *
 * const received = { __nsSecretHandle: true, sentinel: REDACTED_SECRET_SENTINEL, isSet: false };
 * console.log(JSON.stringify(snapshotRedactedSecretHandle(received)));
 * // {"__nsSecretHandle":true,"sentinel":"__NS_REDACTED_SECRET__","isSet":false}
 * ```
 */
export function snapshotRedactedSecretHandle(value: unknown): RedactedSecretHandle {
  const isSet = readHandlePresence(value);
  if (isSet === undefined) throw new TypeError('value is not an exact redacted secret handle');
  return createRedactedSecretHandle(isSet);
}

/** The handle's `isSet` when `value` is an exact handle; `undefined` otherwise. Never runs getters. */
function readHandlePresence(value: unknown): boolean | undefined {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined;
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) return undefined;
  const keys = Reflect.ownKeys(value);
  if (keys.length !== HANDLE_KEYS.length) return undefined;
  const fields = new Map<string, unknown>();
  for (const key of keys) {
    if (typeof key !== 'string' || !HANDLE_KEYS.includes(key)) return undefined;
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (descriptor === undefined || !('value' in descriptor) || !descriptor.enumerable) {
      return undefined;
    }
    fields.set(key, descriptor.value);
  }
  if (fields.get('__nsSecretHandle') !== true) return undefined;
  if (fields.get('sentinel') !== REDACTED_SECRET_SENTINEL) return undefined;
  const isSet = fields.get('isSet');
  return typeof isSet === 'boolean' ? isSet : undefined;
}

const SECRET_METADATA_KEY_PATTERN =
  /(?:(?:^|[_-])?(?:password|passwd|secret|api[_-]?key|api[_-]?token|private[_-]?key|access[_-]?token|refresh[_-]?token|bearer[_-]?token|auth[_-]?token|session[_-]?token|id[_-]?token|proxy[_-]?authorization)$|^authorization$|^set[_-]?cookie$|^cookie$|^token$)/i;

const SECRET_METADATA_VALUE_PATTERN =
  /(?:^|[\s=:,"'({\[])(?:sk-[A-Za-z0-9_-]{16,}|ghp_[A-Za-z0-9]{20,}|gho_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|AKIA[0-9A-Z]{16}|xox[baprs]-[A-Za-z0-9-]{10,}|[Bb][Ee][Aa][Rr][Ee][Rr]\s+[A-Za-z0-9._~+/=-]{16,}|eyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}|-----BEGIN [A-Z ]*PRIVATE KEY-----)/;

const SAFE_METADATA_SEGMENT_RE = /^[A-Za-z0-9._-]{1,40}$/;
const HEX_SECRET_SEGMENT_RE = /^[A-Fa-f0-9]{24,}$/;

function sanitizeMetadataSegment(segment: string): string {
  if (
    SECRET_METADATA_VALUE_PATTERN.test(segment) ||
    !SAFE_METADATA_SEGMENT_RE.test(segment) ||
    HEX_SECRET_SEGMENT_RE.test(segment)
  ) {
    return '<redacted>';
  }
  return segment;
}

function formatSafeMetadataPath(segments: readonly string[]): string {
  if (segments.length === 0) return '';
  return `/${segments.map(sanitizeMetadataSegment).join('/')}`;
}

function ownDataProperty(value: object, key: string): unknown {
  const descriptor = Object.getOwnPropertyDescriptor(value, key);
  return descriptor !== undefined && 'value' in descriptor ? descriptor.value : undefined;
}

/**
 * Assert fail-closed that contribution metadata contains no unredacted secret values, secret-shaped
 * property keys, sensitive credential fields, unredacted wrappers, or malformed secret handles.
 *
 * Exact presence-only {@linkcode RedactedSecretHandle} objects (verified via
 * {@linkcode isRedactedSecretHandle}) pass cleanly. Any handle carrying smuggled extra fields
 * (enumerable, non-enumerable, or symbol), accessors, unredacted sensitive keys, or raw
 * secret-shaped keys or strings throws {@linkcode ContributionContractError} (`'invalid-contribution'`)
 * without echoing secret values or secret-shaped key names.
 *
 * @param value Metadata value to inspect recursively (cycle-safe, getter-safe).
 * @param subject Contribution or plugin identifier named in errors.
 * @throws {ContributionContractError} With code `'invalid-contribution'` on any secret violation.
 * @example Accept exact redacted handles and reject raw secrets
 * ```ts
 * import {
 *   assertNoUnredactedMetadataSecrets,
 *   createRedactedSecretHandle,
 * } from '@netscript/plugin-frontend-core';
 *
 * assertNoUnredactedMetadataSecrets({ apiKey: createRedactedSecretHandle(true) }, 'catalog');
 * ```
 */
export function assertNoUnredactedMetadataSecrets(value: unknown, subject?: string): void {
  const prefix = subject ? `"${subject}" ` : '';
  const seen = new WeakSet<object>();

  function fail(message: string): never {
    throw new ContributionContractError('invalid-contribution', `${prefix}${message}`, subject);
  }

  const walk = (node: unknown, segments: readonly string[]): void => {
    if (node === null || node === undefined) return;
    if (typeof node === 'string') {
      if (SECRET_METADATA_VALUE_PATTERN.test(node)) {
        fail(`unredacted secret-shaped value blocked at "${formatSafeMetadataPath(segments)}"`);
      }
      return;
    }
    if (typeof node !== 'object') return;
    if (seen.has(node)) return;
    seen.add(node);

    if (isRedactedSecretHandle(node)) return;

    if (Array.isArray(node)) {
      for (const key of Reflect.ownKeys(node)) {
        if (typeof key !== 'string') {
          fail(`symbol metadata property blocked at "${formatSafeMetadataPath(segments)}"`);
        }
        if (key === 'length') continue;
        if (SECRET_METADATA_VALUE_PATTERN.test(key)) {
          fail(
            `unredacted secret-shaped key blocked at "${
              formatSafeMetadataPath([...segments, '<redacted>'])
            }"`,
          );
        }
        const descriptor = Object.getOwnPropertyDescriptor(node, key);
        if (descriptor === undefined || !('value' in descriptor)) {
          const safeKey = sanitizeMetadataSegment(key);
          fail(
            `accessor property "${safeKey}" blocked at "${
              formatSafeMetadataPath([...segments, key])
            }"`,
          );
        }
        const child = descriptor.value;
        const nextSegments = [...segments, key];
        if (SECRET_METADATA_KEY_PATTERN.test(key)) {
          const isSafeEmpty = child === null || child === undefined || child === '';
          if (!isSafeEmpty && !isRedactedSecretHandle(child)) {
            const safeKey = sanitizeMetadataSegment(key);
            fail(
              `unredacted secret field "${safeKey}" blocked at "${
                formatSafeMetadataPath(nextSegments)
              }"`,
            );
          }
        }
        walk(child, nextSegments);
      }
      return;
    }

    if (
      Object.hasOwn(node, '__nsSecretHandle') ||
      ownDataProperty(node, 'sentinel') === REDACTED_SECRET_SENTINEL ||
      ownDataProperty(node, 'kind') === 'redacted-secret'
    ) {
      fail(`malformed redacted secret handle blocked at "${formatSafeMetadataPath(segments)}"`);
    }
    if (
      ownDataProperty(node, '__secret') === true ||
      ownDataProperty(node, 'redacted') === false
    ) {
      fail(`unredacted secret wrapper blocked at "${formatSafeMetadataPath(segments)}"`);
    }

    for (const key of Reflect.ownKeys(node)) {
      if (typeof key !== 'string') {
        fail(`symbol metadata property blocked at "${formatSafeMetadataPath(segments)}"`);
      }
      if (SECRET_METADATA_VALUE_PATTERN.test(key)) {
        fail(
          `unredacted secret-shaped key blocked at "${
            formatSafeMetadataPath([...segments, '<redacted>'])
          }"`,
        );
      }
      const descriptor = Object.getOwnPropertyDescriptor(node, key);
      if (descriptor === undefined || !('value' in descriptor)) {
        const safeKey = sanitizeMetadataSegment(key);
        fail(
          `accessor property "${safeKey}" blocked at "${
            formatSafeMetadataPath([...segments, key])
          }"`,
        );
      }
      const child = descriptor.value;
      const nextSegments = [...segments, key];
      if (SECRET_METADATA_KEY_PATTERN.test(key)) {
        const isSafeEmpty = child === null || child === undefined || child === '';
        if (!isSafeEmpty && !isRedactedSecretHandle(child)) {
          const safeKey = sanitizeMetadataSegment(key);
          fail(
            `unredacted secret field "${safeKey}" blocked at "${
              formatSafeMetadataPath(nextSegments)
            }"`,
          );
        }
      }
      walk(child, nextSegments);
    }
  };

  walk(value, []);
}

/**
 * Every {@linkcode SecretFieldSubmission} mode.
 *
 * @example List the submission modes
 * ```ts
 * import { SECRET_FIELD_SUBMISSION_MODES } from '@netscript/plugin-frontend-core';
 *
 * console.log(SECRET_FIELD_SUBMISSION_MODES.join(', ')); // keep, replace, clear, unset, invalid
 * ```
 */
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
 *
 * @example Apply a submission to a stored secret
 * ```ts
 * import type { SecretFieldSubmission } from '@netscript/plugin-frontend-core';
 *
 * function apply(stored: string | undefined, submission: SecretFieldSubmission): string | undefined {
 *   if (submission.mode === 'replace') return submission.value;
 *   if (submission.mode === 'clear' || submission.mode === 'unset') return undefined;
 *   if (submission.mode === 'invalid') throw new Error(submission.reason);
 *   return stored;
 * }
 * console.log(apply('old', { mode: 'keep' })); // old
 * ```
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
