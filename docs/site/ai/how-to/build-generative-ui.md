---
layout: layouts/base.vto
title: Build generative UI with A2UI and MCP Apps
description: Scaffold, theme, secure, and deploy progressive generative UI (Tier 0–3) with A2UI v1.0, TypeScript macros, DTCG guest tokens, two-origin MCP Apps, and atomic approval intents.
templateEngine: [vento, md]
order: 102
---

# Build generative UI with A2UI and MCP Apps

Agents compose structured UI in a Fresh app through A2UI v1.0, TypeScript macros, DTCG guest tokens
and two-origin MCP Apps. Closed catalogs, sandbox origins and server-held grants prevent untrusted
model output from executing arbitrary HTML or reading host cookies.

## Progressive rendering tiers (Tier 0–3)

Choose the lowest tier that satisfies the interaction:

| Tier                 | Mechanism                                                                                                | When to use                                                                              | Default security posture                                                                                                                                       |
| -------------------- | -------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Tier 0**           | Markdown + fenced code/citations                                                                         | Explanations, summaries, links, code snippets                                            | Sanitized streaming markdown (`markdown` registry item)                                                                                                        |
| **Tier 1 (Default)** | **A2UI v1.0** (`@netscript/ai/a2ui` + `@netscript/fresh-ui/a2ui`)                                        | Cards, forms, tables, charts, status grids, approval dialogs, dashboards                 | Pure declarative JSON against a closed component catalog; zero iframes, single origin, `@preact/signals` leaf updates                                          |
| **Tier 2**           | **MCP Apps** (`@netscript/ai/mcp-apps` + `@netscript/fresh-ui/mcp-apps` + `@netscript/fresh/ai/sandbox`) | Interactive canvases, third-party `ui://` apps, visualizations needing JS execution | Dedicated cookieless two-origin double-iframe proxy, opaque `'null'` guest origin, server-held App Invocation Grants, `McpApp.htmlContent` disabled by default |
| **Tier 3 (Opt-in)**  | `<HtmlWidgetFrame>` (`@netscript/fresh-ui/mcp-apps`)                                                     | Zero-network static HTML/SVG previews                                                    | Disabled by default (`allowUntrustedHtmlWidgets: false`); `sandbox="allow-scripts"`, `default-src 'none'`, 32 KiB cap                                          |

## Step 1: Scaffold islands, routes, and sandbox configuration

Install the copy-owned Fresh UI islands and optional Fresh route templates with the CLI:

```bash
# Tier 1: A2UI surface island, ToolApprovalCard, FlowDiagram, and /api/a2ui/action
netscript ui:add a2ui --routes

# Tier 2: McpAppFrameIsland, upgraded McpUiWidget, /api/mcp-apps/call,
#         /mcp-sandbox proxy route, and separate dev sandbox origin config
netscript ui:add mcp-apps --routes \
  --host-origin http://127.0.0.1:5173 \
  --sandbox-origin http://127.0.0.1:8788
```

You can also install both collections in one invocation (`netscript ui:add a2ui mcp-apps --routes`).
Every copied component lives in your app (`islands/ui/`, `components/ui/`, `routes/`) and is tracked
in `fresh-ui.lock.json` with zero cross-component L2 imports.

## Step 2: Generate the app A2UI catalog and typed macro builders

Compile your installed Fresh UI contracts (`specId`, `tokenRoles`, closed enum vocabularies) plus
any app-owned component contracts into a deterministic A2UI v1.0 `catalog.json` and typed TypeScript
macro builders:

```bash
netscript ui:catalog \
  --out ai/catalogs/app.a2ui-catalog.json \
  --builders ai/catalogs/builders.generated.ts
```

Pass `--app-contracts ai/app-contracts.json` to merge app-owned components (for example custom
domain timelines or approval cards), `--all` to compile all 87 shipped Fresh UI contracts even when
`fresh-ui.lock.json` is present, and `--check` in CI to fail on catalog drift.

## Step 3: Emit DTCG guest tokens and 76-key MCP Apps styles

Run `netscript tokens build` after editing `tokens/semantic.tokens.json` or applying a Figma preset
with `netscript ui:apply --preset <url>`:

```bash
netscript tokens build --preset studio-utility
```

Alongside the five core `assets/` files (`tokens.css`, `theme-bridge.css`, `tokens.json`,
`fonts.json`, `theme-preset.json`), the CLI additively emits:

- **`assets/guest-tokens.css`**: standalone `--ns-*` light and dark semantic variables for
  sandboxed iframes and Tier 3 `<HtmlWidgetFrame>` widgets.
- **`assets/mcp-ui-styles.json`**: deterministic light and dark mappings for all **76** standard
  `McpUiStyleVariableKey` CSS variables pushed via `ui/notifications/host-context-changed` into
  `<McpAppFrame>`.

For API-only or headless workspaces with no Fresh frontend, pass `--api-only` or `--headless` (or
configure `"netscript": { "apiOnly": true }` in `deno.json`) so `netscript tokens build` omits UI
token files cleanly.

## Step 4: Author A2UI Express streams and TypeScript macros with host-only isolation

Use `@netscript/ai/a2ui/express` (`openA2uiStream`) to stream compact Express syntax (`Express.g4`)
into validated A2UI v1.0 messages, and use `@netscript/ai/a2ui/macros` (`defineA2uiMacro`,
`createA2uiMacroExpander`) for server-hydrated domain cards:

```ts
import { openA2uiStream } from '@netscript/ai/a2ui/express';
import {
  basicComponents,
  createA2uiMacroExpander,
  dataPath,
  defineA2uiMacro,
  macroParamsObject,
} from '@netscript/ai/a2ui/macros';
import { freshUiComponents } from '@netscript/fresh-ui/a2ui';
import { projectHistoryForModel } from '@netscript/fresh/ai';

const serviceStatusMacro = defineA2uiMacro({
  name: 'ServiceStatusCard',
  params: macroParamsObject({
    incidentId: {
      '~standard': {
        version: 1,
        vendor: 'acme',
        validate: (value) =>
          typeof value === 'string' ? { value } : { issues: [{ message: 'Expected string' }] },
      },
    },
  }),
  authorize: (_args, ctx) => ctx.principal.roles?.includes('operator') ?? false,
  expand: ({ incidentId }, ctx) => {
    // ctx.setData defaults to visibility: 'host-only' and rolls back on failure.
    ctx.setData('/incident/summary', 'Elevated p99 latency on checkout-api');
    ctx.setData('/incident/internalTraceToken', 'sensitive-host-only-value');
    return freshUiComponents.card({
      children: [
        freshUiComponents.alert({
          variant: 'important',
          title: basicComponents.text({ text: `Incident ${incidentId}` }),
          description: basicComponents.text({ text: dataPath('/incident/summary') }),
        }),
      ],
    });
  },
});

const expander = createA2uiMacroExpander({ macros: [serviceStatusMacro] });
const stream = openA2uiStream();
void expander;
void stream;
void projectHistoryForModel;
```

Three invariants protect sensitive operational data across every turn:

1. **`ctx.setData` defaults to `'host-only'`** and stages writes transactionally, rolling back if
   macro expansion throws.
2. **Truncated streams fail visibly:** if the model hits `maxTokens` inside an `<a2ui>` block,
   `openA2uiStream` throws a `ParseError` with `truncated: true`. It never repairs broken markup
   without an error.
3. **Turn 2+ history projection:** pass `snapshot.nativeMessages` through
   `projectHistoryForModel(messages)` before `convertMessagesToModelMessages`. By default all
   `dataModel` paths are treated as `'host-only'`, `sendDataModel` is forced to `false`, and raw
   error messages and private data values are stripped before history reaches any LLM provider.

Express is one of several formats.
[Inference formats](/ai/a2ui/#inference-formats-netscriptaia2uiinference) shows how to choose one,
such as Direct JSON or a format of your own. When your app already has the screens, a model can
[pick one and fill its slots](/ai/a2ui/#known-screens-and-decision-models-netscriptaia2uidecision).

To let an agent loop write these blocks, wrap it with `withA2uiOutput` from
`@netscript/ai/a2ui/agent`. It adds the format's prompt, reads the blocks and expands the macros.
[A2UI from an agent](/ai/a2ui/#a2ui-from-an-agent-netscriptaia2uiagent) has the example.

## Step 5: Deploy the two-origin MCP Apps sandbox proxy

MCP Apps requires the outer sandbox proxy to run on a **dedicated, cookieless origin strictly
distinct from your host app origin** (for example `https://sandbox.acme.example` in production, or
`http://127.0.0.1:8788` in local dev while the Fresh app runs on `http://127.0.0.1:5173`):

```bash
# Terminal 1: Fresh host app (http://127.0.0.1:5173)
deno task --cwd apps/my-app-web dev

# Terminal 2: Dedicated cookieless sandbox proxy (http://127.0.0.1:8788/mcp-sandbox)
deno run --allow-net --allow-env apps/my-app-web/mcp-sandbox.server.ts
```

Both sides enforce fail-closed isolation:

- **`createMcpSandboxHandler({ mode: 'proxy', allowedHostOrigins })`** serves a nonce-gated HTTP
  `Content-Security-Policy` with explicit `frame-ancestors` (no `X-Frame-Options: SAMEORIGIN`, no
  cookies, `Cache-Control: no-store`), authenticates single-use mount handshakes and hop-by-hop
  `event.origin`/`event.source`, and isolates the guest document in an opaque `'null'` origin with
  `sandbox="allow-scripts"` (no `allow-same-origin`, no `allow-popups`, no `allow-top-navigation`).
- **`<McpAppFrame>`** refuses to mount if `sandboxProxyUrl` shares `window.location.origin`,
  intersects declarative `McpApp` requests against host policy via `createMcpAppComponent`, keeps
  inline model-authored `McpApp.htmlContent` disabled by default (`allowModelHtmlApps: false`), and
  guards `ui/open-link` with `OriginCheckedLinkPolicy` plus transient user activation.

## Step 6: Enforce server-held grants, capability ledgers, and atomic approval intents

Never trust client-supplied `serverId`, tool lists, or resource IDs in `POST` bodies:

- **MCP Apps calls (`createMcpAppCallHandler` in `routes/api/mcp-apps/call.ts`):**
  - Throws at startup unless `authorize` is configured (or `allowUnauthenticatedDevMode: true` is
    passed explicitly in local dev).
  - Enforces a 64 KiB raw body cap before `JSON.parse`, CSRF checks, server-held or HMAC-signed App
    Invocation Grants (`mintMcpAppInvocationGrant`) as the sole source of `serverId` and
    `allowedTools`, `_meta.ui.visibility` (`'app'`), and per-user delegated `resolveClient(ctx)` for
    both `tools/call` and `resources/read` (failing closed with `403` without falling back to a
    shared pool).
- **A2UI actions and side-effect approvals (`createA2uiActionHandler` in
  `routes/api/a2ui/action.ts`):**
  - Verifies principal identity, CSRF, the server-held **Surface Capability Ledger**
    (`offeredActions` / `offeredAgentFunctions` bound to `{ principalId, tenantId, sessionId }`),
    and `pendingFunctionCalls` correlation for `functionCallId`-only messages.
  - Binds destructive or side-effecting confirmations to single-use, expiring, atomically-consumed
    **Approval Intents** (`mintA2uiApprovalIntent` + `createInMemoryApprovalIntentStore`, rendered
    with copy-owned `<ToolApprovalCard>`), preventing replay, swapped arguments, or concurrent
    double execution.

## Migrating from deprecated `render_ui`

`renderUiTool` (`@netscript/ai/tools`) and `renderUiPayload` / `RenderUiSurface`
(`@netscript/fresh-ui/ai/render-ui`) remain functional as `@deprecated` compatibility adapters. Use
`adaptRenderUiPayloadToA2ui` to convert legacy payloads into A2UI v1.0 messages, or migrate each
block directly:

| Legacy `render_ui` block | A2UI v1.0 replacement                               | Target catalog           | Notes                                                                           |
| ------------------------ | --------------------------------------------------- | ------------------------ | ------------------------------------------------------------------------------- |
| `stack`                  | `Column` / `Row`                                    | Basic Catalog v1.0       | Map vertical stacks to `Column` and horizontal stacks to `Row`                  |
| `grid`                   | `StatsGrid` or `Row` / `Column`                     | Fresh UI / Basic Catalog | Preserves responsive `columns` layout                                           |
| `section`                | `Panel` (Fresh UI) or `Card` / `Column` + `Divider` | Fresh UI / Basic Catalog | `adaptRenderUiPayloadToA2ui` emits Fresh UI `Panel` for titled section grouping |
| `chart` | `Ranking` or `List` | Charts or Basic Catalog | Pass `chartCatalogId` for bars. The default list shows the title and each value. |
| `metric`                 | `StatsGrid`                                         | Fresh UI Catalog         | Maps KPI label, value, delta, and tone into `StatsGrid` items                   |
| `table`                  | `DataTable`                                         | Fresh UI Catalog         | Preserves columns, rows, and formatting without custom table renderers          |
| `list`                   | `List`                                              | Basic Catalog v1.0       | Supports static IDs and data-driven template child lists                        |
| `card`                   | `Card`                                              | Fresh UI / Basic Catalog | Maps title, subtitle, body, and actions cleanly                                 |

To show bars, add the chart catalog and its renderers to the surface. Pass the catalog ID
when you adapt the payload. A chart with no rows receives an empty array.

```ts
import { adaptRenderUiPayloadToA2ui } from '@netscript/fresh-ui/ai/render-ui';
import { CHARTS_CATALOG_ID } from '@netscript/charts/a2ui';

const message = adaptRenderUiPayloadToA2ui({
  component: 'chart',
  title: 'Orders',
  props: { data: [{ label: 'Basel', value: 42 }] },
}, { chartCatalogId: CHARTS_CATALOG_ID });
```

## Next steps

- Read [A2UI declarative UI](/ai/a2ui/) for wire contracts, Basic Catalog functions, and store
  semantics.
- Read [Durable chat](/ai/durable-chat/) for One-Projection Law replay (`netscript.chat.a2ui` and
  `netscript.chat.mcp_app` chunks) and `@netscript/fresh/ai/sandbox`.
- Read [Chat UI](/ai/chat-ui/) for the `ai`, `a2ui`, and `mcp-apps` copy-registry collections.
- Check the [CLI reference](/cli-reference/) for `ui:add`, `ui:catalog`, and `tokens build` flags.
