# RFC 0017 · S1b · #2805 · 2026-12-16

## Local stack and scope

`feat/fresh3-s1b-local` starts at S1a `78791d87fc99ffa98bfbf4e2556ac4ed44437ea0`.
The implementation is `766db64a5350dec0a70980cee4c14b6c4fca25f4`, with exactly that one parent.
The next commit records evidence only. Both `git ls-remote` and the draft PR #2990 showed
`next-fresh3` still on S1a during this work. No S1a corrections, remote writes, CI changes,
release edits, Docker, benchmark runs or CLI E2E. No merge-readiness verdict.

- An App registers method tables in a rou3 trie. Path specificity precedes method selection.
  Test both registration orders and ensure a broader POST cannot capture the GET-only static
  path. Check 405 Allow, implicit and explicit HEAD, named catch-alls, optional and constrained
  segments, one decode, malformed escapes, prefix siblings and a guard on a twice-mounted route.
- Request state is allocated by the root. Tests interleave requests at a barrier, replace the
  whole state with `next(state)`, unwind and reject a second dispatch. They also verify the
  host receiver for `waitUntil`, runtime metadata, redirect handling and cancellation.
- Sync pages and layouts use Preact's component lifecycle. A direct hook probe failed when the
  page was eagerly called. The regression now uses hooks inside both a page and its layout.
  Declare promise-returning default exports and layouts as async. Legacy `page(ctx)` also
  accepts a callback returning a promise. Synchronous hooks belong in synchronous components.
- Full HTML uses a buffered or streaming Preact renderer. The request-local hook store and
  component provider isolate render metadata. Tests cover titles, island props, independent
  asset maps, one-pass full fallback, outermost partial slicing, unsafe names, live event and
  signal bindings, script escaping and a render suspended while another finishes.

## Measured drift

- The RFC lists 15 files. The implementation changes 24. The concrete `src/runtime/components.ts`
  replaces the forbidden nested `mod.ts`. Regenerating CLI assets produced no diff because all
  three package subpaths stayed stable. Added ten paths beyond the remaining 14 — the member
  manifest for vendor inclusion and script gates, two type files, three isolated vendor files,
  a rendering test, README, upstream ledger and architecture note. This run log makes 25.
- Deno doc JSON counts seven root values, sixteen contracts in `./types` and three HTTP errors.
  Consumers of the S1a draft should move type imports to `@netscript/fresh-runtime/types`.
  At 26 public names the package also documents Archetype #3. No new root or dependency.
- Service moved to `npm:rou3@^1.0.0` in #2768. Both member manifests and the locked resolution
  are checked. The matcher test runs the actual 1.0.0 module. Keep the Service conformance
  test and distinguish direct and transitive owners in #2806. Preact's scoped compatibility
  renderer works with the inherited Preact 11 graph. Neither lock, catalog nor Fresh 2 changed.
- No CLI edits to reconcile here. Regenerate the MCP corpus from the combined graph when the
  integration branch also carries the Drizzle lane.

## Pinned upstream evidence

The checker authenticates the alpha before extracting any code. The download and offline copy
matched the full SHA-512 in `UPSTREAM.md` and SHA-1 `a4be7d67f3d2cb7c0bce41d193372c543e361642`.
Both runs verified the Fresh and devalue notices and produced the same ten-group JSON report,
SHA-256 `2edfc6340f68fb7877a8f284e48aa94796ca8ff7c67a5b7c3970f1ecef649c26`. The packed
notice test also verified Preact's license. A corrupt archive is rejected before tar.

The devalue port splits the 583-line upstream `uneval.js` into graph and expression modules.
Compared with the verified archive, 21 ordinary values serialized identically, including shared
objects, cycles, sparse arrays, dates, URLs, maps, sets, bigint, negative zero and script text.
One intentional semantic patch addresses a reproduced upstream failure. With two event entries
sharing one factory result and its signal, the alpha emits an invocation equivalent to
`(function(a,b){…}(signal(42), makeClick(a)))`. Executing that module raised
`ReferenceError: a is not defined`. Shared reducer expressions now run inside the generated
function in child-first order. The test executes the module with local data URL fixtures and
asserts that both events use one handler and that its captured signal is the revived instance.

## Validation on the implementation SHA

Deno 2.9.8, Linux x86_64. The following focused checks exited 0.

- Member `check`, `lint`, `fmt:check`, `test`, full-surface `doc-lint` and local
  `publish:dry-run`. No publication or slow-type exemption. The package imports and serves an
  in-memory page under `deno run --frozen --no-prompt` without granting permissions.
- The RFC's two test files passed 19 tests. The full package passed 34. The frozen structured
  test wrapper passed 37, including the existing Fresh root surface freeze and package manifest
  and the Service contract procedure index conformance test. No skips. The check, lint and
  format wrappers selected 17 TypeScript files without errors. The member tasks cover JS too.
- `docs:jsdoc-examples:test` passed 27 and `docs:snippets:test` passed 33.
- `check:mcp-export-corpus` confirmed 47 packages, 388 subpaths and 11,728 symbols. The
  corpus SHA-256 is `3ec21404fa0b6d9987ed808142a8a8e5474182fed48250bd3881f87cef5a1c79`.
  `docs:snippets` checked 36 site fences. JSDoc compiled 790 examples without a failure.
  The README ratchet checked 146 fences and retained five existing type diagnostics in four
  other READMEs (MySQL adapter, SDK, Service twice and auth plugin). The three runtime fences passed.

Local JSON receipts are in `.llm/tmp/gate-receipts/fresh3-s1b-766db64a5/`. Verified that
`gitHead` and `actualGitHead` both equal the implementation SHA above.

| Command | Exit | Request SHA-256 |
| --- | ---: | --- |
| `deno task quality:gate` | 0 | `6e320eb35d69144a12bc53b6896d1f5b3b546893b961e3691a765effcb16481b` |
| `deno task check:assets-barrel` | 0 | `c5dae1fc4eff13a31725543716ed04fd119dc4c113f9c5e1055985a71d4213e1` |
| `deno task docs:jsdoc-examples` | 0 | `5a54e777739c997c5fb74dee04a0bcd98c4d2c3ea67d888b6da7396652f4f345` |
| `deno task docs:readme-fences` | 0 | `7a7ecbf36ad13feddd3443de104aeb124100c575deaeac8bde41ae199b9ea0db` |

## Additional diagnostics and remaining scope

- `deno task doc:lint --root packages/fresh-runtime --pretty` exits 1. The combined report has
  zero diagnostics, as does `deno doc --lint` over all three entrypoints. The wrapper separately
  lints the root in isolation, where Deno reports eight private-type references to seven types
  exported by `./types`. Re-exporting those seven directly would expose ten more references to
  their dependencies. Retain the dedicated type entrypoint and seven root values. No wrapper,
  symbol limit, type check or lint rule changed. The JSR audit exits 0 with one warning from
  matching Deno's “Checking for slow types” progress banner. The raw dry run passes.
- `docs:readme:check packages/fresh-runtime/README.md` passed. The optional repository-wide
  invocation exits 1 because the unchanged bench README lacks an Install section. The README
  compiler uses consumer settings. An extra `deno eval --check` experiment under the root's
  declaration-emission settings rejected inferred exports in the S1a quick start. Authors
  publishing their own packages with isolated declarations must annotate those exports.
- S1c #2806 owns Vite, Nitro, the generated manifest and the client base. S2 #2807 must still
  prove late Suspense head reconciliation, real host abort behavior, hydration and navigation.
  Preserve the website's pre-hydration focus, node identity, SO-10480 and selection [3, 6]
  negative control. The current navigation accessor is idle during SSR. No build-only hydration
  workaround. Keep S4's catalog and consumer switch atomic. Static-only website output belongs
  at the separate output boundary. S7 remains limited to the RFC 0010 Vite seam.
