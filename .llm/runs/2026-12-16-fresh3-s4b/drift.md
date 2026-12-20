# S4b drift and controls

## Workspace peer selection

At the S4a base the unchanged browser task passed EventSource termination and
the two-origin MCP sandbox. The four form/navigation cases, defer, Query age,
worker Collection, route purity and modals failed. The route-purity SSR response
contained only `<!DOCTYPE html>` where the test required `transcript-A`. The gate
reports full stdout SHA-256
`146cb3db6047ec9d623398654b5b54070893a8ed9407ec1dc557d27aa2e04e25`.

The lock already contains Fresh 2.3.3, @fresh/plugin-vite 1.1.2, Vite 7.3.8
and Preact 10.29.8 alongside the Fresh runtime's Vite 8.4.1 and Preact 11.2.0.
Without the fix, the Query fixture's Vite resolvers returned these core module
IDs relative to the cached package. The peers here are preact-render-to-string,
@preact/signals and @tanstack/preact-query.

| Environment | Fixture | Each npm peer | Fixed, all four importers |
| --- | --- | --- | --- |
| SSR | `10.29.8/dist/preact.mjs` | `11.2.0/dist/preact.mjs` | `10.29.8/dist/preact.mjs` |
| Client | `10.29.8/dist/preact.module.js` | `11.2.0/dist/preact.mjs` | `10.29.8/dist/preact.module.js` |

The difference is visible even when the query runner uses frozen Vite.
The fixture resolver now asks Vite to resolve bare Preact and signals imports
from the member's config path. It preserves the current environment's export
conditions and delegates other requests. The late catalog fallback uses the
workspace catalog and lock for named packages. The former catch-all
`catalog:` → Zod re-export and the telemetry substitute are gone.

The committed test opens a real Vite server in middleware mode on the form
fixture. It compares the full module IDs for core, hooks, compat and JSX runtime
against explicit catalog npm resolutions for the app and three npm importers
in both environments. To repeat the negative control, take just
`tests/_fixtures/vite-runtime_test.ts` from the fixture step on top of the
S4a base. The SSR renderer selects 11.2.0 instead of 10.29.8. The expected
version is read from the catalog so a deliberate cutover moves the expectation.

## Where the live inventory differs

The RFC lists 18 entry/config files, two helpers and five runners. The actual
change adds three paths to that 25-path inventory.

- The partial race in `form-navigation_browser.ts` duplicated the locked Vite
  spawn command. It now requests piped output from the same helper.
- The defer island config redirected telemetry to a local stand-in. Removed
  `fixtures/defer-island-client/otel-api.ts` and resolved the real dependency.
- Added `_fixtures/vite-runtime_test.ts` to catch the split even when the first
  visible symptom is an empty SSR response.

A first pass exporting the factory call directly produced nine TS9037
diagnostics and nine associated TS9036 suggestions under isolated declarations.
Each config now names its typed value with `ReturnType<typeof freshFixture>`.
The Query fixture's `old | fresh` domain and every island registration stay intact.

All dev runners use the locked member Vite command. The Query runner keeps
its own startup budget, stderr capture and age evidence. Production runners
share a private build directory and loopback server per test. They close the
session, stop the process and remove only their own output. The helper throws
with both output streams on an unsuccessful build. Comparing the original
eight browser files to the runner commit found byte-identical embedded page
scripts and unchanged behavior assertions after whitespace normalization. The
three production build-success checks moved into the shared helper.

## Boundaries and rollback

No shared version, CLI asset, package boundary, host integration or lock was
changed. S4c-1 remains separate. S4c-2 must switch the catalog, package maps,
CLI generation and Vite/runtime together. Carry forward S4a's split facades
`src/internal/fresh-compat.ts` and `src/runtime/server/fresh-compat.ts`. Update
the two test helpers for the new plugin, manifest and Nitro output. Revalidate
peer resolution under the new graph and rerun all fixture cases before removing
Fresh 2 support. This test run exercises Fresh 2 only. The isolated S2 correction
stack, full CLI E2E, Docker and host checks are outside this run.

For a local rollback before cutover, revert `235a0492d` then `da6313f3d` on
the implementation line. This restores the original mixed-peer failure. Retain
the evidence directory. No install or lock regeneration is required.
