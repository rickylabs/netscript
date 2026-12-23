# Worklog — Issue #3075 (`[starters S4] finance`)

## 2026-12-23 — Research & Plan Bootstrap
- Checked out clean branch `feat/starter-finance` from `origin/next` (`c6b638a6b2fa305a6e1c57e4f821c7a09de8caf2`).
- Opened Draft PR `#3242` (`Closes #3075`, `Part of #3071`, `--base next`, Milestone `33`) at `f0a57f43e`.
- Dispatched Plan-Gate Pass 1 to Claude Opus 5.6 (`xhigh`).

## 2026-12-23 — Plan-Gate Pass 1 Remediation (Pass 2 Ready)
- Claude Opus 5.6 (`xhigh`) returned **`[PHASE: PLAN-EVAL] [VERDICT: CHANGES_REQUIRED]`** with 6 blocking findings (`B1`–`B6`) and 11 non-blocking suggestions (`N1`–`N11`).
- Empirically verified Drizzle `check()` self-approval constraint (`app__expenses_no_self_approval`) and SQLite `BEFORE INSERT` guard against `INSERT OR REPLACE` on `app__audit_logs` (`runKit` = `no_changes`, both constraints verified live on `node:sqlite`).
- Remediated ALL 6 blocking findings (`B1`–`B6`) and ALL 11 non-blocking suggestions (`N1`–`N11`) across `research.md`, `plan.md`, and `drift.md`:
  - `B1`: Compound read/write permission checks for exports/imports, gated overview audit/approval panels, no-privilege-escalation + Owner-only boundary, serialized `organization_settings` lock row for last-Owner concurrency, and negative tests in `access_test.ts`.
  - `B2`: Verified seeded users (`emailVerified: true`), strict local-only demo password gating (matching `isLocalInstallation`), rate limits on all 6 auth flows, unverified password sign-up never claims invitations, and 4-step `password -> OTP -> magic link -> password` continuity proof.
  - `B3`: Deferred external OAuth explicitly (removed unsafe `trustedProviders`), locked `PUBLIC_APP_URL` / local loopback origin resolution, and specified scanner-safe `/sign-in/magic` fragment-to-POST island (`MagicLinkConfirm.tsx`) + same-origin CSRF check.
  - `B4`: Strict HTTPS + non-private/non-loopback SSRF URL & DNS validator (exempting only system `is_local_demo` on local installations), single canonical `/local-webhook-sink` path, and lease-based single-owner retry (`lease_until` + `maxRetries: 0`).
  - `B5`: Explicit CAS expense state machine, pure `expense-approval` saga (`sagaComplete` on approve & reject) + worker orchestration + `unfinished-approvals-schedule.ts` recovery trigger, single deterministic webhook emitter, imported expenses forced through `submitted` + saga, DB `CHECK` self-approval guard on SQLite & PG 18, and `approved`-only payout guard.
  - `B6`: Moved CLI registration, `template-keys.ts`, `finance-files.ts`, `scaffold-finance.ts`, and `rendered-finance.ts` into S1 so every slice's gates run in order; added explicit Archetype 6 / `F-*` / `F-CLI-*` + `scaffold.runtime` + all 4 starter suites to §6.
  - `N1`–`N11`: Consistent 20-table count, SQLite `BEFORE INSERT` + PG `BEFORE TRUNCATE` triggers + trigger-existence tests, 1 MiB `bodyLimit`, derived `overdue` + reporting-currency overview handling, closed `signedInOnly` class in `access_test.ts`, worker/retry audit actors + secret redaction + `webhooks.manage` secret reveal, `apps/docs/landing/data/start.ts` deferred handoff, `service/tests/` keeping `service/application/` `<= 12`, `sagaComplete` outcome, explicit `docs:copy <readme>` + UI string inventory.
- Next: commit Pass-2 plan revision, post Plan-Gate Pass 1 summary + Pass 2 notice on PR `#3242`, update PR body slices, and dispatch Plan-Gate Pass 2 to **Gemini Helium (`thought_level: "high"`)**.

## 2026-12-23 — Plan-Gate Pass 2 APPROVED (`0e925273a`)
- Gemini Helium (`thought_level: "high"`) returned **`[PHASE: PLAN-EVAL] [VERDICT: APPROVED]`** with all `B1`–`B6` and `N1`–`N11` resolved and 4 non-blocking implementation notes (`P2-N1`–`P2-N4`).

## 2026-12-23 — Implementation Slices S1–S4 Complete & Verified
- **S1 (`86bf541db`):** CLI starter registration (`starters.ts`, `starter-registry.ts`, `scaffold-starter.ts`, `manifest.ts`, `template-keys.ts`, `database-schema.ts`, `finance-files.ts`, `scaffold-finance.ts`), 20-table Drizzle schema (SQLite + PostgreSQL 18, `runKit` `no_changes`), `audit_logs` immutability triggers, `expenses` DB `CHECK` self-approval guard, 56-procedure `FinanceContractV1` (16 permissions, zero audit mutation routes), domain/application/Drizzle adapters, 3-provider Better Auth (`emailAndPassword`, `emailOtp`, scanner-safe `magicLink` with `confirmInterstitial`), idempotent `seed.ts`, and 6 service unit test suites (`access_test.ts`, `domain_test.ts`, `expenses_test.ts`, `imports_test.ts`, `roles_test.ts`, `sign_in_policy_test.ts`).
- **S2 (`80f40b8e6`):** Background workers (`services.ts`, `expense-approval.ts`, `import-records.ts`, `export-records.ts`, `deliver-webhook.ts` with `maxRetries: 0`, `Deno.resolveDns` SSRF guard, and `claimToken` reporting), pure `expense-approval-saga.ts` (`sagaComplete` for approve and reject), recovery triggers (`unfinished-approvals-schedule.ts`, `retry-webhooks-schedule.ts`), `setup.ts.template`, Doctrine Ch. 12 `README.md.template`, `packages/cli/tests/starters/finance/jobs_test.ts`, and `setup_test.ts` coverage.
- **S3 (`3e4b0b8df`):** All 8 Fresh UI screens (`overview`, `invoices`, `expenses`, `payments`, `imports`, `audit`, `team`, `webhooks`) + multi-provider `/sign-in` + scanner-safe `/sign-in/magic` (`MagicLinkConfirm.tsx`) + `/no-access`, `OverviewCharts.tsx` (`@netscript/charts` only), `mark.svg`, `router.ts`, `app/server/*` -> `apps/<app>/lib/*`, theme-only `--ns-*` `finance.css`, and Playwright `packages/cli/tests/starters/finance/browser.mjs` (light & dark mode at `1280x800` and `390x844`).
- **S4 (Live E2E, PG 18, CI Wiring & Fixes):**
  - Grouped starter database templates under `packages/cli/e2e/src/application/gates/scaffold/showcase/database/` (`D2`), added `finance-database_test.ts.template` (7 live SQLite & PG 18 tests), `probe-finance.ts` (full walkthrough + `FINANCE_BROWSER=1`), `SCAFFOLD.FINANCE` in `cli-surface.ts`/`starter-suites.ts`/`registry.ts`/`suite-registry_test.ts`/`e2e/README.md`, `finance` in `drizzle-starters-postgres_live_test.ts`, and `scaffold.finance` (`FINANCE_BROWSER: '1'`) in `.github/workflows/e2e-cli.yml`.
  - Live runtime catches fixed in S4 before final proof:
    - Unified `createSuccessResult(...)` return shapes across branches in `deliver-webhook.ts.template` and `import-records.ts.template`.
    - Fixed typed `appRoutes.*.href({ path: { ... } })` and `idOf(ctx.params.<name> ?? '')` across finance routes; replaced `window.*` with `globalThis.*` in `MagicLinkConfirm.tsx.template`; removed unused `statusVariant` import in `payments.tsx.template`; switched `/sign-in` provider forms to `FormField` + `Input` with unique DOM IDs (`D8`).
    - Accepted Better Auth `3xx` redirect responses (when `!location.includes('error=')` and `Set-Cookie` present) in `sign-in.ts.template` `extractSession` so `verifyMagicLink` succeeds live; tightened `#token=` extraction regex in tests to stop at `&`.
    - Added bounded timeouts (`2500ms` / `1500ms`) on `workers.triggerJob(...)` in `workers-queue.ts.template` so synchronous mutations never exceed web `callContext` 5s timeout if `workers-api` is warming up.

### Verification Receipts (S4)
- `netscript-local-docker env FINANCE_BROWSER=1 deno task e2e:cli run scaffold.finance --cleanup --format pretty` — **PASS (`9/9`, `0` failed, `2m22s`)**: `finance.init`, `finance.setup`, `finance.check`, `finance.build`, `generated.app-check`, `finance.database` (7 live SQLite tests), `finance.start`, `finance.walkthrough` (full live walkthrough + Playwright Chromium light/dark at `1280x800` and `390x844` across all 8 screens), `cleanup.aspire-stop`.
- `DRIZZLE_POSTGRES_URL=... deno test -A packages/cli/tests/starters/drizzle-starters-postgres_live_test.ts` (ephemeral `postgres:18-alpine`) — **PASS (`4/4`: `shop`, `analytics`, `assistant`, `finance`; `0` failed, `4m44s`)**: check, migrate, idempotent seed, `db check --live`, `pg_catalog` parity, all 7 live PG 18 finance concurrency/trigger/CHECK/auth tests, and incremental `db generate -> db migrate -> db check --live`.
- `netscript-local-docker deno task e2e:cli run scaffold.runtime --cleanup --format pretty` — **72/73 PASS**; only `agent.aspire-mcp-smoke` failed on local host `aspire` CLI `17.0.1` vs pinned `17.0.2` (`D7`; full proof runs on hosted `ci:full`).
- `deno run --allow-read --allow-write --allow-run .llm/tools/run-deno-check.ts --root packages/cli --ext ts,tsx` — **PASS (`1557` files, `13` batches, `0` errors)**.
- `deno task check:publish-assets` — **PASS (exit `0`)**.
- `deno task check:aspire-version-parity` — **PASS (`ok: true`, `fail: 0`, `manifestFresh: true`)**.
- `deno task quality:cli` — **PASS (`0` lint findings, `0` fmt findings)**.
- `deno task quality:gate` (`quality:scan` + `arch:check`) — **PASS (exit `0`)**.
- `deno task docs:copy packages/cli/src/kernel/assets/starters/finance/README.md.template` — **PASS (`1 files, 0 findings`)**.
- `deno run --allow-read .llm/tools/fitness/check-doctrine.ts --root packages/cli` — **PASS (`FAIL=0`, `0` finance warnings)**.
- `deno task publish:dry-run` — **PASS (`Success Dry run complete`)**.
- `deno test -A packages/cli/e2e/tests/presentation/suite-registry_test.ts packages/cli/src/public/features/init/starter_test.ts packages/cli/tests/starters/setup_test.ts packages/cli/tests/starters/finance/jobs_test.ts packages/cli/tests/starters/finance/finance_starter_test.ts` — **PASS (`44 passed | 0 failed`)**.
- `grep -rni northwind` across finance templates/tests/E2E — **0 occurrences** (aside from the negative test assertion in `finance_starter_test.ts`).

### UI String Inventory (Rule 5 Writing Audit — `lanes.md`)
- **Brand & Navigation:** `Alder` (brand), `Acme` (sample organization), `owner@example.com`, `approver@acme.example`, `clerk@acme.example`, `auditor@acme.example`, `analyst@acme.example`. Sidebar groups: `Finance` (`Overview`, `Invoices`, `Expenses`, `Payments`), `Operations` (`Imports`, `Audit log`), `Administration` (`Team`, `Webhooks`).
- **Page Titles & Descriptions (verbatim from shipped templates):**
  - `Overview` — `Reporting currency: <CCY>. Last <N> days compared with the prior <N> days.` (unavailable fallback: `Financial summary for Acme.`)
  - `Invoices` — `Draft, issued, overdue, and settled customer invoices.` / `New invoice` — `Create a draft invoice. Issue it on the detail page when ready to collect payment.`
  - `Expenses` — `Team expenses routed through dual-control approval before payout.` / `Submit expense` — `Submitted expenses enter the approval workflow and must be approved by a different team member.`
  - `Payments` — `Inbound invoice settlements and outbound payouts for approved expenses.`
  - `Imports and exports` — `Idempotent CSV batch imports with per-line error reporting and formula-safe CSV exports.`
  - `Audit log` — `Append-only ledger of financial, role, import, and webhook changes.`
  - `Team and roles` — `Assign granular finance permissions, create custom roles, and inspect linked sign-in providers.`
  - `Webhooks` — `Signed event endpoints, delivery history, and local development receiver.`
- **Sign-in & Access Copy (verbatim from shipped templates):**
  - `Sign in to Alder` — `Use your password, a 6-digit email code, or a single-use magic link. All three sign into the same Acme account and role.`
  - `Enter your code` — `A 6-digit sign-in code was sent to <email>. It expires after 10 minutes.`
  - `Check your email` / `Complete sign-in` — `Your sign-in token is ready. Confirm below to start your session.`
  - `No team role assigned` — `You are signed in as <email>, which does not currently hold a role in Acme.`
  - `Permission required` — `Your current role does not grant access to this page.` / `Your role does not include <permission>. Ask an Owner on the Team page to update your role.`
- **Empty States & Guard Notices (verbatim from shipped templates):**
  - `Queue clear` (`No expenses await approval.`), `No entries yet` (`Audit activity appears here.`), `No invoices found`, `No expenses found`, `No payments yet`, `No imports yet`, `No matching audit entries`, `No endpoints`, `No deliveries yet`.
  - `Self-approval is blocked` — `You submitted this expense, so another approver must review it.`
  - `Append-only record` — `Audit entries are recorded in the same transaction as each change and cannot be edited or deleted.`
  - `Additional currencies present` — `Overview totals include only <CCY> records. Records in <list> are excluded from aggregate totals.`
- **Chart Descriptions (verbatim from `OverviewCharts.tsx.template`):**
  - `Invoiced vs collected (<CCY>)` — `Totals across the selected reporting window.`
  - `Expenses by category (<CCY>)` — `Approved, awaiting, and paid operating expenses.`
- **Error Banners (verbatim from shipped templates):** `Sign-in problem`, `Link could not be verified`, `Service unavailable`, `Not found`, `Unavailable`, `Could not create invoice`, `Action refused`, `Submission failed`, `Payment refused`, `Request refused`, `Retry refused`, `Update refused`. All copy uses direct, plain, factual phrasing without hype or jargon.

## 2026-12-23 — Final PR `IMPL-EVAL` Pass 1 Remediation (`B1`–`B9`, `N1`–`N13`)
- Claude Opus 5.6 (`xhigh`) returned **`[PHASE: IMPL-EVAL] [VERDICT: CHANGES_REQUIRED]`** at `46d6a169c` with 9 blocking findings (`B1`–`B9`) and 13 non-blocking findings (`N1`–`N13`).
- Remediated **all 9 blocking findings (`B1`–`B9`)** and **all 13 non-blocking findings (`N1`–`N13`)**:
  - `B1`: Added `MAX_MONEY_CENTS = 1_000_000_000` overflow guard in `money.ts.template` (`computeInvoiceTotals` throws `RangeError`, mapped to `FinanceValidationError` in `application/invoices.ts.template`), capped CSV invoice descriptions at 200 chars and rejected NUL bytes (`\0`) across CSV fields in `csv.ts.template`, and introduced `aggregateCents = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER)` for summed `OverviewReportSchema` fields in `contract.ts.template`.
  - `B2`: Hardened `drizzle-imports.ts.template` with atomic CAS `claimBatch` (`queued` -> `running`), atomic CAS `markBatchForRetry` (`ne(status, 'running')`, throwing `FinanceConflictError` in `application/imports.ts.template`), guarded `recordRejection` (`onConflictDoUpdate` with `where: ne(importRows.status, 'imported')`), healing `markImportedRow`, and `.onConflictDoNothing().returning()` invoice/expense inserts so duplicate numbers never abort a PostgreSQL transaction (`25P02`).
  - `B3`: Included `'paid'` in `drizzle-expenses.ts.template` `findPendingSagas` (`['submitted', 'approved', 'rejected', 'paid']`) so expenses paid before saga completion are recovered.
  - `B4`: Removed racy pre-tx `nextInvoiceNumber` and allocated automatic `INV-<year>-*` numbers inside `inTx` from max existing suffix + max ID with `.onConflictDoNothing({ target: invoices.number }).returning()` retry loop (25 attempts).
  - `B5`: Added `eq(invoices.paidCents, 0)` to `drizzle-invoices.ts.template` `voidInvoice` `WHERE` predicate so concurrent partial payment and void cannot both succeed under PostgreSQL `READ COMMITTED`.
  - `B6`: Excluded `inv.status === 'draft'` alongside `'void'` in `drizzle-reports.ts.template` `overview`.
  - `B7`: Formatted `invoice.issued` and `expense.submitted` audit summaries via `formatCentsPlain(...)` (decimal amounts instead of raw cents; `invoice.voided` logs only the invoice number).
  - `B8`: Added `Remove` member (`action='remove-member'`) and inline `<details>` `Edit` custom role (`action='update-role'`) controls on `team.tsx.template`, plus `Pause`/`Resume` (`action='toggle-active'`), `Rotate secret` (`action='rotate-secret'`), inline `<details>` `Edit` endpoint (`action='update'`), and non-delivered-only `Retry` controls on `webhooks.tsx.template`.
  - `B9`: Moved `sign-in.tsx.template`, `sign-in-magic.tsx.template`, and `no-access.tsx.template` under `app/routes/auth/` (11 immediate children in `app/routes/`, 3 in `app/routes/auth/`), updated `template-keys.ts` and regenerated `embedded.generated.ts`, eliminating the `F-16` doctrine warning (`0` finance warnings in `check-doctrine.ts`).
  - `N1`: `payments.tsx.template` fetches `client.invoices.list({})` and filters `i.status === 'issued' && i.balanceCents > 0` so overdue invoices appear in the payment dropdown.
  - `N2`: `application/roles.ts.template` and `drizzle-roles.ts.template` enforce `assertNoEscalation`/`assertOwnerBoundary` against existing role/member/invitation permissions across `updateRole`, `removeRole`, `assignRole`, `removeMember`, `invite`, and `revokeInvitation`.
  - `N3`: `webhook-url.ts.template` strips trailing dots, expands IPv4 special-use ranges, and parses full 128-bit IPv6 (blocking `::/96`, `::ffff:0:0/96`, `64:ff9b::/96`, `2002::/16`, `2001::/32`, `2001:db8::/32`, `100::/64`, ULA, link-local, multicast).
  - `N4`: Documented the 1,000-entry cap on audit log CSV exports in `README.md.template` and `app/routes/imports/index.tsx.template`.
  - `N5`: Replaced silent `.catch(() => {})` background enqueue catches across all 6 application modules with structured `console.warn(...)` logging.
  - `N6`: Refused retrying `'delivered'` or actively leased `'sending'` webhook deliveries (`'cannot-retry'` -> `FinanceConflictError`) and reset `attempts: 0` when retrying `'failed'` deliveries.
  - `N7`: Keyed `magicVerify` rate limiting in `service/adapters/sign-in.ts.template` on `'global'` instead of token prefix.
  - `N8`: Updated `OverviewCharts.tsx.template` subtitle to `'Totals across the selected reporting window.'`.
  - `N9`: Plain subtitle on `webhooks.tsx.template` and 1:1 verbatim UI String Inventory above.
  - `N10`: Gated `topCustomers` on `invoices.read` and `expensesByCategory` / `pendingApprovalCount` / `pendingApprovalCents` on `expenses.read` in `application/reports.ts.template` and `drizzle-reports.ts.template` (tested in `access_test.ts.template`).
  - `N11`: Documented first production Owner provisioning in `README.md.template`.
  - `N12`: Added real failed-store-mutation (`invoiceStore.create` duplicate number -> 0 orphaned invoices/audit rows) test alongside forced `inTx` rollback in `finance-database_test.ts.template`.
  - `N13`: `drizzle-accounts.ts.template` reads membership before opening a write transaction, writing only when `user.emailVerified && !memberRow`.
- Added unit and real-store regression tests across `domain_test.ts.template`, `roles_test.ts.template`, `imports_test.ts.template`, `sign_in_policy_test.ts.template`, `access_test.ts.template`, and `finance-database_test.ts.template` (now 11 live tests running on both SQLite and PostgreSQL 18).

### Verification Receipts (Pass 1 Remediation)
- `deno task gen:assets-barrel && deno task check:publish-assets && deno task check:aspire-version-parity` — **PASS (`ok: true`, `fail: 0`, `missing: 0`, `manifestFresh: true`)**.
- `deno run --allow-read .llm/tools/fitness/check-doctrine.ts --root packages/cli` — **PASS (`FAIL=0`, `WARN=96`, `0` finance warnings — `B9` resolved)**.
- `deno task docs:copy packages/cli/src/kernel/assets/starters/finance/README.md.template` — **PASS (`1 files, 0 findings`)**.
- `deno task quality:cli` — **PASS (`0` lint findings across `1536` files, `0` fmt findings across `1446` files)**.
- `deno task quality:gate` (`quality:scan` + `arch:check`) — **PASS (`0` findings)**.
- `deno task publish:dry-run` — **PASS (`Success Dry run complete`)**.
- `deno run --allow-read --allow-write --allow-run .llm/tools/run-deno-check.ts --root packages/cli --ext ts,tsx` — **PASS (`1557` files, `13` batches, `0` errors)**.
- `deno test -A packages/cli/e2e/tests/presentation/suite-registry_test.ts packages/cli/src/public/features/init/starter_test.ts packages/cli/tests/starters/setup_test.ts packages/cli/tests/starters/finance/jobs_test.ts packages/cli/tests/starters/finance/finance_starter_test.ts` — **PASS (`44 passed | 0 failed`, `3m18s`)**.
- `netscript-local-docker env FINANCE_BROWSER=1 deno task e2e:cli run scaffold.finance --cleanup --format pretty` — **PASS (`9/9`, `0` failed)**: all 11 live SQLite tests (`B1`–`B7`, `N6`, `N7`, `N12`) + full live Aspire walkthrough + Playwright Chromium light/dark at `1280x800` and `390x844` across all 8 screens (zero 390px overflow with new Team & Webhooks controls).
- `DRIZZLE_POSTGRES_URL=... deno test -A packages/cli/tests/starters/drizzle-starters-postgres_live_test.ts` (ephemeral `postgres:18-alpine`) — **PASS (`4/4`: `shop`, `analytics`, `assistant`, `finance`; `0` failed, `4m11s`)**, exercising all 11 live PG 18 finance tests including 20-round concurrent same-row and cross-batch import races (`B2`) and 30-round void vs partial payment races (`B5`).
- `netscript-local-docker docker ps` — **0** test containers left behind.

## 2026-12-23 — Final PR `IMPL-EVAL` Pass 2 PASS & Hosted CI Repair (`manifest.ts` `TS9015`)
- Gemini Helium (`thought_level: "high"`) returned **`[PHASE: IMPL-EVAL] [VERDICT: PASS]`** at `564683e35` with `0` blocking findings and all 22 Pass 1 items (`B1`–`B9`, `N1`–`N13`) verified resolved.
- Hosted CI on `564683e35` passed `close-gate`, `code-quality`, `quality`, `check-test-shard (check)`, `check-test-shard (browser)`, `Command PostgreSQL conformance` (all 3 jobs including live PG 18 finance), `scaffold-static`, `desktop-native-linux`, and `scaffold-runtime*`, while `check-test-shard (test-1..6)` failed with `TS9015`/`TS9027` (`--isolatedDeclarations`) on `packages/cli/src/kernel/assets/manifest.ts` because spreading `...FINANCE_TEMPLATE_KEYS` into `export const TEMPLATE_KEYS` lacked an explicit type annotation when root `deno.json` compiled test shards.
- **Fix:** Extracted `CORE_TEMPLATE_KEYS` in `packages/cli/src/kernel/assets/manifest.ts` and explicitly annotated `export const TEMPLATE_KEYS: typeof FINANCE_TEMPLATE_KEYS & typeof CORE_TEMPLATE_KEYS`.
- **Verification:**
  - `deno check --unstable-kv .llm/tools/generate-cli-assets-barrel.ts packages/cli/e2e/tests/application/readme-command_test.ts <all changed TS files>` — **PASS (`0` errors)**.
  - All 6 CI test shards (`shard 1..6`: 230, 339, 342, 343, 343, 343 modules) via `deno test --no-run --allow-all` — **PASS (`6/6`, exit `0`)**.
  - `deno task check:assets-barrel && deno task quality:cli && deno task quality:gate && deno task publish:dry-run` — **PASS (exit `0`)**.

## 2026-12-23 — Hosted CI Repair (`finance.css.template` Fresh UI `--ns-font-data` Token Policy)
- Hosted CI on `a65cdc1` passed all 2 required checks (`ci/close-gate`, `Code quality`), `ci/quality`, `check-test-shard (check|browser|test-1|test-3|test-4|test-5)`, all 3 `Command PostgreSQL conformance` jobs (including live PG 18 finance), `desktop-native-linux`, `scaffold-static`, `scaffold-runtime`, and `scaffold-runtime-drizzle`.
- Both `check-test-shard (test-2)` (`2088/2089`) and `fresh-ui-quality` (`1245/1246`) failed on the single same token-policy guard (`packages/fresh-ui/tests/tokens/label-case.test.ts`): `.finance-mono`, `.finance-field textarea`, and `.finance-code-block` in `packages/cli/src/kernel/assets/starters/finance/app/finance.css.template` referenced `var(--ns-font-mono)` directly instead of the theme data-font token `var(--ns-font-data, var(--ns-font-mono))`.
- **Fix:** Switched those 3 selectors in `finance.css.template` to `font-family: var(--ns-font-data, var(--ns-font-mono));` and regenerated `embedded.generated.ts`.
- **Verification:**
  - `cd packages/fresh-ui && deno test --allow-read --allow-write --allow-run --allow-env --lock=deno.lock --frozen --unstable-kv tests/tokens/label-case.test.ts` — **PASS (`8 passed | 0 failed`)**.
  - `deno task check:assets-barrel && deno task check:publish-assets && deno task check:aspire-version-parity && deno task quality:cli` — **PASS (exit `0`)**.
  - `deno test -A packages/cli/tests/starters/finance/finance_starter_test.ts` — **PASS (`1 passed | 0 failed`)**.
