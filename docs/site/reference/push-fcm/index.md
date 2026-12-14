---
layout: layouts/base.vto
title: "@netscript/push-fcm"
description: Firebase Cloud Messaging (FCM) HTTP v1 push provider adapter for NetScript notifications.
templateEngine: [vento, md]
---

# `@netscript/push-fcm`

Firebase Cloud Messaging (FCM) HTTP v1 push provider adapter implementing
`@netscript/plugin-notifications-core`'s `PushProviderAdapter` with pure WebCrypto RS256 OAuth2
service-account signing, discriminated `token` / `fid` target addresses, cross-platform expiry
parity (`android.ttl`, `webpush.headers.TTL`, `apns-expiration`), and error-code-first response
classification with zero npm runtime dependencies.

## Sub-path exports

| Export | Entrypoint | Purpose |
| --- | --- | --- |
| `@netscript/push-fcm` | `./mod.ts` | Production `createFcmProvider`, `FcmTargetAddress`, `FcmServiceAccountCredentials`, and reserved data-key guards. |
| `@netscript/push-fcm/domain` | `./src/domain/mod.ts` | `FcmTargetAddressSchema`, `FcmErrorCode`, and FCM wire constants. |
| `@netscript/push-fcm/testing` | `./src/testing/mod.ts` | Test-only `createTestFcmProvider` targeting local loopback OAuth2 and FCM mock servers. |

## Related packages

- [`@netscript/plugin-notifications-core`](/reference/plugin-notifications-core/)
- [`@netscript/plugin-notifications`](/reference/plugin-notifications/)
- [`@netscript/push-webpush`](/reference/push-webpush/)
