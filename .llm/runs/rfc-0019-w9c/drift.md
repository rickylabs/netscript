# RFC 0019 W9c Drift Ledger

Record any intentional divergence from RFC 0019 or the approved plan here.

## Pre-Plan Drift Items (from Research)

- **D1 — Retain `@netscript/database/commands/postgres` without Prisma (preserving frozen `g09` benchmark & `@netscript/service/commands{,-relay}`):**
  - RFC 0019 Ledger #11 lists `packages/database/src/commands/ports/postgres-command-client.ts` alongside `PrismaSagaStore`, while explicitly stating `(preserve @netscript/database/commands ports re-exported by @netscript/service/commands{,-relay})`, and the frozen benchmark `packages/mcp/benchmarks/questions/g09.json:63` asserts `createPostgresCommandOutboxRelayStore`.
  - **Resolution:** Retain `@netscript/database/commands` and `@netscript/database/commands/postgres` as pure, zero-Prisma structural PostgreSQL command/outbox stores; delete `@netscript/database/commands/prisma` (`prisma-transactions.ts`) and remove `@prisma/instrumentation-contract` from `postgres-relay-recovery.ts`; run the `command-postgres` conformance suite directly on `postgres@4.3.0` + Drizzle `ns_sagas` with zero Prisma dependencies.
- **D2 — Retain `allocateConnections` on `@netscript/database` and `@netscript/database/commands/postgres`:**
  - Deleting `@netscript/database/adapters/postgres` removes the legacy subpath that previously re-exported pure connection-budget math (`allocateConnections`, `ConnectionPlan`, `Allocation`).
  - **Resolution:** Re-export `allocateConnections`, `ConnectionPlan`, and `Allocation` from `@netscript/database` and `@netscript/database/commands/postgres` so PostgreSQL pool budgeting remains available without any Prisma adapter dependency.
- **D3 — Keep `docs/site/` gate-green in W9c; defer full docs prose/guide rewrite to W10 (`#2800`):**
  - Deleting `packages/prisma-adapter-mysql` and removed `@netscript/database` / `@netscript/contracts` / `@netscript/plugin` / `@netscript/auth-better-auth` / `@netscript/plugin-sagas-core` exports requires updating affected reference pages, `xref.ts`, `catalog.mjs`, `check-exports-drift.ts`, `snippet-supports.ts`, `coverage*.json`, `copy-baseline.json`, and compiled snippets in W9c so hosted CI (`Deploy docs site to Pages` + `quality`) stays 100% green. Full user-facing guides, upgrade documentation, consumer skills, and guarded benchmarks remain scoped to W10 (`#2800`).
