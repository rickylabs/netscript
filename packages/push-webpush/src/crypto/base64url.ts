/**
 * Base64url encoding/decoding utilities for RFC 8291 & RFC 8292 Web Push cryptography.
 *
 * @module
 */

/** Encode bytes as unpadded RFC 4648 base64url. */
export function encodeBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
}

/** Decode an unpadded or padded RFC 4648 base64url string into bytes. */
export function decodeBase64Url(input: string): Uint8Array {
  if (!/^[A-Za-z0-9_-]+={0,2}$/.test(input)) {
    throw new TypeError('Invalid base64url characters.');
  }
  const normalized = input.replaceAll('-', '+').replaceAll('_', '/');
  const padLen = (4 - (normalized.length % 4)) % 4;
  const padded = normalized + '='.repeat(padLen);
  const binary = atob(padded);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

/** Concatenate multiple byte slices into a single contiguous `Uint8Array`. */
export function concatBytes(...chunks: readonly Uint8Array[]): Uint8Array {
  let total = 0;
  for (const chunk of chunks) total += chunk.length;
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.length;
  }
  return out;
}

/** Copy a byte slice into a standalone `ArrayBuffer`-backed `Uint8Array` for WebCrypto calls. */
export function toCryptoBuffer(bytes: Uint8Array): Uint8Array<ArrayBuffer> {
  const copy = new Uint8Array(new ArrayBuffer(bytes.byteLength));
  copy.set(bytes);
  return copy;
}
