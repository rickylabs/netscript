# Worklog — feat-fresh-ui-2410--tokens-group

## 2026-12-06 — Research & Planning
- Checked out branch `feat/fresh-ui-2410-tokens-group` at `origin/main` (`b01c8efba`).
- Read #2410 and #2869 in full and linked both issues to the thread.
- Read `AGENTS.md`, `netscript-doctrine`, `netscript-cli`, `netscript-tools`, `netscript-pr`, `netscript-deno-toolchain`, `packages/fresh-ui/tokens/README.md`, PR #2408 body/diff, and `@netscript/cli` `deno doc`.
- Audited Box 1 on `b01c8efba`:
  - `deno task --cwd packages/fresh-ui tokens:check` (frozen): PASS (exit 0), 90 SD outputs, 24 presets.
  - `deno run --frozen --allow-read=. --allow-env packages/fresh-ui/scripts/build-tokens.ts --check`: PASS (exit 0).
  - `deno.lock` and `packages/fresh-ui/deno.lock` both resolve `style-dictionary@5.7.1 -> glob@13.0.6 -> path-scurry@2.0.2 -> lru-cache@11.5.1`.
  - `.github/workflows/fresh-ui-quality.yml` already runs `--gate fresh-ui-token-quality`, `--gate fresh-ui-tokens`, and `--gate fresh-ui-token-build`, asserted by `.llm/tools/validation/fresh-ui-quality_test.ts`.
- Audited Box 3 on `b01c8efba`:
  - `deno task --cwd packages/fresh-ui tokens:validate`: PASS (exit 0) — 96 inputs, 48 effective contexts, 1,216 registered roles, 10,772 contrast uses, 0 exact source exclusions, 58 exempt inactive text uses.
  - Direct check of all 24 shipped presets × Light & Dark confirmed 0 `*-fg` (< 4.5:1) or `ring` (< 3:1) failures across all presets.
  - Identified gaps: `assertContrastCoverage` did not explicitly enforce `ring` on both `bg` and `surface`, contrast helpers were not exported from `@netscript/fresh-ui/tokens`, and no CLI command exposed app-side contrast verification (`netscript tokens check`).
- Audited Box 4 on `b01c8efba`:
  - `tokens.ts.template` uses `manifest.ramps`/`manifest.allRamps` directly (not derived from `allTokens`), so app-added ramps do not appear and ramp order is non-canonical (`amber` before `gray`).
- Audited Box 6 (#2869 item 1) on `b01c8efba`:
  - Confirmed `token-files.ts`, `build-app-tokens.ts`, `init-app-tokens.ts`, `clean-app-tokens.ts`, `preset-tokens.ts`, `figma-theme-files.ts` bypass `createPathContainment` on symlinks; `copy-files.ts` does not block `tokens.config.json`; `DenoFileSystem.walk()` yields symlinks with `{ isFile: false, isDirectory: false }`.
- Wrote `plan.md` and `drift.md`.

## 2026-12-06 — Implementation & Failing-First Evidence
- **Box 1 (frozen lock + CI `tokens:check`)**: Confirmed already landed on `b01c8efba` (`path-scurry@2.0.2 -> lru-cache@11.5.1` in both `deno.lock` and `packages/fresh-ui/deno.lock`; `.github/workflows/fresh-ui-quality.yml` already runs `--gate fresh-ui-tokens` / `--gate fresh-ui-token-quality` / `--gate fresh-ui-token-build`). Zero lockfile or workflow edits made.
- **Box 2 (`netscript ui:theme`)**:
  - Implemented `generateBrandTheme` & `stripBrandThemeBlock` in `packages/fresh-ui/src/tokens/adapters/brand-theme.ts` and contract types in `packages/fresh-ui/src/tokens/domain/css-contrast-contract.ts`, exported from `packages/fresh-ui/tokens.ts`.
  - Reuses the #2408 `color-mix(in oklab, ...)` derivations (tints, borders, hovers, accent, ring) with computed sRGB fallbacks, designed dark-mode primary lightness without inverting dark surfaces, validates Light/Dark WCAG AA contrast, refuses unsafe colors (`#ffff00`, `#f8fafc`, `#111111`, `transparent`) with clear diagnostics, changes no other token, and adds no theme item.
  - Wired `applyBrandTheme` (`packages/cli/src/kernel/application/ui/theme/apply-brand-theme.ts`) and `createUiThemeCommand` (`packages/cli/src/public/features/ui/theme/theme-ui-command.ts`) into `public-command-tree.ts` with `--primary`, `--radius sharp|default|soft`, `--font`, `--dry-run`, `--app`, `--project-root`, `--json`, and `createPathContainment` / `planUiWrites`.
- **Box 3 (Foreground + focus-ring contrast check)**:
  - Strengthened `assertContrastCoverage` in `packages/fresh-ui/src/tokens/domain/check-token-contrast.ts` to explicitly require `ring` against `bg`, `surface`, and `card` (>= 3:1) whenever declared. Failing-first proof: immediately caught missing `ring/card` in two synthetic unit fixtures in `packages/fresh-ui/tests/tokens/contrast.test.ts` (`Error: Missing focus ring contrast coverage: ns-one/light/ring/card` and `cupertino/light/ring/card`).
  - Added `checkTokensCssContrast` / `assertTokensCssContrast` / `resolveCssSchemeTokens` in `packages/fresh-ui/src/tokens/adapters/css-token-contrast.ts` and exposed `netscript tokens check` (`packages/cli/src/kernel/application/tokens/check-app-tokens.ts` + `packages/cli/src/public/features/tokens/tokens-group.ts`).
  - Verified all 24 shipped presets × Light & Dark pass with 0 failures (0 preset token fixes required). Negative controls prove `tokens check` fails on `primary-fg/primary < 4.5:1` and `ring/* < 3:1`.
- **Box 4 (`/design/tokens` dynamic ramp list)**:
  - Replaced `manifest.ramps`/`manifest.allRamps` lookup in `packages/cli/src/kernel/assets/app/routes/(design)/design/(_shared)/tokens.ts.template` with exported `deriveColorRamps(allTokens)` (known ramps `gray`, `copper`, `teal`, `slate`, `red`, `amber` first, then remaining/app-added ramps alphabetically, steps ascending numerically).
  - Failing-first proof against `main`: running `main`'s template against tokens containing `gray`, `amber`, and app-added `cobalt` returned only `["amber"]`; new template returns `["gray", "amber", "cobalt"]` (and `["gray", "red", "amber", "cobalt", "indigo", "zircon"]` in `design-tokens-model_test.ts`).
- **Box 5 (`netscript ui:update [theme-seed] --tokens-only`)**:
  - Added frozen v0.0.8 released-output fixture `packages/cli/tests/fixtures/released-output/theme-tokens.json` (captured verbatim from tag `v0.0.8` / `a833dfa8a`).
  - Implemented `updateUiTokensOnly` and `mergeManagedTokensCss` in `packages/cli/src/kernel/application/ui/theme/update-tokens-only.ts` and wired `--tokens-only`, `--dry-run`, `--json` into `packages/cli/src/public/features/ui/update/update-ui-command.ts`.
  - Replaces only `/* netscript:managed-tokens:start */`..`/* netscript:managed-tokens:end */`, preserves local overrides / custom CSS / `ui:theme` brand block outside the managed block, extracts inline app custom properties from v0.0.8 files, reports added/updated/removed tokens, fails closed on malformed markers, and leaves `styles.css`, components, and absent lock files untouched.
- **Box 6 (#2869 item 1: token path containment)**:
  - Routed every token config, override, source read, and output write through `createPathContainment` / `PathContainmentError` in `token-files.ts`, `build-app-tokens.ts`, `init-app-tokens.ts`, `clean-app-tokens.ts`, `preset-tokens.ts`, `figma-theme-files.ts`, `init-ui-command.ts`, `check-app-tokens.ts`, `apply-brand-theme.ts`, and `update-tokens-only.ts`.
  - Added `tokens.config.json` to protected metadata in `copy-files.ts`.
  - Left #2869 item 2 (`remove-ui-page.ts`) untouched.
  - Verified symlinked `tokens/linked.json` and `assets/tokens.css` escaping the app fail with `PathContainmentError('link-escape')` before any outside read or write across `tokens build`, `tokens init`, `tokens clean`, `tokens check`, `ui:apply --preset`, `ui:init --preset`, `ui:theme`, and `ui:update --tokens-only`.

## 2026-12-06 — Carrier Regeneration & Verification Gates
- Regenerated carriers in order: `tokens:embed` -> `gen:assets-barrel` -> `gen:agent-docs-prose` -> `gen:mcp-export-corpus` -> `gen:publish-assets`.
- Carrier checks:
  - `deno task --cwd packages/fresh-ui tokens:embed:check`: exit 0
  - `deno task check:assets-barrel`: exit 0
  - `deno task check:agent-docs-prose`: exit 0
  - `deno task check:mcp-export-corpus`: exit 0
  - `deno task check:publish-assets`: exit 0
- Verification gates:
  - `deno task --cwd packages/fresh-ui tokens:check` (frozen): exit 0 (90 SD outputs, 24 presets)
  - `deno task --cwd packages/fresh-ui tokens:validate`: exit 0 (96 inputs, 48 effective contexts, 1,216 roles, 10,772 pairs, 0 active failures, 0 exclusions)
  - `deno task --cwd packages/fresh-ui check`: exit 0 (450 files)
  - `deno task --cwd packages/fresh-ui lint`: exit 0 (450 files)
  - `deno task --cwd packages/fresh-ui test`: exit 0 (1,040 passed / 0 failed)
  - `deno task --cwd packages/cli check`: exit 0
  - `deno task quality:cli`: exit 0 (0 lint findings / 0 fmt findings; removed formatted `ui-app-root-command_test.ts` from baseline)
  - `deno task quality:scan`: exit 0
  - `deno task arch:check`: exit 0
  - `deno task doc:lint --root packages/cli`: exit 0 (0 errors across `./mod.ts`, `./scaffolding.ts`, `./testing.ts`)
  - `deno task doc:lint --root packages/fresh-ui`: `./tokens.ts` 0 errors (125 pre-existing errors in untouched `./interactive.ts` and `./contracts.json`)
  - `deno run --allow-read --allow-write --allow-run .llm/tools/run-deno-test.ts -- --allow-all packages/cli`: 3,464 passed / 3 ignored / 5 failed in parallel run (4 Chrome-only browser tests under `packages/cli/e2e/tests/application/gates/scaffold/` with no Chrome binary on host: `generated-browser-conformance_test.ts` lines 56, 198, 217 and `generated-client-cache_test.ts` line 41; plus `listener-fault-controller_test.ts:10`, which passed 4/4 standalone in 30ms).
