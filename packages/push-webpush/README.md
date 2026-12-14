# @netscript/push-webpush

[![JSR](https://jsr.io/badges/@netscript/push-webpush)](https://jsr.io/@netscript/push-webpush)
[![CI](https://github.com/rickylabs/netscript/actions/workflows/ci.yml/badge.svg)](https://github.com/rickylabs/netscript/actions/workflows/ci.yml)
[![Docs](https://img.shields.io/badge/docs-rickylabs.github.io-blue)](https://rickylabs.github.io/netscript/)

**Sovereign W3C Web Push adapter for NetScript implementing RFC 8291 `aes128gcm` encryption,
RFC 8292 ES256 VAPID signing, Declarative Web Push, and hardened RFC 8030 transport.**

## Install

```bash
deno add jsr:@netscript/push-webpush@<version>
```

Pin `<version>` to match your workspace NetScript version.

## Quick example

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

## Advanced Usage (Direct RFC 8291 Encryption)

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

## Collapse keys & RFC 8030 `Topic`

- Contract `collapseKey` values up to 64 characters of `[A-Za-z0-9._:-]` are normalized via
  `normalizeWebPushTopic(collapseKey)` before setting the RFC 8030 `Topic` header. Keys already
  matching `^[A-Za-z0-9_-]{1,32}$` are sent verbatim; longer keys or keys containing `.` / `:` are
  mapped deterministically to a 32-character URL-safe base64url SHA-256 digest so pending pushes
  collapse reliably instead of being dropped.
- Per RFC 8030 §5.4, a `Topic` only replaces a pending message still queued at the push service; it
  does not recall or update a notification already displayed on the user's device.

## Docs

- **API docs on JSR:**
  [jsr.io/@netscript/push-webpush/doc](https://jsr.io/@netscript/push-webpush/doc)

## License

Apache-2.0 — see [LICENSE](https://github.com/rickylabs/netscript/blob/main/LICENSE).
