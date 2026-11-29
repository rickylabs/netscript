# Research — Issue #2722

## Symptom & Live CI Evidence

During full hosted `e2e-cli` runtime verification on PR #2649 (rebased onto `80c45587c`, run `46229267034`), both full-runtime tiers passed every non-refetch gate and failed solely on the headless-Chromium browser refetch gate `behavior.service-client-refetch`:

- `scaffold-runtime (aspire + docker + postgres)`: `113/114` passed; only `behavior.service-client-refetch` failed (`timed out waiting for users.list request count 1`, `58102ms`)
- `scaffold-runtime-sqlite (aspire + sqlite + garnet)`: `105/106` passed; only `behavior.service-client-refetch` failed (`timed out waiting for users.list request count 1`, `58171ms`)

`behavior.app-reference` and `behavior.island-hydration` both passed on `/people`, confirming SSR rendering, Fresh island hydration, and TanStack `QueryClient` presence (`users.list` query discovered). When `queryClient.invalidateQueries()` ran in headless Chromium, zero network requests were emitted to `/api/rpc/v1/users/list` (`requestCount` remained `0`).

## Root Cause

Commit `80c45587c` (PR #2703, RFC 0011 S1) refactored `packages/sdk/src/client/http-client-link.ts` to delegate to `createFetchRpcClientLink` / `createTracedRpcFetch(options)` in `packages/sdk/src/internal/fetch-rpc-link.ts`:

1. `packages/sdk/src/client/http-client-link.ts:52` defaults `fetch: transportFetch = globalThis.fetch` and forwards it to `createFetchRpcClientLink({ ..., fetch: transportFetch })`.
2. `packages/sdk/src/internal/fetch-rpc-link.ts:197-201` passes `{ serviceName, propagateTraceContext, transportFetch }` into `createTracedRpcFetch(options)`.
3. `packages/sdk/src/internal/fetch-rpc-link.ts:171` invokes `options.transportFetch(request, nextInit)`.

Invoking `window.fetch` as a method on a plain object (`this === options`) violates Chromium / WHATWG WebIDL `[Global]` interface brand checks and throws `TypeError: Failed to execute 'fetch' on 'Window': Illegal invocation` before Chromium creates a network request. TanStack Query catches the thrown error and retries 3 times before settling `invalidateQueries`, so `Network.requestWillBeSent` is never emitted for `/api/rpc/v1/users/list`.

Prior to #2703 (`6c166075b`), `http-client-link.ts:194` called `transportFetch(request, ...)` as an unbound local identifier (`this === undefined`), which WebIDL coerces to the global `Window` object.

## Doctrine, Surface, and Scope Check

- **Public surface impact:** None (`packages/sdk/src/internal/fetch-rpc-link.ts` is package-private; JSR exports unchanged).
- **File size hygiene (AP-1 / F-1):**
  - `packages/sdk/src/internal/fetch-rpc-link.ts` is `264` lines (`<= 300`).
  - `packages/sdk/tests/integration/fetch-rpc-link-and-epoch_test.ts` is already `511` lines (`> 500`), so the new regression tests belong in a focused new test file `packages/sdk/tests/integration/fetch-rpc-unbound-receiver_test.ts` rather than growing an existing `> 500`-line file.
- **No lock or carrier churn expected:** No manifest, dependency, public export, or Aspire surface changes.
