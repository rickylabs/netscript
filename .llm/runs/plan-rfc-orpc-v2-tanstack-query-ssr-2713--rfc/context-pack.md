# Context Pack — plan-rfc-orpc-v2-tanstack-query-ssr-2713--rfc

- **Issue:** `#2713` (`rfc: TanStack Query v2 SSR hydration and streamed queries for @netscript/sdk and @netscript/fresh`)
- **PR:** `https://github.com/rickylabs/netscript/pull/2720` (Draft, `Refs #2713`)
- **Branch:** `docs/rfc-orpc-v2-tanstack-query-ssr` (synced with `origin/main` `f9617dd7ae5262bf877618db98cf107e13e90e4a`)
- **Primary Deliverable:** `rfcs/0000-orpc-v2-tanstack-query-ssr.md`
- **Current Phase:** Round 4 DESIGN-EVAL (`CHANGES_REQUESTED`, 4 surgical items; Research, Deferred Scope, & JSR surface scan PASS) fully remediated with empirical verification; launching independent Round 5 DESIGN-EVAL (`gpt-6.2-sol` `xhigh`).

## Key Verified Evidence

- Version-selectable GA drift probe suite (`probes/run-ga-drift.ts --orpc-version 2.0.0-beta.53` executing `probes/v2-tanstack-query-ssr-probes.ts` via `probes/orpc-v2-import-map.json`): **17/17 PASS (`318ms`)** under explicit `--sanitize-ops --sanitize-resources`, zero leaks, zero leftover temp maps (even on failing child runs), zero workspace edits.
- Executable F-7 diagnostic-identity gate (`probes/check-doc-lint-identities.ts`): positive self-diff + `--standalone-zero ./src/client/mod.ts` exited `0` on `packages/sdk`; shrunk-baseline negative control exited `1` surfacing the exact newly-introduced `[private-type-ref]` identity.
- Literal §3.1, §4.1, §4.2 standalone `deno doc --lint`: **0 diagnostics** across all excerpts; `deno check --no-lock` passes on explicit delegation adapter, real `@orpc/tanstack-query@2.0.0-beta.53` consumer, AND 5 negative `@ts-expect-error` callback controls (`queryKey: string`, `client: number`, `signal: string`, tuple mismatch, `pageParam: string`).
- Provenance files: `supervisor.md`, `research.md`, `plan.md`, `worklog.md`, `drift.md`, `context-pack.md`, `plan-eval.md`, `probes/{orpc-v2-import-map.json,run-ga-drift.ts,check-doc-lint-identities.ts,v2-tanstack-query-ssr-probes.ts}`.

## Locked Architectural Summary (Post-Round-4 Remediation)

1. **Strict F-5/F-7/F-16 Zero-Growth Subpaths + Executable Identity Gate:** Existing barrels stay at **+0 growth** (`server: 20`, `query: 50`, `query-client: 39`); new subpaths `@netscript/fresh/query/ssr` (5→7 exports, `_internal.ts` registry) and `@netscript/sdk/query-client/hydration` (6 exports, `packages/sdk/src/internal/query-client-hydration-registry.ts`) pass standalone `deno doc --lint` with **0 diagnostics**; existing barrels use inline structural shapes (§4.2 code & prose aligned) verified by `probes/check-doc-lint-identities.ts`.
2. **Type-safe `SsrQueryClient` & explicit delegation adapter:** Generic `TQueryKey extends readonly unknown[]` + structurally bounded `TClient` (zero `never` callback parameters), implemented via explicit delegation adapter over private guarded TanStack `QueryClient` (zero `TS2322`, zero `Object.assign`), with microtask-invocation abort guard, reentrant `dispose()`, and honest client-observable vs server-owned HTTP cleanup boundary (Probe P5c).
3. **Unified canonical mutation-fingerprint deduplication:** Single module-scoped bounded LRU/FIFO `WeakMap<IslandQueryClient, Set<string>>` (`cap = 64`, O(1) skip when `mutations.length === 0`, canonical normalized mutations JSON with BigInt replacer) deduplicates BOTH newly deserialized direct-state clones (`A1 → B → A2`) AND script-tag revisits (`A → B → A`) while retained within the 64-entry window and hydrates `clientB` once on client switch (Probe P5d + S2/S4 `query-hydration-boundary_browser.ts`).
4. **Complete S2/S3 slice boundaries & `0.1.0` roadmap gate:** S2 & S3 include internal registration files, CLI dependency-closure, generated-carrier/MCP asset parity (`netscript-web-runtime-closure_test.ts`, `dependency-closure-verifier_test.ts`, `deno-agent-docs-generator_test.ts`, `embedded-export-surface-corpus_test.ts`, `check:mcp-export-corpus`, `check:assets-barrel`), and `deno task e2e:cli run scaffold.runtime --cleanup --format pretty`. Phase B `0.1.0` `main` merge stays strictly gated on **BOTH oRPC v2 GA AND Prisma ORM 8 stable + `#313`**.
