---
rfc: 0014
title: Native A2UI 1.0 and MCP Apps (MCPUI) Agent UI Stack
status: Accepted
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

The design delivers a **four-tier progressive rendering stack** with **`+0` root `mod.ts` export
delta** on every existing package (Doctrine F-5 — per-entrypoint symbol budgets, JSDoc, and
`publish.include` verified), **zero Zod 3 / Lit / React runtime dependencies** (passing
`deps:check:zod`), and fail-closed multi-tenant security defaults:

1. **Zero-runtime-dependency, browser-safe A2UI v1.0 protocol core, streaming A2UI Express
   (`Express.g4`) compiler, and design-system-agnostic TypeScript Macros** (`@netscript/ai/a2ui`,
   `./a2ui/express`, `./a2ui/macros`, `./a2ui/mcp`). Uses hand-written `StandardSchemaV1` validators
   (matching `packages/ai/src/tools/domain/render-ui.ts`, importing only `@standard-schema/spec`).
   Server-side TypeScript macros expand compact agent output into validated A2UI `"1.0"` wire JSON
   while hydrating sensitive operational records into transactional, `'host-only'` `dataModel` paths
   — cutting model output volume dramatically and enforcing an outbound serialization boundary so
   sensitive records never leak back into LLM context across turns, actions, guests, or errors.
2. **Protocol-neutral MCP Apps (`2026-01-26`) & A2UI-over-MCP seams** (`@netscript/ai/mcp-apps`,
   `@netscript/ai/a2ui/mcp`, `@netscript/ai/mcp`, plus predecessor-gated `@netscript/contracts/mcp`
   in Slice S8 `#2750`), closing the verified gaps in PR `#2719` (`#2712`, oRPC v2 auto-MCP) and
   Epic `#1698` (`2026-07-28` MCP core) for MCP `resources` (`ui://` `text/html;profile=mcp-app`,
   `a2ui://` `application/a2ui+json`), resource-level `_meta.ui.{csp,permissions}`, tool-level
   `_meta.ui.{resourceUri,visibility}`, raw discovery/invocation beneath `tanstack-connector.ts`,
   `structuredContent`, and per-user delegated invocation.
3. **Single-source-of-truth Design System & Figma round-trip** (`@netscript/fresh-ui/a2ui`,
   `./mcp-apps`, `./tokens`, Registry v2): deterministically compiles
   `@netscript/fresh-ui/contracts` (`contracts.json`, 104 specs / 87 `shipped`, preserving `specId`
   and `tokenRoles`) into the unified **Fresh-UI A2UI v1.0 Catalog**
   (`https://netscript.dev/a2ui/fresh-ui/v1.0/catalog.json`), colocates typed Fresh-UI macro
   builders, pairs it with **A2UI Basic Catalog v1.0** and the **Official A2UI MCP Catalog v1.0**
   (`McpApp` + 5 closed functions including JMESPath `transformData`) via `@catalogId` mixing,
   renders natively in Preact + `@preact/signals` through an AP-24 typed registry, and derives both
   `--ns-*` guest tokens and all **76** MCP Apps `McpUiStyleVariableKey` variables (pinned to
   `ext-apps@2.0.4/src/spec.types.ts`) directly from Style Dictionary v5 (`buildTokens()` +
   `tools/figma-plugin`).
4. **Hardened Fresh durable-chat & two-origin double-iframe sandbox runtime**
   (`@netscript/fresh/ai`, `./ai/sandbox`): extends `createChatMessageReplay` + `StreamProcessor` +
   `projectChatSnapshot` under **THE ONE-PROJECTION LAW** with canonical durable `CUSTOM` chunk
   encodings and a model-facing `projectHistoryForModel` boundary, upgrades
   `createMcpSandboxHandler` to a compliant **two-origin** double-iframe MCP Apps sandbox proxy
   (`frame-ancestors`, separate proxy vs guest CSPs, isolated direct-resource mode), upgrades
   `createMcpAppCallHandler` with server-held invocation grants, CSRF protection, and mandatory
   per-user delegated client resolution (never falling back to a shared pool), and adds
   `createA2uiActionHandler` with a server-held Surface Capability Ledger, single-use atomic
   Approval Intents, and `functionCallId` correlation.
5. **CLI scaffolding & predecessor-gated RFC 0010 plugin contributions** (`@netscript/cli` in S7
   `#2748`, `@netscript/plugin-frontend-core` in S9 `#2751`): `netscript ui:add a2ui`,
   `netscript ui:add mcp-apps`, `netscript tokens build` additive guest outputs,
   `netscript ui:catalog` codegen, and additive RFC 0010 `a2ui-catalog` / `mcp-app-resource`
   contribution kinds once `#928`/`#930`/`#937` land.

Scoped empirical checks backing this design live in
`.llm/runs/plan-rfc-a2ui-mcp-apps--rfc/probes/a2ui-mcp-apps-probes.ts` (Deno `2.9.8`); §10 reports
exactly what each probe verified and assigns remaining checks to slice-level CI gates.

---

## Motivation

### 1. Why NetScript's current v0 generative-UI and sandbox seams break down in production

Production AI chat applications and workflow cockpits built on NetScript face four concrete failures
when trying to move agents beyond plain-text chat replies:

1. **Proprietary, fragile hand-rolled native UI:** NetScript currently ships only a minimal v0
   `render_ui` stub (`packages/ai/src/tools/domain/render-ui.ts`, `{ component, props, title }`), an
   8-block category/branch renderer (`packages/fresh-ui/src/ai/render-ui.tsx`, supporting `stack`,
   `grid`, `section`, `chart`, `metric`, `table`, `list`, `card`), and a 5-block markdown fence
   parser (`packages/fresh-ui/src/chat/parse-blocks.ts`). Real applications outgrow these
   immediately and end up hand-rolling 30+ custom fenced JSON block types (`` ```ui ... ``` ``) with
   ad-hoc alias maps, fragile regex parsing mid-stream, no separation between layout and data
   (forcing full block regeneration and leaking raw rows/logs into model context), no server-pushed
   zero-LLM updates, and untyped prompt-injection follow-ups instead of verifiable server actions.
2. **Incomplete, insecure single-iframe MCP sandbox (`FA3`/`FA4`):**
   - `packages/fresh/src/runtime/ai/mcp-sandbox-handler.ts` serves a single `?uri=ui://...` iframe
     with a malformed CSP token (`script-src 'self' 'ui://...'`), no two-origin double-iframe
     sandbox proxy handshake (`ui/notifications/sandbox-proxy-ready` →
     `ui/notifications/sandbox-resource-ready`), no resource-level `_meta.ui.csp` /
     `_meta.ui.permissions` negotiation, no standard 76-key `McpUiHostStyles` CSS variable mapping,
     and no direct-navigation isolation.
   - `packages/fresh/src/runtime/ai/mcp-app-call-handler.ts` takes `serverId` from the request URL
     (comparing against an optional caller-supplied body field — both caller-controlled) and
     dispatches widget `tools/call` requests through a workspace-global `McpAppCallClientPool` with
     no principal authorization, no server-held grant binding, no CSRF check, no per-user delegated
     MCP client seam, and no `_meta.ui.visibility` enforcement.
   - `packages/fresh-ui/registry/islands/McpUiWidget.tsx` mounts a bare `<iframe>` with no
     `@modelcontextprotocol/ext-apps` JSON-RPC `AppBridge`, forcing downstream apps to hand-roll
     custom proxy routes, manual `GUEST_TOKENS_CSS` copies that drift from Figma/Style Dictionary,
     custom CSP sanitizers, and fragile streaming memoization workarounds.
3. **Missing bridge to summer 2026 MCP (`2026-07-28`) & oRPC auto-MCP (`#2712` / PR `#2719`):** An
   audit of PR `#2719` (`rfcs/0000-orpc-v2-auto-mcp.md`, itself a draft RFC targeting `0.0.11`
   contracts / `0.1.0` runtime) and Epic `#1698` (`#1699`–`#1702`, standalone `2026-07-28` MCP core)
   confirmed:
   - PR `#2719` thoroughly covers dual-era `2026-07-28` + `2025-11-25` **MCP tools** via
     `@orpc/mcp` + `@modelcontextprotocol/server@2.3.1` (stateless self-describing `_meta`,
     `server/discover`, header routing, `AuthInfo` bridge, `Host`/`Origin` guards, progress,
     cancellation, OTel `mcp.*` + `gen_ai.*`), **but explicitly defers MCP `resources`** and has
     zero coverage of `io.modelcontextprotocol/ui`, `ui://`, `_meta.ui.visibility`, `a2ui://`, or
     `application/a2ui+json`. Moreover, `@netscript/contracts/mcp` does not yet exist on `main` — PR
     `#2719`'s future S1 owns `packages/contracts/mcp.ts` and `mcpMeta`.
   - `packages/ai/src/mcp/adapters/tanstack-connector.ts` consumes reduced TanStack tools from
     `client.tools()` (which already drop raw `_meta`), stringifies `content` only (discarding
     `structuredContent` and result-level `_meta.ui`), exposes no pool-level `readResource` router,
     and carries no per-call delegated auth context.
4. **Why upstream `@a2ui/*` npm packages cannot be dropped directly into NetScript:** Standalone
   `deno info --json` inspection on Deno `2.9.8` showed that:
   - `npm:@a2ui/web_core@0.17.0/v1_0` (12 npm pkgs) pulls `zod@3.25.76`,
     `zod-to-json-schema@3.25.2_zod@3.25.76`, `lit@3.3.3`, `@lit/context@1.1.6`, and
     `@lit-labs/ssr-dom-shim@1.6.0` — violating NetScript's lock-level `deps:check:zod` invariant
     (`.llm/tools/deps/check-zod-alignment.ts`, which permits only `@olli/kvdex@3.6.7` on Zod 3).
   - `npm:@a2ui/agent@0.3.0` (14 npm pkgs) pulls `@a2ui/web_core@0.17.0` (`zod@3.25.76` + `lit`),
     does **not** implement TypeScript Macros (`agent/macros/` unimplemented in upstream TS SDK),
     and drops the `is_final` truncation signal at its compile boundary.
   - `npm:@a2ui/catalog-mcp@0.2.0` (106 npm pkgs) pulls `zod@3.25.76`, `lit@3.3.3`,
     `@modelcontextprotocol/ext-apps@1.7.5`, and legacy `@modelcontextprotocol/sdk@1.32.2`.
   - Conversely, **`npm:@modelcontextprotocol/ext-apps@2.0.4/app-bridge`** (15 npm pkgs, verified in
     Probe P2) resolves cleanly onto `zod@4.6.7`, `@standard-schema/spec@1.1.0`, and
     `@modelcontextprotocol/{client,core}@2.4.0` with **zero Zod 3, zero Lit, and zero React**.

### 2. Why A2UI 1.0 + MCP Apps together is the right industry-standard foundation

A2UI 1.0 (`a2ui.org`, Nov 2026) and MCP Apps (`io.modelcontextprotocol/ui`, protocol version
`2026-01-26`, evolved from `mcpui.dev` and standardized alongside MCP `2026-07-28`) solve orthogonal
halves of agent UI:

- **A2UI 1.0** is declarative **data, not code**. The agent emits validated JSON (or compact A2UI
  Express expanded via server-side macros), strictly separating UI layout from reactive `dataModel`
  state. Every host platform (Fresh/Preact, SwiftUI, Jetpack Compose, Flutter, or future GPUIX
  desktop per `rfcs/0007`) renders using its own vetted native component catalog and design tokens.
  Servers can push `updateDataModel` updates with **zero LLM calls**, sensitive data stays on the
  server behind an explicit outbound boundary, and user interactions return typed `action` /
  `callAgentFunction` messages that servers verify against server-held capability ledgers and
  single-use approval intents.
- **MCP Apps** is **sandboxed custom web UI**. When an agent or remote tool server needs a bespoke
  canvas (whiteboard, 3D viewer, interactive diagram editor, third-party dashboard) that declarative
  primitives cannot express, the server ships a `ui://` resource (`text/html;profile=mcp-app`)
  rendered inside a **two-origin double-iframe sandbox** speaking JSON-RPC 2.0 (`AppBridge`).
- **Both interoperate natively through three official patterns** (Google A2UI + MCP Apps joint
  architecture and the official A2UI MCP Catalog v1.0
  `https://a2ui.org/specification/v1_0/catalogs/mcp/catalog.json`):
  1. **A2UI over MCP:** MCP servers return declarative A2UI (`a2ui://` static resources or dynamic
     `application/a2ui+json` embedded tool results) bypassing iframes whenever native UI suffices.
  2. **MCP Apps inside A2UI:** The official `McpApp` A2UI component mounts a host-authorized
     sandboxed MCP App inside an A2UI surface with two-way `data.paths` binding (intersected with
     host-owned grants — declarative component fields request capabilities, never grant them).
  3. **A2UI inside MCP Apps:** NetScript agents can bundle an A2UI renderer inside an MCP App so
     external MCP Apps hosts (Claude Desktop, ChatGPT, VS Code) render NetScript's A2UI screens.

---

## Guide-level explanation

### 1. Define a server-side A2UI Macro (high compression, authorized reads, host-only data isolation)

Instead of asking the LLM to author verbose JSON trees or inspect raw operational logs/rows,
developers define typed TypeScript macros on the server with `defineA2uiMacro`. Notice that Basic
Catalog builders live in `@netscript/ai/a2ui/macros`, while Fresh-UI builders (`freshUiComponents`)
colocate with `@netscript/fresh-ui/a2ui` (generated directly from `contracts.json`, using real
contract props such as `Badge.variant`/`emphasis`, `CodeBlock.lang`, and `StatsGrid.columns`):

```ts
import { z } from 'zod';
import {
  a2uiAction,
  a2uiPath,
  basicComponents as ui,
  defineA2uiMacro,
} from '@netscript/ai/a2ui/macros';
import { freshUiComponents as ns } from '@netscript/fresh-ui/a2ui';

declare const incidentsDb: {
  getAuthorized(
    id: string,
    principal: { subject: string; tenantId: string },
  ): Promise<{
    service: string;
    severity: 'sev1' | 'sev2' | 'sev3';
    errorRatePct: number;
    affectedUsers: number;
    recentLogs: readonly string[];
  }>;
};

declare const approvalStore: {
  mintIntent(input: {
    surfaceId: string;
    principal: { subject: string; tenantId: string };
    operation: string;
    args: Readonly<Record<string, unknown>>;
    ttlMs: number;
  }): Promise<{ intentId: string }>;
};

export const IncidentCard = defineA2uiMacro({
  name: 'IncidentCard',
  description: 'Interactive incident summary card hydrated from authorized server telemetry.',
  // Accepts any StandardSchemaV1 schema (Zod 4, Valibot, or zero-dep hand-written validator).
  params: z.object({
    incidentId: z.string().describe('Incident identifier, e.g. "inc-401".'),
  }),
  async expand({ incidentId }, ctx) {
    // 1. Authorize backend read against the authenticated caller principal & tenant.
    const inc = await incidentsDb.getAuthorized(incidentId, ctx.principal);
    const base = `/incidents/${incidentId}`;

    // 2. Staged transactional write, defaulting to visibility: 'host-only'.
    //    Locks sendDataModel: false and strips these paths from Turn 2+ model history & guests.
    //    Discarded completely if expand() throws or output fails schema validation.
    ctx.setData(base, {
      service: inc.service,
      severity: inc.severity,
      errorRate: `${inc.errorRatePct}%`,
      affectedUsers: String(inc.affectedUsers),
      logs: inc.recentLogs.join('\n'),
    }, { visibility: 'host-only' });

    // 3. Mint an expiring, single-use server-held approval intent bound to principal + args.
    const { intentId } = await approvalStore.mintIntent({
      surfaceId: ctx.surfaceId,
      principal: ctx.principal,
      operation: 'incident.acknowledge',
      args: { incidentId },
      ttlMs: 10 * 60_000,
    });

    return ui.Card({
      child: ui.Column({
        children: [
          ns.Alert({
            variant: inc.severity === 'sev1' ? 'destructive' : 'warning',
            emphasis: 'strong',
            toneLabel: a2uiPath(`${base}/severity`),
            title: ui.Text({ text: a2uiPath(`${base}/service`), variant: 'body' }),
          }),
          ns.StatsGrid({
            columns: '2',
            variant: 'default',
            children: [
              ui.Column({
                children: [
                  ui.Text({ text: 'Error rate', variant: 'caption' }),
                  ui.Text({ text: a2uiPath(`${base}/errorRate`), variant: 'body' }),
                ],
              }),
              ui.Column({
                children: [
                  ui.Text({ text: 'Affected users', variant: 'caption' }),
                  ui.Text({ text: a2uiPath(`${base}/affectedUsers`), variant: 'body' }),
                ],
              }),
            ],
          }),
          ns.CodeBlock({
            lang: 'text',
            filename: `${incidentId}.log`,
            code: a2uiPath(`${base}/logs`),
          }),
          ui.Button({
            child: ui.Text({ text: 'Acknowledge', variant: 'body' }),
            action: a2uiAction('incident.acknowledge', { intentId }),
          }),
        ],
      }),
    });
  },
});
```

During inference, `A2uiMacroExpander` exposes only `IncidentCard(incidentId: string)` in the model's
A2UI Express prompt snippet. The model outputs compact Express syntax (ordinary named call,
double-quoted strings per `Express.g4`):

```text
I found the active checkout incident:
<a2ui>
root = IncidentCard("inc-401")
</a2ui>
```

NetScript's server-side `openA2uiStream` + `A2uiMacroExpander` compiles that Express block into
valid A2UI `"1.0"` `createSurface` messages (with a single surface default `catalogId`, per-node
`@catalogId` overrides for Fresh-UI components, and `sendDataModel: false` locked because
`'host-only'` paths were hydrated), commits the staged `dataModel` writes only after full catalog
schema validation succeeds, records the offered `incident.acknowledge` action on the server's
Surface Capability Ledger, and appends canonical durable `CUSTOM` events onto the session stream.
Later, when a background worker detects a severity change, it pushes a single `updateDataModel`
message onto the session stream **without calling an LLM**.

### 2. Render A2UI surfaces & two-origin MCP Apps natively in Fresh (Preact + `@preact/signals`)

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
      // Dedicated cookieless sandbox origin — MUST differ from host origin per MCP Apps 2026-01-26.
      sandboxProxyUrl: 'https://sandbox.acme.example/mcp-sandbox.html',
      callEndpoint: '/api/mcp-apps/call',
      // Declarative McpApp.htmlContent is denied by default (allowModelHtmlApps: false).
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

### 3. Handle server-verified actions, CSRF, atomic approval intents & `functionCallId` correlation

```ts
// routes/api/a2ui/action.ts
import { createA2uiActionHandler } from '@netscript/fresh/ai/sandbox';
import { approvalStore, csrfVerifier, surfaceLedger } from '@app/lib/agent-ui-authority.ts';
import { resolveAuthenticatedPrincipal } from '@app/lib/auth.ts';

export const handler = {
  POST: createA2uiActionHandler({
    csrf: csrfVerifier,
    authorize: async (req) => {
      const principal = await resolveAuthenticatedPrincipal(req);
      return principal ? { ok: true, principal } : { ok: false, status: 401 };
    },
    surfaceLedger, // Verifies surface ownership, offered action grants, and pending functionCallIds.
    onAction: async (action, { principal }) => {
      if (action.name === 'incident.acknowledge') {
        const intentId = typeof action.context.intentId === 'string' ? action.context.intentId : '';
        // Atomically consume the server-minted pending intent bound to principal, surface, & args.
        const consumed = await approvalStore.consumePendingIntent({
          intentId,
          surfaceId: action.surfaceId,
          principal,
          operation: 'incident.acknowledge',
        });
        if (!consumed.ok) return { handled: true, status: 409, replies: [] };

        await acknowledgeIncident(consumed.args.incidentId, principal.subject);
        return {
          handled: true,
          replies: [{
            version: '1.0',
            updateDataModel: {
              surfaceId: action.surfaceId,
              path: `/incidents/${consumed.args.incidentId}/severity`,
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

### 4. Expose MCP Apps and A2UI-over-MCP from oRPC contracts (Slice S8 `#2750`, after PR `#2719` S1)

```ts
import { baseContract } from '@netscript/contracts';
import { defineA2uiResource, defineMcpUiResource, mcpMeta } from '@netscript/contracts/mcp';
import { z } from 'zod';

export const pipelineDraftPreviewResource = defineA2uiResource({
  uri: 'a2ui://acme-workflows/draft-preview',
  title: 'Pipeline Draft Preview',
  catalogIds: [
    'https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json',
    'https://netscript.dev/a2ui/fresh-ui/v1.0/catalog.json',
  ],
});

// CSP & permissions belong on RESOURCE metadata (_meta.ui), never on tool metadata.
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
      // Tool-level _meta.ui carries only resourceUri and visibility: ('model' | 'app')[].
      // Hidden from LLM discovery & model invocation; callable only via authorized MCP App grant.
      visibility: ['app'],
    },
  }))
  .input(z.object({ key: z.string() }))
  .output(z.object({ rows: z.array(z.record(z.string(), z.unknown())) }));
```

### 5. Zero-drift Design System, Token Generation, Figma Sync & CLI Scaffolding

```sh
# Install copy-owned A2UI surface + MCP Apps host widgets and two-origin proxy templates:
netscript ui:add a2ui mcp-apps

# Apply a Figma-exported theme (via tools/figma-plugin) and rebuild all token targets:
netscript ui:apply --preset https://raw.githubusercontent.com/acme/themes/main/themes/acme-studio.json
netscript tokens build
# -> emits assets/tokens.css, assets/theme-bridge.css, assets/tokens.json,
#    assets/guest-tokens.css (--ns-*), AND assets/mcp-ui-styles.json (all 76 McpUiStyleVariableKey vars)

# Compile project's installed Fresh-UI + custom component contracts into an A2UI v1.0 catalog:
netscript ui:catalog --out ai/catalogs/app.a2ui-catalog.json --builders ai/catalogs/builders.generated.ts
```

---

## Reference-level explanation

### §1. Four-Tier Progressive Rendering Policy & Protocol Role Matrix

Every NetScript AI surface follows one explicit, security-ordered rendering policy:

| Tier                 | Mechanism                                                                                                                                                          | Primary Use Cases                                                                                                          | Security Boundary                                                                                                                                                                                                                                                                                                                                                                                        | Theme / Brand Fidelity                                                                                                                   |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| **Tier 0**           | Inert prose, Markdown, `ToolCallCard`                                                                                                                              | Unsupported clients, schema/validation fallback, plain conversational answers                                              | Escaped text / `rehype-sanitize`                                                                                                                                                                                                                                                                                                                                                                         | Native host CSS                                                                                                                          |
| **Tier 1 (Default)** | **A2UI v1.0** (Express + Macros, Direct JSON, A2UI-over-MCP `a2ui://` & `application/a2ui+json`, zero-LLM server pushes, deterministic `TypedResultA2uiProjector`) | Cards, forms, approval confirmations, tables, charts, KPI grids, timelines, workflow DAGs, live status boards              | **Data only, zero code execution**; closed whitelisted catalog; UAX #31 + `StandardSchemaV1` validation; `OriginCheckedLinkPolicy` + user activation; `host-only` outbound boundary; server-held capability ledger & atomic approval intents                                                                                                                                                             | **100% native** (`@netscript/fresh-ui` components + `--ns-*` tokens + Figma sync; portable to SwiftUI/Compose/Flutter/GPUIX)             |
| **Tier 2**           | **MCP Apps** (`io.modelcontextprotocol/ui`, `ui://`, `text/html;profile=mcp-app`) standalone **or** embedded via A2UI MCP Catalog `McpApp` component               | Bespoke canvases: whiteboards, 3D WebGL, interactive diagram editors, complex drag-and-drop tools, third-party vendor apps | **Two-origin double-iframe sandbox**: distinct cookieless proxy origin (`allow-scripts allow-same-origin`, `frame-ancestors <hostOrigin>`) + opaque inner `srcdoc` iframe (`sandbox="allow-scripts"`, no `allow-same-origin`/`allow-popups`/`allow-top-navigation`), separate proxy/guest CSPs, hop-by-hop origin/source checks, server-held grants + per-user delegated `tools/call` & `resources/read` | Automatic `--ns-*` guest tokens + all **76** `McpUiHostStyles` vars pushed via `ui/initialize` & `ui/notifications/host-context-changed` |
| **Tier 3 (Opt-in)**  | **Isolated HTML Widget** (`<HtmlWidgetFrame>`)                                                                                                                     | Rare one-off generative HTML/SVG canvas with zero network and no MCP server                                                | **Disabled by default** (`allowUntrustedHtmlWidgets: false`; declarative `McpApp.htmlContent` also denied by default via `allowModelHtmlApps: false`); opaque `sandbox="allow-scripts"` `srcdoc`, zero-network guest CSP, 32 KiB cap, mount-scoped auto-height                                                                                                                                           | Automatic `--ns-*` guest tokens from `guest-tokens.css`                                                                                  |

#### Supporting all three official A2UI ↔ MCP Apps interoperability patterns

1. **Pattern 1 — A2UI over MCP:** `@netscript/ai/a2ui/mcp` provides `createA2uiMcpResource` (for
   static `a2ui://` MCP Resources via `resources/read`), `createA2uiToolResource` (for dynamic
   `application/a2ui+json` embedded resources in `CallToolResult`), and `extractA2uiMcpResources`
   (honoring A2UI-over-MCP result-level resource override precedence over tool-level declarations),
   consumed automatically by `McpTransportPool` and the durable replay projector.
2. **Pattern 2 — MCP Apps in A2UI:** `@netscript/ai/a2ui/mcp` ships the official v1.0 MCP Catalog
   definition (`https://a2ui.org/specification/v1_0/catalogs/mcp/catalog.json`) + all 5 closed data
   functions (`callMcpTool`, spec-compliant JMESPath `transformData`, `updateDataModel`, `split`,
   `regexCapture`), while `@netscript/fresh-ui/mcp-apps` ships `createMcpAppComponent` implementing
   the `McpApp` component with host-policy intersection for every requested capability
   (`htmlContent` denied by default; `allowedTools`, `allowedFunctions`, `data.paths`, `csp`, and
   `permissions` intersected against host-owned grants).
3. **Pattern 3 — A2UI inside MCP Apps:** `@netscript/fresh-ui/a2ui` exposes a browser-only entry
   helper (`mountA2uiInMcpApp`) pairing `@modelcontextprotocol/ext-apps` (`App`) with
   `A2uiMessageProcessor` + `<A2uiSurface>` so NetScript services can serve self-contained MCP Apps
   that render A2UI surfaces inside non-A2UI hosts (Claude Desktop, ChatGPT, VS Code).

---

### §2. Package Placement, Acyclic Dependency DAG, Doctrine Archetypes & F-5 Compliance

Per Doctrine `R-PLUGIN-SEAM`, `R-PLUGIN-THIN`, and `F-5`, all new public surfaces ship as cohesive
subpath exports on existing core packages — yielding **`+0` root `mod.ts` export delta** on every
existing package and requiring **zero new JSR packages** in `0.0.11`. Each slice enforces F-5's
per-entrypoint symbol count budget, `publish.include` completeness, `--isolatedDeclarations`, and
`deno task doc:lint`:

| Subpath                                                  | Package                         | Slice / Predecessor                      | Archetype          | Runtime Dependencies                                                                        | Root `mod.ts` Δ | Browser-Safe?                                     |
| -------------------------------------------------------- | ------------------------------- | ---------------------------------------- | ------------------ | ------------------------------------------------------------------------------------------- | --------------- | ------------------------------------------------- |
| `@netscript/ai/a2ui`                                     | `packages/ai`                   | S1 (`#2742`)                             | 1 / 2              | Zero runtime npm deps (`@standard-schema/spec` types only)                                  | +0              | Yes                                               |
| `@netscript/ai/a2ui/express`                             | `packages/ai`                   | S2 (`#2743`)                             | 1                  | `@netscript/ai/a2ui` internal only                                                          | +0              | Yes                                               |
| `@netscript/ai/a2ui/macros`                              | `packages/ai`                   | S2 (`#2743`)                             | 4 (DSL/Builder)    | `@netscript/ai/a2ui` + `@standard-schema/spec` types only                                   | +0              | Yes                                               |
| `@netscript/ai/mcp-apps`                                 | `packages/ai`                   | S3 (`#2744`)                             | 1 (Small Contract) | Zero runtime npm deps (`@standard-schema/spec` types only)                                  | +0              | Yes                                               |
| `@netscript/ai/a2ui/mcp`                                 | `packages/ai`                   | S3 (`#2744`)                             | 2 (Integration)    | `@netscript/ai/a2ui` + `@netscript/ai/mcp-apps` (zero npm deps)                             | +0              | Yes                                               |
| `@netscript/ai/mcp` (additive)                           | `packages/ai`                   | S3 (`#2744`)                             | 2 (Integration)    | Existing `@netscript/ai` deps + raw MCP discovery/call seam                                 | +0              | Server/Worker                                     |
| `@netscript/plugin-ai-core/contracts/v1` (additive)      | `packages/plugin-ai-core`       | S3 (`#2744`)                             | 1                  | `@netscript/ai/contracts`, Zod 4                                                            | +0              | Yes                                               |
| `@netscript/fresh-ui/tokens` (additive)                  | `packages/fresh-ui`             | S4 (`#2745`)                             | 2                  | Existing Style Dictionary 5.7.1                                                             | +0              | Build/CLI only                                    |
| `@netscript/fresh-ui/a2ui`                               | `packages/fresh-ui`             | S4 (`#2745`) + S5 (`#2746`)              | 2 / 4              | `preact`, `@preact/signals`, `@netscript/ai/a2ui`                                           | +0              | Yes                                               |
| `@netscript/fresh-ui/mcp-apps`                           | `packages/fresh-ui`             | S5 (`#2746`)                             | 2                  | `preact`, `@netscript/ai/mcp-apps`, `npm:@modelcontextprotocol/ext-apps@2.0.4` (`catalog:`) | +0              | Yes (client)                                      |
| `@netscript/fresh/ai` (additive)                         | `packages/fresh`                | S6 (`#2747`)                             | 3 / 4              | Existing browser-safe `@netscript/fresh/ai` deps + `@netscript/ai/a2ui`                     | +0              | **Yes** (enforced by `ai-browser-import_test.ts`) |
| `@netscript/fresh/ai/sandbox` (upgraded)                 | `packages/fresh`                | S6 (`#2747`)                             | 2                  | `@netscript/ai/mcp-apps`, `@netscript/ai/a2ui`, `@netscript/telemetry`                      | +0              | Server route                                      |
| `@netscript/cli` (additive)                              | `packages/cli`                  | S7 (`#2748`, notes `#2737`)              | 6 (CLI/Tooling)    | Consumes `@netscript/fresh-ui/*`                                                            | +0              | CLI only                                          |
| `@netscript/contracts/mcp` (additive, predecessor-gated) | `packages/contracts`            | S8 (`#2750`, **after `#2719` S1**)       | 1 (Small Contract) | Zero `@netscript/*`; Zod 4 (`catalog:`)                                                     | +0              | Yes                                               |
| `@netscript/plugin-frontend-core` (additive, gated)      | `packages/plugin-frontend-core` | S9 (`#2751`, **after `#928/#930/#937`**) | 1                  | Zero Fresh/Preact/DOM/Deno                                                                  | +0              | Yes                                               |

```text
Layer 0: @netscript/contracts/mcp (S8, after #2719 S1)
Layer 1: @netscript/ai/{a2ui, a2ui/express, a2ui/macros, a2ui/mcp, mcp-apps, mcp, contracts}
            │                                            │
            ▼                                            ▼
Layer 2: @netscript/fresh-ui/{a2ui, mcp-apps, tokens}   @netscript/fresh/{ai, ai/sandbox}
            │                                            │
            └─────────────────────┬──────────────────────┘
                                  ▼
Layer 3: @netscript/cli (S7)  +  RFC 0010 Plugins (@netscript/plugin-frontend-core, S9)  +  Consumer Apps
```

Zero cycles; `@netscript/ai/a2ui*` and `@netscript/ai/mcp-apps` have zero runtime npm dependencies
and zero `@netscript/*` runtime dependencies (enforced by an import-graph test); `@netscript/fresh`
and `@netscript/fresh-ui` remain mutually independent; `@netscript/mcp` stays strictly on its Layer
2 dev/CLI stdio tooling boundary.

---

### §3. A2UI v1.0 Protocol Core (`@netscript/ai/a2ui`)

Implements the normative A2UI v1.0 wire specification (`https://a2ui.org/specification/v1_0/*.json`)
using hand-written, dependency-free `StandardSchemaV1` validators (matching
`packages/ai/src/tools/domain/render-ui.ts` — zero Zod, zero Lit, zero DOM/Node):

1. **Wire Envelopes (`version: '1.0'` — strictly `'1.0'`, never `'v1.0'`):**
   - `AgentToRendererMessage` (6-arm discriminated union):
     - `CreateSurfaceMessage`:
       `{ version: '1.0', createSurface: { surfaceId, catalogId?, sendDataModel?, components?, dataModel?, metadata?: { extensions? } } }`
       — carries at most **one** surface-level default `catalogId` (there is NO `catalogs` array
       field on `createSurface`).
     - `UpdateComponentsMessage`: `{ version: '1.0', updateComponents: { surfaceId, components } }`
     - `UpdateDataModelMessage`: `{ version: '1.0', updateDataModel: { surfaceId, path?, value } }`
       (explicit `value: null` deletes the property/entry at `path`, distinct from omitted/absent)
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
       `{ version: '1.0', rendererFunctionResponse: FunctionResponse }` (note: carries
       `functionCallId`, **no `surfaceId`**)
     - `ErrorMessage`: structured `VALIDATION_FAILED` / `UNALLOWED_PARENT` / `UNALLOWED_CHILD` (with
       `surfaceId`, JSON pointer `path`, `message`) or generic
       `{ code, message, surfaceId | functionCallId }`.
2. **Common v1.0 Semantics:**
   - Reserved `@` prefix for dynamic bindings (`{ '@path': string }`,
     `{ '@call': string, catalogId?, args? }`, `{ '@call': '@index', args?: { offset? } }`) and flat
     component envelope mixins (`@catalogId`, `@accessibility`, `@metadata`, `@checks`).
   - UAX #31 identifier enforcement (`/^[\p{XID_Start}_][\p{XID_Continue}]*$/u`) for component
     types, component IDs, function names, and extension keys (`a2ui_*` reserved).
   - RFC 6901 JSON Pointer resolution supporting escaped segments (`~0` → `~`, `~1` → `/`), relative
     and nested template scope chains for `ChildList` data-driven templates
     (`{ componentId, path }` + `@index`), prototype-pollution segment rejection (`__proto__`,
     `constructor`, `prototype`), and safe missing-path handling.
   - Multi-catalog surface resolution: surface-level default `catalogId` overridden per component
     via `@catalogId` and per function call via `catalogId`. If neither an explicit catalog nor the
     surface default catalog resolves, the processor MUST report a structured `ErrorMessage` rather
     than guessing a catalog.
   - Capability negotiation types (`RendererCapabilities`, `AgentCapabilities`,
     `readRendererCapabilities`, `A2UI_EXTENSION_URI`) so clients and agents degrade cleanly to Tier
     0 plain text when A2UI is not negotiated.
3. **Processors & Basic Catalog Functions:**
   - `A2uiMessageProcessor`: validates and applies `AgentToRendererMessage[]` into an
     immutable/observable `A2uiSurfaceStore`, enforces unique `surfaceId`, handles **delayed `root`
     component arrival** and **forward child ID references** across multiple `updateComponents`
     messages, enforces parent/child topology, handles explicit `null` deletion, and emits typed
     `ErrorMessage` diagnostics on failure.
   - `RendererToAgentMessageProcessor`: validates incoming `RendererToAgentMessage`, enforces
     catalog `allowedCallers` (`'agent' | 'renderer' | 'both'`) and `requiresUserActivation` checks,
     dispatches `callAgentFunction` against registered `AgentFunction` handlers (with configurable
     `agentFunctionTimeoutMs` and `AbortSignal`), correlates `rendererFunctionResponse` /
     `functionCallId`-scoped `error` messages even when no `surfaceId` is present, and returns
     `{ handled, replies }`.
   - `RendererFunctionCalls`: typed promise correlation with `defaultTimeoutMs`, `maxPending`,
     principal/session binding, and `dispose()` (`CANCELLED` / `TIMEOUT` / `UNKNOWN_FUNCTION` /
     `INVALID_FUNCTION_CALL`).
   - Built-in **Basic Catalog v1.0**
     (`https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json`): all 18 component schemas
     (including normative `Text.variant: 'caption' | 'body'`) and all 14 standard functions
     (`required`, `regex` with ReDoS safety guard, `length`, `numeric`, `email`, `formatString`,
     `formatNumber`, `formatCurrency`, `formatDate`, `pluralize`, `openUrl` gated on
     `OriginCheckedLinkPolicy` + transient user activation, `and`, `or`, `not`).
4. **Shared `OriginCheckedLinkPolicy` & Structural Secret Guard:**
   - `OriginCheckedLinkPolicy` governs A2UI `openUrl` / `Link` components, MCP Apps `ui/open-link`,
     and host link rendering:
     - Rejects non-`http:`/`https:` schemes (`javascript:`, `data:`, `blob:`, `file:`),
       credentials-in-URL (`url.username || url.password`), and unallowlisted origins when an
       allowlist is configured.
     - Explicitly separates `source: 'model'` from `source: 'host-verified'`: any URL matching
       `privilegedOrigins` is **rejected when model-authored** (`source: 'model'` or guest iframe).
       `source: 'host-verified'` may ONLY be assigned by trusted server/host provenance (e.g., a
       host-side component or server-signed macro descriptor — never deserialized from model or
       guest payloads).
     - `openUrl` and `ui/open-link` independently require **transient user activation** — a
       host-verified URL alone never authorizes programmatic navigation without a user gesture.
   - `assertNoUnredactedSecrets(value)`: zero-dependency structural guard blocking unredacted secret
     handles or configured secret-shaped credentials before UI state serialization; structurally
     aligned with RFC 0010's future `RedactedSecretHandle` without taking an unshipped dependency on
     `@netscript/plugin-frontend-core`.

---

### §4. A2UI Express & First-Class TypeScript Macros (`@netscript/ai/a2ui/express`, `./a2ui/macros`)

1. **Dependency-free A2UI Express (`@netscript/ai/a2ui/express`):**
   - Implements the pinned 190-line `Express.g4` grammar strictly via a recursive-descent parser
     (~350 LOC, zero `antlr4ng` dependency, strict `--isolatedDeclarations`):
     - **Double-quoted string literals only:** `RAW_TRIPLE_STRING` (`r"""..."""`), `TRIPLE_STRING`
       (`"""..."""`), `RAW_STRING` (`r"..."`), and `STANDARD_STRING` (`"..."`). Single-quoted
       strings are rejected per `Express.g4`.
     - **Data path literals:** `PATH` (`$` followed by path chars, e.g. `$/user/id`, `$title`).
       Note: `${...}` is string interpolation inside string values per `common_types.json`, NOT an
       Express `PATH` token.
     - **Validation checks:** `CHECK` (`?required`, `?length(min=3)`).
     - **Ordinary named calls & `@system` calls:** components, catalog functions, and macros all use
       ordinary UAX #31 identifiers (`Card(...)`, `IncidentCard("inc-401")`) — there is NO
       `$macro(...)` syntax; `@` is reserved for protocol system functions (`@index()`).
     - **Skipped positional sentinel (`_`), comments (`#`, `//`, `/*...*/`), and `;` separators.**
   - Supports **both** `Express` (default for token efficiency) and `DirectJson` inference formats
     behind one `A2uiInferenceFormat` port.
   - `compileExpress(source, catalogs)` validates against active catalog schemas (rejecting unknown
     components/functions, missing required props, forbidden data bindings on literal-only
     properties, invalid `?check` targets, and ID collisions) and emits `AgentToRendererMessage[]`.
   - `decompileToExpress(messages, catalogs)` translates catalog JSON examples into Express for
     system prompts (`generateA2uiPromptSnippet`), preserving falsy values (`0`, `false`, `""`,
     `[]`), escaping strings/map keys, and honoring `updateDataModel.path`.
   - **Streaming with explicit truncation detection (`openA2uiStream`):** Parses `<a2ui>...</a2ui>`
     blocks incrementally (stripping stray markdown fences inside/outside tags), applies validated
     messages to `A2uiSurfaceStore`, supports `afterRejectedBlock: 'continue' | 'throw'`, and
     **preserves `isFinal: boolean` / `truncated: boolean`** on every emitted part — closing the
     upstream `@a2ui/agent` silent-truncation sharp edge. Verified against upstream
     `conformance/agent/express/response_streaming.yaml` fixtures by asserting identical final
     materialized `A2uiSurfaceStore` state across arbitrary chunk boundaries (1-byte, 7-byte, full)
     while permitting valid intermediate delta batching to differ.
2. **Design-System-Agnostic TypeScript Macros (`@netscript/ai/a2ui/macros`):**
   - Fills the major TypeScript gap in A2UI 1.0 (`@a2ui/agent@0.3.0` ships no macro engine). Ships
     only Basic Catalog builders in `@netscript/ai/a2ui/macros`; Fresh-UI builders colocate with
     `@netscript/fresh-ui/a2ui` (S4 `#2745`) or inject via catalog registration so S2 stays 100%
     design-system-agnostic.
   - `defineA2uiMacro({ name, description, params, expand })`:
     - `params` accepts any `StandardSchemaV1` object schema (user-supplied Zod 4, Valibot, or
       zero-dep validator) plus explicit reactive markers (`a2uiDynamicString()`,
       `a2uiDynamicNumber()`, `a2uiDynamicBoolean()`, `a2uiActionParam()`, `a2uiChildParam()`,
       `a2uiChildListParam()`). Plain scalar params reject `@path`/`@call` bindings at validation
       time (treating all macro arguments as untrusted model output).
     - `expand(args, ctx)` may be **synchronous or `async`** with authenticated `ctx.principal`,
       `ctx.tenant`, `ctx.session`, `ctx.surfaceId`, `ctx.signal`, and transactional
       `ctx.setData(path, value, { visibility? })`.
   - **Mandatory data-isolation & transactional semantics:**
     - Macros MUST authorize every backend read against `ctx.principal` / `ctx.tenant`.
     - `ctx.setData(path, value, { visibility = 'host-only' })` defaults to **`'host-only'`** (other
       explicit opt-ins: `'model-visible'`, `'guest-readable'`). Writes go to a **staging buffer**
       that is committed ONLY after `expand()` completes AND the expanded tree passes A2UI v1.0
       catalog validation + `assertNoUnredactedSecrets`; any failure **discards the staging buffer**
       completely!
     - Any surface containing `'host-only'` paths **locks `sendDataModel: false`** and records a
       per-path visibility manifest enforced across ALL outbound boundaries:
       1. `a2uiClientDataModel` / `sendDataModel`: only `'model-visible'` paths may ever serialize
          to an agent.
       2. Resolved `action.context`: actions referencing `'host-only'` pointers are rejected at
          macro/schema validation time unless routed through opaque server-minted handles
          (`intentId`) and never echoed back to LLM context.
       3. MCP App guest `data.paths`: guests only receive paths explicitly marked
          `'guest-readable'`; `ui/update-model-context` from guests passes through host
          redaction/policy filtering.
       4. Retry / validation diagnostics forwarded to an LLM emit structural path + error code only
          — NEVER raw `dataModel` values.
       5. Next-turn conversation history (`snapshot.nativeMessages` →
          `convertMessagesToModelMessages`): routed through `projectHistoryForModel` (§7.1), which
          strips `'host-only'` `dataModel` payloads so hydrated sensitive data never leaks into Turn
          2+ prompts.
   - **`A2uiMacroExpander` error policy:**
     - Pre-inference `transformCatalogs(baseCatalogs)` appends an inference-only macro sidecar
       catalog (with optional `passthroughComponents` filter).
     - Post-inference `expandMessages(messages, ctx)` enforces `maxMacroDepth: 8`
       (`A2uiRecursionError`), stamps owning `@catalogId` onto emitted components, strips the
       sidecar catalog, and commits staged `dataModel` writes.
     - `onError: 'raise' | 'passthrough'` (default `'raise'`): `'passthrough'` applies ONLY to
       recoverable, domain-level macro execution errors and emits either a schema-valid component
       from an allowed non-macro catalog or a typed inert error card (NEVER unexpanded macro nodes
       or invalid wire JSON). **Structural and security errors** — unclosed truncation
       (`isFinal: false`), principal/tenant authorization failure, `assertNoUnredactedSecrets`
       failure, invalid wire envelope, or recursion overflow — **ALWAYS abort expansion** regardless
       of `onError`.

---

### §5. MCP Apps (`io.modelcontextprotocol/ui`), A2UI-over-MCP & MCP `2026-07-28` Alignment

#### §5.1 Closing verified gaps with PR `#2719` (`#2712`) & Epic `#1698` (with explicit ownership)

| Requirement                                                                                                           | Existing Coverage & Owner                                                                                     | Gap Closed by This RFC & Slice Owner                                                                                                                                                                                                                                                                                                  |
| --------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| MCP `2026-07-28` stateless HTTP tools, `server/discover`, header routing, `AuthInfo` bridge, OTel                     | PR `#2719` (`#2712`, `0.0.11` contracts / `0.1.0` runtime) & Epic `#1698` (`#1699`–`#1702`)                   | Preserved intact; Epic `#1698` retains ownership of standalone `2026-07-28` MCP client/server adapters                                                                                                                                                                                                                                |
| `@netscript/contracts/mcp` (`mcpMeta`, `packages/contracts/mcp.ts`, `publish.include`)                                | Owned by **PR `#2719` Slice S1 implementation** (does NOT exist on `main` yet)                                | **Slice S8 (`#2750`, blocked on `#2719` S1):** adds `defineMcpUiResource` (`ui://`, resource-level `_meta.ui.{csp,permissions,prefersBorder,domain}`), `defineA2uiResource` (`a2ui://`), and tool-level `mcpMeta({ ui: { resourceUri?, visibility? } })` mapping to `_meta.ui` across `0.0.11` standalone and `0.1.0` `@orpc/mcp`     |
| Tool-level `_meta.ui.{resourceUri,visibility}` (`('model' \| 'app')[]`) & resource-level `_meta.ui.{csp,permissions}` | Dropped by `tanstack-connector.ts` (`client.tools()` receives reduced tools); absent from `@netscript/ai/mcp` | **Slice S3 (`#2744`):** adds raw MCP discovery & invocation seam beneath/alongside `tanstack-connector.ts` preserving raw `_meta`, enforcing `visibility` at **both** discovery (`filterModelVisibleTools`) AND invocation, and reading `csp`/`permissions` from `resources/read` (with `resources/list` fallback)                    |
| `structuredContent`, `application/a2ui+json`, result-level UI resource overrides, pool `readResource`, per-call auth  | `tanstack-connector.ts` stringifies `content` only; `McpTransport` has per-connection `readResource` only     | **Slice S3 (`#2744`):** preserves typed `structuredContent`, extracts both `ui://` and `application/a2ui+json` with A2UI-over-MCP result-level precedence, adds pool-level `readResource(serverId, uri, ctx?)`, and threads `McpInvocationContext` (`auth?`, `principal?`, `traceparent?`) through both `readResource` and `callTool` |
| Capability negotiation (`2025-11-25` initialization vs `2026-07-28` per-request, plus non-UI hosts)                   | Absent                                                                                                        | **Slice S3 (`#2744`):** explicitly tests both eras and graceful Tier 0 degradation when a host omits `io.modelcontextprotocol/ui`                                                                                                                                                                                                     |

#### §5.2 `@netscript/ai/mcp-apps` Security & Protocol Primitives

Pure, zero-runtime-dependency, browser- and server-safe module (hand-written `StandardSchemaV1`
validators aligned with pinned `@modelcontextprotocol/ext-apps@2.0.4/src/spec.types.ts`):

- Constants: `MCP_APPS_EXTENSION_ID = 'io.modelcontextprotocol/ui'`,
  `MCP_APPS_PROTOCOL_VERSION = '2026-01-26'`,
  `MCP_APP_RESOURCE_MIME_TYPE = 'text/html;profile=mcp-app'`,
  `LEGACY_UI_RESOURCE_META_KEY = 'ui/resourceUri'`.
- **Tool-level vs Resource-level metadata separation (normative `ext-apps@2.0.4`):**
  - Tool `_meta.ui`: `{ resourceUri?: string; visibility?: readonly ('model' | 'app')[] }` (omitted
    `visibility` defaults to `['model', 'app']`; there is NO `'both'` string literal).
  - Resource `_meta.ui` (authoritative on `resources/read` content, falling back to `resources/list`
    resource metadata):
    `{ csp?: McpUiResourceCsp; permissions?: McpUiResourcePermissions; prefersBorder?: boolean; domain?: string }`.
- `resolveToolUiResourceUri(meta)`: reads `_meta.ui.resourceUri` first, falling back to legacy
  `_meta['ui/resourceUri']`.
- `filterModelVisibleTools(tools)` and `assertToolCallableByCaller(tool, caller: 'model' | 'app')`:
  enforce `visibility` at **both** discovery and invocation time.
- `sanitizeMcpUiCsp(declaredCsp, disallowedOrigins)`: accepts at most 8 bounded HTTPS origins per
  key (`connectDomains`, `resourceDomains`, `frameDomains`, `baseUriDomains`), rejecting wildcards,
  whitespace, `http:`, `localhost`, `*.localhost`, `0.*`, `127.*`, `169.254.*`, port `0`, and any
  disallowed origin (including both host origin and sandbox proxy origin).
- **Separate Proxy CSP vs Guest CSP builders (mandatory two-origin contract):**
  - `buildProxyCspHeader({ allowedHostOrigins, scriptNonce })`: HTTP header for the outer cookieless
    sandbox proxy document —
    `default-src 'none'; script-src 'self' 'nonce-<nonce>'; style-src 'self'; connect-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors <allowedHostOrigins>`
    (no `'unsafe-inline'`, no `X-Frame-Options: SAMEORIGIN`).
  - `buildGuestCspMeta(validatedCsp)`: `<meta http-equiv="Content-Security-Policy">` injected inside
    the opaque-origin (`sandbox="allow-scripts"`) inner `srcdoc` guest ONLY —
    `default-src 'none'; object-src 'none'; form-action 'none'; base-uri <baseUri|'self'>; frame-src <frame|'none'>; connect-src <connect|'none'>; script-src 'unsafe-inline' <resources>; style-src 'unsafe-inline' <resources>; img-src data: <resources>; font-src <resources>; media-src <resources>; worker-src 'none'`.
    Inline scripts/styles are permitted **only** inside this isolated opaque-origin guest profile.
  - `buildDirectResourceCspHeader({ allowedHostOrigins, validatedCsp })`: HTTP CSP for legacy
    `mode: 'direct-resource'` including
    `sandbox allow-scripts; frame-ancestors <allowedHostOrigins>; ...` so direct top-level browser
    navigation to the resource URL is ALSO sandboxed with an opaque origin.
- `buildPermissionsAllowAttribute(permissions)`: default deny-all
  (`camera 'none'; microphone 'none'; geolocation 'none'; clipboard-read 'none'; clipboard-write 'none'`),
  selectively delegating only declared & host-approved resource `_meta.ui.permissions` (normalizing
  ergonomic boolean `true` flags to wire `{}` objects per `ext-apps@2.0.4/src/spec.types.ts`).
- **`validateBridgePayload(value, { maxDepth = 10, maxNodes = 2_048, maxBytes = 65_536 })`:** Walks
  the object graph with a cycle-detecting `WeakSet`, depth limit, node count limit, and cumulative
  UTF-8 byte budget **BEFORE** any serialization — never calling `JSON.stringify` on untrusted
  structured-clone inputs (eliminating cyclic/oversized DoS crashes), rejecting `__proto__`,
  `constructor`, and `prototype` keys at every depth, and pairing with an HTTP `Content-Length` /
  stream byte cap **before** `JSON.parse` on server routes.
- Reserved sandbox-control classifier (`isSandboxControlMethod(method)` matching
  `ui/notifications/sandbox-*`), per-method JSON-RPC validators, and `clampWidgetDimensions`
  (`minHeight = 100`, `maxHeight = 2000`, `minWidth = 200`, `maxWidth = 3000`, `minDeltaPx = 5`, 100
  ms throttle).

#### §5.3 `@netscript/ai/a2ui/mcp` (Official A2UI MCP Catalog v1.0)

Implements `https://a2ui.org/specification/v1_0/catalogs/mcp/catalog.json` cleanly in pure
TypeScript (zero Lit, zero Zod 3, zero `ajv`):

- Component schema: `McpApp` (`htmlContent`, `title?`, `allowedTools?`, `allowedFunctions?`,
  `data?: { paths: Record<string, string> }`, `csp?`, `permissions?`) — treated strictly as
  **untrusted declarative requests** intersected against host-owned policy grants (§6.3).
- All 5 official closed catalog functions:
  - `callMcpTool` (with `targetDataPath` latest-call-wins race guard, `allowedCallers` enforcement,
    and structured payload
    `{ toolName, toolInput, toolResult, structuredContent, text, json, resourceUri?, html?, csp?, permissions? }`),
  - `transformData` (**spec-compliant pure-TS JMESPath evaluator** per `jmespath.org`, zero `eval`,
    tested against official JMESPath compliance vectors so NetScript honestly conforms to the
    official `https://a2ui.org/specification/v1_0/catalogs/mcp/catalog.json` URI),
  - `updateDataModel`,
  - `split`,
  - `regexCapture` (enforcing A2UI safe regex dialect: ≤256 code points, no backreferences, no
    lookbehind, static catastrophic-backtracking guard).
- Tool results are treated strictly as data: `@path` and `@call` objects inside MCP tool output are
  **never** evaluated as expressions.

---

### §6. Design System, Tokens v2, Figma Sync & Preact Renderers (`@netscript/fresh-ui`)

#### §6.1 Single-Source-of-Truth Catalog Compilation (`@netscript/fresh-ui/a2ui`)

`packages/fresh-ui/contracts.json` already owns 104 Figma-backed `ComponentContract` definitions (87
marked `shipped`, exposing `name`, `specId`, `props`, `slots`, `parts`, `attributes`, `apg`,
`keyboard`, and `tokenRoles`). `compileFreshUiA2uiCatalog(contracts, options?)` projects those
contracts deterministically into the unified **Fresh-UI A2UI v1.0 Catalog**
(**`https://netscript.dev/a2ui/fresh-ui/v1.0/catalog.json`**):

- Converts kebab-case names (`data-table`, `chart-block`, `stats-grid`, `badge`, `code-block`,
  `alert`, `progress`, `accordion`, `avatar`, `tool-call-card`, `citation-chip`) into UAX #31
  PascalCase component IDs (`DataTable`, `ChartBlock`, `StatsGrid`, `Badge`, `CodeBlock`, `Alert`,
  `Progress`, `Accordion`, `Avatar`, `ToolCallCard`, `CitationChip`).
- Maps `ContractProp.kind` strictly onto real contract prop names (e.g.,
  `Alert.variant`/`emphasis`/`toneLabel`/`title`, `Badge.variant`/`emphasis` plus explicit
  `label: DynamicString` adapter for contracts exposing a `label` anatomy part without a
  `children`/`label` prop, `CodeBlock.lang`/`code`/`filename`, `StatsGrid.columns`/`variant`):
  `enum` → JSON Schema `enum` (preserving exact Figma/CSS `data-variant`, `data-size`, `data-tone`
  vocabularies), `text` → `DynamicString`, `number` → `DynamicNumber`, `boolean` → `DynamicBoolean`,
  single-element named `slot` props (`title`, `icon`, `action`, `footerContent`, `description`) →
  `ComponentId` (or `ComponentId | ChildList`), multi-child `slot` props (`children`, `lines`) →
  `ChildList`, `collection` → `DynamicValue`, excluding non-serializable `callback` props (replaced
  by typed A2UI `Action` properties where interactive).
- Preserves real `ComponentContract` metadata (`specId` and `tokenRoles`); Figma `nodeId` and
  `componentKey` enrichment is explicitly deferred to `#2568` (Figma Code Connect), since
  `ComponentContract` (`packages/fresh-ui/src/contracts/component-contract.ts:63`) does not carry
  those fields today.
- Colocates typed `freshUiComponents` macro builders here so S2 (`@netscript/ai/a2ui/macros`)
  remains design-system-agnostic, and supports filtering to an app's `fresh-ui.lock.json` plus
  merging app-owned contracts (e.g., `FlowDiagram`, `ApprovalCard`).

#### §6.2 Preact + `@preact/signals` Reactive Renderer (`@netscript/fresh-ui/a2ui`)

- `createA2uiComponentRegistry(entries)`: AP-24 typed map keyed by `(catalogId, componentName)`.
- `createFreshUiA2uiRegistry(options)`: pre-registers all 18 **Basic Catalog v1.0** components onto
  Web-Platform-native Fresh UI primitives (`<dialog>` for `Modal`, native tabs/controls, APG ARIA,
  `@accessibility` → `aria-label`/`aria-description`/`aria-live`/`aria-hidden`, `@checks` inline
  validation) PLUS the **Fresh-UI Extended Catalog** components.
- `<A2uiSurface>`: binds `A2uiSurfaceStore` paths to `@preact/signals` so `updateDataModel` updates
  only affected leaf components without rebuilding the surface tree. Enforces hard render guardrails
  (`maxDepth = 12`, `maxNodes = 500`, cycle detection in component ID references, catalog
  `allowedCallers` & `requiresUserActivation` checks, inert graceful fallback for unknown
  components/malformed nodes, never throws during render, SSR-safe).
- **Backward compatibility:** `@netscript/fresh-ui/ai/render-ui` (`renderUiPayload` /
  `RenderUiSurface`) stays functional in `0.0.11`, marked `@deprecated` and backed by an adapter
  preserving all **8** legacy block types (`stack`, `grid`, `section`, `chart`, `metric`, `table`,
  `list`, `card`), `RENDER_UI_MAX_DEPTH = 6`, and unknown-node fallback behavior.

#### §6.3 Hardened Two-Origin MCP Apps Preact Host (`@netscript/fresh-ui/mcp-apps`)

- `<McpAppFrame>`: wraps `AppBridge` + `PostMessageTransport` from
  `npm:@modelcontextprotocol/ext-apps@2.0.4/app-bridge` (added to root `deno.json` `"catalog"`):
  1. **Two-origin sandbox requirement (MCP Apps `2026-01-26`):** Requires `sandboxProxyUrl` on a
     dedicated, cookieless origin **strictly distinct from `window.location.origin`** (fails closed
     in production if `new URL(sandboxProxyUrl).origin === window.location.origin`). Mounts the
     outer proxy iframe with `sandbox="allow-scripts allow-same-origin"` (required by the spec so
     the proxy can run its bootstrap and hold its own origin distinct from host and guest).
  2. **Streaming HTML-arrival & remount safety:** Holds an SSR-safe, never-blank fallback card until
     the server-fetched resource HTML is ready and `IS_BROWSER` is true; memoizes bridge and sandbox
     configuration across streaming reconcile ticks; uses `h('iframe', { key: sandboxKey, ... })`
     (avoiding Fresh's precompile JSX transform stripping `key`, inherited from `McpUiWidget.tsx`)
     so proxy config changes recreate a clean `AppBridge` without throwing
     `"AppBridge is already connected"`.
  3. **Hop-by-hop origin/source verification & handshake:** Host verifies
     `event.origin === sandboxOrigin && event.source === outerIframe.contentWindow` on every
     message, enforces the reserved `ui/notifications/sandbox-*` boundary, validates per-method
     JSON-RPC schemas, caps concurrent outstanding requests (default `maxOutstandingRequests = 32`),
     completes `ui/notifications/sandbox-proxy-ready` → `ui/notifications/sandbox-resource-ready` →
     `ui/initialize` → `ui/notifications/initialized`, delivers `tool-input`, `tool-input-partial`,
     `tool-result`, `tool-cancelled`, and pushes live `ui/notifications/host-context-changed` with
     all **76** DTCG-derived `McpUiHostStyles` variables.
  4. **Declarative requests vs Host-owned grants:**
     - `createMcpAppComponent(...)` treats every field on a model-authored A2UI `McpApp` node
       (`htmlContent`, `allowedTools`, `allowedFunctions`, `data.paths`, `csp`, `permissions`) as an
       **untrusted request**, NEVER a grant:
       - `McpApp.htmlContent` (inline raw HTML authored by an agent) is **rejected by default**
         (`allowModelHtmlApps: false`), preventing bypass of the Tier-3 HTML opt-in! Only trusted
         server-resolved `ui://` resources mount by default.
       - `allowedTools`, `allowedFunctions`, `csp`, `permissions`, and `data.paths` are strictly
         intersected with host-owned allowlists (`effective = requested ∩ hostGrant`), and
         `data.paths` only exposes paths marked `'guest-readable'` (with synchronous write-lock echo
         suppression + deep-equality checks per A2UI `mcp_app_specification.md` §3.2.B).
     - `ui/open-link` requires BOTH `OriginCheckedLinkPolicy` (`source: 'model'`, never
       `'host-verified'`) AND transient user activation (`navigator.userActivation.isActive` or
       explicit host confirmation prompt).
     - `ui/notifications/size-changed` passes through `clampWidgetDimensions` + 100 ms throttle;
       `ui/download-file` requires explicit host confirmation callback.
- `<HtmlWidgetFrame>` (Tier 3 opt-in): zero-network `sandbox="allow-scripts"` `srcdoc` iframe with
  `guest-tokens.css`, 32 KiB cap, and per-mount random-ID height messaging — strictly opt-in via
  `allowUntrustedHtmlWidgets: true` (default `false`).

#### §6.4 Automatic DTCG / Figma → Guest Tokens & 76-Key `McpUiHostStyles` (`@netscript/fresh-ui/tokens`)

Extends `buildTokens()` (`packages/fresh-ui/src/tokens/adapters/style-dictionary.ts`) with two new
Style Dictionary formats emitted directly from the same DTCG 2025.10 + Figma token graph:

1. `netscript/guest-css` → **`guest-tokens.css`**: curated `--ns-*` semantic tokens for `:root`
   (light) and `[data-scheme='dark'], [data-theme='dark']` (dark) with sRGB hex fallbacks +
   `@supports` `oklch`/`color-mix` progressive enhancement — eliminating hand-copied guest token
   files.
2. `netscript/mcp-ui-styles` → **`mcp-ui-styles.json`**: deterministic mapping from NetScript DTCG
   semantic roles to **all 76** standard `McpUiStyleVariableKey` variables declared in pinned
   `npm:@modelcontextprotocol/ext-apps@2.0.4/src/spec.types.ts` (used directly as S4's compile-time
   and test oracle: 10 `--color-background-*`, 10 `--color-text-*`, 10 `--color-border-*`, 7
   `--color-ring-*`, 2 `--font-sans`/`--font-mono`, 4 `--font-weight-*`, 4 `--font-text-*-size`, 7
   `--font-heading-*-size`, 4 `--font-text-*-line-height`, 7 `--font-heading-*-line-height`, 6
   `--border-radius-*`, 1 `--border-width-regular`, 4 `--shadow-*`) for both `light` and `dark`
   schemes across all shipped Fresh-UI presets.

Because `tools/figma-plugin` and `netscript ui:apply --preset <url>` feed directly into
`buildTokens()`, updating a brand color or radius in Figma automatically re-themes A2UI surfaces,
MCP App iframes, and Tier-3 HTML widgets in a single `netscript tokens build` run.

---

### §7. Fresh Durable Chat Projection & Hardened Sandbox Routes (`@netscript/fresh`)

#### §7.1 Extending THE ONE-PROJECTION LAW & Persisted Representation (`@netscript/fresh/ai`)

One canonical discriminant scheme is shared end-to-end (zero naming drift across slices):

1. **Engine `AgentChunk` (additive across S2 `#2743` & S3 `#2744` in `@netscript/ai/contracts` &
   synced with `packages/plugin-ai-core` in each slice so compile-time `chatChunkZodSchema` drift
   guards stay green):**
   - S2 (`#2743`): `{ type: 'a2ui-message', message: AgentToRendererMessage }` and
     `{ type: 'a2ui-stream-status', surfaceId?: string, isFinal: boolean, error?: A2uiParseError }`
   - S3 (`#2744`, sequenced cleanly after S2 or adding its arm independently):
     `{ type: 'mcp-app-resource', toolCallId: string, toolName?: string, serverId: string, resourceUri: string, mimeType: string, meta?: McpUiResourceMeta }`
2. **Persisted Durable Stream `CUSTOM` Chunks through `createChatMessageReplay` (owned by S6 `#2747`
   in `packages/fresh/src/internal/chat-message-replay.ts`):** Because BOTH live subscription and
   cold `defaultMaterialize` (`create-chat-connection.ts:583`) reduce raw stream chunks through
   `createChatMessageReplay` + TanStack `StreamProcessor` BEFORE calling
   `projectChatSnapshot(messages)`, A2UI and MCP App events MUST survive that step cleanly.
   NetScript encodes them using the same `CUSTOM` chunk channel already used by
   `netscript.chat.messages`:
   - `{ type: 'CUSTOM', name: 'netscript.chat.a2ui', value: { messageId: string, seq: number, event: A2uiAgentToRendererMessage | A2uiStreamStatus } }`
   - `{ type: 'CUSTOM', name: 'netscript.chat.mcp_app', value: { messageId: string, toolCallId: string, toolName?: string, serverId: string, resourceUri: string, mimeType: string, meta?: McpUiResourceMeta } }`
   - Inside `createChatMessageReplay.apply(chunk)`, these `CUSTOM` events fold deterministically
     onto the target `UIMessage.parts` as durable parts:
     - `{ type: 'a2ui-surface', surfaceId, state, lastSeq, isFinal, error? }` (idempotent dedup on
       `(messageId, seq)`, preserving `createSurface` → `updateComponents` / `updateDataModel` →
       `deleteSurface` ordering and stable surface IDs across reconnects),
     - `{ type: 'mcp-app', toolCallId, toolName?, serverId, resourceUri, mimeType, meta? }`
       (deduplicated by `toolCallId`).
   - Legacy persisted sessions containing zero `netscript.chat.a2ui` / `netscript.chat.mcp_app`
     chunks replay identically with zero migration required.
3. **Projected `RenderPart` (`packages/fresh/src/runtime/ai/project-chat-snapshot.ts`):**
   - Extends `RenderPart.kind` additively from `'text' | 'tool'` to
     `'text' | 'tool' | 'a2ui-surface' | 'mcp-app'` with stable IDs
     (`${messageId}:a2ui:${surfaceId}` and `${messageId}:mcp-app:${toolCallId}`).
   - Supports an optional pure `TypedResultA2uiProjector` registry
     (`projectors?: ReadonlyMap<string, (toolResult) => readonly AgentToRendererMessage[]>`) so
     versioned MCP `structuredContent` projects deterministically into A2UI surfaces on both SSR and
     live streams without passing raw UI rows through the LLM.
4. **Model-Facing History Serialization Boundary (`projectHistoryForModel`):**
   - Existing chat servers pass `snapshot.nativeMessages` into `convertMessagesToModelMessages` on
     Turn 2+ (`packages/cli/src/kernel/assets/showcase/ai/server/chat.ts.template:143`).
   - `@netscript/fresh/ai` exports `projectHistoryForModel(messages, options?)`, which strips
     `'host-only'` `dataModel` payloads (retaining only surface IDs, compact non-sensitive metadata,
     and explicit `'model-visible'` paths) before history reaches any LLM provider — closing the
     cross-turn data-exfiltration leak.
5. **Browser-safety invariant:** All code imported by `@netscript/fresh/ai` remains 100% free of
   `node:`, `@netscript/logger`, `@netscript/kv`, and `@netscript/service` (enforced by
   `packages/fresh/tests/ai-browser-import_test.ts`).

#### §7.2 Hardened Two-Origin Double-Iframe Sandbox & Server-Authorized Routes (`@netscript/fresh/ai/sandbox`)

1. **`createMcpSandboxHandler` (MCP Apps `2026-01-26` two-origin double-iframe proxy):**
   - **Default mode (`mode: 'proxy'`):** Deployed on a **dedicated, cookieless proxy origin**
     distinct from the host app origin (for example `https://sandbox.acme.example` in production or
     a distinct loopback port `http://127.0.0.1:<sandboxPort>` in local dev):
     - Requires explicit `allowedHostOrigins: readonly string[]` (never `*`).
     - Emits HTTP `Content-Security-Policy` from `buildProxyCspHeader`
       (`frame-ancestors
       <allowedHostOrigins>`, nonce-gated bootstrap script,
       `connect-src 'none'`, zero `Set-Cookie`, **NO `X-Frame-Options: SAMEORIGIN`** which would
       break cross-origin embedding) plus `Cache-Control: no-store`.
     - Verifies `event.origin` against `allowedHostOrigins` and `event.source === window.parent` on
       host→proxy messages, and verifies `event.source === inner.contentWindow` on guest→proxy
       messages.
     - Announces `ui/notifications/sandbox-proxy-ready`, awaits
       `ui/notifications/sandbox-resource-ready`, re-validates declared CSP/permissions against host
       policy, injects guest `<meta http-equiv="Content-Security-Policy">` (from
       `buildGuestCspMeta`)
       - `guest-tokens.css` before the guest HTML inside the inner
         `<iframe sandbox="allow-scripts" referrerpolicy="no-referrer" allow="...">` (opaque `null`
         origin; NEVER `allow-same-origin`, NEVER `allow-popups`, NEVER `allow-top-navigation`).
     - **Explicit navigation-security architecture:** An outer proxy document CANNOT attach a DOM
       click listener inside an opaque-origin inner `srcdoc` iframe. Instead:
       1. Raw top-level navigation and popup exfiltration are blocked **structurally** by the inner
          iframe's `sandbox="allow-scripts"` (omitting `allow-top-navigation*` and `allow-popups`)
          plus `frame-src 'none'` unless `_meta.ui.csp.frameDomains` explicitly grants origins.
       2. Cooperative links use MCP Apps `ui/open-link` JSON-RPC → Host `OriginCheckedLinkPolicy` +
          transient user activation.
       3. For opt-in Tier-3 `<HtmlWidgetFrame>`, an injected guest helper inside `srcdoc` may
          intercept clicks and forward `ui/open-link` while the inner sandbox remains the
          fail-closed boundary.
     - Relays only non-`ui/notifications/sandbox-*` messages between `window.parent` and
       `inner.contentWindow` without synthesizing requests.
   - **Legacy compatibility mode (`mode: 'direct-resource'`):** Retains compatibility for callers
     passing `resolveResource`, serving from the isolated sandbox origin with
     `buildDirectResourceCspHeader`
     (`Content-Security-Policy: sandbox allow-scripts; frame-ancestors
     <allowedHostOrigins>; ...`)
     so **even direct top-level navigation to the resource URL executes inside an opaque sandboxed
     origin**.
2. **`createMcpAppCallHandler` (server-held invocation grants + per-user delegated auth):**
   - **Never trusts caller-supplied `serverId` from URL query or JSON body as authority.** When the
     host mounts an MCP App, the server mints a server-held or HMAC/JWS-signed **App Invocation
     Grant** binding
     `{ grantId, principalId, tenantId, sessionId, surfaceId, serverId, resourceUri, allowedTools, expiresAt }`.
   - Every `POST /api/mcp-apps/call` (and resource read) enforces in strict order:
     1. Raw HTTP body byte cap (`<= 65_536` bytes) BEFORE `JSON.parse`.
     2. CSRF verification for cookie-authenticated callers (`Origin` / `Sec-Fetch-Site` + CSRF token
        verifier hook).
     3. Principal authentication (`authorize(req)` — fail-closed `401`/`403`; omitting `authorize`
        throws at startup unless `allowUnauthenticatedDevMode: true` is explicitly passed for local
        dev).
     4. Server-held grant lookup/verification proving `{ principalId, tenantId, sessionId }` owns
        the grant and grant is unexpired; `serverId` and `allowedTools` come **exclusively from the
        grant** (any mismatching caller field is rejected with `403`).
     5. Bounded pre-serialization `validateBridgePayload` + `_meta.ui.visibility` includes `'app'`
        (`403` for model-only tools).
     6. Per-user delegated `resolveClient(ctx)` used for **both** `resources/read` and `tools/call`;
        if `resolveClient` fails or returns null, **deny with `403` — NEVER fall back to a
        workspace-global shared `clients` pool!** Legacy `clients` pool is allowed only when
        `resolveClient` is unconfigured in explicit single-tenant/dev setups.
     7. OTel `mcp.tool.call` span with W3C `traceparent` propagation.
3. **`createA2uiActionHandler` (Surface Capability Ledger, atomic approvals & `functionCallId`):**
   - Route-agnostic `POST` handler accepting `RendererToAgentMessage` (`action`,
     `callAgentFunction`, `rendererFunctionResponse`, `error`).
   - Enforces in strict order:
     1. Raw HTTP body byte cap BEFORE `JSON.parse` + bounded `validateBridgePayload` + v1.0 schema.
     2. CSRF verification for cookie-authenticated requests + mandatory principal authentication.
     3. **Surface Capability Ledger verification:**
        - For `action` / `callAgentFunction` / `surfaceId`-scoped `error`: verifies `surfaceId`
          belongs to `{ principalId, tenantId, sessionId }` AND the action/function was actually
          offered on that surface (never trusting client-supplied `action.context.*` IDs as
          authorization!).
        - For `rendererFunctionResponse` / `functionCallId`-scoped `error` (which carry **no
          `surfaceId`**): correlates strictly against the server's `pendingFunctionCalls` ledger
          bound to `{ functionCallId, principalId, tenantId, sessionId, expiresAt }`, rejecting
          unknown, expired, or cross-principal calls.
     4. **Atomic Approval Intents (built-in helper for side-effecting actions):** binds
        `{ intentId, surfaceId, principalId, tenantId, operation, canonicalArgsHash, expiresAt, state: 'pending' }`
        and consumes `pending → consumed` atomically (compare-and-set / Deno KV atomic), ensuring
        wrong-resource, replay, concurrent duplicate, and expired attempts yield **zero unauthorized
        dispatches**.
     5. Executes through `RendererToAgentMessageProcessor` with `AbortSignal`, emits OTel
        `a2ui.action` / `a2ui.agent_function` spans, and returns `{ handled, replies }`.

---

### §8. CLI Scaffolding, Predecessor-Gated RFC 0010 Integration & Cross-Platform Readiness

1. **CLI Scaffolding & Codegen (`@netscript/cli`, Slice S7 `#2748`):**
   - `netscript ui:add a2ui` / `netscript ui:add mcp-apps`: installs copy-owned Preact surface
     bindings, Fresh-UI catalog map, `McpAppFrame`, `ToolApprovalCard`, `FlowDiagram`, and optional
     Fresh route templates (`/api/mcp-apps/call`, `/api/a2ui/action`, and two-origin sandbox proxy
     dev/prod configuration). Registry v2 items strictly follow no L2→L2 registry imports (`#2668`).
   - `netscript tokens build`: emits `guest-tokens.css` and 76-key `mcp-ui-styles.json` alongside
     existing `APP_TOKEN_FILES` (exposed via explicit `GUEST_TOKEN_FILES` / `TokenBuildOptions` or
     coordinated with `packages/fresh-ui/tests/tokens/output.test.ts` and `token-config.test.ts`;
     respects `#2737` `--api-only` / `--headless` omission once `#2737` lands).
   - `netscript ui:catalog`: reads `@netscript/fresh-ui/contracts` (`specId` / `tokenRoles`) +
     `fresh-ui.lock.json` + optional app component contracts and generates a deterministic A2UI v1.0
     `catalog.json` (`https://netscript.dev/a2ui/fresh-ui/v1.0/catalog.json`) plus typed TypeScript
     macro builder functions (ready for `#2568` Figma Code Connect enrichment when that ships).
2. **Predecessor-Gated RFC 0010 Integration (`@netscript/plugin-frontend-core`, Slice S9 `#2751`,
   blocked on `#928`, `#930`, `#937`):**
   - `packages/plugin-frontend-core/` does not exist on `main` yet; decoupling S9 keeps S1–S7
     completely unblocked while preserving the exact RFC 0010 contract:
   - Registers two additive kinds on RFC 0010's `app` family `FrontendKindRegistry` (AP-24, zero
     changes to `scaffold.plugin.json`'s single parse-only `"frontend"` pointer):
     - `kind: 'a2ui-catalog'`: declares a plugin's A2UI v1.0 catalog URI, framework-free catalog
       schema export, optional server-side macros export, and optional Fresh/Preact renderer export.
     - `kind: 'mcp-app-resource'`: declares a plugin's `ui://` MCP App resource URI, HTML asset
       export, resource-level `_meta.ui.csp` / `_meta.ui.permissions`, and optional procedure
       binding.
   - Flows through RFC 0010's transactional replace-set emitter (`.netscript/generated/app/`),
     bridges S1's structural secret guard to RFC 0010's presence-only `RedactedSecretHandle`, and
     adds 6-state doctor diagnostics.
3. **Multi-Platform Renderer Portability (`rfcs/0007` GPUIX, SwiftUI, Jetpack Compose, Flutter):**
   - Because `@netscript/ai/a2ui*` emits normative A2UI `"1.0"` JSON (`agent_to_renderer.json`) and
     supports `BasicCatalog` + custom catalogs, any NetScript backend automatically drives Fresh web
     apps, mobile clients (SwiftUI / Jetpack Compose / Flutter), and future GPUIX native desktop
     surfaces (`rfcs/0007`) from the exact same agent code and macros.

---

### §9. Security Threat Model & Fail-Closed Controls

| Threat                                                       | Vector                                                                                                        | Mandatory NetScript Control                                                                                                                                                                                                                                                                                                                                       |
| ------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Prompt-injected XSS / arbitrary UI execution                 | Model emits `<script>`, raw HTML, or forged `McpApp.htmlContent`                                              | Tier 1 A2UI is pure declarative data against a closed catalog; `McpApp.htmlContent` (`allowModelHtmlApps`) AND Tier 3 `<HtmlWidgetFrame>` (`allowUntrustedHtmlWidgets`) are **both disabled by default**; all declarative fields are requests intersected with host grants                                                                                        |
| Sensitive operational data leaking to LLM (Turn 1 & Turn 2+) | Agent displays logs/DB rows; `sendDataModel`, `action.context`, guest `data.paths`, errors, or Turn 2 history | Macro `ctx.setData` defaults to `'host-only'` (staged & rolled back on failure), locks `sendDataModel: false`, requires principal/tenant read authz, strips `'host-only'` paths in `projectHistoryForModel` / guest sync / error diagnostics; `visibility: ['app']` stripped at discovery & invocation                                                            |
| Forged / replayed / concurrent side-effect confirmation      | Prompt injection or forged POST replays or swaps `incidentId` on an approval action                           | `createA2uiActionHandler` enforces CSRF + authenticated principal + server-held Surface Capability Ledger + single-use expiring atomic **Approval Intents** bound to `{ principal, surface, operation, canonicalArgsHash }`; `functionCallId` correlated for responses without `surfaceId`                                                                        |
| Sandbox escape / session theft / direct-URL XSS in MCP Apps  | Malicious third-party `ui://` widget reads host cookies/DOM or user opens sandbox URL directly                | **Two-origin** double-iframe proxy (cookieless proxy origin distinct from host origin); HTTP `frame-ancestors <allowedHostOrigins>` (no `X-Frame-Options: SAMEORIGIN`); separate proxy CSP vs opaque-origin inner `srcdoc` (`sandbox="allow-scripts"`) guest CSP; hop-by-hop origin/source checks; direct-resource mode enforces HTTP `sandbox allow-scripts` CSP |
| 1-click hyperlink exfiltration & look-alike deep links       | Widget or model crafts `<a href>` / `javascript:` / `user:pass@` / forged privileged internal link            | Structural blocking via inner `sandbox="allow-scripts"` (no `allow-popups`/`allow-top-navigation*`) + `frame-src 'none'`; cooperative `ui/open-link` & A2UI `openUrl` require BOTH `OriginCheckedLinkPolicy` (rejecting non-`http(s):`, credentials-in-URL, and model/guest links to `privilegedOrigins`) AND transient user activation                           |
| Confused deputy / workspace-global MCP credentials           | Widget forges `?serverId=` or falls back to shared admin pool on delegated client failure                     | Server-held/signed **App Invocation Grants** supply authoritative `serverId` & `allowedTools`; CSRF + principal auth; BOTH `resources/read` and `tools/call` use per-user `resolveClient(ctx)` and fail closed (`401`/`403`) without shared-pool fallback                                                                                                         |
| Bridge DoS / prototype pollution / cyclic crash              | Untrusted widget sends cyclic object, `__proto__`, depth > 10, > 64 KiB body, request flood, or resize spam   | HTTP body byte cap before `JSON.parse`; pre-serialization cycle/depth/node/byte walk in `validateBridgePayload` rejecting `__proto__`/`constructor`/`prototype`; reserved `ui/notifications/sandbox-*` guard; `maxOutstandingRequests = 32`; `clampWidgetDimensions` + 100 ms throttle                                                                            |
| Silent truncated UI rendering                                | LLM output hits max tokens mid-`<a2ui>` block                                                                 | `openA2uiStream` emits explicit `isFinal: false` + `ParseError` and aborts macro expansion instead of rendering silently healed UI                                                                                                                                                                                                                                |
| Secret leakage into UI state                                 | Plugin or backend config puts credentials in `dataModel` / `toolInput`                                        | Zero-dep structural `assertNoUnredactedSecrets` in S1–S7; bridged to RFC 0010 `RedactedSecretHandle` in S9 (`#2751`)                                                                                                                                                                                                                                              |

---

### §10. Empirical Verification Summary (Scoped Observations, Deno `2.9.8`)

All five standalone probes in `.llm/runs/plan-rfc-a2ui-mcp-apps--rfc/probes/a2ui-mcp-apps-probes.ts`
pass (`deno test`, `deno check --unstable-kv`, `deno lint`). Each row reports **only what the probe
actually executed** and names the slice-level CI gate responsible for full production coverage:

| Probe  | Exact Scope Measured in Probe                                                                                                                                                                                                                                                                                                                                                                                                       | Observed Result                                                                                                                                                                                                                                                                                                                                                                                                  | Full Gate Owner                                                                 |
| ------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| **P1** | Expands `IncidentCard("inc-401")` against real Basic (`Text.variant: "body"`/`"caption"`) + compiled real `packages/fresh-ui/contracts.json` props (`Alert`, `CodeBlock.lang`, `StatsGrid`), validates expanded output against both catalogs, verifies JS string-length ratio on this single fixture, verifies transactional rollback on failure, and checks canary secret isolation across model output & `projectHistoryForModel` | **PASS** — expanded `createSurface` (`version: "1.0"`, single `catalogId`, `@catalogId` overrides, `sendDataModel: false`) validates cleanly against Basic + Fresh-UI contracts; canary absent from model text & Turn-2 history; staged writes discarded on error                                                                                                                                                | S1 (`#2742`), S2 (`#2743`), S6 (`#2747`)                                        |
| **P2** | Runs `deno info --json --no-config --no-lock` on `npm:@modelcontextprotocol/ext-apps@2.0.4/app-bridge` and `/server` in an isolated temp directory                                                                                                                                                                                                                                                                                  | **PASS** — resolves 15 npm packages strictly onto `zod@4.6.7`, `@standard-schema/spec@1.1.0`, and `@modelcontextprotocol/{client,core}@2.4.0` (0 Zod 3, 0 Lit, 0 React). _(Separate exploratory `deno info` against `@a2ui/{web_core@0.17.0,agent@0.3.0,catalog-mcp@0.2.0}` recorded in `research.md`; workspace `deno.lock` enforcement runs via `deno task deps:check:zod` when S5 updates root `deno.json`.)_ | S5 (`#2746`) `deps:check`                                                       |
| **P3** | Compiles real `packages/fresh-ui/contracts.json` (104 specs, 87 `shipped`) to UAX #31 schemas under `https://netscript.dev/a2ui/fresh-ui/v1.0/catalog.json` and runs real `buildTokens({ target: 'app', preset: 'studio-utility' })` to map all **76** `McpUiStyleVariableKey` variables (light & dark)                                                                                                                             | **PASS** — all 87 `shipped` contracts compile to valid UAX #31 names preserving `specId`/`tokenRoles`; all 76/76 `McpUiStyleVariableKey` keys resolve non-empty in both `light` and `dark` for `studio-utility`                                                                                                                                                                                                  | S4 (`#2745`) all presets + `tokens:check` / `figma:ci`                          |
| **P4** | Exercises pre-serialization bounded traversal (`validateBridgePayload` on cyclic object, `__proto__`, depth-12, 70 KiB), two-origin proxy vs guest CSP builders, hostile CSP origins, `OriginCheckedLinkPolicy` (including credentials-in-URL `user:pass@`, `javascript:`, model vs host-verified `privilegedOrigins`), and `visibility: ['app']` filtering                                                                         | **PASS** — every hostile input rejected fail-closed without throwing on cycles; host-verified privileged deep links permitted                                                                                                                                                                                                                                                                                    | S1 (`#2742`), S3 (`#2744`), S6 (`#2747`) two-origin browser test                |
| **P5** | Imports and runs **real** `createChatMessageReplay` (`packages/fresh/src/internal/chat-message-replay.ts`) and `projectChatSnapshot` (`packages/fresh/src/runtime/ai/project-chat-snapshot.ts`) across chunked live vs cold materialization + legacy session replay + `<a2ui>` mid-block truncation (`isFinal: false`)                                                                                                              | **PASS** — real `createChatMessageReplay` + `projectChatSnapshot` produce identical projected outputs across live & cold replay; legacy sessions remain intact; truncated `<a2ui>` flagged `isFinal: false`                                                                                                                                                                                                      | S2 (`#2743`) `response_streaming.yaml`, S6 (`#2747`) real durable stream parity |

---

### §11. Executable, File-Bounded Slice Plan & Archetype Gates (`0.0.11`)

Every implementation slice targets milestone **`0.0.11`** as a standalone leaf PR
(`Closes #<child>`, `Part of #2741`), bounded in file count and independently verifiable. Slices
`S1`–`S7` have zero unshipped external blockers; `S8` and `S9` explicitly declare their external
predecessors:

| Slice  | Issue   | Predecessors                                  | Title                                                                                                                                                                                                                              | Packages Touched                                                                       | Doctrine Archetype & Required Gates                                                                                                                                                                                                                                     |
| ------ | ------- | --------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **S1** | `#2742` | None                                          | `@netscript/ai/a2ui` protocol v1.0 core (`"1.0"`, `StandardSchemaV1`), `A2uiSurfaceStore`, 14 Basic functions, `OriginCheckedLinkPolicy`, structural secret guard                                                                  | `packages/ai`                                                                          | Archetype 1/2 — zero-dep import graph test, A2UI v1.0 schema conformance (delayed `root`, forward refs, `~0`/`~1`, nested templates, `null` delete), check/test/lint/fmt, `doc:lint`, `quality:gate`, `publish:dry-run`                                                 |
| **S2** | `#2743` | `#2742`                                       | `@netscript/ai/a2ui/express` (`Express.g4` streaming parser/compiler/decompiler, `isFinal`), design-system-agnostic `@netscript/ai/a2ui/macros`, canonical `AgentChunk`                                                            | `packages/ai`                                                                          | Archetype 4 — `Express.g4` conformance + upstream `response_streaming.yaml` fixtures, staged `ctx.setData` rollback + `host-only` canary isolation tests, check/test/lint/fmt, `doc:lint`, `quality:gate`, `publish:dry-run`                                            |
| **S3** | `#2744` | `#2742`                                       | `@netscript/ai/mcp-apps`, `@netscript/ai/a2ui/mcp` (MCP Catalog + JMESPath `transformData`), raw `@netscript/ai/mcp` metadata/visibility/`structuredContent`/pool `readResource`/per-call auth, `@netscript/plugin-ai-core` schema | `packages/ai`, `packages/plugin-ai-core`                                               | Archetype 1/2 — zero-dep import graph on `./mcp-apps` & `./a2ui/mcp`, JMESPath vectors, pre-serialization cycle/DoS tests, `2025-11-25` vs `2026-07-28` negotiation tests, drift guard, check/test/lint/fmt, `doc:lint`, `quality:gate`, `publish:dry-run`              |
| **S4** | `#2745` | `#2742`                                       | `@netscript/fresh-ui/tokens` (`guest-tokens.css` + all 76 `McpUiStyleVariableKey` vars) & `@netscript/fresh-ui/a2ui` `contracts.json` catalog compiler + Fresh-UI macro builders                                                   | `packages/fresh-ui`                                                                    | Archetype 2 — 76-key oracle across all shipped presets (light & dark), `tokens:check`, `tokens:validate`, `figma:ci`, `check:figma-names`, check/test/lint/fmt, `doc:lint`, `quality:gate`                                                                              |
| **S5** | `#2746` | `#2742`, `#2744`, `#2745`                     | `@netscript/fresh-ui/a2ui` Preact + `@preact/signals` `<A2uiSurface>` & `@netscript/fresh-ui/mcp-apps` (`<McpAppFrame>` on `ext-apps@2.0.4`, A2UI `McpApp`, opt-in `<HtmlWidgetFrame>`)                                            | `packages/fresh-ui`, root `deno.json` catalog (`@modelcontextprotocol/ext-apps@2.0.4`) | Archetype 2 — `deps:check` (`deps:check:zod` + npm catalog), `McpApp.htmlContent` denied-by-default & policy-intersection tests, SSR + DOM hydration, 8-block `render-ui` compat (incl. `section`), `doc:lint`, `quality:gate`                                          |
| **S6** | `#2747` | `#2743`, `#2744`, `#2746`                     | `@netscript/fresh/ai` One-Projection Law durable `CUSTOM` replay + `projectHistoryForModel` & `@netscript/fresh/ai/sandbox` two-origin double-iframe proxy + server-held grants/CSRF/atomic approvals/`functionCallId`             | `packages/fresh`                                                                       | Archetype 2/3 — `ai-browser-import_test.ts`, real append→live/cold replay + canary Turn-2 tests, **real two-origin browser test** + direct-URL isolation, zero-unauthorized-dispatch authz/CSRF/replay/concurrency tests, `doc:lint`, `quality:gate`, `publish:dry-run` |
| **S7** | `#2748` | `#2745`, `#2746`, `#2747` _(notes `#2737`)_   | `@netscript/cli` scaffolding (`ui:add a2ui\|mcp-apps`, `tokens build` guest outputs, `ui:catalog` codegen), Registry v2 items (no L2→L2 per `#2668`), `docs/`, and `scaffold.runtime` E2E                                          | `packages/cli`, `packages/fresh-ui` (registry), `docs/`                                | Archetype 6 — `check:assets-barrel`, `docs:links`, `quality:gate`, `e2e:cli run scaffold.runtime --cleanup --format pretty`                                                                                                                                             |
| **S8** | `#2750` | **PR `#2719` S1 impl** + `#2744`              | `@netscript/contracts/mcp` additive `defineMcpUiResource`, `defineA2uiResource`, `mcpMeta({ ui })` (`publish.include` verified)                                                                                                    | `packages/contracts`                                                                   | Archetype 1 — browser-safe check, `_meta.ui` lowering tests across standalone + `@orpc/mcp`, check/test/lint/fmt, `doc:lint`, `quality:gate`, `publish:dry-run`                                                                                                         |
| **S9** | `#2751` | **RFC 0010 `#928`, `#930`, `#937`** + `#2745` | `@netscript/plugin-frontend-core` additive `a2ui-catalog` & `mcp-app-resource` contribution kinds, emitter, `RedactedSecretHandle` bridge, 6-state doctor                                                                          | `packages/plugin-frontend-core`                                                        | Archetype 1 — zero Fresh/Preact/DOM/Deno check, transactional emitter, redaction & doctor tests, check/test/lint/fmt, `doc:lint`, `quality:gate`, `publish:dry-run`                                                                                                     |

---

## Drawbacks

1. **Maintaining a native TypeScript A2UI v1.0 core, Express parser, and JMESPath evaluator:**
   Implementing A2UI `"1.0"` wire validation, recursive-descent `Express.g4` parsing, the TS macro
   engine, and `transformData` JMESPath evaluation in `@netscript/ai` requires tracking upstream
   A2UI v1.x errata rather than taking an off-the-shelf npm dependency. Mitigated by pinning
   automated conformance fixtures derived directly from the official A2UI v1.0 JSON Schemas,
   `Express.g4`, `response_streaming.yaml`, and JMESPath compliance vectors, behind clean ports so
   upstream `@a2ui/agent` can optionally be bridged once it migrates off Zod 3 and Lit.
2. **Operational requirement of a second origin for MCP Apps:** MCP Apps `2026-01-26` requires the
   outer sandbox proxy to be served from a distinct, cookieless origin. That adds one extra dev
   port/route origin and one extra production subdomain (e.g., `sandbox.<app-domain>`). Mitigated by
   scaffolding the two-origin dev/prod wiring directly in `netscript ui:add mcp-apps` and keeping
   Tier 1 A2UI (zero iframes, single origin) as the default for 90%+ of agent UI.
3. **Surface breadth across packages & external predecessors:** Coordinating `@netscript/ai`,
   `@netscript/fresh-ui`, `@netscript/fresh`, `@netscript/cli`, plus predecessor-gated
   `@netscript/contracts` (`#2750`) and `@netscript/plugin-frontend-core` (`#2751`) requires
   disciplined slice ordering (`S1`→`S7`, with `S8`/`S9` cleanly decoupled).

---

## Rationale and alternatives

1. **Alternative A — Import `npm:@a2ui/agent`, `@a2ui/web_core`, and `@a2ui/catalog-mcp` directly:**
   _Rejected._ All three pull `zod@3.25.76` + `lit@3.3.3`, violating `deps:check:zod` and
   NetScript's Web-Platform + Preact architecture. `@a2ui/catalog-mcp` further pulls 106 packages
   including legacy `@modelcontextprotocol/sdk@1.32.2` and `ext-apps@1.7.5`, and `@a2ui/agent@0.3.0`
   lacks TypeScript Macros and drops `is_final`.
2. **Alternative B — Same-origin `/mcp-sandbox.html` proxy (following the A2UI guide's shortcut):**
   _Rejected._ Violates the normative MCP Apps `2026-01-26` web-host specification, which mandates
   different origins for host and outer proxy (`allow-scripts allow-same-origin` on a same-origin
   iframe collapses origin isolation against host cookies and DOM).
3. **Alternative C — Create a brand-new `@netscript/a2ui` JSR package:** _Rejected for `0.0.11`
   (Doctrine `R-PLUGIN-SEAM`)._ Existing `@netscript/ai` already owns zero-dependency AI contracts,
   tools, MCP, and `render_ui`; adding clean subpaths (`./a2ui*`, `./mcp-apps`) yields `+0` root
   export delta, zero JSR scope-provisioning friction, and keeps the core dependency-free. If non-AI
   consumers ever require a standalone A2UI package post-`0.1.0`, the pure modules under
   `packages/ai/src/a2ui/` can be re-homed without breaking subpath signatures.
4. **Alternative D — Standardize solely on MCP Apps iframes (`@mcp-ui/client`) without A2UI:**
   _Rejected._ Rendering everyday cards, tables, charts, and approval dialogs inside iframes causes
   visual fragmentation, scrollbars, layout lag, heavier multi-origin governance, and loses
   cross-platform native rendering (mobile/desktop) and zero-LLM `updateDataModel` reactivity.
5. **Alternative E — Standardize solely on A2UI without MCP Apps:** _Rejected._ Declarative
   component catalogs cannot express 60fps bespoke canvases (whiteboards, 3D editors, interactive
   diagram tools) or existing third-party MCP servers shipping `ui://` apps.

---

## Breaking changes and migration

- **Milestone `0.0.11`: Non-breaking for runtime consumers; minor compile-time note for exhaustive
  TypeScript switches.** Every new subpath, `AgentChunk` arm (`a2ui-message`, `a2ui-stream-status`,
  `mcp-app-resource`), `RenderPart` kind (`a2ui-surface`, `mcp-app`), durable `CUSTOM` event,
  `mcpMeta.ui` field, Style Dictionary output (`guest-tokens.css`, `mcp-ui-styles.json`), and RFC
  0010 contribution kind is strictly additive. TypeScript callers performing exhaustive `switch`
  checks over `AgentChunk['type']` or `RenderPart['kind']` without a fallback branch will see a
  compile-time exhaustiveness notice prompting them to handle or ignore the new variants.
- **Smooth deprecation & upgrade path:**
  1. `renderUiTool` (`@netscript/ai/tools`) and `renderUiPayload`
     (`@netscript/fresh-ui/ai/render-ui`) remain functional throughout `0.0.11`, marked
     `@deprecated` in favor of `@netscript/ai/a2ui` + `@netscript/fresh-ui/a2ui`, backed by a
     compatibility adapter preserving all **8** legacy block types (`stack`, `grid`, `section`,
     `chart`, `metric`, `table`, `list`, `card`), unknown-node fallback, and
     `RENDER_UI_MAX_DEPTH = 6`:
     - `stack` → Basic `Column` / `Row`
     - `grid` → Fresh-UI `StatsGrid` / Basic `Row` & `Column`
     - `section` → Basic `Card` / `Column` + `Divider` + heading `Text`
     - `chart` → Fresh-UI `ChartBlock`
     - `metric` → Fresh-UI `StatsGrid`
     - `table` → Fresh-UI `DataTable`
     - `list` → Basic `List`
     - `card` → Basic `Card` / Fresh-UI `Card`
  2. `createMcpSandboxHandler` retains backwards compatibility for callers passing `resolveResource`
     while replacing its invalid `'ui://...'` CSP with `buildDirectResourceCspHeader` (including
     HTTP `sandbox allow-scripts` for direct-URL isolation) and introducing two-origin
     `mode: 'proxy'` as the recommended MCP Apps default.
  3. `createMcpAppCallHandler` keeps `clients` working for explicit single-tenant/dev setups while
     requiring `authorize` (throwing at startup unless `allowUnauthenticatedDevMode: true` is
     explicitly passed — an intentional fail-closed security hardening requiring existing
     unauthenticated callers/tests such as `mcp-app-call-handler_test.ts` to supply `authorize` or
     opt into dev mode), server-held grants, CSRF, and per-user `resolveClient` (failing closed
     without shared-pool fallback) for production deployments.
  4. `McpUiWidget` registry item upgrades cleanly via `netscript ui:update mcp-ui-widget` to mount
     `<McpAppFrame>` while preserving `McpUiWidgetProps` compatibility for display-only callers.

---

## Prior art

- **Google A2UI v1.0 (`a2ui.org`, `a2ui-project/a2ui`):** Wire schemas (`agent_to_renderer.json`,
  `renderer_to_agent.json`, `common_types.json`), Basic Catalog v1.0 (18 components, 14 functions),
  official MCP Catalog v1.0 (`McpApp` + 5 functions), Express grammar (`Express.g4`), streaming
  conformance fixtures (`response_streaming.yaml`), and Python `MacroExpander`.
- **MCP Apps (`io.modelcontextprotocol/ui`, `modelcontextprotocol/ext-apps@2.0.4` & `mcpui.dev`):**
  Two-origin double-iframe sandbox proxy, `AppBridge` JSON-RPC 2.0 protocol (`2026-01-26`), 76
  `McpUiHostStyles` CSS variables, tool-level `_meta.ui.visibility`, and resource-level
  `_meta.ui.{csp,permissions}`.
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
  `contracts.json` (104 specs, 87 `shipped`), Style Dictionary v5 + DTCG 2025.10 resolver, and
  values-only Figma round-trip.

---

## Unresolved questions

Non-blocking items tracked explicitly for slice-level design or post-`0.0.11` follow-up:

1. **oRPC v2 runtime resource mounting in `@netscript/service/mcp` (`0.1.0`):** Exact registration
   wiring for `defineMcpUiResource` and `defineA2uiResource` onto `@orpc/mcp` /
   `@modelcontextprotocol/server` tracks PR `#2719`'s `0.1.0` runtime activation once
   `@orpc/*@2.0.0` GA and Prisma 8 (`#313`) land; `0.0.11` ships standalone registration helpers (S3
   `#2744`) and browser-safe contract descriptors (S8 `#2750`, after `#2719` S1).
2. **Figma `nodeId` / `componentKey` enrichment in generated catalogs (`#2568`):** `contracts.json`
   exposes `specId` and `tokenRoles` today; Figma `nodeId`/`componentKey` metadata will layer onto
   `netscript ui:catalog` once `#2568` (Figma Code Connect) ships.
3. **Optional upstream `@a2ui/agent` interop adapter:** Once upstream `@a2ui/web_core` migrates from
   Zod 3 to Zod 4 and drops its mandatory Lit dependency, NetScript can optionally publish a thin
   adapter behind `@netscript/ai/a2ui` without changing public signatures.
4. **Final RFC number:** Assigned **`0014`** at acceptance (`rfcs/0014-a2ui-and-mcp-apps.md`).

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
