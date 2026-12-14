---
layout: layouts/base.vto
title: "@netscript/push-webpush"
description: Sovereign RFC 8030 / RFC 8291 / RFC 8292 W3C Web Push adapter for NetScript notifications.
templateEngine: [vento, md]
---

# `@netscript/push-webpush`

Sovereign W3C Web Push provider adapter implementing `@netscript/plugin-notifications-core`'s
`PushProviderAdapter` with pure WebCrypto (`crypto.subtle`) RFC 8291 `aes128gcm` encryption,
RFC 8292 ES256 VAPID signing, Declarative Web Push (`web_push: 8030`), and hardened RFC 8030 HTTP
relay transport with zero npm runtime dependencies.

## Sub-path exports

| Export | Entrypoint | Purpose |
| --- | --- | --- |
| `@netscript/push-webpush` | `./mod.ts` | Production `createWebPushProvider`, VAPID key generation/validation, relay allowlist constants, and `IpPinnedRelayTransport` contract. |
| `@netscript/push-webpush/crypto` | `./src/crypto/mod.ts` | Pure WebCrypto RFC 8291 `encryptWebPushPayload` / `decryptWebPushPayload` and RFC 8292 VAPID signing/verification + JWT cache. |
| `@netscript/push-webpush/domain` | `./src/domain/mod.ts` | `WebPushAddressSchema`, `DEFAULT_WEBPUSH_RELAY_ALLOWLIST`, and payload size constants. |
| `@netscript/push-webpush/testing` | `./src/testing/mod.ts` | Test-only `createTestWebPushProvider` permitting loopback mock relays while enforcing RFC 8291 and RFC 8292. |

## Related packages

- [`@netscript/plugin-notifications-core`](/reference/plugin-notifications-core/)
- [`@netscript/plugin-notifications`](/reference/plugin-notifications/)
- [`@netscript/push-fcm`](/reference/push-fcm/)
