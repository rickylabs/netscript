# Plan — Issue #3075 (`[starters S4] finance: invoices, approvals, roles and audit log`)

- **Run ID:** `starters-s4-finance`
- **Issue:** `Closes #3075` (`Part of #3071`, Milestone `33` `"Design System"`)
- **Base branch:** `next` (`c6b638a6b2fa305a6e1c57e4f821c7a09de8caf2`)
- **Feature branch:** `feat/starter-finance`
- **Revision:** Plan-Gate Pass 2 (addresses all Pass 1 findings `B1`–`B6` and `N1`–`N11`)

## 1. Archetype, Overlays, Doctrine & JSR Surface

- **Selected Archetype:** `ARCHETYPE-6-cli-tooling.md` (`packages/cli` ships `netscript init --from finance`, starter adapter, embedded template assets, and CLI E2E suite).
- **Scope Overlays:**
  - `SCOPE-service.md` — generated `services/finance` oRPC service, Drizzle adapters (SQLite + PostgreSQL 18), background workers (`import-records`, `export-records`, `expense-approval`, `deliver-webhook`), saga (`expense-approval-saga`), and recovery triggers (`unfinished-approvals-schedule`, `retry-webhooks-schedule`).
  - `SCOPE-frontend.md` — 8 generated Fresh 2 UI screens + multi-provider sign-in, fragment-safe magic-link interstitial, local inbox, theme-only CSS (`--ns-*` roles only), `@netscript/charts`, and Playwright light/dark + 390 px responsive verification.
  - `SCOPE-docs.md` — generated `starter/README.md`, `apps/<app>/AGENTS.md` guidance, CLI E2E README entry, and user-facing UI/error/sample copy verified under Doctrine Chapter 12 (`deno task docs:copy <file>` + PR string inventory).
- **Current Doctrine Verdict (`packages/cli`):** Archetype 6 v2 layout (`FAIL=0` on `deno run --allow-read .llm/tools/fitness/check-doctrine.ts --root packages/cli`).
- **Known Architecture Debt Entries Checked (`.llm/harness/debt/arch-debt.md`):**
  - `cli-showcase-cardinality-2571` (`packages/cli/src/kernel/adapters` 19 children, `packages/cli/e2e/src/application/gates/scaffold` 97 children): **zero growth** — finance lives inside existing `adapters/starters/finance/` (9/12) and `gates/scaffold/showcase/` (11/12 after grouping `showcase/database/`).
  - `cli-frontend-handshake-929`: untouched files.
  - No new architecture debt entry required; minor additive registration in pre-existing over-cap constant table (`e2e/src/domain/cli-surface.ts`, +~12 lines) is tracked in `drift.md` (`D3`).
- **Anti-Patterns in Scope:**
  - `AP-1` (Monolithic file): every new `.ts` file `<= 500` lines (domain files `<= 300`); `manifest.ts` delta `+2` lines via `template-keys.ts`; `starter_test.ts` delta minimal via `packages/cli/tests/starters/finance/finance_starter_test.ts`.
  - `AP-3` (God interface): cohesive per-domain store ports (`accounts`, `roles`, `invoices`, `expenses`, `payments`, `imports`, `audit`, `webhooks`, `reports`).
  - `AP-11` / `AP-12` / `AP-25`: inject `now: () => Date` and ports into all domain/application modules; keep env/clock/HTTP/DNS reads strictly at edge adapters.
  - `AP-16`: template helper folder named `assets/starters/finance/app/server/` (never `lib/`) so `packages/cli` gains zero new `F-11` warnings.
  - `AP-18`: semantic assertions for schema parity, RBAC, saga, import idempotency, and browser checks; no brittle giant string snapshots.
  - `AP-24`: register `FINANCE_STARTER` in `StarterRegistry` and `WRITERS` map (no tag `switch`).
  - `AP-26`: sample company is `Acme` with `owner@example.com` and invented team/vendor names; zero `Northwind` or private consumer references.
  - `AP-27`: `starter/README.md.template` checked with `deno task docs:copy packages/cli/src/kernel/assets/starters/finance/README.md.template` and all UI labels/hints/errors/sample data inventoried in the PR per `lanes.md` Rule 5.
  - `F-16` inside templates (`N9`): keep `assets/starters/finance/service/application/` `<= 12` files (9 application modules) by placing service unit tests in `assets/starters/finance/service/tests/` (rendered to `services/finance/src/tests/`, still executed by `deno test -A --no-check --no-lock src/`).
- **JSR-Audit Surface Scan (`packages/cli`):**
  - Only `packages/cli` is modified (plus `.github/workflows/e2e-cli.yml` and generated asset barrels).
  - Public export delta: `StarterId` union adds `'finance'` and `FINANCE_STARTER: Starter` is exported from `packages/cli/src/kernel/domain/scaffold/starters.ts` (explicitly typed, zero slow types).
  - All new templates compile into `packages/cli/src/kernel/assets/embedded.generated.ts` as plain string literals.
  - Verified by `deno task check:assets-barrel`, `deno task check:publish-assets`, `deno task publish:dry-run`, and `deno task quality:cli`.

## 2. Locked Architecture Decisions

### D1 — Starter Identity & Theme Preset
- `id`: `'finance'`
- `brand`: `'Alder'`
- `name`: `'Finance'`
- `description`: `'A finance back office with invoices, expense approvals, payments, custom roles, webhooks and an append-only audit log.'`
- `preset`: `'ns2_studio-ledger.primary-0f624c.gray-stone.ground-soft.body-ibm-plex-sans.heading-instrument-sans.number-font-ibm-plex-mono'` (verified via `parseThemeCode()`)
- `databases`: `['sqlite', 'postgres']` (SQLite default; both fully supported with `runKit`-generated migrations & snapshots)
- `service`: `{ name: 'finance', model: 'Invoice' }`
- Service request body limit (`N4`): `bodyLimit: { maxBytes: 1024 * 1024 }` (1 MiB) so 512 KB CSV imports plus JSON framing never hit a 256 KB ceiling.
- Sample company: `Acme`, reporting currency `USD`, seeded owner `owner@example.com` (`Nora Lind`), plus seeded team accounts with distinct roles (`controller@acme.example`, `approver@acme.example`, `clerk@acme.example`, `auditor@acme.example`).

### D2 — Relational Drizzle Schema (20 Tables, SQLite & PostgreSQL 18), DB Guards & Audit Immutability Triggers (`N1`, `N2`, `N3`, `B5`)
Exactly **20 tables** inside `database/<engine>/spaces/app/schema.ts` (`app__` prefix on SQLite; `pgSchema('app')` on PostgreSQL; generated strictly via `runKit`):

1. **Better Auth core (4 tables):** `auth_users`, `auth_sessions`, `auth_accounts`, `auth_verifications`.
2. **Organization & RBAC (5 tables):**
   - `organization_settings` (`id` PK fixed `1`, `name`, `reporting_currency`, `updated_at`) — single-row configuration & serialization lock table (`UPDATE organization_settings SET updated_at = ... WHERE id = 1`) used inside `inTx` to serialize concurrent role/member/owner updates (`B1`).
   - `roles` (`id`, `slug` unique, `name` unique, `description`, `is_system`, `created_at`, `updated_at`)
   - `role_permissions` (`role_id` FK -> `roles.id` CASCADE, `permission` text; composite PK `(role_id, permission)`)
   - `team_members` (`user_id` PK & FK -> `auth_users.id` RESTRICT, `role_id` FK -> `roles.id` RESTRICT, `joined_at`, `updated_at`)
   - `team_invitations` (`id`, `email` unique, `role_id` FK -> `roles.id` RESTRICT, `invited_by_id` FK -> `auth_users.id` CASCADE, `expires_at`, `created_at`)
3. **Invoices & Payments (3 tables):**
   - `invoices` (`id`, `number` unique, `customer_name`, `customer_email`, `currency`, `status` [`draft | issued | paid | void` — `overdue` is derived dynamically when `status === 'issued' && dueDate < todayUtc` (`N5`)], `subtotal_cents`, `tax_cents`, `total_cents`, `paid_cents`, `issued_at`, `due_date`, `notes`, `source_import_key` unique nullable, `created_by_id` FK -> `auth_users.id` RESTRICT, `created_at`, `updated_at`)
   - `invoice_lines` (`id`, `invoice_id` FK -> `invoices.id` CASCADE, `position`, `description`, `quantity`, `unit_price_cents`, `line_total_cents`)
   - `payments` (`id`, `direction` [`inbound | outbound`], `invoice_id` nullable FK -> `invoices.id` RESTRICT, `expense_id` nullable FK -> `expenses.id` RESTRICT, `amount_cents`, `currency`, `method` [`bank_transfer | card | wire | check`], `reference`, `paid_at`, `recorded_by_id` FK -> `auth_users.id` RESTRICT, `created_at`)
4. **Expenses & Approvals (2 tables):**
   - `expenses` (`id`, `title`, `category`, `merchant`, `amount_cents`, `currency`, `status` [`submitted | awaiting_approval | approved | rejected | paid`], `incurred_on`, `notes`, `submitted_by_id` FK -> `auth_users.id` RESTRICT, `decided_by_id` nullable FK -> `auth_users.id` RESTRICT, `decided_at`, `decision_note`, `saga_correlation_id` unique nullable, `saga_completed_at` nullable, `source_import_key` unique nullable, `created_at`, `updated_at`) with **DB-level `CHECK` constraint** (`B5`): `CHECK (decided_by_id IS NULL OR decided_by_id <> submitted_by_id)` on both SQLite (`app__expenses_no_self_approval`) and PostgreSQL (`expenses_no_self_approval`).
   - `expense_approvals` (`id`, `expense_id` FK -> `expenses.id` CASCADE, `step`, `status`, `actor_user_id` nullable, `note`, `recorded_at`)
5. **Imports & Exports (3 tables):**
   - `import_batches` (`id`, `kind` [`invoices | expenses`], `file_name`, `raw_csv`, `status` [`queued | running | completed | completed_with_errors | failed`], `total_rows`, `processed_rows`, `imported_count`, `rejected_count`, `attempt_count`, `created_by_id` FK -> `auth_users.id` RESTRICT, `created_at`, `completed_at`)
   - `import_rows` (`batch_id` FK -> `import_batches.id` CASCADE, `row_number`, `status` [`imported | rejected`], `raw_line`, `error_message`, `entity_id`, `processed_at`; composite PK `(batch_id, row_number)`)
   - `export_jobs` (`id`, `kind` [`invoices | expenses | payments | audit_logs`], `status` [`queued | running | completed | failed`], `row_count`, `csv_content`, `error_message`, `created_by_id` FK -> `auth_users.id` RESTRICT, `created_at`, `completed_at`)
6. **Append-Only Audit Log (1 table + DB immutability triggers, `N2`, `N3`):**
   - `audit_logs` (`id`, `occurred_at`, `actor_user_id`, `actor_name`, `actor_email`, `action`, `entity_type`, `entity_id`, `summary`, `details_json`) — **zero** foreign keys (no cascade can touch it), **no** `updated_at`.
   - **SQLite `0001_init/migration.sql` triggers:**
     - `app__audit_logs_no_update` (`BEFORE UPDATE` -> `RAISE(ABORT, 'Audit log entries are immutable.')`)
     - `app__audit_logs_no_delete` (`BEFORE DELETE` -> `RAISE(ABORT, 'Audit log entries are immutable.')`)
     - `app__audit_logs_no_replace` (`BEFORE INSERT` `WHEN NEW.id IS NOT NULL AND EXISTS (SELECT 1 FROM app__audit_logs WHERE id = NEW.id)` -> `RAISE(ABORT, 'Audit log entries are immutable.')`, closing `INSERT OR REPLACE` bypass!).
   - **PostgreSQL `0001_init/migration.sql` triggers:**
     - `app.prevent_audit_log_mutation()` (`RAISE EXCEPTION 'Audit log entries are immutable.'`)
     - `audit_logs_immutable` (`BEFORE UPDATE OR DELETE ON app.audit_logs FOR EACH ROW`)
     - `audit_logs_no_truncate` (`BEFORE TRUNCATE ON app.audit_logs FOR EACH STATEMENT`)
   - Seeds insert into `audit_logs` ONLY with `onConflictDoNothing` (never `onConflictDoUpdate`).
   - `starter/README.md` notes that SQLite table-rebuild migrations drop triggers and must re-create them (`N3`); `finance-database_test.ts.template` asserts trigger existence and refusal of `UPDATE`, `DELETE`, `INSERT OR REPLACE` (SQLite) / `TRUNCATE` (PG 18).
7. **Outbound Webhooks (2 tables):**
   - `webhooks` (`id`, `name`, `url`, `secret`, `events_json`, `active`, `is_local_demo`, `created_by_id` FK -> `auth_users.id` RESTRICT, `created_at`, `updated_at`)
   - `webhook_deliveries` (`id`, `delivery_key` unique, `webhook_id` FK -> `webhooks.id` CASCADE, `event_type`, `payload_json`, `status` [`pending | sending | delivered | failed`], `attempts`, `last_status_code`, `last_error`, `signature_verified`, `lease_until` nullable, `next_attempt_at`, `delivered_at`, `created_at`)

*Count verification: `4 + 5 + 3 + 2 + 3 + 1 + 2 = 20 tables`.*

### D3 — Multi-Provider Better Auth Sign-In (3 Local-Ready Providers, Verified Linking, Rate Limits, `B2`, `B3`)
Three real Better Auth providers run out-of-the-box with zero external accounts and resolve into the exact same `auth_users` row and starter role permissions:
1. **Email code** (`createNetscriptEmailOtpPlugin`) -> 6-digit OTP to local `/inbox` in dev (SMTP in prod).
2. **Magic link** (`createNetscriptMagicLinkPlugin`, `dispatchMode: 'awaited'`, `confirmInterstitial: { origin: publicAppOrigin, pathname: '/sign-in/magic' }`):
   - **Public origin resolution (`B3`):** reads `PUBLIC_APP_URL` if set (must be valid `https:`, or `http:` on exact loopback); otherwise, ONLY when `isLocalInstallation(env)` is true (using the exact `isLocalInstallation` check from shared `mail.ts.template`: non-production, no `DENO_DEPLOYMENT_ID`, and all `NETSCRIPT_CORS_ORIGINS` are loopback), uses the first loopback origin in `NETSCRIPT_CORS_ORIGINS`. When neither is valid (e.g., production missing `PUBLIC_APP_URL`), magic-link request fails closed with `SERVICE_UNAVAILABLE` (`"PUBLIC_APP_URL is not configured for magic links."`).
   - **Scanner-safe fragment-to-POST flow (`B3`):** emailed URL carries `#token=<opaque>` in the fragment. `/sign-in/magic` renders a small Fresh island (`MagicLinkConfirm.tsx`) that reads `window.location.hash`, strips it from browser history via `history.replaceState`, populates a hidden `<input name="token">` in a same-origin `<form method="post" f-client-nav={false}>` with a "Complete sign-in" submit button (plus a visible token paste fallback if JS is disabled). `POST /sign-in/magic` enforces `refuseForeign(request)` (same-origin CSRF), calls `account.verifyMagicLink({ token })`, sets the HttpOnly session cookie, and redirects to `/overview`.
3. **Email & password** (`emailAndPassword: { enabled: true }`):
   - **Verified seeded accounts (`B2`):** `seed.ts` creates seeded demo passwords ONLY when `isLocalSeedEnv()` is true (refuses when `NODE_ENV === 'production' || DENO_ENV === 'production' || NETSCRIPT_ENV === 'production' || Boolean(DENO_DEPLOYMENT_ID) || Boolean(SMTP_HOST)` — regardless of `manual` vs `on-empty` mode!). Immediately after `/api/auth/sign-up/email` creates a seeded user's salted `scrypt` credential, `seed.ts` sets `auth_users.email_verified = true` so Better Auth 1.7.31's `revoke-unproven-account-access.mjs` NEVER deletes the credential account on subsequent Email OTP or Magic Link sign-in!
   - **Open password sign-up & invitation-claim guard (`B2`):** Password sign-up (`account.signUpPassword`) creates an account with `emailVerified: false` (it signs the user in to `/no-access` until verified/assigned). Pending `team_invitations` are auto-claimed **ONLY** when `auth_users.emailVerified === true` (after Email OTP or Magic Link verification, or for an already-verified account) — NEVER for an unverified password sign-up!
   - **Demo password hint:** `/sign-in` shows the seeded local demo password (`acme-demo-2026`) ONLY when `local === true` (same loopback + non-build gate as `/inbox`).
   - **Rate limits across every auth flow (`B2`):**
     - `code`: 5 / 15 min per email
     - `codeTry`: 10 / 15 min per email
     - `magicRequest`: 5 / 15 min per email
     - `magicVerify`: 10 / 15 min per caller/token-bucket
     - `passwordSignIn`: 10 / 15 min per email
     - `passwordSignUp`: 5 / 15 min per email
   - **4-step continuity proof:** both service/DB tests and `probe-finance.ts` prove `password -> email code -> magic link -> password` all succeed (`200`) for the same email, map to 1 `auth_users.id`, preserve the `credential` account, and retain identical roles!
- **External OAuth (`B3`):** Explicitly deferred to Deferred Scope (no internal `sign-in.internal` callback mismatch and zero unsafe `trustedProviders` bypass).

### D4 — Granular RBAC, Anti-Escalation Guards & Exhaustive Per-Procedure Test (`B1`, `N6`)
16 explicit permissions (`FinancePermissionSchema`):
`overview.read`, `invoices.read`, `invoices.write`, `expenses.read`, `expenses.submit`, `expenses.approve`, `payments.read`, `payments.write`, `imports.read`, `imports.run`, `exports.run`, `audit.read`, `team.read`, `roles.manage`, `webhooks.read`, `webhooks.manage`.

5 seeded roles:
- **Owner** (`slug: 'owner'`, `isSystem: true`): all 16 permissions. Immutable system role (cannot be edited or deleted).
- **Controller** (`slug: 'controller'`): all permissions except `roles.manage` and `webhooks.manage`.
- **Approver** (`slug: 'approver'`): `overview.read`, `invoices.read`, `expenses.read`, `expenses.submit`, `expenses.approve`, `payments.read`, `audit.read`.
- **Bookkeeper** (`slug: 'bookkeeper'`): `overview.read`, `invoices.read`, `invoices.write`, `expenses.read`, `expenses.submit`, `payments.read`, `payments.write`, `imports.read`, `imports.run`, `exports.run`.
- **Auditor** (`slug: 'auditor'`): `overview.read`, `invoices.read`, `expenses.read`, `payments.read`, `imports.read`, `exports.run`, `audit.read`, `team.read`, `webhooks.read`.

**Strict Cross-Domain & Privilege-Escalation Rules (`B1`):**
1. **Exports:** Creating (`exports.create`), viewing/downloading (`exports.get` / `exports.download`) an export of kind `K` requires **BOTH** `exports.run` AND the domain read permission for `K` (`invoices -> invoices.read`, `expenses -> expenses.read`, `payments -> payments.read`, `audit_logs -> audit.read`). `exports.list` requires `exports.run` and returns ONLY jobs whose `kind` matches a domain read permission held by the caller.
2. **Imports:** `imports.create` and `imports.retry` for kind `K` require **BOTH** `imports.run` AND the domain write permission for `K` (`invoices -> invoices.write`, `expenses -> expenses.submit`). `imports.list` and `imports.get` require `imports.read` and filter/guard by the kind's read permission (`invoices.read` / `expenses.read`).
3. **Overview (`reports.overview`):** Requires `overview.read`. `recentAudit` is populated ONLY when the caller ALSO holds `audit.read` (otherwise `null`); `pendingApprovals` is populated ONLY when the caller ALSO holds `expenses.read` (otherwise `null`).
4. **Role & Membership anti-escalation:**
   - Creating or updating a role (`roles.create`, `roles.update`, requiring `roles.manage`) refuses (`403 FORBIDDEN`) if any requested permission is not held by the calling actor.
   - Only a caller currently assigned the system `Owner` role may assign the `Owner` role, change the role of an existing `Owner`, remove an `Owner`, or invite someone as `Owner`.
   - Every membership/role mutation acquires the `organization_settings` lock row inside `inTx` and refuses any mutation that would leave `count(Owners) < 1`.
5. **Webhook secret reveal (`N7`):** `webhooks.revealSecret` requires `webhooks.manage` (`webhooks.read` only ever returns masked prefixes like `whsec_****1234`).

**Exhaustive `access_test.ts` (`B1`, `N6`):**
Dynamically discovers EVERY procedure in `FinanceContractV1` and enforces four closed procedure classes:
- `open` (`health.check`, `account.requestCode`, `account.signInCode`, `account.requestMagicLink`, `account.verifyMagicLink`, `account.signInPassword`, `account.signUpPassword`)
- `signedInOnly` (`account.get`, `account.signOut`) — `401` anonymous, `200` any signed-in user (including `noRole`), `403` internal
- `internal` (`internal.*` worker/saga endpoints) — `401` anonymous, `403` all human callers, `200` internal credential
- `permissioned` (every domain procedure) — `401` anonymous, `403` `noRole`, `403` member whose custom role grants *every permission except the required one*, `200` member whose role grants the required permission, `403` internal
PLUS dedicated bypass-regression tests covering every `B1` compound-permission and anti-escalation rule above!

### D5 — Transactional Audit Log Atomicity, Actor Semantics & Append-Only Enforcement (`N2`, `N3`, `N7`)
- Every mutating store operation executes `appendAuditInTx(d, ...)` inside the **exact same `inTx` transaction** as the domain mutation.
- **Audit actor semantics (`N7`):**
  - User HTTP mutations record the authenticated caller (`actorUserId`, `actorName`, `actorEmail`).
  - Worker-executed import row commits record the batch creator (`batch.createdById`), and if an import batch is retried by a different user, the retry event records the retrying user as actor and `retriedByUserId` in `details_json`.
  - Worker-executed saga advances record `actorUserId: 'system:worker'`, `actorName: 'Background worker'`, `actorEmail: 'worker@local.internal'` with `initiatorUserId` in `details_json`.
  - Secrets (webhook signing secrets, auth tokens, passwords) are **never** written into `audit_logs.details_json` (verified by test!).
- `AuditStore` exposes **only** `list(...)` and `appendInTx(d, ...)` — zero update/delete methods, zero update/delete contract routes, zero update/delete UI controls, plus DB triggers (`D2`).
- `finance-database_test.ts.template` proves on both SQLite & live PostgreSQL 18:
  1. Domain mutation + audit row commit together.
  2. Forced failure inside `inTx` (after domain insert, before/during audit insert) rolls back **both** rows (`0` partial state).
  3. Trigger existence + raw SQL refusal of `UPDATE`, `DELETE`, `INSERT OR REPLACE` (SQLite) / `TRUNCATE` (PG 18).

### D6 — Expense Approval State Machine, Pure Saga + Worker Orchestration, Recovery & Self-Approval Ban (`B5`, `N10`)
- **Explicit State Transitions (Compare-And-Set):**
  - `create / import` -> `submitted` (creates `expenses` + `expense_approvals(step='submitted')` + `audit_logs` + `webhook_deliveries('expense.submitted')` in one `inTx`, then enqueues `workers/jobs/expense-approval.ts`).
  - `submitted` -> `awaiting_approval`: internal `POST /finance/internal/expenses/{id}/advance` executes `UPDATE expenses SET status = 'awaiting_approval' WHERE id = ? AND status = 'submitted'`. If the expense is already `awaiting_approval | approved | rejected | paid`, it is an idempotent no-op returning the current status (never clobbering a decision!).
  - `submitted | awaiting_approval` -> `approved | rejected`: `POST /finance/expenses/{id}/decision` (requires `expenses.approve`):
    - **Self-approval ban (3 layers):** Domain check (`if (expense.submittedById === actor.id) throw FinanceForbiddenError(...)` -> HTTP `403`, even for Owners!), UI disables/hides decision buttons for the submitter with a clear notice, AND DB `CHECK (decided_by_id IS NULL OR decided_by_id <> submitted_by_id)` rejects raw SQL violations!
    - CAS `UPDATE expenses SET status = ?, decided_by_id = ?, decided_at = ?, decision_note = ? WHERE id = ? AND status IN ('submitted', 'awaiting_approval') AND submitted_by_id <> ?`. Already-decided expenses return `409 CONFLICT`.
    - Inside the same `inTx`: records `expense_approvals` step, writes `audit_logs`, and inserts deterministic `webhook_deliveries` (`expense.approved` or `expense.rejected`). Post-commit: enqueues `workers/jobs/expense-approval.ts` to finalize the saga and `deliver-webhook` for the webhook.
  - `approved` -> `paid`: ONLY via `payments.record` (`direction: 'outbound'`, requires `payments.write`), CAS `WHERE id = ? AND status = 'approved'`. Disbursing a `submitted`, `awaiting_approval`, `rejected`, or `paid` expense returns `409 CONFLICT`.
- **Pure Saga + Worker Orchestration (matching `shop/checkout`, `N10`):**
  - `sagas/expense-approval/expense-approval-saga.ts` (`defineSaga('expense-approval').durability('t1')`, `--saga-store-backend kv`) is a pure state machine (zero network/service calls):
    - `expense.submitted` -> `{ status: 'awaiting_approval', submittedAt }`
    - `expense.approved` -> `{ ...state, status: 'approved', decidedAt, outcome: 'approved' }` + `sagaComplete({ expenseId, outcome: 'approved' })`
    - `expense.rejected` -> `{ ...state, status: 'rejected', decidedAt, outcome: 'rejected' }` + `sagaComplete({ expenseId, outcome: 'rejected' })` (`N10`: normal rejection completes the saga cleanly with `outcome: 'rejected'`, never `sagaFail`).
  - `workers/jobs/expense-approval.ts` reads expense state from `finance` internal API, publishes idempotent events (`expense-${id}/${event}`) to `sagas-api`, calls `advance` when `submitted`, and calls `markSagaCompleted` once the saga reaches terminal `completed` state.
  - **Recovery schedule (`triggers/unfinished-approvals-schedule.ts`):** runs every minute (just like `shop/unfinished-checkouts.ts`), queries `POST /finance/internal/expenses/pending-saga` for expenses stuck in `submitted` or decided with `saga_completed_at IS NULL`, and enqueues `expense-approval` so no expense can ever stall after a post-commit enqueue failure!

### D7 — Worker-Backed Idempotent CSV Import & Export (`B1`, `B5`)
- **Import (`POST /finance/imports`, requires `imports.run` + `invoices.write` or `expenses.submit`):**
  - Bounds: `rawCsv <= 512 KB`, `<= 500` data rows (`bodyLimit` 1 MiB).
  - Creates `import_batches(status='queued')` + `audit_logs` in one `inTx`, enqueues `workers/jobs/import-records.ts`.
  - Worker claims batch, parses CSV via pure `services/finance/src/domain/csv.ts`, processes rows sequentially with `job.reportProgress`, calling `POST /finance/internal/imports/{batchId}/apply-row`:
    - **Valid invoice row:** inside `inTx`, checks `import_rows(batch_id, row_number)` and unique `invoices.source_import_key = 'import:${batchId}:row:${rowNumber}'`. If already `'imported'`, returns `{ outcome: 'already_imported' }` (zero duplicate invoice, zero duplicate audit row!). Otherwise inserts `invoices` + `invoice_lines` + `import_rows(status='imported', entity_id)` + `audit_logs` atomically.
    - **Valid expense row (`B5`):** same idempotency guard (`source_import_key`); inserts `expenses(status='submitted', submittedById=batch.createdById, sagaCorrelationId='expense-' + id)` + `expense_approvals(step='submitted')` + `import_rows(status='imported', entity_id)` + `audit_logs` + `webhook_deliveries('expense.submitted')` atomically, and worker enqueues `expense-approval` so imported expenses MUST go through approval!
    - **Invalid row:** records `import_rows(batch_id, row_number, status='rejected', raw_line, error_message)` idempotently (`ON CONFLICT (batch_id, row_number) DO UPDATE` only when not already `'imported'`).
  - Finalizes batch by recounting directly from `import_rows` (`importedCount`, `rejectedCount`, `processedRows`, `status: rejectedCount > 0 ? 'completed_with_errors' : 'completed'`) and creates one deterministic `webhook_deliveries('import.completed')` (`delivery_key = '${webhookId}:import.completed:import_batch:${batchId}:attempt:${attemptCount}'`).
  - **Retry (`POST /finance/imports/{batchId}/retry`, requires `imports.run` + kind write permission):** re-enqueues `import-records` for the same `batchId` -> valid rows stay stored **once**, rejected lines stay reported identically, and counts never double!
- **Export (`POST /finance/exports`, requires `exports.run` + kind read permission):**
  - Creates `export_jobs(status='queued')` + `audit_logs`, enqueues `workers/jobs/export-records.ts`, generates RFC-4180 CSV with formula-injection neutralization (prefixing leading `=`, `+`, `-`, `@`, `\t`, `\r` with `'`), stores completed CSV, serves download on `GET /finance/exports/{exportId}/download` (re-checking `exports.run` + kind read permission!).

### D8 — Outbound Webhooks (SSRF-Hardened, Lease-Based Single-Owner Retries, Canonical Local Receiver, `B4`, `B5`)
- **Single webhook emitter (`B5`):** Only the `finance` service writes `webhook_deliveries` rows inside domain `inTx` transactions using deterministic `delivery_key` (`ON CONFLICT DO NOTHING`), then triggers `deliver-webhook` post-commit.
- **Strict SSRF-safe URL policy (`B4`):**
  - Pure domain validator (`services/finance/src/domain/webhook-url.ts`) + DNS resolution check in `workers/jobs/deliver-webhook.ts`:
    - Requires `https:`, no username/password, refuses `localhost`, `.localhost`, `.local`, `.internal`, IP literals and DNS-resolved IPv4/IPv6 addresses in loopback (`127.0.0.0/8`, `::1`), RFC 1918 private (`10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16`), link-local (`169.254.0.0/16`, `fe80::/10`), CGNAT (`100.64.0.0/10`), unspecified (`0.0.0.0/8`, `::`), unique-local (`fc00::/7`), multicast, and IPv4-mapped IPv6 (`::ffff:...`).
    - Checked on `webhooks.create` / `webhooks.update` AND again after `Deno.resolveDns` right before `fetch` (`redirect: 'error'`, 10 s timeout).
    - **Single local-dev exemption:** Only the system-seeded `is_local_demo = true` subscription (`url = 'local://webhook-sink'`, cannot be created or retargeted by user API) is permitted to deliver to the local loopback receiver, and ONLY when `isLocalInstallation(env)` is true!
- **Single canonical local receiver path (`B4`):**
  - `POST /local-webhook-sink` and `GET /local-webhook-sink` on the `finance` service, strictly gated by loopback remoteAddr + loopback host + no `forwarded`/`x-forwarded-for`/`x-real-ip` + `isLocalInstallation(env)` (identical to `/inbox`).
  - `POST /local-webhook-sink` verifies `webhook-signature: v1=<hex>` against the local demo webhook secret, records up to 30 verified deliveries in memory, and returns `200 { verified: true }`.
  - Worker resolves `local://webhook-sink` via `getServiceUrl('finance') + '/local-webhook-sink'` when `isLocalDemo === true`.
- **Single-owner lease-based retries (`B4`):**
  - `workers/jobs/deliver-webhook.ts` declares `maxRetries: 0` (matching `webhook-delivery.stub.ts`).
  - Before sending, worker calls `POST /finance/internal/webhooks/deliveries/{id}/claim` which atomically transitions `status = 'pending' -> 'sending'` and sets `lease_until = now + 60_000` (only when `(status = 'pending' AND next_attempt_at <= now) OR (status = 'sending' AND lease_until <= now)`). If already leased/delivered, worker exits cleanly without sending!
  - After attempting HTTP delivery, worker calls `POST /finance/internal/webhooks/deliveries/{id}/result`: 2xx -> `delivered`; failure -> increments `attempts`, schedules `status = 'pending', lease_until = null, next_attempt_at = now + backoffMs(attempts)` up to 5 attempts, else `status = 'failed'`.
  - `triggers/retry-webhooks-schedule.ts` (every minute) calls `POST /finance/internal/webhooks/deliveries/due` and enqueues `deliver-webhook` ONLY for rows whose `next_attempt_at <= now` and lease is unheld/expired.

### D9 — All 8 Fresh UI Screens, Multi-Provider Sign-In, Theme-Only CSS (`--ns-*`) & 390 px / Dark Mode
- **Routes:**
  - Public/auth: `/sign-in` (tabs/sections for Email code, Magic link, and Email & password + local dev notice), `/sign-in/magic` (`MagicLinkConfirm.tsx` island reading `#token=` into same-origin POST form), `/sign-out`, `/inbox`, `/no-access`, `/health`.
  - Authenticated (`routes/(signed-in)/_middleware.ts`):
    1. `/overview` — Period picker (`30d` / `90d` / `180d`), 4 KPI `StatsGrid.Card`s (reporting currency `USD`, plus currency breakdown note if mixed currencies exist, `N5`), `@netscript/charts` (`ChartScope`, `OverTime` invoiced vs collected, `Share` expenses by category, `Ranking` top customers), pending approvals (only with `expenses.read`), recent audit activity (only with `audit.read`).
    2. `/invoices`, `/invoices/new`, `/invoices/[invoice]` — Filterable list (with derived `Overdue` badge, `N5`), create form, detail page (`DetailLayout`, `Facts`, line items, Issue / Void / Record payment actions).
    3. `/expenses`, `/expenses/new`, `/expenses/[expense]` — Filterable list, submit form, detail page with `Stepper` approval timeline + Approve/Reject forms (replaced by explicit notice when viewer is submitter).
    4. `/payments` — Payments ledger (inbound/outbound) + record payment form (only allowing issued invoices or approved expenses).
    5. `/imports`, `/imports/[batch]`, `/imports/exports/[exportId]/download` — CSV import form with sample valid+invalid CSV, `Progress` indicator, Retry button, per-line rejection table, and CSV export form + download link (permission-filtered).
    6. `/audit` — Read-only filterable audit ledger with explicit append-only notice and zero edit/delete controls.
    7. `/team` — Custom roles manager (create role with permission checkboxes limited to actor's permissions, edit/delete custom roles) + team members table (linked sign-in providers badges, role assignment form, invite form).
    8. `/webhooks` — Outbound endpoints list/form, masked secret + `webhooks.manage` reveal/rotate, delivery log with retry button, and local development receiver inspector panel with clear dev-mode notice.
- **Zero-copy Registry & `--ns-*` Styling (`lanes.md` Rule 3):**
  - Install standard registry items via `project.addComponents([['button-group', 'ButtonGroup'], ['item', 'Item'], ['facts', 'Facts'], ['stepper', 'Stepper'], ['price', 'Price']])`.
  - `finance.css` uses **only `--ns-*` design tokens** — zero hardcoded hex colors, zero fixed font families/sizes/radii, zero hand-drawn SVG charts.
- **Playwright Light/Dark/390 px Verification (`packages/cli/tests/starters/finance/browser.mjs`):**
  - Tests all 8 main screens in BOTH `light` and `dark` scheme at `1280x800` and `390x844`, asserting zero `pageerror`, HTTP 200, visible heading, `scrollWidth <= innerWidth`, rendered `@netscript/charts` elements, and dark/light computed background switch.

### D10 — CLI Integration, Slice-Ready Scaffolding & `showcase/database/` Grouping (`B6`)
- Register `FINANCE_STARTER` in `starters.ts`, `starter-registry.ts`, `scaffold-starter.ts`, `template-keys.ts` (spread into `manifest.ts`), `adapters/starters/finance/{scaffold-finance.ts,finance-files.ts,database-schema.ts}`, and `packages/cli/tests/starters/finance/rendered-finance.ts` **in S1** so every subsequent slice's gates run directly on real rendered/scaffolded output.
- Group starter DB concurrency tests under `packages/cli/e2e/src/application/gates/scaffold/showcase/database/{shop,assistant,analytics,finance}-database_test.ts.template` (updating `probe-database.ts` and `drizzle-starters-postgres_live_test.ts`).
- Register `SCAFFOLD.FINANCE` (`scaffold.finance`) in `cli-surface.ts`, `starter-suites.ts`, `registry.ts`, `suite-registry_test.ts`, and `.github/workflows/e2e-cli.yml` (with `FINANCE_BROWSER: '1'`).

## 3. Open-Decision Sweep

All decisions (including every Pass-1 finding `B1`–`B6` and `N1`–`N11`) are locked above with verified repo/runtime facts. **Zero** open decisions remain that could cause rework.

## 4. Commit Slices (`S1`–`S4`, All Slice Gates Executable in Order, `B6`)

| Slice | Scope & Files | What It Proves | Executable Slice Gates |
| --- | --- | --- | --- |
| **S1** | **CLI Registration + Drizzle Schema (20 Tables, SQLite & PG 18) + Contract + Domain + Application + Drizzle Stores + Multi-Provider Auth + Service Tests**<br>`starters.ts`, `starter-registry.ts`, `scaffold-starter.ts`, `manifest.ts`, `adapters/starters/finance/{database-schema.ts,finance-files.ts,scaffold-finance.ts}`, `assets/starters/finance/{template-keys.ts,database/seed.ts.template,service/**}` (contract, domain, application [9 files <= 12], adapters, multi-provider `sign-in.ts`, `routers/v1.ts`, `service.ts`, `main.ts`, `tests/*_test.ts` including exhaustive `access_test.ts` & `B1`–`B5` unit tests), `embedded.generated.ts`, `packages/cli/tests/starters/finance/{rendered-finance.ts,finance_starter_test.ts}`, `starter_test.ts` registry update. | `init --from finance` (SQLite & PG), `runKit` `no_changes` + 20-table parity + `audit_logs` triggers + `expenses` self-approval `CHECK`; exhaustive per-procedure RBAC + `B1` anti-escalation/compound-permission tests; `B2` password->OTP->magic-link->password continuity + unverified-invite guard + rate limits; `B4` webhook SSRF validator + lease claim; `B5` expense state CAS + self-approval refusal; idempotent CSV parser/import logic. | `deno task gen:assets-barrel`; `deno test -A packages/cli/src/public/features/init/starter_test.ts`; `deno test -A packages/cli/tests/starters/finance/finance_starter_test.ts` (runs generated `services/finance` test suite + SQLite/PG schema parity + incremental `db generate`). |
| **S2** | **Background Workers, Pure Expense-Approval Saga, Recovery Triggers, Idempotent Setup & Doctrine-Checked README**<br>`assets/starters/finance/{background/{services.ts,import-records.ts,export-records.ts,expense-approval.ts,expense-approval-saga.ts,expense-approval.config.ts,deliver-webhook.ts,unfinished-approvals-schedule.ts,retry-webhooks-schedule.ts}.template,setup.ts.template,README.md.template}`, `template-keys.ts`, `finance-files.ts`, `embedded.generated.ts`, `packages/cli/tests/starters/finance/jobs_test.ts`, `packages/cli/tests/starters/setup_test.ts` (add `finance`). | Pure saga state transitions (`sagaComplete` on approve & reject), worker orchestration + abort cancellation, SSRF-checked DNS-validated webhook delivery + lease claim/result, idempotent `import-records` & `export-records` jobs, idempotent SQLite/PG `starter/setup.ts`, Doctrine Ch. 12 `README.md`. | `deno task gen:assets-barrel`; `deno test -A packages/cli/tests/starters/finance/jobs_test.ts packages/cli/tests/starters/setup_test.ts packages/cli/tests/starters/finance/finance_starter_test.ts`; `deno task docs:copy packages/cli/src/kernel/assets/starters/finance/README.md.template`. |
| **S3** | **All 8 Fresh UI Screens, Multi-Provider Sign-In, Fragment-Safe Magic Link Island, Charts & Theme-Only `--ns-*` CSS**<br>`assets/starters/finance/app/` (`mark.svg`, `router.ts`, `finance.css`, `server/*`, `components/*`, `islands/{OverviewCharts.tsx,MagicLinkConfirm.tsx}`, `routes/**`), `template-keys.ts`, `finance-files.ts`, `scaffold-finance.ts`, `embedded.generated.ts`, `packages/cli/tests/starters/finance/browser.mjs`. | Complete SSR + progressive enhancement Fresh 2 UI for all 8 screens + multi-provider `/sign-in` & `/sign-in/magic`, zero hardcoded colors/corners/fonts/charts (`--ns-*` + `@netscript/charts` + registry components only), generated `apps/portal` strict type-check, `deno fmt --check .`, and production `vite` build. | `deno task gen:assets-barrel`; `deno test -A packages/cli/tests/starters/finance/finance_starter_test.ts` (includes `checkAppFormat`, `deno check`, `apps/portal` `deno task build`, and static Starter Check asserting zero hardcoded hex/fixed fonts in `finance.css`). |
| **S4** | **Showcase DB Grouping, `scaffold.finance` E2E Suite, Live PG 18 Suite, CI Wiring & Release-Gate Verification**<br>`e2e/src/application/gates/scaffold/showcase/database/{shop,assistant,analytics,finance}-database_test.ts.template`, `probe-database.ts`, `probe-finance.ts`, `e2e/src/domain/cli-surface.ts`, `e2e/suites/scaffold/starter-suites.ts`, `e2e/src/presentation/cli/suites/registry.ts`, `e2e/tests/presentation/suite-registry_test.ts`, `e2e/README.md`, `tests/starters/drizzle-starters-postgres_live_test.ts` (add `finance` + updated `showcase/database/` path), `.github/workflows/e2e-cli.yml`, regenerated barrels/publish-assets/export-corpus/aspire-manifest. | Full end-to-end runtime walkthrough (`scaffold.finance` + `FINANCE_BROWSER=1` Playwright light/dark/390 px across all 8 screens), live PG 18 verification across all 4 starters (including PG `audit_logs` `UPDATE`/`DELETE`/`TRUNCATE` triggers & `expenses` `CHECK` constraint), regression pass on `scaffold.runtime`, `scaffold.showcase`, `scaffold.assistant`, `scaffold.analytics`, and full Archetype 6 CLI/doctrine/JSR gates. | All gates in §6 below. |

## 5. Risk Register

| Risk | Likelihood | Impact | Mitigation |
| --- | --- | --- | --- |
| Better Auth `1.7.31` revokes credential account after OTP/magic-link (`B2`) | High if unverified | High | `seed.ts` sets `emailVerified = true` immediately on seeded accounts; full 4-step `password -> OTP -> magic link -> password` test proves credential survives across providers. |
| Permission bypass via compound endpoints (`exports`, `imports`, `overview`, `roles.manage`) (`B1`) | Medium | High | Compound permission checks + no-privilege-escalation rule + Owner-only lock row + explicit negative tests in `access_test.ts` and concurrent last-Owner race test in `finance-database_test.ts.template`. |
| Outbound webhook SSRF or duplicate retry delivery (`B4`) | Medium | High | Strict HTTPS-only non-private/non-loopback URL & DNS validator (exempting only system `is_local_demo` on loopback local installations) + atomic DB lease claim (`lease_until`) + `maxRetries: 0` worker job. |
| Stalled expense approval or self-approval bypass (`B5`) | Medium | High | CAS state transitions, 3-layer self-approval ban (UI + domain/service + DB `CHECK`), `unfinished-approvals-schedule.ts` recovery trigger, and imported expenses forced into `submitted` + saga. |
| Drizzle Kit `runKit` or SQLite/PG `audit_logs` triggers drift (`N2`, `N3`) | Low (empirically verified) | High | Verified `runKit` `no_changes` on SQLite & PG; `finance-database_test.ts.template` tests triggers live on both SQLite and PostgreSQL 18 (`UPDATE`, `DELETE`, `INSERT OR REPLACE` / `TRUNCATE`). |
| Moving `showcase/*-database_test.ts.template` breaks existing starters (`B6`) | Low | Medium | Update both callers (`probe-database.ts`, `drizzle-starters-postgres_live_test.ts`) and run all 4 starters in live PG 18 test + hosted/local `scaffold.showcase`, `scaffold.assistant`, `scaffold.analytics`, `scaffold.finance`, and `scaffold.runtime`. |
| CSS overflow or contrast issues at 390 px or dark mode | Medium | Medium | Strict `--ns-*` tokens only + Playwright `browser.mjs` asserting `scrollWidth <= innerWidth`, zero `pageerror`, and computed theme shift across all 8 screens at `390x844` and `1280x800`. |

## 6. Gate Set (Archetype 6 + Overlays + Release Gates) & Acceptance Mapping (`#3075`)

### 6.1 Required Archetype 6, Fitness & Release Gates (`B6`)
- **Static & Quality (`F-1`..`F-19`, `F-CLI-*`):**
  - `deno task quality:cli` (check, lint, fmt under `cli-quality.deno.json`)
  - `deno task quality:gate` (`quality:scan` + `arch:check` — verify `FAIL=0` and zero new `F-1`/`F-11`/`F-16` warnings on `packages/cli`)
  - `deno task check:assets-barrel`
  - `deno task check:publish-assets`
  - `deno task check:aspire-version-parity`
  - `deno task docs:copy packages/cli/src/kernel/assets/starters/finance/README.md.template` (`F-21` / `AP-27`, `N11`)
  - `deno task publish:dry-run` (`F-6` JSR publishability)
- **Unit & Integration:**
  - `deno test -A packages/cli/src/public/features/init/starter_test.ts`
  - `deno test -A packages/cli/tests/starters/finance/finance_starter_test.ts packages/cli/tests/starters/finance/jobs_test.ts packages/cli/tests/starters/setup_test.ts`
  - `deno test -A packages/cli/e2e/tests/presentation/suite-registry_test.ts`
  - Live PostgreSQL 18 across all 4 starters: `DRIZZLE_POSTGRES_URL=... deno test -A packages/cli/tests/starters/drizzle-starters-postgres_live_test.ts`
- **Release-Gate & E2E Runtime Suites (`.llm/harness/gates/release-gates.md`, `B6`):**
  - `FINANCE_BROWSER=1 deno task e2e:cli run scaffold.finance --cleanup --format pretty`
  - `deno task e2e:cli run scaffold.runtime --cleanup --format pretty` (required release-gate class because scaffold output changes)
  - Existing starter regression verification after `showcase/database/` move: `scaffold.showcase`, `scaffold.assistant`, and `scaffold.analytics` (proven via hosted `e2e-cli.yml` with `ci:full` label — and locally if needed).

### 6.2 Acceptance Mapping (`#3075`)

| #3075 Acceptance Box | Proving Artifact / Gate |
| --- | --- |
| 1. `init`, `deno task setup` and `deno task aspire:start` give a working application without an account at another provider. | `scaffold.finance` (`finance.init`, `finance.setup`, `finance.check`, `finance.build`, `finance.start`, `finance.walkthrough`) + `drizzle-starters-postgres_live_test.ts` (PG 18). |
| 2. A test for each service procedure proves that a user without the permission is refused. | Generated `services/finance/src/tests/access_test.ts` (dynamic discovery of every contract procedure + compound-permission & anti-escalation tests) executed in `finance_starter_test.ts`. |
| 3. A test proves that nobody can approve their own expense. | `services/finance/src/tests/expenses_test.ts` + `access_test.ts` + `showcase/database/finance-database_test.ts.template` (domain + service + DB `CHECK` constraint on SQLite & PG 18) + `probe-finance.ts`. |
| 4. A test proves that a change and its audit entry are stored together or not at all, and that the application has no way to edit an entry. | `showcase/database/finance-database_test.ts.template` (atomic commit + forced rollback + SQLite/PG trigger existence & `UPDATE`/`DELETE`/`INSERT OR REPLACE`/`TRUNCATE` refusal) + `access_test.ts` (zero update/delete audit procedures). |
| 5. An import with wrong lines stores the valid ones once and reports the others, also after a retry. | `services/finance/src/tests/imports_test.ts` + `showcase/database/finance-database_test.ts.template` (SQLite & PG 18 concurrent retry) + `jobs_test.ts` + `probe-finance.ts` (live worker import + retry + rejection report). |
| 6. The main screens work in light and dark mode and at 390 px width. | `packages/cli/tests/starters/finance/browser.mjs` (Playwright Chromium verifying all 8 screens in light + dark mode at `390x844` and `1280x800`) invoked via `FINANCE_BROWSER=1` in `scaffold.finance` locally and in hosted `e2e-cli.yml`. |
| 7. The end-to-end suite of the starter covers an invoice, an approval, a role change and an import. | `scaffold.finance` (`probe-finance.ts`) exercising multi-provider sign-in (`password -> OTP -> magic link -> password`), invoice create/issue/pay, expense submit + self-approval refusal + saga approval + payout, custom role create/assign/permission-check, CSV import+retry+rejection-report+export, audit log, and local signed webhook delivery. |

## 7. Deferred Scope (Explicit)

- **HR screens (employees, leave):** explicitly out of v1 scope per `#3075`.
- **Framework-wide organization/RBAC contracts (`#881`, `#884`, `#945`):** explicitly outside Epic `#3071`; `finance` uses starter-owned Drizzle RBAC tables in `spaces/app/schema.ts`.
- **External OAuth providers (GitHub / Google) (`B3`):** deferred because 3 local-ready Better Auth providers (Email code, Magic link, Email & password) already prove multi-provider identity & shared roles without requiring external accounts, public OAuth callback routes, or unsafe `trustedProviders` bypasses.
- **Landing page starter card (`apps/docs/landing/data/start.ts`, `N8`):** owned by the separate Landing lane (`lanes.md`); handoff note will be recorded in `lanes.md` upon merge.
- **Post-publish JSR smoke (`e2e-cli-prod`):** post-publish release gate executed only after the next package release cut.
