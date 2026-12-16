---
rfc: 0000
title: A shared next branch and pinned JSR prereleases
status: Draft
authors: ["@rickylabs"]
created: 2026-12-16
tracking-issue: https://github.com/rickylabs/netscript/issues/2983
target-milestone: Backlog / Triage
---

# A shared `next` branch and pinned JSR prereleases

## Summary

Keep `main` open for stable fixes. Integrate independent features on `next` and select one reviewed
commit per preview. Give every publishable NetScript package the same exact version so consumers
can reproduce a build after later releases. The branch exists. Its merge and release rules are
proposed here.

## Motivation

[Issue #2910](https://github.com/rickylabs/netscript/issues/2910) reported 189 modules from
`canary.4` despite pinning CLI `0.0.12-canary.3`. Repeating the test on December 16 with Deno
2.9.8 yielded 1,370 NetScript modules at `canary.3` and **189 from nine packages at `canary.6`**.
To check the current result, run in an empty directory outside the workspace.

```sh
printf '{}\n' > deno.json
v=0.0.12-canary.3
cli="jsr:@netscript/cli@$v"
deno info --json --no-lock --config deno.json "$cli" > graph.json
deno install --lockfile-only --entrypoint "$cli"
deno info --json --frozen --config deno.json "$cli" > frozen.json
```

Group `modules[].specifier` under `https://jsr.io/@netscript/<package>/<version>/` by version.
Both graphs contained the 189 later modules. Frozen resolution faithfully reproduced a bad lock.
The [generated MCP launcher](../packages/cli/src/public/features/agent/init/init-agent.ts) uses
`--no-lock`, so even a good application lock cannot protect that process.

## Guide-level explanation

### Contributing

| Source | PR base | What belongs here |
| --- | --- | --- |
| Ordinary fix branch | `main` | Stable patches, including urgent Prisma fixes during the transition |
| `next-drizzle-v1` | `next` | [RFC 0019](0019-drizzle-v1-database-architecture.md) and its W0 evidence |
| `next-fresh3` | `next` | [RFC 0017](0017-fresh3-unified-web-runtime.md) and [#2803](https://github.com/rickylabs/netscript/issues/2803) |
| Future `next-<feature>` | `next` | One independently reviewable feature with its own acceptance criteria |

Start each feature from `next`. Record the base SHA, dependencies, migration, rollback and tests
in each PR. Drafts can proceed now. Leave version bumps and publishing to release tooling.
Document this exception in [CONTRIBUTING](../CONTRIBUTING.md) and the
[PR guide](../.agents/skills/netscript-pr/SKILL.md). Use `Part of` for partial work. Carry verified
leaf closures through the promotion PR because
[GitHub interprets closing keywords only against the default branch](https://docs.github.com/en/issues/tracking-your-work-with-issues/using-issues/linking-a-pull-request-to-an-issue).
Keep umbrella issues open.

Bring shared fixes from `main` to `next` promptly by reviewed sync PR, recording the source SHA
and any adaptation. Serialize overlapping catalog, CLI and lock edits. The second author syncs
the base, reapplies dependency changes, regenerates locks and assets with the pinned toolchain
and reruns both affected suites. Preserve Fresh S4's atomic catalog switch.

### One release from start to finish

If Drizzle is ready and Fresh 3 needs more work, leave Fresh open. If already merged, revert
it and its dependents by reviewed PR on `next`, including catalog, generated files and migrations.
Verify the diff and graph, then retest. Omitting a name from the manifest cannot remove shipped
code. Hold the cut if inseparable. Restore the feature later by reviewed PR.

Suppose the resulting commit passes review. Release preparation creates a child commit tagged
`preview-0.1.0-alpha.7`. After JSR publication, match the passing receipt to the tag's manifest
digest. Once the dependencies meet the consumer's age policy, try the preview in an empty
directory. Preview versions here are illustrative.

```sh
v=0.1.0-alpha.7
cli="jsr:@netscript/cli@$v"
deno run -A "$cli" init demo --db postgres --ci --yes
cd demo
deno run -A "$cli" plugin install worker --name workers --ci
deno run -A "$cli" agent init
deno run -A "$cli" plugin doctor
deno ci
deno info --json --frozen "$cli"
```

Compare the generated imports and lock to the manifest before committing. After `alpha.8` ships,
reinstalling `alpha.7` must still select only `alpha.7` NetScript code. To try `0.1.0-rc.1`, move
the CLI, direct pins and generated launchers together. Apply feature migrations, run
`plugin update workers` with the new CLI, review the registries and lock, then repeat frozen
verification. Never select a preview by implicit latest, branch name, `@next` or range.

## Reference-level explanation

### Amendment to RFC 0019

Amend the branch and promotion source in the
[preview strategy](https://github.com/rickylabs/netscript/blob/e39d5eb60b90d7bbd59422ff5204988584f60179/rfcs/0019-drizzle-v1-database-architecture.md#L989-L993)
and the [W0 publication decision](https://github.com/rickylabs/netscript/blob/e39d5eb60b90d7bbd59422ff5204988584f60179/rfcs/0019-drizzle-v1-database-architecture.md#L1293).
Git cannot store `refs/heads/next` as both a ref and the prefix of
`refs/heads/next/drizzle-v1`. Drizzle develops on `next-drizzle-v1`. Only reviewed integrated
content on `next` qualifies for preview or promotion.

[W0 #2790](https://github.com/rickylabs/netscript/issues/2790) under
[#2789](https://github.com/rickylabs/netscript/issues/2789) still freezes exact Drizzle and Kit pins,
the OIDC publication order and candidate evidence **before W1**. Preserve the database → Drizzle
adapter → dialects → dependent plugins ordering. Reconcile the sketch's CLI → MCP tail with the
[CLI's import of MCP](../packages/cli/src/public/features/agent/mcp/run-agent-mcp.ts).
Today MCP must precede CLI. Compute the order from actual package dependencies, including SDK and
subpaths, and record the correction in W0. No feature acceptance criteria change.

### Bootstrap before the first merge

At creation on December 16, `next` and `main` pointed to `e39d5eb60`. The active
[branch ruleset](https://api.github.com/repos/rickylabs/netscript/rulesets/18459345) matched only
the default branch. It required a PR with zero mandatory approvals and the contexts `quality`,
`check-test` and `deps-report`. The rules API reported no active rules for `next`.

1. Keep feature PRs draft. Review a separate change on `main` adding the exact `next` PR base to
   [CI](../.github/workflows/ci.yml), [metadata](../.github/workflows/pr-metadata-gates.yml),
   [Fresh UI](../.github/workflows/fresh-ui-quality.yml) and [Pages](../.github/workflows/pages.yml).
   Code quality, command Postgres, CLI E2E, Figma and surface diff already admit that base.
   Preserve path, label and draft conditions. Add no push, deploy, tag or publish triggers.
2. Protect `next` before merging anything into it. Require PRs, linear history, no deletion or
   force pushes and the same required contexts as `main`. Make the first PR a sync of the reviewed
   coverage change. Verify those checks and the non-draft metadata gate on its
   [merge result](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#pull_request).
   If checks fail to appear, fix coverage with the merge blocked.
3. Sync every existing feature PR to the protected base. When ready, trigger fresh checks via
   `ready_for_review` or a new non-draft head update. Verify the head SHA, current base and tested
   merge result, including any policy skips. For example, `deps-report` runs on PRs only with
   `ci:full`. Missing or stale results block integration. Repeat after the base changes.

### Candidate and release commit

1. Batch related changes. A maintainer nominates the reviewed `next` SHA **S** after source,
   packaged consumer and included feature tests pass. Check merged PRs and the net diff against
   the stable base, accounting for reversions and subsequent patches. Move from alpha to RC only
   once the selected scope has passed alpha. Any source change needs fresh evidence.
2. A manual controller workflow on protected `main` pins S after verifying it is the approved
   `next` tip. Reject stale selections. Serialize cuts and retries by target core. Check
   [rolling quota](../.llm/tools/release/check-jsr-publish-budget.ts) for the entire
   [publish set](../.llm/tools/release/preflight-release.ts), accounting for pending stable and
   canary cuts. For `0.1.0-alpha.N`, then `0.1.0-rc.N`, start at one or increment the maximum
   ordinal for that core and stage across every member, including yanks and reserved tags.
   Stop on unknown inventory, insufficient budget or collision.
3. Extend [release preparation](../.llm/tools/release/prepare-release.ts) to create release
   commit **R** with S as its sole parent in a clean checkout. Allow only coordinated versions,
   exact imports, locks and regenerated assets, docs and MCP corpus. Reproduce R's tree before approval.
   Keep this bump off both long-lived branches.
4. Point a protected annotated tag `preview-<version>` at R. Put the immutable JSON manifest in
   the tag message so it can name R without hashing itself.

| Manifest field | Required value |
| --- | --- |
| Identity | Schema version, exact version, tag, S, R, release tree, stable base and previous qualified manifest digest if any |
| Scope | Included PRs, excluded features, reversions, migration notes and source test evidence |
| Inputs | Trusted workflow revision, toolchain, external preview pins, lock and generated asset hashes |
| Members | Every publishable name, exact version, staged input digest, dependency edges and topological order |

Archive append-only receipts keyed by tag object ID, SHA-256 of the manifest bytes and run
ID/attempt. Record each member's registry integrity and provenance, uploaded/missing sets,
consumer graph and lock hashes, E2E run and verdict. Preserve failures. Recommend only verified
pins with matching successful receipts.

### Publication authority

[Canary dispatch](../.github/workflows/release-canary.yml) takes a stable target,
[allocates](../.llm/tools/release/canary.ts) `-canary.N` and tags it under `v*`.
[Canary notes](../.llm/tools/release/canary-label.ts) select PRs into `main` and can write a
GitHub prerelease. [Stable publish](../.github/workflows/publish.yml) handles published releases
and manual dispatch and sets Latest. Both workflows request OIDC and content writes. Neither
checks for a reviewed source branch at dispatch. Keep previews separate. Create no GitHub
Release, `v*` tag, canary label or `release/canary-pair` status for a preview.

- Only the trusted controller may create preview tags. Deny updates and deletion. Before tagging,
  match the workflow and privileged helpers to the reviewed `main` revision. Dispatch publication
  **at the tag** so [Deno provenance](https://github.com/denoland/deno/blob/v2.9.8/cli/tools/publish/provenance.rs#L182-L218)
  records R. Checking out R inside a `main` run would attest the wrong SHA.
- Require the repository, ref, event SHA, parent S, tree and manifest to match before approval.
  Restrict [environments](https://docs.github.com/en/actions/reference/workflows-and-actions/deployments-and-environments)
  to `main` for the controller and protected preview tags for the publisher. Isolate tag and
  dispatch writes, `JSR_API_TOKEN` for quota/provisioning, and upload-only `id-token: write` in
  separate jobs. Require maintainer approval before uploading with OIDC.
  Run feature code and consumer tests without release credentials.
- [JSR scope checks](https://jsr.io/docs/scopes#github-actions-publishing-security) cover repository
  and actor. A copied workflow could omit an environment. Verify scope membership enforcement,
  limit upstream workflow writes to trusted maintainers and use forks for untrusted changes.
  Guard existing manual canary, publish and settings paths too, retaining authorized cuts and
  tagged recovery. Block rollout if feature, PR, fork or arbitrary refs can publish.

### Exact graph and verification

Keep the [workspace publisher](../.llm/tools/release/publish-workspace.ts). Reject cycles,
unknown members and missing exports. Freeze the dependency order in the manifest. Publish
dependencies first. Independent packages can publish concurrently. An upload can partially succeed.

[Deno 2.9.8's workspace fallback](https://github.com/denoland/deno/blob/v2.9.8/libs/resolver/workspace.rs#L1483-L1514)
constructs a caret for a bare sibling import. The [publisher](https://github.com/denoland/deno/blob/v2.9.8/cli/tools/publish/unfurl.rs#L427-L437)
emits that requirement. For example, the tagged CLI imports
`@netscript/auth-kv-oauth/providers` without an explicit mapping. Its published requirement
`^0.0.12-canary.3` admitted the later build.

Materialize explicit `jsr:@netscript/<member>@<exact-version>/<subpath>` mappings for all sibling
imports, including re-exports and literal dynamic imports. Validate generated runtime specifiers
and templates separately. Pin upstream prereleases exactly. Reserve the root catalog for npm.
Check emitted modules in a local test registry before upload. Require `publish:readiness`,
`publish:dry-run`, `deno ci --prod` and the publisher's no-upload graph preflight on R.

After [exact registry completion](../.llm/tools/release/report-jsr-publish-outcome.ts), verify
integrity and OIDC provenance for each member against R and its publishing run. Dispatch
[production E2E](../.github/workflows/e2e-cli-prod.yml) at the same tag with the exact
`published-version`. Await that returned run ID and verify its SHA and full suite result. Require
these additional checks outside the repository, without workspace links or prewarmed caches.

- Resolve CLI, MCP, app and plugin graphs unlocked. Verify requirements and resolved URLs.
  Reject errors, empty graphs, mixed versions and ranges even when they resolve correctly.
  In a v5 lock, check every NetScript `specifiers` key and value and every `jsr` package and
  integrity against the expected subset. Repeat with `deno ci` and frozen execution in a fresh
  cache. The lock must remain unchanged.
- Exercise the global shim, `agent init`, generated MCP launch and a tool call. Lock the CLI
  graph and launch MCP frozen. Run `plugin doctor` before and after adding the CLI lock entry.
  Probe fresh dynamic imports from the shim without offline docs. Scope
  `--minimum-dependency-age=0` to immediate release verification and retest under default policy.
- Run the published quickstart and full `scaffold.runtime` with official plugins. Upgrade from
  stable and the prior preview. Regenerate registries, check types, migration assets and custom
  files, then run the app and plugins. Retry the earlier pin after a newer upload.

### Failure, rollback and promotion

| Observation | Action |
| --- | --- |
| MCP fails after SDK publishes and CLI is skipped | Query JSR for every member. Recheck quota, tag, manifest, tree, staged bytes and existing member provenance. Repeat preflight on R. Fill only missing members at that version, then verify the entire set and rerun pinned E2E. |
| Identity differs, a version was yanked or a fix changes bytes | Stop. Preserve the tag and published members. Fix on `next` and allocate a new number. |
| All packages exist but the graph or E2E fails | Withhold qualification. Preserve the failed run, diagnose against that pin and fix forward. Never silently replace, retag or automatically yank it. |

Promote the frozen source **S** through a PR to `main`. Leave R on its preview tag. Reconcile
stable fixes and require a qualified RC, included feature gates and an ordinary green canary
pair on S **before cutover**. RFC 0019 still gates `0.1.0` on Drizzle 1.0 GA, W0–W10 across all
four engine families and W9 Prisma removal. To qualify S, extend canary membership checks for
this approved integration history while retaining the `main` default. Only canary publication
and its exact production E2E can set the pair.

Check the merged tree and SHA. Content changes invalidate RC evidence. A squash or rebase can
require another canary even with an identical tree. [The verifier](../.llm/tools/release/github-release.ts)
allows only a verified version-only child to inherit its parent's pair. Follow the normal
`release:cut` PR and `release:publish` GitHub Release path with fresh stable versions.
Require successful `publish.yml` and production E2E pinned by that run's
`netscript-published-version-<run-id>` artifact. Sync back to `next`.

### Implementation and tests

1. Test the four base-filter edits separately with draft, ready, path and label cases. Compare
   all nine PR workflows and reject any added push or deploy trigger. Verify protection live.
2. Add allocator, graph and manifest fixtures beside the release tools. Cover concurrent requests,
   yanked versions, missing members, wrong order, hidden subpaths and an altered generated file.
   Share the exact-pin fix with canaries and regression-test existing stable and recovery paths.
3. Rehearse with a local registry and fake credentials. Deny a feature dispatch, forged tag,
   mismatched SHA, exhausted quota and changed retry. Interrupt a dependent upload and prove the
   retry leaves published bytes intact. Reject a changed lock and a forged E2E receipt.
4. Only after separate authorization, qualify a real alpha with the consumer matrix. Verify a
   subsequent build cannot change its graph. Test that preview success alone cannot unlock stable.

## Drawbacks

Whole-workspace builds consume the shared rolling JSR quota. Integrating early also makes a late
revert expensive. Batch coherent candidates and expose shared dependencies before merge.

## Rationale and alternatives

Per-feature versions would require consumers to solve compatibility across the same package names.
Publishing every push would spend quota on unreviewed combinations. Keeping only a lock misses
unlocked tools and can preserve an already mixed graph.

## Breaking changes and migration

Opt-in only. Stable consumers keep their pins and existing release process. To roll back a preview,
restore the prior app revision, CLI, agent configuration, plugin pins and lock together. Rehearse
data migrations on a copy and restore a compatible snapshot if needed. Reverting packages cannot
undo schema changes. Feature RFCs own their breaking migrations.

## Prior art

[RFC 0019](0019-drizzle-v1-database-architecture.md) supplies the preview and cutover gates.
[RFC 0017](0017-fresh3-unified-web-runtime.md) supplies the independent web migration.
The [release workflow](../.agents/skills/netscript-release/SKILL.md) supplies the existing
same-tree recovery and pinned production checks.

## Unresolved questions

Which public archive will retain verifiable receipts after Actions artifacts expire?
Which enforced repository and scope controls will demonstrate that a copied workflow cannot publish?
Both need answers before the first authorized upload.

## Future possibilities

A consumer command could verify a saved manifest and propose an atomic upgrade diff.
