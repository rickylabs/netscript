# Upstream baseline

RFC 0017 fixes the comparison point at
[`@frsh/fresh@3.0.0-alpha.202610031718`](https://registry.npmjs.org/@frsh/fresh/-/fresh-3.0.0-alpha.202610031718.tgz).
The npm tarball has SHA-1 `a4be7d67f3d2cb7c0bce41d193372c543e361642` and integrity

```text
sha512-0rPflVXbtmTYGBmGdZKf5ob8Oi4ZjCyS3pVnCBPmmiDI/ZLGZmwiZ3/fUjebrIVZ1gkRVEwb42zCMUBT8u9t2w==
```

Use the archive for comparison only. NetScript owns this package and its lifecycle. No upstream
Fresh npm package is needed at runtime.

## Attribution

[Third-party notices](./THIRD_PARTY_NOTICES.md) preserves the following files in order.

| Source | File | Applies to |
| --- | --- | --- |
| Fresh alpha | `LICENSE` | Server types, HTTP errors and kernel |
| Fresh alpha | `dist/vendor/devalue/LICENSE` | Vendored devalue serializer |
| [Preact 11.2.0](https://registry.npmjs.org/preact/-/preact-11.2.0.tgz) | `LICENSE` | Property setter port in Fresh's `dist/client/islands.js` |

The notice test verifies each file's SHA-256 inside the packed package. Preserve line breaks,
punctuation and links exactly. Carry the same notices into both standalone output locations when
the Nitro preset ships.

## Patch ledger

| Slice | Upstream reference | NetScript change |
| --- | --- | --- |
| S1a | `dist/server/types.d.ts`, `dist/server/errors.js` | Define request, handler and page contracts, add typed `createDefine` helpers and layout switches, and expose status-bearing errors. |
| S1b | `dist/server/{app,context,handler,modules}.js` | Compile route modules into one rou3 1.x trie, scope middleware to mounted routes and keep state on the request. Covered by `router-specificity_test.ts`. |
| S1b | `dist/runtime/{head,partial,navigation}.js`, `dist/server/render.js` | Share concrete components, isolate hooks using AsyncLocalStorage, buffer the head and select fragment-local bindings. Covered by `rendering_test.ts`. |
| S1b | `dist/server/serialization.js`, `dist/vendor/devalue/` | Separate graph traversal from expression generation to satisfy the file cap. Inline the two array limits, scope switch declarations and use block-scoped iteration. Initialize shared factory expressions inside the generated function so references to shared signals are in scope. Covered by `rendering_test.ts`. |
| S1c | `dist/build/vite-plugin.js` | Resolve client package self-references with Vite from Deno’s selected entry. Preserve the server branch and reject server-only client imports. See `rou3-graph_test.ts`. |
| S1c | `dist/build/{vite-plugin,codegen,fs-routes,island-transform,types,tsconfig}.js` | Compile file routes into the existing App. Resolve managed npm paths, generate typed companions, bind SSR island names to Vite assets and wrap Nitro's Deno and Node presets. Exercise both outputs in `rou3-graph_test.ts`. |
| S1c | `dist/client/{islands,events,serializable,signals}.js` | Split marker boot, bounded Preact mounting, DOM property and event bindings, signal subscriptions and factory metadata across browser-safe modules. Retain the server's signal brand and the Preact notice. Initial render remains subject to S2 hydration tests. |
| S2 | `dist/server/render.js` | Read Preact's VNode parent (`__`) for binding ownership. Match the pinned streaming renderer's `__v` and `$s` markers when discarding abandoned siblings. Test retries, healthy sibling hydration, failure reporting and unique regions in `streaming-concurrency_test.ts` and `render-single-pass_test.ts`. |
| S2 | `dist/server/render.js`, `dist/client/head-dedupe.js` | Render metadata under its original providers in a single Preact pass. Deliver deferred metadata in templates, reconcile it at boot and relay request aborts to the stream producer. Exercise both shells, overlapping Suspense and srvx disconnects. |
| S2 | `dist/client/{markers,islands,partials}.js` | Hydrate each initial root, reconcile retained keyed roots with updated props, isolate region requests by returned names, fence stale submissions and support direct-only intent prefetch and reads that a page asks for ahead of a click. The Chromium controls cover the original input reset and a shared-parent cancellation failure. |

## Compare the port

From the package directory, run the comparison online or supply a previously downloaded archive
as the final argument and omit the network permission.

```sh
deno run --frozen --allow-read --allow-write --allow-run=tar,git --allow-net=registry.npmjs.org scripts/check-upstream-delta.ts
```

The checker authenticates the archive before extraction, verifies its identity and compares
both included licenses against the notices. It reports added and removed lines per mapped
group in JSON. Review the ledger and the associated tests when interpreting those differences.
The packed-notice test verifies the separate Preact license too.

## Updating the baseline

Review each upstream fix against the pinned archive. Port only the relevant change and record
the source revision, affected modules, rationale and regression test in this ledger. Check for
new licenses and compare notice bytes before updating their hashes. Changing the baseline requires
an explicit review of the upstream delta, public API, dependency graph and runtime tests.
