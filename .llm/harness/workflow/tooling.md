# Tooling Index

The single harness-facing index of the **mandatory** tool surface for a run. This page is a map, not
a manual: it names each tool, its `deno task` entry, and when to reach for it, then points at the
canonical skill that documents flags and gotchas. Do not restate command maps here.

Canonical homes:

- **netscript-tools** — validation wrappers, gate evidence, git ground-truth, supervisor automation.
- **netscript-deno-toolchain** — the Deno 2.9 dependency/release/inspection toolchain and the
  `deps/*` wrappers (the `deno outdated --latest` trap, the `catalog:` npm-only law).
- **rtk** — token-compressing prefix for read-heavy `git`/`gh`/`grep`/`ls` and `rtk proxy <cmd>`.

## Quality gates — evidence is wrapper-sourced (mandatory)

Type-check / test / lint / format / doc-lint / dependency evidence MUST come from these wrappers.
Raw root `deno check .` / `deno fmt --check` / `deno lint` and hand-rolled registry curls are
**non-verdicts**.

| Concern      | Task / wrapper                                                                            | Notes                                                                                                                                                                                                                                                                            |
| ------------ | ----------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Type-check   | `deno task check` · `.llm/tools/run-deno-check.ts --root <path> --ext ts,tsx`             | scoped; structured JSON                                                                                                                                                                                                                                                          |
| Test         | `deno task test` · `.llm/tools/run-deno-test.ts -- --allow-all <test-path>`               | TAP-backed JSON; repeated failure shapes deduplicated; child exit preserved                                                                                                                                                                                                      |
| Lint         | `deno task lint` · `.llm/tools/run-deno-lint.ts --root <path> --ext ts,tsx`               | scoped; excludes generated/future-wave                                                                                                                                                                                                                                           |
| Format       | `deno task fmt:check` · `.llm/tools/run-deno-fmt.ts --root <path> --ext ts,tsx`           | source TS only (`--ext ts,tsx`)                                                                                                                                                                                                                                                  |
| Doc-lint     | `deno task doc:lint --root <pkg> --pretty` · `.llm/tools/run-deno-doc-lint.ts`            | lints the full `deno.json` export map; per-file attribution                                                                                                                                                                                                                      |
| Code-quality | `deno task quality:gate` (`quality:scan` + `arch:check`) · repo audit `quality:scan:repo` | **required** for any `packages/**`/`plugins/**` wave; the scoped check/lint/fmt wrappers do NOT catch `any`/`as unknown as`/host-side hardcoded plugin names or an inline `deno-lint-ignore no-explicit-any` — `quality:gate` does. Mirrored by CI `code-quality.yml`. See #745. |

**Framework-wave gate law:** a slice touching `packages/**` or `plugins/**` is not gate-complete on
the scoped check/lint/fmt wrappers alone — run `deno task quality:gate`. A green wrapper over code
containing `any`, `as unknown as`, or a hardcoded plugin-name branch is a false pass; that is the
exact hole that let the beta.9 CLI wave merge violations (#745). The `quality:scan` escape hatch is
an inline `// quality-allow: <reason>` on the offending line only — never a blanket ignore — and its
count is reported (`--max-allow <n>` bounds it).

See **netscript-tools** § Validation Wrappers / Publish And Docs.

## Dependency evidence (mandatory)

Latest / outdated / why / audit / prod-install evidence MUST go through the `deps/*` wrappers —
never a registry curl, never `deno outdated --latest` for "latest".

| Question                                       | Task                          |
| ---------------------------------------------- | ----------------------------- |
| Latest stable?                                 | `deno task deps:latest`       |
| What's behind (transitive)?                    | `deno task deps:outdated`     |
| Why is this in the graph / is the import dead? | `deno task deps:why <pkg>`    |
| Any advisories?                                | `deno task deps:audit`        |
| Does the published surface install?            | `deno task deps:prod-install` |

See **netscript-deno-toolchain** (canonical: command map + gotchas).

## Maintainer and routing-config tools

NetScript keeps no local agentic orchestration suite (`#2801` §2, `#2052` Decision M). Routing data
lives in the root `harness.config.json`, inspected through the temporary `.llm/tools/harness-config/`
bridge (`deno task harness:config`) until `rickylabs/harness#846` ships the JSON Schema and
validator.

**Symptom: “my PR is green but should not merge yet.”** Run
`deno task check:review-threads -- --repo rickylabs/netscript --pr <number> --pretty`. The read-only
gate exposes silent review findings before merge: a reply or reasoned decline counts as answered, UI
resolution is irrelevant, and outdated threads are listed but do not block.

`maint:` rows are NetScript maintainer tools under `.llm/tools/maint/` (Decision M keeps them in
NetScript); their Tool column gives the path from `.llm/tools/`.

| Task                    | Tool                                      | Use                                                                                          |
| ----------------------- | ----------------------------------------- | -------------------------------------------------------------------------------------------- |
| `harness:config`        | `harness-config/routing-matrix.ts`        | render `harness.config.json` → `routing`; `--role`, `--task`, `--json`                       |
| `maint:gh-token`        | `maint/gh-token.ts`                       | **durable GitHub-token resolver/store** — `check` at session start, `store` once on rotation |
| `maint:claude-hook-log` | `maint/claude/claude-hook-log.ts`         | append Claude Code hook events to the run's hook log                                         |
| `maint:check-claude`    | `maint/claude/validate-claude-surface.ts` | validate Claude config, the single repo-skill bridge, and hooks                              |

`maint/gh-token.ts` is documented in **netscript-tools** § Maintainer Utilities And Routing Viewer.

## Supervisor wake — no polling

Wake is event-driven, never a polling loop kept in agent context:

| Tool                                        | Wakes on                                                                                         |
| ------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| `.llm/tools/harness/watch-run.ts <run-dir>` | next change to the run dir's `worklog.md` (background; exit 0 on change, 2 on heartbeat timeout) |

## Tool layout

`.llm/tools/` is organized into topic subfolders: `harness-config/` (temporary `harness.config.json`
loader/viewer bridge), `maint/` (maintainer utilities: teardown, `gh-token`, Claude surface checks),
`deps/` (dependency toolbelt), `docs/` (site link/caveat checks), `fitness/` (doctrine +
design-system gates), `release/` (publish/JSR wrappers, cut, github-release), `search/`
(find/list/compare code surfaces), `git/` (ground-truth git helpers), `reporting/` (coverage-report
generation), `e2e/`, `harness/` (supervisor wake), and `validation/` (readme/scaffold/internal-doc
checks). Note: the coverage-report tool lives in `reporting/`, **not** `coverage/`, because
`.gitignore` has an unanchored `coverage/` rule that would silently un-track any file placed in a
`coverage/` directory anywhere in the tree.

**Stable-path exceptions — do not move into a subfolder:**

- `run-deno-{check,test,lint,fmt,doc-lint}.ts` — stay at the tools root; their paths are hardcoded
  in `deno.json` `files:` arrays and many task strings (deepest-wired surface).
- `generate-cli-assets-barrel.ts` — stays at the tools root because its path is embedded as a
  `// @generated by .llm/tools/generate-cli-assets-barrel.ts` provenance header in four
  out-of-surface `packages/**/*.generated.ts` files. Moving it would strand those headers (fixable
  only under the `packages/` lane by regenerating). Do not "tidy" it into a `codegen/` subfolder
  without first repointing/regenerating those headers.
