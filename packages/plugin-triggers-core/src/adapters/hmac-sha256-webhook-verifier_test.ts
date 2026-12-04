import { assertEquals, assertNotStrictEquals, assertStrictEquals } from '@std/assert';
import {
  createHmacKeyCache,
  HMAC_KEY_CACHE_MAX_ENTRIES,
  signHmacSha256Hex,
} from '../domain/hmac-sha256.ts';
import { HmacSha256WebhookVerifier } from './hmac-sha256-webhook-verifier.ts';

async function webCryptoHmacHex(body: Uint8Array, secret: string): Promise<string> {
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const copy = new Uint8Array(body.byteLength);
  copy.set(body);
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', key, copy));
  return [...sig].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

Deno.test('HmacSha256WebhookVerifier validates signatures, normalizes headers, and preserves WebCrypto parity', async () => {
  const body = new TextEncoder().encode('{"event":"order.paid","id":"ord_123"}');
  const expectedHex = await webCryptoHmacHex(body, 'static-secret');
  assertStrictEquals(signHmacSha256Hex(body, 'static-secret'), expectedHex);

  const verifier = new HmacSha256WebhookVerifier({ secret: 'static-secret' });

  const prefixed = await verifier.verify({
    body,
    headers: new Headers({
      'x-netscript-signature': `  SHA256=${expectedHex.toUpperCase()} `,
      'x-idempotency-key': 'idem-1',
    }),
  });
  assertEquals(prefixed, { ok: true, idempotencyKey: 'idem-1' });

  const rawHex = await verifier.verify({
    body,
    headers: new Headers({
      'x-netscript-signature': expectedHex,
    }),
  });
  assertEquals(rawHex, { ok: true, idempotencyKey: undefined });
});

Deno.test('HmacSha256WebhookVerifier fails closed on missing, invalid, and malformed signatures', async () => {
  const body = new TextEncoder().encode('{"ok":true}');
  const expectedHex = signHmacSha256Hex(body, 'secret-1');
  const verifier = new HmacSha256WebhookVerifier({ secret: 'secret-1' });
  const noDefaultVerifier = new HmacSha256WebhookVerifier();

  assertEquals(
    await noDefaultVerifier.verify({ body, headers: new Headers() }),
    { ok: false, reason: 'missing-secret' },
  );
  assertEquals(
    await verifier.verify({ body, headers: new Headers() }),
    { ok: false, reason: 'missing-signature' },
  );
  assertEquals(
    await verifier.verify({
      body,
      headers: new Headers({ 'x-netscript-signature': 'sha256=' }),
    }),
    { ok: false, reason: 'invalid-signature' },
  );
  assertEquals(
    await verifier.verify({
      body,
      headers: new Headers({ 'x-netscript-signature': `${expectedHex.slice(0, 62)}zz` }),
    }),
    { ok: false, reason: 'invalid-signature' },
  );
  assertEquals(
    await verifier.verify({
      body,
      headers: new Headers({ 'x-netscript-signature': `${expectedHex}00` }),
    }),
    { ok: false, reason: 'invalid-signature' },
  );
  assertEquals(
    await verifier.verify({
      body: new TextEncoder().encode('{"ok":false}'),
      headers: new Headers({ 'x-netscript-signature': `sha256=${expectedHex}` }),
    }),
    { ok: false, reason: 'invalid-signature' },
  );
});

Deno.test('HmacSha256WebhookVerifier supports live secret rotation via per-request secret override', async () => {
  const body = new TextEncoder().encode('{"rotated":true}');
  const sigV1 = `sha256=${signHmacSha256Hex(body, 'secret-v1')}`;
  const sigV2 = `sha256=${signHmacSha256Hex(body, 'secret-v2')}`;

  const verifier = new HmacSha256WebhookVerifier({
    secret: 'secret-v1',
    signatureHeader: 'x-hub-signature-256',
  });

  assertEquals(
    await verifier.verify({
      body,
      headers: new Headers({ 'x-hub-signature-256': sigV1 }),
    }),
    { ok: true, idempotencyKey: undefined },
  );

  assertEquals(
    await verifier.verify({
      body,
      secret: 'secret-v2',
      headers: new Headers({ 'x-hub-signature-256': sigV2 }),
    }),
    { ok: true, idempotencyKey: undefined },
  );

  assertEquals(
    await verifier.verify({
      body,
      secret: 'secret-v2',
      headers: new Headers({ 'x-hub-signature-256': sigV1 }),
    }),
    { ok: false, reason: 'invalid-signature' },
  );
});

Deno.test('createHmacKeyCache enforces bounded LRU eviction across distinct secrets', () => {
  assertEquals(HMAC_KEY_CACHE_MAX_ENTRIES, 256);
  const cache = createHmacKeyCache(2);

  const keyA1 = cache.getKey('secret-a');
  const keyB = cache.getKey('secret-b');
  const keyA2 = cache.getKey('secret-a');
  assertStrictEquals(keyA1, keyA2);
  assertEquals(cache.size, 2);

  const keyC = cache.getKey('secret-c');
  assertEquals(cache.size, 2);
  assertNotStrictEquals(cache.getKey('secret-b'), keyB);
  assertStrictEquals(cache.getKey('secret-c'), keyC);

  cache.clear();
  assertEquals(cache.size, 0);
});
