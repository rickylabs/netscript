# AGENTS.md

NetScript package and plugin architecture is governed by the Architecture Doctrine under
`docs/architecture/doctrine/`. Use `.agents/skills/netscript-doctrine` for package and plugin
architecture decisions, gates, and debt entries. Use `.agents/skills/netscript-harness` and
`.llm/harness/` for harnessed work. Follow `.agents/rules/*.mdc` where present.

Use `.agents/skills/netscript-cli` for CLI/scaffold/plugin/maintainer command work and
`.agents/skills/netscript-tools` for repo tooling, validation evidence, OpenHands triggers, raw git
verification, and lock-hygiene decisions.

Use `.agents/skills/netscript-deno-toolchain` for any dependency, version, release, or
API-inspection work — it maps the native Deno 2.9 toolchain (`outdated`, `why`, `audit`,
`ci`/`ci --prod`, `bump-version`, `publish`, `doc`) and the repo's `.llm/tools/deps/` wrappers so
you stop hand-rolling registry curls and version checks. Use `.agents/skills/netscript-pr` whenever
creating a branch, opening/updating a PR, filing or triaging an issue, posting a phase summary
comment, or applying labels/milestones — it is the **single canonical reference** for NetScript's
GitHub process. Two obligations are non-negotiable for any agent that opens issues or PRs:

1. **Closing keyword.** A PR that fully resolves an issue MUST carry a GitHub closing keyword
   (`Closes #N` / `Fixes #N` / `Resolves #N`) in its **body** so the merge auto-closes the issue.
   Bare `#N` and `Refs #N` do **not** auto-close — that omission is what stranded 40+ merged PRs
   with stale-open issues. Partial work references `#N` without a keyword and states remaining
   scope; never put a closing keyword on an epic/umbrella. Close-gate rules for verified acceptance
   before issue closure live in `.agents/skills/netscript-pr`.
2. **Taxonomy + milestones.** Apply the namespaced colon labels
   (`type:`/`area:`/`priority:`/`wave:`/ `epic:`/`gate:`/`status:`, exactly one `status:`) and
   assign exactly one milestone: the numbered next release (for example `0.0.9`) only for work
   agreed for that release, otherwise the theme milestone that owns the work, or
   `Backlog / Triage`. The full taxonomy and milestone guidance, and templates live in the
   netscript-pr skill; the machine-readable label set is `.github/labels.yml`.

Use `.agents/skills/netscript-release` for release cuts, publish handoffs, race-free production E2E
verification, and rollback.

When the user says `use harness`, activate the harness workflow. The evaluator must be a separate
session from the implementation session — the full evaluator protocol (PLAN-EVAL / IMPL-EVAL,
required sessions and models) lives in `.agents/skills/netscript-harness` and `.llm/harness/`.

## Default Operating Workflow (agentic runtime)

Multi-agent work in this repo runs on the epic #574 agentic runtime system by default — not on
ad-hoc shell orchestration:

- **Routing is data, not prose.** The routing authority is the `routing` section of the root
  `harness.config.json`: the owner-ratified models, roles, tasks, review rules, and subscription
  order of #2801. The same file names the repository's verification `commands` and `gates`. Inspect
  the routing through `deno task agentic:matrix` (`--role <role>`, `--task <task>`, `--json`);
  `.llm/harness/workflow/lane-policy.md` summarizes it. Opus, Sol, Sonnet, and Fable are `latest`
  globs, never pinned versions. NetScript's fallback launch resolver,
  `.llm/tools/agentic/runtime/routing-policy.ts`, re-exports the policy loader and resolver; its
  pinned Harness tables are interim launcher mechanics, not routing authority. Do not shell-scrape
  TypeScript, restate routes, or invent model fallbacks. Any owner matrix override must be recorded
  verbatim in a harness `.llm/runs/**/worklog.md`; it never bypasses evaluator session/family
  independence.
- **Volatile values have one home per runtime.** Routing model ids live in `harness.config.json`.
  The NetScript internal runtime keeps its launch ids, tool versions, and endpoints in
  `.llm/tools/agentic/config/` (`models.ts`, `versions.ts`, `endpoints.ts`). A guard test fails if
  NetScript's internal values are hardcoded elsewhere.
- **Drive lanes through the agentic suite.** `.llm/tools/agentic/` (exposed as
  `deno task
  agentic:*`) is the only interface for launching/watching/steering Codex, dispatching
  OpenHands, and PR lifecycle — never ad-hoc `wsl.exe`/PowerShell. The desired-state runtime
  controller (`deno task agentic:runtime doctor|status|repair codex-remote`) is the health/repair
  entry point. The suite map is `.llm/tools/agentic/README.md`; the harness-facing index is
  `.llm/harness/workflow/tooling.md`.

## Operating Rules

1. Doctrine first for `packages/` and `plugins/`: identify archetype, public surface, gates, and
   debt before changing framework code.
2. Contract first: define the schema/type contract, then implementation, then tests.
3. Wrap, do not reinvent: prefer Web Platform APIs, `Deno.*`, `@std/*`, and upstream APIs before
   local abstractions.
4. Research before writing: check relevant `.agents/` skills, `.llm/harness/` context, doctrine,
   repo docs, and existing code before implementing.
5. Drift is explicit: if implementation reality diverges from plan, docs, or doctrine, record it in
   the harness run drift/worklog artifacts.
6. Do not delete lock files or caches, and do not run `deno cache --reload`, without approval.
7. `.llm/runs/**` is intentional, tracked cross-agent context. A scoped run directory may include
   supervisor/session identity, worktree paths, receipts, and resumable state and must not be
   stripped, untracked, redacted, or treated as a leak merely for containing that context. Never
   place secrets or tokens in a run directory. Run-directory cleanup is owner-controlled after a
   stable release: delete only runs the owner explicitly selects, and preserve any runs the owner
   chooses to carry into later milestones.

## Resource hygiene

Dogfood the consumer-facing agent bundle with `deno task maint:dogfood-skills`; it installs the
current local CLI bundle under `.agents/generated/consumer-skills/`. Use that generated surface when
present, plus the internal `.agents/skills/aspire` diagnostic skill.

Start from the symptom. If your run failed and you do not know what is still running,
`behavior.service-health` timed out, ports are already in use, or there is a `postgres-*` container
you did not start, run the read-only reporter:

```text
deno task maint:leak-check -- --slice-dir <run-dir> --worktree <worktree>
```

If your PR is green but should not merge yet because review findings may have gone unanswered, run
the read-only thread gate before pushing again:

```text
deno task check:review-threads -- --repo rickylabs/netscript --pr <number> --pretty
```

It lists every thread with author, location, severity when present, and answered/unanswered state;
unanswered current threads exit non-zero. A reply—including a reasoned decline—satisfies the gate,
resolution is not required, and outdated threads do not block.

Review every foreign/unknown-owner entry and leave it alone. To preview run-owned cleanup use
`deno task maint:teardown -- --slice-dir <run-dir> --worktree <worktree>`; mutation requires the
explicit `--apply` flag and remains scoped to positively proven resources.

If your run starts resources from a directory outside its worktree — clean-clone verification is the
usual case — declare that directory with `--owned-root <path>` on either command. Ownership is
proven by path containment, so without it the clone's containers carry no proof and escalate to the
user as someone else's, which is how a run's own leak reaches you as a question rather than a
cleanup. A root shallow enough to cover other runs (`/tmp`, `/home`) is refused.

## Read Order

Read only what the task needs.

1. `AGENTS.md`
2. relevant `.agents/skills/*/SKILL.md`
3. relevant doctrine files under `docs/architecture/doctrine/`
4. relevant harness workflow/archetype/gate files under `.llm/harness/`
5. relevant run artifacts under `.llm/runs/`
6. relevant package/plugin docs and README files
7. focused code

For internal `@netscript/*` package APIs, prefer `deno doc <module>` and
`deno doc --filter <symbol>` before broad implementation reads — **`deno doc` is your friend**: it
is the cheapest way to learn a package's public surface without opening source. Likewise
`deno why
<pkg>` answers "what pulls this in" before you touch a dependency. The full inspection
surface (`deno doc --lint` as the publish bar, npm rendering, filters) lives in
`.agents/skills/netscript-deno-toolchain`.

## Tooling

Preferred order:

1. Relevant MCP server or repo-native tool.
2. Reusable Deno scripts in `.llm/tools/` or `tools/`.
3. Focused shell commands — **prefix read-heavy `git`/`gh`/`grep`/`ls`/`docker` commands with
   `rtk`** to cut output tokens 60–90% (e.g. `rtk git status`, `rtk git diff`,
   `rtk grep <pattern>`); use `rtk proxy <cmd>` for `deno task` runs. See `.agents/skills/rtk`.
   `rtk` preserves command semantics and exit codes — do not use it for interactive commands, MCP
   calls, or file I/O.
4. Web search only when repo context is insufficient or freshness is required.

Use checked-in Deno scripts instead of complex one-off PowerShell when the logic is reusable.
Temporary scratch/output belongs in `.llm/tmp/`; reusable helper scripts belong in `.llm/tools/` or
`tools/` depending on whether they are harness/agent utilities or product-facing repo tooling.

### Dependency decisions (use the toolbelt, not curl loops)

For any "is this the latest / is this outdated / is this import dead / does the published surface
install" question, use the `.llm/tools/deps/` wrappers
(`deno task deps:latest|outdated|why|audit|
prod-install`) instead of hand-rolling registry curls.
**Never decide "latest" from `deno outdated --latest`** — it ignores semver and surfaces pre-release
tags as latest; `deps:latest` reads the registry stable channel and is the authority. The full
command map, the trap rationale, the catalog law (`catalog:` is npm-only), and the `deno doc`
inspection surface are documented once in `.agents/skills/netscript-deno-toolchain` — that skill is
the canonical home; do not restate its gotchas elsewhere.

### Supervisor wake (token-free)

When supervising sub-agents, do not poll. Run `.llm/tools/harness/watch-run.ts <run-dir>` as a
**background** process: it `Deno.watchFs`-es `worklog.md` and exits 0 on the next change (re-waking
the supervisor turn), or exits 2 on a `--timeout-seconds` heartbeat if a sub-agent hangs without
writing.

## Validation

Aspire static checks target maintained framework source, shipped resources, and documentation.
Exclude `.llm/runs/**` (including the checker-owning run), `.llm/tmp/**`, generated agent working
copies under `.agents/generated/**`, and transient cache/dependency/runtime state through the shared
Aspire scan-scope policy. These exclusions do not remove or untrack the retained harness evidence.
Do not exempt shipped generated framework source or replace functional release/runtime gates with a
repository text sweep. An explicit generated-project acceptance scan uses
`check-aspire-host-ports --generated-project` so its scaffold is still tested even when created
under scratch; internal run/temp files stay excluded.

Run the smallest validation that proves the change. For targeted `deno check` commands that touch
workspace code, include `--unstable-kv`.

Wrap `deno task` validation runs in `rtk proxy` to keep logs tracked and compressed (e.g.
`rtk proxy deno task check`), and prefix git inspection between slices with `rtk` (`rtk git status`,
`rtk git diff`). See `.agents/skills/rtk`.

For a gate that must survive CI log loss or a long worker lifecycle, run the allowlisted command
through `.llm/tools/gates/run-gate.ts`. CI writes atomic JSON under `.llm/tmp/gate-receipts/<job>/`
and uploads it with `if: always()`; workers keep same-ID/same-hash promises in the lifecycle-memory
store. RTK output is exploratory only and is never the durable verdict source. A command receipt
proves that command, not the sufficiency of a merge gate set.

For root check, test, lint, and formatting validation, prefer the structured wrappers:
`.llm/tools/run-deno-check.ts`, `.llm/tools/run-deno-test.ts`, `.llm/tools/run-deno-lint.ts`, and
`.llm/tools/run-deno-fmt.ts`. They accept roots, extensions, include/exclude filters, batching, and
structured compact output, avoiding raw CLI noise and shell glob expansion. Package-quality
formatting gates must target source TypeScript only (`--ext ts,tsx`) and exclude generated output,
scratch workspaces, and future-wave packages. Do not treat raw root `deno fmt --check` across
Markdown, generated files, or line-ending-only legacy drift as a package-quality verdict, and do not
run the mutating root `deno task fmt` unless the user explicitly asks for repo-wide formatting
changes. The wrapper invocations, gate-evidence rules, and lock hygiene are detailed once in
`.agents/skills/netscript-tools`.

Common commands:

```powershell
deno task check
deno task test
deno task lint
deno task fmt:check
deno run --allow-read --allow-run .llm/tools/run-deno-check.ts --root <path> --ext ts,tsx
deno run --allow-read --allow-write --allow-run .llm/tools/run-deno-test.ts -- --allow-all <test-path>
deno run --allow-read --allow-run .llm/tools/run-deno-lint.ts --root <path> --ext ts,tsx
deno run --allow-read --allow-run .llm/tools/run-deno-fmt.ts --root <path> --ext ts,tsx
deno task publish:dry-run
deno task arch:check
```

Before a branch is considered ready to merge, run the full CLI E2E test suite:

```powershell
deno task e2e:cli
```

The bare task runs the `scaffold.runtime` merge-readiness suite with cleanup enabled. For debugging,
use `deno task e2e:cli suites`, `deno task e2e:cli gates scaffold.runtime`, or
`deno task e2e:cli run scaffold.runtime --cleanup --format pretty`.

For changes that affect scaffold output, plugin scaffolding, DB wiring, Aspire helper generation, or
official plugin copy mode, use the full runtime smoke in one pass:

```powershell
deno task e2e:cli run scaffold.runtime --cleanup --format pretty
```

Do not replace that command with separate `gates` or individual scaffold commands when a full
runtime verdict is requested. The `scaffold.runtime` suite creates a local-source project, adds the
first-party plugins (`workers`, `sagas`, `triggers`, `streams`), initializes/generates/seeds the
database, generates plugin registries, type-checks the generated workspaces, restores and starts
Aspire, validates plugin endpoints/background paths, and cleans up when `--cleanup` is present. Both
runtime tiers resolve exact logical resource names from Aspire for the background children
`workers`, `sagas`, and `triggers`, then require `/health` to return HTTP 200 with `state: ready`,
`registryReady: true`, and `dependencyReady: true`. Streams must serve HTTP 200 with `ready: true`
at its resolved `/health/ready` endpoint. Focused negative controls cover crash-looping children,
false readiness payloads, prefix sibling resources, and removal of the streams probe from the suite.
These readiness checks complement the durable-work behavior gates; local focused tests alone do not
prove a clean scaffold's full runtime or cleanup. `scaffold.plugins` is narrower: it stops after
plugin scaffold, registry generation, and plugin doctor.

OpenHands PR trigger template for this gate:

```text
@openhands-agent model=openrouter/qwen/qwen3.8-flash output=pr-comment
run the full scaffold runtime E2E smoke for this PR.

Use this single one-pass command from the repository root:

deno task e2e:cli run scaffold.runtime --cleanup --format pretty

Do not split this into individual gate commands. Report the raw exit code and summarize failing suite/test names if any. Preserve lock hygiene: do not commit deno.lock or source churn unless the run explicitly requires a reviewed fix.
```

OpenHands does not currently expose reasoning-effort attestation. Its workflow comments and
summaries must state that limitation; do not claim `max` effort for an OpenHands run.

This gate is expensive. Do not run it for every intermediate implementation loop; run it during the
evaluator/merge-readiness pass or when explicitly requested.
