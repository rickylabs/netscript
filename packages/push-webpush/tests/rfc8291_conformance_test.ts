import { assert, assertEquals, assertRejects } from '@std/assert';
import { RFC8291_APPENDIX_A_VECTOR } from '@netscript/plugin-notifications-core/testing';
import {
  createVapidHeaderCache,
  decodeBase64Url,
  decryptWebPushPayload,
  encodeBase64Url,
  encryptWebPushPayload,
  generateVapidKeyPair,
  importVapidCredentials,
  signVapidAuthorizationHeader,
  validateVapidSubject,
  validateWebPushSubscriptionKeys,
  verifyVapidAuthorizationHeader,
} from '../src/crypto/mod.ts';

async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const buf = new Uint8Array(new ArrayBuffer(bytes.byteLength));
  buf.set(bytes);
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', buf));
  return Array.from(digest).map((b) => b.toString(16).padStart(2, '0')).join('');
}

Deno.test('RFC 8291 Appendix A: byte-for-byte 144-byte ciphertext & SHA-256 conformance match', async () => {
  const v = RFC8291_APPENDIX_A_VECTOR;
  const asPubBytes = decodeBase64Url(v.asPublicKeyB64Url);
  const asPrivBytes = decodeBase64Url(v.asPrivateKeyB64Url);
  const saltBytes = decodeBase64Url(v.saltB64Url);

  // Import Application Server private key via JWK (P-256 ECDH)
  const asPrivateKey = await crypto.subtle.importKey(
    'jwk',
    {
      kty: 'EC',
      crv: 'P-256',
      x: encodeBase64Url(asPubBytes.slice(1, 33)),
      y: encodeBase64Url(asPubBytes.slice(33, 65)),
      d: encodeBase64Url(asPrivBytes),
      ext: false,
    },
    { name: 'ECDH', namedCurve: 'P-256' },
    false,
    ['deriveBits'],
  );

  const encrypted = await encryptWebPushPayload({
    plaintext: new TextEncoder().encode(v.plaintext),
    uaPublicBase64Url: v.uaPublicKeyB64Url,
    authSecretBase64Url: v.authSecretB64Url,
    recordSize: 4096,
    deterministic: {
      salt: saltBytes,
      asPrivateKey,
      asPublicBytes: asPubBytes,
    },
  });

  assertEquals(encrypted.byteLength, 144);
  assertEquals(encrypted.body.byteLength, v.expectedWireByteLength);
  assertEquals(await sha256Hex(encrypted.body), v.expectedWireSha256Hex);

  // Also verify decryptWebPushPayload recovers the exact RFC 8291 Appendix A plaintext
  const uaPubBytes = decodeBase64Url(v.uaPublicKeyB64Url);
  const uaPrivBytes = decodeBase64Url(v.uaPrivateKeyB64Url);
  const uaPrivateKey = await crypto.subtle.importKey(
    'jwk',
    {
      kty: 'EC',
      crv: 'P-256',
      x: encodeBase64Url(uaPubBytes.slice(1, 33)),
      y: encodeBase64Url(uaPubBytes.slice(33, 65)),
      d: encodeBase64Url(uaPrivBytes),
      ext: false,
    },
    { name: 'ECDH', namedCurve: 'P-256' },
    false,
    ['deriveBits'],
  );
  const decrypted = await decryptWebPushPayload({
    body: encrypted.body,
    uaPrivateKey,
    uaPublicBytes: uaPubBytes,
    authSecretBytes: decodeBase64Url(v.authSecretB64Url),
  });
  assertEquals(new TextDecoder().decode(decrypted), v.plaintext);
});

Deno.test('RFC 8291: randomized round-trip, tamper rejection & exact 4096-byte wire ceiling', async () => {
  const uaPair = await crypto.subtle.generateKey(
    { name: 'ECDH', namedCurve: 'P-256' },
    true,
    ['deriveBits'],
  );
  const uaPubBytes = new Uint8Array(await crypto.subtle.exportKey('raw', uaPair.publicKey));
  const authBytes = crypto.getRandomValues(new Uint8Array(16));

  const payload = new TextEncoder().encode(
    JSON.stringify({
      web_push: 8030,
      notification: { title: 'Hi', navigate: 'https://app.test/' },
    }),
  );
  const encrypted = await encryptWebPushPayload({
    plaintext: payload,
    uaPublicBase64Url: encodeBase64Url(uaPubBytes),
    authSecretBase64Url: encodeBase64Url(authBytes),
    paddingBytes: 12,
  });

  const roundTrip = await decryptWebPushPayload({
    body: encrypted.body,
    uaPrivateKey: uaPair.privateKey,
    uaPublicBytes: uaPubBytes,
    authSecretBytes: authBytes,
  });
  assertEquals(roundTrip, payload);

  // Flip 1 bit in ciphertext -> AES-GCM tag verification MUST reject
  const tampered = new Uint8Array(encrypted.body);
  tampered[tampered.length - 1] ^= 0x01;
  await assertRejects(() =>
    decryptWebPushPayload({
      body: tampered,
      uaPrivateKey: uaPair.privateKey,
      uaPublicBytes: uaPubBytes,
      authSecretBytes: authBytes,
    })
  );

  // Exact 4096-byte wire body ceiling: 86 header + 3993 plaintext + 1 delim + 16 tag = 4096 OK
  const maxOk = await encryptWebPushPayload({
    plaintext: new Uint8Array(3993),
    uaPublicBase64Url: encodeBase64Url(uaPubBytes),
    authSecretBase64Url: encodeBase64Url(authBytes),
  });
  assertEquals(maxOk.byteLength, 4096);

  // 3994 plaintext -> 4097 wire bytes MUST throw RangeError
  await assertRejects(
    () =>
      encryptWebPushPayload({
        plaintext: new Uint8Array(3994),
        uaPublicBase64Url: encodeBase64Url(uaPubBytes),
        authSecretBase64Url: encodeBase64Url(authBytes),
      }),
    RangeError,
    '4096',
  );
});

Deno.test('validateWebPushSubscriptionKeys: rejects off-curve P-256, compressed key, and bad auth lengths', async () => {
  // Valid key succeeds
  const pair = await crypto.subtle.generateKey(
    { name: 'ECDH', namedCurve: 'P-256' },
    true,
    ['deriveBits'],
  );
  const validPub = encodeBase64Url(
    new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey)),
  );
  const validAuth = encodeBase64Url(crypto.getRandomValues(new Uint8Array(16)));
  assertEquals(
    (await validateWebPushSubscriptionKeys({ p256dh: validPub, auth: validAuth })).valid,
    true,
  );

  // Off-curve 65-byte point (0x04 || 0x00*32 || 0x00*32) MUST be rejected via trial deriveBits!
  const offCurve = new Uint8Array(65);
  offCurve[0] = 0x04;
  offCurve[32] = 0x01;
  offCurve[64] = 0x01; // (1, 1) is NOT on P-256 (1^2 != 1^3 - 3 + b mod p)
  const offCurveRes = await validateWebPushSubscriptionKeys({
    p256dh: encodeBase64Url(offCurve),
    auth: validAuth,
  });
  assertEquals(offCurveRes.valid, false);

  // 33-byte compressed key rejected
  const compressed = new Uint8Array(33);
  compressed[0] = 0x02;
  assertEquals(
    (await validateWebPushSubscriptionKeys({
      p256dh: encodeBase64Url(compressed),
      auth: validAuth,
    })).valid,
    false,
  );

  // 15-byte & 17-byte auth secrets rejected
  assertEquals(
    (await validateWebPushSubscriptionKeys({
      p256dh: validPub,
      auth: encodeBase64Url(new Uint8Array(15)),
    })).valid,
    false,
  );
  assertEquals(
    (await validateWebPushSubscriptionKeys({
      p256dh: validPub,
      auth: encodeBase64Url(new Uint8Array(17)),
    })).valid,
    false,
  );
});

Deno.test('RFC 8292 VAPID: generate, import, sign, verify, subject check, and (aud, keyVersion) cache', async () => {
  const material = await generateVapidKeyPair();
  const creds = await importVapidCredentials({
    publicKey: material.publicKey,
    privateKey: material.privateKey,
    subject: 'mailto:ops@example.test',
    keyVersion: 'v2',
  });

  const now = Temporal.Instant.from('2026-06-15T10:00:00Z');
  const signed = await signVapidAuthorizationHeader({
    audience: 'https://fcm.googleapis.com',
    credentials: creds,
    now,
    lifetimeSeconds: 3600,
  });

  const verified = await verifyVapidAuthorizationHeader({
    authorizationHeader: signed.header,
    expectedAudience: 'https://fcm.googleapis.com',
    expectedPublicKeyBase64Url: material.publicKey,
    now,
  });
  assertEquals(verified.valid, true);
  assertEquals(verified.subject, 'mailto:ops@example.test');

  // Wrong audience fails verification
  const wrongAud = await verifyVapidAuthorizationHeader({
    authorizationHeader: signed.header,
    expectedAudience: 'https://evil.example.test',
    expectedPublicKeyBase64Url: material.publicKey,
    now,
  });
  assertEquals(wrongAud.valid, false);

  // Cache reuses token before 300s refresh margin, refreshes inside 300s margin
  const cache = createVapidHeaderCache(600);
  const h1 = await cache.getHeader('https://fcm.googleapis.com', creds, now);
  const h2 = await cache.getHeader('https://fcm.googleapis.com', creds, now.add({ seconds: 100 }));
  assertEquals(h1, h2, 'VAPID header must be cached within lifetime');
  const h3 = await cache.getHeader('https://fcm.googleapis.com', creds, now.add({ seconds: 350 }));
  assert(h3 !== h1, 'VAPID header must refresh inside 300s margin');

  // Mismatched VAPID public/private key pair MUST be rejected at import time
  const otherMaterial = await generateVapidKeyPair();
  await assertRejects(
    () =>
      importVapidCredentials({
        publicKey: material.publicKey,
        privateKey: otherMaterial.privateKey,
        subject: 'mailto:ops@example.test',
      }),
    TypeError,
    'matching P-256 key pair',
  );

  // Subject validation rejects http:// and embedded credentials
  let threw = false;
  try {
    validateVapidSubject('http://insecure.example.test');
  } catch {
    threw = true;
  }
  assert(threw);
});
