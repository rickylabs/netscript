---
rfc: 0025
title: A shared next branch and pinned JSR prereleases
status: Accepted
authors: ["@rickylabs"]
created: 2026-12-16
updated: 2026-12-17
tracking-issue: https://github.com/rickylabs/netscript/issues/2983
target-milestone: Backlog / Triage
---

# A shared `next` branch and pinned JSR prereleases

## Summary

Keep `main` open for stable releases and `-canary.N` early-adopter cuts. Integrate `0.1.0` breaking
pillars (Fresh 3, Drizzle v1, Hono v5, and oRPC 2.0) independently on protected `next` via
`next-<feature>` branches, graduating previews strictly through **`0.1.0-alpha.N` →
`0.1.0-beta.N` → `0.1.0-rc.N` → `0.1.0`** (with `0.1.0-rc.N.canary.M` available between RCs for
targeted downstream consumer pins). Publish every workspace package at one exact version with exact
emitted sibling requirements so consumers can reproduce any preview or stable `0.1.x` build after
later releases ship.

## Motivation

[Issue #2910](https://github.com/rickylabs/netscript/issues/2910) reported 189 modules from
`canary.4` despite pinning CLI `0.0.12-canary.3`. Repeating the check on December 16 with Deno 2.9.8
yielded 1,370 NetScript modules at `canary.3` and **189 from nine packages at `canary.6`**:

```sh
printf '{}\n' > deno.json
v=0.0.12-canary.3
cli="jsr:@netscript/cli@$v"
deno info --json --no-lock --config deno.json "$cli" > graph.json
deno install --lockfile-only --entrypoint "$cli"
deno info --json --frozen --config deno.json "$cli" > frozen.json
```

Both graphs contained the 189 later modules, and frozen resolution faithfully reproduced the mixed
lock. Meanwhile, the [generated MCP launcher](../packages/cli/src/public/features/agent/init/init-agent.ts)
still writes `--no-lock`, bypassing even a valid consumer lock.

On the `0.1.0` train, the blast radius is strictly worse than on `0.0.x`: Deno's workspace publish
fallback emits caret (`^`) ranges for bare sibling imports. On `0.0.x`, `^0.0.12-*` is
patch-bounded (`<0.0.13`). On `0.1.0`, a caret crosses **both prerelease stages and the
prerelease→stable boundary**, and remains unpinned on `0.1.0` stable itself (verified with
`@std/semver@1.0.8`):

| Emitted caret requirement | Versions admitted (including self) |
| --- | --- |
| `^0.0.12-canary.3` | `0.0.12-canary.3`, `0.0.12-canary.6` (bounded `<0.0.13`) |
| `^0.1.0-alpha.1` | `alpha.1`, `alpha.2`, `alpha.7`, `alpha.8`, `beta.1`, `rc.1`, `rc.1.canary.1`, `rc.2`, **`0.1.0`, `0.1.1`, `0.1.5`** |
| `^0.1.0-alpha.7` | `alpha.7`, `alpha.8`, `beta.1`, `rc.1`, `rc.1.canary.1`, `rc.2`, **`0.1.0`, `0.1.1`, `0.1.5`** |
| `^0.1.0-rc.1` | `rc.1`, `rc.1.canary.1`, `rc.2`, **`0.1.0`, `0.1.1`, `0.1.5`** |
| `^0.1.0-rc.1.canary.1` | `rc.1.canary.1`, `rc.2`, **`0.1.0`, `0.1.1`, `0.1.5`** |
| `^0.1.0` (stable) | **`0.1.0`, `0.1.1`, `0.1.5`** |

Because `^0.1.0-alpha.7` admits `0.1.0` and `0.1.5`, exact sibling pinning — verified on the
**emitted `jsr` requirement strings**, not only staged manifests — is a **hard blocking
precondition for the first `0.1.0-alpha.1`**, and must apply whenever
**`major > 0 || minor > 0 || prerelease`** (every version whose caret is not patch-bounded) so
`0.1.0` and future `1.0.0` stable cuts never reintroduce `#2910` item 1.

## Guide-level explanation

### Branch topology and `0.1.0` pillars

| Source | PR base | What belongs here |
| --- | --- | --- |
| Ordinary fix / feature branch | `main` | Stable patches, `0.0.x-canary.N` improvements, urgent Prisma fixes |
| `next-fresh3` / `feat/fresh3-*` | `next` | [RFC 0017](0017-fresh3-unified-web-runtime.md) (`#2803`: Fresh 3 + Vite 8 + Nitro v3 + Preact 11) |
| `next-drizzle-v1` | `next` | [RFC 0019](0019-drizzle-v1-database-architecture.md) (`#2789`: Drizzle ORM & Kit v1) |
| `next-hono-v5` | `next` | Hono v5 integration scheduled for `0.1.0` (requires dedicated pillar RFC/tracking issue before `rc.1` cutover) |
| `next-orpc-v2` | `next` | oRPC 2.0 integration scheduled for `0.1.0` ([RFC 0012](0012-orpc-router-client-pipeline.md), [RFC 0013](0013-orpc-v2-readiness.md), [RFC 0015](0015-orpc-v2-tanstack-query-ssr.md), [RFC 0016](0016-orpc-v2-auto-mcp.md)) |
| Future `next-<feature>` | `next` | One independently reviewable breaking feature with its own acceptance criteria |

Start each feature from `next`. Record the base SHA, dependencies, migration, rollback, and tests in
each PR. Leave version bumps and publishing to release tooling. Document this branch exception in
[CONTRIBUTING](../CONTRIBUTING.md) and the [PR guide](../.agents/skills/netscript-pr/SKILL.md).
Use `Part of` for partial work; carry verified leaf closures through the final promotion PR to
`main` because [GitHub only auto-closes issues on merges to the default branch](https://docs.github.com/en/issues/tracking-your-work-with-issues/using-issues/linking-a-pull-request-to-an-issue).

Bring shared fixes and production improvements from `main` to `next` promptly via a reviewed
`main → next` sync PR that records the source SHA, resolves overlapping catalog/CLI/generated-asset
seams (preserving Fresh 3 S4's atomic catalog switch), regenerates locks and MCP barrels with the
pinned toolchain, and reruns both affected suites.

### Release trains and graduation ladder

- **`main` train (stable):** `X.Y.Z-canary.N` → `X.Y.Z` (early-adopter verification cuts on the
  stable release line).
- **`next` train (`0.1.0`, no standalone `-canary.N` stage):**
  **`0.1.0-alpha.N` → `0.1.0-beta.N` → `0.1.0-rc.N` → `0.1.0`**, with **`0.1.0-rc.N.canary.M`**
  between RCs:
  1. **`0.1.0-alpha.N`:** Breaking `next-<feature>` pillars landing incrementally on `next`.
  2. **`0.1.0-beta.N`:** Promoted once **1–2 downstream consumers** have migrated onto `next` without
     major issues.
  3. **`0.1.0-rc.N`:** Promoted once **every planned `next` feature branch is merged**; downstream
     consumers validate and any raised issues are fixed until stable.
  4. **`0.1.0-rc.N.canary.M` (inter-RC early pin):** Optional dot-separated cut between RCs
     (`0.1.0-rc.1 < 0.1.0-rc.1.canary.1 < 0.1.0-rc.2 < 0.1.0` in SemVer 2.0.0) so an individual
     downstream consumer can exact-pin a targeted fix before the next RC is cut.
  5. **`0.1.0`:** Promoted to `main` directly from a verified `0.1.0-rc.N` candidate without an
     extra `0.1.0-canary.N` hop.

### One preview release from start to finish

If one `next-<feature>` pillar is ready and another is not, keep the unready branch unmerged. If a
merged feature must be held back, revert it and its dependents via reviewed PR on `next` (including
catalog, locks, generated assets, and migrations), verify the diff and graph, and retest. Omitting a
package name from the manifest cannot remove shipped code; hold the cut if inseparable.

Once a reviewed `next` commit **S** qualifies, release preparation produces detached release commit
**R** (`S` as sole parent) tagged `preview-0.1.0-alpha.1` (illustrative). After JSR upload succeeds
and the receipt matches the tag manifest digest, consumers test with exact pins:

```sh
v=0.1.0-alpha.1
cli="jsr:@netscript/cli@$v"
deno run -A "$cli" init demo --db postgres --ci --yes
cd demo
deno run -A "$cli" plugin install worker --name workers --ci
deno run -A "$cli" agent init
deno run -A "$cli" plugin doctor
deno ci
deno info --json --frozen "$cli"
```

After `0.1.0-alpha.2` ships, reinstalling `0.1.0-alpha.1` must resolve **only** `0.1.0-alpha.1`
NetScript modules. To move to `0.1.0-beta.1`, `0.1.0-rc.1`, or `0.1.0-rc.1.canary.1`, move the CLI,
direct pins, and generated launchers together, run feature migrations (such as `netscript ui:migrate
preact11` and `fresh3`), regenerate plugin registries, and repeat frozen verification. Never select
a preview by implicit latest, branch name, `@next`, or caret/tilde range.

## Reference-level explanation

### Amendment to RFC 0019

Amend the branch and promotion source in
[RFC 0019's preview strategy](https://github.com/rickylabs/netscript/blob/e39d5eb60b90d7bbd59422ff5204988584f60179/rfcs/0019-drizzle-v1-database-architecture.md#L989-L993)
and its [W0 publication decision](https://github.com/rickylabs/netscript/blob/e39d5eb60b90d7bbd59422ff5204988584f60179/rfcs/0019-drizzle-v1-database-architecture.md#L1293).
Git cannot store `refs/heads/next` as both a branch and the prefix of `refs/heads/next/drizzle-v1`.
Drizzle develops on `next-drizzle-v1`; only reviewed integrated commits on `next` qualify for
preview or promotion.

[W0 #2790](https://github.com/rickylabs/netscript/issues/2790) under
[#2789](https://github.com/rickylabs/netscript/issues/2789) still freezes exact Drizzle and Kit
pins, OIDC publication order, and candidate evidence **before W1**. Preserve the database → Drizzle
adapter → dialects → dependent plugins ordering, and reconcile RFC 0019's inverted `CLI → MCP` tail:
`packages/cli/deno.json` and `packages/cli/src/**` import `@netscript/mcp` and `@netscript/mcp/docs`
(including [run-agent-mcp.ts](../packages/cli/src/public/features/agent/mcp/run-agent-mcp.ts)), so
**`@netscript/mcp` must publish before `@netscript/cli`**. Compute topological order from actual
package dependencies (including SDK and subpaths) across all publishable members and record the
correction in W0.

### Landed `next` protection & CI coverage (formerly Bootstrap)

The initial `next` protection and PR CI bootstrap is **already landed**:

- PR `#2997` (`main`) and PR `#3000` (`next`) added `next` to `pull_request.branches` in
  [ci.yml](../.github/workflows/ci.yml), [pr-metadata-gates.yml](../.github/workflows/pr-metadata-gates.yml),
  [fresh-ui-quality.yml](../.github/workflows/fresh-ui-quality.yml), and
  [pages.yml](../.github/workflows/pages.yml) alongside the five PR workflows that already admitted
  `next` (with no added push, deploy, tag, or publish triggers).
- GitHub ruleset `next-branch-protection` (ID `29725688`) is **`active`** on `refs/heads/next`,
  enforcing pull requests, linear history, no deletion or force push, and required status checks
  `quality`, `check-test`, and `deps-report` — matching `main`.
- Fresh 3 S1a–S8b (`#2990`, `#3017`, `#3020`, `#3021`, `#3019`, `#3023`) and the reviewed
  `main → next` sync (`#3022`, bringing `#2999`, `#2998`, `#3018`, `#2933`, and `#3002` onto `next`)
  have landed on protected `next`, bringing the publishable workspace set to **47 members** (adding
  `@netscript/fresh-runtime`; intentional exclusions: `packages/bench` and `packages/cli/e2e`).

**Residual standing obligations:**

1. Before merging any non-draft PR into `next`, verify fresh checks against the current head SHA and
   merge result (note: `deps-report` executes on PRs only with the `ci:full` label and otherwise
   reports `skipped`).
2. Whenever `next` moves across catalog, CLI, lock, or workflow files, re-verify open `next-<feature>`
   PRs against the updated base before merge.

### Candidate, allocator, and release commit

1. **Candidate nomination:** A maintainer nominates reviewed `next` SHA **S** after source, packaged
   consumer, and included feature tests pass. Moving `alpha → beta` requires 1–2 downstream consumer
   migrations without major issues; moving `beta → rc` requires all planned `0.1.0` pillars merged
   on `next`. Any source change requires fresh evidence.
2. **Preview version allocator (new / extended from [canary.ts](../.llm/tools/release/canary.ts)):**
   Today `canary.ts` hardcodes `CANARY_PRERELEASE_LABEL = 'canary'`, anchors train regexes on
   `${target}-canary.N`, and tags `v${version}`. It cannot allocate `0.1.0-alpha.N`, `0.1.0-beta.N`,
   `0.1.0-rc.N`, or `0.1.0-rc.N.canary.M`. Implement a parameterized preview allocator that:
   - Accepts stage `alpha` | `beta` | `rc` for a target core (e.g. `0.1.0`), or `rc-canary` for a
     specified `rc.N` base producing `0.1.0-rc.<N>.canary.<M>` (dot-separated, verified monotonically
     ordered by `@std/semver` and accepted by `parseSemver` in
     [bump-version.ts](../.llm/tools/deps/bump-version.ts)).
   - Starts at `1` or increments the maximum ordinal for that core and stage across all **47**
     publishable members (including yanked JSR versions and existing `preview-*` tags).
   - Tags previews exclusively as **`preview-<version>`** (never `v*` tags, including for
     `0.1.0-rc.N.canary.M`).
   - Checks [rolling quota](../.llm/tools/release/check-jsr-publish-budget.ts) for the entire
     47-member [publish set](../.llm/tools/release/preflight-release.ts) (`47` attempts per full
     cut) **with explicit pending-cut reservation** so concurrent `main` (`0.0.x`) and `next`
     (`0.1.0`) cuts cannot exhaust the shared 7-day `@netscript` scope quota mid-upload.
   - Stops on unknown inventory, insufficient reserved budget, or version/tag collision.
3. **Detached release commit R:** Extend [prepare-release.ts](../.llm/tools/release/prepare-release.ts)
   to create release commit **R** with **S** as its sole parent in a clean checkout, off both `main`
   and `next`. Permit only coordinated versions, exact imports, locks, and regenerated assets, docs,
   and MCP corpus. Reproduce R's tree deterministically before approval.
4. **Immutable tag manifest:** Point a protected annotated tag `preview-<version>` at **R** and
   store the immutable JSON manifest in the annotated tag message (so it can name **R** without
   hashing itself):

| Manifest field | Required value |
| --- | --- |
| Identity | Schema version, exact version, stage (`alpha`/`beta`/`rc`/`rc-canary`), tag, S, R, release tree, stable base, and previous qualified manifest digest if any |
| Scope | Included PRs, excluded features, reversions, migration notes, and source test evidence |
| Inputs | Trusted workflow revision, toolchain (`deno 2.9.8`), external preview pins, lock and generated asset hashes |
| Members | All **47** publishable package names, exact version, staged input digest, dependency edges, topological order (MCP before CLI), **plus explicit list of intentional exclusions** (`packages/bench`, `packages/cli/e2e`) |

5. **Append-only receipt archive & new provenance verifier:** Today
   [report-jsr-publish-outcome.ts](../.llm/tools/release/report-jsr-publish-outcome.ts) only checks
   whether each package name contains the target version string; it does **not** verify registry
   integrity or OIDC provenance, and Actions artifacts expire after 90 days. Before the first
   authorized upload:
   - Build a **new** registry integrity + OIDC provenance verifier (`verify-jsr-provenance.ts`) that
     checks every published member's tarball/manifest integrity and OIDC provenance claim against
     commit **R** and its publishing GitHub Actions run ID.
   - Archive append-only JSON receipts in a dedicated protected orphan branch
     (`refs/heads/release-receipts`, append-only via ruleset) keyed by tag object ID, manifest
     SHA-256, and run ID/attempt, storing uploaded/missing sets, per-member integrity and
     provenance verdicts, consumer graph/lock hashes, and E2E run verdict — preserving failed runs
     so only pins with matching passing receipts are recommended.

### Publication authority and separate preview workflow

Preview publication **cannot** reuse [publish.yml](../.github/workflows/publish.yml): `publish.yml`
unconditionally enforces [verify-canary-pair.ts](../.llm/tools/release/verify-canary-pair.ts)
(forbidden for previews), strips only a leading `v` (`${tag#v}` leaves a `preview-*` tag unchanged
and yields a non-semver version), and runs `gh release edit --prerelease=false --latest` (which
would hijack Latest). Likewise, neither `publish.yml` nor
[release-canary.yml](../.github/workflows/release-canary.yml) currently enforces ref allowlists,
job-scoped OIDC permissions, or GitHub `environment:` approvals — allowing arbitrary ref/tag
dispatches today.

Implement a **separate preview controller + preview publisher workflow pair** and harden the
existing `release-canary.yml` and `publish.yml` workflows with the same mandatory controls:

1. **Controller ref allowlist & trusted workflow match:** Preview controller runs only when
   `github.ref == 'refs/heads/main'` (rejects feature, PR, fork, and arbitrary refs fail-closed) and
   verifies that the workflow and privileged release helpers match the reviewed `main` revision
   recorded in the tag manifest before tagging.
2. **Publisher tag allowlist, immutability & pre-approval identity verification:** Protect
   `refs/tags/preview-*` against updates and deletion via ruleset. Preview publisher runs only on
   `refs/tags/preview-*`, derives `version="${tag#preview-}"`, resolves the annotated tag to its
   underlying commit (`refs/tags/preview-<version>^{commit}`), and asserts before approval/upload
   that repository, ref, dereferenced commit **R**, sole parent **S**, release tree, `parseSemver`,
   and annotated tag manifest all match. Creates no GitHub Release, no `v*` tag, no canary label,
   and no `release/canary-pair` status.
3. **Dispatch at the tag (`^{commit}` attestation):** Dispatch publication **at the
   `preview-<version>` tag ref** so
   [Deno provenance](https://github.com/denoland/deno/blob/v2.9.8/cli/tools/publish/provenance.rs#L182-L218)
   attests commit **R** (checking out R inside a `main` run would attest the wrong SHA; because an
   annotated tag object SHA differs from commit **R**, both publisher and `verify-jsr-provenance.ts`
   compare the dereferenced `^{commit}` / attested commit against **R**, not the raw tag object
   SHA).
4. **Job-scoped permissions & isolated secrets:** Remove workflow-level `id-token: write` /
   `contents: write`. Split tag creation, `JSR_API_TOKEN` quota/provisioning, and OIDC upload into
   separate jobs; run feature and consumer tests with zero release credentials.
5. **Required deployment `environment:` with maintainer approval:** Bind the controller to a
   `main`-only environment and the OIDC upload job to a `preview-*`-tag-only environment requiring
   explicit maintainer review before OIDC upload.
6. **Named workflow-confinement CI gate:** Extend the checked-in static workflow policy suite
   (`.github/scripts/draft-workflow-policy.test.ts` or
   `.llm/tools/release/release-canary-workflow_test.ts`) so CI parses all publish/canary/preview
   workflows and **fails CI** if any workflow grants workflow-level `id-token: write`, omits ref/tag
   allowlists, omits a deployment `environment:`, or lets a feature/PR/fork/arbitrary ref reach JSR
   upload. Verify JSR scope membership enforcement and restrict repository workflow writes to
   trusted maintainers.

### Exact graph, `#2910` closure, and verification

Keep the [workspace publisher](../.llm/tools/release/publish-workspace.ts), rejecting cycles,
unknown members, and missing exports, publishing dependencies first in manifest topological order
(MCP before CLI).

- **Pinning contract (mandatory whenever `major > 0 || minor > 0 || prerelease`):**
  Materialize explicit `jsr:@netscript/<member>@<exact-version>/<subpath>` mappings for every
  sibling import (static, type, re-export, and literal dynamic imports) inside throwaway/detached
  publish staging without dirtying source manifests or locks. PR `#2999` (merged to `main` and
  synced to `next` in `#3022`) implements this for prereleases (`/^\d+\.\d+\.\d+-/`), which covers
  **`0.1.0-alpha.1`**; **before `0.1.0` stable**, widen the gate to engage for every version where
  `major > 0 || minor > 0 || prerelease` so `^0.1.0` and `^1.0.0` never ship unpinned bare sibling
  edges.
- **Authoritative pinning acceptance test (new):** Assert on **post-unfurl emitted `jsr` requirement
  strings** in a local test registry that **zero** `@netscript/*` requirements contain caret (`^`)
  or tilde (`~`) ranges (PR `#2999` currently verifies only the staged root manifest). Validate
  generated runtime specifiers and scaffold templates separately.
- **Explicit `#2910` status & alpha verification preconditions:**

| `#2910` item | Defect | Status | Gate |
| --- | --- | --- | --- |
| **1a** | Published bare sibling carets admit later versions | Implemented in PR `#2999` (prereleases, synced to `next` in `#3022`); widen to `major > 0 \|\| minor > 0 \|\| prerelease` before `0.1.0` stable | **Blocking for `0.1.0-alpha.1`** (add emitted-requirement test) |
| **1b** | [init-agent.ts](../packages/cli/src/public/features/agent/init/init-agent.ts) writes `--no-lock` in `.mcp.json` | Open (`#2910`) | Implement `--frozen` when consumer lock contains CLI graph (with explicit fallback) **before** claiming frozen MCP verification |
| **2** | Global `netscript` shim lacks `--minimum-dependency-age` / project `--config`, failing `plugin doctor` on `<24h` previews | Open (`#2910`) | Fix under `#2910` **or** record as explicit known `<24h` shim blocker in alpha receipts (never silently absorbed) |
| **3** | `probeConfiguredPluginManifest` fails under `--frozen` when consumer lock has no `@netscript/cli` entry | Open (`#2910`) | Make probe lock-independent under `#2910`; do **not** encode manual CLI-lock insertion as documented consumer procedure |

- **Pre-upload gates on R:** `publish:readiness`, `publish:dry-run`, `deno ci --prod`, local test
  registry emitted-requirement check, and `run-publish.ts --preflight` (real graph build, no upload).
- **Post-upload verification & E2E SHA binding:**
  1. Run `report-jsr-publish-outcome.ts --version <v> --require-complete` followed by the new
     `verify-jsr-provenance.ts` checking per-member integrity and OIDC attested commit against
     **R** (`refs/tags/preview-<version>^{commit}`).
  2. Dispatch [e2e-cli-prod.yml](../.github/workflows/e2e-cli-prod.yml) **at the `preview-<version>`
     tag ref** (passing `published-version: <version>` and verifying the returned run's checked-out
     commit `refs/tags/preview-<version>^{commit} === R` — the separate preview workflow also avoids
     `publish.yml`'s `workflow_run` auto-trigger).
  3. Execute clean external consumer verification outside the repository with no workspace links or
     prewarmed caches: unlocked CLI/MCP/app/plugin resolution rejecting ranges/mixed/empty graphs;
     v5 lock specifier and integrity verification; `deno ci` + frozen execution in a fresh cache with
     unchanged lock; global shim + `agent init` + MCP launch + `plugin doctor` (gated on `#2910`
     items 1b/2/3 above); published quickstart + full `scaffold.runtime`; upgrade from stable and
     prior preview; and re-pinning the earlier preview after a newer upload to prove its graph did
     not move.

### Failure, rollback, and promotion to `0.1.0` stable

| Observation | Action |
| --- | --- |
| Partial upload (e.g. SDK publishes, MCP fails, CLI skipped) | Query JSR for all 47 members. Recheck quota, tag, manifest, tree, staged bytes, and existing member provenance. Repeat `run-publish.ts --preflight` on R. Fill only missing members at that version (Deno's skip-already-published makes retry idempotent), then run `report-jsr-publish-outcome.ts --require-complete`, `verify-jsr-provenance.ts`, and pinned E2E. |
| Identity differs, a version was yanked, or a fix changes bytes | Stop. Preserve the tag and published members. Fix on `next` and allocate a new ordinal. |
| All 47 packages exist but graph or E2E fails | Withhold qualification. Archive the failed receipt in `release-receipts`, diagnose against that pin, and fix forward. Never retag, overwrite, or auto-yank. |

**Promoting `0.1.0` to `main` (direct from verified `rc.N`, no extra `canary` hop):**

1. Require a qualified `0.1.0-rc.N` with all four `0.1.0` pillars merged and all feature gates
   green: RFC 0017 S1a–S8b (Fresh 3, `#2803`), RFC 0019 W0–W10 + Drizzle 1.0 GA + W9 Prisma removal
   (`#2789`), oRPC 2.0 (RFCs 0012, 0013, 0015, 0016), and Hono v5 (gated on its dedicated pillar
   RFC/tracking issue once filed).
2. Before `0.1.0` cutover, widen PR `#2999`'s exact-pin gate to
   `major > 0 || minor > 0 || prerelease` so `0.1.0` stable emits exact sibling pins, and extend
   [verify-canary-pair.ts](../.llm/tools/release/verify-canary-pair.ts) /
   [github-release.ts](../.llm/tools/release/github-release.ts) so `publish.yml` accepts a verified
   `0.1.0-rc.N` pair (with matching content tree SHA and pinned production E2E receipt) when
   promoting `S → main`, avoiding a redundant `0.1.0-canary.1` cut. Note that because a promotion PR
   into `main` carries non-version changes, `verifyGreenCanaryPair`'s strict version-only-parent
   check cannot inherit a prior `main` canary pair; the promotion content itself must match the
   verified `rc.N` tree or run its own verification pair before `release:cut` / `publish.yml`.
3. Follow `release:cut` and `publish.yml` for `v0.1.0` with `netscript-published-version-<run-id>`
   pinned production E2E, then sync `main` back to `next`.

### Implementation and tests

1. **Pre-`0.1.0-alpha.1` critical path:**
   - Verify the synced `#2999` / `#2998` / `#3018` baseline (`#3022`) on `next` and add the
     local-registry **emitted-requirement** exact-pin acceptance test.
   - Implement the parameterized preview allocator (`-alpha.N`, `-beta.N`, `-rc.N`, `-rc.N.canary.M`)
     with 47-member quota reservation and `preview-*` annotated tag manifest generation.
   - Add the separate preview controller + preview publisher workflows with ref/tag allowlists,
     `^{commit}` verification, job-scoped permissions, deployment `environment:` approvals, isolated
     `JSR_API_TOKEN` provisioning, and extend the static workflow-confinement CI test (covering
     `release-canary.yml` and `publish.yml` too).
   - Add `verify-jsr-provenance.ts` and the `release-receipts` append-only archive.
   - Resolve or explicitly gate `#2910` items 1b, 2, and 3 for the alpha consumer verification matrix.
2. **Pre-`0.1.0` stable (not blocking `alpha.1`):**
   - Widen PR `#2999`'s exact-pin gate from prerelease-only to `major > 0 || minor > 0 || prerelease`.
   - Extend `verify-canary-pair.ts` / `github-release.ts` to accept a verified `0.1.0-rc.N` pair on
     `S → main` promotion.
3. **Rehearsal tests:** Exercise local registry + fake credentials denying feature dispatch, forged
   tags, mismatched SHAs, exhausted reserved quota, changed retries, interrupted dependent uploads,
   mutated locks, and forged E2E receipts. Confirm preview success alone cannot unlock stable.

## Unresolved questions

None. All pre-acceptance design questions (exact prerelease vs stable `0.1.0` pinning scope,
inter-RC `0.1.0-rc.N.canary.M` ordering, separate preview workflow vs `publish.yml`, and
`^{commit}` annotated-tag attestation semantics) are resolved above. Hono v5 requires a dedicated
pillar RFC or tracking issue before `0.1.0-rc.1` cutover, tracked under the `0.1.0` pillar gate.

## Drawbacks

Whole-workspace builds consume **47 attempts per cut** from the shared rolling 7-day `@netscript`
JSR scope quota across `main` and `next`. Integrating early also makes a late revert expensive.
Batch coherent candidates, reserve quota for pending `main` cuts, and expose shared dependencies
before merge.

## Rationale and alternatives

Per-feature versions would force consumers to solve cross-package compatibility manually. Publishing
every push would burn quota on unreviewed combinations. Relying only on consumer locks misses
unlocked tools (`--no-lock` MCP launchers, fresh `deno info`) and preserves already-mixed graphs.
Reusing `publish.yml` or `-canary.N` for `next` previews would conflate stable-train early-adopter
cuts with breaking `0.1.0` integration previews and break SemVer ordering (`alpha < beta < canary <
rc < stable`).

## Breaking changes and migration

Opt-in only for preview consumers. Stable `0.0.x` consumers keep their pins and existing release
process untouched. Rolling back a preview restores the prior app revision, CLI pin, agent
configuration, plugin pins, and lock together; schema/data migrations require snapshot rollback and
are owned by their respective feature RFCs.

## Prior art

[RFC 0019](0019-drizzle-v1-database-architecture.md) defines Drizzle v1's W0–W10 and GA gates.
[RFC 0017](0017-fresh3-unified-web-runtime.md) defines Fresh 3's web-runtime migration and codemods.
The [release workflow](../.agents/skills/netscript-release/SKILL.md) defines same-tree recovery and
pinned production verification.

## Future possibilities

A consumer `netscript upgrade --preview <version>` command that verifies a saved `preview-*` tag
manifest, updates all pinned manifests and launchers atomically, and runs frozen verification.
