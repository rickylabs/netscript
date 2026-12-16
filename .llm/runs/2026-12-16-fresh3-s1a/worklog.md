# RFC 0017 · S1a · #2804 · 2026-12-16

## Scope and starting point

Implementation for #2803 starts at `origin/next` (`e39d5eb60b90d7bbd59422ff5204988584f60179`).
The isolated checkout initially had 11 presentation commits beyond the common ancestor and lacked
one integration commit. Created `next-fresh3` directly from the verified integration tip. No
presentation files, website edits, release bumps, application cutover or Drizzle changes.

Archetype 3 owns the future server lifecycle. This slice ships only stateless definitions, request
and page contracts, and HTTP errors. `createDefine` preserves handler identity and statically
connects method results to page data. No clock, process, server, shared mutable state or scheduling
is involved. The request carries cancellation through `req.signal`. Server dispatch and request
state construction belong to #2805. Nitro lifecycle and drain must stay at the host boundary.

## Drift measured against RFC 0017

| Denominator | RFC base | Actual base | S1a |
| --- | ---: | ---: | ---: |
| Top-level doctrine roots | 38 | 47 | 48 |
| Workspace members, all inside the boundary | 39 | 48 | 49 |
| Publishable members | 37 | 46 | 47 |
| Root npm catalog | 42 | 42 | 47 |

- Recounted with `discoverDoctrineRoots`, `check-root-coverage.ts` and both modes of
  `resolveWorkspaceSurface`. Since #2786, #2829, #2833, #2896, #2921 and #2926 added nine
  members. Doctrine 06's prose still said 45 on the base. The nested CLI E2E member counts only
  in the workspace. Both it and the bench member are private. The existing `packages/*` glob
  discovers the new member once. #2884 moved the lockstep version to 0.0.11.
- #2768 (`17a2d474f`) already moved Service to `npm:rou3@^1.0.0`. Frozen `deno info --json`
  shows the direct Service module at 1.0.0, with 0.7.12 and 0.9.2 also in the npm package map.
  The actual scoped owners both use v1. A separate Deno fixture resolves the RFC's former
  0.7.12/v1 split from two directories, and rejects an unrelated conflict. #2806 must distinguish
  direct imports from transitive packages and keep the Service matcher conformance test.
- A fresh native solve selected Preact 11.3 and moved existing npm peers to Preact 11 and Vite 8.
  Seeded native Deno 2.9.8 resolutions at 11.2.0, retained the RFC range in the manifest and locks,
  and combined only the new dependency closure with the base graph. Rechecked with frozen install
  and Fresh UI's `lock:update` and frozen `check`. After expanding ambiguous dependency names to
  package IDs, every existing npm record, integrity, resolved edge and specifier matched the base
  (736 npm records and 219 specifiers at root, 671 and 171 in Fresh UI). Added 49 and 54 npm
  records respectively, seven new specifiers each. The existing JSR Fresh plugin's Prefresh
  reference now spells out its 2.x range. Its integrity is unchanged. Guard legacy peer bindings
  when refreshing either lock before S4.
- The RFC's 25 files required three more maintained reference files. Frozen Expo failed on a
  missing catalog key and needed the five catalog entries in its isolated config. Expo and the
  prepared desktop fixture each required seven lines of member metadata in their locks. Used
  `deno install --lock=deno.lock --frozen=false --entrypoint stream-react.fixture.ts` in Expo and
  `deno task deps:refresh:desktop-lock`. No change to the scaffold catalog. This log makes 29 files.
- The existing JSDoc cleanup test read USERPROFILE without permission under its own task. It now
  denies environment access even under an all-permissions runner. Cleanup, failure and lock
  refusal remain tested, without adding privileges or changing root tasks.

## Validation

Deno 2.9.8 on Linux. Implementation `3aae6531d`, README completion `de3f596fd`. The commands below
exited 0. The final evidence-only commit changes this log.

- Runtime `check`, `lint`, `fmt:check`, `doc-lint`, and the scoped check/lint/fmt wrappers passed.
  The `doc:lint` wrapper reported zero diagnostics on each entrypoint and all three together.
  `deno publish --dry-run --allow-dirty` listed eight files, including the notices, and passed
  without a slow-type exemption. The JSR audit helper flags the literal Deno progress banner
  “Checking for slow types” as one warning. The raw dry run emitted no slow-type diagnostic.
  `auditFirstPublishPackages` reported zero local violations. No publication or live score check.
- The frozen test wrapper passed 37 tests across the runtime, Fresh root and package manifest,
  doctrine and coverage, scaffold catalog, frozen references and Service matcher. The runtime tests
  extract the actual `deno pack` archive with `tar` and verify the three SHA-256 license digests.
  The root test compares all five Fresh export names and declaration kinds via Deno doc JSON.
  Fresh UI's frozen check covered 487 files. Both standalone runtime and Fresh root tests passed.
- `docs:jsdoc-examples:test` passed 27 and `docs:snippets:test` passed 33. The site compiler
  checked 36 fences. JSDoc checked 789 examples without failures. README compilation checked 145
  fences at its existing ceiling of five type errors across four other READMEs (MySQL adapter,
  SDK, Service twice, auth plugin). Neither runtime example failed.
- The targeted catalog scanner passed with all five RFC prefixes. `check:mcp-export-corpus`
  reported 47 packages, 388 subpaths, 11,731 symbols and SHA-256
  `52e513288f96332dac4786a63950fe08fc919360f213594296dc4d12ec0867b2`.
  The generated CLI entry lists only the three new subpaths. All nine scaffold pins stayed stable.

### Local gate receipts

The following rows summarize `gates:run` receipts for `de3f596fda32ccb92bf3274f50198aada1e932d9`.
The original JSON is local under `.llm/tmp/gate-receipts/fresh3-s1a-*/`. These are command results,
not a merge-readiness verdict.

| Command | Exit | Request SHA-256 |
| --- | ---: | --- |
| `deno task check:assets-barrel` | 0 | `f51b58b7e13d8df4a446f63f4fff2480e9a4325cbbc1fa287ade8ac1d8b50d58` |
| `deno task check:scaffold-versions` | 0 | `f5996ab6127aa5c20a02ac214056be0360b013b882d863f1cc62fd753087d5f7` |
| `deno task deps:check` | 0 | `c9c146dae98b4ef92656eefdc13ec4c5331da24e85ef49ce7310a6c0be33d2ea` |
| `deno task docs:jsdoc-examples` | 0 | `034076fdf16700b0f724f9d0c2f26f07df5f8059dc20a6b377f444faf4eae79d` |
| `deno task docs:readme-fences` | 0 | `df06dd4d20481638c9d128b0d51cae405fa14e13be24661ba7a17f2ba9f20ae2` |
| `deno task quality:gate` | 0 | `a5aa835623fe4b8cc0f9d036be3ed88c3c7cc06982f5d98bdf37b770d552ec16` |

## Integration and next slices

- Drizzle #2984 at `b339b6e74` also touches doctrine 06 and 10 in separate sections. Recount
  members and reconcile root catalog, root and private locks, both reference locks, CLI assets
  and MCP exports when combining changes. Regenerate from the combined graph. Retain both lanes.
- #2805 precedes #2806, then #2807. For #2807 preserve the website study's negative control
  from `netscript-website/runs/2026-12-16-cloudflare/static-results.json`. With external JS held,
  type `SO-10480` and select [3, 6] before first mount. At 390 and 1440 CSS pixels the pinned
  alpha retained field identity and focus but cleared the value and reset selection to [0, 0].
  The experimental build-only hydrate transform preserved both. Assert all four properties plus
  one click after real hydration. Do not ship the transform.
- Keep S4's catalog and consumer switch atomic. The reference page required for release readiness
  is intentionally scheduled for S4d. At the S6a output boundary, use the website as an additional
  static-only acceptance case with prerendered files, a script-free home, functioning islands
  and no server process. Keep this separate from the standalone server checks. S7 proves only
  the RFC 0010 Vite seam. The unshipped host adapter #931 waits for both S4 and S7.
- CI and metadata branch filters omit `next`. Independent implementation evaluation, full CLI
  runtime E2E and merge readiness remain pending. Roll back S1a as a unit before dependent slices
  land. No application migration is required.

## S1a review follow-up for #2804

[Independent evaluation](evaluate.md) returned `FAIL_FIX` on `78791d87f`. F1 affected two
isolated stream consumers that import workspace source. Deno 2.9.8 resolved the runtime's
catalog imports against each consumer's own catalog. Both consumers passed at the base
`e39d5eb60` and failed before type checking on the draft.

Both fixtures now mirror the five runtime requirements already present in the Expo example.
This adds two fixture files to the RFC scope. The runtime manifest test checks all three
catalogs against workspace requirements. The root task, public imports, release pins and
locks stay unchanged. Revert these fixture additions together with the S1a package.

### Reproduction and controls

- Run `deno task check:streams-types` and `deno task --cwd packages/fresh check`.
- Run `deno check --no-lock --config packages/plugin-streams-core/tests/type-fixtures/producer-consumer-deno.json --unstable-kv packages/plugin-streams-core/tests/type-fixtures/producer-consumer_type.ts`.
- Run the frozen test wrapper for the runtime's `doctrine-shape_test.ts` and Fresh's
  `streamdb-headers-contract_test.ts`. The latter also checks three invalid header types.
- Leaving out only `srvx` made both fixture checks fail. Restoring the original producer
  catalog alone failed the new test on `@prefresh/vite` with the producer config path.
  The standalone PostgreSQL normalizer probe passed unchanged on the base and draft.

The corrected snapshots passed both type checks, the Fresh package check and the header
contract tests on S1a and the later local S2 commit `2584589c4`. The S1a selection across
runtime, Fresh, doctrine, root coverage and scaffolding passed 38 tests. These are local
results. The original evaluation applies to the original draft. Independent acceptance
of the corrected commit and full CLI E2E remain open.
