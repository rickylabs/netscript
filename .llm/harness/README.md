# NetScript Framework Doctrine & Gates (`.llm/harness/`)

This directory holds **NetScript-specific framework doctrine, archetypes, gates, debt, and tooling
indexes** for `packages/` and `plugins/`. Generic multi-agent run process, evaluator protocols,
milestone orchestration, and run artifact templates live in **Harness** (`rickylabs/harness`, pinned
by `NETSCRIPT_HARNESS_REF` in `.github/toolchain.env`). Routing models, roles, tasks, and review
rules live in the root [`harness.config.json`](../../harness.config.json) (inspect with
`deno task harness:config`; validate with `deno task harness:config:validate`).

Authoritative architecture doctrine:

- `docs/architecture/doctrine/` — the Architecture Doctrine itself (source of truth for `packages/`
  and `plugins/`).
- [`DOCTRINE-REF.md`](./DOCTRINE-REF.md) — navigable index of doctrine pages and the A1–A14 axiom
  digest.

Do not copy doctrine passages here. Files under `.llm/harness/` point to the doctrine and define the
NetScript archetype checklists, gate commands, and debt registry that enforce it.

## Where Multi-Agent Process Lives

Read Harness (`rickylabs/harness`, at the commit pinned by `NETSCRIPT_HARNESS_REF` in
`.github/toolchain.env`) for generic agent process:

- **Run lifecycle, invariants, and verdicts:** `docs/DOCTRINE.md` (`#run-lifecycle`,
  `#run-invariants`)
- **Single-PR implementation & slice loop:** `profiles/leaf.md`
- **Planning, docs, research, and evaluation profiles:** `profiles/README.md`, `profiles/planner.md`,
  `profiles/docs.md`, `profiles/researcher.md`, `profiles/plan-evaluator.md`,
  `profiles/implementation-evaluator.md`
- **Milestone cluster coordination & reporting:** `profiles/milestone-coordinator.md`,
  `packages/method/README.md`, `docs/reference/blocked-decisions.md`, `docs/reference/cli/harness-method.md`
- **Standard run & milestone templates:** `packages/method/templates/`

A small set of legacy process docs without a Harness equivalent yet remain in place under
`workflow/`, `templates/`, and `lessons/` with a pending-home banner (tracked in #2801).

## Start Here (NetScript Framework Work)

1. Identify the package/plugin archetype with [`archetypes/README.md`](./archetypes/README.md) and
   read the matching `archetypes/ARCHETYPE-*.md` profile.
2. Apply a scope overlay (`SCOPE-frontend.md`, `SCOPE-service.md`, or `SCOPE-docs.md`) when
   applicable.
3. Read [`gates/archetype-gate-matrix.md`](./gates/archetype-gate-matrix.md) and the applicable gate
   specs under `gates/`.
4. Check [`debt/arch-debt.md`](./debt/arch-debt.md) for relevant open architecture debt.
5. Use [`workflow/tooling.md`](./workflow/tooling.md) for mandatory NetScript validation wrappers
   and [`workflow/lane-policy.md`](./workflow/lane-policy.md) for the generated routing summary of
   `harness.config.json`.

## Folder Contract

| Folder        | Concern                                                                                                      |
| ------------- | ------------------------------------------------------------------------------------------------------------ |
| `archetypes/` | NetScript package/plugin doctrine archetypes (`ARCHETYPE-1`..`7`) and scope overlays (`SCOPE-*`)             |
| `gates/`      | NetScript static, fitness, runtime, consumer, release, and plan-gate checklists + archetype gate matrix      |
| `evaluator/`  | NetScript anti-pattern catalog (`AP-1`..`AP-26`)                                                             |
| `debt/`       | Persistent NetScript architecture debt registry (`arch-debt.md`) and entry rules                             |
| `lessons/`    | NetScript framework, validation, and tooling lessons (plus pending-home process lessons marked under #2801)  |
| `templates/`  | NetScript doctrine evaluation (`evaluate.md`) and debt-entry (`debt-entry.md`) templates (plus pending-home templates) |
| `workflow/`   | Generated routing summary (`lane-policy.md`), NetScript tooling index (`tooling.md`), release canary cadence (`canary-cadence.md`), and pending-home process docs |

## Core NetScript Rules

- Every package or plugin change identifies its doctrine archetype before work.
- Every deferred doctrine violation is recorded in [`debt/arch-debt.md`](./debt/arch-debt.md) using
  [`templates/debt-entry.md`](./templates/debt-entry.md).
- Gate evidence is wrapper-sourced: [`workflow/tooling.md`](./workflow/tooling.md) indexes the
  mandatory tool surface (`run-deno-*`, `quality:gate`, `deps:*`, `harness:config`, `maint:*`).
- Run artifacts live under `.llm/runs/<run-id>/` and are intentionally git-tracked cross-agent
  context; retention is owner-controlled (`AGENTS.md` Operating Rule 7).
