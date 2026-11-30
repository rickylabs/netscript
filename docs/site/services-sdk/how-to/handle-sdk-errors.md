---
layout: layouts/base.vto
title: Handle SDK errors and prepare for oRPC v2
description: Narrow contract errors with safe(), read HTTP status codes with getErrorHttpStatus(), handle the RPC protocol readiness signal, and understand the SDK redirect guard.
templateEngine: [vento, md]
order: 108
---

# Handle SDK errors and prepare for oRPC v2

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

### Why use `getErrorHttpStatus(error)`

In oRPC v1, `ORPCError` carries a numeric `.status` property directly. In oRPC v2, `.status` is
removed from `ORPCError` and HTTP status provenance lives on response-backed causes such as
`ResponseError` and `MalformedResponseError`.

`getErrorHttpStatus(error)` bridges both shapes:

- It inspects direct integer `.status` values (`100`–`599`) and walks the `.cause` chain for
  `.response.status`.
- It returns `undefined` when no HTTP response status exists (for example, network timeouts,
  aborted calls, plain JavaScript `Error` objects, or response-less transports such as Desktop
  MessagePort).

Always handle `undefined` rather than assuming every failure carries an HTTP status code.

## 2. How the `X-NetScript-RPC-Protocol` readiness signal works

Mixing an oRPC v1 client with an oRPC v2 server can silently mis-decode wire types such as `bigint`
or lose custom error messages. To make rolling and blue-green upgrades safe before oRPC v2 lands,
NetScript `0.0.10` prepares every RPC server with an RPC-scoped protocol guard while keeping
existing clients unchanged:

{{ comp.apiTable({
  caption: "RPC protocol readiness behavior in 0.0.10",
  columns: ["Component", "Behavior"],
  rows: [
    ["SDK clients (`createServiceClient`)", "Send no `X-NetScript-RPC-Protocol` header by default on `0.0.x`, so cross-origin `GET` queries trigger zero new CORS preflights."],
    ["`createRPCHandler` (`ProtocolGuardPluginV1`)", "Accepts requests with no header or `X-NetScript-RPC-Protocol: orpc-v1`. Exempts `OPTIONS` preflights. Rejects unsupported tokens (such as `orpc-v2`) on matched RPC procedures with HTTP `426` (`code: 'CLIENT_PROTOCOL_UNSUPPORTED'`, `defined: false`) and appends `Vary: X-NetScript-RPC-Protocol` on matched RPC responses."],
    ["`withCors()` on RPC routes", "Automatically appends `X-NetScript-RPC-Protocol` (case-insensitively deduplicated) to explicit `allowHeaders` on `OPTIONS` preflights that match a mounted RPC procedure, so cross-origin browsers can read `426` rejections cleanly."],
    ["Non-RPC routes (`/api/*` OpenAPI, `/health`, raw routes)", "Untouched. Explicit `allowHeaders`, `Vary`, and fallthrough behavior stay unchanged outside matched RPC procedures."]
  ]
}) }}

If you run an external reverse proxy or API gateway in front of NetScript services with an explicit
`Access-Control-Allow-Headers` allowlist, add `X-NetScript-RPC-Protocol` to the RPC path's allowed
headers ahead of future upgrades, and forward `Vary: X-NetScript-RPC-Protocol` on cached RPC
responses.

### Server-side error status maps for plugins

If you construct standalone `createRPCHandler` or `createOpenAPIHandler` instances with custom
error codes, pass `errorStatusMap` in `RPCHandlerConfig`. NetScript forwards `errorStatusMap` to
`TracingPlugin`, `LoggingPlugin`, and `ErrorHandlingPlugin` so server-side spans and logs classify
4xx versus 5xx errors accurately without relying on `error.status`.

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
