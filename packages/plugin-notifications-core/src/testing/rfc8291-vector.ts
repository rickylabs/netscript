/**
 * RFC 8291 Appendix A exact 144-byte test vector plus pure-WebCrypto `aes128gcm` decryptor and
 * ES256 VAPID JWT verifier for conformance testing.
 *
 * Zero npm dependencies; runs strictly on WebCrypto (`crypto.subtle`).
 *
 * @module
 */

/** Canonical RFC 8291 Appendix A deterministic test vector (144-byte exact wire body). */
export const RFC8291_APPENDIX_A_VECTOR: Readonly<{
  readonly plaintext: string;
  readonly uaPrivateKeyB64Url: string;
  readonly uaPublicKeyB64Url: string;
  readonly asPrivateKeyB64Url: string;
  readonly asPublicKeyB64Url: string;
  readonly authSecretB64Url: string;
  readonly saltB64Url: string;
  readonly expectedWireByteLength: 144;
  readonly expectedWireSha256Hex:
    'f976e174457c5111a0b05234e648bc012cb1e2b37949afce4d7b1e84752953c7';
  readonly expectedCekB64Url: 'oIhVW04MRdy2XN9CiKLxTg';
}> = Object.freeze({
  plaintext: 'When I grow up, I want to be a watermelon',
  uaPrivateKeyB64Url: 'q1dXpw3UpT5VOmu_cf_v6ih07Aems3njxI-JWgLcM94',
  uaPublicKeyB64Url:
    'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4',
  asPrivateKeyB64Url: 'yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw',
  asPublicKeyB64Url:
    'BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8',
  authSecretB64Url: 'BTBZMqHH6r4Tts7J_aSIgg',
  saltB64Url: 'DGv6ra1nlYgDCS1FRnbzlw',
  expectedWireByteLength: 144,
  expectedWireSha256Hex: 'f976e174457c5111a0b05234e648bc012cb1e2b37949afce4d7b1e84752953c7',
  expectedCekB64Url: 'oIhVW04MRdy2XN9CiKLxTg',
});

/** Decode base64url (unpadded or padded) into bytes. */
export function decodeBase64Url(input: string): Uint8Array<ArrayBuffer> {
  const normalized = input.replaceAll('-', '+').replaceAll('_', '/');
  const pad = normalized.length % 4 === 0 ? '' : '='.repeat(4 - (normalized.length % 4));
  const binary = atob(normalized + pad);
  const out = new Uint8Array(new ArrayBuffer(binary.length));
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
  return out;
}

/** Encode bytes to unpadded base64url. */
export function encodeBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
}

function concatBytes(...parts: Uint8Array[]): Uint8Array<ArrayBuffer> {
  const total = parts.reduce((acc, p) => acc + p.length, 0);
  const out = new Uint8Array(new ArrayBuffer(total));
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

async function hkdfExtractAndExpand(
  salt: Uint8Array<ArrayBuffer>,
  ikm: Uint8Array<ArrayBuffer>,
  info: Uint8Array<ArrayBuffer>,
  length: number,
): Promise<Uint8Array<ArrayBuffer>> {
  const prkKey = await crypto.subtle.importKey(
    'raw',
    salt,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const prk = new Uint8Array(await crypto.subtle.sign('HMAC', prkKey, ikm));
  const expandKey = await crypto.subtle.importKey(
    'raw',
    prk,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const t1 = new Uint8Array(
    await crypto.subtle.sign('HMAC', expandKey, concatBytes(info, new Uint8Array([1]))),
  );
  return t1.slice(0, length);
}

/**
 * Independent pure-WebCrypto RFC 8291 `aes128gcm` decryptor for loopback receiver & vector tests.
 */
export async function decryptAes128GcmForTest(input: {
  readonly wireBody: Uint8Array;
  readonly uaPrivateKeyB64Url: string;
  readonly uaPublicKeyB64Url: string;
  readonly authSecretB64Url: string;
}): Promise<Uint8Array> {
  if (input.wireBody.length < 86 + 17) {
    throw new Error('aes128gcm wire body too short');
  }
  const salt = new Uint8Array(input.wireBody.slice(0, 16));
  const idlen = input.wireBody[20];
  if (idlen !== 65) {
    throw new Error(`Unexpected aes128gcm keyid length: ${idlen}`);
  }
  const asPublic = new Uint8Array(input.wireBody.slice(21, 86));
  const ciphertext = new Uint8Array(input.wireBody.slice(86));

  const uaPublic = decodeBase64Url(input.uaPublicKeyB64Url);
  const authSecret = decodeBase64Url(input.authSecretB64Url);

  const uaPrivKey = await crypto.subtle.importKey(
    'jwk',
    {
      kty: 'EC',
      crv: 'P-256',
      d: input.uaPrivateKeyB64Url,
      x: encodeBase64Url(uaPublic.slice(1, 33)),
      y: encodeBase64Url(uaPublic.slice(33, 65)),
    },
    { name: 'ECDH', namedCurve: 'P-256' },
    false,
    ['deriveBits'],
  );

  const asPubKey = await crypto.subtle.importKey(
    'raw',
    asPublic,
    { name: 'ECDH', namedCurve: 'P-256' },
    false,
    [],
  );

  const ecdhSecret = new Uint8Array(
    await crypto.subtle.deriveBits({ name: 'ECDH', public: asPubKey }, uaPrivKey, 256),
  );

  const enc = new TextEncoder();
  const keyInfo = concatBytes(enc.encode('WebPush: info\0'), uaPublic, asPublic);
  const ikm = await hkdfExtractAndExpand(authSecret, ecdhSecret, keyInfo, 32);
  const cek = await hkdfExtractAndExpand(
    salt,
    ikm,
    enc.encode('Content-Encoding: aes128gcm\0'),
    16,
  );
  const nonce = await hkdfExtractAndExpand(salt, ikm, enc.encode('Content-Encoding: nonce\0'), 12);

  const aesKey = await crypto.subtle.importKey('raw', cek, { name: 'AES-GCM' }, false, ['decrypt']);
  const padded = new Uint8Array(
    await crypto.subtle.decrypt({ name: 'AES-GCM', iv: nonce }, aesKey, ciphertext),
  );

  // Strip trailing 0x00 padding and final delimiter 0x02
  let end = padded.length - 1;
  while (end >= 0 && padded[end] === 0x00) end--;
  if (end < 0 || padded[end] !== 0x02) {
    throw new Error('Invalid RFC 8291 padding delimiter');
  }
  return padded.slice(0, end);
}

/** Verify an RFC 8292 `Authorization: vapid t=..., k=...` header via pure WebCrypto ES256. */
export async function verifyVapidAuthorizationForTest(input: {
  readonly authorizationHeader: string;
  readonly expectedOrigin: string;
  readonly expectedPublicKeyB64Url: string;
  readonly now: Temporal.Instant;
}): Promise<{ readonly aud: string; readonly exp: number; readonly sub: string }> {
  const match = /^vapid t=([^,]+),\s*k=([^\s]+)$/.exec(input.authorizationHeader.trim());
  if (!match) throw new Error('Invalid VAPID Authorization header format');
  const [, jwt, keyB64] = match;
  if (keyB64 !== input.expectedPublicKeyB64Url) {
    throw new Error('VAPID public key mismatch');
  }
  const parts = jwt.split('.');
  if (parts.length !== 3) throw new Error('Malformed VAPID JWT');
  const [headerB64, payloadB64, sigB64] = parts;
  const header = JSON.parse(new TextDecoder().decode(decodeBase64Url(headerB64))) as {
    readonly typ?: string;
    readonly alg?: string;
  };
  if (header.typ !== 'JWT' || header.alg !== 'ES256') {
    throw new Error('Invalid VAPID JWT header');
  }
  const payload = JSON.parse(new TextDecoder().decode(decodeBase64Url(payloadB64))) as {
    readonly aud?: string;
    readonly exp?: number;
    readonly sub?: string;
  };
  if (payload.aud !== input.expectedOrigin) {
    throw new Error(`VAPID aud mismatch: expected ${input.expectedOrigin}, got ${payload.aud}`);
  }
  const nowSec = Math.floor(input.now.epochMilliseconds / 1000);
  if (typeof payload.exp !== 'number' || payload.exp <= nowSec) {
    throw new Error('VAPID JWT expired');
  }
  const pubBytes = decodeBase64Url(keyB64);
  const verifyKey = await crypto.subtle.importKey(
    'raw',
    pubBytes,
    { name: 'ECDSA', namedCurve: 'P-256' },
    false,
    ['verify'],
  );
  const ok = await crypto.subtle.verify(
    { name: 'ECDSA', hash: 'SHA-256' },
    verifyKey,
    decodeBase64Url(sigB64),
    new TextEncoder().encode(`${headerB64}.${payloadB64}`),
  );
  if (!ok) throw new Error('VAPID ES256 signature verification failed');
  return { aud: payload.aud, exp: payload.exp, sub: payload.sub ?? '' };
}
