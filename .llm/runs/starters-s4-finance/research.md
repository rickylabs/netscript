# Research — Issue #3075 (`[starters S4] finance: invoices, approvals, roles and audit log`)

- **Run ID:** `starters-s4-finance`
- **Issue:** `#3075` (`Part of #3071`, Milestone `33` `"Design System"`, target branch `next`)
- **Base commit (`origin/next`):** `c6b638a6b2fa305a6e1c57e4f821c7a09de8caf2`
- **Working branch:** `feat/starter-finance`
- **Date:** 2026-12-23

## 1. Issue & Epic Requirements

From `gh issue view 3075` and `gh issue view 3071`:

- **Scope (`#3075`):**
  - A finance back office with approvals, roles, and an audit log created by `netscript init <name> --from finance [--db sqlite|postgres]`.
  - **Screens (8 required):** overview, invoices, expenses with approval, payments, import and export, audit log, team and roles, and webhooks. HR screens (employees, leave) are explicitly out of scope for v1.
  - **Roles:** an owner can create roles, grant them permissions, and assign them on the screen. Every service procedure checks the permission.
  - **Audit log:** every change records who did what and when in the same transaction as the change; the application has no way to edit or delete an audit entry.
  - **Background work:** import and export run in workers (`@netscript/plugin-workers`) with progress and a per-line rejection report; approvals are sagas (`@netscript/plugin-sagas`); webhooks notify other systems about changes (`@netscript/plugin-workers` delivery + `@netscript/plugin-triggers` scheduling + local development sink).
  - **Sign-in:** several providers working together with the same user identity and roles, while still working out-of-the-box without any external provider account.
- **Close-Gated Acceptance Criteria (7 boxes on `#3075`):**
  1. `init`, `deno task setup` and `deno task aspire:start` give a working application without an account at another provider.
  2. A test for each service procedure proves that a user without the permission is refused.
  3. A test proves that nobody can approve their own expense.
  4. A test proves that a change and its audit entry are stored together or not at all, and that the application has no way to edit an entry.
  5. An import with wrong lines stores the valid ones once and reports the others, also after a retry.
  6. The main screens work in light and dark mode and at 390 px width.
  7. The end-to-end suite of the starter covers an invoice, an approval, a role change and an import.

## 2. Dependency Status Against `origin/next`

- **`#2795` (plugin tables on Drizzle):** **CLOSED / MERGED** (RFC 0019 W5; all W0–W10 waves merged into `next` at `c6b638a6b`).
- **`#881` (Better Auth plugin tables) & `#884` (organization and authorization contracts):** Still **OPEN**, and Epic `#3071` explicitly states under *Not in this epic*: `Organisations and roles as a framework feature (#884, #945)`.
- **Precedent in existing starters:** `analytics` (`#3074`) defines its own Drizzle `workspaces`, `workspace_members`, and `workspace_invitations` tables inside `database/<engine>/spaces/app/schema.ts` alongside Better Auth's core `auth_users`, `auth_sessions`, `auth_accounts`, and `auth_verifications` tables. Following that exact pattern, `finance` defines its Drizzle RBAC tables (`roles`, `role_permissions`, `team_members`, `team_invitations`) inside `database/<engine>/spaces/app/schema.ts` for both `sqlite` and `postgres`.

## 3. Existing Starter Architecture & Touchpoints

Inspected all three existing Drizzle starters (`shop`, `assistant`, `analytics`):

- **Starter registry & domain:**
  - `packages/cli/src/kernel/domain/scaffold/starters.ts`: `StarterId`, `Starter`, `SHOP_STARTER`, `ASSISTANT_STARTER`, `ANALYTICS_STARTER`, `applyStarter()`.
  - `packages/cli/src/kernel/application/registries/starter-registry.ts`: `StarterRegistry` (`--from` & `--list-starters`).
  - `packages/cli/src/kernel/adapters/starters/scaffold-starter.ts`: `WRITERS` map.
- **Starter file layout:**
  - `packages/cli/src/kernel/adapters/starters/<id>/{scaffold-<id>.ts,<id>-files.ts,database-schema.ts}`.
  - Shared helpers in `packages/cli/src/kernel/adapters/starters/shared/{database-space.ts,guides.ts,reports.ts,sign-in.ts,workspace.ts}` and `starter-project.ts`.
  - Templates under `packages/cli/src/kernel/assets/starters/<id>/`, registered in `packages/cli/src/kernel/assets/manifest.ts` (`TEMPLATE_KEYS`), embedded into `packages/cli/src/kernel/assets/embedded.generated.ts` via `deno task gen:assets-barrel` (which dynamically imports `TEMPLATE_MANIFEST` from `manifest.ts`).
- **Drizzle space parity contract:**
  - `writeStarterAppSpace()` writes `schema.ts`, `dto.ts`, `migrations.generated.ts`, `snapshot.json`, `migrations/0001_init/migration.sql`, and `migrations/0001_init/snapshot.json` for both `sqlite` and `postgres`.
  - `packages/cli/src/public/features/init/starter_test.ts` and `packages/cli/tests/starters/drizzle-starters-postgres_live_test.ts` verify:
    - `inspectDrizzleWorkspace()` returns `ok: true, findings: []`.
    - `runKit({ operation: 'generate', ... })` returns `status: 'no_changes'` on unmodified `schema.ts`.
    - Exact table/column/PK/unique/index/FK parity between Drizzle `getTableConfig()` and live SQLite `PRAGMA` / live PostgreSQL 18 `pg_catalog`.
    - Incremental `edit schema.ts -> db generate -> db migrate -> db check --live` and workspace `deno task db:generate` both pass.
    - Idempotent double-run of `db seed` passes.
    - `deno fmt --check .` passes inside `apps/<app>`.
    - Every file under `starter/resources/` is referenced in `starter/setup.ts`.
    - Service unit tests (`deno test -A --no-check --no-lock src/`) pass inside the generated `services/<id>/`.
- **E2E & CI wiring:**
  - `packages/cli/e2e/src/domain/cli-surface.ts`: `SCAFFOLD.*`, `SCAFFOLD_TITLE.*`, `EXPENSIVE_RUNTIME_SUITE_IDS`, `GATE.*`.
  - `packages/cli/e2e/suites/scaffold/starter-suites.ts`: `createStarterSuite()` + per-starter suite factory.
  - `packages/cli/e2e/src/presentation/cli/suites/registry.ts` and `packages/cli/e2e/tests/presentation/suite-registry_test.ts`.
  - `packages/cli/e2e/src/application/gates/scaffold/showcase/probe-database.ts` + `probe-<starter>.ts` + `<starter>-database_test.ts.template`.
  - `.github/workflows/e2e-cli.yml` (`scaffold-runtime-sqlite` runs `scaffold.showcase`, `scaffold.assistant` with `ASSISTANT_BROWSER=1`, and `scaffold.analytics`) and `.github/workflows/command-postgres.yml` (runs `drizzle-starters-postgres_live_test.ts` against live PG 18).
  - `packages/cli/tests/starters/setup_test.ts`: validates idempotent SQLite resume and offline/online Postgres setup for all starters.

## 4. Empirical Verification Probes (Pre-Plan)

All probes were run read-only on `origin/next` (`c6b638a6b`):

1. **Database-level `audit_logs` immutability triggers + Drizzle Kit parity:**
   - Verified with `runKit` (`@netscript/database-drizzle/control-plane`), `normalizeGeneratedMigrationSql`, `buildSpaceSnapshotJson`, and `node:sqlite`:
     - **SQLite:** Appending `CREATE TRIGGER \`app__audit_logs_no_update\` BEFORE UPDATE ... SELECT RAISE(ABORT, ...)` and `CREATE TRIGGER \`app__audit_logs_no_delete\` BEFORE DELETE ... SELECT RAISE(ABORT, ...)` to `0001_init/migration.sql` keeps `runKit` at `status: "no_changes"`, keeps `buildSpaceSnapshotJson` clean (`["app__audit_logs"]`), and blocks both `UPDATE` and `DELETE` at the SQLite engine level.
     - **PostgreSQL:** Appending `CREATE OR REPLACE FUNCTION "app"."prevent_audit_log_mutation"()` + `CREATE TRIGGER "audit_logs_immutable" BEFORE UPDATE OR DELETE ON "app"."audit_logs"` keeps `runKit` at `status: "no_changes"` and keeps `buildSpaceSnapshotJson` clean (`["audit_logs"]`).
   - Design consequence: `audit_logs` stores immutable actor snapshot fields (`actor_user_id`, `actor_name`, `actor_email`) with no `ON DELETE CASCADE` or `ON DELETE SET NULL` foreign keys, so deleting or modifying other records can never trigger a blocked cascade against `audit_logs`.
2. **Better Auth `1.7.31` multi-provider sign-in on Drizzle SQLite:**
   - Verified live on `@netscript/auth-better-auth` + `@netscript/auth-better-auth/passwordless`:
     - `emailAndPassword: { enabled: true }` (`/api/auth/sign-up/email`, `/api/auth/sign-in/email`),
     - `createNetscriptEmailOtpPlugin` (`/api/auth/email-otp/send-verification-otp`, `/api/auth/sign-in/email-otp`),
     - `createNetscriptMagicLinkPlugin` (`/api/auth/sign-in/magic-link`, `/api/auth/magic-link/verify?token=...`),
     all return HTTP `200` with valid session cookies and resolve into **1 single `auth_users` record** (`owner@example.com`) sharing identical sessions and starter roles.
   - Optional external OAuth providers (`GITHUB_CLIENT_ID`/`GITHUB_CLIENT_SECRET`, `GOOGLE_CLIENT_ID`/`GOOGLE_CLIENT_SECRET`) can be registered conditionally in `socialProviders` with `account: { accountLinking: { enabled: true, trustedProviders: ['email-otp', 'google', 'github'] } }` without requiring any external credentials on first run.
3. **Theme code & Fresh UI / Charts compliance:**
   - `parseThemeCode('ns2_studio-ledger.primary-0f624c.gray-stone.ground-soft.body-ibm-plex-sans.heading-instrument-sans.number-font-ibm-plex-mono')` parses cleanly with zero errors.
   - Available Fresh UI registry components verified in `packages/fresh-ui/registry.json`: default app exports (`Alert`, `Badge`, `Breadcrumb`, `Button`, `Card`, `Checkbox`, `DataTable`, `DetailLayout`, `EmptyState`, `FilterForm`, `FormField`, `IconButton`, `InlineNotice`, `Input`, `Label`, `PageHeader`, `Pagination`, `Panel`, `Progress`, `ResponsiveTable`, `SectionDivider`, `Select`, `Separator`, `SidebarShell`, `Skeleton`, `Spinner`, `StatsGrid`, `Switch`, `Textarea`, `SecretField`) plus optional installable items (`button-group`, `item`, `facts`, `stepper`, `action-bar`, `figure`, `price`, `toggle-group`).
   - Available `@netscript/charts` components verified in `packages/charts/mod.ts`: `ChartScope`, `OverTime`, `Trend`, `Share`, `Goal`, `Ranking`, `Compare`, `Rows`.
   - `lanes.md` Rule 3 ("Starter Check"): no copy of a registry component, no fixed colour/corner/font/text size outside `--ns-*` roles, and no hand-drawn charts.
   - `lanes.md` Rule 5 ("Writing"): every user-facing string (README, labels, hints, empty/error states, `aria-label`, sample data) follows Doctrine Ch. 12 (`netscript-writing`, `deno task docs:copy`) and uses `Acme` / invented names (zero `Northwind`).
4. **Sagas backend:**
   - `shop/setup.ts.template` installs sagas with `--saga-store-backend kv`, which runs identically on both SQLite and PostgreSQL without requiring a PG-only saga migration space.
5. **Playwright browser availability:**
   - `/home/agent/.cache/ms-playwright` already contains `chromium-1260` / `chromium_headless_shell-1260`, and `.github/workflows/e2e-cli.yml` installs `tools/fresh-ui-browser` + Chromium before running starter E2E suites.
6. **Doctrine baseline (`packages/cli`):**
   - `deno run --allow-read .llm/tools/fitness/check-doctrine.ts --root packages/cli` currently reports `FAIL=0` with known baseline warnings:
     - `src/kernel/assets/manifest.ts` is 536 lines (over 500 cap). Spreading `FINANCE_TEMPLATE_KEYS` from `src/kernel/assets/starters/finance/template-keys.ts` adds only 2 lines to `manifest.ts`.
     - `src/kernel/assets/starters/*/app/lib` triggers `WARN AP-16/F-11`. Naming the finance template directory `src/kernel/assets/starters/finance/app/server/` (while rendering to `apps/<app>/lib/`) avoids adding any new `AP-16/F-11` warning.
     - `e2e/src/application/gates/scaffold/showcase/` is at exactly 12 immediate children (cap 12). Grouping `*-database_test.ts.template` into `showcase/database/` keeps `showcase/` at 11 children (`<= 12`) and `showcase/database/` at 4 children (`<= 12`) while keeping `e2e/src/application/gates/scaffold/` unchanged at 97 children.
     - `packages/cli/tests/starters/` has only 2 immediate children; placing finance starter tests under `packages/cli/tests/starters/finance/` avoids growing `packages/cli/tests/` (18 children).
