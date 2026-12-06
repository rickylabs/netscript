# Context Pack: Multi-Runtime Architecture RFC

## Run Metadata

| Field           | Value                                                                                                                      |
| --------------- | -------------------------------------------------------------------------------------------------------------------------- |
| Run ID          | `plan-rfc-multi-runtime-architecture--rfc`                                                                                 |
| Branch          | `docs/rfc-multi-runtime-architecture`                                                                                      |
| Base Commit     | `origin/main` @ `65652e201` (rebased post-R1; previous R1 base `5ed3429c7`)                                                |
| Worktree        | `/home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture`                                                  |
| Current Phase   | `plan` (Round-9 Verification Candidate after Hydrogen R8 `CHANGES_REQUESTED`, R7–R2, Astra R1, Fable 5.2 R1, `LD-1..LD-4`) |
| Plan Generator  | `c0fb5709-5014-4835-a57e-88e513ed4b45`                                                                                     |
| R1 Evaluators   | `codex/gpt-6.2-astra` (`xhigh`) & `claudeAgent/claude-fable-5-2` (`xhigh`) — 1 round max (`CHANGES_REQUESTED`)             |
| R2–R7 Evaluator | `antigravity/gemini-4-hydrogen` (`thought_level: xhigh`, `CHANGES_REQUESTED`)                                              |
| R8–R9 Evaluator | `antigravity/gemini-4-hydrogen` (`thought_level: xhigh`, R8 `CHANGES_REQUESTED`, R9 pending)                               |
| Archetype       | `2 - Integration` primary (`src/adapters/{deno,node,bun}/`) + `3 - Runtime/Behavior` lifecycle overlay + CLI/CI/Docs       |
| Scope Overlays  | `docs`, `service`, `runtime`                                                                                               |
| Related Issues  | `#2602` (`rfcs/0007`), `#823`, `#892`, `#830`, `#2100`, `#2444`, `#1259`, `#1246`, `#2605`, Fresh 3 RFC                    |

## Current State

Revised `rfcs/0000-multi-runtime-architecture.md` and all 7 run files (`review-triage.md`,
`context-pack.md`, `research.md`, `plan.md`, `worklog.md`, `drift.md`, `plan-eval.md`) on
`origin/main` = `65652e201`, resolving Hydrogen Round-8's single `S7a-4` blocker (`R8-B1` — gating
`@netscript/runtime` in `PluginWorkspaceMutator` under `!isLocalSourceProject`, preserving existing
`file:`/`./` `useLocalWorkspaceImports` overrides at `workspace-mutator.ts:480-486`, and expanding
`workspace-mutator_test.ts:950-1060,1148-1296` + `kv-only-plugins_test.ts`), alongside all 6 Round-7
blockers (`R7-B1`–`R7-B6`). Zero open owner forks remain; work stays uncommitted inside
`rfc-multi-runtime-architecture` pending Hydrogen R9 `PASS` before creating milestones, epics, slice
issues, or Draft PRs.

## Ratified Owner Decisions (`LD-1..LD-4`)

1. **`LD-1` — Distribution:** JSR + `@jsr/*` npm compatibility only; **no npmjs publish** in this
   epic; enforce real `deno pack` clean-dir `npm install` + `bun install` + `tsc --noEmit --strict`
   gate in CI (`S1b` -> `S8`).
2. **`LD-2` — Node 24 HTTP:** **`srvx@^1.0.x` only** on Node 24; drop `node-http-fast` from this
   epic.
3. **`LD-3` — Ant Runtime:** **Experimental** nightly non-required CI probe on a SHA-256
   checksum-pinned GitHub release binary, auto-install disabled, `ant ./file.ts` CLI invocation;
   omit `src/adapters/ant/` & `--runtime ant-edge` until all 4 Promotion Gate suites pass + separate
   owner decision.
4. **`LD-4` — Node/Bun KV, Queue & Cron Defaults:** Preserve Deno's local KV/cron defaults; **fail
   closed** on Node 24 & Bun 1.4 (`getKv()`, `createQueue()`, `createCron()`, `healthChecks.kv()`)
   unless configured with a durable backend (`REDIS_URL` / Postgres / AMQP) or explicit
   `{ allowInMemory: true }` (dev/test only).

## Backwards-Compatible Contracts & Execution Model

- **Additive `0.0.x` Portable Entrypoints (`S4a`–`S4e`):** Preserve legacy root Deno signatures
  (`DenoKvAdapter`, `getRawKv`, `KvKey` incl. `symbol` in `Deno.KvKeyPart`,
  `type P = QueueProvider.Redis` via erasable type-only namespace, `ServiceEnvironment` Unix
  `Addr.path`) marked `@deprecated{removal: 0.2}` -> `0.2.0`; add portable entrypoints
  (`./portable`, `./fs-sync`, `openFile()` `RuntimeFileHandle`, `createPortableFetch`,
  `PortableTestRegistrar`); compile both legacy Deno AND zero-Deno-ambient fixtures.
- **Node/Bun Execution Model:** Fix `deno pack` omitted `.d.ts` output starting in `S1b` and gate
  via clean-temp-dir `deno pack` + `npm`/`bun` install + `tsc --strict`; execute in-repo Node/Bun
  portable unit suites via `.llm/tools/runtime/run-portable-tests.ts` asserting `executedTests > 0`.
- **Two-Phase Deno EOL Plan:** Phase 1 moves all `155` shipped runtime library/plugin/resource-stub
  files & `16+4` deployed templates/`2` active TS generators onto `@netscript/runtime` and
  eliminates all `191` `TS1294` files (`167` `packages/`+`plugins/` + `24` `tools/`/`docs/`/`.llm/`)
  across `S3a`–`S3j`; Phase 2 authoring CLI + E2E (`1,327` `Deno.test`) activates via explicit
  EOL/breakage trigger (`< 6 mo` security EOL, `deno pack` regression, or Q4 2027).

## Files Changed (`rfc-multi-runtime-architecture`)

- `rfcs/0000-multi-runtime-architecture.md` (Revised for Round-8 Hydrogen verification)
- `.llm/runs/plan-rfc-multi-runtime-architecture--rfc/review-triage.md` (Round-7 + Round-6 + Round-5
  - Round-4 + Round-3 + Round-2 + Round-1 triage)
- `.llm/runs/plan-rfc-multi-runtime-architecture--rfc/{context-pack,research,plan,worklog,drift,plan-eval}.md`
  (Reconciled 1:1 on `65652e201`, Round-7 Hydrogen verdict appended verbatim in `plan-eval.md`)
