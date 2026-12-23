# Plan — Issue #3075 (`[starters S4] finance: invoices, approvals, roles and audit log`)

- **Run ID:** `starters-s4-finance`
- **Issue:** `Closes #3075` (`Part of #3071`, Milestone `33` `"Design System"`)
- **Base branch:** `next` (`c6b638a6b2fa305a6e1c57e4f821c7a09de8caf2`)
- **Feature branch:** `feat/starter-finance`

## 1. Archetype, Overlays, Doctrine & JSR Surface

- **Selected Archetype:** `ARCHETYPE-6-cli-tooling.md` (`packages/cli` ships the `netscript init --from finance` scaffold command, starter adapter, embedded template assets, and CLI E2E suite).
- **Scope Overlays:**
  - `SCOPE-service.md` — generated `services/finance` oRPC service, Drizzle adapters (SQLite + PostgreSQL 18), background workers (`import-records`, `export-records`, `expense-approval`, `deliver-webhook`), saga (`expense-approval-saga`), and trigger (`retry-webhooks-schedule`).
  - `SCOPE-frontend.md` — 8 generated Fresh 2 UI screens + multi-provider sign-in, local inbox, theme-only CSS (`--ns-*` roles only), `@netscript/charts`, and Playwright light/dark + 390 px responsive verification.
  - `SCOPE-docs.md` — generated `starter/README.md`, `apps/<app>/AGENTS.md` guidance, CLI E2E README entry, and user-facing UI/error/sample copy verified under Doctrine Chapter 12 (`deno task docs:copy`).
- **Current Doctrine Verdict (`packages/cli`):** Archetype 6 v2 layout (`FAIL=0` on `deno run --allow-read .llm/tools/fitness/check-doctrine.ts --root packages/cli`).
- **Known Architecture Debt Entries Checked (`.llm/harness/debt/arch-debt.md`):**
  - `cli-showcase-cardinality-2571` (`packages/cli/src/kernel/adapters` 19 children, `packages/cli/e2e/src/application/gates/scaffold` 97 children): **zero growth** — finance lives inside existing `adapters/starters/finance/` (9/12) and `gates/scaffold/showcase/` (11/12 after grouping `showcase/database/`).
  - `cli-frontend-handshake-929`: untouched files.
  - No new architecture debt entry required; minor pre-existing over-cap constant table edit (`e2e/src/domain/cli-surface.ts`, +~12 lines for `SCAFFOLD.FINANCE` & `GATE.FINANCE_*`) is tracked in `drift.md`.
- **Anti-Patterns in Scope:**
  - `AP-1` (Monolithic file): keep every new `.ts` file `<= 500` lines (domain files `<= 300`), keep `manifest.ts` delta to `+2` lines via `template-keys.ts`, and keep `starter_test.ts` delta minimal by placing finance scaffold tests under `packages/cli/tests/starters/finance/`.
  - `AP-3` (God interface): split finance service stores by cohesive domain port (`accounts`, `roles`, `invoices`, `expenses`, `payments`, `imports`, `audit`, `webhooks`, `reports`).
  - `AP-11` / `AP-12` / `AP-25`: inject `now: () => Date` and ports into all domain/application modules; keep env/clock/HTTP reads strictly at edge adapters (`main.ts`, `sign-in.ts`, `mail.ts`, worker jobs).
  - `AP-16`: template helper folder named `assets/starters/finance/app/server/` (never `lib/`) so `packages/cli` gains zero new `F-11` warnings.
  - `AP-18`: semantic assertions for schema parity, RBAC, saga, import idempotency, and HTML/browser checks; no giant snapshot dumps.
  - `AP-24`: register `FINANCE_STARTER` in `StarterRegistry` and `WRITERS` map (no tag `switch`).
  - `AP-26`: sample company is `Acme` with `owner@example.com` and invented team/vendor names; zero `Northwind` or private consumer references.
  - `AP-27`: `starter/README.md.template` and UI/error copy checked under Doctrine Chapter 12 and `deno task docs:copy`.
- **JSR-Audit Surface Scan (`packages/cli`):**
  - Only `packages/cli` is modified (plus `.github/workflows/e2e-cli.yml` and generated asset barrels).
  - Public export delta: `StarterId` union adds `'finance'` and `FINANCE_STARTER` is exported from `packages/cli/src/kernel/domain/scaffold/starters.ts` (explicitly typed `: Starter`, zero slow types).
  - All new templates compile into `packages/cli/src/kernel/assets/embedded.generated.ts` as plain string literals (no `with { type: 'text' }` attributes).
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
- Sample company: `Acme`, seeded owner `owner@example.com` (`Nora Lind`), plus seeded team accounts with distinct roles (`controller@acme.example`, `approver@acme.example`, `clerk@acme.example`, `auditor@acme.example`).

### D2 — Relational Drizzle Schema (SQLite & PostgreSQL 18) & Audit Immutability Triggers
18 tables inside `database/<engine>/spaces/app/schema.ts` (with `app__` prefix on SQLite and `pgSchema('app')` on PostgreSQL, generated strictly via `runKit`):

1. **Better Auth core (4 tables):** `auth_users`, `auth_sessions`, `auth_accounts`, `auth_verifications` (matching `analytics`/`shop`/`assistant` column-for-column).
2. **RBAC & Team (4 tables):**
   - `roles` (`id`, `slug` unique, `name` unique, `description`, `is_system`, `created_at`, `updated_at`)
   - `role_permissions` (`role_id` FK -> `roles.id` CASCADE, `permission` text; composite PK `(role_id, permission)`)
   - `team_members` (`user_id` PK & FK -> `auth_users.id` RESTRICT, `role_id` FK -> `roles.id` RESTRICT, `joined_at`, `updated_at`)
   - `team_invitations` (`id`, `email` unique, `role_id` FK -> `roles.id` RESTRICT, `invited_by_id` FK -> `auth_users.id` CASCADE, `expires_at`, `created_at`) — auto-claims on sign-in with matching verified email across any provider!
3. **Invoices & Payments (3 tables):**
   - `invoices` (`id`, `number` unique, `customer_name`, `customer_email`, `currency`, `status` [`draft | issued | paid | overdue | void`], `subtotal_cents`, `tax_cents`, `total_cents`, `paid_cents`, `issued_at`, `due_date`, `notes`, `source_import_key` unique nullable, `created_by_id` FK -> `auth_users.id` RESTRICT, `created_at`, `updated_at`)
   - `invoice_lines` (`id`, `invoice_id` FK -> `invoices.id` CASCADE, `position`, `description`, `quantity`, `unit_price_cents`, `line_total_cents`)
   - `payments` (`id`, `direction` [`inbound | outbound`], `invoice_id` nullable FK -> `invoices.id` RESTRICT, `expense_id` nullable FK -> `expenses.id` RESTRICT, `amount_cents`, `currency`, `method` [`bank_transfer | card | wire | check`], `reference`, `paid_at`, `recorded_by_id` FK -> `auth_users.id` RESTRICT, `created_at`)
4. **Expenses & Approvals (2 tables):**
   - `expenses` (`id`, `title`, `category`, `merchant`, `amount_cents`, `currency`, `status` [`submitted | awaiting_approval | approved | rejected | paid`], `incurred_on`, `notes`, `submitted_by_id` FK -> `auth_users.id` RESTRICT, `decided_by_id` nullable FK -> `auth_users.id` RESTRICT, `decided_at`, `decision_note`, `saga_correlation_id` unique nullable, `source_import_key` unique nullable, `created_at`, `updated_at`)
   - `expense_approvals` (`id`, `expense_id` FK -> `expenses.id` CASCADE, `step`, `status`, `actor_user_id` nullable, `note`, `recorded_at`) — saga step history visible on the expense detail screen.
5. **Imports & Exports (3 tables):**
   - `import_batches` (`id`, `kind` [`invoices | expenses`], `file_name`, `raw_csv`, `status` [`queued | running | completed | completed_with_errors | failed`], `total_rows`, `processed_rows`, `imported_count`, `rejected_count`, `attempt_count`, `created_by_id` FK -> `auth_users.id` RESTRICT, `created_at`, `completed_at`)
   - `import_rows` (`batch_id` FK -> `import_batches.id` CASCADE, `row_number`, `status` [`imported | rejected`], `raw_line`, `error_message`, `entity_id`, `processed_at`; composite PK `(batch_id, row_number)`)
   - `export_jobs` (`id`, `kind` [`invoices | expenses | payments | audit_logs`], `status` [`queued | running | completed | failed`], `row_count`, `csv_content`, `error_message`, `created_by_id` FK -> `auth_users.id` RESTRICT, `created_at`, `completed_at`)
6. **Append-Only Audit Log (1 table + DB immutability triggers):**
   - `audit_logs` (`id`, `occurred_at`, `actor_user_id`, `actor_name`, `actor_email`, `action`, `entity_type`, `entity_id`, `summary`, `details_json`) — **no** cascading foreign keys, **no** `updated_at`.
   - **SQLite `0001_init/migration.sql`:** appends `BEFORE UPDATE` and `BEFORE DELETE` triggers calling `SELECT RAISE(ABORT, 'Audit log entries are immutable.')`.
   - **PostgreSQL `0001_init/migration.sql`:** appends `app.prevent_audit_log_mutation()` trigger function and `BEFORE UPDATE OR DELETE` trigger raising `EXCEPTION 'Audit log entries are immutable.'`.
   - Both verified to preserve `runKit` `status === 'no_changes'` and live catalog parity.
7. **Outbound Webhooks (2 tables):**
   - `webhooks` (`id`, `name`, `url`, `secret`, `events_json`, `active`, `is_local_demo`, `created_by_id` FK -> `auth_users.id` RESTRICT, `created_at`, `updated_at`)
   - `webhook_deliveries` (`id`, `delivery_key` unique, `webhook_id` FK -> `webhooks.id` CASCADE, `event_type`, `payload_json`, `status` [`pending | delivered | failed`], `attempts`, `last_status_code`, `last_error`, `signature_verified`, `next_attempt_at`, `delivered_at`, `created_at`)

*(Total: 19 tables — 4 Better Auth + 4 RBAC + 3 Invoices/Payments + 2 Expenses/Approvals + 3 Imports/Exports + 1 Audit Log + 2 Webhooks; all counts asserted in parity tests.)*

### D3 — Multi-Provider Better Auth Sign-In (Zero External Account Required)
To fulfill *"Sign-in: several providers, to show how they work together with the same roles"* and Acceptance Box #1:
- **Better Auth instance** (`services/finance/src/adapters/sign-in.ts`) enables:
  1. **Email code** (`createNetscriptEmailOtpPlugin`) -> delivers 6-digit codes to local `/inbox` in dev (SMTP in prod).
  2. **Magic link** (`createNetscriptMagicLinkPlugin`, `dispatchMode: 'awaited'`, `confirmInterstitial` pointing at `/sign-in/magic`) -> delivers a one-click sign-in link to local `/inbox` in dev, confirmed via explicit POST on `/sign-in/magic` (never mutating on GET, scanner-safe).
  3. **Email & password** (`emailAndPassword: { enabled: true }`) -> supports signing in with password and registering/setting credentials; seeded sample users receive a documented local development password (`acme-demo-2026`, created via Better Auth's own `/api/auth/sign-up/email` in `seed.ts` when `NODE_ENV !== 'production'`, displayed in a local-only notice on `/sign-in` when `local === true`).
  4. **Optional External OAuth (config-driven)** -> when `GITHUB_CLIENT_ID`/`GITHUB_CLIENT_SECRET` or `GOOGLE_CLIENT_ID`/`GOOGLE_CLIENT_SECRET` are provided in env, `socialProviders` registers them with `account: { accountLinking: { enabled: true, trustedProviders: ['email-otp', 'google', 'github'] } }`; `/sign-in` lists configured providers and explicitly notes that external providers are optional and configured via environment variables.
- Every provider resolves to the **same `auth_users` row** (by verified email) and therefore inherits the **exact same `team_members` role & permissions**, plus auto-claims any pending `team_invitations` row on first sign-in.
- The Team & Roles screen shows each member's linked sign-in providers (from `auth_accounts.provider_id` + passwordless availability) to make multi-provider convergence directly visible.

### D4 — Granular RBAC & Exhaustive Per-Procedure Authorization
16 explicit permissions (`FinancePermissionSchema`):
`overview.read`, `invoices.read`, `invoices.write`, `expenses.read`, `expenses.submit`, `expenses.approve`, `payments.read`, `payments.write`, `imports.read`, `imports.run`, `exports.run`, `audit.read`, `team.read`, `roles.manage`, `webhooks.read`, `webhooks.manage`.

5 seeded roles:
- **Owner** (`slug: 'owner'`, `isSystem: true`): all 16 permissions (locked invariant: at least one Owner must remain on the team; Owner role cannot be deleted or stripped of `roles.manage`).
- **Controller** (`slug: 'controller'`): all permissions except `roles.manage` and `webhooks.manage`.
- **Approver** (`slug: 'approver'`): `overview.read`, `invoices.read`, `expenses.read`, `expenses.submit`, `expenses.approve`, `payments.read`, `audit.read`.
- **Bookkeeper** (`slug: 'bookkeeper'`): `overview.read`, `invoices.read`, `invoices.write`, `expenses.read`, `expenses.submit`, `payments.read`, `payments.write`, `imports.read`, `imports.run`, `exports.run`.
- **Auditor** (`slug: 'auditor'`): `overview.read`, `invoices.read`, `expenses.read`, `payments.read`, `imports.read`, `exports.run`, `audit.read`, `team.read`, `webhooks.read`.

Every non-open/non-internal procedure in `FinanceContractV1` maps to an explicit `FinancePermission` enforced by `requirePermission(context, permission, errors)` in `services/finance/src/routers/v1.ts`, returning HTTP `403 FORBIDDEN` with `{ requiredPermission }` when missing (and `401` when unauthenticated; `403` when an internal worker token calls a user procedure or a user calls an internal worker procedure).

`services/finance/src/access_test.ts` dynamically discovers **every procedure** in `FinanceContractV1` (via `discoverContractProcedures`) and asserts for every permission-guarded procedure that:
- `anonymous` -> `401`,
- `noRole` (signed-in user without team membership) -> `403`,
- `lacksPermission` (signed-in member whose custom role grants *every permission except the one required by that procedure*) -> `403`,
- `hasPermission` (signed-in member whose role grants the required permission) -> `200`,
- `internal` -> `403` (and `200` only on `internal.*` procedures).

This directly and exhaustively proves Acceptance Box #2.

### D5 — Transactional Audit Log Atomicity & Append-Only Guarantee
- A dedicated helper `recordAudit(d, entry)` runs strictly inside the caller's `inTx(database, async (d) => { ... })` transaction for every mutating store operation.
- The `AuditStore` port exposes **only** `list(...)` and `appendInTx(d, ...)` — zero `update` or `delete` methods exist anywhere in domain, application, store adapters, routers, contract, or UI.
- Both unit/store tests and `finance-database_test.ts.template` (executed on both SQLite and live PostgreSQL 18) prove:
  1. Every domain mutation commits both the entity row and its `audit_logs` entry atomically with exact `actorUserId`, `action`, `entityType`, `entityId`, and timestamp.
  2. When a simulated failure occurs inside the transaction after the domain write (before/during the audit insert) OR when the domain write throws after an audit insert, **neither** the domain change nor the audit entry persists (`0` partial commits).
  3. Contract discovery asserts **zero** `PUT`/`PATCH`/`DELETE` routes exist on `/finance/audit*`, and raw SQL `UPDATE` and `DELETE` against `audit_logs` are rejected by the database immutability trigger on both SQLite and PostgreSQL 18!

This directly proves Acceptance Box #4.

### D6 — Expense Approval Saga & Self-Approval Ban
- Submitting an expense (`POST /finance/expenses`) creates the expense (`status: 'submitted'`) + transactional audit entry + initial `expense_approvals` record + enqueues `workers/jobs/expense-approval.ts`.
- `sagas/expense-approval/expense-approval-saga.ts` (`defineSaga('expense-approval').durability('t1')`, `--saga-store-backend kv`) tracks deterministic transitions:
  - `expense.submitted` -> state `awaiting_approval` (notifies service internal endpoint `POST /finance/internal/expenses/{id}/advance` to move `submitted -> awaiting_approval` and queue `expense.submitted` webhook).
  - `expense.approved` -> state `approved` (`sagaComplete`, notifies service to emit `expense.approved` webhook and record saga completion step).
  - `expense.rejected` -> state `rejected` (`sagaFail`, notifies service to emit `expense.rejected` webhook and record saga rejection step).
- Decision endpoint (`POST /finance/expenses/{expenseId}/decision`, requiring `expenses.approve`):
  - **Self-approval ban (domain + application + DB guard):** if `expense.submittedById === actor.id`, immediately throws `FinanceForbiddenError('You cannot approve or reject your own expense.')` -> HTTP `403 FORBIDDEN` (even if the caller is an `Owner` with all 16 permissions!).
  - Valid decision by a different authorized user updates status (`approved` or `rejected`), writes `expense_approvals` step + `audit_logs` entry in one transaction, and signals the saga/worker to publish `expense.approved` / `expense.rejected` to the saga instance and enqueue outbound webhook deliveries!
  - Deciding an already-decided expense returns `409 CONFLICT` (idempotent/once-only decision).

This directly proves Acceptance Box #3.

### D7 — Worker-Backed Idempotent CSV Import & Export
- **Import (`POST /finance/imports`, permission `imports.run`):**
  - Accepts `{ kind: 'invoices' | 'expenses', fileName, csv }` (bounded size <= 512 KB, <= 500 rows).
  - Creates `import_batches` row (`status: 'queued'`) + transactional audit entry, enqueues `workers/jobs/import-records.ts` with `{ batchId }`.
  - Worker job calls internal endpoints to claim the batch (`running`, increments `attempt_count`), parses CSV lines via shared pure domain parser (`services/finance/src/domain/csv.ts`), processes rows in deterministic order, reporting progress (`job.reportProgress`), and calls `POST /finance/internal/imports/{batchId}/apply-row`:
    - Valid row: inside one transaction, checks `import_rows(batch_id, row_number)` and `source_import_key = 'import:${batchId}:row:${rowNumber}'`. If already `'imported'`, returns `{ outcome: 'already_imported' }` without creating a duplicate invoice/expense or duplicate audit entry! Otherwise inserts invoice (with single line item) or expense + `import_rows(status='imported', entity_id=...)` + `audit_logs` atomically.
    - Invalid row (e.g. negative/zero amount, invalid email/date/currency, missing required columns): upserts `import_rows(batch_id, row_number, status='rejected', error_message=...)` with exact line number and human-readable reason.
  - Finalizes batch (`completed` or `completed_with_errors`, accurate counts computed directly from `import_rows` so retries NEVER double-count!) + queues `import.completed` webhook.
  - **Retry (`POST /finance/imports/{batchId}/retry`, permission `imports.run`):** re-enqueues `import-records` for the same `batchId` -> valid rows stay stored **once**, rejected lines stay reported identically!
- **Export (`POST /finance/exports`, permission `exports.run`):**
  - Creates `export_jobs` row (`queued`) + audit entry, enqueues `workers/jobs/export-records.ts`, generates RFC-4180 CSV (neutralizing leading `=`, `+`, `-`, `@` formula cells with a leading `'`), stores result (`completed`, `row_count`), and serves authenticated download via `GET /finance/exports/{exportId}/download` (and Fresh route `/imports/exports/[exportId]/download`).

This directly proves Acceptance Box #5.

### D8 — Outbound Webhooks + Local Development Sink + Retry Trigger
- Subscriptions managed on `/webhooks` (`webhooks.read` / `webhooks.manage`), with per-endpoint HMAC-SHA256 signing secret (secret shown masked by default with reveal/rotate action; never logged).
- Domain mutations (`invoice.issued`, `invoice.paid`, `expense.submitted`, `expense.approved`, `expense.rejected`, `payment.recorded`, `role.updated`, `import.completed`) create `webhook_deliveries` rows (`status: 'pending'`, unique `delivery_key`) and enqueue `workers/jobs/deliver-webhook.ts`.
- `workers/jobs/deliver-webhook.ts`:
  - Signs raw JSON body with HMAC-SHA256: `v1=<hex>` over `${timestamp}.${deliveryKey}.${body}` (`webhook-id`, `webhook-timestamp`, `webhook-signature`, `idempotency-key`), matching NetScript's outbound webhook convention.
  - Refuses non-`http:`/`https:` URLs, applies a 10-second timeout + `redirect: 'error'`, records HTTP status, attempt count, and outcome back to the service (`POST /finance/internal/webhooks/deliveries/{id}/result`).
  - `triggers/retry-webhooks-schedule.ts` runs every minute to pick up any `pending` / retryable `failed` deliveries (up to 5 attempts with exponential backoff).
- **Local replacement (zero external account):**
  - Seeded subscription `"Local webhook receiver (development)"` targets `http://127.0.0.1:<app-or-service-port>/webhooks/local-sink` (resolved dynamically from the running finance service URL `/local-webhook-sink` when `NODE_ENV !== 'production'`, strictly gated to loopback + non-production just like `/inbox`!).
  - The service's `/local-webhook-sink` verifies the HMAC-SHA256 signature using the active local webhook's secret, stores the last 30 received verified deliveries in memory (accessible via `GET /local-webhook-sink` on loopback in dev), and the `/webhooks` screen shows a clear `InlineNotice` ("During development, deliveries go to the local receiver on this computer so you need no external webhook service") alongside the verified received payloads!

### D9 — All 8 Fresh UI Screens, Theme-Only CSS (`--ns-*`), Charts & 390 px / Dark Mode
- **Routes (all behind `routes/(signed-in)/_middleware.ts` except `/sign-in`, `/sign-in/magic`, `/sign-out`, `/inbox`, `/no-access`, `/health`):**
  1. `/overview` — Overview (period selector `30d`/`90d`/`180d`, 4 `StatsGrid.Card` KPIs, `@netscript/charts` `OverTime` cashflow chart, `Share` expense category breakdown, `Ranking` top customers/categories, pending approvals & recent audit feed).
  2. `/invoices`, `/invoices/new`, `/invoices/[invoice]` — Invoices list with `FilterForm`, create invoice form, detail view with `DetailLayout` + `Facts` + line items + Issue/Void/Record payment actions.
  3. `/expenses`, `/expenses/new`, `/expenses/[expense]` — Expenses & approvals list, submit expense form, detail view with `Stepper` approval saga timeline + Approve/Reject forms (explicitly disabled/replaced with clear notice when viewer is the submitter).
  4. `/payments` — Payments ledger (inbound invoice payments + outbound expense payouts) + record payment form.
  5. `/imports`, `/imports/[batch]`, `/imports/exports/[exportId]/download` — CSV import uploader/editor with one-click sample CSV, live progress (`Progress`), Retry button, per-line rejection report table, and CSV export jobs list + download.
  6. `/audit` — Read-only filterable audit ledger (`action`, `entityType`, search) with explicit append-only notice and zero edit/delete controls.
  7. `/team` — Custom roles catalog (create role with permission checkboxes, edit permissions, delete unused custom role) + team members table (linked providers badges, assign role form, invite member form).
  8. `/webhooks` — Webhook endpoint list & create/toggle/test-event forms, delivery log table with retry button, and local development receiver inspector panel.
- **Registry Components & Styling (`lanes.md` Rule 3):**
  - Install only standard registry items via `project.addComponents([['button-group', 'ButtonGroup'], ['item', 'Item'], ['facts', 'Facts'], ['stepper', 'Stepper'], ['price', 'Price']])` plus the default app UI exports.
  - `finance.css` uses **exclusively `--ns-*` tokens** (`var(--ns-space-*)`, `var(--ns-radius-*)`, `var(--ns-border)`, `var(--ns-card)`, `var(--ns-fg)`, `var(--ns-muted-fg)`, `var(--ns-primary)`, `var(--ns-success)`, `var(--ns-destructive)`, `var(--ns-text-*)`, `var(--ns-font-*)`) — zero hardcoded hex colors, zero hardcoded font families, zero duplicated component CSS, zero custom SVG charts.
  - Responsive CSS rules ensure tables scroll cleanly or collapse gracefully (`min-width: 0`, flex-wrap action bars, single-column grids at `<= 48rem`), guaranteeing `document.documentElement.scrollWidth <= window.innerWidth` at **390 px** in both **light** and **dark** modes!
- **Playwright Light/Dark/390 px Verification (`packages/cli/tests/starters/finance/browser.mjs`):**
  - Launches headless Chromium (`tools/fresh-ui-browser`), signs in, toggles both `light` and `dark` scheme (`data-scheme` / theme toggle), visits all 8 main screens at desktop (`1280x800`) AND mobile (`390x844`), asserts:
    - zero uncaught `pageerror`,
    - HTTP 200 & main heading visible on all 8 screens,
    - `document.documentElement.scrollWidth <= window.innerWidth` at `390x844` in both light & dark mode,
    - charts render (`data-chart="axes"`, `data-chart="share"`) with non-zero bounding boxes,
    - dark mode actually switches computed surface background color cleanly vs light mode.

### D10 — CLI Integration, E2E Suite & Live PG 18
- Register `FINANCE_STARTER` in `starters.ts`, `starter-registry.ts`, `scaffold-starter.ts`.
- Add `FINANCE_TEMPLATE_KEYS` in `packages/cli/src/kernel/assets/starters/finance/template-keys.ts` and spread into `manifest.ts`.
- Group starter DB concurrency tests under `packages/cli/e2e/src/application/gates/scaffold/showcase/database/{shop,assistant,analytics,finance}-database_test.ts.template` (updating `probe-database.ts` and `drizzle-starters-postgres_live_test.ts`) to keep `showcase/` at 11 immediate children (`<= 12`).
- Register `SCAFFOLD.FINANCE` (`scaffold.finance`) in `cli-surface.ts`, `starter-suites.ts`, `registry.ts`, `suite-registry_test.ts`, and `.github/workflows/e2e-cli.yml` (with `FINANCE_BROWSER: '1'` right after `scaffold.analytics`).
- Add `'finance'` to `packages/cli/tests/starters/setup_test.ts` and `packages/cli/tests/starters/drizzle-starters-postgres_live_test.ts`.
- Add rendered unit & job tests under `packages/cli/tests/starters/finance/` (`rendered-finance.ts`, `finance_starter_test.ts`, `jobs_test.ts`, `browser.mjs`).

## 3. Open-Decision Sweep

All decisions are resolved above. **Zero** open decisions remain that could cause rework:
- Single-company vs multi-workspace URL structure -> **Resolved (D9):** single back-office company (`Acme`) under clean top-level routes (`/overview`, `/invoices`, `/expenses`, `/payments`, `/imports`, `/audit`, `/team`, `/webhooks`) matching `assistant` and keeping 390 px navigation crisp.
- Framework `#881`/`#884` dependency -> **Resolved (D2 / Research §2):** starter owns its Drizzle RBAC tables in `spaces/app/schema.ts`, explicitly allowed by Epic `#3071`.
- Saga store backend -> **Resolved (D6):** `--saga-store-backend kv` (matching `shop`), supporting both SQLite and PostgreSQL without extra DB spaces.
- Local webhook delivery without external service -> **Resolved (D8):** loopback-only dev receiver `/local-webhook-sink` on the service + HMAC verification + visible dev notice on `/webhooks`.

## 4. Commit Slices

| Slice | Scope & Files | What It Proves | Verification Gates |
| --- | --- | --- | --- |
| **S1** | **Drizzle Schema (SQLite + PG 18), Contract, Domain, Application, Drizzle Stores & Service Unit Tests**<br>`packages/cli/src/kernel/adapters/starters/finance/database-schema.ts`, `packages/cli/src/kernel/assets/starters/finance/{database/,service/}` (contract, domain money/csv/rbac/invoice/expense/webhook, application use cases, Drizzle adapters, multi-provider Better Auth `sign-in.ts`, `main.ts`, `service.ts`, `routers/v1.ts`, `access_test.ts`, domain & application unit tests). | Valid Drizzle schemas (`runKit` `no_changes`) for SQLite & PG 18 with DB-level `audit_logs` immutability triggers; exhaustive per-procedure RBAC refusal; self-approval ban; transactional audit atomicity; idempotent CSV import retry; multi-provider Better Auth sharing one user/role. | Generated schema `runKit` check; `deno check`; `services/finance` unit test suite (`access_test.ts`, `domain/*_test.ts`, `application/*_test.ts`). |
| **S2** | **Background Workers, Expense Approval Saga, Retry Trigger & Setup Script**<br>`packages/cli/src/kernel/assets/starters/finance/{background/,setup.ts.template,README.md.template}` (`services.ts`, `import-records.ts`, `export-records.ts`, `expense-approval.ts`, `expense-approval-saga.ts`, `expense-approval.config.ts`, `deliver-webhook.ts`, `retry-webhooks-schedule.ts`). | Durable CSV import/export workers with progress & idempotency, expense approval saga transitions, signed outbound webhook delivery + retry schedule, idempotent `starter/setup.ts`, Doctrine Ch. 12 compliant `README.md.template`. | `packages/cli/tests/starters/finance/jobs_test.ts`; `packages/cli/tests/starters/setup_test.ts`; `deno task docs:copy` on `README.md.template`. |
| **S3** | **All 8 Fresh UI Screens, Multi-Provider Sign-In, Charts & Theme-Only CSS**<br>`packages/cli/src/kernel/assets/starters/finance/app/` (`router.ts`, `mark.svg`, `finance.css`, `server/*`, `components/*`, `islands/*`, `routes/*`). | Complete SSR + progressive enhancement Fresh 2 UI for all 8 screens + multi-provider sign-in & local inbox, zero hardcoded colors/corners/fonts/charts (`--ns-*` + `@netscript/charts` + registry components only), light/dark + 390 px responsive layout. | Generated `apps/<app>` `deno check`, `deno fmt --check .`, `deno task build`, and Playwright light/dark/390 px check (`browser.mjs`). |
| **S4** | **CLI Registration, Embedded Assets, Showcase DB Grouping, E2E Suite, Live PG 18 & CI Wiring**<br>`starters.ts`, `starter-registry.ts`, `scaffold-starter.ts`, `adapters/starters/finance/{scaffold-finance.ts,finance-files.ts}`, `assets/starters/finance/template-keys.ts`, `manifest.ts`, `embedded.generated.ts`, `e2e/.../{cli-surface.ts,starter-suites.ts,registry.ts,suite-registry_test.ts,showcase/probe-finance.ts,showcase/database/*-database_test.ts.template}`, `tests/starters/{setup_test.ts,drizzle-starters-postgres_live_test.ts,finance/*}`, `.github/workflows/e2e-cli.yml`, regenerated barrels/manifests. | Full end-to-end proof across SQLite (`scaffold.finance` + `browser.mjs`), live PostgreSQL 18 (`drizzle-starters-postgres_live_test.ts`), CLI quality/doctrine/assets/publish gates, and all 7 acceptance checkboxes of `#3075`. | `starter_test.ts`, `finance_starter_test.ts`, `setup_test.ts`, `suite-registry_test.ts`, live PG 18 `drizzle-starters-postgres_live_test.ts`, `deno task e2e:cli run scaffold.finance --cleanup --format pretty` (with `FINANCE_BROWSER=1`), `deno task quality:cli`, `deno task quality:gate`, `deno task check:assets-barrel`, `deno task check:publish-assets`, `deno task check:aspire-version-parity`, `deno task docs:copy`, `deno task publish:dry-run`. |

## 5. Risk Register

| Risk | Likelihood | Impact | Mitigation |
| --- | --- | --- | --- |
| Drizzle Kit `runKit` or `db check --live` rejects custom `audit_logs` triggers | Low (already empirically verified `no_changes`) | High | Already tested on SQLite & PG 18 `runKit`; additionally verified live via `finance_starter_test.ts` (SQLite) and `drizzle-starters-postgres_live_test.ts` (PG 18) with real `UPDATE`/`DELETE` attempts asserting refusal. |
| Better Auth `magicLink` or `emailAndPassword` breaks shared sign-in cookie or session refresh | Medium | High | Already verified live on Better Auth `1.7.31` + Drizzle SQLite (`1` user row shared across all 3 providers); covered by both service unit tests and live E2E `probe-finance.ts` testing all 3 sign-in flows. |
| Worker/saga race during E2E walkthrough (`import-records` or `expense-approval` saga) | Medium | Medium | Every worker/saga step uses deterministic idempotency keys (`import:${batchId}:row:${rowNumber}`, `expense-${expenseId}/${event}`), polling `eventually()` in `probe-finance.ts`, and real concurrency stress tests in `finance-database_test.ts.template`. |
| CSS overflow or contrast regression at 390 px or dark mode | Medium | Medium | Strict `--ns-*` token usage only (no fixed colors/sizes), `min-width: 0` + responsive table wrapping, and automated Playwright Chromium check across all 8 screens at `390x844` and `1280x800` in both light and dark modes. |
| Adding templates increases `packages/cli` doctrine warnings (F-1/F-11/F-16) | Medium | Medium | `template-keys.ts` keeps `manifest.ts` flat, `app/server/` avoids `AP-16/F-11`, `showcase/database/` keeps `showcase/` <= 12, `tests/starters/finance/` keeps `tests/` unchanged, and `deno task arch:check` is gated before IMPL-EVAL. |
| Generated app formatting fails `checkAppFormat` (`deno fmt --check .`) | Medium | Low | Format every template cleanly (matching Fresh app `deno.json` fmt rules) and run `checkAppFormat` inside `finance_starter_test.ts` on every edit. |

## 6. Gate Matrix & Acceptance Mapping (`#3075`)

| #3075 Acceptance Box | Proving Artifact / Gate |
| --- | --- |
| 1. `init`, `deno task setup` and `deno task aspire:start` give a working application without an account at another provider. | `deno task e2e:cli run scaffold.finance --cleanup --format pretty` (`finance.init`, `finance.setup`, `finance.check`, `finance.build`, `finance.start`, `finance.walkthrough`) + `drizzle-starters-postgres_live_test.ts` (PG 18). |
| 2. A test for each service procedure proves that a user without the permission is refused. | Generated `services/finance/src/access_test.ts` (dynamic contract procedure discovery verifying every procedure returns `403` when caller lacks its specific permission) executed in `finance_starter_test.ts`. |
| 3. A test proves that nobody can approve their own expense. | `services/finance/src/application/expenses_test.ts` + `access_test.ts` + `finance-database_test.ts.template` (SQLite & PG 18) + `probe-finance.ts` (live HTTP self-approval refusal even as Owner). |
| 4. A test proves that a change and its audit entry are stored together or not at all, and that the application has no way to edit an entry. | `finance-database_test.ts.template` (atomic commit + forced rollback proving 0 partial writes + raw SQL `UPDATE`/`DELETE` trigger refusal on SQLite & live PG 18) + `access_test.ts` (contract audit proving zero update/delete audit procedures). |
| 5. An import with wrong lines stores the valid ones once and reports the others, also after a retry. | `services/finance/src/application/imports_test.ts` + `finance-database_test.ts.template` (SQLite & PG 18 concurrent retry) + `jobs_test.ts` + `probe-finance.ts` (live worker import + retry). |
| 6. The main screens work in light and dark mode and at 390 px width. | `packages/cli/tests/starters/finance/browser.mjs` (Playwright Chromium verifying all 8 screens in light + dark mode at `390x844` and `1280x800`, zero horizontal overflow, zero `pageerror`, charts visible) invoked by `probe-finance.ts` under `FINANCE_BROWSER=1` locally and in hosted `e2e-cli.yml`. |
| 7. The end-to-end suite of the starter covers an invoice, an approval, a role change and an import. | `packages/cli/e2e/suites/scaffold/starter-suites.ts` (`scaffold.finance`) + `probe-finance.ts` covering invoice create/issue/pay, expense submit/self-approval-refusal/saga-approval, custom role create/assign/permission-check, CSV import+retry+rejection-report+export, audit log, and local signed webhook delivery. |

## 7. Deferred Scope (Explicit)

- HR screens (employees, leave) — explicitly out of v1 scope per `#3075`.
- Framework-wide organization/RBAC contracts (`#881`, `#884`, `#945`) — explicitly outside Epic `#3071`; `finance` uses starter-owned Drizzle RBAC tables in `spaces/app/schema.ts`.
- Production external OAuth credentials / SMTP / external webhook receivers — config-driven via env vars (`SMTP_HOST`, `GITHUB_CLIENT_ID`, `GOOGLE_CLIENT_ID`, user-added webhook URLs), never required for first run.
