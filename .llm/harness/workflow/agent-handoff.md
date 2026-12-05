# Agent Handoff

Harness work can be handed off across separate sessions per the routing policy in the root
[`harness.config.json`](../../../harness.config.json) (summarized in
[`lane-policy.md`](./lane-policy.md)). OpenHands and the local agentic orchestration suite are
retired (`#2801` §2, `#2052` Decision M).

## Harness Rules

- The phrase `use harness` activates the normal harness run loop.
- PLAN-EVAL and IMPL-EVAL remain separate sessions, with the first review from a different model
  family than the builder that actually ran. No session self-certifies work it generated.
- Delegated sessions update the normal run artifacts under `.llm/runs/<run-id>/` when the task is a
  harness run.
- GitHub PR/issue comments are supplementary handoff evidence, not a replacement for `worklog.md`,
  `plan-eval.md`, `evaluate.md`, or `drift.md`.
- If a delegated run discovers plan drift, it records drift in `drift.md` first, then reports the
  drift in the PR comment.

## Output Contract

For a harness run, evaluator verdicts are part of the tracked, reviewable run record under
`.llm/runs/<run-id>/` (`plan-eval.md` for PLAN-EVAL, `evaluate.md` for IMPL-EVAL). The draft PR's
commit list plus per-slice comments are the commit trail (there is no `commits.md`).

## Closeout

When a delegated session participates in harness work, record:

- role, task, selected model, and resolved id,
- branch, worktree, and exact head SHA,
- validation gates run and raw exit codes,
- PR/comment URLs when available,
- whether any follow-up session is needed.
