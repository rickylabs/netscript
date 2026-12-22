/**
 * Order-preserving, colon-free key-part codec for kvdex index keys stored
 * through {@linkcode import('./denokv-bridge.ts').WatchableKvBridge}.
 *
 * kvdex v4 writes primitive index values (`string`, `number`, `boolean`,
 * `bigint`) directly as `Deno.KvKeyPart` segments under `__index_primary__`
 * and `__index_secondary__`. Portable `WatchableKv` adapters like
 * `RedisKvAdapter` serialize keys with `:` separators and coerce numeric
 * segments, while `MemoryKvAdapter` serializes keys with `JSON.stringify`
 * (which rejects `bigint` and loses `Uint8Array` identity).
 *
 * Encoding every segment after `__index_primary__` / `__index_secondary__`
 * into a tagged ASCII string eliminates separator collisions (e.g. `"team"` vs
 * `"team:red"`), prevents numeric coercion, avoids Redis glob syntax, and
 * preserves Deno KV's exact cross-type and numeric sort order under string
 * comparison. Non-index keys (including `__id__` document keys and direct
 * bridge keys) pass through unchanged.
 *
 * @module
 */

import type { KvKey } from '../types/common.ts';
import type { DenoKvKeyPart, DenoKvStrictKey } from './denokv-bridge.ts';

const KVDEX_ROOT = '__kvdex__';
const PRIMARY_INDEX_MARKER = '__index_primary__';
const SECONDARY_INDEX_MARKER = '__index_secondary__';

const ENCODED_PREFIX = '~';
const TAG_BYTES = '~a';
const TAG_STRING = '~b';
const TAG_BIGINT_NEG = '~cm';
const TAG_BIGINT_ZERO = '~cn';
const TAG_BIGINT_POS = '~cp';
const TAG_NUMBER = '~d';
const TAG_BOOL_FALSE = '~e0';
const TAG_BOOL_TRUE = '~e1';

const POS_ALPHABET = '0123456789abcdefz';
const NEG_ALPHABET = 'zfedcba9876543210';

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

/**
 * Return the index of the first kvdex index marker (`__index_primary__` or
 * `__index_secondary__`) within a `__kvdex__` key, or `-1` for non-index keys.
 */
function findKvdexIndexMarker(key: readonly unknown[]): number {
  if (key.length < 3 || key[0] !== KVDEX_ROOT) {
    return -1;
  }
  for (let i = 2; i < key.length; i++) {
    const part = key[i];
    if (part === PRIMARY_INDEX_MARKER || part === SECONDARY_INDEX_MARKER) {
      return i;
    }
  }
  return -1;
}

/**
 * Encode kvdex index key segments after `__index_primary__` /
 * `__index_secondary__` for safe storage across `WatchableKv` backends.
 * Non-index keys are returned untouched.
 */
export function encodeKvdexBridgeKey(key: DenoKvStrictKey): KvKey {
  const markerIdx = findKvdexIndexMarker(key);
  if (markerIdx === -1 || markerIdx + 1 >= key.length) {
    return key as KvKey;
  }
  const encoded: Deno.KvKeyPart[] = new Array(key.length);
  for (let i = 0; i <= markerIdx; i++) {
    encoded[i] = key[i];
  }
  for (let i = markerIdx + 1; i < key.length; i++) {
    encoded[i] = encodeKvdexKeyPart(key[i]);
  }
  return encoded;
}

/**
 * Decode kvdex index key segments produced by {@linkcode encodeKvdexBridgeKey}
 * back into their original `DenoKvKeyPart` values. Non-index keys pass through
 * unchanged.
 */
export function decodeKvdexBridgeKey(key: KvKey): DenoKvStrictKey {
  const markerIdx = findKvdexIndexMarker(key);
  if (markerIdx === -1 || markerIdx + 1 >= key.length) {
    return key as DenoKvStrictKey;
  }
  const decoded: DenoKvKeyPart[] = new Array(key.length);
  for (let i = 0; i <= markerIdx; i++) {
    decoded[i] = key[i] as DenoKvKeyPart;
  }
  for (let i = markerIdx + 1; i < key.length; i++) {
    const part = key[i];
    decoded[i] = typeof part === 'string' && part.startsWith(ENCODED_PREFIX)
      ? decodeKvdexKeyPart(part)
      : part as DenoKvKeyPart;
  }
  return decoded;
}

/**
 * Encode one `DenoKvKeyPart` into a colon-free, glob-free, non-numeric ASCII
 * string whose UTF-16 lexicographic order matches Deno KV's key-part order:
 * `Uint8Array` < `string` < `bigint` < `number` < `boolean`.
 */
export function encodeKvdexKeyPart(part: DenoKvKeyPart): string {
  if (part instanceof Uint8Array) {
    return TAG_BYTES + bytesToHex(part);
  }
  switch (typeof part) {
    case 'string':
      return TAG_STRING + bytesToHex(textEncoder.encode(part));
    case 'bigint':
      return encodeBigInt(part);
    case 'number':
      return TAG_NUMBER + encodeOrderedFloat64(part);
    case 'boolean':
      return part ? TAG_BOOL_TRUE : TAG_BOOL_FALSE;
    default:
      throw new TypeError(`Unsupported kvdex key part type: ${typeof part}`);
  }
}

/**
 * Decode a tagged ASCII string produced by {@linkcode encodeKvdexKeyPart} back
 * into its exact original `DenoKvKeyPart`.
 */
export function decodeKvdexKeyPart(encoded: string): DenoKvKeyPart {
  if (encoded.startsWith(TAG_BYTES)) {
    return hexToBytes(encoded.slice(TAG_BYTES.length));
  }
  if (encoded.startsWith(TAG_STRING)) {
    return textDecoder.decode(hexToBytes(encoded.slice(TAG_STRING.length)));
  }
  if (encoded === TAG_BIGINT_ZERO) {
    return 0n;
  }
  if (encoded.startsWith(TAG_BIGINT_POS)) {
    return decodePositiveBigInt(encoded.slice(TAG_BIGINT_POS.length));
  }
  if (encoded.startsWith(TAG_BIGINT_NEG)) {
    return -decodePositiveBigInt(flipBigIntAlphabet(encoded.slice(TAG_BIGINT_NEG.length)));
  }
  if (encoded.startsWith(TAG_NUMBER)) {
    return decodeOrderedFloat64(encoded.slice(TAG_NUMBER.length));
  }
  if (encoded === TAG_BOOL_FALSE) {
    return false;
  }
  if (encoded === TAG_BOOL_TRUE) {
    return true;
  }
  throw new TypeError(`Unrecognized encoded kvdex key part: ${encoded}`);
}

function bytesToHex(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i].toString(16).padStart(2, '0');
  }
  return out;
}

function hexToBytes(hex: string): Uint8Array {
  if (hex.length % 2 !== 0) {
    throw new TypeError(`Invalid hex length in encoded kvdex key part: ${hex.length}`);
  }
  const bytes = new Uint8Array(hex.length / 2);
  for (let i = 0; i < bytes.length; i++) {
    const byte = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
    if (Number.isNaN(byte)) {
      throw new TypeError('Invalid hex byte in encoded kvdex key part');
    }
    bytes[i] = byte;
  }
  return bytes;
}

function encodePositiveBigInt(value: bigint): string {
  const hex = value.toString(16);
  const lenDecimal = String(hex.length);
  return 'z'.repeat(lenDecimal.length - 1) + lenDecimal + hex;
}

function decodePositiveBigInt(encoded: string): bigint {
  let zCount = 0;
  while (zCount < encoded.length && encoded[zCount] === 'z') {
    zCount++;
  }
  const lenEnd = zCount + zCount + 1;
  const hexLen = Number.parseInt(encoded.slice(zCount, lenEnd), 10);
  if (!Number.isSafeInteger(hexLen) || hexLen < 1 || lenEnd + hexLen !== encoded.length) {
    throw new TypeError(`Invalid encoded bigint key part: ${encoded}`);
  }
  return BigInt(`0x${encoded.slice(lenEnd)}`);
}

function flipBigIntAlphabet(value: string): string {
  let out = '';
  for (let i = 0; i < value.length; i++) {
    const idx = POS_ALPHABET.indexOf(value[i]);
    if (idx === -1) {
      throw new TypeError(`Invalid character in encoded negative bigint: ${value[i]}`);
    }
    out += NEG_ALPHABET[idx];
  }
  return out;
}

function encodeBigInt(value: bigint): string {
  if (value === 0n) return TAG_BIGINT_ZERO;
  if (value > 0n) return TAG_BIGINT_POS + encodePositiveBigInt(value);
  return TAG_BIGINT_NEG + flipBigIntAlphabet(encodePositiveBigInt(-value));
}

function encodeOrderedFloat64(value: number): string {
  const buffer = new ArrayBuffer(8);
  const view = new DataView(buffer);
  if (Number.isNaN(value)) {
    // Canonical positive quiet NaN sorts after +Infinity, matching Deno KV.
    view.setBigUint64(0, 0x7ff8_0000_0000_0000n, false);
  } else {
    view.setFloat64(0, value, false);
  }
  const raw = view.getBigUint64(0, false);
  const ordered = (raw & 0x8000_0000_0000_0000n) !== 0n
    ? raw ^ 0xffff_ffff_ffff_ffffn
    : raw ^ 0x8000_0000_0000_0000n;
  return ordered.toString(16).padStart(16, '0');
}

function decodeOrderedFloat64(hex: string): number {
  if (hex.length !== 16) {
    throw new TypeError(`Invalid encoded float64 key part length: ${hex.length}`);
  }
  const ordered = BigInt(`0x${hex}`);
  const raw = (ordered & 0x8000_0000_0000_0000n) !== 0n
    ? ordered ^ 0x8000_0000_0000_0000n
    : ordered ^ 0xffff_ffff_ffff_ffffn;
  const buffer = new ArrayBuffer(8);
  const view = new DataView(buffer);
  view.setBigUint64(0, raw, false);
  return view.getFloat64(0, false);
}
