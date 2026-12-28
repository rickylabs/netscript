---
name: netscript-harness
description: >
  NetScript framework doctrine, archetype/overlay selection, gate matrix, and
  architecture debt navigator for harnessed runs. Use whenever the user says
  "use harness", asks about package/plugin archetypes, scope overlays, NetScript
  gate sets, Plan-Gate checklists, or architecture debt entries.
---

# NetScript Harness — Framework Doctrine & Gates Skill

This skill maps NetScript's **framework doctrine, archetypes, gates, and architecture debt** under
`.llm/harness/` and `docs/architecture/doctrine/`.

Generic multi-agent run process — run lifecycle, evaluator protocols, milestone coordination, and
standard run templates — lives in **Harness** (`rickylabs/harness`, at the commit pinned by
`NETSCRIPT_HARNESS_REF` in `.github/toolchain.env`). Routing models, roles, tasks, review rules, and
verification commands live in the root [`harness.config.json`](../../../harness.config.json)
(inspect with `deno task harness:config`; validate with `deno task harness:config:validate`;
generated summary in [`workflow/lane-policy.md`](../../../.llm/harness/workflow/lane-policy.md)).

## When to Use

- The user says `use harness` or starts a harnessed NetScript run.
- Selecting NetScript package/plugin archetypes (`ARCHETYPE-1`..`7`) or scope overlays (`SCOPE-*`).
- Choosing the required NetScript gate set (`static`, `fitness`, `runtime`, `consumer`, `release`,
  `plan-gate`).
- Recording or checking NetScript architecture debt (`arch-debt.md`) or promoting NetScript
  framework lessons.

## When Not to Use

- For deep package/plugin architecture rules — use `netscript-doctrine`.
- For JSR readiness audits — use `jsr-audit`.
- For validation wrappers, durable receipts, and lock hygiene — use `netscript-tools`.
- For frontend/framework-specific questions — use `deno-fresh` or the relevant domain skill.

## Harness Process Handoff

Read Harness (`rickylabs/harness`, pinned by `NETSCRIPT_HARNESS_REF` in `.github/toolchain.env`) for
all generic multi-agent process:

| Process concern                                     | Harness location                                                                 |
| --------------------------------------------------- | -------------------------------------------------------------------------------- |
| Run lifecycle, invariants (I1–I4), and verdicts     | `docs/DOCTRINE.md` (`#run-lifecycle`, `#run-invariants`)                         |
| Single-PR implementation & slice loop               | `profiles/leaf.md`                                                               |
| Planning, docs, research, and evaluation profiles   | `profiles/README.md`, `profiles/planner.md`, `profiles/docs.md`, `profiles/researcher.md`, `profiles/plan-evaluator.md`, `profiles/implementation-evaluator.md` |
| Milestone cluster coordination & reporting          | `profiles/milestone-coordinator.md`, `packages/method/README.md`, `docs/reference/blocked-decisions.md`, `docs/reference/cli/harness-method.md` |
| Standard run and milestone artifact templates       | `packages/method/templates/`                                                     |

Hard invariants enforced across every harnessed run:

- **Separate evaluator session:** the generator never certifies its own plan or implementation;
  first review is always an opposite-family session selected per `harness.config.json`.
- **Tracked run evidence (`.llm/runs/**`):** run directories are intentionally committed cross-agent
  context and must not be stripped, untracked, or deleted automatically on PR merge (`AGENTS.md`
  Operating Rule 7). Unpinned runs are retained for a maximum of **30 days** unless explicitly
  pinned via `.llm/runs/<run-id>/PINNED.md` (or cited by an active RFC under `rfcs/*.md`); pruning
  is owner-controlled via `deno task maint:prune-runs -- --apply --confirm-file <list>`. Never
  place secrets or tokens in `.llm/runs/**`.

## NetScript Key Concepts

| Concept           | NetScript home                                                                                       |
| ----------------- | ---------------------------------------------------------------------------------------------------- |
| **Doctrine ref**  | [`.llm/harness/DOCTRINE-REF.md`](../../../.llm/harness/DOCTRINE-REF.md) + `docs/architecture/doctrine/` |
| **Archetype**     | [`.llm/harness/archetypes/README.md`](../../../.llm/harness/archetypes/README.md) (`ARCHETYPE-1`..`7`) |
| **Scope overlay** | `SCOPE-frontend.md`, `SCOPE-service.md`, `SCOPE-docs.md`                                             |
| **Gate matrix**   | [`.llm/harness/gates/archetype-gate-matrix.md`](../../../.llm/harness/gates/archetype-gate-matrix.md) |
| **Plan-Gate**     | [`.llm/harness/gates/plan-gate.md`](../../../.llm/harness/gates/plan-gate.md) (incl. `jsr-audit` scan) |
| **Anti-patterns** | [`.llm/harness/evaluator/anti-pattern-catalog.md`](../../../.llm/harness/evaluator/anti-pattern-catalog.md) (`AP-1`..`AP-35`) |
| **Debt registry** | [`.llm/harness/debt/arch-debt.md`](../../../.llm/harness/debt/arch-debt.md) + `templates/debt-entry.md` |
| **Tooling index** | [`.llm/harness/workflow/tooling.md`](../../../.llm/harness/workflow/tooling.md)                      |
| **Canary cadence** | [`.llm/harness/workflow/canary-cadence.md`](../../../.llm/harness/workflow/canary-cadence.md)        |

## Workflow (NetScript Surface Selection & Gates)

Treat legacy profile hints (`profile: package`, `profile: docs`, etc.) as intent hints:

| User hint                  | NetScript selection                                         |
| -------------------------- | ----------------------------------------------------------- |
| `package`                  | identify `ARCHETYPE-1` through `ARCHETYPE-7`                |
| `plugin`                   | normally `ARCHETYPE-5`, unless sibling packages also change |
| `frontend`                 | affected archetype(s) plus `SCOPE-frontend.md`              |
| `service`                  | affected archetype(s) plus `SCOPE-service.md`               |
| `docs` or `knowledge-base` | `SCOPE-docs.md` plus any described archetypes               |

1. Follow the active Harness profile (`profiles/leaf.md`, `profiles/planner.md`, `profiles/docs.md`,
   or `profiles/milestone-coordinator.md`) and resolve routing from `harness.config.json`.
2. Identify the target NetScript surface, select the smallest matching archetype + scope overlays
   from `.llm/harness/archetypes/README.md`, and check `.llm/harness/debt/arch-debt.md`.
3. Read `.llm/harness/gates/archetype-gate-matrix.md` and `.llm/harness/gates/plan-gate.md`
   (package/plugin waves require a `jsr-audit` surface scan before slicing).
4. Run all required NetScript gates through the structured wrappers indexed in
   `.llm/harness/workflow/tooling.md` (`netscript-tools` and `netscript-deno-toolchain`).
5. For any wave touching `packages/**` or `plugins/**`, run `deno task quality:gate`
   (`quality:scan` + `arch:check`) in addition to the scoped check/lint/fmt wrappers.
6. Record any deferred doctrine violation in `.llm/harness/debt/arch-debt.md` using
   `.llm/harness/templates/debt-entry.md`, and use `.llm/harness/templates/evaluate.md` for
   NetScript F-1..F-19, F-21..F-25 / AP-1..AP-35 evaluation evidence.
7. When a docs-only PR is opened, apply `ci:skip-e2e` (and `ci:skip-scaffold` when scaffold-static
   is not applicable); use `ci:full` when the full CI surface must run.

## NetScript Evaluator Checks

In addition to Harness evaluator profiles (`profiles/plan-evaluator.md`,
`profiles/implementation-evaluator.md`), NetScript evaluators check:

- **Close-gate before `status:ready-merge`:** verify every closed issue's acceptance/`gate:` boxes
  and the PR Definition-of-Done checklist are checked with linked evidence
  ([`.agents/skills/netscript-pr/SKILL.md`](../netscript-pr/SKILL.md)).
- **`## SKILL` chapter in agent briefs:** every implementation, evaluation, or side-fix brief
  carries a `## SKILL` chapter naming its governing skills; PR bodies follow `netscript-pr`
  templates and do not require one.
- **Release-gate class on cuts:** cut and release-gating runs require green raw-exit-code evidence
  for `scaffold.runtime` / `e2e-cli-prod` and the cut-time checklist
  ([`.llm/harness/gates/release-gates.md`](../../../.llm/harness/gates/release-gates.md) and
  `.agents/skills/netscript-release/SKILL.md`).

## Common Pitfalls

- **Scoped wrappers alone are not a full framework verdict** — the scoped check/lint/fmt wrappers
  pass code containing `any` and honor inline `// deno-lint-ignore no-explicit-any`. Any slice
  touching `packages/**` or `plugins/**` MUST also run `deno task quality:gate` (`quality:scan` +
  `arch:check`) and `jsr-audit` where applicable.
- **Raw root CLI noise as a verdict** — use the structured wrappers in `.agents/skills/netscript-tools`,
  not raw root `deno check .` or `deno fmt --check` over Markdown/generated/future-wave trees.
- **Unrecorded doctrine violations** — deferred violations must carry a time-bounded entry in
  `.llm/harness/debt/arch-debt.md`; never hide them in prose or silence a gate with a blanket
  `deno-lint-ignore`.
- **Self-certification** — green automated gates are evidence, not review; evaluation runs in a
  separate, opposite-family session per `harness.config.json`.
- **Restating routing or process** — keep routing in `harness.config.json` and generic process in
  Harness; do not duplicate model tables or run-loop prose in NetScript docs.

## Where Lessons Belong

| Content type                                  | Destination                                                      |
| --------------------------------------------- | ---------------------------------------------------------------- |
| Generic multi-agent run mechanics             | Harness (`rickylabs/harness`, pinned in `.github/toolchain.env`) |
| Archetype-specific gates or false-done states | `.llm/harness/archetypes/`                                       |
| Stable repeated NetScript framework lessons   | `.llm/harness/lessons/`                                          |
| Package/plugin doctrine navigation            | `.agents/skills/netscript-doctrine/`                             |
| Deep domain expertise                         | a focused skill under `.agents/skills/`                          |
| Deferred doctrine violations                  | `.llm/harness/debt/arch-debt.md`                                 |

## Reference Files

| File                                                | Load when                                            |
| --------------------------------------------------- | ---------------------------------------------------- |
| `harness.config.json`                               | Routing models, roles, tasks, review rules, commands |
| `.llm/harness/README.md`                            | Index of NetScript doctrine/gates + Harness pointers |
| `.llm/harness/DOCTRINE-REF.md`                      | Doctrine file map and A1–A14 axiom digest            |
| `.llm/harness/archetypes/README.md`                 | Archetype and scope-overlay selection                |
| `.llm/harness/gates/archetype-gate-matrix.md`       | Required gates per archetype                         |
| `.llm/harness/gates/plan-gate.md`                   | NetScript Plan-Gate checklist                        |
| `.llm/harness/gates/fitness-gates.md`               | Executable doctrine fitness scripts                  |
| `.llm/harness/gates/release-gates.md`               | Release-gate class (`scaffold.runtime`, `e2e-cli-prod`) |
| `.llm/harness/evaluator/anti-pattern-catalog.md`    | `AP-1`..`AP-35` evaluator quick reference            |
| `.llm/harness/debt/arch-debt.md`                    | Active persistent architecture debt registry         |
| `.llm/harness/templates/debt-entry.md`              | Architecture debt entry template                     |
| `.llm/harness/templates/evaluate.md`                | NetScript F-1..F-19, F-21..F-25 / AP-1..AP-35 evaluation checklist |
| `.llm/harness/workflow/lane-policy.md`              | Generated routing summary of `harness.config.json`   |
| `.llm/harness/workflow/tooling.md`                  | Mandatory NetScript tooling index                    |

## Checklist

- [ ] Target archetype and scope overlays are selected from `.llm/harness/archetypes/README.md`.
- [ ] Required gates are selected from `.llm/harness/gates/archetype-gate-matrix.md`.
- [ ] Package/plugin changes pass `deno task quality:gate` (`quality:scan` + `arch:check`) and
      wrapper-sourced check/lint/fmt/test/doc-lint gates.
- [ ] Any deferred doctrine violation is recorded in `.llm/harness/debt/arch-debt.md`.
- [ ] Evaluation runs in a separate, opposite-family session per `harness.config.json` and Harness
      evaluator profiles.
