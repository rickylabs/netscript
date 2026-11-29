# Worklog — Issue #2722

## Owner Authorization & Routing

> Owner confirmed "yes tackle it now" on 2026-11-29. Run on **Neon** (`antigravity/gemini-4-neon`, `thought_level: "xhigh"`); keep independent separate-session IMPL-EVAL mandatory (Codex `gpt-6.2-sol` or Claude `claude-fable-5-2` `xhigh`, or Hydrogen `xhigh` for pass 2).

Note on evaluator independence: Because the implementation session runs on Google-family `antigravity/gemini-4-neon`, every independent `IMPL-EVAL` session for this run MUST use a non-Google vendor family (`codex/gpt-6.2-sol` `xhigh` or `claudeAgent/claude-fable-5-2` `xhigh`) per `.llm/harness/workflow/lane-policy.md`.

- **PLAN-EVAL:** `N/A` (Small Fix profile — single package-private call-site defect in `packages/sdk/src/internal/fetch-rpc-link.ts` with targeted regression tests).

## Design

`createTracedRpcFetch(options)` destructures `serviceName`, `propagateTraceContext`, and `transportFetch` up front and invokes `transportFetch` via `invokeTransportFetch(transportFetch, request, nextInit)`:

- When `transportFetch === globalThis.fetch`, call `Reflect.apply(transportFetch, globalThis, [request, nextInit])` so browser `window.fetch` always receives `globalThis` (`Window`) and never fails WebIDL receiver brand checks.
- Otherwise, call `transportFetch(request, nextInit)` unbound (`this === undefined`), never leaking `options` as `this`.

Regression tests live in a new dedicated file `packages/sdk/tests/integration/fetch-rpc-unbound-receiver_test.ts` so `fetch-rpc-link-and-epoch_test.ts` (`511` lines) is not grown beyond the `500`-line limit.

## Slice Log

### S1 — Harness run setup & draft PR (2026-11-29)
- Filed P0 release blocker issue #2722 (milestone `0.0.10`, labels `type:fix`, `area:sdk`, `priority:p0`, `status:impl`) from live `e2e-cli` failure evidence on PR #2649 run `46229267034`.
- Branched `fix/sdk-fetch-rpc-unbound-2722` cleanly from `origin/main` (`05c97a7ae`).
- Created harness run artifacts under `.llm/runs/fix-sdk-fetch-rpc-unbound--issue-2722/` before any source edits, committed S1 (`0853a9151`), and opened draft PR #2723.

### S2 — Receiver-safe `transportFetch` invocation & regression tests (2026-11-29)
- **RED evidence:** Added `packages/sdk/tests/integration/fetch-rpc-unbound-receiver_test.ts` before modifying production code and ran it against unfixed `packages/sdk/src/internal/fetch-rpc-link.ts`: failed `2/2` with `TypeError: Failed to execute 'fetch' on 'Window': Illegal invocation at Object.strictGlobalFetch [as transportFetch]`.
- **Implementation:** Extracted `invokeTransportFetch` in `packages/sdk/src/internal/fetch-rpc-link.ts` (`278` lines total) and destructured `{ serviceName, propagateTraceContext, transportFetch } = options` in `createTracedRpcFetch`:
  - Invokes `Reflect.apply(transportFetch, globalThis, [request, init])` when `transportFetch === globalThis.fetch`.
  - Invokes `transportFetch(request, init)` unbound (`this === undefined`) for custom transports, never passing `options` as `this`.
  - Preserves `mergeFetchHeaders`, W3C trace propagation, `redirect: 'error'`, `cache`, and `signal` forwarding.
- **Tier-A pre-commit review:** Checked scope (`packages/sdk/src/internal/fetch-rpc-link.ts`, `packages/sdk/tests/integration/fetch-rpc-unbound-receiver_test.ts`, and run worklog only), file sizes (`278 <= 300`, `143 <= 300`; zero growth on `511`-line `fetch-rpc-link-and-epoch_test.ts`), receiver semantics across ambient/custom/cross-realm transports, zero lock or public export drift, and AP-1..AP-26 compliance.
- **Local validation (all exit 0):**
  - Focused integration suite (4 files): `16 passed, 0 failed, 0 ignored`
  - Full `packages/sdk/tests/`: `312 passed, 0 failed, 0 ignored`
  - Scoped `run-deno-check.ts --root packages/sdk --ext ts,tsx`: `141` files, `0` diagnostics
  - Scoped `run-deno-lint.ts --root packages/sdk --ext ts,tsx`: `141` files, `0` diagnostics
  - Scoped `run-deno-fmt.ts --root packages/sdk --ext ts,tsx`: `141` files, `0` findings
  - `deno task doc:lint --root packages/sdk --pretty`: `./src/client/mod.ts` `0` errors; `3` pre-existing `privateTypeRef` in unrelated `query-client`/`plugin-streams-core` (`+0` delta)
  - `.llm/tools/fitness/audit-jsr-package.ts --root packages/sdk` & `(cd packages/sdk && deno publish --dry-run --allow-dirty)`: OK
  - `.llm/tools/fitness/check-doctrine.ts --root packages/sdk`: `FAIL=0 WARN=1 INFO=1` (`+0` delta)
  - `deno task quality:scan`: `ok: true`, `findings: []`, `allowanceFailures: []`
  - `deno task check:mcp-export-corpus` & `deno task check:publish-assets`: PASS (unchanged)
- Next: commit S2, push, mark PR #2723 ready for review (`status:impl-eval`), and run independent cross-vendor-family `IMPL-EVAL` + hosted `ci` + hosted `e2e-cli`.
