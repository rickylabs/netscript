# RFC 0017 S4c-2 · Fresh 3 catalog and application cutover

Local implementation only. Refs #2809, #2444 and epic #2803. This is a partial
migration. See [gate results](./gates.md) and [drift](./drift.md) for red gates,
counterexamples and the boundaries of the evidence.

## Integration point

Use **only** `ea6adb17ddf7ae39446fece6d134ce2a3af58eb4` for the implementation.
Its one parent is `980d6a1a122333b26106a23decce5d40e514ac0f`, including the
standards assertion and the coordinator's protected next sync. The preserved
S4c-1 tip `a971890284eb6c08117d7309bab378192634c584` is its ancestor.
The implementation tree is `d830c9f41165f446e2e4c187ab98b6f02499d9f0`.
`git diff --binary 980d6a1a1 ea6adb17d` SHA-256 was
`59f3b60b7d40b989d7ad187e88d8ed8b62572ce9ea4d172ff412268ef592d5e9`.
The evidence commit on `feat/fresh3-s4c-2-frozen-local` changes only this run.

Two earlier local candidates remain available for comparison. Both also
start at the same base. Do not stack or integrate either of them.

| Receipt label | Commit | Use |
| --- | --- | --- |
| verified | `92a04d13bbb34f9243553b9fbdedcf53947dd064` | First candidate. Exposed the pruned test lock edge, a Preact 10 import, legacy registry comparison and stale SSR clock |
| atomic | `62362d0912093cfc567e2cd877b878a090ea1e91` | Corrected those four paths. Cold probes exposed unpinned npm Vite invocation |
| final and retry | `ea6adb17ddf7ae39446fece6d134ce2a3af58eb4` | One complete cutover. Last difference is three CLI paths for the alias and its regression assertions |

The final tree was committed directly against the specified base to avoid
swapping the workspace under an in-flight Fresh UI test. Checked parent,
tree ID, changed files, `git diff --check` and status. No prior tip moved.

## What switched

- Root Vite 8.4.1 and Preact ^11.2.0, catalog-backed Fresh and UI
  dependencies, six registry items, their embeddings, and four generated locks.
  The registry test preserves the v1 JSON, updates only two named historical
  Preact edges, asserts all six current names and pins, and rejects a stale pin.
- Both compatibility layers use the owned runtime. Vite resolves real Deno
  workspace edges, catalog and JSR imports with a frozen graph. Explicit
  `islandSpecifiers` (including `[]`) selects the app build. Manifest-only
  tooling keeps its existing plugin shape. Generated apps supply the defer
  island and development design route filter. Vite/Nitro serve the static
  directory. Explicit app middleware still runs in order. Use Vite
  `publicDir: false` to exclude host assets.
- The CLI emits no bare Fresh 2 alias, plugin dependency or Vite/Preact
  overrides. It keeps the private Deno engine manifest. Run dev/build/preview
  via the import-map `vite` binary. The build verifies closure and installs
  the declared graph before the frozen Vite graph read. Start the generated
  app with `deno task start`. The command uses `--config=deno.json` so dynamic
  user modules retain workspace imports. Standalone Nitro metadata is unchanged.
- File routers bind the asset manifest to programmatic handlers too. Both
  named and default app/middleware shapes work. `ctx.render` handles document
  ownership, response options and partial titles. The client supports
  non-submit partial buttons and drains superseded responses while preserving
  generation and region fences. Teardown still aborts fetches. No global input
  event, replay change or public navigation shim was added.

## Applying and rolling back

Coordinate the shared CLI scaffolding, CLI E2E, generated barrel, root
catalog, reference locks and MCP corpus with the other lanes before integrating.
Reconcile any shared changes with the coordinator, regenerate carriers and
locks on that tree, run frozen checks again, and reserve the full live CLI
runtime gate for that integration. No remote branch, PR, CI, protection,
release or publication action was taken.

To roll back before later slices, revert the **whole** implementation commit
or resume from the preserved integration base. Roll back its consumers with
it and regenerate newly created sample projects from that base. Keep historical
run evidence. If dependent slices have since landed, unwind those first.
Do not cherry-pick only the catalog or only individual lock hunks.

## Scope

The RFC estimated 29 paths. The live graph needed 56 more to keep the
cutover coherent. The 85 paths include 26 CLI, 30 Fresh, 13 runtime, six
UI, one MCP, two plugin tests, two Expo files, three repository tools
and the root manifest and lock. This exception preserves a single
buildable migration point. No S4c-3 adapter retirement, S4d public API
migration, S5 host bridge, Drizzle or website edits are included.

```text
.llm/tools/deps/check-db-alignment.ts
.llm/tools/deps/check-db-alignment_test.ts
.llm/tools/fitness/check-scaffold-provider-boundary.ts
deno.json
deno.lock
packages/cli/e2e/fixtures/desktop-native/deno.lock
packages/cli/e2e/src/application/gates/scaffold/generated-quality-probes.ts
packages/cli/e2e/tests/application/gates/scaffold/generated-browser-fixture.ts
packages/cli/e2e/tests/application/gates/scaffold/generated-client-cache_test.ts
packages/cli/src/kernel/adapters/showcase/scaffold-showcase.ts
packages/cli/src/kernel/adapters/showcase/showcase-files.ts
packages/cli/src/kernel/adapters/templates/app/generate-app-deno-json.ts
packages/cli/src/kernel/application/scaffold/plan-init.ts
packages/cli/src/kernel/application/scaffold/plan-init_test.ts
packages/cli/src/kernel/assets/app/navigation.ts.template
packages/cli/src/kernel/assets/app/routes/_app.tsx.template
packages/cli/src/kernel/assets/app/routes/_layout.tsx.template
packages/cli/src/kernel/assets/app/utils.ts.template
packages/cli/src/kernel/assets/app/vite.config.ts.template
packages/cli/src/kernel/assets/embedded.generated.ts
packages/cli/src/kernel/assets/showcase/ai/app/page.tsx.template
packages/cli/src/kernel/assets/workspace/gitignore.template
packages/cli/src/kernel/constants/scaffold/scaffold-app-catalog.ts
packages/cli/src/kernel/constants/scaffold/scaffold-app-catalog_test.ts
packages/cli/src/kernel/templates/app/generators-config_test.ts
packages/cli/src/kernel/templates/app/production-theme_test.ts
packages/cli/src/kernel/templates/app/route-templates_test.ts
packages/cli/src/kernel/templates/workspace/package-json.ts
packages/cli/src/public/features/plugins/resource/plugin-resource-scaffold_test.ts
packages/cli/tests/fresh-runtime-scaffold_test.ts
packages/cli/tests/showcase-ai/fixture.ts
packages/fresh-runtime/src/build/codegen.ts
packages/fresh-runtime/src/build/deno-graph.ts
packages/fresh-runtime/src/build/fs-routes.ts
packages/fresh-runtime/src/build/nitro-preset.ts
packages/fresh-runtime/src/build/vite-plugin.ts
packages/fresh-runtime/src/client/partials-engine.ts
packages/fresh-runtime/src/domain/types.ts
packages/fresh-runtime/src/server/app.ts
packages/fresh-runtime/src/server/handler.ts
packages/fresh-runtime/src/server/render-hooks.ts
packages/fresh-runtime/src/server/render-page.ts
packages/fresh-runtime/tests/doctrine-shape_test.ts
packages/fresh-runtime/tests/rendering_test.ts
packages/fresh-ui/deno.json
packages/fresh-ui/deno.lock
packages/fresh-ui/registry.json
packages/fresh-ui/src/registry/assets/registry.generated.ts
packages/fresh-ui/tests/registry-authoring.test.ts
packages/fresh-ui/tests/registry/markdown-renderer.test.ts
packages/fresh/deno.json
packages/fresh/src/application/builders/define-page/page-compat/shared-types.ts
packages/fresh/src/application/builders/define-partial.tsx
packages/fresh/src/application/defer/DeferPage.tsx
packages/fresh/src/application/defer/island.ts
packages/fresh/src/application/vite/vite.test.ts
packages/fresh/src/application/vite/vite.ts
packages/fresh/src/internal/fresh-compat.ts
packages/fresh/src/runtime/server/define-fresh-app.test.ts
packages/fresh/src/runtime/server/define-fresh-app.ts
packages/fresh/src/runtime/server/fresh-compat.ts
packages/fresh/src/runtime/server/query-cache-invalidation.ts
packages/fresh/tests/_fixtures/browser-runtime.ts
packages/fresh/tests/_fixtures/vite-runtime.ts
packages/fresh/tests/_fixtures/vite-runtime_test.ts
packages/fresh/tests/defer-client-navigation_browser.ts
packages/fresh/tests/fixtures/.gitignore
packages/fresh/tests/fixtures/db-collection-browser/main.ts
packages/fresh/tests/fixtures/defer-client-navigation-browser/app.tsx
packages/fresh/tests/fixtures/defer-island-client/main.ts
packages/fresh/tests/fixtures/form-navigation-browser/app.tsx
packages/fresh/tests/fixtures/fresh-ui-modal-browser/main.ts
packages/fresh/tests/fixtures/partial-navigation-browser/app.tsx
packages/fresh/tests/fixtures/query-hydration-age-browser/main.ts
packages/fresh/tests/fixtures/route-purity-browser/main.ts
packages/fresh/tests/form-navigation_browser.ts
packages/fresh/tests/package-manifest_test.ts
packages/fresh/tests/query-hydration-age_browser.ts
packages/fresh/tests/query-ssr-isolation_test.tsx
packages/fresh/tests/type-fixtures/streamdb-consumer-deno.json
packages/mcp/src/infrastructure/export-surfaces/export-surface-corpus.generated.ts
plugins/notifications/tests/e2e_full_flow_test.ts
plugins/streams/src/adapter/resources/resources.test.ts
resources/examples/expo-streams/deno.json
resources/examples/expo-streams/deno.lock
```
