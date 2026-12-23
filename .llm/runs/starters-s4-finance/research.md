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
- **Precedent in existing starters:** `analytics` (`#3074`) defines its own Drizzle `workspaces`, `workspace_members`, and `workspace_invitations` tables inside `database/<engine>/spaces/app/schema.ts` alongside Better Auth's core `auth_users`, `auth_sessions`, `auth_accounts`, and `auth_verifications` tables. Following that exact pattern, `finance` defines its Drizzle RBAC tables (`organization_settings`, `roles`, `role_permissions`, `team_members`, `team_invitations`) inside `database/<engine>/spaces/app/schema.ts` for both `sqlite` and `postgres`.

## 3. Existing Starter Architecture & Touchpoints

Inspected all three existing Drizzle starters (`shop`, `assistant`, `analytics`):

- **Starter registry & domain:**
  - `packages/cli/src/kernel/domain/scaffold/starters.ts`: `StarterId`, `Starter`, `SHOP_STARTER`, `ASSISTANT_STARTER`, `ANALYTICS_STARTER`, `applyStarter()`.
  - `packages/cli/src/kernel/application/registries/starter-registry.ts`: `StarterRegistry` (`--from` & `--list-starters`).
  - `packages/cli/src/kernel/adapters/starters/scaffold-starter.ts`: `WRITERS` map.
- **Starter file layout:**
  - `packages/cli/src/kernel/adapters/starters/<id>/{scaffold-<id>.ts,<id>-files.ts,database-schema.ts}`.
  - Shared helpers in `packages/cli/src/kernel/adapters/starters/shared/{database-space.ts,guides.ts,reports.ts,sign-in.ts,workspace.ts}` and `starter-project.ts`.
  - Templates under `packages/cli/src/kernel/assets/starters/<id>/`, registered in `packages/cli/src/kernel/assets/manifest.ts` (`TEMPLATE_KEYS`), embedded into `packages/cli/src/kernel/assets/embedded.generated.ts` via `deno task gen:assets-barrel`.
- **Drizzle space parity contract:**
  - `writeStarterAppSpace()` writes `schema.ts`, `dto.ts`, `migrations.generated.ts`, `snapshot.json`, `migrations/0001_init/migration.sql`, and `migrations/0001_init/snapshot.json` for both `sqlite` and `postgres`.
  - `starter_test.ts` and `drizzle-starters-postgres_live_test.ts` verify `inspectDrizzleWorkspace()`, `runKit` `status === 'no_changes'`, exact `getTableConfig()` ↔ live SQLite/PG catalog parity, incremental `schema.ts -> db generate -> db migrate -> db check --live`, idempotent double `db seed`, `apps/<app>` `deno fmt --check .`, `starter/resources/` coverage, and generated `services/<id>` tests.
- **E2E, Outbound Webhooks & CI wiring:**
  - `packages/cli/e2e/src/domain/cli-surface.ts`, `packages/cli/e2e/suites/scaffold/starter-suites.ts`, `packages/cli/e2e/src/presentation/cli/suites/registry.ts`, `packages/cli/e2e/tests/presentation/suite-registry_test.ts`.
  - `plugins/workers/src/adapter/resources/job/webhook-delivery.stub.ts`: canonical NetScript outbound webhook convention requires HTTPS, no embedded URL credentials, HMAC-SHA256 `v1=<hex>` over `${timestamp}.${deliveryId}.${body}`, `redirect: 'error'`, and `maxRetries: 0` on the worker job definition so one layer owns retries.
  - `packages/cli/src/kernel/assets/starters/shared/service/adapters/mail.ts.template`: canonical `isLocalInstallation(env)` checks non-production (`NODE_ENV`/`DENO_ENV !== 'production'`, no `DENO_DEPLOYMENT_ID`) AND all `NETSCRIPT_CORS_ORIGINS` being exact loopback hosts.
  - `.github/workflows/e2e-cli.yml` (`scaffold-runtime-sqlite` runs `scaffold.showcase`, `scaffold.assistant` with `ASSISTANT_BROWSER=1`, and `scaffold.analytics`) and `.github/workflows/command-postgres.yml` (runs `drizzle-starters-postgres_live_test.ts` against live PG 18).
  - `apps/docs/landing/data/start.ts` holds the Landing-lane starter list (owned separately by the Landing lane; deferred with handoff note).

## 4. Empirical Verification Probes (Pre-Plan & Pass-2 Re-Baseline)

All probes were run read-only on `origin/next` (`c6b638a6b`):

1. **Database-level `audit_logs` immutability triggers + `expenses` self-approval `CHECK` constraint + Drizzle Kit parity:**
   - Verified with `runKit`, `normalizeGeneratedMigrationSql`, `buildSpaceSnapshotJson`, and `node:sqlite`:
     - **SQLite:** Appending `BEFORE UPDATE`, `BEFORE DELETE`, and `BEFORE INSERT` (when `NEW.id IS NOT NULL AND EXISTS (SELECT 1 FROM app__audit_logs WHERE id = NEW.id)`) triggers blocks `UPDATE`, `DELETE`, AND `INSERT OR REPLACE` while keeping `runKit` at `status: "no_changes"` and `buildSpaceSnapshotJson` clean (`["app__audit_logs"]`).
     - **PostgreSQL:** Appending `app.prevent_audit_log_mutation()` + `BEFORE UPDATE OR DELETE` + `BEFORE TRUNCATE` triggers keeps `runKit` at `status: "no_changes"` and `buildSpaceSnapshotJson` clean (`["audit_logs"]`). (Live PG 18 execution will be proven in S4 via `drizzle-starters-postgres_live_test.ts`.)
     - **Self-approval `CHECK`:** Drizzle `check('app__expenses_no_self_approval', sql\`${t.decidedById} IS NULL OR ${t.decidedById} <> ${t.submittedById}\`)` emits `CONSTRAINT "app__expenses_no_self_approval" CHECK("decided_by_id" IS NULL OR "decided_by_id" <> "submitted_by_id")`, keeps `runKit` at `status: "no_changes"`, blocks `('u1', 'u1')` with `CHECK constraint failed: app__expenses_no_self_approval`, and allows `('u1', 'u2')`.
2. **Better Auth `1.7.31` multi-provider sign-in & `emailVerified` behavior:**
   - Verified live on `@netscript/auth-better-auth` + `@netscript/auth-better-auth/passwordless`:
     - `emailAndPassword: { enabled: true }`, `createNetscriptEmailOtpPlugin`, and `createNetscriptMagicLinkPlugin` all share **1 single `auth_users` record** per email.
     - **Critical Plan-Gate Pass 1 finding (`B2`) confirmed:** Better Auth `/api/auth/sign-up/email` creates users with `emailVerified: false`; on the first Email OTP or Magic Link sign-in, Better Auth's `revoke-unproven-account-access.mjs` deletes unverified credential accounts! Therefore `seed.ts` MUST mark seeded users `emailVerified: true` immediately after creation, and the full 4-step loop `password -> email code -> magic link -> password` MUST be tested end-to-end!
     - `createNetscriptMagicLinkPlugin` `confirmInterstitial` requires an absolute origin (`https:` or loopback `http:`) and delivers `#token=...` in the URL fragment; `/sign-in/magic` therefore uses a tiny client island (`MagicLinkConfirm.tsx`) to read the fragment into a same-origin `POST` form.
     - External OAuth is intentionally deferred (`B3`) so Better Auth never relies on `http://sign-in.internal` callbacks or unsafe `trustedProviders` email-verification bypasses.
3. **Theme code, Fresh UI & Charts compliance:**
   - `parseThemeCode('ns2_studio-ledger.primary-0f624c.gray-stone.ground-soft.body-ibm-plex-sans.heading-instrument-sans.number-font-ibm-plex-mono')` parses cleanly.
   - `lanes.md` Rule 3: no copy of a registry component, no fixed colour/corner/font/text size outside `--ns-*` roles, and no custom chart SVGs (use `@netscript/charts`).
   - `lanes.md` Rule 5: Doctrine Ch. 12 writing rules (`deno task docs:copy <file>`) + `Acme` / invented names (zero `Northwind`).
4. **Sagas backend & Playwright:**
   - `--saga-store-backend kv` matches `shop` and runs cleanly on both SQLite and PostgreSQL.
   - `/home/agent/.cache/ms-playwright` already holds `chromium-1260` / `chromium_headless_shell-1260`.
5. **Doctrine baseline (`packages/cli`):**
   - `check-doctrine.ts --root packages/cli` reports `FAIL=0` at `c6b638a6b`.
   - Keeping `template-keys.ts` separate, naming the helper template folder `app/server/`, placing service tests under `service/tests/` (so `service/application/` stays `<= 12` files), grouping `showcase/database/`, and placing finance CLI tests under `packages/cli/tests/starters/finance/` introduces **zero** new `F-1`, `F-11`, or `F-16` warnings.
