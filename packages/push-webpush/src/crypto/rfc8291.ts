/**
 * Pure WebCrypto RFC 8291 (`aes128gcm`) Web Push message encryption & decryption plus strict
 * on-curve P-256 subscription key verification.
 *
 * Verified byte-for-byte against RFC 8291 Appendix A (144-byte ciphertext + SHA-256 digest).
 *
 * @module
 */

import { concatBytes, decodeBase64Url, toCryptoBuffer } from './base64url.ts';

/** Standard RFC 8291 / RFC 8188 record size (`4096`). */
export const DEFAULT_WEB_PUSH_RECORD_SIZE: number = 4096;

/** Maximum encrypted Web Push wire body size in bytes per RFC 8291 §4 (`4096`). */
export const MAX_WEB_PUSH_WIRE_BYTES: number = 4096;

/** Fixed RFC 8188 + RFC 8291 `aes128gcm` header length (`16 salt + 4 rs + 1 idlen + 65 pub = 86`). */
export const AES128GCM_HEADER_BYTES: number = 86;

const TEXT_ENCODER = new TextEncoder();
const WEBPUSH_INFO_PREFIX = TEXT_ENCODER.encode('WebPush: info\0');
const CEK_INFO = TEXT_ENCODER.encode('Content-Encoding: aes128gcm\0');
const NONCE_INFO = TEXT_ENCODER.encode('Content-Encoding: nonce\0');

let cachedProbePrivateKeyPromise: Promise<CryptoKey> | null = null;

function getProbeEcdhPrivateKey(): Promise<CryptoKey> {
  if (!cachedProbePrivateKeyPromise) {
    cachedProbePrivateKeyPromise = crypto.subtle
      .generateKey({ name: 'ECDH', namedCurve: 'P-256' }, false, ['deriveBits'])
      .then((pair) => pair.privateKey);
  }
  return cachedProbePrivateKeyPromise;
}

/**
 * Validate a subscriber's `p256dh` public key and `auth` secret, including a real WebCrypto trial
 * `deriveBits` call so off-curve or compressed P-256 points are rejected at registration time.
 */
export async function validateWebPushSubscriptionKeys(keys: {
  /** Base64url-encoded 65-byte uncompressed P-256 public key (`0x04 || X || Y`). */
  readonly p256dh: string;
  /** Base64url-encoded 16-byte authentication secret. */
  readonly auth: string;
}): Promise<
  | {
    readonly valid: true;
    readonly uaPublicBytes: Uint8Array;
    readonly authSecretBytes: Uint8Array;
  }
  | { readonly valid: false; readonly reason: string }
> {
  let uaPublicBytes: Uint8Array;
  let authSecretBytes: Uint8Array;
  try {
    uaPublicBytes = decodeBase64Url(keys.p256dh);
    authSecretBytes = decodeBase64Url(keys.auth);
  } catch (err) {
    return {
      valid: false,
      reason: `Invalid base64url key material: ${err instanceof Error ? err.message : String(err)}`,
    };
  }

  if (uaPublicBytes.byteLength !== 65 || uaPublicBytes[0] !== 0x04) {
    return {
      valid: false,
      reason: 'p256dh must be a 65-byte uncompressed P-256 point starting with 0x04.',
    };
  }
  if (authSecretBytes.byteLength !== 16) {
    return {
      valid: false,
      reason: `auth secret must be exactly 16 bytes (got ${authSecretBytes.byteLength}).`,
    };
  }

  try {
    const publicKey = await crypto.subtle.importKey(
      'raw',
      toCryptoBuffer(uaPublicBytes),
      { name: 'ECDH', namedCurve: 'P-256' },
      false,
      [],
    );
    // Trial ECDH derivation forces the WebCrypto backend to validate the point is on P-256
    const probePriv = await getProbeEcdhPrivateKey();
    await crypto.subtle.deriveBits({ name: 'ECDH', public: publicKey }, probePriv, 256);
    return { valid: true, uaPublicBytes, authSecretBytes };
  } catch {
    return { valid: false, reason: 'p256dh is not a valid on-curve P-256 public key.' };
  }
}

async function hkdfDerive(
  ikmBytes: Uint8Array,
  saltBytes: Uint8Array,
  infoBytes: Uint8Array,
  lengthBytes: number,
): Promise<Uint8Array> {
  const hkdfKey = await crypto.subtle.importKey(
    'raw',
    toCryptoBuffer(ikmBytes),
    'HKDF',
    false,
    ['deriveBits'],
  );
  const bits = await crypto.subtle.deriveBits(
    {
      name: 'HKDF',
      hash: 'SHA-256',
      salt: toCryptoBuffer(saltBytes),
      info: toCryptoBuffer(infoBytes),
    },
    hkdfKey,
    lengthBytes * 8,
  );
  return new Uint8Array(bits);
}

/** Deterministic override inputs used exclusively for RFC 8291 Appendix A conformance testing. */
export interface Rfc8291DeterministicOverrides {
  /** Pre-supplied 16-byte random salt. */
  readonly salt: Uint8Array;
  /** Pre-supplied ephemeral Application Server ECDH P-256 private key. */
  readonly asPrivateKey: CryptoKey;
  /** Pre-supplied 65-byte uncompressed Application Server public key matching `asPrivateKey`. */
  readonly asPublicBytes: Uint8Array;
}

/** Input to {@linkcode encryptWebPushPayload}. */
export interface EncryptWebPushPayloadInput {
  /** Plaintext payload bytes (UTF-8 JSON or raw bytes). */
  readonly plaintext: Uint8Array;
  /** Subscriber base64url-encoded 65-byte uncompressed P-256 public key. */
  readonly uaPublicBase64Url: string;
  /** Subscriber base64url-encoded 16-byte authentication secret. */
  readonly authSecretBase64Url: string;
  /** Optional zero-byte padding length appended after the `0x02` delimiter (default `0`). */
  readonly paddingBytes?: number;
  /** Optional record size written into the RFC 8188 header (default `4096`). */
  readonly recordSize?: number;
  /** Optional deterministic salt and ephemeral keypair for RFC 8291 Appendix A verification. */
  readonly deterministic?: Rfc8291DeterministicOverrides;
}

/** Output of {@linkcode encryptWebPushPayload}. */
export interface EncryptedWebPushPayload {
  /** Complete RFC 8188 / RFC 8291 `aes128gcm` wire body (`header || ciphertext || tag`). */
  readonly body: Uint8Array;
  /** Content-Encoding header value (`'aes128gcm'`). */
  readonly contentEncoding: 'aes128gcm';
  /** Total wire body byte length. */
  readonly byteLength: number;
}

/**
 * Encrypt a plaintext payload using RFC 8291 (`aes128gcm`) with pure WebCrypto.
 *
 * Throws a `RangeError` if the resulting wire body exceeds {@linkcode MAX_WEB_PUSH_WIRE_BYTES} (`4096` bytes).
 */
export async function encryptWebPushPayload(
  input: EncryptWebPushPayloadInput,
): Promise<EncryptedWebPushPayload> {
  const paddingBytes = input.paddingBytes ?? 0;
  const recordSize = input.recordSize ?? DEFAULT_WEB_PUSH_RECORD_SIZE;
  if (!Number.isInteger(paddingBytes) || paddingBytes < 0) {
    throw new RangeError('paddingBytes must be a non-negative integer.');
  }
  if (!Number.isInteger(recordSize) || recordSize < 18 || recordSize > MAX_WEB_PUSH_WIRE_BYTES) {
    throw new RangeError(
      `recordSize must be an integer between 18 and ${MAX_WEB_PUSH_WIRE_BYTES}.`,
    );
  }

  const expectedWireLength = AES128GCM_HEADER_BYTES + input.plaintext.byteLength + 1 +
    paddingBytes + 16;
  if (expectedWireLength > MAX_WEB_PUSH_WIRE_BYTES) {
    throw new RangeError(
      `Encrypted Web Push wire body (${expectedWireLength} bytes) exceeds ${MAX_WEB_PUSH_WIRE_BYTES}-byte RFC 8291 limit.`,
    );
  }

  const uaPublicBytes = decodeBase64Url(input.uaPublicBase64Url);
  const authSecretBytes = decodeBase64Url(input.authSecretBase64Url);
  if (uaPublicBytes.byteLength !== 65 || uaPublicBytes[0] !== 0x04) {
    throw new TypeError('Invalid uaPublic key: expected 65-byte uncompressed P-256 point.');
  }
  if (authSecretBytes.byteLength !== 16) {
    throw new TypeError('Invalid authSecret: expected 16 bytes.');
  }

  const uaPublicKey = await crypto.subtle.importKey(
    'raw',
    toCryptoBuffer(uaPublicBytes),
    { name: 'ECDH', namedCurve: 'P-256' },
    false,
    [],
  );

  let asPrivateKey: CryptoKey;
  let asPublicBytes: Uint8Array;
  let salt: Uint8Array;

  if (input.deterministic) {
    if (input.deterministic.salt.byteLength !== 16) {
      throw new RangeError('Deterministic salt must be 16 bytes.');
    }
    if (input.deterministic.asPublicBytes.byteLength !== 65) {
      throw new RangeError('Deterministic asPublicBytes must be 65 bytes.');
    }
    asPrivateKey = input.deterministic.asPrivateKey;
    asPublicBytes = input.deterministic.asPublicBytes;
    salt = input.deterministic.salt;
  } else {
    const asKeyPair = await crypto.subtle.generateKey(
      { name: 'ECDH', namedCurve: 'P-256' },
      true,
      ['deriveBits'],
    );
    asPrivateKey = asKeyPair.privateKey;
    asPublicBytes = new Uint8Array(await crypto.subtle.exportKey('raw', asKeyPair.publicKey));
    salt = crypto.getRandomValues(new Uint8Array(16));
  }

  // 1. ECDH shared secret
  const ecdhSecret = new Uint8Array(
    await crypto.subtle.deriveBits({ name: 'ECDH', public: uaPublicKey }, asPrivateKey, 256),
  );

  // 2. RFC 8291 §3.3 IKM = HKDF-SHA-256(salt=auth_secret, IKM=ecdh_secret, info="WebPush: info\0" || ua_pub || as_pub, L=32)
  const keyInfo = concatBytes(WEBPUSH_INFO_PREFIX, uaPublicBytes, asPublicBytes);
  const ikm = await hkdfDerive(ecdhSecret, authSecretBytes, keyInfo, 32);

  // 3. RFC 8291 §3.4 CEK (16B) & NONCE (12B)
  const cekBytes = await hkdfDerive(ikm, salt, CEK_INFO, 16);
  const nonceBytes = await hkdfDerive(ikm, salt, NONCE_INFO, 12);

  // 4. Plaintext record: plaintext || 0x02 || 0x00 * paddingBytes
  const record = new Uint8Array(input.plaintext.byteLength + 1 + paddingBytes);
  record.set(input.plaintext, 0);
  record[input.plaintext.byteLength] = 0x02;

  const aesKey = await crypto.subtle.importKey(
    'raw',
    toCryptoBuffer(cekBytes),
    { name: 'AES-GCM' },
    false,
    ['encrypt'],
  );
  const ciphertext = new Uint8Array(
    await crypto.subtle.encrypt(
      { name: 'AES-GCM', iv: toCryptoBuffer(nonceBytes), tagLength: 128 },
      aesKey,
      toCryptoBuffer(record),
    ),
  );

  // 5. RFC 8188 header: salt (16) || rs (4 BE) || idlen (1 = 65) || as_public (65)
  const header = new Uint8Array(AES128GCM_HEADER_BYTES);
  header.set(salt, 0);
  const headerView = new DataView(header.buffer);
  headerView.setUint32(16, recordSize, false);
  header[20] = 65;
  header.set(asPublicBytes, 21);

  const body = concatBytes(header, ciphertext);
  return {
    body,
    contentEncoding: 'aes128gcm',
    byteLength: body.byteLength,
  };
}

/**
 * Decrypt an RFC 8291 (`aes128gcm`) wire body using the subscriber's private ECDH P-256 key and
 * 16-byte `auth` secret (used for loopback verification and UnifiedPush consumers).
 */
export async function decryptWebPushPayload(input: {
  /** Complete RFC 8188 / RFC 8291 wire body (`header || ciphertext || tag`). */
  readonly body: Uint8Array;
  /** Subscriber's ECDH P-256 private key. */
  readonly uaPrivateKey: CryptoKey;
  /** Subscriber's 65-byte uncompressed public key. */
  readonly uaPublicBytes: Uint8Array;
  /** Subscriber's 16-byte authentication secret. */
  readonly authSecretBytes: Uint8Array;
}): Promise<Uint8Array> {
  if (input.body.byteLength < AES128GCM_HEADER_BYTES + 17) {
    throw new RangeError('Encrypted Web Push body is too short.');
  }
  const salt = input.body.slice(0, 16);
  const idlen = input.body[20];
  if (idlen !== 65) {
    throw new RangeError(`Expected keyid length 65 in aes128gcm header, got ${idlen}.`);
  }
  const asPublicBytes = input.body.slice(21, 86);
  const ciphertext = input.body.slice(86);

  const asPublicKey = await crypto.subtle.importKey(
    'raw',
    toCryptoBuffer(asPublicBytes),
    { name: 'ECDH', namedCurve: 'P-256' },
    false,
    [],
  );
  const ecdhSecret = new Uint8Array(
    await crypto.subtle.deriveBits({ name: 'ECDH', public: asPublicKey }, input.uaPrivateKey, 256),
  );
  const keyInfo = concatBytes(WEBPUSH_INFO_PREFIX, input.uaPublicBytes, asPublicBytes);
  const ikm = await hkdfDerive(ecdhSecret, input.authSecretBytes, keyInfo, 32);
  const cekBytes = await hkdfDerive(ikm, salt, CEK_INFO, 16);
  const nonceBytes = await hkdfDerive(ikm, salt, NONCE_INFO, 12);

  const aesKey = await crypto.subtle.importKey(
    'raw',
    toCryptoBuffer(cekBytes),
    { name: 'AES-GCM' },
    false,
    ['decrypt'],
  );
  const decrypted = new Uint8Array(
    await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: toCryptoBuffer(nonceBytes), tagLength: 128 },
      aesKey,
      toCryptoBuffer(ciphertext),
    ),
  );

  // Strip trailing 0x00 padding and verify final 0x02 delimiter
  let end = decrypted.byteLength - 1;
  while (end >= 0 && decrypted[end] === 0x00) {
    end--;
  }
  if (end < 0 || decrypted[end] !== 0x02) {
    throw new Error('Invalid RFC 8188 record delimiter (expected 0x02).');
  }
  return decrypted.slice(0, end);
}
