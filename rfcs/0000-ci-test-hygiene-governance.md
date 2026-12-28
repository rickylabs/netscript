---
rfc: 0000
title: CI, Test Suite, and Repository Hygiene Governance
status: Draft
authors: ["@rickylabs"]
created: 2026-12-25
tracking-issue: TBD
target-milestone: Docs & Quality
---

# CI, Test Suite, and Repository Hygiene Governance

## Summary

Extend NetScript's Architecture Doctrine with **Chapter 13 (Testing, CI Efficiency, and Repository
Hygiene)**, anti-patterns **`AP-28` through `AP-35`**, and **four executable fitness gates**
(`F-22`, `F-23`, `F-24`, `F-25`) wired directly into required CI checks so that tests, GitHub
Actions workflows, run artifacts, and READMEs are governed with the same structural discipline as
framework source code.

## Motivation

NetScript's 12 existing doctrine chapters govern package and plugin architecture cleanly, yet
contain only one test anti-pattern (`AP-18`), one unimplemented test fitness gate (`F-10`), and
zero rules governing CI workflow efficiency, test deduplication, or repository hygiene. Thirteen of
fourteen fitness scripts listed in Doctrine Chapter 09 were never created, leaving agents without
machine-checked boundaries when adding verification tests or workflow jobs.

A repo-wide empirical audit on `origin/next` (`78f78ced3`, updated against `8ce865057` after PR
`#3308` merged on 2026-12-25) measured the resulting cost:

1. **Public concurrency cap saturation (not financial billing):** `rickylabs/netscript` operates
   under GitHub's public-repo **20-concurrent-job limit**. Across `2026-12-18..2026-12-25`
   (including a Dec 20 release burst), 21 active workflows generated **~11,500+ runs** (`11,313`
   across `total_7d` with `pr-metadata-gates.yml` API-capped at `2,500`; `11,732` across
   conclusions) consuming **~125,000 to 140,000 runner-minutes (~2,100+ runner-hours)**, averaging
   ~12.5 concurrent jobs 24/7. Before PR `#3308` scoped the `pages-deploy` mutex to `jobs.deploy`
   (`pages.yml:245-251`), Pages deploys experienced historical queues up to 3.3 hours.
2. **Stale sharding and multi-execution:** `.github/scripts/ci-test-shards.json` measures only
   **916 of 1,973** CI-discovered modules at HEAD (`8ce865057`, **53.6% unmeasured**, each
   defaulted to 1s), leaving full `ci.yml` runs at **20.1m median wall / 103.5 runner-min**.
   Roughly **195 test files** run 2x to 6x per PR across overlapping workflows
   (`ci-classify-changes.test.ts` 6x, `tools/docs-site` 16 files 3x, `packages/fresh-ui` 132 files
   2x, `apps/docs` 35 files 2x, `tools/figma-*` 11 files 2x, and `jsdoc-example-corpus_test.ts`
   compiling the full JSDoc corpus twice in Shard 1 for 279s plus a third time in `quality` for
   159s).
3. **Missing workflow guards and classifier bypasses:** **Five** PR workflows lack `concurrency:`
   (`fresh-ui-quality.yml`, `charts-quality.yml`, `code-quality.yml`,
   `figma-component-library.yml`, `surface-diff.yml`); **four** lack draft-PR skips
   (`command-postgres.yml`, `figma-component-library.yml`, `pages.yml`, `deploy-container.yml`);
   `ci-classify-changes.ts` routes `tools/fresh-ui-browser/docs-tests/**` into
   `fresh-ui-quality.yml` (burning 18m on a 1-file docs PR); `ci.yml:205` uses `== 'true'` instead
   of failing closed on empty `needs_deno`; and editing three gate-owned JSON baselines
   (`cli-quality-baseline.json`, `ci-test-shards.json`, `copy-baseline.json`) returns
   `needs_deno=false` (and `copy-baseline.json` also returns `needs_docs=false`).
4. **Brittle pseudo-tests and un-enforced README quality:** Over 2,200 lines of workflow-YAML
   substring greps create high friction on legitimate CI refactors, while `deno task
   docs:readme:check` is unwired from CI (failing 2/54 roots), `copy-baseline.json` grandfathers
   **626 findings** across 45 READMEs, **51 of 110** non-run READMEs sit outside `COPY_GLOBS`,
   **47 of 54** lack an exact `## Permissions` heading (`43/54` counting heading variants; `26/54`
   zero mention), and `docs:readme-fences` masks 4 live `TS2307` errors behind stale floors.

## Guide-level explanation

Once this RFC is adopted, every PR that adds tests, edits `.github/workflows/*.yml`, commits run
artifacts, or updates a README follows four rules enforced in required `ci.yml` checks:

1. **Own every test once, in the required lane.** Unit and contract tests run in required `ci.yml`
   (`check-test`), never duplicated in advisory workflows (`pages.yml`,
   `figma-component-library.yml`, or `classify` self-checks). Docs-app tests under `apps/docs/**`
   (and `docs/content/**` while shared fixtures remain there) run in a lightweight `apps-docs-test`
   job aggregated into required `check-test` when `needs_apps_docs == 'true' && needs_deno ==
   'false'`, preserving branch-protection coverage without booting 6 Deno shards.
2. **Test behavior and parsed contracts, not raw YAML or prose strings.** Workflow policy
   invariants live in one parsed-YAML linter (`F-23`) backed by a checked-in workflow manifest
   instead of per-workflow substring greps. Transitional migration or bugfix checks carry a
   structured `@sunset` header naming the removal trigger (release version or issue).
3. **Keep shards fresh automatically and parallelism process-isolated.** A scheduled refresh job
   keeps `ci-test-shards.json` current (`update-ci-test-shards.ts`); PRs receive a non-blocking
   warning if cumulative drift exceeds 15%, while scheduled/release checks block. Because 133 test
   modules mutate process-global `Deno.env` and 17+ sites call `Deno.chdir`, shard speedup uses
   **process-level parallelism** (2 to 3 isolated `deno test` OS child processes per shard, with
   Garnet/Redis tests pinned to one dedicated shard), validated across at least 3 consecutive clean
   CI soak runs before promotion.
4. **Keep READMEs current by construction.** `deno task docs:readme:check` (`F-25`) runs in
   required `ci.yml:quality` on `env.RUN == 'true'`, enforces structural sections (including
   permissions), rejects `#NNN` process leaks, broken relative links, and malformed tables, exempts
   `publish: false` internal packages from JSR install/tagline checks, and requires zero
   grandfathered README `docs:copy` debt.

## Reference-level explanation

### 1. Doctrine Chapter 13 and Anti-Patterns (`AP-28`..`AP-35`)

Add `docs/architecture/doctrine/13-testing-ci-and-hygiene.md` defining eight anti-patterns:

| ID | Name | Rule |
| --- | --- | --- |
| `AP-28` | Workflow-YAML String-Grep Test | Never assert workflow internals via regex/substring greps over `.github/workflows/*.yml`; use `F-23` (parsed YAML + policy manifest) or executable contract tests (such as the bash aggregator test in `ci-shard-workflow.test.ts:55` and parsed RFC 0025 OIDC confinement). |
| `AP-29` | Cross-Workflow Test Duplication | Never run the same test suite in both required `ci.yml` shards and an advisory workflow. Keep required coverage in `ci.yml` (matching GitHub rulesets `quality`, `check-test`, `deps-report`) and remove advisory duplicates. |
| `AP-30` | Unbounded One-Off / Migration Test | Any test guarding a one-time migration, rename, or temporary deprecation shim must carry `@sunset <release|issue>` and be deleted once the trigger lands. |
| `AP-31` | Stale Shard Manifest & Unsafe In-Process Parallelism | Keep `ci-test-shards.json` refreshed via scheduled JUnit timing runs (<= 15% unmeasured drift), and never enable raw in-process `deno test --parallel` across modules that call `Deno.env.set` or `Deno.chdir`; use OS process-level sharding instead. |
| `AP-32` | Ungated / Uncached Workflow | Every workflow must be registered in `ci-workflow-policy.json` with its class-appropriate `concurrency:` policy (PR cancellation for non-deploy jobs, explicit allowlist for deliberate `cancel-in-progress: false` on serialized `e2e-cli` tiers or `next` pushes), draft-PR skip paired with `ready_for_review` in `pull_request.types`, deploy-only mutexes, cached Playwright browsers, and fail-closed `classify` guards (`!= 'false'`). |
| `AP-33` | Classifier Gate-Baseline Bypass | Every gate-owned JSON baseline (`cli-quality-baseline.json`, `ci-test-shards.json`, `copy-baseline.json`) must route to its owning required gate (`deno: true` and/or `docs: true`), with regression tests also pinning `axe-baseline.json` (`freshUi: true`) and `jsr-package-settings.json` (fallback all-gates). |
| `AP-34` | Code/Test Dependency on `.llm/runs/**` | Never import or read `.llm/runs/**` at runtime or test time from `.ts`/`.tsx`/`.js`/`.mjs` files under `packages/`, `plugins/`, `apps/`, or `tools/`. Copy needed fixtures into package-owned `tests/fixtures/` with provenance metadata (prose/provenance text files may cite historical run paths). |
| `AP-35` | Stale or Process-Leaking README | Publishable package/plugin READMEs must satisfy `F-25` (`## Install`, compiling `## Quick example` or `## Quick start`, `## Permissions`, public `## Docs`, zero `#NNN` leaks, zero malformed tables, zero `docs:copy` debt). |

### 2. Gate Numbering and Required CI Wiring

Fitness gate IDs follow the existing sequence (`F-1`..`F-19`, `F-20` reserved by RFC 0018, `F-21`
existing). This RFC and its companion archival RFC assign **`F-22` through `F-25`** consecutively
with no numbering gaps.

Because `deno task arch:check` runs only in non-required `code-quality.yml:55-59` (whose `paths:`
filter excludes `*.md` under `packages/` and `plugins/`, `.github/**`, `.llm/runs/**`, and
`tools/**`), `arch:check` alone is **not blocking**. Blocking enforcement runs inside required
`ci.yml:quality` with explicit step conditions matched to the diffs each gate protects:

| Gate | Script | `ci.yml:quality` Step Condition | Behavior |
| --- | --- | --- | --- |
| **`F-22`** (Test Hygiene) | `.llm/tools/fitness/check-test-hygiene.ts` | `if: env.RUN_DENO == 'true' \|\| needs.classify.outputs.needs_apps_docs == 'true'` (plus `AP-33` routing) | **Block** on: (a) `discoverTests()` returning any `.llm/runs/**` module (pending PR `#3309`; explicit `deno test .llm/runs/...` CLI runs remain allowed via `--ignore=.llm/runs/` and `SKIP_PATHS` to preserve RFC 0019 `effect-parity_test.ts`), (b) code imports or file-read calls targeting `.llm/runs/` in `.ts`/`.tsx`/`.js`/`.mjs` files under `packages/`, `plugins/`, `apps/`, `tools/` (prose/README/PROVENANCE files exempt). **Warn on PRs / block on `--strict-drift` (scheduled & release checks):** `ci-test-shards.json` unmeasured drift > 15% (never punishes unrelated PRs; paired with an automated shard-refresh workflow). **Warn:** test files > 500 LOC (realizing `F-10` as a ratchet). |
| **`F-23`** (CI Workflow Hygiene) | `.llm/tools/fitness/check-ci-workflows.ts` | **Unconditional** (like `release:preflight` at `ci.yml:406-408`) | Parses every `.github/workflows/*.yml` with `@std/yaml` against a checked-in policy manifest (`.llm/tools/fitness/ci-workflow-policy.json`). Fails closed on any unlisted workflow; enforces class-specific `concurrency:` (supporting boolean `true`, allowlisted deliberate `false` on `e2e-cli` tier jobs & deploy-only jobs, and expression validation such as `pages.yml:83` ensuring PR runs cancel in progress); requires `ready_for_review` in `pull_request.types` whenever `draft == false` is checked; verifies `main`/`next` base parity, no Pages deploy on PRs, label overrides, and fail-closed `classify` / `check-test` predicates (`!= 'false'`). |
| **`F-24`** (Run-Artifact Hygiene) | `.llm/tools/fitness/check-run-artifacts.ts` | **Unconditional** (like `release:preflight`) | Specified in [`0000-run-artifact-archival-policy.md`](./0000-run-artifact-archival-policy.md). Runs unconditionally so `.llm/runs/**`-only PRs (which classify as `NONE` at `ci-classify-changes.ts:301-304`) never bypass it. |
| **`F-25`** (Unified README Standard) | `.llm/tools/validation/check-readme-standard.ts` | `if: env.RUN == 'true'` (`needs_deno \|\| needs_docs`, matching `ci.yml:529-535`) | For publishable units (`packages/*` and `plugins/*` where `publish !== false`, 53 JSR units): H1 `# @netscript/<name>` matching `deno.json`; tagline <= 250B; opener <= 60 words; required `## Install` (no hardcoded version), `## Quick example` or `## Quick start` (keeping both accepted for 7 existing READMEs; update `docs/site/_includes/readme-template.md`), `## Permissions` (or `## Required permissions`, stating explicit Deno flags or `"Requires no Deno permissions."`, exempting Archetype 1 pure-contract packages when marked; this checks structural presence only and does not replace `F-9`'s static `Deno.*` audit), `## Docs` (public URL, zero raw `docs/site/` paths); zero `#NNN` leaks; zero malformed tables; zero broken relative links; soft warning > 2,500 words. Non-publishable workspace/app/tool/example READMEs (`packages/bench/README.md`, `apps/*/README.md`, `tools/**/README.md`, `resources/examples/*/README.md`) are exempt from JSR `## Install`/tagline checks and added to `COPY_GLOBS` + link/table checks. |

**`publish-readiness.ts` compatibility:** Because `.llm/tools/release/publish-readiness.ts:11,321`
directly imports `validateReadmeStandard`, Wave 4 PR 4A remediates all P0 to P3 READMEs **before**
Wave 4 PR 4B enables strict `F-25` defaults.

### 3. Required `apps-docs-test` Lane and Fail-Closed `check-test`

Both GitHub rulesets (`18459345` `main`, `29725688` `next`) require exact contexts `quality`,
`check-test`, and `deps-report` and remain untouched. To deduplicate `apps/docs/tests/**` (35 test
files) out of `pages.yml:build` without losing required coverage when `apps/docs/**` or
`docs/content/**` changes (which `ci-classify-changes.ts:239-245` classifies as `needs_deno: false`):

1. Add a new **`appsDocs` / `needs_apps_docs`** output to `ci-classify-changes.ts` (true for
   `apps/docs/**` and `docs/content/**` until Wave 5 decouples shared fixtures, with unit tests).
2. Fix `ci.yml:205` (`RUN` env) to fail closed (`needs.classify.result != 'success' ||
   needs.classify.outputs.needs_deno != 'false'`, matching `pages.yml:186`).
3. Add an `apps-docs-test` job to `ci.yml` gated on
   `if: ${{ !cancelled() && (github.event_name != 'pull_request' || github.event.pull_request.draft == false) && (needs.classify.result != 'success' || (needs.classify.outputs.needs_apps_docs == 'true' && needs.classify.outputs.needs_deno == 'false')) }}`.
4. Update `check-test` (`ci.yml:363-373`) to `needs: [classify, check-test-shard, apps-docs-test]`
   and enforce the strict fail-closed predicate:
   ```sh
   (test "$SHARDS_RESULT" = success || { test "$SHARDS_RESULT" = skipped && test "$CLASSIFY_RESULT" = success && test "$NEEDS_DENO" = false; }) &&
   (test "$APPS_DOCS_RESULT" = success || { test "$APPS_DOCS_RESULT" = skipped && test "$CLASSIFY_RESULT" = success && (test "$NEEDS_DENO" = true || test "$NEEDS_APPS_DOCS" = false); })
   ```
   Update `ci.yml:668-721` (`lane-visibility`) to display `apps-docs-test` accurately, and extend
   the executable bash test in `ci-shard-workflow.test.ts:55` over the full truth table (including
   empty outputs, `cancelled`, and `failure`).

### 4. Workflow-Test Invariant Migration Table (Hard Deletion Gate)

No existing workflow test is deleted or trimmed until its replacement fails on a seeded violation
of **every** migrated invariant:

| Existing Test File | Current Invariants | New Owner | Action |
| --- | --- | --- | --- |
| `.github/scripts/draft-workflow-policy.test.ts` (RFC 0025:271-276) | `ready_for_review` handling (`:14-19`), `main`/`next` base parity (`:21-61`), no Pages deploy on PRs (`:71-72`), label overrides (`:111-125`), draft guards | `F-23` (`check-ci-workflows.ts` + `ci-workflow-policy.json`) | Replace once `F-23` fails on seeded violations for all 5 invariants; record RFC 0025 verification-pointer update |
| `.llm/tools/release/release-canary-workflow_test.ts` (1,031L; RFC 0025:271-276) | (a) RFC 0025 OIDC/secret confinement & `main`-only trust boundary; (b) parsed cross-workflow concurrency inventory across all workflows (incl. `pages-deploy` `queue: max` added by `#3308`); (c) ~80 brittle string greps (`sleep 120`, exact step text) | (a) Slimmed `release-canary-workflow_test.ts` (~180L, parsed YAML); (b) `F-23` `ci-workflow-policy.json` concurrency table; (c) deleted | Migrate (b) into `F-23` with seeded tests, keep (a) in slimmed file, drop (c) |
| `.llm/tools/docs/pages-workflow_test.ts` (extended by `#3308`) | `pages.yml` deploy-only mutex, `needs_pages_ui` gating, `light`-only non-scheme checks, 25-element `paths:` mirrors | Core mutex/gating invariants → `F-23` `ci-workflow-policy.json`; path-array mirrors → dropped | Migrate core guards into `F-23`, then delete `pages-workflow_test.ts` in the same PR removing its `pages.yml` & `deno.json:109` callers |
| `.github/scripts/ci-shard-workflow.test.ts` | (a) `shardCount` ↔ `matrix.index` parity & executable bash aggregator test (`L55`); (b) 6 YAML string greps | Keep (a) and extend truth table for `apps-docs-test` & fail-closed skip; drop (b) | Rewrite in Wave 2 |
| `.llm/tools/validation/fresh-ui-quality_test.ts` (376L) | (a) Frozen-lock rejection behavioral test (~35L); (b) ~340L YAML greps | Keep (a); move workflow guards to `F-23` | Rewrite (376L → ~35L) |

### 5. Doctrine, Harness, and Skills Registration List

Implementing this RFC updates every index that mirrors AP/F lists so no stale range claims remain
(specifically fixing the existing false `AP-1..AP-30` claim in harness docs):

- `docs/architecture/doctrine/13-testing-ci-and-hygiene.md` (new)
- `docs/architecture/doctrine/09-anti-patterns-and-fitness-functions.md` (reconcile script inventory
  and add `F-22`..`F-25`)
- `docs/architecture/doctrine/ref-migration-map.md`
- `.llm/harness/templates/evaluate.md` and `.llm/harness/gates/plan-gate.md`
- `.llm/harness/evaluator/anti-pattern-catalog.md` (add `AP-28`..`AP-35`)
- `.llm/harness/gates/fitness-gates.md` and `.llm/harness/gates/archetype-gate-matrix.md`
- `.llm/harness/DOCTRINE-REF.md` (update AP/F ranges accurately)
- `.agents/docs/README.md`, `.agents/skills/README.md` (index all 14 skill dirs; fix Fresh 2.x → 3),
  `.agents/skills/netscript-doctrine/SKILL.md`, `.agents/skills/netscript-harness/SKILL.md`, and
  `.agents/skills/netscript-tools/SKILL.md`

### 6. Protected Boundaries with Existing RFCs and Gates

- **RFC 0028 (`fresh3-docs-platform-and-architecture.md:404`):** `docs/site/` stays the permanent
  content source and `docs/site/_plan/` is preserved. Retiring advisory `pages.yml:parity` (already
  gated on `needs_pages_ui != 'false'` after `#3308` and not needed by `deploy`) is deferred until
  after `next -> main` cutover, an explicit RFC 0028 decision, and retargeting all live
  `docs/site/_site` consumers (`gen:agent-docs-prose` / `generated-carriers.yml`,
  `tools/docs-site/fresh-ui/check.ts`, `tools/docs-site/serve.ts`, `components.spec.ts`, and
  `benchmark-integrity.spec.ts`).
- **Aspire parity gate (`check-aspire-version-parity.ts`):** Keep
  `aspire-nuget-cache-policy.test.ts` (`L112`), demote `e2e-cli-prod-local.yml` to
  `workflow_dispatch`-only without deleting it (`L124`), and regenerate
  `aspire-surface-manifest.tsv` in any PR deleting a listed file.
- **RFC 0017 / RFC 0018 named tasks:** Keep `gates:test`, `docs:jsdoc-examples:test`, and
  `docs:snippets:test` task aliases working cleanly.

## Drawbacks

- Adds four checks to `ci.yml:quality` (small runtime overhead; measured before/after in Wave 3).
- Requires contributors adding a new `.github/workflows/*.yml` file to register its class and
  concurrency contract in `ci-workflow-policy.json`.
- Process-level shard parallelism adds orchestration code to `run-ci-test-shard.ts` and requires a
  3-run soak gate before promotion.

## Rationale and alternatives

- **Why four executable gates instead of broad paper rules:** Doctrine Chapter 09 shows unbuilt
  script specs rot into dead docs (13/14 missing). Four focused executable gates wired into
  required `ci.yml:quality` provide real enforcement without ceremony.
- **Why warn-on-PR + scheduled refresh for `F-22` shard drift:** Drift is cumulative and never
  skips tests (`ci-test-shards.ts:156`), so blocking random PRs when a threshold crosses would
  create false-red churn. Scheduled refresh + strict scheduled/release enforcement keeps shards
  balanced without punishing contributors.
- **Why process-level shard parallelism over `deno test --parallel`:** 133 `Deno.env.set` modules
  (31 touching `DURABLE_STREAMS_URL`) and 17+ `Deno.chdir` calls make in-process parallelism racy;
  OS child processes isolate `env` and `cwd` completely while sharing read-only `DENO_DIR`.
- **Why keep `pr-metadata-gates.yml` separate from `ci.yml`:** `ci.yml` does not trigger on
  `edited`/`labeled`; a job-level `if:` avoids runner consumption on non-`breaking` label events
  while keeping PR title `!` and `breaking` label re-evaluation live.

## Breaking changes and migration

This RFC introduces **no public `@netscript/*` API breaking changes**.

- Overdue `0.0.8` deprecated shims (`AUTH_API_DEFAULT_PORT`, `SAGAS_API_DEFAULT_PORT`,
  `TRIGGERS_API_DEFAULT_PORT`, `WORKER_CONCURRENCY`) are removed in a separate breaking PR
  (`feat(plugins)!:` with the `breaking` label and migration guide), outside this RFC.
- Existing README `docs:copy` debt (626 findings across 45 READMEs) and missing permissions
  sections are remediated in Wave 4 PR 4A before `F-25` strict mode activates in PR 4B.
- Updating RFC 0025's verification pointer (`draft-workflow-policy.test.ts` and
  `release-canary-workflow_test.ts`) is recorded explicitly when `F-23` passes its seeded tests.

## Prior art

- NetScript Architecture Doctrine Chapters 01 to 12 (`docs/architecture/doctrine/`).
- RFC 0017 (`fresh3-unified-web-runtime`), RFC 0025 (`next-pinned-jsr`), and RFC 0028
  (`fresh3-docs-platform-and-architecture`).
- PR `#3308` (`ci(pages): scope Pages mutex to deploy and gate heavy UI browser suites`).

## Unresolved questions

1. Should `F-10` (500-LOC test file cap) remain warning-only or ratchet to blocking for newly added
   test files while grandfathering existing large suites?
2. Should `surface-diff.yml` remain label-opt-in on PRs (zero runner cost when skipped) or switch
   to `workflow_dispatch` + `v*` tags only until issue `#309` resolves?
3. When after `next -> main` cutover should the RFC 0028 decision retiring advisory
   `pages.yml:parity` be scheduled?

## Future possibilities

- Weekly per-workflow runner-minute telemetry posted to a maintenance dashboard to catch CI
  regressions early.
- Extending `F-25` to validate generated JSR doc scores alongside `deno doc --lint`.
