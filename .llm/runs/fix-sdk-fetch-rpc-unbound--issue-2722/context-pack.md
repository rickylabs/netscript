# Context Pack — Issue #2722

## Current State

- **Branch:** `fix/sdk-fetch-rpc-unbound-2722` (based on `origin/main` `05c97a7ae639c435c2ec998cd4e223127aa32b34`)
- **PR:** #2723 (`https://github.com/rickylabs/netscript/pull/2723`, `Closes #2722`, milestone `0.0.10`)
- **Commits:**
  - `0853a9151` (`S1`): harness run artifacts
  - `1272c8666` (`S2`): initial `invokeTransportFetch` fix + 3 receiver tests (`IMPL-EVAL R1: FAIL_FIX`, archived in `evaluate-r1.md`)
  - `S3`: captures `bindGlobalThis = transportFetch === globalThis.fetch` once in `createTracedRpcFetch`, adds both `globalThis.fetch` reassignment transition tests (`5` tests total in `fetch-rpc-unbound-receiver_test.ts`), and updates harness routing/validation records.

## Key Files

- `packages/sdk/src/internal/fetch-rpc-link.ts` (`281` lines) — `invokeTransportFetch` and `createTracedRpcFetch` capturing `bindGlobalThis` once at creation time.
- `packages/sdk/src/client/http-client-link.ts` — defaults `fetch: transportFetch = globalThis.fetch` (line 52) and delegates to `createFetchRpcClientLink`.
- `packages/sdk/tests/integration/fetch-rpc-unbound-receiver_test.ts` (`241` lines) — 5 regression tests covering custom WebIDL fetch, default `createServiceClient`, explicit `globalThis.fetch`, ambient-capture after global reassignment, and custom-capture after later global assignment (keeps `fetch-rpc-link-and-epoch_test.ts` at its existing `511` lines).
- `packages/cli/e2e/src/application/gates/scaffold/runtime/probe-island-hydration.ts` — live Chromium `behavior.service-client-refetch` gate that surfaced the regression on `main`.

## Validation Commands

- `deno run --allow-read --allow-write --allow-run .llm/tools/run-deno-test.ts -- --allow-all packages/sdk/tests/integration/fetch-rpc-unbound-receiver_test.ts packages/sdk/tests/integration/fetch-rpc-link-and-epoch_test.ts packages/sdk/tests/integration/http-redirect-guard_test.ts packages/sdk/tests/integration/service-client-runtime_test.ts`
- `deno run --allow-read --allow-run .llm/tools/run-deno-check.ts --root packages/sdk --ext ts,tsx`
- `deno run --allow-read --allow-run .llm/tools/run-deno-lint.ts --root packages/sdk --ext ts,tsx`
- `deno run --allow-read --allow-run .llm/tools/run-deno-fmt.ts --root packages/sdk --ext ts,tsx`
- `deno task doc:lint --root packages/sdk --pretty` (note: `./src/client/mod.ts` exits 0; package-wide exits 1 with 3 inherited `privateTypeRef` in unchanged files)
- `deno run --allow-read --allow-run .llm/tools/fitness/audit-jsr-package.ts --root packages/sdk`
- `(cd packages/sdk && deno publish --dry-run --allow-dirty)`
- `deno run --allow-read --allow-run .llm/tools/fitness/check-doctrine.ts --root packages/sdk`
- `deno task quality:scan`
