# Worklog — `plan-rfc-a2ui-mcp-apps--rfc`

## 2026-12-02 — Research, Empirical Probing, RFC Drafting & Issue Creation (Revision 1)

- Audited A2UI v1.0 wire schemas, Basic Catalog v1.0, official MCP Catalog v1.0, `Express.g4`, MCP
  Apps `ext-apps@2.0.4` (`2026-01-26`), Better Stack walkthrough (`youtu.be/qFAbevIeJN0`), PR
  `#2719` (`#2712`), Epic `#1698`, and NetScript packages (`ai`, `contracts`, `plugin-ai-core`,
  `fresh`, `fresh-ui`, `cli`, `tools/figma-plugin`).
- Created Epic `#2741` and slice issues `#2742`–`#2748` in milestone `0.0.11`.
- Opened Draft RFC PR `#2749` at `37161544f5f5de9e0ef197977d2256e71c78294c`.

## 2026-12-02 — Independent PLAN-EVAL Pass 1 (`codex` / `gpt-6.2-astra`, `xhigh`)

- **Verdict:** `CHANGES_REQUESTED` (**AP-26 PASS**; 7 blocking findings, 5 important findings, 2
  nits).
- Posted `[PHASE: PLAN-EVAL]` Pass 1 summary on PR `#2749`.

## 2026-12-02 — Revision 2 Addressing All Pass 1 Findings

1. **A2UI v1.0 & `Express.g4` fidelity:** Aligned S1 (`#2742`), S2 (`#2743`), RFC §3–§4, and P1
   strictly to `"1.0"`, single `createSurface.catalogId` (no `catalogs` array), `@catalogId`
   overrides, delayed `root` / forward refs / `~0`–`~1` / nested templates / explicit `null`
   deletion, double-quoted Express strings, `$` paths, `?check`, ordinary named calls, and upstream
   `response_streaming.yaml` fixtures.
2. **Two-origin MCP Apps sandbox proxy:** Upgraded RFC §6.3/§7.2/§9, S5 (`#2746`), S6 (`#2747`), and
   P4 to a distinct cookieless proxy origin (`allow-scripts allow-same-origin`, HTTP
   `frame-ancestors <allowedHostOrigin>`, no `X-Frame-Options: SAMEORIGIN`), separate proxy vs
   opaque-origin guest CSPs, hop-by-hop origin/source verification, structural inner-iframe
   navigation blocking, isolated direct-resource mode, and a real two-origin browser test gate.
3. **Server-held POST authority, CSRF, atomic approvals & `functionCallId`:** Specified
   server-held/signed App Invocation Grants, CSRF checks, per-user delegated `resolveClient` for
   both `resources/read` and `tools/call` failing closed without shared-pool fallback, Surface
   Capability Ledger, single-use expiring atomic Approval Intents, and `functionCallId` correlation
   for `rendererFunctionResponse` / `error` without `surfaceId`.
4. **Declarative requests vs host grants & outbound `dataModel` boundary:** Denied
   `McpApp.htmlContent` by default (`allowModelHtmlApps: false`), intersected declarative
   capabilities against host grants, required principal/tenant macro authz + transactional
   `ctx.setData(..., { visibility: 'host-only' })` rollback, locked `sendDataModel: false`, and
   specified `projectHistoryForModel` + canary leak tests across Turn 2, replay, guests, and error
   diagnostics.
5. **External predecessors & honest ownership:** Split `@netscript/contracts/mcp` UI helpers into S8
   (`#2750`, blocked on PR `#2719` S1) and RFC 0010 `@netscript/plugin-frontend-core` into S9
   (`#2751`, blocked on `#928`/`#930`/`#937`), preserved `#1698` adapter ownership, and replaced
   unshipped RFC 0010 runtime redaction deps with a zero-dep structural secret guard in S1.
6. **Showcase contract fidelity, 76 `McpUiStyleVariableKey` oracle & unified catalog ID:** Fixed
   Basic `Text.variant` (`"body"`/`"caption"`), real `contracts.json` props (`Badge`,
   `CodeBlock.lang`, `StatsGrid`), unified catalog URI
   `https://netscript.dev/a2ui/fresh-ui/v1.0/catalog.json`, colocated Fresh-UI builders in S4
   (`#2745`), preserved real `specId`/`tokenRoles` (deferring Figma `nodeId`/`componentKey` to
   `#2568`), and verified all 76 `McpUiStyleVariableKey` keys in P3.
7. **One-Projection Law persisted representation:** Unified discriminants (`AgentChunk`
   `a2ui-message`/`a2ui-stream-status`/`mcp-app-resource` → durable `CUSTOM`
   `netscript.chat.a2ui`/`netscript.chat.mcp_app` through `createChatMessageReplay` +
   `StreamProcessor` → `RenderPart` `a2ui-surface`/`mcp-app`) and upgraded P5 to execute real
   `createChatMessageReplay` + `projectChatSnapshot`.
8. **Important & Nit items resolved:** Moved `csp`/`permissions` to resource `_meta.ui`, fixed
   `visibility: ('model' | 'app')[]`, specified raw discovery/invocation seam beneath
   `tanstack-connector.ts`, standardized `@netscript/ai/a2ui*` & `./mcp-apps` on zero-dep
   `StandardSchemaV1`, committed to spec-compliant pure-TS JMESPath `transformData`, enforced
   `allowedCallers` & `requiresUserActivation`, upgraded P4 to pre-serialization cycle/depth/byte
   traversal + credentials-in-URL, added `section` to 8-block legacy migration table, qualified `+0`
   root-export delta & exhaustive union switches, and recorded verbatim owner Pass 2 instruction
   transparently in `supervisor.md`.

## Verbatim Owner Evaluator Override Record

Owner prompt instruction:

> `ask Astra 5.2 xhigh (1 pass then hydrogen for subsequent pass if needed) to review it of validated you merge and start implementing it right away`

Next: re-run AP-26 audit, `docs:links`, `deno fmt`, and upgraded probes `P1`–`P5`, push revision 2
to PR `#2749`, and launch Pass 2 review with `antigravity` / `gemini-4-hydrogen`
(`thought_level: xhigh`, separate session).

## 2026-12-02 — PLAN-EVAL Pass 2 (`antigravity` / `gemini-4-hydrogen`, `xhigh`) & RFC 0014 Acceptance

- **Verdict:** `APPROVED` (head `7345ee29d`, 7/7 blocking, 5/5 important, 2/2 nits verified PASS;
  AP-26 CLEAN; 76/76 `McpUiStyleVariableKey` verified across all 24 `TOKEN_PRESETS` / 96 contexts).
- Applied four non-blocking cleanups from Pass 2 (`#2744`/`#2748` titles & labels, decoupled
  `S2`/`S3` `AgentChunk` ownership, `LayoutGrid` → `StatsGrid`/Basic `Row`/`Column`,
  `McpUiResourcePermissions` `{}` normalization, `APP_TOKEN_FILES` / single-slot `ComponentId` /
  `createMcpAppCallHandler` fail-closed notes).
- Assigned next free RFC number against `origin/main`: renamed `rfcs/0000-a2ui-and-mcp-apps.md` →
  `rfcs/0014-a2ui-and-mcp-apps.md` (`status: Accepted`), ready to merge PR `#2749` and begin Slice
  S1 (`#2742`).
