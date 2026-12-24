---
layout: layouts/base.vto
title: A2UI declarative UI
description: Declarative A2UI v1.0 surfaces, inference formats, decision models, agents with A2UI output, server-side TypeScript macros, and security controls in @netscript/ai/a2ui.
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
- **Batches:** `processBatch(messages)` applies several messages as one unit. When one of them is
  invalid, none of them takes effect. All surfaces change before the first listener runs, and a
  listener hears about each of them once. When a listener changes a surface that is still to be
  announced, only the later change is announced. `onCallRendererFunction` and
  `onAgentFunctionResponse` see the surfaces as they are at their place, so a later change in the
  same batch is announced again.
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
(`{ kind: "redacted-secret", present: boolean }`). The surface store runs the same check on surface
metadata, on renderer calls, and on the IDs of surfaces and calls.

> [!CAUTION]
> Never serialize raw secrets into A2UI `dataModel` or component props. Pass only a strict
> `{ kind: "redacted-secret", present: true | false }` handle when a UI needs to indicate whether a
> credential is configured.

## Inference formats (`@netscript/ai/a2ui/inference`)

An inference format is the notation in which a model writes a surface. Every format compiles to the
same A2UI `"1.0"` messages, and every block passes the same checks for catalogs, secrets and
prototype keys. An application can use a different format for each screen or route.

| Format         | Factory and entry                                                       | The model writes                                    |
| -------------- | ----------------------------------------------------------------------- | --------------------------------------------------- |
| Express        | `createExpressInferenceFormat` in `@netscript/ai/a2ui/express`          | Nested component calls. The default                 |
| Direct JSON    | `createDirectJsonInferenceFormat` in `@netscript/ai/a2ui/express`       | A2UI messages as JSON                               |
| Decision model | `createDecisionInferenceFormat` in `@netscript/ai/a2ui/decision`        | The name of a screen that you have built, and values |
| Elemental      | `createElementalInferenceFormat` in `@netscript/ai/a2ui/elemental`      | Elements in the style of HTML. Experimental         |
| Your own       | `defineA2uiInferenceFormat` in `@netscript/ai/a2ui/inference`           | Whatever your `compile` function reads              |

The table below has the length of the answer for three screens of the Basic Catalog, in characters.
Each format writes the same surface. The test
[`a2ui_format_comparison_test.ts`](https://github.com/rickylabs/netscript/blob/main/packages/ai/tests/a2ui_format_comparison_test.ts)
holds the screens and the numbers.

| Screen       | Direct JSON | Elemental | Express | Decision model |
| ------------ | ----------- | --------- | ------- | -------------- |
| Order status | 1,044       | 787       | 467     | 168            |
| Address form | 1,072       | 652       | 393     | 68             |
| Confirmation | 746         | 512       | 300     | 79             |

- **Blocks:** A model writes a block between `<a2ui>` and `</a2ui>`. `openA2uiInferenceStream` reads
  a response in any format, in chunks of any size. It compiles a block when the closing tag arrives,
  checks it, and then applies all of it or nothing.
- **Limits:** A block has at most 262,144 characters. A longer one is rejected with
  `A2UI_BLOCK_TOO_LONG`, and the stream ignores the rest of the response. A message and a data model
  nest at most 100 levels (`A2UI_TOO_DEEP`). An Express block may repeat ten times its length through
  variables, IDs and checks, and its messages may be 100 times as long as the block, each with
  10,000 characters more (`A2UI_EXPRESS_EXPANSION_EXCEEDED`). Its variables may build on each other
  up to 256 levels deep (`A2UI_EXPRESS_DEPTH_EXCEEDED`). A decompiler throws for messages that no
  source within these limits can give back.
- **Errors:** A rejected block raises an `A2uiInferenceError` with a `code`, a `category` and, where
  the format has them, a line and a column. The message names the component and the rule. It never
  repeats a value, and it leaves out a name that reads like a text or a secret. With
  `afterRejectedBlock: "continue"`, the error is a part of the stream.

`defineA2uiInferenceFormat` adds a format of your own. Its name must not be one of the four built-in
names. The checks run on what `compile` returns, so a format cannot reach a component or function
that the catalogs do not declare:

```ts
import { A2UI_BASIC_CATALOG_ID, BASIC_CATALOG_DEFINITION } from "@netscript/ai/a2ui";
import {
  type A2uiInferenceFormatFactory,
  defineA2uiInferenceFormat,
  openA2uiInferenceStream,
} from "@netscript/ai/a2ui/inference";

const createNoticeFormat: A2uiInferenceFormatFactory = (catalogs) =>
  defineA2uiInferenceFormat({
    name: "acme-notice",
    catalogs,
    promptSnippet: () => "Write one line of text between <a2ui> and </a2ui>.",
    compile: (source) => [{
      version: "1.0",
      createSurface: {
        surfaceId: "notice",
        catalogId: A2UI_BASIC_CATALOG_ID,
        components: [{ id: "root", component: "Text", text: source.trim() }],
      },
    }],
  });

const stream = openA2uiInferenceStream({
  format: createNoticeFormat([BASIC_CATALOG_DEFINITION]),
});
stream.feed("One moment. <a2ui>The invitation is sent.</a2ui>");
stream.close();
console.log(stream.store.getSurface("notice")?.isRootReady); // true
```

## Streaming A2UI Express (`@netscript/ai/a2ui/express`)

Models emit dramatically fewer tokens in **A2UI Express** than in raw JSON while compiling to the
exact same validated A2UI `"1.0"` messages. `@netscript/ai/a2ui/express` ships a zero-dependency
recursive-descent parser conforming strictly to `Express.g4`:

- **Double-quoted strings only:** `"..."`, `"""..."""`, `r"..."`, and `r"""..."""`. Single-quoted
  strings throw `ParseError`.
- **Bindings, checks, and system calls:** `$` paths (`$/form/email`), `?check` validation rules on
  checkable components (`?required`, `?length(min=3)`), ordinary named calls (`Card(...)`,
  `IncidentCard(...)`), `@index()` inside `Template(...)`, `Event("name", { ... })`, `_` skipped
  positional arguments, and `#` / `//` / `/* ... */` comments.
- **Prompt:** `generateA2uiPromptSnippet(catalogs, { format, examples })` writes the instructions
  for Express or Direct JSON from the catalogs.
- **Explicit truncation safety (`openA2uiStream`):** Streams prose and `<a2ui>...</a2ui>` blocks
  incrementally across arbitrary chunk boundaries (stripping stray markdown fences around tags),
  materializes validated messages into an `A2uiSurfaceStore`, and signals mid-block truncation
  explicitly with `isFinal: false` and a typed `ParseError` (`truncated: true`) instead of silently
  rendering partial output.

```ts
import { compileExpress, decompileToExpress, openA2uiStream } from "@netscript/ai/a2ui/express";

const compiled = compileExpress(`
  surface("summary")
  root = Column([
    Text($/heading, variant="body"),
    Button(Text("Approve"), Event("invoice.approve", { id: $/invoiceId }), variant="primary"),
  ])
  $/heading = "Invoice ready for review"
  $/invoiceId = "inv-1024"
`);

const roundTripped = decompileToExpress(compiled);
console.log(roundTripped);

const stream = openA2uiStream({ afterRejectedBlock: "continue" });
const parts = [
  ...stream.feed("Here is your summary:\n<a2ui>\n"),
  ...stream.feed('surface("live")\nroot = Text("Nominal", variant="body")\n</a2ui>'),
  ...stream.close(),
];
console.log(parts.length, stream.store.getSurface("live")?.components.size);
```

## Known screens and decision models (`@netscript/ai/a2ui/decision`)

`defineA2uiScreen` declares a screen with typed slots. The layout is part of your code, so a model
can only choose a screen and its values. A slot has the type `text`, `number`, `boolean`, `choice`
or `list`. The function throws when the layout reads a value that no slot provides.

There are two ways to use the screens:

- **`createDecisionInferenceFormat({ screens })`** is an inference format. A language model writes a
  block such as `{"screen":"invitation-status","slots":{"email":"ada@example.com"}}`. A value that
  does not fit its slot rejects the block. A block may also be a list of up to 100 such entries.
- **`createA2uiDecisionRouter({ screens, model })`** asks a decision model at most two times and
  needs no language model. The first call chooses the screen. The second one picks each value from
  the `facts` that you pass, or answers a yes-or-no question or a choice. The model names a value and
  never writes one, so it cannot invent a number or a name.

```ts
import {
  type A2uiDecisionModel,
  createA2uiDecisionRouter,
  defineA2uiScreen,
} from "@netscript/ai/a2ui/decision";

const invitationStatus = defineA2uiScreen({
  id: "invitation-status",
  description: "The state of one invitation: address and state.",
  slots: {
    email: { type: "text", description: "Address of the guest", required: true, from: "/invitation/email" },
    state: { type: "choice", options: ["pending", "accepted", "expired"], required: true, from: "/invitation/state" },
  },
  components: [
    { id: "root", component: "Column", children: ["email", "state"] },
    { id: "email", component: "Text", text: { "@path": "/email" } },
    { id: "state", component: "Text", text: { "@path": "/state" }, variant: "caption" },
  ],
});

// Connect your model here. This one always takes the first option.
const model: A2uiDecisionModel = {
  decide: ({ questions }) =>
    Promise.resolve(questions.map((question) => ({
      id: question.id,
      value: question.kind === "yes-no" ? true : question.options[0]!.id,
      confidence: 0.9,
    }))),
};

const router = createA2uiDecisionRouter({ screens: [invitationStatus], model });
const outcome = await router.route({
  state: "Did Ada accept?",
  facts: { invitation: { email: "ada@example.com", state: "accepted" } },
});
if (outcome.kind === "surface") console.log(outcome.screen, outcome.messages.length);
```

`route` returns one of three outcomes:

| Outcome    | Meaning                                | What you do                                       |
| ---------- | -------------------------------------- | ------------------------------------------------- |
| `surface`  | A screen answers the request           | Send `messages` to the renderer                   |
| `text`     | The request needs no screen            | Let a language model answer in text               |
| `fallback` | The router cannot decide. See `reason` | Let a language model answer in a format of A2UI   |

- An answer counts from a confidence of 0.7. Set `minConfidence` to change this.
- One model call may take 5 seconds. Set `timeoutMs` to change this. A call that fails or takes
  longer gives a `fallback` with the reason `model-error`.
- The model reads `state` and up to 80 characters of each fact that fits a slot. A secret in `state`
  or `facts` throws before the model is called.
- `from` binds a slot to one place in the facts, and then no question is asked for it.

## Elemental, experimental (`@netscript/ai/a2ui/elemental`)

Elemental writes a surface as elements in the style of HTML. It follows a proposal of the A2UI
project that is not part of A2UI v1.0, so a release of NetScript may change or remove this entry. No
other entry of `@netscript/ai` depends on it.

```ts
import { compileElemental, decompileToElemental } from "@netscript/ai/a2ui/elemental";

const messages = compileElemental(`
<body id="invitation">
  <ui-column id="root">
    <ui-text text="{$/email}"></ui-text>
    <ui-button onclick="{Event('invitation.resend', {email: $/email})}">
      <ui-text text="Send again"></ui-text>
    </ui-button>
  </ui-column>
  <script type="application/json">{"email": "ada@example.com"}</script>
</body>`);
console.log(messages.length, decompileToElemental(messages).startsWith("<body"));
```

The parser is strict, because its input is model output. It throws an `A2uiElementalError` for an
HTML element such as `<div>`, a `<script>` that is not `application/json` or has a `src`, an unknown
attribute, and an element that is not closed. It executes nothing. A block has at most 2,000
elements and 64 levels, and its messages have the same limits for their size as those of Express
(`A2UI_ELEMENTAL_EXPANSION_EXCEEDED`).

## Server-side TypeScript macros (`@netscript/ai/a2ui/macros`)

When a model needs to render a rich domain widget backed by private server data, define a
server-side **A2UI Macro** instead of pushing raw records into the model prompt.
`@netscript/ai/a2ui/macros` is design-system-agnostic (shipping Basic Catalog builders via
`basicComponents` and an extensible `createComponentBuilder(catalogId, component)` helper):

- **Untrusted argument validation:** `defineA2uiMacro` accepts any `StandardSchemaV1` schema (Zod,
  Valibot, or `macroParamsObject`) plus explicit reactive markers (`a2uiDynamicString()`,
  `a2uiDynamicNumber()`, `a2uiDynamicBoolean()`, `a2uiActionParam()`, `a2uiChildParam()`,
  `a2uiChildListParam()`). Plain scalar arguments reject `@path`/`@call` bindings before `expand()`
  runs.
- **Authorized backend reads:** Every macro receives `{ principal, tenant, session, signal }` and an
  optional fail-closed `authorize(args, ctx)` hook (must explicitly return `true`; returning `false`
  or throwing always aborts expansion).
- **Transactional `ctx.setData` & three-tier visibility isolation:** Writes enter a staging buffer
  defaulting to `{ visibility: "host-only" }` (explicit opt-ins: `"model-visible"` for LLM-visible
  state or `"guest-readable"` for sandboxed guest iframes only — excluded from LLM boundaries and
  actions). If `expand()` throws or the expanded tree fails catalog validation, secret guards, or
  outbound-leak checks, the staging buffer and visibility entries are discarded completely. Any
  surface carrying non-`"model-visible"` paths automatically locks `sendDataModel: false` (across
  both `createSurface` and `updateComponents`, aborting on duplicate active `createSurface`,
  `sendDataModel: true` conflicts, or missing prior lock/component metadata), retains append-only
  component version history per epoch so renderer-rejected overwrites never hide prior components,
  re-scans every stored component version and every outgoing `createSurface`, `updateComponents`,
  and `callRendererFunction` message for outbound references (`event`, `functionCall.args`,
  `openUrl`, media URL props such as `Image.url`/`Video.url`/`Video.posterUrl`/`AudioPlayer.url`,
  `formatString` `${...}` interpolations, RFC 6901 `-` array appends, template-relative root
  fallbacks, and undeclared or foreign-catalog `@call` arguments), and produces an
  `A2uiVisibilityManifest` for `filterDataModelForBoundary`.
- **Expander lifetime & partitioning:** Internal surface lock/visibility/history tracking is
  strictly partitioned by `(tenant.id, principal.id, session.id, session.threadId, surfaceId)`,
  bounded by `maxTrackedSurfaces` (default `1024`; set `0` for purely stateless operation), and
  committed per-surface with per-key ABA-safe compare-and-swap
  (`A2UI_MACRO_CONCURRENT_SURFACE_MUTATION`). A fresh or per-request instance can safely expand
  standalone `createSurface` batches (atomic with the renderer's `DUPLICATE_SURFACE` check), but
  neither cache absence nor a prior deletion tombstone proves a surface does not exist in another
  replica or the renderer. Multi-message or cross-turn operations (`createSurface` followed by
  `updateComponents` or `callRendererFunction`, or standalone `updateComponents`) require explicit
  absence or state proof via same-batch `deleteSurface` or authoritative `ctx.knownSurfaces`
  (`exists: false` for verified fresh creation, or full
  `{ sendDataModel, visibilityPaths, components }` for existing surfaces) — missing, evicted, or
  partial metadata always fails closed, and multi-instance hosts must pass full
  `ctx.knownSurfaces` on every turn. Because `expandMessages` commits its local cache when it
  returns, if a host drops or fails to deliver an expanded batch to the renderer, it must pass
  authoritative `ctx.knownSurfaces` from the renderer's actual state on the next turn. Custom
  catalog property schemas deeper than 8 nested levels fail closed
  (`A2UI_MACRO_SCHEMA_DEPTH_EXCEEDED`).
- **Custom local functions:** Declared local catalog functions receive the full surface `dataModel`
  during evaluation, so custom local functions used in outbound action contexts must not read and
  return `"host-only"` paths.
- **Structural abort vs `passthrough`:** Recoverable non-structural macro failures (parameter
  validation errors, `A2uiMacroDomainError`, and non-structural runtime errors from `expand()`)
  honor `onError: "raise" | "passthrough"` (in `passthrough` mode, emitting a schema-valid inert
  Basic Catalog `Card` containing only the structural error code — never raw values — when Basic
  Catalog is in `baseCatalogs`). Structural and security errors (`isFinal: false` truncation,
  authorization denial, secret-guard violation, host-only action leak, `sendDataModel` lock
  conflict, recursion overflow past `maxMacroDepth: 8`) **always abort** expansion.

```ts
import {
  basicComponents,
  createA2uiMacroExpander,
  dataPath,
  defineA2uiMacro,
  filterDataModelForBoundary,
  macroParamsObject,
} from "@netscript/ai/a2ui/macros";
import { compileExpress } from "@netscript/ai/a2ui/express";

const IncidentCard = defineA2uiMacro({
  name: "IncidentCard",
  description: "Authorized incident summary",
  params: macroParamsObject({
    incidentId: {
      "~standard": {
        version: 1,
        vendor: "example",
        validate: (v) =>
          typeof v === "string" && v.length > 0
            ? { value: v }
            : { issues: [{ message: "Expected non-empty incidentId" }] },
      },
    },
  }),
  authorize: (_args, ctx) => ctx.principal.roles?.includes("oncall") ?? false,
  expand: ({ incidentId }, ctx) => {
    ctx.setData(`/incidents/${incidentId}/title`, `Incident ${incidentId}`); // host-only default
    ctx.setData(`/incidents/${incidentId}/severity`, "SEV-1", { visibility: "model-visible" });
    return basicComponents.card({
      child: basicComponents.text({ text: dataPath(`/incidents/${incidentId}/title`) }),
    });
  },
});

const expander = createA2uiMacroExpander({ macros: [IncidentCard] });
const compiled = compileExpress(
  'surface("ops-1", sendDataModel=true)\nroot = IncidentCard("inc-401")',
  expander.transformCatalogs(),
);

const expanded = await expander.expandMessages(compiled, {
  principal: { id: "user-1", roles: ["oncall"] },
});
const manifest = expanded.visibilityManifests["ops-1"]!;
const first = expanded.messages[0];
if (first && "createSurface" in first) {
  // Only `severity` is visible to the model; `title` stays host-only.
  console.log(filterDataModelForBoundary(first.createSurface.dataModel, manifest, "model"));
}
```

## A2UI from an agent (`@netscript/ai/a2ui/agent`)

`withA2uiOutput` wraps an agent loop for one request. It adds the prompt of the format to the system
prompt, takes the blocks out of the text, and emits an `a2ui-message` chunk for each accepted
message:

```ts
import { BASIC_CATALOG_DEFINITION, readRendererCapabilities } from "@netscript/ai/a2ui";
import { withA2uiOutput } from "@netscript/ai/a2ui/agent";
import { createExpressInferenceFormat } from "@netscript/ai/a2ui/express";
import type { AgentLoop } from "@netscript/ai/agent";

export async function answer(agent: AgentLoop, metadata: Record<string, unknown>): Promise<void> {
  const loop = withA2uiOutput(agent, {
    catalogs: [BASIC_CATALOG_DEFINITION],
    format: createExpressInferenceFormat,
    capabilities: readRendererCapabilities(metadata),
  });
  const messages = [{ role: "user" as const, content: "Show the open invitations." }];
  for await (const chunk of loop.run({ model: "anthropic:claude-sonnet-5-5", messages })) {
    if (chunk.type === "text") console.log(chunk.delta);
    if (chunk.type === "a2ui-message") console.log(chunk.surfaceId, chunk.message);
    if (chunk.type === "a2ui-stream-status" && chunk.error) console.warn(chunk.error.code);
  }
}
```

| Case                                                   | Result                                                                                             |
| ------------------------------------------------------ | -------------------------------------------------------------------------------------------------- |
| No `capabilities`, or no catalog in common             | The run passes through unchanged. The model gets no A2UI prompt and answers in text                |
| The renderer sends inline catalogs                     | They are ignored. The catalog definitions of the server count                                      |
| A block breaks a rule                                  | A status `error` with a code. Nothing of the block is applied, and the text continues              |
| The step or `maxTokens` ends inside a block            | A status `truncated` with the code `A2UI_STREAM_TRUNCATED`                                         |
| `stop()` or the signal of the run                      | The run ends with `done` and the state `aborted`, also while a route or a macro is working         |

- **Surfaces:** The steps of one run share a surface store. Pass `surfaces` with the store of the
  conversation when the model may change a surface of an earlier turn. Without it, every run starts
  empty.
- **Stop:** After a stop, no further block is read. A block or a screen that the surfaces already
  hold still arrives in full, so the client shows the same state as the server.
- **Log:** `onRejectedBlock` receives the error of every rejected block. Its `cause` can hold
  private data, so keep it on the server.
- **Route:** `route` runs before the language model and returns the outcome of a decision router. A
  `surface` ends the run without a call to the language model. An error in the route also ends the
  run, so a secret in the facts never reaches the language model.

Macros need `surfaces` and the authenticated caller. The catalogs must be the base catalogs of the
expander, and the renderer must support all of them:

```ts
import { BASIC_CATALOG_DEFINITION, createA2uiSurfaceStore } from "@netscript/ai/a2ui";
import type { A2uiRendererCapabilities } from "@netscript/ai/a2ui";
import { withA2uiOutput } from "@netscript/ai/a2ui/agent";
import { createExpressInferenceFormat } from "@netscript/ai/a2ui/express";
import type { A2uiMacroExpander, A2uiMacroPrincipal } from "@netscript/ai/a2ui/macros";
import type { AgentLoop } from "@netscript/ai/agent";

export function agentWithMacros(
  agent: AgentLoop,
  expander: A2uiMacroExpander,
  principal: A2uiMacroPrincipal,
  capabilities: A2uiRendererCapabilities | undefined,
): AgentLoop {
  return withA2uiOutput(agent, {
    catalogs: [BASIC_CATALOG_DEFINITION],
    format: createExpressInferenceFormat,
    capabilities,
    surfaces: createA2uiSurfaceStore(),
    macros: { expander, context: () => ({ principal }) },
  });
}
```

A block with a macro is checked two times: before the expansion against the catalogs that the model
sees, and after it against the base catalogs. The chunks carry `hostOnlyPaths` and
`modelVisiblePaths`, so a later turn can leave the private values out. A macro that fails sends only
its code to the client.

### A2UI in the scaffolded chat route

The chat route of the AI plugin accepts two optional fields beside `message`: `a2ui` with the
capabilities of the renderer, and `screen` with a name of 1 to 128 characters. A request without
`a2ui` gets text. Add `ai/a2ui.ts` to turn A2UI on:

```ts
// ai/a2ui.ts
import { BASIC_CATALOG_DEFINITION } from "@netscript/ai/a2ui";
import type { A2uiOutputOptions } from "@netscript/ai/a2ui/agent";
import {
  createDirectJsonInferenceFormat,
  createExpressInferenceFormat,
} from "@netscript/ai/a2ui/express";
import type { A2uiInferenceFormatFactory } from "@netscript/ai/a2ui/inference";

const formats: Record<string, A2uiInferenceFormatFactory> = {
  members: createExpressInferenceFormat,
  reports: createDirectJsonInferenceFormat,
};

export function resolveA2uiOutput(
  { screen = "members" }: { readonly request: Request; readonly screen?: string },
): Omit<A2uiOutputOptions, "capabilities"> {
  return {
    catalogs: [BASIC_CATALOG_DEFINITION],
    format: Object.hasOwn(formats, screen) ? formats[screen]! : createExpressInferenceFormat,
  };
}
```

> [!CAUTION]
> The client chooses `screen`, so it proves nothing. Read the session from `request` before you
> attach facts, macros or a catalog with privileged functions.

The route sends the chunks as server-sent events and leaves out the `message` chunks, because their
text holds the source of the blocks. Render the `a2ui-message` chunks with
[`<A2uiSurface>`](#preact--preactsignals-renderer-a2uisurface). For a chat that survives a reload,
store them with [`createAgentA2uiEncoder`](/ai/durable-chat/#store-the-surfaces-of-an-agent).

## Streaming over `AgentChunk`

`@netscript/ai/contracts` extends the canonical `AgentChunk` union (mirrored in
`@netscript/plugin-ai-core`) with three additive UI stream frames:

- **`a2ui-message`** — carries a validated A2UI `"1.0"` `AgentToRendererMessage`, optional
  `surfaceId`, and `isFinal: boolean`. After a macro expansion it also carries `hostOnlyPaths` and
  `modelVisiblePaths`: JSON Pointers, never values.
- **`a2ui-stream-status`** — signals incremental or terminal stream block state
  (`"streaming" | "complete" | "truncated" | "error"`) with explicit `isFinal: boolean` and
  structural error diagnostics.
- **`mcp-app-resource`** — advertises an MCP Apps `ui://` resource reference (`uri`, `mimeType`,
  optional `serverName`, `toolCallId`, and `_meta.ui` metadata).

The legacy `renderUiTool` (`render_ui`) contract in `@netscript/ai/tools` is `@deprecated` in favor
of `@netscript/ai/a2ui` and `@netscript/ai/a2ui/macros`.

## A2UI MCP Catalog and A2UI-over-MCP (`@netscript/ai/a2ui/mcp`)

When an A2UI surface needs to call MCP tools, reshape JSON payloads, or embed MCP Apps widgets,
`@netscript/ai/a2ui/mcp` provides the official **A2UI MCP Catalog v1.0** (`McpApp`, `callMcpTool`,
pure-TS JMESPath `transformData`, `updateDataModel`, `split`, and linear-time `regexCapture`) plus
`application/a2ui+json` resource builders and extractors. See the
[MCP client guide](/ai/mcp/#a2ui-mcp-catalog-and-a2ui-over-mcp-netscriptaia2uimcp) for end-to-end
examples and MCP Apps sandbox security primitives (`@netscript/ai/mcp-apps`).

## Fresh-UI catalog and typed builders (`@netscript/fresh-ui/a2ui`)

When your application uses `@netscript/fresh-ui`, compile its Figma-backed component contracts
(`contracts.json`) into the unified **Fresh-UI A2UI v1.0 Catalog**
(`https://netscript.dev/a2ui/fresh-ui/v1.0/catalog.json`) and compose it alongside Basic Catalog
(and optional app-owned contracts or `fresh-ui.lock.json` filters):

- **`compileFreshUiA2uiCatalog(componentContracts, options?)`** projects all 87 shipped Fresh-UI
  components with real `specId`, `tokenRoles`, exact prop names (`Badge.variant`/`emphasis`,
  `CodeBlock.lang`, `StatsGrid.columns`/`variant`), closed enum vocabularies (`allowBinding: false`),
  and deterministic ordering.
- **`composeA2uiCatalogs(...catalogs)`** merges Basic + Fresh-UI + MCP + app-local catalogs in
  order, deduplicating identical definitions and rejecting conflicting catalog IDs.
- **`freshUiComponents`** provides colocated typed macro builders (`card`, `badge`, `alert`,
  `codeBlock`, `statsGrid`, `dataTable`, `table`, `chart`, `chartBlock`, `donut`, `pageHeader`,
  `panel`, `item`, `prose`, `progress`, etc.) stamped with `FRESH_UI_A2UI_CATALOG_ID`.

```ts
import { BASIC_CATALOG_DEFINITION } from "@netscript/ai/a2ui";
import { createA2uiMacroExpander, dataPath, defineA2uiMacro, macroParamsObject } from "@netscript/ai/a2ui/macros";
import {
  compileFreshUiA2uiCatalog,
  composeA2uiCatalogs,
  freshUiComponents,
} from "@netscript/fresh-ui/a2ui";
import { componentContracts } from "@netscript/fresh-ui/contracts";

const freshUiCatalog = compileFreshUiA2uiCatalog(componentContracts);
const catalogs = composeA2uiCatalogs(BASIC_CATALOG_DEFINITION, freshUiCatalog);

const ServiceCard = defineA2uiMacro({
  name: "ServiceCard",
  params: macroParamsObject({
    serviceId: {
      "~standard": {
        version: 1,
        vendor: "example",
        validate: (v) =>
          typeof v === "string" && v.length > 0
            ? { value: v }
            : { issues: [{ message: "Expected non-empty serviceId" }] },
      },
    },
  }),
  expand: ({ serviceId }, ctx) => {
    ctx.setData(`/svc/${serviceId}/status`, "healthy", { visibility: "model-visible" });
    return freshUiComponents.card({
      variant: "default",
      children: [
        freshUiComponents.badge({
          variant: "success",
          emphasis: "subtle",
          label: dataPath(`/svc/${serviceId}/status`),
        }),
      ],
    });
  },
});

const expander = createA2uiMacroExpander({ baseCatalogs: catalogs, macros: [ServiceCard] });
console.log(expander.transformCatalogs().length);
```

## Preact + `@preact/signals` renderer (`<A2uiSurface>`)

Render validated multi-catalog surfaces directly in Fresh islands or SSR routes with
`<A2uiSurface>` from `@netscript/fresh-ui/a2ui`:

- **Catalog-qualified `(catalogId, componentName)` registry:** `createFreshUiA2uiRegistry()` pre-registers all
  18 official Basic Catalog v1.0 components (native `<dialog>` for `Modal`, accessible `Tabs`,
  two-way bound form inputs with `@checks` validation, and `OriginCheckedLinkPolicy`-guarded media)
  plus all 87 shipped Fresh-UI catalog components. Extend it with `createMcpAppComponent(policy)` or
  your own domain components via `extraEntries`.
- **Fine-grained `@preact/signals` reactivity:** `createA2uiSurfaceSignalBridge()` tracks per-path
  RFC 6901 signals separately from structural updates so `updateDataModel` updates ONLY bound leaf
  components without remounting or re-rendering siblings.
- **Hard guardrails & action security:** Enforces `maxDepth = 12`, `maxNodes = 500`, cycle
  protection, inert unknown-component fallbacks, catalog `allowedCallers`, `requiresUserActivation`
  on `openUrl`, and `OriginCheckedLinkPolicy`.
- **A2UI inside MCP Apps (Pattern 3):** Use `mountA2uiInMcpApp()` to host a reactive `<A2uiSurface>`
  inside an MCP App guest document that runs in non-A2UI hosts.

```tsx
import { A2UI_BASIC_CATALOG_ID, createA2uiSurfaceStore } from "@netscript/ai/a2ui";
import { A2uiSurface, createFreshUiA2uiRegistry, FRESH_UI_A2UI_CATALOG } from "@netscript/fresh-ui/a2ui";

const store = createA2uiSurfaceStore({ catalogs: [FRESH_UI_A2UI_CATALOG] });
store.processMessage({
  version: "1.0",
  createSurface: {
    surfaceId: "ops-status",
    catalogId: A2UI_BASIC_CATALOG_ID,
    components: [
      { id: "root", component: "Column", children: ["heading"] },
      { id: "heading", component: "Text", text: { "@path": "/status" }, variant: "body" },
    ],
    dataModel: { status: "All services nominal" },
  },
});

const registry = createFreshUiA2uiRegistry();

export function OpsPanel() {
  return <A2uiSurface store={store} surfaceId="ops-status" registry={registry} />;
}
```

## Two-origin MCP Apps & Tier 3 widgets (`@netscript/fresh-ui/mcp-apps`)

When a tool or A2UI surface embeds an interactive HTML/canvas widget, `@netscript/fresh-ui/mcp-apps`
provides fail-closed browser hosts backed by `@modelcontextprotocol/ext-apps@2.0.4/app-bridge`:

- **`<McpAppFrame>` (Tier 2):** Requires a dedicated, cookieless `sandboxProxyUrl` on an origin
  strictly distinct from the host page (failing closed if same-origin). Wraps `AppBridge` over
  `OriginCheckedPostMessageTransport` (enforcing `event.origin === sandboxOrigin`,
  `event.source === iframe.contentWindow`, reserved `ui/notifications/sandbox-*` boundaries, and
  `maxOutstandingRequests = 32`), delivers all 76 DTCG-derived `McpUiHostStyles` variables from
  lightweight `@netscript/fresh-ui/token-config`, clamps `ui/notifications/size-changed`, guards
  `ui/open-link` with `OriginCheckedLinkPolicy` + transient user activation, denies
  `ui/download-file` without explicit confirmation, and mounts iframes via `h('iframe', { key })`.
- **`createMcpAppComponent(hostPolicy)` (A2UI MCP Catalog `McpApp`):** Treats every model-authored
  declarative field as an untrusted request. Inline `McpApp.htmlContent` is **denied by default**
  (`allowModelHtmlApps: false`); trusted server-resolved `ui://` resources mount independently, and
  `allowedTools`, `allowedFunctions`, `data.paths` (intersected with surface `'guest-readable'`
  visibility), `csp`, and `permissions` are strictly intersected with host grants.
- **`<HtmlWidgetFrame>` (Tier 3 opt-in):** Disabled by default (`allowUntrustedHtmlWidgets: false`).
  When explicitly enabled, enforces opaque `sandbox="allow-scripts"` (never `allow-same-origin`),
  a zero-network CSP, `--ns-*` guest tokens, and a 32 KiB UTF-8 payload cap.

## Next steps

- Read the [`@netscript/ai` API reference](/reference/ai/#a2ui-v10-protocol-core-netscriptaia2ui) for
  exported symbols of every `@netscript/ai/a2ui` entry, and the [`@netscript/fresh-ui` A2UI & MCP Apps reference](/reference/fresh-ui/#fresh-ui-a2ui-catalog-and-builders-netscriptfresh-uia2ui).
- Combine A2UI with [MCP client](/ai/mcp/), [Chat UI](/ai/chat-ui/), and [Durable chat](/ai/durable-chat/) in the AI stack.
