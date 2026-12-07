# Plan: Agent UI S9 — `@netscript/plugin-frontend-core` `a2ui-catalog` & `mcp-app-resource` Contributions (#2751)

- **Issue:** `#2751` (Part of `#2741`)
- **Branch:** `feat/agent-ui-s9-frontend-contributions` (from `b6227a647`)
- **Milestone:** `0.0.11`
- **Archetypes:**
  - `packages/plugin-frontend-core`: Archetype 1 — Small Contract (zero Fresh/Preact/DOM/Deno runtime imports; no new dependencies in `deno.json`).
  - `packages/ai`: Archetype 1/2 — zero-dependency browser-safe A2UI security bridge in `src/a2ui/domain/security.ts` (`<= 300` lines).
  - `packages/cli`: Archetype 6 — CLI/Tooling transactional replace-set emitter & 6-state contribution doctor.

## Architecture & File Plan

### 1. `@netscript/plugin-frontend-core` Additive Contribution Kinds & Validators
Respecting F-16 (`src/contracts/v1/` is at `12/12` files), keep `src/contracts/v1/` at 12 files and place pure internal URI/CSP/permission/metadata validators in `src/internal/agent-ui-checks.ts`:
- `packages/plugin-frontend-core/src/contracts/v1/kinds.ts`:
  - Add `A2uiCatalogUri`, `A2uiCatalogContribution`, `McpAppResourceUri`, `MCP_APP_CSP_KEYS`, `MCP_APP_PERMISSION_KEYS`, `McpAppResourceCsp`, `McpAppResourcePermissions`, `McpAppResourceUiMeta`, `McpAppResourceMeta`, `McpAppResourceContribution`.
  - Register `'a2ui-catalog'` and `'mcp-app-resource'` in `AppContributionKindMap` and `APP_CONTRIBUTION_KINDS` (automatically extending `AppContributionKind` and `FrontendKindRegistry`).
- `packages/plugin-frontend-core/src/contracts/v1/define.ts`:
  - Add optional `a2uiCatalogs?: readonly A2uiCatalogContribution[]` and `mcpAppResources?: readonly McpAppResourceContribution[]` to `FrontendDefinition` and `GROUP_KINDS`.
  - Keep existing `app` v1 plugins 100% backward compatible and zero changes to `scaffold.plugin.json` schema (AP-24).
- `packages/plugin-frontend-core/src/contracts/v1/secrets.ts`:
  - Add fail-closed `assertNoUnredactedMetadataSecrets(value, subject?)` accepting exact 3-field RFC 0010 `RedactedSecretHandle` objects (via `isRedactedSecretHandle`) and rejecting unredacted secret-shaped keys/values, malformed/smuggled handles, hidden/symbol properties, accessors, and unredacted wrappers without echoing secret values.
- `packages/plugin-frontend-core/src/internal/agent-ui-checks.ts`:
  - Pure, zero-dependency, browser-safe validators aligned with `packages/contracts/src/mcp/{ui-resources,ui-validators}.ts` and `packages/ai/src/a2ui/`:
    - `isValidA2uiCatalogUri` / `assertValidA2uiCatalogUri` (`a2ui://...` or `https://...`, fail-closed on other schemes, credentials, queries, fragments, whitespace/control chars, invalid percent-encoding, dot-traversal, wildcards).
    - `isValidMcpAppResourceUri` / `assertValidMcpAppResourceUri` (`ui://...`, matching `assertValidResourceUri`).
    - `assertValidMcpAppResourceMeta` (fail-closed `_meta` / `_meta.ui` / `csp` / `permissions` / `prefersBorder` / `domain` validation matching `ui-resources.ts` & `ui-validators.ts`, rejecting unknown keys, disallowed CSP schemes/wildcards/origins/injection punctuation, unknown/disallowed permissions such as `clipboardRead`, and non-empty permission objects).
    - Note on layered CSP enforcement: compile-time contribution validation matches `@netscript/contracts/mcp` (`ui-resources.ts` / `ui-validators.ts`); runtime guest sandbox enforcement in `@netscript/ai/mcp-apps` (`sanitizeMcpUiCsp`) additionally intersects against host/proxy/loopback deployment origins.
- `packages/plugin-frontend-core/src/contracts/v1/authoring-checks.ts`:
  - Register `'a2ui-catalog'` and `'mcp-app-resource'` in `KIND_FIELD_CHECKS`: validate URIs, `ModuleRef` exports (`catalogSchemaExport`, optional `macroExport`, optional `rendererExport`; `htmlAssetExport`), `_meta`, optional procedure binding (`procedureId`, `owningService`), plain-record `metadata`, and `assertNoUnredactedMetadataSecrets`.
- `packages/plugin-frontend-core/src/contracts/v1/mod.ts`:
  - Export all new public types, constants, and validation helpers cleanly with complete JSDoc and zero `private-type-ref`.

### 2. Presence-Only `RedactedSecretHandle` Bridge (`packages/ai/src/a2ui/domain/security.ts`)
- Add `ConcreteRedactedSecretHandle` interface matching RFC 0010's exact 3-field handle (`{ __nsSecretHandle: true, sentinel: '__NS_REDACTED_SECRET__', isSet: boolean }`) with zero new runtime dependencies.
- Update `isRedactedSecretHandle` to recognize both exact `StructuralRedactedSecretHandle` and exact `ConcreteRedactedSecretHandle` (plain prototype, exact own enumerable data properties only, rejecting extra properties, non-enumerable/symbol fields, and getters).
- Update `assertNoUnredactedSecrets` to accept both exact handle forms and reject malformed/smuggled RFC 0010 handles (`__nsSecretHandle` or `sentinel === '__NS_REDACTED_SECRET__'`) fail-closed without invoking getters or echoing secret values.
- Keep `packages/ai/src/a2ui/domain/security.ts` `<= 300` lines (F-1 domain cap).

### 3. Transactional Replace-Set Emitter (`packages/cli/src/public/features/generate/frontend/`)
- `contracts.ts`: Add `ResolvedAppA2uiCatalog`, `ResolvedAppMcpAppResource`, and `a2uiCatalogs` / `mcpAppResources` on `ResolvedAppFrontendPlan`.
- `resolve-agent-ui-items.ts` (new file; keeps `generate/frontend/` at `11/12` and keeps `resolve-frontend-items.ts` & `resolve-frontend.ts` `<= 500` lines):
  - Validate `a2ui-catalog` & `mcp-app-resource` contributions using `@netscript/plugin-frontend-core` validators (`assertValidA2uiCatalogUri`, `assertValidMcpAppResourceUri`, `assertValidMcpAppResourceMeta`, `assertNoUnredactedMetadataSecrets`), resolve module subpaths (`catalogSchemaExport`, `macroExport`, `rendererExport`, `htmlAssetExport`) through `resolveRequiredSubpath` + `acc.checkedModules`, and canonicalize handles via `snapshotRedactedSecretHandle`.
  - In `emit` mode: fail closed with `FrontendEmissionError` before any staging or live write.
  - In `diagnose` mode: record attributed `load-failure` diagnoses with `fullyQualifiedId` and collect all missing exports via `acc.missingExports`.
- `resolve-frontend-items.ts`, `resolve-frontend.ts`, `emit-frontend-registry.ts`, `mod.ts`: Wire new kinds, deterministic ordering (`compareByOrderAndIdentity`), `contributionCount`, and `currentFqId` attribution in `diagnoseMode`.
- `render-frontend.ts`: Render `a2uiCatalogs` and `mcpAppResources` in `generatedFrontendRegistry` **only when non-empty**, guaranteeing **byte-identical output** when no new kinds are present, and deterministic sorted-key output when present. Keep `APP_FRONTEND_FILENAMES` unchanged.

### 4. 6-State Doctor Diagnostics (`packages/cli/src/public/features/plugins/doctor/contributions/`)
- Respect F-16 (`contributions/` is at `12/12` files — zero new files added).
- `generated-output-checks.ts`: Include `a2uiCatalogs` and `mcpAppResources` in `countContributionsForMount`.
- Extend existing `contribution-doctor_test.ts` with comprehensive tests proving:
  - Missing exports (`catalogSchemaExport`, `macroExport`, `rendererExport`, `htmlAssetExport`) report `frontend:export-map`.
  - Invalid catalog URIs (`a2ui-catalog`) and invalid `ui://` URIs (`mcp-app-resource`) report `load-failure quarantine` attributed to `mountId` + `fullyQualifiedId`.
  - Disallowed CSP domains/wildcards/schemes and unknown/disallowed permissions report `load-failure quarantine`.
  - Unredacted secret metadata & smuggled handle fields report `load-failure quarantine` without echoing secret values.
  - Healthy `a2ui-catalog` + `mcp-app-resource` with valid `RedactedSecretHandle` report healthy with accurate contribution count and read-only tree preservation.

### 5. Docs, Export Corpus, & Validation Gates
- Update `docs/site/reference/plugin-frontend-core/index.md` and `packages/plugin-frontend-core/README.md`.
- Check and refresh `packages/mcp/src/infrastructure/export-surfaces/export-surface-corpus.generated.ts` if required by `deno task check:mcp-export-corpus`.
- Run all required scoped gates: check, test, lint, fmt, `doc:lint`, `publish:dry-run`, `arch:check`, `quality:gate`, `release:preflight`, `docs:exports-drift`, `docs:links`, `check:mcp-export-corpus`.
