# RFC 0019 W10 Drift & Honesty Log

## D1 — Upstream Drizzle `1.0.0` GA, `W0_PRIVATE` Baseline, Protocol Parity & `0.1.0` OIDC Canary Pair (`DEBT_ACCEPTED` — `Refs #2800`)
- **Planned in `#2800` / RFC 0019 §W10:** Pass 5-run matched 1-vCPU guarded runtime benchmark gate on Drizzle `1.0.0` GA and record green `0.1.0` OIDC canary pair (`e2e-cli-prod`).
- **Observed reality (2026-12-23):**
  1. Upstream `npm:drizzle-orm` and `npm:drizzle-kit` remain at `1.0.0-rc.6` (`1.0.0` GA has not been published yet).
  2. The W0 `0.0.x` guarded baseline manifest (`456bf76c4e82aaf6cf0ca991a78ace73fe2499ee2a905c4901ce4fcce10d20b5`) resides in an off-repo private content store (`W0_PRIVATE`), which is not mounted in this environment.
  3. Publishing `0.1.0` packages through OIDC (`publish.yml` + `e2e-cli-prod.yml`) is maintainer-dispatched at release cut time and is outside feature-PR scope on `next`.
  4. **Disclosed W0 vs W10 candidate smoke protocol differences:** The in-repo DinD verification harness (`verify-guarded-runtime.ts` + `fixtures/guarded-workload.ts`) validates the full guarded NetScript Drizzle runtime stack (`rls: true, hooks: true, views: true, sdkCaching: true, otel: 'sanitized'`) and live PG 18 CDC + MV + RLS conformance, **but does not replicate the private W0 HTTP benchmark rig**:

| Control | W0 Private Baseline (`rfc-0019-w0/research.md`) | W10 In-Repo DinD Candidate Smoke |
| --- | --- | --- |
| App CPUs / DB CPUs | `1` app CPU / `4` DB CPUs | `1` app CPU / `1` DB CPU (DinD container) |
| Client topology | 8 tenants over full HTTP service + load generator | 8 tenants via in-process Drizzle client + Garnet RESP2 |
| Conditioning & warmup | 60 s saturation + 4 × 30 s warmup windows | 1 s conditioning + 2 × 2 s unthrottled warmup windows |
| Measured duration | 60 s saturation + 60 s steady at 50 RPS | 2 s saturation + 4 s steady at 50 RPS |
| Warmup drift cap | 15% | 15% |
| Workload / dataset hashes | Private `W0_PRIVATE` workload & dataset digests | In-repo `fixtures/guarded-workload.ts` & `dataset-seed.sql` digests |

  Because `compareAgainstW0Baseline()` fails closed on any control or hash mismatch (and on `drizzleGaReady === false`), mounting `W0_PRIVATE` alone will **not** turn this DinD smoke candidate into `compared-pass`. Closing `#2800` requires executing the exact private W0 HTTP workload against Drizzle `1.0.0` GA in the matched 1-app / 4-DB CPU benchmark environment, comparing through `compareAgainstW0Baseline()`, and cutting the green `0.1.0` OIDC canary pair.
- **Disposition:** Per `.llm/harness/gates/release-gates.md` (Honesty Rule + `DEBT_ACCEPTED` pattern), this PR uses **`Refs #2800`** (leaving `#2800` open for the final post-GA matched W0 benchmark run and OIDC release cut), ships `.llm/runs/rfc-0019-w10/verify-guarded-runtime.ts` with live containerized 1-vCPU candidate receipts (labeled **`candidate, unmatched until compared`** across separate 5-run `cold` and `warm` manifests) + live CDC ungraceful-disconnect/refresh/durable-dedupe/isolation receipts + a confidentiality-preserving `compareAgainstW0Baseline` comparator (unit-tested with pass, GA-readiness, control-mismatch, drift-limit, per-mode status, and threshold-regression negative controls), and requires green hosted `e2e-cli/scaffold-runtime` + `scaffold-runtime-drizzle` + `scaffold-runtime-sqlite` before merge into `next`.

## D2 — Historical Benchmark, Coverage & Walk Baseline Records Preserved Verbatim
- **Observed reality:** 26 of the 76 files matching `prisma` in `docs/` are pinned historical/archived/config artifacts: `docs/content/_data/coverage.json` (1,798-row pinned baseline with `"to": "dropped"` rows), `docs/content/_data/walks.json` (`g09-add-column` `old` side describing frozen baseline `3b6381ac2`), `docs/site/_plan/**` (19 archived docs-engine notes excluded from `_site`), `docs/site/comparisons/{_benchmarks-data.ts,_pg18.json,_two-series-data.ts,benchmarks.page.ts}` + `docs/site/assets/docs/pg18.js` (published Edition 1 historical benchmark dataset), plus `docs/site/_config.ts:199` (`prisma: plaintextLanguage` for `upgrade.md` migration snippets). In addition, `docs/presentation/deck.html:2521` (roadmap note), `docs/architecture/doctrine/06-archetypes.md:220` (active prohibition against legacy Prisma fragments), and `docs/site/reference/database/index.md:204` (`$queryRawUnsafe` guidance for `PostgresCommandClient` / `postgres@4.3.0`) are intentionally preserved.
- **Disposition:** Preserved verbatim without retroactive mutation or fabricated benchmark data; all 38 active user-facing `docs/site/` pages from the 3-token sweep plus the additional 9 legacy docs/README/operations/presentation pages, 5 Mermaid `.mmd`/`.svg` diagram pairs, consumer skills (`skills/`), and internal CLI skills (`.agents/skills/netscript-cli/`) are fully migrated to Drizzle ORM v1.

## D3 — Quickstart & README `main` Target Alignment
- **Observed reality:** W9b (`#3234`) changed default scaffold `PrimaryDatabase` and `DataPath` to `main` / `.data/main`. While `workspace-resolver.ts:96-116` still resolves `--db postgres` by unique engine match, `aspire wait postgres` (`README.md:63`, `readme-quickstart.ts:24`, `aspire-walk.ts:63`) and `.data/postgres` (`database-integrity-walk.ts:35`) fail against the `main` resource/mount, and `quickstart.vto` prose still describes Prisma client generation and unmigrated tables.
- **Disposition:** Updated `README.md`, `readme-quickstart.ts`, `aspire-walk.ts` (+ `quickstart-aspire-walk_test.ts` asserting `main`), `database-integrity-walk.ts`, `quickstart.vto`, and `quickstart-walk-suite.ts` together (keeping `init --db postgres` since `init` takes an engine name).

## D4 — Landing Page (`apps/docs/landing/`) Owner Handoff
- **Observed reality:** `apps/docs/landing/` contains five legacy Prisma references (`sections/live.tsx:56`, `data/included.ts:122`, `samples/invite.ts:37,44`, `samples/command.ts:24`, `data/trace.ts:33-65`).
- **Disposition:** Per `lanes.md` Rule 1, `apps/docs/landing/` has its own dedicated owner (Landing lane, Opus 5.6) paired with live Figma Landing screens (`2436150337542059551`) and visual regression tests. W10 leaves `apps/docs/landing/` untouched and records an explicit handoff entry in `lanes.md` upon PR merge so the Landing lane updates the landing copy, code samples, and trace fixture alongside its Figma screens.
