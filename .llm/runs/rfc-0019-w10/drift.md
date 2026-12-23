# RFC 0019 W10 Drift & Honesty Log

## D1 — Upstream Drizzle `1.0.0` GA & `0.1.0` OIDC Canary Pair (`DEBT_ACCEPTED` — `Refs #2800`)
- **Planned in `#2800` / RFC 0019 §W10:** Pass 5-run matched 1-vCPU guarded runtime benchmark gate on Drizzle `1.0.0` GA and record green `0.1.0` OIDC canary pair (`e2e-cli-prod`).
- **Observed reality (2026-12-23):**
  1. Upstream `npm:drizzle-orm` and `npm:drizzle-kit` remain at `1.0.0-rc.6` (`1.0.0` GA has not been published yet).
  2. The W0 `0.0.x` guarded baseline manifest (`456bf76c4e82aaf6cf0ca991a78ace73fe2499ee2a905c4901ce4fcce10d20b5`) resides in an off-repo private content store (`W0_PRIVATE`), which is not mounted in this environment.
  3. Publishing `0.1.0` packages through OIDC (`publish.yml` + `e2e-cli-prod.yml`) is maintainer-dispatched at release cut time and is outside feature-PR scope on `next`.
- **Disposition:** Per `.llm/harness/gates/release-gates.md` (Honesty Rule + `DEBT_ACCEPTED` pattern), this PR uses **`Refs #2800`** (leaving `#2800` open for the final post-GA / OIDC release cut), ships the complete runnable `.llm/runs/rfc-0019-w10/verify-guarded-runtime.ts` harness with live 5-run 1-vCPU DinD PG 18 candidate + CDC reconnect/refresh/isolation receipts AND `--baseline-store` / `W0_PRIVATE` comparator support (unit-tested with pass/regression negative controls), and requires green hosted `e2e-cli/scaffold-runtime` + `scaffold-runtime-drizzle` + `scaffold-runtime-sqlite` before merge into `next`.

## D2 — Historical Benchmark & Coverage Records Preserved Verbatim
- **Observed reality:** 24 of the 76 files matching `prisma` in `docs/` are pinned historical/archived artifacts: `docs/content/_data/coverage.json` (1,798-row pinned baseline with `"to": "dropped"` rows), `docs/site/_plan/**` (18 archived docs-engine notes excluded from `_site`), and `docs/site/comparisons/{_benchmarks-data.ts,_pg18.json,_two-series-data.ts,benchmarks.page.ts}` + `docs/site/assets/docs/pg18.js` (published Edition 1 historical benchmark dataset).
- **Disposition:** Preserved verbatim without retroactive mutation or fabricated benchmark data; all 37 active user-facing `docs/site/` pages, 4 Mermaid `.mmd`/`.svg` diagram pairs, `docs/content/_data/walks.json`, `README.md`, consumer skills (`skills/`), and internal CLI skills (`.agents/skills/netscript-cli/`) are fully migrated to Drizzle ORM v1.

## D3 — Quickstart & README `main` Target Alignment
- **Observed reality:** W9b (`#3234`) changed default scaffold `PrimaryDatabase` and `DataPath` to `main` / `.data/main`, while `README.md` (`readme-quickstart.ts`), `docs/site/quickstart.vto` (`quickstart-walk-suite.ts`), and `database-integrity-walk.ts` still referenced `postgres` / `.data/postgres`.
- **Disposition:** Updated all three together with their drift/unit tests in W10 so `README.md`, `quickstart.vto`, `readme.quickstart`, and `quickstart.walk` match the live Drizzle scaffold.
