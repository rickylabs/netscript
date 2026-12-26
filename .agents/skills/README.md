# NetScript Skills

Agent skills for the NetScript repo. Fourteen focused `SKILL.md` files that teach an LLM agent how
to operate this codebase end-to-end without re-deriving rules and commands from scratch.

> **Install the version that matches your NetScript version.** Skills ship in lockstep with the
> codebase. Keep the git ref aligned with the branch you are working on.

---

## What's in the box (14 active skills)

| Skill                      | Scope                                                                                                  | Status |
| -------------------------- | ------------------------------------------------------------------------------------------------------ | ------ |
| `netscript-doctrine`       | **CORE** — Navigate the 13-chapter architecture doctrine (`packages/`, `plugins/`, tests/CI/hygiene).  | active |
| `netscript-harness`        | **CORE** — NetScript archetypes, gates (`F-1`..`F-25`), Plan-Gate, debt registry, and Harness handoff. | active |
| `netscript-tools`          | **CORE** — Structured Deno wrappers, durable receipts, hygiene gates (`F-22`..`F-24`), lock hygiene.   | active |
| `netscript-pr`             | **CORE** — Branches, PR templates, closing keywords, close-gate, label taxonomy, and milestones.       | active |
| `jsr-audit`                | **CORE** — Audit packages for JSR readiness. Required Plan-Gate input for package/plugin waves.        | active |
| `netscript-deno-toolchain` | Native Deno 2.9 dependency, audit, version bump, publish, and `deno doc` inspection toolchain.         | active |
| `netscript-cli`            | CLI commands, scaffold, maintainer CLI, plugin lifecycle, Aspire scaffold checks, and E2E suites.      | active |
| `netscript-release`        | Canary-first release workflow, OIDC publish, race-free production E2E verification, and rollback.      | active |
| `netscript-writing`        | Write and check public text: docs pages, READMEs, JSDoc, CLI output, error messages, release notes.    | active |
| `slop-sense`               | Editorial second pass on public text: score generic prose patterns and tighten copy while keeping facts.| active |
| `deno-fresh`               | Frontend development with Fresh 3, Preact, islands, Tailwind CSS, and Vite in Deno.                    | active |
| `fresh-ui-horizontal`      | Execute `@netscript/fresh-ui` design-system slices (registry to scaffolded UI page) under Harness v3.  | active |
| `aspire`                   | Diagnose and operate running Aspire distributed applications with the Aspire CLI.                      | active |
| `aspire-upgrade`           | Upgrade pinned Aspire versions: pin map, fixture re-record, carrier chain, parity gate, runtime proof. | active |

`.agents/skills/` is the single repository-skill source for every agent. Claude Code discovers that
source through the lone `.claude/skills/repo-skills/SKILL.md` bridge and reads the matching skill
here directly; repository skills are never copied into `.claude/skills/`.

---

## Router

If a prompt is vague, route it to the narrowest skill that fits:

- `packages/` or `plugins/` architecture → `netscript-doctrine`
- `use harness`, archetypes, Plan-Gate, or debt → `netscript-harness`
- Repo wrappers, receipts, F-22..F-24 hygiene gates, or lock hygiene → `netscript-tools`
- Branches, PRs, issues, labels, milestones, or close-gate → `netscript-pr`
- JSR readiness or publish audit → `jsr-audit`
- Dependency versions, `deno outdated/why/audit/doc`, or catalogs → `netscript-deno-toolchain`
- CLI, scaffolding, plugin install/doctor, or `e2e:cli` → `netscript-cli`
- Release cuts, canary verification, or rollback → `netscript-release`
- Documentation page, README, JSDoc, error message, or release note → `netscript-writing`
- Text that reads as generated, or a second pass after `docs:copy` → `slop-sense`
- Fresh 3 / Preact / Tailwind frontend → `deno-fresh`
- `@netscript/fresh-ui` horizontal design-system slice → `fresh-ui-horizontal`
- Running Aspire AppHost diagnostics (`aspire ps/logs/otel/describe`) → `aspire`
- Taking a new Aspire release (patch/minor/major pin bump) → `aspire-upgrade`
- Anything else → ask for clarification rather than guess

---

## Skill shape

Every skill follows the same shape:

1. **Preamble** — YAML frontmatter with `name`, `description`, and optional metadata.
2. **Canonical mental-model headline** — One sentence that captures the skill's core idea.
3. **When to Use** — Specific triggers that activate this skill.
4. **When Not to Use** — Boundaries; what this skill does not cover.
5. **Key Concepts** — The vocabulary an agent needs to reason about this domain.
6. **Workflow** — The typical sequence of actions when this skill is active.
7. **Common Pitfalls** — Mistakes LLMs commonly make in this domain.
8. **Reference Files** — Canonical files this skill points to.
9. **Checklist** — Quick verification steps before handing off.

See [`DEVELOPING.md`](DEVELOPING.md) for the full authoring guide.

---

## Versioning

Skills are versioned in lockstep with the NetScript codebase. The skill surface (commands it
references, exit codes it expects, capability claims it makes) tracks the repo's current branch. Pin
per-branch to keep skills, harness, and doctrine coherent.

---

## Contributing

Read [`DEVELOPING.md`](DEVELOPING.md) before adding or rewriting a `SKILL.md`.
