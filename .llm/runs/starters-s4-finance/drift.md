# Drift Log — Issue #3075 (`[starters S4] finance`)

Records any intentional divergence from issue prose, doctrine defaults, or pre-existing file boundaries.

## D1 — Starter-Local RBAC Tables While `#881` / `#884` Remain Open
- **Context:** `#3075` lists `#2795`, `#881`, and `#884` under *Depends on*, noting `#2795` as the blocking gate ("Waits for `#2795`. The roles of this starter need tables that the Drizzle platform provides. Work on it does not start before that."). `#2795` is merged (`next`), while `#881` and `#884` remain open. Epic `#3071` explicitly states under *Not in this epic*: `Organisations and roles as a framework feature (#884, #945)`.
- **Decision:** Following the exact precedent of the `analytics` starter (`#3074`), `finance` defines its custom RBAC tables (`roles`, `role_permissions`, `team_members`, `team_invitations`) inside `database/<engine>/spaces/app/schema.ts` alongside Better Auth's core `auth_*` tables.
- **Impact:** Zero framework API drift; `finance` delivers owner-managed custom roles, per-procedure permission enforcement, and multi-provider sign-in cleanly on Drizzle SQLite and PostgreSQL 18 today.

## D2 — `showcase/database/` Grouping for Starter Database Test Templates
- **Context:** `packages/cli/e2e/src/application/gates/scaffold/showcase/` is currently at exactly 12 immediate children (the F-16 doctrine cap). Adding `probe-finance.ts` and `finance-database_test.ts.template` directly would push `showcase/` to 14 children and introduce a new F-16 warning.
- **Decision:** Group the four starter database test templates (`shop`, `assistant`, `analytics`, `finance`) under `packages/cli/e2e/src/application/gates/scaffold/showcase/database/`, updating the two template path lookups (`probe-database.ts` and `drizzle-starters-postgres_live_test.ts`).
- **Impact:** `showcase/` moves from 12 to 11 immediate children (`<= 12`), `showcase/database/` has 4 children (`<= 12`), and `gates/scaffold/` stays unchanged.

## D3 — Minimal Additive Registration in Over-Cap `e2e/src/domain/cli-surface.ts`
- **Context:** `packages/cli/e2e/src/domain/cli-surface.ts` is currently 326 lines (pre-existing `WARN A8/AP-1/F-1` against the 300-line domain cap).
- **Decision:** Add only the required `SCAFFOLD.FINANCE`, `SCAFFOLD_TITLE.FINANCE`, `EXPENSIVE_RUNTIME_SUITE_IDS`, and 7 `GATE.FINANCE_*` constants (~12 lines) to keep suite registration uniform with `SHOWCASE`, `ASSISTANT`, and `ANALYTICS`.

## D4 — Template Folder Naming `app/server/` vs Rendered `apps/<app>/lib/`
- **Context:** `check-doctrine.ts` flags `src/kernel/assets/starters/{analytics,assistant,shared,shop}/app/lib` with `WARN AP-16/F-11: forbidden folder name 'lib'`.
- **Decision:** Name the finance template directory `packages/cli/src/kernel/assets/starters/finance/app/server/` while `finance-files.ts` renders those templates to `apps/${app}/lib/*.ts` (matching the generated Fresh app convention).
- **Impact:** Zero new `AP-16/F-11` doctrine warnings in `packages/cli`.
