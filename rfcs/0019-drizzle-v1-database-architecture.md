---
rfc: 0019
title: NetScript-Native Database Architecture on Drizzle ORM v1 & Drizzle Kit v1
status: Accepted
authors: ["@rickylabs", "Neon (Author & Synthesis)", "Fable 5.2 (Pass 1A Review)", "Astra 6.2 (Pass 1B Review)", "Carbon (Pass 2 Review)"]
created: 2026-12-04
tracking-issue: https://github.com/rickylabs/netscript/issues/2789
target-milestone: 0.1.0
supersedes: "RFC 0006 (supersedes Prisma 8 adapter & control-plane bet; amends specific non-goals explicitly below)"
---

# NetScript-Native Database Architecture on Drizzle ORM v1 & Drizzle Kit v1

## Summary

This RFC replaces NetScript's inherited Prisma database stack — and supersedes RFC 0006's Prisma 8 adapter bet — with a first-principles, **NetScript-native data platform built on Drizzle ORM v1 (`1.0.0-rc.6` → `1.0.0` GA) and Drizzle Kit v1**. Rather than bolting Drizzle into Prisma's old seams, this RFC redesigns how schemas, browser-safe DTO contracts, plan-bound migrations, extensions, views, first-party Drizzle Realtime + SDK server caching, plugin spaces, Aspire 17.0.0 infrastructure, sanitized wire OpenTelemetry, transactional PostgreSQL CDC / Durable Streams, Sagas, Workers, Triggers, Better Auth, CLI commands, scaffolding, docs, and single-policy governed MCP tooling interlock across NetScript.

Per maintainer ratification, it **preserves RFC 0006's No-Compatibility Law** (no dual Prisma runtime or backward-compatibility layer survives into `0.1.0`; implementation lands prior to `0.1.0` via a dedicated preview branch and/or pre-release JSR channel, while existing workspaces migrate via one-shot `netscript db adopt`), decommissions NetScript's hand-rolled Prisma patches and shims, brings **zero client codegen for application workspaces**, keeps **all four core SQL dialects first-class across `0.1.0` — PostgreSQL (primary), MySQL, MSSQL (`drizzle-orm/node-mssql`), and Turso/SQLite** (with **PGlite** gated behind upstream stream readiness), elevates **first-party Drizzle Realtime (`drizzle-pulse/embedded` + PG WAL `DbCdcPort`)** and **dialect views (`pgView`, `pgMaterializedView`, `mysqlView`, `sqliteView`, `mssqlView`)** as priority layers completing `@netscript/sdk` server caching, and supports built-in plus custom-authored **Drizzle extensions** (`pgvector`, `PostGIS`, typed SQL operator helpers). The carried-in bare-driver results report higher PostgreSQL 18 throughput and lower peak memory than the prior Prisma stack. W0 must substantiate those figures and W10 must verify the guarded NetScript runtime. [Spike Lane 8 source and status](#research-baseline-and-spike-lane-8).

---

## Scope, RFC 0006 Delta, and Doctrine Amendments

All NetScript source paths, line references, and inventory counts in this RFC refer to the pinned
`origin/main` at `56e359733eb824bedc07c656d09ed11fee1586e4`, verified in the worktree
at Draft v4 commit `981e932c8fabe4cd61fe158d8b088c1010bbfce7`. Companion drafts are
cited on their own branches. Generated workspace files and planned additions are identified as such.

### Explicit Disposition of RFC 0006 (`rfcs/0006-database-architecture.md`)

RFC 0006 established core architectural invariants using its own vocabulary (`defineDatabaseSpace`, `definePluginSpace`, `db adopt|emit|plan|apply`, dotted `db.*` diagnostic codes with `nextAction`, process vs request sessions, composition-root-only binding, explicit target selection, ownership modes, retain-on-detach, bounded validation, and the No-Compatibility Law). This RFC records an explicit disposition for every RFC 0006 invariant:

| RFC 0006 Invariant / Decision | Disposition | Concrete Details in This RFC |
| --- | --- | --- |
| **No-Compatibility Law** (no simultaneous Prisma 7 runtime/shims) | **RETAINED (RATIFIED)** | Zero dual Prisma runtime or backward-compatibility layer in `0.1.0`; pre-`0.1.0` work lands via dedicated preview branch / pre-release JSR channel, and existing apps migrate via one-shot `netscript db adopt`. **MSSQL (`@netscript/database-drizzle-mssql`) is RETAINED as first-class in `0.1.0`.** |
| **Composition-root-only binding & explicit target selection** | **RETAINED** | `database/registry.ts` binds every space explicitly to a named target (`spaces: { main: [...] }`). Zero silent `primary` fallback. |
| **Process vs request sessions & ambient tx discipline** | **RETAINED** | `DbConnectionPort` (process) vs scoped `DbTransactionHandle` (request/callback lifetime); `unwrapDrizzle` confined to adapter/repository layers. |
| **Plan-bound migrations, physical lock, stale-plan refusal, inspect-before-resume** | **RETAINED** | `MigrationPort.plan()` returns a target- and baseline-bound `ExecutableMigrationPlan`; `apply(plan)` revalidates under advisory lock and handles `unknown_commit_outcome`. |
| **Ownership modes (`app-owned`, `plugin-owned`, `external`) & retain-on-detach** | **RETAINED** | `netscript plugin remove` retains plugin schemas/data by default; external spaces are read-only for DDL unless explicitly adopted. |
| **Bounded external validation & storage-vs-DTO separation** | **RETAINED** | Explicit `@database/dto` contracts with validated JSONB shapes and server-derived `tenantId`; table rows containing secrets (e.g., auth hashes) are never directly exposed. |
| **Dotted diagnostic codes + `nextAction`** | **RETAINED** | `DbError` carries dotted codes (`db.constraint.unique`, `db.tx.unknown_commit_outcome`, `db.capability.unsupported`, `db.policy.denied`, `db.rls.denied`) + `nextAction`. |
| **L1 / L2 / L3 adoption ladder** | **RETAINED** | L1 `defineAppDatabase`, L2 `defineDatabase` + `defineDbSpace`, L3 `unwrapDrizzle` + derived `drizzle.config.ts`. |
| **Prisma 8 adapter + `.prisma` DSL + fragment stitching** | **SUPERSEDED (RATIFIED)** | Replaced by Drizzle ORM v1 (`drizzle-orm/postgres` pure-TS wire, `mysql2`, `node-mssql`, `tursodatabase*`, `node-sqlite`) + TypeScript `defineDbSpace`. |
| **Non-goal: "no runtime capability negotiation"** | **AMENDED** | Replaced by static + startup **fail-closed `DbCapabilities` verification** (never silent degradation; spaces declare `requires` and fail fast on mismatched targets). |
| **Deferred / Follow-up:** PGlite driver, standalone `drizzle-pulse` polling server | **DEFERRED** | **PGlite** gated on upstream stream readiness; **MSSQL (`drizzle-orm/node-mssql`)** and **first-party Drizzle Realtime (`drizzle-pulse/embedded` + PG WAL)** promoted into `0.1.0` scope per maintainer directive. |
| **CLI exit-code & `--json` receipt contract** | **RETAINED** | `0` = clean/applied, `1` = unexpected internal bug, `2` = typed `DbError` operational/policy refusal, `3` = interactive confirmation abort, `4` = completed inspection with findings; `--json` receipts on all commands. |

### Required Architecture Doctrine Amendments (Wave W0)

Before Wave W1 begins, Wave W0 formally amends `docs/architecture/doctrine/` and `.llm/harness/debt/arch-debt.md`:
1. **`docs/architecture/doctrine/06-archetypes.md`:** Assign canonical **Archetype 2 (Integration)** across `@netscript/database` (port/contract package, matching `@netscript/plugin-auth-core`) and `@netscript/database-drizzle*` (technology/engine adapters, matching `@netscript/auth-*`), and update Archetype 5 (`plugins/`, lines 188 & 209–210) so plugins contribute compiled `database/` Drizzle space subpaths + plain-data `DatabaseSpaceContribution` module references instead of `.prisma` fragment files.
2. **`docs/architecture/doctrine/10-codebase-verdict-and-handoff.md`:** Preserve `discoverDoctrineRoots()` 1:1 disk-to-table parity and the closed verdict enum (`Keep | Refactor | Restructure | Rewrite (small) | Defer`): in W0 set `packages/prisma-adapter-mysql` to **`Defer`** (*"Scheduled for W9 removal; superseded by `@netscript/database-drizzle-mysql`"*); register each `packages/database-drizzle*` row in the exact wave (`W2`/`W3`/`W7`) that creates its `deno.json`; and move `packages/prisma-adapter-mysql` to `## Provenance for removed rows` in W9 upon deletion.
3. **Database debt and port cleanup:** W0 records the W1/W9 remediation plan for the open database
   **AP-17** entry (`.llm/harness/debt/arch-debt.md:493`, gates F-3 and F-11). W1 verifies the
   existing `ports/` layout and explicit composition root and introduces the narrow ports. W9
   removes the obsolete adapter surface and closes AP-17 with F-3/F-11 evidence.
   **AP-3** is the God-interface anti-pattern (`docs/architecture/doctrine/09-anti-patterns-and-fitness-functions.md:46`)
   embodied by `DatabaseAdapter<TClient>` (`packages/database/ports/database-client.ts:85–90`).
   W1 replaces its responsibilities with narrow ports and W9 removes the legacy interface and its
   last callers. The debt registry has zero pre-existing AP-3 entries
   (`git grep -n -w AP-3 origin/main -- .llm/harness/debt/arch-debt.md`).

### Sibling RFC Alignment

- **Accepted RFCs in `rfcs/`:** Aligns directly with **RFC 0007** (GPUIX desktop local-first Turso data paths), **RFC 0009** (`rfcs/0009-authorizing-stream-proxy.md` — read-side revocable SSE subscriber proxy over shared-secret Durable Streams), **RFC 0011** (in-process service link & `ACTIVE_ASYNC_STORE_PROBES_SYMBOL` AsyncContext detachment), **RFC 0012** (oRPC procedure-pipeline authn/authz & `StartedService.stop()`), and **RFC 0013** (oRPC v2 `0.1.0` transport-neutral error mapping).
- **Companion Draft Branches:** Coordinates with companion draft RFC branches `docs/rfc-fresh3-web-runtime` (`rfcs/0017-fresh3-unified-web-runtime.md` — Fresh 3 SSE islands & browser-safe `@database/dto` Standard Schema forms, verified zero policy SQL in W0) and `docs/rfc-multi-runtime-architecture` (`rfcs/0018-multi-runtime-architecture.md` — Tier-1 Deno 2.9+ and Node.js 22/24+ ESM portability with `isolatedDeclarations: true`; Bun parity verified in W7 before claiming Tier-1).

---

## Motivation

### Why Prisma Hit Structural Walls in NetScript

Over NetScript `0.0.1`–`0.0.10`, Prisma forced a sprawling web of repository patches, scripts, and runtime workarounds:

1. **Codegen coupling (`DB-GENERATE-ASPIRE-COUPLING`):** Schema edits required `prisma generate`, post-processing scripts rewriting `.generated/client.ts` into server + browser facades, a generated `db:*` task catalog, and resident Aspire service bounce machinery (`refresh-generated-client-consumers.ts`, `apphost-lifecycle-lock.ts`).
2. **Deno + `deno compile` friction:** `@prisma/instrumentation` requires CJS `require-in-the-middle`, forcing a 364-LOC hand-ported `prisma-tracing.ts`; `@prisma/client` carries ~74 MB of multi-dialect WASM artifacts complicating binary compilation.
3. **Fragile Zod bridge:** `prisma-zod-generator` broke under strict Deno ESM and `Prisma.Decimal`, forcing regex rewrites (`fix-zod-imports.ts`, `generate-zod.ts`).
4. **Weak multi-engine & local-first ergonomics:** MySQL required maintaining an entire bespoke adapter package (`@netscript/prisma-adapter-mysql`), while Turso's Rust rewrite (`@tursodatabase/database`, serverless, embedded-replica sync for local-first and edge apps) had no first-party Prisma story.
5. **No native CDC, pipelining, or Effect 4 support:** Sagas dropped down to fixed-SQL raw client seams (`postgres-command-client.ts`); live UI projections required polling.
6. **Prisma 8 RC regression:** The carried-in benchmark reports a throughput and memory regression on compiled PostgreSQL. W0 revalidates the comparison that motivated dropping the Prisma 8 upgrade path. [Spike Lane 8 source and status](#research-baseline-and-spike-lane-8).

### Research Baseline and Spike Lane 8

The carried-in bare-driver runs target PostgreSQL 18 and MySQL 8.4 with
`drizzle-orm@1.0.0-rc.6` and `drizzle-kit@1.0.0-rc.6`. The supplied companion baseline is
`rickylabs/laravel-framework-benchmarking-2026` at [`47538f705e862a155c77f638816332f05ae78c3a`](https://github.com/rickylabs/laravel-framework-benchmarking-2026/commit/47538f705e862a155c77f638816332f05ae78c3a).
The reported Lane 8 artifacts are `extended/spikes/drizzle1/REPORT.md` and
`results/spikes/drizzle1/{summary,features,dx}.json`. All four paths are absent from the supplied
commit's tree. The comparison table and feature observations below are carried-in claims pending
W0 verification. W0 must recover the original artifacts at a verified immutable revision or
rerun the spike against the pinned NetScript baseline and replace any unsupported figures before
W1. The bare-driver workloads omit NetScript's hooks and automatic RLS transaction wrap. W3
measures the added cost, W9 verifies release-candidate behavior, and W10 gates the full guarded
runtime, including tail latency and durable CDC sink acknowledgement.

| Metric / Workload (1 vCPU Phase C & Track S9) | Drizzle v1 PG Native QB | Drizzle v1 PG Effect 4 QB | Drizzle v1 PG `node-pg` QB | Drizzle v1 PG RQB v2 | Drizzle v1 MySQL `mysql2` QB | Prisma 7 PG Compiled | Prisma 7 PG Source | Prisma 8 RC PG Compiled | MikroORM v7 PG Lean |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| **Phase C Ceiling / Ramp (RPS)** | **1,459.7** | — | 919.8 | 920.1 | **1,336.9** | 1,042.4 (ramp) | 919.9 (ceil) / 1,258.6 (ramp) | 363.0 (ceil) | 808.8 (ramp) |
| **Phase C Peak RAM (MiB)** | **261.2** | — | 215.2 | 386.8 | **236.0** | n/a | 645–656 | 765.2 | 257.7 |
| **Phase C Steady 50 RPS p50 / p99 (ms)** | **2.14 / 13.76** (`115.5 MiB`) | — | — | — | — | 2.68 / **6.37** (`145.2 MiB`) | — | — | — |
| **Track S9 PK Lookup (RPS)** | **9,683.66** (`11,720.56` parallel) | **10,095.22** | 11,438.48 | 6,270.79 | 8,740.35 | — | — | — | — |
| **Track S9 Paginated Feed (RPS)** | **3,995.73** | 3,754.13 | 2,455.41 | 2,714.07 | 2,436.06 | — | — | — | — |
| **Track S9 JSONB Query (RPS)** | **4,286.97** | 3,635.99 | 3,396.43 | 2,781.04 | 3,109.54 | — | — | — | — |
| **Track S9 Bulk 100 Inserts (tx/s)** | **855.21** (`85.5k r/s`, **8.78×** P7) | **899.87** (`90.0k r/s`) | 509.72 | 699.63 | 670.88 | — | 97.35 | — | — |
| **Track S9 Row Lock Contention (tx/s, 0 lost)** | **1,107.61** | 1,024.94 | 1,275.97 | 999.19 | 815.61 | — | — | — | — |
| **Cold Start p50 (30 trials, ms)** | **378.9** (`0.8 ms` warm) | — | — | — | **343.7** (`1.0 ms` warm) | — | — | — | — |
| **Container Image Size (MB)** | **184.78** | — | — | — | **185.41** | — | — | — | — |
| **`deno check` p50 (ms)** | **1,655.5** (`1,381.7` 25-tbl stress) | — | — | — | **1,130.5** | — | — | — | — |

**Reported Feature Results and Caveats (same Lane 8 source and W0 receipt):**
- **Pure-TS Wire Driver:** `drizzle-orm/postgres` beats `node-pg` by **+58.7%** on Phase C (`1,459.7` vs `919.8` RPS) and **+62.7%** on S9 Paginated (`3,995.73` vs `2,455.41`) with zero native addon binaries.
- **Introspection Speed:** 25 tables across 4 schemas (enums, views, RLS, `citext`, GIN/partial indexes, CHECK, composite PKs, generated columns) introspects in **`137.8 ms`** via `drizzle-kit/cli` SDK (`277.6 ms` Node CLI, `393.5 ms` Deno CLI).
- **Reported Caveats to Recheck in W0:** (1) raw exported `pgTable`/`defineRelations`/`createSelectSchema` breaks `isolatedDeclarations: true` (`94` errors) and even `typeof` re-exports pull Zone A into `.d.ts` emission; (2) pulled `relations.ts` lacks `.ts` extension (`TS2307`) and annotations (`TS9010`); (3) `--tablesFilter` inside shared `public` proposed `DROP TYPE` on a sibling enum; (4) `drizzle-kit` does not emit `CREATE EXTENSION`; (5) PG extended protocol rejects multi-statement SQL strings (and dollar-quoted `DO` blocks contain internal semicolons); (6) `PostgresTransaction` at RC.6 does **not** expose `tx.batch()`; (7) RC.6 `otel()` defaults `captureText: true` and uses `createRequire` unless tracer is injected; (8) `drizzle-pulse@0.5.0` HTTP is polling-only and calls `.parse()`; (9) `@tursodatabase/database-wasm@0.8.4` crashes in Deno/Node; (10) `drizzle-orm/postgres/pglite` fails on `@electric-sql/pglite@0.3.16` (`execProtocolRawStream is not a function`).

---

## Decommissioning Ledger: Prisma Patches, Shims & Shipped Consumers

Because this RFC upholds RFC 0006's No-Compatibility Law, every Prisma patch, shim, and shipped consumer on `origin/main` has an explicit replacement and deletion owner by Wave W9:

| # | Verified Path on `origin/main` | Current Role / Hack | Replacement | Wave / Action |
| --- | --- | --- | --- | --- |
| 1 | `packages/database/scripts/patch-prisma-client.ts` | Generates `client.server.ts`, browser facade, and `Decimal` type patch | TypeScript spaces + browser-safe `@database/dto` | **W9 DELETE** |
| 2 | `packages/database/scripts/{fix-zod-imports,generate-zod}.ts` | Regex-patches `prisma-zod-generator` (`#377`, `#367`) & `isDecimalLike` | `drizzle-orm/zod` + explicit `@database/dto` validators | **W9 DELETE** |
| 3 | `packages/database/scripts/plugin-migrations.ts` | Appends `*.migration.sql` sidecars with SHA-256 tamper markers | Per-space Drizzle migrations preserving SHA-256 tamper digest check | **W9 DELETE** |
| 4 | `packages/database/prisma-tracing.ts` (364 lines) & `packages/database/mod.ts` | Forked `@prisma/instrumentation@7.3.0` `ActiveTracingHelper` avoiding CJS `require-in-the-middle` | Sanitized `drizzle-orm/postgres/client/telemetry` + injected OTel tracer | **W9 DELETE / REPLACE** |
| 5 | `packages/database/extensions/sql-json.extension.ts` | Runtime JSON parse/serialize workaround (`jsonUtils`, `registerJsonFields`) | Native Drizzle `jsonb`/`json`/`text({ mode: 'json' })` + Zod DTO validation | **W9 DELETE** |
| 6 | `packages/prisma-adapter-mysql/` (entire package), `packages/database/adapters/{postgres,mssql,mysql}.adapter.ts` | Bespoke Prisma MySQL/Postgres/MSSQL adapter glue | `@netscript/database-drizzle-{postgres,mysql,mssql}`; retain `packages/database/connection-strings/postgres.ts` and its existing export, add dependency-free ADO.NET normalizers at `packages/database/connection-strings/{mysql,mssql}.ts` in W1, adapt `packages/cli/src/kernel/adapters/database/providers/mssql.provider.ts` in W7 | **W1 ADD NORMALIZERS / W9 DELETE PRISMA SHIMS** |
| 7 | `packages/cli/src/kernel/adapters/plugin/{prisma-declaration-scanner,prisma-schema-writer,db-integration}.ts` | `.prisma` fragment scanning, stitching, copy-sync (preserve generic provisioning) | Declarative `DatabaseSpaceContribution` discovery + generic provisioning | **W6/W9 REPLACE** |
| 8 | `packages/cli/src/kernel/adapters/database/operations/{refresh-generated-client-consumers,apphost-lifecycle-lock,aspire-command-executor,workspace-task-runner}.ts` | Lock/bounce orchestration for `db:generate` against live Aspire (preserve standalone CI runner) | Zero app codegen + Aspire `waitForCompletion(dbMigrate)` + explicit `--mode aspire\|direct` | **W6/W9 SIMPLIFY** |
| 9 | `packages/cli/src/kernel/adapters/deploy/compile/compile-bundler.ts` | General tree-shaking & CJS repair (line 31 comment references 74 MB `@prisma/client` WASM) | **KEEP `bundleTarget`**, update comment, measure Drizzle binary size in W3 | **W3/W9 KEEP & VERIFY** |
| 10 | `packages/auth-better-auth/src/better-auth.ts` & `packages/auth-better-auth/mod.ts` | Hardcoded `prismaAdapter`, `AUTH_PRISMA_MODEL_NAMES`, public Prisma type re-exports | `createNetscriptBetterAuth` using `drizzleAdapter` + `betterAuthProvider(dialect)` | **W5 REPLACE** |
| 11 | `packages/database/src/commands/ports/postgres-command-client.ts`, `packages/database/scripts/migrate.ts`, `@netscript/plugin-sagas-core/stores` (`PrismaSagaStore`, `DurableSagaStoreBackend = 'kv' \| 'prisma'`) | Fixed-SQL command seam, Prisma CLI migrate wrapper, & `'prisma'` saga store backend (preserve `@netscript/database/commands` ports re-exported by `@netscript/service/commands{,-relay}`) | Typed `ns_sagas` Drizzle space (`NETSCRIPT_SAGA_STORE=database`, failing closed on `'prisma'` w/ `nextAction`) + `MigrationPort` | **W5/W9 REPLACE** |
| 12 | `packages/database/ports/database-client.ts:85–90` (`DatabaseAdapter<TClient>`) & `packages/database/ports/transaction-client.ts` | RFC 0006 AP-3 kitchen-sink port (lifecycle/health/raw/`getClient`) + separate tx callback port | Seven narrow Doctrine ports + opaque `DbTransactionHandle` | **W1/W9 REPLACE** |
| 13 | `packages/cli/src/kernel/templates/aspire/helpers/register/generate-register-tools.ts` (`prisma-studio`) & `packages/cli/src/kernel/templates/aspire/generate-apphost-deno-json.ts` and `packages/cli/src/kernel/templates/aspire/generate-apphost-package-json.ts` (`npm:pg`) | Hardcoded `resolvePrismaStudioWorkdir` + extra `npm:pg` in both AppHost manifests | Generic opt-in `drizzle-studio` + pure-TS Drizzle credential probe | **W6 REPLACE** |
| 14 | **Additional Shipped Consumers:** `generate-engine-mod.ts`, `generate-db-deno-json.ts` (generated `db:*` task catalog), `prisma-entity-repository.ts.template`, showcase `{commerce.prisma,seed-commerce.ts}.template`, `scaffold-records.database.ts.template`, `packages/plugin/src/adapter/contract.ts` (`prismaContract`), `packages/plugin/src/config/domain/plugin-contributions.ts` (`DbSchemaContribution`/`MigrationContribution`), `plugins/sagas/services/src/main.ts` (`loadPrisma`), `plugins/triggers/database/triggers.prisma`, `packages/service/src/builder/service-resources.ts` (`$disconnect`), `packages/service/{src/primitives/health,src/presets/define-service,src/diagnostics/database-connectivity}.ts` (`$queryRaw` / `MSSQLDB_URI` Prisma shim), `packages/plugin/src/service/presentation/create-plugin-service.ts` (`healthClient`), `packages/telemetry/src/orpc/error-plugin.ts`, `packages/config/src/domain/schemas/{database-schema,netscript-config-schema}.ts` (`zodGenerator` removed; retain `'mssql'` dialect), `packages/mcp/src/domain/docs/guidance-concepts.ts` | Deep Prisma assumptions across scaffold, plugins, service `/health` & teardown, config schemas, MCP docs retrieval, and HTTP error mapping | Drizzle templates, `DatabaseSpaceContribution`, `ns_triggers`, `DbHealthPort.checkHealth()`, `close()`/`Symbol.asyncDispose`, `DbError` HTTP mapper, Drizzle MCP guidance concepts (**keep MSSQL config support**) | **W5/W6/W8/W9 REPLACE** |

---

## Leveraging Aspire 17.0.0 Native Database Primitives

NetScript `0.0.10` shipped **Aspire `17.0.0`** (`Aspire.Hosting.PostgreSQL@17.0.0`, `Aspire.Hosting.MySql@17.0.0`, `Aspire.Hosting.SqlServer@17.0.0`, `Aspire.Hosting.JavaScript@17.0.0` with `builder.addDenoApp` and TypeScript `apphost.mts`). Rather than rebuilding container management, REPLs, secret handling, or OTLP pipelines in `@netscript/cli`, NetScript uses Aspire 17 primitives through the generated `aspire/apphost.mts`. W6 qualifies PostgreSQL 18, and W7 qualifies the remaining engine integrations.

```mermaid
flowchart LR
  subgraph Aspire17["Aspire 17.0.0 AppHost (apphost.mts)"]
    M_PWD["addParameter('main-migration-password', secret: true)"]
    R_PWD["addParameter('main-runtime-password', secret: true)"]
    C_PWD["addParameter('main-cdc-password', secret: true)"]
    PG["addPostgres('main') + withRepl() + withArgs('-c wal_level=logical, ...')"]
    DB["main.addDatabase('app') - superuser owner ref (MIG & CLI only)"]
    MIG["addDenoApp('db-migrate-main') - provisions runtime/CDC roles + applies plan"]
    CLI["addExecutable('main-cli') + withExplicitStart() + withCommand(...)"]
    API["addDenoApp('api') - ConnectionStrings__main via R_PWD, NOBYPASSRLS"]
    BG["addDenoApp('workers' / 'sagas' / 'triggers') - ConnectionStrings__main via R_PWD"]
    STR["addDenoApp('streams') - ConnectionStrings__main via C_PWD, REPLICATION only"]
    STUDIO["addExecutable('drizzle-studio') + withExplicitStart()"]
    OTLP["Built-in Aspire OTLP Collector & Dashboard"]

    M_PWD --> PG --> DB
    R_PWD --> MIG
    C_PWD --> MIG
    DB -->|"withReference + waitFor (owner)"| MIG
    DB -->|"withReference + waitFor (owner)"| CLI
    DB -->|"waitFor; role-scoped credentials"| STUDIO
    R_PWD -->|"role-scoped ConnectionStrings__main"| API
    R_PWD -->|"role-scoped ConnectionStrings__main"| BG
    C_PWD -->|"replication ConnectionStrings__main"| STR
    MIG -->|"waitForCompletion (on-start)"| API
    MIG -->|"waitForCompletion (on-start)"| BG
    MIG -->|"waitForCompletion (on-start)"| STR
    API -.->|"Sanitized Drizzle OTel"| OTLP
    BG -.->|"Sanitized Drizzle OTel"| OTLP
    STR -.->|"Sanitized Drizzle OTel"| OTLP
  end
```

### Aspire 17 Primitives & Generated Topologies by Wave

1. **Container Lifecycle, Native REPL & Logical Replication Args (`addPostgres` / `addMySql` / `addSqlServer`):**
   - Continue generating `builder.addPostgres(name, { port, password })`, `builder.addMySql(...)`, and `builder.addSqlServer(...)` (`Aspire.Hosting.SqlServer@17.0.0`, first-class in `0.1.0`) with `.withLifetime(isolatedStart ? ContainerLifetime.Session : ContainerLifetime.Persistent)`, `.withRepl()`, and `.addDatabase(dbName)`.
   - **Isolated-Start Data Isolation:** When `isolatedStart` is true, **omit** the workspace-relative `.withDataBindMount(...)` (or mount a unique session-scoped scratch path) so parallel isolated runs never fight over one bind-mounted data directory.
   - **`.withArgs(string[])` signature:** W0 verifies the single-array overload against the generated
     Aspire 17 SDK and archives the exact source excerpt and digest. When any CDC projection targets
     a managed PostgreSQL container, `generate-register-infrastructure.ts` emits:
     ```ts
     .withArgs([
       '-c', 'wal_level=logical',
       '-c', `max_replication_slots=${Math.max(10, cdcProjectionCount * 2 + 4)}`,
       '-c', `max_wal_senders=${Math.max(10, cdcProjectionCount * 2 + 4)}`,
     ])
     ```
2. **All Four `AutoMigrate` DAG Policies (`'on-start' | 'watch' | 'explicit' | 'off'`):**
   - `packages/aspire/src/ports/aspire-builder-port.ts` adds `waitForCompletion(from, to)` alongside `reference`/`waitFor`, matching the proven `.waitForCompletion(id_build)` pattern in `generate-register-apps.ts:292`.
   - **`'on-start'` (default in dev):** Emits one-shot `db-migrate-<target>` (`addDenoApp`, `.withReference(db).waitFor(db)`, bounded timeout, real exit code). Services/background workers declare `.waitForCompletion(dbMigrate)`.
   - **`'watch'` (optional hot-dev loop):** Emits initial one-shot `db-migrate-<target>` (so `.waitForCompletion(dbMigrate)` completes cleanly at boot!) plus a separate long-lived watcher executable `db-watch-<target>` that re-runs idempotent plan+apply when space migration modules change on disk.
   - **`'explicit'` (operator-triggered):** Emits `db-migrate-<target>` with `.withExplicitStart()`. Consumers declare `.waitFor(db)` (**never** `.waitForCompletion(dbMigrate)`, which would deadlock startup waiting for an operator click!) and perform a fast startup schema-level readiness check.
   - **`'off'` (external / CI-managed):** No migrator resource emitted; consumers declare `.waitFor(db)` and verify expected migration level at readiness check.
   - **Headless CI vs Aspire Execution (`select-operation-executor.ts`):** Stop assuming an active AppHost merely because `aspire/apphost.mts` exists on disk. Add explicit `--mode auto|aspire|direct` where `auto` checks for a live AppHost endpoint and cleanly falls back to the same locked `MigrationPort` runner in headless CI/deployment jobs with real process exit codes.
3. **Extending `<target>-cli` Dashboard Commands & Studio (`withExplicitStart`, `withCommand`, `withPgWeb`):**
   - Extend the existing `<configKey>-cli` resource (`generate-db-cli-mode-1.ts.template:83-117`) rather than inventing a duplicate `db-ops-<target>` resource, projecting the unified verb catalog (`plan`, `generate`, `migrate`, `check`, `status`, `seed`, `reset`, `pull`, `doctor`) as Aspire Dashboard commands.
   - Replace the hardcoded `prisma-studio` special case in `generate-register-tools.ts` with a generic `.withExplicitStart()` `drizzle-studio` tool resource, with `.withPgWeb(options?)` as the PostgreSQL default if the W0 offline matrix fails. W0 archives the generated SDK signature and verifies the selected Studio resource.
4. **Three-Principal Credential Hygiene, ADO.NET Normalization & Preserved Redaction Gates:**
   - **Never leak superuser credentials via `.withReference(db)`:** In `Aspire.Hosting.PostgreSQL@17.0.0`, `main.addDatabase('app')` binds to the server's superuser `postgres` + `main-migration-password`. Therefore **only** `db-migrate-<target>` (and privileged `<target>-cli` ops) calls `.withReference(db)` and receives `R_PWD` (`netscript_tenant_runtime`, `NOBYPASSRLS`) + optional `C_PWD` (`netscript_replication_reader`, `REPLICATION` + `BYPASSRLS`, publication-table `SELECT` only) secret parameters to provision/rotate scoped roles idempotently before applying DDL (so `CREATE POLICY ... TO netscript_app_tenant` succeeds on a fresh database) and reconcile table/publication grants after applying DDL. `API` and `BG` do **not** call `.withReference(db)`; instead, they declare `.waitFor(db)` (and `.waitForCompletion(dbMigrate)` under `on-start`) and receive a role-scoped `withEnvironment('ConnectionStrings__<target>', ...)` interpolated from `pgServer.getEndpoint('tcp')`, database name, `netscript_tenant_runtime`, and secret `R_PWD` (and `streams` receives `netscript_replication_reader` + secret `C_PWD`), preserving Aspire Dashboard secret masking while guaranteeing superuser credentials never enter service process environments.
   - **Retain ADO.NET connection-string normalization:** Aspire 17 emits semicolon-delimited ADO.NET strings (`Host=...;Port=...;Username=...;Password=...;Database=...`). Retain `normalizePostgresConnectionString` at `@netscript/database/connection-strings/postgres` (the sole existing normalizer export in `packages/database/deno.json:11`, implemented at `packages/database/adapters/postgres-connection-string.ts:59`). W1 adds dependency-free `@netscript/database/connection-strings/mysql` and `@netscript/database/connection-strings/mssql` siblings. W6 wires PostgreSQL into `fromAspire('<target>')`; W7 wires MySQL and MSSQL.
   - Both `generate-apphost-deno-json.ts` and `generate-apphost-package-json.ts` drop `npm:pg`; the `${name}_auth` readiness check migrates to a bounded `SELECT 1` probe over `drizzle-orm/postgres/client` preserving credential-failure code classification and wrong-password rejection.
   - Update `assertConsumerConnectionStringsRedacted` (`credential-secret-surfaces.ts`) and `verify-credential-rejection.ts` to explicitly start `drizzle-studio` (or configured studio resource), run an authenticated live read, and assert zero credential leakage across `DATABASE_URL`, `<TARGET>_URI`, `ConnectionStrings__*`, logs, command errors, and dashboard output.
5. **Native Aspire 17 OTLP Collector & Opt-Out Parity:**
   - Aspire 17 injects `OTEL_EXPORTER_OTLP_ENDPOINT` into every `addDenoApp` service; sanitized Drizzle telemetry flows directly to Aspire Dashboard and `aspire otel traces|metrics`, while respecting background/service OTLP opt-out flags (`packages/cli/src/kernel/templates/aspire/helpers/register/generate-register-background.ts:193–197`) and calling `MeterPort.forceFlush()` on graceful shutdown.
6. **Zero-Docker Engine Modes & Deno FFI Permission Mapping (`Turso`, `Sqlite`, `External`):**
   - `Mode: 'External'` uses `builder.addConnectionString(name)` plus secret auth-token parameters when needed.
   - `Engine: 'Turso'` (`Mode: 'Local' | 'Sync' | 'External'`) and `Engine: 'Sqlite'` register resolved parameters (`builder.addParameter(...)`) with zero Docker requirement.
   - Update `database-permissions.ts` in W7 so `Engine === 'Turso'` (`Mode: 'Local' | 'Sync'`) grants `--allow-ffi` + filesystem permissions (plus `--allow-net` for `Sync`/`External`) for `@tursodatabase/database`/`-sync` native Node-API addons, whereas Deno 2.9 built-in `node:sqlite` (`Engine === 'Sqlite'`) grants filesystem permissions only (no `--allow-ffi`).


---

## Guide-level explanation

NetScript's Drizzle v1 data platform follows the same **L1 / L2 / L3 progressive adoption ladder** used across Hono, Fresh 3, and the NetScript SDK:

- **L1 (Single-space app, minimum ceremony):** `defineAppDatabase({ target, schema, migrations })` — ideal for small services or prototypes.
- **L2 (Multi-space, plugins, RLS, CDC — NetScript standard):** `defineDatabase({ targets, spaces })` + `defineDbSpace(...)` in one explicit composition root (`database/registry.ts`).
- **L3 (Direct Drizzle & Drizzle Kit escape hatch):** `unwrapDrizzle(handle)` inside repository adapters plus an auto-derived `drizzle.config.ts` so native `drizzle-kit` commands work directly when needed.

### 1. One Explicit Composition Root (`database/registry.ts` & `database/mod.ts`)

Every space binds **explicitly** to a named target at the workspace composition root — there is no hidden `primary` fallback. `netscript plugin add` only edits the `spaces` binding list:

```ts
// database/registry.ts — composition root
import { defineDatabase, fromAspire, postgres } from '@netscript/database-drizzle-postgres';
import { authSpace } from '@netscript/plugin-auth/database/postgres';
import { sagasSpace } from '@netscript/plugin-sagas/database/postgres';
import { ordersSpace } from './spaces/orders/space.ts';

export const database = defineDatabase({
  targets: {
    main: postgres({ connection: fromAspire('main') }),
  },
  spaces: {
    main: [authSpace, sagasSpace, ordersSpace], // explicit target binding
  },
});

// database/mod.ts — imported by services and workers
export const db = await database.connect();
export type AppDb = typeof db;
export type OrdersSpaceHandle = typeof db.spaces.orders;
```

### 2. Contract-First Space Authoring & Browser-Safe `@database/dto`

A space defines dialect-specific tables in plain TypeScript (`schema.ts`), derives browser-safe validated DTOs in `dto.ts` (exported as `@database/dto`, replacing `@database/zod`), and bundles migrations as an importable TypeScript module (`migrations.generated.ts`):

```ts
// database/spaces/orders/schema.ts (PostgreSQL dialect; app workspaces have zero client codegen)
import { pgSchema, uuid, text, integer, jsonb, timestamp, primaryKey, index } from 'drizzle-orm/pg-core';
import { defineRelations } from 'drizzle-orm';
import { tenantColumn, tenantIsolation } from '@netscript/database-drizzle-postgres/rls';

export const ordersSchema = pgSchema('orders');

export interface OrderMetadata {
  readonly source: 'web' | 'api' | 'agent';
  readonly tags?: readonly string[];
}

export const orders = ordersSchema.table(
  'orders',
  {
    // Composite PK includes immutable tenantId so PostgreSQL logical WAL deletes preserve tenant routing
    ...tenantColumn(), // tenant_id uuid NOT NULL DEFAULT current_setting('netscript.tenant_id', true)::uuid
    id: uuid('id').defaultRandom().notNull(), // gen_random_uuid() is core since PG 13 (no pgcrypto needed)
    status: text('status', { enum: ['draft', 'paid', 'fulfilled', 'cancelled'] }).notNull().default('draft'),
    totalCents: integer('total_cents').notNull(),
    metadata: jsonb('metadata').$type<OrderMetadata>().notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.tenantId, t.id] }),
    index('orders_tenant_created_idx').on(t.tenantId, t.createdAt),
    tenantIsolation(t), // emits pgPolicy + FORCE ROW LEVEL SECURITY for netscript_app_tenant
  ],
);

export const relations = defineRelations({ orders }, () => ({}));
```

```ts
// database/spaces/orders/dto.ts — exported via @database/dto (separate from storage rows!)
import { z } from 'zod';
import { createInsertSchema, createSelectSchema } from 'drizzle-orm/zod';
import { crudSchemas } from '@netscript/database-drizzle/dto';
import { orders } from './schema.ts';

// Explicit runtime validation for JSONB (.$type<T>() is compile-time only!)
export const OrderMetadataSchema = z.object({
  source: z.enum(['web', 'api', 'agent']),
  tags: z.array(z.string()).optional(),
});

// Explicit allowlist: tenantId and status are server-derived, NEVER caller-writable
export const OrderDtoSchema = createSelectSchema(orders, { metadata: OrderMetadataSchema });
export const OrderCreateInputSchema = createInsertSchema(orders, { metadata: OrderMetadataSchema })
  .omit({ id: true, tenantId: true, status: true, createdAt: true });

// Spreads directly into createCrudContract({ resource: 'orders', ...orderCrudSchemas })
export const orderCrudSchemas = crudSchemas(orders, {
  idSchema: z.string().uuid(),
  entitySchema: OrderDtoSchema,
  createSchema: OrderCreateInputSchema,
  updateOmit: { id: true, tenantId: true, createdAt: true },
});
```

Alongside `crudSchemas`, `@netscript/database-drizzle` exports keyset seek helper `cursorPage({ cursor, limit, columns: [orders.createdAt, orders.id], direction: 'desc' })` (producing opaque base64url cursors + SQL tuple comparison `WHERE (created_at, id) < ($1, $2)`) alongside `@netscript/contracts` offset pagination.

```ts
// database/spaces/orders/space.ts
import { defineDbSpace } from '@netscript/database-drizzle-postgres';
import * as schema from './schema.ts';
import { migrations } from './migrations.generated.ts';

export const ordersSpace = defineDbSpace('orders', {
  schema,
  migrations, // importable module — works in JSR packages and `deno compile` single binaries
  dependsOn: ['ns_auth'],
  rls: { enabled: true }, // derives role & policy checks from tenantIsolation(t)
});
```

When you edit a column in `schema.ts`, TypeScript types update across services, contracts, and Fresh 3 forms immediately — with **zero client codegen**. Apply DDL changes to the database via `netscript db generate --name <label>` + `netscript db migrate` (or `netscript db push` in isolated local dev); `netscript db check` fails CI whenever TypeScript schema and migrations diverge.

### 3. Vertical Slice: Narrow Ports, Cross-Space Transactions & Optional Effect 4

Request identity enters once at the service boundary, domain use cases depend only on `@netscript/database` narrow ports, and repositories execute typed Drizzle queries inside an explicit transaction:

```ts
// 1. Service boundary populates trusted DbExecutionContext inside the oRPC procedure pipeline
//    (works identically across HTTP, RFC 0011 fetch-link, and RFC 0012 router-client!)
export const runningOrders = await defineService(ordersRouter, {
  name: 'orders',
  db, // auto-registers DbHealthPort.checkHealth() on /health & close()/asyncDispose on stop()
  auth: { authn: { authenticator }, authz: { authorizer } },
  dbExecutionContext: (principal) => ({
    tenantId: String(principal.claims.organizationId),
    actorId: principal.subject,
  }),
});
// Layer 2 equivalent: createService(ordersRouter, { name: 'orders' }).withDatabase(db).withDbExecutionContext(...)

// 2. Domain use case depends ONLY on narrow ports (zero drizzle-orm or unwrapDrizzle imports)
export async function placeOrder(
  txPort: TransactionPort,
  repo: OrdersRepository,
  outbox: SagasOutboxRepository,
  input: OrderCreateInput,
): Promise<OrderDto> {
  return await txPort.transaction(async (tx) => {
    const order = await repo.insert(tx, input);
    await outbox.enqueue(tx, { type: 'order.placed', payload: { orderId: order.id } });
    return order;
  });
}

// 3a. L3 Repository adapter unwraps a single space from opaque DbTransactionHandle
export function createDrizzleOrdersRepository(rootDb: AppDb): OrdersRepository {
  return {
    async insert(tx: DbTransactionHandle, input: OrderCreateInput): Promise<OrderDto> {
      const ordersDb = unwrapDrizzle(rootDb, ordersSpace, tx);
      const [row] = await ordersDb.insert(orders).values(input).returning();
      return OrderDtoSchema.parse(row);
    },
  };
}

// 3b. L2 Multi-space transaction shortcut (keys match exact space IDs: 'orders' & 'ns_sagas')
export async function insertOrderWithSummary(
  db: AppDb,
  input: OrderCreateInput,
): Promise<{ order: OrderDto; total: number }> {
  return await db.transaction([ordersSpace, sagasSpace], async (tx) => {
    const [order] = await tx.orders.insert(orders).values(input).returning();
    const [{ total }] = await tx.orders.select({ total: sql<number>`count(*)::int` }).from(orders);
    await tx.ns_sagas.insert(sagasCommandOutbox).values({
      commandType: 'order.placed',
      payload: { id: order!.id },
    });
    return { order: OrderDtoSchema.parse(order), total };
  });
}
```

For teams choosing **Effect 4**, `@netscript/database-drizzle-postgres/effect` is an optional subpath (keeping `effect` out of the default dependency graph). `NetScriptEffectDb` fails directly with typed `DbError` and reads `DbExecutionContext` from an Effect service rather than ambient ALS:

```ts
import { NetScriptEffectDb } from '@netscript/database-drizzle-postgres/effect';

export const OrdersEffectLive = Layer.effect(
  OrdersRepo,
  Effect.gen(function* () {
    const db = yield* NetScriptEffectDb; // typed DbError channel; DbExecutionContext bound per Effect fiber
    return {
      findById: (id: string) => db.select().from(orders).where(eq(orders.id, id)),
    };
  }),
);
```

### 4. First-Party Drizzle Realtime (`drizzle-pulse/embedded` + PG WAL `DbCdcPort` + RFC 0009 Proxy)

Drizzle Realtime (`drizzle-pulse/embedded` over PostgreSQL `wal_level = logical` plus transactional `DbCdcPort`) is a **first-class priority layer** in NetScript — spanning `@netscript/database-drizzle-postgres`, `@netscript/sdk` server caching, `@netscript/plugin-streams`, `@netscript/plugin-triggers`, and `@netscript/plugin-workers`:

```ts
// 1. Embedded Drizzle Realtime runtime (in-process PG WAL logical replication -> live collections & server events)
//    Query-scoped events expose ONLY selected columns ({ op, row, oldRow, pk }) and share commit LSN ordering;
//    side effects MUST key idempotency on `${event.pk}:${lsn}` to handle reconnect replay cleanly.
export const ordersRealtime = defineRealtimeQueries(ordersSpace, {
  acceptedOrders: (db) => db.select({ id: orders.id, tenantId: orders.tenantId, status: orders.status }).from(orders),
});

ordersRealtime.events.acceptedOrders(async (event, lsn) => {
  const idempotencyKey = `${event.pk}:${lsn}`;
  await enqueueNotification(idempotencyKey, event); // safe on reconnect replay sharing commit LSN
});

// 2. Distributed write-side WAL -> Durable Streams projection (single source of Aspire WAL + slot config)
export const ordersLiveProjection = defineCdcStreamProjection({
  space: ordersSpace,
  name: 'live',          // deterministic slot name: ns_orders_live; Aspire auto-enables logical WAL
  tables: [orders],      // verified composite PK / REPLICA IDENTITY includes immutable tenantId
  routingKey: (row) => `tenant:${row.tenantId}:orders`, // unroutable events fail closed
  fields: ['id', 'status', 'totalCents', 'createdAt'] as const, // explicit projection allowlist
  initialSnapshot: true, // REPEATABLE READ exported-snapshot backfill bound to start LSN
});

// 3. Read-side subscriber admission & mid-stream revocation via Accepted RFC 0009
export const ordersLiveStream = defineStreamEndpoint({
  name: 'orders.live',
  path: '/api/streams/orders/live',
  auth: 'bearer-or-cookie',
});

export const ordersLiveProxy = bindCdcStreamProxy(ordersLiveStream, ordersLiveProjection, {
  authorize: async ({ principal }) =>
    principal?.claims.organizationId
      ? { allow: true, grant: { tenantId: String(principal.claims.organizationId), sessionId: String(principal.claims.sessionId) } }
      : { allow: false, status: 403 },
  resolveStreamKey: (grant) => `tenant:${grant.tenantId}:orders`,
  recheck: async ({ grant }) => isSessionStillActive(grant.sessionId),
});
```

### 4b. Extensions (Built-in + Custom SQL Helpers) & Views Completing `@netscript/sdk` Server Caching

1. **First-Class Extensions & Custom Typed Operator Helpers (`drizzle-orm` Extensions):**
   - `pgExtension('vector', ...)` exposes Drizzle's built-in `pgvector` types (`vector`, `halfvec`, `sparsevec`, `bit`) + operator classes (`op('vector_cosine_ops')`) + distance helpers (`l2Distance`, `l1Distance`, `innerProduct`, `cosineDistance`, `hammingDistance`, `jaccardDistance`) and `PostGIS` spatial types (`geometry`, GIST indexing).
   - Beyond built-ins, space authors can export **custom typed extension helpers** over Drizzle's `SQLWrapper | AnyColumn` + `sql` template tag (accepting arrays, strings, or `TypedQueryBuilder<any>` subqueries) cleanly typed without bypassing parameter binding:
     ```ts
     export function cosineSimilarity(
       column: SQLWrapper | AnyColumn,
       value: number[] | string[] | TypedQueryBuilder<any> | string,
     ): SQL {
       if (is(value, TypedQueryBuilder<any>) || typeof value === 'string') return sql`1 - (${column} <=> ${value})`;
       return sql`1 - (${column} <=> ${JSON.stringify(value)})`;
     }
     ```
2. **Typed Views Across All 4 Dialects (`pgView`, `pgMaterializedView`, `mysqlView`, `sqliteView`, `mssqlView`):**
   - Regular views (`pgView` with PG 15+ `security_invoker = true` so 3-principal RLS still applies) and materialized views (`pgMaterializedView` with unique index + `REFRESH MATERIALIZED VIEW CONCURRENTLY`) declare via inline query builder (inferred DTOs via `createSelectSchema`), standalone `QueryBuilder`, raw `sql`, or `.existing()`.
   - **Completing `@netscript/sdk` Server Caching:** Committed Realtime and CDC events invalidate only dependent query keys. W4 uses Redis generations to fence stale loads and `@netscript/kv/singleflight` for local coalescing and debounced PostgreSQL materialized-view refreshes. The reference-level contract below governs SDK, RFC 0015, and RFC 0017 invalidation.

First-party `ns_auth`, `ns_sagas`, `ns_workers`, and `ns_triggers` spaces ship without `$queryRawUnsafe` or `.prisma` / `*.migration.sql` sidecar stitching. W5 binds them on PostgreSQL 18 and W7 promotes them across MySQL, MSSQL, Turso, and SQLite. Streams CDC uses PostgreSQL WAL.

### 5. First-Party Auth (`createNetscriptBetterAuth({ space })`)

`@netscript/auth-better-auth` migrates `createNetscriptBetterAuth` (`packages/auth-better-auth/src/better-auth.ts`) from `prismaAdapter` + `AUTH_PRISMA_MODEL_NAMES` to Better Auth's native `drizzleAdapter` on supported dialects, auto-wiring the provider and canonical
`ns_auth.auth_*` tables. W7 qualifies MSSQL and supplies a Drizzle QB binding through Better Auth's
adapter interface if needed.

```ts
import { createNetscriptBetterAuth } from '@netscript/auth-better-auth';

// Auto-wires Better Auth's drizzleAdapter, dialect ('pg' | 'mysql' | 'sqlite'),
// and canonical ns_auth.auth_* (+ optional extensionSpaces) schema mappings:
export const auth = createNetscriptBetterAuth({
  space: db.spaces.ns_auth,
  secret: Deno.env.get('BETTER_AUTH_SECRET')!,
});
```

`betterAuthProvider(dialect)` maps `'postgres' → 'pg'`, `'mysql' → 'mysql'`, and the SQLite
family to `'sqlite'`. L3 callers use it and `toBetterAuthDrizzleConfig(space)` when invoking
`betterAuth(...)` directly with a supported upstream provider. The MSSQL binding exposes the same
space contract and selects the W7-qualified adapter. Table-backed Better Auth plugins (`organization`, `twoFactor`, `admin`, `apiKey`) declare an app-owned extension space with `dependsOn: ['ns_auth']`, which explicitly permits foreign keys targeting `ns_auth.auth_users(id)`.

### 6. Multi-Engine Config, First-Start Seeding Convention & Local-First Turso Sync

Schemas are **per-dialect**. Switching engines requires selecting that engine's Drizzle schema
and adapter. The generated `aspire/apphost.mts` reads root `appsettings.json`
(`packages/cli/src/kernel/application/scaffold/render-ts-apphost.ts:203`). The baseline
`NetScript.Databases` shape is shown at `packages/aspire/tests/_fixtures/appsettings.json:219`.
The scaffold keeps Aspire's existing `Engine: 'Mssql'` spelling and maps it to `addSqlServer`
and CLI dialect `mssql`. The camelCase `netscript.config.ts` removes `zodGenerator` and
retains `'mssql'` alongside `'postgres' | 'mysql' | 'turso' | 'sqlite'`.

**New W6 extensions** to `DatabaseEntry` / `DatabaseEntryZod`
(`packages/aspire/config.ts:310–325, 613–624`) are `AutoMigrate`, `AutoSeed`,
`ApprovedExtensions`, `SyncUrlEnv`, `AuthTokenEnv`, and `Sync`. W6 adds validation
and schema generation for the new fields, including the Turso `Local` and `Sync` variants.
`ApprovedExtensions` is PostgreSQL-only, `Sync` and `SyncUrlEnv` are Turso Sync-only,
and `AuthTokenEnv` is a secret environment variable name for Turso Sync or External.
W7 activates the non-PostgreSQL resource wiring. Production and CI run `netscript db seed`
explicitly. Newly initialized Aspire dev databases default to `AutoSeed: 'on-empty'` with
an idempotent seed ledger, and `'manual'` requires an explicit seed command.

```jsonc
// Workspace-root appsettings.json, read by generated aspire/apphost.mts
{
  "NetScript": {
    "Databases": {
      "main": {
        "Enabled": true,
        "Engine": "Postgres",
        "Mode": "Container",
        "Persistent": true,
        "AutoMigrate": "on-start",
        "AutoSeed": "on-empty",
        "ApprovedExtensions": [{ "Name": "citext", "Schema": "extensions" }]
      },
      "localNotes": {
        "Enabled": true,
        "Engine": "Turso",
        "Mode": "Sync",
        "DataPath": ".data/notes.db",
        "SyncUrlEnv": "TURSO_SYNC_URL",
        "AuthTokenEnv": "TURSO_AUTH_TOKEN",
        "Sync": { "On": "start" }
      }
    }
  }
}
```

### 7. Testing Kit & Unified CLI Loop

`@netscript/database-drizzle-postgres/testing` replaces `packages/database/testing/mock-database.ts` with real-engine primitives compatible with the `pgSchema` law: `createTestDatabase({ template })` (fast `CREATE DATABASE ... TEMPLATE` isolation), `withRollback(db, fn)`, and `withDbExecutionContext({ tenantId, actorId }, fn)`, complemented by `aspire start --isolated` for end-to-end suites.

```bash
netscript db generate --name add_status  # diff app spaces -> write SQL + migrations.generated.ts
netscript db plan                        # produce target- & baseline-bound ExecutableMigrationPlan
netscript db migrate                     # apply plan under lock (deploy = alias; headless CI uses --mode direct)
netscript db push                        # dev-only: refused unless target is an isolated/ephemeral container
netscript db check                       # instant (<200 ms) offline gate: snapshots, pgSchema, dependsOn FKs, SHA-256 digests
netscript db check --live                # opt-in live endpoint journal + schema drift check
netscript db status                      # applied vs pending migrations per space
netscript db pull --space legacy         # introspection + Deno ESM normalizer (staged diff)
netscript db adopt                       # one-shot Prisma -> Drizzle migration (.prisma + live DB -> spaces)
netscript db seed                        # run typed idempotent seeders (app + plugin contributions)
netscript db reset                       # dev-only drop -> migrate -> seed
netscript db studio                      # launch Aspire explicit-start drizzle-studio resource
netscript db sync [pull|push|status]     # Turso Mode: 'Sync' replica synchronization
netscript db doctor                      # validate principals, RLS, extensions, CDC preflight, Aspire wiring
```

---

## Reference-level explanation

### 1. Package Architecture, Canonical Doctrine Archetypes & Bundling Laws

```mermaid
flowchart TD
  APP["User App / oRPC / Fresh 3 / Plugins (auth, sagas, workers, triggers, streams)"]
  DTO["@database/dto & @netscript/database/contracts — Browser-safe Standard Schema v1 & DbError (zero Node/ORM deps)"]
  DB["@netscript/database — Archetype 2 Integration: Narrow Server Ports, /commands, /connection-strings, DbExecutionContext, DbCapabilities"]
  CORE["@netscript/database-drizzle — Archetype 2 Integration: Adapter Core, /dto, views, extensions/helpers, observers, sanitized OTel, error map, RLS, /control-plane"]
  PG["@netscript/database-drizzle-postgres — Archetype 2 Integration: pure-TS PG wire, Realtime/CDC, views, /effect, /testing"]
  MY["@netscript/database-drizzle-mysql — Archetype 2 Integration: mysql2 + mysqlView"]
  MS["@netscript/database-drizzle-mssql — Archetype 2 Integration: node-mssql + mssqlView"]
  TU["@netscript/database-drizzle-turso — Archetype 2 Integration: tursodatabase / -sync / -serverless"]
  SQ["@netscript/database-drizzle-sqlite — Archetype 2 Integration: node-sqlite + sqliteView"]
  PGL["@netscript/database-drizzle-pglite — Experimental (gated on upstream stream fix)"]
  CLI["@netscript/cli + @netscript/mcp + @netscript/aspire"]

  APP --> DTO
  APP --> DB
  APP --> PG
  APP --> MS
  APP --> TU
  DB --> DTO
  PG --> CORE
  MY --> CORE
  MS --> CORE
  TU --> CORE
  SQ --> CORE
  PGL --> CORE
  CORE --> DB
  CLI --> CORE
  CLI --> DB
```

| Package | Canonical Doctrine Archetype | Planned Runtime Targets | Pinned Upstream Entrypoints | `isolatedDeclarations` |
| --- | --- | --- | --- | --- |
| `@netscript/database` (`/contracts` browser subpath, retained `/commands` and `/connection-strings/postgres`, new W1 `/connection-strings/mysql` and `/connection-strings/mssql`) | **Archetype 2 (Integration)** | Deno 2.9+, Node 22/24+, Browser (`/contracts`) | Zero ORM/driver deps; Web APIs / Standard Schema v1 only | Strict `true` |
| `@netscript/database-drizzle` (`/dto` for `crudSchemas`/`cursorPage`, `/control-plane` subpath) | **Archetype 2 (Integration)** | Deno 2.9+, Node 22/24+ | `npm:drizzle-orm@^1.0.0`; `npm:drizzle-kit@^1.0.0` (`/control-plane` ONLY) | Strict `true` |
| `@netscript/database-drizzle-postgres` (`/rls`, `/realtime`, `/effect`, `/testing`) | **Archetype 2 (Integration)** | Deno 2.9+, Node 22/24+ | `drizzle-orm/postgres`, `.../postgres/cdc`, `drizzle-pulse/embedded`, `.../postgres/migrator`, `.../effect-postgres` (`/effect` ONLY) | Strict `true` |
| `@netscript/database-drizzle-mysql` | **Archetype 2 (Integration)** | Deno 2.9+, Node 22/24+ | `drizzle-orm/mysql2`, `npm:mysql2`, `drizzle-seed` | Strict `true` |
| `@netscript/database-drizzle-mssql` | **Archetype 2 (Integration)** | Deno 2.9+, Node 22/24+ | `drizzle-orm/node-mssql`, `npm:mssql`, `drizzle-kit`, `drizzle-seed` | Strict `true` |
| `@netscript/database-drizzle-turso` | **Archetype 2 (Integration)** | Deno 2.9+, Node 22/24+ | `drizzle-orm/tursodatabase`, `.../tursodatabase-sync`, `.../tursodatabase-serverless` | Strict `true` |
| `@netscript/database-drizzle-sqlite` | **Archetype 2 (Integration)** | Deno 2.9+, Node 22/24+ | `drizzle-orm/node-sqlite`, `drizzle-seed` | Strict `true` |
| `@netscript/database-drizzle-pglite` | **Experimental (Gated)** | Deno 2.9+, Node 22/24+ | Gated until upstream fixes `execProtocolRawStream` | Strict `true` |
| `@netscript/prisma-adapter-mysql` | **Defer → Removed (W9)** | — | Marked `Defer` in W0; moved to removed-rows provenance in W9 | — |

**Transitive Graph Laws (enforced by `deno task arch:check`):**
1. **Zero `drizzle-kit` in runtime graphs:** `drizzle-kit` may only appear under `@netscript/database-drizzle/control-plane` (transitive closure checked against every service/worker/app entrypoint).
2. **Zero `effect` in default runtime graphs:** `effect` / `@effect/sql-pg` may only appear under optional `*/effect` subpaths.
3. **Browser safety boundary:** `packages/database/contracts` and `@database/dto` never import `AsyncLocalStorage`, `node:*`, or PostgreSQL wire clients; `domain/` may never import `drizzle-orm` **or** `unwrapDrizzle`; `contracts/` may import `@database/dto` only.

### 2. Narrow Doctrine Ports, Opaque `DbTransactionHandle` & Actionable `DbError`

`@netscript/database` replaces both `DatabaseAdapter<TClient>` (AP-3) and legacy `TransactionClientPort` with seven orthogonal ports and an explicit error taxonomy preserving RFC 0006's dotted codes and `nextAction`:

```ts
// packages/database/src/contracts/error.ts (browser-safe)
export type DbErrorCode =
  | 'db.query.not_found'           // thrown by requireRow(rows, { space?, entity? })
  | 'db.constraint.unique'
  | 'db.constraint.foreign_key'
  | 'db.constraint.check'
  | 'db.tx.serialization_failure'
  | 'db.tx.deadlock_detected'
  | 'db.tx.context_mismatch'       // cross-target, tenant switch, or use-after-return
  | 'db.tx.unknown_commit_outcome' // network/crash ambiguity after COMMIT sent -> inspect before retry
  | 'db.connection.unavailable'
  | 'db.connection.timeout'
  | 'db.rls.denied'
  | 'db.capability.unsupported'
  | 'db.policy.denied'             // MCP/CLI operation policy refusal
  | 'db.migration.stale_plan'
  | 'db.migration.digest_mismatch';

export interface DbErrorDetails {
  readonly code: DbErrorCode;
  readonly retryable: boolean;     // distinguishes retryable driver errors, caller errors & unknown commits
  readonly target?: string;
  readonly space?: string;
  readonly nextAction: string;     // RFC 0006 actionable remediation line
}
```

`@netscript/database` also exports `requireRow(rows, { space?, entity? })` (throwing sanitized `db.query.not_found` when a result array is empty so repository adapters stay free of `@orpc/*` imports). **Sanitized `DbError → HTTP / oRPC` Mapping** (compatible with RFC 0013 oRPC v1/v2 `ErrorHandlingPlugin`):
- `db.query.not_found` → `NOT_FOUND` (404, client, `retryable: false`)
- `db.constraint.unique` → `CONFLICT` (409, client; generic message, never raw `DETAIL: Key (...)`)
- `db.constraint.foreign_key` / `db.constraint.check` → `BAD_REQUEST` (400, client)
- `db.rls.denied` / `db.policy.denied` → `FORBIDDEN` (403, client)
- `db.tx.serialization_failure` / `db.tx.deadlock_detected` / `db.connection.unavailable` → `SERVICE_UNAVAILABLE` (503, transient, `retryable: true`)
- `db.connection.timeout` → `GATEWAY_TIMEOUT` (504, transient, `retryable: true`)
- `db.tx.unknown_commit_outcome` / `db.tx.context_mismatch` / `db.capability.unsupported` / `db.migration.*` → `INTERNAL_SERVER_ERROR` (500, server, `retryable: false`).

```ts
// packages/database/src/ports/mod.ts (server kernel, strict isolatedDeclarations)
export type DbDialect = 'postgres' | 'mysql' | 'mssql' | 'turso' | 'sqlite' | 'pglite';

export interface DbCapabilities {
  readonly dialect: DbDialect;
  readonly schemas: boolean;
  readonly rls: boolean;
  readonly cdc: boolean;
  readonly batchSingleRtt: boolean;
  readonly pipeline: boolean;
  readonly parallel: boolean;
  readonly returning: boolean;
  readonly skipLocked: boolean;
  readonly effectDriver: boolean;
  readonly embeddedSync: boolean;
}

export declare const TX_BRAND: unique symbol;

/** Opaque handle bound to one (target, physicalConnection, tenantContext, callbackLifetime). */
export interface DbTransactionHandle {
  readonly [TX_BRAND]: true;
  readonly target: string;
  readonly spaces: readonly string[];
  readonly depth: number;
  readonly signal: AbortSignal;
}

export interface DbConnectionPort extends AsyncDisposable {
  readonly target: string;
  readonly capabilities: DbCapabilities;
  close(): Promise<void>; // invoked by both RunningService.stop() & StartedService.stop() (RFC 0012)
}

export interface TransactionPort {
  transaction<T>(fn: (tx: DbTransactionHandle) => Promise<T>, options?: TransactionOptions): Promise<T>;
}

export interface DbHealthPort {
  checkHealth(options?: { timeoutMs?: number }): Promise<DbHealthReport>;
}

export interface MigrationPort {
  plan(target: string, spaceIds?: readonly string[]): Promise<ExecutableMigrationPlan>;
  apply(plan: ExecutableMigrationPlan, options?: ApplyOptions): Promise<MigrationReceipt>;
  verifyNoDrift(target: string, spaceIds?: readonly string[]): Promise<DriftReport>;
}

export interface SeedPort {
  seed(target: string, spaceIds?: readonly string[], options?: SeedOptions): Promise<SeedReceipt>;
}

export interface DbCdcPort {
  start(spec: CdcSubscriptionSpec, handlers: CdcDeliveryHandlers): Promise<CdcRunnerHandle>;
}

export interface DbTelemetryPort {
  snapshotMetrics(): QueryMetricsSnapshot;
}
```

**Strict `DbTransactionHandle` Invariants (closing RC.6 transaction hazards):**
1. **Single-attempt callback & physical connection pinning:** `transaction(fn)` runs `fn` once on one checked-out connection; it never silently retries inside `fn` (preserving command-store side-record guarantees).
2. **Nested transactions:** Re-entering `transaction()` on the same target + compatible tenant context issues `SAVEPOINT` / `RELEASE SAVEPOINT` / `ROLLBACK TO SAVEPOINT`. Switching targets or tenants inside an active transaction throws `DbError('db.tx.context_mismatch')`.
3. **Cancellation & lifetime fencing:** Calling any query on `tx` after `fn` returns or rejects (or after `AbortSignal` fires) throws `DbError('db.tx.context_mismatch')` immediately. On abort or uncertain `ROLLBACK` / protocol state, the underlying pooled connection is **destroyed, never returned to the pool**.
4. **No root-pool fan-out inside active transactions:** Calling root `db.pipeline()` or `db.parallel()` inside an ambient transaction is rejected in dev/test and prohibited by adapter binding, because root `pipeline` uses autocommit and root `parallel` dispatches across sibling pooled connections without transaction-local RLS or atomicity.

### 3. Sound `isolatedDeclarations: true` Packaging, `netscript plugin db emit` & Post-Pull Normalizer

Pass 1B proved via TypeScript 6.0.3 declaration emission that simply omitting `schema.ts` from `deno.json.exports` does **not** establish a declaration boundary if a public export references `typeof users` (which forces TS to traverse Zone A and fail with `TS9010`). NetScript resolves this with two clean mechanisms:

1. **Application Workspaces (Zero Client Codegen):** Application `deno.json` sets `isolatedDeclarations: false`. App developers author plain Drizzle TypeScript in `schema.ts` and `dto.ts` with zero codegen and zero manual type duplication.
2. **JSR-Published Plugin Packages (`isolatedDeclarations: true`):**
   - **Contracts subpath (`@netscript/plugin-auth/contracts`):** Exports ORM-free named structural row/DTO interfaces and annotated `StandardSchemaV1<TIn, TOut>` values.
   - **Per-dialect database subpaths (`@netscript/plugin-auth/database/{postgres,mysql,mssql,sqlite}`):**
     - Runtime bindings close over inferred Drizzle tables as **module-private locals** behind explicitly annotated functions (e.g., `createAuthDrizzleBinding(handle: DbSpaceHandle): BetterAuthDrizzleInput`), OR
     - Plugin authors run **`netscript plugin db emit`**, which compiles Zone A into two checked-in, zero-`TS9010` files: `space.generated.ts` (annotated `DbSpaceDescriptor` + row/DTO types) and **`migrations.generated.ts`** (importable journal + SQL strings + SHA-256 digests so JSR packages and `deno compile` binaries never read relative `./migrations` directories off disk!).
     - CI verifies every plugin package with `netscript plugin db emit --verify`, `deno publish --dry-run`, a cold external consumer test exercising exact inference, and a negative fixture ensuring leaked inferred exports fail compilation.
3. **Post-Pull Normalizer (`netscript db pull`):** Wraps `drizzle-kit/cli`'s programmatic `pull`, rewrites extensionless relative imports (`'./schema'` → `'./schema.ts'`) to fix `TS2307`, emits optional `dto.ts` + `space.ts` scaffolding, and stages the full diff for review before writing into workspace spaces.


### 4. Multi-Space Isolation, Extensions, Three-Principal RLS & Effect Physical Contract

1. **Mandatory `pgSchema('<space>')` Law, Per-Space Journal & Cross-Space FKs:**
   - Every PostgreSQL `DbSpace` owns an exclusive `pgSchema('<space>')` (`ns_auth`, `ns_sagas`, `ns_workers`, `ns_triggers`, `orders`, ...), and Drizzle Kit always runs with `schemaFilter: [space.schemaName]` (eliminating the verified `DROP TYPE` sibling enum hazard in shared `public`). Exception: at most **one** explicitly adopted legacy space may remain bound to `public` until migrated.
   - **Authoritative Migration Journal (Resolved):** Each space owns its own journal table inside its own schema (`<space>.__ns_migrations` on PostgreSQL; `${space}__ns_migrations` on MySQL/Turso/SQLite), storing migration ID, applied timestamp, and **SHA-256 SQL digest** (preserving `pendingPluginMigrations`'s tamper-detection invariant from `packages/database/scripts/plugin-migrations.ts:23`). Per-space journals allow independent drop, move, retain-on-detach, and adoption semantics.
   - **Cross-Space Foreign Keys (Resolved):** Allowed **strictly** toward spaces explicitly declared in `dependsOn` (required for Better Auth extension plugins referencing `ns_auth.auth_users(id)`), validated against the topological DAG; cross-space FKs outside `dependsOn` fail `netscript db check`.
   - On MySQL / Turso / SQLite (where `pgSchema` does not exist), spaces enforce deterministic `${space}__` table, index, view, and trigger prefixing, verified statically and at plan time (noting prefixes provide naming isolation only — never security isolation).
2. **Single-Object Extensions, Custom Helpers & Operator Approval (`generatesCreateExtension: false`):**
   - Replace split extension declarations and global registries with a single composable value built on Drizzle's `customType`: `extensions: [pgExtension('citext' | 'vector' | 'postgis', { version?, schema?, columns, helpers, dto, kitFilter })]`.
   - Expose Drizzle's native extension primitives (`pgvector`: `vector`/`halfvec`/`sparsevec`/`bit`, HNSW/IVFFlat `op('vector_cosine_ops')`, distance helpers `l2Distance`, `l1Distance`, `innerProduct`, `cosineDistance`, `hammingDistance`, `jaccardDistance`; `PostGIS`: `geometry` SRID 4326 + GIST index) alongside **first-class user-defined typed helper functions** (`SQLWrapper | AnyColumn` + `TypedQueryBuilder<any>` + `sql\`...\``) so AI retrieval (`@netscript/plugin-ai`) and application queries can compose custom Postgres extension operators cleanly without falling back to untyped strings.
   - Targets declare `ApprovedExtensions` (`name`, optional `version`, `schema`, and `preProvisioned?: boolean`). Before applying space migrations, `MigrationPort.apply()` verifies installed extensions/versions/privileges under a trusted `search_path` and quoted identifiers (creating approved extensions only under `migration_owner` when not externally pre-provisioned) and fails closed on any unapproved or unavailable extension before dependent DDL runs.
   - **PostgreSQL-Aware Statement Splitter:** Extended-protocol execution splits migration SQL using Drizzle's `--> statement-breakpoint` markers and a PostgreSQL lexer aware of `$$` / `$tag$` dollar-quoted blocks, strings, and comments (never naive `;` splitting). The shipped `plugins/sagas/database/command-outbox.migration.sql` dollar-quoted `DO` block is a mandatory regression fixture in W2.
3. **Three-Principal Fail-Closed RLS Protocol & AsyncContext Registration:**
   - **Three distinct database principals per PostgreSQL target:**
     1. `migration_owner` — DDL owner (creates schemas, cluster-wide `NOLOGIN` tenant roles, tables, policies, and approved extensions). Never injected into application services.
     2. `tenant_runtime` — non-superuser, `NOBYPASSRLS`, explicitly granted `SET` membership in `netscript_app_tenant`, plus explicit schema `USAGE`, table DML, and sequence grants declared via each space's `grants` (including `ns_sagas` outbox writes inside cross-space transactions).
     3. `replication_reader` — `REPLICATION` (or `rds_replication`), `BYPASSRLS` (required for `SET LOCAL row_security = off` initial snapshots on RLS-enabled tables), and publication-table `SELECT` privileges only (used exclusively by CDC consumers).
   - Every RLS-protected table enables **both** `ENABLE ROW LEVEL SECURITY` and `FORCE ROW LEVEL SECURITY` so table owners cannot accidentally bypass policies.
   - **Trusted Identity & RFC 0011 / 0012 Isolation:** `DbExecutionContext` (named distinctly from `@netscript/service`'s `export type DbContext = object`) is populated exclusively at trusted runtime boundaries (`defineService(router, { db, dbExecutionContext })` or `createService(...).withDatabase(db).withDbExecutionContext(principal => ...)`), binding inside **RFC 0012's oRPC procedure pipeline** immediately after `VerifiedPrincipalRecord` authn/authz so HTTP, RFC 0011 fetch-links, and RFC 0012 `RouterClient` calls behave identically. The framework `AsyncLocalStorage<DbExecutionContext>` registers a probe with `ACTIVE_ASYNC_STORE_PROBES_SYMBOL` (`packages/service/src/runtime/async-context-isolation.ts`) and detaches caller ALS via `captureCleanAsyncRootOrThrow()`.
   - **Checked-Out Connection Discipline:** On RLS-enabled spaces, missing `DbExecutionContext.tenantId` throws `DbError('db.rls.denied')` before touching the pool. Valid queries execute `BEGIN` → `SET LOCAL ROLE netscript_app_tenant` + `SELECT set_config('netscript.tenant_id', $1, true)` → work → `COMMIT`/`ROLLBACK` on one checked-out connection; standalone statements outside an explicit transaction automatically wrap in a lightweight transaction (measured separately in W3/W9). Any connection with uncertain rollback, cancellation, or protocol state is **destroyed, never returned to the pool**.
   - **Separately Injected `SystemDbCapability`:** Privileged cross-tenant operations (e.g., background worker claim loops, system maintenance) are **not** exposed on the regular tenant `db` handle. Composition roots explicitly inject `SystemDbCapability`, requiring a registered policy operation ID and bounded callback (`await systemDb.run({ operation: 'workers.claim_loop', actor: 'system' }, async (sys) => ...)`) that writes to a **durable audit log sink** (never merely a sampled OTel span).
4. **Effect 4 Physical Transaction Contract (`@netscript/database-drizzle-postgres/effect`):**
   - At Drizzle `1.0.0-rc.6`, `drizzle-orm/effect-postgres` requires an `@effect/sql-pg` `PgClient` service whereas native `drizzle-orm/postgres` uses Drizzle's pure-TS pool — they do **not** implicitly share a connection or transaction.
   - Effect consumers receive `DbExecutionContext` and scoped transaction handles through **Effect Context/Service layers** (captured from the verified boundary and bound when the Effect executes — never trusting ambient ALS across fiber scheduling). Fiber interruption triggers deterministic rollback + connection release/discard; escaped child fibers lose access on scope close.
   - **Mixed Promise/Effect ambient transactions are refused fail-closed** unless backed by a single unified physical connection bridge proven in W3 against interleaved tenants on a pool of 1, deferred execution, `Effect.fork`, interruption, and connection reuse.

### 5. Plugin Contribution Layers & Focused Observers / Interceptors

1. **Manifest-Idiomatic `DatabaseSpaceContribution` (Replacing `.prisma`, `*.migration.sql` & Legacy Contribution Types):**
   - Following NetScript's existing plain-data contribution pattern (`SdkClientContributionReference`, `TelemetryContribution`, `CONTRIBUTION_IDENTITY_RULES`), plugins register spaces fluently via `definePlugin(...).withDatabaseSpaces([...])` under `manifest.contributions.databaseSpaces` (keyed by `'id'` at root scope — so CLI discovery, `doctor`, and MCP never import Drizzle or execute schema modules merely to inspect manifests):
     ```ts
     export interface DatabaseSpaceContribution {
       readonly id: string; // e.g. 'ns_auth', 'ns_sagas', 'ns_workers', 'ns_triggers'
       readonly when?: { readonly configKey: string; readonly equals: string }; // e.g. NETSCRIPT_AUTH_BACKEND === 'better-auth'
       readonly engines: readonly ('postgres' | 'mysql' | 'mssql' | 'turso' | 'sqlite')[];
       readonly dialectModules: Partial<Record<DbDialect, { readonly module: string; readonly export: string }>>;
       readonly dependsOn?: readonly string[];
       readonly requires?: readonly ('rls' | 'cdc' | 'skipLocked')[];
       readonly grants?: readonly SpaceRoleGrant[]; // e.g. allow tenant_runtime INSERT on ns_sagas outbox
       readonly seed?: { readonly module: string; readonly export: string };
     }
     ```
   - `when` keeps SQL-optional plugins (such as `@netscript/plugin-auth`, which defaults to `kv-oauth` / `workos`) from provisioning unused SQL schemas when Better Auth is disabled. `InstallSpec.prismaContract` in `packages/plugin/src/adapter/contract.ts` is replaced by `databaseSpaceId`, and legacy `databaseSchemas`, `migrations`, `DbSchemaContribution`, `MigrationContribution`, `PluginDbSchemaContribution`, and `PluginMigrationContribution` leave the shipped surface in W9 after W5/W7 migrate the plugin bindings.
   - `aspireArgs` is removed from plugin manifests: Aspire derives validated container settings solely from declared capabilities (`requires` / registered CDC projections), and custom Aspire customization continues through the plugin's existing `.withAspire()` module.
2. **Splitting `DatabaseHook` into Focused, Manifest-Registered Seams:**
   - Rather than replacing `DatabaseAdapter` with a new kitchen-sink hook interface, NetScript splits lifecycle observation into four narrow interfaces registered via `databaseHooks: [{ name, module, export, after?: readonly string[] }]` (DAG ordering via `after`, no fragile numeric priorities):
     - **`DbQueryInterceptor`** (strictly **synchronous** on hot path — zero extra microtask allocation): `beforeQuery?(ctx)`, `afterQuery?(ctx)`, `onError?(ctx)`. Hosts runtime guard policies (e.g., require `WHERE` on `UPDATE`/`DELETE`, cap `LIMIT`, warn on slow queries); note that Drizzle RQB v2's strict `EmptyFilter` (`undefined` throws) is upstream Drizzle behavior preserved automatically.
     - **`DbConnectionObserver`:** `onConnect?(ctx): Promise<void>` (e.g., session `statement_timeout`, `search_path`).
     - **`DbTransactionObserver`:** `afterCommit?(ctx): Promise<void>`, `afterRollback?(ctx): Promise<void>`.
     - **`DbMigrationObserver`:** `beforeMigrate?(ctx): Promise<void>`, `afterMigrate?(ctx): Promise<void>`.
   - `onCdcEvent` is dropped because CDC projections directly own WAL event handling.

### 6. Sanitized Wire-Level OpenTelemetry, Measurements & MCP Bottleneck Upgrade

1. **Zero-Leak OTel Configuration (`drizzle-orm/postgres/client/telemetry`):**
   - Pass 1B inspected RC.6 `postgres/client/dist/telemetry.js` and verified that `otel()` defaults `captureText` to `true`, attaches raw `db.query.text` and raw `err.message`, and uses `createRequire` when no tracer is injected.
   - **NetScript Mandatory Wrapper:** `@netscript/database-drizzle` ALWAYS injects NetScript's OTel `Tracer` explicitly (`otel({ tracer, captureText: false })`), disables raw SQL text capture by default, and wraps both `otel()` and `collector()` with a **NetScript sanitizer** that scrubs parameter literals, constraint payload values (`DETAIL: Key (email)=(...)`), and connection URIs from span attributes, exception events, span status messages, structured logs, and MCP outputs.
2. **Bounded-Cardinality Measurements & Shutdown Flush:**
   - **Spans:** `db.system.name`, `db.operation.name`, `db.collection.name`, `db.namespace` (physical DB/schema), `netscript.db.space` (registered NetScript space ID), `netscript.db.target`, `db.query.summary` (normalized, parameter-free SQL fingerprint), `netscript.db.rls_active`, `netscript.db.tx_depth`.
   - **Metrics (`MeterPort`):** `db.client.operation.duration`, `db.client.connection.count`, `db.client.connection.use_time`, `db.client.connection.pending_requests`, `netscript.db.batch.size`, `netscript.db.cdc.lag_ms`. Metric labels are strictly bounded to registered `(db.system.name, netscript.db.target, netscript.db.space, db.operation.name, error.type)` — never `tenant_id`, `actor_id`, or raw SQL. Shutdown hooks invoke `MeterPort.forceFlush()` (`packages/telemetry/src/ports/meter-port.ts:78`, documented at `:65`).
3. **Upgrading `@netscript/mcp` Bottleneck Analysis & Docs Guidance:**
   - The existing flow at `packages/mcp/src/application/flows/analyze-db-bottlenecks-flow.ts` and `packages/mcp/src/application/telemetry-aggregation.ts` already aggregates generic OTel `db.*` and KV spans via `db.operation.name` and `db.statement`.
   - NetScript updates `dbLabel` (`telemetry-aggregation.ts:372`) with exact precedence — **`netscript.kv.operation` → `${space ? `[${space}] ` : ''}${db.query.summary}` → `${db.operation.name} ${db.collection.name}` → sanitized legacy `db.statement` → `span.name`** — ensuring Drizzle `SELECT` spans do not collapse into one generic `'SELECT'` bucket, adds a metrics ingestion path for connection-pool wait & CDC WAL lag, emits Drizzle-native remediation advice (N+1 burst → `db.batch()` / RQB v2 `with:`; slow RQB v2 fan-out → QB with explicit columns; lock wait / pool exhaustion), and replaces hardcoded Prisma/Turso doc-retrieval rules in `packages/mcp/src/domain/docs/guidance-concepts.ts`.

### 7. First-Party Drizzle Realtime (`drizzle-pulse/embedded` + PG WAL), Dialect Views & `@netscript/sdk` Server Caching

1. **Unified Query-Reactive Realtime Model (`@netscript/database-drizzle-postgres/realtime` & `DbCdcPort`):**
   - Drizzle Realtime (`drizzle-pulse/embedded` over PostgreSQL `wal_level = logical` combined with transactional `DbCdcPort`) is promoted to a **first-class priority layer** across database, caching, streams, triggers, workers, and frontend SSR/UI hydration:
     - **Embedded Live Collections & Server Event Streams (`drizzle-pulse/embedded`):** Executes directly inside the service process via PG logical WAL without external Kafka/Debezium infrastructure. Registered Drizzle queries yield strictly column-pruned row events (`insert` `{ op, row, pk }`, `update` `{ op, row, oldRow, pk }`, `delete` `{ op, oldRow, pk }` — columns omitted from the query never leave the WAL interpreter), delivered in commit order with shared transaction `lsn`. Side-effect handlers use **`(event.pk, lsn)`** as their deterministic idempotency key across reconnect redeliveries.
     - **Distributed Push Fan-Out (`DbCdcPort` → `@netscript/plugin-streams` + RFC 0009 Proxy):** Advances PostgreSQL WAL acknowledgement strictly **after** every target `@netscript/plugin-streams` producer returns a durable `delivered` receipt (`packages/plugin-streams-core/src/domain/producer-contract-v1.ts:93`, within `StreamWriteOutcomeV1` at `:91–96`) — explicitly handling `rejected`, `cancelled`, and `delivery-unknown`, mapping `(sourceGenerationId, commitLsn, changeOrdinal)` to Durable Streams deduplication, and enforcing `REPEATABLE READ` snapshot backfill before switching to live WAL resume.
     - **Verified Caveats Encapsulated at the Adapter Boundary:** At `drizzle-pulse@0.5.0`, upstream's built-in HTTP server is polling-only (`/subscribe`, `/pull`, `/loadMore`) and `PulseRegistry` calls `.parse()`. NetScript resolves both cleanly inside the adapter: push browser/mobile delivery routes exclusively over `@netscript/plugin-streams` (`ReadableStream` + opt-in HTTP/1.1 `tcpConnSse` + RFC 0009 proxy — never exposing upstream HTTP polling), and `PulseRegistry` schemas wrap `StandardSchemaV1` validation cleanly.
   - **Cross-Layer Consumer Integration:**
     - W4 proves reactive trigger and worker dispatch through existing enqueue ports and test handlers, keyed idempotently on `(event.pk, lsn)` within each projection. W5 attaches the production handlers once the PostgreSQL `ns_triggers` and `ns_workers` bindings exist.
     - RFC 0015 (`@orpc/tanstack-query`) & RFC 0017 (Fresh 3): push query-invalidation tokens and live stream deltas over RFC 0009 channels.
2. **Typed Views (`pgView`, `pgMaterializedView`, `mysqlView`, `sqliteView`, `mssqlView`) Completing `@netscript/sdk` Server Caching:**
   - Spaces register first-class Drizzle views via inline query builders, standalone `QueryBuilder`, raw `sql` expressions with explicit column schemas, or `.existing()` for externally managed views; `@database/dto` can derive Standard Schema DTOs directly from views.
   - Regular PostgreSQL views set `security_invoker = true` (PG 15+) so 3-principal RLS enforces caller tenant isolation even through views.
   - **W4 cache invalidation:** Use `CacheQuery.invalidate` and `invalidateQueries` in
     `packages/sdk/src/cache/cache-query.ts:332,364` through the existing server cache boundary.
     Register source tables, affected views, and typed query-key prefixes at composition time.
     Keys scope the physical target, space, query or view, and tenant (or explicitly public
     scope), plus the normalized query arguments for exact-key loads. For a committed change,
     resolve only its affected prefixes and atomically advance their Redis generations with a
     durable, monotonic source watermark. Apply the same or an older watermark idempotently and
     leave unrelated prefixes alone. Local listeners call `forget(key)` on known affected
     flights. Each read resolves the authoritative generation before lookup and rechecks it
     before returning or writing a load result. A superseded result is discarded and retried
     within the caller's deadline. Lost notifications and old in-flight loaders therefore cannot
     repopulate the current generation. If Redis is unavailable, bypass the cache and use the
     authorized source query. Retain invalidation work durably until it can be retried.
   - **W4 singleflight contract:** `packages/kv/singleflight.ts:16–23` re-exports
     `createSingleflight`, `DEFAULT_SINGLEFLIGHT_MAX_CACHED_ENTRIES`, `SingleflightCallOptions`,
     `SingleflightGroup`, `SingleflightOptions`, and `SingleflightResult<T>` from
     `packages/kv/src/singleflight.ts:19–94,136`. Use `do` for loads and `execute` when
     asserting `shared` and `stale` in tests. Use a zero soft TTL and zero SWR for
     commit-driven flights. `forget` detaches a key and suppresses its local cache write while
     existing waiters can still settle (`packages/kv/src/singleflight.ts:161–163,261–268`).
     The Redis generation fence also protects SDK and remote-cache writes.
   - **W4 `pgMaterializedView` refresh:** A relevant commit marks the view dirty and records its
     highest pending WAL watermark before scheduling a refresh 100 ms after the first dirty
     event. Subsequent events in that window advance the watermark without extending the timer. Use a separate
     `SingleflightGroup.do` keyed by physical target, space, and view. Coordinate replicas with
     a target-side advisory lock and recheck the durable pending watermark under that lock.
     Run at most one `REFRESH MATERIALIZED VIEW CONCURRENTLY` at a time per view, with the
     required unique index and an initialized view. Commit the refresh before advancing the
     published generation for affected view queries. If a newer commit arrives during refresh,
     schedule a follow-up for the pending watermark. A failed refresh leaves the view dirty
     and retryable and never publishes its generation. While dirty, reads use an authorized
     live query or wait within their deadline, then fail with a retryable error if unavailable.
     Tenant reads use a tenant-filtered wrapper with explicit grants, or query the live RLS
     source. A cross-tenant materialized relation receives no tenant-runtime grant.
3. **Tenant-Safe Replica Identity & Target Preflight:**
   - Every tenant-scoped Realtime/CDC table MUST include immutable `tenant_id` in PostgreSQL `REPLICA IDENTITY` (composite PK `(tenant_id, id)`, `USING INDEX`, or `FULL`); unroutable mutations fail closed, tenant moves emit paired retract+upsert, and `DbCdcPort` preflights `wal_level = logical`, publication ownership, slots, and senders under `replication_reader` credentials before readiness.

### 8. Control Plane: Verified SDK Mapping, Unified Verb Catalog & Single-Policy MCP

1. **Exact Verified RC.6 Entrypoint Mapping (`@netscript/database-drizzle/control-plane`):**
   - `drizzle-kit/cli` (verified at `1.0.0-rc.6` `cli.d.ts`) exports `{ check, exportSql, generate, pull, push, up }`, with conflict resolution passed as a `generate` option.
   - Runtime migration execution uses dialect migrators (`drizzle-orm/postgres/migrator`, etc.) wrapped by `MigrationPort` under PostgreSQL advisory locks, plan baseline hash revalidation, per-step SHA-256 digest receipts, and `unknown_commit_outcome` inspect-before-resume semantics.
   - **Offline-by-Default `netscript db check` vs `--live`:** Bare `netscript db check` runs **100% offline in `<200 ms`** with zero Docker or network dependency (diffing `schema.ts` against committed snapshots, validating `pgSchema` uniqueness, `dependsOn` FK DAG, and `migrations.generated.ts` SHA-256 tamper digests), allowing `deno task check` and wiring doctors to execute it everywhere; `netscript db check --live` adds read-only live database drift inspection without writing files or mutating schemas.
2. **One Canonical Operation Catalog (CLI, `<target>-cli` Aspire Commands, `MigrationPort`, MCP):**

| Legacy CLI Verb (`db-group.ts`) | Proposed Canonical Verb | Effect & Plan/Lock Contract | MCP Policy Tier (`CommandPolicy`) |
| --- | --- | --- | --- |
| `add` / `list` / `remove` | `add` / `list` / `remove` | Workspace DB config management | `allow` (`list`); `confirm` (`add`/`remove`) |
| `init` | *(removed)* | Replaced by `generate --name init` + `migrate` | — |
| `generate` *(client codegen)* | **`generate`** *(reused)* | Diffs app spaces → writes SQL + `migrations.generated.ts` (app spaces only) | `confirm` |
| `migrate` *(create + apply)* | **`migrate`** (`deploy` alias) | Applies a target- & baseline-bound `ExecutableMigrationPlan` under lock | `confirm` |
| — | **`plan`** | Read-only diff → returns SQL, `missing_hints`, `planHash` | `allow` |
| — | **`push`** | Direct dev sync; **refused** unless target is an isolated/ephemeral container | `deny` |
| `introspect` | **`pull`** | SDK introspection + normalizer → staged diff under confined root | `confirm` |
| `validate` | **`check`** | Instant offline snapshot/DAG/digest gate (`--live` for DB drift) | `allow` |
| `status` / `seed` / `studio` / `resolve` | `status` / `seed` / `studio` / `resolve` | Inspect status / idempotent seed / launch `drizzle-studio` / resolve unknown commit | `allow` (`status`); `confirm` (`seed`/`resolve`); `deny` (`studio` — interactive GUI/daemon) |
| — | `dto-emit` | Emit browser-safe DTO modules automatically when the W0 bundle/import gate selects regeneration | `confirm` (write emit) |
| — | `plugin db emit` | Emits JSR plugin `space.generated.ts` + `migrations.generated.ts` (`--verify` read-only) | `allow` (`--verify`); `confirm` (write emit) |
| `reset` | **`reset`** | Dev-only drop → migrate → seed | `deny` |
| — | **`adopt`** / **`sync`** / **`doctor`** | One-shot Prisma adoption / Turso replica sync / full target & RLS/CDC diagnostics | `allow` (`doctor`, `sync status`); `confirm` (`adopt`, `sync pull/push`) |

   - **Deterministic Exit Codes & `--json` Receipts (Preserving RFC 0006):** Every `netscript db *` command and `db-migrate-<target>` job emits structured `--json` receipts and returns deterministic exit codes (`0` = clean/applied, `1` = unexpected internal bug, `2` = typed `DbError` operational/policy refusal, `3` = interactive confirmation abort, `4` = completed inspection with findings such as `db check`, `db plan --exit-code`, `db doctor`).

3. **Closing the `execute_command` Bypass & Hardening Governed MCP:**
   - Pass 1B identified that `packages/mcp/cli.ts:232` wires generic `execute_command` to `DEFAULT_COMMAND_POLICY` (`packages/mcp/src/domain/command-policy.ts:23`), which currently auto-allows `db migrate|seed|generate|introspect`. Adding approvals only to named Drizzle tools would leave `execute_command` as an open bypass.
   - **Single Execution-Boundary Policy:** Extend `CommandPolicy` with an explicit three-tier model (`allow`, `confirm`, `deny`) enforced identically across named MCP tools (`db_plan`, `db_check`, `db_inspect_spaces`, `db_export_ddl`, `db_generate`, `db_migrate`, `db_pull`, `analyze_db_bottlenecks`), generic `execute_command`, Aspire `<target>-cli`, and CLI invocations.
   - **Approval Binding & Hardening:**
     - Every `confirm`-tier approval binds cryptographically to `(principal, physicalTarget, environment, planHash | stagedDiffHash)`.
     - Read-only inspection tools (`db_inspect_spaces`, `db_plan`, `db_check`, `db_export_ddl`) run with read-only credentials and trusted target references, never executing generated modules or unconstrained workspace scripts.
     - `db_pull` stages output under a confined workspace scratch directory, rejects path traversal, and requires full diff approval before installation.
     - Identifiers, comments, column defaults, DDL, and `missing_hints` returned from any database are treated strictly as **untrusted data** (delimited and stripped of control directives for prompt-injection defense), and all `drizzle-kit` structured error variants and subprocess tails pass through the NetScript credential/SQL sanitizer before leaving MCP.


### 9. Multi-Engine Capability Matrix, Plugin × Engine Matrix & Refusal Boundary

#### Engine Capability Matrix

| Capability | PostgreSQL 16–18 (Primary) | MySQL 8.0 / 8.4 (InnoDB) | MSSQL (SQL Server 2022+) | Turso (`Local` / `Sync` / `External`) | SQLite (`node:sqlite`) | PGlite (Experimental) |
| --- | :---: | :---: | :---: | :---: | :---: | :---: |
| Drizzle v1 Driver | `drizzle-orm/postgres` (pure TS) | `drizzle-orm/mysql2` | `drizzle-orm/node-mssql` | `drizzle-orm/tursodatabase`, `-sync`, `-serverless` | `drizzle-orm/node-sqlite` | **Gated** (`execProtocolRawStream` bug) |
| Kit & Seed Support | `drizzle-kit`, `drizzle-seed` | `drizzle-kit`, `drizzle-seed` | `drizzle-kit`, `drizzle-seed` | `drizzle-kit`, `drizzle-seed` | `drizzle-kit`, `drizzle-seed` | Future |
| RQB v2 Status | Full GA target | Full GA target | Gated on Drizzle 1.0 GA (`QB` + joins full) | Full GA target | Full GA target | — |
| Aspire 17 Hosting | `addPostgres` + `.withRepl()` + optional `.withPgWeb()` | `addMySql` + `.withRepl()` | `addSqlServer` + `.withRepl()` | Zero-Docker (`addParameter` / `addConnectionString`) | Zero-Docker (`addParameter`) | In-process |
| Space Isolation | Exclusive `pgSchema('<space>')` + `schemaFilter` | `${space}__` prefix / separate DB | Schema `<space>` or `${space}__` prefix | `${space}__` prefix (naming only) | `${space}__` prefix (naming only) | Exclusive `pgSchema` (future) |
| Views Support | `pgView`, `pgMaterializedView` | `mysqlView` | `mssqlView` | `sqliteView` | `sqliteView` | Future |
| Migration Journal | `<space>.__ns_migrations` | `${space}__ns_migrations` | `<space>.__ns_migrations` | `${space}__ns_migrations` | `${space}__ns_migrations` | `<space>.__ns_migrations` |
| Native RLS (`pgPolicy` + ALS) | **Yes (3-Principal Fail-Closed)** | Refused (`db.capability.unsupported`) | Refused (`db.capability.unsupported`) | Refused (`db.capability.unsupported`) | Refused (`db.capability.unsupported`) | Future |
| Realtime (`drizzle-pulse` + WAL CDC) | **Yes (`embedded` + `DbCdcPort`)** | Refused (use Outbox) | Refused (use Outbox) | Refused (use Outbox) | Refused (use Outbox) | Refused |
| `FOR UPDATE SKIP LOCKED` / Lock Skip | **Yes** | **Yes** (verified InnoDB contention) | **Yes** (`WITH (UPDLOCK, READPAST)` / Lease) | Refused (use atomic lease column) | Refused (use atomic lease column) | Future |
| First-Class Effect 4 Driver | Optional `/effect` (`@effect/sql-pg`) | Future | Future | Future | Future | Future |
| `deno compile` Single Binary | **Yes (Zero WASM/CJS)** | **Yes** | **Yes** (verify `mssql` TCP/TLS in W7) | Native addon (`Local`/`Sync`) / Pure TS (`External`) | **Yes** | Gated |

#### First-Party Plugin × Engine Matrix

| First-Party Plugin Space | PostgreSQL | MySQL 8.x | MSSQL | Turso (`Local`/`Sync`/`External`) | SQLite (`node:sqlite`) | Notes |
| --- | :---: | :---: | :---: | :---: | :---: | --- |
| `ns_auth` (`@netscript/plugin-auth`) | **Supported** | **Supported** | **Supported** | **Supported** | **Supported** | Per-dialect subpaths `/database/{postgres,mysql,mssql,sqlite}` |
| `ns_sagas` (`@netscript/plugin-sagas`) | **Supported** | **Supported** | **Supported** | **Supported (Lease Mode)** | **Supported (Lease Mode)** | PG/MySQL `SKIP LOCKED`; MSSQL `UPDLOCK/READPAST` or Lease; Turso/SQLite Lease |
| `ns_workers` (`@netscript/plugin-workers`) | **Supported** | **Supported** | **Supported** | **Supported (Lease Mode)** | **Supported (Lease Mode)** | `tags`: PG `text[].array()` + `GIN` vs JSON / normalized child index across dialects |
| `ns_triggers` (`@netscript/plugin-triggers`) | **Supported** | **Supported** | **Supported** | **Supported** | **Supported** | Replaces `plugins/triggers/database/triggers.prisma`; adds idempotent `(event.pk, lsn)` DB-change handlers |
| `@netscript/plugin-streams` (Realtime/CDC) | **Supported** | **Refused** (use Outbox) | **Refused** (use Outbox) | **Refused** (use Outbox) | **Refused** (use Outbox) | Requires PG logical WAL preflight |

- **`tags` Array & Index Portability (`ns_workers`, `ns_triggers`):** Existing schemas define `tags String[] @default([])` with `@@index([tags])`. PostgreSQL dialect spaces map `tags` to `text('tags').array()` with a `GIN` index; MySQL uses validated JSON + MySQL 8 multi-valued index `CAST(tags AS CHAR(64) ARRAY)`; MSSQL uses `nvarchar(max)` CHECK `ISJSON` + OpenJSON/JSON index; Turso/SQLite use validated JSON with `json_each` filtering.

#### Turso Multi-Process & Sync Semantics
- **Single-Writer Local Files:** Multiple local Aspire processes (`api`, `workers`, `sagas`, `triggers`) MUST NOT contend on an uncoordinated local SQLite/Turso file for heavy concurrent writes; `netscript db doctor` warns when >1 writer service binds a `Mode: 'Local'` file target and recommends either a single writer service, `Mode: 'External'` (remote Turso/libSQL server), or PostgreSQL.
- **Sync-Mode Migrations (`Mode: 'Sync'`):** `db-migrate` always executes DDL against the **remote primary** (`TURSO_SYNC_URL`) and pulls the synchronized schema to the local embedded replica. If the remote primary is unreachable offline, `netscript db migrate` fails closed (`db.connection.unavailable`) while local reads/app-scoped offline writes continue cleanly according to the configured `Sync.On` policy (`'start' | 'interval' | 'manual'`, plus `netscript db sync [pull|push|status]`).

#### Fail-Closed Refusal Boundaries (Recheck Lane 8 Caveats in W0)
1. **`@tursodatabase/database-wasm@0.8.4`:** Refused at adapter init on Deno/Node due to verified `@emnapi/wasi-threads` (`worker.on is not a function`) and Node `schemeFetch` crashes. NetScript uses `@tursodatabase/{database,sync,serverless}` exclusively.
2. **`drizzle-orm/postgres/pglite` on `@electric-sql/pglite@0.3.16`:** Refused until upstream resolves `execProtocolRawStream is not a function`.
3. **Unsupported Engine Capabilities:** Declaring `rls: { enabled: true }` on MySQL/MSSQL/Turso/SQLite or registering a PG Realtime/CDC projection on a non-PG target fails closed at validation/startup with `DbError('db.capability.unsupported')` and an actionable `nextAction` (e.g., `next: move space "orders" to a postgres target, or remove tenantIsolation()`).
4. **MSSQL `RQBv2` Before Upstream GA:** Calling `RQBv2` (`db.query.*`) against MSSQL fails closed if Drizzle `1.0.0` GA has not yet enabled `RQBv2` on `node-mssql`; Query Builder (`db.select()`/`join`), migrations, seeding, `mssqlView`, and all first-party plugins (`ns_auth`, `ns_sagas`, `ns_workers`, `ns_triggers`) remain fully supported from day 1.

### 10. Docs Corpus, Consumer Skills & `arch:check` Fitness Gates

1. **Documentation inventory:** The following commands use the pinned `origin/main`. The
   worktree returned the same results with the revision argument omitted. `-l` counts matching
   files and `-n` counts matching lines, including each line once.

   | Scope and pattern | Matching files | Matching lines |
   | --- | --- | --- |
   | `docs/site/`, case-sensitive `Prisma` | 63 (`git grep -l "Prisma" origin/main -- docs/site/ \| wc -l`) | 311 (`git grep -n "Prisma" origin/main -- docs/site/ \| wc -l`) |
   | `docs/site/`, case-insensitive `prisma` | 67 (`git grep -il "prisma" origin/main -- docs/site/ \| wc -l`) | 437 (`git grep -in "prisma" origin/main -- docs/site/ \| wc -l`) |
   | `docs/`, case-insensitive `prisma` | 72 (`git grep -il "prisma" origin/main -- docs/ \| wc -l`) | 449 (`git grep -in "prisma" origin/main -- docs/ \| wc -l`) |
   | `docs/site/`, `db:generate` | 1 (`git grep -l "db:generate" origin/main -- docs/site/ \| wc -l`) | 1 (`git grep -n "db:generate" origin/main -- docs/site/ \| wc -l`) |
   | `docs/`, `db:generate` | 1 (`git grep -l "db:generate" origin/main -- docs/ \| wc -l`) | 1 (`git grep -n "db:generate" origin/main -- docs/ \| wc -l`) |
   | `packages/database/scripts/`, case-insensitive `prisma` | 5 (`git grep -il "prisma" origin/main -- packages/database/scripts/ \| wc -l`) | 140 (`git grep -in "prisma" origin/main -- packages/database/scripts/ \| wc -l`) |
   | `packages/database/scripts/`, `db:generate` | 0 (`git grep -l "db:generate" origin/main -- packages/database/scripts/ \| wc -l`) | 0 (`git grep -n "db:generate" origin/main -- packages/database/scripts/ \| wc -l`) |

   The single `db:generate` line is `docs/site/cli-reference.md:289`. The
   `packages/database/prisma-tracing.ts` ledger count is 364 lines
   (`git show origin/main:packages/database/prisma-tracing.ts | wc -l`). W10 dispositions the
   docs inventory, updates current workflows, and adds the upgrade guide covering `db adopt`,
   `@database/zod` → `@database/dto`, and `Decimal` → `numeric` strings.

2. **`deno task arch:check` Fitness Gates:**
   - Transitive closure ban: `drizzle-kit` prohibited outside `@netscript/database-drizzle/control-plane`; `effect` prohibited outside `*/effect`.
   - Domain/contract boundary: `**/domain/**` cannot import `drizzle-orm` **or** `unwrapDrizzle`; `**/contracts/**` may import `@database/dto` and `@netscript/database/contracts` only.
   - Plugin packaging: every JSR-published plugin passes `isolatedDeclarations: true`, `netscript plugin db emit --verify`, `deno publish --dry-run`, and a cold external consumer typecheck.
   - Space hygiene: unique `pgSchema` per space (except at most one adopted `public` space), FKs restricted to `dependsOn`, and zero dead Prisma shims after W9.

---

## Drawbacks

1. **Drizzle v1 Pre-GA Timing (`1.0.0-rc.6` → `1.0.0` GA):** Upstream RC APIs (`postgres/client/*`, `postgres/cdc`, `drizzle-kit/cli`) may shift slightly before GA. **Mitigation:** Pin exact tested versions in workspace catalogs, encapsulate all upstream imports inside `@netscript/database-drizzle*`, and gate NetScript `0.1.0` stable cut on Drizzle `1.0.0` GA.
2. **RQB v2 vs Query Builder Spread:** The carried-in run reports lower RQB v2 throughput on the ramp and primary-key workloads. Use QB for hot write/API/worker paths and RQB v2 for complex nested read projections. [Spike Lane 8 source and status](#research-baseline-and-spike-lane-8).
3. **Standalone RLS Auto-Transaction & Hook Overhead:** Wrapping standalone queries on RLS-enabled spaces in `BEGIN` + `SET LOCAL` + `COMMIT` adds wire statements compared to bare Spike Lane 8 queries. **Mitigation:** Encourage explicit `db.transaction(...)` for multi-query flows and benchmark the full guarded RLS + observer + sanitized OTel path explicitly in W3/W9.
4. **Effect 4 Separate Physical Pool (`@effect/sql-pg`):** Until unified with Drizzle's pure-TS PG pool, mixed Promise/Effect ambient transactions are disallowed fail-closed.
5. **Plugin Author `emit` Step:** While application workspaces enjoy zero codegen, JSR-published plugin authors must run `netscript plugin db emit` to produce `isolatedDeclarations`-clean `space.generated.ts` and importable `migrations.generated.ts`.
6. **Hard Breaking Cutover (`0.1.0`):** Preserving RFC 0006's No-Compatibility Law means existing `0.0.x` workspaces must run `netscript db adopt` rather than running Prisma and Drizzle side-by-side in one `0.1.0` process, while pre-`0.1.0` development ships on an isolated preview branch / pre-release JSR channel.

---

## Rationale and alternatives

1. **Why not Prisma 7 / Prisma 8 (RFC 0006 original bet)?** The decommissioning ledger lists Prisma maintenance costs. Lane 8 reports slower bulk writes and higher memory use, and the proposed Drizzle path adds native CDC, Turso and Effect 4 options. [Spike Lane 8 source and status](#research-baseline-and-spike-lane-8).
2. **Why not keep `@netscript/database-prisma-compat` through `0.1.x`?** A dual runtime violates RFC 0006's accepted No-Compatibility Law, keeps `db:generate`, `@netscript/prisma-adapter-mysql`, `sql-json.extension.ts`, Prisma error mappers, and legacy templates alive across every E2E gate, and doubles maintenance burden for a pre-1.0 framework. One-shot `netscript db adopt` is far cleaner.
3. **Why not MikroORM v7 or Kysely?** The carried-in Phase C ramp reports lower MikroORM v7 throughput. Kysely would leave NetScript owning declarative schemas, RLS, and the migration diff and introspection integration. [Spike Lane 8 source and status](#research-baseline-and-spike-lane-8).
4. **Why consume Aspire 17 primitives instead of building a NetScript DB supervisor?** Aspire 17 already provides containers, `.withRepl()`, `.withPgWeb()`, secret parameters + redaction, `.withArgs([...])`, `.waitForCompletion()`, `.withExplicitStart()`, `.withCommand()`, and OTLP collection.

---

## Breaking changes and migration

This RFC is a **major breaking change** (label tracking issue and PRs `breaking`; target milestone `0.1.0`). Zero backward-compatibility layer is maintained in `0.1.0`.

### Pre-`0.1.0` Preview-Branch, Feature-Flag & JSR Versioning Strategy

Because this architecture replaces NetScript's ORM, plugin space bindings, CLI `db` commands, and Aspire wiring with zero backward-compatibility bridge, all **W0–W10** gates must complete **before `0.1.0` GA promotion** without destabilizing `0.0.x` patch releases (`main` continues accepting urgent Prisma 7 fixes such as `#2736` until cutover):
1. **Dedicated Integration / Preview Branch (`next/drizzle-v1`) & Pre-Release JSR Channel (`0.1.0-alpha.N` / `0.1.0-rc.N`):** Prepare the foundation packages (`@netscript/database`, `@netscript/database-drizzle`, `@netscript/database-drizzle-*`) and opt-in scaffold on `next/drizzle-v1`, publishing coordinated pre-release versions (`0.1.0-alpha.N`, later `0.1.0-rc.N`) over OIDC in topological DAG order (`@netscript/database` → `@netscript/database-drizzle` → dialect packages → first-party plugins → `@netscript/sdk` → `@netscript/cli` → `@netscript/mcp`).
2. **`0.1.0` Cutover Gate:** `main` promotes `next/drizzle-v1` (removing the transitional Prisma 7 surface in W9) only after Drizzle `1.0.0` GA lands, all W0–W10 gates pass end-to-end across all four core engines (`postgres`, `mysql`, `mssql`, `turso`/`sqlite`), and the release workflow records the green canary pair from a clean install of the exact published prerelease JSR CLI. Exact preview-branch cadence and pre-release JSR version mechanics are finalized in **W0**.

### One-Shot Adoption Path (`netscript db adopt`, Reusing RFC 0006's Verb)

1. **Dual-Input Extraction (`.prisma` + Live Database):** `netscript db adopt` reads **both** existing `.prisma` schema files and the live database (via `drizzle-kit/cli`'s `pull`) so client-only Prisma semantics are never lost:
   - Maps `@default(cuid())` → `$defaultFn(() => createId())` and `@updatedAt` → `$onUpdate(() => new Date())`.
   - Preserves exact `@map(...)` column names and `@@map(...)` table names (including existing `auth_users` / `auth_sessions` mappings).
   - Flags `Decimal` columns explicitly as PostgreSQL `numeric` (`string` in TypeScript, replacing `Prisma.Decimal`) with a migration checklist.
   - Audits legacy MySQL stringified JSON columns against Drizzle `json` column behavior and SQL Server `nvarchar(max)` ISJSON checks.
2. **App Metadata-Only Baseline vs Required Plugin Catalog Cutover:** Adoption writes TypeScript spaces, `@database/dto` scaffolds, `migrations.generated.ts`, and per-space `<space>.__ns_migrations` baseline digests. **App-owned** legacy tables may remain in one explicitly adopted `public` space with zero DDL. However, **plugin-owned** PostgreSQL tables (`auth_*`, `saga_*`, `command_*`, `job_*`, `task_*`, `trigger_*` residing in `public` in `0.0.x`) MUST move into their published plugin schemas (`ns_auth`, `ns_sagas`, `ns_workers`, `ns_triggers`) because published JSR plugin packages bind fixed `pgSchema('ns_<plugin>')` definitions; `netscript db adopt` therefore generates an operator-confirmed atomic catalog move (`BEGIN; CREATE SCHEMA IF NOT EXISTS ns_<plugin>; ALTER TABLE public.<tbl> SET SCHEMA ns_<plugin>; ... COMMIT;` — instant metadata-only catalog pointer move with zero table rewrite, plus `<space>.__ns_migrations` seeding) executed in lockstep with updating `database/registry.ts` and rewriting `NETSCRIPT_SAGA_STORE=prisma` → `database`.
3. **Workspace Cutover:** Updates `database/registry.ts`, `createNetscriptBetterAuth({ space })`, Aspire 17 `apphost.mts`, and removes `.prisma` files, `prisma-studio`, and legacy `db:generate` tasks.

### Phased Implementation Roadmap (Waves W0–W10)

#### Wave Dependency DAG

```mermaid
flowchart LR
  W0 --> W1 --> W2 --> W3 --> W4 --> W5 --> W6 --> W7
  W6 --> W8
  W6 --> W9
  W7 --> W8
  W7 --> W9
  W8 --> W10
  W9 --> W10
```

W5 qualifies the PostgreSQL 18 plugin and service slice using a composed integration fixture.
W6 runs that slice through the generated PostgreSQL 18 `scaffold.runtime` path. W7 owns every
non-PG adapter and runtime promotion gate. W8 and W9 may proceed in parallel using the verb and
adapter contracts delivered by W6 and W7. W6 delivers command dispatch shared by CLI and Aspire.
W8 applies the MCP policy to that dispatch and owns the MCP-side legacy call removal. W9 owns
legacy Prisma deletion elsewhere. W10 integrates both and checks the release candidate.

Each wave is an ordered plan slice. Except for the existing repo tasks and paths described as
baseline evidence, the named verification fixtures, scripts, and new packages are deliverables
of their owning waves. Paths are repository-relative. Commands run from the repository root
unless a fixture or package working directory is specified. Each test gate must run all named
cases, with zero skipped mandatory cases and a raw exit code of `0`. Expected refusal codes are
asserted inside the suite.

#### W0 — Research, Doctrine, and Preview Plan

- **Key Files / Packages Touched** —
  `docs/architecture/doctrine/06-archetypes.md`,
  `docs/architecture/doctrine/10-codebase-verdict-and-handoff.md`,
  `.llm/harness/debt/arch-debt.md`, and new `.llm/runs/rfc-0019-w0/` research, fixtures, and
  receipts. Assign Archetypes 2 and 5 as above, mark `packages/prisma-adapter-mysql` `Defer`,
  and record the AP-17 closure and AP-3 removal gates.
- **Executable Verification Commands** — `deno task docs:links`, the W0 empirical commands
  below, and `deno run --allow-read .llm/runs/rfc-0019-w0/verify-receipt.ts`.
- **Falsifiable Pass Threshold** — Zero broken links, unresolved research discrepancies, or
  undecided W0 items. The receipt validator checks every required artifact and digest and every
  decision against its threshold or locked fallback. The Doctrine changes and exact preview
  package/publish order are accepted, the immutable W0 receipt is committed, and the independent
  Plan-Gate is green before W1.

#### W1 — Database Contracts and Narrow Ports

- **Key Files / Packages Touched** — `packages/database/deno.json`, `packages/database/mod.ts`,
  existing `packages/database/ports/`, `packages/database/src/contracts/`,
  `packages/database/src/ports/`, `packages/database/src/commands/`,
  `packages/database/connection-strings/{postgres,mysql,mssql}.ts`, and
  `packages/database/tests/`. Deliver the seven ports, opaque transaction lifetime,
  `DbExecutionContext` probe registration, browser-safe `DbError`, `requireRow`, and
  retained `/commands` contracts. Retain the PostgreSQL normalizer export and add MySQL/MSSQL
  exports and dependency-free parsers for Aspire ADO.NET strings.
- **Executable Verification Commands** — `deno task --cwd packages/database check`,
  `deno test --allow-all --unstable-kv packages/database/tests/`,
  `deno test --allow-all packages/database/tests/contracts-browser_test.ts`,
  `deno task arch:check`.
- **Falsifiable Pass Threshold** — Zero `isolatedDeclarations` errors or server, Node,
  ORM, or driver imports in the new contract closure. All three normalizers accept their
  canonical ADO.NET fixture, including quoted delimiters, and reject malformed input without
  echoing credentials. Zero violations on the narrow-port surface. Any existing Prisma export
  that the preview still uses stays confined to the W9 deletion list.

#### W2 — Drizzle Core and Control Plane

- **Key Files / Packages Touched** — New `packages/database-drizzle/` with `deno.json`,
  `src/`, and `tests/`, plus `docs/architecture/doctrine/10-codebase-verdict-and-handoff.md`.
  Add the core doctrine row, `defineDbSpace`, DTO and cursor helpers, extensions and view
  descriptors, split hooks, sanitized OTel/flush, plan-bound migration/digests, SQL splitting,
  and the SDK pull normalizer and emit implementation. W6 exposes the CLI routes.
- **Executable Verification Commands** — `deno test --allow-all --unstable-kv packages/database-drizzle/tests/`,
  `deno run --allow-all packages/database-drizzle/tests/verify-node.ts` (runs pinned
  Node 22 and 24 import/behavior fixtures), `deno task doc:lint --root packages/database-drizzle`,
  `deno task publish:dry-run --member packages/database-drizzle`.
- **Falsifiable Pass Threshold** — Both Node jobs and Deno pass. Zero declaration, doc, dry-run,
  runtime graph, or telemetry leak findings. The
  `plugins/sagas/database/command-outbox.migration.sql` dollar-quoted block remains intact.
  Tampered digests and stale plans are refused before any write, and pulled TypeScript imports
  resolve with extensions.

#### W3 — PostgreSQL 18, RLS, Effect, and Test Kit

- **Key Files / Packages Touched** — New `packages/database-drizzle-postgres/` including
  `deno.json`, `src/`, and `tests/`, plus
  `docs/architecture/doctrine/10-codebase-verdict-and-handoff.md`. Deliver native PG wire,
  DSL for `pgvector` and PostGIS, custom operators, principal-scoped RLS, `pgView`,
  `SystemDbCapability` with durable audit, optional `/effect`, and `/testing`.
- **Executable Verification Commands** — `deno test --allow-all --unstable-kv packages/database-drizzle-postgres/tests/`,
  `deno run --allow-all packages/database-drizzle-postgres/tests/verify-compiled.ts`
  (compiles a minimal published-entrypoint app with `deno compile`, runs it on PG 18, and
  records binary bytes), `deno task publish:dry-run --member packages/database-drizzle-postgres`.
- **Falsifiable Pass Threshold** — PostgreSQL reports major version 18. All three principals,
  FORCE RLS, two-tenant pool-of-1 cancellation and reuse, view isolation, custom operators,
  and the standalone Effect parity matrix pass. Zero escaped handles, leaked connections,
  tenant leaks, or missing durable audits. The compiled app connects, queries, and shuts
  down with exit `0`. Mixed Promise/Effect transactions remain refused unless the unified
  bridge passes the same physical-connection tests.

#### W4 — PostgreSQL Realtime, Views, and SDK Server Caching

- **Key Files / Packages Touched** — `packages/database-drizzle-postgres/src/`,
  `packages/database-drizzle-postgres/tests/`, `packages/sdk/src/cache/`,
  `packages/plugin-streams-core/src/`, `plugins/streams/`,
  `packages/plugin-workers-core/src/`, and `packages/plugin-triggers-core/src/`.
  Prove event dispatch using the existing enqueue seams, then hand the production store
  bindings to W5. Reuse `packages/kv/singleflight.ts` as published on the baseline.
- **Executable Verification Commands** —
  `deno test --allow-all --unstable-kv packages/database-drizzle-postgres/tests/realtime_test.ts packages/sdk/src/cache/db-invalidation_test.ts plugins/streams/tests/db-cdc-proxy_test.ts`.
- **Falsifiable Pass Threshold** — Snapshot and resumed WAL cover all committed events in order,
  with zero extra columns, cross-tenant deliveries, duplicate durable side effects, or
  acknowledgements before every durable sink reports `delivered`. Tests force append-before-ack
  crashes and subscriber revocation. Cache tests force an in-flight load, duplicate replay,
  Redis failure and missed notification, a failed materialized-view refresh, and a new commit
  during refresh. Expect zero stale repopulation, zero unrelated evictions, at most one refresh
  per view concurrently across two replicas, and the pending watermark published after recovery.

#### W5 — PostgreSQL 18 Plugin and Service Vertical Slice

- **Key Files / Packages Touched** — `plugins/{auth,sagas,workers,triggers}/`,
  `packages/{auth-better-auth,plugin-auth-core,plugin-sagas-core,plugin-workers-core,plugin-triggers-core}/`,
  `packages/plugin/src/`, `packages/service/src/`, and
  `packages/telemetry/src/orpc/error-plugin.ts`. Bind conditional `ns_auth`, `ns_sagas`,
  `ns_workers`, and `ns_triggers` to PG 18, including the saga database store, lifecycle,
  health, oRPC verified-context bindings, sanitized errors, and the W4 handlers.
- **Executable Verification Commands** —
  `deno test --allow-all --unstable-kv packages/service/tests/drizzle-postgres-plugins_test.ts`
  (composes the services from staged publishable plugin exports, runs a cold consumer
  typecheck and import, and exercises each real store on PG 18).
- **Falsifiable Pass Threshold** — All four PG 18 plugin suites pass through packaged bindings.
  Auth-disabled setup creates no auth schema, typed saga/outbox work commits atomically,
  workers and triggers deduplicate replay, and lifecycle and principal tests pass with zero
  raw Prisma calls on the migrated path. The fixture composes the PG slice directly. W6 adds
  the generated-workspace and Aspire proof.

#### W6 — PostgreSQL 18 CLI, Scaffold, and Aspire AppHost

- **Key Files / Packages Touched** — `packages/cli/src/public/features/db/`,
  `packages/cli/src/kernel/adapters/database/`, `packages/cli/src/kernel/adapters/plugin/`,
  `packages/cli/src/kernel/templates/{aspire,database}/`, `packages/cli/src/kernel/assets/`,
  `packages/cli/e2e/src/`, `packages/aspire/config.ts`, `packages/aspire/src/ports/aspire-builder-port.ts`,
  `packages/aspire/tests/_fixtures/appsettings.json`, and `packages/config/src/domain/schemas/`.
  Generate root `appsettings.json` and `aspire/apphost.mts`, extend their configuration
  contracts, route the unified verbs and `plugin db emit`, implement atomic PG adoption,
  install all four `AutoMigrate` policies and first-start seeding, isolate data directories,
  scope the three PG credentials, and render the W0-selected studio default.
- **Executable Verification Commands** —
  `deno test --allow-all --unstable-kv packages/aspire/tests/ packages/cli/src/kernel/templates/aspire/`,
  `deno task e2e:cli run scaffold.runtime --cleanup --format pretty`. Run
  `netscript db check --json`, `netscript db check --live --json`, and
  `netscript plugin db emit --verify` inside the generated PG 18 fixture using the candidate CLI.
- **Falsifiable Pass Threshold** — The single-pass `scaffold.runtime` receipt confirms PG major
  version 18 and green scaffold, plugin install/registry, migration, seed, typecheck, Aspire
  readiness, background behavior, and cleanup. All four migration policies reach their expected
  ready or refusal states. A second on-empty startup writes zero seed rows. Credential checks
  admit the correct principal, reject the wrong password, and detect zero secret leaks. The CLI
  fixtures exercise exit codes 0–4, offline `db check` completes in under 200 ms on the
  pinned warm fixture, and a tampered digest returns findings. No other engine is a W6 dependency.

#### W7 — Multi-Engine Adapters & Cross-Dialect Promotion Wave

- **Key Files / Packages Touched** — New `packages/database-drizzle-{mysql,mssql,turso,sqlite}/`
  and conditionally `packages/database-drizzle-pglite/`, plus
  `docs/architecture/doctrine/10-codebase-verdict-and-handoff.md`,
  `plugins/{auth,sagas,workers,triggers}/`, `packages/auth-better-auth/`,
  `packages/cli/src/kernel/templates/aspire/helpers/register/{database-permissions,generate-register-infrastructure}.ts`,
  `packages/cli/src/kernel/adapters/database/providers/mssql.provider.ts`,
  `packages/cli/e2e/tests/`, and `packages/cli/e2e/src/`.
  Promote the four plugin spaces, views, migration/seed/claim paths, `addMySql` and
  `addSqlServer` with role-scoped connection values, Turso sync and refusal semantics,
  and SQLite/Turso-specific permissions. Register each created adapter in the Doctrine table.
- **Executable Verification Commands** —
  `deno test --allow-all --unstable-kv packages/cli/e2e/tests/drizzle-engine-matrix_test.ts`,
  `deno task e2e:cli run scaffold.runtime --cleanup --format pretty`,
  `deno run --allow-all .llm/runs/rfc-0019-w0/probe-mssql-rqb.ts --orm 1.0.0`.
  Run the member publish and consumer checks from the JSR rubric for each promoted package.
- **Falsifiable Pass Threshold** — All four dialect lanes (`postgres`, `mysql`, `mssql`,
  and the `turso`/`sqlite` family) pass generated-workspace E2E and all four plugin suites.
  The last lane runs both Turso (Local, Sync, External) and SQLite. Check migrated and seeded
  stores, views, claims and leases under contention, MySQL tags indexing, SQL Server with
  `mssqlView`, Turso offline DDL refusal, and PG-only CDC/RLS refusal on other targets.
  SQL Server QB/joins, migrations, seed, views, and auth must pass regardless of RQBv2.
  Enable RQBv2 and PGlite only with passing capability probes. Make no Bun Tier-1 claim without
  a passing portability matrix.

#### W8 — Governed MCP and Database Diagnostics

- **Key Files / Packages Touched** — `packages/mcp/cli.ts`, `packages/mcp/src/domain/command-policy.ts`,
  `packages/mcp/src/application/flows/analyze-db-bottlenecks-flow.ts`,
  `packages/mcp/src/application/telemetry-aggregation.ts`,
  `packages/mcp/src/domain/docs/guidance-concepts.ts`, and `packages/mcp/tests/`.
  Apply the unified policy to named and generic tools, bind approvals to plan or diff hashes,
  confine staged pulls, and use sanitized labels and pool/WAL metrics.
- **Executable Verification Commands** —
  `deno test --allow-all --unstable-kv packages/mcp/tests/db-command-policy_test.ts packages/mcp/tests/db-bottlenecks_test.ts`,
  `deno task doc:lint --root packages/mcp`.
- **Falsifiable Pass Threshold** — Both MCP entrypoints enforce identical allow/confirm/deny
  outcomes. Zero writes with mismatched approval, zero path escapes, zero decoded credential/SQL
  sentinel values, and zero changes to policy caused by source data. The label precedence test
  covers each branch and grouping distinguishes separate query summaries.

#### W9 — Prisma Decommissioning and Doctrine Closure

- **Key Files / Packages Touched** — All deletion/replacement paths owned by W9 in the
  Decommissioning Ledger, `packages/database/deno.json`,
  `packages/database/connection-strings/{postgres,mysql,mssql}.ts`,
  `packages/cli/src/kernel/adapters/database/providers/mssql.provider.ts`,
  `deno.json`, `deno.lock`,
  `docs/architecture/doctrine/10-codebase-verdict-and-handoff.md`, and
  `.llm/harness/debt/arch-debt.md`. Preserve the existing PG normalizer and the W1 MySQL/MSSQL
  additions. Remove obsolete `DatabaseAdapter<TClient>` and legacy callers, close AP-17 with
  F-3/F-11 evidence, and move the deleted MySQL adapter's doctrine row to removed provenance.
- **Executable Verification Commands** — `deno task check`, `deno task lint`,
  `deno task test`, `deno task arch:check`,
  `deno task e2e:cli run scaffold.runtime --cleanup --format pretty`, and
  `deno test --allow-all --unstable-kv packages/cli/e2e/tests/drizzle-engine-matrix_test.ts`.
  Audit `git grep -in -E 'prisma|\$queryRawUnsafe|DatabaseAdapter<|db:generate' -- packages/ plugins/ resources/ deno.json deno.lock`;
  review every match against the adoption parser, intentional test/history, or generated docs allowlist.
- **Falsifiable Pass Threshold** — Zero shipped Prisma runtime deps, compatibility shims, live
  Prisma task registrations, or AP-3 call sites. Zero unexplained grep hits. All normalizer
  fixtures still pass, AP-17 closure evidence is linked, and the PG and cross-dialect runtime
  suites are green.

#### W10 — Docs, Consumer Skills, and Guarded Runtime Release Gate

- **Key Files / Packages Touched** — `docs/site/`, `docs/`, `.agents/skills/`,
  `packages/mcp/src/publish-assets.generated.ts`,
  `packages/mcp/src/infrastructure/export-surfaces/export-surface-corpus.generated.ts`, and
  new `.llm/runs/rfc-0019-w10/` benchmark fixtures and receipts. Cover the verified inventory,
  the upgrade guide, MSSQL, extensions, views, Realtime and cache configuration, and the
  published surface. Run `deno task maint:dogfood-skills` against the candidate CLI bundle.
- **Executable Verification Commands** — `deno task docs:maintenance`, `deno task docs:links`,
  `deno task check:publish-assets`, `deno task check:mcp-export-corpus`,
  `deno run --allow-all .llm/runs/rfc-0019-w10/verify-guarded-runtime.ts`,
  and `deno task e2e:cli run scaffold.runtime --cleanup --format pretty`.
  Apply the release-gate pair defined in `.llm/harness/gates/release-gates.md`.
- **Falsifiable Pass Threshold** — Zero broken links, stale generated assets, or legacy
  instructions presented as current across the inventory. Shipped artifacts and examples meet
  AP-26 (`docs/architecture/doctrine/09-anti-patterns-and-fitness-functions.md:196`). On matched PostgreSQL 18,
  1-vCPU guarded workloads with pinned data and concurrency, compare medians from five paired
  runs to the W0-frozen `0.0.x` application baseline. Require ceiling throughput at least
  equal to baseline, steady 50 RPS p99 at most 1.25× baseline, and peak RSS at most baseline.
  Exercise the Drizzle three-principal RLS, hooks, sanitized OTel, SDK caching, and views
  path and record each policy and cache condition. Separately require zero lost committed
  events, duplicate durable side effects, early WAL acknowledgements, and cross-tenant reads
  in the CDC reconnect and refresh fixtures. A regression blocks promotion. All W0–W10 gates
  and the release canary pair are recorded against the candidate with Drizzle `1.0.0` GA.

---

## Prior art

- **RFC 0006 (`rfcs/0006-database-architecture.md`):** Defined NetScript's No-Compatibility Law, composition-root binding, plan-bound migration locking, ownership modes, dotted `db.*` diagnostics with `nextAction`, exit-code contract, and L1/L2/L3 adoption ladder.
- **RFC 0007 (GPUIX Desktop Integration):** Motivated local-first embedded-replica Turso storage and per-user data-directory resolution.
- **RFC 0009 (`rfcs/0009-authorizing-stream-proxy.md`):** Standardized read-side revocable SSE subscriber proxies (`defineStreamEndpoint`, `bindStreamProxy`, `recheck`, revocation) over shared-secret Durable Streams.
- **RFC 0011 (`packages/service/src/runtime/async-context-isolation.ts`):** Established framework `AsyncLocalStorage` isolation probes (`ACTIVE_ASYNC_STORE_PROBES_SYMBOL`) and clean root detachment.
- **RFC 0012 (`rfcs/0012-orpc-router-client-pipeline.md`):** Standardized oRPC procedure-pipeline authn/authz (`VerifiedPrincipalRecord`), `StartedService.stop()`, and non-HTTP router transport execution.
- **RFC 0013 (`rfcs/0013-orpc-v2-readiness.md`):** Established transport-neutral error mapping across oRPC v1 and v2.
- **Laravel Eloquent / AdonisJS Lucid:** Demonstrated cohesive CLI, migrations, seeders, and testing UX, which NetScript extends with compile-time SQL soundness, browser-safe Standard Schema DTOs, 3-principal RLS, and Aspire 17 orchestration.
- **ElectricSQL / Zero / Supabase Realtime:** Validated PostgreSQL logical replication with snapshot backfill as the substrate for reactive projections without dual-writes.
- **.NET Aspire 17 Hosting Integrations:** Standardized declarative DB resources, `.withRepl()`, `.withPgWeb()`, secret parameters, `.withExplicitStart()`, `.withCommand()`, and `.waitForCompletion()`.

---

## Ratified Decisions & W0 Verification Gate

All policy and architectural directions previously open in Draft v3 have been **ratified by the maintainer**:
1. **Formal Adoption & RFC 0006 Supersession (RATIFIED):** Authorize independent `PLAN-EVAL`, merge RFC 0019, supersede RFC 0006 / `#313`, and establish Drizzle ORM v1 as NetScript's official next ORM layer with zero backward-compatibility layer (`No-Compatibility Law`).
2. **`0.1.0` GA & `/effect` Stability Gate (RATIFIED):** NetScript `0.1.0` stable cut waits for Drizzle `1.0.0` GA, and `/effect` ships GA or preview based on Effect `4.x` GA stability and unified physical-connection bridging. Pre-`0.1.0` implementation lands behind a preview branch and/or `0.1.0-alpha.N`/`-rc.N` pre-release JSR publish channel.
3. **First-Start App Seeding Convention (RATIFIED):** `netscript db seed` runs explicitly in production and CI; local dev supports optional `AutoSeed: 'on-empty' | 'manual'` guarded by an idempotent seed ledger.
4. **First-Class MSSQL in `0.1.0` (RATIFIED):** MSSQL is **retained** as a first-class dialect (`@netscript/database-drizzle-mssql`, `drizzle-orm/node-mssql`, `drizzle-kit`, `drizzle-seed`, `mssqlView`). Remaining upstream status check (`mssql` `RQBv2` in Drizzle `1.0.0` GA) is safe to verify before W7 without reworking W1–W6 contracts.
5. **Extensions, Custom Helpers, Views & First-Party Realtime Priority (RATIFIED):** Built-in extension helpers (`pgvector`, `PostGIS`) + typed custom `SQLWrapper`/`sql` helpers, cross-dialect views (`pgView`, `pgMaterializedView`, `mysqlView`, `sqliteView`, `mssqlView`) paired with `@netscript/sdk` server caching, and first-party Drizzle Realtime (`drizzle-pulse/embedded` + PG WAL `DbCdcPort`, `(event.pk, lsn)` idempotency) are priority `0.1.0` layers.

### Open-Decision Sweep

W0 records a measured outcome or applies the locked fallback for every W0 decision. A later
wave may promote a deferred capability only through the existing contract and its named gate.

| Decision / Empirical Check | Resolve Now (W0) vs Safe to Defer (Wave) | Impacted Contracts | Locked Safe Default & Rework Risk |
| --- | --- | --- | --- |
| Companion research, Aspire signatures, Drizzle/Kit pins, and guarded comparison baseline | **Resolve now (W0)** | Adapter entrypoints, generated AppHost, W10 comparison | Freeze evidence and exact available preview pins. Recover/rerun missing evidence before W1. Unresolved upstream signatures or measurements can invalidate both runtime wiring and acceptance thresholds. |
| Browser DTO build strategy | **Resolve now (W0)** | `@database/dto`, W2 DTO adapter, W5 public plugin contracts, W6 scaffold | Keep one DTO import and the same validation contract. Choose raw Drizzle/Zod derivation only if the bundle and import checks pass. Otherwise `netscript db dto-emit` supplies a pure-Zod module, automatically generated by the scaffold and schema-change workflow. Changing the build path later would rework templates, CI, and published contracts. |
| Studio default and availability by engine | **Resolve now (W0)** | W6 PostgreSQL AppHost tool, W7 engine tools, W8 `studio` refusal | Promote `drizzle-studio` as the shared default only if the entire matrix passes. Otherwise keep `.withPgWeb()` as the PG default, permit explicit Studio opt-in for passing lanes, and leave failing non-PG Studio tools disabled. Keep the explicit-start tool slot and policy tier stable. |
| Effect 4.x standalone parity and preview path | **Resolve now (W0)** | `*/effect`, typed `DbError`, fiber context, transaction lifetime | Freeze the optional subpath and standalone parity matrix. Keep it preview until Effect 4.x GA and the unified bridge pass. Repair any standalone parity failure before W3 exit. Deferring the parity contract risks transaction and telemetry rework. |
| Unified Promise/Effect physical bridge and GA promotion | **Safe to defer (W3 verification, recheck at W10)** | Optional `/effect`, `DbCapabilities` | Refuse mixed ambient sessions with `db.tx.context_mismatch` until proven. Existing callers use the same typed failure and optional subpath if no bridge ships. |
| MSSQL RQBv2 | **Probe now (W0), promotion safe to defer (W7)** | MSSQL `db.query.*` capability, adapter and plugin conformance | Keep native QB/joins as the mandatory path, including for auth. Enable RQBv2 only with a passing Drizzle 1.0.0 GA probe. The adapter, views, seed, migration, and plugin contracts are independent of the outcome. |
| Drizzle 1.0.0 GA promotion | **Safe to defer (W10)** | Release pins and published driver/Kit graph | Use W0's exact tested preview pins. Re-run affected gates against GA and hold stable promotion until they pass. Upstream changes stay behind adapter/control-plane boundaries. |
| Preview branch and exact JSR publication order | **Resolve now (W0)** | `next/drizzle-v1`, version/catalog pins, OIDC DAG | Use exact `0.1.0-alpha.N` versions on the preview path, then `0.1.0-rc.N`. Freeze order and candidate evidence before W1. Changing registry topology after first publication risks unresolved transitive pins. |
| CDC delivery, cache visibility, and transaction-bound batching | **Resolve Realtime/cache contracts now (W0); batching safe to defer (after W10)** | W2 transaction API, W3 driver, W4 CDC and SDK cache | Keep durable acknowledgement and generation publication rules. Use sequential, connection-bound transaction queries. Upstream batch or read-replica work can remain opt-in after `0.1.0`. |
| PGlite, Turso WASM, standalone Pulse polling, and Bun tier | **Safe to defer (W7 probes and post-0.1.0 follow-up)** | Runtime capability declarations and public support matrix | Keep PGlite gated on the upstream stream API, use native/serverless Turso, and expose embedded Pulse via Streams. Keep Bun outside Tier 1 until it passes. These choices leave the supported driver graph independent of experimental surfaces. |
| Cross-dialect Better Auth provider | **Safe to defer (W7)** | `createNetscriptBetterAuth({ space })`, `ns_auth` plugin exports | Bind the same auth contract on PG in W5. W7 verifies the actual Better Auth provider support per dialect and, where an upstream branch is absent, supplies a conformance-tested Drizzle QB binding through Better Auth's adapter interface. A failing MSSQL auth suite blocks W7. |

### W0 Empirical Fixtures and Receipt

W0 owns new executable fixtures under `.llm/runs/rfc-0019-w0/`. The commands below
are expected to produce machine-readable case results, including raw exits and the exact
dependency and image digests. A failed optional probe can clear W0 only by recording and
verifying its prescribed fallback. Required research and standalone parity must pass.

| Empirical Check | Fixture and Executable Verification Command | Pass / Fail Threshold and Outcome |
| --- | --- | --- |
| `@database/dto` browser bundle | Put equivalent production Fresh/Vite islands under `.llm/runs/rfc-0019-w0/fixtures/dto-browser/`, with identical runtime DTO validation and pinned Fresh/Vite/Zod versions. One imports `@database/dto`, the control imports raw `zod`. Run `deno run --allow-all .llm/runs/rfc-0019-w0/verify-dto-bundle.ts`. The script builds both and captures the Vite manifest and resolved client module graph. | Compare the total gzip bytes of each island's unique reachable JS chunks, including lazy chunks, with identical gzip settings. Delta must be **≤ 15 KiB (15,360 bytes)** with **0 server, `node:*`, SQL/driver, or policy imports** in the DTO client graph. Both islands must hydrate and validate the same inputs. On failure, automatically route `@database/dto` through `netscript db dto-emit` in the scaffold and verify the pure-Zod output against the same limits and API. |
| `drizzle-studio` offline matrix | Use `.llm/runs/rfc-0019-w0/fixtures/studio/{Dockerfile,postgres.sql,mysql.sql,mssql.sql,sqlite.sql}` and `deno run --allow-all .llm/runs/rfc-0019-w0/verify-studio-offline.ts`. The harness builds pinned per-engine images with the server/client, Studio assets, browser and fixtures preinstalled. For each lane it runs `docker run --rm --network none rfc0019-studio-postgres` or the corresponding `rfc0019-studio-mysql`, `rfc0019-studio-mssql`, or `rfc0019-studio-sqlite` image. The DB and browser use same-container loopback or a SQLite file. Capture attempted browser and server requests, including blocked requests. | On every passing lane, the Studio URL returns **HTTP 200 within 5 s** of launching Studio after fixture DB readiness, loads the schema, executes an authenticated fixture read, and attempts **0 external CDN or telemetry requests**. Any failed lane selects `.withPgWeb()` as the PG default and requires its authenticated offline read to pass. Failed non-PG lanes leave Studio disabled for that engine until qualified. |
| Effect `4.x` PostgreSQL `/effect` parity | Run `deno test --allow-all --unstable-kv .llm/runs/rfc-0019-w0/effect-parity_test.ts` using identical PG 18 schema/data for native and Effect QB. Fixture `.llm/runs/rfc-0019-w0/fixtures/effect/three-principal.sql` provisions migration owner, tenant runtime, and replication reader. Use an OTel recording exporter and a pool of one per driver. | All five rows pass on both paths: QB returns identical typed rows for two tenants, the thrown/interrupt rollback fixture commits zero rows, three-principal `SET LOCAL ROLE` and local tenant config admit only the correct principal and tenant, the exporter receives sanitized DB spans with zero SQL/value/URI sentinels, and 100 alternating-tenant pool-of-one cancellation/interruption cycles leave zero stale settings, usable escaped handles, or leaked slots. Each next borrower finishes inside the fixture's 2 s deadline. Record wrapper overhead. A failing mixed bridge or absent stable Effect release keeps `/effect` preview and mixed sessions refused. |
| MSSQL RQBv2 GA capability | Run `deno run --allow-all .llm/runs/rfc-0019-w0/probe-mssql-rqb.ts --orm 1.0.0` against SQL Server 2022 using `.llm/runs/rfc-0019-w0/fixtures/mssql-rqb/relations.sql`. Resolve exactly version `1.0.0`, use `drizzle-orm/node-mssql`, and compare relational `findMany` and `findFirst` (nested relation, filtering, paging) with equivalent QB/joins. If GA is unavailable, record the resolver outcome and any separately labeled RC result. | Enable only if GA resolves and every relational query returns the expected rows and pagination parity with the QB reference. Any missing export or behavior mismatch keeps the capability off and produces a typed refusal. W7 repeats the exact GA probe before advertising RQBv2. |
| Re-baseline upstream and runtime research | Run `deno run --allow-all .llm/runs/rfc-0019-w0/verify-upstreams.ts`. Confirm NetScript HEAD and pinned main, inspect the named companion paths at the supplied commit, regenerate Aspire 17 SDK bindings, and run the Drizzle/Kit entrypoint, WAL/CDC, and stream capability fixtures under `.llm/runs/rfc-0019-w0/fixtures/upstreams/`. Capture the guarded `0.0.x` W10 comparison workload from the pinned baseline. | All relied-upon observations have a verified source blob or a reproducible rerun with raw output. Source receipts cover all four named Lane 8 artifacts or their regenerated equivalents, the Aspire `.withArgs` and `.withPgWeb` signatures, ORM/Kit pins, Drizzle Pulse WAL and HTTP behaviors, and the five guarded comparison runs. Record unproven features as gated. |

Before W1 starts, archive `.llm/runs/rfc-0019-w0/research.md` and an immutable
`.llm/runs/rfc-0019-w0/verification-receipt.json` in a reviewed commit. The receipt records
NetScript `origin/main` and the evaluated tree, the supplied companion commit
`47538f705e862a155c77f638816332f05ae78c3a` and the verified source revision or rerun,
dependency and container digests, each command, fixture revision, raw result, threshold,
and selected fallback. Store raw output and source excerpts beside the receipt or link to
content-addressed artifacts with SHA-256 hashes. Later reruns add a new receipt referencing the
original. Record the independent `PLAN-EVAL` result against the resulting plan and receipt.

### Selected Doctrine Gate Matrix & `jsr-audit` Readiness Rubric

The selections below follow `.llm/harness/gates/archetype-gate-matrix.md`. Apply the
`required` gates to each touched root when its wave lands. Record a gate ID, command or manual
evidence, and outcome per root. Record `PENDING_SCRIPT` with manual evidence when an applicable
check lacks automation, or `DEBT_ACCEPTED` with its matching debt entry where the matrix permits.

| Gate selection | Archetype 2 — Integration | Archetype 5 — Plugin | Archetype 6 — CLI/Tooling | Evidence |
| --- | --- | --- | --- | --- |
| F-1, F-3, F-5–F-12, F-15–F-19 | Required | Required | Required | `deno task arch:check`, scoped check/lint/test, reviewed public export map, permissions, doc/publish results, and scoped source-gate evidence. |
| F-2, F-4 | Required | N/A | Required | Helper and inheritance review plus matching doctrine scanner evidence. |
| F-13 | N/A | Required for stateful saga/runtime subtypes | N/A | Crash, replay, lease, and outbox invariants in W4/W5/W7. |
| F-14 | Required | Required | N/A | Scoped console-log lint. |
| F-CLI-1–F-CLI-31 | N/A | N/A | Required as specified by the Archetype 6 checklist | Review each ID against `.llm/harness/archetypes/ARCHETYPE-6-cli-tooling.md`, supported by CLI contract tests, generated fixture checks, and `scaffold.runtime`. |
| Static, Aspire/runtime, and consumer import | Static/import required. Runtime selected for database adapters | All required | Static/import required. Runtime selected for scaffold/DB/MCP entrypoints | Deno and Node checks, generated AppHost fixtures, and cold exact-version consumer import. The browser DTO/contracts overlay applies regardless of archetype. |
| Release class | Required when changing DB wiring or cutting a release | Required when changing scaffold/published shape or cutting a release | Required when changing scaffold/published shape or cutting a release | Run `deno task e2e:cli run scaffold.runtime --cleanup --format pretty` in evaluator/merge-readiness. The release cut also runs the published `e2e-cli-prod` workflow against the exact candidate version. Record raw exits and case names under `.llm/harness/gates/release-gates.md`. |

Apply `.agents/skills/jsr-audit/SKILL.md` at Plan-Gate and at each published-surface
wave (W1–W8 and any W9/W10 change to published files). W0 evidence and docs-only changes
are N/A for package publishability because they add no published entrypoint.

| Planned surface or risk | Required readiness evidence |
| --- | --- |
| Package metadata, entrypoints, and shipped files | Each `deno.json` has a scoped name, exact wave version, license, description ≤250 characters, and explicit ESM exports. Exported files exist and are intentionally included, including generated TS migrations. No test fixtures, secrets, private paths, accidental sidecars, or runtime file-relative assets ship. |
| API documentation | Run `deno task doc:lint --root packages/database` and the same command on each touched package/plugin root. The wrapper runs `deno doc --lint` across every mapped entrypoint. Require zero diagnostics, entrypoint `@module` docs and examples, and documented exported symbols. |
| Slow types in Drizzle tables/relations, Zod, and plugins | Each published project sets `isolatedDeclarations: true`. Require zero declaration errors, zero slow-type diagnostics, and no slow-type exemption for the new surface. Plugin exports use named structural types and explicitly annotated factories or generated descriptors. An inferred-table negative control must fail, and `netscript plugin db emit --verify` must produce zero diff. |
| Graph and browser safety | Validate transitive closures with `deno info --json` on runtime and contract entrypoints and the W0 production browser build on DTOs. Require zero `drizzle-kit` outside control plane, zero Effect outside optional `/effect`, zero runtime adapters in domain, and zero browser imports of server modules, Node, SQL, or policy. |
| Static publication and cold consumer | In a clean candidate checkout, run `deno publish --dry-run` or the catalog-aware wrapper `deno task publish:dry-run --member packages/database` for each member path. Require zero metadata, dependency, export, file-list, and slow-type findings. Use a fresh external workspace to check and import the exact preview JSR exports on Deno and Node 22/24 as declared, exercise migration assets through the remote graph, and record OIDC provenance. The release workflow verifies published CLI and official plugin scaffolding through `e2e-cli-prod`. |

### Formal Risk Register

| ID | Risk | Likelihood / Impact | Affected Waves | Mitigation & Triggered Fallback |
| --- | --- | --- | --- | --- |
| R1 | Missing or stale Lane 8 artifacts, upstream API or release drift | High / High | W0, W2, W3, W7, W10 | Reproduce or recover evidence and archive the exact fingerprinted inputs. Missing receipts block W1. Incompatible or unavailable GA holds stable cut on the preview path. |
| R2 | Browser payload exceeds budget or imports server code | Medium / High | W0, W2, W5, W6 | On any bundle/import violation, generate pure-Zod DTOs under the same alias with `dto-emit`; recheck hydration and emitted closure. |
| R3 | Studio needs external assets or cannot serve an engine | Medium / Medium | W0, W6, W7 | Run offline fixtures and keep `.withPgWeb()` as the PG default if the matrix fails. Disable Studio for any failing non-PG lane until it passes. |
| R4 | RLS/session leak, failed rollback, or Effect bridge incompatibility | Medium / Critical | W3, W5, W6, W9 | Use principal-scoped credentials, pool-of-one negative controls and connection discard. A standalone leak fails the wave; any mixed-bridge failure preserves preview and typed refusal. |
| R5 | CDC early acknowledgement, replay duplicates, cache staleness, or refresh contention | Medium / Critical | W4, W5, W9, W10 | Exercise crash/replay and parallel readers. Hold WAL acknowledgement until durable delivery; fence stale caches and use authorized live reads while dirty. Any data loss or isolation failure blocks promotion. |
| R6 | Cross-dialect SDK gaps or nonportable auth, views, claims, or seeding | High / High | W5–W7 | Build on PG 18, then run engine-specific conformance through the same public contracts. Keep MSSQL on tested QB/joins if RQBv2 fails, and require all core suites including MSSQL auth before W7 exits. |
| R7 | Migration interruption, adoption drift, or unsafe defaults | Medium / High | W2, W6, W9 | Verify stale-plan and tamper refusal, catalog move, per-space journals, explicit production seeding, and redacted credentials. On unknown commit outcome, inspect the journal before retrying and halt on unexplained drift. |
| R8 | JSR declaration leaks, packaging errors, or canary graph mismatch | Medium / High | W1–W10 | Explicit types, importable TS migration assets, export lint, and cold exact-version imports. Re-emit descriptors or fix graph before advancing. Any failed published canary keeps the preview channel. |
| R9 | Guarded runtime throughput, p99, or memory regression | Medium / High | W3, W9, W10 | Compare to the frozen baseline using identical inputs. A failed threshold requires profiling the guarded path and rerunning the paired trials before promotion. |
| R10 | Turso offline DDL or multi-writer file contention | Medium / High | W7, W10 | Probe remote authority and deterministic leases. Refuse offline DDL, retain local reads, and direct multi-writer work to a remote target or one writer. |

---

## Future possibilities

- **`@netscript/database-drizzle-pglite` GA:** Zero-Docker embedded PostgreSQL for instant unit tests and browser/desktop sandboxes once upstream resolves `execProtocolRawStream`.
- **GPUIX / Desktop Local-First Sync:** Combining `@netscript/database-drizzle-turso` (`Mode: 'Sync'`) with per-user OS data directory resolution and `@netscript/plugin-streams` for offline-first desktop/mobile NetScript apps.
- **Transaction-Bound Batching & Read-Replica Routing:** Adopting transaction-scoped pipelining if Drizzle `1.0.0` GA adds it to `PostgresTransaction`, plus primary/replica routing hints.
- **AI-Assisted Zero-Downtime Evolution:** Pairing `db_plan`'s `missing_hints` with expand-and-contract migration templates inside `@netscript/mcp`.

---

## Review Provenance

| Pass | Reviewer / Model | Focus | Disposition |
| --- | --- | --- | --- |
| **Initial Draft v1** | Neon (`gemini-pro-orchestrator-neon` @ `xhigh`) | First-principles Drizzle v1 architecture, Spike Lane 8 empirical proof, Prisma decommissioning ledger, Aspire 17 primitives | Baseline draft (`678` lines) |
| **Pass 1A (Complementary)** | Fable 5.2 (`claude-fable-5-2` @ `xhigh`) | DX, ergonomics, E2E seams, contribution layers, CLI/MCP/docs cohesion (`12` `[MUST-FIX]`, `10` `[DX-OPPORTUNITY]`, `12` `[QUESTION]`) | **All resolved:** concrete `database/registry.ts` + L1/L2/L3 ladder, `@database/dto` + `crudSchemas`, unified CLI/Aspire/MCP verb catalog + `CommandPolicy.confirm`, `netscript plugin db emit` + importable `migrations.generated.ts`, dialect subpaths + Plugin×Engine matrix, `ns_triggers`, `netscript db adopt` + No-Compatibility Law, single CDC declaration, split hooks, single-object `pgExtension`, Turso config variant + `db sync`, testing kit, docs inventory (recounted in Draft v5) |
| **Pass 1B (Complementary)** | Astra 6.2 (`gpt-6.2-astra` @ `xhigh`) | Architectural rigor, Doctrine/RFC 0006 soundness, `isolatedDeclarations`, RLS/CDC/OTel/Aspire/MCP security & failure modes (`8` `[BLOCKER]`, `8` `[HIGH]`, decommissioning audit, `2` `[MEDIUM]`) | **All resolved:** sound `isolatedDeclarations` boundary, fixed RC.6 `PostgresTransaction` (no `tx.batch()`) + opaque `DbTransactionHandle`, 3-principal RLS + `FORCE ROW LEVEL SECURITY` + `SystemDbCapability`, plan-bound `MigrationPort` + per-space journal, transactional `DbCdcPort` + composite replica identity + endpoint preflight, sanitized `otel({ tracer, captureText: false })` + `MeterPort.forceFlush()`, single-policy MCP closing `execute_command` bypass, Aspire `.withArgs([...])` + all 4 `AutoMigrate` policies + credential gate, Effect 4 physical tx contract, exact `tursodatabase*` & Kit SDK exports, full shipped-consumer ledger, re-sequenced W0–W9 |
| **Pass 2 (Final Holistic)** | Carbon (`gemini-4-carbon` @ `high`) | Holistic E2E completeness, cross-RFC/Doctrine consistency, exact compiler/runtime/SDK seam audit (`10` `[FINAL-FIX]`, `5` `[POLISH]`) | **All 10 `[FINAL-FIX]` & 5 `[POLISH]` resolved in Draft v3:** fixed `TX_BRAND` `unique symbol` syntax, corrected canonical Doctrine Archetype 2 + `discoverDoctrineRoots()` `Defer`/provenance lifecycle, moved `crudSchemas`/`cursorPage` to `@netscript/database-drizzle/dto`, aligned `@netscript/service` (`defineService`/`StartedService.stop()`/`DbExecutionContext`/RFC 0012 pipeline/`healthChecks.database`), aligned PG CDC w/ RFC 0009 `bindCdcStreamProxy` & fixed companion branch citations, eliminated Aspire `.withReference(db)` superuser leak + retained ADO.NET normalizers + Turso `--allow-ffi`, fixed `appsettings.json` vs `netscript.config.ts`, specified atomic plugin schema cutover in `db adopt`, added `sagas-core`/conditional `ns_auth`/`tags` JSON portability/missing templates, specified `dbLabel` precedence + `studio`/`plugin db emit` MCP tiers, one-line `createNetscriptBetterAuth({ space })`, `db.query.not_found` + `requireRow` HTTP map, offline `db check` default, & exit codes `0–4` |
| **Draft v4 (Owner Ratification)** | Maintainer (`@rickylabs`) + Neon | Ratified owner decisions on RFC 0019 draft | **All 5 ratified decision areas incorporated in Draft v4:** retained MSSQL first-class (`@netscript/database-drizzle-mssql`, `drizzle-orm/node-mssql`), expanded Extensions (`pgvector`/`PostGIS` + custom `SQLWrapper` helpers), elevated first-party Drizzle Realtime (`drizzle-pulse/embedded` + PG WAL `DbCdcPort` + `(event.pk, lsn)`) & dialect Views (`pgView`/`pgMaterializedView`/`mysqlView`/`sqliteView`/`mssqlView`) completing `@netscript/sdk` server caching, added pre-`0.1.0` preview-branch / `0.1.0-alpha.N` JSR versioning strategy (re-sequenced W0–W10), ratified Drizzle 1.0 GA + `AutoSeed` + W0 empirical checks |
| **Round 1 PLAN-EVAL** | Muse Spark (`ses_dbf8bff7affe5ByOBvRZs2HIW2`) | Plan-Gate review of Draft v4 | `FAIL_PLAN` with six blocking findings and five notes |
| **Draft v5** | Codex (`gpt-6.2-sol`) | Revision against the pinned NetScript baseline and Round 1 findings | PostgreSQL-first ordering, per-wave gates, corrected inventory and contracts, immutable W0 evidence requirements, open decisions, doctrine/JSR rubric, and risk register |
