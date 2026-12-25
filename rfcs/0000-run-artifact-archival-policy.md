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

Establish a deterministic three-tier retention and owner-controlled whole-directory pruning policy
for `.llm/runs/**` and loose `.llm/2026-*.md` notes, paired with an unconditional CI prevention
gate (`F-24`) and a dry-run-first maintainer utility (`maint:prune-runs`), resolving open
architecture debt **`RUN-ARTIFACT-ARCHIVAL-POLICY`** (`rfcs/README.md` and
`.llm/harness/debt/arch-debt.md:1956-1973`).

## Motivation

`.llm/runs/**` is intentional, tracked cross-agent provenance (`AGENTS.md` Operating Rule 7), not
untracked scratch. The historical debt entry at `.llm/harness/debt/arch-debt.md:1956-1973` named
`.llm/tmp/run/`, which today has zero tracked files after tracked run provenance moved to
`.llm/runs/**`. Without retention tiers, size caps, or a release-cut pruning workflow, `.llm/runs/**`
grew on `origin/next` (`8ce865057`, 2026-12-25) to:

- **253 top-level run directories**, **9,453 tracked files**, and **155.09 MiB** in the working
  tree.
- **50.29 MiB** of raw `.png` screenshots and **3.54 MiB** of `.webp` captures.
- **26.77 MiB** of raw `.jsonl` session/transport logs and **7.20 MiB** of `.json.gz` dumps.
- **7.27 MiB** of compiled Go ELF binaries committed under
  `.llm/runs/claude-harness-profile-rfc-benchmark-shzhgv--polyglot-protocol-rfc/bench/spikes/k{1,4,5}/bin/`.
- **19 test modules** (`3,170 LOC`), of which **10** execute directly in CI test shards (19 total
  via fixture bridges, pending decoupling in PR `#3309`).
- **22 loose closeout notes** (`.llm/2026-*.md`) sitting outside `.llm/runs/`.

Unbounded run growth inflates every clone, worktree, grep, and CI checkout, and caused live test
coupling (`tools/figma-plugin/tests/round-trip_test.ts:42` and
`packages/database-drizzle/tests/verify-browser.ts:5-10`, decoupling pending in PR `#3309`). At the
same time, blind bulk deletion would destroy RFC provenance and break active inbound references:
**20 distinct existing run directories** are cited across `rfcs/*.md` (15 by accepted RFCs, 5 by
draft RFCs), and **36 open `arch-debt.md` entries** (excluding closed/resolved/superseded) cite
**32 distinct run directories** (26 existing on disk, 6 already dangling; 33 distinct / 7 dangling
across all entries including closed).

## Guide-level explanation

This policy separates **ongoing prevention** (blocking new bloat unconditionally in every PR) from
**owner-approved archival** (whole-directory pruning after stable releases):

1. **What may be committed into `.llm/runs/<run-id>/` going forward (`F-24`):**
   - Structured markdown plans, research notes, evaluator verdicts, worklogs, drift logs, and
     compact JSON receipts (`<= 500 KiB` per file; `.jsonl`/`.json.gz` `<= 200 KiB`; `.png`/`.webp`
     `<= 100 KiB`).
   - **Never** commit compiled executables/binaries (ELF, Mach-O, PE, `.wasm`), raw multi-megabyte
     logs, full-page uncompressed screenshots, or executable test modules (`*_test.ts`, `*.test.ts`,
     `*_test.tsx`, `*.test.tsx`) into `.llm/runs/`.
   - **Never** add new loose `.md` closeout notes directly at `.llm/*.md` (keep run notes inside
     `.llm/runs/<run-id>/`).
   - **Never** import or read `.llm/runs/**` from code or tests under `packages/`, `plugins/`,
     `apps/`, or `tools/` (enforced by `F-22`).
2. **How historical runs are classified (strict precedence; unmatched defaults to KEEP):**
   - **Tier 1 (Long-Term Keep):** Any run cited by an accepted or draft RFC, or matching RFC/arch
     naming (`^(rfc-|arch-)|-rfc($|-)`). Always kept.
   - **Tier 2 (Program / Release-Window Keep + Unmatched Default-Keep):** Release orchestrations,
     plans, epics, waves, features, design programs, roadmaps, and **every directory not matched by
     an explicit Tier 3 rule**. Retained across active milestones and the last 2 stable releases;
     superseded release orchestrations older than 2 stable cuts (`release-0.0.7*`) become eligible
     for whole-directory pruning.
   - **Tier 3 (Routine Slices):** Explicit prefixes (`orch-divybot-*`, `fix-*`, `chore-*`,
     `docs-*`, `ci-*`, `test-*`, `refactor-*`, `perf-*`) with **no** RFC citation. Eligible for
     owner-selected whole-directory pruning on the next stable release cut.
3. **Owner-controlled execution (`maint:prune-runs`):**
   - After a stable release cut, the maintainer runs `deno task maint:prune-runs --dry-run` to
     generate the exact candidate manifest, byte totals, and full-repo inbound citation report.
   - Pruning never runs automatically in CI. Mutation requires explicit owner approval, inbound
     reference retargeting to pinned git commit SHAs, and `--apply --confirm-list <manifest>`.
   - Full git history preserves every pruned file forever at its merge/release commit SHA.

## Reference-level explanation

### 1. Deterministic Classification Rule and Verified Baseline (`origin/next` at `8ce865057`)

Precedence is evaluated top-to-bottom for every directory `d` in `.llm/runs/`:

1. **Citation-first → Tier 1:** `d` is cited in any `rfcs/*.md` file (accepted or draft, excluding
   `rfcs/README.md` and `rfcs/0000-template.md`).
2. **RFC/Arch pattern → Tier 1:** `d` matches `/^(rfc-|arch-)|-rfc($|-)/`.
3. **Program/Release pattern → Tier 2:** `d` matches
   `/^(release-|plan-|epic-|wave-|feat-|design-|roadmap-)/`.
4. **Routine slice pattern → Tier 3:** `d` matches
   `/^(orch-divybot-|fix-|chore-|docs-|ci-|test-|refactor-|perf-)/`.
5. **Unmatched fallback → Tier 2 (KEEP):** Any remaining directory (for example active milestone
   slices `2026-12-16-fresh3-*`) defaults to **KEEP** unless explicitly listed by the owner.

Running this exact algorithm against `origin/next` (`8ce865057`) reproduces the corpus to the file:

| Tier | Rule | Dirs | Files | Size (MiB) | Notes |
| --- | --- | ---: | ---: | ---: | --- |
| **Tier 1 (Long-Term Keep)** | Cited in any accepted (15) or draft (5) RFC, OR matches `^(rfc-\|arch-)\|-rfc($\|-)` | **48** | 1,274 | **28.00** | Includes `plan-frontend-contrib--seed` & `plan-devtools-contribution--seed` (RFC 0010), `2026-12-16-service-production-defaults` (RFC 0023), `rfc-0019-w0`/`w10`, and all 5 draft-RFC benchmark runs |
| **Tier 2 (Matched Program / Release)** | Matches `^(release-\|plan-\|epic-\|wave-\|feat-\|design-\|roadmap-)` (not Tier 1) | **31** | 1,595 | **43.61** | Includes 2 superseded `release-0.0.7*` dirs (**19.33 MiB**) eligible for whole-dir pruning after retargeting open debt ref on `release-0.0.7-internals--orchestration` |
| **Tier 2 (Unmatched Default-Keep)** | No explicit Tier 1/2/3 match | **41** | 505 | **3.92** | Active dated slices (`2026-12-16-fresh3-*`, etc.); preserved by default |
| **Tier 3 (Routine Slices)** | Matches `^(orch-divybot-\|fix-\|chore-\|docs-\|ci-\|test-\|refactor-\|perf-)` (not Tier 1) | **133** | 6,079 | **79.56** | **20** dirs cited by open `arch-debt.md` entries (must retarget before pruning) |
| **TOTAL** | All `.llm/runs/*` directories | **253** | **9,453** | **155.09** | Plus 22 loose `.llm/2026-*.md` files (31.05 KiB) |

**Verified working-tree reduction:**
- **Whole-directory pruning only (default mode; preserves `AGENTS.md` Rule 7 without amendment):** Tier 3
  (`133` dirs, `79.56 MiB`) + superseded `release-0.0.7*` (`2` dirs, `19.33 MiB`) = **135 dirs,
  `98.88 MiB` (`63.8%` of `155.09 MiB`)**.
- **Optional `--compact` mode (only if owner separately approves per-file stripping and amends Rule
  7, see §4):** stripping oversized binaries/media/logs inside retained Tier 1 (`7.65 MiB`,
  including `7.27 MiB` of Go ELF binaries under `bench/spikes/k{1,4,5}/bin/`) and remaining Tier 2
  (`8.40 MiB`) reclaims an additional `16.05 MiB`, totaling **`114.94 MiB` (`74.1%`)**.

`maint:prune-runs --dry-run` computes this table live from the repository tree and emits the exact
checked-in/confirmable directory list so the table never drifts from the tool.

### 2. Unconditional CI Prevention Gate (`F-24`)

Add `.llm/tools/fitness/check-run-artifacts.ts` wired **unconditionally** into required
`ci.yml:quality` (like `release:preflight` at `ci.yml:406-408`), because `.llm/runs/**` returns
`NONE` in `ci-classify-changes.ts:301-304` and `code-quality.yml` excludes `.llm/runs/**`:

- **Base-diff resolution under shallow checkout (`ci.yml:396-397`):**
  - On `pull_request`: resolve base SHA from `GITHUB_BASE_SHA` / `github.event.pull_request.base.sha`
    by running `git fetch --no-tags --depth=1 origin <baseSha>` if the commit is absent locally;
    fail closed if base resolution fails so a broken fetch never silently skips `F-24`.
  - On `push` / tag: fetch depth 2 (`git fetch --no-tags --depth=2`) and diff `HEAD~1..HEAD` (skip
    diff mode with an explicit notice only on a single-commit root repo).
  - `--all` mode scans every tracked file under `.llm/runs/**` for release-cut audits.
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

Add `.llm/tools/maint/prune-runs.ts` exposed as `deno task maint:prune-runs`:

- **Dry-run by default:** classifies all `.llm/runs/*` dirs via §1's exact rules, lists loose
  `.llm/2026-*.md`, computes exact byte totals, and runs a **full-repository inbound reference
  scan** across:
  - `deno.json` (e.g., `deno.json:15` names `.llm/runs/rfc-0019-w0/graph_test.ts`),
  - `packages/`, `plugins/`, `apps/`, `tools/`, `docs/`,
  - `rfcs/` (both **accepted** and **draft** RFCs),
  - `.github/`, `.agents/`, `.llm/tools/`, `.llm/harness/` (all files, including `arch-debt.md`),
  - and **retained** `.llm/runs/*` directories outside the candidate prune set.
- **Dangling reference policy:** Pre-existing references to already-deleted directories (currently
  6 directories across open `arch-debt.md` entries, 7 across all entries including closed
  `fix-1022-plugin-doctor-truth--codex`) are reported as warnings (`dangling`) and do **not** block
  pruning unrelated existing directories. Pruning any **currently existing** directory with an
  active inbound reference in any scanned root fails closed until that reference is retargeted.
- **Explicit owner confirmation:** `--apply` requires `--confirm-list <manifest-file>` listing the
  exact owner-approved directory names (and optional `.llm/2026-*.md` filenames) and refuses any
  mismatch or un-retargeted inbound reference.
- **Inbound-reference retargeting format:** Before pruning a cited directory, update the citation
  to the immutable git permalink at the parent commit SHA (for example,
  `git show <commit>:.llm/runs/<run-id>/<file>` or GitHub blob URL at `<commit>`).

### 4. Alignment with `AGENTS.md` Operating Rule 7 and Optional `--compact` Mode

`AGENTS.md` Operating Rule 7 and `.agents/skills/netscript-harness/SKILL.md:55-57` govern run
lifecycle per run directory: delete only runs the owner explicitly selects after a stable release,
preserve all other runs, and do not strip files inside retained runs without explicit owner
selection.

- **Default whole-directory pruning (`maint:prune-runs --apply --confirm-list <dirs>`):** operates
  strictly on whole owner-selected directories after a stable release, honoring Rule 7 without
  amendment.
- **Optional per-file compaction (`--compact --confirm-files <files>`):** strips specific
  owner-approved binaries/media/logs inside retained Tier 1/2 runs (for example the `7.27 MiB` Go
  ELF binaries under `bench/spikes/k{1,4,5}/bin/`). `--compact` must enforce the same full-repo
  inbound-reference check at the **file** path level and requires a companion amendment to
  `AGENTS.md` Operating Rule 7 and `.agents/skills/netscript-harness/SKILL.md:55-57` before use.

### 5. Debt Registry Reconciliation

Upon acceptance of this RFC, rescope `.llm/harness/debt/arch-debt.md:1956-1973`
(`RUN-ARTIFACT-ARCHIVAL-POLICY`) from historical `.llm/tmp/run/` to `.llm/runs/**`, link the
numbered RFC, and close the debt entry once `F-24` and the first owner-approved release-cut prune
complete.

## Drawbacks

- Requires retargeting 20 existing Tier 3 open `arch-debt.md` citations (plus 1 Tier 2 citation on
  `release-0.0.7-internals--orchestration`) to pinned commit SHAs before pruning those directories.
- Existing pre-policy `.llm/runs/**` files remain in git object history (only working-tree and
  shallow-clone weight drops; history rewriting is explicitly out of scope).
- Agents capturing visual evidence during a run must store full-resolution screenshots in
  untracked `.llm/tmp/` or PR attachments rather than committing multi-megabyte PNGs to
  `.llm/runs/**`.

## Rationale and alternatives

- **Alternative 1: Move `.llm/runs/**` to a separate branch or external storage.** Rejected for
  active runs because harness handoffs rely on atomic co-versioning of plans, evaluations, and code
  in one PR diff.
- **Alternative 2: Auto-delete `.llm/runs/**` on PR merge.** Rejected because it violates
  `AGENTS.md` Rule 7, disrupts multi-slice programs, and destroys RFC provenance before release.
- **Alternative 3: Keep everything indefinitely.** Rejected because 155.09 MiB and 9,453 files
  accumulated in ~6 months, including 7.27 MiB of compiled ELF binaries and 53.8 MiB of raw images.
- **Chosen design (citation-first 3-tier classification + unconditional `F-24` + whole-directory
  `maint:prune-runs`):** Preserves active cross-agent workflows, all 20 RFC-cited provenance trees,
  and Rule 7 semantics while halting new bloat immediately and reclaiming 98.88 MiB (63.8%) safely
  via whole-directory pruning (or 114.94 MiB / 74.1% with optional owner-approved `--compact`).

## Breaking changes and migration

No public `@netscript/*` API breaking changes.

Migration sequence:

1. **Wave 0 (prerequisite, pending PR `#3309`):** Decouple `tools/figma-plugin/tests/round-trip_test.ts`
   and `packages/database-drizzle/tests/verify-browser.ts` from `.llm/runs/**` and exclude
   `.llm/runs/` from bulk `deno task test` and CI shard discovery while preserving explicit CLI
   paths (RFC 0019 `effect-parity_test.ts`).
2. **Wave 3:** Ship unconditional `F-24` (diff-gated for new commits under `.llm/runs/**` and root
   `.llm/*.md`) and `maint:prune-runs` (dry-run default).
3. **Wave 5 (owner-gated):** After this RFC is accepted and the next stable release cuts, retarget
   active inbound citations to pinned commit SHAs and run `maint:prune-runs --apply --confirm-list`
   strictly on the owner-approved list (and optionally `--compact --confirm-files` if Rule 7 is
   amended to permit per-file binary/media stripping inside retained runs).

## Prior art

- `AGENTS.md` Operating Rule 7 (tracked cross-agent context, owner-controlled post-release cleanup).
- `rfcs/README.md` (`RUN-ARTIFACT-ARCHIVAL-POLICY` mapping table).
- `.llm/tools/maint/teardown/` (dry-run by default, explicit `--apply` for proven-owned cleanup).

## Unresolved questions

1. Should Tier 2 retain the last **2** stable release orchestrations (default proposal) or **1**?
2. Should `F-24`'s `.png`/`.webp` cap be `100 KiB` (thumbnails/PR attachments) or `250 KiB`?
3. Should the maintainer approve amending `AGENTS.md` Rule 7 to enable opt-in `--compact` for
   removing the `7.27 MiB` Go ELF binaries inside retained Tier 1 benchmark runs, or keep policy
   strictly whole-directory only?
4. Confirm RFC 0019's `rfc-0019-w0` and `rfc-0019-w10` directories remain in Tier 1 (required open
   until `0.1.0` cutover per RFC 0019 line 993).

## Future possibilities

- Optional GitHub Release attachment export inside `maint:prune-runs` to archive pruned release
  orchestration bundles alongside the git tag.
- Automated `arch-debt.md` citation check warning when a new debt entry links to a Tier 3 run path
  instead of an issue or pinned commit SHA.
