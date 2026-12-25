# Doctrine Reference

NetScript's framework checklists under `.llm/harness/` are derived from the NetScript Architecture
Doctrine. The doctrine under `docs/architecture/doctrine/` is the source of truth for `packages/`
and `plugins/`; `.llm/harness/` holds the NetScript archetypes, gates, anti-pattern catalog, and
debt registry that enforce it. Generic multi-agent run mechanics, evaluator protocols, and run
templates live in Harness (`rickylabs/harness`, pinned by `NETSCRIPT_HARNESS_REF` in
`.github/toolchain.env`).

## NetScript Doctrine & Gate Files

| File                                            | Use                                                                            |
| ----------------------------------------------- | ------------------------------------------------------------------------------ |
| `.llm/harness/archetypes/README.md`             | Package/plugin archetype selection and scope overlays                          |
| `.llm/harness/gates/archetype-gate-matrix.md`   | Required gates per archetype                                                   |
| `.llm/harness/gates/plan-gate.md`               | NetScript Plan-Gate checklist (PLAN-EVAL, incl. `jsr-audit` surface scan)      |
| `.llm/harness/gates/fitness-gates.md`           | Executable doctrine fitness scripts (`check-doctrine.ts`, `audit-jsr-package.ts`, `F-22`..`F-25`) |
| `.llm/harness/gates/release-gates.md`           | Release-gate class (`scaffold.runtime`, `e2e-cli-prod`)                        |
| `.llm/harness/evaluator/anti-pattern-catalog.md` | NetScript `AP-1`..`AP-35` evaluator quick reference                           |
| `.llm/harness/debt/arch-debt.md`                | Persistent architecture debt registry                                          |
| `.llm/harness/workflow/tooling.md`              | Mandatory NetScript validation, dependency, and maintainer tooling index       |

## Doctrine Primary Files

| File                                                                   | Use                                                      |
| ---------------------------------------------------------------------- | -------------------------------------------------------- |
| `docs/architecture/doctrine/01-thesis-and-axioms.md`                   | Thesis and A1-A14                                        |
| `docs/architecture/doctrine/02-public-surface.md`                      | Public exports, `mod.ts`, README and JSR surface         |
| `docs/architecture/doctrine/03-base-and-derived-classes.md`            | Stub-only bases, inheritance limits                      |
| `docs/architecture/doctrine/04-modules-and-helpers.md`                 | Helpers, adapters, Web Platform and `@std/*` first       |
| `docs/architecture/doctrine/05-folder-structure.md`                    | Role vocabulary, layering, file shape                    |
| `docs/architecture/doctrine/06-archetypes.md`                          | Six package archetypes and selection order               |
| `docs/architecture/doctrine/07-composition-and-extension.md`           | Composition roots, constructor injection, extension axes |
| `docs/architecture/doctrine/08-runtime-state-failure.md`               | Stateful runtime, supervision, cancellation, failure     |
| `docs/architecture/doctrine/09-anti-patterns-and-fitness-functions.md` | AP-1..AP-27, F-1..F-19 and F-21 (cross-references Ch. 13 for AP-28..AP-35 and F-22..F-25) |
| `docs/architecture/doctrine/10-codebase-verdict-and-handoff.md`        | Current verdict per package and debt seed                |
| `docs/architecture/doctrine/11-plugin-thinness-and-base-seams.md`      | What a plugin owns, base contract and service seams      |
| `docs/architecture/doctrine/12-public-writing.md`                      | Rules for every text a user reads (AP-27, F-21)          |
| `docs/architecture/doctrine/13-testing-ci-and-hygiene.md`              | Testing, CI efficiency, run-artifact & README hygiene (AP-28..AP-35, F-22..F-25) |

## Axiom Digest

This digest is a navigation aid only. Read the doctrine file before making or evaluating a
package/plugin change.

| Axiom | Navigation summary                                                                |
| ----- | --------------------------------------------------------------------------------- |
| A1    | Public types are designed before implementation.                                  |
| A2    | Published boundaries optimize for one concern, not hidden convenience.            |
| A3    | The 80 percent case is one chained call; advanced cases unfold one method deeper. |
| A4    | Base classes are stub-only contracts; concrete classes delegate.                  |
| A5    | Composition over inheritance by default.                                          |
| A6    | Helpers require a real justification.                                             |
| A7    | Web Platform and `@std/*` come before local substitutes.                          |
| A8    | Folders and files each name one concern.                                          |
| A9    | The six archetypes determine the minimum viable package shape.                    |
| A10   | Composition root over container; constructor injection by default.                |
| A11   | Extension axes are named before abstraction.                                      |
| A12   | Durable workflows are state machines.                                             |
| A13   | Crash boundaries are explicit.                                                    |
| A14   | Tests, static gates, JSR gates, and fitness functions preserve the doctrine.      |

## Scope Boundary

The doctrine governs `packages/` and `plugins/`. Work touching apps, services, background workers,
and infrastructure uses the relevant scope overlay (`archetypes/SCOPE-*.md`) and normal validation
gates unless it modifies a package/plugin surface.
