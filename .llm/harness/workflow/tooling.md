# NetScript Repository Tooling Index

The single index of NetScript's **mandatory** repository tool surface: validation wrappers, gates,
dependency checks, release tools, and maintainer utilities. This page is a map, not a manual —
canonical flags and gotchas live in the skills below.

Canonical homes:

- **netscript-tools** — validation wrappers, durable gate receipts, git ground-truth, maintainer
  utilities, and lock hygiene.
- **netscript-deno-toolchain** — the Deno 2.9 dependency/release/inspection toolchain and the
  `deps/*` wrappers (the `deno outdated --latest` trap, the `catalog:` npm-only law).
- **netscript-release** — canary-first release cuts, publish readiness, OIDC publication, and
  rollback.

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
| Durable gate | `deno task gates:run --gate <id> --id <invocation> --output <receipt.json>`               | allowlisted gate receipt runner (`.llm/tools/gates/run-gate.ts`)                                                                                                                                                                                                                 |

**Framework-wave gate law:** a slice touching `packages/**` or `plugins/**` is not gate-complete on
the scoped check/lint/fmt wrappers alone — run `deno task quality:gate`. A green wrapper over code
containing `any`, `as unknown as`, or a hardcoded plugin-name branch is a false pass (#745). The
`quality:scan` escape hatch is an inline `// quality-allow: <reason>` on the offending line only —
never a blanket ignore — and its count is reported (`--max-allow <n>` bounds it).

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

## Release and verification gates

| Task                                                                    | Use                                                                                           |
| ----------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| `deno task e2e:cli` (`run scaffold.runtime --cleanup --format pretty`)  | Full local-source CLI scaffold + plugin + Aspire runtime merge-readiness suite                |
| `deno task publish:readiness` / `deno task release:preflight`           | Pre-publish composition, asset preflight, and JSR readiness checks                            |
| `deno task release:cut -- <version>` / `release:canary` / `release:publish` | Coordinated version cut, canary candidate, and stable GitHub Release trigger (`netscript-release`) |
| `deno task check:review-threads -- --repo rickylabs/netscript --pr <n> --pretty` | Read-only PR review-thread gate; exits non-zero on unanswered current review threads          |
| `deno task maint:leak-check` / `deno task maint:teardown`               | Run-owned resource leak reporter and `--apply`-gated teardown                                 |
| `deno task maint:dogfood-skills`                                        | Install local CLI consumer skill bundle into `.agents/generated/consumer-skills/`             |
| `deno task maint:check-claude`                                          | Validate `CLAUDE.md`, settings, single repo-skill bridge, and hook lock hygiene               |
| `deno task harness:config:validate`                                     | Validate root `harness.config.json` with pinned Harness `harness-config validate`             |
| `deno task harness:config`                                              | Render `harness.config.json` → `routing`; `--role`, `--task`, `--json` (viewer shim until `rickylabs/harness#849`) |

## Tool layout

`.llm/tools/` is organized into topic subfolders: `harness-config/` (pinned Harness
`harness-config validate` wrapper, viewer shim until `rickylabs/harness#849`, and rule 7 guard),
`maint/` (maintainer utilities: teardown, dogfood-skills, Claude surface checks), `deps/`
(dependency toolbelt), `docs/` (site link/caveat checks), `fitness/` (doctrine gates), `gates/`
(durable gate receipt runner), `release/` (publish/JSR wrappers, cut, github-release), `reporting/`
(coverage-report generation), `search/` (find/list/compare code surfaces), `e2e/`, and
`validation/` (readme/scaffold/internal-doc/close-gate checks). Note: the coverage-report tool lives
in `reporting/`, **not** `coverage/`, because `.gitignore` has an unanchored `coverage/` rule that
would silently un-track any file placed in a `coverage/` directory anywhere in the tree.

**Stable-path exceptions — do not move into a subfolder:**

- `run-deno-{check,test,lint,fmt,doc-lint}.ts` — stay at the tools root; their paths are hardcoded
  in `deno.json` `files:` arrays and many task strings (deepest-wired surface).
- `generate-cli-assets-barrel.ts` — stays at the tools root because its path is embedded as a
  `// @generated by .llm/tools/generate-cli-assets-barrel.ts` provenance header in four
  out-of-surface `packages/**/*.generated.ts` files. Moving it would strand those headers (fixable
  only under the `packages/` lane by regenerating). Do not "tidy" it into a `codegen/` subfolder
  without first repointing/regenerating those headers.
