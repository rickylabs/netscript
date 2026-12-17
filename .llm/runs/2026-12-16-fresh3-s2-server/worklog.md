# RFC 0017 S2 server corrections

The server portion of #2807 starts at `2584589c4a92f3b2ef764de209b3a59dc86afcd8`.
The implementation is `85e38fa876b1b9749a07eb697e03ffc4860222af`. It changes ten
runtime, test and attribution paths. Client navigation and the S1b base refresh travel separately.

## Reproduction and controls

All five original counterexamples failed before the patch. A suspended island poisoned a sibling
region, a retry falsely rejected the feed as a duplicate, a rejected boundary discarded healthy
boot data, a script literal truncated a deferred chunk, and a custom head contribution left stale
metadata in the shell. A second red control put a component between a region and a suspended
descendant. The pinned renderer returned the surrounding elements twice. The server now pairs the
renderer’s recovery targets with the enclosing boundary and restores the binding counts before
the fallback. A subsequent retry preserves the original fallback. See the exact tests in
`tests/streaming-concurrency_test.ts` and the upstream ledger for the two Preact internals used.

The real Chromium fixture in `render-single-pass_test.ts` checks both controls after the swap.
A click increments each counter once. The region name remains unique and the head has one title
and one description. Two concurrent requests, disconnects, cancellation, genuine duplicate names,
fatal shell failures, a false partial header and errors reported by a recovered boundary are covered.
The first test draft created a thirteenth child under tests. I moved the cases to the existing
stream suite to meet the directory contract without changing the limit.

## Validation

Deno 2.9.8. The structured check, lint, and format wrappers selected 53 TypeScript files with
zero findings. The structured frozen member run passed 57 tests with no skips. Combined
entrypoint doc lint and the package publish dry run passed. The dynamic Vite resolver warning
and the separate per-entrypoint private references remain S1c concerns. There was no publication.

Verified both receipt SHAs and recomputed the canonical gate request digests at the implementation.

| Gate | SHA-256 |
| --- | --- |
| quality-gate | a2dc364b6b38747454ba269ebd90b0871471570564889ded6cb9390ca5122098 |
| assets-barrel | 6bf028f5cb6068e790e488a1609c79a72272dbc35b7e1fc2127c63350e83eddb |
