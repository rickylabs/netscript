# Lane Policy — Model Routing

The owner-ratified routing matrix of #2801 applies to every builder and reviewer in this repository.
Its data lives in one file at the repository root,
[`harness.config.json`](../../../harness.config.json), under the `routing` key: models, roles,
tasks, review rules, subscription order, and override rules. The same file names the repository's
verification `commands` and the `gates` that run them.

This page summarizes the routing section and adds the process rules around it; it is not a second
routing table. Validation is owned by Harness's `harness-config validate` at the commit pinned by
`NETSCRIPT_HARNESS_REF` in `.github/toolchain.env`, run locally via
`deno task harness:config:validate` and enforced in the required CI `quality` job.

Inspect the routing with `deno task harness:config`. Use `--role <role>` or `--task <task>` for one
entry and `--json` for automation. The viewer shim reads only the root `harness.config.json`. Do not
reconstruct routes with `sed`, `grep` or `awk`.

## Summary

The block below is the viewer's output. Change `routing` in `harness.config.json` first, then paste
the new `deno task harness:config` output here; `routing-policy-doc-parity_test.ts` fails when the
two disagree.

<!-- generated-routing-summary:start -->

**Roles** (ordered chains; unavailable models are skipped)

- `builder`: Neon (`gemini-4-neon`, only while on pace), then Opus (latest `claude-opus-*`), then
  Sol (latest `gpt-*-sol`).
- `complex_builder`: Opus (latest `claude-opus-*`), then Neon (`gemini-4-neon`), then Sol (latest
  `gpt-*-sol`).
- `design`: Opus (latest `claude-opus-*`), then Astra (`gpt-6.2-astra`).
- `standard_builder`: Sol (latest `gpt-*-sol`).
- `complex_reviewer`: Neon (`gemini-4-neon`), then Opus (latest `claude-opus-*`), then Sol (latest
  `gpt-*-sol`).
- `iterative_reviewer`: Hydrogen (`gemini-4-hydrogen`), then Sonnet (latest `claude-sonnet-*`).
- `architecture_reviewer`: Carbon (`gemini-4-carbon`), then Fable (latest `claude-fable-*`), then
  Astra (`gpt-6.2-astra`).

**Tasks** (chosen explicitly, else the first task whose labels match the issue, else `default`)

- `default`: build `builder`; first review `complex_reviewer`; iterate `iterative_reviewer`.
- `standard`: build `standard_builder`; first review `complex_reviewer`; iterate
  `iterative_reviewer`; selected by labels `type:chore`, `type:docs`.
- `complex`: build `complex_builder`; first review `complex_reviewer`; iterate `iterative_reviewer`;
  final review `architecture_reviewer`.
- `design`: build `design`; first review `complex_reviewer`; iterate `iterative_reviewer`.
- `architecture`: build `complex_builder`; first review `architecture_reviewer`; iterate
  `iterative_reviewer`.
- `rfc`: first review `architecture_reviewer`; iterate `iterative_reviewer`.

**Review**

- First review: opposite-family. It comes from a different family than the builder that actually
  ran; when the role has no such model, the dispatch is refused, never downgraded.
- Iteration: only `iterative_reviewer` iterates, always after a non-iterative review, for at most 3
  rounds.
- Escalation: at 5 total review rounds, notify the owner and propose a wrap-up.
- Never block a PR solely on Hydrogen.

**Subscriptions** (in this order; serving provider, quota and pace are discovered live)

`antigravity` → `codex` → `anthropic` → `opencode-go` → `github-copilot` → `ollama` → `openrouter`.
OpenRouter is the last resort and never serves heavy-priced models.

**Overrides**

- Scopes: `project`, `run`; each waits for owner approval; evidence goes in the `worklog`.
- Locked, never overridden: `review.firstReview`.

<!-- generated-routing-summary:end -->

## What the roles mean

- `builder` — Neon is the fastest builder and the primary one while it is available and its
  subscription is on pace. When Neon's subscription is ahead of pace, the step is skipped and work
  fans out to the fallbacks.
- `complex_builder` and `design` — latest Opus takes really complex implementation and Figma design
  work. Complex implementation falls back to Neon, then latest Sol; design falls back to Astra.
- `standard_builder` — latest Sol is the everyday builder for most work.
- `complex_reviewer` — Neon, latest Opus and latest Sol are the default reviewers for more complex
  work.
- `iterative_reviewer` — Hydrogen and Sonnet are the only models allowed to iterate on a review. In
  complex work they follow a stronger first-pass reviewer.
- `architecture_reviewer` — Carbon, Fable and Astra are only for architectural review or a
  significant PR's final pass, and they are the only models allowed to do the first-pass review of
  an RFC.

## Resolution rules

1. A `latest` glob resolves at dispatch time to the newest matching id in the live catalogue.
   Version segments decide first; a trailing `YYYYMMDD` snapshot date never counts as a newer
   version, and an undated alias beats a dated snapshot of the same version. Opus, Sol, Sonnet and
   Fable are never pinned. Edit `harness.config.json` only when a model name changes, not when a new
   version ships.
2. Which subscription or provider serves a model, and its quota and availability, are discovered
   live. Only the subscription order lives in the policy.
3. The task type is chosen, never guessed: an explicit choice (Cockpit or the run), else the first
   task whose `labels` include one of the issue's labels, else `default`. Titles are never
   keyword-matched, and a label may select only one task.
4. Walk a role's chain in order and skip unavailable models. A step marked `when: "on-pace"` is also
   skipped while its subscription is ahead of pace.
5. The first review always comes from a different family than the builder that actually ran. If the
   review role has no such model, the dispatch is refused, never downgraded.
6. An iterative round always follows a non-iterative review. Iterative rounds stop at
   `maxIterativeRounds`. At `escalateAtRounds` total rounds, notify the owner with a wrap-up
   proposal, such as a follow-up issue or a different reviewer model. Where possible, never block a
   PR only to keep iterating.
7. No model literals in compiled TypeScript: models live only in the policy and in live discovery.

Harness's `harness-config validate` (pinned via `NETSCRIPT_HARNESS_REF` in `.github/toolchain.env`,
invoked by `deno task harness:config:validate` and enforced in CI) is the validator authority for
the root `harness.config.json`: it checks `version: 1`, strict keys, role/model/task references,
`id`/`latest` exclusivity, review and override rules, gate command references, extension versions,
and machine-local path exclusions. NetScript keeps no duplicate validator or resolver;
`../../tools/harness-config/harness-config.ts` is a thin viewer-only reader shim until
`rickylabs/harness#849` ships `harness-config resolve --role/--task --json`.

## Evaluation

PLAN-EVAL is risk-selected. Use it for critical or complex architecture, public-contract,
multi-package, destructive, release/runtime, or unresolved design decisions. Routine mechanical work
records `PLAN-EVAL: N/A` with its concrete selection reason. IMPL-EVAL is the mandatory final pass
unless the owner explicitly waives it. Documentation keeps its hard maximum of two evaluation rounds
([`doc-audit.md`](./doc-audit.md)).

A total plan rejection or a genuinely human-only choice escalates instead of being edited in place.
Every iteration re-steers the same evaluator session; do not discard its context by launching a new
evaluator.

## Independence and session rules

1. The builder and its reviewer are separate sessions, and the first review comes from a different
   model family than the builder that ran.
2. Evaluate the selected pair. If a reviewer candidate shares the builder's family, skip it and
   continue down the role's chain.
3. No implementation lane self-certifies. Automated green gates are evidence, not review.
4. Every launch records requested and observed transport, subscription, model, resolved id, effort,
   session, branch, worktree, and exact head.
5. A missing legal reviewer is a refused dispatch, never permission for same-family review.
6. Owner-selected overrides cite their exact harness worklog; an undocumented bypass fails before
   provider spend.

## Overrides

The policy's `override` block says which override scopes the repository accepts (`project`, `run`;
an empty list means none), whether an override waits for owner approval (`autoApprove: false`), and
which paths are `locked` and can never be overridden (`review.firstReview`). Cockpit keeps its
routing as an optional per-project or per-run override on top of this policy.

An override is never an inferred escape hatch: it names the model, the role or task, and the
rationale, and the exact grant must already appear in a repo-relative `.llm/runs/**/worklog.md`
before a paid launcher can reserve allowance or start inference. It never waives the
separate-session rule or the different-family first review.

The #2801 matrix itself is recorded word for word in
[`.llm/runs/chore-routing-matrix-2801/worklog.md`](../../runs/chore-routing-matrix-2801/worklog.md).

## Fallback launcher boundary

NetScript keeps no local agentic orchestration suite (`#2801` §2, `#2052` Decision M). Any fallback
launcher lives in the Harness repository. Validation of `harness.config.json` runs Harness's
`harness-config validate` at the pinned SHA (`deno task harness:config:validate`, plus CI);
`.llm/tools/harness-config/` keeps only the viewer shim (`deno task harness:config`) until
`rickylabs/harness#849` ships `harness-config resolve`, alongside the doc-parity test and rule-7
guard.

## Legacy boundary

Workload tiers, coordinator scopes and earlier lane names remain readable only to deserialize
historical run state. Historical `.llm/runs/**` evidence is not rewritten.

## Selection and handoff

- Record the task, the role, the selected model and its resolved id, the fallback reason, the
  subscription and transport, effort, and the review plan in `supervisor.md` and `drift.md`.
- Every implementation/evaluation brief starts with `use harness` and has a `## SKILL` section.
- When mobile supervision is required, prove native Claude Remote Control or Codex daemon
  attachment; a provider-gateway process is not Remote Control.
- Persisted run artifacts are committed cross-agent context. Their retention remains
  owner-controlled.
