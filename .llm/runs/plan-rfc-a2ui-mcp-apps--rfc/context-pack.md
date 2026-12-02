# Context Pack — RFC: Native A2UI 1.0 and MCP Apps (MCPUI) Agent UI Stack

- **Run ID:** `plan-rfc-a2ui-mcp-apps--rfc`
- **Archetype:** RFC / Architecture Plan (`rfcs/0000-a2ui-and-mcp-apps.md`)
- **Tracking Epic:** `https://github.com/rickylabs/netscript/issues/2741`
- **Target Milestone:** `0.0.11`
- **Base Commit:** `cbb9e2f0f` (`origin/main`, NetScript `0.0.10`)

## Authoritative Inputs Read

### Repo & Doctrine

- `AGENTS.md`
- `.agents/skills/netscript-pr/SKILL.md`
- `.agents/skills/netscript-doctrine/SKILL.md`
- `.agents/skills/netscript-tools/SKILL.md`
- `rfcs/README.md`, `rfcs/0000-template.md`, `rfcs/0010-frontend-contribution.md`
- `docs/architecture/doctrine/02-public-surface.md` (F-5), `06-archetypes.md`,
  `09-anti-patterns-and-fitness-functions.md` (AP-24, AP-26)
- `.llm/tools/deps/check-zod-alignment.ts`, `check-ai-peers.ts`, `scan-npm-catalog-compliance.ts`

### Inspected Framework Code & Active RFCs

- `packages/ai/` (`src/ports/mcp-transport.ts`, `src/tools/domain/render-ui.ts`, `deno.json`,
  `mod.ts`)
- `packages/plugin-ai-core/`
- `packages/contracts/`
- `packages/fresh/` (`src/runtime/ai/mcp-sandbox-handler.ts`,
  `src/runtime/ai/mcp-app-call-handler.ts`, `tests/ai-browser-import_test.ts`)
- `packages/fresh-ui/` (`contracts.json`, `tokens.ts`, `registry.json`,
  `registry/islands/McpUiWidget.tsx`, `src/ai/render-ui.tsx`, `src/chat/parse-blocks.ts`)
- `packages/cli/`, `tools/figma-plugin/`
- Open PR `#2719` (`#2712`, `rfcs/0000-orpc-v2-auto-mcp.md`) and Epic `#1698` (`#1699`–`#1702`, MCP
  `2026-07-28`)

### External Specifications Verified

- Google A2UI v1.0 (`a2ui.org`, `a2ui-project/a2ui`):
  `specification/v1_0/json/{agent_to_renderer,renderer_to_agent,common_types,catalog_definition,agent_capabilities,renderer_capabilities}.json`,
  `catalogs/basic/v1/catalog.json`, `catalogs/mcp/v1/catalog.json`, `Express.g4`, A2UI v1.0 launch &
  Macro/MCP-Apps documentation.
- MCP Apps (`modelcontextprotocol/ext-apps` v2.0.4, `io.modelcontextprotocol/ui`, `2026-01-26` +
  draft specs, `src/constants.ts`, `src/spec.types.ts`).
- Better Stack technical walkthrough (`youtu.be/qFAbevIeJN0`, "Google Just Killed the Chatbot Reply
  (A2UI)") comparing A2UI declarative surfaces vs MCP Apps sandboxed HTML apps.
