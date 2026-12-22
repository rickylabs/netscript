# RFC 0019 W5 Worklog

- **Issues:** `#2795`, `#3057` (Part of `#2789`, Milestone `37`)
- **Branch:** `feat/drizzle-w5-plugins`
- **Base (`origin/next`):** `c254f600a2a2725c39d3a888d7de12107ab2e6b4` (merged W4 PR `#3207`)

## 2026-12-22 — Research & Plan Pass 1 -> Pass 2

- Completed W4 post-merge housekeeping (`#3207` marked `status:shipped`, `lanes.md` updated).
- Linked `#2795` and `#3057`, updated `#3057` label `status:triage -> status:plan`, created `feat/drizzle-w5-plugins` from `origin/next` (`c254f600a`).
- Committed initial run artifacts (`0c5f6f2fe`), opened Draft PR `#3215` (Milestone `37`), and dispatched independent read-only Plan-Gate Pass 1 (`gemini-helium`).
- Plan-Gate Pass 1 returned `FAIL_PLAN` with 6 blocking findings (`C1`–`C6`) and 7 recommendations (`R1`–`R7`), all verified against source:
  - `C1`: Aligned D3 table with the exact 15 `DbErrorCode` names and `[DbRpcCode, status, retryable]` mappings in `packages/database/src/contracts/error.ts` (+ `R6` explicit client-safe messages & stripped `cause` in `toORPCError`).
  - `C2`: Aligned D2.2 `healthChecks.database` return shape (`{ healthy, message?, latency? }`), optional `timeoutMs`/`signal` on `HealthCheckAdapterOptions`, `service-builder-impl.ts:241` readiness check, and `define-service.ts` `isDatabase()` + `dbExecutionContext` forwarding.
  - `C3`: Locked D2.3 `withDbExecutionContext` skip/re-entrancy/streaming invariants (skip when unauthenticated/`undefined`, reuse identical nested context, fail closed on mismatched nested context, detached async-iterator pulls see `undefined`).
  - `C4`: Added `saga-runner.ts`, `instance-query.ts`, `instance-query_test.ts`, `saga-projection-backend_test.ts`, and `saga-store-backend_test.ts` to Slice 3 with explicit `'database'` branching and fail-closed diagnostics (never falling through to Prisma).
  - `C5`: Removed non-existent `CONTRIBUTION_AXIS_SPECS`, fixed two-param `ContributionInput` & narrowed `PluginBuilder` return type for `withDatabaseSpaces`, and added `plugin-composition_test.ts` & `core-types_test.ts` to Slice 1.
  - `C6`: Capped `@netscript/auth-better-auth` root additions at 5 own symbols (20 own symbols total, `<= 20`) and switched `betterAuthProvider` to exact `DbDialect` (failing closed on `'mssql'` and `'pglite'`).
  - `R1`–`R7`: Renamed `unwrapPostgresDrizzle` -> `unwrapDrizzle`, clarified `DrizzlePostgresSagaProjection` concrete read helpers, locked `emitSpace` wire projection vs PG `jsonb` storage, added `operations` + `defaultOperation` requirement for `#3057`, corrected reference doc paths (`docs/site/reference/{auth,sagas,workers,triggers}/index.md`), and added `database/postgres/mod.ts` to plugin `check`/`doc-lint` tasks.
- Next: commit Pass 2 updates, push to PR `#3215`, and dispatch fresh Plan-Gate Pass 2 (`gemini-helium`).
