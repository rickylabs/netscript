---
layout: layouts/base.vto
title: A2UI declarative UI
description: Declarative A2UI v1.0 surfaces, atomic surface state, Basic Catalog functions, and fail-closed link and secret controls in @netscript/ai/a2ui.
templateEngine: [vento, md]
order: 2
---

# A2UI declarative UI

`@netscript/ai/a2ui` brings the **A2UI v1.0** declarative UI protocol to NetScript with zero
runtime dependencies and full browser safety. Instead of letting a model emit raw executable code,
an agent emits structured JSON surface messages (`version: "1.0"`) over a closed catalog of
components and functions, while your application validates, stores, and renders them natively.
{{ comp.badge({ status: "alpha" }) }}

Install it with the AI engine: `deno add jsr:@netscript/ai{{ releaseSpecifier }}`.

## Wire model and atomic surface store

A2UI separates UI structure (`components`), reactive state (`dataModel`), and updates
(`updateComponents`, `updateDataModel`, `deleteSurface`) into an explicit message stream.
`createA2uiSurfaceStore()` validates every incoming message against the A2UI `"1.0"` envelope and
active catalog schemas before committing state:

- **Atomic per message:** If any component, prop enum, topology edge, or secret check fails, zero
  partial state is committed and the previous surface snapshot stays intact.
- **Streaming-ready graph:** Supports delayed `root` arrival and forward child ID references across
  multiple `updateComponents` frames.
- **RFC 6901 JSON Pointers & explicit `null` deletion:** Resolves escaped segments (`~0` for `~`,
  `~1` for `/`), relative template scopes (`@index`), leaf array appends (`-` or `idx === length`),
  and deletes keys when `updateDataModel.value` is explicitly `null`.

```ts
import { A2UI_BASIC_CATALOG_ID, createA2uiSurfaceStore } from "@netscript/ai/a2ui";

const store = createA2uiSurfaceStore();

const created = store.processMessage({
  version: "1.0",
  createSurface: {
    surfaceId: "status-card",
    catalogId: A2UI_BASIC_CATALOG_ID,
    components: [
      { id: "root", component: "Column", children: ["heading", "summary"] },
      { id: "heading", component: "Text", text: { "@path": "/title" }, variant: "body" },
      {
        id: "summary",
        component: "Text",
        text: { "@call": "formatCurrency", args: { value: { "@path": "/amount" }, currency: "USD" } },
        variant: "caption",
      },
    ],
    dataModel: { title: "Invoice total", amount: 42.5, draftNote: "temporary" },
  },
});

if (created.ok) {
  // Explicit null deletes only `/draftNote` without rebuilding the component tree.
  store.processMessage({
    version: "1.0",
    updateDataModel: { surfaceId: "status-card", path: "/draftNote", value: null },
  });

  const label = store.evaluateDynamicValue("status-card", {
    "@call": "formatCurrency",
    args: { value: { "@path": "/amount" }, currency: "USD" },
  });
  console.log(label); // "$42.50"
}
```

## Closed Basic Catalog and standard functions

`@netscript/ai/a2ui` ships the official **Basic Catalog v1.0**
(`https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json`):

{{ comp.apiTable({
  caption: "Basic Catalog v1.0 — @netscript/ai/a2ui",
  columns: ["Surface", "Exports", "Behavior"],
  rows: [
    ["Components (18)", "<code>BASIC_CATALOG_COMPONENTS</code>, <code>BASIC_CATALOG_DEFINITION</code>", "Closed schema set for layout, typography (<code>Text.variant</code>: <code>caption</code> | <code>body</code>), inputs, and media. Unknown components and prototype property names are rejected."],
    ["Standard functions (14)", "<code>BASIC_CATALOG_FUNCTIONS</code>, <code>createBasicCatalogFunctionRuntime</code>", "<code>required</code>, ReDoS-safe <code>regex</code>, <code>length</code>, <code>numeric</code>, <code>email</code>, <code>formatString</code>, <code>formatNumber</code>, <code>formatCurrency</code>, <code>formatDate</code>, <code>pluralize</code>, <code>openUrl</code>, <code>and</code>, <code>or</code>, <code>not</code>, plus system <code>@index</code>."],
    ["Capability negotiation", "<code>agentCapabilitiesSchema</code>, <code>rendererCapabilitiesSchema</code>, <code>readRendererCapabilities</code>", "Negotiate supported catalog IDs before emitting A2UI surfaces so unsupported clients degrade cleanly to plain text."]
  ]
}) }}

Every catalog lookup uses `Object.hasOwn` so inherited `Object.prototype` keys (`constructor`,
`toString`, `valueOf`) can never bypass closed-catalog validation. The `regex` function compiles
patterns into a linear-time Thompson NFA matcher with zero backtracking, rejecting backreferences,
lookarounds, and excessive pattern, state, or input bounds so neither exponential nor polynomial
ReDoS can stall evaluation.

## Bidirectional actions and function calls

Renderer-to-agent traffic (`action`, `callAgentFunction`, `rendererFunctionResponse`, `error`) runs
through `createRendererToAgentProcessor()` and `createRendererFunctionCalls()`:

- **`allowedCallers` & `requiresUserActivation`:** Functions declare whether the agent, the
  renderer, or both may invoke them, and whether transient user activation is required (such as
  `openUrl`).
- **`functionCallId` correlation without `surfaceId`:** `rendererFunctionResponse` and
  `functionCallId`-scoped `error` messages correlate safely against principal-bound pending calls
  with clamped timeouts, `maxPending` caps, and `dispose()` cancellation.
- **Strict wire parsing:** `parseAgentToRendererMessage` and `parseRendererToAgentMessage` validate
  UAX #31 identifiers, reject the reserved `a2ui_*` extension prefix, verify calendar-valid ISO 8601
  timestamps, and block prototype-pollution keys across nested arguments.

```ts
import {
  A2UI_BASIC_CATALOG_ID,
  createRendererFunctionCalls,
  createRendererToAgentProcessor,
} from "@netscript/ai/a2ui";

const pendingCalls = createRendererFunctionCalls({ defaultTimeoutMs: 5_000, maxPending: 32 });

const processor = createRendererToAgentProcessor({
  rendererFunctionCalls: pendingCalls,
  agentFunctions: {
    [`${A2UI_BASIC_CATALOG_ID}#add`]: {
      allowedCallers: "both",
      execute: (args) => Number(args.a) + Number(args.b),
    },
  },
  onAction: (action) => ({
    handled: action.name === "invoice.approve",
    replies: [],
  }),
});

const result = await processor.process({
  version: "1.0",
  callAgentFunction: {
    surfaceId: "status-card",
    functionCallId: "fc-1",
    callFunction: { "@call": "add", catalogId: A2UI_BASIC_CATALOG_ID, args: { a: 2, b: 3 } },
  },
});
console.log(result.replies[0]);
```

## Fail-closed security controls

Two shared security primitives guard every surface boundary by default:

### Origin-checked link policy (`createOriginCheckedLinkPolicy`)

`OriginCheckedLinkPolicy` governs `openUrl` and navigation links:

- Rejects non-`http:` / `https:` schemes (`javascript:`, `data:`, `blob:`, `file:`) and credentials
  embedded in URLs (`user:pass@`).
- Distinguishes `source: "model"` from `source: "host-verified"`: URLs targeting configured
  `privilegedOrigins` (including `http://` downgrades and trailing-dot FQDNs) are rejected whenever
  authored by a model.
- Independently enforces transient user activation when `requireUserActivation: true`.

```ts
import { createOriginCheckedLinkPolicy } from "@netscript/ai/a2ui";

const linkPolicy = createOriginCheckedLinkPolicy({
  privilegedOrigins: ["https://workflows.acme.example"],
});

linkPolicy.evaluate({ url: "https://workflows.acme.example/admin", source: "model" });
// -> { allowed: false, reason: "privileged-origin-from-untrusted-source" }

linkPolicy.evaluate({
  url: "https://workflows.acme.example/admin",
  source: "host-verified",
  requireUserActivation: true,
  userActivated: true,
});
// -> { allowed: true, url: "https://workflows.acme.example/admin", origin: "https://workflows.acme.example" }
```

### Structural secret guard (`assertNoUnredactedSecrets`)

`assertNoUnredactedSecrets(value)` recursively inspects surface `dataModel` updates and component
props before committing state. It rejects sensitive property names (`apiKey`, `secret`, `password`,
`accessToken`, `authorization`, etc.) carrying non-empty values, secret-shaped credential strings
(`sk-…`, `ghp_…`, `github_pat_…`, `AKIA…`, `Bearer …`, JWTs, PEM keys), and malformed handle
objects — while allowing strict presence-only redacted handles verified by `isRedactedSecretHandle`
(`{ kind: "redacted-secret", present: boolean }`).

> [!CAUTION]
> Never serialize raw secrets into A2UI `dataModel` or component props. Pass only a strict
> `{ kind: "redacted-secret", present: true | false }` handle when a UI needs to indicate whether a
> credential is configured.

## Next steps

- Read the [`@netscript/ai` API reference](/reference/ai/#a2ui-v10-protocol-core-netscriptaia2ui) for
  exported symbols.
- Combine A2UI with [MCP client](/ai/mcp/) and [Durable chat](/ai/durable-chat/) in the AI stack.
