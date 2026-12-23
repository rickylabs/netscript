# Drift Log — Issue #3075 (`[starters S4] finance`)

Records any intentional divergence from issue prose, doctrine defaults, or pre-existing file boundaries.

## D1 — Starter-Local RBAC Tables While `#881` / `#884` Remain Open
- **Context:** `#3075` lists `#2795`, `#881`, and `#884` under *Depends on*, noting `#2795` as the blocking gate. `#2795` is merged (`next`), while `#881` and `#884` remain open. Epic `#3071` explicitly excludes framework-level organization/RBAC contracts (`#884`, `#945`).
- **Decision:** Following `analytics` (`#3074`), `finance` owns its Drizzle RBAC tables (`organization_settings`, `roles`, `role_permissions`, `team_members`, `team_invitations`) inside `database/<engine>/spaces/app/schema.ts` alongside Better Auth's core `auth_*` tables.

## D2 — `showcase/database/` Grouping for Starter Database Test Templates
- **Context:** `packages/cli/e2e/src/application/gates/scaffold/showcase/` is currently at 12 immediate children (the F-16 cap).
- **Decision:** Group the four starter database test templates (`shop`, `assistant`, `analytics`, `finance`) under `packages/cli/e2e/src/application/gates/scaffold/showcase/database/`, updating `probe-database.ts` and `drizzle-starters-postgres_live_test.ts`. All four starter suites (`scaffold.showcase`, `scaffold.assistant`, `scaffold.analytics`, `scaffold.finance`) and live PG 18 tests verify this move.
- **Impact:** `showcase/` moves from 12 to 11 immediate children (`<= 12`), `showcase/database/` has 4 (`<= 12`), and `gates/scaffold/` stays unchanged.

## D3 — Minimal Additive Registration in Pre-Existing Over-Cap `e2e/src/domain/cli-surface.ts`
- **Context:** `packages/cli/e2e/src/domain/cli-surface.ts` is 326 lines (pre-existing `WARN A8/AP-1/F-1` against 300-line domain cap).
- **Decision:** Add only the required `SCAFFOLD.FINANCE`, `SCAFFOLD_TITLE.FINANCE`, `EXPENSIVE_RUNTIME_SUITE_IDS`, and 7 `GATE.FINANCE_*` constants (~12 lines) to match `SHOWCASE`, `ASSISTANT`, and `ANALYTICS`.

## D4 — Template Folder Naming `app/server/` vs Rendered `apps/<app>/lib/` & `service/tests/`
- **Context:** `check-doctrine.ts` flags `src/kernel/assets/starters/*/app/lib` with `WARN AP-16/F-11`, and placing test files directly beside 9+ application modules in `service/application/` risks exceeding the 12-child F-16 cap (`N9`).
- **Decision:** Name the finance template folders `assets/starters/finance/app/server/` (rendered to `apps/<app>/lib/`) and `assets/starters/finance/service/tests/` (rendered to `services/finance/src/tests/`).
- **Impact:** Zero new `AP-16/F-11` or `F-16` warnings in `packages/cli`.

## D5 — External OAuth Deferred; Three Local-Ready Better Auth Providers Shipped (`B3`)
- **Context:** Plan Pass 1 proposed optional external GitHub/Google OAuth on `http://sign-in.internal` with `trustedProviders`, which Plan-Gate Pass 1 (`B3`) flagged as unworkable without public callback routes and unsafe for email-verification linking.
- **Decision:** Ship three fully working Better Auth providers (Email code, Magic link with scanner-safe fragment-to-POST interstitial, and Email & password) sharing one `auth_users` identity and starter roles with zero external accounts, and explicitly defer external OAuth to future work.

## D6 — Landing Page Starter List Deferred to Landing Lane (`N8`)
- **Context:** `apps/docs/landing/data/start.ts` lists the three prior starters (`shop`, `assistant`, `analytics`), and `apps/docs/landing/` is owned by the dedicated Landing lane (`lanes.md`).
- **Decision:** Leave `apps/docs/landing/data/start.ts` untouched in this PR and record a handoff note in `lanes.md` on merge.

## D7 — Local Host Aspire CLI `17.0.1` vs Repo-Pinned `17.0.2` in `scaffold.runtime`
- **Context:** Local `netscript-local-docker deno task e2e:cli run scaffold.runtime --cleanup --format pretty` passed 72/73 gates (including all scaffold, plugin, quality, database, migration, seed, and Aspire service/background convergence gates), failing only `agent.aspire-mcp-smoke` with `serverInfo.version 17.0.1 does not start with 17.0.2` because the container host binary is `aspire 17.0.1`.
- **Decision:** Hosted GitHub Actions (`ci:full`) installs the exact pinned `17.0.2` binary from `.github/toolchain.env` and proves `scaffold.runtime`, `scaffold-runtime-sqlite` (including `scaffold.finance` + `FINANCE_BROWSER=1`), and `command-postgres` end-to-end before merge.

## D8 — `sign-in.tsx` Uses Direct `FormField` + `Input` With Unique DOM IDs
- **Context:** `shared/app/components/text-field.tsx.template` restricts `type` to `'text' | 'email' | 'number' | 'date' | 'time'` and binds `id={name}`, which would collide across the 4 forms on `/sign-in`.
- **Decision:** Render the 4 provider forms on `/sign-in` using app-owned Fresh UI `FormField` + `Input` directly with unique IDs (`pw-email`, `pw-password`, `code-email`, `magic-email`, `signup-name`, `signup-email`, `signup-password`), avoiding edits to `shared/app/components/text-field.tsx.template` while supporting `type='password'` cleanly.
