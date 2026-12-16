# Independent IMPL-EVAL — RFC 0017 S4c-1 at `980d6a1a122333b26106a23decce5d40e514ac0f`

- **Verdict:** **PASS** (no S4c-1 blockers; **no merge clearance** — coordinator owns the integrated full Fresh UI suite and `scaffold.runtime` E2E).
- **Reviewed HEAD:** `980d6a1a122333b26106a23decce5d40e514ac0f` (`fix/fresh3-s4c1-integrated-local`, clean working tree in `/home/agent/projects/netscript/worktrees/fix-fresh3-s1a-stream-catalogs`).
- **Commit scope evaluated:**
  - `94dbb4180b2e0ac0b5534d244b3f8fdd4a7c4d4e..a971890284eb6c08117d7309bab378192634c584` (`f1becc0a4`, `8d40e9212`, `686295766`, `2d10b288b`, `ae2ec95df`, `8af6c1536`, `b1f78169f`, `d3064d0b3`, `a97189028`)
  - Preserved S3 client evidence and standards-mode assertion (`d1921035a`, `090eb6162`)
  - Protected `next` PR CI merge (`c3182c335` merged at `980d6a1a1`)

## Blockers

None.

## Area-by-Area Evaluation

### 1. CLI Registry, Resolvers, and Dependency Closure
- **Registry & workspace inventory:** `packages/cli/src/kernel/constants/jsr-specifiers.ts`, `packages/cli/src/kernel/constants/scaffold/scaffold-packages.ts`, and `packages/cli/src/kernel/constants/scaffold/scaffold-workspace-packages.ts` wire `fresh-runtime` (`@netscript/fresh-runtime`, `./runtime`, `./vite`) across JSR specifiers, scaffold package constants, local workspace members, and `SCAFFOLD_JSR_RELEASE_PACKAGES` (`minimumDependencyAge.exclude`).
- **Resolvers & import maps:** `packages/cli/src/kernel/adapters/scaffold/import-resolver.ts`, `packages/cli/src/maintainer/adapters/local-import-resolver.ts`, `packages/cli/src/public/adapters/jsr-import-resolver.ts`, and `packages/cli/src/kernel/adapters/templates/app/generate-app-deno-json.ts` emit consistent targets in both `local` (`../../packages/fresh-runtime/...`) and `jsr` (`jsr:@netscript/fresh-runtime@0.0.11{,/runtime,/vite}`) modes while leaving `SCAFFOLD_APP_IMPORTS`, Fresh 2 tasks, lint tags, and `exclude: ['**/_fresh/*']` untouched for S4c-2.
- **Closure & verifier:** `packages/cli/src/kernel/domain/dependency-closures/netscript-web-runtime-closure.ts` and `packages/cli/src/kernel/templates/workspace/dependency-closure-verifier.ts` add `@netscript/fresh-runtime` (`['.', './runtime', './vite']`) to the lockstep release closure, fix package-boundary matching (`split('/').slice(0, 2).join('/')`) so `@netscript/fresh-runtime` is never conflated with `@netscript/fresh`, reject empty/missing/range/mixed/split/misdirected resolutions, and keep `@netscript/fresh-ui` excluded.
- **Plugin mutator:** `packages/cli/src/kernel/adapters/plugin/workspace-mutator.ts` adds `@netscript/fresh-runtime` to `PLUGIN_KIND_SOURCE_IMPORTS` for `ai` and `stream` only, restricted to JSR consumer projects so local-source workspaces resolve the copied member directly.

### 2. Copiers & Build-Output Exclusions
- `packages/cli/src/maintainer/adapters/packages-copier.ts`, `packages/cli/src/maintainer/adapters/plugin-file-collector.ts`, and `packages/cli/e2e/src/adapters/showcase/packed-build.ts` add `'.output'` alongside `'_fresh'`.
- `packages/cli/src/maintainer/adapters/packages-copier_test.ts` proves exact directory matching (omitting `_fresh` and `.output` while preserving `.output-preview`) across `packages/fresh-runtime`, `plugins/streams`, and `apps/web`, and verifies `packages/fresh-runtime/deno.json` is copied.
- `8d40e9212` is purely formatting/unused-variable cleanup (`packages-copier.ts` single-quote normalization, unused `appRoot` removal in `dependency-closure-verifier_test.ts`) with no behavioral change.

### 3. Actual Generated App, Probes, and Streams Samples
- Direct emission inspection (`generateDenoJson`, `generateAppDenoJson`, `streamConsumerScaffolder.emit`) confirmed:
  - Local root `deno.json` includes `./packages/fresh-runtime`; JSR root `deno.json` excludes `jsr:@netscript/fresh-runtime` from `minimumDependencyAge`.
  - Local and JSR app `deno.json` both emit `@netscript/fresh-runtime`, `@netscript/fresh-runtime/runtime`, and `@netscript/fresh-runtime/vite` alongside existing Fresh 2 / Vite 7 / Preact 10 entries.
  - `plugins/streams/src/adapter/resources/consumer/consumer.stub.ts` emits `import { createDefine } from '@netscript/fresh-runtime';` in `streamConsumerSeedStub`, and `deno task check:emitted-samples` passes across all 56 emitted TypeScript samples from 42 artifact paths.
- `packages/cli/e2e/src/application/gates/scaffold/probe-generated-guarded-service.ts` resolves local `@netscript/fresh-runtime` relative to `apps/web` before relocating to the project-root probe map, fails fast if missing, and conditionally forwards `fresh` while declared during transition.
- `packages/cli/e2e/src/application/gates/scaffold/generated-guarded-service_test.ts` and `packages/cli/e2e/tests/application/gates/scaffold/generated-browser-auth-policy_test.ts` switch their `apps/web/utils.ts` fixtures to `@netscript/fresh-runtime`.

### 4. Active Shell Metadata & Peer Handling
- **Active `<Head>` collector (`ae2ec95df`):** Instead of unconditionally switching `packages/cli/src/kernel/assets/showcase/ai/app/page.tsx.template` to `@netscript/fresh-runtime/runtime` (which silently drops `<title>` replacement under the active Fresh 2 `appWrapper` shell), `showcaseHeadModule()` in `packages/cli/src/kernel/adapters/showcase/showcase-files.ts` binds `'fresh/runtime'` while `SCAFFOLD_APP_IMPORTS.fresh` is present and automatically emits `'@netscript/fresh-runtime/runtime'` once S4c-2 drops it. All template callers (`scaffold-showcase.ts`, `tests/showcase-ai/fixture.ts`, `tests/fresh-runtime-scaffold_test.ts`) pass `showcaseHead`, and `embedded.generated.ts` matches source templates (`NorthwindChat.tsx.template` `useRef<... | undefined>(undefined)` and `page.tsx.template`).
- **Showcase peer handling (`2d10b288b`):** `packages/cli/tests/showcase-ai/fixture.ts` writes `generatePackageJson('local')`, sets `imports.vite` and `imports.preact` from `SCAFFOLD_APP_IMPORTS`, clears flattened `preact/*` subpaths so Deno derives them from the app's Preact root independent of `Deno.readDir` order, and sets `nodeModulesDir: 'none'`.
- **No false-green tests observed:** `packages/cli/tests/fresh-runtime-scaffold_test.ts` executes real Deno subprocesses verifying module URLs and function identity (`createDefine === viaServer`, `Head === component`, `typeof fresh === 'function'`) and renders the generated assistant through both real Fresh 2 `appWrapper` and `@netscript/fresh-runtime` `App` shells asserting exact single `<title>` replacement.

### 5. Checkout-Linked Test Fixtures, Generated MCP Docs, Preserved Client Evidence, and `next` Merge
- **14 CLI test fixes (`b1f78169f`, `d3064d0b3`):** 13 ephemeral fixtures that `file:`-import checkout packages now use the repository's `catalog` (matching how `copyLocalPackages` materializes `"catalog:"` in real local scaffolds) so Deno can satisfy `@prefresh/vite` from linked workspace member `packages/fresh-runtime/deno.json`. `installed-runtime-registry-integration_test.ts` preserves `SCAFFOLD_WORKSPACE_CATALOG` for non-`file:` JSR fixtures. `render-resource-slice_test.ts` derives `repo` from `import.meta.url` instead of `Deno.cwd()`. None of these weaken production scaffold assertions.
- **Generated MCP docs (`8af6c1536`):** Diff inspection confirmed all 77 modified rows in `packages/mcp/src/infrastructure/docs/agent-docs-prose.generated.ts` are exclusively `pages/design-system/components/*/index.md` (zero non-component prose drift), with matching updated provenance in `packages/mcp/src/publish-assets.generated.ts` (`sha256: 405919b4b6a2ba226a91397e445f4e9a5ae66d951878f6ab52daadc4bd537b1c`).
- **Pre-cutover invariants:** `git diff 94dbb4180..980d6a1a1` is empty for root `deno.json`, root `deno.lock`, `packages/fresh/deno.json`, `packages/fresh-ui/deno.{json,lock}`, `packages/fresh-runtime/deno.json`, and `scaffold-app-catalog.ts`.
- **Preserved client evidence & `next` merge (`d1921035a`, `090eb6162`, `c3182c335`, `980d6a1a1`):** `tools/compat/fresh-ui-preact11/preact11-stack_browser.ts` cleanly adds the `document.compatMode === 'CSS1Compat'` assertion; `980d6a1a1` is a clean merge of PR #3000 (`c3182c335`) with identical 8-file diff and zero conflict damage.

## Tests & Checks Actually Run (at `980d6a1a1`)

All commands ran read-only against `/home/agent/projects/netscript/worktrees/fix-fresh3-s1a-stream-catalogs` with `TMPDIR=/tmp/opencode` and left `git status` clean:

| Command / Target | Result |
| --- | --- |
| `deno task check:netscript-jsr-specifiers` | PASS (`scanned=3759 allowances=1 ranges=0 failures=0`) |
| `deno task check:scaffold-versions` | PASS (`9 scaffold pin(s) are stable`) |
| `deno task check:publish-assets` | PASS |
| `deno task check:child-health-docs` | PASS |
| `deno task check:mcp-export-corpus` | PASS (`47` packages, `396` subpaths, `11,753` symbols, `sha256: 033e2c77...`) |
| `deno task check:emitted-samples` | PASS (`56` emitted TypeScript samples from `42` artifact paths) |
| Focused S4c-1 + `next` CI test batch (12 files: closure, import-resolver, verifier, scaffold-workspace-packages, workspace-mutator, generators-config, packages-copier, jsr-import-resolver, `fresh-runtime-scaffold_test.ts`, `plugins/streams/.../resources.test.ts`, `draft-workflow-policy.test.ts`, `canary-notes_test.ts`) | PASS (`76 passed (30 steps) | 0 failed`) |
| `packages/cli/tests/showcase-ai/showcase_ai_test.ts` + `packages/cli/e2e/src/application/gates/scaffold/generated-guarded-service_test.ts` | PASS (`2 passed | 0 failed`, including rendered showcase `check`/`lint`/`fmt`/21 inner tests and guarded-service positive + negative controls) |
| Fixed checkout-linked fixture sample (5 files: `project-config-loader_test.ts`, `browser-auth-reconciler_test.ts`, `generate-apphost-deno-json_test.ts`, `aspire-cli-task_test.ts`, `installed-runtime-registry-integration_test.ts`) | PASS (`49 passed | 0 failed`) |
| `packages/mcp/tests/published-docs-corpus_test.ts` + `packages/mcp/tests/release-embedded-docs-corpus_test.ts` | PASS (`10 passed | 0 failed`) |
| `packages/cli/src/kernel/constants/scaffold/scaffold-app-catalog_test.ts` + `packages/cli/src/kernel/application/ui/registry-deno-json_test.ts` | PASS (`7 passed | 0 failed`) |
| Read-only `deno eval` emission probe (`generateDenoJson`, `generateAppDenoJson`, `showcaseHeadModule`, `streamConsumerScaffolder`) | PASS |

## Evidence Inspected (Not Re-run Here)

- `.llm/runs/2026-12-16-fresh3-s4c1/{worklog.md,drift.md,gates.md}`:
  - 43 gate receipts (40 PASS, 2 nonterminal `RUNNING` wrapper attempts for `packages/cli` test, 1 inherited pre-sync `check:agent-docs-prose` FAIL at `2d10b288b` resolved at `8af6c1536`).
  - Direct full CLI member test transcript (`checked-member-test`, SHA-256 `369257f2...`): 2,836 passed, 727 steps, 0 failed, 3 opt-in Garnet Docker tests ignored.
  - Unmodified `packages/fresh-ui/tests/registry/markdown-renderer.test.ts` rerun (3/3 passed, closing the S3/S4a Markdown Vite SSR blocker).
  - Showcase mounted Chromium test (`showcase_ai_browser.ts`) and 182 scaffold E2E gate tests.
- `/home/agent/projects/netscript/artifacts/2026-12-16-fresh3-s4c1/integrated-980d6a1a1/`:
  - `receipts3.log` corroborates the 43 receipts (`PASS: 40, RUNNING: 2, FAIL: 1`).
  - `sync2.log` shows a clean docs-site build + `check:fresh-ui` (`112` components, `24` presets) in a temporary merge rehearsal; `sync.txt` / `sync.log` record an expected generated-file merge conflict on `publish-assets.generated.ts` in that external rehearsal (resolved by regeneration; not a defect at `980d6a1a1`).
  - `freshUI.log`, `runtime/console.log`, and `peer-next.log` were still in progress at inspection time (no final `fresh-ui.json` or `runtime/report.json` written yet).

## Scope Separation & Known Non-Blocking Limits

- **Belongs to S4c-2 (not S4c-1):** Atomic root `catalog` + lock cutover to `vite@8.4.1` / `preact@^11.2.0`; removing `package.json` local `overrides` and `SCAFFOLD_APP_IMPORTS.fresh`; switching `utils.ts.template`, `_layout.tsx.template`, `vite.config.ts.template`, and `generate-app-deno-json.ts` tasks/excludes (`.output/`); and re-checking `@netscript/fresh-runtime/vite` type-checking once Vite 7 / Preact 10 overrides are removed (the 6 pre-cutover diagnostics documented in `worklog.md` are expected under Vite 7 / Preact 10 overrides).
- **Belongs to S4c-3 (not S4c-1):** Retiring `@fresh/init`, `FRESH_PLUGIN_VITE`, the transitional `appConfig.imports.fresh` fallback in `probe-generated-guarded-service.ts:153`, switching `packages/fresh-runtime/deno.json` temporary `npm:` pins to `"catalog:"`, and updating remaining Preact 10 references.
- **Belongs to S4d (not S4c-1):** Live published JSR registry resolution/transport verification (offline staged JSR probes do not prove registry fetch), browser navigation coordinator cutover, docs migration (including cosmetic `Fresh 2.x` doc comment in `plugins/streams/src/adapter/resources/consumer/consumer.stub.ts:112`), and deleting `tools/compat/fresh-ui-preact11/`.
- **Known standalone npm/JSR packaging limitation:** As documented in `worklog.md`, `deno pack` JS export projection produces declaration warnings (38 Fresh / 23 runtime) and TS2558/TS2769 errors when mapped directly to `.js` files outside JSR/npm conditional type resolution; it is not a substitute for JSR publication verification in S4d. (Minor non-blocking note: `plugin-import-rewriter.ts:rewritePackagePathToJsr` has no special-case subpath mapping for `packages/fresh-runtime/src/entrypoints/*.ts`, which is currently unexercised because no plugin imports `fresh-runtime` via relative paths.)
- **Review limits:** Per instructions, this review did not run heavy builds, `check:assets-barrel` (mutating), `check:agent-docs-prose` (docs build), browser tests, Docker, the full Fresh UI suite, or `scaffold.runtime` runtime E2E. The coordinator owns the integrated full Fresh UI suite and runtime E2E completion; **no merge clearance is issued here**.
