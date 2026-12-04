---
rfc: 0019
title: NetScript-Native Database Architecture on Drizzle ORM v1 & Drizzle Kit v1
status: Draft
authors: ["@rickylabs", "Neon (Author & Synthesis)", "Fable 5.2 (Pass 1A Review)", "Astra 6.2 (Pass 1B Review)", "Carbon (Pass 2 Review)"]
created: 2026-12-04
tracking-issue: TBD
target-milestone: 0.1.0
supersedes: "RFC 0006 (supersedes Prisma 8 adapter & control-plane bet; amends specific non-goals explicitly below)"
---

# NetScript-Native Database Architecture on Drizzle ORM v1 & Drizzle Kit v1 (Draft v4)

## Summary

This RFC replaces NetScript's inherited Prisma database stack — and supersedes RFC 0006's Prisma 8 adapter bet — with a first-principles, **NetScript-native data platform built on Drizzle ORM v1 (`1.0.0-rc.6` → `1.0.0` GA) and Drizzle Kit v1**. Rather than bolting Drizzle into Prisma's old seams, this RFC redesigns how schemas, browser-safe DTO contracts, plan-bound migrations, extensions, views, first-party Drizzle Realtime + SDK server caching, plugin spaces, Aspire 17.0.0 infrastructure, sanitized wire OpenTelemetry, transactional PostgreSQL CDC / Durable Streams, Sagas, Workers, Triggers, Better Auth, CLI commands, scaffolding, docs, and single-policy governed MCP tooling interlock across NetScript.

Per maintainer ratification, it **preserves RFC 0006's No-Compatibility Law** (no dual Prisma runtime or backward-compatibility layer survives into `0.1.0`; implementation lands prior to `0.1.0` via a dedicated preview branch and/or pre-release JSR channel, while existing workspaces migrate via one-shot `netscript db adopt`), decommissions NetScript's hand-rolled Prisma patches and shims, brings **zero client codegen for application workspaces**, keeps **all four core SQL dialects first-class across `0.1.0` — PostgreSQL (primary), MySQL, MSSQL (`drizzle-orm/node-mssql`), and Turso/SQLite** (with **PGlite** gated behind upstream stream readiness), elevates **first-party Drizzle Realtime (`drizzle-pulse/embedded` + PG WAL `DbCdcPort`)** and **dialect views (`pgView`, `pgMaterializedView`, `mysqlView`, `sqliteView`, `mssqlView`)** as priority layers completing `@netscript/sdk` server caching, and supports built-in plus custom-authored **Drizzle extensions** (`pgvector`, `PostGIS`, typed SQL operator helpers). On bare-driver Spike Lane 8 benchmarks against PostgreSQL 18 on 1 vCPU, Drizzle v1 Native QB delivers **+40.0% higher ceiling throughput than Prisma 7 Compiled** (`1,459.7` vs `1,042.4` RPS), **+58.7% higher ceiling throughput than `node-pg`** (`919.8` RPS) and Prisma 7 Source (`919.9` RPS), **8.78× faster bulk writes** (`855.21` vs `97.35` tx/s), and **2.5×–2.9× lower peak RAM** than Prisma 7 Source (`645–656 MiB`) and Prisma 8 RC (`765.2 MiB`).

---

## Scope, RFC 0006 Delta, and Doctrine Amendments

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
3. **`.llm/harness/debt/arch-debt.md`:** Close open database **AP-3** (`DatabaseAdapter<TClient>`) and **AP-17** debt entries via narrow Doctrine ports and browser/server contract separation.

### Sibling RFC Alignment

- **Accepted RFCs in `rfcs/`:** Aligns directly with **RFC 0007** (GPUIX desktop local-first Turso data paths), **RFC 0009** (`rfcs/0009-authorizing-stream-proxy.md` — read-side revocable SSE subscriber proxy over shared-secret Durable Streams), **RFC 0011** (in-process service link & `ACTIVE_ASYNC_STORE_PROBES_SYMBOL` AsyncContext detachment), **RFC 0012** (oRPC procedure-pipeline authn/authz & `StartedService.stop()`), and **RFC 0013** (oRPC v2 `0.1.0` transport-neutral error mapping).
- **Companion Draft Branches:** Coordinates with companion draft RFC branches `docs/rfc-fresh3-web-runtime` (`rfcs/0017-fresh3-unified-web-runtime.md` — Fresh 3 SSE islands & browser-safe `@database/dto` Standard Schema forms, verified zero policy SQL in W0) and `docs/rfc-multi-runtime-architecture` (`rfcs/0018-multi-runtime-architecture.md` — Tier-1 Deno 2.9+ and Node.js 22/24+ ESM portability with `isolatedDeclarations: true`; Bun parity verified in W7 before claiming Tier-1).

---

## Motivation

### Why Prisma Hit Structural Walls in NetScript

Over NetScript `0.0.1`–`0.0.10`, Prisma forced a sprawling web of repository patches, scripts, and runtime workarounds:

1. **Codegen coupling (`DB-GENERATE-ASPIRE-COUPLING`):** Schema edits required `prisma generate`, post-processing scripts rewriting `.generated/client.ts` into server + browser facades, ~50 generated `db:*` workspace tasks, and resident Aspire service bounce machinery (`refresh-generated-client-consumers.ts`, `apphost-lifecycle-lock.ts`).
2. **Deno + `deno compile` friction:** `@prisma/instrumentation` requires CJS `require-in-the-middle`, forcing a 364-LOC hand-ported `prisma-tracing.ts`; `@prisma/client` carries ~74 MB of multi-dialect WASM artifacts complicating binary compilation.
3. **Fragile Zod bridge:** `prisma-zod-generator` broke under strict Deno ESM and `Prisma.Decimal`, forcing regex rewrites (`fix-zod-imports.ts`, `generate-zod.ts`).
4. **Weak multi-engine & local-first ergonomics:** MySQL required maintaining an entire bespoke adapter package (`@netscript/prisma-adapter-mysql`), while Turso's Rust rewrite (`@tursodatabase/database`, serverless, embedded-replica sync for local-first and edge apps) had no first-party Prisma story.
5. **No native CDC, pipelining, or Effect 4 support:** Sagas dropped down to fixed-SQL raw client seams (`postgres-command-client.ts`); live UI projections required polling.
6. **Prisma 8 RC regression:** Benchmark verification showed Prisma 8 RC Compiled PostgreSQL collapsing to `363.0` RPS at `765.2 MiB` peak RAM — invalidating RFC 0006's Prisma 8 upgrade path.

### Empirical Validation: Spike Lane 8 (`drizzle-orm@1.0.0-rc.6` & `drizzle-kit@1.0.0-rc.6`)

The figures below come from bare-driver Spike Lane 8 runs against PostgreSQL 18 and MySQL 8.4 (stored in the benchmarking workspace at `extended/spikes/drizzle1/REPORT.md` & `results/spikes/drizzle1/{summary,features,dx}.json`; immutable receipts will be archived with the W0 verification commit). **Important qualification:** Spike Lane 8 measured bare Drizzle drivers without NetScript's hook pipeline or automatic RLS transaction wrap; Wave W9 gates the full guarded NetScript runtime path, including tail latency and durable CDC sink acknowledgement.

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

**Verified Feature Proofs & Caveats Designed Around in This RFC:**
- **Pure-TS Wire Driver:** `drizzle-orm/postgres` beats `node-pg` by **+58.7%** on Phase C (`1,459.7` vs `919.8` RPS) and **+62.7%** on S9 Paginated (`3,995.73` vs `2,455.41`) with zero native addon binaries.
- **Introspection Speed:** 25 tables across 4 schemas (enums, views, RLS, `citext`, GIN/partial indexes, CHECK, composite PKs, generated columns) introspects in **`137.8 ms`** via `drizzle-kit/cli` SDK (`277.6 ms` Node CLI, `393.5 ms` Deno CLI).
- **Verified Caveats (Every One Addressed Explicitly Below):** (1) raw exported `pgTable`/`defineRelations`/`createSelectSchema` breaks `isolatedDeclarations: true` (`94` errors) and even `typeof` re-exports pull Zone A into `.d.ts` emission; (2) pulled `relations.ts` lacks `.ts` extension (`TS2307`) and annotations (`TS9010`); (3) `--tablesFilter` inside shared `public` proposed `DROP TYPE` on a sibling enum; (4) `drizzle-kit` does not emit `CREATE EXTENSION`; (5) PG extended protocol rejects multi-statement SQL strings (and dollar-quoted `DO` blocks contain internal semicolons); (6) `PostgresTransaction` at RC.6 does **not** expose `tx.batch()`; (7) RC.6 `otel()` defaults `captureText: true` and uses `createRequire` unless tracer is injected; (8) `drizzle-pulse@0.5.0` HTTP is polling-only and calls `.parse()`; (9) `@tursodatabase/database-wasm@0.8.4` crashes in Deno/Node; (10) `drizzle-orm/postgres/pglite` fails on `@electric-sql/pglite@0.3.16` (`execProtocolRawStream is not a function`).

---

## Decommissioning Ledger: Prisma Patches, Shims & Shipped Consumers

Because this RFC upholds RFC 0006's No-Compatibility Law, every Prisma patch, shim, and shipped consumer on `origin/main` has an explicit replacement and deletion owner by Wave W9:

| # | Verified Path on `origin/main` | Current Role / Hack | Replacement | Wave / Action |
| --- | --- | --- | --- | --- |
| 1 | `packages/database/scripts/patch-prisma-client.ts` | Generates `client.server.ts`, browser facade, and `Decimal` type patch | TypeScript spaces + browser-safe `@database/dto` | **W9 DELETE** |
| 2 | `packages/database/scripts/{fix-zod-imports,generate-zod}.ts` | Regex-patches `prisma-zod-generator` (`#377`, `#367`) & `isDecimalLike` | `drizzle-orm/zod` + explicit `@database/dto` validators | **W9 DELETE** |
| 3 | `packages/database/scripts/plugin-migrations.ts` | Appends `*.migration.sql` sidecars with SHA-256 tamper markers | Per-space Drizzle migrations preserving SHA-256 tamper digest check | **W9 DELETE** |
| 4 | `packages/database/prisma-tracing.ts` (364 LOC) & `packages/database/mod.ts` | Forked `@prisma/instrumentation@7.3.0` `ActiveTracingHelper` avoiding CJS `require-in-the-middle` | Sanitized `drizzle-orm/postgres/client/telemetry` + injected OTel tracer | **W9 DELETE / REPLACE** |
| 5 | `packages/database/extensions/sql-json.extension.ts` | Runtime JSON parse/serialize workaround (`jsonUtils`, `registerJsonFields`) | Native Drizzle `jsonb`/`json`/`text({ mode: 'json' })` + Zod DTO validation | **W9 DELETE** |
| 6 | `packages/prisma-adapter-mysql/` (entire package), `packages/database/adapters/{postgres,mssql,mysql}.adapter.ts` | Bespoke Prisma MySQL/Postgres/MSSQL adapter glue (**retain** dependency-free ADO.NET normalizers at `@netscript/database/connection-strings/{postgres,mysql,mssql}` and adapt `mssql.provider.ts` for Drizzle MSSQL) | `@netscript/database-drizzle-{postgres,mysql,mssql}` + retained ADO.NET connection-string parsers | **W9 DELETE PRISMA SHIMS / KEEP ADO.NET & MSSQL PROVIDER** |
| 7 | `packages/cli/src/kernel/adapters/plugin/{prisma-declaration-scanner,prisma-schema-writer,db-integration}.ts` | `.prisma` fragment scanning, stitching, copy-sync (preserve generic provisioning) | Declarative `DatabaseSpaceContribution` discovery + generic provisioning | **W6/W9 REPLACE** |
| 8 | `packages/cli/src/kernel/adapters/database/operations/{refresh-generated-client-consumers,apphost-lifecycle-lock,aspire-command-executor,workspace-task-runner}.ts` | Lock/bounce orchestration for `db:generate` against live Aspire (preserve standalone CI runner) | Zero app codegen + Aspire `waitForCompletion(dbMigrate)` + explicit `--mode aspire\|direct` | **W6/W9 SIMPLIFY** |
| 9 | `packages/cli/src/kernel/adapters/deploy/compile/compile-bundler.ts` | General tree-shaking & CJS repair (line 29 comment references 74 MB `@prisma/client` WASM) | **KEEP `bundleTarget`**, update comment, measure Drizzle binary size in W3 | **W3/W9 KEEP & VERIFY** |
| 10 | `packages/auth-better-auth/src/better-auth.ts` & `packages/auth-better-auth/mod.ts` | Hardcoded `prismaAdapter`, `AUTH_PRISMA_MODEL_NAMES`, public Prisma type re-exports | `createNetscriptBetterAuth` using `drizzleAdapter` + `betterAuthProvider(dialect)` | **W5 REPLACE** |
| 11 | `packages/database/src/commands/ports/postgres-command-client.ts`, `packages/database/scripts/migrate.ts`, `@netscript/plugin-sagas-core/stores` (`PrismaSagaStore`, `DurableSagaStoreBackend = 'kv' \| 'prisma'`) | Fixed-SQL command seam, Prisma CLI migrate wrapper, & `'prisma'` saga store backend (preserve `@netscript/database/commands` ports re-exported by `@netscript/service/commands{,-relay}`) | Typed `ns_sagas` Drizzle space (`NETSCRIPT_SAGA_STORE=database`, failing closed on `'prisma'` w/ `nextAction`) + `MigrationPort` | **W5/W9 REPLACE** |
| 12 | `packages/database/ports/database-client.ts` (`DatabaseAdapter<TClient>`) & `transaction-client.ts` | RFC 0006 AP-3 kitchen-sink port (lifecycle/health/raw/`getClient`) + separate tx callback port | Seven narrow Doctrine ports + opaque `DbTransactionHandle` | **W1/W9 REPLACE** |
| 13 | `packages/cli/.../register/generate-register-tools.ts` (`prisma-studio`) & `generate-apphost-{deno,package}-json.ts` (`npm:pg`) | Hardcoded `resolvePrismaStudioWorkdir` + extra `npm:pg` in both AppHost manifests | Generic opt-in `drizzle-studio` + pure-TS Drizzle credential probe | **W6 REPLACE** |
| 14 | **Additional Shipped Consumers:** `generate-engine-mod.ts`, `generate-db-deno-json.ts` (~50 `db:*` tasks), `prisma-entity-repository.ts.template`, showcase `{commerce.prisma,seed-commerce.ts}.template`, `scaffold-records.database.ts.template`, `packages/plugin/src/adapter/contract.ts` (`prismaContract`), `packages/plugin/src/config/domain/plugin-contributions.ts` (`DbSchemaContribution`/`MigrationContribution`), `plugins/sagas/services/src/main.ts` (`loadPrisma`), `plugins/triggers/database/triggers.prisma`, `packages/service/src/builder/service-resources.ts` (`$disconnect`), `packages/service/{src/primitives/health,src/presets/define-service,src/diagnostics/database-connectivity}.ts` (`$queryRaw` / `MSSQLDB_URI` Prisma shim), `packages/plugin/src/service/presentation/create-plugin-service.ts` (`healthClient`), `packages/telemetry/src/orpc/error-plugin.ts`, `packages/config/src/domain/schemas/{database-schema,netscript-config-schema}.ts` (`zodGenerator` removed; retain `'mssql'` dialect), `packages/mcp/src/domain/docs/guidance-concepts.ts` | Deep Prisma assumptions across scaffold, plugins, service `/health` & teardown, config schemas, MCP docs retrieval, and HTTP error mapping | Drizzle templates, `DatabaseSpaceContribution`, `ns_triggers`, `DbHealthPort.checkHealth()`, `close()`/`Symbol.asyncDispose`, `DbError` HTTP mapper, Drizzle MCP guidance concepts (**keep MSSQL config support**) | **W5/W6/W8/W9 REPLACE** |

---

## Leveraging Aspire 17.0.0 Native Database Primitives

NetScript `0.0.10` shipped **Aspire `17.0.0`** (`Aspire.Hosting.PostgreSQL@17.0.0`, `Aspire.Hosting.MySql@17.0.0`, `Aspire.Hosting.SqlServer@17.0.0`, `Aspire.Hosting.JavaScript@17.0.0` with `builder.addDenoApp` and TypeScript `apphost.mts`). Rather than rebuilding container management, REPLs, secret handling, or OTLP pipelines in `@netscript/cli`, NetScript consumes six verified Aspire 17 primitives directly:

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
    DB -->|"withReference + waitFor"| STUDIO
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

### Six Verified Aspire 17 Primitives & Exact Generated Topologies

1. **Container Lifecycle, Native REPL & Logical Replication Args (`addPostgres` / `addMySql` / `addSqlServer`):**
   - Continue generating `builder.addPostgres(name, { port, password })`, `builder.addMySql(...)`, and `builder.addSqlServer(...)` (`Aspire.Hosting.SqlServer@17.0.0`, first-class in `0.1.0`) with `.withLifetime(isolatedStart ? ContainerLifetime.Session : ContainerLifetime.Persistent)`, `.withRepl()`, and `.addDatabase(dbName)`.
   - **Isolated-Start Data Isolation:** When `isolatedStart` is true, **omit** the workspace-relative `.withDataBindMount(...)` (or mount a unique session-scoped scratch path) so parallel isolated runs never fight over one bind-mounted data directory.
   - **Verified `.withArgs(string[])` Signature:** In Aspire 17's recorded TS SDK (`aspire.mts:82177`), `PostgresServerResource.withArgs` takes **one `string[]`** (never variadic arguments). When any CDC projection targets a managed PostgreSQL container, `generate-register-infrastructure.ts` emits:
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
   - Replace the hardcoded `prisma-studio` special case in `generate-register-tools.ts` with a generic `.withExplicitStart()` `drizzle-studio` tool resource, plus optional opt-in `.withPgWeb(options?)` on Postgres targets (already verified in Aspire 17's recorded TS SDK at `aspire.mts:82741`).
4. **Three-Principal Credential Hygiene, ADO.NET Normalization & Preserved Redaction Gates:**
   - **Never leak superuser credentials via `.withReference(db)`:** In `Aspire.Hosting.PostgreSQL@17.0.0`, `main.addDatabase('app')` binds to the server's superuser `postgres` + `main-migration-password`. Therefore **only** `db-migrate-<target>` (and privileged `<target>-cli` ops) calls `.withReference(db)` and receives `R_PWD` (`netscript_tenant_runtime`) + optional `C_PWD` (`netscript_replication_reader`) secret parameters to provision/rotate those `NOBYPASSRLS` roles idempotently before applying DDL. `API` and `BG` do **not** call `.withReference(db)`; instead, they declare `.waitFor(db)` (and `.waitForCompletion(dbMigrate)` under `on-start`) and receive a role-scoped `withEnvironment('ConnectionStrings__<target>', ...)` interpolated from `pgServer.getEndpoint('tcp')`, database name, `netscript_tenant_runtime`, and secret `R_PWD` (and `streams` receives `netscript_replication_reader` + secret `C_PWD`), preserving Aspire Dashboard secret masking while guaranteeing superuser credentials never enter service process environments.
   - **Retain ADO.NET connection-string normalization:** Aspire 17 emits semicolon-delimited ADO.NET strings (`Host=...;Port=...;Username=...;Password=...;Database=...`). Retain and extend `@netscript/database/connection-strings/{postgres,mysql}` (`normalizePostgresConnectionString`) in W1 to back `fromAspire('<target>')`.
   - Both `generate-apphost-deno-json.ts` and `generate-apphost-package-json.ts` drop `npm:pg`; the `${name}_auth` readiness check migrates to a bounded `SELECT 1` probe over `drizzle-orm/postgres/client` preserving credential-failure code classification and wrong-password rejection.
   - Update `assertConsumerConnectionStringsRedacted` (`credential-secret-surfaces.ts`) and `verify-credential-rejection.ts` to explicitly start `drizzle-studio` (or configured studio resource), run an authenticated live read, and assert zero credential leakage across `DATABASE_URL`, `<TARGET>_URI`, `ConnectionStrings__*`, logs, command errors, and dashboard output.
5. **Native Aspire 17 OTLP Collector & Opt-Out Parity:**
   - Aspire 17 injects `OTEL_EXPORTER_OTLP_ENDPOINT` into every `addDenoApp` service; sanitized Drizzle telemetry flows directly to Aspire Dashboard and `aspire otel traces|metrics`, while respecting background/service OTLP opt-out flags (`generate-register-background.ts:193`) and calling `MeterPort.forceFlush()` on graceful shutdown.
6. **Zero-Docker Engine Modes & Deno FFI Permission Mapping (`Turso`, `Sqlite`, `External`):**
   - `Mode: 'External'` uses `builder.addConnectionString(name)` plus secret auth-token parameters when needed.
   - `Engine: 'Turso'` (`Mode: 'Local' | 'Sync' | 'External'`) and `Engine: 'Sqlite'` register resolved parameters (`builder.addParameter(...)`) with zero Docker requirement.
   - Update `database-permissions.ts` in W5 so `Engine === 'Turso'` (`Mode: 'Local' | 'Sync'`) grants `--allow-ffi` + filesystem permissions (plus `--allow-net` for `Sync`/`External`) for `@tursodatabase/database`/`-sync` native Node-API addons, whereas Deno 2.9 built-in `node:sqlite` (`Engine === 'Sqlite'`) grants filesystem permissions only (no `--allow-ffi`).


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
   - **Completing `@netscript/sdk` Server Caching:** Materialized views serve heavy read projections while Drizzle Realtime `(event.pk, lsn)` / CDC events trigger targeted `@netscript/kv/singleflight` & Redis generation invalidation (and debounced concurrent view refreshes), turning coarse TTL caching into commit-driven consistency across `@netscript/sdk`, `@orpc/tanstack-query` (RFC 0015), and Fresh 3 (RFC 0017).

First-party plugins (`ns_auth`, `ns_sagas`, `ns_workers`, `ns_triggers`, and `streams`) ship typed Drizzle spaces with zero `$queryRawUnsafe` hacks and zero `.prisma` / `*.migration.sql` sidecar stitching across **PostgreSQL, MySQL, MSSQL, Turso, and SQLite**.

### 5. First-Party Auth (`createNetscriptBetterAuth({ space })`)

`@netscript/auth-better-auth` migrates `createNetscriptBetterAuth` (`packages/auth-better-auth/src/better-auth.ts`) from `prismaAdapter` + `AUTH_PRISMA_MODEL_NAMES` to Better Auth's native `drizzleAdapter`, auto-wiring dialect (`betterAuthProvider(dialect)` maps `'postgres' → 'pg'`, `'mysql' → 'mysql'`, `'sqlite' | 'turso' → 'sqlite'`) and canonical `ns_auth.auth_*` tables:

```ts
import { createNetscriptBetterAuth } from '@netscript/auth-better-auth';

// Auto-wires Better Auth's drizzleAdapter, dialect ('pg' | 'mysql' | 'sqlite'),
// and canonical ns_auth.auth_* (+ optional extensionSpaces) schema mappings:
export const auth = createNetscriptBetterAuth({
  space: db.spaces.ns_auth,
  secret: Deno.env.get('BETTER_AUTH_SECRET')!,
});
```

`betterAuthProvider(dialect)` (`'postgres' → 'pg'`, `'mysql' → 'mysql'`, `'sqlite' | 'turso' → 'sqlite'`, `'mssql' → 'mssql'`) and `toBetterAuthDrizzleConfig(space)` remain exported for L3 callers invoking raw `betterAuth(...)` directly. Table-backed Better Auth plugins (`organization`, `twoFactor`, `admin`, `apiKey`) declare an app-owned extension space with `dependsOn: ['ns_auth']`, which explicitly permits foreign keys targeting `ns_auth.auth_users(id)`.

### 6. Multi-Engine Config, First-Start Seeding Convention & Local-First Turso Sync

Schemas are **per-dialect** (switching engines means targeting that engine's Drizzle core, not flipping a flag). `dotnet/AppHost/appsettings.json` (`@netscript/aspire/config`) models PostgreSQL, MySQL, MSSQL (`Engine: 'SqlServer'`), Turso, and SQLite as discriminated variants, while camelCase `netscript.config.ts` (`@netscript/config`) removes Prisma-era `zodGenerator` while retaining `'mssql'` alongside `'postgres' | 'mysql' | 'turso' | 'sqlite'`. Per maintainer ratification, **`netscript db seed` runs explicitly in production and CI**, while dev workloads support optional `AutoSeed: 'on-empty' | 'manual'` (default `'on-empty'` for newly initialized Aspire dev databases, guarded by an idempotent seed ledger):

```jsonc
// dotnet/AppHost/appsettings.json (validated by @netscript/aspire/config DatabaseEntry)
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
netscript db pull --space legacy         # 138 ms introspection + Deno ESM normalizer (staged diff)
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

| Package | Canonical Doctrine Archetype | Verified Runtime Targets | Pinned Upstream Entrypoints | `isolatedDeclarations` |
| --- | --- | --- | --- | --- |
| `@netscript/database` (`/contracts` browser subpath, `/commands`, `/connection-strings/{postgres,mysql,mssql}`) | **Archetype 2 (Integration)** | Deno 2.9+, Node 22/24+, Browser (`/contracts`) | Zero ORM/driver deps; Web APIs / Standard Schema v1 only | Strict `true` |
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
   - **Per-dialect database subpaths (`@netscript/plugin-auth/database/{postgres,mysql,sqlite}`):**
     - Runtime bindings close over inferred Drizzle tables as **module-private locals** behind explicitly annotated functions (e.g., `createAuthDrizzleBinding(handle: DbSpaceHandle): BetterAuthDrizzleInput`), OR
     - Plugin authors run **`netscript plugin db emit`**, which compiles Zone A into two checked-in, zero-`TS9010` files: `space.generated.ts` (annotated `DbSpaceDescriptor` + row/DTO types) and **`migrations.generated.ts`** (importable journal + SQL strings + SHA-256 digests so JSR packages and `deno compile` binaries never read relative `./migrations` directories off disk!).
     - CI verifies every plugin package with `netscript plugin db emit --verify`, `deno publish --dry-run`, a cold external consumer test exercising exact inference, and a negative fixture ensuring leaked inferred exports fail compilation.
3. **Post-Pull Normalizer (`netscript db pull`):** Wraps `drizzle-kit/cli`'s programmatic `pull` (`137.8 ms`), rewrites extensionless relative imports (`'./schema'` → `'./schema.ts'`) to fix `TS2307`, emits optional `dto.ts` + `space.ts` scaffolding, and stages the full diff for review before writing into workspace spaces.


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
     3. `replication_reader` — `REPLICATION` + publication `SELECT` privileges only (used exclusively by CDC consumers).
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
   - `when` keeps SQL-optional plugins (such as `@netscript/plugin-auth`, which defaults to `kv-oauth` / `workos`) from provisioning unused SQL schemas when Better Auth is disabled. `InstallSpec.prismaContract` in `packages/plugin/src/adapter/contract.ts` is replaced by `databaseSpaceId`, and legacy `databaseSchemas`, `migrations`, `DbSchemaContribution`, `MigrationContribution`, `PluginDbSchemaContribution`, and `PluginMigrationContribution` are deleted in W4/W8.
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
   - **Metrics (`MeterPort`):** `db.client.operation.duration`, `db.client.connection.count`, `db.client.connection.use_time`, `db.client.connection.pending_requests`, `netscript.db.batch.size`, `netscript.db.cdc.lag_ms`. Metric labels are strictly bounded to registered `(db.system.name, netscript.db.target, netscript.db.space, db.operation.name, error.type)` — never `tenant_id`, `actor_id`, or raw SQL. Shutdown hooks invoke `MeterPort.forceFlush()` (`packages/telemetry/src/ports/meter-port.ts:69`).
3. **Upgrading `@netscript/mcp` Bottleneck Analysis & Docs Guidance:**
   - The existing flow at `packages/mcp/src/application/flows/analyze-db-bottlenecks-flow.ts` and `packages/mcp/src/application/telemetry-aggregation.ts` already aggregates generic OTel `db.*` and KV spans via `db.operation.name` and `db.statement`.
   - NetScript updates `dbLabel` (`telemetry-aggregation.ts:372`) with exact precedence — **`netscript.kv.operation` → `${space ? `[${space}] ` : ''}${db.query.summary}` → `${db.operation.name} ${db.collection.name}` → sanitized legacy `db.statement` → `span.name`** — ensuring Drizzle `SELECT` spans do not collapse into one generic `'SELECT'` bucket, adds a metrics ingestion path for connection-pool wait & CDC WAL lag, emits Drizzle-native remediation advice (N+1 burst → `db.batch()` / RQB v2 `with:`; slow RQB v2 fan-out → QB with explicit columns; lock wait / pool exhaustion), and replaces hardcoded Prisma/Turso doc-retrieval rules in `packages/mcp/src/domain/docs/guidance-concepts.ts`.

### 7. First-Party Drizzle Realtime (`drizzle-pulse/embedded` + PG WAL), Dialect Views & `@netscript/sdk` Server Caching

1. **Unified Query-Reactive Realtime Model (`@netscript/database-drizzle-postgres/realtime` & `DbCdcPort`):**
   - Drizzle Realtime (`drizzle-pulse/embedded` over PostgreSQL `wal_level = logical` combined with transactional `DbCdcPort`) is promoted to a **first-class priority layer** across database, caching, streams, triggers, workers, and frontend SSR/UI hydration:
     - **Embedded Live Collections & Server Event Streams (`drizzle-pulse/embedded`):** Executes directly inside the service process via PG logical WAL (`0.70 ms` p50 verified in Spike Lane 8) without external Kafka/Debezium infrastructure. Registered Drizzle queries yield strictly column-pruned row events (`insert` `{ op, row, pk }`, `update` `{ op, row, oldRow, pk }`, `delete` `{ op, oldRow, pk }` — columns omitted from the query never leave the WAL interpreter), delivered in commit order with shared transaction `lsn`. Side-effect handlers use **`(event.pk, lsn)`** as their deterministic idempotency key across reconnect redeliveries.
     - **Distributed Push Fan-Out (`DbCdcPort` → `@netscript/plugin-streams` + RFC 0009 Proxy):** Advances PostgreSQL WAL acknowledgement strictly **after** every target `@netscript/plugin-streams` producer returns a durable `delivered` receipt (`producer-contract-v1.ts:91`) — explicitly handling `rejected`, `cancelled`, and `delivery-unknown`, mapping `(sourceGenerationId, commitLsn, changeOrdinal)` to Durable Streams deduplication, and enforcing `REPEATABLE READ` snapshot backfill before switching to live WAL resume.
     - **Verified Caveats Encapsulated at the Adapter Boundary:** At `drizzle-pulse@0.5.0`, upstream's built-in HTTP server is polling-only (`/subscribe`, `/pull`, `/loadMore`) and `PulseRegistry` calls `.parse()`. NetScript resolves both cleanly inside the adapter: push browser/mobile delivery routes exclusively over `@netscript/plugin-streams` (`ReadableStream` + opt-in HTTP/1.1 `tcpConnSse` + RFC 0009 proxy — never exposing upstream HTTP polling), and `PulseRegistry` schemas wrap `StandardSchemaV1` validation cleanly.
   - **Cross-Layer Consumer Integration:**
     - `@netscript/plugin-triggers` & `@netscript/plugin-workers`: first-class reactive DB triggers & job dispatch keyed idempotently on `(event.pk, lsn)`.
     - RFC 0015 (`@orpc/tanstack-query`) & RFC 0017 (Fresh 3): push query-invalidation tokens and live stream deltas over RFC 0009 channels.
2. **Typed Views (`pgView`, `pgMaterializedView`, `mysqlView`, `sqliteView`, `mssqlView`) Completing `@netscript/sdk` Server Caching:**
   - Spaces register first-class Drizzle views via inline query builders, standalone `QueryBuilder`, raw `sql` expressions with explicit column schemas, or `.existing()` for externally managed views; `@database/dto` can derive Standard Schema DTOs directly from views.
   - Regular PostgreSQL views set `security_invoker = true` (PG 15+) so 3-principal RLS enforces caller tenant isolation even through views.
   - Materialized views (`pgMaterializedView` with unique index enabling `REFRESH MATERIALIZED VIEW CONCURRENTLY`) interlock with **`@netscript/sdk` server caching** and **`@netscript/kv/singleflight`**: query-reactive Realtime / WAL events trigger targeted cache-key eviction (`singleflight.forget` / Redis generation bump) and coalesced debounced concurrent view refreshes rather than stale fixed-window TTLs.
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
| `introspect` | **`pull`** | `138 ms` SDK introspection + normalizer → staged diff under confined root | `confirm` |
| `validate` | **`check`** | Instant offline snapshot/DAG/digest gate (`--live` for DB drift) | `allow` |
| `status` / `seed` / `studio` / `resolve` | `status` / `seed` / `studio` / `resolve` | Inspect status / idempotent seed / launch `drizzle-studio` / resolve unknown commit | `allow` (`status`); `confirm` (`seed`/`resolve`); `deny` (`studio` — interactive GUI/daemon) |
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
| First-Class Effect 4 Driver | Optional `/effect` (`@effect/sql-pg`) | Optional `/effect` | Optional `/effect` (QB wrapper) | Optional `/effect` (verify in W7) | Optional `/effect` | Future |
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

#### Fail-Closed Refusal Boundaries (Verified in Spike Lane 8)
1. **`@tursodatabase/database-wasm@0.8.4`:** Refused at adapter init on Deno/Node due to verified `@emnapi/wasi-threads` (`worker.on is not a function`) and Node `schemeFetch` crashes. NetScript uses `@tursodatabase/{database,sync,serverless}` exclusively.
2. **`drizzle-orm/postgres/pglite` on `@electric-sql/pglite@0.3.16`:** Refused until upstream resolves `execProtocolRawStream is not a function`.
3. **Unsupported Engine Capabilities:** Declaring `rls: { enabled: true }` on MySQL/MSSQL/Turso/SQLite or registering a PG Realtime/CDC projection on a non-PG target fails closed at validation/startup with `DbError('db.capability.unsupported')` and an actionable `nextAction` (e.g., `next: move space "orders" to a postgres target, or remove tenantIsolation()`).
4. **MSSQL `RQBv2` Before Upstream GA:** Calling `RQBv2` (`db.query.*`) against MSSQL fails closed if Drizzle `1.0.0` GA has not yet enabled `RQBv2` on `node-mssql`; Query Builder (`db.select()`/`join`), migrations, seeding, `mssqlView`, and all first-party plugins (`ns_auth`, `ns_sagas`, `ns_workers`, `ns_triggers`) remain fully supported from day 1.

### 10. Docs Corpus, Consumer Skills & `arch:check` Fitness Gates

1. **Honest Documentation Surface Sizing:** Pass 1A audited `docs/site/` and found **67 files referencing Prisma** and **29 files referencing `db:generate`** across tutorials, quickstart, reference (`cli-reference.md`, `database/`), explanation, `identity-access/`, `data-persistence/`, and glossary. Wave W9 updates all affected surfaces systematically, adds a dedicated **Upgrade from Prisma (`0.0.x` → `0.1.0`)** guide covering `netscript db adopt`, `@database/zod` → `@database/dto`, and `Decimal` → `numeric` string migration, and regenerates `.agents/skills/` + `deno task maint:dogfood-skills`.
2. **`deno task arch:check` Fitness Gates:**
   - Transitive closure ban: `drizzle-kit` prohibited outside `@netscript/database-drizzle/control-plane`; `effect` prohibited outside `*/effect`.
   - Domain/contract boundary: `**/domain/**` cannot import `drizzle-orm` **or** `unwrapDrizzle`; `**/contracts/**` may import `@database/dto` and `@netscript/database/contracts` only.
   - Plugin packaging: every JSR-published plugin passes `isolatedDeclarations: true`, `netscript plugin db emit --verify`, `deno publish --dry-run`, and a cold external consumer typecheck.
   - Space hygiene: unique `pgSchema` per space (except at most one adopted `public` space), FKs restricted to `dependsOn`, and zero dead Prisma shims after W9.

---

## Drawbacks

1. **Drizzle v1 Pre-GA Timing (`1.0.0-rc.6` → `1.0.0` GA):** Upstream RC APIs (`postgres/client/*`, `postgres/cdc`, `drizzle-kit/cli`) may shift slightly before GA. **Mitigation:** Pin exact tested versions in workspace catalogs, encapsulate all upstream imports inside `@netscript/database-drizzle*`, and gate NetScript `0.1.0` stable cut on Drizzle `1.0.0` GA.
2. **RQB v2 vs Query Builder Spread:** Bare-driver RQB v2 (`920.1` Phase C / `6.27k` S9 PK) trails Query Builder (`1,459.7` / `9.68k`–`11.72k`) by ~35%. **Mitigation:** Prescribe QB for hot write/API/worker paths and RQB v2 for complex nested read projections.
3. **Standalone RLS Auto-Transaction & Hook Overhead:** Wrapping standalone queries on RLS-enabled spaces in `BEGIN` + `SET LOCAL` + `COMMIT` adds wire statements compared to bare Spike Lane 8 queries. **Mitigation:** Encourage explicit `db.transaction(...)` for multi-query flows and benchmark the full guarded RLS + observer + sanitized OTel path explicitly in W3/W9.
4. **Effect 4 Separate Physical Pool (`@effect/sql-pg`):** Until unified with Drizzle's pure-TS PG pool, mixed Promise/Effect ambient transactions are disallowed fail-closed.
5. **Plugin Author `emit` Step:** While application workspaces enjoy zero codegen, JSR-published plugin authors must run `netscript plugin db emit` to produce `isolatedDeclarations`-clean `space.generated.ts` and importable `migrations.generated.ts`.
6. **Hard Breaking Cutover (`0.1.0`):** Preserving RFC 0006's No-Compatibility Law means existing `0.0.x` workspaces must run `netscript db adopt` rather than running Prisma and Drizzle side-by-side in one `0.1.0` process, while pre-`0.1.0` development ships on an isolated preview branch / pre-release JSR channel.

---

## Rationale and alternatives

1. **Why not Prisma 7 / Prisma 8 (RFC 0006 original bet)?** Prisma 7 requires 14 distinct patches/shims/consumer workarounds, 645 MiB peak RAM (source), 8.78× slower bulk writes, and lacks native CDC, Turso Rust rewrite, and Effect 4 drivers; Prisma 8 RC regressed to `363.0` RPS / `765.2 MiB` peak RAM.
2. **Why not keep `@netscript/database-prisma-compat` through `0.1.x`?** A dual runtime violates RFC 0006's accepted No-Compatibility Law, keeps `db:generate`, `@netscript/prisma-adapter-mysql`, `sql-json.extension.ts`, Prisma error mappers, and legacy templates alive across every E2E gate, and doubles maintenance burden for a pre-1.0 framework. One-shot `netscript db adopt` is far cleaner.
3. **Why not MikroORM v7 or Kysely?** MikroORM v7 benchmarked 44.6% slower (`808.8` Phase C RPS) with heavier entity ceremony and no pure-TS PG wire/CDC/Turso/Effect 4 ecosystem. Kysely is a strong query builder, but lacks declarative schemas + `pgPolicy` RLS, lacks a `138 ms` programmatic introspection/diff SDK + MCP surface, and would force NetScript to build and own a migration diff engine.
4. **Why consume Aspire 17 primitives instead of building a NetScript DB supervisor?** Aspire 17 already provides containers, `.withRepl()`, `.withPgWeb()`, secret parameters + redaction, `.withArgs([...])`, `.waitForCompletion()`, `.withExplicitStart()`, `.withCommand()`, and OTLP collection.

---

## Breaking changes and migration

This RFC is a **major breaking change** (label tracking issue and PRs `breaking`; target milestone `0.1.0`). Zero backward-compatibility layer is maintained in `0.1.0`.

### Pre-`0.1.0` Preview-Branch, Feature-Flag & JSR Versioning Strategy

Because this architecture replaces NetScript's ORM, plugin space bindings, CLI `db` commands, and Aspire wiring with zero backward-compatibility bridge, waves **W1–W9** must land **prior to `0.1.0` GA** without destabilizing `0.0.x` patch releases (`main` continues accepting urgent Prisma 7 fixes such as `#2736` until cutover):
1. **Dedicated Integration / Preview Branch (`next/drizzle-v1`) & Pre-Release JSR Channel (`0.1.0-alpha.N` / `0.1.0-rc.N`):** Additive foundation packages (`@netscript/database`, `@netscript/database-drizzle`, `@netscript/database-drizzle-*`) and opt-in scaffolding may be prepared cleanly behind feature flags or on `next/drizzle-v1`, publishing coordinated pre-release versions (`0.1.0-alpha.N`, later `0.1.0-rc.N`) over OIDC in topological DAG order (`@netscript/database` → `@netscript/database-drizzle` → dialect packages → first-party plugins → `@netscript/sdk` → `@netscript/cli` → `@netscript/mcp`).
2. **`0.1.0` Cutover Gate:** `main` promotes `next/drizzle-v1` (removing the transitional Prisma 7 surface in W9) only after Drizzle `1.0.0` GA lands, all W0–W10 gates pass end-to-end across all four core engines (`postgres`, `mysql`, `mssql`, `turso`/`sqlite`), and canary-pair E2E passes from a clean `0.1.0` JSR CLI install. Exact preview-branch cadence and pre-release JSR version mechanics are finalized in **W0**.

### One-Shot Adoption Path (`netscript db adopt`, Reusing RFC 0006's Verb)

1. **Dual-Input Extraction (`.prisma` + Live Database):** `netscript db adopt` reads **both** existing `.prisma` schema files and the live database (via `drizzle-kit/cli`'s `138 ms` `pull`) so client-only Prisma semantics are never lost:
   - Maps `@default(cuid())` → `$defaultFn(() => createId())` and `@updatedAt` → `$onUpdate(() => new Date())`.
   - Preserves exact `@map(...)` column names and `@@map(...)` table names (including existing `auth_users` / `auth_sessions` mappings).
   - Flags `Decimal` columns explicitly as PostgreSQL `numeric` (`string` in TypeScript, replacing `Prisma.Decimal`) with a migration checklist.
   - Audits legacy MySQL stringified JSON columns against Drizzle `json` column behavior and SQL Server `nvarchar(max)` ISJSON checks.
2. **App Metadata-Only Baseline vs Required Plugin Catalog Cutover:** Adoption writes TypeScript spaces, `@database/dto` scaffolds, `migrations.generated.ts`, and per-space `<space>.__ns_migrations` baseline digests. **App-owned** legacy tables may remain in one explicitly adopted `public` space with zero DDL. However, **plugin-owned** PostgreSQL tables (`auth_*`, `saga_*`, `command_*`, `job_*`, `task_*`, `trigger_*` residing in `public` in `0.0.x`) MUST move into their published plugin schemas (`ns_auth`, `ns_sagas`, `ns_workers`, `ns_triggers`) because published JSR plugin packages bind fixed `pgSchema('ns_<plugin>')` definitions; `netscript db adopt` therefore generates an operator-confirmed atomic catalog move (`BEGIN; CREATE SCHEMA IF NOT EXISTS ns_<plugin>; ALTER TABLE public.<tbl> SET SCHEMA ns_<plugin>; ... COMMIT;` — instant metadata-only catalog pointer move with zero table rewrite, plus `<space>.__ns_migrations` seeding) executed in lockstep with updating `database/registry.ts` and rewriting `NETSCRIPT_SAGA_STORE=prisma` → `database`.
3. **Workspace Cutover:** Updates `database/registry.ts`, `createNetscriptBetterAuth({ space })`, Aspire 17 `apphost.mts`, and removes `.prisma` files, `prisma-studio`, and legacy `db:generate` tasks.

### Phased Implementation Roadmap (Waves W0–W10)

| Wave | Scope | Objective Exit Gate |
| --- | --- | --- |
| **W0** | Upstream verification, Doctrine amendments & versioning design: verify Drizzle `1.0.0` GA & MSSQL `RQBv2` readiness, confirm Effect `4.x` GA status, run empirical `@database/dto` browser-bundle size & `drizzle-studio` offline/multi-space matrix checks, verify `drizzle-pulse` embedded WAL caveats, archive immutable Spike Lane 8 receipts, finalize pre-`0.1.0` preview-branch & `0.1.0-alpha.N` JSR publishing design, amend `06-archetypes.md` (Archetype 2 + Archetype 5 `DatabaseSpaceContribution`) & `10-codebase-verdict-and-handoff.md` (`packages/prisma-adapter-mysql` = `Defer`), and record AP-3 & AP-17 debt cleanup | Doctrine PR merged + frozen catalog + W0 browser/studio/SDK/versioning receipts |
| **W1** | `@netscript/database` kernel (`/contracts` browser subpath, retained `/commands` & `/connection-strings/{postgres,mysql,mssql}` ADO.NET normalizers, 7 narrow server ports, valid `TX_BRAND` on `DbTransactionHandle`, `'db.query.not_found'` + `requireRow`, `DbError` w/ `nextAction`/`policy.denied`/`unknown_commit_outcome`, `DbExecutionContext` w/ `ACTIVE_ASYNC_STORE_PROBES_SYMBOL`) | `isolatedDeclarations: true` (0 errors), 0 ORM deps, browser-import test & `arch:check` green |
| **W2** | `@netscript/database-drizzle` core (register `packages/database-drizzle` in `10-codebase-verdict-and-handoff.md`, `/dto` w/ `crudSchemas` & `cursorPage`, `defineDbSpace({ views, extensions })`, typed custom SQL helpers, 4 split interceptors/observers, sanitized OTel w/ injected tracer + `captureText: false` + `MeterPort.forceFlush()`, PG dollar-quote DDL splitter tested on `command-outbox.migration.sql`, plan-bound `MigrationPort` + SHA-256 tamper digests, `/control-plane` SDK wrapper + Post-Pull Normalizer + `plugin db emit`) | Unit + contract tests green on Deno 2.9+ & Node 22/24+; negative leak tests for SQL/PII/URIs & `isolatedDeclarations` |
| **W3** | `@netscript/database-drizzle-postgres` (register in `10-codebase-verdict-and-handoff.md`, pure-TS wire, 3-principal RLS w/ `FORCE ROW LEVEL SECURITY` & `security_invoker` `pgView`s, `pgvector` / `PostGIS` built-ins & custom helpers, `SystemDbCapability` + pool-of-1 alternating-tenant/cancellation tests, `/effect` subpath w/ fiber-interruption tests, `/testing` kit, `deno compile` binary size check) | Live PG 18 integration suite green + compiled binary smoke green |
| **W4** | **First-Party Drizzle Realtime & Server Caching Integration:** `@netscript/database-drizzle-postgres/realtime` (`drizzle-pulse/embedded` live collections & commit-ordered `lsn` events w/ column pruning) + transactional `DbCdcPort` (`REPEATABLE READ` backfill + composite replica identity + crash-between-append-and-ack tests), RFC 0009 `bindCdcStreamProxy` → `@netscript/plugin-streams` (`ReadableStream` + `tcpConnSse`, zero polling HTTP leaked), **`@netscript/sdk` server caching + `pgMaterializedView` (`CONCURRENTLY`) targeted invalidation** (`@netscript/kv/singleflight` + Redis generation bump), and `@netscript/plugin-triggers` / `@netscript/plugin-workers` idempotent `(event.pk, lsn)` DB-change handlers | Live WAL Realtime / CDC durability tests, view refresh + SDK cache invalidation tests, and RFC 0009 revocation tests green |
| **W5** | First-party plugin spaces & service/oRPC bindings across **PG / MySQL / MSSQL / SQLite**: `auth-better-auth` (`createNetscriptBetterAuth({ space })` w/ `drizzleAdapter`), conditional `ns_auth` (`when`), `ns_sagas` (`@netscript/plugin-sagas-core/stores` `'database'` replacing `'prisma'`), `ns_workers`, `ns_triggers`, `healthChecks.database` / `findDatabaseHealthCandidates` / `PluginDatabaseConfig.healthClient` / `database-connectivity.ts` (`DbHealthPort.checkHealth()`), `RunningService.stop()` & `StartedService.stop()`, RFC 0012 oRPC procedure-pipeline `dbExecutionContext`, `telemetry/orpc/error-plugin.ts` (sanitized `DbError` HTTP map), `plugin/src/adapter/contract.ts` (`DatabaseSpaceContribution`) | Full plugin & cold external JSR-consumer suites green across dialects; zero `$queryRawUnsafe` in sagas |
| **W6** | `@netscript/cli` & Aspire 17 AppHost: unified `netscript db *` catalog (exit codes `0–4`, `--json` receipts, offline `db check` + `--live`), `netscript db adopt` (atomic plugin `ALTER TABLE ... SET SCHEMA`), Drizzle scaffold + L3 `drizzle.config.ts`, `AutoSeed: 'on-empty' \| 'manual'` dev convention (`netscript db seed` explicit in prod/CI), `packages/aspire/config.ts` & camelCase `packages/config/src/domain/schemas/*`, role-scoped `withEnvironment('ConnectionStrings__<target>', ...)` (`PG`, `MySQL`, `SqlServer`, never `.withReference(db)` superuser creds on `API`/`BG`), `database-permissions.ts` Turso `--allow-ffi` vs `node:sqlite`, `db-migrate-<target>` for all 4 `AutoMigrate` policies, `.withArgs([...])`, `<target>-cli`, `drizzle-studio` / `.withPgWeb()`, drop `npm:pg`, explicit `--mode auto\|aspire\|direct`, isolated-start data isolation | Fixture-AppHost tests + full `deno task e2e:cli run scaffold.runtime --cleanup` + updated `assertConsumerConnectionStringsRedacted` & `verify-credential-rejection` green |
| **W7** | Multi-engine adapters (register `packages/database-drizzle-{mysql,mssql,turso,sqlite}` in `10-codebase-verdict-and-handoff.md`): `@netscript/database-drizzle-mysql` (`mysqlView`, InnoDB contention, `tags` multi-valued JSON proof), **`@netscript/database-drizzle-mssql`** (`drizzle-orm/node-mssql`, `mssqlView`, `drizzle-kit`/`drizzle-seed`, Aspire `addSqlServer`, RQBv2 gate verification vs Drizzle 1.0 GA), `@netscript/database-drizzle-turso` (`tursodatabase`/`-sync`/`-serverless` + `sqliteView` + `db sync` + leased workers/sagas + offline refusal), `@netscript/database-drizzle-sqlite`, gated `-pglite`, plus Bun runtime parity check | Cross-engine 4-dialect conformance matrix green + MSSQL/Turso sync tests green |
| **W8** | Single-policy governed `@netscript/mcp`: extend `CommandPolicy` (`allow`/`confirm`/`deny` incl. `studio`=`deny` & `plugin db emit`), close `execute_command` bypass, planHash/diffHash approval binding, staged `db_pull` confinement, prompt-injection & error sanitization, `analyze_db_bottlenecks` exact `dbLabel` precedence + pool/WAL metrics, update `guidance-concepts.ts` | Dual-entrypoint MCP policy, traversal, prompt-injection, and redaction test suite green |
| **W9** | **Complete Prisma Decommissioning Wave:** Move `packages/prisma-adapter-mysql` to `## Provenance for removed rows`; delete all Prisma shims, adapters (`{postgres,mssql,mysql}.adapter.ts`), legacy `db:*` tasks, `.prisma` scanners, `prismaContract`, `loadPrisma`, legacy `DbSchemaContribution`/`MigrationContribution`, and showcase/scaffold Prisma templates (retaining `compile-bundler.ts`, `@netscript/database/connection-strings/{postgres,mysql,mssql}`, and adapted `mssql.provider.ts`) | Distributed CLI E2E + repo grep confirms 0 Prisma runtime refs/shims; `deno task check/lint/test/arch:check/e2e:cli` green |
| **W10** | **Full Docs, Consumer Skills & Benchmark Gate:** Rewrite all 67 Prisma-referencing / 29 `db:generate`-referencing files under `docs/site/`, add `0.0.x → 0.1.0` upgrade guide (including MSSQL & Realtime/Views guides), regenerate MCP `publish-assets.generated.ts` & `export-surface-corpus.generated.ts`, refresh `.agents/skills/` + `maint:dogfood-skills`, and run full guarded-runtime (3-principal RLS + hooks + sanitized OTel + Realtime/Views/SDK server caching + durable CDC) Phase C & tail-latency benchmark gate | `docs:lint` green + guarded-runtime throughput, p99 latency, RAM, and CDC durability receipts archived |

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

**Remaining W0 Empirical Verification Items (Safe Defaults Locked — Zero Rework Risk):**
- **`drizzle-studio` Offline & Multi-Engine Check (`W0`):** Verify `drizzle-studio` offline zero-telemetry behavior across all four dialects; if external assets are required offline, `.withPgWeb()` remains the zero-network local Postgres default.
- **`@database/dto` Browser Bundle Check (`W0`):** Measure Fresh 3 island bundle size importing `drizzle-orm/zod`; if larger than pure-Zod budget, `netscript db dto-emit` emits zero-ORM Zod modules automatically (same `@database/dto` import contract).
- **`0.1.0` Preview Versioning Design (`W0`):** Finalize exact `0.1.0-alpha.N` / preview branch workflow for W1–W9 integration prior to `main` cutover.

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
| **Pass 1A (Complementary)** | Fable 5.2 (`claude-fable-5-2` @ `xhigh`) | DX, ergonomics, E2E seams, contribution layers, CLI/MCP/docs cohesion (`12` `[MUST-FIX]`, `10` `[DX-OPPORTUNITY]`, `12` `[QUESTION]`) | **All resolved:** concrete `database/registry.ts` + L1/L2/L3 ladder, `@database/dto` + `crudSchemas`, unified CLI/Aspire/MCP verb catalog + `CommandPolicy.confirm`, `netscript plugin db emit` + importable `migrations.generated.ts`, dialect subpaths + Plugin×Engine matrix, `ns_triggers`, `netscript db adopt` + No-Compatibility Law, single CDC declaration, split hooks, single-object `pgExtension`, Turso config variant + `db sync`, testing kit, honest 67-file docs sizing |
| **Pass 1B (Complementary)** | Astra 6.2 (`gpt-6.2-astra` @ `xhigh`) | Architectural rigor, Doctrine/RFC 0006 soundness, `isolatedDeclarations`, RLS/CDC/OTel/Aspire/MCP security & failure modes (`8` `[BLOCKER]`, `8` `[HIGH]`, decommissioning audit, `2` `[MEDIUM]`) | **All resolved:** sound `isolatedDeclarations` boundary, fixed RC.6 `PostgresTransaction` (no `tx.batch()`) + opaque `DbTransactionHandle`, 3-principal RLS + `FORCE ROW LEVEL SECURITY` + `SystemDbCapability`, plan-bound `MigrationPort` + per-space journal, transactional `DbCdcPort` + composite replica identity + endpoint preflight, sanitized `otel({ tracer, captureText: false })` + `MeterPort.forceFlush()`, single-policy MCP closing `execute_command` bypass, Aspire `.withArgs([...])` + all 4 `AutoMigrate` policies + credential gate, Effect 4 physical tx contract, exact `tursodatabase*` & Kit SDK exports, full shipped-consumer ledger, re-sequenced W0–W9 |
| **Pass 2 (Final Holistic)** | Carbon (`gemini-4-carbon` @ `high`) | Holistic E2E completeness, cross-RFC/Doctrine consistency, exact compiler/runtime/SDK seam audit (`10` `[FINAL-FIX]`, `5` `[POLISH]`) | **All 10 `[FINAL-FIX]` & 5 `[POLISH]` resolved in Draft v3:** fixed `TX_BRAND` `unique symbol` syntax, corrected canonical Doctrine Archetype 2 + `discoverDoctrineRoots()` `Defer`/provenance lifecycle, moved `crudSchemas`/`cursorPage` to `@netscript/database-drizzle/dto`, aligned `@netscript/service` (`defineService`/`StartedService.stop()`/`DbExecutionContext`/RFC 0012 pipeline/`healthChecks.database`), aligned PG CDC w/ RFC 0009 `bindCdcStreamProxy` & fixed companion branch citations, eliminated Aspire `.withReference(db)` superuser leak + retained ADO.NET normalizers + Turso `--allow-ffi`, fixed `appsettings.json` vs `netscript.config.ts`, specified atomic plugin schema cutover in `db adopt`, added `sagas-core`/conditional `ns_auth`/`tags` JSON portability/missing templates, specified `dbLabel` precedence + `studio`/`plugin db emit` MCP tiers, one-line `createNetscriptBetterAuth({ space })`, `db.query.not_found` + `requireRow` HTTP map, offline `db check` default, & exit codes `0–4` |
| **Draft v4 (Owner Ratification)** | Maintainer (`@rickylabs`) + Neon | Ratified owner decisions on RFC 0019 draft | **All 6 directives incorporated in Draft v4:** retained MSSQL first-class (`@netscript/database-drizzle-mssql`, `drizzle-orm/node-mssql`), expanded Extensions (`pgvector`/`PostGIS` + custom `SQLWrapper` helpers), elevated first-party Drizzle Realtime (`drizzle-pulse/embedded` + PG WAL `DbCdcPort` + `(event.pk, lsn)`) & dialect Views (`pgView`/`pgMaterializedView`/`mysqlView`/`sqliteView`/`mssqlView`) completing `@netscript/sdk` server caching, added pre-`0.1.0` preview-branch / `0.1.0-alpha.N` JSR versioning strategy (re-sequenced W0–W10), ratified Drizzle 1.0 GA + `AutoSeed` + W0 empirical checks |
