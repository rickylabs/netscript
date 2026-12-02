# Worklog — `plan-rfc-a2ui-mcp-apps--rfc`

## 2026-12-02 — Research, Empirical Probing, RFC Drafting & Issue Creation

- **External & Repo Research:**
  - Verified Google A2UI v1.0 wire schemas (`specification/v1_0/json/*.json`), Basic Catalog v1.0,
    official A2UI MCP Catalog v1.0, Express grammar (`Express.g4`), and Better Stack technical
    walkthrough (`youtu.be/qFAbevIeJN0`).
  - Verified MCP Apps (`modelcontextprotocol/ext-apps@2.0.4`, `io.modelcontextprotocol/ui`,
    `2026-01-26` + draft specs).
  - Audited PR `#2719` (`#2712`, oRPC v2 auto-MCP) and Epic `#1698` (`2026-07-28` MCP core);
    documented exact resource/metadata/visibility/per-call-auth gaps closed by this RFC.
  - Audited `packages/ai`, `packages/contracts`, `packages/plugin-ai-core`, `packages/fresh`,
    `packages/fresh-ui` (`contracts.json` 104 specs, `tokens.ts`, `McpUiWidget.tsx`,
    `render-ui.tsx`), `packages/cli`, and `tools/figma-plugin`.
- **Empirical Probes (Deno `2.9.8`):**
  - Wrote `.llm/runs/plan-rfc-a2ui-mcp-apps--rfc/probes/a2ui-mcp-apps-probes.ts` (`P1`–`P5`).
  - Verified 5/5 PASS (`deno test`, `deno lint`, `deno check --unstable-kv`), empirically proving
    `@a2ui/*` pulls `zod@3.25.76` + `lit@3.3.3` while `@modelcontextprotocol/ext-apps@2.0.4`
    resolves cleanly onto `zod@4.6.7` + `@modelcontextprotocol/{client,core}@2.4.0`.
- **RFC & Issues (`0.0.11`):**
  - Drafted `rfcs/0000-a2ui-and-mcp-apps.md` and run provenance under
    `.llm/runs/plan-rfc-a2ui-mcp-apps--rfc/`.
  - Created Epic `#2741` and slice issues `#2742`–`#2748` (`S1`–`S7`) assigned to milestone
    `0.0.11`.
- **Next:** Run local validation (`docs:links`, probes re-run, AP-26 grep), push
  `docs/rfc-a2ui-mcp-apps`, open Draft RFC PR, and launch independent `PLAN-EVAL` Pass 1 with
  `codex` / `gpt-6.2-astra` (`reasoningEffort: xhigh`).
