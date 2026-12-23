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
- **Page Titles & Descriptions:**
  - `Overview` — `Reporting currency: <CCY>. Last <N> days compared with the prior <N> days.`
  - `Invoices` — `Draft, issued, overdue, and settled customer invoices.` / `New invoice` — `Create a draft invoice. Issue it on the detail page when ready to collect payment.`
  - `Expenses` — `Team expenses routed through dual-control approval before payout.` / `Submit expense` — `Submitted expenses enter the approval workflow and must be approved by a different team member.`
  - `Payments` — `Inbound invoice settlements and outbound payouts for approved expenses.`
  - `Imports and exports` — `Idempotent CSV batch imports with per-line error reporting and formula-safe CSV exports.`
  - `Audit log` — `Append-only ledger of financial, role, import, and webhook changes.`
  - `Team and roles` — `Manage team members, invitations, and custom permission sets.`
  - `Webhooks` — `Signed outbound event endpoints with delivery logs and local demo receiver.`
- **Sign-in & Access Copy:**
  - `Sign in to Alder` — `Use your password, a 6-digit email code, or a single-use magic link. All three sign into the same Acme account and role.`
  - `Enter your code` — `A 6-digit sign-in code was sent to <email>. It expires after 10 minutes.`
  - `Check your email` / `Confirm sign-in` — `Your sign-in token is ready. Confirm below to start your session.`
  - `No workspace access` / `Permission required` — `Your role does not include <permission>. Ask an Owner on the Team page to update your role.`
- **Empty States & Guard Notices:**
  - `Queue clear` (`No expenses await approval.`), `No entries yet` (`Audit activity appears here.`), `No invoices found`, `No expenses found`, `No payments yet`, `No imports yet`, `No matching audit entries`, `No webhooks configured`, `No deliveries yet`.
  - `Self-approval is blocked` — `You submitted this expense, so another approver must review it.`
  - `Append-only record` — `Audit entries are recorded in the same transaction as each change and cannot be edited or deleted.`
  - `Additional currencies present` — `Overview totals include only <CCY> records. Records in <list> are excluded from aggregate totals.`
- **Error Banners:** `Sign-in problem`, `Link could not be verified`, `Service unavailable`, `Not found`, `Unavailable`, `Could not create invoice`, `Action refused`, `Submission failed`, `Payment refused`, `Request refused`, `Retry refused`, `Change refused`, `Webhook error`. All copy uses direct, plain, factual phrasing without hype or jargon.
