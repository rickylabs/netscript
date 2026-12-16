# RFC 0017 · S1c · #2806 · 2026-12-16

## Local stack

The implementation on `feat/fresh3-s1c-local` is
`c1f0e69d65127ba4ba975b0e579eb80bb706aa37`. The subsequent commit records evidence only.
From S1b `b7a09ffa1731cf63f1578976d6864d42819f1a4a` the first two commits are the parent's
corrections, applied in order by fast-forward cherry-pick with their original identities.

1. `bb8dd83eb6997357ea14bb065d8a9dc4f23a21a9` adds the missing optional Preact SSR peer
   and one generated workspace dependency in the root and Fresh UI locks. Keep rendering
   through `preact/compat/server`. Direct renderer functions bind the legacy peer in this graph.
2. `332995ebb926c9ab660c3ed52e691416b0c1fb8a` adds the same dependency line to the
   desktop-native and expo-streams reference locks. S1c introduces no further lock changes.

The S1c implementation changes the RFC's 22 base files and two required companion files.
`UPSTREAM.md` records the port. `doctrine-shape_test.ts` retains the original checks and
asserts the expanded exact export map, tarball declarations and build dependencies. This
worklog makes 25 paths relative to the corrected base. No new debt entry. No change to the
seven root values, the 16 contracts under `./types`, the Fresh 2 catalog or its peers.
Regenerate the CLI agent docs and MCP corpus after integration with Drizzle and reconcile
the four corrected lock workspace sections if both lanes touch them.

`git ls-remote origin refs/heads/next-fresh3` returned
`78791d87fc99ffa98bfbf4e2556ac4ed44437ea0` before and after implementation. No push or PR
edits. The parent's check snapshot for draft #2990 was one Figma success and ten skips.
It provides no CI evidence for these local commits. No Docker, shared benchmark, CLI runtime
E2E, release work or merge-readiness assessment.

## Build evidence

- Vite 8.4.1 compiles the browser, SSR and Nitro 3.0.261103-rc environments. The test fixture
  exercises both hosts from TSX files, grouped islands, an additional route root, a catch-all,
  a dynamic parameter, middleware, a layout, CSS, entry.client, entry.server and a Nitro
  server directory. Tests import the emitted SSR chunk, fetch pages and verify all five
  client asset references. The settings fixture exports only resource identity, enabled
  state and plugin keys. Its credential sentinel is absent from the SSR and client outputs.
- The Vite manifest stays at `.output/public/.vite/manifest.json` with the boot entry named
  `fresh.boot`. External file keys, sources and import edges use output paths to avoid leaking
  the build machine's directory structure. The tests also check Nitro's `serverEntry`.
  A late notice write initially passed file comparisons while the HTTP request returned 404.
  Writing before Nitro indexes the public directory fixed that failure.
- Copied each standalone output away from source. On loopback with an ephemeral port, Deno
  2.9.8 with `--unstable-no-legacy-abort` and Node 24.20.0 each served the SSR island
  `Value 42`, imported JS assets, the custom `/api/demo` route and the public notice. Stopped
  both hosts. The package notice, `.output/THIRD_PARTY_NOTICES.md` and
  `.output/public/THIRD_PARTY_NOTICES.txt` all have SHA-256
  `0b59d66944c24ba45bd5c41f70bc325e283d88aa7baf377607ac4d91083de10c`. The tarball test
  separately authenticates the three individual license texts.
- Unpacked `deno pack` outside the workspace and used a Deno import map for the package and
  its cached npm dependencies. A generated-server-only dependency initially remained an
  unresolved npm URL. Loading the internal server entry from the build plugin materializes
  that graph. The isolated Vite builder and `vite build --configLoader native` both built
  and served the island through the generated Fetch handler. Default config bundling also
  exited 0 but warned about the mapped plugin specifier before Deno resolved it. This
  was an offline consumer exercise with a populated cache, not a cold registry install.
- All eleven JS and declaration targets are in the tarball. All 23 relative declaration
  references resolve. A fixture re-exporting all eleven subpaths and the generated
  `.fresh/types/routes/$index.ts` passed Deno checks against the workspace and an extracted
  package using npm resolution and isolated declarations. The companion also passed
  TypeScript 5.9.3 strict declaration checking. Pointing Deno directly at a loose tarball
  declaration produced 16 missing exports because its relative JS imports bypass npm type
  resolution. Applying an external config to workspace source also lost the root catalog.
  Use the workspace config for source and the package export map for npm consumers.
- An anonymous default function followed by a same-line declaration exposed a missing
  statement terminator in the SSR transform. The test executes the transformed module and
  verifies aliases, Unicode offsets and erased types. Negative controls also reject wildcard
  exports, shadowed route patterns, and client imports of the internal server or rou3 even
  when unused. The browser graph test checks all five browser-safe entrypoints.
- The pinned upstream checker reauthenticated the archive and two embedded licenses. Its
  existing ten server, runtime and vendor groups produced SHA-256
  `fedac8dc7ad7a9a6856727f9e78d7f01409c7db4736c562ab0dfabd36936c889` after the parent
  renderer correction. The S1c build and client sources have separate ledger entries.

## Dependency evidence and drift

The historical Service split in the RFC predates #2768. Frozen `deno info --json` reports
the entire workspace npm inventory even when an entrypoint cannot reach a package. Tests
resolve direct code edges through redirects, walk the reachable npm dependency graph and
separately verify the owners in the inventory.

| Owner | Resolved rou3 | Evidence |
| --- | --- | --- |
| Service | 1.0.0 | Direct imports in contract-procedure-index and stream-endpoint-policy |
| @orpc/openapi 1.17.3 | 0.7.12 | Reachable only through Service among the three inspected entries |
| better-call 1.4.6 | 0.9.2 | Isolated auth owner in the inventory |
| Fresh runtime and Vite server entry | 1.0.0 | App matcher, no reachable older version |
| Nitro 3.0.261103-rc and h3 2.1.1 | 1.0.0 | Transitive build edges |

Both a synthetic 0.11.0 row and a second binding on better-call fail the graph assertions.
The targeted catalog scan for Nitro, Rolldown, Prefresh, magic-string and srvx exited 0.
Seven existing inline dependency warnings remain in this package, including the parent's
explicit renderer peer. Dependency and quality gates passed with the unchanged Fresh 2 graph.

## Validation at the implementation SHA

The member tasks `check`, `lint`, `fmt:check`, `test`, `doc-lint` and `publish:dry-run` exited
0 without a slow-type waiver. The check, lint and format wrappers selected 36 TypeScript
files. The member lint and format tasks covered 39 files including JS. Test counts overlap.

- Member suite passed 42. The doctrine, rou3 graph, specificity and Service conformance
  invocation passed 28. The structured frozen suite passed 47 with no skips, including
  the Fresh 2 root freeze and package manifest, Service conformance and scaffold catalog.
- Fresh UI's frozen check selected 487 files in five batches. No failed batches.
- CLI assets and MCP corpus regenerated and verified. The corpus contains 47 packages,
  396 subpaths and 11,752 symbols, up eight subpaths and 24 symbols from S1b. SHA-256
  `d54b18b7149b6ef297318d964babb77c7e64b5b9dd7b2e61973e3bdcf8fb53f3`.
- JSDoc and snippets tool tests passed 27 and 33 respectively. JSDoc compiled 790 examples.
  Site snippets checked 36 fences. The package README standard passed. The README ratchet
  passed 146 checked fences with the existing five type errors in four other READMEs.

Local JSON receipts are under `.llm/tmp/gate-receipts/fresh3-s1c-c1f0e69d6/`.
Each receipt's `gitHead` and `actualGitHead` match the implementation SHA. Each reports PASS.

| Command | Exit | Request SHA-256 |
| --- | ---: | --- |
| `deno task quality:gate` | 0 | `22a7cee36175e0ec11ad35b7f17b1f0bbcdeb9a4852b4b0f46a3a4f6f54246ca` |
| `deno task check:assets-barrel` | 0 | `8b6d3a0c1adf3f9d47de555e5cc1e44d2d47f5db84abe08e7d681ae2b31f1178` |
| `deno task deps:check` | 0 | `58d34d18e6dd1031318b9bef872d6c44da96faa735139eeb219fd836664fb9b0` |
| `deno task docs:jsdoc-examples` | 0 | `0f7b8f54f887138435090c4f1fd51f93b98e6f697812a9e445f36d1086860271` |
| `deno task docs:readme-fences` | 0 | `62ef200d59724e9d28966ddfc0849cb8a41f4d6b55d7353b9afafe91d43a217f` |

## Separate diagnostics and scope limits

- Combined `deno doc --lint` checked all 11 entrypoints with zero documentation lint errors.
  Deno also printed 88 npm type resolution warnings, 82 in @types/node 26.6.10 and six
  in Vite's CSS preprocessor declarations. The extra `deno task doc:lint --root
  packages/fresh-runtime --pretty` exits 1 despite combined total zero. Linting subpaths
  individually reports 23 private-type references to sibling exports. Root accounts for
  eight, events four, internal/client three, internal/server four, runtime three and vite
  one. No lint rules or public symbol limits changed.
- The JSR audit exits 0 and counts the dry run's “Checking for slow types” progress line
  as one warning. The dry run itself succeeds. Pack reports missing standalone types for
  12 implementation modules outside the public declaration graph.
- The resolver covers JSON imports, exact and prefix mappings, local and file paths and
  materialized npm modules. JSONC, scopes and arbitrary uncached JSR or npm aliases are
  unverified. The client uses bounded Preact render. S2 owns hydration, navigation,
  streaming and real abort behavior. Keep the alpha's pre-hydration input regression
  (same node and focus, lost SO-10480 and selection [3, 6] at 390 and 1440 px) as a
  negative control. No build-time hydration patch. Leave the atomic catalog switch to
  S4, static-only website output to the output boundary and the RFC 0010 host seam to S7.
