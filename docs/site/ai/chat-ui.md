---
layout: layouts/base.vto
title: Chat UI
templateEngine: [vento, md]
order: 3
---

# Chat UI

The AI chat interface ships as the `ai` collection in the `@netscript/fresh-ui` copy registry: a
composer, a message thread, tool-call cards, a model picker and a generative-UI block renderer.
{{ comp.badge({ status: "alpha" }) }}

Install it with `netscript ui:add ai`. The CLI copies each item into your app; edit, restyle or
delete the copied source. An update creates a new copy rather than a version bump. The collection
uses copied source rather than package imports: the published `@netscript/fresh-ui` subpaths (`.`,
`./primitives`, `./interactive`, `./registry`) export no chat symbols, and
`@netscript/fresh-ui/chat` does not exist. [Fresh UI & design](/web-layer/fresh-ui/) describes the
copy-source model.

## The `ai` collection

{{ comp.apiTable({
  caption: "The ai copy-registry collection",
  columns: ["Item", "Role"],
  rows: [
    ["<code>prompt-input</code>", "Chat composer: auto-grow textarea plus a toolbar (research / grounding pills, model picker, attach / screenshot / voice, send)."],
    ["<code>message</code>", "A chat message: author + time, inline-markup body (bold / code / <code>[n]</code> citations), tool-call and chart / code blocks, follow-up chips, typing indicator. Exports <code>renderInline</code> and <code>TypingIndicator</code>."],
    ["<code>markdown</code>", "Sanitized streaming-markdown component plus its rendering pipeline."],
    ["<code>chat-render</code>", "The generative-UI block parser (a <code>lib</code> item): copies <code>parse-blocks.ts</code> into your app."],
    ["<code>tool-call-card</code>", "Tool-call disclosure card for an agent tool invocation."],
    ["<code>model-selector</code>", "Model picker used by the composer."],
    ["<code>citation-chip</code>", "Grounded-agent citation chip."],
    ["<code>code-block</code>", "Rendered code block."],
    ["<code>avatar</code>", "Author avatar."],
    ["<code>command-palette</code>", "Command palette surface."],
    ["<code>search</code>", "Search surface."],
    ["<code>mcp-ui-widget</code>", "Sandboxed MCP widget island; upgrades cleanly to <code>&lt;McpAppFrame&gt;</code> when given <code>sandboxProxyUrl</code> and <code>resourceHtml</code>."],
    ["<code>a2ui-surface</code>", "Copy-owned Preact island rendering <code>&lt;A2uiSurface&gt;</code> over the Fresh UI catalog and posting actions to <code>/api/a2ui/action</code>."],
    ["<code>mcp-app-frame</code>", "Copy-owned two-origin MCP Apps island wrapping <code>&lt;McpAppFrame&gt;</code> and <code>/api/mcp-apps/call</code> with opaque App Invocation Grants."],
    ["<code>tool-approval-card</code>", "Copy-owned confirmation card for single-use, server-minted A2UI Approval Intents."],
    ["<code>flow-diagram</code>", "Copy-owned declarative node-and-edge flow diagram styled with semantic <code>--ns-*</code> tokens."],
    ["<code>theme-seed</code>", "Theme token seed for the chat surface."]
  ]
}) }}

In new apps, import `Message` from `@app/components/message.tsx`. It draws bar and column
charts with `Ranking` and `OverTime`. The registry copy accepts a `chart` component for a
custom view. Without one, the message lists each label and value.

## The generative-UI renderer

The `chat-render` item copies `parse-blocks.ts` into your app as `@lib/chat/parse-blocks.ts`. It
turns streamed markdown into typed blocks, so an agent can emit a chart or a table inside its
answer.

- **`parseBlocks(input: string): RenderPart[]`** turns markdown into typed parts. It never throws:
  an unrecognized fenced block falls through to a verbatim `text` part.
- **`blockToText(part: RenderPart): string`** is the exact inverse projection, to canonical
  markdown or plain text. `parseBlocks` is a boundary-stable fixed point, which keeps the
  transcript identical after a reload.

### The presentation RenderPart

The renderer's `RenderPart` is a presentation union. It is separate from the transport
`RenderPart` of [durable chat](/ai/durable-chat/#the-transport-renderpart), which is only
`text | tool`: the transport part describes how a chunk streams, and the presentation part
describes how a block is drawn.

{{ comp.apiTable({
  caption: "Presentation RenderPart (chat-render): one variant per rendered block",
  rows: [
    { name: "chart", type: "ChartRenderPart", desc: "A chart block (payload `ChartDatum[]`)." },
    { name: "donut", type: "DonutRenderPart", desc: "A donut block (payload `DonutDatum[]`)." },
    { name: "table", type: "TableRenderPart", desc: "A table block (`TableColumn` / `TableRow`, with `TableAlign`)." },
    { name: "stats", type: "StatsRenderPart", desc: "A stats grid (payload `StatsEntry[]`)." },
    { name: "line", type: "LineRenderPart", desc: "A line chart (payload `LinePoint[]`)." },
    { name: "text", type: "TextRenderPart", desc: "Verbatim text: the fallback for any unrecognized fence." }
  ]
}) }}

### The fenced-block grammar

`parseBlocks` reads the fenced-code info strings `chart`, `donut`, `table`, `stats` and `line`. Each
accepts canonical JSON or a minimal DSL (`label: value @tone`, plus markdown pipe tables), and a
`RenderTone` colors a value. A fence with any other info string stays a verbatim `text` part, so
ordinary code blocks pass through untouched.

````text
```chart
[{ "label": "Q1", "value": 42 }, { "label": "Q2", "value": 58 }]
```

```stats
Revenue: 1.2M @positive
Churn: 3% @negative
```
````

`parse-blocks.ts` is self-contained and does not import `@netscript/fresh/ai`.

## Streaming markdown and the composer

`markdown` renders sanitized streaming markdown, so you can feed it partial assistant text as
chunks arrive. `prompt-input` is the composer: a textarea that grows with its input, plus the
toolbar described in the table above.

## Progressive generative-UI renderers

For structured agent UI beyond fenced markdown blocks, use NetScript's progressive rendering
subpaths on `@netscript/fresh-ui`:

| Tier | Renderer and behavior |
| --- | --- |
| Tier 1 (default) | `<A2uiSurface>` from `@netscript/fresh-ui/a2ui` renders declarative A2UI v1.0 surfaces with Preact and per-path `@preact/signals` over closed Basic + Fresh-UI catalogs (`createFreshUiA2uiRegistry`). |
| Tier 2 | `<McpAppFrame>` from `@netscript/fresh-ui/mcp-apps` hosts two-origin sandboxed MCP Apps. It wraps `@modelcontextprotocol/ext-apps@2.0.4/app-bridge` with automatic 76-key `McpUiHostStyles` and fail-closed `createMcpAppComponent(hostPolicy)` A2UI integration. |
| Tier 3 (opt-in) | `<HtmlWidgetFrame>` from `@netscript/fresh-ui/mcp-apps` requires `allowUntrustedHtmlWidgets: true`. It provides an opaque-origin, zero-network static HTML/SVG frame capped at 32 KiB. |
| Legacy `render_ui` compatibility | `@netscript/fresh-ui/ai/render-ui` (`renderUiPayload` / `RenderUiSurface`) is `@deprecated` in favor of `@netscript/fresh-ui/a2ui`. It preserves all 8 legacy block types (`stack`, `grid`, `section`, `chart`, `metric`, `table`, `list`, `card`) and provides `adaptRenderUiPayloadToA2ui` for incremental migration. |

## Next steps

Copy the collection and adapt it with [Customize Fresh UI](/web-layer/how-to/customize-fresh-ui/).

- Read [Build generative UI with A2UI and MCP Apps](/ai/how-to/build-generative-ui/) for end-to-end scaffolding (`netscript ui:add a2ui --routes`, `netscript ui:add mcp-apps --routes`, `netscript ui:catalog`, and `netscript tokens build`).
- Read [A2UI declarative UI](/ai/a2ui/) for `<A2uiSurface>`, `<McpAppFrame>`, and `<HtmlWidgetFrame>`.
- [Durable chat](/ai/durable-chat/) produces the transcript these components render.
- The [AI Chat tutorial](/tutorials/chat/) builds a complete chat end to end.
- The [`@netscript/fresh-ui` reference](/reference/fresh-ui/) covers the copy-registry manifest and package subpaths.
