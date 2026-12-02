# Plan — Native A2UI 1.0 and MCP Apps (MCPUI) Agent UI Stack

- **RFC:** `rfcs/0000-a2ui-and-mcp-apps.md`
- **Tracking Epic:** `#2741` (milestone `0.0.11`)
- **Child Slices:** `#2742` (S1), `#2743` (S2), `#2744` (S3), `#2745` (S4), `#2746` (S5), `#2747`
  (S6), `#2748` (S7)

## Execution Sequence

1. **RFC & Provenance PR (`docs/rfc-a2ui-mcp-apps`):**
   - Publish draft RFC, empirical probes (`P1`–`P5`), and harness provenance artifacts.
   - Run independent `PLAN-EVAL` Pass 1 with `codex` / `gpt-6.2-astra` (`reasoningEffort: xhigh`).
   - If changes requested, resolve all findings and run subsequent pass(es) with `antigravity` /
     `gemini-4-hydrogen` (`thought_level: xhigh`) until `APPROVED`.
   - Assign next free RFC number against `origin/main`, flip status to `Accepted`, merge PR after
     green CI.
2. **Slice S1 (`#2742`):** `@netscript/ai/a2ui` zero-dep protocol v1.0 core, schemas,
   `A2uiSurfaceStore`, 14 Basic Catalog functions, `OriginCheckedLinkPolicy`.
3. **Slices S2 (`#2743`), S3 (`#2744`), S4 (`#2745`):** Parallelizable after S1:
   - S2: `@netscript/ai/a2ui/express` streaming parser/compiler/decompiler (`isFinal`) +
     `@netscript/ai/a2ui/macros` TS Macro Engine.
   - S3: `@netscript/contracts/mcp`, `@netscript/ai/mcp-apps`, `@netscript/ai/a2ui/mcp`,
     `@netscript/ai/mcp` metadata/visibility/per-call auth.
   - S4: `@netscript/fresh-ui/tokens` (`guest-tokens.css` + `mcp-ui-styles.json`) +
     `@netscript/fresh-ui/a2ui` `contracts.json` catalog compiler.
4. **Slice S5 (`#2746`):** `@netscript/fresh-ui/a2ui` Preact + `@preact/signals` `<A2uiSurface>` &
   `@netscript/fresh-ui/mcp-apps` `<McpAppFrame>` (`ext-apps@2.0.4`), A2UI `McpApp`, opt-in
   `<HtmlWidgetFrame>`.
5. **Slice S6 (`#2747`):** `@netscript/fresh/ai` One-Projection Law folding &
   `@netscript/fresh/ai/sandbox` double-iframe proxy + per-user `createMcpAppCallHandler` +
   `createA2uiActionHandler`.
6. **Slice S7 (`#2748`):** `@netscript/cli` scaffolding (`ui:add a2ui|mcp-apps`, `tokens build`,
   `ui:catalog`), Registry v2 items, RFC 0010 plugin kinds (`a2ui-catalog`, `mcp-app-resource`),
   docs, and full `scaffold.runtime` E2E gate.

## Non-Negotiable Acceptance Gates

- `+0` root `mod.ts` exports across all modified packages (Doctrine F-5).
- Zero Zod 3 / Lit / React runtime dependencies (`deno task deps:check`).
- `packages/fresh/tests/ai-browser-import_test.ts` green on every PR touching `packages/fresh`.
- Strict AP-26 hygiene on all commits, artifacts, PRs, and issues.
- Independent evaluator sign-off before merging RFC and before merging each implementation slice.
