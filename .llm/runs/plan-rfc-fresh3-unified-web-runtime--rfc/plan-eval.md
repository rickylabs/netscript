# PLAN-EVAL — `plan-rfc-fresh3-unified-web-runtime--rfc`

- Run: `plan-rfc-fresh3-unified-web-runtime--rfc`
- Surface / archetype: `rfcs/0000-fresh3-unified-web-runtime.md`, `packages/fresh-runtime`
  (`Archetype 3 — Runtime/Behavior`), `@netscript/fresh`, `@netscript/fresh-ui`, `@netscript/cli`,
  `@netscript/aspire`, `plugins/{ai,streams}`, `#823`
- Owner-authorized review model: `codex` / `gpt-6.2-astra` (`reasoningEffort: xhigh`)
- Plan generator session: `0018e261-d45e-4bfd-b0d8-d9dad0bba01a` (cross-family Antigravity subagent)

## Round 1 — Independent Review (`CHANGES_REQUESTED`)

- **Plan evaluator session:**
  `[Astra xhigh RFC review: Fresh 3 & Unified Web Runtime](t3-thread://v2/678ba676-a517-47db-90e5-67ba81fb94e9/thread:delegated-task:command%3Amcp%3A3aeda8a1-7e5b-45b0-b6a8-38dc2490dd4e%3Adelegate-task%3Arfc-fresh3-astra-review-r1)`
- **Requested / observed route:** `providerInstanceId: codex`, `model: gpt-6.2-astra`,
  `options: [{ id: "reasoningEffort", value: "xhigh" }]`
- **Reviewed worktree HEAD:** `5593a7978` (remote `origin/main` at review time: `4d63ba348`)
- **Reviewed RFC SHA-256:** `a546fed3d337d5b40aef94183ab3e3c046f1822433630b2a32974b097f65e0ed`
- **Verdict:** `CHANGES_REQUESTED`

### Verbatim Reviewer Output (Round 1)

> The spike supports piloting a NetScript-owned Fresh runtime. It measured a **1,005 ms median clean
> build** for Fresh 3 on Deno and **9,244 RPS** for three parallel in-process H3 calls. It did not
> exercise the proposed fork, a mounted NetScript service, or the generated app running from
> `.output/` alone. Several slice gates could therefore pass while the feature they are meant to
> prove is still broken.
> [Build measurements](/home/agent/projects/laravel-framework-benchmarking-2026/results/spikes/fresh3-vite8-nitro/summary.json:25)
> ·
> [Dispatch measurements](/home/agent/projects/laravel-framework-benchmarking-2026/results/spikes/fresh3-vite8-nitro/summary.json:774)
> ·
> [Spike workload and exclusions](/home/agent/projects/laravel-framework-benchmarking-2026/extended/spikes/fresh3-vite8-nitro/REPORT.md:99)
>
> I reviewed the uncommitted draft at worktree HEAD `5593a7978`, RFC SHA-256
> `a546fed3d337d5b40aef94183ab3e3c046f1822433630b2a32974b097f65e0ed`. I read the five provenance
> files, pinned dependency source, benchmark data, and issue bodies and clarifications. The review
> was read-only. I did not run builds or modify either repository.
>
> ### Blockers
>
> - **B1 — S1 would break the existing catalog contract before S4/S6 repair it.** S1 changes root
>   Vite to 8. The checked-in parity test reads the root catalog, expects the corresponding literal
>   `npm:vite@…` in Fresh, and checks generated scaffold imports against the same value. Both
>   currently say `7.3.8`. Moving Fresh to literal `catalog:` as proposed would also fail the test’s
>   current comparison. Put the root, member, scaffold, lock, and parity-test changes in one
>   independently green cutover, or specify a tested transition. Use `check:scaffold-versions` for
>   its actual stable-pin check and the catalog parity test for Vite. The bare
>   `deps:check:npm-catalog` command emits warnings by default, so add a failing check scoped to the
>   adopted dependencies.
>   [S1–S6 ordering](/home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/rfcs/0000-fresh3-unified-web-runtime.md:720)
>   ·
>   [Parity test](/home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/cli/src/kernel/constants/scaffold/scaffold-app-catalog_test.ts:32)
>   ·
>   [Vite in the tested set](/home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/fresh/tests/runtime-catalog-dependencies.ts:7)
>   ·
>   [Scanner exit policy](/home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/.llm/tools/deps/scan-npm-catalog-compliance.ts:54)
>   ·
>   [Scaffold version guard scope](/home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/.llm/tools/validation/check-scaffold-versions.ts:11)
> - **B2 — The `rou3` decision is based on the wrong Nitro dependency.** NetScript service declares
>   `^0.7.12`, the Fresh alpha declares `^0.11.0`, and the pinned Nitro RC declares **`^1.0.0`**.
>   The spike lock actually contains both `0.11.0` and `1.0.0`. Choosing `^0.11.0` cannot establish
>   the claimed common version, and the service conformance test can pass against the old service
>   import. Correct the RFC, research, and drift log. State which workspace imports must share a
>   catalog pin, which upstream transitive versions may coexist, and how the resolved graph will be
>   checked. Require both service/OpenAPI precedence and the fork’s generated route matcher to pass
>   against their intended versions.
>   [RFC decision](/home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/rfcs/0000-fresh3-unified-web-runtime.md:314)
>   ·
>   [Service manifest](/home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/service/deno.json:29)
>   ·
>   [Fresh manifest](/home/agent/projects/laravel-framework-benchmarking-2026/extended/spikes/fresh3-vite8-nitro/fresh3-s1/node_modules/fresh/package.json:80)
>   ·
>   [Nitro manifest](/home/agent/projects/laravel-framework-benchmarking-2026/extended/spikes/fresh3-vite8-nitro/fresh3-s1/node_modules/nitro/package.json:84)
>   ·
>   [Conformance test](/home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/service/tests/auth/contract-procedure-index-conformance_test.ts:63)
> - **B3 — The #823 example cannot switch deployment modes as written.** The route constructs
>   `createInProcessTransport()` itself. The SDK selects its link from that supplied transport, so
>   changing an Aspire discovery variable cannot switch that route to HTTP. The example also
>   manually registers `orders` and says `unifiedServices` registers it again. Duplicate
>   registration throws. Finally, the proposed `/api/<service>/**` mount has no specified
>   translation to the SDK’s `/api/rpc/v1/<router>` path. Put transport selection and registration
>   in one composition root, inject the resulting client, and specify the path mapping. Use the
>   shipped non-listening `service.start()` handle and define shutdown/drain ownership. Prove the
>   _same route and service source_ in unified and separate-process deployments, including auth,
>   request context isolation, trace propagation, abort, and shutdown. Identify RFC 0013 as the
>   prerequisite for any oRPC v2 claim, since the workspace pins v1.
>   [RFC example](/home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/rfcs/0000-fresh3-unified-web-runtime.md:123)
>   ·
>   [Transport selection](/home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/sdk/src/client/service-client.ts:181)
>   ·
>   [Duplicate registration](/home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/sdk/src/in-process/registry.ts:150)
>   ·
>   [Canonical RPC path](/home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/service/src/primitives/rpc-path.ts:24)
>   ·
>   [Service lifecycle](/home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/service/src/builder/service-builder-impl.ts:741)
>   ·
>   [RFC 0012 staging](/home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/rfcs/0012-orpc-router-client-pipeline.md:375)
> - **B4 — The single-pass renderer lacks a correct default-shell and request-isolation contract.**
>   Upstream `DefaultApp` renders `props.children`. The proposed call supplies `Component`, which
>   works for the NetScript scaffold shell but leaves the upstream default body empty as written.
>   NetScript page metadata also emits `<Head>` from inside the page, after a top-down shell has
>   visited `<head>`. Upstream explicitly relies on synchronous rendering for its module-level
>   `currentRender` and `currentConfig`. Specify both shell conventions, the handling of page-owned
>   metadata before and after flush, and per-request state across suspended renders. Gate the
>   default shell, scaffold shell, and overlapping streams with distinct titles, island props, and
>   one client disconnect. Pass cancellation to the renderer itself. The current wrapper calls
>   `cancel()` on a possibly locked stream, and the cited EventSource test starts `Deno.serve`
>   directly. Add a real `srvx/deno` completion/disconnect test with the generated start flags.
>   [Proposed composition](/home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/rfcs/0000-fresh3-unified-web-runtime.md:348)
>   ·
>   [Upstream shell and globals](/home/agent/projects/laravel-framework-benchmarking-2026/extended/spikes/fresh3-vite8-nitro/fresh3-s1/node_modules/fresh/dist/server/render.js:206)
>   ·
>   [Page-owned metadata](/home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/fresh/src/application/builders/define-page/runtime/render.tsx:71)
>   ·
>   [Current abort path](/home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/fresh/src/runtime/server/stream.ts:106)
>   ·
>   [EventSource test server](/home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/fresh/tests/stream-eventsource-terminal_browser.ts:39)
> - **B5 — Copying only `.output/` breaks a named production acceptance case.** The generated JSON
>   health report finds the workspace, reads `appsettings.json`, and discovers plugin identities.
>   Without those files it catches the error and reports degraded configuration. A no-`Accept`
>   liveness probe can still pass. The generated main also reads `Deno.env` at module load, and the
>   service’s default CORS configuration reads it directly. Specify what configuration the build
>   embeds or the runtime injects. Keep the one-pass `scaffold.runtime` gate and add clean Deno and
>   Node artifact launches outside the checkout. Assert SSR, assets, the **contents** of JSON
>   health, a real mounted procedure, assigned port, and graceful stop. Aspire’s generated web task
>   defaults to `dev`, so a green default run is insufficient evidence for `start`.
>   [Production promise](/home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/rfcs/0000-fresh3-unified-web-runtime.md:520)
>   ·
>   [Health report’s filesystem dependencies and fallback](/home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/cli/src/kernel/assets/app/routes/(_shared)/health.ts.template:123)
>   ·
>   [Scaffold startup](/home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/cli/src/kernel/assets/app/main.ts.template:17)
>   ·
>   [Service CORS](/home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/service/src/middleware/service-cors.ts:29)
>   ·
>   [Aspire task selection](/home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/cli/src/kernel/templates/aspire/helpers/register/generate-register-apps.ts:233)
> - **B6 — S3 cannot certify the proposed browser stack with its assigned fixtures.** The DB fixture
>   imports `@fresh/plugin-vite`, supplies a fixture-specific resolver, and launches
>   `_fresh/server.js`. Its migration is assigned to S4. The RFC also assigns S3 tests for
>   `fresh-ui/a2ui` and `fresh-ui/mcp-apps`, neither of which is exported at the reviewed head.
>   Reorder the candidate browser fixture or give S3 an isolated one. Assert the resolved Preact
>   11/Vite 8 versions, run the real `@tanstack/react-db` hook through `preact/compat` on SSR and
>   hydration, regenerate published registry content, and type-check a component installed through
>   `ui:add`. Tie A2UI/MCP Apps integration to RFC 0014’s named predecessors. Split the migration
>   into reviewable commits. I counted 61 affected registry component files alone, while the harness
>   requires fewer than 30 files per commit slice.
>   [S3/S4 assignments](/home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/rfcs/0000-fresh3-unified-web-runtime.md:722)
>   ·
>   [Fixture resolver](/home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/fresh/tests/fixtures/db-collection-browser/vite.config.ts:23)
>   ·
>   [Fixture launch](/home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/fresh/tests/db-collection_browser.ts:33)
>   ·
>   [Published registry source](/home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/fresh-ui/registry.ts:20)
>   ·
>   [RFC 0014 ownership](/home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/rfcs/0014-a2ui-and-mcp-apps.md:498)
>   ·
>   [Slice rule](/home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/.llm/harness/evaluator/plan-protocol.md:35)
> - **B7 — S8 deletes types used by the surviving public API.** `definePage()` returns
>   `PageRootBuilder` from `page-compat.ts`, the public builders entry re-exports that file, and
>   `definePartial` imports five types directly from the tree marked for deletion. A grep for
>   `PageBuilder` and `FormPageProps` misses this break. Inventory the full exported type delta,
>   give each supported type a public replacement, rewire the implementations, and compile
>   representative existing app and playground consumers through the migration. The proposed
>   `DefinePageForm` replacement has no declaration in `packages/fresh` at this head. Tie deletion
>   to the selected release and explicit breaking-surface declaration.
>   [S8 deletion](/home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/rfcs/0000-fresh3-unified-web-runtime.md:687)
>   ·
>   [Public return type](/home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/fresh/src/application/builders/mod.ts:16)
>   ·
>   [Surviving partial implementation](/home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/fresh/src/application/builders/define-partial.tsx:11)
>   ·
>   [Removal convention](/home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/docs/architecture/doctrine/02-public-surface.md:244)
>
> ### Material findings
>
> - **M1 — Make the four navigation issues individually closeable.** The RFC both resets scroll when
>   `f-no-scroll` is absent and preserves it for an ordinary region link. Its test `scrollY > 0`
>   allows a visible jump. Specify exact X/Y preservation, history traversal, and page reset.
>   Separate a region request’s lifetime from the browser navigation signal so a sibling region can
>   finish. Cover prefetch same-origin/GET eligibility, reduced-data preference, one-time claim,
>   drain-to-EOF, and telemetry. For POST, assert one effect, unchanged key, stale DOM/history
>   suppression, validation and uncertain responses, disposal, and a later deliberate reopen.
>   [RFC behavior and tests](/home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/rfcs/0000-fresh3-unified-web-runtime.md:383)
>   ·
>   [Upstream fetch signal](/home/agent/projects/laravel-framework-benchmarking-2026/extended/spikes/fresh3-vite8-nitro/fresh3-s1/node_modules/fresh/dist/client/partials.js:219)
>   · [Prefetch #2623](https://github.com/rickylabs/netscript/issues/2623) ·
>   [Scroll #2624](https://github.com/rickylabs/netscript/issues/2624) ·
>   [Sibling-region sequence #2625](https://github.com/rickylabs/netscript/issues/2625#issuecomment-6956069673)
>   · [POST #2647](https://github.com/rickylabs/netscript/issues/2647)
> - **M2 — Strengthen the hydration test so it distinguishes `hydrate()` from `render()`.** Preact
>   11 passes existing child nodes to its diff on an ordinary first render too. Node identity alone
>   can therefore pass with the wrong entry point. Fresh’s subsequent document-wide event/signal
>   scan explicitly assumes island nodes have disappeared. Require a negative control that fails
>   with `render()` restored, plus preservation of a pre-boot edit and focus, exactly one event
>   invocation, and a kept-island prop update across a partial swap.
>   [RFC hydration gate](/home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/rfcs/0000-fresh3-unified-web-runtime.md:409)
>   ·
>   [Preact first-render diff](/home/agent/projects/laravel-framework-benchmarking-2026/extended/spikes/fresh3-vite8-nitro/fresh3-s1/node_modules/preact/src/render.js:37)
>   ·
>   [Fresh boot assumptions](/home/agent/projects/laravel-framework-benchmarking-2026/extended/spikes/fresh3-vite8-nitro/fresh3-s1/node_modules/fresh/dist/client/islands.js:78)
> - **M3 — Exercise the Deno resolver and RFC 0010 contract through a generated app.** The
>   successful spike used a `package.json` Fresh alias and an explicit Vite `@app` alias. The
>   proposed acceptance test only excludes one dependency named `fresh`. Require local-source and
>   published-package resolution from the generated `deno.json`, including a remote package subpath,
>   a workspace alias, and a plugin-imported island. Prove a signal created by a contributed
>   component updates the host in the browser with both signals packages resolved relative to
>   `appRoot`. Preserve the shipped scaffold’s external defer-island registration and production
>   design-route exclusion. Reconcile the plan’s new `@netscript/fresh/plugins` with the RFC’s
>   `./vite` extension point.
>   [Spike manifest](/home/agent/projects/laravel-framework-benchmarking-2026/extended/spikes/fresh3-vite8-nitro/fresh3-s1/package.json:13)
>   ·
>   [Proposed resolver gate](/home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/rfcs/0000-fresh3-unified-web-runtime.md:471)
>   ·
>   [Generated Vite options](/home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/cli/src/kernel/assets/app/vite.config.ts.template:40)
>   ·
>   [RFC 0010 M6](/home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/rfcs/0010-frontend-contribution.md:508)
>   ·
>   [Conflicting plan surface](/home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/.llm/runs/plan-rfc-fresh3-unified-web-runtime--rfc/plan.md:96)
> - **M4 — Preserve existing scaffold behavior during the codemod.** The `fresh3` codemod removes
>   the `fresh` mapping, but the current generated `utils.ts` imports and calls `createDefine` from
>   it. The public `defineFreshApp` also accepts custom static middleware, disabled filesystem
>   routes, a path prefix, and a registration callback. Specify their migration or compatibility
>   behavior. Gate a previous generated app through dry-run, apply, second apply, build, and launch.
>   Include an app with a customized shell or middleware.
>   [Codemod scope](/home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/rfcs/0000-fresh3-unified-web-runtime.md:625)
>   ·
>   [Generated `createDefine` consumer](/home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/cli/src/kernel/assets/app/utils.ts.template:1)
>   ·
>   [Public bootstrap options](/home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/fresh/src/runtime/server/define-fresh-app.ts:47)
>   ·
>   [Filesystem route behavior](/home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/fresh/src/runtime/server/define-fresh-app.ts:120)
> - **M5 — Make the package and license gates inspect what ships.** The sibling placement is
>   defensible, and `packages/fresh/mod.ts` does have the five exports the RFC promises to preserve.
>   Add an export diff for that promise. Map the Archetype 3 layout to its lifecycle, state, ports,
>   diagnostics, and stop semantics. Verify the RFC’s strict 500-line ceiling explicitly, alongside
>   F-16’s 12-child and four-level limits, `isolatedDeclarations`, full-export doc lint, and a
>   package dry-run without a slow-types exception. Distinguish zero doc-lint diagnostics from JSR’s
>   stable-package score. Fresh’s distribution includes the separate devalue license and identifies
>   a direct port of Preact’s `setProperty`. Inventory retained third-party code and verify its
>   notices in both the published package and redistributed `.output/`.
>   [Actual root surface](/home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/fresh/mod.ts:27)
>   ·
>   [Archetype 3](/home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/docs/architecture/doctrine/06-archetypes.md:85)
>   ·
>   [F-6/F-7 distinction](/home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/docs/architecture/doctrine/09-anti-patterns-and-fitness-functions.md:257)
>   ·
>   [Slow-type allowlist](/home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/.llm/tools/fitness/audit-jsr-package.ts:57)
>   ·
>   [devalue license](/home/agent/projects/laravel-framework-benchmarking-2026/extended/spikes/fresh3-vite8-nitro/fresh3-s1/node_modules/fresh/dist/vendor/devalue/LICENSE:1)
>   ·
>   [Preact attribution in the fork input](/home/agent/projects/laravel-framework-benchmarking-2026/extended/spikes/fresh3-vite8-nitro/fresh3-s1/node_modules/fresh/dist/client/islands.js:355)
> - **M6 — Give S7 one reproducible benchmark contract.** The two Fresh render calls render the page
>   and shell separately. The raw Nitro comparison also changes hooks, serialization, assets, and
>   application code. It establishes no isolated 2× effect from removing the second call. The
>   recorded `188.90 MiB` is sampled **container memory**, while the RFC calls its gate process RSS.
>   The plan allows both 160 and 165 MiB, and S7 omits several targets from the headline table. Name
>   the candidate fixture, preset, command, metric, aggregation, and binding thresholds. Mark the
>   remaining metrics observational. Use an otherwise identical fork A/B for any causal performance
>   claim and give the first budget gate to a slice that actually has the required scaffold.
>   [Target table](/home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/rfcs/0000-fresh3-unified-web-runtime.md:83)
>   ·
>   [Conflicting plan threshold](/home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/.llm/runs/plan-rfc-fresh3-unified-web-runtime--rfc/plan.md:114)
>   ·
>   [Spike memory field](/home/agent/projects/laravel-framework-benchmarking-2026/results/spikes/fresh3-vite8-nitro/summary.json:75)
>   ·
>   [Docker sampler](/home/agent/projects/laravel-framework-benchmarking-2026/extended/subsystems/shared/harness-lib.ts:661)
>   ·
>   [Raw renderer](/home/agent/projects/laravel-framework-benchmarking-2026/extended/spikes/fresh3-vite8-nitro/nitro-preact-s1/src/entry-server.tsx:55)
> - **M7 — Assign an acceptance test to the existing compile path.** S6 changes binary entrypoints
>   and assets, while “Future possibilities” defers compiled executables. Today the CLI derives the
>   entrypoint from app configuration and embeds `_fresh/client` plus `static`. Specify how an
>   existing compile-target app finds the new server chunks and public assets. Add a built-binary
>   smoke outside the source tree, separately from the Docker image smoke, or record an explicit
>   decision about support for that target.
>   [S6 compile migration](/home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/rfcs/0000-fresh3-unified-web-runtime.md:570)
>   ·
>   [Future scope](/home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/rfcs/0000-fresh3-unified-web-runtime.md:838)
>   ·
>   [Current compile target](/home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/cli/src/kernel/adapters/deploy/compile/compile-targets.ts:140)
>
> ### Minor findings
>
> - **N1 — Refresh the provenance.** Remote `main` was `4d63ba348` at review time, one RFC 0014 S2
>   commit ahead of the recorded base. Record the delta and the generator/evaluator identities
>   required to attest cross-family review. Correct the worklog’s memory arithmetic. The 68.4%
>   reduction is **598.10 → 188.90 MiB**. The separate **188.90 → 132.90 MiB** comparison is about
>   29.6%.
>   [Recorded base](/home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/.llm/runs/plan-rfc-fresh3-unified-web-runtime--rfc/context-pack.md:7)
>   ·
>   [Worklog](/home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/.llm/runs/plan-rfc-fresh3-unified-web-runtime--rfc/worklog.md:9)
>   ·
>   [Evaluator provenance requirement](/home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/.llm/harness/evaluator/plan-protocol.md:7)
>   ·
>   [Main commit](https://github.com/rickylabs/netscript/commit/4d63ba34896f48138d3b8e030360b7bebe393b52)
> - **N2 — Correct two instructions an implementer could follow literally.** The run plan names
>   `createUnifiedRuntimeHandler`, while the RFC names `createNitroServiceHandler`. Risk R6 proposes
>   a `jsr:@netscript/*` minimum-age exclusion for npm Vite/Nitro releases, but the generator only
>   adds JSR identities. Pick one adapter name and document the npm age policy separately.
>   [Plan API](/home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/.llm/runs/plan-rfc-fresh3-unified-web-runtime--rfc/plan.md:39)
>   ·
>   [RFC API](/home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/rfcs/0000-fresh3-unified-web-runtime.md:539)
>   ·
>   [R6](/home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/rfcs/0000-fresh3-unified-web-runtime.md:709)
>   ·
>   [Generated age exclusions](/home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/cli/src/kernel/templates/workspace/deno-json.ts:72)
>
> ### Open owner forks
>
> - **F1 — Select the release that removes the public builder/form types.** The debt ledger assigns
>   that decision to the maintainer. Record either a named breaking release after the consumer
>   migration or continued compatibility with S8 limited to preparation. A sequence number alone
>   cannot tell a consumer when its published types disappear.
>   [Debt decision](/home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/.llm/harness/debt/arch-debt.md:1836)
>   ·
>   [RFC-process mapping](/home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/rfcs/README.md:78)
> - **F2 — Set the new umbrella’s boundary with #823 before filing children.** The November
>   re-baseline calls for a new composition spec. Earlier decisions assign deployment ownership to
>   #892 and record shared children with #327/#830. State which epic owns the fork, the Nitro
>   artifact, and its deploy adapters, and cross-reference the existing navigation issues. This will
>   let each leaf carry a closing keyword for the work it actually completes.
>   [Recorded umbrella overlap](/home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/.llm/runs/plan-fable5-remediation-roadmap--seed/fable-5-remediation-plan/MILESTONE-TRAIN.md:88)
>   · [Deploy ownership](https://github.com/rickylabs/netscript/issues/823#issuecomment-5016128961)
>   ·
>   [November re-baseline](https://github.com/rickylabs/netscript/issues/823#issuecomment-7250922124)
>
> To unblock filing, revise the RFC and run plan together, resolve F1–F2, and convert the corrected
> slice rows into close-gated checkboxes naming the command, fixture, and observable result.
> Implementation evidence belongs to the later slices. This review requires a plan in which those
> slices can independently prove what they claim.
>
> ## VERDICT: CHANGES_REQUESTED

## Round 2 — Independent Review (`CHANGES_REQUESTED`)

- **Plan evaluator session:**
  `[Astra xhigh RFC review R2: Fresh 3 & Unified Web Runtime](t3-thread://v2/678ba676-a517-47db-90e5-67ba81fb94e9/thread:delegated-task:command%3Amcp%3A3aeda8a1-7e5b-45b0-b6a8-38dc2490dd4e%3Adelegate-task%3Arfc-fresh3-astra-review-r2)`
- **Requested / observed route:** `providerInstanceId: codex`, `model: gpt-6.2-astra`,
  `options: [{ id: "reasoningEffort", value: "xhigh" }]`
- **Reviewed worktree HEAD:** `5593a7978` (rebased onto `dc8911386` post-Round-2)
- **Reviewed RFC SHA-256:** `16bf295e8225fa93d5bcca53bf59005740d71874abf5af19ec97efdc47819d62`
- **Verdict:** `CHANGES_REQUESTED`

### Verbatim Reviewer Output (Round 2)

> Hold the milestone, epic, slice issues, and draft PR. I verified all 18 Round-1 IDs against the
> revised RFC and the seven named run artifacts. The RFC at worktree HEAD `5593a7978` matches the
> requested SHA-256 `16bf295e8225fa93d5bcca53bf59005740d71874abf5af19ec97efdc47819d62`. The review
> was read-only.
>
> Three findings independently block filing the slices as written. **S4’s mandatory catalog command
> fails on a dependency the RFC explicitly retains. S5’s composition example cannot compile against
> the shipped SDK and service handle. Current `main` now ships the Fresh UI integrations that S3
> excludes from certification.** The triage map’s claim that all 18 findings are resolved needs
> revision.
> [Round-1 triage](/home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/.llm/runs/plan-rfc-fresh3-unified-web-runtime--rfc/astra-review-triage.md:7)
>
> ### Slice verification
>
> | Slice                    | Round-2 finding and required correction                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
> | ------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
> | **S1 — B1, B2, M5**      | Keeping the root Vite and Preact pins through S3 preserves the existing parity check. The separate promise to leave `deno.lock` untouched conflicts with introducing the fork’s new dependency graph under frozen installs. Assign the lock changes to the slice that introduces each graph. The Fresh and Nitro `rou3` ranges are corrected, but the current workspace also resolves `rou3@0.9.2` through `better-call`. Scope the assertion to the service, generated matcher, and Nitro entrypoints and check their resolved versions. `deps:why` reports provenance without enforcing that assertion. For M5, the notices and five-symbol Fresh root are correctly identified. Add a failing strict size/depth check, a root-export diff assertion, and verification of the notice **contents** in the package and both output paths. The doctrine checker emits warnings for size/cardinality, `surface:diff` permits additive exports, and F-7 has a separate stable-package documentation-score criterion. [S1 gates](/home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/rfcs/0000-fresh3-unified-web-runtime.md:829) · [Existing lock](/home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/deno.lock:3084) · [Dependency report](/home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/.llm/tools/deps/why.ts:82) · [Doctrine checker](/home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/.llm/tools/fitness/check-doctrine.ts:373) · [Surface verdict](/home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/.llm/tools/release/surface-diff.ts:252) · [F-7](/home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/docs/architecture/doctrine/09-anti-patterns-and-fitness-functions.md:262)                 |
> | **S2 — B4, M1, M2, F2**  | **B4 and M2 are addressed at plan level.** The two shell conventions, concurrent suspended renders, head reconciliation, disconnect isolation, and hydration negative control have observable outcomes. M1 still has a consequential mismatch. `#2647` requires preservation of the **command’s idempotency key**. S2 checks the **navigation entry key**. Assert both, alongside one submission and one effect. For `#2623`, cover `prefers-reduced-data`, the intent-to-click timing telemetry, and the matching request/generation. Include the public docs required by `#2624` and `#2647`. Give the Playwright fixtures exact invocations and make the closing S2 leaf exercise the public coordinator with a real app. The S2 kernel fixtures can pass before S4 switches existing Fresh consumers. [S2 checkboxes](/home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/rfcs/0000-fresh3-unified-web-runtime.md:863) · [Public coordinator](/home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/fresh/src/runtime/navigation/coordinator.ts:148) · [Prefetch issue](https://github.com/rickylabs/netscript/issues/2623) · [Scroll issue](https://github.com/rickylabs/netscript/issues/2624) · [POST acceptance](https://github.com/rickylabs/netscript/issues/2647)                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
> | **S3a–S3d — B6, N1**     | At the reviewed base, I counted 81 `JSX.*` files. `sidebar-shell.tsx` is already one of the 61 registry components. The 24/24/12 component ranges plus the sidebar cover that set, and the four proposed shards are individually under 30 on the stated inventory. **Remote `main` is now `dc8911386`**. RFC 0014 S4/S5 have merged, `./a2ui` and `./mcp-apps` are public, and Fresh has an eighth browser suite. Rebaseline the shards and certify these consumers. Also reconcile the per-shard gates in `plan.md` with the shorter RFC checklists, and declare S3d’s prerequisite for the repaired hydration path it exercises. N1’s historical base and memory arithmetic are corrected. [Shard inventory](/home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/rfcs/0000-fresh3-unified-web-runtime.md:684) · [Run-plan gates](/home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/.llm/runs/plan-rfc-fresh3-unified-web-runtime--rfc/plan.md:106) · [Current Fresh UI exports](https://github.com/rickylabs/netscript/blob/dc891138616e334151ae703def4426714592d79c/packages/fresh-ui/deno.json#L9) · [Current browser suite](https://github.com/rickylabs/netscript/blob/dc891138616e334151ae703def4426714592d79c/packages/fresh/deno.json#L27)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
> | **S4 — B1, M3**          | I ran the checked-in catalog scanner read-only with cached dependencies and lock writes disabled. **`--fail-on-violation` exited 1 with 149 findings**, including `packages/service/deno.json:29`, whose inline `rou3` pin B2 requires retaining. Use a failing check scoped to the adopted packages and intended manifests. I also counted **33 files under `packages/fresh` alone** importing `fresh`, a `fresh/*` subpath, or `@fresh/plugin-vite`. The RFC assigns these consumers and the catalog files to one `<= 28`-file change. Specify preparatory commits or an explicit import bridge. S4 also requires a real generated Vite 8 app while S6 owns the template that still invokes the Fresh 2 plugin and starts `_fresh/server.js`. Assign one independently green transition, including the frozen Fresh UI member lock, and name the local-source and JSR-mode resolver fixtures. [S4 contract](/home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/rfcs/0000-fresh3-unified-web-runtime.md:910) · [Scanner exit policy](/home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/.llm/tools/deps/scan-npm-catalog-compliance.ts:54) · [Retained service pin](/home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/service/deno.json:29) · [Generated Vite configuration](/home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/cli/src/kernel/assets/app/vite.config.ts.template:40) · [Generated start task](/home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/cli/src/kernel/adapters/templates/app/generate-app-deno-json.ts:139) · [Member lock gate](/home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/fresh-ui/deno.json:53)                                 |
> | **S5 — B3, N2**          | **N2 is addressed.** `createNitroServiceHandler` is the normative adapter name, and the npm cooldown is distinguished from the generated JSR exclusions. B3 remains open. The example imports `createHttpClientLink` from a nonexistent `@netscript/sdk/http` export and passes its result as `transport`. The SDK constructs the HTTP link internally. Use its HTTP transport descriptor or default, with `resolveServiceUrl` for the discovered endpoint. The mount must call `handle.app.fetch(req)` because `StartedService` exposes `app`, `name`, and `stop()`. Gate the corrected example and call both the public RPC and REST mounts directly. A successful in-process client call can bypass the Nitro mount entirely. Include a router name distinct from the service name to verify the declared path mapping. [RFC example](/home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/rfcs/0000-fresh3-unified-web-runtime.md:145) · [SDK exports](/home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/sdk/deno.json:6) · [HTTP link selection and router name](/home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/sdk/src/client/service-client.ts:181) · [StartedService contract](/home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/service/src/types.ts:98)                                                                                                                                                                                                                                                                                                                                                                                                                                      |
> | **S6a/S6b — B5, M4, M7** | The one-pass scaffold smoke and separate Deno/Node artifact launches address the original distinction between dev and production. Split S6a/S6b into actual file lists and give each out-of-tree test a fixture and invocation. For B5, assert an **enabled, named service** is healthy. The web row alone can satisfy a vague “real resource” check, and the existing health probe uses SDK discovery whose server branch reads `Deno.env`. For M4, migrate the shipped `_layout.tsx` import of `Partial` from `fresh/runtime` as well as `createDefine`, and exercise disabled/prefixed filesystem routes and custom static middleware. For M7, the public binary-build command is **`netscript deploy build`**. Both `compile-bundler.ts` and `compile-runner.ts` classify prebuilt `.js` files. Update both paths for `.mjs` and run the resulting executable on its actual target platform. [S6 checkboxes](/home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/rfcs/0000-fresh3-unified-web-runtime.md:942) · [Health probe](/home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/cli/src/kernel/assets/app/routes/(_shared)/health.ts.template:52) · [Discovery](/home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/sdk/src/discovery/service-url.ts:135) · [Scaffold layout](/home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/cli/src/kernel/assets/app/routes/_layout.tsx.template:1) · [Deploy command](/home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/cli/src/public/features/deploy/deploy-group.ts:41) · [Second `.js` check](/home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/cli/src/kernel/adapters/deploy/compile/compile-runner.ts:119) |
> | **S7 — M3, M6**          | The six binding thresholds agree across the RFC and plan, including **`<= 165 MiB` sampled peak container memory**. Nitro’s pinned `deno` preset is an alias for `deno-server`. The named benchmark command, however, is a lock wrapper that executes its arguments. No candidate command or A/B selector is supplied, and `wrk` versus `autocannon` is left open. Name the runner, workload, sampling window, and comparison rule. Remove the summary’s claim that double rendering already halved throughput; the RFC itself records the confounders and assigns causal verification to S7. Give the RFC 0010 test an entrypoint and distinguish the Vite build hook from the accepted runtime plugin adapter and its predecessor. [S7 contract](/home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/rfcs/0000-fresh3-unified-web-runtime.md:965) · [Causal claim](/home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/rfcs/0000-fresh3-unified-web-runtime.md:28) · [Benchmark wrapper](/home/agent/projects/laravel-framework-benchmarking-2026/extended/spikes/with-bench-lock.sh:3) · [Pinned preset alias](/home/agent/projects/laravel-framework-benchmarking-2026/extended/spikes/fresh3-vite8-nitro/fresh3-s1/node_modules/nitro/dist/_presets.mjs:1081) · [Accepted RFC 0010 adapter boundary](/home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/rfcs/0010-frontend-contribution.md:213)                                                                                                                                                                                                                                                                                                                                                 |
> | **S8 — B7, F1**          | The owner’s release decision is recorded correctly: retain shims through `0.1.0`, schedule removal for `0.2.0`, and introduce no `DefinePageForm`. The “complete” table covers the seven `page-compat/**` files but omits the disposition of the **33 form types re-exported directly by `page-compat.ts`**. The existing form-page fixture imports `RuntimeFormState` through `./builders`, so this is a real consumer path. Inventory the direct re-exports, specify which remain public at each subpath, and give both old and migrated consumers exact compile commands. Identify the actual playground routes and browser fixtures covered by the owner decision. The current gate names only a playground-shaped consumer. [S8 inventory](/home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/rfcs/0000-fresh3-unified-web-runtime.md:778) · [Direct re-exports](/home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/fresh/src/application/builders/define-page/page-compat.ts:8) · [Existing form-page consumer](/home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/fresh/tests/fixtures/builders/form-page.tsx:2) · [Playground debt](/home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/.llm/harness/debt/arch-debt.md:1847)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
>
> **F2’s ownership decision can stand.** The RFC correctly assigns the fork, migration, `.output/`,
> and re-baselined composition spec to the new umbrella, preserves the boundaries with `#892`,
> `#830`, and `#327/#823`, and reserves navigation closure for the implementing S2 leaves. Add a
> cross-reference from the coordinated S4/S6 work to open backlog issue `#2444`. Its body explicitly
> conditions migration on stable upstream Fresh 3, so record how the owned-fork decision changes
> that premise before assigning a closing keyword.
> [Umbrella boundary](/home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/rfcs/0000-fresh3-unified-web-runtime.md:40)
> · [Existing migration issue #2444](https://github.com/rickylabs/netscript/issues/2444)
>
> The unchecked PLAN-EVAL criteria are current research, independently green commit slices, and
> executable acceptance gates. These require changes to the RFC and run plan before filing. Future
> implementation results are outside this verdict.
> [Harness plan gate](/home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/.llm/harness/gates/plan-gate.md:19)
>
> ## VERDICT: CHANGES_REQUESTED

## Round 3 — Independent Verification (`CHANGES_REQUESTED`)

- **Plan evaluator session:**
  `[Hydrogen xhigh RFC verify R3: Fresh 3 & Unified Web Runtime](t3-thread://v2/678ba676-a517-47db-90e5-67ba81fb94e9/thread:delegated-task:command%3Amcp%3A3aeda8a1-7e5b-45b0-b6a8-38dc2490dd4e%3Adelegate-task%3Arfc-fresh3-hydrogen-verify-r3)`
- **Requested / observed route:** `providerInstanceId: antigravity`, `model: gemini-4-hydrogen`,
  `options: [{ id: "thought_level", value: "xhigh" }]`
- **Reviewed worktree HEAD:** `dc8911386` (post-R2 revision rebased onto `dc8911386`)
- **Reviewed RFC SHA-256:** `03565fd9f3aca7cde6b903c5a531d11dedb112165326f1c260b66788b7d554eb`
- **Verdict:** `CHANGES_REQUESTED`

### Verbatim Reviewer Output (Round 3)

> Independent read-only Round-3 `PLAN-EVAL` verification on
> [rfcs/0000-fresh3-unified-web-runtime.md](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/rfcs/0000-fresh3-unified-web-runtime.md)
> and
> [.llm/runs/plan-rfc-fresh3-unified-web-runtime--rfc/](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/.llm/runs/plan-rfc-fresh3-unified-web-runtime--rfc/plan.md)
> at worktree `HEAD` `dc891138616e334151ae703def4426714592d79c` (`SHA-256`
> `03565fd9f3aca7cde6b903c5a531d11dedb112165326f1c260b66788b7d554eb`) is complete. No files were
> modified, and no GitHub issues or PRs were created.
>
> **Hold milestone, Epic, sub-issue, and Draft PR creation.** While the Round-2 revisions cleanly
> resolved **`S2` (`B4`, `M1`, `M2`)**, **`S5` (`B3`, `N2`)**, **`#2444`**, and **`F1`/`F2`**, four
> concrete defects still break slice build/test gates or exceed the `< 30`-file commit rule.
>
> ---
>
> ### Remaining Blockers Found in Round-3 Verification
>
> 1. **`S4c` breaks `packages/fresh/tests/package-manifest_test.ts`, cross-slice `S4c`/`S5`/`S6a`
>    CLI/E2E compilation, and JSR-pre-publish testing (`B1`, `M3`, `< 30` files)**
>    - **Broken test assertion:**
>      [package-manifest_test.ts:18-24](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/fresh/tests/package-manifest_test.ts#L18-L24)
>      asserts `manifest.imports?.[dependency]?.startsWith('npm:') === true` for all 5 packages in
>      [runtime-catalog-dependencies.ts:2-8](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/fresh/tests/runtime-catalog-dependencies.ts#L2-L8)
>      (`@preact/signals`, `@tanstack/preact-query`, `@tanstack/query-core`, `@tanstack/react-db`,
>      `vite`). `S4c`
>      ([RFC:419,919,925-927](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/rfcs/0000-fresh3-unified-web-runtime.md#L919-L927))
>      converts `packages/fresh/deno.json` to `"catalog:"`, asserts 0 scoped compliance findings,
>      and runs `deno task --cwd packages/fresh test`, which fails `package-manifest_test.ts` unless
>      reconciled (and clean-cache Vite 8 SSR resolution is verified).
>    - **Broken `S4c` / `S5` / `S6a` split:** Root
>      [deno.json:5,39](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/deno.json#L5-L39)
>      includes `"packages/cli/e2e"` in the workspace `check` graph. `S4c` updates
>      [scaffold-app-catalog.ts](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/cli/src/kernel/constants/scaffold/scaffold-app-catalog.ts#L8-L57),
>      [generate-app-deno-json.ts:139-153](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/cli/src/kernel/adapters/templates/app/generate-app-deno-json.ts#L139-L153),
>      and
>      [vite.config.ts.template:41](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/cli/src/kernel/assets/app/vite.config.ts.template#L41)
>      (using `unifiedRuntime` from `S5`, which lands _after_ `S4c`), while deferring
>      [utils.ts.template:1](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/cli/src/kernel/assets/app/utils.ts.template#L1)
>      (`'fresh'`),
>      [_layout.tsx.template:1](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/cli/src/kernel/assets/app/routes/_layout.tsx.template#L1)
>      (`'fresh/runtime'`),
>      [showcase/ai/app/page.tsx.template:1](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/cli/src/kernel/assets/showcase/ai/app/page.tsx.template#L1),
>      [route-templates_test.ts:355](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/cli/src/kernel/templates/app/route-templates_test.ts#L355),
>      and
>      [packages/cli/tests/showcase-ai/fixture.ts:159](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/cli/tests/showcase-ai/fixture.ts#L159)
>      to `S6a`, and omitting three `SCAFFOLD_APP_IMPORTS.fresh` consumers in `packages/cli/e2e`:
>      - [generated-browser-auth-policy_test.ts:51](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/cli/e2e/tests/application/gates/scaffold/generated-browser-auth-policy_test.ts#L51)
>      - [generated-browser-fixture.ts:106](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/cli/e2e/tests/application/gates/scaffold/generated-browser-fixture.ts#L106)
>      - [generated-guarded-service_test.ts:111](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/cli/e2e/src/application/gates/scaffold/generated-guarded-service_test.ts#L111)
>        This fails `deno task check` at `S4c` and leaves scaffolded apps unable to resolve
>        `'fresh'`, `'fresh/runtime'`, `createDefine`, or `unifiedRuntime`. Moreover,
>        `generated-app-jsr-resolver_browser.ts`
>        ([RFC:930](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/rfcs/0000-fresh3-unified-web-runtime.md#L930))
>        cannot verify the PR's Vite 8 `@netscript/fresh/defer/island` over remote `jsr.io` prior to
>        `0.1.0` publication without a local JSR proxy/pack fixture.
>    - **Understated `S4` counts & omitted runners:** Direct scan finds **38** files under
>      `packages/fresh` importing `fresh`/`fresh/*`/`@fresh/plugin-vite`/`jsr:@fresh/*` (`1`
>      `deno.json` + **`18`** `src/**` [`12` source + `6` tests], not `17 + 4` in `S4a` or `17 + 17`
>      in `research.md:81` + **`19`** fixture files across **`9`** dirs, whereas `S4b` calls them "8
>      Playwright fixtures" while naming 9 including
>      [defer-island-client/vite.config.ts:1](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/fresh/tests/fixtures/defer-island-client/vite.config.ts#L1)).
>      Five omitted test runners also hardcode Vite 7 / `_fresh/server.js` /
>      `client/.vite/manifest.json`:
>      [query-hydration-age_browser.ts:27](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/fresh/tests/query-hydration-age_browser.ts#L27),
>      [db-collection_browser.ts:41](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/fresh/tests/db-collection_browser.ts#L41),
>      [fresh-ui-modal_browser.ts:83](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/fresh/tests/fresh-ui-modal_browser.ts#L83),
>      [route-purity_browser.ts:44](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/fresh/tests/route-purity_browser.ts#L44),
>      and
>      [defer-island-client-bundle_test.ts:37](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/fresh/tests/defer-island-client-bundle_test.ts#L37).
>      Folding the omitted updates into `S4c` exceeds `< 30` files and must be re-sharded cleanly.
> 2. **`S6a` (`21` files claimed) omits mandatory `deploy build`, `@netscript/fresh-runtime`
>    resolver/copier, and E2E files exceeding `< 30` files (`B5`, `M7`)**
>    - [deploy-config-resolvers.ts:252,278](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/cli/src/kernel/adapters/config/deploy-config/deploy-config-resolvers.ts#L252-L278)
>      and
>      [deno-deploy-preflight.ts:10](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/cli/src/kernel/adapters/deno-deploy/deno-deploy-preflight.ts#L10)
>      default `app.entrypoint` to `'main.ts'`, so
>      [compile-targets.ts:149](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/cli/src/kernel/adapters/deploy/compile/compile-targets.ts#L149)
>      yields `apps/<app>/main.ts` instead of `.output/server/index.mjs` on standard scaffolded apps
>      unless updated cleanly.
>    - Adding `'fresh-runtime'` to
>      [scaffold-workspace-packages.ts](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/cli/src/kernel/constants/scaffold/scaffold-workspace-packages.ts#L1-L30)
>      and importing `'@netscript/fresh-runtime/runtime'` in `_layout.tsx.template` omits
>      [jsr-specifiers.ts:8](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/cli/src/kernel/constants/jsr-specifiers.ts#L8),
>      [scaffold-packages.ts:60](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/cli/src/kernel/constants/scaffold/scaffold-packages.ts#L60),
>      [import-resolver.ts](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/cli/src/kernel/adapters/scaffold/import-resolver.ts#L113),
>      [local-import-resolver.ts:48](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/cli/src/maintainer/adapters/local-import-resolver.ts#L48),
>      [jsr-import-resolver.ts:82](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/cli/src/public/adapters/jsr-import-resolver.ts#L82),
>      [packages-copier_test.ts:5-34](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/cli/src/maintainer/adapters/packages-copier_test.ts#L5-L34),
>      and
>      [netscript-web-runtime-closure_test.ts](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/cli/src/kernel/domain/dependency-closures/netscript-web-runtime-closure_test.ts).
>    - `e2e:cli run scaffold.runtime` and `S6a` also touch
>      [generated-client-cache_test.ts:190,216](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/cli/e2e/tests/application/gates/scaffold/generated-client-cache_test.ts#L190-L216),
>      [generated-quality-probes.ts:148,182](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/cli/e2e/src/application/gates/scaffold/generated-quality-probes.ts#L148-L182),
>      `generate-app-deno-json.ts:140,144` (`@fresh/update`, `'fresh'` lint tag),
>      `route-templates_test.ts:355`, `showcase-ai` template/fixture, and the `3` new E2E tests
>      (`standalone-{deno,node}-output_test.ts`, `deploy-build-binary_test.ts`), putting real scope
>      at `35+` files and requiring an `S6a-1` / `S6a-2` split.
> 3. **`S3d` Preact 11 harness conflicts with `packages/fresh-ui/deno.json`'s `--frozen` checks &
>    mis-names root tasks (`B6`)**
>    - Until `S4c`,
>      [packages/fresh-ui/deno.json:32,61,64](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/fresh-ui/deno.json#L32-L64)
>      keeps `"preact": "npm:preact@^10.29.8"` while `"check"`
>      (`--root . --ext ts,tsx --lock=deno.lock --frozen`) and `"test"`
>      (`"tests/**/*.ts" "tests/**/*.tsx" --lock=deno.lock --frozen`) scan everything under
>      `packages/fresh-ui/`. Putting `preact11-stack_browser.ts` and a Preact `11.2.0` / Vite
>      `8.4.1` / `@netscript/fresh-runtime` fixture under `packages/fresh-ui/tests/` creates an
>      unresolvable manifest-vs-lock conflict unless isolated in an excluded
>      sub-directory/sub-manifest (mirroring `check:streams-types`).
>    - Also note `check:assets-barrel`, `check:publish-assets`, and `publish:dry-run` in `S3a`–`S3d`
>      ([RFC:881-894](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/rfcs/0000-fresh3-unified-web-runtime.md#L881-L894))
>      are root
>      [deno.json:128,131,161](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/deno.json#L128-L161)
>      tasks, not `packages/fresh-ui` tasks.
> 4. **`S1` entrypoint path contradiction & unenumerated `< 30`-file partition across `S1`/`S2`**
>    - [RFC:364](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/rfcs/0000-fresh3-unified-web-runtime.md#L364)
>      places `entrypoints/` inside `src/entrypoints/` (matching
>      [05-folder-structure.md:16](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/docs/architecture/doctrine/05-folder-structure.md#L16)),
>      whereas
>      [RFC:458,837](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/rfcs/0000-fresh3-unified-web-runtime.md#L458)
>      and `research.md:45` target `packages/fresh-runtime/entrypoints/vite.ts` outside `src/`.
>    - The §1.2 tree sketches ~45+ files across `packages/fresh-runtime` while `S1` (`<= 28`) and
>      `S2` (`< 30`) do not enumerate exact per-slice file lists as required by
>      [plan-gate.md:26-27](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/.llm/harness/gates/plan-gate.md#L26-L27).
>
> ---
>
> ### Full Verification Summary (`S1`–`S8`, `#2444`, `F1`, `F2`)
>
> | Item                                      | Round-3 Status & Evidence                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
> | ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
> | **`S1` (`B1`, `B2`, `M5`)**               | **Mostly resolved; `CHANGES_REQUESTED` on path & file-list.** Lock isolation keeps `scaffold-app-catalog_test.ts` green; `scan-npm-catalog-compliance.ts --fail-on-package-prefix={nitro,rolldown,@prefresh/vite,magic-string,srvx}` exited `0` (while bare `--json` finds `154` pre-existing repo items including [packages/service/deno.json:29](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/service/deno.json#L29)); `rou3` graph scoping, [why.ts:82](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/.llm/tools/deps/why.ts#L82), [check-doctrine.ts:373-408](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/.llm/tools/fitness/check-doctrine.ts#L373-L408) `WARN` vs failing `doctrine-shape_test.ts`, [surface-diff.ts:252-257](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/.llm/tools/release/surface-diff.ts#L252-L257) vs `root-surface-freeze_test.ts`, `audit-jsr-package.ts:57`, `doc --lint` vs `F-7`, and verbatim 3-notice checks are accurate. **Fix:** unify `src/entrypoints/` vs `entrypoints/vite.ts` and enumerate exact `<= 28` `S1` files vs `S2` files.                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
> | **`S2` + `S4d` (`B4`, `M1`, `M2`, `F2`)** | **Resolved at plan level.** `#2647` verifies both command `submissionId` idempotency key AND `navigation.currentEntry.key`, 1 submission/effect, drain, 4xx, `'uncertain'`, dispose+reopen; `#2623` verifies `saveData` AND `prefers-reduced-data`, URL+generation match on 1-claim, drain-to-EOF, `intent.prefetch.*` + time-saved telemetry; `#2624`/`#2647` public docs (`partials.md`, `route.md`, `form.md`), exact Playwright commands, and closing keywords (`Closes #2623 #2624 #2625 #2647`) sit properly on leaf `S4d` exercising [coordinator.ts:148](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/fresh/src/runtime/navigation/coordinator.ts#L148) with a real app. _(Minor: add explicit `S2` file list `< 30`.)_                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
> | **`S3a`–`S3d` (`B6`, `N1`)**              | **Rebase accurate (`85` `JSX.*` files verified); `CHANGES_REQUESTED` on `S3d` isolation.** Python scan at `dc8911386` confirms exact counts: `19` core `src/` + `4` `src/{a2ui,mcp-apps}` + `61` `registry/components/ui/` (with `sidebar-shell.tsx` at index 50) + `1` `SidebarToggle.tsx` = `85`; ranges `alert.tsx..form-field.tsx` (`24`), `icon-button.tsx..section-divider.tsx` (`24`), and remaining `12` (`select.tsx..tool-call-card.tsx` minus `sidebar-shell.tsx`) match `27`/`26`/`26`/`~20`, `S3d` declares `S2` dep and covers `./a2ui`, `./mcp-apps`, and 8-suite sandbox alignment. **Fix:** isolate `S3d`'s Preact 11 harness from `packages/fresh-ui/deno.json` `--frozen` lock checks and distinguish root vs member `deno task` names.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
> | **`S4a`–`S4d` (`B1`, `M3`, `#2444`)**     | **`CHANGES_REQUESTED` (Blocker 1 above).** `S4` adopts scoped catalog filter and `#2444` ref, **but** breaks `package-manifest_test.ts`, breaks workspace `deno task check` / scaffolded Vite 8 apps across `S4c`–`S5`–`S6a`, assumes pre-publish remote JSR resolution for `generated-app-jsr-resolver_browser.ts`, undercounts `packages/fresh` (`18` `src/**` + `19` fixtures across `9` dirs + `1` `deno.json` = `38`), and misses 5 Vite 7 / `_fresh` test runners.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
> | **`S5` (`B3`, `N2`)**                     | **Resolved.** Composition root uses real `createServiceClient` ([service-client.ts:162](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/sdk/src/client/service-client.ts#L162)), `getServiceUrl`, `createInProcessTransport` / `{ kind: 'http' }`, `StartedService` ([types.ts:98](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/service/src/types.ts#L98)) `handle.app.fetch(req)`, and `ordersClient.list()`; verified `import process from 'node:process'` passes root `deno lint` (`deno.json:238-239`); S5 gates compile `main.ts` and call `/api/rpc/v1/orders-rpc/...` and `/api/orders/...` directly with `routerName !== serviceName`. _(Note: note router nesting `v1.<routerName>` or matching `rpcPath` when forwarding `/api/rpc/v1/...` untouched, enumerate `S5` files `< 30`, and resolve `S4c` using `S5`'s `unifiedRuntime`/`createDefine`.)_                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
> | **`S6a` / `S6b` (`B5`, `M4`, `M7`)**      | **`CHANGES_REQUESTED` (Blocker 2 above).** Out-of-tree Deno/Node `.output/` invocations, `{ name: 'orders', kind: 'Service', state: 'healthy' }` JSON assertion, portable `service-url.ts` / `service-cors.ts` env, `_layout.tsx.template:1`, `fsRoutes`/`staticFiles`, `netscript deploy build` + both `compile-bundler.ts:54` & `compile-runner.ts:119` (`.mjs`) target-platform binary test, and custom-app codemod smoke are well specified; **fix** omitted `deploy-config-resolvers.ts` default `'main.ts'`, `@netscript/fresh-runtime` CLI/copier registries, `generated-client-cache_test.ts`, and split `S6a` (`35+` real files) under `< 30`/PR.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
> | **`S7` (`M3`, `M6`)**                     | **Mostly resolved; minor gap.** Summary causal overclaim removed (`RFC:27-33`); `autocannon -c 16 -d 10`, `NITRO_PRESET=deno-server`, sampling windows, `200 ms` `docker stats` peak `<= 165 MiB` (`summary.json:75`, `harness-lib.ts:661`), `--ab-single-pass` (`NETSCRIPT_FRESH_SSR_PASSES`), and `vite-rfc0010-plugin_browser.ts` separation (`@netscript/fresh/vite` vs [rfcs/0010:213](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/rfcs/0010-frontend-contribution.md#L213)) are all clean. **Fix:** note `extended/spikes/with-bench-lock.sh:3` lives in the sibling benchmark repo while `tools/bench/fresh3-s1-regression.ts` does not yet exist in NetScript's tree (`tools/`), list S7's exact touched/created files (`< 30`), and remove the `<port>` ambiguity in the one-liner.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
> | **`S8` (`B7`, `F1`)**                     | **Nearly complete; minor symbol/doc gaps.** Verified all `33` direct re-exports in [page-compat.ts:8-42](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/fresh/src/application/builders/define-page/page-compat.ts#L8-L42) exist permanently in [form/mod.ts:64-110](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/fresh/src/application/form/mod.ts#L64-L110); `7` `page-compat/*` modules, zero `DefinePageForm`, `FormPageProps`/`FormPageInvalidateContext`, checked-in `fixtures/builders/**`, dual `deno check --unstable-kv` commands, `0.1.0` `@deprecated{removal: 0.2}` -> `0.2.0` `arch-debt.md` deletion are accurately inventoried. **Fix:** add missing [docs/site/web-layer/partials.md:92,130](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/docs/site/web-layer/partials.md#L92-L130) (`PageErrorPrimitives`, `PagePartialLinkProps`), explicitly list promoting internal `./navigation/mod.ts:24-39` types (`LinkProps`, `GetLinkPropsInput`, `Bound*`, `TypedRouteTarget`, `InferRoute*`), [define-page/catalog.ts:193](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/fresh/src/application/builders/define-page/catalog.ts#L193) `DefinePageMethodHandler`, and [route/types.ts:283](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/fresh/src/application/route/types.ts#L283) `PairedRouteTarget`, and optionally wire the new type fixtures into [packages/fresh/deno.json:29](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/fresh/deno.json#L29). |
> | **`#2444` & `F2` / AP-26**                | **Resolved.** `#2444` premise supersession (`@netscript/fresh-runtime` vs waiting for upstream Fresh 3) is explicitly documented with `Refs #2444` in `S4c` and `Closes #2444` on `S6b`; standalone `epic:web-runtime` boundary with `#892`/`#830`/`#327`/`#823` is clean; zero AP-26 private leaks detected across RFC and run files.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
>
> ## VERDICT: CHANGES_REQUESTED

## Round 4 — Independent Verification (`CHANGES_REQUESTED`)

- **Plan evaluator session:**
  `[Hydrogen xhigh verify R4: Fresh 3 Unified Web Runtime RFC](t3-thread://v2/678ba676-a517-47db-90e5-67ba81fb94e9/thread:delegated-task:command%3Amcp%3A45e06c65-a613-4088-addd-3a5d5b58f6ac%3Adelegate-task%3Arfc-fresh3-hydrogen-verify-r4)`
- **Requested / observed route:** `providerInstanceId: antigravity`, `model: gemini-4-hydrogen`,
  `options: [{ id: "thought_level", value: "xhigh" }]`
- **Reviewed worktree HEAD:** `65652e201a2e400dff19a96fd372eaf001dc48d7`
- **Reviewed RFC SHA-256:** `0306c4758cac636681d8aa94c0c772e9a1dab0eb6c735d5a49e046222c9d7441`
- **Verdict:** `CHANGES_REQUESTED`

### Verbatim Reviewer Output (Round 4)

> **`CHANGES_REQUESTED`**
>
> Independent read-only Round-4 `PLAN-EVAL` verification at worktree `HEAD`
> `65652e201a2e400dff19a96fd372eaf001dc48d7` and
> [0000-fresh3-unified-web-runtime.md](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/rfcs/0000-fresh3-unified-web-runtime.md)
> (`SHA-256` `0306c4758cac636681d8aa94c0c772e9a1dab0eb6c735d5a49e046222c9d7441`) is complete. No
> files were modified, and no issues, milestones, or PRs were created.
>
> The Round-4 revision resolves **`S1a`/`S1b`/`S2`** (`src/entrypoints/vite.ts` unification +
> `< 30`-file lists), **`S3a`–`S3c`** (`87` `JSX.*` rebase at `65652e201`), the **`S5`**
> `v1.<routerName>`/`rpcPath` note, the **`S6a-1`/`S6a-2`** split concept, and the **`S7`**
> standalone benchmark contract. Four concrete blockers and three count/provenance discrepancies
> still remain against actual files at `65652e201`:
>
> ---
>
> ### Blockers Found in Round-4 Verification
>
> 1. **`S4c` breaks `packages/fresh-ui` tests (`markdown-renderer.test.ts:256`), `netscript init`
>    builds, and `packages/cli/e2e` (`generated-guarded-service_test.ts`) before `S6a-1` (`R3-B1`)**
>    - [markdown-renderer.test.ts:172-258](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/fresh-ui/tests/registry/markdown-renderer.test.ts#L172-L258)
>      runs under `deno task --cwd packages/fresh-ui test`
>      ([packages/fresh-ui/deno.json:64](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/fresh-ui/deno.json#L64)),
>      invokes `netscript-dev.ts init` (`local` mode), runs `deno task build` (`line 249`), and
>      stats `join(dashboardRoot, '_fresh/server.js')` (`line 256`).
>    - Switching
>      [vite.config.ts.template](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/cli/src/kernel/assets/app/vite.config.ts.template#L1-L44)
>      to `createNetScriptVitePlugin()` (Nitro `.output/`) in `S4c`
>      ([RFC:985-987](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/rfcs/0000-fresh3-unified-web-runtime.md#L985-L987))
>      happens **before** `S6a-1` adds `'fresh-runtime'` to
>      [scaffold-workspace-packages.ts:1-30](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/cli/src/kernel/constants/scaffold/scaffold-workspace-packages.ts#L1-L30),
>      [scaffold-packages.ts:60](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/cli/src/kernel/constants/scaffold/scaffold-packages.ts#L60),
>      [import-resolver.ts:113](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/cli/src/kernel/adapters/scaffold/import-resolver.ts#L113),
>      [local-import-resolver.ts:48](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/cli/src/maintainer/adapters/local-import-resolver.ts#L48),
>      and
>      [generate-app-deno-json.ts:47-120](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/cli/src/kernel/adapters/templates/app/generate-app-deno-json.ts#L47-L120)
>      — leaving scaffolded apps unable to resolve `@netscript/fresh-runtime/vite` in copied
>      workspaces (`local`) or unpublished JSR (`jsr`), while `markdown-renderer.test.ts:256` still
>      fails looking for `_fresh/server.js` (omitted across `S4c`/`S6a-1`/`S6a-2`).
>    - `S4c` also sets temporary `SCAFFOLD_APP_IMPORTS.fresh` (`'fresh'`/`'fresh/runtime'`) to
>      `@netscript/fresh-runtime`
>      ([RFC:431-433,983-985](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/rfcs/0000-fresh3-unified-web-runtime.md#L983-L985);
>      [plan.md:38-40,210-211](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/.llm/runs/plan-rfc-fresh3-unified-web-runtime--rfc/plan.md#L210-L211)),
>      yet
>      [generated-guarded-service_test.ts:64,111,142](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/cli/e2e/src/application/gates/scaffold/generated-guarded-service_test.ts#L64-L142)
>      imports `createDefine` from `'fresh'` under `--import-map imports.json` (which contains no
>      `@netscript/fresh-runtime` mapping, and `jsr:@netscript/fresh-runtime` is unpublished),
>      [generated-browser-auth-policy_test.ts:51,68](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/cli/e2e/tests/application/gates/scaffold/generated-browser-auth-policy_test.ts#L51-L68)
>      also expects `createDefine` from `'fresh'`, and `packages/fresh-runtime/mod.ts`
>      ([RFC:331](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/rfcs/0000-fresh3-unified-web-runtime.md#L331))
>      omits `createDefine` (`S5` puts `createDefine` on `@netscript/fresh/server` at
>      [RFC:586,1016-1017](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/rfcs/0000-fresh3-unified-web-runtime.md#L1016-L1017)).
>    - Separately, `S6a-1` drops `@fresh/update` (`generate-app-deno-json.ts:140`) without listing
>      [generators-config_test.ts:165-173](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/cli/src/kernel/templates/app/generators-config_test.ts#L165-L173),
>      which asserts `Object.keys(config.tasks)` equals
>      `['check', 'deps:closure', 'dev', 'build', 'serve', 'start', 'update']`.
> 2. **`S3d` `compat/preact11/` exclusion in `packages/fresh-ui/deno.json` does not shield root
>    `deno task check` / `lint` (`R3-B3`)**
>    - [run-deno-check.ts:326-349](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/.llm/tools/run-deno-check.ts#L326-L349)
>      and
>      [run-deno-lint.ts:113-120](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/.llm/tools/run-deno-lint.ts#L113-L120)
>      do **not** read `"exclude"` from `deno.json`; they only filter via `SKIP_DIRS` and explicit
>      `--exclude` CLI regexes.
>    - Because root
>      [deno.json:39,181](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/deno.json#L39-L181)
>      runs `run-deno-check.ts --root packages` and `run-deno-lint.ts --root packages` without
>      excluding `compat/preact11/`, putting `packages/fresh-ui/compat/preact11/` (`preact@11.2.0` /
>      `vite@8.4.1`) under `packages/fresh-ui/` exposes those files to root Preact 10 / Vite 7
>      checks unless root `deno.json:39,181` (or `packages/fresh-ui` placement/exclusion) is updated
>      too. (Confirmed
>      [check-private-lock-workspace.ts:88-99](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/.llm/tools/deps/check-private-lock-workspace.ts#L88-L99)
>      only checks workspace member roots, so the sub-lock itself is safe.)
> 3. **Nonexistent file path in `S6a-2` (`R3-B2`) & `S4d` missing test registration**
>    - [RFC:1067](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/rfcs/0000-fresh3-unified-web-runtime.md#L1067)
>      (`S6a-2`) cites nonexistent `packages/cli/src/public/features/deploy/deno-deploy-cli.ts`; the
>      actual file is
>      [packages/cli/src/kernel/adapters/deno-deploy/deno-deploy-cli.ts](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/cli/src/kernel/adapters/deno-deploy/deno-deploy-cli.ts)
>      (while
>      [plan.md:261](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/.llm/runs/plan-rfc-fresh3-unified-web-runtime--rfc/plan.md#L261)
>      pairs `deno-deploy-cli.ts` under `kernel/adapters/deno-deploy/`).
>    - [RFC:1004](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/rfcs/0000-fresh3-unified-web-runtime.md#L1004)
>      (`S4d`) references `packages/fresh/tests/partial-navigation_browser.ts`, which does not exist
>      at `65652e201` (partial-navigation tests live in
>      [form-navigation_browser.ts:14,22-23,280-336](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/fresh/tests/form-navigation_browser.ts#L14-L23);
>      if `S4d` creates `partial-navigation_browser.ts`,
>      [packages/fresh/deno.json:27](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/fresh/deno.json#L27)
>      `test:browser` is omitted from `S4d`'s 7 files).
> 4. **`S8` exceeds `< 30` files when including its declared `arch-debt.md` and `packages/mcp`
>    targets (`R3` / `plan-gate.md`)**
>    - [RFC:1147-1157](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/rfcs/0000-fresh3-unified-web-runtime.md#L1147-L1157)
>      labels `S8` "`25` files", but enumerates **`26`** base files (`1` `deno.json` + `2`
>      `route/` + `6` `builders/` + `1` `page-types.ts` + `6` `fixtures/builders/` + `3` browser
>      `app.tsx` + `2` `type-fixtures/` + `1` `docs-examples_test.ts` + `4` `docs/site/`) before
>      adding
>      [arch-debt.md:1830-1859](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/.llm/harness/debt/arch-debt.md#L1830-L1859)
>      (`+1` = `27`), `3` files in
>      [packages/mcp/tests/_export-surface_](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/mcp/tests/fixtures/export-surfaces/corpus.fixture.ts)
>      ([RFC:803,1168](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/rfcs/0000-fresh3-unified-web-runtime.md#L803))
>      (`= 30`), and any regenerated export-surface corpus (`export-surface-corpus.generated.ts`).
>      Split `S8` cleanly (e.g., `S8a` surface/fixtures/type-fixtures + `S8b` docs/MCP/debt) so
>      every PR stays strictly `< 30` files.
>
> ---
>
> ### Check-by-Check Evidence Table
>
> | Check Scope                                       | Status & Exact Repo Evidence at `65652e201`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
> | ------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
> | **Baseline (`HEAD` / SHA-256)**                   | **Verified.** `HEAD` = `65652e201a2e400dff19a96fd372eaf001dc48d7`; RFC `SHA-256` = `0306c4758cac636681d8aa94c0c772e9a1dab0eb6c735d5a49e046222c9d7441`; worktree clean of edits.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
> | **R3 Blocker 1 (`S4a`–`S4d`)**                    | **Needs fixes (Blocker 1 & 3 above + minor count drift).** Verified [package-manifest_test.ts:18-24](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/fresh/tests/package-manifest_test.ts#L18-L24), [scaffold-app-catalog_test.ts:32-43](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/cli/src/kernel/constants/scaffold/scaffold-app-catalog_test.ts#L32-L43), all `5` hardcoded runners ([query-hydration-age_browser.ts:27](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/fresh/tests/query-hydration-age_browser.ts#L27), [db-collection_browser.ts:41](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/fresh/tests/db-collection_browser.ts#L41), [fresh-ui-modal_browser.ts:83](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/fresh/tests/fresh-ui-modal_browser.ts#L83), [route-purity_browser.ts:44](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/fresh/tests/route-purity_browser.ts#L44), [defer-island-client-bundle_test.ts:37](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/fresh/tests/defer-island-client-bundle_test.ts#L37)), `vite.ts` without `unifiedRuntime` in `S4c`, and local HTTP JSR proxy design. **Count discrepancies:** `packages/fresh/src/**` has **`17`** `'fresh'`/`'fresh/runtime'` importers (`12` source + `5` tests; [bind-desktop-rpc-window_test.ts:182](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/fresh/src/runtime/desktop/bind-desktop-rpc-window_test.ts#L182) is `client.echo('fresh')`), `S4b` ([RFC:960-968](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/rfcs/0000-fresh3-unified-web-runtime.md#L960-L968)) enumerates **`19`** fixture files across `9` dirs (`26` total; [query-hydration-age-browser/app.tsx:8](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/fresh/tests/fixtures/query-hydration-age-browser/app.tsx#L8) is `mode: 'old'                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
> | **R3 Blocker 2 (`S6a-1` & `S6a-2`)**              | **Needs fixes (Blocker 1 & 3 above).** Confirmed exact `< 30` split (`26` + `23`) and verified every cited hook: [jsr-specifiers.ts:8](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/cli/src/kernel/constants/jsr-specifiers.ts#L8), [scaffold-packages.ts:60](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/cli/src/kernel/constants/scaffold/scaffold-packages.ts#L60), [scaffold-workspace-packages.ts](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/cli/src/kernel/constants/scaffold/scaffold-workspace-packages.ts), [import-resolver.ts:113](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/cli/src/kernel/adapters/scaffold/import-resolver.ts#L113), [local-import-resolver.ts:48](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/cli/src/maintainer/adapters/local-import-resolver.ts#L48), [jsr-import-resolver.ts:82](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/cli/src/public/adapters/jsr-import-resolver.ts#L82), [packages-copier_test.ts:5-34](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/cli/src/maintainer/adapters/packages-copier_test.ts#L5-L34), [netscript-web-runtime-closure.ts](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/cli/src/kernel/domain/dependency-closures/netscript-web-runtime-closure.ts), [generate-app-deno-json.ts:140,144](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/cli/src/kernel/adapters/templates/app/generate-app-deno-json.ts#L140-L144), [route-templates_test.ts:355](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/cli/src/kernel/templates/app/route-templates_test.ts#L355), [showcase-ai/fixture.ts:159](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/cli/tests/showcase-ai/fixture.ts#L159), [deploy-config-resolvers.ts:252,278](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/cli/src/kernel/adapters/config/deploy-config/deploy-config-resolvers.ts#L252-L278), [deno-deploy-preflight.ts:10](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/cli/src/kernel/adapters/deno-deploy/deno-deploy-preflight.ts#L10), [build-windows-prebuild.ts:43](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/cli/src/public/features/deploy/build/build-windows-prebuild.ts#L43), [generated-client-cache_test.ts:190,216](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/cli/e2e/tests/application/gates/scaffold/generated-client-cache_test.ts#L190-L216), [generated-quality-probes.ts:148,182](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/cli/e2e/src/application/gates/scaffold/generated-quality-probes.ts#L148-L182), and `3` out-of-tree standalone/binary E2E suites. Fix `deno-deploy-cli.ts` path + add `generators-config_test.ts` (`S6a-1`) & `markdown-renderer.test.ts:256`. |
> | **R3 Blocker 3 (`S3a`–`S3d`)**                    | **Count & tasks verified; fix Blocker 2 (`S3d` root check exclusion).** Python scan at `65652e201` matches exact **`87`** `JSX.*` files (`19` core `src/{presentation,runtime}/` + `4` `src/{a2ui,mcp-apps}/` + `63` `registry/components/ui/` [`alert.tsx..flow-diagram.tsx` `24`, `form-field.tsx..secret-field.tsx` `24`, `section-divider.tsx..tool-call-card.tsx` `15` incl. `sidebar-shell.tsx:83-87` & `tool-approval-card.tsx`] + `1` `SidebarToggle.tsx`); `S3a` (`27`) / `S3b` (`26`) / `S3c` (`26`) / `S3d` (`22`) and root [deno.json:128,131,161](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/deno.json#L128-L161) vs member [packages/fresh-ui/deno.json:61-64](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/fresh-ui/deno.json#L61-L64) tasks match.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
> | **R3 Blocker 4 (`S1a`, `S1b`, `S2`)**             | **Resolved & verified.** All references use `packages/fresh-runtime/src/entrypoints/vite.ts` (`0` stale `entrypoints/vite.ts` hits); exact `< 30` lists match (`S1a` `19`, `S1b` `26` + optional `arch-debt.md` = `27`, `S2` `16`).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
> | **R3 Minor Notes (`S5`, `S7`, `S8`, Provenance)** | **`S5` & `S7` verified; `S8` needs split (Blocker 4); provenance needs triage line refresh.** Confirmed `S5` (`10` files, `v1.<routerName>`/`rpcPath`), `S7` (`8` files in NetScript repo, `tools/bench/fresh3-s1-regression.ts --preset deno-server --port 18080`), [partials.md:92,130](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/docs/site/web-layer/partials.md#L92-L130), [navigation/mod.ts:24-39](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/fresh/src/application/builders/define-page/navigation/mod.ts#L24-L39), [catalog.ts:193](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/fresh/src/application/builders/define-page/catalog.ts#L193), [route/types.ts:283](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/fresh/src/application/route/types.ts#L283), and [packages/fresh/deno.json:29](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/fresh/deno.json#L29). **Provenance drift:** [astra-review-triage.md:32-38](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/.llm/runs/plan-rfc-fresh3-unified-web-runtime--rfc/astra-review-triage.md#L32-L38) cites `plan-eval.md:134-170` (Round 1) instead of `434-557` (Round 3) and shifted line numbers in `RFC`, `plan.md`, and `research.md`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
>
> ---
>
> ### Required Fixes Before Round-5 `PASS`
>
> 1. Keep `S4c` green without premature CLI template half-migration: either isolate CLI
>    `vite.config.ts.template` / `generate-app-deno-json.ts` Nitro switch into `S6a-1` alongside
>    `SCAFFOLD_WORKSPACE_PACKAGES` + `markdown-renderer.test.ts:256` +
>    `generators-config_test.ts:165-173` (using `S4c`'s self-contained resolver tests to prove
>    local + local-JSR-proxy resolution), or make `SCAFFOLD_APP_IMPORTS.fresh` +
>    `markdown-renderer.test.ts:256` + copied `fresh-runtime` resolution pass at `S4c` with explicit
>    `file://`/workspace resolution and `createDefine` support.
> 2. Ensure `packages/fresh-ui/compat/preact11/` in `S3d` cannot trip root
>    [deno.json:39,181](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/deno.json#L39-L181)
>    (`--exclude` in root `deno.json`, or keeping `compat/preact11/` root-check-clean / outside
>    `--root packages`).
> 3. Correct `packages/cli/src/kernel/adapters/deno-deploy/deno-deploy-cli.ts` (`S6a-2`), reconcile
>    `S4a` (`17` vs `18` `src/**`), `S4b` (`19` vs `18` fixture files; drop
>    `query-hydration-age-browser/app.tsx`), `S4c` (`compat/preact11/` deletion count), and `S4d`
>    (`partial-navigation_browser.ts` vs `form-navigation_browser.ts` +
>    `packages/fresh/deno.json:27`).
> 4. Split `S8` (`26` base + `arch-debt.md` + `packages/mcp/tests/*` + generated corpus) strictly
>    `< 30` files per PR, and refresh line citations in
>    [astra-review-triage.md:32-38](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/.llm/runs/plan-rfc-fresh3-unified-web-runtime--rfc/astra-review-triage.md#L32-L38).

## Round 5 — Independent Verification (`CHANGES_REQUESTED`)

- **Plan evaluator session:**
  `[Hydrogen xhigh verify R5: Fresh 3 Unified Web Runtime RFC](t3-thread://v2/678ba676-a517-47db-90e5-67ba81fb94e9/thread:delegated-task:command%3Amcp%3A45e06c65-a613-4088-addd-3a5d5b58f6ac%3Adelegate-task%3Arfc-fresh3-hydrogen-verify-r5)`
- **Requested / observed route:** `providerInstanceId: antigravity`, `model: gemini-4-hydrogen`,
  `options: [{ id: "thought_level", value: "xhigh" }]`
- **Reviewed worktree HEAD:** `65652e201a2e400dff19a96fd372eaf001dc48d7`
- **Reviewed RFC SHA-256:** `2fd4ff42fb30389bf5fca523e08c429253f084098b58af076936adcf498b9816`
- **Verdict:** `CHANGES_REQUESTED`

### Verbatim Reviewer Output (Round 5)

> ## VERDICT: CHANGES_REQUESTED
>
> The Round-5 revisions resolve `R4-B2`, split `S8` below 30 files (`R4-B4`), replace bare `'fresh'`
> import-map aliases with direct `@netscript/fresh-runtime` imports (`S4c-1`–`S4c-3`), and fix the
> `deno-deploy-cli.ts` / `form-navigation_browser.ts` paths (`R4-B3`). Four concrete cross-slice
> breakage / carrier issues remain before implementation can start safely.
>
> ### Baseline Integrity Verification (`65652e201`, Read-Only)
>
> | Check                                                                                                                                                                     | Result                                                                                                                              |
> | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
> | `git rev-parse HEAD`                                                                                                                                                      | `65652e201a2e400dff19a96fd372eaf001dc48d7` (`65652e201`)                                                                            |
> | `sha256sum` ([`rfcs/0000-fresh3-unified-web-runtime.md`](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/rfcs/0000-fresh3-unified-web-runtime.md)) | `2fd4ff42fb30389bf5fca523e08c429253f084098b58af076936adcf498b9816`                                                                  |
> | `deno fmt --check rfcs/0000-fresh3-unified-web-runtime.md .llm/runs/plan-rfc-fresh3-unified-web-runtime--rfc/`                                                            | Exit `0` (`Checked 8 files`)                                                                                                        |
> | `deno task docs:links`                                                                                                                                                    | Exit `0` (`docs=105 broken-links=0 broken-anchors=0 orphans=0`)                                                                     |
> | `deno task deps:check:reference-locks`                                                                                                                                    | Exit `0` (`reference-lock PASS locks=3`)                                                                                            |
> | `git status --short`                                                                                                                                                      | Clean read-only: only untracked `rfcs/0000-fresh3-unified-web-runtime.md` and `.llm/runs/plan-rfc-fresh3-unified-web-runtime--rfc/` |
>
> ### Remaining Blockers Found in Round-5 Verification
>
> 1. **`S4c-2` omits `generated-browser-fixture.ts:3`, breaking `root deno task check`
>    (`packages/cli/e2e`):**
>    - [generated-browser-fixture.ts](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/cli/e2e/tests/application/gates/scaffold/generated-browser-fixture.ts#L3)
>      imports `Middleware` from `'jsr:@fresh/core@^2.3.3'` and passes it to
>      [`defineFreshApp<State>()`](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/cli/e2e/tests/application/gates/scaffold/generated-browser-fixture.ts#L112-L124).
>    - [`S4c-2`](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/rfcs/0000-fresh3-unified-web-runtime.md#L1065-L1067)
>      edits only lines `101-108` (`utils.ts`), leaving line `3` on `@fresh/core@^2.3.3` after
>      `@netscript/fresh/server` moves to `@netscript/fresh-runtime`, which fails
>      [deno.json](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/deno.json#L5)'s
>      workspace check (`packages/cli/e2e`).
>    - **Minimal fix:** Update `generated-browser-fixture.ts:3` in `S4c-2` to import
>      `type { Middleware }` from `@netscript/fresh-runtime` (already exporting `Middleware` from
>      `S1a`) or `@netscript/fresh/server`.
> 2. **`S4c-2` breaks `deno task check:emitted-samples` (`ci:quality`) because `plugins/streams`
>    stays on `'fresh'` until `S6a`:**
>    - [check-emitted-samples.ts](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/.llm/tools/validation/check-emitted-samples.ts#L55-L96)
>      builds its type-check `imports` map solely from `packages/*/deno.json`,
>      `plugins/*/deno.json`, and root `catalog`, then checks all plugin emitters
>      ([lines 173-200](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/.llm/tools/validation/check-emitted-samples.ts#L173-L200)).
>    - [consumer.stub.ts](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/plugins/streams/src/adapter/resources/consumer/consumer.stub.ts#L113)
>      emits `import { createDefine } from 'fresh';`, and currently only
>      [packages/fresh/deno.json](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/fresh/deno.json#L43)
>      provides `'fresh'` in `workspaceImports()`.
>    - [`S4c-2`](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/rfcs/0000-fresh3-unified-web-runtime.md#L1045)
>      drops `'fresh'` from `packages/fresh/deno.json`, while
>      [`S6a`](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/rfcs/0000-fresh3-unified-web-runtime.md#L1136)
>      defers `plugins/streams/src/adapter/resources/{consumer/consumer.stub.ts,resources.test.ts}`,
>      breaking `deno task check:emitted-samples` across `S4c-2`–`S5`.
>    - Note also:
>      [plugin.ts](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/plugins/ai/src/adapter/plugin.ts#L41)
>      and
>      [resources.test.ts](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/plugins/ai/src/adapter/resources/resources.test.ts#L90)
>      continue emitting `preact: 'npm:preact@^10.27.2'` in `ai/deno.json` until `S6a` (though
>      `check-emitted-samples.ts:91-94` overrides `preact` from root `catalog`, any live
>      `plugin install ai` + `preact@^11.2.0` app mixes Preact 10 and 11 between `S4c-2` and `S6a`).
>    - **Minimal fix:** Move `plugins/streams/src/adapter/resources/consumer/consumer.stub.ts` and
>      `plugins/streams/src/adapter/resources/resources.test.ts` (line `113` / `121` ->
>      `@netscript/fresh-runtime`, mapping `'@netscript/fresh-runtime'` in
>      [resources.test.ts](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/plugins/streams/src/adapter/resources/resources.test.ts#L192))
>      into `S4c-1` (`26 -> 28` files, still `< 30`) or `S4c-2`.
> 3. **Omitted CLI/E2E files and test assertions break `S4c-2`'s claimed gates
>    ([`RFC:1059,1073`](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/rfcs/0000-fresh3-unified-web-runtime.md#L1059-L1073)):**
>    - [probe-generated-guarded-service.ts](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/cli/e2e/src/application/gates/scaffold/probe-generated-guarded-service.ts#L147)
>      is absent from `S4c-1`–`S6a`. Because
>      [workspace/deno-json.ts](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/cli/src/kernel/templates/workspace/deno-json.ts#L28-L85)
>      puts `@netscript/fresh*` imports only in `apps/web/deno.json` (`appConfig.imports`) rather
>      than root `deno.json`, `probe-generated-guarded-service.ts:147` forwards only
>      `fresh: appConfig.imports.fresh` into `guarded-service-auth-imports.json` (`lines 137-153`).
>      Once `S4c-2` migrates
>      [utils.ts.template](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/cli/src/kernel/assets/app/utils.ts.template#L1)
>      to `@netscript/fresh-runtime` and drops `SCAFFOLD_APP_IMPORTS.fresh`,
>      `probe-generated-guarded-service.ts` fails to resolve `@netscript/fresh-runtime`.
>    - [generators-config_test.ts](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/cli/src/kernel/templates/app/generators-config_test.ts#L112)
>      still asserts `config.imports['@fresh/plugin-vite']` (line `112`) and
>      `output.indexOf('fresh({') < ...`
>      ([lines 427-432](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/cli/src/kernel/templates/app/generators-config_test.ts#L427-L432)),
>      both missed by
>      [`S4c-2`](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/rfcs/0000-fresh3-unified-web-runtime.md#L1059)'s
>      `:165-188` edit scope. In addition,
>      [`generators-config_test.ts:379,395`](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/cli/src/kernel/templates/app/generators-config_test.ts#L379-L395),
>      [`production-theme_test.ts:23-41`](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/cli/src/kernel/templates/app/production-theme_test.ts#L23-L41),
>      and
>      [`generated-quality-probes.ts:43`](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/cli/e2e/src/application/gates/scaffold/generated-quality-probes.ts#L43)
>      all expect `vite.config.ts.template` to keep verbatim
>      `ignore: mode === 'development' ? [] : [DESIGN_ROUTE_GROUP_PATTERN],` (and
>      `islandSpecifiers`), which moves out of `fresh({...})`
>      ([vite.config.ts.template](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/cli/src/kernel/assets/app/vite.config.ts.template#L40-L56)).
>    - [`generated-quality-probes.ts:148,182`](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/cli/e2e/src/application/gates/scaffold/generated-quality-probes.ts#L148-L182)
>      (`_fresh` deletion/walk, invoked in `GATE_PHASE.SCAFFOLD` via
>      [generated-quality-gate.ts](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/cli/e2e/src/application/gates/scaffold/generated-quality-gate.ts#L10-L28))
>      and
>      [`generated-client-cache_test.ts:190,216`](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/cli/e2e/tests/application/gates/scaffold/generated-client-cache_test.ts#L190-L216)
>      (`_fresh/server.js`, `_fresh/${environment}/.vite/manifest.json`) are deferred to `S6a`
>      ([`RFC:1133-1134`](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/rfcs/0000-fresh3-unified-web-runtime.md#L1133-L1134)),
>      even though `S4c-2` switches core `vite.config.ts.template` and
>      [generate-app-deno-json.ts](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/cli/src/kernel/adapters/templates/app/generate-app-deno-json.ts#L139-L147)
>      to `.output/` while claiming full `e2e` scaffold gates pass.
>    - **Minimal fix:** Include `probe-generated-guarded-service.ts:147` (resolve
>      `@netscript/fresh-runtime` / `appConfig.imports`), `generators-config_test.ts` lines
>      `112,165-188,427-432` (and preserve verbatim `DESIGN_IGNORE_RULE` on
>      `createNetScriptVitePlugin` in `vite.config.ts.template`), plus either move
>      `generated-quality-probes.ts:148,182` and `generated-client-cache_test.ts:190,216` into
>      `S4c-2` or exclude those `_fresh` E2E probes from `S4c-2`'s gate statement until `S6a`.
> 4. **Generated Carrier File Mismatch (`S1a`/`S1b` omit `agent-docs.generated.ts`;
>    `S4c-1`/`S4c-2`/`S6a` misidentify `publish-assets.generated.ts`):**
>    - `S1a` creates `packages/fresh-runtime/deno.json` and `S1b` adds subpaths;
>      `.llm/tools/generate-cli-assets-barrel.ts:341-368,444-466` (`deno task check:assets-barrel`)
>      reads every `packages/*/deno.json` (`publish !== false`) into
>      `EMBEDDED_AGENT_DOCS_PACKAGE_EXPORTS` in
>      `packages/cli/src/kernel/assets/agent-docs.generated.ts`. Neither `S1a` nor `S1b` lists
>      `agent-docs.generated.ts`, so `check:assets-barrel` fails on both slices.
>    - Conversely, `S4c-1` (`RFC:1030`), `S4c-2` (`RFC:1063`), and `S6a` (`RFC:1124-1125`)
>      regenerate **both `publish-assets.generated.ts`** (`packages/cli` + `packages/mcp`) alongside
>      `embedded.generated.ts` for template edits, whereas
>      `.llm/tools/generate-publish-assets.ts:347-402` only writes MCP docs/metadata
>      (`packages/mcp/src/publish-assets.generated.ts`) and CLI version + `config-file.v1.json`
>      (`packages/cli/src/kernel/assets/publish-assets.generated.ts`) — CLI templates live in
>      `packages/cli/src/kernel/assets/embedded.generated.ts`.
>    - **Minimal fix:** Add `packages/cli/src/kernel/assets/agent-docs.generated.ts` to `S1a`
>      (`19 -> 20`) and `S1b` (`26 -> 27`, or `28` with optional `arch-debt.md`), and remove the
>      non-template `publish-assets.generated.ts` pair from `S4c-1`, `S4c-2`, and `S6a` (keeping
>      `embedded.generated.ts`; note dropping those `2` files also keeps `S4c-2` safely `< 30` even
>      after adding the E2E/test fixes in Blockers 2–3).
>
> ### Verified Round-4 Fixes & Remaining Minor Discrepancies
>
> - **Verified Resolved:**
>   - **`R4-B2` (`S3d` root check safety):** `tools/compat/fresh-ui-preact11/` is isolated outside
>     `--root packages --root plugins` (`deno.json:39,170,181`), `check-doctrine.ts`,
>     `publish-workspace.ts`, and `standalone-projects.ts`, while `packages/fresh-ui/deno.lock`
>     stays `--frozen` on Preact `10` until `S4d`.
>   - **`R4-B4` (`S8` `< 30` split & `page-compat`):** All `7` `page-compat/*.ts` files, `33` form
>     types on `form/mod.ts:64-110`, `form/_internal/page-types.ts` propagation
>     (`form/mod.ts:92-94`), and `partials.md:92,130` are exact; every slice `S1a`–`S8b` stays
>     `< 30` (`S1a=19`, `S1b=26` (+1 optional), `S2=16`, `S3a=27`, `S3b=26`, `S3c=26`, `S3d=22`,
>     `S4b=25`, `S4c-1=26`, `S4c-2=26`, `S4c-3=5`, `S4d=15`, `S5=9`, `S6a=26`, `S6b=14`, `S7=8`,
>     `S8a=28`, `S8b<=14`).
>   - **`R4-B3` paths:**
>     [`deno-deploy-cli.ts`](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/cli/src/kernel/adapters/deno-deploy/deno-deploy-cli.ts),
>     [`form-navigation_browser.ts`](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/fresh/tests/form-navigation_browser.ts),
>     [`coordinator_test.ts`](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/fresh/src/runtime/navigation/coordinator_test.ts),
>     and `S4b`/`S4d` file counts match.
> - **Minor Line/Count Discrepancies to Clean Up Together:**
>   - **`S4a` file count
>     ([`RFC:988-996`](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/rfcs/0000-fresh3-unified-web-runtime.md#L988-L996)):**
>     Lists `21` (`fresh-compat.ts` + `server/mod.ts` + `vite.ts` + `route/manifest.ts:20` + `17`
>     `src/**` importers), but
>     [packages/fresh/src/runtime/server/mod.ts](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/fresh/src/runtime/server/mod.ts#L10)
>     is already one of those `17` `src/**` importers (`vite.ts` is not). Actual unique count is
>     **`20`**.
>   - **`S6a` line ref
>     ([`RFC:1131`](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/rfcs/0000-fresh3-unified-web-runtime.md#L1131)):**
>     [compile-targets.ts](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/cli/src/kernel/adapters/deploy/compile/compile-targets.ts#L155)
>     has `${appWorkdir}/_fresh/client` on line **`155`** (not `:154`, which is `include: [`).
>   - **`astra-review-triage.md` off-by-end pointers:**
>     [Lines 38,40](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/.llm/runs/plan-rfc-fresh3-unified-web-runtime--rfc/astra-review-triage.md#L38-L40)
>     cite `plan-eval.md:537-689` / `565-689` (`plan-eval.md` ends at **`686`**), and
>     [lines 45,57,73,87,97](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/.llm/runs/plan-rfc-fresh3-unified-web-runtime--rfc/astra-review-triage.md#L45-L97)
>     cite `plan.md:122-130` / `110-130` (`plan.md` ends at **`129`**).
>
> _(Read-only check confirmed zero edits, zero commits, zero GitHub actions, and zero leftover
> files.)_

## Round 6 — Independent Verification (`CHANGES_REQUESTED`)

- **Plan evaluator session:**
  `[Hydrogen xhigh verify R6: Fresh 3 Unified Web Runtime RFC](t3-thread://v2/678ba676-a517-47db-90e5-67ba81fb94e9/thread:delegated-task:command%3Amcp%3A45e06c65-a613-4088-addd-3a5d5b58f6ac%3Adelegate-task%3Arfc-fresh3-hydrogen-verify-r6)`
- **Requested / observed route:** `providerInstanceId: antigravity`, `model: gemini-4-hydrogen`,
  `options: [{ id: "thought_level", value: "xhigh" }]`
- **Reviewed worktree HEAD:** `65652e201a2e400dff19a96fd372eaf001dc48d7`
- **Reviewed RFC SHA-256:** `9f9f3d1a3bae2a7e3dc9d19aa4715c0fdcce5d038a342479ef4877244c6c9483`
- **Verdict:** `CHANGES_REQUESTED`

### Verbatim Reviewer Output (Round 6)

> ## VERDICT: CHANGES_REQUESTED
>
> All Round-5 blockers (`R5-B1`–`R5-B4`), the `S4a` (`20`) and `compile-targets.ts:155` fixes, the
> Round-5 `plan-eval.md` append, and the baseline read-only checks on `HEAD`
> `65652e201a2e400dff19a96fd372eaf001dc48d7` pass verification. However, **five concrete
> pre-execution blockers** remain across slice file scopes, Preact 11 compatibility, lockfile
> parity, and CI export-corpus freshness that will fail slice gates if implementation starts as
> written.
>
> ### 1. Baseline Integrity & Round-5 Verification (`65652e201`, Read-Only)
>
> | Check                                                                                                                                                              | Result                                                                                                                   |
> | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------ |
> | `git rev-parse HEAD`                                                                                                                                               | `65652e201a2e400dff19a96fd372eaf001dc48d7` (`git merge-base HEAD origin/main` = `65652e201`)                             |
> | `sha256sum` ([`rfcs/0000-fresh3-unified-web-runtime.md`](/home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/rfcs/0000-fresh3-unified-web-runtime.md)) | `9f9f3d1a3bae2a7e3dc9d19aa4715c0fdcce5d038a342479ef4877244c6c9483`                                                       |
> | `deno fmt --check` (`RFC` + 7 run `.md` files)                                                                                                                     | Exit `0` (`Checked 8 files`)                                                                                             |
> | `deno task docs:links`                                                                                                                                             | Exit `0` (`docs=105 broken-links=0 broken-anchors=0 orphans=0`)                                                          |
> | `deno task deps:check:reference-locks`                                                                                                                             | Exit `0` (`reference-lock PASS locks=3`)                                                                                 |
> | `git status --short`                                                                                                                                               | Clean read-only (`?? .llm/runs/plan-rfc-fresh3-unified-web-runtime--rfc/`, `?? rfcs/0000-fresh3-unified-web-runtime.md`) |
>
> **Verified Resolved from Round 5:**
>
> - **`S1a` (`24` files) & `S1b` (`28` + optional `arch-debt.md` = `29`):** Exact brace-expanded
>   counts verified (`24` and `28`/`29`); `06-archetypes.md`, `10-codebase-verdict-and-handoff.md`,
>   `check-doctrine-docs_test.ts` (`38 -> 39`), `agent-docs.generated.ts`, and
>   `export-surface-corpus.generated.ts` added at
>   [`rfcs/0000-fresh3-unified-web-runtime.md:888-891`](/home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/rfcs/0000-fresh3-unified-web-runtime.md:888-891)
>   and
>   [`rfcs/0000-fresh3-unified-web-runtime.md:922-924`](/home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/rfcs/0000-fresh3-unified-web-runtime.md:922-924).
> - **`S4c-1` (`26` files):** Unneeded `publish-assets.generated.ts` pair removed
>   (`embedded.generated.ts` retained);
>   `plugins/streams/src/adapter/resources/{consumer/consumer.stub.ts,resources.test.ts}` (`:113`,
>   `:121`, `:192` -> `@netscript/fresh-runtime`) moved here with `check:emitted-samples` wired at
>   [`rfcs/0000-fresh3-unified-web-runtime.md:1056-1061`](/home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/rfcs/0000-fresh3-unified-web-runtime.md:1056-1061).
> - **`S4c-2` (`27` files):** Unneeded `publish-assets.generated.ts` pair removed
>   (`embedded.generated.ts` retained); `generated-browser-fixture.ts` expanded to `:3,101-108`
>   ([`generated-browser-fixture.ts:3`](/home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/cli/e2e/tests/application/gates/scaffold/generated-browser-fixture.ts:3));
>   `probe-generated-guarded-service.ts:147`, `generators-config_test.ts:112,165-188,427-432`,
>   verbatim `DESIGN_ROUTE_GROUP_PATTERN` `ignore` + `islandSpecifiers`,
>   `generated-quality-probes.ts:148,182`, and `generated-client-cache_test.ts` included
>   ([`rfcs/0000-fresh3-unified-web-runtime.md:1076-1097`](/home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/rfcs/0000-fresh3-unified-web-runtime.md:1076-1097)).
> - **`S4c-3` (`7` files), `S4d` (`19` files), `S6a` (`18` files):** All counts and carrier lists
>   match (`plugins/ai` moved to `S4c-3`, `4` doc/provenance carriers in `S4d`, consolidated
>   `18`-file remainder in `S6a`, `compile-targets.ts:155` fixed).
> - **Round-5 Minor Fixes:** `S4a` unique count = `20`, `plan-eval.md` Round 5 appended verbatim
>   (`688-861`), `compile-targets.ts:155` fixed (`plan.md:142` bounds updated).
> - _Informational note:_ `origin/main` moved ahead 1 commit to `23c8d93f6` (`#2783`, touching
>   `packages/fresh-ui` Registry v2 styling/A2UI helpers); the `87`-file `JSX.*` count stays `87`
>   there (`basic-components.tsx` and `render-helpers.ts` were already in `S3a`).
>
> ### 2. Remaining Blockers
>
> #### Blocker 1 — `packages/fresh/src/application/builders/define-page/navigation/link.tsx:48` fails under Preact `11.2.0` in `S4c-2`
>
> - [`link.tsx:1,48-50`](/home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/fresh/src/application/builders/define-page/navigation/link.tsx:1)
>   declares `export interface FreshLinkAttributes extends JSX.HTMLAttributes<HTMLAnchorElement>`
>   (re-exported via `@netscript/fresh/route` and `@netscript/fresh/builders`).
> - Verified in `preact@11.2.0`'s
>   [`jsx.d.ts`](/home/agent/projects/laravel-framework-benchmarking-2026/extended/spikes/fresh3-vite8-nitro/fresh3-s1/node_modules/preact/src/jsx.d.ts:1):
>   `JSXInternal` no longer defines `JSX.HTMLAttributes` (`HTMLAttributes` must be imported directly
>   from `'preact'`). Every other `JSX.*` reference in `packages/fresh` and `plugins/*` uses
>   `JSX.Element`, which remains valid in `JSXInternal`.
> - `S4c-2` flips root `"catalog"."preact"` and `packages/fresh/deno.json` to `^11.2.0` while
>   claiming `packages/fresh` `check`, `doc-lint`, `publish:dry-run`, and root `deno task check`
>   pass
>   ([`rfcs/0000-fresh3-unified-web-runtime.md:1102-1104`](/home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/rfcs/0000-fresh3-unified-web-runtime.md:1102-1104)),
>   but `link.tsx` is omitted across `S4a`–`S4d`.
> - **Fix:** Update
>   [`link.tsx:1,48`](/home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/fresh/src/application/builders/define-page/navigation/link.tsx:48)
>   (`import type { ComponentChildren, HTMLAttributes, JSX } from 'preact';`) in `S4a` or `S4c-2`
>   (outside `fresh-compat.ts`, since this is a Preact 11 change rather than `@fresh/core`).
>
> #### Blocker 2 — `S5` (`9` files) omits `packages/fresh/src/runtime/server/mod.ts`
>
> - `S5` claims "`@netscript/fresh/server` exports `createNitroServiceHandler` (calling
>   `handle.app.fetch(req)`), `createDefine`, and `defineFreshApp({ unifiedServices })`"
>   ([`rfcs/0000-fresh3-unified-web-runtime.md:1143-1144`](/home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/rfcs/0000-fresh3-unified-web-runtime.md:1143-1144)),
>   while
>   [`packages/fresh/deno.json:8`](/home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/fresh/deno.json:8)
>   maps `./server` to
>   [`packages/fresh/src/runtime/server/mod.ts`](/home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/fresh/src/runtime/server/mod.ts:1)
>   (which does not yet export `createNitroServiceHandler`), and `S4a` only re-exports
>   `createDefine`.
> - Yet `S5`'s `Exact files (9)` list
>   ([`rfcs/0000-fresh3-unified-web-runtime.md:1136-1141`](/home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/rfcs/0000-fresh3-unified-web-runtime.md:1136-1141))
>   omits `packages/fresh/src/runtime/server/mod.ts`.
> - **Fix:** Add `packages/fresh/src/runtime/server/mod.ts` to `S5` (plus
>   `export-surface-corpus.generated.ts` per Blocker 5).
>
> #### Blocker 3 — `S1a` breaks `deps:check` (`check-private-lock-workspace.ts`) & `packages/fresh-ui` `--frozen` tasks by leaving `packages/fresh-ui/deno.lock` unsynced
>
> - `deno task deps:check`
>   ([`deno.json:68`](/home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/deno.json:68))
>   runs on every PR via `ci:quality`
>   ([`deno.json:28`](/home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/deno.json:28))
>   and invokes
>   [`.llm/tools/deps/check-private-lock-workspace.ts`](/home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/.llm/tools/deps/check-private-lock-workspace.ts:67).
> - `packages/fresh-ui/deno.lock` carries a `workspace` lock section with all `39` members, and
>   `check-private-lock-workspace.ts:73-82` fails (`DEPS-PRIVATE-LOCK`) whenever root `deno.lock`'s
>   `workspace` / `workspace.members` diverges from any member-private lockfile.
>   [`packages/fresh-ui/deno.json:61,64`](/home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/fresh-ui/deno.json:61)
>   also runs `--lock=deno.lock --frozen`.
> - `S1a` explicitly adds 5 entries to root `deno.json` `catalog` + `packages/fresh-runtime` (`40`th
>   member) + updates root `deno.lock`, while leaving `packages/fresh-ui/deno.lock` untouched
>   ([`rfcs/0000-fresh3-unified-web-runtime.md:411`](/home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/rfcs/0000-fresh3-unified-web-runtime.md:411),
>   [`rfcs/0000-fresh3-unified-web-runtime.md:878-891`](/home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/rfcs/0000-fresh3-unified-web-runtime.md:878-891)).
>   Note `S1b` also modifies `packages/fresh-runtime/deno.json` without updating lockfiles if any
>   new npm transitive enters.
> - **Fix:** Include `packages/fresh-ui/deno.lock` in `S1a` (refreshed via
>   `deno task --cwd packages/fresh-ui lock:update` while keeping `"preact": "npm:preact@^10.29.8"`
>   in `packages/fresh-ui/deno.json` until `S4c-2`) and in `S1b` if `deno.lock` updates.
>
> #### Blocker 4 — `S4c-2` breaks `generated-client-cache_test.ts`, `plugins/streams` `prepareLockedFixture`, and standalone `ui:add` Preact 11 resolution
>
> 1. **`generated-client-cache_test.ts` restricted to `:190,216`
>    ([`rfcs/0000-fresh3-unified-web-runtime.md:1096-1097`](/home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/rfcs/0000-fresh3-unified-web-runtime.md:1096-1097))
>    fails against Nitro `.output/`:**
>    - [`generated-client-cache_test.ts:15`](/home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/cli/e2e/tests/application/gates/scaffold/generated-client-cache_test.ts:15)
>      reads client boot via key `'fresh:client-entry'`, whereas Nitro's
>      [`.output/public/.vite/manifest.json:68-72`](/home/agent/projects/laravel-framework-benchmarking-2026/extended/spikes/fresh3-vite8-nitro/fresh3-s1/.output/public/.vite/manifest.json:68)
>      keys client boot by its entrypoint path (`"name": "fresh.boot"`).
>    - [`generated-client-cache_test.ts:103,150-152,216`](/home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/cli/e2e/tests/application/gates/scaffold/generated-client-cache_test.ts:103)
>      reads `_fresh/client/.vite/manifest.json` and `_fresh/server/.vite/manifest.json` and asserts
>      `'server-entry.mjs'`. Nitro emits `.output/public/.vite/manifest.json` and **no
>      `.output/server/.vite/manifest.json`** — server metadata lives in
>      [`.output/nitro.json:12`](/home/agent/projects/laravel-framework-benchmarking-2026/extended/spikes/fresh3-vite8-nitro/fresh3-s1/.output/nitro.json:12)
>      (`"serverEntry": "server/index.mjs"`).
>    - [`generated-client-cache_test.ts:190-192,202`](/home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/cli/e2e/tests/application/gates/scaffold/generated-client-cache_test.ts:190)
>      spawns `deno serve --host ... --port ... -A`, whereas
>      [`.output/server/index.mjs:499-556`](/home/agent/projects/laravel-framework-benchmarking-2026/extended/spikes/fresh3-vite8-nitro/fresh3-s1/.output/server/index.mjs:499)
>      exports `{}` and reads `PORT`/`HOST` env vars via `srvx` `serve(...)`.
>    - **Fix:** Expand `generated-client-cache_test.ts` scope in `S4c-2` beyond `:190,216` to cover
>      `:15,103,147-164,190-217`.
> 2. **`plugins/streams/src/adapter/resources/resources.test.ts:193-194` breaks in `S4c-2`:**
>    - [`resources.test.ts:193-194,208`](/home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/plugins/streams/src/adapter/resources/resources.test.ts:193)
>      pins `preact: 'npm:preact@^10.29.8'` and `'preact/hooks': 'npm:preact@^10.29.8/hooks'` while
>      calling
>      [`prepareLockedFixture`](/home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/.llm/tools/testing/locked-fixture.ts:24).
>      Once `S4c-2` updates both `deno.lock` and `packages/fresh-ui/deno.lock` to `^11.2.0`
>      (`10.29.8` removed), `locked-fixture.ts:81-95` throws
>      `Fixture dependency requirement is absent from the committed lockfile: npm:preact@^10.29.8`.
>    - **Fix:** Update `plugins/streams/src/adapter/resources/resources.test.ts:193-194` to
>      `^11.2.0` in `S4c-2`.
> 3. **Standalone `ui:add` Preact 10 pins omitted across `S3d`/`S4c-2`/`S4c-3`:**
>    - [`registry-deno-json.ts:6-8`](/home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/cli/src/kernel/application/ui/registry-deno-json.ts:6)
>      hardcodes `preact: 'npm:preact@^10.27.2'`, and
>      [`packages/fresh-ui/registry.json:3847`](/home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/fresh-ui/registry.json:3847)
>      (`3926, 5554, 5586, 5617, 5649`) pins `"npm:preact@^10.29.8"`. Running standalone
>      `netscript ui:add` on a project without pre-populated `preact` injects Preact 10 instead of
>      `11.2.0`.
>    - **Fix:** Update `registry-deno-json.ts:7` (+ `registry-deno-json_test.ts`) in
>      `S4c-2`/`S4c-3`, and `packages/fresh-ui/registry.json` (`3847, 3926, 5554, 5586, 5617, 5649`)
>      in `S4c-2`.
>
> #### Blocker 5 — Missing `export-surface-corpus.generated.ts` updates & wrong task name break CI gate `check:mcp-export-corpus`
>
> - Root
>   [`deno.json:127`](/home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/deno.json:127)
>   and
>   [`.github/workflows/ci.yml:513-518`](/home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/.github/workflows/ci.yml:513)
>   /
>   [`.github/workflows/generated-carriers.yml:34`](/home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/.github/workflows/generated-carriers.yml:34)
>   gate every PR with **`deno task check:mcp-export-corpus`** (note:
>   `deno task check:export-surface-corpus` cited at
>   [`rfcs/0000-fresh3-unified-web-runtime.md:906,929`](/home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/rfcs/0000-fresh3-unified-web-runtime.md:906)
>   and
>   [`astra-review-triage.md:47`](/home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/.llm/runs/plan-rfc-fresh3-unified-web-runtime--rfc/astra-review-triage.md:47)
>   does not exist in `deno.json`).
> - Four slices alter public exports/signatures/JSDoc captured by `deno doc --json` while omitting
>   [`export-surface-corpus.generated.ts`](/home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/mcp/src/infrastructure/export-surfaces/export-surface-corpus.generated.ts:1):
>   1. **`S3a`** (`RFC:977-982`): Migrates `packages/fresh-ui/src/runtime/**` (`JSX.HTMLAttributes`
>      -> `HTMLAttributes`). The committed corpus currently records
>      `JSX.HTMLAttributes<HTMLDivElement>` in `@netscript/fresh-ui/interactive`
>      (`UseComboboxReturn`), so `S3a` changes the corpus hash.
>   2. **`S4a`** (`RFC:1006-1015`): Adds `createDefine` export on `@netscript/fresh/server`
>      (`packages/fresh/src/runtime/server/mod.ts`).
>   3. **`S5`** (`RFC:1136-1155`): Adds `createNitroServiceHandler` and `unifiedServices` on
>      `@netscript/fresh/server` and `unifiedRuntime` on `@netscript/fresh/vite`.
>   4. **`S8a`** (`RFC:1242-1266`): Changes `@netscript/fresh/builders` (`definePage` signature
>      asserted in
>      [`embedded-export-surface-corpus_test.ts:34`](/home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/mcp/tests/embedded-export-surface-corpus_test.ts:34)),
>      `./route`, and `./form` JSDoc (`@deprecated`), yet defers corpus regeneration to `S8b`
>      ([`rfcs/0000-fresh3-unified-web-runtime.md:1273`](/home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/rfcs/0000-fresh3-unified-web-runtime.md:1273)),
>      failing `ci.yml:517` on `S8a`.
> - **Fix:** Replace `check:export-surface-corpus` with **`check:mcp-export-corpus`**, include
>   `export-surface-corpus.generated.ts` in `S3a` (`27 -> 28`), `S4a` (`20 -> 21`), `S5` (`9 -> 11`
>   w/ `server/mod.ts`), and `S8a` (`28 -> 29`, still `< 30`), and gate each on
>   `deno task check:mcp-export-corpus`.
>
> ### 3. Minor Cleanups (`astra-review-triage.md`)
>
> - [`astra-review-triage.md:44`](/home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/.llm/runs/plan-rfc-fresh3-unified-web-runtime--rfc/astra-review-triage.md:44):
>   `R5-B1` (`S4c-2`) cites `RFC:474-476` (which is `S4c-3` `plugins/ai`);
>   `generated-browser-fixture.ts:3,101-108` is at **`RFC:467-469`** and **`RFC:1090-1093`**.
> - [`astra-review-triage.md:48`](/home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/.llm/runs/plan-rfc-fresh3-unified-web-runtime--rfc/astra-review-triage.md:48):
>   `R5 Minor` cites blank lines `RFC:702,1171`; `compile-targets.ts:155` is at **`RFC:711,1168`**.
>
> _(Read-only verification confirmed zero file modifications, zero commits, and zero GitHub API/CLI
> actions.)_

## Round-7 Hydrogen `xhigh` Independent Verification (`VERDICT: CHANGES_REQUESTED`)

- **Evaluator Session:**
  [Hydrogen xhigh verify R7: Fresh 3 Unified Web Runtime RFC](t3-thread://v2/678ba676-a517-47db-90e5-67ba81fb94e9/thread:delegated-task:command%3Amcp%3A45e06c65-a613-4088-addd-3a5d5b58f6ac%3Adelegate-task%3Arfc-fresh3-hydrogen-verify-r7)
  (`antigravity` / `gemini-4-hydrogen`, `thought_level: xhigh`, read-only on `65652e201`, RFC
  SHA-256 `770cc2b08f686ffd533a36eccb5782e5f85a24f2bd765b1c6e957a49dc771ef4`)
- **Outcome:** `VERDICT: CHANGES_REQUESTED` (`4` blocking findings `R7-B1`–`R7-B4` + `2` minor
  inconsistencies)

### Verbatim Round-7 Hydrogen Evaluator Output

> **VERDICT: CHANGES_REQUESTED**
>
> Reviewed commit `65652e201a2e400dff19a96fd372eaf001dc48d7` in
> `/home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime`, strictly read-only. All Round-6
> (`CHANGES_REQUESTED`) baseline, hygiene, count-sync, and carrier placements are present, but
> empirical Deno checks and live tool inspections identified **4 blocking gaps** plus **2 minor
> inconsistencies** that would fail `S1a`, `S1b`, `S4c-2`, and `S4d` gates during implementation.
>
> ### Baseline Integrity (Verified PASS)
>
> - **Git state:** `git rev-parse HEAD` = `65652e201a2e400dff19a96fd372eaf001dc48d7`;
>   `git status --short` shows only untracked
>   [rfcs/0000-fresh3-unified-web-runtime.md](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/rfcs/0000-fresh3-unified-web-runtime.md)
>   and `.llm/runs/plan-rfc-fresh3-unified-web-runtime--rfc/`.
> - **RFC digest:** `sha256sum` = `770cc2b08f686ffd533a36eccb5782e5f85a24f2bd765b1c6e957a49dc771ef4`
>   (`1438` lines).
> - **Formatting, links, reference locks:** `deno fmt --check` (`Checked 8 files`),
>   `deno task docs:links` (`docs=105 broken-links=0 broken-anchors=0 orphans=0`), and
>   `deno task deps:check:reference-locks` (`reference-lock PASS locks=3`) all exit `0`.
> - **Round-6 archive & run artifacts:** Round-6 verdict (`CHANGES_REQUESTED`, SHA-256
>   `9f9f3d1a3bae2a7e3dc9d19aa4715c0fdcce5d038a342479ef4877244c6c9483`) is appended verbatim in
>   [plan-eval.md:863-1073](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/.llm/runs/plan-rfc-fresh3-unified-web-runtime--rfc/plan-eval.md#L863-L1073);
>   all 7 run files
>   ([plan.md](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/.llm/runs/plan-rfc-fresh3-unified-web-runtime--rfc/plan.md),
>   [research.md](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/.llm/runs/plan-rfc-fresh3-unified-web-runtime--rfc/research.md),
>   [context-pack.md](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/.llm/runs/plan-rfc-fresh3-unified-web-runtime--rfc/context-pack.md),
>   [astra-review-triage.md](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/.llm/runs/plan-rfc-fresh3-unified-web-runtime--rfc/astra-review-triage.md),
>   [worklog.md](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/.llm/runs/plan-rfc-fresh3-unified-web-runtime--rfc/worklog.md),
>   [drift.md](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/.llm/runs/plan-rfc-fresh3-unified-web-runtime--rfc/drift.md),
>   [plan-eval.md](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/.llm/runs/plan-rfc-fresh3-unified-web-runtime--rfc/plan-eval.md))
>   are formatted and clean.
>
> ### Blocking Findings
>
> #### 1. **R7-B1 (`R6-B1` incomplete): `HTMLAttributes<HTMLAnchorElement>` in `link.tsx:1,48` fails `deno check` under Preact `11.2.0` (`S4a` -> `S4c-2`)**
>
> - [rfcs/0000-fresh3-unified-web-runtime.md:1043-1048](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/rfcs/0000-fresh3-unified-web-runtime.md#L1043-L1048)
>   (`S4a`) prescribes rewiring
>   [link.tsx:1,48](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/fresh/src/application/builders/define-page/navigation/link.tsx#L1-L50)
>   to `import type { ComponentChildren, HTMLAttributes, JSX } from 'preact'` and
>   `export interface FreshLinkAttributes extends HTMLAttributes<HTMLAnchorElement>`, claiming this
>   preserves Preact `10.29.8` and `11.2.0` compatibility.
> - **Empirical check failure:** `deno check` on `preact@^10.29.8` passes, but on `preact@^11.2.0`
>   fails with **`TS2322`** at `<a {...resolvedAnchorProps} href={resolvedAnchorProps.href} ...>`
>   ([link.tsx:331-335](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/fresh/src/application/builders/define-page/navigation/link.tsx#L331-L335)):
>   `Types of property 'role' are incompatible. Type 'Signalish<AriaRole | undefined>' is not assignable to type 'Signalish<"button" | "checkbox" | "link" | ... | undefined>'. Type '"none"' is not assignable...`
> - **Root cause:** In `preact@11.2.0` (`src/jsx.d.ts:145`, `src/dom.d.ts:1490,1612-1640`),
>   intrinsic `<a>` uses `AnchorHTMLAttributes<HTMLAnchorElement>`
>   (`Omit<PartialAnchorHTMLAttributes<HTMLAnchorElement>, 'role'> & AnchorAriaRoles`), which
>   narrows `role` when `href` is supplied, whereas `HTMLAttributes<HTMLAnchorElement>` permits all
>   `AriaRole` values. Because `S4a` still runs on Preact `10.29.8`, this break surfaces at `S4c-2`
>   (`packages/fresh` `check`).
> - _(Related `S3d` risk: the same `role`-narrowing `TS2322` error occurs when
>   `HTMLAttributes<HTMLButtonElement>` is spread onto `<button {...props}>`, as in
>   [citation-chip.tsx:13,32](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/fresh-ui/registry/components/ui/citation-chip.tsx#L13-L32),
>   yet `S3d`'s `tools/compat/fresh-ui-preact11/` only checks `fixture/app.tsx` + a single copied
>   component rather than type-checking all migrated `packages/fresh-ui` components under Preact
>   `11.2.0` before `S4c-2`.)_
> - **Fix:** Align `FreshLinkAttributes` (`role` / `AnchorHTMLAttributes` or omitting/narrowing
>   `role` cleanly across Preact `10.29.8` and `11.2.0`) and certify `link.tsx` (and all migrated
>   `packages/fresh-ui` components) under Preact `11.2.0` prior to `S4c-2`.
>
> #### 2. **R7-B2 (`S1a`–`S8b`): `resolveWorkspaceSurface()` throws on `packages/fresh-runtime/deno.json` version divergences (`vite`, `preact`, and permanent `rou3`)**
>
> - [rfcs/0000-fresh3-unified-web-runtime.md:406-408](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/rfcs/0000-fresh3-unified-web-runtime.md#L406-L408)
>   gives `packages/fresh-runtime/deno.json` temporary `npm:` pins for `vite@8.4.1` and
>   `preact@^11.2.0` plus `rou3@^1.0.0`, while
>   [packages/fresh/deno.json:44,64](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/fresh/deno.json#L44-L64),
>   [packages/fresh-ui/deno.json:32](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/fresh-ui/deno.json#L32),
>   and
>   [packages/service/deno.json:29](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/service/deno.json#L29)
>   retain `preact@^10.29.8`, `vite@7.3.8`, and `rou3@^0.7.12`.
> - **Empirical verification with `.llm/tools/docs/snippet-workspace.ts`:** Calling
>   [`resolveWorkspaceSurface()`](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/.llm/tools/docs/snippet-workspace.ts#L112-L216)
>   merges every workspace member's `imports` via `addImport()` and throws on any specifier
>   conflict:
>   1. In **`S1a`–`S4c-1`**, it throws
>      `conflicting import vite: npm:vite@7.3.8 (packages/fresh/deno.json) vs npm:vite@8.4.1 (packages/fresh-runtime/deno.json)`
>      (and on `preact`).
>   2. Even **after `S4c-2`/`S4c-3`** align `vite` and `preact`, it still throws
>      `conflicting import rou3: npm:rou3@^1.0.0 (packages/fresh-runtime/deno.json) vs npm:rou3@^0.7.12 (packages/service/deno.json)`
>      unless `fresh-runtime` omits the conflicting bare `rou3` alias or `snippet-workspace.ts`
>      allows non-colliding per-member aliases.
> - **Affected gates:** Breaks `S1a`'s explicit gates
>   [`docs:jsdoc-examples:test`](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/.llm/tools/docs/jsdoc-example-compiler_test.ts#L83)
>   &
>   [`docs:snippets:test`](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/.llm/tools/docs/snippet-compiler_test.ts#L21),
>   [`docs:snippets`](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/.llm/tools/docs/snippet-compiler.ts#L10)
>   in `S4d`,
>   [`docs:jsdoc-examples`](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/.llm/tools/docs/jsdoc-example-compiler.ts#L14)
>   ([ci.yml:489](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/.github/workflows/ci.yml#L489)),
>   and
>   [`docs:readme-fences`](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/.llm/tools/docs/check-readme-fences.ts#L10)
>   ([ci.yml:502](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/.github/workflows/ci.yml#L502)).
> - **Fix:** Update `snippet-workspace.ts` / `fresh-runtime/deno.json` import strategy (e.g., avoid
>   conflicting bare keys / handle per-member versions safely in `resolveWorkspaceSurface()`,
>   keeping `S1a` and `S4c-3` `< 30` files).
>
> #### 3. **R7-B3 (`S1b`): Invalid wildcard `"./internal/*"` in `packages/fresh-runtime/deno.json` `exports`**
>
> - [rfcs/0000-fresh3-unified-web-runtime.md:364,943-949](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/rfcs/0000-fresh3-unified-web-runtime.md#L943-L949)
>   declares `"./internal/*"` in `packages/fresh-runtime/deno.json` `exports`, while `S1b`'s file
>   list enumerates zero `src/entrypoints/internal/*.ts` files.
> - **Empirical check & repo gate failure:**
>   1. `deno publish --dry-run` fails immediately on wildcard export keys:
>      `Failed to parse exports ... The './internal/*' export must only contain alphanumeric characters, underscores (_), dashes (-), dots (.), and slashes (/)`.
>   2. [generate-export-surface-corpus.ts:267,303-307,335-341](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/.llm/tools/docs/generate-export-surface-corpus.ts#L303-L341)
>      (`check:mcp-export-corpus`),
>      [audit-jsr-package.ts:121-133](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/.llm/tools/fitness/audit-jsr-package.ts#L121-L133)
>      (`Deno.stat` per export), and
>      [check-exports-drift.ts:1137-1151](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/.llm/tools/docs/check-exports-drift.ts#L1137-L1151)
>      all require concrete file targets (non-wildcard).
> - **Fix:** Replace `"./internal/*"` with explicit concrete subpath export keys and include their
>   concrete entrypoint module(s) in `S1b` (still `<= 29` files).
>
> #### 4. **R7-B4 (`S4c-2`): Omitted `.llm/tools/fitness/check-scaffold-provider-boundary.ts:4` (`npm:vite@7.3.8`)**
>
> - [check-scaffold-provider-boundary.ts:4](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/.llm/tools/fitness/check-scaffold-provider-boundary.ts#L4)
>   imports `npm:vite@7.3.8` directly and is run in
>   [deno.json:132](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/deno.json#L132)
>   /
>   [ci.yml:548-555](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/.github/workflows/ci.yml#L548-L555)
>   using root `deno.lock`.
> - **Empirical verification:** Running a script with `npm:vite@7.3.8` after updating `deno.lock` to
>   `vite@8.4.1` either **rewrites root `deno.lock`** to re-add `vite@7.3.8` + transitives (if
>   unlocked) or **fails** (`The lockfile is out of date`) under `--frozen`. Neither `S4c-2` nor
>   `S4c-3` includes
>   [check-scaffold-provider-boundary.ts](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/.llm/tools/fitness/check-scaffold-provider-boundary.ts#L4)
>   (`S4c-2` is already at `28` files -> add to `S4c-2` at `29` or rebalance cleanly and verify Vite
>   8 build compatibility).
>
> ### Verification of Other Round-6 Checks & Minor Findings
>
> - **Verified Round-6 fixes:** `S5` (`11` files, including
>   [packages/fresh/src/runtime/server/mod.ts](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/fresh/src/runtime/server/mod.ts) +
>   corpus), `S4c-1` (`27`), `S4c-2` (`28` enumerated), `S4c-3` (`19`), `S4d` (`22`), `S8a` (`29`),
>   `S8b` (`<= 14`), `check:mcp-export-corpus`
>   ([deno.json:127](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/deno.json#L127))
>   across all non-historical docs, corpus updates in `S3a`/`S4a`/`S4c-2`/`S5`/`S8a`, all
>   `astra-review-triage.md` line pointers in-bounds, `S4a` `23` unique files, `packages/fresh-ui`
>   `87` `JSX.*` scan (`23` `src/` + `1` `SidebarToggle.tsx` + `63` `registry/components/ui/`), and
>   every slice's expanded file count strictly `< 30`. Note also that leaving Preact `10.29.8` in
>   [utility-prose.ts:50](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/fresh-ui/tests/contracts/utility-prose.ts#L50),
>   [gaps-install.test.ts:43](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/fresh-ui/tests/registry/gaps-install.test.ts#L43),
>   and
>   [secret-kv-chips-lock.test.ts:18](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/fresh-ui/tests/registry/secret-kv-chips-lock.test.ts#L18)
>   until `S4c-3` relies on structural cross-version assignment while `S4c-2` runs
>   `deno task --cwd packages/fresh-ui test`.
> - **Minor 1 (`S3a` count in §4.1 vs §7):**
>   [rfcs/0000-fresh3-unified-web-runtime.md:766](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/rfcs/0000-fresh3-unified-web-runtime.md#L766)
>   still says `[web-runtime S3a] (27 files)` without `export-surface-corpus.generated.ts`, whereas
>   [line 1008](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/rfcs/0000-fresh3-unified-web-runtime.md#L1008)
>   and
>   [plan.md:107](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/.llm/runs/plan-rfc-fresh3-unified-web-runtime--rfc/plan.md#L107)
>   count **`28`** files.
> - **Minor 2 (`S1a` `snippet-compiler_test.ts` catalog count):**
>   [rfcs/0000-fresh3-unified-web-runtime.md:916-917](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/rfcs/0000-fresh3-unified-web-runtime.md#L916-L917)
>   mentions `memberCount: 39 -> 40`, omitting that
>   [snippet-compiler_test.ts:23,40](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/.llm/tools/docs/snippet-compiler_test.ts#L23-L40)
>   also asserts `Object.keys(surface.catalog).length === 42` / `result.catalogCount === 42` (which
>   changes `42 -> 47` alongside the 5 new catalog entries).
>
> ### Next Fixes Required for PASS
>
> 1. Fix **`link.tsx:1,48`** in `S4a` so it type-checks under both `preact@^10.29.8` and
>    `preact@^11.2.0` without `TS2322` on `role`, and verify `packages/fresh-ui`
>    (`ButtonHTMLAttributes` / `<button {...props}>` spreads like `citation-chip.tsx:13,32`) under
>    `preact@11.2.0` inside `S3d` before `S4c-2`.
> 2. Resolve **`resolveWorkspaceSurface()`** (`snippet-workspace.ts`) specifier conflicts across
>    `S1a`–`S4c-3` (`vite`, `preact`) and permanently between `@netscript/fresh-runtime`
>    (`rou3@^1.0.0`) and `@netscript/service` (`rou3@^0.7.12`).
> 3. Replace `"./internal/*"` in `S1b` (`RFC:364,943-944`) with explicit non-wildcard subpath
>    exports + enumerated entrypoint files.
> 4. Include
>    [check-scaffold-provider-boundary.ts:4](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/.llm/tools/fitness/check-scaffold-provider-boundary.ts#L4)
>    (`npm:vite@7.3.8` -> `8.4.1`) in `S4c-2` (or rebalance cleanly within `< 30` files) and sync
>    `RFC:766` (`27 -> 28`) and `RFC:916-917` (`catalogCount: 42 -> 47`).

## Round-8 Hydrogen `xhigh` Independent Verification (`VERDICT: CHANGES_REQUESTED`)

- **Evaluator Session:**
  [Hydrogen xhigh verify R8: Fresh 3 Unified Web Runtime RFC](t3-thread://v2/678ba676-a517-47db-90e5-67ba81fb94e9/thread:delegated-task:command%3Amcp%3A45e06c65-a613-4088-addd-3a5d5b58f6ac%3Adelegate-task%3Arfc-fresh3-hydrogen-verify-r8)
  (`antigravity` / `gemini-4-hydrogen`, `thought_level: xhigh`, read-only on `65652e201`, RFC
  SHA-256 `77f25acf6fa0eefa02e8f2607aba8986bff4f07c94fb2a8ef24912f43dd1a9e5`)
- **Outcome:** `VERDICT: CHANGES_REQUESTED` (`3` blocking Preact 11 compile gaps + `2` minor notes)

### Verbatim Round-8 Hydrogen Evaluator Output

> **VERDICT: CHANGES_REQUESTED**
>
> Strict read-only Round-8 PLAN-EVAL verification of
> [rfcs/0000-fresh3-unified-web-runtime.md](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/rfcs/0000-fresh3-unified-web-runtime.md)
> (SHA-256 `77f25acf6fa0eefa02e8f2607aba8986bff4f07c94fb2a8ef24912f43dd1a9e5`) against baseline
> `65652e201a2e400dff19a96fd372eaf001dc48d7` confirms that all Round-7 baseline,
> `workspace`/`license`, `scopes`/`catalogCount`, non-wildcard `./internal/*`,
> `check-scaffold-provider-boundary.ts:4`, and slice `< 30` count fixes landed cleanly, **but
> empirical full-package `deno check` sweeps under `npm:preact@^11.2.0` (`strict: true`,
> `isolatedDeclarations: true`) uncovered 3 blocking hidden-breakage gaps** across `S3`
> (`packages/fresh-ui`), `S4c-2` (`packages/fresh`), and `S4c-2`/`S4c-3` (`packages/cli`).
>
> ---
>
> ### 1. Verified PASS Items (Round-7 Blockers, Minors, Proactive Fixes & Baseline)
>
> - **Baseline Integrity & R7 Archive:**
>   - `git rev-parse HEAD` = `65652e201a2e400dff19a96fd372eaf001dc48d7`; `git status --short` shows
>     only untracked
>     [rfcs/0000-fresh3-unified-web-runtime.md](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/rfcs/0000-fresh3-unified-web-runtime.md)
>     (`sha256sum` = `77f25acf6fa0eefa02e8f2607aba8986bff4f07c94fb2a8ef24912f43dd1a9e5`, `1508`
>     lines) and `.llm/runs/plan-rfc-fresh3-unified-web-runtime--rfc/`.
>   - `deno fmt --check` (`Checked 8 files`), `deno task docs:links`
>     (`docs=105 broken-links=0 broken-anchors=0 orphans=0`), and
>     `deno task deps:check:reference-locks` (`reference-lock PASS locks=3`) all exited `0`.
>   - Round-7 Hydrogen verdict (`770cc2b08f686ffd533a36eccb5782e5f85a24f2bd765b1c6e957a49dc771ef4`,
>     `CHANGES_REQUESTED`) is archived verbatim at
>     [plan-eval.md:1076-1262](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/.llm/runs/plan-rfc-fresh3-unified-web-runtime--rfc/plan-eval.md#L1076-L1262).
> - **Proactive Root `deno.json` `workspace` & `license` Fix (`S1a` `25` files):**
>   - Root
>     [deno.json:3-8](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/deno.json#L3-L8)
>     already declares `"packages/*"`;
>     [rfcs/0000-fresh3-unified-web-runtime.md:403-410,925-933](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/rfcs/0000-fresh3-unified-web-runtime.md#L403-L410)
>     adds ONLY the 5 `"catalog"` entries (preventing duplicate `workspaceMembers` counting in
>     `.llm/tools/deps/workspace.ts` /
>     [check-root-coverage_test.ts:146-148](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/.llm/tools/quality/check-root-coverage_test.ts#L146-L148))
>     and sets `"license": "Apache-2.0"` in `packages/fresh-runtime/deno.json`
>     ([publish-readiness.ts:338-340](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/.llm/tools/release/publish-readiness.ts#L338-L340)).
> - **R7-B2 + Minor 2 (`S1a`/`S1b`/`S1c`, W3C `scopes`, `catalogCount: 42 -> 47`):**
>   - Verified `S1` split (`S1a`: `25`, `S1b`: `15`, `S1c`: `22` base / `<= 25` conditional), `42`
>     existing root catalog entries
>     ([deno.json:263-306](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/deno.json#L263-L306))
>     matching
>     [snippet-compiler_test.ts:23,40](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/.llm/tools/docs/snippet-compiler_test.ts#L23-L40)
>     (`42 -> 47`),
>     [packages/service/deno.json:29](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/service/deno.json#L29)
>     (`npm:rou3@^0.7.12`), and temporary `SCOPED_MEMBER_IMPORTS` cleanup in `S4c-3` (`20` files at
>     [rfcs/0000-fresh3-unified-web-runtime.md:1240-1242](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/rfcs/0000-fresh3-unified-web-runtime.md#L1240-L1242)).
>   - Empirically verified in `tempfile.TemporaryDirectory` that Deno W3C `scopes` resolves
>     `rou3@^0.7.12` (`@test/service`) and `rou3@^1.0.0` + `vite@8.4.1` + `preact@^11.2.0`
>     (`@test/fresh-runtime`) side-by-side under `--no-lock`, copied repo `deno.lock`, and fresh
>     lock (`exit=0`).
> - **R7-B3 (Eliminated `./internal/*` Wildcard):**
>   - `./internal/*` is removed everywhere outside historical `plan-eval.md` /
>     `astra-review-triage.md:57` notes and replaced in `S1c`
>     ([rfcs/0000-fresh3-unified-web-runtime.md:364,994-1001](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-unified-web-runtime/rfcs/0000-fresh3-unified-web-runtime.md#L994-L1001))
>     with concrete `"./internal/client": "./src/entrypoints/internal-client.ts"` and
>     `"./internal/server": "./src/entrypoints/internal-server.ts"` (`10 <= 12` children in
>     `src/entrypoints/`), satisfying
>     [generate-export-surface-corpus.ts:335-357](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/.llm/tools/docs/generate-export-surface-corpus.ts#L335-L357),
>     [audit-jsr-package.ts:121-133](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/.llm/tools/fitness/audit-jsr-package.ts#L121-L133),
>     and
>     [check-exports-drift.ts:1137-1151](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/.llm/tools/docs/check-exports-drift.ts#L1137-L1151).
> - **R7-B4 + Minor 1 + `< 30` Slice Budgets:**
>   - `S4c-2` (`29` files) includes
>     [.llm/tools/fitness/check-scaffold-provider-boundary.ts:4](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/.llm/tools/fitness/check-scaffold-provider-boundary.ts#L4) +
>     `deno task check:scaffold-provider-boundary`, `§4.1` `S3a`
>     ([rfcs/0000-fresh3-unified-web-runtime.md:789](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/rfcs/0000-fresh3-unified-web-runtime.md#L789))
>     says `28` files, and every slice `S1a`–`S8b` stays strictly `< 30` files (`<= 29`).
>
> ---
>
> ### 2. Blocking Gaps Found (Empirical Preact `11.2.0` Checks)
>
> #### Blocker 1 (`S3` / `S3a`–`S3d` & `S4c-2`): Omission of `3` non-`JSX.*` Preact 11-breaking files + `42` total compile errors across `packages/fresh-ui/{src,registry}`
>
> 1. **`3` non-`JSX.*` files in `packages/fresh-ui` are completely omitted from `S3`'s `87`-file
>    census and `S3a`–`S3d` shards**
>    ([rfcs/0000-fresh3-unified-web-runtime.md:764-805,1059-1095](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/rfcs/0000-fresh3-unified-web-runtime.md#L764-L805)),
>    yet fail `deno check` under `preact@^11.2.0` (`test:preact11` checks all
>    `packages/fresh-ui/{src,registry}/**/*.{ts,tsx}` at `:821-823,1088-1090`):
>    - [packages/fresh-ui/registry/islands/Toast.tsx:39-41,110](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/fresh-ui/registry/islands/Toast.tsx#L39-L110)
>      (`registry/islands/` lists only `SidebarToggle.tsx` at `RFC:771`): 3× **`TS2554`**
>      (`useRef<ReturnType<typeof setTimeout>>()` — 0 arguments disallowed by
>      `preact@11.2.0/hooks/src/index.d.ts:62`) + **`TS2322`** at `:110` (`undefined` not assignable
>      to `number`).
>    - [packages/fresh-ui/registry/components/ui/hover-card.tsx:48,53](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/fresh-ui/registry/components/ui/hover-card.tsx#L48-L53)
>      (zero `JSX.` references -> omitted from `S3c`'s 24 `JSX.*` components): **`TS2554`** at `:48`
>      (`useRef<ReturnType<typeof setTimeout>>()`) + **`TS2322`** at `:53`.
>    - [packages/fresh-ui/registry/components/ui/desktop-update-prompt.tsx:46,89](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/fresh-ui/registry/components/ui/desktop-update-prompt.tsx#L46-L89)
>      (zero `JSX.` references -> omitted from `S3b`'s 24 `JSX.*` components): 2× **`TS2322`**
>      (`<aside ... role='status'>` rejected by `AsideHTMLAttributes` at
>      `preact@11.2.0/src/dom.d.ts:1707`).
> 2. **After mechanically rewriting `JSX.*` -> `'preact'` across all `259` `.ts`/`.tsx` files in
>    `packages/fresh-ui/{src,registry}`, empirical `deno check` under `npm:preact@^11.2.0` fails
>    with `42` errors (`exit=1`), extending well beyond the 6 element types noted at
>    `RFC:777-783`:**
>    - **`TS2312` (`extends` on discriminated union `AnchorHTMLAttributes`):**
>      [packages/fresh-ui/src/presentation/data-grid.tsx:26](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/fresh-ui/src/presentation/data-grid.tsx#L26)
>      (+ `:389` `TS2353`) and
>      [packages/fresh-ui/registry/components/ui/button.tsx:26](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/fresh-ui/registry/components/ui/button.tsx#L26)
>      directly `extends AnchorHTMLAttributes<HTMLAnchorElement>`.
>    - **`TS2322` (`<input>`, `<select>`, `<nav>`, `<h2>`, `<dialog>`, `<a>`, `<details>`,
>      `<fieldset>`, `<form>`, `<label>`, `<button>` spreads & `role` / `href` narrowing):**
>      [checkbox.tsx:34](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/fresh-ui/registry/components/ui/checkbox.tsx#L34),
>      [input.tsx:25](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/fresh-ui/registry/components/ui/input.tsx#L25),
>      [input-otp.tsx:72](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/fresh-ui/registry/components/ui/input-otp.tsx#L72),
>      [key-value-editor.tsx:180](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/fresh-ui/registry/components/ui/key-value-editor.tsx#L180),
>      [secret-field.tsx:277](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/fresh-ui/registry/components/ui/secret-field.tsx#L277),
>      [use-combobox.ts:117](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/fresh-ui/src/runtime/combobox/use-combobox.ts#L117),
>      [select.tsx:54](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/fresh-ui/registry/components/ui/select.tsx#L54),
>      [breadcrumb.tsx:29](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/fresh-ui/registry/components/ui/breadcrumb.tsx#L29),
>      [navigation-menu.tsx:51](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/fresh-ui/registry/components/ui/navigation-menu.tsx#L51),
>      [pagination.tsx:92-96](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/fresh-ui/registry/components/ui/pagination.tsx#L92-L96)
>      (`href?: string` conditional on `<a>`),
>      [dialog.types.ts:15,59,63](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/fresh-ui/src/runtime/dialog/dialog.types.ts#L15-L63)
>      ([Dialog.tsx:38,43](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/fresh-ui/src/runtime/dialog/Dialog.tsx#L38-L43),
>      [Drawer.tsx:38,43](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/fresh-ui/src/runtime/drawer/Drawer.tsx#L38-L43)),
>      [popover.types.ts:14,71](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/fresh-ui/src/runtime/popover/popover.types.ts#L14-L71)
>      ([Popover.tsx:57](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/fresh-ui/src/runtime/popover/Popover.tsx#L57)),
>      [sheet.types.ts:13,19,64,68](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/fresh-ui/src/runtime/sheet/sheet.types.ts#L13-L68)
>      ([Sheet.tsx:38,43](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/fresh-ui/src/runtime/sheet/Sheet.tsx#L38-L43)),
>      [Accordion.tsx:46](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/fresh-ui/src/runtime/accordion/Accordion.tsx#L46),
>      [sidebar-shell.tsx:83](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/fresh-ui/registry/components/ui/sidebar-shell.tsx#L83),
>      plus `citation-chip.tsx`, `dropzone.tsx`, `input-group.tsx`, `prompt-input.tsx`,
>      `radio-group.tsx`, `search.tsx`, `tool-call-card.tsx`, and `SidebarToggle.tsx`. Note
>      `preact@10.29.8` lacks `HeadingHTMLAttributes`, `NavHTMLAttributes`, and
>      `AsideHTMLAttributes`, so dual `10.29.8`/`11.2.0` compatibility requires
>      `Omit<HTMLAttributes<...>, 'role'>`, `Omit<SelectHTMLAttributes<...>, 'role'>`,
>      `Omit<InputHTMLAttributes<...>, 'type' | 'role'>`,
>      `Omit<AnchorHTMLAttributes<...>, 'href' | 'role'>`, and branched `<a>` rendering in
>      `pagination.tsx` (verified `exit=0` under both `^10.29.8` and `^11.2.0`).
>
> #### Blocker 2 (`S4a` & `S4c-2`): Omitted `control-props-element-assignability_test.tsx:12-14` (`packages/fresh`) failure + ambiguous `FreshLinkAriaRole` in `link.tsx`
>
> 1. Empirical `deno check --unstable-kv` across all `205` `.ts`/`.tsx` files in
>    `packages/fresh/src/**` under `preact@^11.2.0` passes `204` files (with `link.tsx` fixed) and
>    **fails (`exit=1`, `3` `TS2322` errors)** in
>    [control-props-element-assignability_test.tsx:12-14](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/fresh/src/application/form/control-props-element-assignability_test.tsx#L12-L14):
>    - `:12`: `<input {...state.fields.email.controlProps({ type: 'email' })} />`
>      (`ControlProps.role` `"search"` not assignable to `undefined`),
>    - `:13`: `<select {...state.fields.country.controlProps()} />` (`"search"` not assignable to
>      `Signalish<"listbox" | undefined>`),
>    - `:14`: `<textarea {...state.fields.biography.controlProps()} />` (`"search"` not assignable
>      to `Signalish<"textbox" | undefined>`). Root cause: `ControlProps.role` at
>      [prop-types.ts:166-299](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/fresh/src/application/form/_internal/prop-types.ts#L166-L299)
>      types `role` as the full `AriaRole` union. Neither file appears in `S4a`–`S4d` (and `S4c-2`
>      is already at `29` files), yet `S4c-2`
>      ([rfcs/0000-fresh3-unified-web-runtime.md:1171,1211,1219](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/rfcs/0000-fresh3-unified-web-runtime.md#L1211-L1219))
>      switches `packages/fresh/deno.json` to `"catalog:"` (`^11.2.0`) and gates on root
>      `deno task check` (which scans `packages/**/*.tsx`) and `packages/fresh` `test`.
> 2. In `S4a`
>    ([rfcs/0000-fresh3-unified-web-runtime.md:1106-1110](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/rfcs/0000-fresh3-unified-web-runtime.md#L1106-L1110)),
>    `FreshLinkAriaRole` is referenced without its type definition. Empirical check confirms
>    defining `FreshLinkAriaRole = AnchorHTMLAttributes<HTMLAnchorElement>['role']` STILL fails
>    `TS2322` at
>    [link.tsx:331](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/fresh/src/application/builders/define-page/navigation/link.tsx#L331)
>    on `"alert"` under `preact@^11.2.0`; `S4a` must explicitly specify the narrowed 15-member
>    anchor ARIA literal union (`'link' | 'button' | ... | 'doc-noteref'`), which exits `0` on both
>    `^10.29.8` and `^11.2.0`.
>
> #### Blocker 3 (`S4c-2` & `S4c-3` `packages/cli` gates): Omitted `NorthwindChat.tsx.template` (`useRef()`) & incomplete `render-resource-slice_test.ts` Preact 11 scope
>
> 1. **`S4c-2` (`showcase-ai` in `deno task --cwd packages/cli test`):**
>    [NorthwindChat.tsx.template:52,55](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/cli/src/kernel/assets/showcase/ai/app/NorthwindChat.tsx.template#L52-L55)
>    calls `useRef<NetScriptChatConnection>()` and `useRef<AbortController>()` with `0` arguments,
>    failing with 2× **`TS2554`** under `npm:preact@^11.2.0/hooks`.
>    [showcase_ai_test.ts:16-44](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/cli/tests/showcase-ai/showcase_ai_test.ts#L16-L44)
>    renders `NorthwindChat.tsx.template` against `rootConfig.catalog.preact`
>    ([fixture.ts:10,46-48](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/cli/tests/showcase-ai/fixture.ts#L10-L48))
>    and runs `run-deno-check.ts` inside
>    [packages/cli/deno.json:21](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/cli/deno.json#L21)
>    (`packages/cli` `test` gate at `RFC:1220,1244`), yet `NorthwindChat.tsx.template` is absent
>    from `S4c-1`/`S4c-2`/`S4c-3` (and `S4c-2` is already at `29` files).
> 2. **`S4c-3`
>    ([render-resource-slice_test.ts:384-385,441-475](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/cli/src/kernel/application/resource-slice/render-resource-slice_test.ts#L384-L475)):**
>    `S4c-3` (`RFC:1237`) updates only lines `:384-385` (`preact: 'npm:preact@^10.29.8'`), omitting
>    `writeConsumerFixture`'s inline `components.tsx` at lines `:441-475` (type-checked by
>    `checkGeneratedFiles` at `:335-348`), which uses `JSX.HTMLAttributes` at `:443,454,465,474` and
>    `<section>`/`<button>`/`<input>`/`<aside>` spreads. Empirically, `:441-475` fails with `4`
>    **`TS2694`** errors under `preact@^11.2.0`, breaking `deno task --cwd packages/cli test` in
>    `S4c-3` (`RFC:1244`).
>
> ---
>
> ### 3. Non-Blocking Minor Notes
>
> - **Line/count prose drift across run artifacts & RFC:**
>   [plan.md:80](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/.llm/runs/plan-rfc-fresh3-unified-web-runtime--rfc/plan.md#L80)
>   says `S5` (`9` files) vs `11`;
>   [research.md:192](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/.llm/runs/plan-rfc-fresh3-unified-web-runtime--rfc/research.md#L192)
>   says `S8a` `28` vs `29`;
>   [worklog.md:209](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/.llm/runs/plan-rfc-fresh3-unified-web-runtime--rfc/worklog.md#L209)
>   cites `RFC:780-784` instead of `789,1061`;
>   [astra-review-triage.md:147](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/.llm/runs/plan-rfc-fresh3-unified-web-runtime--rfc/astra-review-triage.md#L147)
>   `F1` cites `RFC:822-867,1308-1350` vs `862-901,1378-1420`; `RFC:1114` omits
>   `src/runtime/desktop/` on
>   [bind-desktop-rpc-window_test.ts:182](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/fresh/src/runtime/desktop/bind-desktop-rpc-window_test.ts#L182);
>   `RFC:1139` omits `src/kernel/constants/` on
>   [jsr-specifiers.ts:8](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/cli/src/kernel/constants/jsr-specifiers.ts#L8).
> - **Corpus version parity:**
>   [generate-export-surface-corpus.ts:254-257](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/.llm/tools/docs/generate-export-surface-corpus.ts#L254-L257)
>   requires `source.packageVersion === rootManifest.version` — ensure `S1a` specifies
>   `"version": "0.0.10"` in `packages/fresh-runtime/deno.json`.
>
> ---
>
> ### Next Fixes Required for PASS
>
> 1. Add
>    [desktop-update-prompt.tsx](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/fresh-ui/registry/components/ui/desktop-update-prompt.tsx)
>    (`S3b`, `27`),
>    [hover-card.tsx](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/fresh-ui/registry/components/ui/hover-card.tsx)
>    (`S3c`, `27`), and
>    [Toast.tsx](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/fresh-ui/registry/islands/Toast.tsx)
>    (`S3d`, `23`) to `S3`, and explicitly address `TS2312` (`data-grid.tsx:26`, `button.tsx:26`),
>    `pagination.tsx:92-96` conditional `href`, `<input>`/`<select>`/`<nav>`/`<h2>`/`<dialog>`
>    role-omitted spreads, and `useRef<... | undefined>(undefined)` using dual
>    `10.29.8`/`11.2.0`-compatible types.
> 2. Fix
>    [prop-types.ts:166-299](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/fresh/src/application/form/_internal/prop-types.ts#L166-L299)
>    /
>    [control-props-element-assignability_test.tsx:12-14](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/fresh/src/application/form/control-props-element-assignability_test.tsx#L12-L14)
>    (in `S4a`, leaving `24–25` files, or pre-cutover `S4b`/`S4c-1`) and specify the explicit
>    15-member literal union for `FreshLinkAriaRole` in `S4a` (`link.tsx:48`).
> 3. Fix `useRef<... | undefined>(undefined)` in
>    [NorthwindChat.tsx.template:52,55](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/cli/src/kernel/assets/showcase/ai/app/NorthwindChat.tsx.template#L52-L55)
>    (+ regenerated `embedded.generated.ts` before/at `S4c-2`, keeping every shard `< 30` files),
>    update
>    [render-resource-slice_test.ts:441-475](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/cli/src/kernel/application/resource-slice/render-resource-slice_test.ts#L441-L475)
>    in `S4c-3`, and sync `"version": "0.0.10"` (`S1a`) + the minor line/count notes.

## Round-9 Hydrogen `xhigh` Independent Verification (`VERDICT: CHANGES_REQUESTED`)

- **Evaluator:** `antigravity` / `gemini-4-hydrogen` (`thought_level: xhigh`, thread
  `t3-thread://v2/678ba676-a517-47db-90e5-67ba81fb94e9/thread:delegated-task:command%3Amcp%3A45e06c65-a613-4088-addd-3a5d5b58f6ac%3Adelegate-task%3Arfc-fresh3-hydrogen-verify-r9`)
- **Base Commit:** `65652e201a2e400dff19a96fd372eaf001dc48d7`
- **Outcome:** `VERDICT: CHANGES_REQUESTED`

### Verbatim Round-9 Hydrogen Evaluator Output

> **VERDICT: CHANGES_REQUESTED**
>
> Strict read-only Round-9 PLAN-EVAL verification of
> [rfcs/0000-fresh3-unified-web-runtime.md](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/rfcs/0000-fresh3-unified-web-runtime.md)
> (SHA-256 `4df7b1b6bed4e7a75101a6fa6e00767db822009444f71dd24f90edb823d4d125`) against baseline
> `65652e201a2e400dff19a96fd372eaf001dc48d7` confirms that the baseline gates, Round-8 verdict
> archival, `S1`–`S8b` `< 30` slice counts, and Round-8 minor fixes landed cleanly, **but empirical
> `preact@^11.2.0` (`strict: true`, `isolatedDeclarations: true`) checks across `S3`, `S4a`, and
> `S4c-3` uncovered 4 remaining compile/runtime blockers** that break the prescribed fixes as
> written.
>
> ---
>
> ### 1. Verified PASS Items (Baseline, Round-8 Fixes, Slice Counts `< 30`)
>
> - **Baseline Integrity & Hygiene (re-verified at end of review):**
>   - `git rev-parse HEAD` = `65652e201a2e400dff19a96fd372eaf001dc48d7`; `git status --short` shows
>     only untracked
>     [rfcs/0000-fresh3-unified-web-runtime.md](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/rfcs/0000-fresh3-unified-web-runtime.md)
>     and `.llm/runs/plan-rfc-fresh3-unified-web-runtime--rfc/`.
>   - `sha256sum rfcs/0000-fresh3-unified-web-runtime.md` =
>     `4df7b1b6bed4e7a75101a6fa6e00767db822009444f71dd24f90edb823d4d125`.
>   - `deno fmt --check rfcs/0000-fresh3-unified-web-runtime.md .llm/runs/plan-rfc-fresh3-unified-web-runtime--rfc/*.md`
>     (`Checked 8 files`), `deno task docs:links`
>     (`docs=105 broken-links=0 broken-anchors=0 orphans=0`), and
>     `deno task deps:check:reference-locks` (`reference-lock PASS locks=3`) all exited `0`.
>   - Round-8 Hydrogen verdict (`77f25acf6fa0eefa02e8f2607aba8986bff4f07c94fb2a8ef24912f43dd1a9e5`)
>     is archived verbatim at
>     [plan-eval.md:1264-1504](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/.llm/runs/plan-rfc-fresh3-unified-web-runtime--rfc/plan-eval.md#L1264-L1504).
> - **Verified Round-8 Fixes & `preact@^11.2.0` Checks:**
>   - `FreshLinkAriaRole` 15-member literal union in
>     [rfcs/0000-fresh3-unified-web-runtime.md:1151](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/rfcs/0000-fresh3-unified-web-runtime.md#L1151)
>     matches `preact@11.2.0` `AnchorAriaRoles` and preserves compatibility on
>     [link.tsx:48](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/fresh/src/application/builders/define-page/navigation/link.tsx#L48).
>   - [NorthwindChat.tsx.template:52,55](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/cli/src/kernel/assets/showcase/ai/app/NorthwindChat.tsx.template#L52-L55)
>     (`useRef<... | undefined>(undefined)`) passes `showcase_ai_test.ts` under `preact@^11.2.0`.
>   - `S1a` specifies `"version": "0.0.10"` on `packages/fresh-runtime/deno.json`
>     ([rfcs/0000-fresh3-unified-web-runtime.md:963](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/rfcs/0000-fresh3-unified-web-runtime.md#L963)).
>   - `tools/docs-site/fresh-ui/generate.ts` (with `packages/fresh-ui/registry.json` + `:105-107`
>     updated to `preact@^11.2.0` in isolated `/tmp/r9-verify`) succeeded
>     (`Fresh UI docs: generated 80 component pages, 24 presets`, exit `0`).
>   - `packages/fresh-ui` (`259` `src` + `registry` `.ts`/`.tsx` files) and `packages/fresh`
>     (`mod.ts` + exported subpaths) compiled with `0` errors under `npm:preact@^11.2.0` +
>     `strict: true` + `isolatedDeclarations: true` + `jsx: 'react-jsx'` in `/tmp/r9-verify` once
>     the blocking gaps below were also patched.
>   - All slice counts across `S1a` (`25`), `S1b` (`15`), `S1c` (`22` base / `<= 25`), `S2` (`18`),
>     `S3a` (`28`), `S3b` (`27`), `S3c` (`27`), `S3d` (`23`), `S4a` (`25`), `S4b` (`25`), `S4c-1`
>     (`28`), `S4c-2` (`29`), `S4c-3` (`20`), `S4d` (`22`), `S5` (`11`), `S6a` (`18`), `S6b` (`14`),
>     `S7` (`8`), `S8a` (`29`), and `S8b` (`<= 14`) remain `< 30`.
>
> ---
>
> ### 2. Blocking Findings (`CHANGES_REQUESTED`)
>
> #### Blocker 1 (`S4a`): Removing only `ControlProps.role` still fails `control-props-element-assignability_test.tsx:12` (`TS2322` on `type` and `list`)
>
> - [rfcs/0000-fresh3-unified-web-runtime.md:1157-1162](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/rfcs/0000-fresh3-unified-web-runtime.md#L1157-L1162)
>   prescribes only removing `readonly role?: ...` from
>   [prop-types.ts:165-299](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/fresh/src/application/form/_internal/prop-types.ts#L165-L299).
> - **Empirical reproduction under `npm:preact@^11.2.0`:** Removing `:165-299` fixes `<select>`
>   (`:13`) and `<textarea>` (`:14`), but
>   [control-props-element-assignability_test.tsx:12](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/fresh/src/application/form/control-props-element-assignability_test.tsx#L12)
>   (`<input {...state.fields.email.controlProps({ type: 'email' })} />`) still fails `deno check`
>   with:
>   `TS2322: Types of property 'type' are incompatible. Type 'string' is not assignable to type 'SignalLike<"color" | "date" | "datetime-local" | "month" | "time" | "week">'`.
> - **Root cause & required fix:**
>   1. [descriptor-types.ts:46-48](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/fresh/src/application/form/_internal/descriptor-types.ts#L46-L48)
>      and
>      [descriptor.ts:69-71](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/fresh/src/application/form/field-descriptors/descriptor.ts#L69-L71)
>      declare `controlProps<TOverrides...>` without `const`, widening `{ type: 'email' }` /
>      `{ role: 'textbox' }` literals unless `const TOverrides` is used (aligning
>      [aria-data.ts:14-17](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/fresh/src/application/form/field-descriptors/aria-data.ts#L14-L17)
>      `mergeControlProps` too if needed).
>   2. Even with `const TOverrides`, any 0-argument `<input {...field.controlProps()} />` (e.g.,
>      [docs/site/web-layer/form.md:270](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/docs/site/web-layer/form.md#L270))
>      still fails `TS2322` under `preact@^11.2.0` because `ControlProps` retains
>      `readonly type?: string;`
>      ([prop-types.ts:134](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/fresh/src/application/form/_internal/prop-types.ts#L134))
>      and `readonly list?: string;`
>      ([prop-types.ts:164](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/fresh/src/application/form/_internal/prop-types.ts#L164);
>      rejected on text/password/hidden `<input>` union branches). Removing `type` (`:134`) and
>      `list` (`:164`) alongside `role` (`:165-299`) + adding `const TOverrides` (and testing 0-arg
>      `<input>` in `control-props-element-assignability_test.tsx`) passes both 0-arg and overridden
>      `controlProps` under both Preact 10 and 11 (verified in `S4a` `<= 28 < 30`, plus updating
>      `docs/site/web-layer/form.md:215,226-232,270` in `S4d`).
>
> #### Blocker 2 (`S3d` / `S4c-2`): `packages/fresh-ui/tests/_fixtures/minimal-dom.ts` lacks `MinimalNode.remove()`, breaking 6 tests under `preact@^11.2.0`
>
> - `preact@11.2.0` DOM removal (`preact/11.2.0/src/util.js:12`) executes
>   `if (node && node.parentNode) node.remove();`.
> - `MinimalNode` in
>   [minimal-dom.ts:20,63-69](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/fresh-ui/tests/_fixtures/minimal-dom.ts#L20-L69)
>   implements `removeChild(child)` but has no `remove(): void` method, and `minimal-dom.ts` is
>   absent from `S3`–`S4`.
> - **Empirical reproduction under `npm:preact@^11.2.0`:** Running `deno test` on
>   `a2ui_surface_renderer_test.tsx` and `mcp_apps_frame_and_policy_test.tsx` fails
>   **`FAILED | 10 passed | 6 failed`** with `TypeError: n.remove is not a function` across 4 tests
>   in
>   [a2ui_surface_renderer_test.tsx:252,374,597,636](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/fresh-ui/tests/a2ui_surface_renderer_test.tsx#L252)
>   and 2 tests in
>   [mcp_apps_frame_and_policy_test.tsx:158,743](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/fresh-ui/tests/mcp_apps_frame_and_policy_test.tsx#L158).
>   Adding `minimal-dom.ts` (`MinimalNode.remove()`) to `S3d` (`23 -> 24 < 30`) fixes all 6.
>
> #### Blocker 3 (`S3a`/`S3b`/`S3c`): 3 prescribed Preact 11 type/spread recipes in `packages/fresh-ui` fail `deno check` under `npm:preact@^11.2.0`
>
> 1. **`input.tsx:25-27` (`S3c`,
>    [rfcs/0000-fresh3-unified-web-runtime.md:1112-1114](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-unified-web-runtime/rfcs/0000-fresh3-unified-web-runtime.md#L1112-L1114)):**
>    Using `Omit<InputHTMLAttributes<HTMLInputElement>, 'type' | 'class' | 'role'>` with
>    `<input {...props} type={type} />`
>    ([input.tsx:11-27](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/fresh-ui/registry/components/ui/input.tsx#L11-L27))
>    fails `TS2322`
>    (`Type 'HTMLInputTypeAttribute' is not assignable to type '"hidden" | "file" | "password"'`)
>    because `Omit` collapses Preact 11's `type`-discriminated `InputHTMLAttributes` union;
>    spreading `{ ...props, type }` typed as `InputHTMLAttributes<HTMLInputElement>` compiles
>    cleanly.
> 2. **`key-value-editor.tsx:180` & `secret-field.tsx:277` (`S3c`,
>    [rfcs/0000-fresh3-unified-web-runtime.md:1112-1116](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/rfcs/0000-fresh3-unified-web-runtime/rfcs/0000-fresh3-unified-web-runtime.md#L1112-L1116)
>    — wait: `rfcs/0000-fresh3-unified-web-runtime.md:1112-1116`):** Both files render
>    `<div {...props}>`; the Preact 11 `TS2322` error occurs on
>    `<input {...field.getInputProps(...)}>` (`key-value-editor.tsx:181`, `secret-field.tsx:278`)
>    with
>    `Type '"password" | undefined' is not assignable to type '"hidden" | "file" | "password"'`,
>    caused by optional `type?: 'password'` in
>    [secret-field.types.ts:94](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/fresh-ui/src/runtime/secret-field/secret-field.types.ts#L94)
>    (not `'role'`). Setting `type='password'` directly on those two `<input>` callsites (kept
>    inside `S3c`) or narrowing the return type of `UseSecretFieldReturn['getInputProps']` resolves
>    it.
> 3. **`dialog.types.ts` / `use-dialog.ts:122` / `sheet.types.ts` / `use-sheet.ts:130` /
>    `alert-dialog.tsx:81` (`S3a`/`S3b`):** Applying the blanket `Omit<HTMLAttributes<...>, 'role'>`
>    recipe in
>    [rfcs/0000-fresh3-unified-web-runtime.md:1096-1098](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/rfcs/0000-fresh3-unified-web-runtime.md#L1096-L1098)
>    to `DialogContentElementProps` / `SheetContentElementProps` breaks
>    [use-dialog.ts:122](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/fresh-ui/src/runtime/dialog/use-dialog.ts#L122)
>    (`TS2353`),
>    [use-sheet.ts:130](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/fresh-ui/src/runtime/sheet/use-sheet.ts#L130)
>    (`TS2353`), and
>    [alert-dialog.tsx:81](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/fresh-ui/registry/components/ui/alert-dialog.tsx#L81)
>    (`TS2322: Property 'role' does not exist...`). Both content prop types must explicitly preserve
>    `role?: 'dialog' | 'alertdialog'`.
>
> #### Blocker 4 (`S4c-3` item `(15)`): Role-omitted `SurfaceProps` on `InlineNotice` breaks `render-resource-slice_test.ts` consumer `deno check`
>
> - [rfcs/0000-fresh3-unified-web-runtime.md:1292-1296](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/rfcs/0000-fresh3-unified-web-runtime/rfcs/0000-fresh3-unified-web-runtime.md#L1292-L1296)
>   migrates `writeConsumerFixture`'s `components.tsx`
>   ([render-resource-slice_test.ts:441-475](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/cli/src/kernel/application/resource-slice/render-resource-slice_test.ts#L441-L475))
>   using role-omitted spreads, while
>   [InlineNotice](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/cli/src/kernel/application/resource-slice/render-resource-slice_test.ts#L468-L470)
>   extends `SurfaceProps` (`Omit<HTMLAttributes<HTMLElement>, 'role'>`) and renders
>   `<aside {...props}>`.
> - **Empirical reproduction under `npm:preact@^11.2.0`:** Running
>   `deno test ... render-resource-slice_test.ts` fails (**`FAILED | 5 passed | 1 failed`**):
>   `full render type-checks as a consumer without starting a server` (`:322`) fails with 2×
>   `TS2322`
>   (`Property 'role' does not exist on type 'IntrinsicAttributes & SurfaceProps & { readonly variant: string; readonly title: string; }'`)
>   against
>   [resource-form.tsx.template:39,42](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/cli/src/kernel/assets/resource-slice/%28_components%29/resource-form.tsx.template#L39-L42)
>   (`role='status'` and `role='alert'`). `InlineNotice` at `:468-470` must accept
>   `Omit<HTMLAttributes<HTMLDivElement>, 'role'> & { readonly variant: string; readonly title: string; readonly role?: 'status' | 'alert' }`
>   and render `<div {...props}>` (verified `6 passed | 0 failed`).
>
> ---
>
> ### 3. Non-Blocking Minor Notes
>
> 1. **`select.tsx:54` slice citation (`RFC:1116`):**
>    [rfcs/0000-fresh3-unified-web-runtime.md:1116](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/rfcs/0000-fresh3-unified-web-runtime.md#L1116)
>    lists
>    [select.tsx:54](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/fresh-ui/registry/components/ui/select.tsx#L54)
>    inside `S3c` (`form-field.tsx..secret-field.tsx`, already `27` files), whereas alphabetically
>    `select.tsx` is one of the `14` remaining `JSX.*` components in `S3d`
>    (`section-divider.tsx..tool-call-card.tsx`, `23` files). Move `select.tsx:54` to `S3d`'s
>    description.
> 2. **Stale Round-7 `RFC` line pointers in
>    [astra-review-triage.md:138-168](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/.llm/runs/plan-rfc-fresh3-unified-web-runtime--rfc/astra-review-triage.md#L138-L168):**
>    Row `F1` (`:167`) was updated (`RFC:893-916,1437-1479`), while `:138-140,143` and
>    `:151-166,168` still retain Round-7 line ranges and `87` instead of `90` (`:138`).
>
> ---
>
> ### Next Fixes Required for PASS
>
> 1. Update `S4a` (`25 -> 27/28 < 30`) to include
>    [descriptor-types.ts:46-48](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/fresh/src/application/form/_internal/descriptor-types.ts#L46-L48) +
>    [descriptor.ts:69-71](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/fresh/src/application/form/field-descriptors/descriptor.ts#L69-L71)
>    (`const TOverrides`), remove `type` (`:134`) and `list` (`:164`) alongside `role` (`:165-299`)
>    in
>    [prop-types.ts](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/fresh/src/application/form/_internal/prop-types.ts#L134-L299),
>    and cover 0-arg `<input {...state.fields.email.controlProps()} />` in
>    [control-props-element-assignability_test.tsx](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/fresh/src/application/form/control-props-element-assignability_test.tsx)
>    (plus align
>    [docs/site/web-layer/form.md:215,226-232,270](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/docs/site/web-layer/form.md#L215-L270)
>    in `S4d`).
> 2. Add
>    [minimal-dom.ts:20-69](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/fresh-ui/tests/_fixtures/minimal-dom.ts#L20-L69)
>    (`MinimalNode.remove(): void`) to `S3d` (`23 -> 24 < 30`).
> 3. Fix `S3`'s Preact 11 patterns: keep `role?: 'dialog' | 'alertdialog'` on
>    `DialogContentElementProps` / `SheetContentElementProps` (`S3a`), type `{ ...props, type }` on
>    `input.tsx:25-27` and pass `type='password'` at `key-value-editor.tsx:180` &
>    `secret-field.tsx:277` (or narrow `UseSecretFieldReturn['getInputProps']`) (`S3c`), and move
>    the `select.tsx:54` citation to `S3d`.
> 4. Specify
>    `Omit<HTMLAttributes<HTMLDivElement>, 'role'> & { readonly variant: string; readonly title: string; readonly role?: 'status' | 'alert' }` +
>    `<div {...props}>` for `InlineNotice` at
>    [render-resource-slice_test.ts:468-470](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/cli/src/kernel/application/resource-slice/render-resource-slice_test.ts#L468-L470)
>    in `S4c-3` item `(15)`, and refresh
>    [astra-review-triage.md:138-168](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/.llm/runs/plan-rfc-fresh3-unified-web-runtime--rfc/astra-review-triage.md#L138-L168).

## Round-10 Hydrogen `xhigh` Independent Verification (`VERDICT: PASS`)

- **Evaluator:** `antigravity` / `gemini-4-hydrogen` (`thought_level: xhigh`, thread
  `t3-thread://v2/678ba676-a517-47db-90e5-67ba81fb94e9/thread:delegated-task:command%3Amcp%3A45e06c65-a613-4088-addd-3a5d5b58f6ac%3Adelegate-task%3Arfc-fresh3-hydrogen-verify-r10`)
- **Base Commit:** `65652e201a2e400dff19a96fd372eaf001dc48d7`
- **Candidate RFC SHA-256:** `ab4494b8a624430fee983a42962d55b1c2dc9ec3d3f3b364551c47b790764725`
- **Outcome:** `VERDICT: PASS`

### Verbatim Round-10 Hydrogen Evaluator Output

> Strict read-only Round-10 PLAN-EVAL verification in
> `/home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime` against `HEAD`
> `65652e201a2e400dff19a96fd372eaf001dc48d7` confirms all baseline gates, Round-9 blockers
> (`R9-B1`–`R9-B4`), Round-9 minor fixes, `< 30` slice counts (`<= 29`), and empirical
> `npm:preact@^11.2.0` (`strict: true`, `isolatedDeclarations: true`) checks pass with zero
> remaining compile or runtime blockers.
>
> ### 1. Baseline Gates, Integrity & Archival
>
> - **Git & Artifact Integrity (re-verified at end of review):**
>   - `git rev-parse HEAD` = `65652e201a2e400dff19a96fd372eaf001dc48d7`.
>   - `git status --short` shows only untracked
>     [rfcs/0000-fresh3-unified-web-runtime.md](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/rfcs/0000-fresh3-unified-web-runtime.md)
>     and `.llm/runs/plan-rfc-fresh3-unified-web-runtime--rfc/`.
>   - `sha256sum rfcs/0000-fresh3-unified-web-runtime.md` =
>     `ab4494b8a624430fee983a42962d55b1c2dc9ec3d3f3b364551c47b790764725` (`1606` lines).
>   - `deno fmt --check rfcs/0000-fresh3-unified-web-runtime.md .llm/runs/plan-rfc-fresh3-unified-web-runtime--rfc/*.md`
>     exited `0` (`Checked 8 files`).
>   - `deno task docs:links` exited `0` (`docs=105 broken-links=0 broken-anchors=0 orphans=0`).
>   - `deno task deps:check:reference-locks` exited `0` (`reference-lock PASS locks=3`).
>   - Round-9 Hydrogen verdict (`4df7b1b6bed4e7a75101a6fa6e00767db822009444f71dd24f90edb823d4d125`)
>     is archived verbatim at
>     [plan-eval.md:1506-1720](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/.llm/runs/plan-rfc-fresh3-unified-web-runtime--rfc/plan-eval.md#L1506-L1720).
>
> ### 2. Verification of Round-9 Fixes & Slice Alignment
>
> - **R9-B1 (`S4a` `28` + `S4d` `22`):**
>   - [rfcs/0000-fresh3-unified-web-runtime.md:1184-1196](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/rfcs/0000-fresh3-unified-web-runtime.md#L1184-L1196)
>     prescribes removing `type` (`:134`) and `list` (`:164`) alongside `role` (`:165-299`) in
>     [prop-types.ts:134-299](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/fresh/src/application/form/_internal/prop-types.ts#L134-L299),
>     adding `const TOverrides` to `controlProps` / `mergeControlProps` in
>     [descriptor-types.ts:46-48](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/fresh/src/application/form/_internal/descriptor-types.ts#L46-L48),
>     [descriptor.ts:69-71](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/fresh/src/application/form/field-descriptors/descriptor.ts#L69-L71),
>     and
>     [aria-data.ts:14-17](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/fresh/src/application/form/field-descriptors/aria-data.ts#L14-L17),
>     and testing 0-arg `<input {...state.fields.email.controlProps()} />` in
>     [control-props-element-assignability_test.tsx](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/fresh/src/application/form/control-props-element-assignability_test.tsx).
>   - `S4d`
>     ([rfcs/0000-fresh3-unified-web-runtime.md:1346-1348](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/rfcs/0000-fresh3-unified-web-runtime.md#L1346-L1348))
>     updates
>     [docs/site/web-layer/form.md:215,226-232,270](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/docs/site/web-layer/form.md#L215-L270).
> - **R9-B2 (`S3` `91`, `S3d` `24`):**
>   - `S3` census (`91` = `87` `JSX.*` + `4` non-`JSX.*` files) and `S3d` (`24 < 30`) include
>     [minimal-dom.ts:20-69](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/fresh-ui/tests/_fixtures/minimal-dom.ts#L20-L69)
>     (`MinimalNode.remove(): void`) at
>     [rfcs/0000-fresh3-unified-web-runtime.md:780-800,849,1150-1152](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/rfcs/0000-fresh3-unified-web-runtime.md#L780-L800).
> - **R9-B3 + Minor 1 (`S3a`..`S3d`):**
>   - [rfcs/0000-fresh3-unified-web-runtime.md:801-810,838-846,1114-1146](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/rfcs/0000-fresh3-unified-web-runtime.md#L801-L810)
>     preserves `readonly role?: 'dialog' | 'alertdialog'` on `DialogContentElementProps`
>     ([dialog.types.ts](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/fresh-ui/src/runtime/dialog/dialog.types.ts))
>     and `SheetContentElementProps`
>     ([sheet.types.ts](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/fresh-ui/src/runtime/sheet/sheet.types.ts),
>     both in `S3a`'s `19` core `src/` files alongside
>     [use-dialog.ts:122](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/fresh-ui/src/runtime/dialog/use-dialog.ts#L122)
>     and
>     [use-sheet.ts:130](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/fresh-ui/src/runtime/sheet/use-sheet.ts#L130)),
>     types
>     [input.tsx:11-27](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/fresh-ui/registry/components/ui/input.tsx#L11-L27)
>     spreads as `{ ...props, type }` via `InputHTMLAttributes<HTMLInputElement>`, adds explicit
>     `type='password'` on
>     [key-value-editor.tsx:180-181](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/fresh-ui/registry/components/ui/key-value-editor.tsx#L180-L181)
>     and
>     [secret-field.tsx:277-278](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/fresh-ui/registry/components/ui/secret-field.tsx#L277-L278)
>     (`S3c`), and assigns
>     [select.tsx:54](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/fresh-ui/registry/components/ui/select.tsx#L54)
>     to `S3d` (`24` files).
> - **R9-B4 + Minor 2 (`S4c-3` `20` & `astra-review-triage.md`):**
>   - `S4c-3` item `(15)`
>     ([rfcs/0000-fresh3-unified-web-runtime.md:1326-1333](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/rfcs/0000-fresh3-unified-web-runtime.md#L1326-L1333))
>     specifies `InlineNotice` at
>     [render-resource-slice_test.ts:468-470](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/cli/src/kernel/application/resource-slice/render-resource-slice_test.ts#L468-L470)
>     as
>     `Omit<HTMLAttributes<HTMLDivElement>, 'role'> & { readonly variant: string; readonly title: string; readonly role?: 'status' | 'alert' }`
>     rendering `<div {...props}>` against
>     [resource-form.tsx.template:39,42](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/cli/src/kernel/assets/resource-slice/%28_components%29/resource-form.tsx.template#L39-L42).
>   - [astra-review-triage.md](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/.llm/runs/plan-rfc-fresh3-unified-web-runtime--rfc/astra-review-triage.md#L67-L186)
>     and
>     [research.md:84](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/.llm/runs/plan-rfc-fresh3-unified-web-runtime--rfc/research.md#L84)
>     (`S4c-1` `28`) match post-fmt line ranges and `< 30` slice counts across `S1a` (`25`), `S1b`
>     (`15`), `S1c` (`22` base / `<= 25`), `S2` (`18`), `S3a` (`28`), `S3b` (`27`), `S3c` (`27`),
>     `S3d` (`24`), `S4a` (`28`), `S4b` (`25`), `S4c-1` (`28`), `S4c-2` (`29`), `S4c-3` (`20`),
>     `S4d` (`22`), `S5` (`11`), `S6a` (`18`), `S6b` (`14`), `S7` (`8`), `S8a` (`29`), and `S8b`
>     (`<= 14`).
>
> ### 3. Empirical `preact@^11.2.0` & Dual `preact@^10.29.8` Verification (Isolated `/tmp/r10-verify`, Cleaned Up)
>
> Applying the prescribed `S3`/`S4a`/`S4c`/`S4d` patches in an isolated temporary copy
> (`/tmp/r10-verify`, subsequently removed) yielded zero compile or runtime blockers:
>
> - **`packages/fresh-ui` (`npm:preact@^11.2.0`, `strict: true`, `isolatedDeclarations: true`):**
>   - `deno check` passed `0` errors across all `382` files under both `jsx: 'react-jsx'` and
>     `jsx: 'precompile'`, plus `0` errors across all `259` `src` + `registry` files under
>     `npm:preact@^10.29.8`.
>   - [a2ui_surface_renderer_test.tsx](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/fresh-ui/tests/a2ui_surface_renderer_test.tsx) +
>     [mcp_apps_frame_and_policy_test.tsx](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/fresh-ui/tests/mcp_apps_frame_and_policy_test.tsx)
>     passed `16 passed | 0 failed` (`MinimalNode.remove()` fixed all 6 Preact 11 removal failures).
>   - Component/runtime UI test sweep passed `169 passed` (`desktop.test.tsx` L2 content-hash check
>     failed as expected only because `registry:embed` was not re-run in tmp).
> - **`packages/fresh` (`npm:preact@^11.2.0`, `strict: true`, `isolatedDeclarations: true`):**
>   - `deno check` passed `0` errors across all `276` `.ts`/`.tsx` files (and passed dual
>     `preact@^10.29.8` check on `link.tsx` and `form/**`), plus a synthetic `form_docs_probe.tsx`
>     covering 0-arg `controlProps()` and `{ type: 'email' }`,
>     `{ type: 'email', autocomplete: 'email' }`, `{ min: 1, max: 99 }`, `{ type: 'number', ... }`,
>     `{ type: 'password' }`, `{ type: 'checkbox' }`, `<select>`, and `<textarea>`.
>   - Unit test sweeps passed: `packages/fresh/src` (`320 passed (6 steps) | 0 failed`),
>     `packages/fresh/tests/*` (`39 passed | 0 failed`), and
>     `control-props-element-assignability_test.tsx` + `runtime-state.test.ts`
>     (`5 passed | 0 failed`).
> - **`packages/cli`, `plugins/{ai,streams}`, & Docs Generator (`npm:preact@^11.2.0`):**
>   - `packages/cli` `deno check` passed `0` errors across `998` files;
>     [render-resource-slice_test.ts](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/packages/cli/src/kernel/application/resource-slice/render-resource-slice_test.ts)
>     passed `6 passed | 0 failed`; rendered `NorthwindChat.tsx` showcase check exited `0`;
>     `plugins/{ai,streams}` passed `check` and `24 passed | 0 failed`;
>     `tools/docs-site/fresh-ui/generate.ts` exited `0` (`80 component pages, 24 presets`).
>
> ### 4. Non-Blocking Implementation & Provenance Notes
>
> 1. **Implementation notes inside `S3a` (`use-dialog.ts`, `use-sheet.ts`, `use-combobox.ts`):**
>    - In `dialog.types.ts` / `use-dialog.ts:75,121` and `sheet.types.ts` / `use-sheet.ts:82,129`,
>      `getContentProps`'s `props` parameter must also narrow `role?: 'dialog' | 'alertdialog'` (and
>      `DialogTitleElementProps` / `SheetTitleElementProps` + `getTitleProps` omit `'role'`) so
>      `props.role ?? 'dialog'` and `<h2 {...}>` pass `TS2322`.
>    - In `use-combobox.ts:117` (`ComboboxInputElementProps`), preserve
>      `InputHTMLAttributes<HTMLInputElement> & MachineDataAttributes` in `combobox.types.ts` and
>      cast the merged object in `use-combobox.ts` to `ComboboxInputElementProps` (avoiding `Omit`
>      union collapse on `<input {...inputProps}>` at `Combobox.tsx:37`).
> 2. **Minor non-blocking provenance nits:**
>    - [drift.md:6](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/.llm/runs/plan-rfc-fresh3-unified-web-runtime--rfc/drift.md#L6)
>      still reflects Round-8 wording (`90`, `S3d (23)`, `S4a (25)`, `prop-types.ts:165-299`).
>    - [rfcs/0000-fresh3-unified-web-runtime.md:7](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/rfcs/0000-fresh3-unified-web-runtime.md#L7)
>      says `Round-9 Hydrogen verification PASS`, and
>      [astra-review-triage.md:109](file:///home/agent/projects/netscript/worktrees/rfc-fresh3-web-runtime/.llm/runs/plan-rfc-fresh3-unified-web-runtime--rfc/astra-review-triage.md#L109)
>      cites `context-pack.md:108` instead of `95-96` for `check:mcp-export-corpus`.
>
> VERDICT: PASS
