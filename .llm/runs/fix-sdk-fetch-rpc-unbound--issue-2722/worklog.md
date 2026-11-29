# Worklog — Issue #2722

## Owner Authorization & Routing

> Owner confirmed "yes tackle it now" on 2026-11-29. Run on **Neon** (`antigravity/gemini-4-neon`, `thought_level: "xhigh"`); keep independent separate-session IMPL-EVAL mandatory (Codex `gpt-6.2-sol` or Claude `claude-fable-5-2` `xhigh`, or Hydrogen `xhigh` for pass 2).

- **Workload Tier / Profile:** `straightforward` (Small Fix profile — `PLAN-EVAL: N/A`, `IMPL-EVAL` max 5 rounds, notify owner after 3).
- **Builder Route (requested & observed):** `antigravity` / Google `gemini-4-neon`, `thought_level: "xhigh"`, session `5ca0ebbe-8375-4460-b78f-590c5bb8da22`.
- **Evaluator Route:** Independent separate-session non-Google `codex/gpt-6.2-sol`, `reasoningEffort: "xhigh"` (Google-family evaluators are ineligible against a Google-family builder under `.llm/harness/workflow/lane-policy.md` rule 1; see `supervisor.md` and `drift.md`).
- **PLAN-EVAL:** `N/A` (single package-private call-site receiver defect in `packages/sdk/src/internal/fetch-rpc-link.ts` with targeted regression tests).

## Design

`createTracedRpcFetch(options)` destructures `{ serviceName, propagateTraceContext, transportFetch } = options` and captures `const bindGlobalThis = transportFetch === globalThis.fetch` **once at creation time** so later `globalThis.fetch` reassignments cannot alter an existing client's receiver semantics:

- When `bindGlobalThis` is `true`, `invokeTransportFetch` calls `Reflect.apply(transportFetch, globalThis, [request, init])` so browser `window.fetch` always receives `globalThis` (`Window`) and passes WHATWG WebIDL receiver brand checks even after `globalThis.fetch` is reassigned.
- When `bindGlobalThis` is `false`, `invokeTransportFetch` calls `transportFetch(request, init)` unbound (`this === undefined`), never leaking `options` as `this` and never switching to `globalThis` if the custom function is later assigned to `globalThis.fetch`.

Regression tests live in `packages/sdk/tests/integration/fetch-rpc-unbound-receiver_test.ts` (`<= 300` lines) so `fetch-rpc-link-and-epoch_test.ts` (`511` lines) is not grown beyond the `500`-line limit.

## Slice Log & Reconcile Notes

### S1 — Harness run setup & draft PR (`0853a9151`, 2026-11-29)
- Filed P0 release blocker issue #2722 (milestone `0.0.10`, labels `type:fix`, `area:sdk`, `priority:p0`, `status:impl`) from live `e2e-cli` failure evidence on PR #2649 run `46229267034`.
- Branched `fix/sdk-fetch-rpc-unbound-2722` cleanly from `origin/main` (`05c97a7ae`).
- Created harness run artifacts under `.llm/runs/fix-sdk-fetch-rpc-unbound--issue-2722/` before any source edits, committed S1 (`0853a9151`), opened draft PR #2723 (`Closes #2722`), and posted `[PHASE: PLAN]`.
- **Reconcile S1:** Artifacts match Small Fix / `straightforward` profile; no source drift.

### S2 — Initial receiver fix & regression tests (`1272c8666`, 2026-11-29)
- **RED evidence:** Added `packages/sdk/tests/integration/fetch-rpc-unbound-receiver_test.ts` before modifying production code and ran it against unfixed `packages/sdk/src/internal/fetch-rpc-link.ts`: failed `2/2` with `TypeError: Failed to execute 'fetch' on 'Window': Illegal invocation at Object.strictGlobalFetch [as transportFetch]`.
- **Implementation:** Added `invokeTransportFetch` in `packages/sdk/src/internal/fetch-rpc-link.ts` (`278` lines) and 3 tests in `fetch-rpc-unbound-receiver_test.ts` (`143` lines).
- **Local validation on S2:**
  - Focused 4 integration files: `16 passed, 0 failed, 0 ignored` (exit 0)
  - Full `packages/sdk/tests/`: `312 passed, 0 failed, 0 ignored` (exit 0)
  - Scoped `run-deno-check.ts`, `run-deno-lint.ts`, `run-deno-fmt.ts` (`--root packages/sdk --ext ts,tsx`): `141` files, `0` findings each (exit 0)
  - `deno task doc:lint --root packages/sdk --pretty`: package-wide **exit 1** due to `3` inherited `privateTypeRef` diagnostics in unchanged files (`packages/sdk/src/ports/query-client.ts`, `packages/sdk/src/query-client/query-client-factory.ts`, `packages/plugin-streams-core/src/application/create-durable-stream.ts`; `+0` delta); touched entrypoint `./src/client/mod.ts` **exit 0** (`0` diagnostics).
  - `.llm/tools/fitness/audit-jsr-package.ts --root packages/sdk` & `(cd packages/sdk && deno publish --dry-run --allow-dirty)`: exit 0
  - `.llm/tools/fitness/check-doctrine.ts --root packages/sdk`: exit 0 (`FAIL=0 WARN=1 INFO=1`, `+0` delta)
  - `deno task quality:scan`: exit 0 (`ok: true`, `findings: []`, `allowanceFailures: []`)
  - `deno task check:mcp-export-corpus` & `deno task check:publish-assets`: exit 0
- **Reconcile S2 / Round 1 IMPL-EVAL (`FAIL_FIX`):** Independent `codex/gpt-6.2-sol` (`xhigh`) evaluation on `1272c8666` (archived verbatim in `evaluate-r1.md`) flagged: (1) dynamic `transportFetch === globalThis.fetch` check per call instead of capturing receiver policy once at creation time, (2) recording package-wide `doc:lint` exit 1 alongside `./src/client/mod.ts` exit 0 and fixing `.llm/tools/fitness/` paths in `context-pack.md`, and (3) completing routing/session/tier/reconcile records in `supervisor.md`/`drift.md`/`worklog.md`, plus removing circular `close-gate` self-reference from PR #2723 DoD.

### S3 — Round 1 IMPL-EVAL remediation (2026-11-29)
- **Finding 1 fix:** Updated `packages/sdk/src/internal/fetch-rpc-link.ts` (`281` lines) so `createTracedRpcFetch` captures `const bindGlobalThis = transportFetch === globalThis.fetch` once at creation and passes `bindGlobalThis` into `invokeTransportFetch`. Added both transition regression tests in `packages/sdk/tests/integration/fetch-rpc-unbound-receiver_test.ts` (`241` lines):
  1. `createServiceClient` retains `this === globalThis` for a captured ambient fetch even after `globalThis.fetch` is reassigned.
  2. `createHttpClientLink` retains `this === undefined` for a custom transport even after that transport is later assigned to `globalThis.fetch`.
- **Findings 2 & 3 fix:** Archived `evaluate-r1.md`, updated `supervisor.md`, `drift.md`, `worklog.md`, and `context-pack.md` with exact routes, session IDs, workload tier, `.llm/tools/fitness/` paths, both `doc:lint` exit statuses, and per-slice reconcile notes.
- **Tier-A pre-commit review (S3):** Verified minimal diff (`fetch-rpc-link.ts` `281` lines `<= 300`, `fetch-rpc-unbound-receiver_test.ts` `241` lines `<= 300`, zero growth on `511`-line `fetch-rpc-link-and-epoch_test.ts`), creation-time receiver capture invariant across both transitions, preserved `redirect: 'error'` + headers + trace injection + `cache`/`signal`, zero lock/export drift, and AP-1..AP-26 clear.
- **Local validation on S3 (all exit 0 except noted inherited package-wide `doc:lint`):**
  - Focused 4 integration files: `18 passed, 0 failed, 0 ignored` (exit 0)
  - Scoped `run-deno-check.ts`, `run-deno-lint.ts`, `run-deno-fmt.ts` (`--root packages/sdk --ext ts,tsx`): `141` files, `0` findings each (exit 0)
  - `.llm/tools/fitness/check-doctrine.ts --root packages/sdk`: exit 0 (`FAIL=0 WARN=1 INFO=1`, `+0` delta)
  - `.llm/tools/fitness/audit-jsr-package.ts --root packages/sdk` & `(cd packages/sdk && deno publish --dry-run --allow-dirty)`: exit 0
  - `deno task quality:scan`: exit 0 (`ok: true`, `findings: []`, `allowanceFailures: []`)
- **Reconcile S3:** All 3 Round 1 findings resolved; ready to commit, push, remove circular `close-gate` text from PR #2723 DoD, and dispatch Round 2 independent `codex/gpt-6.2-sol` (`xhigh`) IMPL-EVAL while hosted `ci` and `e2e-cli` run on the new head.
