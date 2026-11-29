# Context Pack — Issue #2722

## Key Files

- `packages/sdk/src/internal/fetch-rpc-link.ts` — `createTracedRpcFetch` (line 171 currently calls `options.transportFetch(request, nextInit)`).
- `packages/sdk/src/client/http-client-link.ts` — defaults `fetch: transportFetch = globalThis.fetch` (line 52) and delegates to `createFetchRpcClientLink`.
- `packages/sdk/tests/integration/fetch-rpc-unbound-receiver_test.ts` — new focused regression tests (keeps `fetch-rpc-link-and-epoch_test.ts` at its existing 511 lines).
- `packages/cli/e2e/src/application/gates/scaffold/runtime/probe-island-hydration.ts` — live Chromium `behavior.service-client-refetch` gate that surfaced the regression on `main`.

## Validation Commands

- `deno run --allow-read --allow-write --allow-run .llm/tools/run-deno-test.ts -- --allow-all packages/sdk/tests/integration/fetch-rpc-unbound-receiver_test.ts packages/sdk/tests/integration/fetch-rpc-link-and-epoch_test.ts packages/sdk/tests/integration/http-redirect-guard_test.ts packages/sdk/tests/integration/service-client-runtime_test.ts`
- `deno run --allow-read --allow-run .llm/tools/run-deno-check.ts --root packages/sdk --ext ts,tsx`
- `deno run --allow-read --allow-run .llm/tools/run-deno-lint.ts --root packages/sdk --ext ts,tsx`
- `deno run --allow-read --allow-run .llm/tools/run-deno-fmt.ts --root packages/sdk --ext ts,tsx`
- `deno task doc:lint --root packages/sdk --pretty`
- `deno run --allow-read --allow-run .llm/tools/validation/audit-jsr-package.ts --root packages/sdk`
- `(cd packages/sdk && deno publish --dry-run --allow-dirty)`
- `deno run --allow-read --allow-run .llm/tools/validation/check-doctrine.ts --root packages/sdk`
- `deno task quality:scan`
