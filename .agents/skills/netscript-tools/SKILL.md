---
name: netscript-tools
description: NetScript repository tooling and validation guide. Use whenever a task involves repo-native Deno wrappers, raw git verification, gate evidence, durable gate receipts, lock hygiene, root check/lint/fmt wrappers, doc-lint, publish dry-run, JSR audits, worktree synchronization, or deciding which command is a trustworthy verdict source.
---

# NetScript Tools

Use this skill when choosing commands or recording validation evidence in the NetScript repo. The
goal is to avoid false green gates, stale git reads, and lockfile churn.

## Tool Locations

Use `.llm/tools/` for repository validation, fitness, dependency, release, and maintainer helper
scripts. Fitness gates live under `.llm/tools/fitness/`; keep new doctrine, standards, JSR, and
release-readiness helpers there unless they are product-facing CLI features.

Use `tools/` only for reusable product/repository tooling that should ship as part of the public
developer surface. Do not create a parallel fitness tree outside `.llm/tools/`.

## Git And Status

For ground-truth branch state, run git directly and read its raw exit code:

```sh
git status --short
git ls-remote origin refs/heads/<branch>
```

Do not use filtered or summarized output as the sole PASS/FAIL source for gates. The verdict source
for an evaluation is the committed run artifact (`plan-eval.md` / `evaluate.md`), never a persistent
PR summary comment.

## Validation Wrappers

### Durable gate receipts

For CI or long-lived runs whose gate evidence must survive log loss, invoke allowlisted gates
through `.llm/tools/gates/run-gate.ts` (`deno task gates:run`); do not redirect an ad-hoc command
and call the log a receipt. The runner records the exact argv/cwd, immutable Git head, request hash,
attempt, timing, real exit/signal, and bounded hashed output, then atomically replaces one JSON
receipt. Same invocation-ID/same-hash calls share one lifecycle-local promise; ID reuse with another
hash and capacity exhaustion fail closed. This is at-most-once only within the live broker
lifecycle, not a distributed or crash-safe execution lock.

The runner resolves the repository's actual `HEAD` itself. A caller-supplied `--git-head` must
match; `--allow-git-head-mismatch <reason>` exists only for explicit diagnostic fixtures and records
both values. Such a receipt cannot satisfy an evidence set. Receipts attest that one process ran in
one working tree at the recorded commit; they do not attest remote branch currency, source-tree
cleanliness, semantic gate sufficiency, or publication. Those remain separate gates.

`PASS` certifies only the named command. Sufficiency is recomputed from exact receipts; never trust
or hand-edit a `sufficiency` string. Duplicate gate IDs, duplicate receipt IDs, contradictory
receipts, `SKIPPED`, `NOT_RUN`, missing/nonterminal receipts, or an immutable-head mismatch are
insufficient. Package/plugin evidence also needs `quality-gate`, dependency evidence, and the
applicable JSR audit. E2E tools keep their domain JSON reports; reference them with `--child-report`
instead of double-wrapping or replacing them. A declared child report is part of the verdict: it
must be freshly written, parse as JSON, and is hashed into the receipt. Missing, malformed, or stale
child reports fail closed.

### Structured check / test / lint / fmt wrappers

TS type-check / test / lint / format gate **evidence MUST come from the structured wrappers** —
`.llm/tools/run-deno-check.ts`, `.llm/tools/run-deno-test.ts`, `.llm/tools/run-deno-lint.ts`, and
`.llm/tools/run-deno-fmt.ts` (invoked directly, or through the `deno task check|test|lint|fmt:check`
aliases that already wrap them). Raw root `deno check .` / `deno fmt --check` / `deno lint` over the
repo is **not a verdict source**: it walks Markdown, generated output, scratch workspaces, and
future-wave packages, producing false reds/greens. Use these wrappers for package/plugin quality
checks:

```bash
deno task check
deno task test
deno task lint
deno task fmt:check
deno run --allow-read --allow-run .llm/tools/run-deno-check.ts --root <path> --ext ts,tsx
deno run --allow-read --allow-write --allow-run .llm/tools/run-deno-test.ts -- --allow-all <test-path>
deno run --allow-read --allow-run .llm/tools/run-deno-lint.ts --root <path> --ext ts,tsx
deno run --allow-read --allow-run .llm/tools/run-deno-fmt.ts --root <path> --ext ts,tsx
```

The source wrappers accept roots, extensions, include/exclude filters, and batching; the test
wrapper accepts native test arguments after `--`. All emit structured compact output.
Package-quality formatting gates target source TypeScript only (`--ext ts,tsx`) and exclude
generated output, scratch workspaces, and future-wave packages. All scoped wrappers fail closed when
their own selection is empty. Check/test/lint/fmt child crashes must appear structurally in JSON,
test failures are grouped without losing affected test locations, and doc-lint preserves its child
exit code; an empty findings array is not a PASS when a child failed.

### Code-quality gate (`packages/**` / `plugins/**`)

The scoped check/lint/fmt wrappers above are necessary but NOT sufficient: they pass code containing
`any`, honor an inline `// deno-lint-ignore no-explicit-any`, and do not flag host-side hardcoded
plugin-name coupling (#745). Run `deno task quality:gate` (which chains `deno task quality:scan` +
`deno task arch:check`) on any framework-source change; `deno task quality:scan:repo` audits the
whole `packages/cli/src`+`plugins` surface. The scanner (`.llm/tools/quality/scan-code-quality.ts`)
fails on `any`/`as unknown as`/`as any`, blanket `no-explicit-any` ignores, and host-side
plugin-name checks; the only suppression is an inline `// quality-allow: <reason>` on the offending
line (reason required, count reported, `--max-allow <n>` bounds it). CI mirrors this in
`code-quality.yml`. A green scoped wrapper is never a substitute for `quality:gate` on framework
source.

## Dependency Evidence

Any "is this the latest / is this outdated / is this import dead / does the published surface
install / any advisories" question MUST be answered through the `.llm/tools/deps/*` wrappers,
exposed as `deno task deps:latest|outdated|why|audit|prod-install` — never a hand-rolled registry
`curl`, and never `deno outdated --latest` for "latest" (it ignores semver and surfaces pre-release
tags as latest). The canonical command map, the `deno outdated --latest` trap rationale, and the
`catalog:` npm-only law live once in the **netscript-deno-toolchain** skill — read it there; this
skill does not restate those gotchas.

For targeted `deno check` commands that touch workspace code, include `--unstable-kv`:

```bash
deno check --unstable-kv packages/<pkg>/mod.ts
```

Do not run mutating root `deno task fmt` unless the user explicitly asks for repo-wide formatting
changes. Use scoped formatting for owned files only.

## Publish And Docs

Release automation keeps volatile JSR management endpoints in
`.llm/tools/release/config/endpoints.ts`; the repository tooling maintenance map is in
`.llm/tools/README.md`. Change the config value, not individual release feature modules.

Package publishability gates commonly use:

```bash
deno doc --lint packages/<pkg>/mod.ts
deno task doc:lint --root packages/<pkg> --pretty
deno publish --dry-run --allow-dirty
deno run --allow-read --allow-run --allow-env .llm/tools/fitness/audit-jsr-package.ts --root packages/<pkg> --text
```

`deno task doc:lint` wraps `.llm/tools/run-deno-doc-lint.ts` — the structured runner for the
`deno doc --lint` publish bar. Prefer it when the raw `deno doc --lint` output is too noisy to
attribute per-entrypoint/per-file: it auto-discovers entrypoints from `deno.json` exports (lint the
**full export map**, not `mod.ts` alone, or sibling re-exports false-flag) and emits grouped JSON
with per-file attribution.

Run `deno publish --dry-run --allow-dirty` from the package directory unless the checked-in task or
plan says otherwise. Treat raw dry-run output as authoritative for slow types; helper scripts may
overcount banner text.

## Maintainer Utilities And Config Validation

### Resource-hygiene symptoms

If a run failed and you do not know what is still running, `behavior.service-health` timed out,
ports are already in use, or a `postgres-*` container exists that you did not start, begin with the
read-only `deno task maint:leak-check -- --slice-dir <run-dir> --worktree <worktree>`. It reports
owned, foreign, and unknown-owner resources. `deno task maint:teardown -- ...` is dry-run by
default; `--apply` is explicit and can act only on positively proven run-owned resources.

Use `deno task maint:dogfood-skills` to install the local CLI's current consumer bundle into
`.agents/generated/consumer-skills/`; never fork that bundle by hand.

Use `deno task check:review-threads -- --repo rickylabs/netscript --pr <number> --pretty` to check
for unanswered current PR review threads before pushing or merging.

Use `deno task maint:check-claude` to validate `CLAUDE.md`, `.claude/settings.json`, `.gitignore`,
the single `.claude/skills/repo-skills/SKILL.md` bridge, and hook lock hygiene.

### CI, test, README, and run-artifact hygiene gates (`F-22`..`F-25`)

Run the executable hygiene gates defined in Doctrine Chapter 13 before pushing workflow, test,
README, or `.llm/runs/**` edits:

```bash
deno task check:test-hygiene --pretty                        # F-22: .llm/runs exclusion, AP-34 code refs, @sunset, shard drift
deno task check:ci-workflows --pretty                        # F-23: YAML 1.2 workflow policy linter (ci-workflow-policy.json)
deno task check:run-artifacts -- --base origin/next --pretty # F-24: check entire branch diff (default without --base checks HEAD~1..HEAD)
deno task docs:readme:check                                  # F-25: unified README standard (F-9 permissions, taglines, tables, relative links, #NNN)
deno task maint:prune-runs --pretty                          # Read-only 30-day / PINNED.md archival report (never mutates without --apply + --confirm-list)
```

### `harness.config.json` validation and viewer

Validate `harness.config.json` with `deno task harness:config:validate`, which runs Harness's
`harness-config validate` from the commit pinned by `NETSCRIPT_HARNESS_REF` in
`.github/toolchain.env` (also enforced in CI). Read routing through `deno task harness:config`,
never by shell-scraping TypeScript or JSON. The viewer (`.llm/tools/harness-config/routing-matrix.ts`,
a viewer-only shim until `rickylabs/harness#849` ships `harness-config resolve --role/--task --json`)
reads only the `routing` section of the root `harness.config.json`. With no flags it prints the
roles, tasks, review rules, subscription order and override rules as Markdown, matching the
generated block in `.llm/harness/workflow/lane-policy.md`. Use `--role <role>` for one role's
ordered model chain, `--task <task>` for the roles one task uses, and `--json`, alone or with either
flag, for structured output. An unknown role or task exits 3; an unreadable `harness.config.json`
exits 5 and directs you to run `deno task harness:config:validate`.

The whole-repo rule 7 guard (`.llm/tools/harness-config/no-hardcoded-volatile_test.ts`) fails if
routing model literals appear in production code outside `harness.config.json`.

## Lock Hygiene

Do not delete lock files or caches. Do not run `deno cache --reload` without approval. If automation
or validation mutates `deno.lock`, inspect the diff against the true branch base before accepting
it. An evaluator must never commit `deno.lock` churn and must diff the lockfile against the true
branch base rather than the working baseline.

## Worktree Sync

If push rejects due to a remote-only commit, inspect the remote commit before integrating:

```bash
git show --stat --oneline --name-status origin/<branch>
```

If the remote commit is unrelated and the local commit should sit on top, use a normal rebase onto
`origin/<branch>` and push. Do not discard user or bot commits.

## Common Gotchas

- `deno task check:packages` and `deno task check:plugins` may not exist; inspect root `deno.json`
  and use the available wrapper plus focused checks.
- Raw root `deno fmt --check` can include generated/scratch/future-wave files. Prefer scoped wrapper
  verdicts.
- `deno check .` can walk generated caches and deferred package surfaces. Prefer explicit roots and
  entrypoints.
- The final full scaffold/plugins E2E command lives in the `netscript-cli` skill.
