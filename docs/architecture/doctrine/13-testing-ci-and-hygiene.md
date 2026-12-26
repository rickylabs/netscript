# Testing, CI Efficiency, and Repository Hygiene

Axioms governed: A14 (tests, static gates, JSR gates, and fitness functions preserve the doctrine).

Framework source code under `packages/` and `plugins/` is governed by Chapters 01 through 12.
Without matching boundaries on tests, GitHub Actions workflows, run artifacts, and READMEs,
verification surfaces grow redundant workflows, brittle YAML substring greps, unmeasured shards,
and tens of megabytes of committed screenshots and binaries. This chapter sets the structural
rules for those surfaces (`AP-28` through `AP-35`) and pairs them with four executable fitness
gates wired unconditionally into required `ci.yml:quality` (`F-22`, `F-23`, `F-24`, and `F-25`).

Every new fitness gate ships as an executable script in the same pull request as the rule it
enforces. Paper-only script names are prohibited.

## Anti-pattern catalog (`AP-28`..`AP-35`)

### AP-28. Workflow-YAML string-grep test

A test that asserts GitHub Actions workflow invariants by regex or substring matching against raw
`.github/workflows/*.yml` text instead of parsing YAML or testing an executable contract. String
greps break on formatting, YAML comments, key order, and legitimate refactors while missing real
bypasses such as unquoted YAML booleans (`if: false`) or shell fallbacks (`|| exit 0`).

Remediation: express workflow structure, concurrency, draft guards, fail-closed classify outputs,
step ordering, and security confinement in `.llm/tools/fitness/ci-workflow-policy.json` enforced by
`F-23` (`.llm/tools/fitness/check-ci-workflows.ts`). Keep executable contract tests where runtime
behavior is tested directly (for example, evaluating `ci.yml`'s `check-test` bash aggregator across
its truth table or verifying parsed OIDC confinement).

### AP-29. Cross-workflow test duplication

Running the same test suite in both required `ci.yml` (`check-test` / `quality`) and an advisory
workflow (`pages.yml`, `fresh-ui-quality.yml`, `figma-component-library.yml`, or `classify`
self-checks). Required coverage stays in required `ci.yml` matching GitHub branch rulesets
(`quality`, `check-test`, `deps-report`); advisory workflows run only their specialized lanes
(Playwright browsers, private lock smoke, Pages build/deploy).

### AP-30. Unbounded one-off or migration test

A test guarding a one-time migration, rename, or temporary deprecation shim that stays in the suite
indefinitely without a removal trigger.

Remediation: annotate transitional tests in a comment with `@sunset <semver>` (for example,
`// @sunset 0.0.13 — remove after legacy shim retires`) or `@sunset #<issue>`. `F-22` blocks once
the root `deno.json` version reaches or passes `<semver>`.

### AP-31. Stale shard manifest and unsafe in-process parallelism

Allowing `.github/scripts/ci-test-shards.json` to drift beyond 15% unmeasured modules, or enabling
in-process `deno test --parallel` across modules that mutate process-global state (`Deno.env.set`,
`Deno.chdir`, or shared Garnet/Redis ports).

Remediation: keep `ci-test-shards.json` current via `.github/scripts/update-ci-test-shards.ts`,
isolate Garnet/Redis tests cleanly, and scale shard throughput with isolated OS child processes
rather than shared in-process globals.

### AP-32. Ungated or uncached workflow

A workflow that omits class-appropriate `concurrency:`, omits draft-PR skips or forgets
`ready_for_review` in `pull_request.types`, fails open when `classify` errors or outputs empty
strings (`== 'true'` instead of `!= 'false'`), holds a repository-wide deploy mutex across build
and browser jobs, or re-downloads Playwright browsers on every run.

Remediation: register every `.github/workflows/*.yml` file in
`.llm/tools/fitness/ci-workflow-policy.json` so `F-23` enforces concurrency, `queue: max` on
serialized non-cancelling groups, draft-PR gating, `main`/`next` base parity, and fail-closed
guards automatically.

### AP-33. Classifier gate-baseline bypass

A gate-owned JSON baseline or settings file (such as `cli-quality-baseline.json`,
`ci-test-shards.json`, `copy-baseline.json`, `axe-baseline.json`, or `jsr-package-settings.json`)
that `ci-classify-changes.ts` classifies as `NONE` or routes away from the required gate that owns
it.

Remediation: every gate-owned baseline must route to its owning required lane (`deno: true`,
`docs: true`, or `freshUi: true`) and have a pinned regression test in
`.github/scripts/ci-classify-changes.test.ts`.

### AP-34. Code or test dependency on `.llm/runs/**`

Importing or reading files under `.llm/runs/**` from executable `.ts`, `.tsx`, `.js`, or `.mjs`
source or test files under `packages/`, `plugins/`, `apps/`, or `tools/`. Historical harness run
directories are cross-agent audit records, never runtime or test fixture dependencies.

Remediation: copy required fixtures into package-owned `tests/fixtures/` with a `PROVENANCE.txt`
or comment noting origin (documentation prose and comments may cite `.llm/runs/**` paths). Keep
`.llm/runs/` excluded from bulk `deno task test` and CI shard discovery while preserving explicit
single-file CLI execution where an accepted RFC requires it.

### AP-35. Stale or process-leaking README

A publishable package or plugin README that omits required structure (`## Install`, compiling
`## Quick example` or `## Quick start`, `## Permissions`, public `## Docs`), links raw internal
`docs/site/` paths, leaks internal GitHub issue numbers (`#NNN`), ships broken Markdown tables or
relative links, or accumulates grandfathered `docs:copy` baseline debt.

Remediation: remediate public READMEs under Doctrine Chapter 12 (`netscript-writing`) and enforce
structural compliance via `F-25` (`deno task docs:readme:check`) alongside `F-21` (`deno task
docs:copy`) and `deno task docs:readme-fences`.

## Executable fitness functions (`F-22`..`F-25`)

Fitness gate numbering continues consecutively from `F-1`..`F-19` (`F-20` reserved by RFC 0018,
`F-21` public copy check). Blocking enforcement runs in required `ci.yml:quality` because
`code-quality.yml` excludes Markdown, `.github/**`, `.llm/runs/**`, and `tools/**`.

### F-22. Test hygiene gate

Script: `.llm/tools/fitness/check-test-hygiene.ts` (`deno task check:test-hygiene`, catalog gate
`test-hygiene`).

Wired **unconditionally** in `ci.yml:quality` so diffs under `tools/fresh-ui-browser/**` or other
classified-false paths never bypass it.

- **Blocking checks:**
  1. `discoverTests()` returns zero `.llm/runs/**` modules.
  2. Executable code (`.ts`, `.tsx`, `.js`, `.mjs`) under `packages/`, `plugins/`, `apps/`, and
     `tools/` contains zero non-comment references to `.llm/runs` (parsed via `@babel/parser` AST
     comment spans so regex literals and JSX apostrophes never desync; catches both literal paths
     and multi-argument `join`/`resolve` calls, `AP-34`).
  3. Zero discovered test files carry an expired `@sunset <semver>` comment whose version is less
     than or equal to root `deno.json`'s `version`, or a malformed `@sunset` tag (`AP-30`).
- **Warning on PR / blocking under `--strict-drift`:** `ci-test-shards.json` unmeasured drift above
  15% (`AP-31`). PR runs emit a non-blocking warning so unrelated PRs are not punished for
  cumulative drift; maintainers can run `deno task check:test-hygiene -- --strict-drift` during
  release or shard-refresh audits.
- **Warning ratchet (`F-10`):** reports discovered test modules exceeding 500 LOC.

### F-23. CI workflow hygiene gate

Script: `.llm/tools/fitness/check-ci-workflows.ts` (`deno task check:ci-workflows`, catalog gate
`ci-workflows`).

Wired **unconditionally** in `ci.yml:quality` so workflow-only diffs never bypass it. Parses every
`.github/workflows/*.yml` file with a locked YAML 1.2 parser against
`.llm/tools/fitness/ci-workflow-policy.json`, failing closed on unlisted workflows, invalid
concurrency or missing `queue: max`, missing `ready_for_review` / draft guards, `main`/`next`
parity drift, fail-open classify guards, shell/YAML condition bypasses (`if: false`, `|| exit 0`,
`set +e`), missing required steps or ordering, and `docs-checks.yml` security confinement violations
(`AP-28`, `AP-32`).

### F-24. Run-artifact hygiene gate

Script: `.llm/tools/fitness/check-run-artifacts.ts` (`deno task check:run-artifacts`, catalog gate
`run-artifacts`).

Wired **unconditionally** in `ci.yml:quality` because `.llm/runs/**`-only diffs classify as `NONE`
in `ci-classify-changes.ts`. Resolves the base commit fail-closed on shallow checkouts and inspects
added and modified files under `.llm/runs/**` and `.llm/*.md`:

- Rejects compiled binaries (`\x7fELF`, Mach-O, WebAssembly `\0asm`, PE `MZ` executables, and
  binary extensions `.exe`, `.dll`, `.so`, `.dylib`, `.wasm`, `.o`, `.a`, `.bin`).
- Rejects executable test files under `.llm/runs/**` matching `(?:^test|[._]test)\.[cm]?[jt]sx?$`.
- Enforces size caps on newly added files under `.llm/runs/**`: `100 KiB` for media
  (`.png`, `.webp`, `.jpg`, `.jpeg`, `.gif`, `.mp4`, `.mov`, `.webm`), `200 KiB` for logs/archives
  (`.jsonl`, `.json.gz`, `.jsonl.txt`, `.ndjson`, `.gz`, `.zip`, `.tar`), and `500 KiB` for all
  other files. Pre-existing oversized files fail on modification only if they become a binary,
  become a test module, or increase in byte size.
- Rejects newly added loose `.llm/*.md` files directly under `.llm/` other than `.llm/README.md`.

### F-25. Unified README standard gate

Script: `.llm/tools/validation/check-readme-standard.ts` (`deno task docs:readme:check`, catalog
gate `readme-standard`).

Wired **unconditionally** in `ci.yml:quality` (and invoked per publishable package by
`.llm/tools/release/publish-readiness.ts`) so README edits under `packages/`, `plugins/`, `apps/`,
`tools/`, or `resources/examples/` never bypass it (`AP-35`, `F-9`):

- **Publishable units (`packages/*` and `plugins/*` unless sibling `deno.json` sets
  `"publish": false`):** enforces H1 `# @netscript/<name>` matching sibling `deno.json` `name`,
  non-empty JSR tagline `<= 250` UTF-8 bytes, opener `<= 60` words, `## Install` containing
  `deno add jsr:@netscript/<name>` with no numeric version pin, `## Quick example` or
  `## Quick start` with a closed fenced code block, `## Permissions` or `## Required permissions`
  with non-empty body (`F-9`), `## Docs` or `## Documentation` with at least one Markdown link,
  and zero raw `docs/site/` links or prose references.
- **Universal checks (publishable and internal workspace READMEs, including `publish: false`
  packages, `apps/*/README.md`, `tools/**/README.md`, and `resources/examples/*/README.md`):**
  rejects bare `#NNN` issue/PR leaks in prose, malformed GFM pipe tables (unclosed rows, invalid
  separators, column mismatches), and broken relative file links.
- **Advisory warning (non-blocking):** reports READMEs exceeding 2,500 words.
- **Paired docs gates:** `deno task docs:copy` (`F-21`, expanded to cover `apps/*/README.md`,
  `tools/**/README.md`, and `resources/examples/*/README.md`) and `deno task docs:readme-fences`
  (ratcheted to `0` failing READMEs and `0` type errors).

## Run-artifact retention and owner-controlled archival

Per `AGENTS.md` Operating Rule 7, `.llm/runs/**` directories remain tracked cross-agent context and
are never deleted automatically on PR merge. One universal retention policy applies across every
branch (`main`, `next`, and feature branches), enforced via `.llm/tools/maint/prune-runs.ts`
(`deno task maint:prune-runs`), which is read-only (dry-run) by default:

1. **Pinned (`.llm/runs/<run-id>/PINNED.md`):** directories carrying an explicit `PINNED.md` marker
   explaining why they are retained (for example RFC design seeds or major architectural references)
   are kept indefinitely and refused by `maint:prune-runs --apply`.
2. **RFC-cited:** directories cited by an active accepted or draft RFC under `rfcs/*.md` (excluding
   `rfcs/README.md` and `rfcs/0000-template.md`) are protected automatically and should also carry
   `PINNED.md`.
3. **30-day maximum (unpinned):** every unpinned run directory expires once its latest git commit
   timestamp exceeds **30 days** (`--max-age-days 30`), flagging it as an automatic prune candidate.
   Owners may also explicitly include smaller non-essential runs within the 30-day window in
   `--confirm-list` / `--confirm-file` when pruning a branch.

Running `maint:prune-runs --apply` requires an explicit owner-confirmed directory list
(`--confirm-list` or `--confirm-file`) and fails closed on any pinned directory, RFC-cited
directory, or directory with active working-tree inbound references anywhere in the repository
(immutable commit permalinks such as GitHub `/blob/<sha>/.llm/runs/...` URLs are allowed).

## Review checklist

- [ ] New tests live in required `ci.yml` once; no advisory workflow duplicates them (`AP-29`).
- [ ] Transitional migration/shim tests carry `@sunset <semver|#issue>` (`AP-30`).
- [ ] Workflow edits pass `deno task check:ci-workflows` and register policy in
      `ci-workflow-policy.json` (`AP-28`, `AP-32`, `F-23`).
- [ ] Gate-owned JSON baselines route to their owning gate in `ci-classify-changes.ts` (`AP-33`).
- [ ] Executable code/tests have zero `.llm/runs/` dependencies (`AP-34`, `F-22`).
- [ ] `.llm/runs/**` additions pass `deno task check:run-artifacts` (`F-24`); no `.llm/runs/**`
      directories are deleted without explicit owner confirmation.
- [ ] Workspace READMEs pass `deno task docs:readme:check` (`F-25`), `deno task docs:copy`
      (`F-21`), and `deno task docs:readme-fences` (`AP-35`, `F-9`).
