# RFC 0019 W6 Drift Log

- **Run:** `rfc-0019-w6` (`#2796`)
- **Base:** `origin/next` at `2e34647acdba761f7ddc8fee27c0fe567e4b7f9a`

## Recorded Plan-Time Notes / Divergences

1. **Transitional Prisma Coexistence Through W6 (Pre-W7/W9):**
   - **Plan / RFC context:** RFC 0019 schedules non-PostgreSQL engine adapters in W7 (`#2797`), Prisma decommissioning in W9 (`#2799`), and full docs rewrite (including `docs/site/orchestration-runtime/how-to/add-a-plugin.md` executed verbatim by `GATE.BEHAVIOR_DOCUMENTED_SCAFFOLD`) in W10 (`#2800`).
   - **Concrete W6 handling:** W6 lands every PostgreSQL 18 Drizzle CLI verb (`generate`, `plan`, `migrate`, `push`, `check [--live]`, `adopt`, `seed`, `pull`, `dto-emit`, `doctor`), `plugin db emit [--verify]`, L3 `drizzle.config.ts`, `AutoSeed` idempotent ledger, `@netscript/aspire` & `@netscript/config` W6 contracts, Aspire 17 `waitForCompletion` / 4 `AutoMigrate` policies / 3-principal `ConnectionStrings__<target>` / `.withArgs([...])` / isolated-start data-mount suppression / `<target>-cli` 9-verb catalog / `.withPgWeb()` default + opt-in `drizzle-studio`, and complete `npm:pg` removal from AppHost manifests. Auto-detection routes Drizzle workspaces through the new Drizzle control plane and legacy `schema.prisma` workspaces through the transitional Prisma path until W7/W9 remove Prisma.
2. **Local DinD `aspire doctor` Dev-Cert Caveat:**
   - Local DinD lacks a trusted Aspire OpenSSL dev cert (`SSL_CERT_DIR`). Local W6 verification executes all Aspire/CLI/Config unit suites, recorded Aspire 17.0.0 SDK compilation (`generated-helpers-compile_test.ts`), and full live PostgreSQL 18.6 integration (`drizzle-w6-postgres_live_test.ts`) against DinD `postgres:18.6`; hosted GitHub Actions CI (`ubuntu-latest`) runs the full `scaffold-runtime`, `scaffold-runtime-sqlite`, and `drizzle-postgres-18` suites.
3. **`packages/cli/src/kernel/templates/aspire/helpers/tests/fake-postgres-server.ts` Protocol Upgrade:**
   - Replacing `npm:pg` with pure-TS `drizzle-orm/postgres/client` switches the AppHost credential readiness probe from PostgreSQL v3 simple query (`Q`) to extended query (`Parse`/`Bind`/`Describe`/`Execute`/`Sync`). `fake-postgres-server.ts` is extended to answer both simple and extended v3 frames cleanly.
