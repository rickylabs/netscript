# Independent Implementation Re-Check: RFC 0017 S2 (`#2807`, Second Pass)

- **Verdict:** `PASS`
- **Scope:** RFC 0017 **S2 only** (`#2807`, `packages/fresh-runtime/`); no verdict on S3 or S4.
- **Target commit:** `7e89f53e05358498a786a0dfb4ee39241d72fff6` (inspected strictly from immutable Git objects under `/home/agent/projects/netscript/worktrees/fix-fresh3-s1a-stream-catalogs` and an isolated read-only `git archive` extracted to `/tmp/opencode/s2-eval-7e89f53e0` and removed afterward; zero repo, branch, index, remote, thread, or PR mutations).
- **Audit lineage verified:**
  - Prior audited S2 range: `382c51379c5b26dc3f90f92b653564bea87755b4..7a7710c25e9c31d68437c16d746501fcef3eafd6` (per `/home/agent/projects/netscript/artifacts/2026-12-16-fresh3-integration/review-s2-7a7710c25.md`).
  - Intervening S3 range: `7a7710c25..bdfa70f6ddb116a8970b4c56a984c85344344ef3` — verified `git diff --stat 7a7710c25..bdfa70f6d -- packages/fresh-runtime` is empty (**zero** runtime changes).
  - Revised S2 delta: `bdfa70f6ddb116a8970b4c56a984c85344344ef3..7e89f53e05358498a786a0dfb4ee39241d72fff6` (`456383b07` + `7e89f53e0`: 7 files, +203/-15 lines).

---

## Executive Summary

Both blocking defect groups identified in `review-s2-7a7710c25.md` — **Group 1** (`StreamBoundaries` multi-sibling suspension fallback-binding erasure and failed-retry abandoned-binding leakage) and **Group 2** (`#fragment` recovery regression in `history.ts` and same-URL `#fragment` POST `302`/`303` PRG in `partials-engine.ts`) — plus the related non-blocking finding on **detached `fresh:submission` terminal events** are **confirmed resolved** in `456383b07` and `7e89f53e0`.

All fixes are minimal, stay well within Doctrine file/directory budgets (`stream-boundaries.ts` 101 LOC, `render-page.ts` 166 LOC, `history.ts` 112 LOC, `partials-engine.ts` 171 LOC), introduce no new dependencies, and hold up under independent adversarial streaming SSR and Chromium 159 probes run against the exact archived commit `7e89f53e05358498a786a0dfb4ee39241d72fff6`.

**Blocking objections:** None. S2 passes.

---

## Evidence Separation

### 1. Independently Observed (Executed Against Isolated `git archive` of `7e89f53e0`)

1. **Static & formatting verification (`packages/fresh-runtime`):**
   - `deno check --unstable-kv --frozen mod.ts src scripts tests` — **PASS**
   - `deno lint mod.ts src scripts tests` — **PASS** (60 files)
   - `deno fmt --check mod.ts src scripts tests` — **PASS** (60 files)
2. **Focused member tests executed directly (`deno test --allow-all --frozen`):**
   - `tests/streaming-concurrency_test.ts`: **12/12 passed** (including both new regression tests).
   - `tests/doctrine-shape_test.ts`: **11/11 passed** (lockstep, export cap, public graph, file/dir limits, packed notices).
   - `tests/render-single-pass_test.ts`: **4/4 passed**.
   - `tests/rendering_test.ts`: **15/15 passed**.
   - `tests/router-specificity_test.ts`: **12/12 passed**.
   - `tests/srvx-deno-abort_test.ts`: **1/1 passed**.
   - *(Note: `tests/rou3-graph_test.ts` runs Vite/pack builds and was intentionally stopped during its 8th test rather than running broad builds, per review instructions.)*
3. **Focused Chromium 159 browser suites executed directly (`deno test --allow-all --frozen`):**
   - `tests/nav-scroll_browser.ts`: **7/7 passed** (including `fragment recovery requests a document on a missing page or a removed region`).
   - `tests/nav-post-fence_browser.ts`: **8/8 passed** (including `a same-page fragment redirect gets fresh content once without forwarding the POST key` and `terminal submission events still reach the document after replacing the form`).
4. **Independent adversarial streaming SSR probes (`deno eval --cached-only` against `App({ stream: true })` + `preact-render-to-string@6.8.3`):**
   - Probe 1 — Two wrapped siblings suspend in shell and resolve sequentially (`g1` then `g2`) with `before`, `mid`, `after`, `outside` islands: **PASS** (`0:loading` preserved, `1:outside` non-colliding, all 12 emitted island markers `0..11` match `data.islands[0..11]` 1-to-1).
   - Probe 2 — Direct (unwrapped) throwing child on retry throws non-Promise `Error` with `leaked-before` and `leaked-after` islands: **PASS** (`markers: ["0:loading","1:outside"]`, `islands: ["loading","outside"]`, zero leaked props).
   - Probe 3 — Initial shell synchronous non-Promise `Error` inside `<Suspense>` with `before` and `after` islands: **PASS** (`["0:loading","1:outside"]`, zero leaked props).
   - Probe 4 — First sibling suspends, second sibling throws sync non-Promise `Error` in initial shell: **PASS** (`["0:loading","1:outside"]`, `preCount: 0`, zero leaked props).
   - Probe 5 — Second suspension on retry (`g1` then `g2`) with `lead` and `trail` islands: **PASS** (`["0:loading","1:outside","2:lead","3:final","4:trail"]`, exact 5-for-5 match).
   - Probe 6 — Nested `<Suspense>` inside retrying outer `<Suspense>`: inner throws sync `Error`, outer succeeds: **PASS** (`["0:outer-fb","1:outside","2:outer-ok","3:inner-fb"]`; inner error did not corrupt outer's `#retryFailed` or discard outer bindings).
   - Probe 7 — Nested `<Suspense>` inside retrying outer `<Suspense>`: inner succeeds, then outer throws sync `Error`: **PASS** (`["0:outer-fb","1:outside"]`; outer rollback properly discarded `inner-ok` after inner restored `parent`).
   - Probe 8 — Nested `<Suspense>` in initial shell (inner suspends, then outer suspends): **PASS** (`0..4` markers and `data.islands` match 1-to-1).
   - Probe 9 — Two siblings on retry: first renders `<Counter id="A-ok" />`, second throws sync `Error`: **PASS** (`["0:loading","1:outside"]`, `A-ok` rolled back).
   - Probe 10 — `<Head><title>Leaked Title</title></Head>` before a throwing sibling in a failed retry: **PASS** (`has Leaked Title: false`, `["0:loading","1:outside"]`).
5. **Independent adversarial Chromium 159 probes (`scripts/browser-fixture.ts`):**
   - Case 1 — `/#old` -> managed POST `303 /` (dropping fragment): **PASS** (`url: ".../"`, `count: "1"`, 1 navigation `GET /`).
   - Case 2 — `/#same` -> managed POST `303 /#same` (identical fragment): **PASS** (`url: ".../#same"`, `count: "2"`, 1 navigation `GET /`).
   - Case 3 — `/` -> managed POST `303 /#` (empty fragment `#`, `destination.hash === ""` but `href.includes('#')`): **PASS** (`url: ".../#"`, `count: "3"`, 1 navigation `GET /`).
   - Case 4 — Non-HTML/500 partial GET on `/broken#sec`: **PASS** (`location.reload()` issued 1 navigation `GET /broken`, recovered `#recovered` at `/broken#sec`).
   - Case 5a — Form inside swapped `<Partial>` returning HTTP 200: **PASS** (`doc: ["pending","complete"]`, `win: ["pending","complete"]`, `form: ["pending","complete"]`; zero duplicates).
   - Case 5b — Form inside swapped `<Partial>` returning HTTP 422: **PASS** (`doc: ["pending","invalid"]`, `win: ["pending","invalid"]`, `form: ["pending","invalid"]`; zero duplicates).
   - Case 5c — Connected form outside swapped `<Partial>` returning HTTP 200: **PASS** (`doc: ["pending","complete"]`, `win: ["pending","complete"]`, `form: ["pending","complete"]`; zero double-dispatch).

### 2. Readback Evidence (`.llm/tmp/fresh3-s2-recheck/` at the Worktree)

- **Before/after red-green trace:**
  - `before.log`: 0 passed / 5 failed on the 5 new regression tests against pre-fix code. Clearly reproduced both streaming failures (`loading` missing from boot data; `leaked-before`/`leaked-after` serialized in boot data), the fragment recovery failure (`TimeoutError` on `#sec`), and the same-page fragment POST PRG failure (`TimeoutError` on `#comment-1`). The 5th test (`terminal submission events...`) initially timed out waiting for `button` due to an early fixture flaw.
  - `before-events.log`: Corrected pre-fix red reproduction for the 5th test — failed on the exact expected assertion (`['pending']` vs `['pending', 'complete']`).
  - `after-stream.log`: 9 passed / 0 failed in `streaming-concurrency_test.ts` subset after `456383b07`.
  - `after.log`: 5 passed / 0 failed on all 5 new regression tests after `7e89f53e0`.
- **Final suite & gate logs (`.llm/tmp/fresh3-s2-recheck/final/`):**
  - `member.sha`, `implementation.sha`, `browser.sha`: all `7e89f53e05358498a786a0dfb4ee39241d72fff6`.
  - `test.log`: **65 passed, 0 failed** (18s, frozen).
  - `browser.log`: **27 passed, 0 failed** across all 5 `*_browser.ts` files (`hydration_browser.ts` 5, `nav-post-fence_browser.ts` 8, `nav-prefetch_browser.ts` 2, `nav-region-concurrency_browser.ts` 5, `nav-scroll_browser.ts` 7).
  - `check.log`, `lint.log` (60 files), `fmt:check.log` (60 files), `publish:dry-run.log` (`Success Dry run complete`), `strict.log`/`strict.json`, `siblings.json`: all recorded PASS.
- **Five verified durable gate receipts (all stamped `gitHead === actualGitHead === 7e89f53e05358498a786a0dfb4ee39241d72fff6`, `outcome: "PASS"`, `exitCode: 0`):**
  1. `doc-lint.json` (`doc:lint --root packages/fresh-runtime --public-siblings`, 1,932 ms)
  2. `quality-gate.json` (`deno task quality:gate`, 29,033 ms)
  3. `deps-check.json` (`deno task deps:check`, 10,291 ms)
  4. `assets-barrel.json` (`deno task check:assets-barrel`, 4,051 ms)
  5. `mcp-export-corpus.json` (`deno task check:mcp-export-corpus`, 15,691 ms)

### 3. Inspected-Only Evidence

- Full source review of `456383b07` and `7e89f53e0` diffs and surrounding modules (`stream-boundaries.ts`, `render-page.ts`, `render-hooks.ts`, `history.ts`, `partials-engine.ts`), verified against cached `preact-render-to-string@6.8.3/src/lib/chunked.js:100-224` and WHATWG HTML/DOM navigation and event propagation rules.

---

## Disposition of `review-s2-7a7710c25.md` Findings

| Prior Finding | Status at `7e89f53e0` | Verification Summary |
| --- | --- | --- |
| **Blocking Obj. #1a:** `StreamBoundaries.display()` wipes fallback bindings when two wrapped siblings suspend in initial shell | **Resolved** (`456383b07`) | **Observed + inspected.** `save()` advances `rollback = checkpoint(data)` once the fallback has been emitted, and `display()` sets `discard = true` and rolls back to `rollback` (preserving emitted fallback bindings while discarding sibling attempts). Verified by new test (`streaming-concurrency_test.ts:323-358`) and independent Probes 1, 3, 4, 5, 8. |
| **Blocking Obj. #1b:** Non-Promise error during `Suspense` retry leaks abandoned sibling bindings into `BootData` | **Resolved** (`456383b07`) | **Observed + inspected.** `render-page.ts:48` invokes `context.boundaries?.failRetry()` synchronously inside `onError`. `StreamBoundaries` stacks `#retryFailed` with `parent` across nested boundaries (`stream-boundaries.ts:39-44, 62`), sets `discard = true` on retry failure, wraps `children` in `const content = () => children` so direct-child throws stay inside `[start, content, finish]`, and rolls back in `finish()`. Verified against `chunked.js:116-124, 154-166`, new test (`streaming-concurrency_test.ts:360-388`), and independent Probes 2, 6, 7, 9, 10. |
| **Blocking Obj. #2a:** `#fragment` URLs defeat history/navigation recovery (`history.ts:103`) | **Resolved** (`7e89f53e0`) | **Observed + inspected.** `history.ts:105` restores `location.reload()`, which unconditionally performs a document GET on the already-committed intercepted entry URL regardless of `#fragment`. Verified by new test (`nav-scroll_browser.ts:201-232`) and independent Chromium Case 4. |
| **Blocking Obj. #2b:** Same-URL `#fragment` managed POST `302`/`303` PRG (`partials-engine.ts:85`) | **Resolved** (`7e89f53e0`) | **Observed + inspected.** `partials-engine.ts:91-99` checks `destination.href.includes('#') && destination.href.split('#')[0] === location.href.split('#')[0]` (handling empty `#` as well as non-empty fragments), pushes a GET history entry with `history.pushState(null, '', destination.href)`, and calls `location.reload()` so the browser performs one GET without replaying POST or forwarding `Idempotency-Key`. Verified by new test (`nav-post-fence_browser.ts:329-359`) and independent Chromium Cases 1–3. |
| **Non-blocking Note #1:** Detached `fresh:submission` terminal event does not bubble to `document` when `<form>` is inside a swapped `<Partial>` | **Resolved** (`7e89f53e0`) | **Observed + inspected.** `partials-engine.ts:14-21` checks `const detached = !form.isConnected` before dispatching on `form`, then dispatches a fresh `CustomEvent('fresh:submission', { bubbles: true, detail: { state } })` on `document` only if `detached` was true (reaching both `document` and `window` without double-firing on connected forms or forms detached by their own listener). Verified by new test (`nav-post-fence_browser.ts:361-382`) and independent Chromium Cases 5a–5c. |

---

## Residual Non-Blocking Observations

1. **Same-URL identical-hash POST PRG pushes a duplicate history entry (`partials-engine.ts:95` — Inspected/Tested):** When a user already on `/#same` submits a POST that redirects `303 /#same`, `history.pushState(null, '', destination.href)` pushes a second `/#same` entry before `location.reload()`. Content refresh and GET method semantics are correct (Case 2 verified); switching to `replaceState` only when `destination.href === location.href` is an optional polish item, not a defect.
2. **Carried non-blocking notes from `review-s2-7a7710c25.md` (unchanged, still non-blocking for S2):**
   - Eager boot-bundle size overhead (`boot.ts`, +1,024 B gzip on minimal fixture) — track against S7 budget.
   - `postRedirect()` behind TLS-terminating reverse proxies (`context.ts:33-40, 54`), intervening unrelated GET superseding POST `Fresh-Redirect` (`partials-engine.ts:85`), cross-origin POST `302`/`303` failing closed (`context.ts:38`), and managed GET following redirects without updating the address bar (`history.ts`, `partials-engine.ts`) remain unchanged design/documentation notes for S4+.

---

## Final Verdict

**`PASS`** — RFC 0017 S2 (`#2807`) at `7e89f53e05358498a786a0dfb4ee39241d72fff6` resolves every blocking objection from `review-s2-7a7710c25.md` plus the detached `fresh:submission` note, passes independent streaming and Chromium 159 verification, and has consistent `7e89f53e05358498a786a0dfb4ee39241d72fff6`-stamped receipts across all 65 member tests, 27 browser tests, and 5 durable gates.
