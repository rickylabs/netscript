# PLAN-EVAL — `plan-rfc-multi-runtime-architecture--rfc`

- Run: `plan-rfc-multi-runtime-architecture--rfc`
- Surface / archetype: `rfcs/0000-multi-runtime-architecture.md`, `packages/runtime`
  (`Archetype 3 — Runtime/Behavior`), 39 workspace members (`37` publishable),
  `.github/workflows/runtime-compat.yml`, `docs/site/` generated compatibility SVG & matrix
- Policy: Independent Astra (`gpt-6.2-astra`) and Fable 5.2 (`claude-fable-5-2`) reviews are 1 round
  max; follow-up merge/revision verification runs on Hydrogen (`gemini-4-hydrogen` `xhigh`).
- Plan generator session: `c0fb5709-5014-4835-a57e-88e513ed4b45` (Antigravity subagent)

---

## Round 1A — Astra 6.2 `xhigh` Independent Review (`CHANGES_REQUESTED`)

- **Plan evaluator session:**
  `[Astra xhigh RFC review R1: Multi-Runtime Architecture](t3-thread://v2/678ba676-a517-47db-90e5-67ba81fb94e9/thread:delegated-task:command%3Amcp%3A3aeda8a1-7e5b-45b0-b6a8-38dc2490dd4e%3Adelegate-task%3Arfc-multi-runtime-astra-review-r1)`
- **Requested / observed route:** `providerInstanceId: codex`, `model: gpt-6.2-astra`,
  `options: [{ id: "reasoningEffort", value: "xhigh" }]`
- **Reviewed worktree HEAD:** `5ed3429c7f546fc99a30e6839b09073de672707d`
- **Reviewed RFC SHA-256:** `6079cf52ce38572b1d852a40050c018b3efbb42bc5230282e62474e979c37771`
- **Verdict:** `CHANGES_REQUESTED`

### Verbatim Reviewer Output (Astra Round 1)

> Hold the milestone, epic, sub-issues, and draft PR. The migration rationale is sound. The plan
> needs revision because an existing Deno consumer fails against the proposed KV contract, a packed
> service fails in a clean Node consumer, and several slices cannot meet their stated file budgets.
> The proposed CI can also report success without proving the compatibility that the docs would
> advertise.
>
> I reviewed the RFC and all five provenance files at commit
> `5ed3429c7f546fc99a30e6839b09073de672707d`. The RFC’s SHA-256 matched
> `6079cf52ce38572b1d852a40050c018b3efbb42bc5230282e62474e979c37771` before and after review. I ran
> consumer probes in a disposable copy. No repository files or GitHub objects were changed.
> [RFC](/home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/rfcs/0000-multi-runtime-architecture.md)
> ·
> [Plan](/home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/.llm/runs/plan-rfc-multi-runtime-architecture--rfc/plan.md)
>
> ### Findings that change the architecture
>
> 1. **The proposed `0.1.x` public contract breaks existing callers.** Deno 2.9.8 includes `symbol`
>    in `Deno.KvKeyPart`. Assigning an existing `Deno.KvKey` to the proposed portable type produced
>    `TS2322`. The root currently exports both `getRawKv` and `DenoKvAdapter`. Moving them or
>    returning an opaque handle also breaks callers. Separately, the proposed `as const` replacement
>    preserved `QueueProvider.Redis` as a value but failed the existing _type_ spelling
>    `type P = QueueProvider.Redis` with `TS2702`. The proposed six-signal union and address record
>    also narrow public `Deno.Signal` and `Deno.Addr` inputs, including Unix addresses with a
>    `path`. Introduce additive portable entrypoints, keep the legacy signatures through their
>    promised removal version, and compile old and new consumer fixtures. Scope the zero-leak gate
>    to the portable entrypoints during that transition.
>    [KV root exports](/home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/packages/kv/mod.ts:11)
>    ·
>    [Current key type](/home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/packages/kv/types/common.ts:16)
>    ·
>    [Queue enum](/home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/packages/queue/ports/options.ts:14)
>    ·
>    [Service address contract](/home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/packages/service/src/types.ts:15)
> 2. **Package resolution and declaration generation must be proved before the first blocking
>    Node/Bun lane.** I produced real tarballs with Deno 2.9.8. A clean install of
>    `@netscript/contracts` imported 32 root exports under Node 24.20.0 and passed strict TypeScript
>    checking. `deno pack` also exited zero for `@netscript/service`, while reporting omitted
>    declarations for **36 modules**. After a clean npm install, Node failed with
>    `ERR_MODULE_NOT_FOUND` for `@netscript/logger`. Strict TypeScript checking failed on
>    `@netscript/contracts/streams` and `@netscript/logger/middleware`. A dry run creates no
>    tarball. Specify how each runtime resolves workspace names, JSR dependencies, and scaffold
>    aliases before S2a. Gate every claimed portable subpath with an installed artifact, a runtime
>    import, and a strict consumer type check outside the checkout.
>    [RFC packaging claim](/home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/rfcs/0000-multi-runtime-architecture.md:704)
>    ·
>    [Service manifest](/home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/packages/service/deno.json:6)
>    · [JSR npm compatibility](https://jsr.io/docs/npm-compatibility)
> 3. **The Tier-1 assertion in the guide does not establish a fail-closed boot sequence.** Its probe
>    must cross a promise and a timer, yet the example calls `assertTier1Capabilities()` without
>    `await` or an already-verified capability report. I reran the same ALS fixture on all four
>    pinned runtimes. Deno 2.9.8, Node 24.20.0, and Bun 1.4.5 retained the store. Ant
>    `17.0.2f2c03cb.0` lost it across both boundaries. Require successful probing before binding a
>    socket or starting a stateful child. Verify overlapping principals, clean-root snapshot
>    detachment, stream continuations, and trace parents on **every** Tier-1 runtime. Give Ant an
>    explicitly selected stateless entrypoint with a test that rejects a stateful plugin before
>    listen. Its CLI also runs a module as `ant ./file.ts`. `ant run` selects a `package.json`
>    script.
>    [Guide example](/home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/rfcs/0000-multi-runtime-architecture.md:129)
>    ·
>    [Existing clean-root guard](/home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/packages/service/src/runtime/async-context-isolation.ts:77)
>    ·
>    [Spike conformance](/home/agent/projects/laravel-framework-benchmarking-2026/extended/spikes/fly-leaf-ant/REPORT.md:44)
> 4. **The plan leaves consequential defaults undecided.** `getKv()` falls back to local Deno KV
>    when no remote backend is configured. Routing `healthChecks.kv()` through it leaves Node/Bun
>    without a specified durable default. An implicit memory fallback could make readiness green
>    while losing persistence. Preserve Deno’s current default, require an explicit supported
>    durable backend on Node/Bun, and test unavailable-backend readiness and restart persistence.
>    Apply the same owner policy to child-process permissions, CORS origin validation, graceful
>    drain, and TLS. The existing Deno listener negotiates HTTP/2 through ALPN. Ping, RSS, and SSE
>    results cannot establish equivalent protocol behavior.
>    [KV fallback](/home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/packages/kv/application/auto-detect.ts:147)
>    ·
>    [Health probe](/home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/packages/service/src/primitives/health.ts:236)
>    ·
>    [TLS listener](/home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/packages/service/src/builder/service-listener.ts:113)
>    ·
>    [CORS validation](/home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/packages/service/src/middleware/service-cors.ts:29)
>
> ### Audit corrections
>
> | Claim                          | Independent result                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
> | ------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
> | Workspace and syntax inventory | Confirmed **39 members, 37 publishable**, three enums, zero runtime namespace declarations in the selected production files, and **52 constructors in 43 non-CLI files plus 68 in 65 CLI files**. The 120 figure counts constructors containing parameter properties. The three enums are additional.                                                                                                                                                                                                                       |
> | Stripped `Deno.*` baseline     | On the same **2,133 non-CLI and 666 CLI files**, raw counts reproduced at **894 and 553**. Counting TypeScript property and qualified-name receivers, including executable template interpolations, yielded **794 in 200 non-CLI files**, **440 in 99 CLI files**, and **1,932** in CLI E2E. The RFC gives 779, 440 in 101 files, and 1,890. All 51 `fresh-ui` hits were in scripts. I found zero direct `Deno.dlopen` calls.                                                                                               |
> | Scaffold baseline              | In the named `packages/cli/src/kernel/assets/**/*.template` scope, **27 of 178 templates** contained **110 literal `Deno.` occurrences on 104 lines**, including **25 `Deno.env`**. The RFC reports 150 and 39. Generated source strings, test templates, authoring scripts, and shipped runtime code need distinct counts.                                                                                                                                                                                                 |
> | `deno doc --json` leaks        | Across manifest entrypoints, public type-reference and type-query nodes yielded **27 member/declaration occurrences across 15 members, from 16 distinct source declarations**. Including public default expressions yielded **29 across 17 members**. `resolveDocsRoot` has three Deno defaults and is missing from the RFC inventory. `RunPrismaWithRetryOptions` mentions `Deno.Command` in JSDoc, and `NativeStrategy.mapEvents` is private. Record type leaks, runtime defaults, private members, and prose separately. |
> | Compiler claims                | Deno 2.9.8 reproduced `TS1294` for enums and parameter properties and `TS1484` for an unmarked type import. Node 24.20.0 failed on an enum by default **and successfully executed it with `--experimental-transform-types`**. The RFC’s flag-absence claim is false. Root `deno.json` enables `isolatedDeclarations` and currently sets neither of the two proposed flags.                                                                                                                                                  |
>
> The baseline needs a reproducible scanner, explicit inclusion rules, and per-file counts before it
> becomes F-20’s initial allowlist. Include a fixture with an executable `${Deno.cwd()}` and one
> with a configuration property named `Deno`. Both patterns occur in the tree.
> [Research inventory](/home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/.llm/runs/plan-rfc-multi-runtime-architecture--rfc/research.md)
> ·
> [Executable interpolation](/home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/plugins/workers/src/runtime/generated-jobs.ts:170)
> ·
> [Configuration property](/home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/packages/cli/src/kernel/adapters/config/deploy-config/deploy-config-resolvers.ts:58)
> ·
> [MCP defaults](/home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/packages/mcp/cli.ts:96)
> ·
> [Prisma interface](/home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/packages/database/scripts/migrate.ts:224)
> ·
> [Root compiler options](/home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/deno.json:214)
>
> ### Slice and close-gate assessment
>
> | Slice                     | Required correction before filing                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
> | ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
> | **S1a / S1b**             | The drawn S1a layout reaches **30 files** using its three metadata files, five entrypoints, four core domain files, three port files, two state files, two application files, eight driver files, and three tests. The cap is 22. Split the package bootstrap and make the reference page and necessary release/catalog wiring atomic with first publishable discovery. `publish:readiness` checks reference-page existence. Shard discovery already runs new tests with fallback weights and warns on timing drift. [Readiness gate](/home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/.llm/tools/release/publish-readiness.ts:133) · [Shard behavior](/home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/.github/scripts/ci-test-shards.ts:132)                                                                                                           |
> | **S2a / S2b**             | S2a selects blocking packages from a matrix first created in S2b. Introduce one reviewed support manifest in S2a and generate CI selections and docs from it. Reconcile `planned` with the schema’s `migrating` vocabulary. F-20 needs permission to run `deno doc`, a baseline for existing public leaks, and a check against the base revision so a PR cannot raise its own cap. Include lockfile, manifest, allowlist, classifier, and docs-generator changes in the relevant triggers. Require nonzero executed assertions per lane. [CI proposal](/home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/rfcs/0000-multi-runtime-architecture.md:589) · [Current classifier](/home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/.github/scripts/ci-classify-changes.ts:36)                                                                                  |
> | **S3a / S3b / S3c / S3d** | S3b/S3c’s production counts reproduce. Add the enum-member consumer fixture to S3a and name the exact checks for both affected packages. S3d’s directory split cannot work: `public` has **39 files**, `kernel` **24**, `local` **1**, and `maintainer` **1**. The production scan also excluded **48 constructors in test/fixture files and 16 in CLI E2E**. Root `check` selects sources under both `packages` and `plugins`. Partition by actual paths and prove the full check before flipping the root flags. [Root check selection](/home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/deno.json:35) · [Omitted local CLI constructor](/home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/packages/cli/src/local/composition/create-local-contributor-cli.ts:17)                                                                                       |
> | **S4a / S4b**             | Lock the legacy and portable export maps first. Add separate compile fixtures for legacy Deno callers, portable consumers without Deno ambient types, and explicitly Deno-only subpaths. JSR `runtimeCompat` is package-level, so it cannot express the proposed `kv/kvdex` subpath exception. F-8’s current doctrine is expressed per member `lib` override. Define how mixed packages are checked. [JSR settings reconciliation](/home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/.llm/tools/release/jsr-set-package-settings.ts:280) · [F-8](/home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/docs/architecture/doctrine/09-anti-patterns-and-fitness-functions.md:267)                                                                                                                                                                               |
> | **S5a / S5b / S6a / S6b** | Their named groups currently contain **37 / 35 / 34 / 58** source files with hits, before manifests or tests. Earlier slices and exemptions can reduce those totals, but the plan supplies no residual per-file allocation. It also leaves deployed database code such as the MSSQL environment lookup without a migration owner. Split by runnable feature, assign every residual file, and name real per-runtime HTTP, watcher, child, and durable-backend fixtures. Existing suites use `Deno.test`. [MSSQL runtime lookup](/home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/packages/database/adapters/mssql.adapter.ts:293) · [Existing queue lifecycle tests](/home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/packages/queue/tests/deno-kv-lifecycle_test.ts:33)                                                                                  |
> | **S7a / S7b**             | The 27 hit-bearing asset templates already exceed S7a’s 24-file estimate before barrel regeneration. Classify them by what is emitted. Give Fresh 3 ownership of `@netscript/fresh-runtime`, the health manifest, and Nitro `.output/`, with an explicit prerequisite or landing order for shared env/CORS changes. Keep the full `scaffold.runtime` gate and independently launch **only the copied `.output/`**. Assert authenticated JSON health is `healthy` with real resources, RPC succeeds, and shutdown drains. HTTP 200 alone can conceal degraded configuration. [Current health fallback](/home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/packages/cli/src/kernel/assets/app/routes/(_shared)/health.ts.template:123) · [Fresh 3 standalone contract](/home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/rfcs/0000-fresh3-unified-web-runtime.md:615) |
> | **S8**                    | Separate the optional transport benchmark from package-distribution closure. Run the real artifact consumer gate on the first portable slice and retain it through release. Benchmark the proposed adapter itself. The spike’s raw Node server buffers request bodies, buffers non-SSE responses, and writes SSE chunks without waiting for backpressure. Its throughput result supports an experiment, not default-promotion evidence. [Spike server](/home/agent/projects/laravel-framework-benchmarking-2026/extended/spikes/fly-leaf-ant/bench/server-node.mjs:16) · [S8 acceptance](/home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/rfcs/0000-multi-runtime-architecture.md:861)                                                                                                                                                                                          |
>
> ### Doctrine, docs, and provenance
>
> **Archetype 3 fits** the listener, watcher, and signal lifecycles. The design still needs named
> lifecycle states, ownership of partial-start cleanup, behavior on concurrent or repeated `stop()`,
> cancellation, and diagnostics. Keep the package’s strict 500-line cap and F-16’s
> 12-child/four-level limits, with explicit failure assertions. The current checker reports size and
> cardinality findings as warnings. F-5 also requires JSDoc and examples as well as the root export
> cap. `doc:lint -- --root …` failed with `Unknown argument: --`. Use
> `deno task doc:lint --root packages/runtime`, a real F-6 publish dry run without a slow-types
> exemption, and separate evidence for F-7’s stable JSR documentation score.
> `audit-jsr-package.ts --no-dry-run` explicitly skips the slow-types probe.
> [Archetype 3 checkpoint](/home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/.llm/harness/archetypes/ARCHETYPE-3-runtime-behavior.md)
> ·
> [F-5 through F-7](/home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/docs/architecture/doctrine/09-anti-patterns-and-fitness-functions.md:245)
> ·
> [Fitness checker](/home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/.llm/tools/fitness/check-doctrine.ts:367)
> ·
> [Slow-types audit](/home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/.llm/tools/fitness/audit-jsr-package.ts:325)
>
> **The OD1 diagram design fits the site.** Its source is `.mmd`, its published asset is a committed
> SVG, and `diagrams:check` re-renders with the pinned Mermaid CLI. The ordinary build checks asset
> existence. The current inline-diagram test exercises other named diagrams, and Pages invokes
> individual checks. Wire matrix and SVG drift into the actual CI path, then assert that the built
> matrix page contains the new accessible diagram and its package rows. Add a negative fixture where
> the SVG exists but is stale.
> [OD1 pipeline](/home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/docs/site/_diagrams/README.md)
> ·
> [Inline test](/home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/tools/docs-site/inline-diagram_test.ts:4)
> ·
> [Pages workflow](/home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/.github/workflows/pages.yml:174)
>
> **The EOL premise and clean-room choice are supported.** RFC 0007 and the upstream announcement
> support the original Deno team’s roughly one-year maintenance horizon. Spike Lane 7 supports
> avoiding Fly Leaf’s loader and dependencies. State the licensing decision precisely: NetScript
> chooses an independently implemented Apache-2.0 package to avoid LGPL redistribution obligations.
> The supplied LGPL text describes conditions for distributing combined works. Verify dependency and
> source provenance when the implementation exists. Also correct the benchmark table’s missing
> Deno-Fly Leaf SSE memory figure to **41.1 MiB per 1,000 sockets**.
> [Desktop RFC](/home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/rfcs/0007-gpuix-native-desktop-renderer.md:40)
> · [Issue #2602](https://github.com/rickylabs/netscript/issues/2602) ·
> [Deno announcement](https://deno.com/blog/cloudflare) ·
> [Spike results](/home/agent/projects/laravel-framework-benchmarking-2026/extended/spikes/fly-leaf-ant/REPORT.md:134)
> ·
> [License §4](/home/agent/projects/laravel-framework-benchmarking-2026/extended/spikes/fly-leaf-ant/fly-leaf-src/LICENSE:41)
>
> ### Recommended owner decisions
>
> 1. **Distribution — retain JSR as the public channel and use its `@jsr` npm compatibility layer.**
>    Keep `deno pack` artifacts for consumer verification. Decide the install contract before S2a.
>    Defer a public npmjs publisher to a separate decision with evidence of consumer need and an
>    equivalent release/provenance process.
> 2. **Node HTTP — keep `srvx` as the default for the explicitly selected Node target.** Keep
>    `node-http-fast` an explicit adapter option. S8’s performance thresholds do not authorize a
>    default switch. Any later proposal must establish zero DX, security, and protocol trade-offs,
>    including HTTP/2/TLS, cookies, backpressure, cancellation, and graceful drain.
> 3. **Ant — retain an explicitly selected Tier-2 stateless target and passive upstream
>    monitoring.** Keep its stateless conformance suite blocking for the advertised profile. Report
>    Tier-1 promotion evidence separately, so an upstream ALS fix does not fail CI merely because
>    the result changed to `true`. Require all four promotion suites and an explicit owner decision
>    before changing the support tier.
>
> The harness plan gate remains open on decision locking, the open-decision sweep, per-slice file
> inventories, and executable gate sufficiency. Re-evaluate a revised RFC hash and reconciled
> provenance before creating the tracking objects.
> [Plan-gate checklist](/home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/.llm/harness/gates/plan-gate.md:17)
>
> ## VERDICT: CHANGES_REQUESTED

---

## Round 1B — Fable 5.2 Independent Review (`CHANGES_REQUESTED`)

- **Plan evaluator session:**
  `[Fable 5.2 RFC review R1: Multi-Runtime Architecture](t3-thread://v2/678ba676-a517-47db-90e5-67ba81fb94e9/thread:delegated-task:command%3Amcp%3A3aeda8a1-7e5b-45b0-b6a8-38dc2490dd4e%3Adelegate-task%3Arfc-multi-runtime-fable-review-r1)`
- **Requested / observed route:** `providerInstanceId: claude`, `model: claude-fable-5-2`
- **Reviewed worktree HEAD:** `5ed3429c7f546fc99a30e6839b09073de672707d`
- **Reviewed RFC SHA-256:** `6079cf52ce38572b1d852a40050c018b3efbb42bc5230282e62474e979c37771`
- **Verdict:** `CHANGES_REQUESTED`

### Verbatim Reviewer Output (Fable 5.2 Round 1)

> # PLAN-EVAL: Multi-Runtime Architecture RFC
>
> The direction is sound, but the plan does not survive contact with the tree: several slices are
> 1.5–2× over the 30-file cap, the root `erasableSyntaxOnly` flip breaks `deno task check` on 56
> unplanned files, and the Node/Bun execution model is never specified.
>
> I reviewed the RFC at SHA-256 `6079cf52…`, read-only. Nothing was written in any repo;
> `git status` in the worktree still shows only the two pre-existing untracked items. My counts come
> from an independent TypeScript-AST audit and a flag-enabled `deno task check` run in a scratch
> copy, both under
> `/tmp/claude-1000/-home-agent-projects-netscript-repo/49641a0d-76f4-4519-83bc-772ba62c54c9/scratchpad/`.
>
> ## What verified
>
> - **Census:** 39 members, 37 publishable, and the file buckets (2,133 / 666 / 1,431 / 331 / 32)
>   reproduce exactly.
> - **Non-erasable syntax in source:** 3 enums at the cited lines; parameter properties 52
>   constructors / 43 files non-CLI and 68 / 65 CLI.
> - **Line citations:** every one I checked is correct (`rfcs/0007:40-48`, `health.ts:240`,
>   `deno.json:102/193/238-239`, `audit-jsr-package.ts:57-62`, and the rest).
> - **Compiler claims, live:** Deno 2.9.8 raises TS1294 and TS1484; a member-level override works;
>   Node 24.20.0 rejects `--experimental-transform-types`; `deno pack` exists.
> - **`verbatimModuleSyntax` is free:** the flagged check produced 0 TS1484 errors. The RFC never
>   measured this.
> - **Parameter-property rewrite is mechanically safe:** no class has a field initializer that reads
>   a parameter property.
> - **Enum conversion is source-compatible in-repo:** no type-position use of `QueueProvider.X`;
>   `MySqlColumnType` is not exported.
> - **Ant ALS failure** is in the recorded probe for the timer case. The `await Promise.resolve()`
>   case is not in the recorded output.
>
> ## Blocking findings
>
> **B1. Slice sizes are wrong.** These are source files containing `Deno.*` code in the named
> packages, after removing the RFC's exempt paths. Consumer `deno.json` edits, tests, the allowlist
> JSON and generated carriers come on top.
>
> | Slice             | RFC budget | Measured                                          |
> | ----------------- | ---------- | ------------------------------------------------- |
> | S5a               | ~20        | 36                                                |
> | S5b               | ~18        | 34                                                |
> | S6a               | ~24        | 34                                                |
> | S6b               | ~26        | 58                                                |
> | S3d-2 (`public/`) | ≤24        | 39 (kernel 24, maintainer 1, `local/` 1 unlisted) |
> | S1a               | ≤22        | about 30 from the RFC's own §2.1 layout           |
>
> The whole `packages/runtime` layout is 46 files plus wiring, against a 44-file combined budget. No
> migration slice names its files, which the plan gate requires.
>
> **B2. The root `erasableSyntaxOnly` flip breaks `deno task check`.** With both flags on, the check
> scope reports 284 TS1294 errors in 167 files. The plan covers 111. The 56 unplanned files are 17
> non-CLI tests, 23 CLI tests and 16 e2e files. "Enable for non-CLI after S3c" also names no
> mechanism.
>
> **B3. The burn-down to zero is unreachable.**
>
> - No slice migrates `packages/database` runtime code (5 files, 25 hits, including the mssql/mysql
>   adapters), `packages/fresh` (6 files) or `packages/aspire/config.ts`.
> - The §2.2 contract has no mapping for things the RFC's own cluster table lists:
>   - about 26 synchronous FS calls in 9 production files;
>   - file handles (`Deno.open`, `FsFile`, `SeekMode`, `chmodSync`, `renameSync`);
>   - `exit`/`exitCode` (18 hits);
>   - stdio streams and `createHttpClient`;
>   - `Deno.test` inside three published `./testing` helpers.
> - One of the handle uses is security-relevant: the bounded secret read in
>   [installation-secret.ts:112](/home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/packages/service/src/auth/internal-credential/installation-secret.ts:112).
>
> **B4. The Node/Bun execution model is unspecified.** `node ./apps/acme/main.ts` cannot resolve
> bare specifiers from `deno.json` import maps or workspace `@netscript/*` names. There is no root
> `package.json`, and the spike itself records `npm:`/`jsr:` failing on Node and Bun. 1,280 test
> files call `Deno.test`; 4 use a portable runner. So "unit suites pass across `node-24` and
> `bun-1.4`" (S5a–S6b) and "executes migrated packages directly via `node --test`" have no loader
> and no runner.
>
> **B5. KV, queue and cron defaults on non-Deno runtimes are undecided.**
> [auto-detect.ts:166](/home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/packages/kv/application/auto-detect.ts:166)
> falls back to `deno-kv`. On Node/Bun only memory and Redis exist; cron has only Deno and memory
> adapters. The spike budgeted 2–3 weeks for a durable local adapter; the RFC dropped it and the
> open-decision sweep does not list it. Under the owner policy a silent memory fallback is not
> allowed, so this needs an explicit fail-closed rule or an adapter slice.
>
> **B6. The S8 fast-path premise is not supported by the evidence.**
>
> - The "raw `node:http`" variant in `bench/server-node.mjs` eagerly builds a full `Request`, copied
>   `Headers` and buffered body, and still beat srvx. The RFC's root cause (copying) and its remedy
>   (a lazy wrapper) therefore do not follow.
> - Both Node rows ran with fly-leaf loaded.
> - srvx was 0.8.16, while the sibling RFC pins `^1.0.8`.
> - Numbers are single-run.
> - `with-bench-lock.sh` lives in the benchmarking repo, so the acceptance box is not runnable from
>   NetScript.
>
> **B7. Acceptance boxes that cannot prove their claim.**
>
> - S1a: `audit-jsr-package.ts --no-dry-run` skips the publish dry-run (line 326), which is the
>   slow-type check the box cites.
> - S2a: `deno run --allow-read check-deno-global-boundary.ts` cannot spawn `deno doc --json`.
> - S2a Ant lane: the Docker Hub image is `17.0.556ee66a.0`; the tested `2f2c03cb` binary came from
>   a GitHub release zip.
> - S3b, S3c, S4a and S5–S7b name no commands or fixtures ("affected suites pass", "verify
>   out-of-tree startup").
> - S7a is conditional ("if not already converged").
>
> **B8. Slices are not independently green.**
>
> - S1a adds a publishable package before S1b supplies the reference page, xref and scaffold wiring.
> - No slice mentions the generated-carrier chain, which the required `quality` job checks after any
>   site prose or published JSDoc change.
> - S2a's blocking policy reads `runtime-compatibility.json`, which S2b creates.
> - `docs:maintenance` and `diagrams:check` are not invoked by any workflow, so chaining the matrix
>   check there gates nothing.
> - F-20 is unregistered: doctrine and at least ten harness files hard-code F-1..F-19.
>
> ## Major findings
>
> **M1. No defaults ledger against the owner policy.** Unanalysed default changes:
>
> - scaffold templates switching to `@netscript/runtime/*`;
> - boot-time `assertTier1Capabilities` in service, sdk, auth, telemetry and streams;
> - signal registration becoming a no-op with a warning;
> - loss of Deno's permission sandbox on Node/Bun, where F-9 (keyed on `Deno.*` calls) goes blind;
> - Ant's runtime auto-install of `npm:`/`jsr:` listed as a strength.
>
> **M2. Doctrine fit.**
>
> - The design (ports, one adapter per technology, `createRuntime`, `./testing`) is Archetype 2 by
>   the decision order. The layout lacks Archetype 3's builders, runner and diagnostics.
> - `drivers/` is not in the role vocabulary.
> - `./fs` reaches 20 symbols before any option types; the root cap is stated as both ≤12 and ≤20.
> - F-7 is the JSR score, not `deno doc --lint`.
> - "Zero `as` casts" contradicts the proposed `(timer as { unref? })`.
> - Synchronous `getEnv`/`detectRuntime` contradict "lazy dynamic import", and a combined
>   `env-fs.ts` driver contradicts browser safety.
> - Free functions do not apply AP-25's constructor-injection remedy.
> - Existing seams are not inventoried: `ServiceEnvironment`, `EnvironmentReader`,
>   `ServiceUrlEnvironmentSources`, and the CLI's `FileSystemPort`/`ProcessPort`.
>
> **M3. Sibling Fresh 3 RFC.** Its §3.3 also introduces a shared portable env reader, and neither
> RFC names the owner. Both add `srvx` to the catalog and both edit `compile-targets.ts`,
> `compile-bundler.ts`, `main.ts.template`, `health.ts.template` and `service-cors.ts`, with no
> ordering. `service-cors.ts` also falls inside S5b.
>
> **M4. "Clean-room" is overclaimed.** `fly-leaf-src/` sits in the spike directory, and "ADOPT
> pattern" mirrors its file split. No gate enforces separation. Add a lockfile and `deno why` check
> for `@ltgc/*`, and exclude that directory from implementer briefs. Describe the pattern as
> doctrine's own ports and adapters.
>
> **M5. The KV surface is undecided in the text.** Line 437 still reads "Wait —". A root
> `@deprecated` alias contradicts S4b's zero-leak gate. Removal targets cite 0.1.x/0.2 while the
> repo is at 0.0.10.
>
> **M6. F-20 blind spots.** At least 72 `Deno.*` occurrences are emitted into user projects from
> string templates in 10 `packages/cli/src/kernel/templates/**` generators; these are both exempt
> and invisible to a lexer. A per-file allowlist JSON is also a merge-conflict hotspot across
> parallel slices.
>
> **M7. Strategic gap.** The motivation is Deno's end of life, yet the CLI, e2e, JSR publish and
> compile toolchain stay Deno-bound with no trigger date, and S8 adds new release plumbing on
> `deno pack`.
>
> ## Minor
>
> - **Counts are approximate, not "exact".** The allowlist must be tool-generated at S2a anyway.
>   | Metric                                                                                        | RFC                  | Measured                              |
>   | --------------------------------------------------------------------------------------------- | -------------------- | ------------------------------------- |
>   | Non-CLI code hits                                                                             | 779                  | 794                                   |
>   | e2e code hits                                                                                 | 1,890                | 1,932                                 |
>   | Template `Deno.` hits                                                                         | 150 (39 `Deno.env`)  | 110 in 27 files (25 `Deno.env`)       |
>   | Public doc leaks                                                                              | 28 across 15 members | at least 32 symbols across 18 members |
>   | My leak scan misses default-argument leaks, so the true figure is higher. The RFC's own table |                      |                                       |
>   | names 18 members and omits `@netscript/mcp` `./cli` (`resolveDocsRoot`).                      |                      |                                       |
> - **Classifier:** the RFC names no new `needs_*` capability and no always-run aggregator job,
>   which the repo's required-check pattern needs.
> - **Frontmatter:** the author is a thread id.
> - **Licence wording:** "LGPL incompatible" should read "imposes relinking obligations".
>
> ## Owner forks: recommended answers
>
> 1. **npm distribution: JSR and `@jsr` compat only; no npmjs publish in this epic.** A packed
>    `@netscript/watchers` tarball depends on `@jsr/std__async`, `@jsr/std__fs` and
>    `@jsr/std__path`. Consumers of an npmjs package would still need the `@jsr` registry mapping,
>    so there is no zero-config gain, only a new token and provenance surface. Keep
>    `deno pack --dry-run` plus a Node import smoke as a CI check.
> 2. **Node HTTP: `srvx` only.** Remove the fast-path from this epic. Re-measure on srvx `^1.x`
>    through the real `@netscript/service` stack first. If it is ever built, it stays permanently
>    opt-in; a performance path with protocol trade-offs cannot become a default under the owner
>    policy.
> 3. **Ant: passive, with no upstream investment, and narrower than the draft.**
>    - Label it "experimental", not "supported Tier-2".
>    - Run it as a nightly, non-required lane on a checksum-pinned release binary with auto-install
>      disabled.
>    - Leave `drivers/ant` out of S1a and `--runtime ant-edge` out of S7b until the ALS gate passes
>      or a named consumer exists.
>    - Keep the four-part promotion gate as written.
>
> ## Plan-gate summary
>
> | Box                                            | Result                                                   |
> | ---------------------------------------------- | -------------------------------------------------------- |
> | Research present and current                   | Pass, with count caveats                                 |
> | Decisions locked                               | Partial (LD-5, KV shape)                                 |
> | Open-decision sweep                            | Fail (B4, B5, driver resolution model, env-reader owner) |
> | Commit slices under 30, naming files and gates | Fail (B1, B2, B7)                                        |
> | Risk register                                  | Partial                                                  |
> | Gate set selected                              | Partial (F-20, F-7, F-9)                                 |
> | Deferred scope explicit                        | Partial (M7)                                             |
> | jsr-audit on planned surface                   | Partial (F-5 pressure unexamined)                        |
>
> ## VERDICT: CHANGES_REQUESTED

## Round 2 — Independent Verification (`CHANGES_REQUESTED`)

- **Plan evaluator session:**
  `[Hydrogen xhigh verify R2: Multi-Runtime Architecture RFC](t3-thread://v2/678ba676-a517-47db-90e5-67ba81fb94e9/thread:delegated-task:command%3Amcp%3A45e06c65-a613-4088-addd-3a5d5b58f6ac%3Adelegate-task%3Arfc-multi-runtime-hydrogen-verify-r2)`
- **Requested / observed route:** `providerInstanceId: antigravity`, `model: gemini-4-hydrogen`,
  `options: [{ id: "thought_level", value: "xhigh" }]`
- **Reviewed worktree HEAD:** `65652e201a2e400dff19a96fd372eaf001dc48d7`
- **Reviewed RFC SHA-256:** `1ac0034dfc1e8a7403b2995164c4a691152d15aa1459594937cb703f31c5fee3`
- **Verdict:** `CHANGES_REQUESTED`

### Verbatim Reviewer Output (Round 2)

> **`CHANGES_REQUESTED`**
>
> Round-2 PLAN-EVAL verification on
> `/home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture` completed **read-only**
> against commit `65652e201a2e400dff19a96fd372eaf001dc48d7` and
> [`rfcs/0000-multi-runtime-architecture.md`](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/rfcs/0000-multi-runtime-architecture.md)
> (`SHA-256: 1ac0034dfc1e8a7403b2995164c4a691152d15aa1459594937cb703f31c5fee3`).
>
> While **all `LD-1..LD-4` owner decisions, the empirical `packages/`+`plugins/` audit baseline,
> Doctrine/OD1/clean-room design corrections, and backwards-compatible `0.0.x` contracts are cleanly
> resolved**, three concrete blockers remain against `65652e201` before creating milestones, epics,
> slice issues, or PRs.
>
> ### Integrity & Cleanliness Checks
>
> | Check                                       | Result | Evidence                                                                                                                                                                                 |
> | ------------------------------------------- | ------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
> | `HEAD` & RFC SHA-256                        | Pass   | `65652e201a2e400dff19a96fd372eaf001dc48d7`; `1ac0034dfc1e8a7403b2995164c4a691152d15aa1459594937cb703f31c5fee3`                                                                           |
> | Worktree state                              | Clean  | `git status --short` shows only untracked `.llm/runs/plan-rfc-multi-runtime-architecture--rfc/` and `rfcs/0000-multi-runtime-architecture.md` (zero tracked edits, zero stray tmp files) |
> | Formatting (`deno fmt --check`)             | Pass   | `Checked 8 files` (`rfcs/0000-multi-runtime-architecture.md` + 7 files under `.llm/runs/plan-rfc-multi-runtime-architecture--rfc/`)                                                      |
> | Internal doc links (`deno task docs:links`) | Pass   | `docs=105 broken-links=0 broken-anchors=0 orphans=0`                                                                                                                                     |
>
> ### Blocking Findings
>
> 1. **`S3i` root `erasableSyntaxOnly: true` flip breaks `deno task check`, `deno task gates:test`,
>    `close-gate`, and CI `check-test-shard` on `24` unplanned non-`packages`/`plugins` files.**
>    - [`rfcs/0000-multi-runtime-architecture.md:405-408,422-424,601-603`](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/rfcs/0000-multi-runtime-architecture.md#L405-L424)
>      and
>      [`plan.md:65-66`](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/.llm/runs/plan-rfc-multi-runtime-architecture--rfc/plan.md#L65-L66)
>      clean only the `167` `TS1294` files under `packages/` and `plugins/`, then flip
>      `"erasableSyntaxOnly": true` and `"verbatimModuleSyntax": true` in root
>      [`deno.json:214-224`](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/deno.json#L214-L224)
>      asserting full `deno task check` passes with `0` errors.
>    - Live
>      `deno check --config <temp-deno-json> --unstable-kv packages/fresh-ui/tests/registry-design-sync.test.ts`
>      (included in `deno task check` via
>      [`deno.json:39`](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/deno.json#L39))
>      **failed** with `TS1294 [ERROR]` because
>      [`packages/fresh-ui/tests/registry-design-sync.test.ts:5`](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/packages/fresh-ui/tests/registry-design-sync.test.ts#L5)
>      imports
>      [`tools/design-sync/src/registry-source.ts:58`](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/tools/design-sync/src/registry-source.ts#L58)
>      (`constructor(private readonly cfg: SyncConfig)`).
>    - AST + live `deno check` scans outside `packages/`/`plugins/` surfaced **`24` unplanned
>      `TS1294` files** (`3` in `tools/`, `1` in `docs/`, `20` in `.llm/`), including **`21` files
>      (`33` diagnostics)** in the import closure of the `185` non-package/plugin entries in
>      [`.github/scripts/ci-test-shards.json`](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/.github/scripts/ci-test-shards.json) +
>      `tools/design-sync/`:
>      - Live `deno check` `TS1294` failures observed on
>        [`.llm/tools/gates/receipt-store.ts:11,36`](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/.llm/tools/gates/receipt-store.ts#L11-L36)
>        (breaks `deno task gates:test` at
>        [`deno.json:56`](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/deno.json#L56)
>        and `.github/workflows/ci.yml` `run-gate.ts` steps) and
>        [`docs/site/reference/contracts/examples_test.ts:33`](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/docs/site/reference/contracts/examples_test.ts#L33)
>        (CI Shard 5).
>      - Additional AST-verified `TS1294` parameter properties in
>        [`.llm/tools/validation/check-close-gate.ts:501`](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/.llm/tools/validation/check-close-gate.ts#L501)
>        (`close-gate` job in
>        [`.github/workflows/ci.yml:59-105`](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/.github/workflows/ci.yml#L59-L105)),
>        `acceptance-evidence.ts:38`, `mirror-acceptance-evidence.ts:528`,
>        `canary-label.ts:380,392-394`, `scaffold-e2e-test.ts:149`, `.llm/tools/agentic/**` (`14`
>        files), `tools/design-sync/src/{closure.ts:66,registry-source.ts:58}`, and
>        `tools/streams-subscriber-capacity/reader.ts:47`.
>    - **Required fix:** Allocate those `24` files into an explicit `S3j` (or expanded `S3i`
>      `< 30`-file split) before flipping root `deno.json` flags, and gate `S3i`/`S3j` on
>      `deno task check` + `deno task gates:test` + affected non-package test shards.
> 2. **`S1a` breaks `check-doctrine-docs_test.ts` on CI Shard 6 and has incomplete scaffold/carrier
>    accounting.**
>    - [`rfcs/0000-multi-runtime-architecture.md:520-527`](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/rfcs/0000-multi-runtime-architecture.md#L520-L527)
>      omits
>      [`docs/architecture/doctrine/10-codebase-verdict-and-handoff.md`](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/docs/architecture/doctrine/10-codebase-verdict-and-handoff.md#L25-L98),
>      [`docs/architecture/doctrine/06-archetypes.md`](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/docs/architecture/doctrine/06-archetypes.md),
>      and
>      [`.llm/tools/fitness/check-doctrine-docs_test.ts`](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/.llm/tools/fitness/check-doctrine-docs_test.ts#L34-L71)
>      from `S1a`'s "Exact files".
>    - Creating `packages/runtime/deno.json` raises
>      [`discoverDoctrineRoots()`](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/.llm/tools/fitness/check-doctrine.ts#L27)
>      from `38` to `39`, failing three assertions in
>      [`check-doctrine-docs_test.ts:38,46,67-68`](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/.llm/tools/fitness/check-doctrine-docs_test.ts#L38-L68)
>      (`assertEquals(paths.length, 38)`, `assertEquals(documented, await discoverDoctrineRoots())`,
>      `'exactly the 38 paths in the verdict table above'`), which runs in CI Shard 6
>      ([`.github/scripts/ci-test-shards.json:655`](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/.github/scripts/ci-test-shards.json#L655)).
>    - Adding those `3` files onto `S1a`'s `22` non-carrier files yields `25` files before
>      regenerated carriers (and `PUBLISH_ASSET_OUTPUTS` in
>      [`generate-publish-assets.ts:15-38`](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/.llm/tools/generate-publish-assets.ts#L15-L38)
>      plus
>      [`EXPORT_SURFACE_CORPUS_OUTPUT`](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/.llm/tools/docs/generate-export-surface-corpus.ts#L12-L13)
>      can touch `> 4` carrier files when adding a new publishable package + ref page). Meanwhile
>      `S1a` unnecessarily edits
>      [`scaffold-workspace-packages.ts`](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/packages/cli/src/kernel/constants/scaffold/scaffold-workspace-packages.ts#L1-L53)
>      and
>      [`scaffold-packages.ts`](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/packages/cli/src/kernel/constants/scaffold/scaffold-packages.ts#L1-L74)
>      without
>      [`jsr-specifiers.ts`](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/packages/cli/src/kernel/constants/jsr-specifiers.ts#L8-L80)
>      or
>      [`import-resolver.ts`](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/packages/cli/src/kernel/adapters/scaffold/import-resolver.ts#L60-L217),
>      before any scaffold imports `@netscript/runtime` (`S7a`).
>    - **Required fix:** Defer `scaffold-workspace-packages.ts` & `scaffold-packages.ts` (alongside
>      `jsr-specifiers.ts` & `import-resolver.ts`) to `S7a`, add
>      `10-codebase-verdict-and-handoff.md`, `06-archetypes.md`, and `check-doctrine-docs_test.ts`
>      (`38 -> 39`) to `S1a`, and list the exact regenerated carrier files so total `S1a` files
>      remain `< 30`.
> 3. **`S4a` & `S4b` violate the `< 30` files/PR cap and miss `plan-gate.md` per-file inventories;
>    `S5a`, `S6a`, and `S2b` budgets under-count required files.**
>    - Per
>      [`.llm/harness/gates/plan-gate.md:26-27`](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/.llm/harness/gates/plan-gate.md#L26-L27),
>      every commit slice must be `< 30` files and name **the files it touches**. Neither
>      [`research.md:116-485`](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/.llm/runs/plan-rfc-multi-runtime-architecture--rfc/research.md#L116-L485)
>      nor
>      [`rfcs/0000-multi-runtime-architecture.md:577-618`](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/rfcs/0000-multi-runtime-architecture.md#L577-L618)
>      provides exact per-file lists for `S4a`, `S4b`, or `S2b`.
>    - **`S4a` (`8` packages, budgeted `<= 24 incl. carriers` at
>      `rfcs/0000-multi-runtime-architecture.md:607`):** All `8` packages (`kv`, `queue`, `sdk`,
>      `auth-kv-oauth`, `auth-workos`, `plugin-workers-core`, `plugin-triggers-core`,
>      `plugin-sagas-core`) have entries in `AUTHORITATIVE_MAPPING` in
>      [`.llm/tools/docs/check-exports-drift.ts:1102-1109`](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/.llm/tools/docs/check-exports-drift.ts#L1102-L1109)
>      (enforced in
>      [`.github/workflows/pages.yml:176`](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/.github/workflows/pages.yml#L176)).
>      Adding `./portable` requires **`8` `deno.json` + `8` `portable.ts` + `8`
>      `docs/site/reference/*/index.md` = `24` files BEFORE** touching any leaking source modules,
>      `09-anti-patterns-and-fitness-functions.md` (`F-8`), dual compile fixtures, or regenerated
>      carriers (`>= 36` files).
>    - **`S4b` (`10` code packages + `database/scripts`, budgeted `<= 24 incl. carriers` at
>      `rfcs/0000-multi-runtime-architecture.md:613`):** All `11` packages are likewise tracked by
>      `check-exports-drift.ts`. Adding `./portable` entrypoints, `deno.json` updates,
>      `docs/site/reference/*/index.md` updates,
>      [`packages/mcp/cli.ts:96-100`](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/packages/mcp/cli.ts#L96-L100),
>      [`packages/plugin/src/adapter/scaffold-cli-runner.ts:36-39`](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/packages/plugin/src/adapter/scaffold-cli-runner.ts#L36-L39),
>      leaking source files, dual fixtures, and regenerated carriers exceeds `30` files (`~38+`).
>    - **`S5a` (`18 src + tests/allowlist <= 24`, `8` packages) & `S6a`
>      (`20 src + tests/allowlist <= 26`, `5` packages):** `7` of `8` packages in `S5a` (`config`,
>      `logger`, `telemetry`, `runtime-config`, `ai`, `aspire`, `directory-ldap`) and
>      `plugin-directory-core` in `S6a` are untouched in `S4a`/`S4b` and do not declare
>      `@netscript/runtime` in `deno.json` `imports` (verified on
>      [`packages/config/deno.json:12-17`](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/packages/config/deno.json#L12-L17)
>      and
>      [`packages/plugin-directory-core/deno.json:12-14`](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/packages/plugin-directory-core/deno.json#L12-L14);
>      workspace JSR packages declare sibling `@netscript/*` deps explicitly as in
>      [`packages/service/deno.json:32-34`](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/packages/service/deno.json#L32-L34)).
>      Adding `deno.json` updates + cluster allowlist JSON + portable tests exceeds the stated
>      `24`/`26` budgets and risks `>= 30` files.
>    - **`S2b` (`<= 16`, `rfcs/0000-multi-runtime-architecture.md:577-582`):** Generator, generator
>      test, `.mmd`, `.svg`, `multi-runtime-matrix.md`, `index.md`, `xref.ts`, `deno.json`,
>      `ci.yml`, `pages.yml`, stale-SVG test, `ARCHETYPE-1..5.md` (`5`), and
>      [`ref-migration-map.md:10`](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/docs/architecture/doctrine/ref-migration-map.md#L10)
>      (`1`) total `>= 17` files before any site/agent-doc carrier.
>    - **Required fix:** Split `S4a`/`S4b` into `3–4` `< 25`-file slices (`S4a`–`S4d`) accounting
>      for `deno.json` + `./portable` + `docs/site/reference/*/index.md` + fixtures + regenerated
>      carriers; adjust `S5a`/`S6a`/`S2b` budgets and add exact per-file lists for `S2b` and `S4*`
>      to `research.md`.
>
> ### Verified Check Matrix (R1 Resolutions Confirmed at `65652e201`)
>
> | Scope                                           | Status                           | Verified Evidence                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
> | ----------------------------------------------- | -------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
> | **1. Ratified `LD-1..LD-4` (zero open forks)**  | Pass                             | `LD-1` ([RFC:44-45,382-392,684-685,730-732](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/rfcs/0000-multi-runtime-architecture.md#L730-L732)), `LD-2` ([RFC:45,222,319,457-464,733-736](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/rfcs/0000-multi-runtime-architecture.md#L733-L736)), `LD-3` ([RFC:45-47,167-170,199-200,428-449,573-575,677,737-741](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/rfcs/0000-multi-runtime-architecture.md#L428-L449)), `LD-4` ([RFC:43,318,628,632-634,742-745](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/rfcs/0000-multi-runtime-architecture.md#L742-L745)); echoed identically in [`plan.md:12-27`](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/.llm/runs/plan-rfc-multi-runtime-architecture--rfc/plan.md#L12-L27), [`review-triage.md:23-30`](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/.llm/runs/plan-rfc-multi-runtime-architecture--rfc/review-triage.md#L23-L30), [`context-pack.md:28-42`](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/.llm/runs/plan-rfc-multi-runtime-architecture--rfc/context-pack.md#L28-L42).                                                                                                                                                                                                                                                                                                                                                                                                                                              |
> | **2. `0.0.x` Compat & Node/Bun Execution**      | Pass _(except `S4` split above)_ | Legacy roots kept with `@deprecated{removal: 0.2}` -> `0.2.0` (`DenoKvAdapter`, `getRawKv`, `symbol` in `Deno.KvKeyPart`, erasable const + type-only `namespace QueueProvider` verified zero-flag in Node `24.20.0`, Unix `Addr.path`) alongside `./portable`, `run-portable-tests.ts` (`executedTests > 0`), `PortableTestRegistrar`, `deno pack` `.d.ts` clean-dir `npm`/`bun` + `tsc --strict` CI gate, and triggered Phase 2 EOL gate ([RFC:69-77,330-401,552-555,713-717](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/rfcs/0000-multi-runtime-architecture.md#L330-L401)).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
> | **3. `65652e201` Audit Baseline & Minor Fixes** | Partial _(Finding 1)_            | `packages/`+`plugins/` exact set match: `167` `TS1294` (`284` diags across `8` buckets, `0` `TS1484`), `201` non-CLI `Deno.*` (`150` `S5a`–`S6e` + `51` classified), `18` `deno doc` / default-arg leak members (`resolveDocsRoot` at [`packages/mcp/cli.ts:96-100`](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/packages/mcp/cli.ts#L96-L100), `runPluginScaffoldCli` at [`packages/plugin/src/adapter/scaffold-cli-runner.ts:36-39`](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/packages/plugin/src/adapter/scaffold-cli-runner.ts#L36-L39)), `27/178` `.template` + `18` `kernel/templates/**` TS files ([`research.md:118-485`](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/.llm/runs/plan-rfc-multi-runtime-architecture--rfc/research.md#L118-L485)); Spike `41.1` MiB/1k SSE ([`REPORT.md:136-137`](file:///home/agent/projects/laravel-framework-benchmarking-2026/extended/spikes/fly-leaf-ant/REPORT.md#L136-L137), [RFC:455-456](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/rfcs/0000-multi-runtime-architecture.md#L455-L456)); Apache-2.0 / LGPLv3 relinking wording ([`LICENSE:41`](file:///home/agent/projects/laravel-framework-benchmarking-2026/extended/spikes/fly-leaf-ant/fly-leaf-src/LICENSE#L41), [RFC:181-183](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/rfcs/0000-multi-runtime-architecture.md#L181-L183)); non-thread-ID `authors` ([RFC:5](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/rfcs/0000-multi-runtime-architecture.md#L5)). Non-`packages`/`plugins` `24` `TS1294` files remain unallocated (Finding 1). |
> | **4. Doctrine, CI, OD1 SVG & `< 30` Slices**    | Partial _(Findings 2 & 3)_       | Archetype 2 (`src/adapters/{deno,node,bun}/`, zero `drivers/`) + Archetype 3 lifecycle state machine (`idle->starting->running->draining->stopped\|failed`), partial-start cleanup, idempotent `stop()`, `./fs-sync`, `openFile()` (`installation-secret.ts:112`), `createPortableFetch`, `F-5 <= 12`/`<= 15`, hard `F-1`/`F-16`, `publish --dry-run` (no `--no-dry-run` per [`audit-jsr-package.ts:325-326`](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/.llm/tools/fitness/audit-jsr-package.ts#L325-L326)), `doc:lint --root` (no `--`), `deno why` zero-`@ltgc/*`, `F-20` + 6 cluster allowlists + `baseRef` anti-cheat, `runtime-compatibility.json` in `S2a`, `ci.yml`/`pages.yml` SVG + `diagrams:check` + stale-SVG negative test, Fresh 3 ownership, and ordered carrier chain all resolved ([RFC:178-324,470-507](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/rfcs/0000-multi-runtime-architecture.md#L178-L324)). `S1a`, `S2b`, `S4a`/`S4b`, `S5a`, and `S6a` fail file-list/budget checks (Findings 2 & 3).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |

## Round 3 — Independent Verification (`CHANGES_REQUESTED`)

- **Plan evaluator session:**
  `[Hydrogen xhigh verify R3: Multi-Runtime Architecture RFC](t3-thread://v2/678ba676-a517-47db-90e5-67ba81fb94e9/thread:delegated-task:command%3Amcp%3A45e06c65-a613-4088-addd-3a5d5b58f6ac%3Adelegate-task%3Arfc-multi-runtime-hydrogen-verify-r3)`
- **Requested / observed route:** `providerInstanceId: antigravity`, `model: gemini-4-hydrogen`,
  `options: [{ id: "thought_level", value: "xhigh" }]`
- **Reviewed worktree HEAD:** `65652e201a2e400dff19a96fd372eaf001dc48d7`
- **Reviewed RFC SHA-256:** `f7339decf879e7a4ee92d89bc81c9b686a47053b0feac6ecc84cd4e4365686f5`
- **Verdict:** `CHANGES_REQUESTED`

### Verbatim Reviewer Output (Round 3)

> **VERDICT: CHANGES_REQUESTED**
>
> Read-only Round-3 PLAN-EVAL verification completed in
> `/home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture` (`HEAD` = `origin/main`
> = `65652e201a2e400dff19a96fd372eaf001dc48d7`, working tree clean with only untracked
> `rfcs/0000-multi-runtime-architecture.md` and
> `.llm/runs/plan-rfc-multi-runtime-architecture--rfc/`).
>
> While **Round-2 Blocker 1 (`S3i` vs `S3j`, all `191` `TS1294` files) and the `S4a`–`S4e` (`<= 25`)
> sharding are resolved**, four concrete blockers remain on disk against `65652e201`.
>
> ### Integrity & Passed Verification Summary
>
> | Check                                                         | Result | Direct Evidence                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
> | ------------------------------------------------------------- | ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
> | `HEAD`, `origin/main`, RFC SHA-256                            | Pass   | `65652e201a2e400dff19a96fd372eaf001dc48d7`; `f7339decf879e7a4ee92d89bc81c9b686a47053b0feac6ecc84cd4e4365686f5` on [rfcs/0000-multi-runtime-architecture.md](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/rfcs/0000-multi-runtime-architecture.md)                                                                                                                                                                                                                                                                                                                                                                                      |
> | `deno fmt --check`                                            | Pass   | `Checked 8 files` across RFC + 7 `.llm/runs/plan-rfc-multi-runtime-architecture--rfc/` files                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
> | `deno task docs:links`                                        | Pass   | `docs=105 broken-links=0 broken-anchors=0 orphans=0`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
> | Blocker 1 (`S3a`–`S3j` `191` files)                           | Pass   | All `191` files exist (`167` `packages/`+`plugins/` + `24` `tools/`/`docs/`/`.llm/` in `S3j`); full scan of `5,446` `.ts`/`.tsx` files found zero additional non-run `TS1294` or `import =`/`export =` sites; `S3i` (`16` `cli_e2e`) defers root `deno.json` flip to `S3j` (`25`)                                                                                                                                                                                                                                                                                                                                                                                        |
> | `S4a`–`S4e`, `201` non-CLI, `27` `.template`, `18` generators | Pass   | Exact `S4a` (`23`, [packages/kv/types/common.ts](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/packages/kv/types/common.ts)), `S4b` (`21`), `S4c` (`25`), `S4d` (`21`, [docs/site/reference/plugin-auth/index.md](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/docs/site/reference/plugin-auth/index.md)), `S4e` (`11`) all `< 30` and `entrypoints-only` in [check-exports-drift.ts](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/.llm/tools/docs/check-exports-drift.ts); `150 + 51 = 201`, `27` `.template`, `18` `kernel/templates/**` TS match `65652e201` 1:1 |
>
> ### Blocking Findings
>
> 1. **`S1a` (`28` exact files) still omits 4 CI-blocking workspace-count unit tests and breaches
>    `< 30` when fixed; deferring `SCAFFOLD_WORKSPACE_PACKAGES` to `S7a` breaks local-source
>    scaffolds across `S5a-1`–`S6e`.**
>    - Adding publishable `packages/runtime/deno.json` increments `discoverDoctrineRoots()`,
>      `checkRootCoverage()`, and `resolveWorkspaceSurface()` by `+1`. Beyond
>      [check-doctrine-docs_test.ts:38-68](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/.llm/tools/fitness/check-doctrine-docs_test.ts#L38-L68),
>      four more live tests (`49 passed` in `docs:snippets:test` + focused suite today) assert exact
>      equality and run in CI shards / `deno task`:
>      - [check-doctrine_test.ts:28](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/.llm/tools/fitness/check-doctrine_test.ts#L28):
>        `assertEquals(expected.length, 38)` -> `39`
>        ([ci-test-shards.json:661](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/.github/scripts/ci-test-shards.json#L661)).
>      - [check-root-coverage_test.ts:145-149](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/.llm/tools/quality/check-root-coverage_test.ts#L145-L149):
>        `workspaceMembers: 39 -> 40`, `membersInsideBoundary: 39 -> 40`,
>        `publishableMembersInsideBoundary: 37 -> 38`
>        ([ci-test-shards.json:829](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/.github/scripts/ci-test-shards.json#L829)).
>      - [jsdoc-example-compiler_test.ts:84](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/.llm/tools/docs/jsdoc-example-compiler_test.ts#L84):
>        `assertEquals(surface.memberCount, 37)` -> `38`
>        ([ci-test-shards.json:595](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/.github/scripts/ci-test-shards.json#L595),
>        `docs:jsdoc-examples:test`).
>      - [snippet-compiler_test.ts:22,41](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/.llm/tools/docs/snippet-compiler_test.ts#L22-L41):
>        `assertEquals(surface.memberCount, 39)` and `assertEquals(result.memberCount, 39)` -> `40`
>        ([ci-test-shards.json:631](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/.github/scripts/ci-test-shards.json#L631),
>        `docs:snippets:test`).
>    - Adding those `4` files onto `S1a`'s `28` exact files at
>      [rfcs/0000-multi-runtime-architecture.md:529-547](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/rfcs/0000-multi-runtime-architecture.md#L529-L547)
>      yields `32` files (`>= 30`), exceeding the `< 30` cap (`0/32` existing `packages/*` include a
>      per-package `LICENSE` file too, and even dropping `packages/runtime/LICENSE` leaves
>      `31 >= 30`). Note also `S1b`'s prose claims "`21` source/docs/test"
>      ([rfcs/0000-multi-runtime-architecture.md:561-568](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/rfcs/0000-multi-runtime-architecture.md#L561-L568)),
>      while the itemized list totals `19` (`20` if `portable-test-registrar.ts` from §2.1 `L238` is
>      added, before optional `deno.json`/`deno.lock`).
>    - Additionally, deferring
>      [scaffold-workspace-packages.ts](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/packages/cli/src/kernel/constants/scaffold/scaffold-workspace-packages.ts#L1-L53)
>      to `S7a` breaks `--import-mode=local` scaffolds during `S5a-1`–`S6e`:
>      [packages-copier.ts:105](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/packages/cli/src/maintainer/adapters/packages-copier.ts#L105)
>      and
>      [deno-json.ts:48](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/packages/cli/src/kernel/templates/workspace/deno-json.ts#L48)
>      copy only `SCAFFOLD_WORKSPACE_PACKAGES` into `<scaffold>/packages/`, so once `S5a-1` adds
>      `@netscript/runtime` to `packages/config/deno.json` (`workspace-mutator.ts:132-138`), local
>      scaffolds will fail trying to resolve unpublished `jsr:@netscript/runtime@0.0.10`.
>    - **Required fix:** Split `S1a` so core + these `4` workspace-count tests + carriers stay
>      `< 30`, and update `SCAFFOLD_WORKSPACE_PACKAGES` + `jsr-specifiers.ts` +
>      `packages-copier_test.ts` before `S5a-1` begins.
> 2. **`S2b` (`21` exact files) specifies non-existent repository paths and contradicts RFC §5.2.**
>    - **Non-existent OD1 diagram directory:**
>      [rfcs/0000-multi-runtime-architecture.md:602](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/rfcs/0000-multi-runtime-architecture.md#L602)
>      and
>      [research.md:553-554](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/.llm/runs/plan-rfc-multi-runtime-architecture--rfc/research.md#L553-L554)
>      list `docs/architecture/diagrams/runtime-compatibility.{mmd,svg}`.
>      `docs/architecture/diagrams/` does not exist on disk;
>      [docs/site/_diagrams/render.ts:9-10](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/docs/site/_diagrams/render.ts#L9-L10)
>      and
>      [docs/site/_diagrams/validate.ts:56-62](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/docs/site/_diagrams/validate.ts#L56-L62)
>      require `docs/site/_diagrams/runtime-compatibility.mmd` and
>      `docs/site/assets/diagrams/runtime-compatibility.svg`.
>    - **Non-existent `docs/site/architecture/` directory & internal contradiction:**
>      [rfcs/0000-multi-runtime-architecture.md:513](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/rfcs/0000-multi-runtime-architecture.md#L513)
>      places the page at `docs/site/orchestration-runtime/multi-runtime-matrix.md` (which aligns
>      with
>      [docs/site/orchestration-runtime/index.md](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/docs/site/orchestration-runtime/index.md),
>      [docs/site/_data.ts:97](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/docs/site/_data.ts#L97),
>      and
>      [llms-policy.ts:34](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/docs/site/_plugins/llms-policy.ts#L34)),
>      whereas
>      [rfcs/0000-multi-runtime-architecture.md:603](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/rfcs/0000-multi-runtime-architecture.md#L603)
>      and
>      [research.md:555](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/.llm/runs/plan-rfc-multi-runtime-architecture--rfc/research.md#L555)
>      list non-existent `docs/site/architecture/{multi-runtime-matrix,index}.md`.
>    - **Wrong archetype filenames & unmentioned `F-19` / `pages-workflow_test.ts` gates:**
>      [rfcs/0000-multi-runtime-architecture.md:605](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/rfcs/0000-multi-runtime-architecture.md#L605)
>      and
>      [research.md:557-559](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/.llm/runs/plan-rfc-multi-runtime-architecture--rfc/research.md#L557-L559)
>      cite `.llm/harness/archetypes/ARCHETYPE-{1,2,3,4,5}.md`, which do not exist on disk; the
>      actual files are `ARCHETYPE-1-small-contract.md`, `ARCHETYPE-2-integration.md`,
>      `ARCHETYPE-3-runtime-behavior.md`, `ARCHETYPE-4-dsl-builder.md`, and `ARCHETYPE-5-plugin.md`.
>      Also
>      [.llm/harness/gates/README.md:11](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/.llm/harness/gates/README.md#L11)
>      hardcodes `Doctrine F-1 through F-19`, and
>      [pages-workflow_test.ts:117-146](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/.llm/tools/docs/pages-workflow_test.ts#L117-L146)
>      fails if `S2b` adds `docs/architecture/runtime-compatibility.json` to `pages.yml` `paths:`
>      without updating `requiredPaths`.
>    - **Required fix:** Replace those paths in RFC §6, `research.md`, and `plan.md` with the exact
>      checked-in paths and keep `S2b` `< 30`.
> 3. **`research.md` contradicts the RFC, `plan.md`, `review-triage.md`, `drift.md`, and
>    `worklog.md` on `S6a-2`, `S6c-1`, `S6c-2`, and `S6d` file budgets and carriers.**
>    - [worklog.md:54-57](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/.llm/runs/plan-rfc-multi-runtime-architecture--rfc/worklog.md#L54-L57),
>      [rfcs/0000-multi-runtime-architecture.md:708-722](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/rfcs/0000-multi-runtime-architecture.md#L708-L722),
>      [plan.md:81-83](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/.llm/runs/plan-rfc-multi-runtime-architecture--rfc/plan.md#L81-L83),
>      [review-triage.md:33](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/.llm/runs/plan-rfc-multi-runtime-architecture--rfc/review-triage.md#L33),
>      and
>      [drift.md:62](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/.llm/runs/plan-rfc-multi-runtime-architecture--rfc/drift.md#L62)
>      set `S6a-2` (`<= 18`), `S6c-1` (`<= 14`), `S6c-2` (`<= 15`), and `S6d` (`<= 16`) after
>      removing `package-metadata.generated.ts` and `publish-assets` carriers (verified against
>      [generate-publish-assets.ts:412-444](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/.llm/tools/generate-publish-assets.ts#L412-L444),
>      which reads only `version`).
>    - However,
>      [research.md:63-73,384-386,406-408,415-417](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/.llm/runs/plan-rfc-multi-runtime-architecture--rfc/research.md#L63-L73)
>      still carries the stale Round-2 budgets (`<= 22`, `<= 18`, `<= 19`, `<= 19`) with
>      `package-metadata.generated.ts` and `up to 2 publish-assets carriers`.
>    - **Required fix:** Reconcile `research.md` (`L63-73`, `L384-386`, `L406-417`) 1:1 with the RFC
>      and `worklog.md`.
> 4. **`S7a` (`25` exact files) migrates `16` runtime `.template` files onto `@netscript/runtime`
>    without updating the 4 `generate-*-deno-json.ts` generators that emit resource `deno.json`
>    import maps.**
>    - [rfcs/0000-multi-runtime-architecture.md:732-741](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/rfcs/0000-multi-runtime-architecture.md#L732-L741)
>      and
>      [research.md:598-605](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/.llm/runs/plan-rfc-multi-runtime-architecture--rfc/research.md#L598-L605)
>      migrate `app/*`, `auth/bff.ts.template`, `service/*`,
>      `generated/database/generate-engine-mod-1.ts.template`, `generated/plugins/*`, and
>      `showcase/ai/app/loader.ts.template`, plus `8` registry/resolver files and
>      `embedded.generated.ts` (`25` files).
>    - Generated apps, services, plugins, and databases resolve imports only from explicit
>      allowlists inside:
>      - [generate-app-deno-json.ts:47-120](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/packages/cli/src/kernel/adapters/templates/app/generate-app-deno-json.ts#L47-L120)
>      - [generate-service-deno-json.ts:71-84](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/packages/cli/src/kernel/templates/service/generate-service-deno-json.ts#L71-L84)
>      - [generate-plugin-deno-json.ts:56-70](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/packages/cli/src/kernel/templates/plugins/generate-plugin-deno-json.ts#L56-L70)
>      - [generate-db-deno-json.ts:99-115](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/packages/cli/src/kernel/templates/database/generate-db-deno-json.ts#L99-L115)
>    - Without updating those 4 generators (plus unit tests such as
>      [generators_test.ts](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/packages/cli/src/kernel/templates/service/generators_test.ts)),
>      scaffolded projects importing `@netscript/runtime/*` fail `deno check` after `S7a`; adding
>      them onto `S7a`'s `25` files reaches `>= 29–33` files.
>    - **Required fix:** Split `S7a` into `< 30`-file slices covering the `deno.json` generators +
>      tests alongside the template migration.

## Round 4 — Independent Verification (`CHANGES_REQUESTED`)

- **Plan evaluator session:**
  `[Hydrogen xhigh verify R4: Multi-Runtime Architecture RFC](t3-thread://v2/678ba676-a517-47db-90e5-67ba81fb94e9/thread:delegated-task:command%3Amcp%3A45e06c65-a613-4088-addd-3a5d5b58f6ac%3Adelegate-task%3Arfc-multi-runtime-hydrogen-verify-r4)`
- **Requested / observed route:** `providerInstanceId: antigravity`, `model: gemini-4-hydrogen`,
  `options: [{ id: "thought_level", value: "xhigh" }]`
- **Reviewed worktree HEAD:** `65652e201a2e400dff19a96fd372eaf001dc48d7`
- **Reviewed RFC SHA-256:** `da937321df8c68593c06c72a3f6f6b42f19dbbc3124984c4fe5dd203e9c1a57f`
- **Verdict:** `CHANGES_REQUESTED`

### Verbatim Reviewer Output (Round 4)

> **VERDICT: CHANGES_REQUESTED**
>
> Read-only Round-4 PLAN-EVAL verification completed in
> `/home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture` (`HEAD` =
> `65652e201a2e400dff19a96fd372eaf001dc48d7`; `git status --short` clean with only untracked
> [rfcs/0000-multi-runtime-architecture.md](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/rfcs/0000-multi-runtime-architecture.md)
> and `.llm/runs/plan-rfc-multi-runtime-architecture--rfc/`; note `origin/main` in the shared repo
> has since advanced one commit to `23c8d93f6f502200fc62311acf26fe545c48dc8f`).
>
> All four Round-3 blockers' structural edits were applied and formatted cleanly, **but three
> concrete gate/wiring blockers remain on disk** (one introduced by the `S1a-1`/`S1a-2` split, plus
> two in the `S1a-2` -> `S1b` -> `S7a` CLI scaffold chain).
>
> ### Integrity & Round-3 Resolution Summary
>
> | Check                                          | Result  | Direct Evidence                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
> | ---------------------------------------------- | ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
> | `HEAD`, RFC SHA-256                            | Pass    | `65652e201a2e400dff19a96fd372eaf001dc48d7`; SHA-256 `da937321df8c68593c06c72a3f6f6b42f19dbbc3124984c4fe5dd203e9c1a57f` on [rfcs/0000-multi-runtime-architecture.md](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/rfcs/0000-multi-runtime-architecture.md)                                                                                                                                                                                                                                                                                                                                                                                                                                          |
> | `deno fmt --check`                             | Pass    | `Checked 8 files` across the RFC + all 7 `.llm/runs/plan-rfc-multi-runtime-architecture--rfc/*.md` files                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
> | `deno task docs:links`                         | Pass    | `docs=105 broken-links=0 broken-anchors=0 orphans=0`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
> | `plan-eval.md` R3 log & `< 30`/slice           | Pass    | Round-3 verbatim appended at [plan-eval.md:602-759](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/.llm/runs/plan-rfc-multi-runtime-architecture--rfc/plan-eval.md#L602-L759); all slices `S1a-1`–`S8` are `< 30` files (`max <= 28` in `S5d`); all `191` `TS1294` files (`+ deno.json` = `192`), `150 + 51 = 201` non-CLI `Deno.*` files, and `27 + 18 = 45` template/generator files verified present on disk (`missing=0`)                                                                                                                                                                                                                                                                        |
> | R3 Blocker 1 (`S1a-1`/`S1a-2`/`S1b` structure) | Partial | Removed `packages/runtime/LICENSE`; included all `5` workspace-count test files (`S1a-1` `25` exact); moved `SCAFFOLD_WORKSPACE_PACKAGES` + `7` resolver/test files to `S1a-2` (`15` exact) before `S5a-1`; fixed `S1b` arithmetic (`20 + 5 = 25`, `<= 27` w/ `srvx`). **See Blockers #1 & #3 below.**                                                                                                                                                                                                                                                                                                                                                                                                                               |
> | R3 Blocker 2 (`S2b` exact paths & gates)       | Pass    | [rfcs/0000-multi-runtime-architecture.md:624-641](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/rfcs/0000-multi-runtime-architecture.md#L624-L641) and [research.md:576-592](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/.llm/runs/plan-rfc-multi-runtime-architecture--rfc/research.md#L576-L592) use exact checked-in `docs/site/_diagrams/`, `docs/site/assets/diagrams/`, `docs/site/orchestration-runtime/{multi-runtime-matrix,index}.md`, `ARCHETYPE-{1-small-contract..5-plugin}.md`, `ref-migration-map.md`, `.llm/harness/gates/README.md`, and `.llm/tools/docs/pages-workflow_test.ts` (`23` exact files; all `17` existing files verified on disk). |
> | R3 Blocker 3 (`research.md` `S6*` parity)      | Pass    | [research.md:63-73](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/.llm/runs/plan-rfc-multi-runtime-architecture--rfc/research.md#L63-L73) and [research.md:375-422](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/.llm/runs/plan-rfc-multi-runtime-architecture--rfc/research.md#L375-L422) match `S6a-2` (`<= 18`), `S6c-1` (`<= 14`), `S6c-2` (`<= 15`), `S6d` (`<= 16`) 1:1 with RFC, `plan.md`, `drift.md`, `review-triage.md`, and `worklog.md`.                                                                                                                                                                                                              |
> | R3 Blocker 4 (`S7a` `25` exact files)          | Partial | Allocated `16` `.template` + all `4` `generate-*-deno-json.ts` + `4` tests + `embedded.generated.ts` (`25` exact). **See Blockers #2 & #3 below.**                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
>
> ### Blocking Findings
>
> 1. **`S1a-1` (`25` exact files) requires `publish:readiness` to pass while explicitly deferring
>    `docs/site/reference/runtime/index.md` to `S1a-2`.**
>    - [rfcs/0000-multi-runtime-architecture.md:543-545](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/rfcs/0000-multi-runtime-architecture.md#L543-L545)
>      states "`no docs/site/ edits yet`" in `S1a-1` and creates
>      `docs/site/reference/runtime/index.md` only in `S1a-2`
>      ([rfcs/0000-multi-runtime-architecture.md:561](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/rfcs/0000-multi-runtime-architecture.md#L561)),
>      yet `S1a-1`'s close-gate checkbox
>      ([rfcs/0000-multi-runtime-architecture.md:556](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/rfcs/0000-multi-runtime-architecture.md#L556))
>      requires `publish:readiness` to pass.
>    - Because
>      [publish-readiness.ts:135-150](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/.llm/tools/release/publish-readiness.ts#L135-L150)
>      and
>      [publish-readiness.ts:350-367](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/.llm/tools/release/publish-readiness.ts#L350-L367)
>      run `auditReferencePages()` over every non-excluded publishable workspace member and fail
>      `[docs-reference] docs-site reference page is required` when
>      `docs/site/reference/<pkg>/index.md` is missing (enforced in
>      [publish-readiness_test.ts:67-86](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/.llm/tools/release/publish-readiness_test.ts#L67-L86)),
>      `publish:readiness` will hard-fail in `S1a-1`.
>    - **Required fix:** Move the `publish:readiness` acceptance gate from `S1a-1`
>      ([rfcs/0000-multi-runtime-architecture.md:556](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/rfcs/0000-multi-runtime-architecture.md#L556))
>      to `S1a-2`
>      ([rfcs/0000-multi-runtime-architecture.md:576-580](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/rfcs/0000-multi-runtime-architecture.md#L576-L580)),
>      once `docs/site/reference/runtime/index.md` and the `4` doc/provenance carriers land.
> 2. **`S7a` (`25` exact files) migrates `auth/bff.ts.template` off `Deno.env` without updating root
>    `<projectRoot>/deno.json` wiring in `browser-auth-reconciler.ts` /
>    `templates/workspace/deno-json.ts`.**
>    - [rfcs/0000-multi-runtime-architecture.md:760-774](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/rfcs/0000-multi-runtime-architecture/rfcs/0000-multi-runtime-architecture.md#L760-L774)
>      is already at `25` exact files and updates only the `4` resource-level `deno.json` generators
>      (`app`, `service`, `plugin`, `database`), while migrating
>      [bff.ts.template:14](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/packages/cli/src/kernel/assets/auth/bff.ts.template#L14)
>      (`Deno.env.get('NETSCRIPT_AUTH_COOKIE_NAME')`) and gating on "`0` broken
>      `@netscript/runtime/*` imports in scaffolded projects".
>    - However,
>      [browser-auth-reconciler.ts:119-139](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/packages/cli/src/kernel/adapters/plugin/browser-auth-reconciler.ts#L119-L139)
>      writes `auth/bff.ts` to `<projectRoot>/auth/bff.ts`
>      (`// The generated BFF is root userland, so its direct cookie dependency belongs here.`),
>      outside those `4` resource directories, and only ensures `@std/http/cookie` in
>      `<projectRoot>/deno.json`. Meanwhile
>      [deno-json.ts:57-71](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/packages/cli/src/kernel/templates/workspace/deno-json.ts#L57-L71)
>      only adds `@netscript/{config,contracts,kv,plugin}` in `jsr` mode (and in `local` mode with
>      `packagesAsWorkspaceMembers: false`, root `workspace` omits `./packages/runtime` and root
>      `imports` omits `@netscript/runtime`).
>    - Thus, once `S7a` switches `auth/bff.ts.template` to `@netscript/runtime/env`, scaffolded
>      `--import-mode=jsr` (and non-workspace `local`) projects with browser auth enabled fail
>      resolving `@netscript/runtime/env` from `<projectRoot>/auth/bff.ts`.
>    - **Required fix:** Update
>      [browser-auth-reconciler.ts](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/packages/cli/src/kernel/adapters/plugin/browser-auth-reconciler.ts)
>      (+
>      [browser-auth-reconciler_test.ts](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/packages/cli/src/kernel/adapters/plugin/browser-auth-reconciler_test.ts))
>      or
>      [deno-json.ts](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/packages/cli/src/kernel/templates/workspace/deno-json.ts)
>      alongside `auth/bff.ts.template` (either by sharding `S7a` `< 30` or moving
>      `auth/bff.ts.template` + reconciler into `S7b`).
> 3. **`S1a-2` (`Deps: S1a-1`) lands all CLI scaffold package/resolver files before `S1b` creates
>    `./fs` and `./fs-sync`, leaving `@netscript/runtime/fs` unallocated in CLI resolvers before
>    `S7a`.**
>    - `S7a` templates directly rely on `Deno.readDir`, `Deno.readTextFile`, `Deno.stat`, and
>      `Deno.errors.NotFound`, which require **`@netscript/runtime/fs`**
>      ([scaffold-capabilities.ts.template:24-60](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/packages/cli/src/kernel/assets/app/lib/scaffold-capabilities.ts.template#L24-L60),
>      [scaffold-plugin-capabilities.ts.template:17-18](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/packages/cli/src/kernel/assets/app/lib/scaffold-plugin-capabilities.ts.template#L17-L18),
>      [health.ts.template:123-125](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/packages/cli/src/kernel/assets/app/routes/(%5Fshared)/health.ts.template#L123-L125),
>      [generate-plugin-samples-1.ts.template:45](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/packages/cli/src/kernel/assets/generated/plugins/generate-plugin-samples-1.ts.template#L45)).
>    - All `4` resource `deno.json` generators look up keys from
>      [scaffold-packages.ts](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/packages/cli/src/kernel/constants/scaffold/scaffold-packages.ts)
>      via `resolveNetScriptImports`
>      ([import-resolver.ts:251-270](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/packages/cli/src/kernel/adapters/scaffold/import-resolver.ts#L251-L270);
>      mirrored in
>      [local-import-resolver.ts:6-100](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/packages/cli/src/maintainer/adapters/local-import-resolver.ts#L6-L100)
>      and
>      [jsr-import-resolver.ts:9-96](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/packages/cli/src/public/adapters/jsr-import-resolver.ts#L9-L96)).
>    - Yet `./fs` does not exist until `S1b`
>      ([rfcs/0000-multi-runtime-architecture.md:585](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/rfcs/0000-multi-runtime-architecture.md#L585)),
>      and all `8` CLI scaffold registry/resolver files live in `S1a-2` (`Deps: S1a-1`,
>      [rfcs/0000-multi-runtime-architecture.md:558-575](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/rfcs/0000-multi-runtime-architecture.md#L558-L575)),
>      with **zero** slice between `S1b` and `S7a` (inclusive) allocated to update them: either
>      `S1a-2` registers nonexistent `packages/runtime/fs.ts` / `@netscript/runtime/fs` targets
>      before `S1b`, or `S7a` lacks `@netscript/runtime/fs` keys in `SCAFFOLD_PACKAGES` and the 3
>      import resolvers.
>    - **Required fix:** Keep workspace-member & `S1a-1`-subpath registration in `S1a-2` before
>      `S1b`, and explicitly allocate the post-`S1b` subpath resolver additions
>      (`@netscript/runtime/{fs,fs-sync,http,net,watch,testing}` in `scaffold-packages.ts`,
>      `import-resolver.ts`, `local-import-resolver.ts`, `jsr-import-resolver{,_test}.ts`) in
>      `S7a-1` / a post-`S1b` `< 30` step before `S7a` templates consume `./fs`.
>
> ### Non-Blocking Hygiene Items (Fix in Same Revision)
>
> 1. **`S2a` `.github/scripts/*` glob ambiguity vs `23` count
>    ([rfcs/0000-multi-runtime-architecture.md:606,613](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/rfcs/0000-multi-runtime-architecture.md#L606)):**
>    `.github/scripts/{ci-classify-changes,ci-classify-changes.test,ci-test-shards}.*` expands on
>    disk to **5** files (`ci-classify-changes.ts`, `ci-classify-changes.test.ts`,
>    `ci-test-shards.json`, `ci-test-shards.ts`, `ci-test-shards.test.ts`), making the list `25`
>    files rather than `"Exact files (23)"` unless spelled
>    `.github/scripts/{ci-classify-changes.{ts,test.ts},ci-test-shards.json}` (`3` files = `23`).
> 2. **`S7a` plugin generator test filename
>    ([rfcs/0000-multi-runtime-architecture.md:771](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/rfcs/0000-multi-runtime-architecture.md#L771)):**
>    [generate-plugin-service_test.ts:1-126](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/packages/cli/src/kernel/templates/plugins/generate-plugin-service_test.ts#L1-L126)
>    tests `generatePluginService` / `generatePluginProcessorEntrypoint` /
>    `generatePluginServiceContext`, whereas `generatePluginDenoJson` output is tested via
>    `PluginScaffolder` in
>    [scaffolder_test.ts:82-92,134-140](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/packages/cli/src/kernel/adapters/plugin/scaffolder_test.ts#L82-L92)
>    (or add `generatePluginDenoJson` coverage explicitly in `generate-plugin-deno-json_test.ts` /
>    `scaffolder_test.ts`).
> 3. **Stale bottom text in
>    [context-pack.md:68-71](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/.llm/runs/plan-rfc-multi-runtime-architecture--rfc/context-pack.md#L68-L71):**
>    `Files Changed` still says `"Revised for Round-3"` and
>    `"Round-2 Hydrogen verdict appended verbatim"`.

## Round-5 Hydrogen `xhigh` Independent Verification (`VERDICT: CHANGES_REQUESTED`)

- **Evaluator Session:**
  [Hydrogen xhigh verify R5: Multi-Runtime Architecture RFC](t3-thread://v2/678ba676-a517-47db-90e5-67ba81fb94e9/thread:delegated-task:command%3Amcp%3A45e06c65-a613-4088-addd-3a5d5b58f6ac%3Adelegate-task%3Arfc-multi-runtime-hydrogen-verify-r5)
  (`antigravity` / `gemini-4-hydrogen`, `thought_level: xhigh`, read-only on `65652e201`, RFC
  SHA-256 `7210792dbc6178660b8b265a7fe683b792aff238113a3fa3141165b0fe386b8d`)
- **Outcome:** `VERDICT: CHANGES_REQUESTED` (`3` blocking findings + `2` hygiene items)

### Verbatim Round-5 Hydrogen Evaluator Output

> **VERDICT: CHANGES_REQUESTED**
>
> Read-only Round-5 PLAN-EVAL verification completed in
> `/home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture` (`HEAD` =
> `65652e201a2e400dff19a96fd372eaf001dc48d7`; `git status --short` clean with only untracked
> `.llm/runs/plan-rfc-multi-runtime-architecture--rfc/` and
> [rfcs/0000-multi-runtime-architecture.md](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/rfcs/0000-multi-runtime-architecture.md)).
>
> The Round-4 `publish:readiness` move (`S1a-1` -> `S1a-2`), lockfile pairing (`deno.lock` +
> `packages/fresh-ui/deno.lock`), `S1a-2` -> `S7a-1` subpath-resolver split, root BFF auth wiring
> allocation (`S7a-1`), and all 3 Round-4 hygiene fixes landed cleanly, **but three concrete
> gate/test blockers remain on disk** (1 in `S1a-1`'s newly added root `deno.json` edit, and 2 in
> `S7a-1` / `S7a-2`'s omitted CLI test suites).
>
> ### Baseline & Round-4 Resolution Summary
>
> | Check                                             | Result  | Direct Evidence                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
> | ------------------------------------------------- | ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
> | `HEAD`, status, RFC SHA-256                       | Pass    | `git rev-parse HEAD` = `65652e201a2e400dff19a96fd372eaf001dc48d7`; `sha256sum` = `7210792dbc6178660b8b265a7fe683b792aff238113a3fa3141165b0fe386b8d` on [rfcs/0000-multi-runtime-architecture.md](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/rfcs/0000-multi-runtime-architecture.md)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
> | `deno fmt --check` & `docs:links`                 | Pass    | `Checked 8 files` across the RFC and all 7 run files; `deno task docs:links` -> `docs=105 broken-links=0 broken-anchors=0 orphans=0`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
> | `plan-eval.md` R4 log & R4 Hygiene 1–3            | Pass    | R4 Hydrogen `CHANGES_REQUESTED` (`da937321...`) appended verbatim at [plan-eval.md:761-906](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/.llm/runs/plan-rfc-multi-runtime-architecture--rfc/plan-eval.md#L761-L906); `S2a` spells `.github/scripts/{ci-classify-changes.{ts,test.ts},ci-test-shards.json}` (`3` files exist, `23` total) at [rfcs/0000-multi-runtime-architecture.md:621](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/rfcs/0000-multi-runtime-architecture.md#L621); `S7a-2` uses [scaffolder_test.ts](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/packages/cli/src/kernel/adapters/plugin/scaffolder_test.ts#L82-L92); [context-pack.md:67-73](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/.llm/runs/plan-rfc-multi-runtime-architecture--rfc/context-pack.md#L67-L73) updated |
> | Existing paths across `research.md` (`A`–`D`)     | Pass    | `531` existing path tokens verified on disk (`missing: 0`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
> | R4 Blocker 1 (`S1a-1` / `S1a-2` / `S1b`)          | Partial | `publish:readiness` moved to [rfcs/0000-multi-runtime-architecture.md:583](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/rfcs/0000-multi-runtime-architecture.md#L583) (`S1a-2`); `deno.lock` + `packages/fresh-ui/deno.lock` satisfy [check-private-lock-workspace.ts:88-99](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/.llm/tools/deps/check-private-lock-workspace.ts#L88-L99). **See Blocker #1 below on root `deno.json`.**                                                                                                                                                                                                                                                                                                                                                                                                                                      |
> | R4 Blockers 2 & 3 (`S1a-2` -> `S7a-1` -> `S7a-2`) | Partial | `S1a-2` scoped to `S1a-1` subpaths; `S7a-1` allocates post-`S1b` subpaths + root `deno-json.ts` / `browser-auth-reconciler`. **See Blockers #2 & #3 below on broken CLI unit tests and `< 30` cap.**                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
>
> ### Blocking Findings
>
> 1. **`S1a-1` instructs adding `./packages/runtime` to root `deno.json` alongside `"packages/*"`,
>    causing `discoverWorkspaceMembers()` to double-count `packages/runtime` (`41` vs `40`) and
>    break `check-root-coverage_test.ts`.**
>    - [rfcs/0000-multi-runtime-architecture.md:530-531](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/rfcs/0000-multi-runtime-architecture.md#L530-L531)
>      (mirrored in
>      [plan.md:44](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/.llm/runs/plan-rfc-multi-runtime-architecture--rfc/plan.md#L44),
>      [research.md:532](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/.llm/runs/plan-rfc-multi-runtime-architecture--rfc/research.md#L532),
>      [context-pack.md:25](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/.llm/runs/plan-rfc-multi-runtime-architecture--rfc/context-pack.md#L25),
>      [review-triage.md:39](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/.llm/runs/plan-rfc-multi-runtime-architecture--rfc/review-triage.md#L39),
>      and
>      [worklog.md:90](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/.llm/runs/plan-rfc-multi-runtime-architecture--rfc/worklog.md#L90))
>      adds root `deno.json` (`add ./packages/runtime workspace member`) while updating
>      [check-root-coverage_test.ts:145-149](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/.llm/tools/quality/check-root-coverage_test.ts#L145-L149)
>      to `workspaceMembers: 40, membersInsideBoundary: 40`
>      ([rfcs/0000-multi-runtime-architecture.md:541-543](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/rfcs/0000-multi-runtime-architecture.md#L541-L543)).
>    - However, root
>      [deno.json:3-9](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/deno.json#L3-L9)
>      already declares `"packages/*"`, which automatically discovers `packages/runtime` once
>      `packages/runtime/deno.json` exists.
>      [workspace.ts:100-122](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/.llm/tools/deps/workspace.ts#L100-L122)
>      does not deduplicate `"/*"` globs against explicit entries, and
>      [check-root-coverage.ts:102-159](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/.llm/tools/quality/check-root-coverage.ts#L102-L159)
>      sets `census.workspaceMembers` (`L156`) and `census.membersInsideBoundary` (`L157`) from raw
>      undeduplicated counts — so adding `"./packages/runtime"` produces `41` (`40 + 1` duplicate),
>      failing `check-root-coverage_test.ts` on the `S1a-1` gate.
>    - **Required fix:** Remove the redundant root `deno.json` edit from `S1a-1` across the RFC and
>      run artifacts (reducing `S1a-1` cleanly from `28` to `27` exact files while keeping
>      `deno.lock` and `packages/fresh-ui/deno.lock`).
> 2. **`S7a-1` (`10` exact files) modifies `templates/workspace/deno-json.ts` for both `jsr` and
>    non-workspace `local` modes while omitting
>    `packages/cli/src/kernel/templates/workspace/generators_test.ts`.**
>    - [rfcs/0000-multi-runtime-architecture.md:776-785](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/rfcs/0000-multi-runtime-architecture/rfcs/0000-multi-runtime-architecture.md#L776-L785)
>      (WAIT — see verified path
>      [rfcs/0000-multi-runtime-architecture.md:776-785](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/rfcs/0000-multi-runtime-architecture.md#L776-L785)
>      and
>      [research.md:632-643](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/.llm/runs/plan-rfc-multi-runtime-architecture--rfc/research.md#L632-L643))
>      edits
>      [deno-json.ts](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/packages/cli/src/kernel/templates/workspace/deno-json.ts#L57-L71)
>      to emit `@netscript/runtime/env` / `@netscript/runtime` in `<projectRoot>/deno.json` for
>      `jsr` & non-workspace `local` projects and gates on `deno task --cwd packages/cli test`.
>    - Yet
>      [generators_test.ts:46-52](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/packages/cli/src/kernel/templates/workspace/generators_test.ts#L46-L52),
>      [L230-236](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/packages/cli/src/kernel/templates/workspace/generators_test.ts#L230-L236)
>      (`jsr` mode),
>      [L264-267](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/packages/cli/src/kernel/templates/workspace/generators_test.ts#L264-L267),
>      and
>      [L284-286](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/packages/cli/src/kernel/templates/workspace/generators_test.ts#L284-L286)
>      (`local` non-workspace mode) assert exact `assertEquals(result.imports, ...)` without
>      `@netscript/runtime*` and are omitted from `S7a-1`.
>    - **Required fix:** Add
>      [generators_test.ts](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/packages/cli/src/kernel/templates/workspace/generators_test.ts)
>      to `S7a-1` (`11` exact files, `< 30`). Also note in
>      [browser-auth-reconciler.ts:119-130](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/packages/cli/src/kernel/adapters/plugin/browser-auth-reconciler.ts#L119-L130)
>      that `reconcileBrowserAuth()` takes no `importMode` argument and must not inject a JSR
>      specifier into `<projectRoot>/deno.json` when `./packages/runtime` is already present in
>      `deno.workspace`.
> 3. **`S7a-2` (`24` exact files) migrates `app/*` and `service/*` templates off `Deno.*` while
>    omitting `6` broken CLI unit test files, pushing `S7a-2` to `30` files (`>= 30` cap
>    violation).**
>    - [rfcs/0000-multi-runtime-architecture.md:787-805](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/rfcs/0000-multi-runtime-architecture.md#L787-L805)
>      and
>      [research.md:644-655](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/.llm/runs/plan-rfc-multi-runtime-architecture--rfc/research.md#L644-L655)
>      allocate only `4` test files alongside the `15` templates, `4` `deno.json` generators, and
>      `embedded.generated.ts` (`24` exact files).
>    - However, migrating those templates off `Deno.env.get`, `Deno.cwd()`, `Deno.readDir`,
>      `Deno.readTextFile`, `Deno.stat`, and `Deno.errors.NotFound` breaks **6 unallocated existing
>      CLI unit test files**:
>      1. [route-templates_test.ts:509-516](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/packages/cli/src/kernel/templates/app/route-templates_test.ts#L509-L516)
>         asserts the literal string
>         `"const mode = Deno.env.get('MODE') ?? Deno.env.get('NODE_ENV');"` in
>         [app/routes/(design)/design/_middleware.ts.template:4](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/packages/cli/src/kernel/assets/app/routes/(design)/design/_middleware.ts.template#L4)
>         (and was explicitly classified untouched at
>         [research.md:514](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/.llm/runs/plan-rfc-multi-runtime-architecture--rfc/research.md#L514)).
>      2. [service/scaffolder_test.ts:69-70](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/packages/cli/src/kernel/adapters/service/scaffolder_test.ts#L69-L70)
>         asserts `"port: parseInt(Deno.env.get('PORT') || '3000')"` in
>         [service/main.ts.template:22](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/packages/cli/src/kernel/assets/service/main.ts.template#L22).
>      3. [workspace-capabilities_test.ts:15-35](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/packages/cli/src/kernel/application/scaffold/writers/workspace-capabilities_test.ts#L15-L35)
>         &
>         [L229-249](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/packages/cli/src/kernel/application/scaffold/writers/workspace-capabilities_test.ts#L229-L249)
>         dynamically import rendered
>         [scaffold-capabilities.ts.template](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/packages/cli/src/kernel/assets/app/lib/scaffold-capabilities.ts.template#L24-L60)
>         and
>         [scaffold-plugin-capabilities.ts.template](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/packages/cli/src/kernel/assets/app/lib/scaffold-plugin-capabilities.ts.template#L17-L18)
>         from `data:application/typescript,...` URLs (plus `.replaceAll('Deno.cwd()', ...)` at
>         `L31`), failing on unrewritten bare `@netscript/runtime/*` specifiers.
>      4. [workspace-pages_test.ts:138-152](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/packages/cli/src/kernel/application/scaffold/writers/workspace-pages_test.ts#L138-L152)
>         dynamically imports rendered `scaffold-capabilities.ts.template` from a
>         `data:application/typescript,...` URL without rewriting `@netscript/runtime/*`.
>      5. [scaffold-health_test.ts:19-37](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/packages/cli/src/kernel/application/scaffold/writers/scaffold-health_test.ts#L19-L37)
>         dynamically imports rendered
>         [app/routes/(_shared)/health.ts.template](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/packages/cli/src/kernel/assets/app/routes/(_shared)/health.ts.template#L123-L125)
>         from a `data:application/typescript,...` URL without rewriting `@netscript/runtime/*`.
>      6. [record-activity_test.ts:126-130](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/packages/cli/src/kernel/adapters/service/record-activity_test.ts#L126-L130)
>         dynamically imports rendered
>         [record-activity.ts.template](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/packages/cli/src/kernel/assets/service/adapters/record-activity.ts.template#L25)
>         from a `data:application/typescript,...` URL after `.replaceAll('Deno.env.get', ...)`
>         without rewriting `@netscript/runtime/env`.
>    - Adding these `6` test files to `S7a-2`'s `24` files reaches `30` (`>= 30` ceiling).
>    - **Required fix:** Split `S7a-2` into two `< 30` slices (e.g., `S7a-2` for `app/*` templates +
>      `generate-app-deno-json.ts` + app/writer tests + `embedded.generated.ts`, and `S7a-3` for
>      `service`/`plugin`/`database`/`showcase` templates + their `3` `generate-*-deno-json.ts`
>      generators + `scaffolder_test.ts`/`generators_test.ts`/`record-activity_test.ts` +
>      `embedded.generated.ts`).
>
> ### Non-Blocking Hygiene Items (Fix in Same Revision)
>
> 1. **`S1a-1` `packages/runtime/deno.json` `"license": "Apache-2.0"`
>    ([rfcs/0000-multi-runtime-architecture.md:214-215](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/rfcs/0000-multi-runtime-architecture.md#L214-L215)):**
>    [publish-readiness.ts:335-341](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/.llm/tools/release/publish-readiness.ts#L335-L341)
>    enforces a non-empty `license` string in every publishable package's `deno.json` (like
>    [packages/kv/deno.json:5](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/packages/kv/deno.json#L5)).
>    Explicitly note `"license": "Apache-2.0"` in `packages/runtime/deno.json` at `§2.1` / `S1a-1`
>    (separate from omitting a per-package `LICENSE` file).
> 2. **`S1b` conditional `srvx` catalog update vs `snippet-compiler_test.ts`
>    ([rfcs/0000-multi-runtime-architecture.md:599-601](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/rfcs/0000-multi-runtime-architecture.md#L599-L601)):**
>    If `S1b` adds `srvx` to root `deno.json`'s `catalog` (`42 -> 43`),
>    [snippet-compiler_test.ts:23,40](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/.llm/tools/docs/snippet-compiler_test.ts#L23-L40)
>    asserts `42` catalog entries and must also be updated (`S1b` `<= 29`, still `< 30`).

## Round-6 Hydrogen `xhigh` Independent Verification (`VERDICT: CHANGES_REQUESTED`)

- **Evaluator Session:**
  [Hydrogen xhigh verify R6: Multi-Runtime Architecture RFC](t3-thread://v2/678ba676-a517-47db-90e5-67ba81fb94e9/thread:delegated-task:command%3Amcp%3A45e06c65-a613-4088-addd-3a5d5b58f6ac%3Adelegate-task%3Arfc-multi-runtime-hydrogen-verify-r6)
  (`antigravity` / `gemini-4-hydrogen`, `thought_level: xhigh`, read-only on `65652e201`, RFC
  SHA-256 `611da8f11f5d1a619791b7b3aff15252acf506766c60149b8228d202a618e853`)
- **Outcome:** `VERDICT: CHANGES_REQUESTED` (`1` blocking finding + `1` non-blocking hygiene item)

### Verbatim Round-6 Hydrogen Evaluator Output

> **VERDICT: CHANGES_REQUESTED**
>
> Read-only Round-6 PLAN-EVAL verification completed in
> `/home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture` (`HEAD` =
> `65652e201a2e400dff19a96fd372eaf001dc48d7`; `git status --short` clean with only untracked
> `.llm/runs/plan-rfc-multi-runtime-architecture--rfc/` and
> [rfcs/0000-multi-runtime-architecture.md](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/rfcs/0000-multi-runtime-architecture.md)).
>
> All three Round-5 blockers (`S1a-1` duplicate root `deno.json` edit, `S7a-1`
> `templates/workspace/generators_test.ts` + `browser-auth-reconciler` guard, `S7a-2` ->
> `S7a-2`/`S7a-3` split covering the `6` cited CLI test files), both Round-5 hygiene items
> (`"license": "Apache-2.0"`, conditional `snippet-compiler_test.ts`), and 1:1 cross-file
> synchronization resolved cleanly, **but 1 remaining unallocated CLI test blocker in `S7a-3` was
> found on disk** alongside 1 minor `S7a-2` line-range omission.
>
> ---
>
> ### Baseline & Round-5 Resolution Summary
>
> | Check                                                         | Result   | Direct Evidence                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
> | ------------------------------------------------------------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
> | Baseline `HEAD`, status, RFC SHA-256                          | Pass     | `git rev-parse HEAD` = `65652e201a2e400dff19a96fd372eaf001dc48d7`; `sha256sum` = `611da8f11f5d1a619791b7b3aff15252acf506766c60149b8228d202a618e853` on [rfcs/0000-multi-runtime-architecture.md](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/rfcs/0000-multi-runtime-architecture.md)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
> | `deno fmt --check` & `deno task docs:links`                   | Pass     | `deno fmt --check` -> `Checked 8 files`; `deno task docs:links` -> `docs=105 broken-links=0 broken-anchors=0 orphans=0`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
> | R5 archive verbatim in `plan-eval.md`                         | Pass     | Round-5 verdict (`7210792dbc6178660b8b265a7fe683b792aff238113a3fa3141165b0fe386b8d`) archived verbatim at [plan-eval.md:908-1062](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/.llm/runs/plan-rfc-multi-runtime-architecture--rfc/plan-eval.md#L908-L1062)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
> | R5 Blocker 1 + Hygiene #1 (`S1a-1` `27` exact)                | Pass     | [deno.json:3-9](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/deno.json#L3-L9) already declares `"packages/*"`; root `deno.json` edit removed from `S1a-1` (`27` exact files, keeping `deno.lock` & `packages/fresh-ui/deno.lock`) and `"license": "Apache-2.0"` explicitly set at [rfcs/0000-multi-runtime-architecture.md:214](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/rfcs/0000-multi-runtime-architecture.md#L214), [L528-553](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/rfcs/0000-multi-runtime-architecture.md#L528-L553), [plan.md:42-50](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/.llm/runs/plan-rfc-multi-runtime-architecture--rfc/plan.md#L42-L50), [research.md:534-551](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/.llm/runs/plan-rfc-multi-runtime-architecture--rfc/research.md#L534-L551)                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
> | R5 Hygiene #2 (`S1b` `25` / `<= 29` conditional)              | Pass     | [snippet-compiler_test.ts:23,40](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/.llm/tools/docs/snippet-compiler_test.ts#L23-L40) (`42 -> 43`) explicitly included conditionally with root `deno.json` + locks (`25 + 4 = 29`, `< 30`) at [rfcs/0000-multi-runtime-architecture.md:603-607](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/rfcs/0000-multi-runtime-architecture.md#L603-L607), [plan.md:59-63](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/.llm/runs/plan-rfc-multi-runtime-architecture--rfc/plan.md#L59-L63), [research.md:567-569](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/.llm/runs/plan-rfc-multi-runtime-architecture--rfc/research.md#L567-L569)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
> | R5 Blocker 2 (`S7a-1` `11` exact)                             | Pass     | Includes [generators_test.ts:46-52](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/packages/cli/src/kernel/templates/workspace/generators_test.ts#L46-L52), [L230-236](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/packages/cli/src/kernel/templates/workspace/generators_test.ts#L230-L236), [L264-267](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/packages/cli/src/kernel/templates/workspace/generators_test.ts#L264-L267), [L284-286](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/packages/cli/src/kernel/templates/workspace/generators_test.ts#L284-L286) and [browser-auth-reconciler.ts:119-130](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/packages/cli/src/kernel/adapters/plugin/browser-auth-reconciler.ts#L119-L130) workspace guard at [rfcs/0000-multi-runtime-architecture.md:774-794](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/rfcs/0000-multi-runtime-architecture.md#L774-L794), [plan.md:105-110](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/.llm/runs/plan-rfc-multi-runtime-architecture--rfc/plan.md#L105-L110), [research.md:637-651](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/.llm/runs/plan-rfc-multi-runtime-architecture--rfc/research.md#L637-L651) |
> | R5 Blocker 3 & CLI unit-test completeness (`S7a-2` + `S7a-3`) | **Fail** | `S7a-2` (`13`) + `S7a-3` (`18`) cover the `6` R5 tests and sync cleanly with `S7b` (`Deps: S7a-3`), **but `S7a-3` omits `postgres-normalizer_test.ts`** (breaks in `withFixture('local', ...)` during `S7a-3`'s `deno task --cwd packages/cli test` gate)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
>
> ---
>
> ### Blocking Finding
>
> 1. **`S7a-3` (`18` exact files) migrates `generate-engine-mod-1.ts.template`
>    (`@netscript/runtime/env`) and `generate-db-deno-json.ts` while omitting
>    `packages/cli/src/kernel/templates/database/postgres-normalizer_test.ts`.**
>    - [rfcs/0000-multi-runtime-architecture.md:812-833](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/rfcs/0000-multi-runtime-architecture.md#L812-L833)
>      (`S7a-3`, mirrored at
>      [plan.md:116-121](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/.llm/runs/plan-rfc-multi-runtime-architecture--rfc/plan.md#L116-L121)
>      and
>      [research.md:662-672](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/.llm/runs/plan-rfc-multi-runtime-architecture--rfc/research.md#L662-L672))
>      migrates
>      [generate-engine-mod-1.ts.template:11](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/packages/cli/src/kernel/assets/generated/database/generate-engine-mod-1.ts.template#L11)
>      (`Deno.env.get('OTEL_DENO') === 'true'`) to `@netscript/runtime/env`, updates
>      [generate-db-deno-json.ts:124-135](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/packages/cli/src/kernel/templates/database/generate-db-deno-json.ts#L124-L135),
>      and gates on full `deno task --cwd packages/cli test`.
>    - However,
>      [postgres-normalizer_test.ts:32-68](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/packages/cli/src/kernel/templates/database/postgres-normalizer_test.ts#L32-L68)
>      and
>      [L206-263](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/packages/cli/src/kernel/templates/database/postgres-normalizer_test.ts#L206-L263)
>      render `${database}/mod.ts` via `generateEngineMod()`
>      ([L80-85](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/packages/cli/src/kernel/templates/database/postgres-normalizer_test.ts#L80-L85))
>      and `${database}/deno.json` via
>      `generateDatabaseDenoJson(provider, { projectName: 'fixture', importMode: 'local', localBase: root })`
>      ([L42-46](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/packages/cli/src/kernel/templates/database/postgres-normalizer_test.ts#L42-L46)),
>      then run `checkGeneratedFiles(['check', ... 'mod.ts', 'prisma.config.ts'])`
>      ([L208-219](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/packages/cli/src/kernel/templates/database/postgres-normalizer_test.ts#L208-L219))
>      and `probe(...)` subprocess execution importing `./mod.ts`
>      ([L136-142](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/packages/cli/src/kernel/templates/database/postgres-normalizer_test.ts#L136-L142),
>      [L229-230](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/packages/cli/src/kernel/templates/database/postgres-normalizer_test.ts#L229-L230),
>      [L260](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/packages/cli/src/kernel/templates/database/postgres-normalizer_test.ts#L260)).
>    - In `withFixture('local', ...)`
>      ([postgres-normalizer_test.ts:35-68](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/packages/cli/src/kernel/templates/database/postgres-normalizer_test.ts#L35-L68)),
>      only `['database/postgres', 'packages/database']` are workspace members and only
>      `packages/database/prisma-tracing.ts` + a stub `packages/database/deno.json` are staged into
>      `${root}`; `${root}/packages/runtime` does **not** exist. Consequently,
>      `@netscript/runtime/env` -> `${root}/packages/runtime/env.ts` in the generated local
>      `database/postgres/deno.json` causes both `deno check` and `deno run` in
>      `postgres-normalizer_test.ts` to fail during `S7a-3`.
>    - Furthermore,
>      [research.md:514-525](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/.llm/runs/plan-rfc-multi-runtime-architecture--rfc/research.md#L514-L525)
>      still classifies `postgres-normalizer_test.ts`
>      ([L523](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/.llm/runs/plan-rfc-multi-runtime-architecture--rfc/research.md#L523))
>      without noting (as
>      [L514-516](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/.llm/runs/plan-rfc-multi-runtime-architecture--rfc/research.md#L514-L516)
>      does for `route-templates_test.ts`, `service/generators_test.ts`, and
>      `database/generators_test.ts`) that its fixture setup must also be updated in `S7a-3`.
>    - **Required fix:** Add
>      [postgres-normalizer_test.ts](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/packages/cli/src/kernel/templates/database/postgres-normalizer_test.ts)
>      (`:35-68`, staging `${root}/packages/runtime` alongside `${root}/packages/database` in
>      `withFixture('local', ...)`) to `S7a-3` (`19` exact files, still `< 30`) across the RFC,
>      `plan.md`, `research.md`, `context-pack.md`, `review-triage.md`, `drift.md`, and
>      `worklog.md`, and note it at
>      [research.md:514-516](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/.llm/runs/plan-rfc-multi-runtime-architecture--rfc/research.md#L514-L516).
>
> ---
>
> ### Non-Blocking Hygiene Item (Fix in Same Revision)
>
> 1. **`S7a-2` line-range citation for `scaffold-health_test.ts`:**
>    - [scaffold-health_test.ts](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/packages/cli/src/kernel/application/scaffold/writers/scaffold-health_test.ts)
>      is already included in `S7a-2` (`13` exact files), so the file budget is unchanged, but
>      [rfcs/0000-multi-runtime-architecture.md:807](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/rfcs/0000-multi-runtime-architecture.md#L807)
>      (and `plan.md:114`, `research.md:660-661`, `review-triage.md:46`) cites only `:19-37`; the
>      second test at
>      [scaffold-health_test.ts:120-136](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/packages/cli/src/kernel/application/scaffold/writers/scaffold-health_test.ts#L120-L136)
>      also renders `TEMPLATE_KEYS.appRoutesSharedHealth` into a `data:application/typescript,...`
>      URL without rewriting `@netscript/runtime/*` (`cite :19-37,120-136`).

## Round-7 Hydrogen `xhigh` Independent Verification (`VERDICT: CHANGES_REQUESTED`)

- **Evaluator Session:**
  [Hydrogen xhigh verify R7: Multi-Runtime Architecture RFC](t3-thread://v2/678ba676-a517-47db-90e5-67ba81fb94e9/thread:delegated-task:command%3Amcp%3A45e06c65-a613-4088-addd-3a5d5b58f6ac%3Adelegate-task%3Arfc-multi-runtime-hydrogen-verify-r7)
  (`antigravity` / `gemini-4-hydrogen`, `thought_level: xhigh`, read-only on `65652e201`, RFC
  SHA-256 `0adda6d2b8f835ba2a5b43d1ee378f98fba8254cbebe161cfda0b46f5e60740e`)
- **Outcome:** `VERDICT: CHANGES_REQUESTED` (`6` blocking findings + `4` non-blocking hygiene items)

### Verbatim Round-7 Hydrogen Evaluator Output

> **`VERDICT: CHANGES_REQUESTED`**
>
> Round-7 read-only verification on
> `/home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture`
> (`docs/rfc-multi-runtime-architecture` at `65652e201a2e400dff19a96fd372eaf001dc48d7`, RFC SHA-256
> `0adda6d2b8f835ba2a5b43d1ee378f98fba8254cbebe161cfda0b46f5e60740e`) confirmed all Round-6 fixes
> landed cleanly, but uncovered **6 unallocated test/gate/doctrine/orphan blockers** across `S1b`,
> `S4a`/`S4c`, `S4d`, `S6c-1`–`S6e`/`S7a-3`, `S7a-2`, and `S7b`.
>
> ---
>
> ### 1. Baseline Integrity & Round-6 Verification (`PASS`)
>
> - `git rev-parse HEAD`: `65652e201a2e400dff19a96fd372eaf001dc48d7`
>   (`docs/rfc-multi-runtime-architecture`)
> - `git status --short`: `?? .llm/runs/plan-rfc-multi-runtime-architecture--rfc/` and
>   `?? rfcs/0000-multi-runtime-architecture.md` only
> - `sha256sum rfcs/0000-multi-runtime-architecture.md`:
>   `0adda6d2b8f835ba2a5b43d1ee378f98fba8254cbebe161cfda0b46f5e60740e`
> - `deno fmt --check rfcs/0000-multi-runtime-architecture.md .llm/runs/plan-rfc-multi-runtime-architecture--rfc/*.md`:
>   `Checked 8 files` (exit `0`)
> - `deno task docs:links`: `docs=105 broken-links=0 broken-anchors=0 orphans=0` (exit `0`)
> - Round-6 resolution verified on disk:
>   - Round-6 Hydrogen verdict (`611da8f11f5d1a619791b7b3aff15252acf506766c60149b8228d202a618e853`)
>     archived verbatim in
>     [plan-eval.md](/home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/.llm/runs/plan-rfc-multi-runtime-architecture--rfc/plan-eval.md).
>   - `S7a-3` expanded `18 -> 19` exact files with
>     [postgres-normalizer_test.ts:35-68](/home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/packages/cli/src/kernel/templates/database/postgres-normalizer_test.ts#L35-L68)
>     across
>     [0000-multi-runtime-architecture.md:812-837](/home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/rfcs/0000-multi-runtime-architecture.md#L812-L837)
>     and all 6 other run files, plus
>     [research.md:514-517](/home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/.llm/runs/plan-rfc-multi-runtime-architecture--rfc/research.md#L514-L517).
>   - `S7a-2` expanded
>     [scaffold-health_test.ts:19-37,120-136](/home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/packages/cli/src/kernel/application/scaffold/writers/scaffold-health_test.ts#L19-L37)
>     across
>     [0000-multi-runtime-architecture.md:807](/home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/rfcs/0000-multi-runtime-architecture.md#L807),
>     [plan.md:114](/home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/.llm/runs/plan-rfc-multi-runtime-architecture--rfc/plan.md#L114),
>     [research.md:661-662](/home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/.llm/runs/plan-rfc-multi-runtime-architecture--rfc/research.md#L661-L662),
>     and
>     [review-triage.md:47](/home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/.llm/runs/plan-rfc-multi-runtime-architecture--rfc/review-triage.md#L47).
>
> ---
>
> ### 2. Blockers
>
> #### Blocker 1 — `S4a` (`23` exact) & `S4c` (`25` exact) omit `netscript-web-runtime-closure_test.ts:79-88`
>
> - **Evidence:**
>   [netscript-web-runtime-closure_test.ts:79-88](/home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/packages/cli/src/kernel/domain/dependency-closures/netscript-web-runtime-closure_test.ts#L79-L88)
>   (executed in CI via
>   [ci-test-shards.json:2299-2303](/home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/.github/scripts/ci-test-shards.json#L2299-L2303))
>   reads `packages/fresh/deno.json` and `packages/sdk/deno.json` directly and asserts exact array
>   equality:
>   - `assertEquals(Object.keys(fresh.exports), [...NETSCRIPT_WEB_RUNTIME_EXPORTS['@netscript/fresh']])`
>     (`:86`)
>   - `assertEquals(Object.keys(sdk.exports), [...NETSCRIPT_WEB_RUNTIME_EXPORTS['@netscript/sdk']])`
>     (`:87`) where `NETSCRIPT_WEB_RUNTIME_EXPORTS` is defined at
>     [netscript-web-runtime-closure.ts:8-47](/home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/packages/cli/src/kernel/domain/dependency-closures/netscript-web-runtime-closure.ts#L8-L47).
> - **Failure mode:** Adding `'./portable'` to `packages/sdk/deno.json` (`S4a`) and
>   `packages/fresh/deno.json` (`S4c`) immediately fails this test. Note that adding `'./portable'`
>   into `NETSCRIPT_WEB_RUNTIME_EXPORTS` would cause generated
>   `apps/<app>/.netscript/verify-dependency-closure.ts` to require
>   `@netscript/{sdk,fresh}/portable` in every generated app's `deno.json`, so `S4a` (`23 -> 24`,
>   `< 30`) and `S4c` (`25 -> 26`, `< 30`) should allocate `netscript-web-runtime-closure_test.ts`
>   (filtering `'./portable'` from the equality check unless apps actually import it).
>
> #### Blocker 2 — `S4d` (`21` exact) omits `plugins/workers/tests/public/type-refs_test.ts:30-47`
>
> - **Evidence:**
>   [type-refs_test.ts:30-47](/home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/plugins/workers/tests/public/type-refs_test.ts#L30-L47)
>   asserts `Object.keys(manifest.exports).sort()` equals the exact 14 existing exports of
>   `plugins/workers/deno.json` (`['.', './adapter-cli', ..., './worker']`), and `:85-98` runs
>   `deno doc --lint` across every non-`'./contracts'` subpath in `manifest.exports`.
> - **Failure mode:** Adding `'./portable'` to `plugins/workers/deno.json` in `S4d` immediately
>   fails
>   [type-refs_test.ts:31-46](/home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/plugins/workers/tests/public/type-refs_test.ts#L31-L46).
>   Allocate `plugins/workers/tests/public/type-refs_test.ts` in `S4d` (`21 -> 22` exact, `< 30`).
>
> #### Blocker 3 — `S7a-2` (`13` exact) breaks required CI gate `quality-scaffold-provider-boundary` (`.llm/tools/fitness/check-scaffold-provider-boundary.ts`)
>
> - **Evidence:**
>   [.github/workflows/ci.yml:548-554](/home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/.github/workflows/ci.yml#L548-L554)
>   runs `--gate scaffold-provider-boundary` (`deno task check:scaffold-provider-boundary`) in the
>   required `quality` job whenever `RUN_DENO == 'true'`.
> - [check-scaffold-provider-boundary.ts:73-84](/home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/.llm/tools/fitness/check-scaffold-provider-boundary.ts#L73-L84)
>   (`providerBoundaryFixture`) reads `TEMPLATE_KEYS.appScaffoldPluginCapabilities`
>   ([scaffold-plugin-capabilities.ts.template:15-21](/home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/packages/cli/src/kernel/assets/app/lib/scaffold-plugin-capabilities.ts.template#L15-L21)),
>   stubs only 5 hardcoded specifiers (`@netscript/sdk/discovery`,
>   `@netscript/plugin-workers-core/contracts/v1`, `@netscript/plugin-streams-core`,
>   `./scaffold-service-context.ts`, `'zod'`), builds the standalone temp entry via Vite `build()`
>   (`configFile: false` at `:109-126`), and imports/executes `checkBuiltLoader()` at `:14-70,140`.
> - **Failure mode:** When `S7a-2` migrates `scaffold-plugin-capabilities.ts.template:17-18`
>   (`Deno.stat` / `Deno.errors.NotFound`) onto `@netscript/runtime/fs` without allocating
>   `.llm/tools/fitness/check-scaffold-provider-boundary.ts`, Vite/Rollup inside the temp dir cannot
>   resolve `@netscript/runtime/fs` (and because `checkBuiltLoader()` executes
>   `probeScaffoldPlugin()`, `@netscript/runtime/fs` must actually resolve/be shimmed for both the
>   happy path and `--negative-control`). Allocate
>   `.llm/tools/fitness/check-scaffold-provider-boundary.ts` in `S7a-2` (`13 -> 14` exact, `< 30`).
>
> #### Blocker 4 — `S1b` (`25` base) violates its own hard-failing `F-16` (`<= 12` children/dir) cap at `packages/runtime/`
>
> - **Evidence:**
>   [0000-multi-runtime-architecture.md:212-239,596-598](/home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/rfcs/0000-multi-runtime-architecture.md#L212-L239)
>   puts all 11 entrypoint files directly in `packages/runtime/` alongside `deno.json`, `README.md`,
>   `src/`, and `tests/`. After `tests/` exclusion, `packages/runtime/` has **8** immediate children
>   in `S1a-1` (`<= 12`) and **`14` immediate children** in `S1b` (`> 12`).
> - [.llm/tools/fitness/check-doctrine.ts:387-409](/home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/.llm/tools/fitness/check-doctrine.ts#L387-L409)
>   (and
>   [audit-jsr-package.ts:268-291](/home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/.llm/tools/fitness/audit-jsr-package.ts#L268-L291))
>   walks `ROOT` (`packages/runtime/`) skipping `/tests/` and flags any directory—including `ROOT`
>   itself via `if (parent.startsWith(ROOT))`—with `> 12` immediate children (`F-16`).
> - **Failure mode:**
>   [0000-multi-runtime-architecture.md:243-244,561](/home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/rfcs/0000-multi-runtime-architecture.md#L243-L244)
>   requires `F-1` and `F-16` (`<= 12` children/dir) to fail hard in tests, so adding the 6 `S1b`
>   root entrypoints breaches the 12-child cap. Place non-root entrypoints under a subdirectory
>   (e.g., `src/entrypoints/<subpath>.ts`, pointed to by `packages/runtime/deno.json` `exports`,
>   which aligns with
>   [09-anti-patterns-and-fitness-functions.md:331-335](/home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/docs/architecture/doctrine/09-anti-patterns-and-fitness-functions.md#L331-L335))
>   so `packages/runtime/` stays `<= 12` immediate children.
>
> #### Blocker 5 — 7 unclassified `Deno.*` emitter files in `plugins/*/src/adapter/resources/**` + missing `PluginWorkspaceMutator` / adapter-test closure
>
> - **Evidence:** RFC §3
>   ([0000-multi-runtime-architecture.md:101-103](/home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/rfcs/0000-multi-runtime-architecture.md#L101-L103))
>   and
>   [research.md:42-80,399-475](/home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/.llm/runs/plan-rfc-multi-runtime-architecture--rfc/research.md#L42-L80)
>   claim `150 + 51 = 201` files with `"zero orphaned files"`, plus `27` `.template` + `18`
>   `kernel/templates/**` TS files (`research.md:476-532`). However, **7 non-test
>   `plugins/*/src/adapter/resources/**` files** emit `Deno.*` calls or `Deno.Kv*` types into
>   generated userland/runtime code and are absent from `S6c-1`–`S6e`, the `51` classified list
>   (`research.md:435-475` lists `0` files under `plugins/*/src/adapter/`), and the `27+18` template
>   inventory:
>   1. [plugins/workers/src/adapter/resources/glue/runtime.stub.ts:17,40](/home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/plugins/workers/src/adapter/resources/glue/runtime.stub.ts#L17)
>      (`Deno.env.get` in emitted `workers` child `runtime.ts`)
>   2. [plugins/sagas/src/adapter/resources/glue/runtime.stub.ts:14,41](/home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/plugins/sagas/src/adapter/resources/glue/runtime.stub.ts#L14)
>      (`Deno.env.get` in emitted `sagas` child `runtime.ts`)
>   3. [plugins/triggers/src/adapter/resources/glue/runtime.stub.ts:14,31](/home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/plugins/triggers/src/adapter/resources/glue/runtime.stub.ts#L14)
>      (`Deno.env.get` in emitted `triggers` child `runtime.ts`)
>   4. [plugins/workers/src/adapter/resources/job/sample-health-check.stub.ts:31](/home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/plugins/workers/src/adapter/resources/job/sample-health-check.stub.ts#L31)
>      (`Deno.readDir('.')`)
>   5. [plugins/workers/src/adapter/resources/job/webhook-delivery.stub.ts:200,213,218](/home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/plugins/workers/src/adapter/resources/job/webhook-delivery.stub.ts#L200)
>      (`Deno.env.get`, `Deno.openKv(path)`)
>   6. [plugins/ai/src/adapter/resources/mcp-server/mcp-server.ts:26](/home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/plugins/ai/src/adapter/resources/mcp-server/mcp-server.ts#L26)
>      (`Deno.env.get`)
>   7. [plugins/ai/src/adapter/resources/thread-store/thread-store.stub.ts:27-28](/home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/plugins/ai/src/adapter/resources/thread-store/thread-store.stub.ts#L27-L28)
>      (`Deno.Kv`, `Deno.KvKey`)
> - **Failure mode:**
>   - Leaving `{workers,sagas,triggers}/src/adapter/resources/glue/runtime.stub.ts` and
>     `sample-health-check.stub.ts` unmigrated emits `Deno.*` calls into deployed child/job code run
>     inside scaffolded apps (`scaffold.runtime` and future Node/Bun workers).
>   - Conversely, migrating any `collectInstallArtifacts` stub to import `@netscript/runtime/*`
>     without updating
>     [workspace-mutator.ts:77-310,456-486](/home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/packages/cli/src/kernel/adapters/plugin/workspace-mutator.ts#L77-L310)
>     (`PLUGIN_KIND_ROOT_IMPORTS` / `PLUGIN_SERVICE_SOURCE_IMPORTS`) and golden assertions like
>     [webhook-delivery.test.ts:182](/home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/plugins/workers/src/adapter/resources/job/webhook-delivery.test.ts#L182)
>     breaks
>     [workspace-mutator_test.ts:1148-1252](/home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/packages/cli/src/kernel/adapters/plugin/workspace-mutator_test.ts#L1148-L1252)
>     (`${plugin.namespace} emits "${specifier}", but ${mode} import wiring does not resolve it` in
>     `'jsr'` mode) and `deno task --cwd plugins/workers test`.
>
> #### Blocker 6 — `S7b` (`<= 20`) omits `sample-records_test.ts`, misses `Deno.link` & import-map wiring (`/fs` in `db/deno.json` + showcase `<projectRoot>/deno.json`), and overpromises `Deno.openKv` migration in `showcase/ai`
>
> - **Evidence & failure modes:**
>   1. **Unallocated test break & missing `./fs` primitive
>      ([generate-database-seed.ts:39-57](/home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/packages/cli/src/kernel/templates/database/generate-database-seed.ts#L39-L57)
>      ->
>      [sample-records_test.ts:70-81](/home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/packages/cli/src/kernel/adapters/database/sample-records_test.ts#L70-L81)):**
>      - `generate-database-seed.ts:45` uses `Deno.link(fromFileUrl(pending), fromFileUrl(handoff))`
>        for atomic no-clobber handoff publication; `link` is not listed in `@netscript/runtime/fs`
>        in RFC §2.2
>        ([0000-multi-runtime-architecture.md:280-299](/home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/rfcs/0000-multi-runtime-architecture.md#L280-L299)).
>      - `sample-records_test.ts:70-81` renders `generateDatabaseSeed({ modelName: 'Shipment' })`,
>        rewrites ONLY `'../mod.ts'` and `'@std/path'`, writes to an isolated temp dir with **no
>        `deno.json`**, and dynamically `import()`s `emitted.href`. Migrating
>        `generate-database-seed.ts` onto `@netscript/runtime/fs` fails `sample-records_test.ts`
>        (absent from
>        [research.md:514-531](/home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/.llm/runs/plan-rfc-multi-runtime-architecture--rfc/research.md#L514-L531)
>        and `S7b`).
>      - Note also
>        [generators_test.ts:253-254](/home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/packages/cli/src/kernel/templates/database/generators_test.ts#L253-L254)
>        asserts verbatim `"Deno.env.get(envKey) ?? Deno.env.get('DATABASE_URL') ?? fallback"` on
>        `generateEngineMod()` (`S7b`); `S7b` must include it explicitly rather than leaving
>        `+ barrel/tests <= 20` unitemized.
>   2. **Missing import-map entries for `seed.ts` & `showcase/ai/*`:**
>      - [generate-db-deno-json.ts:124-140](/home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/packages/cli/src/kernel/templates/database/generate-db-deno-json.ts#L124-L140)
>        is allocated in `S7a-3` for `generate-engine-mod-1.ts.template` (`@netscript/runtime/env`);
>        `S7a-3` must also emit `@netscript/runtime/fs` (or `S7b` must allocate
>        `generate-db-deno-json.ts`) so `deno task db:seed` (`./scripts/seed.ts`) resolves
>        `@netscript/runtime/fs`.
>      - [showcase-files.ts:9-18](/home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/packages/cli/src/kernel/adapters/showcase/showcase-files.ts#L9-L18)
>        writes `ai/showcase/{provider,runtime,thread-store}.ts` and
>        `showcase/{stream-secret,streams-host}.ts` under `<projectRoot>/`, which resolve imports
>        from `<projectRoot>/deno.json`
>        ([deno-json.ts:57-71](/home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/packages/cli/src/kernel/templates/workspace/deno-json.ts#L57-L71)).
>        `S7a-1` only registers `@netscript/runtime/env` / `@netscript/runtime` in
>        `<projectRoot>/deno.json`
>        ([0000-multi-runtime-architecture.md:782-784](/home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/rfcs/0000-multi-runtime-architecture.md#L782-L784)),
>        omitting `@netscript/runtime/{fs,process,detect}` needed by
>        [stream-secret.ts.template:8-123](/home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/packages/cli/src/kernel/assets/showcase/ai/integration/stream-secret.ts.template#L8-L123)
>        (`Deno.build.os`, `lstat`/`uid`/`mode`/`nlink`, `createNew`, `chmod`, `realPath`, `cwd`),
>        [streams-host.ts.template:15-38](/home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/packages/cli/src/kernel/assets/showcase/ai/integration/streams-host.ts.template#L15-L38),
>        and
>        [runtime.ts.template:17-48](/home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/packages/cli/src/kernel/assets/showcase/ai/server/runtime.ts.template#L17-L48)
>        in `jsr` / non-workspace `local` projects.
>   3. **Unbacked `Deno.openKv` migration claim in
>      `showcase/ai/server/{runtime,thread-store}.ts.template`:**
>      - `runtime.ts.template:49,64,80` directly calls
>        `Deno.openKv(join(root, '.netscript', 'showcase-chat.kv'))` and passes `Deno.Kv` into
>        [thread-store.ts.template:5-10](/home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/packages/cli/src/kernel/assets/showcase/ai/server/thread-store.ts.template#L5-L10)
>        (`Deno.KvKey`, `Deno.Kv`), while
>        [scenarios.ts.template:21,43](/home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/packages/cli/tests/showcase-ai/scenarios.ts.template#L21)
>        calls `Deno.openKv(':memory:')` and passes it to `createThreadStore(kv)`.
>        `@netscript/runtime` provides **no KV primitive**, `S7b` (`Deps: S7a-3`) does not specify
>        `@netscript/kv/portable` (`S4a`) or Redis wiring in `showcase/setup.ts.template`, and under
>        `LD-4` (`0000-multi-runtime-architecture.md:911-914`) `getKv()` fails closed on Node 24/Bun
>        1.4 without a durable backend or `{ allowInMemory: true }`. Either allocate
>        `@netscript/kv/portable` + test/root wiring (`scenarios.ts.template`, `deno-json.ts`) with
>        an explicit `LD-4`-compliant backend/dev policy, or classify `showcase/ai` KV storage
>        honestly instead of claiming clean `S7b` migration onto `@netscript/runtime`.
>
> ---
>
> ### 3. Non-Blocking Hygiene Items
>
> 1. **Stale Round-6 text:** Update
>    [0000-multi-runtime-architecture.md:7](/home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/rfcs/0000-multi-runtime-architecture.md#L7)
>    (`Round-6 Hydrogen verification PASS`) and
>    [plan.md:10](/home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/.llm/runs/plan-rfc-multi-runtime-architecture--rfc/plan.md#L10)
>    (`Revised for Round-6 Hydrogen xhigh Verification`) before Round 8.
> 2. **Broken sibling RFC link:**
>    [0000-multi-runtime-architecture.md:86,893](/home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/rfcs/0000-multi-runtime-architecture.md#L86)
>    links `./0000-fresh3-unified-web-runtime.md`, which does not exist in `rfcs/` at `65652e201`.
> 3. **Zero-`Deno.*`-hit generators in `S7b`:**
>    [generate-register-infrastructure.ts:236,239](/home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/packages/cli/src/kernel/templates/aspire/helpers/register/generate-register-infrastructure.ts#L236-L239)
>    contains only comments mentioning `Deno.openKv()`, and
>    [generate-register-plugins.ts:95](/home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/packages/cli/src/kernel/templates/aspire/helpers/register/generate-register-plugins.ts#L95)
>    only reads property `config.Defaults.Deno.WatchMode` (already excluded per
>    [research.md:45](/home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/.llm/runs/plan-rfc-multi-runtime-architecture--rfc/research.md#L45));
>    itemize `S7b`'s exact file list (`<= 20` and in `research.md` §D) cleanly rather than leaving
>    `+ barrel/tests <= 20` open-ended.
> 4. **Diagram test path in `S2b`:**
>    [0000-multi-runtime-architecture.md:654](/home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/rfcs/0000-multi-runtime-architecture.md#L654)
>    cites bare `inline-diagram_test.ts`; use its exact path
>    `tools/docs-site/inline-diagram_test.ts`.
>
> ---
>
> **Conclusion:** Return to plan revision (`CHANGES_REQUESTED`) to resolve Blockers 1–6 (all fixable
> within `< 30` files/slice) and clean up Hygiene 1–4 before Round-8 verification.

## Round-8 Hydrogen xhigh Verdict (Archived Verbatim)

- **Evaluator:** `antigravity` / `gemini-4-hydrogen` (`thought_level: xhigh`, thread
  `t3-thread://v2/678ba676-a517-47db-90e5-67ba81fb94e9/thread:delegated-task:command%3Amcp%3A45e06c65-a613-4088-addd-3a5d5b58f6ac%3Adelegate-task%3Arfc-multi-runtime-hydrogen-verify-r8`)
- **Base Commit:** `65652e201a2e400dff19a96fd372eaf001dc48d7`
- **Candidate RFC SHA-256:** `1bda245a9d87cf84f3db446af346aa1e481a0735b2305a18586ad1297c1f4a99`
- **Outcome:** `VERDICT: CHANGES_REQUESTED` (`6` of `7` R7 items PASS; `1` remaining blocker in
  `S7a-4`)

### Verbatim Round-8 Hydrogen Evaluator Output

> **`VERDICT: CHANGES_REQUESTED`**
>
> Round-8 read-only verification on
> `/home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture` (`HEAD`
> `65652e201a2e400dff19a96fd372eaf001dc48d7`,
> [0000-multi-runtime-architecture.md](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/rfcs/0000-multi-runtime-architecture.md)
> SHA-256 `1bda245a9d87cf84f3db446af346aa1e481a0735b2305a18586ad1297c1f4a99`) confirmed that **all 6
> Round-7 blockers (`R7-B1`–`R7-B6`) and all 4 Round-7 hygiene items (`Hygiene 1–4`) are resolved
> cleanly**, with **1 remaining wiring/test blocker in `S7a-4`** (`PluginWorkspaceMutator` JSR-pin
> leakage/override against local-source and `useLocalWorkspaceImports` workspaces on unpublished
> `jsr:@netscript/runtime@0.0.10`).
>
> ---
>
> ### 1. Baseline Integrity & Hygiene (`PASS`)
>
> - `git rev-parse HEAD`: `65652e201a2e400dff19a96fd372eaf001dc48d7`
> - `git status --short`: `?? .llm/runs/plan-rfc-multi-runtime-architecture--rfc/` and
>   `?? rfcs/0000-multi-runtime-architecture.md` only _(note: a bare `deno eval` audit command
>   briefly touched `deno.lock`; restored via `git checkout -- deno.lock`, leaving the working tree
>   strictly identical to input)_
> - `sha256sum rfcs/0000-multi-runtime-architecture.md`:
>   `1bda245a9d87cf84f3db446af346aa1e481a0735b2305a18586ad1297c1f4a99`
> - `deno fmt --check rfcs/0000-multi-runtime-architecture.md .llm/runs/plan-rfc-multi-runtime-architecture--rfc/*.md`:
>   `Checked 8 files` (exit `0`)
> - `deno task docs:links`: `docs=105 broken-links=0 broken-anchors=0 orphans=0` (exit `0`)
> - Round-7 verdict (`0adda6d2b8f835ba2a5b43d1ee378f98fba8254cbebe161cfda0b46f5e60740e`) archived
>   verbatim at
>   [plan-eval.md](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/.llm/runs/plan-rfc-multi-runtime-architecture--rfc/plan-eval.md#L1173-L1431).
> - Hygiene 1–4 verified across all 8 files:
>   - [0000-multi-runtime-architecture.md](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/rfcs/0000-multi-runtime-architecture.md#L7)
>     &
>     [plan.md](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/.llm/runs/plan-rfc-multi-runtime-architecture--rfc/plan.md#L10)
>     carry Round-8 headers.
>   - Zero remaining `./0000-fresh3-unified-web-runtime.md` relative links
>     ([0000-multi-runtime-architecture.md](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/rfcs/0000-multi-runtime-architecture.md#L92),
>     [L976](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/rfcs/0000-multi-runtime-architecture.md#L976)
>     use backticked paths).
>   - Exact diagram test path `tools/docs-site/inline-diagram_test.ts` at
>     [0000-multi-runtime-architecture.md](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/rfcs/0000-multi-runtime-architecture.md#L677).
>
> ---
>
> ### 2. Verification of Round-7 Blockers `R7-B1`–`R7-B6` (`PASS` on R7-B1..R7-B4, `R7-B6`; `1` Remaining Blocker in `S7a-4`)
>
> 1. **`R7-B1` (`S4a` `24`, `S4c` `26`) — `PASS`:**
>    [netscript-web-runtime-closure_test.ts](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/packages/cli/src/kernel/domain/dependency-closures/netscript-web-runtime-closure_test.ts#L79-L88)
>    is allocated in both `S4a` (`24`) and `S4c` (`26`), filtering `'./portable'` out of
>    `Object.keys(sdk.exports)` and `Object.keys(fresh.exports)` without adding `'./portable'` to
>    `NETSCRIPT_WEB_RUNTIME_EXPORTS`
>    ([0000-multi-runtime-architecture.md](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/rfcs/0000-multi-runtime-architecture.md#L713-L736),
>    [research.md](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/.llm/runs/plan-rfc-multi-runtime-architecture--rfc/research.md#L643-L671),
>    [plan.md](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/.llm/runs/plan-rfc-multi-runtime-architecture--rfc/plan.md#L96-L100)).
>    Repo-wide `.exports` test scan found zero other unallocated export-list assertions.
> 2. **`R7-B2` (`S4d` `22`) — `PASS`:**
>    [type-refs_test.ts](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/plugins/workers/tests/public/type-refs_test.ts#L30-L47)
>    (`:30-47,85-98`) is allocated in `S4d` (`22`), updating sorted `manifest.exports` (`14 -> 15`
>    with `'./portable'`) + `deno doc --lint`
>    ([0000-multi-runtime-architecture.md](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/rfcs/0000-multi-runtime-architecture.md#L737-L742),
>    [research.md](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/.llm/runs/plan-rfc-multi-runtime-architecture--rfc/research.md#L672-L678)).
> 3. **`R7-B3` (`S7a-2` `14`) — `PASS`:**
>    [check-scaffold-provider-boundary.ts](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/.llm/tools/fitness/check-scaffold-provider-boundary.ts#L73-L84)
>    (`:73-84,109-126`) is allocated in `S7a-2` (`14`), resolving/shimming `@netscript/runtime/fs`
>    (`stat`/`isNotFoundError`) inside `providerBoundaryFixture` so `checkBuiltLoader()` executes
>    `probeScaffoldPlugin()`, gated by `deno task check:scaffold-provider-boundary`
>    ([0000-multi-runtime-architecture.md](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/rfcs/0000-multi-runtime-architecture.md#L833-L847),
>    [research.md](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/.llm/runs/plan-rfc-multi-runtime-architecture--rfc/research.md#L701-L704)).
>    Note:
>    [health.ts.template](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/packages/cli/src/kernel/assets/app/routes/(_shared)/health.ts.template#L123-L125)
>    and
>    [loader.ts.template](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/packages/cli/src/kernel/assets/showcase/ai/app/loader.ts.template#L18)
>    (`apps/<app>/lib/showcase-ai.ts` in `S7a-3`) both use `Deno.cwd()`, so `S7a-2`'s
>    [generate-app-deno-json.ts](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/packages/cli/src/kernel/adapters/templates/app/generate-app-deno-json.ts#L46-L120)
>    update covers `@netscript/runtime/{env,fs,process}`.
> 4. **`R7-B4` (`S1a-1` `27`, `S1b` `25` base / `<= 29`) — `PASS`:** All `10` non-root
>    `@netscript/runtime` subpath entrypoints move to `packages/runtime/src/entrypoints/*.ts`
>    pointed to by `deno.json` `"exports"`, holding `packages/runtime/` = `4`, `src/` = `8`,
>    `src/entrypoints/` = `10` children (`<= 12` under
>    [check-doctrine.ts](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/.llm/tools/fitness/check-doctrine.ts#L387-L409)
>    `F-16`, max depth `4`, permitted under
>    [09-anti-patterns-and-fitness-functions.md](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/docs/architecture/doctrine/09-anti-patterns-and-fitness-functions.md#L331-L335)
>    `F-18`), updating `./fs` `F-5` cap to `<= 20`, and specifying complete `./fs` primitives
>    (`link(oldPath, newPath)`, `lstat`, `chmod`, `realPath`, `writeTextFile({ createNew, mode })`,
>    `openFile` -> `RuntimeFileHandle`) in §2.2 & `S1b`
>    ([0000-multi-runtime-architecture.md](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/rfcs/0000-multi-runtime-architecture.md#L218-L303),
>    [L555-L638](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/rfcs/0000-multi-runtime-architecture.md#L555-L638)).
>    Also verified
>    [packages-copier_test.ts](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/packages/cli/src/maintainer/adapters/packages-copier_test.ts#L5-L34)
>    (`LOCAL_PACKAGES`) is already allocated in `S1a-2`
>    ([research.md](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/.llm/runs/plan-rfc-multi-runtime-architecture--rfc/research.md#L599)).
> 5. **`R7-B5` (`208` audit + `S7a-4` `14`, Deps: `S7a-3`) — Audit `PASS`; `S7a-4`
>    `workspace-mutator` BLOCKER (below):** Independent TS AST + string-literal scan across non-CLI
>    non-test `packages/` and `plugins/` verified `201` AST files (`0` missing in
>    [research.md](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/.llm/runs/plan-rfc-multi-runtime-architecture--rfc/research.md)
>    Appendix B) + exact `7` `plugins/*/src/adapter/resources/**` files (`155` migrated + `53`
>    classified = `208`, zero orphans);
>    [webhook-delivery.stub.ts](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/plugins/workers/src/adapter/resources/job/webhook-delivery.stub.ts#L200)
>    and
>    [thread-store.stub.ts](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/plugins/ai/src/adapter/resources/thread-store/thread-store.stub.ts#L27-L28)
>    are classified under `LD-4`.
> 6. **`R7-B6` + `Hygiene 3` (`S7a-1`/`S7a-3` import maps + `S7b` `9` exact files, Deps: `S7a-4`) —
>    `PASS`:** `S7a-1` registers `@netscript/runtime` + `{env,fs,process,detect}` in
>    `<projectRoot>/deno.json`; `S7a-3` emits both `@netscript/runtime/{env,fs}` in
>    [generate-db-deno-json.ts](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/packages/cli/src/kernel/templates/database/generate-db-deno-json.ts#L124-L140);
>    `S7b` itemizes `9` exact files (`4` showcase AI templates,
>    [generate-database-seed.ts](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/packages/cli/src/kernel/templates/database/generate-database-seed.ts),
>    [generate-engine-mod.ts](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/packages/cli/src/kernel/templates/database/generate-engine-mod.ts),
>    [sample-records_test.ts](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/packages/cli/src/kernel/adapters/database/sample-records_test.ts#L70-L81),
>    [generators_test.ts](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/packages/cli/src/kernel/templates/database/generators_test.ts#L253-L254),
>    `embedded.generated.ts`), omits `0`-hit `generate-register-{infrastructure,plugins}.ts`,
>    classifies `Deno.openKv`
>    ([runtime.ts.template](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/packages/cli/src/kernel/assets/showcase/ai/server/runtime.ts.template#L49),
>    [thread-store.ts.template](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/packages/cli/src/kernel/assets/showcase/ai/server/thread-store.ts.template#L5-L10),
>    [scenarios.ts.template](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/packages/cli/tests/showcase-ai/scenarios.ts.template#L21))
>    under `LD-4`, and maintains 1:1 sync with every slice `< 30`.
>
> ---
>
> ### 3. Blocker
>
> #### Blocker 1 — `S7a-4` (`14` exact): `workspace-mutator.ts:77-310,456-486` overwrites local/`useLocalWorkspaceImports` mappings with unpublished `jsr:@netscript/runtime@0.0.10`, breaking `workspace-mutator_test.ts:950-1060`, `kv-only-plugins_test.ts`, and `scaffold.runtime`
>
> - **Evidence:**
>   1. **Unallocated / broken `workspace-mutator_test.ts:950-1060`
>      (`deno task --cwd packages/cli test`):**
>      - `S7a-4` migrates
>        [sample-health-check.stub.ts](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/plugins/workers/src/adapter/resources/job/sample-health-check.stub.ts#L31)
>        (`workers/jobs/health-check.ts`, re-exported by `workers/mod.ts` via
>        [barrel.stub.ts](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/plugins/workers/src/adapter/resources/barrel/barrel.stub.ts#L12)
>        and
>        [plugin.ts](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/plugins/workers/src/adapter/plugin.ts#L55-L65))
>        onto `@netscript/runtime/fs`, while citing only
>        [workspace-mutator_test.ts](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/packages/cli/src/kernel/adapters/plugin/workspace-mutator_test.ts#L1148-L1252).
>      - However, the earlier test in the same file at
>        [workspace-mutator_test.ts](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/packages/cli/src/kernel/adapters/plugin/workspace-mutator_test.ts#L950-L1060)
>        creates `projectRoot/deno.json` **without** `packages/cli/deno.json`
>        (`LOCAL_SOURCE_MARKER`), calls
>        [useLocalWorkspaceImports](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/packages/cli/src/kernel/adapters/plugin/workspace-mutator_test.ts#L964)
>        (`file:///.../packages/runtime/...`), **then** calls
>        [ensureRootImportsForPluginKind](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/packages/cli/src/kernel/adapters/plugin/workspace-mutator_test.ts#L967),
>        and then executes `await import('file://.../workers/mod.ts')` at
>        [L1040-L1055](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/packages/cli/src/kernel/adapters/plugin/workspace-mutator_test.ts#L1040-L1055).
>      - Because `isLocalSourceProject`
>        ([workspace-mutator.ts](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/packages/cli/src/kernel/adapters/plugin/workspace-mutator.ts#L449))
>        is `false`, `ensureRootImportsForPluginKind` unconditionally overwrites
>        `raw.imports[specifier] = target`
>        ([L480-L486](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/packages/cli/src/kernel/adapters/plugin/workspace-mutator.ts#L480-L486))
>        with `jsr:@netscript/runtime@0.0.10/...` (unpublished on JSR until `S8`/release), causing
>        `workers/mod.ts` -> `jobs/health-check.ts` -> `@netscript/runtime/fs` to fail at `L1055`.
>   2. **Missing local-source guard for `PLUGIN_SERVICE_SOURCE_IMPORTS` & `PLUGIN_KIND_ROOT_IMPORTS`
>      (`workspace-mutator.ts:456-486` -> breaks `kv-only-plugins_test.ts` & `scaffold.runtime`):**
>      - Look at
>        [workspace-mutator.ts](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/packages/cli/src/kernel/adapters/plugin/workspace-mutator.ts#L132-L138),
>        [L449-L477](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/packages/cli/src/kernel/adapters/plugin/workspace-mutator.ts#L449-L477):
>        currently **`isLocalSourceProject` only skips `PLUGIN_KIND_SOURCE_IMPORTS` (`:450`)**. Both
>        `PLUGIN_SERVICE_SOURCE_IMPORTS` (`:469`, hardcoded `netscriptJsrSpecifier(...)`) and
>        `PLUGIN_KIND_ROOT_IMPORTS` (`:472-477`, hardcoded `resolveNetScriptImports('jsr')` at
>        `:466`) are written into `<projectRoot>/deno.json` **even when
>        `isLocalSourceProject === true`**.
>      - [0000-multi-runtime-architecture.md](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/rfcs/0000-multi-runtime-architecture.md#L886-L890)
>        instructs wiring `@netscript/runtime/{env,fs}` into `PLUGIN_KIND_ROOT_IMPORTS`,
>        `PLUGIN_KIND_SOURCE_IMPORTS`, and `PLUGIN_SERVICE_SOURCE_IMPORTS` at
>        `workspace-mutator.ts:77-310,456-486` without specifying any local-source guard at
>        `:456-486` (unlike `S7a-1`'s explicit guard on `browser-auth-reconciler.ts:119-130`).
>      - In
>        [kv-only-plugins_test.ts](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/packages/cli/src/local/composition/kv-only-plugins_test.ts#L13-L22)
>        (part of `deno task --cwd packages/cli test` gated by `S7a-4`, running
>        [scaffold.ts](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/packages/cli/e2e/fixtures/kv-only/scaffold.ts#L122-L189)
>        without `useLocalWorkspaceImports`) and `scaffold.runtime`
>        ([prepare-flow-b-fixture.ts](file:///home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/packages/cli/e2e/src/application/gates/scaffold/prepare-flow-b-fixture.ts#L79-L109)
>        does not remap `@netscript/runtime/*`), `netscript-dev init` creates
>        `packages/cli/deno.json` (`LOCAL_SOURCE_MARKER`) + copies `./packages/runtime/`. Subsequent
>        `netscript-dev plugin install workers|sagas|triggers` invokes
>        `ensureRootImportsForPluginKind`, which without an explicit `!isLocalSourceProject` guard
>        overwrites `<projectRoot>/deno.json` with unpublished
>        `jsr:@netscript/runtime@0.0.10/{env,fs}` — shadowing `./packages/runtime` and failing
>        `deno check` on `workers/runtime.ts`, `workers/jobs/health-check.ts`, `sagas/runtime.ts`,
>        and `triggers/runtime.ts`.
> - **Fix (preserves `S7a-4` = `14` exact files, `< 30`):**
>   1. In `S7a-4`, specify that `workspace-mutator.ts:456-486` MUST either place
>      `@netscript/runtime` solely under `!isLocalSourceProject`-gated `PLUGIN_KIND_SOURCE_IMPORTS`
>      (bare package alias auto-expanded by Deno / matched by `importTarget` at `:1118-1119`) OR
>      explicitly exclude/remap `@netscript/runtime*` when `isLocalSourceProject === true`, **and**
>      preserve existing local `file:`/`./packages/runtime` mappings in `raw.imports` at `:480-486`
>      instead of overwriting `useLocalWorkspaceImports` entries with unpublished
>      `jsr:@netscript/runtime@0.0.10`.
>   2. Update `workspace-mutator_test.ts` citations in `S7a-4` across RFC + run files to include
>      `:950-1060` (and local-source JSR-pin absence checks at `:1148-1296`, alongside running
>      `kv-only-plugins_test.ts` inside `deno task --cwd packages/cli test`).
>
> ---
>
> **Conclusion:** Return for a surgical update to `S7a-4` (`workspace-mutator.ts:456-486`
> local-source & `file:`-override preservation invariant +
> `workspace-mutator_test.ts:950-1060,1148-1296`, still `14` exact files `< 30`) before Round-9
> verification.
>
> VERDICT: CHANGES_REQUESTED

## Round-9 Hydrogen xhigh Verdict (Archived Verbatim)

- **Evaluator:** `antigravity` / `gemini-4-hydrogen` (`thought_level: xhigh`, thread
  `t3-thread://v2/678ba676-a517-47db-90e5-67ba81fb94e9/thread:delegated-task:command%3Amcp%3A45e06c65-a613-4088-addd-3a5d5b58f6ac%3Adelegate-task%3Arfc-multi-runtime-hydrogen-verify-r9`)
- **Base Commit:** `65652e201a2e400dff19a96fd372eaf001dc48d7`
- **Candidate RFC SHA-256:** `51695ffedfb91ec63f394c7227e839b11ef5f759c5cbe5710ec152e24ef36320`
- **Outcome:** `VERDICT: PASS`

### Verbatim Round-9 Hydrogen Evaluator Output

> Round-9 strictly read-only PLAN-EVAL verification in
> `/home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture` against `HEAD`
> `65652e201a2e400dff19a96fd372eaf001dc48d7` confirms that Round-8 Blocker 1 (`R8-B1`) is resolved
> cleanly across the RFC and all 6 synced run files, baseline hygiene checks pass with zero
> repository mutations, and slices `S1a-1`–`S8` satisfy `< 30` files/slice, doctrine
> `F-5`/`F-16`/`F-18`/`F-20`, and 1:1 cross-file consistency.
>
> ---
>
> ### 1. Baseline Integrity & Hygiene (`PASS`)
>
> - **`git rev-parse HEAD`:** `65652e201a2e400dff19a96fd372eaf001dc48d7`
> - **`git status --short`:** only untracked
>   `?? .llm/runs/plan-rfc-multi-runtime-architecture--rfc/` and
>   `?? rfcs/0000-multi-runtime-architecture.md` (verified before and after all checks; `deno.lock`
>   untouched).
> - **`sha256sum` of target artifacts:**
>   - [0000-multi-runtime-architecture.md](/home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/rfcs/0000-multi-runtime-architecture.md):
>     `51695ffedfb91ec63f394c7227e839b11ef5f759c5cbe5710ec152e24ef36320` (exact match)
>   - [context-pack.md](/home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/.llm/runs/plan-rfc-multi-runtime-architecture--rfc/context-pack.md):
>     `bcabe5fadaed9e8c2e299664058961dd8f9fe75dff8b1264592abbe07f4ee9fd`
>   - [drift.md](/home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/.llm/runs/plan-rfc-multi-runtime-architecture--rfc/drift.md):
>     `a4d15cba1d4799930ce0277ace2f251e81ce3e53ed19bffbc0b495d538ea1e61`
>   - [plan-eval.md](/home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/.llm/runs/plan-rfc-multi-runtime-architecture--rfc/plan-eval.md):
>     `2b2dd2b8ad446e07001d3529d910be8a2f8e7ebd5ba2790ccef66c33bf086104`
>   - [plan.md](/home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/.llm/runs/plan-rfc-multi-runtime-architecture--rfc/plan.md):
>     `806bd887c0f51511eedc9a85a3d8658d05a58f3bf8e9e1c4e8ff33b6f8983380`
>   - [research.md](/home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/.llm/runs/plan-rfc-multi-runtime-architecture--rfc/research.md):
>     `c80604866d80f62eedac592fda04e45093a7cf97eca8ca33dd6d28a2330c3df6`
>   - [review-triage.md](/home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/.llm/runs/plan-rfc-multi-runtime-architecture--rfc/review-triage.md):
>     `eba286018983e22170af14337f1aac9c3f239604d1da7aad7bb86f73de2026ff`
>   - [worklog.md](/home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/.llm/runs/plan-rfc-multi-runtime-architecture--rfc/worklog.md):
>     `fe09720cb07e8d0cc0457060b9b20d6acf85ed224592211b04a5f41f344e0d8e`
> - **`deno fmt --check rfcs/0000-multi-runtime-architecture.md .llm/runs/plan-rfc-multi-runtime-architecture--rfc/*.md`:**
>   `Checked 8 files` (exit `0`).
> - **`deno task docs:links`:** `docs=105 broken-links=0 broken-anchors=0 orphans=0` (exit `0`).
> - **Round-8 verdict archival:**
>   [plan-eval.md:1433-1641](/home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/.llm/runs/plan-rfc-multi-runtime-architecture--rfc/plan-eval.md:1433)
>   archives the Round-8 Hydrogen `xhigh` verdict
>   (`1bda245a9d87cf84f3db446af346aa1e481a0735b2305a18586ad1297c1f4a99`,
>   `VERDICT: CHANGES_REQUESTED`) verbatim.
>
> ---
>
> ### 2. Verification of Round-8 Blocker 1 (`R8-B1` in `S7a-4`, `14` Exact Files `< 30`) (`PASS`)
>
> Verified against live source and tests in the checkout:
>
> - **`workspace-mutator.ts` gating and override preservation:**
>   - Verified
>     [workspace-mutator.ts:77-310](/home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/packages/cli/src/kernel/adapters/plugin/workspace-mutator.ts:77)
>     and
>     [workspace-mutator.ts:447-486](/home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/packages/cli/src/kernel/adapters/plugin/workspace-mutator.ts:447):
>     `isLocalSourceProject` checks `LOCAL_SOURCE_MARKER` (`packages/cli/deno.json`, written by
>     [packages-copier.ts](/home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/packages/cli/src/maintainer/adapters/packages-copier.ts:109)
>     using `SCAFFOLD_WORKSPACE_PACKAGES`, where `'runtime'` is registered in `S1a-2`), gating
>     `PLUGIN_KIND_SOURCE_IMPORTS` under `!isLocalSourceProject`.
>   - [0000-multi-runtime-architecture.md:886-895](/home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/rfcs/0000-multi-runtime-architecture.md:886),
>     [plan.md:133-136](/home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/.llm/runs/plan-rfc-multi-runtime-architecture--rfc/plan.md:133),
>     [research.md:733-736](/home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/.llm/runs/plan-rfc-multi-runtime-architecture--rfc/research.md:733),
>     [drift.md:215-218](/home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/.llm/runs/plan-rfc-multi-runtime-architecture--rfc/drift.md:215),
>     [review-triage.md:54](/home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/.llm/runs/plan-rfc-multi-runtime-architecture--rfc/review-triage.md:54),
>     [worklog.md:176-181](/home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/.llm/runs/plan-rfc-multi-runtime-architecture--rfc/worklog.md:176),
>     and
>     [context-pack.md:24-27](/home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/.llm/runs/plan-rfc-multi-runtime-architecture--rfc/context-pack.md:24)
>     all require:
>     1. Placing the bare `@netscript/runtime` JSR pin solely under `!isLocalSourceProject`-gated
>        `PLUGIN_KIND_SOURCE_IMPORTS` (or excluding `@netscript/runtime*` from
>        `PLUGIN_KIND_ROOT_IMPORTS` / `PLUGIN_SERVICE_SOURCE_IMPORTS` when
>        `isLocalSourceProject === true`), preserving `./packages/runtime` workspace resolution for
>        `netscript-dev init`,
>        [kv-only-plugins_test.ts](/home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/packages/cli/src/local/composition/kv-only-plugins_test.ts:13),
>        and `scaffold.runtime`; and
>     2. Preserving any pre-existing local `file:` or relative `./` mapping in
>        `raw.imports[specifier]` at
>        [workspace-mutator.ts:480-486](/home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/packages/cli/src/kernel/adapters/plugin/workspace-mutator.ts:480)
>        so
>        [useLocalWorkspaceImports](/home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/packages/cli/tests/support/local-workspace-imports.ts:14)
>        overrides are never overwritten with unpublished `jsr:@netscript/runtime@0.0.10` (protects
>        [workspace-mutator_test.ts:950-1060](/home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/packages/cli/src/kernel/adapters/plugin/workspace-mutator_test.ts:950),
>        [install-plugin_test.ts:690-827](/home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/packages/cli/src/public/features/plugins/install/install-plugin_test.ts:690),
>        and
>        [install-local-plugin_test.ts:221-295](/home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/packages/cli/src/local/features/plugins/install/install-local-plugin_test.ts:221)).
> - **Test citations & emitted-sample closure:**
>   - `S7a-4` accurately cites
>     [workspace-mutator_test.ts:950-1060,1148-1296](/home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/packages/cli/src/kernel/adapters/plugin/workspace-mutator_test.ts:950),
>     [kv-only-plugins_test.ts](/home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/packages/cli/src/local/composition/kv-only-plugins_test.ts:13),
>     full `deno task --cwd packages/cli test`, `deno task check:emitted-samples`
>     ([check-emitted-samples.ts:55-85](/home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/.llm/tools/validation/check-emitted-samples.ts:55)
>     auto-maps every workspace member's `deno.json` `exports`), and `scaffold.runtime` (`S7b` full
>     smoke).
>   - Checked `packages/plugin` runtime-glue health tests
>     ([generated-crash-loop_test.ts:29-31](/home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/packages/plugin/tests/health/generated-crash-loop_test.ts:29)
>     and
>     [generated-hostname_test.ts:66-68](/home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/packages/plugin/tests/health/generated-hostname_test.ts:66)):
>     both pass `--config <repo-root>/deno.json`, which resolves workspace member
>     `@netscript/runtime/env` natively once `S1a-1` lands.
>   - `S7a-4` exact file count remains `14` (`5` non-KV resource emitters + `1`
>     `workspace-mutator.ts` + `8` mutator/plugin test files, `< 30`).
>
> ---
>
> ### 3. Cross-Slice Audit (`S1a-1`–`S8`), Doctrine & 1:1 Consistency (`PASS`)
>
> - **Slice sizes (`< 30` files across `S1a-1`–`S8`):** Independently verified item sums across
>   [0000-multi-runtime-architecture.md:546-948](/home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/rfcs/0000-multi-runtime-architecture.md:546),
>   [plan.md:41-154](/home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/.llm/runs/plan-rfc-multi-runtime-architecture--rfc/plan.md:41),
>   and
>   [research.md:147-753](/home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/.llm/runs/plan-rfc-multi-runtime-architecture--rfc/research.md:147):
>   - `S1a-1` = `27`, `S1a-2` = `15`, `S1b` = `25` base (`<= 29` conditional w/ `srvx` catalog,
>     [snippet-compiler_test.ts](/home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/.llm/tools/docs/snippet-compiler_test.ts),
>     and lockfiles), `S2a` = `23`, `S2b` = `23`.
>   - `S3a`–`S3j` = `191` `TS1294` files (`S3a` `<= 10`, `S3b` `<= 25`, `S3c` `<= 24`, `S3d`
>     `<= 20`, `S3e` `<= 26`, `S3f` `<= 24`, `S3g` `<= 24`, `S3h` `<= 25`, `S3i` `<= 18`, `S3j` `25`
>     exact with root `deno.json` flip).
>   - `S4a` = `24`, `S4b` = `21`, `S4c` = `26`, `S4d` = `22`, `S4e` = `11` (all `18` `deno doc` /
>     default-arg leak members +
>     [netscript-web-runtime-closure_test.ts:79-88](/home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/packages/cli/src/kernel/domain/dependency-closures/netscript-web-runtime-closure_test.ts:79)
>     and `plugins/workers/tests/public/type-refs_test.ts`).
>   - `S5a-1`–`S6e` + `S7a-4` + classified = `208` (`155` migrated + `53` classified, max slice
>     `S5d` `<= 28`).
>   - `S7a-1` = `11`, `S7a-2` = `14` (incl.
>     [check-scaffold-provider-boundary.ts:73-84,109-126](/home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/.llm/tools/fitness/check-scaffold-provider-boundary.ts:73)),
>     `S7a-3` = `19` (incl.
>     [generate-db-deno-json.ts:124-140](/home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/packages/cli/src/kernel/templates/database/generate-db-deno-json.ts:124)
>     and
>     [postgres-normalizer_test.ts:35-68](/home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/packages/cli/src/kernel/templates/database/postgres-normalizer_test.ts:35)),
>     `S7a-4` = `14`, `S7b` = `9` (incl.
>     [generate-database-seed.ts:39-57](/home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/packages/cli/src/kernel/templates/database/generate-database-seed.ts:39)
>     and
>     [sample-records_test.ts:70-81](/home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/packages/cli/src/kernel/adapters/database/sample-records_test.ts:70)),
>     `S7c` = `<= 18`, `S8` = `<= 18`.
> - **Doctrine `F-5`/`F-16`/`F-18`/`F-20`:**
>   - `F-5`: `mod.ts` `<= 12` symbols (`<= 20` cap), `./fs` `<= 20` symbols (matching
>     [09-anti-patterns-and-fitness-functions.md:252](/home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/docs/architecture/doctrine/09-anti-patterns-and-fitness-functions.md:252)),
>     other subpaths `<= 15`.
>   - `F-16` / `F-18`: non-root entrypoints live under `packages/runtime/src/entrypoints/*.ts` (`4`
>     root / `8` `src/` / `10` `entrypoints/` children, all `<= 12` and depth `<= 4`, subpath
>     exports declared in `deno.json`).
>   - `F-20`: registered across doctrine, `check-doctrine.ts`, `deno-boundary-allowlists/*.json`
>     (`6` clusters), and `.llm/harness/` in `S2a`/`S2b` with `--allow-run=deno` and `baseRef`
>     regression lock.
>
> #### Non-Blocking Editorial Notes (No Implementation Impact)
>
> 1. [research.md:77-79](/home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/.llm/runs/plan-rfc-multi-runtime-architecture--rfc/research.md:77)
>    writes `+ 6 plugin/command tests = 14 exact files` in the summary line (where
>    `workspace-mutator{,_test}.ts` counts `2` and there are `7` remaining plugin/command tests:
>    `mcp-commands.test.ts`, `generated-saga-health_test.ts`, `generated-jobs_test.ts`, and `4`
>    `resources.test.ts`, matching the `14` exact files itemized in Appendix D at
>    [research.md:727-740](/home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/.llm/runs/plan-rfc-multi-runtime-architecture--rfc/research.md:727)).
> 2. [context-pack.md:67-71](/home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture/.llm/runs/plan-rfc-multi-runtime-architecture--rfc/context-pack.md:67)
>    still reads `Round-8`/`Round-7` in the `## Files Changed` footer bullets while lines `11-30`
>    accurately reflect Round-9.
>
> ---
>
> VERDICT: PASS
