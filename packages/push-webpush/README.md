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

## Limits and failure modes

| Limit or HTTP status | Behavior / outcome |
| --- | --- |
| Encrypted wire body (`MAX_WEB_PUSH_WIRE_BYTES`) | Enforced at `4096` bytes (`DEFAULT_WEB_PUSH_RECORD_SIZE = 4096`); `encryptWebPushPayload` throws `RangeError` and HTTP `413` returns `payload_too_large`. |
| VAPID JWT lifetime (`MAX_VAPID_LIFETIME_SECONDS`) | Capped at `86_100` seconds; signed VAPID tokens are cached per origin (max 256 entries). |
| Response body & timeout | Bounded read at `MAX_WEBPUSH_RESPONSE_BYTES` with `DEFAULT_WEBPUSH_TIMEOUT_MS`; `3xx` redirects are blocked (`invalid_target`, `reasonCode: 'redirect_blocked'`). |
| `410` | Returns `unregistered` (`reasonCode: 'gone'`). |
| `404` | Returns `probation` (`reasonCode: 'apple_bad_path'` when the relay reports `badpath`, otherwise `'bare_404'`). |
| `401` / VAPID `403` / VAPID `400` | Returns `invalid_config` (`attribution: 'credential'`); subscription-scoped `403` returns `invalid_target` (`reasonCode: 'subscription_forbidden'`). |
| `429` | Returns `rate_limited` and parses `Retry-After` when present. |

## Permissions

- **Root `.`:** requires `--allow-net` for outbound HTTPS requests to subscriber push relay origins. Credentials are passed through options, so the package itself does not read environment variables or files.
- **`./crypto`:** runs in memory using WebCrypto and requires no Deno permissions.
- **`./testing`:** conformance harnesses bind loopback mock push relays and require `--allow-net`.

## Docs

- **API docs on JSR:**
  [jsr.io/@netscript/push-webpush/doc](https://jsr.io/@netscript/push-webpush/doc)

## License

Apache-2.0. See [LICENSE](https://github.com/rickylabs/netscript/blob/main/LICENSE).
