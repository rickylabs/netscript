# Plan — Issue #2722

## Profile & Authority

- **Profile:** Small Fix (`PLAN-EVAL: N/A`; single internal call-site defect + targeted regression tests; mandatory independent separate-session cross-vendor-family `IMPL-EVAL` before merge).
- **Target:** Fix `createTracedRpcFetch` receiver binding in `packages/sdk/src/internal/fetch-rpc-link.ts` without modifying public exports or unrelated SDK files.

## Slices

1. **S1 — Harness run setup & draft PR**
   - Commit `.llm/runs/fix-sdk-fetch-rpc-unbound--issue-2722/` artifacts, push branch, open draft PR with `Closes #2722`, milestone `0.0.10`, labels `type:fix`, `area:sdk`, `priority:p0`, `status:impl`, `e2e-cli-gate`.
2. **S2 — Receiver-safe `transportFetch` invocation + regression tests**
   - In `packages/sdk/src/internal/fetch-rpc-link.ts`: destructure `{ serviceName, propagateTraceContext, transportFetch }` in `createTracedRpcFetch` and invoke:
     - `Reflect.apply(transportFetch, globalThis, [request, nextInit])` when `transportFetch === globalThis.fetch` (explicit global receiver, safe across Chromium/WebIDL and strict mocks), and
     - `transportFetch(request, nextInit)` otherwise (unbound `this === undefined`, never `this === options`).
   - Add `packages/sdk/tests/integration/fetch-rpc-unbound-receiver_test.ts` covering:
     1. Direct `createTracedRpcFetch` with a strict WebIDL-modeling `transportFetch` function that throws `TypeError("Failed to execute 'fetch' on 'Window': Illegal invocation")` when `this !== undefined && this !== globalThis`, verifying `this` is never the `options` object.
     2. Default `createHttpClientLink` / `createServiceClient` path with a temporarily stubbed `globalThis.fetch` that enforces `this === globalThis` (restored in `finally`), proving the default browser fetch path binds `globalThis`.
     3. Custom `transportFetch` invocation verifying `this === undefined` and preserved headers + `redirect: 'error'`.
   - Validate locally: focused tests, full `packages/sdk` tests, scoped `check`, `lint`, `fmt`, `doc:lint`, `audit-jsr-package`, `deno publish --dry-run`, `check-doctrine.ts --root packages/sdk`, `quality:scan`.
   - Run Tier-A pre-commit review, commit S2, push, mark PR ready for review (`status:impl-eval`), and run independent cross-vendor-family `IMPL-EVAL` + hosted `ci` + hosted `e2e-cli` (`scaffold-static`, `scaffold-runtime-sqlite`, `scaffold-runtime` Postgres).
3. **S3 — Merge & close-gate**
   - After `IMPL-EVAL PASS` and green `ci` + `e2e-cli` (confirming `behavior.service-client-refetch` passes on both SQLite and Postgres), mirror acceptance evidence for `#2722`, check PR DoD boxes, apply `status:ready-merge`, pass `close-gate`, and squash-merge.
