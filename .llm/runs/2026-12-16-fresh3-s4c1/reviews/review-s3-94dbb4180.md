# Independent Implementation Re-Evaluation: RFC 0017 S3 (`#2808`)

- **S3 Verdict:** `PASS` *(strictly scoped to RFC 0017 S3; **integration clearance is NOT granted**)*
- **Target commit / diff:** `606f300274d08d1f8d82260efc50d41141b745b8..94dbb4180b2e0ac0b5534d244b3f8fdd4a7c4d4e` (`94dbb4180`, 11 files)
- **Evidence commit:** `3ff918ec948af35a09951b58194a8da6e49d000e` (`.llm/runs/2026-12-16-fresh3-s3d-browser-exports/{client-recheck.md,drift.md}`)
- **Prior review closed:** `/home/agent/projects/netscript/artifacts/2026-12-16-fresh3-integration/review-s3-c3f12ccbb.md` (`FAIL_FIX`)
- **Audit method:** Bounded read-only Git object, cached Preact type/source, and receipt/log inspection in `/home/agent/projects/netscript/worktrees/fix-fresh3-s1a-stream-catalogs` (no builds, Docker, browsers, delegates, remote operations, or checkout mutations).

---

## Resolution of Prior Blocking Objections (`review-s3-c3f12ccbb.md`)

### 1. [Resolved] Lowercase `onclick` bypass & dual-listener dispatch on Preact 10 / 11

- **Verified code (`94dbb4180`):**
  - `packages/fresh-ui/registry/components/ui/button.tsx:151-153,171,191-193,206`: Destructures `onclick: nativeClick` alongside `onClick` on both link and button branches, strips both when disabled/loading/busy (`disabled || loading ? preventActivation : onLinkClick ?? nativeClick` for links; `disabled ? undefined : busy ? preventActivation : onClick ?? nativeClick` for buttons), forwarding at most one handler.
  - `packages/fresh-ui/registry/components/ui/pagination.tsx:81,83,146`: Destructures `onclick` alongside `onClick` in `PaginationDestination`, drops both when `unavailable`, and forwards `onClick ?? onclick` when enabled.
  - `packages/fresh-ui/registry/components/ui/search.tsx:31-33` and `packages/fresh-ui/registry/components/ui/citation-chip.tsx:31-33`: Delete `'onclick'` and `'onClick'` from the fresh rest `props` object before rendering `<button {...props} ... onClick={...}>` so component-owned activation (`onOpen` / `onClick(index)`) cannot be shadowed or duplicated by spread native handlers.
  - Confirmed in cached `preact@10.29.8/src/jsx.d.ts` and `preact@11.2.0/src/jsx.d.ts` (`0` matches for `onclick`): neither graph exposes lowercase `onclick` on `DOMAttributes`, so runtime stripping cleanly preserves public TypeScript types unchanged.
- **Verified red→green evidence:**
  - Unit regression (`packages/fresh-ui/tests/registry/components/ui/button-loading.test.tsx:144-155`): passed under both Preact `10.29.8` (`paired10.log`: `233 passed | 0 failed` across 48 matched suites) and Preact `11.2.0` (`corrected.log`: `233 passed | 0 failed` across the same 48 suites).
  - Live Vite `8.4.1` (OXC `automatic` JSX) + Nitro `3.0.261103-rc` + Preact `11.2.0` + Chromium `159.0.8154.6` browser assertions (`tools/compat/fresh-ui-preact11/{fixture/app.tsx,preact11-stack_browser.ts}`):
    - `red.log` (base `606f30027`, SHA-256 `8a5255f3...b1b9`): failed as predicted with `hits: 'xxxxbxsx3'` (all 6 controls leaked spread `onclick`).
    - `corrected.log` (`94dbb4180`, SHA-256 `470379b8...b193`): passed with `blocked: [true, true, true, false, false, false]`, `hits: 'bs3'`, `errors: []`, exit `0`.

### 2. [Resolved] `VisuallyHidden` / `SrOnly` pixel dimensions on Preact 11 client renders

- **Verified code (`94dbb4180`):**
  - `packages/fresh-ui/src/presentation/primitives.tsx:543-552` sets explicit CSS length strings `width: '1px'`, `height: '1px'`, `margin: '-1px'` in `visuallyHiddenStyle`.
  - `packages/fresh-ui/tests/primitives.test.tsx:22-24` asserts `assertStrictEquals` against `'1px'`, `'1px'`, `'-1px'` (`primitives.log`: `20 passed | 0 failed`).
  - `tools/compat/fresh-ui-preact11/{fixture/app.tsx,preact11-stack_browser.ts}` mounts `<VisuallyHidden>` and `<SrOnly>` client-only post-hydration (`#mount-actions`) and asserts `getComputedStyle` returns `['1px', '1px', '-1px']` for both spans (`corrected.log` passed).
- **Non-blocking diagnostic note on `red.log`:** `red.log` already measured `['1px', '1px', '-1px']` on `606f30027` because `tools/compat/fresh-ui-preact11/fixture/index.tsx` returns a fragment without `<html>`, so `packages/fresh-runtime/src/server/render-page.ts:20` (`if (html.startsWith('<html')) html = '<!DOCTYPE html>' + html;`) omitted the doctype and Chromium ran the fixture in Quirks Mode (where unitless CSS lengths are tolerated). Real Fresh apps emit `<!DOCTYPE html>` (Standards Mode), where Preact 11's `setStyle()` (`preact@11.2.0/src/diff/props.js:9-16`) drops bare numbers. The production fix and `primitives.test.tsx` strict assertions completely close the bug; optionally wrap `fixture/index.tsx` in `<html><head /><body>...</body></html>` in a future cleanup so browser checks run in Standards Mode.

---

## Registry, CLI Installation, Receipts & Lock Hygiene Verification

| Check | Evidence & Independent Verification | Status |
| --- | --- | --- |
| Registry parity (`packages/fresh-ui/registry.generated.ts`) | Independently decompressed & diffed all `226/226` entries at `94dbb4180` against `git show 94dbb4180:packages/fresh-ui/<key>` (`0` mismatches; all 4 edited UI components contain updated `onclick` handling). `assets-barrel.json` (`PASS`, exit `0`) and `fresh-ui-registry:embed:check.log` match. | **PASS** |
| Real CLI `ui:add` installation & isolated Preact `11.2.0` graph | `tools/compat/fresh-ui-preact11/test.ts:62-82,146` installs `button`, `pagination`, `search`, `citation-chip` via `packages/cli/bin/netscript-dev.ts ui:add --json`, asserts `copiedFiles` + `drifted: []`, verifies `checkGraph` resolves strictly `Set(['preact@11.2.0'])` on all 4 installed files + island + probes, checks `324` sources, `13` exports, and `7` `ui:add` files, builds Vite 8 client (`index.browser.js`) + SSR (`index.node.cjs`) + Nitro `deno-server`, and runs Chromium `159` assertions (`corrected.log`). | **PASS** |
| Gate receipts & transcripts (`.llm/tmp/fresh3-s3-client-fixes/`) | All 8 canonical receipts (`quality-gate`, `assets-barrel`, `deps-check`, `mcp-export-corpus`, `fresh-ui-tokens`, `fresh-ui-lock-regression`, `publish-assets`, `publish-dry-run`) record `PASS`, `exitCode: 0`, `gitHead === actualGitHead === 94dbb4180...`, and matching `requestHash`. All 6 SHA-256 values in `3ff918ec9` (`client-recheck.md`) match the exact log files on disk. `fresh-ui-check.log` (`493` files, `0` errors) and `fresh-ui-lint.log` (`493` files, `0` errors) pass. | **PASS** |
| Scope & lock/catalog isolation | `git diff 606f30027 94dbb4180 --name-status` touches only the 11 expected files; zero edits to root `deno.json`/`deno.lock`, `packages/fresh-ui/deno.lock`, `tools/compat/fresh-ui-preact11/deno.lock`, `registry.json`, `packages/fresh/`, or `packages/cli/`. | **PASS** |

---

## Full Fresh UI Member Suite (`1101/1102`) & Markdown SSR Failure Attribution

- **Observed result (`fresh-ui-test.log`, SHA-256 `008f3bfe...d0e2`):** `1101 passed | 1 failed | 0 ignored` (total `1102`) under frozen Preact `10.29.8`.
- **Sole failure:** `generated Fresh Markdown island production-builds for hydration` (`packages/fresh-ui/tests/registry/markdown-renderer.test.ts:161`).
  - The generated project (`netscript-dev.ts init markdown-browser ...`) passed `deps:closure` and the **Vite 7.3.8 client bundle** (`811` modules).
  - The **Vite 7.3.8 SSR bundle** failed with:
    `[vite]: Rollup failed to resolve import "@netscript/fresh-runtime" from ".../markdown-browser/packages/fresh/src/runtime/server/mod.ts"`.
- **Root-cause verification (confirmed non-S3; S4a → S4c-1 integration gap):**
  1. S4a commit `ae777866b` (`Refs #2809 (S4a), #2803`) added `export { createDefine } from '@netscript/fresh-runtime';` to `packages/fresh/src/runtime/server/mod.ts`.
  2. At `94dbb4180`, `packages/cli/src/kernel/constants/scaffold/scaffold-workspace-packages.ts` does not yet include `'fresh-runtime'` in `SCAFFOLD_WORKSPACE_PACKAGES`, and `packages/cli/src/kernel/adapters/scaffold/import-resolver.ts` does not map `@netscript/fresh-runtime` for generated local-source projects.
  3. `rfcs/0017-fresh3-unified-web-runtime.md:445-465` explicitly assigns adding `@netscript/fresh-runtime` to the CLI workspace copier, import resolvers, and dependency closure to **`S4c-1`** (tracked separately).
  4. `tests/registry/markdown-renderer.test.ts` was untouched by S3 (last modified in `7665c48b1`), and `94dbb4180` touches neither `packages/fresh/` nor `packages/cli/`.

---

## Remaining Objections & Clearance Boundary

- **Blocking S3 objections:** **None.** Both blocking defects from `review-s3-c3f12ccbb.md` are resolved and independently verified.
- **Non-blocking S3 follow-ups:**
  1. Wrap `tools/compat/fresh-ui-preact11/fixture/index.tsx` in `<html><head /><body>...</body></html>` so Chromium executes browser assertions in Standards Mode rather than Quirks Mode.
  2. Non-blocking notes from `review-s3-c3f12ccbb.md` (unitless `height` in doc examples, expanding `test.ts` beyond 48 suites, `finally` error masking) remain non-blocking.
- **Integration clearance:** **NOT GRANTED.** The assembled Fresh 3 branch remains stopped on the S4a → S4c-1 generated-project `@netscript/fresh-runtime` resolution failure (`tests/registry/markdown-renderer.test.ts:161`), which must pass unmodified in a full frozen Fresh UI member rerun after S4c-1 lands.
