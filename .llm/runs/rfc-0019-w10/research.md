# RFC 0019 W10 Research — Full Docs Rewrite, Consumer Skills, and Guarded Runtime Release Gate

- **Issue:** `#2800` (`[RFC 0019 W10] Full docs rewrite, consumer skills, MSSQL/Realtime/Views guides & guarded runtime 0.1.0 release gate`), `Part of #2789`, Milestone `37` (`Drizzle v1 Database Architecture`).
- **Base commit:** `origin/next` at `a5c97254d` (immediately after W9c `#3238` merged and closed `#2799`).
- **Branch:** `feat/drizzle-w10-docs-skills-release-gate`.
- **Archetype / Overlays:** `SCOPE-docs.md` (documentation corpus, Mermaid diagrams, consumer skills, generated carriers) + `.llm/harness/gates/release-gates.md` (guarded runtime release-gate fixture, Quickstart/README alignment, and post-GA/OIDC honesty boundary).

## 1. Live Prisma / `db:generate` / `DatabaseAdapter` Inventory

Command executed on `a5c97254d`:
```bash
git grep -in "prisma\|db:generate\|DatabaseAdapter" -- \
  docs/site/ docs/content/ README.md skills/ .agents/skills/ packages/cli/src/kernel/assets/
```
Result: **76 files, 380 matching lines** (0 hits for `DatabaseAdapter`, 1 hit for `db:generate` at `docs/site/cli-reference.md:289`).

### Disposition Breakdown (All 76 Files Accounted For)

| Category | Count | Files | W10 Disposition |
| --- | ---: | --- | --- |
| **Active `docs/site/` user pages** | 37 | `data-persistence/{index.md,database.md,how-to/database-migration.md,how-to/use-a-second-database.md}`, `upgrade.md`, `index.vto`, `quickstart.vto`, `cli-reference.md`, `reference/cli/commands.md`, `reference/plugin-sagas-core/index.md`, `glossary.md`, `explanation/{architecture.md,auth-model.md,durability-model.md,index.vto}`, `identity-access/{auth.md,better-auth-plugins.md,how-to/add-authentication.md,session-lifecycles.md}`, `durable-workflows/sagas.md`, `orchestration-runtime/{cli-scaffold.md,how-to/add-a-plugin.md,how-to/author-a-plugin.md,how-to/deploy-local-aspire.md,how-to/deploy.md}`, `services-sdk/{how-to/add-a-service.md,service-layout.md,services.md}`, `tutorials/erp-sync/05-deploy.md`, `tutorials/live-dashboard/{02-contract-to-service.md,05-live-stream.md}`, `tutorials/storefront/{index.md,01-scaffold.md,02-catalog-service.md,03-cart-contracts.md}`, `tutorials/workspace/{02-auth.md,03-workspace-data.md,04-provision-job.md}` | **Rewrite / update to Drizzle ORM v1.** Zero legacy Prisma workflow presented as current. `upgrade.md` intentionally retains Prisma only in the `0.0.x -> 0.1.0` migration section (`netscript db adopt`, No-Compatibility Law). |
| **Mermaid diagrams + committed SVGs** | 8 (4 pairs) | `docs/site/_diagrams/{database-schema-aggregation,fresh-page-model,saga-state-machine,streams-pipeline}.mmd` + `docs/site/assets/diagrams/*.svg` | **Update `.mmd` sources and re-render `.svg` assets** via `docs/site/_diagrams/render.ts` (`@mermaid-js/mermaid-cli@10.9.1` verified installed/available via `npx`). |
| **Consumer skills & generated skill barrel** | 2 (+4 sibling skill files) | `skills/deno/SKILL.md` (1 hit), `packages/cli/src/kernel/assets/skills.generated.ts`, plus `skills/{netscript-build,netscript-operate,netscript}/SKILL.md`, `skills/help.md`, `.agents/skills/netscript-cli/{commands.md,maintainer-cli.md}` | **Update all DB lifecycle & governed MCP DB tool guidance**, regenerate `skills.generated.ts` via `gen:assets-barrel`, and refresh tracked `.agents/generated/consumer-skills/` via `deno task maint:dogfood-skills`. |
| **Docs metadata (`walks.json`)** | 1 | `docs/content/_data/walks.json:197` | **Update `answerEvidence`** from `.prisma` to Drizzle space/migration artifacts. |
| **Syntax config & file-tree unit test** | 2 | `docs/site/_config.ts:199` (`prisma: plaintextLanguage`), `docs/site/_plugins/file-tree_test.ts:44` | **Preserve `_config.ts:199`** so legacy `.prisma` migration snippets in `upgrade.md` highlight cleanly (verified by `code-languages_test.ts`); keep or update `file-tree_test.ts:44` cleanly. |
| **Pinned coverage baseline (`coverage.json`)** | 1 | `docs/content/_data/coverage.json` (16 lines) | **Preserve unchanged.** Checked against pinned 1,798-row `baseline.json` (`reference/prisma-adapter-mysql/index.md*` rows are `"to": "dropped"`). |
| **Archived docs-engine planning notes** | 18 | `docs/site/_plan/**` (29 lines) | **Preserve unchanged (historical, excluded from `_site` build).** |
| **Edition 1 historical benchmark dataset** | 5 | `docs/site/comparisons/{_benchmarks-data.ts,_pg18.json,_two-series-data.ts,benchmarks.page.ts}`, `docs/site/assets/docs/pg18.js` (90 lines) | **Preserve historical measurements verbatim (no fabrication).** Confirm `benchmarks.page.ts` frames Edition 1 clearly as the historical `0.0.x` baseline. |

### Frozen Paths (Zero Edits)
- `packages/mcp/benchmarks/questions/**`
- `packages/mcp/benchmarks/faults/**`
- `.llm/tools/docs/fixtures/legacy-carrier-parity/**`

## 2. Quickstart & README `main` Target Drift Found During Research

W9b (`#3234`) switched the default scaffold primary database key in `appsettings.json` (`packages/cli/src/kernel/templates/aspire/generate-appsettings.ts:167`) to:
- `PrimaryDatabase: "main"`
- `NetScript.Databases.main` with `DataPath: ".data/main"`

However, three user-facing Quickstart contracts still reference `postgres` instead of `main`:
1. **`README.md:63`** (`<!-- readme-quickstart:start -->`) and **`packages/cli/e2e/src/domain/readme-quickstart.ts:24`** (plus its drift/domain tests): still execute `aspire wait postgres --status healthy --timeout 60` instead of `aspire wait main --status healthy --timeout 60`.
2. **`docs/site/quickstart.vto:166-170`** (`<!-- quickstart-walk:start -->`) and **`packages/cli/e2e/suites/quickstart/quickstart-walk-suite.ts:27-29`** (checked by `quickstart-command-drift_test.ts`): still pass `--db postgres` instead of `--db main` and document `.data/postgres` instead of `.data/main`.
3. **`packages/cli/e2e/src/application/gates/quickstart/database-integrity-walk.ts:36,53`**: still expects `.data/postgres` and passes `--db postgres` instead of `.data/main` and `--db main`.

Aligning all three in W10 eliminates a guaranteed post-publish `e2e-cli-prod` / `quickstart.walk` / `readme.quickstart` defect on `0.1.0`.

## 3. Verified Public Exports for New Guides (via `deno doc` & Package Manifests)

- **`@netscript/database-drizzle`**: `.`, `./dto` (`crudSchemas`, `selectSchema`, `insertSchema`, `updateSchema`), `./hooks`, `./telemetry`, `./migrations`, `./control-plane`.
- **`@netscript/database-drizzle-postgres`**: `.` (`defineDatabase`, `defineAppDatabase`, `postgres`, `fromAspire`, `runTransactionOnClient`), `./migrations`, `./extensions` (`pgExtension`, `pgVectorExtension`, `postgisExtension`, `citextExtension`, `cosineSimilarity`, custom `SQLWrapper` helpers, `generatesCreateExtension: false`), `./rls` (3-principal `FORCE ROW LEVEL SECURITY`: `netscript_migrator`, `netscript_app_tenant`, `netscript_replication_reader`), `./effect` (standalone preview, `db.tx.context_mismatch` on mixed sessions), `./realtime` (`DbCdcPort`, `createPostgresCdcClient`, `createEmbeddedRealtime`, `defineCdcStreamProjection`, `createCdcFanoutDeliverer`, `createMaterializedViewRefresher`, `createProjectionRunner`), `./testing`.
- **`@netscript/database-drizzle-mssql`**: `.` (`mssql`, `mssqlView`, `node-mssql` driver, `mssqlSchema` isolation, `sp_getapplock` migrations, `RQBv2` gated until Drizzle `1.0.0` GA while Query Builder/joins/migrations/seeding/plugins are day-1 supported), `./migrations`, `./testing`.
- **`@netscript/database-drizzle-mysql`**: `.` (`mysql`, `mysqlView`, `mysql2`, `GET_LOCK`, table-prefix space isolation), `./migrations`, `./testing`.
- **`@netscript/database-drizzle-sqlite`**: `.` (`sqlite`, `sqliteView`, zero-FFI `node:sqlite`, serialized async transactions), `./migrations`, `./testing`.
- **`@netscript/database-drizzle-turso`**: `.` (`turso`, `Local` `multiprocess_wal` + `Sync` + zero-FFI `External`, `--allow-ffi` for local/sync, `netscript db sync`, single-writer multi-process warning in `db doctor`), `./migrations`, `./testing`.
- **`@netscript/sdk/cache/db-invalidation`**: Garnet 2.2.14 Lua LSN watermark invalidator + durable `Deno.openKv` pending journal + `@netscript/kv/singleflight` read fence.
- **`@netscript/plugin-streams/cdc`**: `createCdcStreamProxy` bridging durable CDC fan-out to revocable SSE streams.

## 4. Docs Invariants & Existing Gate Status

- **`deno task docs:maintenance`** currently passes (`docs:links`: 112 docs, 0 broken; `docs:copy`: 381 files, 1,269 findings, 0 above baseline; `docs:accuracy`: PASS; `docs:contract-derivation`: PASS verifying `@database/zod` → `./database/postgres/spaces/app/dto.ts`; `maint:check-claude`: PASS).
- **`deno task maint:dogfood-skills:check`** currently FAILS with 10 stale files under tracked `.agents/generated/consumer-skills/` — will be cleanly refreshed in W10 via `deno task maint:dogfood-skills`.
- **Protected heading anchors & browser controls:**
  - `packages/mcp/tests/fixtures/guidance-evaluation.json:69-71` asserts exact anchors on `data-persistence/how-to/use-a-second-database`: `#4-decision-rule-direct-application-ownership-vs-reusable-integration-adapter`, `#unsupported-by-netscript-supported-by-drizzle-custom-external-driver-example`, `#connect-an-external-database-by-hand`.
  - `tools/fresh-ui-browser/docs-tests/documentation-checks.ts:44` expects tabbed code blocks (`comp.tabbedCode`) on `data-persistence/how-to/use-a-second-database/`.
  - `docs/site/observability/telemetry.md:260` links to `/data-persistence/database/#query-telemetry-and-tracing`.
  - `.llm/tools/docs/copy-baseline.json`: new pages under `docs/site/` are not in the baseline and MUST pass `deno task docs:copy` with **0 findings**; modified existing pages must never exceed baseline counts (and reductions should be ratcheted down via `docs:copy --write-baseline`).
  - `.llm/tools/docs/snippet-policy.ts`: `quickstart.vto`, `index.vto`, and `services-sdk/how-to/add-a-service.md` are Tier-1 compiled pages (`docs:snippets`); `.llm/tools/docs/snippet-supports.ts` needs `@database/dto` alongside `@database/zod`.

## 5. Guarded Runtime Release Gate & Upstream GA / OIDC Honesty Boundary

- **W0 Frozen Baseline (`.llm/runs/rfc-0019-w0/baseline.ts`, `reruns/48733c8531...json`):**
  - Baseline manifest digest `456bf76c4e82aaf6cf0ca991a78ace73fe2499ee2a905c4901ce4fcce10d20b5` lives in an off-repo private content store (`W0_PRIVATE`), which is NOT mounted in this environment (`W0_PRIVATE` unset).
  - Exact schema verified in `baseline.ts`: `engine: 'postgres18'`, `postgresMajor: 18`, `vcpu: 1`, `mode: 'guarded'`, `window: 'full'`, `steadyRps: 50`, `runs.length === 5`, `warmupWindows >= 2`, `policy: { rls: true, hooks: true, views: true, sdkCaching: true, otel: 'sanitized', cache: 'cold' | 'warm' }`, `dropped === 0`, `errors === 0`, `exit === 0`, `conformance === true`, measuring `ceiling`, `steadyP99Ms`, `peakRssBytes`.
- **Upstream Drizzle GA & OIDC Release Gate Honesty:**
  - `deno task deps:latest` confirms `drizzle-orm` and `drizzle-kit` remain at `1.0.0-rc.6` (upstream `1.0.0` GA has not been published yet).
  - Package publication (`0.1.0` OIDC canary pair / `e2e-cli-prod`) is owner-dispatched after Drizzle `1.0.0` GA lands and is prohibited on feature PRs into `next`.
  - Per `.llm/harness/gates/release-gates.md` (honesty rule + `DEBT_ACCEPTED` pattern), this W10 PR uses **`Refs #2800`** (NOT `Closes #2800`), ships the complete runnable `.llm/runs/rfc-0019-w10/verify-guarded-runtime.ts` harness + 5-run live 1-vCPU DinD PG 18 candidate & CDC reconnect/refresh/isolation receipts + W0 `W0_PRIVATE` comparator support, and explicitly leaves `#2800` open for the final post-GA `drizzle-orm@1.0.0` pin rerun, `W0_PRIVATE` comparison, and owner-dispatched `0.1.0` OIDC canary pair.
