# Drift Log — plan-rfc-orpc-v2-tanstack-query-ssr-2713--rfc

Append-only record of material deviations from initial assumptions, issue descriptions, or defaults.

## 2026-11-29 — Owner Model Authorization Override (`lane-policy.md`)

- **Severity:** minor (authorized override)
- **What changed:** Owner explicitly authorized running this RFC & follow-up lane on **Neon** (`providerInstanceId: "antigravity"`, `model: "gemini-4-neon"`, `options: { "thought_level": "xhigh" }`) via T3 `t3_thread_launch`, overriding the default `lane-policy.md` Plan row.
- **Guardrail preserved:** Evaluator independence remains mandatory (separate-session evaluation on Codex `gpt-6.2-sol` `xhigh` or Claude `claude-fable-5-2` `xhigh`).

## 2026-11-29 — Empirical Correction of Issue #2713 Premises (Measured Reality)

- **Severity:** significant (design-shaping empirical findings)
- **Finding 1 (`streamedOptions` vs `liveOptions` on SSR):** Issue #2713 summarized `StreamQuerySSRUtilsPlugin` as settling both `streamedOptions` and `liveOptions` "on the first received chunk during SSR". Source inspection (`@orpc/tanstack-query@2.0.0-beta.53/dist/stream-query.js:21-25`) and Probe P2a prove an asymmetry: `liveOptions` awaits and caches chunk #1 (closing via `break` → `return()` and throwing `TypeError` on 0-chunk iterators), whereas `streamedOptions` settles **on stream connection with `[]` (0 chunks pulled!)** and calls `.return()` immediately.
- **Finding 2 (Fresh 2.3.3 island props vs `<QueryHydrationScript>`):** Issue #2713 described Fresh island hydration as "plain JSON only". Source inspection (`@fresh/core@2.3.3/src/jsonify/stringify.ts`) and Probes P1a/P1b/P1e prove Fresh 2.3.3 island props ALREADY natively serialize `Date`, `BigInt`, `Set`, `Map`, `URL`, `NaN`, `Infinity`, and `undefined` via `jsonify`, **while** stripping custom class prototypes, degrading `Error`/`Promise` to `{}`, and failing on `<QueryHydrationScript>` (`JSON.stringify` throws on `BigInt` and degrades all non-JSON types). `createHydrationOptions({ serializer: new RPCJsonSerializer() })` unifies BOTH channels and adds custom handler support, but raw `createHydrationOptions()` introduces a silent mismatch-corruption bug (Probe P1c) requiring an explicit `codec: 'orpc-rpc-json-v2'` tag on `DehydratedState`.
- **Finding 3 (Active Fresh 2.3.3 SSR singleton leak today):** `packages/fresh/src/application/query/query-client.ts:9-12` claimed Fresh islands do not server-render through `getIslandQueryClient()`. Source inspection of `@fresh/core@2.3.3/src/runtime/server/preact_hooks.ts:303` and Probe P5a prove Fresh 2.3.3 DOES server-render islands, meaning `<QueryIsland>` currently leaks cached data across concurrent SSR requests via the module-scoped singleton. Fixing this is elevated into Phase A (`0.0.11`) without waiting for oRPC v2.
- **Finding 4 (Contravariant `DataTag` queryKey typing):** `IslandQueryOptions` cannot merely change `queryFn` to `(ctx: { queryKey: readonly unknown[] }) => ...`; upstream `@orpc/tanstack-query` brands `queryKey` with `DataTag<QueryKey, TOutput, TError>`, requiring a 4th defaulted generic `TQueryKey extends QueryKey = QueryKey` on `IslandQueryOptions` (Probe P6).
