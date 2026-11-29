# Context Pack — plan-rfc-orpc-v2-tanstack-query-ssr-2713--rfc

- **Issue:** `#2713` (`rfc: TanStack Query v2 SSR hydration and streamed queries for @netscript/sdk and @netscript/fresh`)
- **Branch:** `docs/rfc-orpc-v2-tanstack-query-ssr` (based on `origin/main` `80c45587c8431a54af0e792d9d9c8857f1883754`)
- **Primary Deliverable:** `rfcs/0000-orpc-v2-tanstack-query-ssr.md`
- **Current Phase:** RFC draft & provenance committed; opening Draft PR (`Refs #2713`) and running independent separate-session DESIGN-EVAL (`gpt-6.2-sol` `xhigh`).

## Key Verified Evidence

- Empirical probes (`probes/v2-tanstack-query-ssr-probes.ts`): **13/13 PASS** (`157ms`, `--no-lock --no-config -A`, zero sanitizer leaks, zero workspace edits).
- Cited-path verification on `rfcs/0000-orpc-v2-tanstack-query-ssr.md`: **39/39 paths verified, 0 missing**.
- Provenance files: `supervisor.md`, `research.md`, `plan.md`, `worklog.md`, `drift.md`, `context-pack.md`, `probes/v2-tanstack-query-ssr-probes.ts`.

## Locked Architectural Summary

1. **Codec-tagged `DehydratedState` (`codec?: 'orpc-rpc-json-v2'`)** unifying `<QueryHydrationScript>` JSON and real Fresh 2.3.3 `jsonify` (`boot()` + `?fresh-partial=true` `__FRSH_STATE_*`) without silent mismatch corruption or double-deserialization.
2. **Pure Web-Platform `createSsrQueryClient` / `withSsrQueryClient`** + Preact `QueryClientContext` inheritance in `<QueryIsland>` + split render/effect `<HydrationBoundary>` + two-stage `getIslandQueryClient()` SSR fail-closed hardening (warn `0.0.11`, throw `0.1.0`).
3. **Package-owned SDK options** (`prefix`, `ssrStreaming: 'auto' | 'server' | 'client' | false`, `serializer?: QueryDataSerializerOptions`, `hydration?: boolean | QueryDataSerializerOptions`) wrapping `StreamQuerySSRUtilsPlugin`, `createHydrationOptions`, and `createStructuralSharing` with zero `@orpc/*` public re-exports and v2-updated `wrapContributionAwareUtils`.
4. **Generic `TQueryKey` widening on `IslandQueryOptions`** fixing `#1245` / `ServiceQueryUtils` / DataTag-branded oRPC v2 compatibility.
5. **Two-phase 5-slice delivery:** Phase A (`0.0.11` on `^1.16.6`: S1 SDK prep, S2 Fresh SSR lifecycle & leak fix) → Phase B (`chore/orpc-v2-shadow` → `0.1.0` gated on BOTH oRPC v2 GA AND Prisma ORM 8 `#313`: S3 SDK v2 hydration/streaming, S4 Fresh codec hydration & strict SSR guard, S5 RFC 0011/0012/0010/`#2618` integration, CLI templates & docs).
