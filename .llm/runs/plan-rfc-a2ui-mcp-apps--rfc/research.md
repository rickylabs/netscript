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
    `"version": "1.0"`. `createSurface` carries at most one optional surface-level default
    `catalogId` (no `catalogs` array); components override via `@catalogId` and function calls via
    `catalogId`; explicit `null` in `updateDataModel` deletes at `path`.
  - `renderer_to_agent.json`: 4 message types (`action`, `callAgentFunction`,
    `rendererFunctionResponse` [carries `functionCallId`, no `surfaceId`], `error`), with strict
    error codes `VALIDATION_FAILED`, `UNALLOWED_PARENT`, `UNALLOWED_CHILD`.
  - `common_types.json`: `@` reserved prefix (`@path`, `@call`, `@index`, `@catalogId`,
    `@accessibility`, `@metadata`, `@checks`), UAX #31 identifier grammar
    (`^[\p{XID_Start}_][\p{XID_Continue}]*$`).
- **Basic Catalog v1.0 (`https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json`):** 18
  components (`Text` with `variant: "caption" | "body"`, `Image`, `Icon`, `Video`, `AudioPlayer`,
  `Row`, `Column`, `List`, `Card`, `Tabs`, `Modal`, `Divider`, `Button`, `TextField`, `CheckBox`,
  `ChoicePicker`, `Slider`, `DateTimeInput`) and 14 functions (`required`, `regex`, `length`,
  `numeric`, `email`, `formatString`, `formatNumber`, `formatCurrency`, `formatDate`, `pluralize`,
  `openUrl`, `and`, `or`, `not`).
- **Official A2UI MCP Catalog v1.0
  (`https://a2ui.org/specification/v1_0/catalogs/mcp/catalog.json`):** `McpApp` component + 5
  functions (`callMcpTool`, `transformData` [JMESPath], `updateDataModel`, `split`, `regexCapture`).
- **A2UI Express (`specification/inference_formats/express/Express.g4`):** 190-line ANTLR4 grammar —
  double-quoted string forms only (`"..."`, `"""..."""`, `r"..."`, `r"""..."""`), `$` data paths,
  `?` validation checks, ordinary named calls, `@` system functions, `_` sentinel, comments
  (`#`/`//`/`/*...*/`), `;` separators. Streaming conformance lives in
  `conformance/agent/express/response_streaming.yaml`.
- **Server-Side Macros (`a2ui.org/guides/macros`):** Expand domain calls into catalog components and
  hydrate sensitive backend data into `dataModel` on the server. **Upstream gap verified
  (`typescript/agents/a2ui_agent/KNOWN_GAPS.md`):** `@a2ui/agent@0.3.0` does **not** yet implement
  TypeScript macros (`agent/macros/` unimplemented) and drops `is_final` truncation signals at the
  compile boundary.

### 1.2 MCP Apps (`io.modelcontextprotocol/ui`, `modelcontextprotocol/ext-apps@2.0.4` / `mcpui.dev`)

- Formal evolution of `mcpui.dev` (`@mcp-ui/server`, `@mcp-ui/client`) into the official MCP Apps
  extension aligned with MCP `2026-07-28`.
- **Protocol version:** `2026-01-26` (`EXTENSION_ID = "io.modelcontextprotocol/ui"`,
  `RESOURCE_MIME_TYPE = "text/html;profile=mcp-app"`, `RESOURCE_URI_META_KEY = "ui/resourceUri"`).
  - Tool-level `_meta.ui`: `resourceUri`, `visibility: ("model" | "app")[]` (defaults to both when
    omitted; no `"both"` literal).
  - Resource-level `_meta.ui` (on `resources/read` content, with `resources/list` fallback): `csp`,
    `permissions`, `prefersBorder`, `domain`.
- **Two-origin double-iframe sandbox proxy (normative web-host contract):** Host and outer proxy
  MUST have **different origins**; outer proxy has `sandbox="allow-scripts allow-same-origin"` and
  HTTP `frame-ancestors <allowedHostOrigin>` (not `X-Frame-Options: SAMEORIGIN`); inner guest
  `srcdoc` has `sandbox="allow-scripts"` (opaque origin, isolated guest CSP).
- **Exact host-style key set:** Verified **76** `McpUiStyleVariableKey` variables in pinned
  `modelcontextprotocol/ext-apps@2.0.4/src/spec.types.ts`.

### 1.3 Exploratory Upstream npm Dependency Checks on Deno 2.9.8

- Exploratory `deno info --json --minimum-dependency-age=0`:
  - `npm:@a2ui/web_core@0.17.0/v1_0`: 12 npm packages — pulls `zod@3.25.76` +
    `zod-to-json-schema@3.25.2_zod@3.25.76` + `lit@3.3.3` + `@lit/context@1.1.6` +
    `@lit-labs/ssr-dom-shim@1.6.0`.
  - `npm:@a2ui/agent@0.3.0`: 14 npm packages — pulls `@a2ui/web_core@0.17.0` (`zod@3.25.76` +
    `lit@3.3.3`) + `antlr4ng@3.0.16`.
  - `npm:@a2ui/catalog-mcp@0.2.0`: 106 npm packages — pulls `zod@3.25.76`, `lit@3.3.3`,
    `@modelcontextprotocol/ext-apps@1.7.5`, `@modelcontextprotocol/sdk@1.32.2`, `ajv@8.20.0`.
- Reproducible Probe P2 (`deno info --json --no-config --no-lock`):
  - `npm:@modelcontextprotocol/ext-apps@2.0.4/{app-bridge,server}`: **15 npm packages** — resolves
    cleanly onto `zod@4.6.7`, `@standard-schema/spec@1.1.0`, `@modelcontextprotocol/client@2.4.0`,
    `@modelcontextprotocol/core@2.4.0` (0 Zod 3, 0 Lit, 0 React). Workspace lock enforcement runs
    via `deno task deps:check:zod` once Slice S5 adds `ext-apps@2.0.4` to root `deno.json`.

## 2. NetScript Existing Seams & Verified Gaps (**source-inspected**)

1. **MCP `2026-07-28` & oRPC auto-MCP (`PR #2719` / `#2712` & `Epic #1698`):**
   - PR `#2719` is itself an RFC whose future S1 owns `packages/contracts/mcp.ts`
     (`@netscript/contracts/mcp` does not exist on `main` yet). It explicitly defers MCP `resources`
     and has zero coverage of `io.modelcontextprotocol/ui` or `application/a2ui+json`. Slice S8
     (`#2750`) explicitly depends on PR `#2719` S1 implementation.
   - Epic `#1698` (`#1699`–`#1702`) retains ownership of standalone `2026-07-28` MCP client/server
     adapters.
   - `packages/ai/src/mcp/adapters/tanstack-connector.ts` consumes reduced TanStack tools (dropping
     raw `_meta`) and stringifies `content` only (dropping `structuredContent`). `McpTransport` has
     optional per-connection `readResource`, lacking pool-level routing and delegated per-call auth.
2. **Existing generative UI stubs (`@netscript/ai/tools` + `@netscript/fresh-ui/ai/render-ui`):**
   - `packages/ai/src/tools/domain/render-ui.ts` demonstrates `@netscript/ai`'s
     zero-runtime-dependency `StandardSchemaV1` validator pattern (`packages/ai/deno.json` imports
     `@standard-schema/spec`, not `zod`).
   - `packages/fresh-ui/src/ai/render-ui.tsx` supports 8 block types (`stack`, `grid`, `section`,
     `chart`, `metric`, `table`, `list`, `card`) with `RENDER_UI_MAX_DEPTH = 6`.
3. **Existing MCP sandbox prototype & durable chat replay (`packages/fresh`):**
   - `createMcpSandboxHandler` uses a single iframe with invalid `'ui://...'` CSP;
     `createMcpAppCallHandler` reads caller-controlled `serverId` from URL/body with no server-held
     grant, CSRF, or delegated client.
   - `packages/fresh/src/internal/chat-message-replay.ts` (`createChatMessageReplay`) feeds chunks
     through TanStack `StreamProcessor` alongside NetScript `CUSTOM` chunks before
     `projectChatSnapshot` runs;
     `packages/cli/src/kernel/assets/showcase/ai/server/chat.ts.template` feeds
     `snapshot.nativeMessages` back into `convertMessagesToModelMessages` on Turn 2+.
   - `packages/fresh/tests/ai-browser-import_test.ts` enforces zero `node:`, `@netscript/logger`,
     `@netscript/kv`, or `@netscript/service` edges from `@netscript/fresh/ai`.
4. **Design System & Figma Sync (`@netscript/fresh-ui` + `tools/figma-plugin` + `@netscript/cli`):**
   - `packages/fresh-ui/contracts.json` ships 104 `ComponentContract` definitions (87 `shipped`),
     exposing `specId` and `tokenRoles` (not Figma `nodeId`/`componentKey` — deferred to `#2568`).
   - `packages/fresh-ui/tokens.ts` (`buildTokens()`, Style Dictionary 5.7.1) provides all semantic
     tokens needed to derive `guest-tokens.css` and all 76 `McpUiStyleVariableKey` variables.
5. **RFC 0010 (`#922`, `#928`, `#930`, `#937`) & `#2737`:**
   - `packages/plugin-frontend-core/` does not exist on `main` yet; Slice S9 (`#2751`) explicitly
     depends on `#928`, `#930`, and `#937`, keeping S1–S7 unblocked.
