# Drift Log: `plan-rfc-multi-runtime-architecture--rfc`

Drift is append-only. Record facts that diverge from the plan, RFC, doctrine, or current-state
documentation.

## 2026-12-03 — Rebase onto `65652e201` & Complete Audit Corrections (Astra R1 & Fable 5.2 R1)

- **What:** Re-audited `origin/main` = `65652e201` via TypeScript compiler AST + `deno doc --json`,
  replacing `5ed3429c7` estimates.
- **Actual (`65652e201`):**
  - `TS1294`: `167` files / `284` diagnostics across 8 buckets (`non_cli_src`: `46`, `non_cli_test`:
    `17`, `cli_kernel`: `24`, `cli_public`: `39`, `cli_maint`: `1`, `cli_local`: `1`, `cli_tests`:
    `23`, `cli_e2e`: `16`); `0` `TS1484`.
  - Non-CLI `Deno.*` code hits: `201` files / `800` hits (`150` migrated across `S5a`–`S6e`, `51`
    explicitly classified authoring/e2e/bench/scripts/examples).
  - Public `deno doc --json` leaks: `30` type-ref/query entries across `16` members + `2`
    default-arg leaks (`@netscript/mcp` `./cli` `resolveDocsRoot`, `@netscript/plugin` `./adapter`
    `runPluginScaffoldCli`) = `18` members.
  - Scaffold templates: `27` of `178` `.template` files (`109` hits, `25` `Deno.env`) + `18`
    `packages/cli/src/kernel/templates/**` TS files (`108` emitted string `Deno.*` hits).
  - Spike Lane 7 SSE table: fixed missing `deno-flyleaf` SSE memory to `41.1 MiB/1k`
    (`REPORT.md:137`).
- **Action:** Updated RFC §3, §4.1, §6 and all 6 provenance files with zero unallocated files and
  `< 30` files/slice (`S1a`–`S8`).

## 2026-12-03 — Ratified Owner Decisions (`LD-1..LD-4`), Archetype 2 Reclassification & Shared Fresh 3 Boundaries

- **What:** Locked `LD-1` (JSR + `@jsr` compat only + `deno pack` CI gate), `LD-2` (`srvx@^1.0.x`
  only, drop `node-http-fast`), `LD-3` (Ant = experimental nightly non-required checksum-pinned
  GitHub release binary, auto-install disabled, `ant ./file.ts`, drop `adapters/ant` &
  `--runtime ant-edge`), `LD-4` (fail-closed Node/Bun KV/Queue/Cron without durable backend or
  `{ allowInMemory: true }`), reclassified `@netscript/runtime` primary structure to Archetype 2
  (`src/adapters/{deno,node,bun}/`) + Archetype 3 lifecycle overlay, preserved `0.0.x` root compat
  via additive `./portable` subpaths, registered `F-20` with cluster allowlists, wired `docs/site`
  SVG checks into CI/Pages, and fixed shared Fresh 3 `.output/` boundaries (`S7a`/`S7c`).
- **Severity:** `architectural`
- **Action:** Reflected unconditionally across `rfcs/0000-multi-runtime-architecture.md`, `plan.md`,
  `context-pack.md`, `research.md`, and `review-triage.md`.

## 2026-12-03 — Round-2 Hydrogen `xhigh` Blockers Resolved (`TS1294` Non-Package Closure, `S1a`, `S2b`/`S4`/`S5a`/`S6a`/`S6c` Sharding)

- **What:** Independent Hydrogen R2 (`CHANGES_REQUESTED`) caught:
  1. **`24` unplanned non-`packages`/`plugins` `TS1294` files** (`tools/` `3`, `docs/` `1`, `.llm/`
     `20`; `21` inside CI shard / `tools/design-sync/` closures) broken by flipping root
     `erasableSyntaxOnly: true` in `S3i`.
  2. **`S1a` `check-doctrine-docs_test.ts` `38 -> 39` break** + missing doctrine doc targets
     (`06-archetypes.md`, `10-codebase-verdict-and-handoff.md`), `5` regenerated carriers, and
     premature scaffold additions (`scaffold-workspace-packages.ts`, `scaffold-packages.ts`).
  3. **`< 30`-file cap / missing file inventories** on `S2b` (`>= 17` + carriers -> `21`), `S4`
     (`8`/`11` packages * `deno.json` + `portable.ts` + ref docs + fixtures + carriers -> `>= 36`
     plus `plugins/auth`'s ref doc `docs/site/reference/plugin-auth/index.md` and exact
     `.llm/assets/agent-docs/provenance.json` carrier set), and missing `deno.json` budgets in
     `S5a`, `S6a`, and `S6c`.
- **Action:**
  - Added `S3j` (`25` exact files: `24` `tools/`/`docs/`/`.llm/` + root `deno.json` flip; total
    workspace `TS1294` cleaned = `167 + 24 = 191`).
  - Re-scoped `S1a` (`28` exact: `23` source/docs/tests + `5` carriers incl.
    `.llm/assets/agent-docs/provenance.json`, deferring `8` scaffold registry/resolver files cleanly
    to `S7a` = `25` files w/ `embedded.generated.ts`).
  - Enumerated exact `< 30` lists across `S2b` (`21`), `S4a` (`23`, using verified
    `packages/kv/types/common.ts`), `S4b` (`21`), `S4c` (`25`), `S4d` (`21`), `S4e` (`11`), `S5a-1`
    (`<= 22`), `S5a-2` (`<= 14`), `S6a-1` (`<= 15`), `S6a-2` (`<= 18`), `S6c-1` (`<= 14`), `S6c-2`
    (`<= 15`), and `S6d` (`<= 16`).

## 2026-12-03 — Round-3 Hydrogen `xhigh` Blockers Resolved (`S1a-1`/`S1a-2`, `S1b`, `S2b` Paths, `research.md` `S6*`, `S7a` Generators)

- **What:** Independent Hydrogen R3 (`CHANGES_REQUESTED`) surfaced four concrete gaps on
  `65652e201`:
  1. Adding `packages/runtime/deno.json` also affects `4` more workspace-count unit tests
     (`check-doctrine_test.ts:28`, `check-root-coverage_test.ts:145-149`,
     `jsdoc-example-compiler_test.ts:84`, `snippet-compiler_test.ts:22,41`), pushing single-slice
     `S1a` (`28`) to `32` (`>= 30`; `0/32` existing `packages/*` have per-package `LICENSE`); `S1b`
     prose said `21` for `20` listed items; and deferring `SCAFFOLD_WORKSPACE_PACKAGES` to `S7a`
     would break `--import-mode=local` scaffolds during `S5a-1`–`S6e`.
  2. `S2b` cited non-existent `docs/architecture/diagrams/` & `docs/site/architecture/` &
     `ARCHETYPE-{1..5}.md` paths instead of `docs/site/_diagrams/`, `docs/site/assets/diagrams/`,
     `docs/site/orchestration-runtime/`, `.llm/harness/archetypes/ARCHETYPE-*-*.md`,
     `.llm/harness/gates/README.md` (`F-19` -> `F-20`), and
     `.llm/tools/docs/pages-workflow_test.ts`.
  3. `research.md:63-73,384-386,406-408,415-417` retained stale R2 `S6*` budgets/carriers.
  4. `S7a` (`16` `.template` files) missed the `4` resource `deno.json` import-map generators + `4`
     generator unit tests.
- **Action:**
  - Split `S1a` into **`S1a-1` (`25` exact: core + `5` count tests + doctrine `06`/`10` + `2` export
    carriers, no per-pkg `LICENSE`)** + **`S1a-2` (`15` exact: ref docs + `8` CLI scaffold
    workspace/resolver files + `4` doc carriers, landed before `S5a-1`)**, and aligned `S1b` (`20`
    src/docs/test + `5` carriers = `25`, `<= 27` w/ root `srvx`).
  - Corrected all `S2b` (`23` exact) paths to live checked-in locations + added `gates/README.md` &
    `pages-workflow_test.ts`.
  - Synchronized `research.md` (`S6a-2 <= 18`, `S6c-1 <= 14`, `S6c-2 <= 15`, `S6d <= 16`).
  - Re-allocated `S7a` (`25` exact: `16` `.template` + `4` `generate-*-deno-json.ts` + `4` generator
    tests + `embedded.generated.ts`).

## 2026-12-03 — Round-4 Hydrogen `xhigh` Blockers Resolved (`S1a-1`/`S1a-2` `publish:readiness` + Locks, `S2a` Explicit `.github/scripts`, `S7a-1`/`S7a-2` Split)

- **What:** Independent Hydrogen R4 (`CHANGES_REQUESTED` against `da937321`) surfaced three
  gate/wiring blockers plus three hygiene items:
  1. `S1a-1` required `publish:readiness` while deferring `docs/site/reference/runtime/index.md` to
     `S1a-2` (also proactively added root `deno.json`, `deno.lock`, and
     `packages/fresh-ui/deno.lock` for `deps:check` & `--frozen` parity).
  2. `S7a` migrated `auth/bff.ts.template` without updating root userland `deno-json.ts` /
     `browser-auth-reconciler.ts`, and `S1a-2` landed CLI resolver files before `S1b` created
     `./fs`–`./testing`.
  3. Hygiene: `S2a` `.github/scripts/*` glob expanded `5` instead of `3`; `S7a` cited
     `generate-plugin-service_test.ts` instead of `scaffolder_test.ts`; `context-pack.md` tail was
     stale.
- **Action:**
  - Removed `publish:readiness` from `S1a-1` (`28` exact incl. root `deno.json`/`deno.lock` +
    `packages/fresh-ui/deno.lock`), added `deno task publish:readiness` to `S1a-2` (`15` exact,
    scoped to `SCAFFOLD_WORKSPACE_PACKAGES` + `S1a-1`-only subpaths), and adjusted `S1b` (`<= 28` w/
    conditional locks).
  - Spelled `.github/scripts/{ci-classify-changes.{ts,test.ts},ci-test-shards.json}` explicitly in
    `S2a` (`23` exact).
  - Split `S7a` -> **`S7a-1` (`10` exact; Deps: `S1b`, `S6e`)** (post-`S1b` subpath resolver entries
    - `workspace/deno-json.ts` + `browser-auth-reconciler{,_test}.ts` + `auth/bff.ts.template` +
      `embedded.generated.ts`) + **`S7a-2` (`24` exact; Deps: `S7a-1`)** (`15` remaining `.template`
      files + `4` `generate-*-deno-json.ts` + `4` test suites using `scaffolder_test.ts` +
      `embedded.generated.ts`), and refreshed `context-pack.md`.

## 2026-12-03 — Round-5 Hydrogen `xhigh` Blockers Resolved (`S1a-1` No Root `deno.json` Duplicate, `S7a-1` `generators_test.ts`, `S7a-2` -> `S7a-2`/`S7a-3` Split)

- **What:** Independent Hydrogen R5 (`CHANGES_REQUESTED` against `7210792d`) surfaced 3 blockers + 2
  hygiene items on `65652e201`:
  1. Root `deno.json:3-9` already declares `"packages/*"`, so adding `"./packages/runtime"` causes
     `.llm/tools/deps/workspace.ts:100-122` to double-count `workspaceMembers: 41` vs `40` and break
     `check-root-coverage_test.ts:145-149`. Also specify `"license": "Apache-2.0"` explicitly in
     `packages/runtime/deno.json` (`publish-readiness.ts:335-341`), and update
     `.llm/tools/docs/snippet-compiler_test.ts:23,40` (`42 -> 43`) conditionally when `S1b` adds
     `srvx` to root `catalog`.
  2. `S7a-1` omitted `packages/cli/src/kernel/templates/workspace/generators_test.ts`
     (`:46-52,230-236,264-267,284-286`) and needed explicit guard semantics for
     `browser-auth-reconciler.ts:119-130` (takes no `importMode`; must not inject JSR specifier when
     `./packages/runtime` is in `deno.workspace`).
  3. `S7a-2` (`24`) omitted `6` broken CLI test files (`app/route-templates_test.ts:509-516`,
     `adapters/service/scaffolder_test.ts:69-70`,
     `writers/workspace-capabilities_test.ts:15-35,229-249`,
     `writers/workspace-pages_test.ts:138-152`, `writers/scaffold-health_test.ts:19-37`,
     `adapters/service/record-activity_test.ts:126-130`), which would push `S7a-2` to `30`
     (`>= 30`).
- **Action:**
  - Removed redundant root `deno.json` edit from **`S1a-1` (`27` exact)**, specified
    `"license": "Apache-2.0"` on `packages/runtime/deno.json`, and updated conditional **`S1b`
    (`<= 29`)** for `snippet-compiler_test.ts:23,40` (`42 -> 43`).
  - Added `templates/workspace/generators_test.ts` and `browser-auth-reconciler` guard to **`S7a-1`
    (`11` exact)**.
  - Split `S7a-2` cleanly into **`S7a-2` (`13` exact; Deps: `S7a-1`)** (`6` `app/*` templates +
    `generate-app-deno-json.ts` + `5` app/writer tests + `embedded.generated.ts`) and **`S7a-3`
    (`18` exact; Deps: `S7a-2`)** (remaining `9` templates + `3` resource `deno.json` generators +
    `5` service/plugin/database tests + `embedded.generated.ts`), updating `S7b` (`Deps: S7a-3`).

## 2026-12-03 — Round-6 Hydrogen `xhigh` Finding Resolved (`S7a-3` `postgres-normalizer_test.ts` `18 -> 19` Exact Files)

- **What:** Independent Hydrogen R6 (`CHANGES_REQUESTED` against
  `611da8f11f5d1a619791b7b3aff15252acf506766c60149b8228d202a618e853`) found 1 remaining blocker + 1
  line-citation hygiene item on `65652e201`:
  1. `S7a-3` migrates `generate-engine-mod-1.ts.template` (`@netscript/runtime/env`) and
     `generate-db-deno-json.ts` and gates on `deno task --cwd packages/cli test`, while
     `packages/cli/src/kernel/templates/database/postgres-normalizer_test.ts:35-68`
     `withFixture('local', ...)` only creates `packages/database` without
     `${root}/packages/runtime`, causing `checkGeneratedFiles` (`:208-219`) and `probe(...)`
     (`:136-142,229-230,260`) to fail resolving `@netscript/runtime/env`.
  2. `S7a-2`'s `scaffold-health_test.ts` reference cited `:19-37` without `:120-136`.
- **Action:**
  - Added `packages/cli/src/kernel/templates/database/postgres-normalizer_test.ts:35-68`
    (`workspaceMembers` + `${root}/packages/runtime` staging in `withFixture('local', ...)`) to
    **`S7a-3` (`19` exact files, `< 30`)** across the RFC & all run files, and updated
    `research.md:514-516`.
  - Updated `scaffold-health_test.ts` citation to `:19-37,120-136` across RFC, `plan.md`,
    `research.md`, and `review-triage.md` (`S7a-2` remains `13` exact files).

## 2026-12-03 — Round-7 Hydrogen `xhigh` Findings Resolved (`src/entrypoints/`, `S7a-4` `14`, `S7b` `9`, Test/Gate Closure)

- **What:** Independent Hydrogen R7 (`CHANGES_REQUESTED` against
  `0adda6d2b8f835ba2a5b43d1ee378f98fba8254cbebe161cfda0b46f5e60740e`) surfaced 6 blockers + 4
  hygiene items on `65652e201`:
  1. `S4a`/`S4c` omitted `netscript-web-runtime-closure_test.ts:79-88` (strict equality against
     `NETSCRIPT_WEB_RUNTIME_EXPORTS`).
  2. `S4d` omitted `plugins/workers/tests/public/type-refs_test.ts:30-47,85-98` (`14` existing
     exports assertion).
  3. `S7a-2` broke `check:scaffold-provider-boundary`
     (`.llm/tools/fitness/check-scaffold-provider-boundary.ts:73-84,109-126`).
  4. Placing `10` non-root `@netscript/runtime` subpath entrypoints directly at `packages/runtime/`
     breached hard `F-16` (`14 > 12` children in `S1b`).
  5. `7` string-emitting `plugins/*/src/adapter/resources/**` files were missing from the `201`
     audit + `PluginWorkspaceMutator` / plugin tests.
  6. `S7b` lacked `link()` on `./fs`, `<projectRoot>/deno.json` (`S7a-1`) & `database` (`S7a-3`)
     `@netscript/runtime/*` import-map entries, `sample-records_test.ts:70-81`,
     `generators_test.ts:253-254`, and overclaimed `Deno.openKv` migration in `showcase/ai` (plus
     `0`-hit `generate-register-*` & `RFC:7,86,654,893` / `plan.md:10` hygiene).
- **Action:**
  - Moved non-root `@netscript/runtime` entrypoints to `packages/runtime/src/entrypoints/*.ts` (`4`
    root / `8` `src/` / `10` `src/entrypoints/` `<= 12` `F-16`), added `link()`/`lstat()`/`chmod()`/
    `realPath()`/`writeTextFile({ createNew, mode })` to `./fs` (`<= 20` `F-5` cap).
  - Expanded `S4a` (`23 -> 24`) & `S4c` (`25 -> 26`) with
    `netscript-web-runtime-closure_test.ts:79-88` (filtering `'./portable'`), `S4d` (`21 -> 22`)
    with `type-refs_test.ts:30-47,85-98`, and `S7a-2` (`13 -> 14`) with
    `check-scaffold-provider-boundary.ts:73-84,109-126`.
  - Updated audit baseline to `208` (`155` migrated + `53` classified) and added `S7a-4` (`14` exact
    files, Deps: `S7a-3`) for the `5` non-KV plugin resource emitters + `workspace-mutator.ts`
    - `6` plugin/mutator test suites (`2` KV stubs classified under `LD-4`).
  - Wired `<projectRoot>/deno.json` (`S7a-1`) + `database` `@netscript/runtime/{env,fs}` (`S7a-3`),
    itemized `S7b` (`9` exact files, Deps: `S7a-4`), classified `showcase/ai` `Deno.openKv`/
    `thread-store.ts.template`/`scenarios.ts.template` under `LD-4`, omitted `0`-hit
    `generate-register-*`, and fixed all 4 hygiene items across RFC + all 7 run files.

## 2026-12-03 — Round-8 Hydrogen `xhigh` Blocker Resolved (`S7a-4` `workspace-mutator.ts` Local/`file:` Guard)

- **What:** Independent Hydrogen R8 (`CHANGES_REQUESTED` against
  `1bda245a9d87cf84f3db446af346aa1e481a0735b2305a18586ad1297c1f4a99`) confirmed 6/7 Round-7 items
  `PASS` and surfaced 1 remaining wiring/test blocker in `S7a-4`: `workspace-mutator.ts:456-486`
  lacked both a `!isLocalSourceProject` guard on `@netscript/runtime*` JSR pins and a guard against
  overwriting pre-existing local `file:`/`./` mappings (`useLocalWorkspaceImports`) at `:480-486`,
  breaking `workspace-mutator_test.ts:950-1060`, `kv-only-plugins_test.ts`, and `scaffold.runtime`
  on unpublished `jsr:@netscript/runtime@0.0.10`.
- **Action:** Updated `S7a-4` (`14` exact files `< 30`) across RFC + run files to gate
  `@netscript/runtime` under `!isLocalSourceProject` (`:447-486`), preserve existing `file:`/`./`
  entries in `raw.imports` at `:480-486`, expand `workspace-mutator_test.ts` citations to
  `:950-1060,1148-1296`, and gate `kv-only-plugins_test.ts` in `deno task --cwd packages/cli test`.
