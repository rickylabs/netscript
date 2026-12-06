# #2584 worklog: Desktop audit and additive style-contract harness

Builder slice for #2584 (follow-up of #2416, Wave 0 of epic #2784). Branch
`feat/fresh-ui-desktop-audit-style-contract` (PR #2845), one PR against `main`. Drift: `drift.md`.

## Checkpoint audit (`3249723` -> current main)

- **Ported:** 17 new Layout/AI/Docs identities (scroll-area, aspect-ratio, resizable, marker,
  trace, attachment, message-scroller, questionnaire, file-path-chip, attribute-chip, file-tree,
  figure, toc, anchor-nav, ruled-grid, hero, direction; all but direction own a stylesheet) with
  contracts, fixtures and gap specs, plus the `section-navigation` support item; StatsGrid,
  DataTable and DataGrid audits; WindowChrome and TrayMenu audits; section navigation; the
  `sidebar-support` navigation model (nested groups, level, count, marker, chevron); docs/chat
  layouts, rail and floating/inset shell variants; native modal close ownership for Dialog/Sheet;
  the S3 phase-2b run directory.
- **Already on main / superseded:** SidebarShell mobile behaviour (main's off-canvas drawer from
  #2612/#2830), pluggable Icon and busy Button (#2830), theme bytes split (#2829), axe allowance
  re-keying (#2831).
- **Dropped:** checkpoint shell disclosure + hydrated modal drawer and its controlled-open props,
  sidebar events, toggle -> sidebar-support dependency, and the browser cases that exercised them.
- **New in this slice:** Desktop K3-K6 audit (DesktopDialog browser surface with a separate
  `onResult` port; legacy `onRequest` intents unchanged), DesktopNotification `action` /
  `actionLabel`, Utility geometry for notification/update prompt, production `registry:style`
  extension declarations and harness, per-style browser routing.

## Style registration facts

- Registered source styles: exactly one, `Utility` -> `style-utility`
  (`meta.netscriptStyleExtensions: []`, explicit empty list read through `getStyleExtensions`).
- Token presets (24) and themes (11) are separate from source styles and cannot declare
  extensions; the reader throws for any non-source-style item.
- Browser routing: every gap project sends `x-fresh-ui-source-style: <id>`; the server serves only
  registered adapters and answers 400 for missing/unknown styles.

## Test matrix

| Area | Cases | Result |
| --- | --- | --- |
| Utility base render (all shipped contracts) | 554 fixtures | pass |
| Desktop lifecycle fixtures (strict) | 18 (dialog 8, notification 5, update 3, desktop-only 2) + 4 keyboard maps | pass |
| `desktop-lifecycle.test.tsx` | 7 | pass |
| `style-extensions.test.tsx` | 10 tests: explicit empty Utility; registration/provider/adapter completeness (missing, duplicate, stray, CSS support item, theme); 18 malformed declarations + non-array + duplicate normalized name; field invalid on CSS support style, theme and component items; promotion when two styles declare one extension; catalog collisions; positive synthetic `data-x-*` boolean/string/number, `x-badge` slot and `x-html-art` block for the declaring provider only; undeclared additions fail in strict and legacy scopes; prop, part, variant and keyboard mutants (plus attribute-variant and missing-contract) fail | 10/10 pass |
| render + lifecycle + extensions files | 573 | pass |
| fresh-ui unit suite (pre-fix run) | 1,020 | 1,019 pass, 1 fail (modifier guard, fixed; re-run below) |
| Gap browser suite, 4 projects (light/dark x 390/1280) | 891 | 867 pass, 24 by-design skips, 0 fail |
| Desktop + shell gap specs on final CSS | 60 | 58 pass, 2 by-design skips |

## CSS measurement (final)

| Budget | main | branch | ceiling |
| --- | --- | --- | --- |
| componentCss raw | 324,774 | 383,349 | 384,000 |
| componentCss gzip | 42,327 | 51,449 | 51,500 |
| blocksCss raw | 24,445 | 35,757 | 36,000 |
| blocksCss gzip | 3,919 | 5,949 | 6,000 |
| chartsCss raw / gzip | 14,502 / 2,625 | unchanged | 15,000 / 2,700 |

Rejection proof on the final CSS (`css-budget-rejection-proof.log`): raw-only +720 bytes (the
file's first 360 bytes twice, compressible) -> 384,069 raw FAIL, 51,494 gzip pass; restore
byte-identical (4 carriers sha256-equal) and pass; gzip-only incompressible comment -> 383,654 raw
pass, 51,809 gzip FAIL; restore byte-identical and pass. The earlier +640-byte raw case (384,083)
no longer crosses the ceiling after the selected-state fix shrank the CSS, so the payload grew.

## Commands (exit codes)

- `deno task --cwd packages/fresh-ui check` 0; `lint` 0; `test` 1 (modifier guard; fixed, re-run
  below)
- `deno task --cwd packages/fresh-ui-themes check` 0; `test` 0 (5 passed)
- `deno task --cwd packages/fresh-ui registry:embed` 0; `registry:embed:check` 0; `tokens:check` 0;
  `tokens:embed:check` 0
- `deno test ... tests/publish-size.test.ts` 0 (5 passed)
- `deno task doc:lint --root packages/fresh-ui` 1 (125 = 124 interactive.ts + 1 contracts.json,
  identical to main's baseline; 0 added)
- `deno task gen:assets-barrel` 0; `check:design-skill` 0
- `deno task gen:agent-docs-prose` 0 (after the docs previews); `gen:publish-assets` 0
- `npx playwright test -c gap.playwright.config.ts` 0 (891: 867 pass, 24 skipped)
- `css-budget-rejection-proof.sh` 0

After merging current `main` (#2838) and regenerating the MCP carriers:

- `deno task --cwd packages/fresh-ui test` 0 (1,020 passed, 0 failed)
- `check:design-skill`, `check:assets-barrel`, `check:agent-docs-prose`,
  `check:mcp-export-corpus`, `check:publish-assets` all 0; `registry:embed:check` 0;
  `tokens:check` 0
- `deno task arch:check` 0; `deno task quality:scan` 0
- CI gallery replay: `fresh-ui-css-tests` 0, `fresh-ui-css-parity` 0, local-source `init` 0,
  `ui:add theme-previews` 0, `fresh-ui-browser-contract` 0 (18 passed; run with the host's
  Chromium library shim unset, which otherwise blocks its `--allow-run=node` subprocess)

Screenshots (Light and Dark, 390 and 1280; dialog requests, dialog surfaces, notifications,
updates): `.llm/tmp/2584/shots/` (16 PNG, not committed).

## First CI pass on PR #2845 and fixes

CI on `3804ed7` failed `quality`/`build` (`docs:exports-drift`: the style-extension exports were
missing from the reference page) and `figma-component-library` (`kpi/bg-1..4` is not a legal token
role range). The full local gallery replay then showed the remaining `fresh-ui-browser` failures:

- Mobile sidebar trigger geometry (32px vs main's 28px control-height-sm): main's sizing restored
  (drift 13).
- Axe inventory (drift 14 and the baseline review): the first replay found a new NS One dark
  contrast failure on the current nav link, caused by the ported base selected-state fill; main's
  base rule is restored and the finding is gone. The reviewed baseline then removes 24 DesktopTrayMenu
  allowances (3 per components case; their debt owners go too) and 8 stale NS One nav-group
  allowances, re-keys 6 StatsGrid badge allowances 1:1 from the header to the badge part, and
  adds 34 NS One light gallery-head badge allowances (the 17 new identities x 2 cases, same shape
  as the 56 existing). 204 -> 206 allowances; Studio Utility component routes now carry 0.
  `accessibility.contract.ts` pins identity keys that exist (gallery item id, StatsGrid badge part)
  instead of the stale nav-group id.

Final local results:

- CI gallery replay from a fresh local-source scaffold: `fresh-ui-css-tests` 0,
  `fresh-ui-css-parity` 0, `init` 0, `ui:add theme-previews` 0, `fresh-ui-browser-contract` 0
  (18 passed), `fresh-ui-browser` 0 (68 passed). One intermediate gate run had a single
  `query-result` dark-1280 dynamic-import fetch failure (spec and fixtures unchanged from `main`);
  the full re-run passed 68/68.
- `css-budget-rejection-proof.sh` 0 (numbers above).
- Quality steps that the first CI failure had masked, run locally through `run-gate.ts`:
  `docs-source-format`, `lint-report`, `fmt-check-report`, `docs-tagline`,
  `jsdoc-example-compile`, `emitted-samples`, `publish-dry-run` all PASS; `readme-fences` FAIL
  (9 new type errors in the ported README fences, drift 17), fixed, then PASS at `main`'s census.
- `figma-component-library` gate PASS (41 tests; check, lint, fmt, quality, build).
- `deno task --cwd packages/fresh-ui check` 0, `lint` 0, `test` 0 (1,020 passed);
  `fresh-ui-themes` `check` 0, `test` 0 (5 passed); `registry:embed:check`, `tokens:check`,
  `tokens:embed:check` 0; `publish-size.test.ts` 0 (5 passed).
- `docs:accuracy`, `docs:exports-drift`, `docs:readme-fences`, `arch:check`, `quality:scan` 0.
- Carrier chain on the final head: registry embed -> token checks -> assets barrel -> agent-docs
  prose -> MCP corpus -> publish assets; `check:design-skill`, `check:assets-barrel`,
  `check:agent-docs-prose`, `check:mcp-export-corpus`, `check:publish-assets` all 0.
- Merged current `main` (#2836, harness routing config only; no overlapping files) before push.

## Second CI pass on PR #2845 (`2ca309d`)

34 checks passed, including required `quality` and `check-test`, `build`, `fresh-ui-quality`,
Fresh UI design browser evidence and `figma-component-library`. The non-required "Utility docs
browser and style policy" job failed on two cases this branch introduced: the isolated
`direction` preview never signalled ready (drift 18) and `builderJavaScript` gzip measured
38,492 against 38,000 (drift 19). Reproduced locally on a fresh docs build (38,506), fixed, then:

- `deno task --cwd docs/site build` 0 (`check:fresh-ui` PASS, 97 components)
- docs browser suite (`docs.playwright.config.ts`, all four projects) 0: 170 passed, 6 skipped
- `deno test tools/docs-site/fresh-ui/` 0 (7 passed)
- Gap browser suite on the final CSS 0: 891 tests, 867 passed, 24 skipped by design

## Round 2 (review fixes, `main` merge)

Merged `origin/main` (58925a7c6: #2837 motion/easing tokens and chart ramps, #2851, #2720, #2719).
`gap-fixture.tsx` was resolved by hand (drift 23); the carriers were rebuilt in order.

Fixes (drift 21, 22): DesktopDialog secondary uses `--ns-border` / `--ns-border-hover`; the three
Utility action blocks reset `padding-block`; the notification action keeps `flex-basis: auto`
below 30rem; the reference page states `slot:<name>`; the builder payload README states 38,600;
README typo; provider comments on `contracts` (identity until a second style) and `keyboard` (not
read by any contract test).

CSS after the merge and fixes:

| Budget | post-merge, pre-fix | with fixes | after reclaim | ceiling |
| --- | --- | --- | --- | --- |
| componentCss raw | 383,542 | 383,664 | 383,417 | 384,000 |
| componentCss gzip | 51,483 | 51,503 (FAIL) | 51,481 | 51,500 |
| blocksCss raw / gzip | 35,757 / 5,949 | same | same | 36,000 / 6,000 |
| chartsCss raw / gzip | 14,502 / 2,625 | same | same | 15,000 / 2,700 |
| builderJavaScript raw / gzip | | | 105,441 / 38,506 | 120,000 / 38,600 |

Rendered Utility evidence (`.llm/tmp/2584/shots-r2/`, 16 PNG, plus `r2-measure.log`): every
dialog, notification and update-prompt action is 28px, equal to `--ns-control-height-sm`, in
Light/Dark at 390/1280. Dark Cancel border `oklch(0.348 0 0)` vs primary stroke
`oklch(0.583 0 0)`; light Cancel `oklch(0.885 0 0)`. The notification action is 51px wide
(intrinsic) at every viewport, beside the copy at 390. No colour literal added.

Commands (exit codes):

- `deno task --cwd packages/fresh-ui check` 0; `lint` 0; `test` 0 (1,033 passed, 0 failed)
- `publish-size.test.ts` + `style-extensions.test.tsx` 0 (15 passed)
- `registry:embed` 0, `registry:embed:check` 0, `tokens:embed` 0, `tokens:check` 0,
  `tokens:embed:check` 0
- `gen:assets-barrel` 0, `gen:agent-docs-prose` 0 (committed), `gen:mcp-export-corpus` 0
  (unchanged), `gen:publish-assets` 0 (committed); `check:design-skill`, `check:assets-barrel`,
  `check:agent-docs-prose`, `check:mcp-export-corpus`, `check:publish-assets` all 0
- `docs:components:check` 0 (PASS, 97 components); `deno task --cwd docs/site build` 0
- docs browser suite (`docs.playwright.config.ts`, 4 projects) 0: 170 passed, 6 skipped
- `arch:check` 0; `quality:scan` 0
- gap browser suite (`gap.playwright.config.ts`, light/dark x 390/1280, now including #2837's
  toast fixture) 0: 911 tests, 887 passed, 24 skipped by design, 0 failed
- `css-budget-rejection-proof` 0: +720 compressible bytes -> 384,137 raw FAIL (gzip 51,529 also
  over the 19-byte headroom); +~305 incompressible bytes -> 383,722 raw pass, 51,841 gzip FAIL;
  each restore byte-identical across four carriers and passing
- Not re-run locally: the gallery replay (`fresh-ui-browser` CI job); the round-2 CSS touches only
  Desktop Utility action padding, border roles and redundant resets, and CI runs that job on push.

Before pushing, `main` had moved (#2834, #2859, #2828; no Fresh UI, registry, token or lock
changes). Merged again; the three conflicting or stale carriers took `main`'s side and the chain
was rebuilt in order (prose and publish assets committed). On the merged head: all five carrier
checks, `registry:embed:check`, `tokens:check`, `tokens:embed:check`, `docs:components:check`,
`arch:check`, `quality:scan`, fresh-ui `check` and `lint` 0; `publish-size` +
`style-extensions` 0 (15 passed; componentCss 383,417 / 51,481 unchanged). The browser suites
above ran on the head before this merge, which added no Fresh UI or builder change.

## Round 3 — builder JavaScript after merging #2844

Coordinator merged `main` 7ceaea816 (#2844, two-pane `/create` builder) as f93094ce2 plus carriers
e811f4608. The hosted builder budget test then measured 39,098 gzip against 38,600. Instruction:
no ceiling change; defer code the initial overview does not render, or stop and report.

Diagnosis (browser-measured initial `/create` JS, per file, `main` 37,879 → merged 39,098; see
drift 24). Overview-only deferral bottomed out at 39,006 (direction patch) — reported. The
coordinator approved (1) loading `docs/search.js` on first use and (4) `direction.tsx` without
`cloneElement`; (2) icon-set split and (3) tailwind-merge reclaim stay with #2863.

Implementation (43cc29dc8, carriers c7570465f):

- `shell.js` owns the search dialog lifecycle (trigger click/Space, Cmd/Ctrl+K toggle, Enter guard,
  Escape, backdrop, focus return via `returnValue`, reload button) and imports `search.js` on the
  first open; `search.js` exports `opened()` and keeps query/results logic. `base.vto` drops the
  script tag. Failed import: unavailable state, promise reset, nothing thrown.
- `direction.tsx` child path uses `h(type, { key, ref, ...props, ...attributes })`; new contract
  test pins key, children and `boundaryRef` replacing the child ref.
- `payload-budgets.ts` comment and `tools/docs-site/fresh-ui/README.md` updated; ceilings
  unchanged.

| Initial `/create` JS | raw | gzip |
| --- | --- | --- |
| `main` 7ceaea816 | 104,419 | 37,879 |
| merged e811f4608 | 108,556 | 39,098 |
| final (shell 1,264 → 1,987; search.js 3,162 → deferred; Preact core 6,046 → 5,966) | 100,236 | 36,567 |
| ceiling | 120,000 | 38,600 |

Site build static `check:fresh-ui` closure: 93,943 raw / 34,727 gzip.

Failing-first: the four new docs browser tests (first click with an early query, shortcut with
Escape before load and reuse, load failure, builder initial requests) were run against a
git-archive build of e811f4608 (light-1280 and dark-390): 8/8 failed — `search.js` requested at
load (3 tests) and no unavailable state when the script is aborted (1 test).

Commands (exit codes), on the final head:

- carriers in order: `registry:embed`, `tokens:embed` (no change), `gen:assets-barrel`
  (committed), `gen:agent-docs-prose`, `gen:mcp-export-corpus`, `gen:publish-assets` (no change)
- `check:design-skill`, `check:assets-barrel`, `check:agent-docs-prose`,
  `check:mcp-export-corpus`, `check:publish-assets` all 0; `registry:embed:check`, `tokens:check`,
  `tokens:embed:check` 0
- `deno task --cwd packages/fresh-ui check` 0, `lint` 0, `test` 0 (1,034 passed, 0 failed)
- `deno task docs:components:check` 0 (PASS, 97 components)
- `deno test --allow-read --allow-run --allow-env --allow-write=.llm/tmp tools/docs-site/fresh-ui/`
  0 (10 passed)
- `deno run -A tools/docs-site/check-reproducible.ts` 0 (two builds, 1,511 files, 0 differences);
  `deno task --cwd docs/site build` 0 within it and via `check:agent-docs-prose`
- docs browser suite (`docs.playwright.config.ts`, 4 projects) 0: 193 passed, 11 skipped
- gap specs `desktop-controls`, `desktop-lifecycle`, `toast` (4 projects) 0: 64 passed
- `deno task e2e:cli` and `netscript-local-docker`: not run (N5 memory hold; no scaffold change)

`main` had not moved past 7ceaea816 at push time; no further merge.
