# `@netscript/push-webpush`

Sovereign W3C Web Push adapter for `@netscript/plugin-notifications-core` implementing:

- **RFC 8291** `aes128gcm` message encryption (pure WebCrypto `crypto.subtle` ECDH P-256 +
  HKDF-SHA-256 + AES-128-GCM, verified byte-for-byte against RFC 8291 Appendix A)
- **RFC 8292** ES256 VAPID key generation, import, signing, and `(aud, keyVersion)` JWT caching
- **RFC 8030** hardened HTTP push relay transport (`redirect: 'error'`, relay origin allowlist,
  `64 KiB` bounded response reads, `4096 B` encrypted wire body ceiling, `AbortSignal` deadlines)
- **Declarative Web Push** (`web_push: 8030`) payload serialization
- **Zero npm runtime dependencies** and full compatibility with scoped Deno `--allow-env` /
  `--allow-net` permissions.

## Basic Usage

```ts
import { createWebPushProvider, generateVapidKeyPair } from '@netscript/push-webpush';

const vapid = await generateVapidKeyPair();
const webpush = createWebPushProvider({
  publicKey: vapid.publicKey,
  privateKey: vapid.privateKey,
  subject: 'mailto:notifications@example.com',
  appOrigin: 'https://app.example.com',
  clock: { now: () => Temporal.Now.instant(), monotonicMs: () => performance.now() },
});
```

## Advanced Usage (Custom Allowlist & Direct RFC 8291 Encryption)

```ts
import { encryptWebPushPayload } from '@netscript/push-webpush/crypto';

const encrypted = await encryptWebPushPayload({
  plaintext: new TextEncoder().encode(
    JSON.stringify({
      web_push: 8030,
      notification: { title: 'Order ready', navigate: 'https://app.example.com/orders/42' },
    }),
  ),
  uaPublicBase64Url: '<subscriber-p256dh>',
  authSecretBase64Url: '<subscriber-auth>',
});
console.log(encrypted.contentEncoding, encrypted.byteLength);
```
