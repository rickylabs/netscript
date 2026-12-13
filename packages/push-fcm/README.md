# `@netscript/push-fcm`

Firebase Cloud Messaging (FCM) HTTP v1 push provider adapter for `@netscript/plugin-notifications-core`
(superseding `#2398`).

- **Pure WebCrypto RS256 OAuth2:** Signs Google service-account PKCS#8 private keys using
  `crypto.subtle` (`RSASSA-PKCS1-v1_5` + SHA-256), exchanges for bearer access tokens with
  single-flight coalescing and 300 s early refresh, and carries **zero npm runtime dependencies**.
- **Discriminated `FcmTargetAddress`:** Supports both `{ kind: 'token', token }` and
  `{ kind: 'fid', fid }`.
- **Cross-Platform Expiry Parity:** Stamps `android.ttl`, `webpush.headers.TTL`, and
  `apns.headers['apns-expiration']` from the same immutable deadline, and configures
  `apns-priority: '5'` + `content-available: 1` for silent data-only pushes.
- **Error-Code-First Precedence:** Evaluates `error.details[].errorCode` before HTTP status
  (`UNREGISTERED`, `SENDER_ID_MISMATCH`, `THIRD_PARTY_AUTH_ERROR`, `INVALID_ARGUMENT`,
  `QUOTA_EXCEEDED`, `UNAVAILABLE`, `INTERNAL`) with single forced OAuth refresh on OAuth `401`.

## Basic Usage

```ts
import { createFcmProvider } from '@netscript/push-fcm';

const fcm = createFcmProvider({
  credentials: {
    projectId: 'my-firebase-project',
    clientEmail: 'push-bot@my-firebase-project.iam.gserviceaccount.com',
    privateKeyPem: Deno.env.get('FCM_PRIVATE_KEY_PEM') ?? '',
    privateKeyId: 'key-v1',
  },
  appOrigin: 'https://app.example.com',
  clock: { now: () => Temporal.Now.instant(), monotonicMs: () => performance.now() },
});
```

## Advanced Usage (Validating `token` and `fid` Addresses)

```ts
import type { FcmTargetAddress } from '@netscript/push-fcm';

const fidTarget: FcmTargetAddress = {
  kind: 'fid',
  fid: 'cFidExample1234567890',
};
const validation = await fcm.validateUnknownAddress(fidTarget);
console.log(validation.valid);
```
