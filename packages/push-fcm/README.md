# @netscript/push-fcm

[![JSR](https://jsr.io/badges/@netscript/push-fcm)](https://jsr.io/@netscript/push-fcm)
[![CI](https://github.com/rickylabs/netscript/actions/workflows/ci.yml/badge.svg)](https://github.com/rickylabs/netscript/actions/workflows/ci.yml)
[![Docs](https://img.shields.io/badge/docs-rickylabs.github.io-blue)](https://rickylabs.github.io/netscript/)

**Firebase Cloud Messaging (FCM) HTTP v1 push provider adapter for NetScript with pure WebCrypto
RS256 OAuth2 signing, `token`/`fid` targets, and cross-platform expiry parity.**

## Install

```bash
deno add jsr:@netscript/push-fcm@<version>
```

Pin `<version>` to match your workspace NetScript version.

## Quick example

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
import type { FcmTargetAddress, RegisteredPushProvider } from '@netscript/push-fcm';

export async function validateFidAddress(fcm: RegisteredPushProvider): Promise<boolean> {
  const fidTarget: FcmTargetAddress = {
    kind: 'fid',
    fid: 'cFidExample1234567890',
  };
  const validation = await fcm.validateUnknownAddress(fidTarget);
  return validation.valid;
}
```

## Docs

- **API docs on JSR:**
  [jsr.io/@netscript/push-fcm/doc](https://jsr.io/@netscript/push-fcm/doc)

## License

Apache-2.0 — see [LICENSE](https://github.com/rickylabs/netscript/blob/main/LICENSE).
