---
layout: layouts/base.vto
title: Handle SDK errors with oRPC v2
description: Narrow contract errors with safe(), read HTTP status codes with getErrorHttpStatus(), handle protocol mismatches, and understand the SDK redirect guard.
templateEngine: [vento, md]
order: 108
---

# Handle SDK errors with oRPC v2

NetScript service clients separate **contract-declared business errors** (such as `NOT_FOUND`,
`VALIDATION_ERROR`, or `RATE_LIMITED`) from **transport and protocol failures** (such as network
errors, HTTP `426` version mismatches, or refused redirects). This guide shows how to narrow both
cleanly and how to write client and server error handling that stays compatible with oRPC v2.

## 1. Narrow declared errors, then inspect HTTP status

Wrap client calls with `safe()` from `@netscript/sdk/client` and read HTTP status codes through
`getErrorHttpStatus(error)` instead of accessing `error.status` directly:

```ts
import {
  createServiceClient,
  getErrorHttpStatus,
  safe,
} from '@netscript/sdk/client';
import { ordersContract } from '@app/contracts';

const orders = createServiceClient({
  contract: ordersContract,
  serviceName: 'orders',
});

export async function loadOrder(id: string) {
  const result = await safe(orders.get({ id }));
  if (result.isSuccess) return result.data;

  // 1. Contract-declared errors carry typed `code` and `data`.
  if (result.isDefined) {
    if (result.error.code === 'NOT_FOUND') {
      return null;
    }
    if (result.error.code === 'RATE_LIMITED') {
      throw new Error(`Retry in ${result.error.data.retryAfter}s`, { cause: result.error });
    }
    throw result.error;
  }

  // 2. Transport or protocol failures: use getErrorHttpStatus() instead of error.status.
  const status = getErrorHttpStatus(result.error);
  if (status === 426) {
    // RPC protocol mismatch during a rolling upgrade — prompt the client to reload or upgrade.
    throw new Error('Client upgrade required', { cause: result.error });
  }
  if (status === 503) {
    throw new Error('Orders service temporarily unavailable', { cause: result.error });
  }

  // `status` is undefined for network failures, aborts, or response-less transports.
  throw result.error;
}
```

The tuple returned by `safe()` is `[error, data, definedError, isSuccess]`. The third value is
the declared error object or `null`. Use the named `isDefined` property for a boolean check.

### Declare errors with and without a payload

Give each error a status and supply a data schema only for errors that carry a payload.

```ts
import { baseContract, defineContractErrors, SuccessSchema } from '@netscript/contracts';
import { z } from 'zod';

const inviteErrors = defineContractErrors({
  ALREADY_MEMBER: { status: 409 },
  QUOTA: { status: 429, data: z.object({ limit: z.number() }) },
});

export const invite = baseContract.errors(inviteErrors.definitions)
  .input(z.object({ name: z.string() }))
  .output(SuccessSchema);
```

After `result.isDefined`, switching on `result.error.code` narrows `data` to `undefined` for
`ALREADY_MEMBER` and to `{ limit: number }` for `QUOTA`. The SDK supplies the numeric HTTP
status from the response. The oRPC v2 wire error itself omits `status`.

### Why use `getErrorHttpStatus(error)`

`getErrorHttpStatus(error)` reads a direct status or follows the cause chain to a response.
It returns `undefined` if the failure has no HTTP response, as with a network timeout or abort.

## 2. Handle an RPC protocol mismatch

The 0.1.0 SDK sends `X-NetScript-RPC-Protocol: orpc-v2`. Upgrade the client and service
together. If you run both versions during a rollout, route each client to a compatible service.
The application API version in a URL such as `/api/rpc/v1/orders` stays independent of this header.

| Request to a matched RPC procedure | Response |
| --- | --- |
| `orpc-v2` | The handler processes the call. |
| Missing header or `orpc-v1` | HTTP 426 with `CLIENT_UPGRADE_REQUIRED`. The legacy envelope includes status 426. |
| Any other token | HTTP 426 with `CLIENT_PROTOCOL_UNSUPPORTED`. The v2 envelope omits the status field. |
| CORS preflight | With CORS configured, the server allows the protocol header on matched RPC paths. |

Enable browser access explicitly with `withCors()` or the standalone handler's `cors` option.
Add the protocol header to any proxy allowlist and preserve `Vary: X-NetScript-RPC-Protocol`
when caching RPC responses. OpenAPI, health and raw routes do not require this header.

The SDK sends POST by default. Only procedures with a declared GET or HEAD accept RPC reads
over GET. Use SameSite=Lax or SameSite=Strict session cookies for these reads. If your service
requires SameSite=None, set `withRPC({ allowGetRpc: false })` and set
`transportPolicy: { method: () => 'POST' }` on its clients.

### Server-side error status maps for plugins

NetScript reads statuses from contract errors at startup. For lazily loaded procedures without
an eager contract, pass `errorStatusMap: inviteErrors.errorStatusMap` to the handler.
Use a single status for each code across the router. The handler, logs and traces share this map.

## 3. Understand the SDK redirect guard

Both the HTTP SDK link and the in-process SDK link refuse HTTP redirects instead of following them:

- **HTTP transport** sets `redirect: 'error'` on outbound RPC `fetch` requests (after merging
  request options, so callers cannot accidentally relax it). Any `3xx` redirect fails immediately
  with a `TypeError` and sends zero requests to the redirect target.
- **In-process transport** intercepts `301`, `302`, `303`, `307`, and `308` responses, cancels the
  response body, and rejects with `InProcessServiceError` (`code: 'IN_PROCESS_REDIRECT_UNSUPPORTED'`).

> [!IMPORTANT]
> Redirects are refused to prevent cross-origin `307`/`308` responses from leaking contributed
> `Authorization` headers, API keys, W3C `traceparent` headers, or RPC request bodies to another
> origin. Point Aspire discovery (or `resolveServiceUrl`) at the service's canonical origin and
> scheme (for example `https://` directly instead of an `http://` URL that redirects to `https://`).

## Next steps

- [Typed SDK & client](/services-sdk/sdk/#safe-error-narrowing) covers `safe()`,
  `isDefinedError()`, and bare-promise narrowing in detail.
- [Call services in process](/services-sdk/how-to/call-services-in-process/) covers in-process
  error codes and parity boundaries.
- Read the [`@netscript/sdk` reference](/reference/sdk/) and
  [`@netscript/service` reference](/reference/service/) for complete signatures.
