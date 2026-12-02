# Plan — Native A2UI 1.0 and MCP Apps (MCPUI) Agent UI Stack

- **RFC:** `rfcs/0014-a2ui-and-mcp-apps.md` (Draft PR `#2749`)
- **Tracking Epic:** `#2741` (milestone `0.0.11`)
- **Unblocked Core Slices:** `#2742` (S1), `#2743` (S2), `#2744` (S3), `#2745` (S4), `#2746` (S5),
  `#2747` (S6), `#2748` (S7)
- **Externally Predecessor-Gated Slices:** `#2750` (S8, after PR `#2719` S1 implementation), `#2751`
  (S9, after RFC 0010 `#928`/`#930`/`#937`)

## Execution Sequence

1. **RFC & Provenance PR (`docs/rfc-a2ui-mcp-apps`, PR `#2749`):**
   - Pass 1 `PLAN-EVAL` (`codex` / `gpt-6.2-astra` `xhigh`, separate session & vendor family):
     returned `CHANGES_REQUESTED` with 7 blocking findings, 5 important findings, and 2 nits (AP-26
     PASS).
   - Resolve every finding across RFC, probes `P1`–`P5`, provenance, and GitHub issues
     `#2741`–`#2748` + `#2750`–`#2751`.
   - Pass 2 `PLAN-EVAL` (`antigravity` / `gemini-4-hydrogen` `thought_level: xhigh`, separate
     session, per owner's explicit pass-2 instruction recorded verbatim in `worklog.md`).
   - Once validated, assign next free RFC number against `origin/main`, flip status to `Accepted`,
     merge PR `#2749` after green CI.
2. **Slice S1 (`#2742`):** `@netscript/ai/a2ui` zero-runtime-dep `StandardSchemaV1` protocol `"1.0"`
   core (single `createSurface.catalogId`, `@catalogId`, 6 agent-to-renderer & 4 renderer-to-agent
   arms), `A2uiSurfaceStore` (delayed `root`, forward refs, `~0`/`~1`, nested templates, explicit
   `null` delete), 14 Basic Catalog functions (`allowedCallers`, `requiresUserActivation`),
   `OriginCheckedLinkPolicy`, and structural secret guard.
3. **Slices S2 (`#2743`), S3 (`#2744`), S4 (`#2745`):** Parallelizable after S1:
   - S2: `@netscript/ai/a2ui/express` (`Express.g4`, `isFinal`, `response_streaming.yaml` fixtures),
     design-system-agnostic `@netscript/ai/a2ui/macros` (transactional `host-only` `ctx.setData`,
     `sendDataModel: false` lock, structural-abort vs `passthrough`), and canonical `AgentChunk`
     discriminants.
   - S3: `@netscript/ai/mcp-apps` (zero-dep `StandardSchemaV1`, resource-level
     `_meta.ui.{csp,permissions}`, tool-level `visibility: ('model' | 'app')[]`, pre-serialization
     bounded `validateBridgePayload`), `@netscript/ai/a2ui/mcp` (MCP Catalog v1.0 + JMESPath
     `transformData`), raw `@netscript/ai/mcp` discovery/call seam beneath `tanstack-connector.ts` +
     pool `readResource` + per-call delegated auth, and `@netscript/plugin-ai-core` schema
     alignment.
   - S4: `@netscript/fresh-ui/tokens` (`guest-tokens.css` + all 76 `McpUiStyleVariableKey` vars from
     `ext-apps@2.0.4` across all shipped presets) + `@netscript/fresh-ui/a2ui` `contracts.json` →
     `https://netscript.dev/a2ui/fresh-ui/v1.0/catalog.json` compiler (`specId`/`tokenRoles`) +
     colocated `freshUiComponents` builders.
4. **Slice S5 (`#2746`):** `@netscript/fresh-ui/a2ui` Preact + `@preact/signals` `<A2uiSurface>`
   (AP-24, 8-block `render-ui` compat incl. `section`) & `@netscript/fresh-ui/mcp-apps`
   `<McpAppFrame>` (`ext-apps@2.0.4` via `catalog:`, `h('iframe', { key })`, `McpApp.htmlContent`
   denied by default, host-grant intersection, opt-in `<HtmlWidgetFrame>`).
5. **Slice S6 (`#2747`):** `@netscript/fresh/ai` One-Projection Law durable `CUSTOM` encoding
   (`netscript.chat.a2ui` / `netscript.chat.mcp_app`) through `createChatMessageReplay` +
   `StreamProcessor` + `projectChatSnapshot` + `projectHistoryForModel` &
   `@netscript/fresh/ai/sandbox` two-origin double-iframe proxy (`frame-ancestors`, separate
   proxy/guest CSPs, isolated direct-resource mode, real two-origin browser test), server-held
   invocation grants + CSRF + per-user delegated `createMcpAppCallHandler`, and
   `createA2uiActionHandler` with Surface Capability Ledger, atomic single-use Approval Intents, and
   `functionCallId` correlation.
6. **Slice S7 (`#2748`):** `@netscript/fresh-ui` Registry v2 items (no L2→L2 per `#2668`),
   `@netscript/cli` scaffolding (`ui:add a2ui|mcp-apps`, `tokens build` respecting `#2737`,
   `ui:catalog`), `docs/`, and full `e2e:cli run scaffold.runtime`.
7. **Externally Predecessor-Gated Slices:**
   - **S8 (`#2750`):** `@netscript/contracts/mcp` UI resource & visibility descriptors once PR
     `#2719` S1 lands `packages/contracts/mcp.ts`.
   - **S9 (`#2751`):** `@netscript/plugin-frontend-core` RFC 0010 `a2ui-catalog` &
     `mcp-app-resource` contribution kinds once `#928`, `#930`, `#937` land.

## Non-Negotiable Acceptance Gates

- `+0` root `mod.ts` export delta + F-5 per-entrypoint symbol budgets & `publish.include` checks.
- Zero runtime npm dependencies in `@netscript/ai/a2ui*` and `@netscript/ai/mcp-apps`; zero Zod 3 /
  Lit / React (`deno task deps:check`).
- `packages/fresh/tests/ai-browser-import_test.ts` green on every PR touching `packages/fresh`.
- Strict AP-26 hygiene on all commits, artifacts, PRs, and issues.
- Independent cross-family `IMPL-EVAL` sign-off before merging each implementation slice.
