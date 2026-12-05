# NetScript Claude Code Bootstrap

@AGENTS.md

## Claude Supervisor Rules

- Treat this file as Claude-specific startup context only. Cross-agent doctrine remains in
  `AGENTS.md`, `.agents/skills/`, and `.llm/harness/`.
- For harnessed NetScript work, Claude coordinates and implementation runs in a separate session
  per `harness.config.json`. Evaluation follows `.llm/harness/workflow/lane-policy.md`: the first
  review is always an opposite-family session, and OpenRouter is the last resort and never serves
  heavy-priced models.
- Repository skills have one authoritative home: `.agents/skills/`. Before invoking a repo skill by
  name, read `.agents/skills/<name>/SKILL.md` directly. The lone
  `.claude/skills/repo-skills/SKILL.md` entry is discovery guidance, not a copy of that tree.
- Use `.llm/tools/maint/claude/validate-claude-surface.ts` when Claude configuration, skills, hooks,
  or agent orchestration docs change.
- Never copy or synchronize repository skills into `.claude/skills/`; update only the authoritative
  `.agents/skills/` source.

## Reasoning Policy

- Select the model from the `routing` section of the root `harness.config.json` (summarized in
  `.llm/harness/workflow/lane-policy.md`) and pass the resulting identity explicitly to the
  launcher. Do not maintain a second routing table here.

## Claude Workflow Policy

- Treat Claude dynamic workflows / Ultracode as an expensive supervisor accelerator for hard
  planning, research synthesis, and orchestration design.
- Do not use Claude workflows as the default implementation lane for NetScript harness slices.
- Implementation runs in a separate session per `harness.config.json`.
- When a workflow is justified, cap its role to producing a compact plan, agent briefs, or evaluator
  prompts that are then handed to the selected implementation or evaluation session.

### Documentation-authoring exception (recorded 2026-06-18)

- **Documentation authoring** (Markdown/Lume content, per-package README + reference prose,
  internal-doc consolidation) MAY use a Claude dynamic workflow as the implementation lane.
  Rationale: doc quality is language-dominated and the canonical documentation route is optimized
  for that work; authoring touches **no `packages/`/`plugins/` source code** — so the
  supervisor-does-not-write-framework-code boundary is not crossed.
- Conditions on this exception:
  - Authoring agents run **under the harness SKILL** (`netscript-harness` + the relevant domain
    skills: `jsr-audit`, `netscript-doctrine`, `deno-fresh` as applicable) so output respects
    doctrine, the publish surface, and gates.
  - Route model/provider/effort per slice from `.llm/harness/workflow/lane-policy.md`.
  - **Validation stays in a separate opposite-family session** with a per-package/per-domain verdict
    — the Claude workflow is the generator only; it does not self-certify.
  - Any change to **framework source** (e.g. the `@netscript/fresh-ui` `*Namespace` type exports)
    runs in a separate implementation session per `harness.config.json`, never the Claude workflow.
- This exception is scoped to documentation. Framework/plugin implementation slices run in a
  separate implementation session per the rules above.
