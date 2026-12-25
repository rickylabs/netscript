---
rfc: 0000
title: Harness Run-Artifact Retention and Archival Policy
status: Draft
authors: ["@rickylabs"]
created: 2026-12-25
tracking-issue: TBD
target-milestone: Docs & Quality
---

# Harness Run-Artifact Retention and Archival Policy

## Summary

Establish a single, deterministic retention and owner-controlled pruning policy for `.llm/runs/**`
and loose `.llm/2026-*.md` notes: **retain unpinned run directories for at most 30 days, unless
explicitly pinned via `.llm/runs/<run-id>/PINNED.md`** (or actively cited by an RFC under
`rfcs/*.md`). Pair the policy with an unconditional CI prevention gate (`F-24`) and a dry-run-first
maintainer utility (`maint:prune-runs`), resolving open architecture debt
**`RUN-ARTIFACT-ARCHIVAL-POLICY`** (`rfcs/README.md` and
`.llm/harness/debt/arch-debt.md:1956-1973`).

## Motivation

`.llm/runs/**` is intentional, tracked cross-agent provenance (`AGENTS.md` Operating Rule 7), not
untracked scratch. The historical debt entry at `.llm/harness/debt/arch-debt.md:1956-1973` named
`.llm/tmp/run/`, which today has zero tracked files after tracked run provenance moved to
`.llm/runs/**`. Without a retention window, size caps, or a pruning workflow, `.llm/runs/**` grew
on `origin/next` (`8ce865057`, 2026-12-25) to:

- **253 top-level run directories**, **9,453 tracked files**, and **155.09 MiB** in the working
  tree (**156 directories / 145.32 MiB** older than 30 days).
- **50.29 MiB** of raw `.png` screenshots and **3.54 MiB** of `.webp` captures.
- **26.77 MiB** of raw `.jsonl` session/transport logs and **7.20 MiB** of `.json.gz` dumps.
- **7.27 MiB** of compiled Go ELF binaries committed under
  `.llm/runs/claude-harness-profile-rfc-benchmark-shzhgv--polyglot-protocol-rfc/bench/spikes/k{1,4,5}/bin/`.
- **19 test modules** (`3,170 LOC`), of which **10** execute directly in CI test shards (19 total
  via fixture bridges, decoupled in PR `#3309`).
- **22 loose closeout notes** (`.llm/2026-*.md`) sitting outside `.llm/runs/`.

Unbounded run growth inflates every clone, worktree, grep, and CI checkout, and caused live test
coupling (`tools/figma-plugin/tests/round-trip_test.ts:42` and
`packages/database-drizzle/tests/verify-browser.ts:5-10`, decoupled in PR `#3309`). At the same
time, blind bulk deletion would destroy RFC provenance and break active inbound references:
**20 distinct existing run directories** are cited across `rfcs/*.md` (15 by accepted RFCs, 5 by
draft RFCs), and open `arch-debt.md` entries cite historical run directories that must be
retargeted to pinned git commit SHAs before pruning.

## Guide-level explanation

This policy applies **one universal rule everywhere** across every branch (`main`, `next`, and
feature trains), separating **ongoing prevention** (`F-24`) from **owner-approved pruning**
(`maint:prune-runs`):

1. **What may be committed into `.llm/runs/<run-id>/` going forward (`F-24`):**
   - Structured markdown plans, research notes, evaluator verdicts, worklogs, drift logs,
     `PINNED.md` markers, and compact JSON receipts (`<= 500 KiB` per file; `.jsonl`/`.json.gz`
     `<= 200 KiB`; `.png`/`.webp` `<= 100 KiB`).
   - **Never** commit compiled executables/binaries (ELF, Mach-O, PE, `.wasm`), raw multi-megabyte
     logs, full-page uncompressed screenshots, or executable test modules (`*_test.ts`, `*.test.ts`,
     `*_test.tsx`, `*.test.tsx`) into `.llm/runs/`.
   - **Never** add new loose `.md` closeout notes directly at `.llm/*.md` (keep run notes inside
     `.llm/runs/<run-id>/`).
   - **Never** import or read `.llm/runs/**` from code or tests under `packages/`, `plugins/`,
     `apps/`, or `tools/` (enforced by `F-22`).
2. **Retention rule (30-day maximum unless pinned):**
   - **Pinned (`PINNED.md`):** Place a short `.llm/runs/<run-id>/PINNED.md` file stating the reason
     and owning RFC/milestone to retain a run directory indefinitely (for example RFC design seeds,
     major architectural plans, or benchmark provenance).
   - **RFC-protected:** Any run directory cited by an accepted or draft RFC under `rfcs/*.md` is
     protected from deletion automatically (and should also carry `PINNED.md` so retention intent
     is visible directly inside the directory).
   - **Unpinned (30-day maximum):** Every unpinned run directory expires once its latest git commit
     timestamp exceeds **30 days** (`ageDays > 30`), becoming an automatic prune candidate in
     `maint:prune-runs`. Owners may also explicitly include smaller non-essential runs within the
     30-day window in `--confirm-list` when pruning a branch ahead of cutover.
3. **Owner-controlled execution (`maint:prune-runs`):**
   - Run `deno task maint:prune-runs --pretty` (dry-run by default) to inspect pinned,
     active-window (`<= 30d`), and expired (`> 30d`) directories, byte totals, loose `.llm/*.md`
     notes, and active inbound references across the repository.
   - Pruning never runs automatically in CI. Mutation requires `--apply` plus an explicit
     owner-confirmed list (`--confirm-list` or `--confirm-file`) and fails closed on any pinned
     directory, RFC-cited directory, or un-retargeted active inbound reference.
   - Full git history preserves every pruned file forever at its pre-prune commit SHA.

## Reference-level explanation

### 1. Deterministic Classification Rule

For every directory `d` in `.llm/runs/`:

1. **Pinned:** `.llm/runs/<d>/PINNED.md` exists → `status: 'pinned'`, `pruneCandidate: false`.
   Refused by `--apply`.
2. **RFC-cited:** `d` is cited in any `rfcs/*.md` file (excluding `rfcs/README.md` and
   `rfcs/0000-template.md`) → `status: 'rfc-cited'`, `pruneCandidate: false`. Refused by `--apply`.
3. **Expired (`> 30` days):** latest git commit timestamp touching `.llm/runs/<d>` (falling back
   to filesystem mtime in non-git fixtures) is more than `maxAgeDays` (default `30`) days before
   `now` → `status: 'expired'`, `pruneCandidate: true`.
4. **Active window (`<= 30` days):** unpinned directory modified within `maxAgeDays` →
   `status: 'active-window'`, `pruneCandidate: false` (still prunable if explicitly named in
   `--confirm-list` / `--confirm-file` with zero active inbound references).

`maint:prune-runs` computes exact directory counts, file counts, ages, pin status, RFC citations,
and inbound references live from the repository tree so the report never drifts.

### 2. Unconditional CI Prevention Gate (`F-24`)

Add `.llm/tools/fitness/check-run-artifacts.ts` wired **unconditionally** into required
`ci.yml:quality` (like `release:preflight`), because `.llm/runs/**` returns `NONE` in
`ci-classify-changes.ts` and `code-quality.yml` excludes `.llm/runs/**`:

- **Base-diff resolution under shallow checkout:**
  - On `pull_request`: resolve base SHA from `GITHUB_BASE_SHA` / `github.event.pull_request.base.sha`
    by running `git fetch --no-tags --depth=1 origin <baseSha>` if the commit is absent locally;
    fail closed if base resolution fails so a broken fetch never silently skips `F-24`.
  - On `push` / tag: fetch depth 2 (`git fetch --no-tags --depth=2`) and diff `HEAD~1..HEAD` (skip
    diff mode with an explicit notice only on a single-commit root repo).
  - `--all` mode scans every tracked file under `.llm/runs/**` for maintenance audits.
- **Added vs. modified file rules:**
  - **Added files under `.llm/runs/**`:** fail on (1) compiled binaries (magic bytes `\x7fELF`,
    Mach-O, PE `MZ`, `\0asm`, or `.exe`/`.dll`/`.so`/`.dylib`/`.wasm`), (2) size > `500 KiB`,
    (3) `.png`/`.webp`/`.jpg`/`.jpeg`/`.gif`/`.mp4` > `100 KiB`, (4) `.jsonl`/`.json.gz`/`.jsonl.txt`
    > `200 KiB`, (5) new test files whose file basename matches `(?:^test|[._]test)\.[cm]?[jt]sx?$`.
  - **Modified pre-existing files under `.llm/runs/**`:** fail **only if** the file becomes a
    binary, becomes a test module, or **increases in byte size** while above cap (preventing small
    edits to an old run artifact from breaking unrelated PRs).
  - **Loose root `.llm/*.md` notes:** fail on any **newly added** `.md` file directly under `.llm/`
    other than `.llm/README.md`.

### 3. Maintainer Utility (`maint:prune-runs`)

`.llm/tools/maint/prune-runs.ts` (`deno task maint:prune-runs`):

- **Dry-run by default:** classifies every `.llm/runs/*` directory via §1 (`--max-age-days 30`
  default), lists loose `.llm/*.md` notes, computes exact byte totals, and runs a **full-repository
  inbound reference scan** across all tracked text files (including `deno.json`, `AGENTS.md`,
  `packages/`, `plugins/`, `apps/`, `tools/`, `docs/`, `rfcs/`, `.github/`, `.agents/`,
  `.llm/tools/`, `.llm/harness/`, and retained `.llm/runs/*`).
- **Immutable commit permalink exemption:** references already retargeted to a pinned git commit
  permalink (such as `https://github.com/rickylabs/netscript/blob/<40-hex-sha>/.llm/runs/...`) do
  not count as active working-tree inbound references.
- **Dangling reference policy:** Pre-existing references to already-deleted directories are
  reported as informational warnings (`danglingRefs`) and do **not** block pruning unrelated
  existing directories. Pruning any **currently existing** directory with an active working-tree
  inbound reference fails closed until that reference is retargeted.
- **Explicit owner confirmation:** `--apply` requires `--confirm-list` or `--confirm-file` and
  refuses any pinned directory (`PINNED.md`), any RFC-cited directory, or any directory with
  un-retargeted active inbound references.

### 4. Alignment with `AGENTS.md` Operating Rule 7

`AGENTS.md` Operating Rule 7 and `.agents/skills/netscript-harness/SKILL.md` are amended in Wave 5
to record the 30-day maximum retention window and explicit `.llm/runs/<run-id>/PINNED.md` marker
while preserving the core Rule 7 invariants: active run directories remain tracked cross-agent
context (never stripped, untracked, or redacted automatically on PR merge), secrets/tokens are
never committed, and deletion remains owner-controlled via `maint:prune-runs --apply`.

### 5. Debt Registry Reconciliation

Rescope `.llm/harness/debt/arch-debt.md` (`RUN-ARTIFACT-ARCHIVAL-POLICY`) from historical
`.llm/tmp/run/` to `.llm/runs/**`, link this RFC, and close the debt entry once `F-24` and the
Wave 5 owner-approved prune land.

## Drawbacks

- Requires retargeting active `arch-debt.md` and README citations for pruned directories to
  immutable git commit permalinks before pruning.
- Existing pre-policy `.llm/runs/**` files remain in git object history (only working-tree and
  shallow-clone weight drops; history rewriting is explicitly out of scope).
- Agents capturing visual evidence during a run must store full-resolution screenshots in
  untracked `.llm/tmp/` or PR attachments rather than committing multi-megabyte PNGs to
  `.llm/runs/**`.

## Rationale and alternatives

- **Alternative 1: Complex multi-tier prefix heuristics and release-count windows.** Rejected by
  the maintainer in favor of one uniform rule across all branches: max 30 days unless explicitly
  pinned via `PINNED.md`. Prefix-only heuristics misclassify dated or custom-named runs, whereas an
  explicit `PINNED.md` file makes retention intent self-documenting and unambiguous.
- **Alternative 2: Move `.llm/runs/**` to a separate branch or external storage.** Rejected for
  active runs because harness handoffs rely on atomic co-versioning of plans, evaluations, and code
  in one PR diff.
- **Alternative 3: Auto-delete `.llm/runs/**` on PR merge.** Rejected because it disrupts
  multi-slice programs and destroys RFC provenance before pinning.
- **Chosen design (30-day max + explicit `PINNED.md` + unconditional `F-24` + `maint:prune-runs`):**
  One simple rule everywhere, zero ambiguity about what stays long-term, and immediate working-tree
  reduction of >85% on Wave 5 while preserving all RFC and major architectural provenance.

## Breaking changes and migration

No public `@netscript/*` API breaking changes.

Migration sequence:

1. **Wave 0 (`#3309`):** Decouple `tools/figma-plugin/tests/round-trip_test.ts` and
   `packages/database-drizzle/tests/verify-browser.ts` from `.llm/runs/**` and exclude
   `.llm/runs/` from bulk `deno task test` and CI shard discovery while preserving explicit CLI
   paths (RFC 0019 `effect-parity_test.ts`).
2. **Wave 3 (`#3316`):** Ship unconditional `F-24` (`check-run-artifacts.ts`) and baseline
   `maint:prune-runs`.
3. **Wave 5:** Upgrade `maint:prune-runs` to the 30-day + `PINNED.md` policy, amend `AGENTS.md`
   Rule 7 and Doctrine Ch. 13, pin retained RFC and major architectural runs with `PINNED.md`,
   retarget active inbound citations to pinned commit SHAs, remove the 3 committed Go ELF binaries
   (`7.27 MiB`) inside the pinned polyglot benchmark run, delete the 22 loose `.llm/2026-*.md`
   notes, and execute the owner-approved Wave 5 prune.

## Prior art

- `AGENTS.md` Operating Rule 7 (tracked cross-agent context, owner-controlled retention).
- `rfcs/README.md` (`RUN-ARTIFACT-ARCHIVAL-POLICY` mapping table).
- `.llm/tools/maint/teardown/` (dry-run by default, explicit `--apply` for proven-owned cleanup).

## Unresolved questions

None. Retention window (30 days), explicit pin mechanism (`PINNED.md`), F-24 binary/size caps, and
Wave 5 prune scope are confirmed by the repository owner.

## Future possibilities

- Optional GitHub Release attachment export inside `maint:prune-runs` to archive pruned release
  orchestration bundles alongside the git tag.
- Automated `arch-debt.md` citation check warning when a new debt entry links to an unpinned run
  path instead of an issue or pinned commit SHA.
