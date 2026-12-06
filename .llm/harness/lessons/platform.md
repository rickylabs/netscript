# Platform Lessons (tooling)

Source: supervisor sessions for `feat/package-quality` Wave 2 (2a–2c); Wave 4 4a IMPL-EVAL
(filtered-output masking); Wave 4 4b (OpenHands eval automation lock churn); Wave 4 4d PLAN-EVAL
(stale OpenHands summary comment).

These are environment gotchas that silently corrupt harness bookkeeping if not known up front.

## Filtered command output can mask a real failure (gate-evidence trap)

Wave 4 4a slice S22 recorded "`packages/cli` `deno task check` PASS" as a consumer-import gate
result. The 4a IMPL-EVAL (separate session) re-ran it raw and found `packages/cli` actually
**fails** TS9016/TS9027 (`isolatedDeclarations`) in
`src/maintainer/features/sync/plugin/copy-official-plugin.ts` — pre-existing base debt, not a
regression, but the green check was **false evidence**: an output-filtering shell proxy swallowed
the failing file and the slice trusted it.

Rule for **gate evidence** (consumer-import checks especially): do **not** rely on filtered or
summarized output for a PASS/FAIL verdict. Run the underlying
`deno check --unstable-kv <entrypoints>` (or `deno task check`) and read the raw exit code + full
error list. When a consumer check "passes" but you didn't see the file list and error count, treat
it as unverified.

## The OpenHands eval automation can commit `deno.lock` churn (silent drift)

Wave 4 4b (historical — OpenHands is now retired): an OpenHands **PLAN-EVAL** run's `deno check` /
`deno publish --dry-run` re-resolved the workspace and committed `deno.lock` churn (a
`@opentelemetry/semantic-conventions` downgrade) that rode unreviewed into the merged umbrella.
Rule: an evaluator must never mutate the lock (`git checkout -- deno.lock` before commit), diff the
lock against the TRUE base not the working baseline, and reconcile-don't-revert mid-wave.

## The OpenHands `<!-- openhands-agent-summary -->` PR comment can be stale

Wave 4 4d (historical — OpenHands is now retired): the persistent per-PR summary comment
(`<!-- openhands-agent-summary -->`) bumped its `updated_at` but kept a **prior run's**
package/phase/verdict body, showing a stale `FAIL_FIX` on a different PR. Rule: the verdict source
is the committed run artifact (`plan-eval.md`/`evaluate.md`), never a persistent PR summary
comment.

## Syncing a local track worktree without touching lock files

When a stale local track worktree blocks a supervisor-doc commit and `deno.lock` has uncommitted
churn: `git stash push -- deno.lock` (preserves, does not delete), then
`git merge --ff-only origin/<track>`. Never delete lock files or run `deno cache --reload` without
approval (Golden Rule 6). Leave intentional lock churn parked in the stash rather than committing it
into a docs commit.

## Root quality gates must exclude scratch and future-wave surfaces

Root package-quality gates are verdict sources only when their file selection matches the current
wave. `deno check .`, raw `deno lint`, and raw `deno fmt --check` can walk `.llm/tmp` scratch
workspaces, generated scaffold output, Markdown, and packages intentionally deferred to later waves.
Use explicit roots and excludes:

- `.llm/tools/run-deno-check.ts --root packages --root plugins --ext ts,tsx --exclude <future/generated>`
  for type-check verdicts. It defaults to `--unstable-kv` and can also parse saved/stdin command
  output.
- `.llm/tools/run-deno-lint.ts --root packages --root plugins --ext ts,tsx --exclude <future/generated>`
  for lint verdicts.
- `.llm/tools/run-deno-fmt.ts --root <owned roots> --ext ts,tsx --exclude <future/generated>` for
  formatting verdicts.

If raw root formatting reports line-ending-only drift in untouched legacy files, record it as
baseline drift instead of normalizing hundreds of files in an unrelated wave.
