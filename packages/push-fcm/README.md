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

## Limits and failure modes

Typed FCM error codes from the JSON error payload take precedence over HTTP status fallback classification:

| Limit, FCM error code, or HTTP status | Behavior / outcome |
| --- | --- |
| Payload size (`MAX_FCM_PAYLOAD_BYTES`) | Enforced pre-handoff at `4096` bytes; larger payloads return `{ status: 'payload_too_large', maxBytes: 4096 }` before acquiring an OAuth2 token. |
| Response body (`MAX_FCM_RESPONSE_BYTES`) | Bounded read at `65_536` bytes (`DEFAULT_FCM_TIMEOUT_MS = 10_000` ms per HTTP call). |
| Token validation | `token` targets require 16 to 4096 non-whitespace characters; reserved FCM data keys (`from`, `message_type`, `notification`, `google*`, `gcm*`) are rejected pre-handoff. |
| `UNREGISTERED` | Returns `unregistered` (`reasonCode: 'UNREGISTERED'`) before HTTP status fallback. |
| `SENDER_ID_MISMATCH` / `INVALID_ARGUMENT` | Returns `invalid_target` (even when accompanied by HTTP `403` for `SENDER_ID_MISMATCH`). |
| `THIRD_PARTY_AUTH_ERROR`, or fallback `401` / `403` | Classified as `invalid_config` (`attribution: 'credential'`). |
| Fallback `404` (without `UNREGISTERED`) | Returns `probation` (`reasonCode: 'bare_404'`). |
| `QUOTA_EXCEEDED` or fallback `429` | Returns `rate_limited` with `retryAfter` floored to `MIN_FCM_QUOTA_BACKOFF_SECONDS`. |
| `UNAVAILABLE`, `INTERNAL`, or fallback `503` | Returns `transient_error`. |
| Fallback `500` / `502` / `504` | Returns `ambiguous_outcome` so callers do not blindly resend without reconciling. |

## Permissions

- **Root `.`:** requires `--allow-net` for Google OAuth2 (`oauth2.googleapis.com`) and FCM HTTP v1 (`fcm.googleapis.com`) endpoints. Credentials are passed through options, so the package itself does not read environment variables or files.
- **`./testing`:** conformance harnesses bind loopback mock HTTP endpoints and require `--allow-net`.

## Docs

- **API docs on JSR:**
  [jsr.io/@netscript/push-fcm/doc](https://jsr.io/@netscript/push-fcm/doc)

## License

Apache-2.0. See [LICENSE](https://github.com/rickylabs/netscript/blob/main/LICENSE).
