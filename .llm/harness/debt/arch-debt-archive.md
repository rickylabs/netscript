# Architecture Debt Archive

Completed (`closed` and `resolved`) architecture debt entries archived from [`arch-debt.md`](./arch-debt.md).

## packages/cli — PLUGIN-USERLAND-SOURCE-COPY

- **Reason:** Maintainer/local `plugin add` copied full first-party plugin source into generated
  userland by default, and the public/prod path needed a regression lock proving it never copies
  source.
- **Owner:** CLI plugin copy flag gate.
- **Target:** PR #133.
- **Linked plan:** `.llm/tmp/run/fix-cli-plugin-copy-flag-gate--copy-gate/plan.md`
- **Created:** 2026-06-26
- **Status:** closed 2026-06-26 — local maintainer copy is now explicitly flag-gated with
  `--no-copy-source` as the opt-out while preserving runtime e2e's default first-party behavior;
  public `netscript plugin add` remains hardcoded to JSR stub generation and has a no-copy
  regression test.
- **Gate:** plugin-add unit tests, `packages/cli` publish dry-run, `scaffold.plugins`, and
  `scaffold.runtime`.

## packages/runtime-config — doctrine verdict Refactor

- **Reason:** Split single-file `mod.ts`; add subpaths if exports grow.
- **Owner:** Architecture doctrine follow-up.
- **Target:** 2026-Q3 doctrine remediation.
- **Linked plan:** `.llm/tmp/run/doc-harness-doctrine-refactor--harness-v2-plan/plan.md`
- **Created:** 2026-04-29
- **Status:** closed 2026-05-01 — Phase 11 completed the Archetype 6 v2 layout: public/maintainer
  feature slices, kernel adapters, template assets, binary edges, and executable CLI fitness gates
  now cover the former monoliths.
- **Gate:** F-1, F-5, F-6, F-7
- **Wave 1 closure evidence:** `feat-package-quality-wave1-contracts--contracts` slice 10 split
  `packages/runtime-config/mod.ts` into `src/domain/types.ts`, `src/application/loader.ts`,
  `src/application/watcher.ts`, and `src/diagnostics/summary.ts`; `deno check`, `deno doc --lint`,
  `deno publish --dry-run --allow-dirty`, `deno test --allow-all`, `deno lint`, and
  `deno fmt --check` pass for the package.

## packages/config — AP-1 / doctrine verdict Refactor (schema.ts 945 LOC)

- **Reason:** `schema.ts` is above the doctrine file-size threshold and should split by concept.
- **Owner:** Architecture doctrine follow-up.
- **Target:** 2026-Q3 doctrine remediation.
- **Linked plan:** `.llm/tmp/run/doc-harness-doctrine-refactor--harness-v2-plan/plan.md`
- **Created:** 2026-04-29
- **Status:** closed 2026-05-01 — public local-source and monorepo behavior moved behind the
  maintainer command graph; `deno task arch:check` enforces public/maintainer isolation.
- **Gate:** F-1, F-5, F-10

## packages/config — AP-16 root helpers.ts

- **Reason:** Root `helpers.ts` held saga authoring input types behind a generic helper name.
- **Owner:** Wave 1 contracts and schemas.
- **Target:** S1 alpha package-quality wave.
- **Linked plan:** `.llm/tmp/run/feat-package-quality-wave1-contracts--contracts/plan.md`
- **Created:** 2026-06-06
- **Status:** closed 2026-06-06 — slice 11 renamed `helpers.ts` to `src/domain/saga-inputs.ts` and
  kept the public `defineSagas`/input type exports stable through `src/public/mod.ts`.
- **Gate:** F-11, AP-16, `deno check mod.ts`

## packages/contracts — AP-16 helpers directory

- **Reason:** Root `helpers/` held query and transform helpers behind a generic folder name.
- **Owner:** Wave 1 contracts and schemas.
- **Target:** S1 alpha package-quality wave.
- **Linked plan:** `.llm/tmp/run/feat-package-quality-wave1-contracts--contracts/plan.md`
- **Created:** 2026-06-06
- **Status:** closed 2026-06-06 — slices 19 and 20 moved `paginated-query.ts` and `transform.ts`
  into `src/application/` as role-named modules and removed the `helpers/` directory.
- **Gate:** F-11, AP-16, `deno check mod.ts`

## packages/contracts — T4 slow-type publish carve-out

- **Reason:** Heavy Zod-derived contract helpers still require `deno publish --allow-slow-types`
  under Deno 2.8 publish analysis. This is accepted score-impacting debt for the toolchain upgrade,
  not a workspace default.
- **Owner:** Toolchain upgrade T4 follow-up.
- **Target:** Narrow public contract helper return types before beta.
- **Linked plan:** `.llm/tmp/run/chore-deno-2.8-aspire-13.4-upgrade--research/plan.md` (LD-5).
- **Created:** 2026-06-15
- **Status:** closed 2026-07-12 — Deno 2.9 publish analysis passes without the carve-out; the
  package task now enforces the normal no-slow-types bar.
- **Gate:** F-6; close when `packages/contracts` dry-run passes without `--allow-slow-types`.

## packages/cli — CommunityToolkit Deno/SQLite TypeScript AppHost re-enable deferred

- **Reason:** Originally deferred while the scaffold used `_aspire-compat.mts` plus generated
  `builder.addExecutable(...)` registrations for Deno resources. Superseded in epic #2278 by
  first-party `Aspire.Hosting.JavaScript@17.0.0` (`builder.addDenoApp(...)`, `.withDenoTask(...)`,
  `.withDenoConfig(...)`, `.withDenoPermission(...)`) and direct `@netscript/aspire/*` helper
  imports (also retiring D-7 `_aspire-compat.mts` duplication). SQLite remains modeled through a
  non-secret file-path parameter (`builder.addParameter(...)` at `generate-register-infrastructure.ts:105`),
  while External databases use `builder.addConnectionString(...)`.
- **Owner:** Epic #2278 (`epic/aspire-17-upgrade`, PR #2693).
- **Target:** Close on PR #2693 merge once both hosted `e2e-cli` runtime tiers pass at exact HEAD.
- **Linked plan:** `.llm/runs/epic-aspire-17-upgrade--2278/plan.md` (S2c/S3a/S3b/S6).
- **Created:** 2026-06-27
- **Status:** closed 2026-11-28 (epic #2278 / PR #2693) — proven at `21077ac3b` in hosted `e2e-cli` `run/46074769676` (`scaffold-runtime` Postgres `124/124` artifact `15234862287`, `scaffold-runtime-sqlite` `116/116` + showcase `8/8` artifact `15235276207`, `0` skipped; Round-4 independent `IMPL-EVAL` verified zero product defects).
- **Gate:** Close after hosted `e2e-cli` (`scaffold-runtime` + `scaffold-runtime-sqlite`, `RUN=true`)
  passes at PR #2693 HEAD with `addDenoApp` live and D-7 retired.

## packages/cli — ISSUE-167-PLUGIN-REMOVE-UNINSTALL

- **ID:** `ISSUE-167-PLUGIN-REMOVE-UNINSTALL`
- **Title:** `plugin remove` / uninstall is not implemented.
- **Context:** Issue #167 makes plugin install add-only: the CLI resolves, validates, confirms, runs
  the plugin-owned `./scaffold`, verifies integrity, and applies deterministic artifacts. No reverse
  operation removes generated files, config entries, DB schema additions, Aspire contributions, or
  post-install side effects.
- **Why deferred:** The approved #167 scope is the marketplace install foundation. D5 intentionally
  required deterministic, self-contained scaffold outputs so uninstall can be designed later without
  blocking official plugin installation or the true-userland no-copy gate.
- **Trigger to revisit:** User-gated `plugin remove` / uninstall program; require an uninstall
  manifest or reverse-plan contract plus add/remove/re-add e2e coverage for at least one official
  plugin before advertising removal.
- **Reason:** Add-only install is intentionally accepted for #167; removal semantics need separate
  design for ownership, conflict handling, generated DB artifacts, and user-edited files.
- **Owner:** Future CLI plugin lifecycle program.
- **Target:** Before marketplace uninstall is documented or exposed as supported.
- **Linked plan:** `.llm/tmp/run/issue-167-marketplace-plugin-install/plan.md` (Non-Scope, D5, S12).
- **Created:** 2026-06-28
- **Status:** closed by #1236 / PR #1237 (2026-08-04).
- **Gate:** New uninstall contract and `e2e:cli` add/remove/re-add suite pass without orphaned
  generated artifacts or user-authored file deletion.
- **Closure evidence:** Installed package metadata now drives a preflight removal plan; host cleanup
  is rollback-safe, and the public install/remove/doctor lifecycle test restores owned config and
  generated wiring. The full `scaffold.runtime` retry passed 71/71 with cleanup.

## packages/cron — AP-17 / doctrine verdict Refactor

- **Reason:** `interfaces/` should become `ports/`; adapter classes should be named by technology.
- **Owner:** Architecture doctrine follow-up.
- **Target:** 2026-Q3 doctrine remediation.
- **Linked plan:** `.llm/tmp/run/doc-harness-doctrine-refactor--harness-v2-plan/plan.md`
- **Created:** 2026-04-29
- **Status:** closed 2026-06-07 — corrected during Wave 2c after the previous 2026-05-01 closure
  note was found to reference unrelated CLI permission documentation while
  `packages/cron/interfaces/` still existed. Real evidence: `packages/cron/interfaces/` was renamed
  to `packages/cron/ports/`, the public `./types` export was replaced with `./ports`, and
  `tasks.check` now checks `ports/mod.ts`.
- **Gate:** F-3, F-11

## packages/database — AP-17 / doctrine verdict Refactor

- **Reason:** The package has `ports/`. W1 must verify layering and explicit composition
  when the narrow ports land. The legacy adapter remains until its consumers migrate.
- **Owner:** RFC 0019 database maintainers (#2791, #2799).
- **Target:** W1 checks, W9 closure.
- **Linked plan:** RFC 0019 § Required Architecture Doctrine Amendments, #2790.
- **Created:** 2026-04-29
- **Status:** closed 2026-12-23 — W9c (#2799 / PR #3238) deleted the legacy Prisma adapter,
  extensions, scripts, tracing, and testing modules; `packages/database` now contains only narrow
  ports, browser-safe contracts, transaction runtime scopes, connection-string parsers, `pg-fast`,
  and PostgreSQL command stores with F-3 and F-11 passing (`FAIL=0 WARN=0`).
- **Gate:** W9 must show passing F-3 and F-11 on the database family, no legacy adapter,
  no `interfaces/` folder, and an explicit composition root.

## packages/database — AP-3 (DatabaseAdapter)

- **Reason:** `DatabaseAdapter<TClient>` in `ports/database-client.ts` groups unrelated
  responsibilities. W1 introduces the seven narrow ports before consumers move.
- **Owner:** RFC 0019 database maintainers (#2791, #2799).
- **Target:** W9 removal.
- **Linked plan:** RFC 0019 § W1 and W9, #2790.
- **Created:** 2026-12-16
- **Status:** closed 2026-12-23 — W9c (#2799 / PR #3238) removed `DatabaseAdapter<TClient>`,
  its exports, factories, mocks, and final callers; `git grep -n -w DatabaseAdapter -- packages plugins`
  returns 0 matches, and all consumers type-check against the narrow database ports.
- **Gate:** Remove the interface, exports, factories and final callers. Require zero live
  references from `git grep -n -w DatabaseAdapter -- packages plugins`, passing public
  surface and layering checks (F-5, F-3), and consumer type checks against the narrow ports.

## packages/queue — AP-16 / doctrine verdict Refactor

- **Reason:** `utils/` needed role-named placement under the doctrine vocabulary; the carried-in
  `internal/` concern is not debt because F-11 and doctrine folder vocabulary explicitly allow
  `internal/`.
- **Owner:** Architecture doctrine follow-up.
- **Target:** 2026-Q3 doctrine remediation.
- **Linked plan:** `.llm/tmp/run/doc-harness-doctrine-refactor--harness-v2-plan/plan.md`
- **Created:** 2026-04-29
- **Status:** closed 2026-06-07 — Wave 2c slice 1 renamed `packages/queue/utils/` to
  `packages/queue/validation/` and `packages/queue/interfaces/` to `packages/queue/ports/`.
  `packages/queue/internal/` is retained as F-11-allowed. The older doctrine handoff wording that
  said to lift `internal/` conflicts with the F-11 allow-list; the gate is the source of truth for
  this closure.
- **Gate:** F-3, F-11

## packages/telemetry — doctrine verdict Refactor

- **Reason:** Confirm port/adapter split and expose OTEL adapter as a subpath export.
- **Owner:** Architecture doctrine follow-up.
- **Target:** 2026-Q3 doctrine remediation.
- **Linked plan:** `.llm/tmp/run/doc-harness-doctrine-refactor--harness-v2-plan/plan.md`
- **Created:** 2026-04-29
- **Status:** closed (2026-07-06, #403 T2 — branch `feat/403-telemetry-t2`)
- **Gate:** F-3, F-5, F-6
- **Resolution:**
  - **F-3 (layering):** Forbidden `core/` removed — types moved to `src/domain/`, span/tracer
    lifecycle to `src/application/`, registry lifecycle to `src/application/registry/`. Provider
    ports live in `src/ports/`; OTEL provider adapters in `src/adapters/otel/`. Adapters import
    `ports` + the external `@opentelemetry/api` client only; `application` never imports `adapters`.
    Dead `src/instrumentation/sse.ts` (zero consumers) deleted; orphan `src/public/mod.ts` confirmed
    absent.
  - **F-5 (public surface):** OTEL adapter exposed as the dedicated `@netscript/telemetry/otel`
    subpath; added `@netscript/telemetry/query` (read-model) and `@netscript/telemetry/testing`
    (in-memory recorder); `@netscript/telemetry/registry` given a real facade; root `mod.ts` barrel
    completed with the primary tracing surface. `deno doc --lint` clean across the full
    11-entrypoint export set.
  - **F-6 (JSR publishability):** `deno publish --dry-run` green; `workspace-mutator` JSR
    rewrite-map covers every telemetry subpath (root, `/orpc`, `/otel`, `/query`, `/registry`,
    `/testing`). Env config validated with Standard Schema. All consumers in `packages/` +
    `plugins/` still compile; T1 TC-1..14 convention contract preserved.

## packages/triggers — doctrine verdict Restructure

- **Reason:** Flat files should lift into `application/`, `state/`, and `runtime/`.
- **Owner:** Architecture doctrine follow-up.
- **Target:** 2026-Q3 doctrine remediation.
- **Linked plan:** `.llm/tmp/run/doc-harness-doctrine-refactor--harness-v2-plan/plan.md`
- **Created:** 2026-04-29
- **Status:** RESOLVED 2026-07-03 (superseded) — the top-level `packages/triggers` package named in
  this heading no longer exists; it was superseded by `packages/plugin-triggers-core` (plus the
  `plugins/triggers` connector) during the plugin re-architecture. The successor package carries a
  doctrine-compliant role-named layout (`domain/`, `ports/`, `runtime/`, `adapters/`, `stores/`,
  `builders/`, `config/`, `contracts/`, `telemetry/`, `testing/`, `public/`) with no flat root-level
  source files, so the Restructure concern (lift flat files into role folders) is fully addressed by
  the successor rather than relocated. Heading retained as the historical record.
- **Gate:** F-3, F-11, F-13

## packages/plugin-triggers-core — T4 slow-type publish carve-out

- **Reason:** Trigger DSL and runtime inference types still require
  `deno publish --allow-slow-types` under Deno 2.8 publish analysis. This is accepted
  score-impacting debt for the toolchain upgrade, not a workspace default.
- **Owner:** Toolchain upgrade T4 follow-up.
- **Target:** Split trigger inference types and publish explicit public definition interfaces before
  beta.
- **Linked plan:** `.llm/tmp/run/chore-deno-2.8-aspire-13.4-upgrade--research/plan.md` (LD-5).
- **Created:** 2026-06-15
- **Status:** closed 2026-07-12 — Deno 2.9 publish analysis passes without the carve-out; the
  package task now enforces the normal no-slow-types bar.
- **Gate:** F-6; close when `packages/plugin-triggers-core` dry-run passes without
  `--allow-slow-types`.

## plugins/triggers — deferred trigger action scheduler missing (`triggers-defer-unsupported`)

- **Reason:** `DeferAction` models `kind: 'defer'` with an `until` timestamp, but the runtime has no
  one-shot scheduler/replay port that can re-dispatch the processed trigger action later. S2 now
  rejects the action through `TriggersError.unsupportedOperation` and DLQ instead of silently
  dropping it.
- **Owner:** Capability caveats follow-up.
- **Target:** Before advertising deferred trigger action dispatch as supported.
- **Linked plan:** `.llm/tmp/run/cap-s2-defer/brief.md`
- **Created:** 2026-06-19
- **Status:** closed 2026-08-04 by #1283. The core now publishes a one-shot defer/replay port and
  KV-backed scheduler; the plugin composes durable replay through the live definition registry.
- **Gate:** Replace the S2 DLQ rejection test with a deferred-dispatch test after a package-owned
  scheduler/replay port is designed.

## plugins/sagas — deferred Prisma SagaIdempotencyPort parity

- **Reason:** `PrismaSagaStore` previously provided durable saga state persistence while idempotency
  and applied-key storage remained backed by KV (`KvSagaIdempotencyStore` / `KvSagaAppliedKeyStore`).
- **Owner:** Prime-time saga durability follow-up.
- **Target:** Before advertising fully Prisma-only saga runtime persistence.
- **Linked plan:**
  `.llm/tmp/run/feat-framework-prime-time--supervisor/slices/sagas-prisma-store/plan.md`
- **Created:** 2026-06-20
- **Status:** closed 2026-12-23 — superseded and deleted in W9c (#2799 / PR #3238): `PrismaSagaStore`
  was removed in favor of the Drizzle `ns_sagas` atomic transition, applied-key, and outbox stores
  across all five SQL dialects (`postgres`, `mysql`, `mssql`, `sqlite`, `turso`).
- **Gate:** F-13; add Prisma idempotency/applied-key adapter tests and a Prisma-backed duplicate
  message runtime test.

## repo doctrine task — full historical scan remains red

- **Reason:** Before AS7 wiring, `deno run --allow-read .llm/tools/fitness/check-doctrine.ts` from
  the repository root exited nonzero on unrelated historical CLI/plugin doctrine debt. AS7 preserved
  that full scan as `deno task arch:check:repo` and made `deno task arch:check` run the auth-owned
  surfaces so the final auth slice has a green mechanical gate without refactoring out-of-scope
  packages.
- **Owner:** Architecture doctrine follow-up.
- **Target:** 2026-Q3 doctrine remediation.
- **Linked plan:** `.llm/tmp/run/doc-harness-doctrine-refactor--harness-v2-plan/plan.md`.
- **Created:** 2026-06-21
- **Status:** RESOLVED 2026-08-12 by #1585 — `arch:check:repo` now iterates the same
  `discoverDoctrineRoots()` selector as the curated task instead of evaluating the repository root
  as a package. Its only remaining mechanical A14 failure was the checker's own negative-control
  fixture string; the narrow leading quote/backtick data-line guard removes that self-reference
  while a real unresolved global remains a failing control. The task exits 0 across all 36 roots.
- **Gate:** `deno task arch:check:repo` exits 0 with no root-as-package A1 finding and no
  self-referential A14 finding; `deno task arch:check` remains green.

## release provenance — OIDC publish workflow deferred

- **Reason:** JSR's provenance/SLSA score factor is publish-time only. AS7 originally found only
  dry-runs and deferred OIDC publication.
- **Owner:** Release process automation follow-up.
- **Target:** Before first public auth package release.
- **Linked plan:** `jsr-scorecard.md` in branch `feat/prime-time/auth-as7-fitness`.
- **Created:** 2026-06-21
- **Status:** RESOLVED 2026-07-17 by #811 — stable and canary workflows use the checked-in
  `run-publish.ts` real-publish path with `id-token: write`; canary-first readiness and exact
  production-E2E evidence now gate stable publication. The first live canary remains runtime
  acceptance evidence and does not reopen this obsolete wiring debt.
- **Gate:** add a GitHub Actions publish workflow with `permissions: id-token: write` and JSR
  provenance enabled; satisfied structurally by `publish.yml` and `release-canary.yml` plus their
  workflow contract tests.

## packages/workers — AP-1 / doctrine verdict Restructure (task-executor.ts 1,287 LOC)

- **Reason:** `task-executor.ts` needs supervisor/executor/dispatcher split.
- **Owner:** Architecture doctrine follow-up.
- **Target:** 2026-Q3 doctrine remediation.
- **Linked plan:** `.llm/tmp/run/doc-harness-doctrine-refactor--harness-v2-plan/plan.md`
- **Created:** 2026-04-29
- **Status:** RESOLVED 2026-07-06 (superseded) — the top-level `packages/workers` package named in
  this heading no longer exists; it was superseded by `packages/plugin-workers-core` (plus the
  `plugins/workers` connector) during the plugin re-architecture. The 1,287 LOC monolith is gone:
  the successor `packages/plugin-workers-core/src/abstracts/task-executor.ts` is a 26 LOC abstract,
  so the supervisor/executor/dispatcher split concern is fully addressed by the successor rather
  than relocated. Heading retained as the historical record.
- **Gate:** F-1, F-3, F-13

## packages/sagas — AP-1 / doctrine verdict Refactor (list-transport.ts 847 LOC)

- **Reason:** `list-transport.ts` should split; compensation should be a builder method.
- **Owner:** Architecture doctrine follow-up.
- **Target:** 2026-Q3 doctrine remediation.
- **Linked plan:** `.llm/tmp/run/doc-harness-doctrine-refactor--harness-v2-plan/plan.md`
- **Created:** 2026-04-29
- **Status:** closed 2026-06-09 — Wave 4c slice C13 split the saga transport monoliths in
  `@netscript/plugin-sagas-core`: `src/transports/list-transport.ts` now owns the transport class
  and stable public re-exports while list command/key/recovery mechanics live in
  `src/transports/list-transport-commands.ts`; `src/transports/redis-transport.ts` was split the
  same way into `src/transports/redis-transport-commands.ts`. All four files are below the F-1 cap
  and the transport entrypoint still passes raw `deno check --unstable-kv`. Supersession note
  (2026-07-03): the top-level `packages/sagas` directory named in this heading no longer exists —
  the code and this resolved debt live entirely in `packages/plugin-sagas-core`; the heading is
  retained as the historical record.
- **Gate:** F-1, F-13

## packages/fresh — AP-1 / doctrine verdict Restructure (builders/mod.ts 1,110 LOC)

- **Reason:** `builders/mod.ts` should split per builder concern with subpath exports.
- **Owner:** Architecture doctrine follow-up.
- **Target:** 2026-Q3 doctrine remediation.
- **Linked plan:** `.llm/tmp/run/doc-harness-doctrine-refactor--harness-v2-plan/plan.md`
- **Created:** 2026-04-29
- **Status:** RESOLVED 2026-06-14 — Wave 5 consolidation Phase D split `builders/mod.ts` (1,110 LOC)
  into `src/application/builders/` per-concern modules; max file now 497 LOC (< 500). Independent
  IMPL-EVAL (run 27507518739, MiniMax M3, VERDICT APPROVED) confirmed F-1/F-5/F-11 PASS.
- **Gate:** F-1, F-5, F-11

## packages/fresh — F-7 full package doc-lint residue after 5d1

- **Reason:** 5d1 support-spine FAIL_FIX cannot make broad `deno task doc-lint` pass without
  implementing later 5d-owned public surfaces. The remaining diagnostics are concentrated in
  builders/defer/form/streams/query, including direct upstream TanStack/durable-streams public type
  exposure and missing JSDoc on later-slice symbols.
- **Owner:** Wave 5d `@netscript/fresh` chain; final closeout owner is 5d6 query/server/package
  surface.
- **Target:** Close before merging 5d into Wave 5 apps; 5d6 must prove `deno task doc-lint` passes
  from `packages/fresh`.
- **Linked plan:** `.llm/tmp/run/feat-package-quality-wave5-apps--5d-fresh/plan.md`;
  `.llm/tmp/run/feat-package-quality-wave5-apps--5d1-support/escalations/failfix-doc-lint.md`.
- **Created:** 2026-06-13
- **Status:** RESOLVED 2026-06-14 — `deno task doc-lint` now passes from `packages/fresh` (0
  findings, 12 entrypoints). Independent IMPL-EVAL (run 27507518739, MiniMax M3, VERDICT APPROVED)
  confirmed F-7/F-5 PASS at HEAD.
- **Gate:** F-7, F-5, `deno task doc-lint` from `packages/fresh`.

## packages/service — T4 slow-type publish carve-out

- **Reason:** Hono/oRPC service builder schemas still require `deno publish --allow-slow-types`
  under Deno 2.8 publish analysis. This is accepted score-impacting debt for the toolchain upgrade,
  not a workspace default.
- **Owner:** Toolchain upgrade T4 follow-up.
- **Target:** Make Zod schemas source-of-truth behind explicit exported service interfaces before
  beta.
- **Linked plan:** `.llm/tmp/run/chore-deno-2.8-aspire-13.4-upgrade--research/plan.md` (LD-5).
- **Created:** 2026-06-15
- **Status:** closed 2026-07-12 — Deno 2.9 publish analysis passes without the carve-out; the
  package task now enforces the normal no-slow-types bar.
- **Gate:** F-6; close when `packages/service` dry-run passes without `--allow-slow-types`.

## packages/plugin — AP-1 / doctrine verdict Restructure (types.ts 1,005 LOC)

- **Reason:** `types.ts` should split per concept and introduce `domain/` plus `ports/`.
- **Owner:** Architecture doctrine follow-up.
- **Target:** 2026-Q3 doctrine remediation.
- **Linked plan:** `.llm/tmp/run/doc-harness-doctrine-refactor--harness-v2-plan/plan.md`
- **Created:** 2026-04-29
- **Status:** closed 2026-06-08 — Wave 3 `@netscript/plugin` host track verified the old monolithic
  `types.ts` no longer exists. The package now exposes role-named `src/domain/`, `src/ports/`,
  `src/config/`, `src/cli/`, `src/sdk/`, `src/testing/`, and diagnostics surfaces through curated
  entrypoints. Remaining builder size debt is tracked separately below.
- **Gate:** F-1, F-3, F-5, F-11

## packages/plugin — T4 slow-type publish carve-out

- **Reason:** Plugin manifest/builder generic helpers still require
  `deno publish --allow-slow-types` under Deno 2.8 publish analysis. This is accepted
  score-impacting debt for the toolchain upgrade, not a workspace default.
- **Owner:** Toolchain upgrade T4 follow-up.
- **Target:** Reduce generic helper leakage behind explicit public plugin definition interfaces
  before beta.
- **Linked plan:** `.llm/tmp/run/chore-deno-2.8-aspire-13.4-upgrade--research/plan.md` (LD-5).
- **Created:** 2026-06-15
- **Status:** closed 2026-07-12 — Deno 2.9 publish analysis passes without the carve-out; the
  package task now enforces the normal no-slow-types bar.
- **Gate:** F-6; close when `packages/plugin` dry-run passes without `--allow-slow-types`.

## packages/plugin-streams-core — AP-13 console.warn runtime reporting

- **Reason:** `DurableStreamProducer` previously used `console.warn` for connection, pending-event,
  serialization, and primary-key visibility in published runtime code. The warning debt was accepted
  for alpha operator visibility until structured producer telemetry was available.
- **Owner:** `@netscript/plugin-streams-core` maintainers.
- **Target:** Completed by the #1326 reconnect supervisor telemetry integration.
- **Linked plan:** `.llm/tmp/run/feat-package-quality-wave4-runtimes--4a-streams-watchers/plan.md`
  (D6, slice 4).
- **Created:** 2026-06-08
- **Status:** closed 2026-08-09 by #1402; no broader AP-13 waiver or closure is implied.
- **Gate:** F-14, AP-13. `DurableStreamProducer` now emits receipt outcomes, retry/recovery/state
  metrics, and one publish span across reconnect. Manual F-14 evidence finds no executable
  `console.*` below `packages/plugin-streams-core/src`; the sole match is a documentation example in
  `src/diagnostics/inspect-stream-topic.ts`.

## packages/cli — AP-1 / doctrine verdict Restructure

- **Reason:** `pipeline.ts` and `official-plugin-copier.ts` are monoliths; package should move
  toward Archetype 6 layout.
- **Owner:** Architecture doctrine follow-up.
- **Target:** 2026-Q3 doctrine remediation.
- **Linked plan:** `.llm/tmp/run/doc-harness-doctrine-refactor--harness-v2-plan/plan.md`
- **Created:** 2026-04-29
- **Status:** closed 2026-06-17 — Wave 6 completed the bounded A6 promotion for `@netscript/cli`:
  command registry/deploy target seams, scaffold/init pipeline split, JSON init output, preset
  extension seam, schema mirror, and final F-CLI gate sweep. The local `scaffold.runtime` fixture
  stayed `passed=41 failed=0`, CLI doc lint and CLI publish dry-run passed, and focused F-CLI gates
  pass. The only remaining related sub-item is the deliberately deferred
  `scaffold.published.runtime` proof, tracked to post-S3 step F rather than AP-1.
- **Gate:** F-1, F-3, F-10, AP-18 manual review
- **Slice 8 update:** `commands/init/pipeline.ts` was decomposed into
  `src/public/application/init/**`; this entry remains open for `official-plugin-copier.ts` and
  remaining CLI debt.

## packages/cli — cli/doctrine-drift-phase-10

- **Reason:** Phase 10 removed the audited master-era roots, but post-PR review found the package
  still failed the stricter readability and consistency bar now codified in Archetype 6 v2: command
  surfaces remain too flat, composition still owns command body shape, templates and adapters need
  normalized placement, and output/exit edges need hard enforcement.
- **Owner:** refactor-cli-doctrine-rewrite.
- **Target:** Close by slice 63.
- **Linked plan:** `.llm/tmp/run/refactor-cli-doctrine-rewrite/plan.md`
- **Created:** 2026-05-01
- **Status:** closed 2026-05-01 — Phase 11 slices 49-63 completed the kernel rename, binary
  extraction, vertical slicing, declarative composition, exit discipline, template consolidation,
  and executable F-CLI-1..31 gate wiring for the CLI package.
- **Gate:** F-CLI-1..31 plus universal F-16, F-17, F-18

## packages/cli — cli/archetype-6-v2-pending-scripts

- **Reason:** Slice 48 registers Archetype 6 v2 gates F-CLI-14 through F-CLI-31 before all
  enforcement scripts exist. Temporary manual evidence is allowed only while Phase 11 implements the
  scripts.
- **Owner:** refactor-cli-doctrine-rewrite.
- **Target:** Close by slice 62.
- **Linked plan:** `.llm/tmp/run/refactor-cli-doctrine-rewrite/plan.md`
- **Created:** 2026-05-01
- **Status:** closed 2026-05-01 — slice 62 added and wired the F-CLI-14..31 fitness scripts;
  `deno
  task arch:check` runs without `pending-script marker` output.
- **Gate:** F-CLI-14..31

## packages/shared — AP-2 / doctrine verdict Rewrite (datetime.ts 1,112 LOC)

- **Reason:** `utils/datetime.ts` should be replaced by `@std/datetime` or platform primitives;
  `shared` should shrink to cross-package identifiers.
- **Owner:** Architecture doctrine follow-up.
- **Target:** 2026-Q3 doctrine remediation.
- **Linked plan:** `.llm/tmp/run/doc-harness-doctrine-refactor--harness-v2-plan/plan.md`
- **Created:** 2026-04-29
- **Status:** RESOLVED 2026-07-06 (superseded) — the `packages/shared` package named in this heading
  no longer exists; the whole package was removed during the re-architecture. `utils/datetime.ts`
  was already deleted in Wave 0, and with the package itself gone the "shrink `shared` to
  cross-package identifiers" concern and the residual `@shared/utils` compatibility tracking are
  both moot. Heading retained as the historical record. (Prior note, retained: partially closed
  2026-06-05 — datetime helper deleted; published surface free of generic datetime helpers.)
- **Gate:** F-1 and F-2 closed for datetime; residual F-11 concern moot now that `packages/shared`
  is deleted

## packages/aspire/deno.json — `./helpers` alpha compatibility subpath (`aspire-helpers-subpath-shim`)

- **Reason:** The forbidden `helpers/` folder was removed, but
  `./helpers -> ./src/application/mod.ts` remains as an alpha compatibility subpath while generated
  AppHost/helper consumers migrate to `@netscript/aspire/application`.
- **Owner:** Future Aspire/AppHost generator migration group.
- **Target:** Remove the `./helpers` export after generated projects and package consumers import
  `@netscript/aspire/application`.
- **Linked plan:** `.llm/tmp/run/feat-plat-impl-foundation--plan-and-impl/plan.md` and
  `.llm/tmp/run/feat-plat-impl-foundation--plan-and-impl/drift.md`.
- **Created:** 2026-05-08
- **Status:** closed 2026-06-07 — Wave 2a slice 8 (`37665e2`) removed the `./helpers` export from
  `packages/aspire/deno.json`; grep for `@netscript/aspire/helpers` across `packages/` and
  `plugins/` returns zero consumers. F-5 (public surface matches export map), F-7 (doc-lint clean on
  all 8 entrypoints), F-11 (no `helpers/` folder) verified by IMPL-EVAL.
- **Gate:** F-5, F-7, F-11, F-18

## packages/auth-workos — subject-wide revocation unsupported (`auth-workos-subject-revocation`)

- **Reason:** `AuthSessionStorePort.revokeSubjectSessions` (#1384) backs `signout { everywhere:
  true }` and must do bounded work per call. kv-oauth meets it with a per-subject revocation
  instant, and better-auth wraps its upstream `api.revokeSessions`. `@workos-inc/node` has no
  user-wide revocation call, only paginated `listSessions` plus per-session `revokeSession`.
  WorkOS access tokens are also verified locally until they expire, so `@netscript/auth-workos`
  still throws `AuthBackendOperationUnsupportedError`. Global logout on a WorkOS deployment
  therefore returns `AUTH_PROVIDER_ERROR` (502).
- **Owner:** Auth layer follow-up (#2190).
- **Created:** 2026-10-10.
- **Status:** closed, 2026-10-11 (PR #2316).
- **Resolution:** Atomic KV subject fence/outbox and a service-owned bounded page worker. Cookie,
  session lookup, and configured bearer authenticators share the fence. Session
  tombstones retain refreshed-token protection through upstream success plus maximum token lifetime
  and clock skew. Provider and storage failures retry indefinitely with capped backoff. Tests in
  `packages/auth-workos/tests/subject-revocation_test.ts`,
  `packages/auth-workos/tests/workos-access-token_test.ts`,
  `plugins/auth/tests/services/workos-global-logout-http_test.ts`, and
  `plugins/auth/tests/services/workos-revocation-worker_test.ts` prove immediate sibling refusal,
  subject isolation, bounded paging/retry, recovery after prolonged outages, shipped registry/main
  composition, signal-triggered shutdown drain, tombstone TTL, clock skew, and REST/both RPC signout 200.
  Shipped lifecycle proofs are in `plugins/auth/tests/services/workos-composition_test.ts`.
- **Target:** 0.0.8 milestone (#2190, triage).
- **Gate:** Close when the WorkOS backend implements `revokeSubjectSessions`. Every session of the
  subject must fail authentication immediately, with no per-session work in the request, and
  `signout { everywhere: true }` must return 200 on a WorkOS deployment under test.

## packages/cli — bare-metal deploy targets ship without rollback/secrets bodies (`cli-deploy-target-rollback-secrets-deferred`)

- **Reason:** The canonical `DeployTargetPort` contract declares seven operations; the bare-metal
  service targets (`WindowsServiceDeployTarget`, `LinuxServiceDeployTarget`) implement six (`plan` /
  `emit` / `up` / `down` / `status` / `logs`) and leave `rollback?` / `secrets?`
  declared-unsupported (omitted from the shared `ServiceDeployTarget` base per LD-4). The
  kernel-domain `DeployTargetRegistry` descriptors are also not yet wired to inject the public
  `OsServicePort` + compile pipeline (a kernel→public import would violate hexagonal layering — see
  worklog drift D-S8); the live deploy path runs `deploy-group.ts` → `install-service-deploy` /
  `buildWindowsDeployment` directly, so the descriptors are scaffolding consumed only by tests
  today.
- **Owner:** Deployment-hardening follow-up (#341).
- **Created:** 2026-07-03 (#339/#340).
- **Update (2026-07-04, #341 / PR #374):** the operation bodies + delegation seam landed. Deploy-S5
  promoted `ServiceDeployTarget` to a genuine 7-op adapter — `WindowsServiceDeployTarget` and
  `LinuxServiceDeployTarget` now advertise `rollback`/`secrets` and delegate to the shipped
  deploy-core primitives (`secrets-convention`/`rollback-convention`/`health-gate`/
  `activation-convention`), with `up` health-gated, when the core ports are injected. The one
  residual — composing the registry descriptors onto the public `OsServicePort` + compile pipeline
  so `deploy <target> up|rollback|secrets` executes end-to-end off the descriptor path — is a
  kernel→public layering boundary and is now tracked distinctly by `DEPLOY-BAREMETAL-PUBLIC-WIRING`.
- **Status:** RESOLVED 2026-07-04 (superseded) — the `rollback`/`secrets` (+ health/OTEL) bodies and
  the injected execution-delegation seam landed in #341/#374; superseded by
  `DEPLOY-SECRETS-ROLLBACK-CORE` (bodies + seam) and `DEPLOY-BAREMETAL-PUBLIC-WIRING` (residual
  public-path wiring).
- **Gate:** Closed — bodies + delegation seam landed in #341/#374; residual public-path wiring
  tracked by `DEPLOY-BAREMETAL-PUBLIC-WIRING`.

## packages/cli — scaffolded `aspire/package.json` ships no companion lock (`scaffold-aspire-npm-island-no-lock`)

- **Reason:** Previously, the CLI scaffold emitted an unpinned `aspire/package.json` npm island
  requiring a manual `npm install`. Resolved in epic #2278 by replacing `aspire/package.json` +
  `tsconfig.apphost.json` with a native Deno workspace member `aspire/deno.json` (plus `"./aspire"`
  and `"sloppy-imports"` in root `deno.json`) and fail-closed legacy workspace preflight.
- **Owner:** Epic #2278 (`epic/aspire-17-upgrade`, PR #2693).
- **Target:** Close on PR #2693 merge once both hosted `e2e-cli` runtime tiers pass at exact HEAD.
- **Linked plan:** `.llm/runs/epic-aspire-17-upgrade--2278/plan.md` (S2a/S2b/S6).
- **Created:** 2026-06-25.
- **Status:** closed 2026-11-28 (epic #2278 / PR #2693) — proven at `21077ac3b` in hosted `e2e-cli` `run/46074769676` (`scaffold-runtime` Postgres `124/124` artifact `15234862287`, `scaffold-runtime-sqlite` `116/116` + showcase `8/8` artifact `15235276207`, `0` skipped; Round-4 independent `IMPL-EVAL` verified zero product defects).
- **Gate:** Close after hosted `e2e-cli` (`scaffold-runtime` + `scaffold-runtime-sqlite`, `RUN=true`)
  passes with zero `aspire/package.json` npm island emitted.

## plugins/triggers connector — TRIGGERS-CONNECTOR-DEFERRED-ROUTES + missing triggers-core backing (#172)

- **Reason:** The triggers connector (`plugins/triggers/services/src/`) was converged onto the
  canonical thin-connector shape (`createPluginService(router, {...}).serve()`) and now serves the
  full 11-route `@netscript/plugin-triggers-core` v1 contract. Five routes are **backed** by real
  runtime state (`describe`, `listTriggers`, `getTrigger`, `listEvents`, `getEvent`) and the raw
  HMAC webhook ingress is preserved as a `rawRoutes` entry. The remaining **six** routes
  (`fireTrigger`, `testWebhook`, `previewSchedule`, `enableTrigger`, `disableTrigger`,
  `subscribeEvents`) are **honestly deferred**: each throws with a "pending triggers-core runtime
  backing" message that oRPC maps to a server error (`subscribeEvents` is an async generator that
  throws immediately and never yields, so its SSE output schema is never violated). No backing was
  fabricated and no triggers-core capability was invented in this slice.
- **Why it is debt:** the deferred routes have no sound runtime seam in
  `@netscript/plugin-triggers-core` yet, and two backed routes synthesize/omit fields because the
  domain lacks them. The net-new triggers-core surface required to fully back the contract:
  1. **Manual / test-fire helper** — a runtime entrypoint to dispatch a trigger on demand (backs
     `fireTrigger`) and a webhook test-delivery helper (backs `testWebhook`).
  2. **Persistent enabled-state store** — there is no enabled/disabled store, so `listTriggers`/
     `getTrigger` currently **synthesize `enabled: true`** for every definition; `enableTrigger`/
     `disableTrigger` cannot persist state. Needs an enabled-state port plus
     `TriggerDefinitionBase.enabled` (and a domain `name` field — the connector currently **omits
     `name`** because the domain carries none, though the contract response allows it).
  3. **Cron preview engine** — a next-fire-times computation over a scheduled trigger's cron spec
     (backs `previewSchedule`).
  4. **Event-subscription / SSE seam** — a live event-stream port (backs `subscribeEvents`).
  - Note: the connector is **cast-free** — the raw webhook handler resolves the external path
    parameter against the loaded definitions and passes the definition's already-branded `.id` to
    `ingress.accept` (the same brand-free string-equality pattern as `listEvents`/`getEvent`), so no
    `TriggerId` brand cast is retained. A public `toTriggerId` / `toTriggerEventId` constructor in
    `@netscript/plugin-triggers-core/domain` would still be a convenience for net-new write paths,
    but it is **not** connector-soundness debt.
  - Separately: the triggers v1 contract erases its typed `errors` map through the sanctioned
    `as unknown as Parameters<typeof oc.errors>[0]` cast, so handlers cannot call
    `errors.INTERNAL(...)`; deferral throws a plain `Error` (oRPC -> 5xx) and `notFound` is used via
    the centralized `@netscript/contracts` helper (which casts `errors` internally). A typed
    `internalError({ errors, message })` helper in `@netscript/contracts` (mirroring `notFound`)
    would let deferrals/500s carry the typed `INTERNAL` shape.
- **Owner:** Triggers plugin + `@netscript/plugin-triggers-core` runtime (framework architecture).
- **Target:** A PLAN-EVAL-gated triggers-core runtime follow-up that adds the seams above; each
  unblocks its routes one at a time. Any `TriggerDefinitionBase` field addition (`enabled`, `name`)
  and any new domain brand constructor is a `@netscript/plugin-triggers-core` source change and must
  run as a WSL Codex daemon-attached slice, not the connector slice.
- **Linked plan:** `feat/scaffold-surface-167` triggers thin-connector convergence slice (#172).
- **Created:** 2026-06-30.
- **Status:** closed 2026-06-30 by #181 Slices 1-6. The connector now backs the six deferred routes
  through triggers-core seams: enabled/name fields + enabled-state store, manual dispatcher, webhook
  test delivery, cron preview engine, and in-process event subscription.

## packages/plugin-auth-core — AUTH-FITNESS-GATE-OVERFLAG

- **ID:** `AUTH-FITNESS-GATE-OVERFLAG`
- **Reason:** `AS7/F-AUTH-CAST` over-flagged two sanctioned auth type-soundness sites: the
  centralized oRPC error-map contract cast in `src/contracts/v1/auth.contract.ts`, and test-only
  `@ts-expect-error` / `as unknown` guards in `tests/contracts/auth-contract-soundness_test.ts`. The
  production auth code was already type-sound; the fitness gate was stricter than the AS7 intent and
  stricter than the equivalent sagas/workers contract soundness test treatment.
- **Fix:** Narrowed `.llm/tools/fitness/check-doctrine.ts` so the auth scanner recognizes the exact
  centralized `Parameters<typeof oc.errors>[0]` contract cast, keeps the router `any` exemplar as
  the only router exception, and exempts test paths (`tests/`, `_test.ts`, `.test.ts`) from the auth
  cast / `@ts-*` scan without relaxing production source checks.
- **Owner:** Architecture fitness gate maintainers.
- **Target:** #172 follow-up S-e.
- **Linked plan:** `.llm/tmp/run/feat-scaffold-surface-167--adapter-relocation/plan.md`
- **Created:** 2026-06-30.
- **Status:** closed 2026-06-30 — gate-correctness fix landed; auth production source and auth
  soundness tests were not edited.
- **Gate:** `deno task arch:check` green over all 13 configured roots (`FAIL=0` for every root).

## packages/cli — PLUGIN-LIST-MANIFEST-REGISTRATION-BLOCKER

- **ID:** `PLUGIN-LIST-MANIFEST-REGISTRATION-BLOCKER`
- **Reason:** After the centralized scaffold-CLI bridge restored execution of all five official
  plugin scaffolders, `scaffold.runtime` advanced past every `scaffold.plugin.*` install gate and
  failed at `scaffold.plugin-list`. The generated project contains the plugin sample files under
  `workers/`, `sagas/`, `triggers/`, `streams/`, and `auth/`, but `netscript plugin list` reads
  `plugins/<name>/scaffold.plugin.json`; the install path does not materialize that manifest under
  the generated `plugins/` registry tree.
- **Why deferred:** This is a distinct host install/list registration defect, not the S-f scaffold
  subprocess bridge regression. Expanding S-f into the plugin registry/list contract would fold in a
  separate #173 sub-phase.
- **Owner:** CLI plugin install/list registration seam.
- **Target:** Follow-up #173 plugin registry/list slice.
- **Linked evidence:** `.llm/tmp/run/feat-scaffold-surface-167--adapter-relocation/worklog.md` S-f.
- **Created:** 2026-06-30.
- **Status:** closed by S-g (`fix(cli): reconcile plugin install list contract`).
- **Gate:** Close when `deno task e2e:cli run scaffold.runtime --cleanup --format pretty` reaches
  `failed=0` past `scaffold.plugin-list` without weakening plugin scaffold execution.
- **Closing evidence:** S-g fresh-project reproduction changed from `plugin list` exit 1 on missing
  `plugins/workers/scaffold.plugin.json` to exit 0 with `workers` listed from `./workers/mod.ts`.
  The full `scaffold.runtime` suite now passes `scaffold.plugin-list` and advances to the distinct
  `runtime.wait.workers-api` boundary recorded below.

## plugin packages — PLUGIN-RUNTIME-DEPENDENCY-ENTRYPOINT-EXPORTS

- **ID:** `PLUGIN-RUNTIME-DEPENDENCY-ENTRYPOINT-EXPORTS`
- **Reason:** The #157 thin-dependency model forbids copying official plugin internals into
  generated projects. After S-g reconciled config registration and `plugin list`, the full runtime
  E2E fails at `runtime.wait.workers-api` because appsettings runtime resources still point at
  copied-package workdirs such as `plugins/workers`, which are intentionally absent. Moving runtime
  resources to package-spec execution requires an explicit public plugin executable-entrypoint
  contract for both service and background processes. Service packages already expose `./services`;
  background executables such as `@netscript/plugin-workers/bin/combined.ts` are not exported today.
- **Why deferred:** Adding exported runtime executable subpaths is a new public package-surface
  contract, not an install/register/list reconciliation. S-g's escape hatch required stopping rather
  than folding that contract into this slice.
- **Owner:** CLI plugin runtime / official plugin package maintainers.
- **Linked evidence:** `.llm/tmp/run/feat-scaffold-surface-167--adapter-relocation/worklog.md` S-g.
- **Status:** closed by PR #172 runtime-launch finalization (`8aaddbc1`, `4a991d16`).
- **Gate:** Close when official plugin packages expose supported executable entrypoints for the
  thin-dependency runtime and `deno task e2e:cli run scaffold.runtime --cleanup --format pretty`
  reaches `failed=0` without copying plugin internals into generated user projects.
- **Closing evidence:** `deno task e2e:cli run scaffold.runtime --cleanup --format pretty` exited 0
  on 2026-06-30 with `Summary: passed=48 failed=0`. The run used package-launched service/background
  plugin resources, passed every service/background wait gate, accepted the generic trigger webhook,
  listed trigger events, and validated the cross-service OTEL trace.

## packages/cli — DB-GENERATE-ASPIRE-COUPLING

- **ID:** `DB-GENERATE-ASPIRE-COUPLING`
- **Reason:** `netscript db generate` is pure, DB-less codegen (Prisma client + `@database/zod`
  schemas + the `schema/.generated/zod/crud.ts` barrel) but is **Aspire-coupled**: the shared
  `DbOperationRunner.executeDetached`
  (`packages/cli/src/kernel/adapters/database/operations/operation-runner.ts`) always runs
  `aspire start --apphost apphost.mts` and polls `aspire describe` before executing any db
  operation. So `db generate` cannot run where the aspire CLI / .NET is absent (deno-only CI,
  containerless dev), failing fast (~243ms, `aspire` command-not-found) even though no database,
  docker, or AppHost is required for codegen.
- **Evidence:** PR #208 `scaffold-static (deno-only)` CI failed at the `database.generate` e2e gate
  in 243ms while passing on aspire-equipped boxes and in `scaffold-runtime`. The scaffolded project
  already ships a standalone Aspire-less path — the db-workspace `deno task db:generate`
  (`prisma generate --generator client` + `scripts/generate-zod.ts` + `scripts/fix-zod-imports.ts`
  - `patch-prisma-client.ts`), which C14 wired into the static suites via the new `database.codegen`
    gate. That harness workaround unblocks CI but does not remove the coupling from the CLI command.
- **Why deferred:** Decoupling `db generate` from Aspire is a cross-package refactor of the CLI
  database kernel (`DbOperationRunner` / operation classification): pure-codegen operations must run
  their prisma/zod pipeline directly (as the scaffolded `db:generate` task already does) without
  booting the AppHost, while connect-requiring operations (`init`/`migrate`/`seed`) keep the Aspire
  path. That is a distinct DX slice from the #153 scaffold-surface work and out of scope for PR
  #208.
- **Owner:** CLI database kernel maintainers.
- **Target:** Follow-up DX slice (aspire-less `db generate`).
- **Linked evidence:** `.llm/tmp/run/feat-scaffold-crud-surface--impl/drift.md` (2026-07-01
  scaffold-static root-cause), PR #208 C14 (`fee58a6b`).
- **Created:** 2026-07-01.
- **Status:** closed 2026-12-23 — superseded by Drizzle zero-codegen architecture in RFC 0019
  W6–W9c (#2796, #2799 / PR #3238): Drizzle workspaces require no Prisma client generation step,
  and `netscript db dto-emit` / `netscript db check` run purely offline without Aspire.
- **Progress (2026-10-10, #1996 / PR #2170):** projects without `aspire/apphost.mts` (`init
  --no-aspire`) now run every `db` operation through the database workspace task
  (`DbWorkspaceTaskRunner`, selected by `selectDbOperationExecutor` in
  `packages/cli/src/kernel/adapters/database/operations/`). Projects that have an AppHost still route
  `db generate` through it, so this entry stays open for the Aspire-project codegen path.
- **Gate:** Close when `netscript db generate` completes DB-less codegen in a deno-only environment
  (no aspire CLI / .NET / docker) and the static suites can invoke the CLI command directly instead
  of the standalone `deno task db:generate` workaround.

## packages/cli — published plugin doctor module resolution (`cli-plugin-doctor-published-module`)

- **Reason:** Issue #1022 adds manifest-declared `.ts` doctor adapter modules resolved relative to
  copied plugin roots. Local and copied-source paths are tested, but a compiled CLI consuming a
  remotely published JSR plugin may not have a filesystem-backed `.ts` path at that root.
- **Owner:** CLI/plugin runtime integration.
- **Target:** Before claiming published-binary parity for plugin-contributed doctor checks.
- **Linked plan:** `.llm/runs/fix-1022-plugin-doctor-truth--codex/plan.md`; PR #1045.
- **Created:** 2026-08-01
- **Status:** closed 2026-08-12 by #1454 / PR #1574. The CLI now retains a package-backed source
  discriminator, transports the published manifest through a versioned bounded-child envelope,
  resolves the existing public `./doctor` export, and executes the contributed workers registry
  checks without a copied plugin root.
- **Gate:** Close when a compiled/public CLI installs a JSR plugin, resolves its doctor adapter,
  executes a contributed check, and reports import failures as structured doctor errors.
- **Closure evidence:** `behavior.package-backed-plugin-doctor` was demonstrated red before the
  product fix, red again after deliberately dropping bounded-probe permission metadata, and green in
  both the focused `scaffold.plugins` run and the serialized `scaffold.runtime` run. The latter
  executed 88 printed named gates with 0 failures and 0 skips, including the published workers
  doctor adapter. Its summary counts an unprinted 89th passed step because `suite-runner.ts` adds
  the Docker prune step without emitting a reporter event; see the W2-H `evidence.md`.

## packages/mcp — guidance contracts deepen over-cap tool-contract table (`mcp-tool-contracts-a8-1102`)

- **Reason:** PR #1404 adds the public `find_guidance` schemas to `src/domain/tool-contracts.ts`,
  deepening the evaluator-counted file from 301 to 367 lines against the 300-line A8/AP-1/F-1 cap.
  The same doctrine warning already exists on `origin/main`, so the package-root verdict adds no new
  finding, but growth inside an over-cap file is still debt.
- **Owner:** MCP contract-surface follow-up.
- **Target:** Before the next MCP public-tool expansion.
- **Linked plan:** `.llm/runs/release-0.0.5--orchestration/slices/w3-b1-1102/plan.md`; issue #1102;
  PR #1404.
- **Created:** 2026-08-09
- **Status:** closed 2026-12-22 by #2798 / PR #3228 (RFC 0019 W8). Docs/guidance tool schemas
  (`src/domain/docs/docs-tool-contracts.ts`), telemetry/doctor tool schemas
  (`src/domain/telemetry/telemetry-tool-contracts.ts`), and governed database tool schemas
  (`src/domain/db/db-tool-contracts.ts`) were extracted out of `src/domain/tool-contracts.ts`,
  reducing `tool-contracts.ts` from 493 lines to 240 lines (eliminating its F-1 over-cap warning).
  All new database domain and infrastructure modules are grouped into single cohesive subfolders
  (`src/domain/db/`, `src/infrastructure/db/`), adding only +1 subfolder each while keeping
  `src/domain/docs/` (12), `src/domain/telemetry/` (6), `src/domain/db/` (5), `src/ports/` (6),
  and `src/application/` (10) at or under the F-16 cardinality cap. Existing pre-W8 root-folder
  cardinality on `src/domain` and `src/infrastructure` remains tracked under `MCP-A6-V2-SHAPE`.
- **Gate:** Split docs/guidance input and output schemas into one role-named domain module consumed
  by the central contract registry; package tests, scoped gates, public schema parity, doctrine,
  doc-lint, and publish dry-run must remain green.

### 2026-10-31 maintenance extension — #2269

- **Reason:** Release citations add 10 lines to the already-deferred central contract table
  (459 → 469). The shared full corpus adds one real documentation asset group under
  `src/infrastructure` (17 → 18 immediate children), beyond the existing F-16 cap of 12.
  It replaces the CLI's stored corpus and MCP's curated copy; it does not introduce another corpus.
- **Cost:** Ten more schema lines remain in the central registry and one additional adapter-layer
  group must be considered during the existing MCP shape cleanup. No runtime resource or eager
  full-corpus decoding cost is accepted.
- **Owner:** MCP / internals maintainers; coordination in #2474, implementation #2269.
- **Target:** Before the next MCP documentation-tool or corpus-surface expansion.
- **Status:** DEBT_ACCEPTED for this scoped maintenance extension, subject to coordinator review.
- **Gate:** Extract the documentation schemas into their domain module and group existing docs
  adapters with the documentation assets so F-16 does not grow; preserve schema parity, every-page
  retrieval, independent citations, and green check/test/lint/fmt/doc-lint and carrier freshness.

## workers doctor export — unchanged module tag (`workers-doctor-module-baseline-2066`)

- **Reason:** The historical cancellation baseline lacked `@module` JSDoc on public `doctor.ts`,
  producing an unchanged F-JSR-2 failure. PR #2218 adds the tag and proves this module gate.
- **Owner:** Workers plugin public-surface maintainers.
- **Target:** Before the next stable workers release, no later than 2026-10-15.
- **Linked plan:** [archived run](https://github.com/rickylabs/netscript/blob/4135845140f3744f648f168841edcbacfcd28a1b/.llm/runs/fix-worker-job-cancellation--c2/plan.md).
- **Created:** 2026-10-08.
- **Status:** closed by PR #2218: `doctor.ts` carries `@module`, and the plugin JSR audit passes.
- **Gate:** F-JSR-2 module tag present and plugin JSR audit passes.

- **Evidence (#2218):**
  `deno run --allow-all .llm/tools/fitness/audit-jsr-package.ts --root
  plugins/workers` exits 0
  with zero FAIL findings. The module-documentation audit reports no F-JSR-2 finding. Existing
  source-layout and slow-type warnings remain separate from this satisfied module-tag gate. Full
  output is kept in the run record.

