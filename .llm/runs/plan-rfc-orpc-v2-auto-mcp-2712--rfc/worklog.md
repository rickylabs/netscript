# Worklog — RFC: oRPC v2 Native MCP Tool Exposure (`#2712`)

## Owner Model Authorization (Verbatim)

> Owner explicitly authorized running this RFC & follow-up lane on **Neon** (`providerInstanceId: "antigravity"`, `model: "gemini-4-neon"`, `options: { "thought_level": "xhigh" }`) via T3 `t3_thread_launch`. Record this verbatim in `.llm/runs/plan-rfc-orpc-v2-auto-mcp-2712--rfc/worklog.md`. Keep evaluator independence mandatory (separate-session evaluation on Codex `gpt-6.2-sol` `xhigh` or Claude `claude-fable-5-2` `xhigh`).

---

## Design (Post-R3 Owner-Ratified `D1=A, D2=A, D3=B, D4=A, D5=B` + Fable 5.2 R1 Remediations, Baseline `0b400469f`)

### Public Surface (Zero F-5 Symbol & F-16 Folder Growth Across Existing Entrypoints/Directories)
1. **`@netscript/contracts/mcp` (Arch 1, new subpath `./src/mcp/mod.ts`, 7 symbols ≤ 20; `+0` on `contracts/mod.ts`, `contracts/` stays `14/14`)**:
   - Runtime (2): `mcpMeta`, `getMcpMeta`
   - Types (5): `NetScriptMcpMeta`, `NetScriptMcpToolAnnotations`, `NetScriptMcpIcon`, `NetScriptMcpProcedureCarrier`, `NetScriptMcpMetaPlugin`
   - Identical replace semantics across `0.0.11` and `0.1.0`; authoritative `projectAuthoritativeMcpRouter` seam guarantees `meta.mcp` wins over `mcp.tool(...)` in BOTH orders. Browser-safe (`isolatedDeclarations: true` + `deno info` `BROWSER_GRAPH_CLEAN_OK`).
2. **`@netscript/service` (`mod.ts`: `+0` exports — stays at 134; `src/builder/` stays `12/12`; `src/mcp/` stays `11 ≤ 12` via `src/mcp/http/`)**:
   - `ServiceBuilder.withMcp(mount: ServiceMcpMount)`, `DefineServiceOptions.mcp?: ServiceMcpMount`, `StartedService.mcp?: StartedMcpSurface`, `RunningService.mcp?: StartedMcpSurface` import pure types from `packages/service/src/mcp/types.ts` (exported publicly on `@netscript/service/mcp`), with `B7` sync `validateSync` + async `bindRuntime` + Hono-injected `handleHttp({ request, createHandlerContext })` + non-HTTP `db`/`context`/`MCP_NON_HTTP_CONTEXT_REQUIRED` (adapting `StreamProxyMount`'s port-isolation pattern at `packages/service/src/mcp/mount.ts`). Disabled MCP loads `0` `@orpc/mcp` / `@modelcontextprotocol/server` modules.
3. **`@netscript/service/mcp` (Arch 4, new subpath `./src/mcp/mod.ts`, progressive `S3`: 11 → `S4b`: 16 → `S4c`: 18 ≤ 20)**:
   - S3 Runtime (5): `createServiceMcpRegistrar`, `createNetScriptMcpFilter`, `ServiceMcpConfigError`, `MCP_DEFAULTS`, `MCP_ERROR_CODES`.
   - S3 Types (6): `ServiceMcpRegistrar`, `ServiceMcpAuthMode`, `ServiceMcpOptions` (nests `teardownGraceMs`, `filterToolsForPrincipal`, and `oauth` with `+0` extra exports), `ServiceMcpToolInfo`, `ServiceMcpFilterOptions`, `ServiceMcpErrorCode`.
   - S4b (+5 → 16): `createMcpMount` (runtime) + `ServiceMcpMount`, `StartedMcpSurface` (with `createInMemoryBridge(...)`), `ServiceMcpStdioOptions`, `ServiceMcpCredentialsFactory` (types, zero `private-type-ref`).
   - S4c (+2 → 18): `createServiceMcpStdioServer(service: Readonly<{ readonly name: string; readonly mcp?: StartedMcpSurface; stop(): Promise<void> }>, options?)` (runtime) + `ServiceMcpStdioHandle` (type). Structural parameter keeps standalone `./src/mcp/mod.ts` free of `private-type-ref`.
4. **`@netscript/plugin` (`createPluginService`)**: optional `mcp?: ServiceMcpMount` binding canonical nested `router` only (`+0` exports).
5. **`@netscript/telemetry/mcp` (Arch 2, new subpath `./src/orpc/mcp-mod.ts`, 6 symbols ≤ 20; `+0` on `attributes.ts` & `orpc.ts`, `telemetry/src/` stays `12/12`)**:
   - Runtime (2): `MCP_ATTRS` (S1), `createMcpTelemetryPlugin` (S5) using oRPC v2 `after: ['~tracing']` with outer `routingInterceptors` async-iterator `onFinish` ending explicit `SpanKind.SERVER` `mcp.tools/call` strictly post-drain, `@opentelemetry/core` on the [#2832](https://github.com/rickylabs/netscript/issues/2832) OTel pins `W3CTraceContextPropagator` + `W3CBaggagePropagator` (malformed `%` safe; amended 2026-12-05), and pull + cleanup ALS detachment.
   - Types (4): `McpAttrKey` (S1), `McpTelemetryPluginOptions`, `McpTraceParentResolution`, `McpTelemetrySpanContext` (S5).

### Commit Slices, Ratified Scope & Release Gate
- **Slices S0–S6**: all `≤ 15` files (`11 / 13 / 2 / 15 / 9 / 11 / 12 / 9 / 5`; S0 was 10 before Probe M7), concrete file lists, archetype gate commands (see `plan.md` §3 & RFC §10). S1 & S4b record single-EP cross-subpath `mod.ts` `private-type-ref` dispositions (`contracts-mcp-cross-subpath-type-ref-2712`, `service-mcp-cross-subpath-type-ref-2712`) in `.llm/harness/debt/arch-debt.md` (mirroring `sdk-in-process-transport-type-closure-451`) and gate on `.llm/tools/run-deno-doc-lint.ts` JSON (`combinedExitCode === 0`, `summary.totalErrors === 0`, `combinedPrivateTypeRef === 0`, `entrypointExitCodes["./src/mcp/mod.ts"] === 0`) + `publish:dry-run`.
- **Ratified in `0.1.0` (`D1`–`D5`)**: Row 5 MCP-ALS-scoped `isMcpAnonymousPath` (`D1=A`), MCP CORS preflight intersection (`D2=A`), single combined exchange deadline (`timeoutMs` / rescheduled `streamingTimeoutMs`) + `teardownGraceMs` + single-pass `output-guard.ts` + NetScript-owned final result caps via a `server.registerTool` wrapper (`D3=B`, amended 2026-12-05), `@opentelemetry/core` on the #2832 OTel pins (amended 2026-12-05) + streaming `onFinish` + `B7` sync/async `ServiceMcpMount` + `B8` `S2` shadow catalog check + `A1` `ContractPolicyContract` (`D4=A`), OAuth 2.1 RFC 9728 + `401`/`403` `insufficient_scope` + pure static `filterToolsForPrincipal` (`D5=B`).
- **Remaining deferrals**: `prompts`/`resources`, dynamic `tools/list_changed` & `subscriptions/listen` (`-32601`), replacing dev-time `@netscript/mcp`.
- **Release gate**: `0.1.0` does **NOT** land on `main` until **oRPC v2 GA + Drizzle v1 (`RFC 0019`) + Fresh 3 (`RFC 0017`)** land. No upstream issue gates the `main` merge (amended 2026-12-05).

---

## Chronological Log

### 2026-11-29 — Round 1 (`5764b6d6e`) & DESIGN-EVAL R1 (`CHANGES_REQUESTED`)
- Opened Draft PR `#2719` (`Refs #2712`, HEAD `5764b6d6e759eeb8fe3dcdd25e1c0942ccc77417`, base `80c45587c`). 19/19 CI checks passed.
- Evaluator R1: Codex `gpt-6.2-sol` (`reasoningEffort: xhigh`) → `FAIL_PLAN` (`CHANGES_REQUESTED`: `B1`–`B8`, `A1`–`A3`).

### 2026-11-29 — Round 2 (`6f4011aef`) & DESIGN-EVAL R2 (`CHANGES_REQUESTED`)
- Pushed `6f4011aef68b6e520f0d7bfa495a5d16dee378bc` to PR `#2719`. 18/18 CI checks passed.
- Evaluator R2: Codex `gpt-6.2-sol` (`reasoningEffort: xhigh`, `#issuecomment-7251415076`) → `FAIL_PLAN` (`CHANGES_REQUESTED`).

### 2026-11-29 / 2026-11-30 — Round 3 (`7243f3510`) & DESIGN-EVAL R3 (`FAIL_PLAN` `#issuecomment-7251667623`)
- Merged `05c97a7ae` (`84652a507`), fixed `B1`, `+0` on `service/mod.ts`, and `M1`–`M5`; pushed `7243f3510`.
- Round 3 evaluator returned `FAIL_PLAN` (`#issuecomment-7251667623`), surfacing follow-up gaps `B2` (Row 5 authn-only `authentication: 'none'`), `B3` (MCP CORS preflight intersection + body deadline), `B4` (`cancel()`/`teardownGraceMs` hard teardown + async factory shutdown window), `B5` (final wire cap post-`toCallToolResult`), `B6` (`@opentelemetry/core` real W3C propagators + outer async-iterator `onFinish`), `B7` (structural `ServiceMcpMount` seam), `B8` (`S2` live catalog resolution on `chore/orpc-v2-shadow`), `A1` (`ContractPolicyContract`), plus OAuth/companion-RFC alignment.

### 2026-12-04 — Post-R3 Rebase (`0b400469f`), Owner Ratification (`D1=A, D2=A, D3=B, D4=A, D5=B`), Upstream Issues, & Fable 5.2 R1 (`ff51b1b39` → `FAIL_PLAN`)
- Rebased cleanly onto `origin/main` `0b400469f`, filed 3 non-duplicate upstream issues (`middleapi/orpc#2592`, `modelcontextprotocol/typescript-sdk#3276`, `middleapi/orpc#2593`), pushed `ff51b1b39042502584aeaf6edee22e0f1017b24f` to PR `#2719`.
- Opposite-family architectural first-pass review on `claudeAgent` / `claude-fable-5-2` (`effort: xhigh`, because Codex `gpt-6.2-astra` hit usage quota until Dec 10): confirmed all 8 commands pass, baseline symbol counts, final F-5 math, guide imports, upstream issues, and seam citations, and returned **`FAIL_PLAN`** with 6 blocking findings + 6 advisories.

### 2026-12-04 — Fable 5.2 R1 Remediation & Confirmation Route (`antigravity` / `gemini-4-hydrogen`, `xhigh`)
- **Closed all 6 blocking findings + 6 advisories** across `rfcs/0016-orpc-v2-auto-mcp.md`, `probes/mcp-v2-probes.ts`, and all 6 run artifacts:
  1. **Blocking 1 + Adv 4**: Updated export progression `11 → 16 → 18 ≤ 20` (moving `StartedMcpSurface`, `ServiceMcpStdioOptions`, `ServiceMcpCredentialsFactory` into S4b for zero `private-type-ref`) and locked all 18 vendor-free TypeScript signatures in §3.1.
  2. **Blocking 2**: Fixed OTel premise (`@orpc/opentelemetry@2.0.0-beta.54` declares `instrumentation >= 0.203.0`; NetScript already pins `0.223.2` + `api@^1.9.1` + locked `core@^2.12.1`; `RFC 0013` `#2672` already swaps `@orpc/otel` → `@orpc/opentelemetry` in `tracing-plugin.ts` prior to S3; kept S5 on locked OTel 2.x with `"@opentelemetry/core": "^2.12.1"` in root `deno.json` `catalog` + `packages/telemetry/package.json` + `deno.lock`, verified zero peer warnings in Probe M5).
  3. **Blocking 3 + Adv 6**: Specified single combined exchange deadline (`timeoutMs` admission/unary, rescheduling same timer to `exchangeStartedAt + streamingTimeoutMs` for streaming tools, remaining budget propagation, `504` ratified noting `408` HTTP convention) and added combined-budget unary abort + streaming reschedule tests in Probe M3 (`ok | 6 passed | 0 failed`).
  4. **Blocking 4**: Clarified `output-guard.ts` executes strictly single-pass structural/binary/progress-count/error sanitization (zero double-encoding), labeled `measureActualMcpRepresentation` in Probe M2 as the `#2592` specification oracle, and made `middleapi/orpc#2592` a hard `0.1.0` `main` merge blocker for S3.
  5. **Blocking 5 + Adv 1**: Split `ServiceMcpMount` into sync `validateSync` (in `build()` before `installAuth()`/`pipelineConfig()`, returning live `isMcpAnonymousPath`) + async `bindRuntime` + Hono-injected `handleHttp({ request, createHandlerContext })` + non-HTTP `db` auto-injection / explicit `options.context` / fail-closed `MCP_NON_HTTP_CONTEXT_REQUIRED`, adapted from `StreamProxyMount`'s port-isolation pattern; gated Row 5 `mcpAnonymousPaths` strictly by `isMcpExchangeForService(serviceId)` ALS scope and verified all cases in Probe M2.
  6. **Blocking 6 + Adv 2, 3, 5**: Applied zero-F-16-growth paths (`contracts/src/mcp/mod.ts`, `telemetry/src/orpc/{mcp-mod,mcp-attributes,mcp-telemetry-plugin}.ts`, `service/src/mcp/mount.ts`), completed S0–S6 inventories (`10 / 12 / 2 / 15 / 9 / 10 / 12 / 8 / 5`), replaced `docs/site/content/guides/` with real `docs/site/services-sdk/mcp.md` + `docs/site/ai/mcp.md`, added `docs/site/reference/{contracts,telemetry,service}/index.md` + `docs:exports-drift` + `deps:check` + root `deno.json`/`deno.lock`/`package.json` files, fixed stale `service-listener.ts:131` & `service-builder-impl.ts:744-801` citations, and explained `#2714`.
- Verified probes after remediation: `deno lint --no-config` (`Checked 2 files`), `deno check` on both probes, `deno test --unstable-no-legacy-abort` (`ok | 6 passed | 0 failed`), and default-abort `deno test` (`ok | 6 passed | 0 failed`) with zero OTel peer warnings; pushed `8cab9fcb22a4c978543cf05645e0e7dd6ea1dd4f` and launched `antigravity` / `gemini-4-hydrogen` (`xhigh`) confirmation R1/3.

### 2026-12-04 — Hydrogen Confirmation R1 (`8cab9fcb2` → `FAIL_PLAN`) & Remediation
- Hydrogen R1 verified all Fable 5.2 closures, commands, `deps:check`, and `docs:exports-drift`, and surfaced **3 mechanical slice-gate / F-16 items**:
  1. Reconciled `.llm/tools/run-deno-doc-lint.ts` per-entrypoint checks across S1, S3, S4b, S4c: structuralized `createServiceMcpStdioServer` (`service: Readonly<{ readonly name: string; readonly mcp?: StartedMcpSurface; stop(): Promise<void> }>`) so standalone `./src/mcp/mod.ts` exits `0`, recorded S1 & S4b cross-subpath single-EP `mod.ts` `private-type-ref` dispositions (`contracts-mcp-cross-subpath-type-ref-2712`, `service-mcp-cross-subpath-type-ref-2712`) in `.llm/harness/debt/arch-debt.md` matching `sdk-in-process-transport-type-closure-451`, and gated S4b/S4c on `run-deno-doc-lint.ts` JSON (`combinedExitCode === 0`, `summary.totalErrors === 0`, `combinedPrivateTypeRef === 0`, `entrypointExitCodes["./src/mcp/mod.ts"] === 0`) + `publish:dry-run` (exit `0`).
  2. Moved HTTP internals into `packages/service/src/mcp/http/{handler.ts,guards.ts,exchange-auth.ts}` (`3 ≤ 12`), capping `packages/service/src/mcp/` at **`11 ≤ 12`** immediate children (`S3`: 6 → `S4a`: 7 → `S4b`: 9 → `S4c`: 11).
  3. Added `docs/site/reference/telemetry/index.md` + `deno task docs:exports-drift` to Slice S5 (**9 files**; `telemetry` uses `symbolCoverage.mode === 'complete'`), bringing slice counts to `10 / 13 / 2 / 15 / 9 / 11 / 12 / 9 / 5`.
- Next: verify probes + local gates + real 18-export S4c miniature under `.llm/tools/run-deno-doc-lint.ts` and `deno publish --dry-run`, commit & push, post PR `#2719` update, and launch `antigravity` / `gemini-4-hydrogen` (`xhigh`) confirmation R2/3.

### 2026-12-04 — Hydrogen Confirmation R2 (`984505ecd` → `PASS_PLAN`)
- `antigravity` / `gemini-4-hydrogen` (`xhigh`) returned `PASS_PLAN` with `0` blocking findings; status comment posted on PR `#2719`. Non-blocking S1 note: `./streams.ts` also re-exports `NetScriptProcedureMeta`, so the S1 `contracts-mcp-cross-subpath-type-ref-2712` debt entry should name standalone `./streams.ts` next to `./mod.ts` if it emits a cross-subpath `private-type-ref`.

### 2026-12-05 — Upstream replies & owner amendment of `D3` / `D4`
- `middleapi/orpc#2592` closed **not planned** by the maintainer. Re-checked point 3 on SDK `2.4.0`: the server already returns `isError: true` ("Output validation error"), so the report's claim was wrong. Owner approved a short acknowledgement and the close (posted 2026-12-05).
- `middleapi/orpc#2593` **fixed** upstream in middleapi/orpc#2594 (peers `@opentelemetry/api >=1.10.0`, `@opentelemetry/instrumentation >=0.302.0`; not yet published, latest beta is still `2.0.0-beta.54`).
- `modelcontextprotocol/typescript-sdk#3276` re-confirmed with a standalone runtime repro on `@modelcontextprotocol/server@2.4.0` (`close-resolved → tool-ran → 200`). Only a community volunteer has replied; a T3 scheduled task checks every 12 h for a maintainer answer.
- Owner decisions: (1) `D3` amended — final `B5` caps via a NetScript `server.registerTool` wrapper (`installResultCaps` in `output-guard.ts`, installed by `registrar.ts`; one `JSON.stringify` per call); #2592 is no longer a blocker. (2) `D4` amended — workspace OTel pins move first in [#2832](https://github.com/rickylabs/netscript/issues/2832); S5 depends on it.
- Added Probe M7 `probes/mcp-register-tool-cap-probe.ts` (`5 passed | 0 failed`): under-cap passthrough with 1 stringify, `maxResultBytes` on the text copy with 0 stringify, `maxWireResultBytes` on the final result, `isError` envelope passing SDK output validation, per-message and cumulative progress caps closing the source iterator, and a no-wrapper control.
- Revised `rfcs/0016-orpc-v2-auto-mcp.md` (status, D3/D4, problems 5 and 7, §4.3 pipeline, §5, §6, probe table, §9, S0/S2/S3/S4c/S5, drawbacks, alternatives, breaking changes, unresolved questions) and plan/supervisor/context-pack/research/drift. S0 is now 11 files.

### 2026-12-05 — Hydrogen Confirmation R3 (`e34891569` → `PASS_PLAN`)
- Antigravity quota exhausted, so the owner routed this round to Hydrogen on the GitHub Copilot provider. Verdict `PASS_PLAN`, `0` blocking findings. The reviewer re-read `@orpc/mcp@2.0.0-beta.54` and SDK `2.4.0` source and confirmed the wrapper sees the final `CallToolResult`, the ctx spread keeps every `mcpReq` field, and the `isError` envelope skips output validation.
- Advisories applied: stale OTel parenthetical in this worklog's design summary; Probe M7 added to the RFC §8 and context-pack command lists and the RFC problem-statement probe list; `research.md` empty-iterator line now carries the SDK `2.4.0` correction; S3 rows (RFC + plan) now require a per-tool `mcpMeta({ maxResultBytes })` lookup by tool name and progress-overflow tests under both `responseMode: 'json'` and `'auto'` (SSE).
- Hydrogen round count on this RFC: R2 (Antigravity) + R3 (Copilot) = 2 of max 3.

