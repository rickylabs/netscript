# Release Gates

Release gates prove a **cut or release-gating run** is safe to publish. They are the hard gates a
run calls in the Release phase (see Harness `docs/DOCTRINE.md#run-lifecycle` and
`profiles/milestone-coordinator.md`) — distinct from the per-slice static,
fitness, runtime, and consumer gates that prove ordinary implementation work.

This file is the **single source** for the release-gate class inside the harness. The run-loop,
evaluator protocol, and archetype gate matrix may name the gates, but they reference it rather than
redefining sequencing, requiredness, or the evidence bar.

## Ownership boundary (do not redefine here)

The **definitions, sequencing, and race-free production verification** of these gates are owned by
**#309 release engineering** and documented in the **netscript-release** skill. This file names them,
says when a harness run must call them, and sets the evidence bar. It does **not** define how they
run, in what order, or how the JSR publish race is avoided — read `netscript-release` for that.

## The release-gate class

| Gate               | Proves                                                                                  | Canonical command / owner                                      |
| ------------------ | --------------------------------------------------------------------------------------- | -------------------------------------------------------------- |
| `scaffold.runtime` | Local-source merge-readiness: scaffold → first-party plugins → DB → registries → typecheck → Aspire → endpoints | `deno task e2e:cli run scaffold.runtime --cleanup --format pretty` |
| `e2e-cli-prod`     | The **published** `jsr:@netscript/cli` user path: install + official plugin scaffold + runtime over the real remote graph | `e2e-cli-prod.yml` (`workflow_run` after `publish`, or manual `workflow_dispatch` with `published-version`); see netscript-release |
| release-gate class | A release cut is complete: `publish.yml` all-green **and** `e2e-cli-prod` green         | `netscript-release` skill (`release:cut` + the release skill)  |

`scaffold.runtime` is a merge-readiness gate that also runs pre-release; `e2e-cli-prod` is
**post-publish only** — it exercises the JSR graph that a dry-run cannot (see `jsr-audit` on why
`deno publish --dry-run` is not publish-equivalent). Treat a red `e2e-cli-prod` as a real defect to
fix forward, never as flake.

## Required when

- **The run cuts a release** (`release:cut`, a version bump that publishes, or a release-gating PR):
  the full release-gate class is `required`.
- **The run changes scaffold output, plugin scaffolding, DB wiring, Aspire helper generation, or
  official plugin copy mode:** `scaffold.runtime` is `required` before merge-readiness (run the full
  one-pass command, not split `gates`/individual scaffold commands).
- **The run changes the published CLI surface or plugin publish shape:** `e2e-cli-prod` is the
  post-publish authority; pre-merge, record it as `DEBT_ACCEPTED` with an alpha/beta post-publish
  target (the #167 pattern) when the published packages do not yet exist.
- **The run is not a release cut and does not touch the above surfaces:** the release-gate class is a
  **no-op**.

## Evidence bar

Release-gate evidence is the **raw exit code plus failing suite/test names**, sourced from the named
command or Action — not "it should pass" and not a green dry-run. `deno publish --dry-run` is a
static gate, never a substitute for `e2e-cli-prod`: the dry-run does not exercise the remote
`https:`/`jsr:` graph where self-referential subpath imports, top-level `import.meta`/`fromFileUrl`,
and filesystem asset reads fail (see `jsr-audit` § JSR publish gotchas). The gate is expensive — run
it during the evaluator / merge-readiness pass or when explicitly requested, not every
implementation loop.

## Failure handling

A release-gate failure is `FAIL_FIX` and blocks the cut: fix forward, re-run, and record the raw
exit code. It becomes `FAIL_RESCOPE` only when the failure proves the release plan omitted necessary
publish or packaging work. A run may not carry `status:ready-merge` on a release cut while any
release-gate is red or unrun.

## Pre-merge gate

Observed empirical checklist per PR (items 6 and 7 were added after live incidents):

| # | Check                                                                                                | Firing evidence (the negative case)                                                                                                                                                                                                                                                                                                                                                                                                                                                      | When it does not run                                                              |
| - | ---------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| 1 | `close-gate` result is green                                                                         | red close-gates blocked four PR lanes in 0.0.4                                                                                                                                                                                                                                                                                                                                                                                                                                           | a PR with no close-gate result is **unproven, not clean** — the result must exist |
| 2 | zero unticked `- [ ]` on every issue the PR closes                                                   | 15 unchecked boxes across #1078's issues forced the mid-flight split of #1024/#1061                                                                                                                                                                                                                                                                                                                                                                                                      | an unfetched issue body counts as unticked                                        |
| 3 | no new `deno-lint-ignore` / `as unknown as` / `@ts-ignore` in the diff, **excluding `.llm/runs/**`** | two-part record: the exclusion fired in 0.0.4 (false positives from run artifacts and the scanner's own source), and the predicate itself is demonstrated on a synthetic diff — RED on a new ignore in publishable source, GREEN on excluded-path quotes ([archived follow-up demo](https://github.com/rickylabs/netscript/blob/d8187e5a8656de8f9443f4e33f0a91ece56a7dd2/.llm/runs/feat-milestone-orchestrator-artifacts--authoring/gate-demos.md) § Demo 1; #745 is the incident class) | a diff not scanned is a missing verdict, not a pass                               |
| 4 | named expensive gates report `SUCCESS`, not `SKIPPED`/`CANCELLED`                                    | #778/#775 looked mergeable with every substantive check skipped, on a base dead since 17 July — **"clean" repeatedly meant "nothing ran"**                                                                                                                                                                                                                                                                                                                                               | this check _is_ the did-not-run detector; name the gates, don't count greens      |
| 5 | the single decisive claim per issue, re-verified independently                                       | a `head -14` truncated log nearly auto-closed two issues with zero implementation; the raw log caught it                                                                                                                                                                                                                                                                                                                                                                                 | an unverified claim stays a claim — record it as unverified                       |
| 6 | changed-file audit for `packages/**`/`plugins/**` on docs-lane PRs                                   | #1079: a docs slice landed framework source (upstream cause: #1020 labelled `type:docs` with code acceptance)                                                                                                                                                                                                                                                                                                                                                                            | an unaudited docs PR is unaudited — say so in the gate record                     |
| 7 | the PR body's own checklist matches what shipped                                                     | #1088 merged asserting "implementation hard stop in force" while shipping the change (filed as #1105); `close-gate` validates _issue_ boxes, not _PR-body_ checklists                                                                                                                                                                                                                                                                                                                    | not covered by close-gate — skipping this leaves the PR body unverified           |

## Gate integrity rules

These govern NetScript's CI, pre-merge, and release gates:

- **Proof of firing.** A gate enters this checklist only with its negative case demonstrated. Live
  runs previously shipped two guards whose predicate could never be true — a check requiring
  non-draft when every PR was a draft, and an `origin/main..HEAD` ancestry check that is wrong under
  squash-merge because merged commits are never ancestors (#1022, #1012 are the same defect class).
  Corollary: **"is it merged" uses PR state, never commit ancestry.**
- **Pass is distinguishable from did-not-run.** Each gate states what it reports when it does not
  execute (see the table's last column). Absence of red is not green; silence is a failure.
- **The false-red trap (#1142).** `classify changes` corrupts `$GITHUB_OUTPUT` post-merge, so a
  merged PR's `statusCheckRollup` contains superseded red runs. Merge-history audits must compare
  check-run timestamps to the merge time and take **only the latest run per check name** — an audit
  that sums all runs manufactures false reds, the mirror image of check 4's false greens. Both
  clauses are demonstrated on merged PR #1155
  ([archived follow-up demo](https://github.com/rickylabs/netscript/blob/d8187e5a8656de8f9443f4e33f0a91ece56a7dd2/.llm/runs/feat-milestone-orchestrator-artifacts--authoring/gate-demos.md)
  § Demo 2).
- **Expensive gates are serialised across slices.** Three concurrent `scaffold.runtime` runs
  produced two failures that were contention, not defects.
- **The honesty rule.** A criterion that cannot be truthfully ticked **moves with its issue to the
  next milestone**; it is never ticked to clear a gate (precedents: PR #1092 carried `Refs #1024` /
  `Closes #1061`; PR #1146 downgraded #1101 to `Refs` and moved it). Observational criteria ("a
  follow-up run shows…") cannot be closed by any PR — route them to a verification issue in the next
  milestone (#1090 pattern).

## Cut-time checklist

Run before the stable cut (each item reflects an observed 0.0.4 miss or near-miss):

1. **Breaking changes surfaced from closed issues reach the notes.** The #1083 class: a closed issue
   whose deliverable _is_ a release note is invisible at cut time unless carried forward. The canary
   notes record each payload as it lands ([`canary-cadence.md`](../workflow/canary-cadence.md)); at
   the cut, read them while composing the stable intro and verify nothing of this class was dropped
   — today a manual read-through, since no mechanism feeds canary notes into the stable note.
2. **Issues moved out of the milestone are reflected in the notes**, each with its written reason —
   0.0.4 moved six issues and two PRs, all reasoned on the issue.
3. **Scope drift is an explicit checkpoint, not a discovery.** 0.0.4 began at 31 items and filed six
   defects from inside the run, two of them p0/p1 for the release's own purpose. The definition of
   done moved during the run — correctly — and the cut records that decision.
