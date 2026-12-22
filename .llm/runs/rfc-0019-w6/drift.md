# RFC 0019 W6 Drift Log

- **Run:** `rfc-0019-w6` (`#2796`)
- **Base:** `origin/next` at `2e34647acdba761f7ddc8fee27c0fe567e4b7f9a`

## Recorded Plan-Time Drift & Upstream Constraints

1. **Transitional `scaffold.runtime` vs `scaffold.runtime.drizzle` Split Until W9:**
   - **RFC context:** RFC 0019 W6 runs the PG 18 Drizzle slice through a generated-AppHost runtime E2E suite, while W7 (`#2797`) promotes non-PG engines, W9 (`#2799`) removes Prisma completely, and W10 (`#2800`) updates `docs/site/orchestration-runtime/how-to/add-a-plugin.md` (which `GATE.BEHAVIOR_DOCUMENTED_SCAFFOLD` inside `scaffold.runtime` executes verbatim).
   - **W6 resolution:** Existing `scaffold.runtime` stays 100% green on the transitional Prisma scaffold (already upgraded in W6 with the `npm:pg`-free `drizzle-orm/postgres/client` readiness check and isolated-start data-mount safety), AND W6 adds a dedicated first-class AppHost runtime E2E suite **`scaffold.runtime.drizzle`** under `packages/cli/e2e/` wired into `.github/workflows/e2e-cli.yml` (`classify` + `lane-visibility`) to prove PG 18 major version, `wal_level = logical`, all 4 `AutoMigrate` policies (`on-start`, `watch`, `explicit`, `off`), `RoleScoped: true` masking & `netscript_tenant_runtime` process identity, default explicit-start PgWeb, 2nd `on-empty` startup writing 0 rows, and candidate CLI `db check` / `db check --live` / `plugin db emit --verify`. W9 collapses `scaffold.runtime.drizzle` into the sole `scaffold.runtime` once Prisma is removed.
2. **PgWeb Superuser Connection in Aspire 17 (`R16`):**
   - **RFC context:** RFC 0019 (`:166`) prefers Studio tooling on role-scoped credentials rather than superuser credentials.
   - **Upstream constraint:** `Aspire.Hosting.PostgreSQL@17.0.0`'s `PostgresServerResource.withPgWeb(options?)` connects PgWeb to the server resource using the server's configured `postgres` parameter and exposes no role-override parameter on `WithPgWebOptions`.
   - **W6 mitigation:** PgWeb is always emitted with `pgweb.withExplicitStart()` so it never runs automatically during normal AppHost boot or production workloads, and `Studio: 'drizzle-studio'` remains refused fail-closed (`db.capability.unsupported`) per W0's `studio: "pgweb"` receipt.
3. **`db adopt` Plugin Schema Reconciliation Requires PostgreSQL Table Rewrites (RFC `:1002` Drift):**
   - **RFC context:** RFC 0019 (`:1002`) describes moving legacy `0.0.x` plugin tables from `public` to `ns_<plugin>` as a "metadata-only" `ALTER TABLE ... SET SCHEMA` operation with "zero table rewrite".
   - **Live-schema reality:** Comparing all four live 0.0.x `.prisma` files (`plugins/{auth,sagas,workers,triggers}/database/*.prisma`) against the four W5 Drizzle `emission.ts` specifications (`plugins/{auth,sagas,workers,triggers}/database/postgres/emission.ts`) reveals concrete type and column divergences that `ALTER TABLE ... SET SCHEMA` alone cannot reconcile:
     - `timestamp(3) without time zone` → `timestamptz(3)` across all four plugins,
     - `job_execution_history.id` and `trigger_events.id` widen from `uuid` to `varchar(191)`,
     - `job_execution_history` adds `topic`, `concept`, and `record jsonb NOT NULL` (backfilled from legacy columns including `worker_id`, `attempt`, `payload`, `correlation_id`, `archived_at` before dropping those 5 legacy columns to match W5 `nsWorkersSpaceEmission`),
     - `trigger_events` adds 7 columns (`attempt`, `idempotency_key`, `request_headers`, `traceparent`, `tracestate`, `metadata`, `detected_at NOT NULL` backfilled from `created_at`),
     - `job_definitions` adds 4 columns (`topic`, `priority`, `persist`, `retention`),
     - `tags` transitions to `text[] DEFAULT '{}'::text[] NOT NULL` across 4 definition tables,
     - W5-only tables (`worker_idempotency`, `trigger_idempotency`, `trigger_dlq`) and CHECK constraints (`saga_instances_status_check`, `netscript_command_outbox_attempt_count_check`, `command_outbox_acceptance`, `command_outbox_lease`) are absent in legacy 0.0.x Prisma installs.
   - **W6 resolution:** `db adopt` performs `ALTER TABLE ... SET SCHEMA` followed by reviewed, operator-confirmed PostgreSQL `ALTER TABLE` reconciliation DDL (pre-checking existing rows against every new CHECK constraint before mutating anything). Because `ALTER COLUMN ... TYPE` (`timestamp(3)` → `timestamptz(3)`, `uuid` → `varchar(191)`) rewrites affected plugin tables under PostgreSQL's `ACCESS EXCLUSIVE` lock, `db adopt` displays the exact reconciliation SQL and lock/rewrite notice to the operator before confirmation (`exit 3` on decline).
4. **Local DinD `aspire doctor` Dev-Cert Caveat:**
   - Local DinD lacks a trusted Aspire OpenSSL dev cert (`SSL_CERT_DIR`). Local W6 verification runs all Aspire/Config/CLI unit suites, full Aspire 17.0.0 SDK compilation (`generated-helpers-compile_test.ts`), and full live PostgreSQL 18.6 integration (`drizzle-w6-postgres_live_test.ts`) against DinD `postgres:18.6`; hosted GitHub Actions CI (`ubuntu-latest`) runs `scaffold-runtime`, `scaffold-runtime-drizzle`, `scaffold-runtime-sqlite`, and `drizzle-postgres-18`.
5. **`fake-postgres-server.ts` Extended Protocol Upgrade:**
   - Replacing `npm:pg` with pure-TS `drizzle-orm/postgres/client` switches the AppHost credential probe from PostgreSQL v3 simple query (`Q`) to extended query (`P`/`B`/`D`/`E`/`S`), and omits per-query `timeout` (non-pooled `connect()` throws `CANCEL_NEEDS_POOL`), relying on `connectTimeout` + `withTimeout`. `fake-postgres-server.ts` is upgraded to answer both simple and extended v3 frames cleanly.
6. **`DRIZZLE_ORM` Pin Placement (`SCAFFOLD_APP_CATALOG` vs `SCAFFOLD_VERSIONS`):**
   - E-12 (`check:scaffold-versions`) enforces that `SCAFFOLD_VERSIONS` holds strictly stable .NET/Aspire/OTel/Garnet SDK pins without prerelease suffixes, whereas catalog-backed npm prereleases mirrored from root `deno.json` (such as `ORPC_CLIENT: '2.0.0-beta.55'`) belong in `SCAFFOLD_APP_CATALOG`. Moved `DRIZZLE_ORM: '1.0.0-rc.6'` into `SCAFFOLD_APP_CATALOG` with an explicit root-catalog parity assertion in `scaffold-app-catalog_test.ts`.
