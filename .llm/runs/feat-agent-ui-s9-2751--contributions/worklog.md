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
