# Agent Handoff

## Copilot peer boundary

OpenCode Copilot is a local subscription transport, distinct from GitHub cloud Agent Tasks. Native
Claude/Codex/agy defaults remain; exact catalog-attested non-native models prefer Copilot. In the
interim agentic fallback launcher, deep research uses agy Gemini, then attested Copilot Gemini, then
native latest Sol at low effort.

Use `agentic:copilot-preflight --model <exact-id>` for non-inference catalog evidence.
`agentic:copilot-task dispatch` only renders a request; `preflight`, `status`, and `watch` are
GET-only. Read capability does not establish create permission or entitlement. Current GitHub REST
documentation restricts Start a task to Business/Enterprise; this Pro+ integration contains no live
POST path. Future enablement requires validated eligible entitlement and explicit owner authority,
not a plan flag or repository assignability. Cloud model IDs are separate from connector IDs.

The deferred canary sequence is: static gates → validated entitlement → owner authorization → one
small exact-head task → record task/session/model/base/head/PR, elapsed time, AI-credit estimate and
Actions minutes separately, hygiene, explicit human CI approval, and independent-family IMPL-EVAL.
No canary is authorized or required for this PR. Cancellation stays UI-only; steering stays an
explicit human session/PR-comment action. Do not change repository policy or remove OpenHands.

Local Copilot launches reserve the full cap in the owner's external credit ledger. Same-month
accounting older than 15 minutes blocks: the owner must reconcile `usedCredits`, `month`, and
`updatedAt` against GitHub billing before retrying. No silent initialization, timestamp refresh,
refund, or overage assumption. Valid prior-month accounting resets at the UTC month boundary.

Harness work can be delegated between local agents, OpenHands in GitHub Actions, and OpenHands on
the VPS through GitHub PR/issue comments.

## When to Use

Use this workflow note when a harness run needs:

- mobile-triggered cloud work,
- a model-specific cloud evaluator or fixer,
- a cloud review-comment response loop,
- a local-to-cloud handoff from a commit message,
- a cloud-to-local handoff through a `ready:local` label or PR comment.

## Trigger Contract

Preferred formal-phase triggers:

- PLAN-EVAL: `openhands` + `status:plan-eval`, with at most one optional `eval:model:*` override,
- IMPL-EVAL: `openhands` + draft→ready, with at most one optional `eval:model:*` override or the
  attributed `impl-eval:skip` waiver; readiness without `openhands` is zero-spend,
- phase rerun: move away from and back to the phase's eval status (`openhands` remains required for
  both phases),

Manual/non-phase compatibility triggers:

- label `fix-me` or an approved open `agent:*` profile; `openhands` directly on issues only,
- comment with command line `@openhands-agent model=<provider/model> output=<mode>`, followed by the
  prose prompt on the next line,
- commit message `[openhands model=<provider/model> output=<mode>] ...`,
- manual `OpenHands Agent` workflow dispatch.

OpenHands is an explicit fallback for cloud-driven Claude/Copilot/Codex lanes and local machines
without the full agent CLI swarm. It remains available for those environments, but never supersedes
the native-first workload matrix or follows from ordinary PR readiness.

Manual comment grammar is intentionally strict: the command token must be the first token of the
first line, every remaining first-line field must be a unique recognized `name=value` argument, and
the prose prompt must begin on a following line. Malformed, unknown, or duplicate first-line
arguments are refused without dispatch. The legacy `name: value` form remains available to
label/push text parsing but is intentionally invalid on a manual comment command line.

### 2026-08-12 recursive-dispatch incident

Two paid `issue_comment` runs on `main`, `31615108125` at `2026-08-12T15:57:30Z` and `31615110254`
at `2026-08-12T15:57:31Z`, launched one second apart and were cancelled by the owner. The primary
cause was an unanchored substring trigger that treated trusted prose quoting the manual command
vocabulary as an invocation. A non-atomic marker read followed by comment creation also let
concurrent phase transitions create duplicate paid triggers. The runner now delegates comments to
the tested first-line command predicate, and formal phase requests use the tested atomic Git-ref
claim before the trigger that starts provider work.

For harness work, prefer `.llm/tools/agentic/openhands/dispatch-openhands.ts` with explicit
provider, model, and effort selected from `workflow/lane-policy.md`. The legacy triggers above are
transport syntax, not canonical routing policy.

The operational trigger and routing details live in `.agents/skills/openhands-handoff/SKILL.md`.

## Choosing the execution surface

- **Actions workflow** — short PR/issue fixups, evaluator passes, small research tasks, and mobile
  triggers.
- **VPS Web UI/SDK session** — long-running implementation, checkpointed planning, or work needing
  human review before continuing. Deploy from `ops/openhands/docker-compose.yml` and leave a
  PR/issue comment linking the session outcome back to the GitHub thread.

## Harness Rules

- The phrase `use harness` still activates the normal harness run loop.
- PLAN-EVAL and IMPL-EVAL remain separate sessions. A cloud OpenHands run can perform one of those
  roles, but it must not self-certify work it generated in the same session.
- Cloud agents must update the normal run artifacts under `.llm/runs/<run-id>/` when the task is a
  harness run.
- The OpenHands workflow summary artifact is additional handoff evidence, not a replacement for
  `worklog.md`, `evaluate.md`, or `drift.md`.
- If a cloud run discovers plan drift, it records drift in the harness artifact first, then reports
  the drift in the PR comment.

## Output Contract

For a harness run, the OpenHands evaluator's verdict and trace are part of the **tracked**,
reviewable run record — they never live in git-ignored scratch. The evaluator writes to:

- **`OPENHANDS_RUN_DIR`** — the run's tracked run dir, `.llm/runs/<run-id>/`. The verdict artifact
  (`plan-eval.md` for PLAN-EVAL, `evaluate.md` for IMPL-EVAL) lands here and is committed as the
  reviewable trail. There is no `commits.md`: the draft PR's commit list plus per-slice comments are
  the commit trail (see the V3 tracked-run-dir relocation).
- **`TRACE_DIR`** — a `trace/` subdirectory beneath `OPENHANDS_RUN_DIR`
  (`.llm/runs/<run-id>/trace/`, env `OPENHANDS_TRACE_DIR`) holding the compact per-run trace
  metadata the workflow mirrors.

This **replaces** the older ad-hoc `.llm/tmp/run/openhands/…` and `.llm/tmp/openhands/summary.md`
paths: those remain git-ignored per-run scratch only and are never the harness verdict of record.
The workflow still posts the summary comment back to the issue or PR unless output mode is
`summary-only`. Dispatch the run and read its verdict through the agentic suite
(`.llm/tools/agentic/openhands/dispatch-openhands.ts`,
`.llm/tools/agentic/openhands/openhands-status.ts`).

For review-comment response loops:

- `respond-comments` means one PR comment with explicit responses.
- `thread-replies` means one PR comment plus optional threaded replies supplied via
  `OPENHANDS_REPLIES_PATH`.

## Token Rule

Do not expect chain triggers from the default `GITHUB_TOKEN`. Use `PAT_TOKEN` or a GitHub App token
for cloud-created commits/comments/labels that should trigger another workflow.

## Closeout

When an OpenHands cloud run participates in harness work, record:

- trigger used,
- selected model,
- output mode,
- Actions run URL,
- summary comment URL when available,
- validation gates run,
- whether any follow-up local/VPS session is needed.
