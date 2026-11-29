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
- Created harness run artifacts under `.llm/runs/fix-sdk-fetch-rpc-unbound--issue-2722/` before any source edits.
- Next: commit S1, push, open draft PR immediately, then implement S2.
