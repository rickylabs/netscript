# Research — RFC: Native A2UI 1.0 & MCP Apps (MCPUI) Agent UI Stack

- **Baseline:** `origin/main` `cbb9e2f0f` (NetScript `0.0.10`, Deno `2.9.8`)
- **Target milestone:** `0.0.11`
- **AP-26 Compliance:** Strictly framework-generic and `acme` synthetic examples only; zero private
  consumer references.

## 1. External Standards Audited (**source-inspected**)

### 1.1 A2UI v1.0 (`https://a2ui.org`, `a2ui-project/a2ui`)

- **Wire Schemas (`specification/v1_0/json/`):**
  - `agent_to_renderer.json`: 6 message types (`createSurface`, `updateComponents`,
    `updateDataModel`, `deleteSurface`, `callRendererFunction`, `agentFunctionResponse`),
    `"version": "1.0"`. Single-message `createSurface` carries inline `components` and `dataModel`.
  - `renderer_to_agent.json`: 4 message types (`action`, `callAgentFunction`,
    `rendererFunctionResponse`, `error`), with strict error codes `VALIDATION_FAILED`,
    `UNALLOWED_PARENT`, `UNALLOWED_CHILD`.
  - `common_types.json`: `@` reserved prefix (`@path`, `@call`, `@index`, `@catalogId`,
    `@accessibility`, `@metadata`, `@checks`), UAX #31 identifier grammar
    (`^[\p{XID_Start}_][\p{XID_Continue}]*$`).
- **Basic Catalog v1.0 (`https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json`):** 18
  components (`Text`, `Image`, `Icon`, `Video`, `AudioPlayer`, `Row`, `Column`, `List`, `Card`,
  `Tabs`, `Modal`, `Divider`, `Button`, `TextField`, `CheckBox`, `ChoicePicker`, `Slider`,
  `DateTimeInput`) and 14 functions (`required`, `regex`, `length`, `numeric`, `email`,
  `formatString`, `formatNumber`, `formatCurrency`, `formatDate`, `pluralize`, `openUrl`, `and`,
  `or`, `not`).
- **Official A2UI MCP Catalog v1.0
  (`https://a2ui.org/specification/v1_0/catalogs/mcp/catalog.json`):** `McpApp` component
  (double-iframe sandbox, `htmlContent`, `title`, `allowedTools`, `allowedFunctions`, two-way
  `data.paths` with reserved `toolInput`/`toolResult`/`modelContext`, `csp`, `permissions`) + 5
  functions (`callMcpTool`, `transformData` JMESPath, `updateDataModel`, `split`, `regexCapture`).
- **A2UI Express (`specification/inference_formats/express/Express.g4`):** 190-line ANTLR4 grammar
  for compact positional/named DSL + `$` data paths + `?` validation checks.
- **Server-Side Macros (`a2ui.org/guides/macros`):** Expand coarse domain calls into catalog
  components + hydrate sensitive backend data into `dataModel` on the server so raw operational
  metrics/logs/rows never enter LLM context. **Upstream gap verified
  (`typescript/agents/a2ui_agent/KNOWN_GAPS.md`):** `@a2ui/agent@0.3.0` does **not** yet implement
  TypeScript macros (`agent/macros/` unimplemented) and drops `is_final` truncation signals at the
  compile boundary.

### 1.2 MCP Apps (`io.modelcontextprotocol/ui`, `modelcontextprotocol/ext-apps` / `mcpui.dev`)

- Formal evolution of `mcpui.dev` (`@mcp-ui/server`, `@mcp-ui/client`) into the official MCP Apps
  extension aligned with MCP `2026-07-28`.
- **Protocol version:** `2026-01-26` (`EXTENSION_ID = "io.modelcontextprotocol/ui"`,
  `RESOURCE_MIME_TYPE = "text/html;profile=mcp-app"`, `RESOURCE_URI_META_KEY = "ui/resourceUri"`
  legacy fallback, modern `_meta.ui.resourceUri`, `_meta.ui.visibility: ("model" | "app")[]`,
  `_meta.ui.csp`, `_meta.ui.permissions`).
- **Double-iframe sandbox proxy:** Host ↔ same-origin proxy (`ui/notifications/sandbox-proxy-ready`
  → `ui/notifications/sandbox-resource-ready`) ↔ opaque-origin inner `srcdoc` iframe (no
  `allow-same-origin`, no `allow-popups` by default, capture-phase click interception) speaking
  JSON-RPC 2.0 via `AppBridge` (`ui/initialize`, `ui/notifications/initialized`,
  `ui/notifications/tool-input`, `ui/notifications/tool-result`,
  `ui/notifications/host-context-changed` carrying 69 `McpUiStyleVariableKey` CSS vars,
  `ui/notifications/size-changed`, `tools/call`, `ui/open-link`, `ui/message`,
  `ui/update-model-context`, `ui/download-file`).

### 1.3 Upstream npm Dependency Audit on Deno 2.9.8 (**measured**)

- `npm:@a2ui/web_core@0.17.0/v1_0`: 12 npm packages — pulls `zod@3.25.76` +
  `zod-to-json-schema@3.25.2_zod@3.25.76` + `lit@3.3.3` + `@lit/context@1.1.6` +
  `@lit-labs/ssr-dom-shim@1.6.0` (**violates `deps:check:zod`**).
- `npm:@a2ui/agent@0.3.0`: 14 npm packages — pulls `@a2ui/web_core@0.17.0` (`zod@3.25.76` +
  `lit@3.3.3`) + `antlr4ng@3.0.16`, lacks TS macros and drops `is_final`.
- `npm:@a2ui/catalog-mcp@0.2.0`: 106 npm packages — pulls `zod@3.25.76`, `lit@3.3.3`,
  `@modelcontextprotocol/ext-apps@1.7.5`, `@modelcontextprotocol/sdk@1.32.2` (legacy v1),
  `ajv@8.20.0`.
- `npm:@modelcontextprotocol/ext-apps@2.0.4/app-bridge`: **15 npm packages** — resolves cleanly onto
  `zod@4.6.7`, `@standard-schema/spec@1.1.0`, `@modelcontextprotocol/client@2.4.0`,
  `@modelcontextprotocol/core@2.4.0` (zero Zod 3, zero Lit, zero React).

## 2. NetScript Existing Seams & Verified Gaps (**source-inspected**)

1. **MCP `2026-07-28` & oRPC auto-MCP (`PR #2719` / `#2712` & `Epic #1698`):**
   - PR `#2719` covers dual-era `2026-07-28` + `2025-11-25` MCP **tools** via `@orpc/mcp` +
     `@modelcontextprotocol/server@2.3.1`, explicitly deferring MCP `resources` and carrying zero
     `io.modelcontextprotocol/ui`, `ui://`, `_meta.ui.visibility`, or `application/a2ui+json` seams.
   - Epic `#1698` (`#1699`, `#1701`, `#1702`) covers standalone `2026-07-28` server/client cores in
     theme milestone `AI & MCP Stack`.
   - `@netscript/ai/mcp` (`packages/ai/src/ports/mcp-transport.ts`, `tanstack-connector.ts`) drops
     tool `_meta` (cannot filter `visibility: ['app']`), stringifies `structuredContent`, extracts
     only `ui://` (not `application/a2ui+json`), lacks `pool.readResource(serverId, uri)`, and has
     no per-call delegated auth context.
2. **Existing generative UI stubs (`@netscript/ai/tools` + `@netscript/fresh-ui/ai/render-ui` +
   `src/chat/parse-blocks.ts`):**
   - `renderUiTool` (`{ component, props, title }`) and `renderUiPayload` (hardcoded 8-block switch,
     AP-24 violation) lack A2UI v1.0 catalog protocol, `@path` reactive data binding, server-side
     macros, Express compression, bidirectional actions, multi-catalog mixing, and `contracts.json`
     integration.
3. **Existing MCP sandbox prototype (`@netscript/fresh/ai/sandbox` + `McpUiWidget.tsx`):**
   - `createMcpSandboxHandler` renders a single iframe `?uri=ui://...` with an invalid quoted
     `'ui://...'` CSP token, no double-iframe proxy handshake, no `_meta.ui.csp` /
     `_meta.ui.permissions`, no `McpUiHostStyles` mapping, and no capture-phase link interception.
   - `createMcpAppCallHandler` has no per-user authorization/principal hook, no session ownership
     check, no per-user delegated client resolver, and no `_meta.ui.visibility` enforcement.
   - `McpUiWidget.tsx` renders a bare `<iframe>` with no `AppBridge` JSON-RPC bridge, no
     `tool-input`/`tool-result`/`host-context-changed`/`size-changed`/`open-link`/`tools/call`, and
     no streaming HTML arrival guard (though it establishes the critical
     `h('iframe', { key: props.theme })` Fresh precompile-safe remount invariant!).
4. **Design System & Figma Sync (`@netscript/fresh-ui` + `tools/figma-plugin` + `@netscript/cli`):**
   - `packages/fresh-ui/contracts.json` ships 104 machine-readable Figma-backed `ComponentContract`
     definitions — ready to compile directly into an A2UI v1.0 catalog with zero parallel schema
     duplication.
   - `packages/fresh-ui/tokens.ts` (`buildTokens` / Style Dictionary 5.7.1 + DTCG 2025.10 +
     `tools/figma-plugin`) emits `APP_TOKEN_FILES` — ready to emit `guest-tokens.css` and
     `mcp-ui-styles.json` directly so Figma round-trips automatically theme A2UI surfaces, MCP Apps,
     and opt-in HTML widgets.
5. **RFC 0010 (`rfcs/0010-frontend-contribution.md`, `#922`, `#928`–`#940`):**
   - Unifies `app` and `devtools` contributions behind `ContributionEnvelope`,
     `FrontendKindRegistry` (AP-24), transactional `.netscript/generated/app/` emitters,
     presence-only secret redaction, and 6-state doctor taxonomy — ready for additive `a2ui-catalog`
     and `mcp-app-resource` contribution kinds.
6. **Browser-safety invariant (`packages/fresh/tests/ai-browser-import_test.ts`):**
   - `@netscript/fresh/ai` MUST remain free of `node:`, `@netscript/logger`, `@netscript/kv`, and
     `@netscript/service` runtime edges.
