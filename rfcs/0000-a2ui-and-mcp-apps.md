---
rfc: 0000
title: Native A2UI 1.0 and MCP Apps (MCPUI) Agent UI Stack
status: Draft
authors: ['@rickylabs']
created: 2026-12-02
tracking-issue: https://github.com/rickylabs/netscript/issues/2741
target-milestone: 0.0.11
---

# Native A2UI 1.0 and MCP Apps (MCPUI) Agent UI Stack

## Summary

This RFC establishes NetScript's first-class, standards-based **Generative & Interactive Agent UI**
architecture by unifying two complementary open protocols — **Google A2UI v1.0** (`a2ui.org`,
declarative native UI) and **MCP Apps / `io.modelcontextprotocol/ui`**
(`modelcontextprotocol/ext-apps`, evolved from `mcpui.dev`, sandboxed interactive web apps) —
directly onto NetScript's existing AI, Fresh, Fresh UI, Design Token / Figma, CLI, oRPC MCP, and RFC
0010 Frontend Contribution spines.

The design delivers a **four-tier progressive rendering stack** with **+0 root `mod.ts` exports** on
existing packages (F-5 compliant), **zero Zod 3 / Lit / React runtime dependencies** (passing
`deps:check:zod`), and strict multi-tenant security defaults:

1. **Zero-dependency, browser-safe A2UI v1.0 protocol core, streaming A2UI Express compiler, and
   first-class TypeScript Macros** (`@netscript/ai/a2ui`, `./a2ui/express`, `./a2ui/macros`,
   `./a2ui/mcp`). Server-side TypeScript macros expand compact agent output into validated A2UI v1.0
   wire JSON while hydrating sensitive operational records directly into `dataModel` on the server —
   cutting output tokens by >20× and keeping raw sensitive payloads out of LLM context.
2. **Protocol-neutral MCP Apps (`2026-01-26`) & A2UI-over-MCP seams** (`@netscript/ai/mcp-apps`,
   `@netscript/ai/mcp`, `@netscript/contracts/mcp`), closing the verified gaps in PR `#2719`
   (`#2712`, oRPC v2 auto-MCP) and Epic `#1698` (`2026-07-28` MCP core) for MCP `resources` (`ui://`
   `text/html;profile=mcp-app`, `a2ui://` `application/a2ui+json`), `_meta.ui.visibility` app-only
   tool hiding, `structuredContent`, and per-user delegated invocation.
3. **Single-source-of-truth Design System & Figma round-trip** (`@netscript/fresh-ui/a2ui`,
   `./mcp-apps`, `./tokens`, Registry v2): deterministically compiles
   `@netscript/fresh-ui/contracts` (`contracts.json`, 104 Figma-backed specs) into the **Fresh-UI
   A2UI v1.0 Catalog**, pairs it with **A2UI Basic Catalog v1.0** and the **Official A2UI MCP
   Catalog v1.0** (`McpApp` + `callMcpTool`) via `@catalogId` mixing, renders natively in Preact +
   `@preact/signals` through an AP-24 typed registry, and derives both `--ns-*` guest tokens and all
   69 MCP Apps `McpUiStyleVariableKey` variables directly from Style Dictionary v5
   (`buildTokens()` + `tools/figma-plugin`).
4. **Hardened Fresh durable-chat & double-iframe sandbox runtime** (`@netscript/fresh/ai`,
   `./ai/sandbox`): extends `projectChatSnapshot` under **THE ONE-PROJECTION LAW**, replaces the
   single-iframe FA3 prototype with a compliant double-iframe MCP Apps sandbox proxy (default-deny
   CSP, validated `_meta.ui.csp` / `_meta.ui.permissions`, capture-phase link interception, bridge
   prototype-pollution/DoS guards, `OriginCheckedLinkPolicy`), upgrades `createMcpAppCallHandler`
   with required-in-production per-user authorization and delegated client resolution, and adds
   `createA2uiActionHandler` for unforgeable server-side actions and durable approval flows.
5. **CLI scaffolding & RFC 0010 plugin contributions** (`@netscript/cli`,
   `@netscript/plugin-frontend-core`): `netscript ui:add a2ui`, `netscript ui:add mcp-apps`,
   `netscript tokens build` guest outputs, `netscript ui:catalog` codegen, and additive RFC 0010
   `a2ui-catalog` / `mcp-app-resource` contribution kinds.

Every core architectural claim is backed by standalone passing probes under
`.llm/runs/plan-rfc-a2ui-mcp-apps--rfc/probes/a2ui-mcp-apps-probes.ts` on Deno `2.9.8`.

---

## Motivation

### 1. Why NetScript's current v0 generative-UI and sandbox seams break down in production

Production AI chat applications and workflow cockpits built on NetScript face four concrete failures
when trying to move agents beyond plain-text chat replies:

1. **Proprietary, fragile hand-rolled native UI:** NetScript currently ships only a minimal v0
   `render_ui` stub (`packages/ai/src/tools/domain/render-ui.ts`, `{ component, props, title }`), a
   hardcoded 8-block switch renderer (`packages/fresh-ui/src/ai/render-ui.tsx`, an AP-24 violation),
   and a 5-block markdown fence parser (`packages/fresh-ui/src/chat/parse-blocks.ts`). Real
   applications outgrow these immediately and end up hand-rolling 30+ custom fenced JSON block types
   (`` ```ui ... ``` ``) with ad-hoc alias maps, fragile regex parsing mid-stream, no separation
   between layout and data (forcing full block regeneration and leaking raw rows/logs into model
   context), no server-pushed zero-LLM updates, and untyped prompt-injection follow-ups instead of
   verifiable server actions.
2. **Incomplete, insecure single-iframe MCP sandbox (`FA3`/`FA4`):**
   - `packages/fresh/src/runtime/ai/mcp-sandbox-handler.ts` serves a single `?uri=ui://...` iframe
     with a malformed CSP token (`script-src 'self' 'ui://...'`), zero double-iframe sandbox proxy
     handshake (`ui/notifications/sandbox-proxy-ready` → `ui/notifications/sandbox-resource-ready`),
     no `_meta.ui.csp` / `_meta.ui.permissions` negotiation, no standard `McpUiHostStyles` CSS
     variable mapping, and no capture-phase hyperlink exfiltration defense.
   - `packages/fresh/src/runtime/ai/mcp-app-call-handler.ts` dispatches widget `tools/call` requests
     through a workspace-global `McpAppCallClientPool` with no caller principal authorization, no
     session/thread ownership verification, no per-user delegated MCP credential/client seam, and no
     `_meta.ui.visibility` filtering.
   - `packages/fresh-ui/registry/islands/McpUiWidget.tsx` mounts a bare `<iframe>` with no
     `@modelcontextprotocol/ext-apps` JSON-RPC `AppBridge`, forcing downstream apps to hand-roll
     custom proxy routes, manual `GUEST_TOKENS_CSS` copies that drift from Figma/Style Dictionary,
     custom CSP sanitizers, and fragile streaming memoization workarounds.
3. **Missing bridge to summer 2026 MCP (`2026-07-28`) & oRPC auto-MCP (`#2712` / PR `#2719`):** An
   audit of PR `#2719` (`rfcs/0000-orpc-v2-auto-mcp.md`, scheduled in `0.0.11`) and Epic `#1698`
   (`#1699`–`#1702`, standalone `2026-07-28` MCP core) confirmed:
   - PR `#2719` thoroughly covers dual-era `2026-07-28` + `2025-11-25` **MCP tools** via
     `@orpc/mcp` + `@modelcontextprotocol/server@2.3.1` (stateless self-describing `_meta`,
     `server/discover`, header routing, `AuthInfo` bridge, `Host`/`Origin` guards, progress,
     cancellation, OTel `mcp.*` + `gen_ai.*`), **but explicitly defers MCP `resources`** and has
     zero coverage of `io.modelcontextprotocol/ui`, `ui://`, `_meta.ui.visibility`, `a2ui://`, or
     `application/a2ui+json`.
   - `@netscript/ai/mcp` (`packages/ai/src/ports/mcp-transport.ts`, `tanstack-connector.ts`) drops
     tool `_meta` (preventing app-only tool hiding), stringifies `structuredContent`, extracts only
     `ui://` (ignoring `application/a2ui+json`), lacks `pool.readResource(serverId, uri)`, and has
     no per-call delegated auth context.
4. **Why upstream `@a2ui/*` npm packages cannot be dropped directly into NetScript (**measured**):**
   Empirical dependency resolution on Deno `2.9.8` (Probe P2) proved that:
   - `npm:@a2ui/web_core@0.17.0/v1_0` (12 npm pkgs) pulls `zod@3.25.76`,
     `zod-to-json-schema@3.25.2_zod@3.25.76`, `lit@3.3.3`, `@lit/context@1.1.6`, and
     `@lit-labs/ssr-dom-shim@1.6.0` — immediately failing NetScript's CI gate `deps:check:zod`
     (`.llm/tools/deps/check-zod-alignment.ts`, which permits only `@olli/kvdex@3.6.7` on Zod 3).
   - `npm:@a2ui/agent@0.3.0` (14 npm pkgs) pulls `@a2ui/web_core@0.17.0` (`zod@3.25.76` + `lit`),
     does **not** implement TypeScript Macros (`agent/macros/` unimplemented in upstream TS SDK),
     and drops the `is_final` truncation signal at its compile boundary.
   - `npm:@a2ui/catalog-mcp@0.2.0` (106 npm pkgs) pulls `zod@3.25.76`, `lit@3.3.3`,
     `@modelcontextprotocol/ext-apps@1.7.5`, and legacy `@modelcontextprotocol/sdk@1.32.2`.
   - Conversely, **`npm:@modelcontextprotocol/ext-apps@2.0.4/app-bridge`** (15 npm pkgs) resolves
     cleanly onto `zod@4.6.7`, `@standard-schema/spec@1.1.0`, and
     `@modelcontextprotocol/{client,core}@2.4.0` with **zero Zod 3, zero Lit, and zero React**.

### 2. Why A2UI 1.0 + MCP Apps together is the right industry-standard foundation

A2UI 1.0 (`a2ui.org`, Nov 2026) and MCP Apps (`io.modelcontextprotocol/ui`, evolved from `mcpui.dev`
and standardized alongside MCP `2026-07-28`) solve orthogonal halves of agent UI:

- **A2UI 1.0** is declarative **data, not code**. The agent emits validated JSON (or compact A2UI
  Express expanded via server-side macros), strictly separating UI layout from reactive `dataModel`
  state. Every host platform (Fresh/Preact, SwiftUI, Jetpack Compose, Flutter, or future GPUIX
  desktop per `rfcs/0007`) renders using its own vetted native component catalog and design tokens.
  Servers can push `updateDataModel` updates with **zero LLM calls**, sensitive data stays on the
  server during macro hydration, and user interactions return typed `action` / `callAgentFunction`
  messages that servers can verify without forging chat prompts.
- **MCP Apps** is **sandboxed custom web UI**. When an agent or remote tool server needs a bespoke
  canvas (whiteboard, 3D viewer, interactive diagram editor, third-party dashboard) that declarative
  primitives cannot express, the server ships a `ui://` resource (`text/html;profile=mcp-app`)
  rendered inside a double-iframe sandbox speaking JSON-RPC 2.0 (`AppBridge`).
- **Both interoperate natively through three official patterns** (Google A2UI + MCP Apps joint
  architecture and the official A2UI MCP Catalog v1.0
  `https://a2ui.org/specification/v1_0/catalogs/mcp/catalog.json`):
  1. **A2UI over MCP:** MCP servers return declarative A2UI (`a2ui://` static resources or dynamic
     `application/a2ui+json` embedded tool results) bypassing iframes whenever native UI suffices.
  2. **MCP Apps inside A2UI:** The official `McpApp` A2UI component mounts a sandboxed MCP App
     inside an A2UI surface with two-way `data.paths` binding, `allowedTools`, `allowedFunctions`,
     `csp`, and `permissions`.
  3. **A2UI inside MCP Apps:** NetScript agents can bundle an A2UI renderer inside an MCP App so
     external MCP Apps hosts (Claude Desktop, ChatGPT, VS Code) render NetScript's A2UI screens.

---

## Guide-level explanation

### 1. Define a server-side A2UI Macro (high compression, zero sensitive data in LLM context)

Instead of asking the LLM to author verbose JSON trees or inspect raw operational logs/rows,
developers define typed TypeScript macros on the server with `defineA2uiMacro`:

```ts
import { z } from 'zod';
import {
  a2uiAction,
  a2uiPath,
  basicComponents as ui,
  defineA2uiMacro,
  freshUiComponents as ns,
} from '@netscript/ai/a2ui/macros';

declare const incidentsDb: {
  get(id: string): Promise<{
    service: string;
    severity: 'sev1' | 'sev2' | 'sev3';
    errorRatePct: number;
    affectedUsers: number;
    recentLogs: readonly string[];
  }>;
};

export const IncidentCard = defineA2uiMacro({
  name: 'IncidentCard',
  description: 'Interactive incident summary card hydrated from server telemetry.',
  params: z.object({
    incidentId: z.string().describe('Incident identifier, e.g. "inc-401".'),
  }),
  async expand({ incidentId }, ctx) {
    // Hydrate sensitive operational data directly on the server — the LLM never sees these values.
    const inc = await incidentsDb.get(incidentId);
    const base = `/incidents/${incidentId}`;
    ctx.setData(base, {
      service: inc.service,
      severity: inc.severity,
      errorRate: `${inc.errorRatePct}%`,
      affectedUsers: inc.affectedUsers,
      logs: inc.recentLogs.join('\n'),
    });

    return ui.Card({
      child: ui.Column({
        children: [
          ui.Row({
            children: [
              ui.Text({ text: a2uiPath(`${base}/service`), variant: 'h3' }),
              ns.Badge({
                label: a2uiPath(`${base}/severity`),
                variant: inc.severity === 'sev1' ? 'destructive' : 'warning',
              }),
            ],
          }),
          ns.StatsGrid({
            items: [
              { label: 'Error rate', value: a2uiPath(`${base}/errorRate`) },
              { label: 'Affected users', value: a2uiPath(`${base}/affectedUsers`) },
            ],
          }),
          ns.CodeBlock({ language: 'log', code: a2uiPath(`${base}/logs`) }),
          ui.Button({
            child: ui.Text({ text: 'Acknowledge' }),
            action: a2uiAction('incident.acknowledge', {
              incidentId,
              severity: a2uiPath(`${base}/severity`),
            }),
          }),
        ],
      }),
    });
  },
});
```

During inference, `A2uiMacroExpander` exposes only `IncidentCard(incidentId: string)` in the model's
A2UI Express prompt snippet. The model outputs ~40–170 characters:

```text
I found the active checkout incident:
<a2ui>
root = IncidentCard("inc-401")
</a2ui>
```

NetScript's server-side `openA2uiStream` + `A2uiMacroExpander` compiles that Express block into
valid A2UI v1.0 `createSurface` messages (stamping `@catalogId` for mixed Basic + Fresh-UI
components), hydrates `dataModel` directly from `incidentsDb`, and streams the result over the
durable session stream. Later, when a background worker detects a severity change, it pushes a
single `updateDataModel` message onto the session stream **without calling an LLM**.

### 2. Render A2UI surfaces & MCP Apps natively in Fresh (Preact + `@preact/signals`)

```tsx
import { A2uiSurface, createFreshUiA2uiRegistry } from '@netscript/fresh-ui/a2ui';
import { createMcpAppComponent } from '@netscript/fresh-ui/mcp-apps';
import { createOriginCheckedLinkPolicy } from '@netscript/ai/a2ui';

const linkPolicy = createOriginCheckedLinkPolicy({
  privilegedOrigins: ['https://workflows.acme.example'],
});

const registry = createFreshUiA2uiRegistry({
  components: {
    McpApp: createMcpAppComponent({
      sandboxProxyUrl: '/mcp-sandbox.html',
      callEndpoint: '/api/mcp-apps/call',
      linkPolicy,
    }),
  },
  linkPolicy,
});

export function ChatTurnSurface(
  props: { surfaceId: string; messages: readonly AgentToRendererMessage[] },
) {
  return (
    <A2uiSurface
      surfaceId={props.surfaceId}
      messages={props.messages}
      registry={registry}
      actionEndpoint='/api/a2ui/action'
    />
  );
}
```

### 3. Handle unforgeable server actions & durable confirmations

```ts
// routes/api/a2ui/action.ts
import { createA2uiActionHandler } from '@netscript/fresh/ai/sandbox';
import { resolveSessionPrincipal } from '@app/lib/auth.ts';

export const handler = {
  POST: createA2uiActionHandler({
    authorize: async (req, ctx) => {
      const principal = await resolveSessionPrincipal(req, ctx.surfaceId);
      return principal ? { ok: true, principal } : { ok: false, status: 403 };
    },
    onAction: async (action, { principal }) => {
      if (action.name === 'incident.acknowledge') {
        // Executed deterministically by server under verified human principal — never a forged prompt.
        await acknowledgeIncident(action.context.incidentId, principal.subject);
        return {
          handled: true,
          replies: [{
            version: '1.0',
            updateDataModel: {
              surfaceId: action.surfaceId,
              path: `/incidents/${action.context.incidentId}/severity`,
              value: 'sev2',
            },
          }],
        };
      }
      return { handled: false, replies: [] };
    },
  }),
};
```

### 4. Expose MCP Apps and A2UI-over-MCP from oRPC contracts (`@netscript/contracts/mcp`)

```ts
import { baseContract } from '@netscript/contracts';
import { defineA2uiResource, defineMcpUiResource, mcpMeta } from '@netscript/contracts/mcp';
import { z } from 'zod';

export const pipelineDraftPreviewResource = defineA2uiResource({
  uri: 'a2ui://acme-workflows/draft-preview',
  title: 'Pipeline Draft Preview',
  catalogIds: [
    'https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json',
    'https://netscript.dev/catalogs/fresh-ui/v1/catalog.json',
  ],
});

export const whiteboardAppResource = defineMcpUiResource({
  uri: 'ui://acme-whiteboard/editor',
  title: 'Interactive Diagram Editor',
  csp: { connectDomains: ['https://assets.acme.example'] },
  permissions: { clipboardWrite: true },
});

export const fetchSampleRows = baseContract
  .route({ method: 'POST', path: '/drafts/{key}/sample-rows' })
  .meta(mcpMeta({
    enabled: true,
    ui: {
      // Hidden from LLM ToolDescriptor[]; callable only by authorized host / McpApp bridge.
      visibility: ['app'],
    },
  }))
  .input(z.object({ key: z.string() }))
  .output(z.object({ rows: z.array(z.record(z.string(), z.unknown())) }));
```

### 5. Zero-drift Design System, Token Generation, Figma Sync & CLI Scaffolding

```sh
# Install copy-owned A2UI surface + MCP Apps host widgets and proxy routes:
netscript ui:add a2ui mcp-apps

# Apply a Figma-exported theme (via tools/figma-plugin) and rebuild all token targets:
netscript ui:apply --preset https://raw.githubusercontent.com/acme/themes/main/themes/acme-studio.json
netscript tokens build
# -> emits assets/tokens.css, assets/theme-bridge.css, assets/tokens.json,
#    assets/guest-tokens.css (--ns-*), AND assets/mcp-ui-styles.json (69 McpUiStyleVariableKey vars)

# Compile project's installed Fresh-UI + custom component contracts into an A2UI v1.0 catalog:
netscript ui:catalog --out ai/catalogs/app.a2ui-catalog.json --builders ai/catalogs/builders.generated.ts
```

---

## Reference-level explanation

### §1. Four-Tier Progressive Rendering Policy & Protocol Role Matrix

Every NetScript AI surface follows one explicit, security-ordered rendering policy:

| Tier                 | Mechanism                                                                                                                                                          | Primary Use Cases                                                                                                          | Security Boundary                                                                                                                                                                                                                                                                                          | Theme / Brand Fidelity                                                                                                       |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| **Tier 0**           | Inert prose, Markdown, `ToolCallCard`                                                                                                                              | Unsupported clients, schema/validation fallback, plain conversational answers                                              | Escaped text / `rehype-sanitize`                                                                                                                                                                                                                                                                           | Native host CSS                                                                                                              |
| **Tier 1 (Default)** | **A2UI v1.0** (Express + Macros, Direct JSON, A2UI-over-MCP `a2ui://` & `application/a2ui+json`, zero-LLM server pushes, deterministic `TypedResultA2uiProjector`) | Cards, forms, approval confirmations, tables, charts, KPI grids, timelines, workflow DAGs, live status boards              | **Data only, zero code execution**; closed whitelisted catalog; UAX #31 + JSON Schema validation; `OriginCheckedLinkPolicy`                                                                                                                                                                                | **100% native** (`@netscript/fresh-ui` components + `--ns-*` tokens + Figma sync; portable to SwiftUI/Compose/Flutter/GPUIX) |
| **Tier 2**           | **MCP Apps** (`io.modelcontextprotocol/ui`, `ui://`, `text/html;profile=mcp-app`) standalone **or** embedded via A2UI MCP Catalog `McpApp` component               | Bespoke canvases: whiteboards, 3D WebGL, interactive diagram editors, complex drag-and-drop tools, third-party vendor apps | **Double-iframe sandbox**: same-origin proxy + opaque inner `srcdoc` iframe (no `allow-same-origin`, no `allow-popups` by default), default-deny CSP + validated `_meta.ui.csp`, default-deny Permissions Policy, capture-phase link interception, bridge payload guards, per-user authorized `tools/call` | Automatic `--ns-*` guest tokens + 69 `McpUiHostStyles` vars pushed via `ui/notifications/host-context-changed`               |
| **Tier 3 (Opt-in)**  | **Isolated HTML Widget** (`<HtmlWidgetFrame>`)                                                                                                                     | Rare one-off generative HTML/SVG canvas with zero network and no MCP server                                                | **Disabled by default**; hard opaque `sandbox="allow-scripts"` `srcdoc`, zero-network CSP (`default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:`), 32 KiB cap, mount-scoped auto-height                                                                               | Automatic `--ns-*` guest tokens from `guest-tokens.css`                                                                      |

#### Supporting all three official A2UI ↔ MCP Apps interoperability patterns

1. **Pattern 1 — A2UI over MCP:** `@netscript/ai/a2ui/mcp` provides `createA2uiMcpResource` (for
   static `a2ui://` MCP Resources via `resources/read`), `createA2uiToolResource` (for dynamic
   `application/a2ui+json` embedded resources in `CallToolResult`), and `extractA2uiMcpResources`
   consumed automatically by `McpTransportPool` and `projectChatSnapshot`.
2. **Pattern 2 — MCP Apps in A2UI:** `@netscript/ai/a2ui/mcp` ships the v1.0 MCP Catalog definition
   (`https://a2ui.org/specification/v1_0/catalogs/mcp/catalog.json`) + safe function runtime
   (`callMcpTool`, `transformData`, `updateDataModel`, `split`, `regexCapture`), while
   `@netscript/fresh-ui/mcp-apps` ships `createMcpAppComponent` implementing the `McpApp` component
   with `data.paths` two-way sync (including reserved `toolInput`, `toolResult`, `modelContext`),
   `allowedTools`, `allowedFunctions`, `csp`, and `permissions`.
3. **Pattern 3 — A2UI inside MCP Apps:** `@netscript/fresh-ui/a2ui` exposes a browser-only entry
   helper (`mountA2uiInMcpApp`) pairing `@modelcontextprotocol/ext-apps` (`App`) with
   `A2uiMessageProcessor` + `<A2uiSurface>` so NetScript services can serve self-contained MCP Apps
   that render A2UI surfaces inside non-A2UI hosts (Claude Desktop, ChatGPT, VS Code).

---

### §2. Package Placement, Acyclic Dependency DAG, Doctrine Archetypes & F-5 Compliance

Per Doctrine `R-PLUGIN-SEAM`, `R-PLUGIN-THIN`, and `F-5` (≤20 exports per `mod.ts`), all new public
surfaces ship as cohesive subpath exports on existing core packages — adding **+0 new symbols** to
any existing root `mod.ts` and requiring **zero new JSR packages** in `0.0.11`:

| Subpath                                                | Package                         | Archetype          | Runtime Dependencies                                                                      | Root `mod.ts` Δ | Browser-Safe?                                     |
| ------------------------------------------------------ | ------------------------------- | ------------------ | ----------------------------------------------------------------------------------------- | --------------- | ------------------------------------------------- |
| `@netscript/contracts/mcp` (additive)                  | `packages/contracts`            | 1 (Small Contract) | Zero `@netscript/*`; Zod 4 (`catalog:`)                                                   | +0              | Yes                                               |
| `@netscript/ai/a2ui`                                   | `packages/ai`                   | 1 / 2              | Zero `@netscript/*`; `@standard-schema/spec` only                                         | +0              | Yes                                               |
| `@netscript/ai/a2ui/express`                           | `packages/ai`                   | 1                  | `@netscript/ai/a2ui` internal only                                                        | +0              | Yes                                               |
| `@netscript/ai/a2ui/macros`                            | `packages/ai`                   | 4 (DSL/Builder)    | `@netscript/ai/a2ui` + `@standard-schema/spec`                                            | +0              | Yes                                               |
| `@netscript/ai/a2ui/mcp`                               | `packages/ai`                   | 2 (Integration)    | `@netscript/ai/a2ui` + `@netscript/ai/mcp-apps`                                           | +0              | Yes                                               |
| `@netscript/ai/mcp-apps`                               | `packages/ai`                   | 1 (Small Contract) | Zero `@netscript/*`; zero DOM/Node                                                        | +0              | Yes                                               |
| `@netscript/ai/mcp` (additive)                         | `packages/ai`                   | 2 (Integration)    | Existing `@netscript/ai` deps                                                             | +0              | Server/Worker                                     |
| `@netscript/plugin-ai-core/contracts/v1` (additive)    | `packages/plugin-ai-core`       | 1                  | `@netscript/ai/contracts`, Zod 4                                                          | +0              | Yes                                               |
| `@netscript/fresh-ui/a2ui`                             | `packages/fresh-ui`             | 2 / 4              | `preact`, `@preact/signals`, `@netscript/ai/a2ui`                                         | +0              | Yes                                               |
| `@netscript/fresh-ui/mcp-apps`                         | `packages/fresh-ui`             | 2                  | `preact`, `@netscript/ai/mcp-apps`, `npm:@modelcontextprotocol/ext-apps@2.x` (`catalog:`) | +0              | Yes (client)                                      |
| `@netscript/fresh-ui/tokens` (additive)                | `packages/fresh-ui`             | 2                  | Existing Style Dictionary 5.7.1                                                           | +0              | Build/CLI only                                    |
| `@netscript/fresh/ai` (additive)                       | `packages/fresh`                | 3 / 4              | Existing browser-safe `@netscript/fresh/ai` deps                                          | +0              | **Yes** (enforced by `ai-browser-import_test.ts`) |
| `@netscript/fresh/ai/sandbox` (upgraded)               | `packages/fresh`                | 2                  | `@netscript/ai/mcp-apps`, `@netscript/ai/a2ui`, `@netscript/telemetry`                    | +0              | Server route                                      |
| `@netscript/plugin-frontend-core` (additive, RFC 0010) | `packages/plugin-frontend-core` | 1                  | Zero Fresh/Preact/DOM/Deno                                                                | +0              | Yes                                               |
| `@netscript/cli` (additive)                            | `packages/cli`                  | 6 (CLI/Tooling)    | Consumes `@netscript/fresh-ui/*`                                                          | +0              | CLI only                                          |

```text
Layer 0: @netscript/contracts/mcp
Layer 1: @netscript/ai/{a2ui, a2ui/express, a2ui/macros, a2ui/mcp, mcp-apps, mcp, contracts}
            │                                            │
            ▼                                            ▼
Layer 2: @netscript/fresh-ui/{a2ui, mcp-apps, tokens}   @netscript/fresh/{ai, ai/sandbox}
            │                                            │
            └─────────────────────┬──────────────────────┘
                                  ▼
Layer 3: @netscript/cli  +  RFC 0010 Plugins (@netscript/plugin-frontend-core)  +  Consumer Apps
```

Zero cycles; `@netscript/ai` retains zero `@netscript/*` runtime dependencies; `@netscript/fresh`
and `@netscript/fresh-ui` remain mutually independent; `@netscript/mcp` stays strictly on its Layer
2 dev/CLI stdio tooling boundary.

---

### §3. A2UI v1.0 Protocol Core (`@netscript/ai/a2ui`)

Implements the normative A2UI v1.0 wire specification (`https://a2ui.org/specification/v1_0/*.json`)
with zero Zod 3 or Lit dependencies:

1. **Wire Envelopes (`version: '1.0'`):**
   - `AgentToRendererMessage` (6-arm discriminated union):
     - `CreateSurfaceMessage`:
       `{ version: '1.0', createSurface: { surfaceId, catalogId?, sendDataModel?, components?, dataModel?, metadata?: { extensions? } } }`
     - `UpdateComponentsMessage`: `{ version: '1.0', updateComponents: { surfaceId, components } }`
     - `UpdateDataModelMessage`: `{ version: '1.0', updateDataModel: { surfaceId, path?, value } }`
       (explicit `null` deletes at `path`)
     - `DeleteSurfaceMessage`: `{ version: '1.0', deleteSurface: { surfaceId } }`
     - `CallRendererFunctionMessage`:
       `{ version: '1.0', callRendererFunction: { surfaceId?, functionCallId, callFunction } }`
     - `AgentFunctionResponseMessage`: `{ version: '1.0', agentFunctionResponse: FunctionResponse }`
   - `RendererToAgentMessage` (4-arm discriminated union):
     - `ActionMessage`:
       `{ version: '1.0', action: { name, userMessage?, surfaceId, sourceComponentId, timestamp, context, metadata? } }`
     - `CallAgentFunctionMessage`:
       `{ version: '1.0', callAgentFunction: { surfaceId, functionCallId, callFunction } }`
     - `RendererFunctionResponseMessage`:
       `{ version: '1.0', rendererFunctionResponse: FunctionResponse }`
     - `ErrorMessage`: structured `VALIDATION_FAILED` / `UNALLOWED_PARENT` / `UNALLOWED_CHILD` (with
       `surfaceId`, JSON pointer `path`, `message`) or generic
       `{ code, message, surfaceId | functionCallId }`.
2. **Common v1.0 Semantics:**
   - Reserved `@` prefix for dynamic bindings (`{ '@path': string }`,
     `{ '@call': string, catalogId?, args? }`, `{ '@call': '@index', args?: { offset? } }`) and flat
     component envelope mixins (`@catalogId`, `@accessibility`, `@metadata`, `@checks`).
   - UAX #31 identifier enforcement (`/^[\p{XID_Start}_][\p{XID_Continue}]*$/u`) for component
     types, component IDs, function names, and extension keys (`a2ui_*` reserved).
   - RFC 6901 JSON Pointer resolution with relative scope context for `ChildList` data-driven
     templates (`{ componentId, path }`), prototype-pollution protection
     (`__proto__`/`constructor`/`prototype` segments rejected), and safe missing-path handling.
   - Multi-catalog surface resolution: surface-level default `catalogId` overridden per component
     via `@catalogId` and per function call via `catalogId`.
   - Capability negotiation types (`RendererCapabilities`, `AgentCapabilities`,
     `readRendererCapabilities`, `A2UI_EXTENSION_URI`) so clients and agents degrade cleanly to Tier
     0 plain text when A2UI is not negotiated.
3. **Processors & Basic Catalog Functions:**
   - `A2uiMessageProcessor`: validates and applies `AgentToRendererMessage[]` into an
     immutable/observable `A2uiSurfaceStore`, enforces unique `surfaceId`, checks `root` component
     presence and parent/child topology, and emits typed `ErrorMessage` diagnostics on failure.
   - `RendererToAgentMessageProcessor`: validates incoming `RendererToAgentMessage`, dispatches
     `callAgentFunction` against registered `AgentFunction` handlers (with configurable
     `agentFunctionTimeoutMs` and `AbortSignal`), delegates
     `action`/`error`/`rendererFunctionResponse` to callbacks, and returns `{ handled, replies }`.
   - `RendererFunctionCalls`: typed promise correlation with `defaultTimeoutMs`, `maxPending`, and
     `dispose()` (`CANCELLED` / `TIMEOUT` / `UNKNOWN_FUNCTION` / `INVALID_FUNCTION_CALL`).
   - Built-in **Basic Catalog v1.0**
     (`https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json`): all 18 component schemas
     and all 14 standard functions (`required`, `regex` with ReDoS safety guard, `length`,
     `numeric`, `email`, `formatString`, `formatNumber`, `formatCurrency`, `formatDate`,
     `pluralize`, `openUrl` routed through `OriginCheckedLinkPolicy`, `and`, `or`, `not`).
4. **Shared `OriginCheckedLinkPolicy`:**
   - Governs A2UI `openUrl` / `Link` components, MCP Apps `ui/open-link`, and host link rendering.
   - Rejects non-`http:`/`https:` schemes (`javascript:`, `data:`, `blob:`, `file:`),
     credentials-in-URL, and unallowlisted origins when an allowlist is configured.
   - Explicitly separates `source: 'model'` from `source: 'host-verified'`: any URL matching
     `privilegedOrigins` (for example an internal workflow cockpit or admin console) is **rejected
     when model-authored** and permitted only when stamped host-verified by a trusted server macro
     or deterministic projector.

---

### §4. A2UI Express & First-Class TypeScript Macros (`@netscript/ai/a2ui/express`, `./a2ui/macros`)

1. **Dependency-free A2UI Express (`@netscript/ai/a2ui/express`):**
   - Implements the normative 190-line `Express.g4` grammar (`assignment`, `expression`, `array`,
     `map`, `$path`, `?check`, `call` with positional/named args and `_` skipped sentinel, `@index`
     system identifier, raw/triple strings, comments) via a clean recursive-descent parser (~350
     LOC, zero `antlr4ng` dependency, strict `--isolatedDeclarations`).
   - Supports **both** `Express` (default for token efficiency) and `DirectJson` inference formats
     behind one `A2uiInferenceFormat` port.
   - `compileExpress(source, catalogs)` validates against active catalog schemas (rejecting unknown
     components/functions, missing required props, forbidden data bindings on literal-only
     properties, invalid `?check` targets, and ID collisions) and emits `AgentToRendererMessage[]`.
   - `decompileToExpress(messages, catalogs)` translates catalog JSON examples into Express for
     system prompts (`generateA2uiPromptSnippet`), keeping falsy values (`0`, `false`, `""`, `[]`),
     escaping strings/map keys, and honoring `updateDataModel.path`.
   - **Streaming with explicit truncation detection (`openA2uiStream`):** Parses `<a2ui>...</a2ui>`
     blocks incrementally (stripping stray markdown fences inside/outside tags), applies validated
     messages to `A2uiRendererState`, supports `afterRejectedBlock: 'continue' | 'throw'`, and
     **preserves `isFinal: boolean` / `truncated: boolean`** on every emitted part — closing the
     upstream `@a2ui/agent` silent-truncation sharp edge.
2. **First-Class TypeScript Macros (`@netscript/ai/a2ui/macros`):**
   - Fills the major TypeScript gap in A2UI 1.0 (`@a2ui/agent@0.3.0` ships no macro engine).
   - `defineA2uiMacro({ name, description, params, expand })`:
     - `params` accepts any `StandardSchemaV1` / Zod 4 object schema plus explicit reactive
       parameter markers (`a2uiDynamicString()`, `a2uiDynamicNumber()`, `a2uiDynamicBoolean()`,
       `a2uiActionParam()`, `a2uiChildParam()`, `a2uiChildListParam()`). Plain scalar params reject
       `@path`/`@call` bindings at validation time (mirroring `a2ui.org/guides/macros` security
       rules: always treat macro arguments as untrusted model output).
     - `expand(args, ctx)` may be **synchronous or `async`** (with `ctx.signal`,
       `ctx.requestContext`, and `ctx.setData(path, value)`), allowing macros to look up authorized
       server-side data and hydrate `dataModel` directly without exposing raw values to the LLM!
   - `A2uiMacroExpander`:
     - Pre-inference: `transformCatalogs(baseCatalogs)` appends an inference-only macro sidecar
       catalog (and optional `passthroughComponents` filter) so the model prompt includes concise
       macro signatures.
     - Post-inference: `expandMessages(messages, ctx)` intercepts macro component nodes, runs
       `expand()` with recursion depth guard (`maxMacroDepth: 8`, raising `A2uiRecursionError`),
       stamps the owning `@catalogId` onto every emitted component, removes the sidecar catalog,
       merges `ctx.setData` writes into `dataModel` / `updateDataModel`, and supports
       `onError: 'raise' | 'passthrough'` (default `'raise'` for deterministic agent retry loops).
   - Ships typed builder factories (`basicComponents`, `freshUiComponents`, `mcpCatalogComponents`)
     and CLI codegen (`netscript ui:catalog --builders`) for custom app catalogs.

---

### §5. MCP Apps (`io.modelcontextprotocol/ui`), A2UI-over-MCP & MCP `2026-07-28` Alignment

#### §5.1 Closing the verified gaps with PR `#2719` (`#2712`) & Epic `#1698`

| Requirement                                                                                                                       | Existing Coverage                                                                           | Gap Closed by This RFC                                                                                                                                                                                                                                                                             |
| --------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| MCP `2026-07-28` stateless HTTP tools, `server/discover`, header routing, `AuthInfo` bridge, OTel                                 | PR `#2719` (`#2712`, `0.0.11` contracts / `0.1.0` runtime) & Epic `#1698` (`#1699`/`#1701`) | Preserved intact; zero conflicting APIs                                                                                                                                                                                                                                                            |
| MCP `resources` (`ui://` MCP Apps `text/html;profile=mcp-app` & `a2ui://` `application/a2ui+json`)                                | Explicitly deferred in PR `#2719` Future Possibilities                                      | Additive `defineMcpUiResource` & `defineA2uiResource` in `@netscript/contracts/mcp`; runtime registration hook for standalone MCP servers (`0.0.11`) and `@netscript/service/mcp` (`0.1.0`)                                                                                                        |
| Tool `_meta.ui` (`resourceUri`, `visibility: ['model' \| 'app']`, `csp`, `permissions`) & `io.modelcontextprotocol/ui` capability | Absent from PR `#2719` & `@netscript/ai/mcp`                                                | Additive `ui?: McpProcedureUiMeta` on `mcpMeta(...)`; client-side `McpToolDescriptor.meta` + `filterModelVisibleTools` in `@netscript/ai/mcp` & `@netscript/ai/mcp-apps`                                                                                                                           |
| `structuredContent` & `application/a2ui+json` extraction on MCP client                                                            | `@netscript/ai/mcp` stringifies `content` only & extracts `ui://` only                      | Additive `structuredContent`, `a2uiResources`, `pool.readResource(serverId, uri)`, and per-call `McpInvocationContext` (`auth?`, `principal?`, `traceparent?`) on `McpTransportPort` & `McpTransportPool` (compatible with both current `@tanstack/ai-mcp` and future `#1702` `2026-07-28` client) |

#### §5.2 `@netscript/ai/mcp-apps` Security & Protocol Primitives

Pure, browser- and server-safe module defining MCP Apps `2026-01-26` contracts and fail-closed
security helpers:

- `MCP_APPS_EXTENSION_ID = 'io.modelcontextprotocol/ui'`,
  `MCP_APPS_PROTOCOL_VERSION = '2026-01-26'`,
  `MCP_APP_RESOURCE_MIME_TYPE = 'text/html;profile=mcp-app'`,
  `LEGACY_UI_RESOURCE_META_KEY = 'ui/resourceUri'`.
- `resolveToolUiResourceUri(meta)`: reads modern `_meta.ui.resourceUri` first, falling back to
  legacy `_meta['ui/resourceUri']`.
- `filterModelVisibleTools(tools)`: excludes any tool whose `_meta.ui.visibility` is present and
  omits `'model'` (for example `['app']`).
- `sanitizeMcpUiCsp(declaredCsp, appOrigin)`: accepts at most 8 bounded HTTPS origins per key
  (`connectDomains`, `resourceDomains`, `frameDomains`, `baseUriDomains`), rejecting wildcards,
  whitespace, `http:`, `localhost`, `*.localhost`, `0.*`, `127.*`, `169.254.*`, port `0`, and
  `appOrigin` itself.
- `buildSandboxCspDirectives(csp, options)`: generates the single authoritative default-deny policy:
  `default-src 'none'; object-src 'none'; form-action 'none'; base-uri <baseUri|'none'>; frame-src <frame|'none'>; connect-src <connect|'none'>; script-src 'unsafe-inline' <resources>; style-src 'unsafe-inline' <resources>; img-src data: <resources>; font-src <resources>; media-src <resources>; worker-src 'none'`
  (with explicit opt-in profile overrides only when declared by the host operator, never by
  untrusted guest URLs).
- `buildPermissionsAllowAttribute(permissions)`: default deny-all
  (`camera 'none'; microphone 'none'; geolocation 'none'; clipboard-read 'none'; clipboard-write 'none'`),
  selectively delegating only declared `_meta.ui.permissions`.
- `validateBridgePayload(value, { maxDepth = 10, maxBytes = 65_536 })`: rejects `__proto__`,
  `constructor`, and `prototype` keys at any depth, enforces depth and UTF-8 byte caps.
- `clampWidgetDimensions(size, { minHeight = 100, maxHeight = 2000, minWidth = 200, maxWidth = 3000, minDeltaPx = 5 })`:
  bounds `ui/notifications/size-changed` against layout DoS.

#### §5.3 `@netscript/ai/a2ui/mcp` (Official A2UI MCP Catalog v1.0)

Implements `https://a2ui.org/specification/v1_0/catalogs/mcp/catalog.json` cleanly in pure
TypeScript (zero Lit, zero Zod 3, zero `ajv`):

- Component schema: `McpApp` (`htmlContent`, `title?`, `allowedTools?`, `allowedFunctions?`,
  `data?: { paths: Record<string, string> }`, `csp?`, `permissions?`).
- Five closed data functions: `callMcpTool` (with `targetDataPath` latest-call-wins race guard and
  structured payload
  `{ toolName, toolInput, toolResult, structuredContent, text, json, resourceUri?, html?, csp?, permissions? }`),
  `transformData` (standard JMESPath subset evaluator without unsafe `eval`), `updateDataModel`,
  `split`, and `regexCapture` (enforcing the A2UI safe regex dialect: ≤256 code points, no
  backreferences, no lookbehind, static catastrophic-backtracking guard).
- Tool results are treated strictly as data: `@path` and `@call` objects inside MCP tool output are
  **never** evaluated as expressions.

---

### §6. Design System, Tokens v2, Figma Sync & Preact Renderers (`@netscript/fresh-ui`)

#### §6.1 Single-Source-of-Truth Catalog Compilation (`@netscript/fresh-ui/a2ui`)

`packages/fresh-ui/contracts.json` already owns 104 Figma-backed `ComponentContract` definitions
(props, enum values, slots, anatomy parts, `data-*` attributes, APG keyboard contracts, token
roles). `compileFreshUiA2uiCatalog(contracts, options?)` projects those contracts deterministically
into an A2UI v1.0 `CatalogDefinition` (`https://netscript.dev/catalogs/fresh-ui/v1/catalog.json`):

- Converts kebab-case names (`data-table`, `chart-block`, `stats-grid`, `badge`, `code-block`,
  `alert`, `progress`, `accordion`, `avatar`, `tool-call-card`, `citation-chip`) into UAX #31
  PascalCase component IDs (`DataTable`, `ChartBlock`, `StatsGrid`, `Badge`, `CodeBlock`, `Alert`,
  `Progress`, `Accordion`, `Avatar`, `ToolCallCard`, `CitationChip`).
- Maps `ContractProp.kind` strictly: `enum` → JSON Schema `enum` (preserving exact Figma/CSS
  `data-variant`, `data-size`, `data-tone` vocabularies), `text` → `DynamicString`, `number` →
  `DynamicNumber`, `boolean` → `DynamicBoolean`, `slot` → `ChildList`, `collection` →
  `DynamicValue`, excluding non-serializable `callback` props (replaced by typed A2UI `Action`
  properties where interactive).
- Supports filtering to the exact subset of components installed in an app's `fresh-ui.lock.json`
  and merging app-owned domain contracts (e.g., `FlowDiagram`, `ApprovalCard`), so the LLM can ONLY
  reference components the app actually ships and designs in Figma (`#2568`).

#### §6.2 Preact + `@preact/signals` Reactive Renderer (`@netscript/fresh-ui/a2ui`)

- `createA2uiComponentRegistry(entries)`: AP-24 typed map keyed by `(catalogId, componentName)`
  (replacing `render-ui.tsx`'s hardcoded 8-block `switch`).
- `createFreshUiA2uiRegistry(options)`: pre-registers all 18 **Basic Catalog v1.0** components onto
  Web-Platform-native Fresh UI primitives (`<dialog>` for `Modal`, native tabs/controls, APG ARIA,
  `@accessibility` → `aria-label`/`aria-description`/`aria-live`/`aria-hidden`, `@checks` inline
  validation) PLUS the **Fresh-UI Extended Catalog** components (solving the Basic Catalog's lack of
  semantic status tones and rich data visualizations).
- `<A2uiSurface>`: binds `A2uiSurfaceStore` paths to `@preact/signals` so `updateDataModel` updates
  only affected leaf components without rebuilding the surface tree. Enforces hard render guardrails
  (`maxDepth = 12`, `maxNodes = 500`, cycle detection in component ID references, inert graceful
  fallback for unknown components/malformed nodes, never throws during render, SSR-safe!).
- **Backward compatibility:** `@netscript/fresh-ui/ai/render-ui` (`renderUiPayload` /
  `RenderUiSurface`) stays non-breaking in `0.0.11`, internally delegating through an adapter into
  the A2UI renderer with a `@deprecated` JSDoc notice pointing to `@netscript/fresh-ui/a2ui`.

#### §6.3 Hardened MCP Apps Preact Host (`@netscript/fresh-ui/mcp-apps`)

- `<McpAppFrame>`: wraps `AppBridge` + `PostMessageTransport` from
  `npm:@modelcontextprotocol/ext-apps@2.0.4/app-bridge` (added to root `deno.json` `"catalog"`):
  1. **Streaming HTML-arrival & remount safety:** Holds an SSR-safe, never-blank fallback card until
     `html` is populated and `IS_BROWSER` is true; memoizes bridge and sandbox configuration across
     streaming reconcile ticks; uses `h('iframe', { key: sandboxKey, ... })` (avoiding Fresh's
     precompile JSX transform stripping `key`, inherited from `McpUiWidget.tsx`) so proxy config
     changes recreate a clean `AppBridge` without throwing `"AppBridge is already connected"`.
  2. **Double-iframe handshake:** Coordinates `ui/notifications/sandbox-proxy-ready` →
     `ui/notifications/sandbox-resource-ready` → `ui/initialize` → `ui/notifications/initialized`,
     delivering `tool-input`, `tool-input-partial`, `tool-result`, `tool-cancelled`, and live
     `ui/notifications/host-context-changed` (active `theme`, `containerDimensions`, and
     DTCG-derived `styles.variables` `McpUiHostStyles` — updating theme live without remounting when
     the guest supports `host-context-changed`, and falling back to keyed remount otherwise).
  3. **Security enforcement:** Validates every inbound JSON-RPC message through
     `validateBridgePayload`, enforces `allowedTools` and `allowedFunctions`, routes `tools/call` to
     `createMcpAppCallHandler`, routes `ui/open-link` through `OriginCheckedLinkPolicy`, enforces
     `clampWidgetDimensions` + 100 ms throttle on `ui/notifications/size-changed`, and gates
     `ui/download-file` behind explicit host confirmation callback.
- `createMcpAppComponent(...)`: A2UI component adapter bridging `McpApp`'s `data.paths`
  (`toolInput`, `toolResult`, `modelContext`, and custom paths) into `A2uiSurfaceStore` with
  synchronous write-lock echo suppression + deep-equality checks (per A2UI
  `mcp_app_specification.md` §3.2.B).
- `<HtmlWidgetFrame>` (Tier 3 opt-in): zero-network `sandbox="allow-scripts"` `srcdoc` iframe with
  `guest-tokens.css`, 32 KiB cap, and per-mount random-ID height messaging (explicitly opt-in via
  `allowUntrustedHtmlWidgets: true`).

#### §6.4 Automatic DTCG / Figma → Guest Tokens & `McpUiHostStyles` (`@netscript/fresh-ui/tokens`)

Extends `buildTokens()` (`packages/fresh-ui/src/tokens/adapters/style-dictionary.ts`) with two new
Style Dictionary formats emitted directly from the same DTCG 2025.10 + Figma token graph:

1. `netscript/guest-css` → **`guest-tokens.css`**: curated `--ns-*` semantic tokens for `:root`
   (light) and `[data-scheme='dark'], [data-theme='dark']` (dark) with sRGB hex fallbacks +
   `@supports` `oklch`/`color-mix` progressive enhancement — eliminating hand-copied guest token
   files.
2. `netscript/mcp-ui-styles` → **`mcp-ui-styles.json`**: deterministic mapping from NetScript DTCG
   semantic roles to all 69 standard `McpUiStyleVariableKey` variables (`--color-background-*`,
   `--color-text-*`, `--color-border-*`, `--color-ring-*`, `--font-sans`, `--font-mono`,
   `--font-weight-*`, `--font-text-*`, `--font-heading-*`, `--border-radius-*`,
   `--border-width-regular`, `--shadow-*`) for both `light` and `dark` schemes of the active preset.

Because `tools/figma-plugin` and `netscript ui:apply --preset <url>` feed directly into
`buildTokens()`, updating a brand color or radius in Figma automatically re-themes A2UI surfaces,
MCP App iframes, and Tier-3 HTML widgets in a single `netscript tokens build` run.

---

### §7. Fresh Durable Chat Projection & Hardened Sandbox Routes (`@netscript/fresh`)

#### §7.1 Extending THE ONE-PROJECTION LAW (`@netscript/fresh/ai`)

- **`AgentChunk` (`@netscript/ai/contracts`) & `ChatChunkSchema` (`@netscript/plugin-ai-core`):**
  Add two additive chunk variants (keeping compile-time drift guards green):
  - `{ type: 'a2ui', surfaceId: string, messages: readonly AgentToRendererMessage[], isFinal: boolean }`
  - `{ type: 'ui-resource', toolCallId: string, toolName?: string, serverId?: string, resource: McpUiResource, meta?: McpUiResourceMeta }`
- **`RenderPart` & `projectChatSnapshot`
  (`packages/fresh/src/runtime/ai/project-chat-snapshot.ts`):** Extend `RenderPart.kind` additively
  from `'text' | 'tool'` to `'text' | 'tool' | 'a2ui' | 'mcp-app'`.
  - Both `resolveChatSnapshot` (SSR cold load) and live `createNetScriptChatConnection` streams fold
    A2UI messages and `ui-resource` parts through `projectChatSnapshot`, preserving THE
    ONE-PROJECTION LAW across reload, reconnect, and multi-tab replay.
  - Supports an optional pure `TypedResultA2uiProjector` registry
    (`projectors?: ReadonlyMap<string, (toolResult) => readonly AgentToRendererMessage[]>`) so
    versioned MCP `structuredContent` (e.g., `acme-workflows/draft-preview@1`) projects
    deterministically into A2UI surfaces on both SSR and live streams without passing raw UI rows
    through the LLM.
  - **Browser-safety invariant:** All code imported by `@netscript/fresh/ai` remains 100% free of
    `node:`, `@netscript/logger`, `@netscript/kv`, and `@netscript/service` (verified by
    `packages/fresh/tests/ai-browser-import_test.ts`).

#### §7.2 Hardened Double-Iframe Sandbox & Authorized Action Routes (`@netscript/fresh/ai/sandbox`)

1. **`createMcpSandboxHandler` (upgraded to MCP Apps `2026-01-26` double-iframe proxy):**
   - **Default mode (`mode: 'proxy'`, recommended):** Serves the same-origin sandbox proxy document
     (`/mcp-sandbox.html`) that:
     - Validates `?theme=light|dark`, optional `?csp=` (re-sanitized server-side via
       `sanitizeMcpUiCsp` — never trusted from query params alone!), and optional `?permissions=`
       (validated against host-allowed permission set).
     - Emits strict HTTP `Content-Security-Policy` + `X-Frame-Options: SAMEORIGIN` +
       `Cache-Control: no-cache` headers and injects matching
       `<meta http-equiv="Content-Security-Policy">`
       - generated `guest-tokens.css` BEFORE the first byte of guest HTML.
     - Announces `ui/notifications/sandbox-proxy-ready`, awaits
       `ui/notifications/sandbox-resource-ready`, mounts the inner
       `<iframe sandbox="allow-scripts" referrerpolicy="no-referrer" allow="...">` (never
       `allow-same-origin`, never `allow-popups` by default), installs a capture-phase `click`
       listener blocking direct `<a href>` navigation exfiltration, and relays validated JSON-RPC
       2.0 messages between `window.parent` (origin-verified) and `inner.contentWindow`
       (source-verified).
   - **Legacy compatibility mode (`mode: 'direct-resource'`):** Retains compatibility for existing
     callers passing `resolveResource`, while fixing the broken `'ui://...'` CSP directive to use
     `buildSandboxCspDirectives`.
2. **`createMcpAppCallHandler` (hardened for multi-user / delegated enterprise deployments):**
   - Adds optional `authorize(request, context)` hook (documented **REQUIRED in production**,
     matching `NetScriptChatAuthorize`, returning `{ ok: true, principal, allowedTools? }` or
     `{ ok: false, status }`).
   - Adds `resolveClient(request, serverId, principal)` alongside legacy `clients` so multi-user
     apps supply per-user / RFC 8693 delegated MCP clients instead of a workspace-global credential
     pool.
   - Enforces: server-stamped `?serverId=` match (`403`), bridge payload validation (`400`/`413`),
     `allowedTools` check (`403`), `_meta.ui.visibility` check (`'app'` or `'both'`, rejecting
     model-only tools with `403`), session/thread ownership via `authorize`, and OTel
     `mcp.tool.call` spans with W3C `traceparent` propagation.
3. **`createA2uiActionHandler` (new):**
   - Route-agnostic `POST` handler accepting `RendererToAgentMessage` (`action`,
     `callAgentFunction`, `rendererFunctionResponse`, `error`).
   - Enforces `authorize(request, { surfaceId, message })`, validates payload via
     `validateBridgePayload` and v1.0 schema, executes through `RendererToAgentMessageProcessor`
     with `AbortSignal`, emits OTel `a2ui.action` / `a2ui.agent_function` spans, and returns
     `{ handled, replies }` (letting apps either settle deterministically on the server or forward
     unhandled actions to the next agent turn).

---

### §8. RFC 0010 Frontend Contribution, CLI Scaffolding & Cross-Platform Readiness

1. **RFC 0010 (`@netscript/plugin-frontend-core`, `#928`–`#940`) Additive Integration:**
   - Adds two optional contribution kinds to RFC 0010's `app` family `FrontendKindRegistry` (AP-24,
     zero changes to `scaffold.plugin.json`'s single parse-only `"frontend"` pointer):
     - `kind: 'a2ui-catalog'`: declares a plugin's A2UI v1.0 catalog URI, schema export
       (framework-free Archetype 1), optional server-side macros export, and optional Fresh/Preact
       renderer export.
     - `kind: 'mcp-app-resource'`: declares a plugin's `ui://` MCP App resource URI, HTML asset
       export, declared `_meta.ui.csp` / `_meta.ui.permissions`, and optional procedure binding.
   - Flows through RFC 0010's existing transactional replace-set emitter
     (`.netscript/generated/app/`), presence-only secret redaction (secrets NEVER enter A2UI
     `dataModel` or `McpApp` `toolInput`), and 6-state doctor taxonomy.
2. **CLI Scaffolding & Codegen (`@netscript/cli`):**
   - `netscript ui:add a2ui` / `netscript ui:add mcp-apps`: installs copy-owned Preact surface
     bindings, Fresh-UI catalog map, `McpAppFrame`, `ToolApprovalCard`, `FlowDiagram`, and optional
     Fresh route templates (`/mcp-sandbox.html`, `/api/mcp-apps/call`, `/api/a2ui/action`).
   - `netscript tokens build`: emits `guest-tokens.css` and `mcp-ui-styles.json` alongside existing
     `APP_TOKEN_FILES` (strictly additive; omitted in `--api-only` / `--headless` workspaces per
     `#2737`).
   - `netscript ui:catalog`: reads `@netscript/fresh-ui/contracts` + `fresh-ui.lock.json` + optional
     app component contracts and generates a deterministic A2UI v1.0 `catalog.json` plus typed
     TypeScript macro builder functions, aligned with `#2568` Figma Code Connect mappings.
3. **Multi-Platform Renderer Portability (`rfcs/0007` GPUIX, SwiftUI, Jetpack Compose, Flutter):**
   - Because `@netscript/ai/a2ui*` emits normative A2UI v1.0 JSON (`agent_to_renderer.json`) and
     supports `BasicCatalog` + custom catalogs, any NetScript backend automatically drives Fresh web
     apps, mobile clients (SwiftUI / Jetpack Compose / Flutter), and future GPUIX native desktop
     surfaces (`rfcs/0007`) from the exact same agent code and macros.

---

### §9. Security Threat Model & Fail-Closed Controls

| Threat                                                 | Vector                                                                                                     | Mandatory NetScript Control                                                                                                                                                                                            |
| ------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Prompt-injected XSS / arbitrary UI execution           | Model emits `<script>` or forged HTML                                                                      | Tier 1 A2UI is pure declarative data against a closed catalog (zero HTML/JS); Tier 3 HTML escape hatch is **disabled by default** and zero-network opaque-origin when opted in                                         |
| Sensitive operational data leaking to LLM              | Agent displays logs, error rates, or DB sample rows                                                        | Server-side **TypeScript Macros** (`ctx.setData`) hydrate sensitive values straight into `dataModel`; app-only MCP tools (`visibility: ['app']`) are stripped from LLM tool lists via `filterModelVisibleTools`        |
| Forged side-effect confirmation                        | Prompt injection tells user/UI to submit a chat prompt triggering writes                                   | Interactive approvals use A2UI `action` → `createA2uiActionHandler` with verified human principal & server-side durable approval intent — never unverified chat prompt strings                                         |
| Sandbox escape / session theft in MCP Apps             | Malicious third-party `ui://` widget reads host cookies/DOM                                                | Double-iframe sandbox proxy; inner iframe has `sandbox="allow-scripts"` (never `allow-same-origin`, never `allow-popups`); HTTP + `<meta>` default-deny CSP; `X-Frame-Options: SAMEORIGIN`                             |
| 1-click hyperlink exfiltration & look-alike deep links | Widget or model crafts `<a href="https://evil/leak?...">` or forged link to internal admin/workflow origin | Capture-phase `click` interception in sandbox proxy + `OriginCheckedLinkPolicy` blocking non-`http(s):` schemes and blocking `source: 'model'` links targeting `privilegedOrigins`                                     |
| Confused deputy / workspace-global MCP credentials     | Widget calls tool on another server or under shared admin credential                                       | `createMcpAppCallHandler` enforces server-stamped `?serverId=`, `authorize(req, ctx)` principal + session ownership check, per-user `resolveClient`, `allowedTools`, and `_meta.ui.visibility`                         |
| Bridge DoS / prototype pollution                       | Untrusted widget sends `__proto__`, deeply nested JSON, >64 KiB payload, or resize spam                    | `validateBridgePayload` rejects `__proto__`/`constructor`/`prototype`, caps depth at 10 and size at 64 KiB; `clampWidgetDimensions` clamps height `100..2000px` / width `200..3000px` with 100 ms throttle & 5 px gate |
| Silent truncated UI rendering                          | LLM output hits max tokens mid-`<a2ui>` block                                                              | `openA2uiStream` emits explicit `isFinal: false` / `ParseError` instead of silently rendering partial healed UI                                                                                                        |
| Secret leakage into UI state                           | Plugin or backend config puts credentials in `dataModel` / `toolInput`                                     | RFC 0010 presence-only `RedactedSecretHandle` + `assertNoUnredactedSecrets` applied before serialization                                                                                                               |

---

### §10. Empirical Verification Summary (**measured**, Deno `2.9.8`)

All five standalone probes in `.llm/runs/plan-rfc-a2ui-mcp-apps--rfc/probes/a2ui-mcp-apps-probes.ts`
pass cleanly (`deno test`, `deno check --unstable-kv`, `deno lint`):

| Probe  | What Was Measured                                                                                                                                                                              | Result                                                                                                                                                                                                                |
| ------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **P1** | A2UI v1.0 Express macro (`IncidentCard("inc-401")`) → validated v1.0 multi-catalog `createSurface` JSON with server-side sensitive data hydration                                              | **PASS** — >20× wire expansion, UAX #31 valid, zero raw logs/metrics in LLM text                                                                                                                                      |
| **P2** | `deno info --json` on `npm:@modelcontextprotocol/ext-apps@2.0.4/{app-bridge,server}` vs `@a2ui/{web_core@0.17.0,agent@0.3.0,catalog-mcp@0.2.0}`                                                | **PASS** — `ext-apps@2.0.4` resolves 15 npm pkgs strictly on `zod@4.6.7` + `@modelcontextprotocol/{client,core}@2.4.0` (0 Zod 3, 0 Lit, 0 React); `@a2ui/*` pulls `zod@3.25.76` + `lit@3.3.3` (+ legacy `sdk@1.32.2`) |
| **P3** | Compiling real `packages/fresh-ui/contracts.json` (104 specs) → A2UI v1.0 catalog + running real `buildTokens({ target: 'app', preset: 'studio-utility' })` → `McpUiHostStyles` (light & dark) | **PASS** — ≥50 shipped Fresh-UI components compile to UAX #31 A2UI schemas; zero missing core `McpUiHostStyles` tokens in light or dark scheme                                                                        |
| **P4** | Hostile MCP Apps CSP inputs, `__proto__` pollution, depth-12 DoS, 70 KiB payload, `javascript:` & model-forged privileged links, `visibility: ['app']` filter                                  | **PASS** — every hostile input rejected fail-closed; host-verified privileged deep links permitted                                                                                                                    |
| **P5** | Arbitrary 7-byte chunked live stream vs cold SSR replay + mid-block truncation (`<a2ui>` without closing tag)                                                                                  | **PASS** — byte-identical `RenderPart[]` across live and snapshot; truncated block explicitly flagged `isFinal: false`                                                                                                |

---

### §11. Executable, File-Bounded Slice Plan & Archetype Gates (`0.0.11`)

Every implementation slice targets milestone **`0.0.11`** as a standalone leaf PR
(`Closes #<child>`, `Part of #2741`), bounded in file count and independently verifiable:

| Slice  | Issue   | Title                                                                                                                                                                                                                   | Packages Touched                                                                         | Doctrine Archetype & Required Gates                                                                                                                   |
| ------ | ------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| **S1** | `#2742` | `@netscript/ai/a2ui` protocol v1.0 core, schemas, processor, Basic Catalog functions & `OriginCheckedLinkPolicy`                                                                                                        | `packages/ai`                                                                            | Archetype 1/2 — scoped check/test/lint/fmt, `doc:lint`, `quality:gate`, `publish:dry-run`, A2UI v1.0 JSON Schema conformance tests                    |
| **S2** | `#2743` | `@netscript/ai/a2ui/express` streaming parser/compiler/decompiler (`isFinal`) & `@netscript/ai/a2ui/macros` TypeScript Macro Engine                                                                                     | `packages/ai`                                                                            | Archetype 4 — scoped check/test/lint/fmt, `doc:lint`, `quality:gate`, Express round-trip & macro data-isolation tests                                 |
| **S3** | `#2744` | `@netscript/ai/mcp-apps`, `@netscript/ai/a2ui/mcp`, `@netscript/ai/mcp` (`_meta.ui`, `structuredContent`, `a2uiResources`, per-call auth) & `@netscript/contracts/mcp` UI resource/visibility descriptors               | `packages/ai`, `packages/contracts`, `packages/plugin-ai-core`                           | Archetype 1/2 — scoped check/test/lint/fmt, `doc:lint`, `quality:gate`, compile-time drift guard tests, security negative tests                       |
| **S4** | `#2745` | `@netscript/fresh-ui/tokens` (`guest-tokens.css` + `mcp-ui-styles.json` from DTCG/Figma) & `@netscript/fresh-ui/a2ui` `contracts.json` → A2UI v1.0 catalog compiler                                                     | `packages/fresh-ui`                                                                      | Archetype 2 — `tokens:check`, `tokens:validate`, `figma:ci`, `check:figma-names`, scoped check/test/lint/fmt                                          |
| **S5** | `#2746` | `@netscript/fresh-ui/a2ui` Preact + `@preact/signals` `<A2uiSurface>` (Basic + Fresh-UI AP-24 registry) & `@netscript/fresh-ui/mcp-apps` (`<McpAppFrame>` on `ext-apps@2.x`, A2UI `McpApp`, opt-in `<HtmlWidgetFrame>`) | `packages/fresh-ui`, root `deno.json` catalog (`@modelcontextprotocol/ext-apps`)         | Archetype 2 — `deps:check` (`deps:check:zod` + npm catalog), `doc:lint`, `quality:gate`, SSR + DOM hydration + bridge tests, `render-ui` compat tests |
| **S6** | `#2747` | `@netscript/fresh/ai` One-Projection Law A2UI/MCP-App folding & `@netscript/fresh/ai/sandbox` double-iframe proxy + per-user authorized `createMcpAppCallHandler` + `createA2uiActionHandler`                           | `packages/fresh`                                                                         | Archetype 2/3 — `ai-browser-import_test.ts`, scoped check/test/lint/fmt, `doc:lint`, `quality:gate`, double-iframe & authz negative tests             |
| **S7** | `#2748` | `@netscript/cli` scaffolding (`ui:add a2ui\|mcp-apps`, `tokens build` guest outputs, `ui:catalog` codegen), Registry v2 items, RFC 0010 plugin `a2ui-catalog` / `mcp-app-resource` seam & docs/tutorials                | `packages/cli`, `packages/fresh-ui` (registry), `packages/plugin-frontend-core`, `docs/` | Archetype 6 — `check:assets-barrel`, `docs:links`, `quality:gate`, `e2e:cli run scaffold.runtime --cleanup --format pretty`                           |

---

## Drawbacks

1. **Maintaining a native TypeScript A2UI v1.0 core + Express parser:** Implementing A2UI v1.0 wire
   types, recursive-descent Express parsing, and the TypeScript macro engine in `@netscript/ai`
   requires tracking upstream A2UI v1.x errata and conformance vectors rather than taking an
   off-the-shelf npm dependency. Mitigated by pinning automated conformance fixtures derived
   directly from the official A2UI v1.0 JSON Schemas (`specification/v1_0/json/*.json` and
   `Express.g4`) and keeping the engine behind clean ports so upstream `@a2ui/agent` can optionally
   be bridged once it migrates off Zod 3 and Lit.
2. **Surface breadth across 5 packages:** Coordinating contracts, AI core, Fresh UI, Fresh runtime,
   and CLI requires disciplined slice ordering (`S1`→`S7`) and strict browser-safety / F-5 / Zod-4
   gates on every slice.
3. **Two UI protocols to teach:** Developers must learn when to choose Tier 1 (A2UI) vs Tier 2 (MCP
   Apps). Mitigated by a crystal-clear default ("A2UI for all structured/form/viz/approval UI; MCP
   Apps only for bespoke interactive canvases or third-party HTML tools") and one unified
   `<A2uiSurface>` entry point that seamlessly hosts `McpApp`.

---

## Rationale and alternatives

1. **Alternative A — Import `npm:@a2ui/agent`, `@a2ui/web_core`, and `@a2ui/catalog-mcp` directly:**
   _Rejected (empirically disproven in Probe P2)._ All three pull `zod@3.25.76` + `lit@3.3.3`,
   violating `deps:check:zod` and NetScript's Web-Platform + Preact architecture.
   `@a2ui/catalog-mcp` further pulls 106 packages including legacy
   `@modelcontextprotocol/sdk@1.32.2` and `ext-apps@1.7.5`, and `@a2ui/agent@0.3.0` lacks TypeScript
   Macros and drops `is_final`.
2. **Alternative B — Create a brand-new `@netscript/a2ui` JSR package:** _Rejected for `0.0.11`
   (Doctrine `R-PLUGIN-SEAM`)._ Existing `@netscript/ai` already owns zero-dependency AI contracts,
   tools, MCP, and `render_ui`; adding clean subpaths (`./a2ui*`, `./mcp-apps`) yields +0 root
   exports, zero JSR scope-provisioning friction, and keeps the core dependency-free. If non-AI
   consumers ever require a standalone A2UI package post-`0.1.0`, the pure modules under
   `packages/ai/src/a2ui/` can be re-homed without breaking subpath signatures.
3. **Alternative C — Standardize solely on MCP Apps iframes (`@mcp-ui/client`) without A2UI:**
   _Rejected._ Rendering everyday cards, tables, charts, and approval dialogs inside iframes causes
   visual fragmentation, scrollbars, layout lag, heavier security governance, and loses
   cross-platform native rendering (mobile/desktop) and zero-LLM `updateDataModel` reactivity.
4. **Alternative D — Standardize solely on A2UI without MCP Apps:** _Rejected._ Declarative
   component catalogs cannot express 60fps bespoke canvases (whiteboards, 3D editors, interactive
   diagram tools) or existing third-party MCP servers shipping `ui://` apps.
5. **Alternative E — Expand NetScript's proprietary `render_ui` / `` ```ui `` format instead of
   A2UI:** _Rejected._ Locks NetScript apps out of the A2UI 1.0 cross-platform ecosystem (SwiftUI,
   Jetpack Compose, Flutter, third-party A2UI agents) and forces NetScript to invent its own
   binding, action, macro, and capability protocols from scratch.

---

## Breaking changes and migration

- **Milestone `0.0.11`: Zero breaking changes.** Every new subpath, `AgentChunk` arm, `RenderPart`
  kind, `mcpMeta.ui` field, Style Dictionary output (`guest-tokens.css`, `mcp-ui-styles.json`), and
  RFC 0010 contribution kind is strictly additive.
- **Smooth deprecation & upgrade path:**
  1. `renderUiTool` (`@netscript/ai/tools`) and `renderUiPayload`
     (`@netscript/fresh-ui/ai/render-ui`) remain functional throughout `0.0.11`, marked
     `@deprecated` in favor of `@netscript/ai/a2ui` + `@netscript/fresh-ui/a2ui`, with a documented
     1:1 migration table from legacy block types (`stack`, `grid`, `chart`, `metric`, `table`,
     `list`, `card`) to A2UI Basic + Fresh-UI Catalog.
  2. `createMcpSandboxHandler` retains backwards compatibility for callers passing `resolveResource`
     while upgrading its CSP to valid default-deny directives and offering the new double-iframe
     `mode: 'proxy'` default for MCP Apps.
  3. `createMcpAppCallHandler` keeps the existing `clients` option working for local development
     while adding `authorize` and per-user `resolveClient` for production multi-tenant deployments.
  4. `McpUiWidget` registry item upgrades cleanly via `netscript ui:update mcp-ui-widget` to mount
     `<McpAppFrame>` while preserving `McpUiWidgetProps` compatibility for display-only callers.

---

## Prior art

- **Google A2UI v1.0 (`a2ui.org`, `a2ui-project/a2ui`):** Wire schemas (`agent_to_renderer.json`,
  `renderer_to_agent.json`, `common_types.json`), Basic Catalog v1.0, official MCP Catalog v1.0
  (`McpApp` + `callMcpTool`), Express inference format (`Express.g4`), and Python `MacroExpander`.
- **MCP Apps (`io.modelcontextprotocol/ui`, `modelcontextprotocol/ext-apps` & `mcpui.dev`):**
  Double-iframe sandbox proxy, `AppBridge` JSON-RPC 2.0 protocol (`2026-01-26`), `McpUiHostStyles`
  69 CSS variables, `_meta.ui.visibility` app-only tools, and `_meta.ui.csp` / `permissions`.
- **NetScript RFC 0005 & RFC 0010 (`rfcs/0005-devtools-contribution.md`,
  `rfcs/0010-frontend-contribution.md`):** Unified `ContributionEnvelope`, `FrontendKindRegistry`
  (AP-24), transactional `.netscript/generated/app/` emitters, presence-only secret redaction, and
  AP-26 hygiene.
- **NetScript RFC 0009 (`rfcs/0009-authorizing-stream-proxy.md`):** Opt-in revocable stream
  authorization and browser-safe `@netscript/fresh/ai` separation (`ai-browser-import_test.ts`).
- **NetScript PR `#2719` (`#2712`, oRPC v2 auto-MCP) & Epic `#1698` (`2026-07-28` MCP foundation):**
  Browser-safe `@netscript/contracts/mcp`, dual-era `2026-07-28` + `2025-11-25` MCP serving,
  fail-closed filters, and OTel GenAI/MCP semconv.
- **NetScript Fresh UI Design System (`#2412`, `#2568`, `tools/figma-plugin`):** Code-owned
  `contracts.json` (104 specs), Style Dictionary v5 + DTCG 2025.10 resolver, and values-only Figma
  round-trip.

---

## Unresolved questions

Non-blocking items tracked explicitly for slice-level design or post-`0.0.11` follow-up:

1. **oRPC v2 runtime resource mounting in `@netscript/service/mcp` (`0.1.0`):** Exact registration
   wiring for `defineMcpUiResource` and `defineA2uiResource` onto `@orpc/mcp` /
   `@modelcontextprotocol/server` tracks PR `#2719`'s `0.1.0` runtime activation once
   `@orpc/*@2.0.0` GA and Prisma 8 (`#313`) land; `0.0.11` ships the browser-safe
   `@netscript/contracts/mcp` descriptors plus standalone registration helpers immediately.
2. **Optional upstream `@a2ui/agent` interop adapter:** Once upstream `@a2ui/web_core` migrates from
   Zod 3 to Zod 4 and drops its mandatory Lit dependency, NetScript can optionally publish a thin
   adapter behind `@netscript/ai/a2ui` without changing public signatures.
3. **Final RFC number:** Kept at `0000` in Draft per [`rfcs/README.md`](./README.md); assigned the
   next free integer at acceptance alongside any concurrently merging `0.0.11` RFCs (`#2719`,
   `#2720`).

---

## Future possibilities

- **System-1 decision models for A2UI:** Pluggable fast classifier/decision models selecting catalog
  components & macros directly with sub-100ms latency instead of autoregressive text generation.
- **Native GPUIX desktop A2UI renderer (`rfcs/0007`):** Binding `@netscript/ai/a2ui`'s
  `A2uiSurfaceStore` directly to GPUIX native components with zero changes to backend agents or
  macros.
- **A2A (Agent-to-Agent) transport adapter:** Carrying A2UI v1.0 surfaces over A2A task streams once
  NetScript introduces A2A protocol support.
- **MCP `2026-07-28` Tasks + live A2UI progress surfaces:** Binding long-running MCP Tasks
  (`tasks/get`, `tasks/update`, `tasks/cancel`) directly into server-pushed `updateDataModel`
  updates on A2UI progress cards.
- **NetScript Dev MCP (`@netscript/mcp`, `#2429`) A2UI catalog tools:** Exposing `list_a2ui_catalog`
  and `validate_a2ui_payload` to coding agents alongside `#2429`'s theme/token tools.
