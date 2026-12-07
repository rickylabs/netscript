# Worklog: Agent UI S9 (#2751)

- **Branch:** `feat/agent-ui-s9-frontend-contributions` from `b6227a647`
- **Issue:** `#2751` (Part of `#2741`)

## Log

- **Research:** Verified RFC 0010 (`packages/plugin-frontend-core`), S8 contracts (`packages/contracts/src/mcp/{ui-resources,ui-validators}.ts`), S1 security guard (`packages/ai/src/a2ui/domain/security.ts`), transactional emitter (`packages/cli/src/public/features/generate/frontend/`), and 6-state doctor (`packages/cli/src/public/features/plugins/doctor/contributions/`).
- **F-16 / F-1 audit:** Confirmed `packages/plugin-frontend-core/src/contracts/v1/` (12/12) and `packages/cli/src/public/features/plugins/doctor/contributions/` (12/12) are at capacity; `packages/ai/src/a2ui/domain/security.ts` is 254/300 lines; `resolve-frontend-items.ts` is 482/500 lines and `resolve-frontend.ts` is 495/500 lines. Planned helper placement in `packages/plugin-frontend-core/src/internal/agent-ui-checks.ts` and `packages/cli/src/public/features/generate/frontend/resolve-agent-ui-items.ts` (11/12).
- **Plan written:** `.llm/runs/feat-agent-ui-s9-2751--contributions/plan.md`.
- **Implementation (`@netscript/plugin-frontend-core`):**
  - Added `src/internal/agent-ui-uris.ts` (342 lines) and `src/internal/mcp-app-meta.ts` (188 lines) — split from the planned `agent-ui-checks.ts` to stay well under the 500-line F-1 cap and keep `src/contracts/v1/` at 12/12 (F-16).
  - Extended `src/contracts/v1/kinds.ts`, `define.ts`, `authoring-checks.ts`, `secrets.ts`, `mod.ts`, and `mod.ts` with `a2ui-catalog` (`A2uiCatalogContribution`, `A2uiCatalogUri`, `isValidA2uiCatalogUri`, `assertValidA2uiCatalogUri`) and `mcp-app-resource` (`McpAppResourceContribution`, `McpAppResourceUri`, `MCP_APP_CSP_KEYS`, `MCP_APP_PERMISSION_KEYS`, `McpAppResourceCsp`, `McpAppResourcePermissions`, `McpAppResourceUiMeta`, `McpAppResourceMeta`, `isValidMcpAppResourceUri`, `assertValidMcpAppResourceUri`, `assertValidMcpAppResourceMeta`), plus `assertNoUnredactedMetadataSecrets`.
  - Updated `README.md`, `docs/site/reference/plugin-frontend-core/index.md`, and tests (`surface_test.ts`, `define_test.ts`, `authoring-boundary_test.ts`, `authoring-guards_test.ts`, `redaction_test.ts`). Zero new runtime imports; zero changes to `scaffold.plugin.json`.
- **Implementation (`@netscript/ai` secret-handle bridge):**
  - Updated `packages/ai/src/a2ui/domain/security.ts` (294/300 lines) and `packages/ai/src/a2ui/mod.ts` to add `ConcreteRedactedSecretHandle` and bridge `isRedactedSecretHandle` / `assertNoUnredactedSecrets` across both exact `StructuralRedactedSecretHandle` and exact RFC 0010 `ConcreteRedactedSecretHandle`, rejecting smuggled/hidden/symbol/accessor properties.
  - Added tests in `packages/ai/tests/a2ui_basic_catalog_and_security_test.ts`.
- **Implementation (`@netscript/cli` emitter & 6-state doctor):**
  - Added `packages/cli/src/public/features/generate/frontend/resolve-agent-ui-items.ts` (keeps `generate/frontend/` at 11/12 and `resolve-frontend.ts` / `resolve-frontend-items.ts` <= 500 lines).
  - Wired `a2ui-catalog` and `mcp-app-resource` through `contracts.ts`, `resolve-frontend-items.ts`, `resolve-frontend.ts`, `render-frontend.ts`, `emit-frontend-registry.ts`, and `mod.ts` (byte-identical output when neither kind is present; fail-closed on unredacted secrets, missing exports, invalid URIs, and disallowed CSP/permissions before live mutation).
  - Wired `a2uiCatalogs` and `mcpAppResources` into `packages/cli/src/public/features/plugins/doctor/contributions/generated-output-checks.ts` (keeping `contributions/` at 12/12).
  - Added emitter tests in `emit-frontend-registry_test.ts` and 6-state doctor tests in `contribution-doctor_test.ts`.
- **Generated carriers refreshed:**
  - `packages/mcp/src/infrastructure/export-surfaces/export-surface-corpus.generated.ts` (`deno task gen:mcp-export-corpus --allow-dirty`)
  - `packages/mcp/src/infrastructure/docs/agent-docs-prose.generated.ts` (`deno task gen:agent-docs-prose`)
  - `packages/mcp/src/publish-assets.generated.ts` (`deno task gen:publish-assets`)

## Observed Validation Results

- `deno task --cwd packages/plugin-frontend-core check && deno task --cwd packages/plugin-frontend-core test && deno task --cwd packages/plugin-frontend-core publish:dry-run` — exit 0 (70 passed, 0 failed; 0 slow types)
- `deno run --allow-read --allow-write --allow-run .llm/tools/run-deno-doc-lint.ts --root packages/plugin-frontend-core --pretty` — exit 0 (`totalErrors: 0`, `totalPrivateTypeRef: 0`, `totalMissingJSDoc: 0`)
- `deno run --allow-read --allow-run .llm/tools/run-deno-lint.ts --root packages/plugin-frontend-core --ext ts,tsx` & `run-deno-fmt.ts` — exit 0 (0 findings)
- `deno task --cwd packages/ai check` & `run-deno-test.ts -- --allow-read packages/ai/tests/a2ui_basic_catalog_and_security_test.ts` — exit 0 (3 passed, 0 failed); `run-deno-lint.ts` & `run-deno-fmt.ts` on touched `packages/ai` files — exit 0 (0 findings)
- `deno task --cwd packages/cli check` — exit 0
- `run-deno-test.ts -- --allow-all packages/cli/src/public/features/generate/frontend/emit-frontend-registry_test.ts packages/cli/src/public/features/generate/frontend/route-collisions_test.ts packages/cli/src/public/features/generate/replace-set/replace-set-transaction_test.ts packages/cli/src/public/features/plugins/doctor/contributions/contribution-doctor_test.ts` — exit 0 (34 passed, 0 failed)
- `run-deno-test.ts` on `frontend-lifecycle_test.ts`, `contribution-doctor-regressions_test.ts`, `contribution-doctor-e2e_test.ts`, `frontend-handshake-probe_test.ts`, `frontend-module-resolver_test.ts`, `frontend-handshake-cache-store_test.ts` — exit 0 (64 passed, 0 failed)
- `deno task quality:cli` — exit 0 (0 lint findings, 0 fmt findings)
- `deno task quality:gate` (`quality:scan` + `arch:check`) — exit 0 (`findings: []`; `plugin-frontend-core`: `FAIL=0 WARN=0`; 0 warnings on touched `ai` & `cli` files)
- `deno task release:preflight` — exit 0 (0 findings)
- `deno task docs:exports-drift` — exit 0
- `deno task docs:links` — exit 0 (`docs=78 broken-links=0 broken-anchors=0 orphans=0`)
- `deno task docs:jsdoc-examples` — exit 0 (`checked=786 failures=0`)
- `deno check --unstable-kv packages/mcp/mod.ts` — exit 0
- `deno task check:mcp-export-corpus` — exit 0 (`sha256: 8102f431...`, 40 packages, 335 subpaths, 10849 symbols)
- `deno task check:agent-docs-prose` — exit 0 (`sha256: ca1fee8b...`)
- `deno task check:publish-assets` — exit 0

## Round 2 (IMPL-EVAL R1 Remediation)

- **P2-1 (Global URI uniqueness):**
  - Added `normalizeAgentUiUriKey` in `packages/plugin-frontend-core/src/internal/agent-ui-uris.ts` and per-envelope duplicate `catalogUri`/`resourceUri` checks in `packages/plugin-frontend-core/src/contracts/v1/define.ts`.
  - Added cross-plugin and multi-mount URI collision pass `checkAgentUiUriCollisions` in `packages/cli/src/public/features/generate/frontend/agent-ui-policy.ts`, wired into `resolve-frontend.ts` (`FrontendEmissionError('uri-collision', ...)` with multi-mount remediation guidance in emit mode; `load-failure` quarantine on every colliding participant in diagnose/doctor mode).
  - Documented global URI uniqueness / multi-install policy in `kinds.ts` JSDoc, `packages/plugin-frontend-core/README.md`, and `docs/site/reference/plugin-frontend-core/index.md`.
- **P2-2 (Secret-shaped keys & path redaction):**
  - Updated `assertNoUnredactedMetadataSecrets` in `packages/plugin-frontend-core/src/contracts/v1/secrets.ts` to test every own string key (including nested objects and arrays) against `SECRET_METADATA_VALUE_PATTERN` and sanitize all path/key segments in error messages via `sanitizeMetadataSegment` / `formatSafeMetadataPath` (`<redacted>`).
- **P2-3 (`htmlAssetExport` contract & `.html` rejection):**
  - Defined and documented the contract: `htmlAssetExport` must resolve to a JS/TS module (`.ts`, `.mts`, `.tsx`, `.js`, `.mjs`, `.jsx`) whose `default` export is the HTML string (`export default "<!doctype html>..."`).
  - Rejected raw `.html`/`.htm` refs in `authoring-checks.ts` and non-JS/TS resolved targets in `agent-ui-policy.ts` (`assertValidHtmlAssetModuleSpecifier`, shared by emitter & doctor).
  - Emitted `export const checkedMcpAppHtmlAssets: readonly string[] = [...]` in `frontend.check.ts` ONLY when `mcpAppResources.length > 0` (preserving 100% byte-identical output when absent).
  - Updated emitter & doctor test fixtures to `export default "..."` and added runtime `await entry.loadHtmlAsset()` + `.html` rejection + missing-default `ReplaceSetTypeCheckError` tests.
- **P3 Cleanups:**
  - Recorded RFC 0005 §Evolution / RFC 0010 vs. RFC 0014 & `#2751` reconciliation in `drift.md`.
  - Rejected whitespace-only `procedureId` / `owningService` in `authoring-checks.ts` and `resolve-agent-ui-items.ts`.
  - Hardened `canonicalizePortableRecord` with `WeakSet<object>` cycle guard and fail-closed rejection of functions, symbols, bigints, non-finite numbers, sparse arrays, non-plain objects, accessors, non-enumerable properties, and own `toJSON` hooks.
  - Added multi-entry deterministic ordering & reversed-input byte-identity test in `emit-frontend-registry_test.ts`.
  - Refined JSDoc & docs for `_meta.ui.permissions` boolean preservation/runtime normalization and `https://` + `a2ui://` catalog URIs.

### Round 2 Observed Validation Results

- `deno task --cwd packages/plugin-frontend-core check && test && publish:dry-run` — exit 0 (72 passed, 0 failed; 0 slow types)
- `run-deno-doc-lint.ts --root packages/plugin-frontend-core --pretty` — exit 0 (`totalErrors: 0`, `totalPrivateTypeRef: 0`, `totalMissingJSDoc: 0`)
- `run-deno-lint.ts` & `run-deno-fmt.ts` on `packages/plugin-frontend-core` (29 files) and touched `packages/ai` files (3 files) — exit 0 (0 findings)
- `deno task --cwd packages/ai check` & `a2ui_basic_catalog_and_security_test.ts` — exit 0 (3 passed, 0 failed)
- `deno task --cwd packages/cli check` — exit 0
- Scoped CLI tests:
  - `emit-frontend-registry_test.ts`, `route-collisions_test.ts`, `replace-set-transaction_test.ts`, `contribution-doctor_test.ts` — exit 0 (37 passed, 0 failed)
  - `frontend-lifecycle_test.ts`, `contribution-doctor-regressions_test.ts`, `contribution-doctor-e2e_test.ts`, `frontend-handshake-probe_test.ts`, `frontend-module-resolver_test.ts`, `frontend-handshake-cache-store_test.ts` — exit 0 (64 passed, 0 failed)
  - `frontend-handshake-doctor_test.ts`, `frontend-handshake-install_test.ts` — exit 0 (9 passed, 0 failed)
- `deno task quality:cli` — exit 0 (0 lint findings, 0 fmt findings)
- `deno task quality:gate` — exit 0 (`findings: []`; `plugin-frontend-core`: `FAIL=0 WARN=0`; 0 warnings on `generate/frontend`, `doctor/contributions`, and `agent-ui`)
- `deno task release:preflight` — exit 0 (0 findings)
- `deno task docs:exports-drift` — exit 0 (40/40)
- `deno task docs:links` — exit 0 (`docs=78 broken-links=0 broken-anchors=0 orphans=0`)
- `deno task docs:jsdoc-examples` — exit 0 (`checked=786 failures=0`)
- `deno check --unstable-kv packages/mcp/mod.ts` — exit 0
- `deno task check:mcp-export-corpus` — exit 0 (`sha256: 90ac4261...`, 40 packages, 335 subpaths, 10849 symbols)
- `deno task check:agent-docs-prose` — exit 0 (`sha256: ad8f688b...`)
- `deno task check:publish-assets` — exit 0
