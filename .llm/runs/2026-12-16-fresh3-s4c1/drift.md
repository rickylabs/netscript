# S4c-1 drift and remaining work

## Pre-cutover compatibility

The root catalog, lockfiles, generated package overrides, Fresh 2 tasks and
`SCAFFOLD_APP_IMPORTS` are unchanged. The scaffold has two owners with
different roles. Fresh 2 renders the current app on Vite 7 and Preact 10.
The new package supplies `createDefine` through the S4a re-export and has
its own entry points. No claim here about the later app-wide Vite 8 switch.

- The previous closure conflated Fresh and its runtime, or ignored the new
  package. With the new tests on the integration base, 12 cases passed and
  three failed. The domain inventory missed the package, the generated
  verifier failed to flag a missing mapping, and the copier retained
  `.output`. The changes use package boundaries and package-specific roots,
  preserve exact release equality, and leave Fresh UI outside this closure.
  Existing lack of a subpath in a JSR package cannot be discovered just by
  `import.meta.resolve`. The staged execution checks the exported functions
  as well.
- The guarded-service probe writes its map at a different depth from the app.
  Passing an app-relative string through verbatim would relocate local
  entries. Resolve them relative to `apps/web` before moving them. Exact JSR
  references remain unchanged. Forward legacy `fresh` only when declared.
- In the isolated streams consumer, seven tests initially passed. The eighth
  failed at `@prefresh/vite` because the runtime's transitive graph needs
  catalog entries missing from the fixture. The consumer now inherits the
  repository catalog in memory and keeps its existing Zod selection. The
  real locked fixture ran all eight. No registry dependency or lock changed.
- The showcase fixture flattens multiple package maps. Initially
  `deno info --json --no-lock apps/portal/routes/ai.tsx` showed Preact
  10.29.8 at the root with 11.2.0 JSX and hooks. Checking that route produced
  two TS2322 diagnostics in the model selector and tool call card. Fixing
  direct aliases alone left a second transitive Preact 11.3.0. The rendered
  run passed 20/21, returning empty setup markup. Consume the same local
  private package overrides as a generated workspace, keep the fixture on
  Deno's managed cache and let Deno derive the subpaths from the app's root
  mapping. The resulting route graph showed only Preact 10.29.8 and passed
  21/21. This inner fixture uses `--no-lock` and selected renderer 6.8.4.
  The outer frozen repository still pins the direct renderer at 6.8.3.
- The RFC's unconditional showcase import loses the page title under the
  active Fresh 2 host. At `2d10b288b` both real handlers returned 200 and
  showed the setup screen. The generated component under a Fresh 2
  `appWrapper` retained the shell title, while a runtime `App({ app })`
  collected the assistant title. The new regression also failed on that
  earlier output. Bind the module during template rendering using the same
  app imports as the CLI. The template emits `fresh/runtime` while `fresh`
  is present, and `@netscript/fresh-runtime/runtime` once absent. Neither
  maps the new runtime alias back to the legacy package. The regression
  renders both embedded paths in real shells using the setup state and
  checks for a single correct title. The new host test uses the flattened
  pre-cutover fixture and does not certify a Vite 8 production build.

## Scope

The route-level metadata check extends the 29-path implementation with two
showcase adapter paths. The receipts and generated docs synchronization are
separate. With 14 additional test files and two generated files, the total
is 47 implementation paths. Each commit touches fewer than 30 paths.
The shared CLI surfaces for
Drizzle integration are the constants, adapters, generated app map, copier,
plugin mutation and embedded template barrel. Recompare with the live
integration head before promoting those files together.

## Rollback

Keep changes local or return the entire stack to the coordinator's integration
base. To remove this work from an integrated branch, revert the dependent
consumer and showcase commits first, then the registry follow-ups and registry.
Removing the registry alone strands the S4a server re-export in copied apps and
reintroduces the Markdown SSR failure. Reconcile that earlier dependency as a
unit before distributing a rolled-back scaffold. Regenerate the embedded assets
for the chosen sources. Revert the generated docs synchronization only with its
source changes or another complete regeneration.

S4c-2 still owns the atomic toolchain and app switch, including the private
overrides, the old host branch and the production pipeline. S4c-3, S4d's
browser proxy and documentation migration, release and live registry checks
are outside this slice. The coordinator owns the full Fresh UI rerun and the
live `scaffold.runtime` CLI E2E. No Aspire, containers, publication, remote
edits, merge or readiness decision are part of this run.

## Generated carrier drift

`check:agent-docs-prose` failed on `2d10b288b`. The checked-in prose blob
`799702bc2deaefd314d8d6f4875e9138a2ce59b0` was unchanged from the integrated
base. Decompressing each page and comparing with the site generated by the
check found 77 differences, all in `pages/design-system/components/*/index.md`.
For example the AnchorNav props still documented the old JSX types without
the new omitted role and href keys. The product commits in this slice did
not modify Fresh UI.

Ran the repository agent-docs bundle generator on that rendered site, then
`gen:publish-assets` and `gen:assets-barrel`. The generated-only follow-up
changes exactly 77 page rows plus the byte count and digest of their MCP
carrier. The new digests are
`83e2f9e1e58a18933c9b27db2d8acf9b58487290337b330ec65b07bda74d3731`
(canonical generated corpus) and
`405919b4b6a2ba226a91397e445f4e9a5ae66d951878f6ab52daadc4bd537b1c`
(MCP embedded provenance). The same page comparison found zero differences
afterwards. No site source, framework version or release file changed.

## CLI member diagnostics

The CLI member test runner includes its nested E2E package's Deno test files.
This is distinct from running the orchestration suite. Two attempts through
the gate runner ended before receiving a result. After changing to a direct,
logged invocation, the first complete run at `8af6c1536` reported 2,761
passes (723 steps), 75 failures (four steps) and three ignored tests across
20 files with failures. Its output SHA-256 is
`07ce318fb4604e87c30538ac6ab85fc6f127ac6c392716669de5420bd456d545`.
The initial request hashes remain in the [receipt ledger](./gates.md).

- In thirteen fixtures pointing to checkout source, the minimal public
  workspace catalog could not satisfy Deno's linked member graph. The child
  loader reproduced `Package '@prefresh/vite' not found in catalog` both
  under the checkout and under the system temp directory. Use the actual
  source catalog when importing local files, just as the production copier
  does. Preserve the public plugin fixture's minimal catalog. These are
  ephemeral consumer inputs only. No shared catalog is edited. This affects
  config loading, auth reconciliation, workspace mutation, generated AppHost
  files, CLI tasks, plugin registry generation and doctor. The tests still
  enforce the original generation, runtime, diagnostic and rollback assertions.
- The resource-slice test assumed that the process started in the repository
  root and tried to create a temporary child under `packages/cli/packages/cli`.
  Derive the root from the test module so the member command can run the
  original full consumer check. All 14 corrected test files were unchanged
  between the integration base and the diagnostic run.
- Deno prints an extra parent-workspace warning in nested fixture projects.
  That noise affects stderr and CLI diagnostics. A single run-tool case was
  red with nested `TMPDIR` and green with a plain system temp parent and
  with a separate generated-project directory outside the workspace. The
  generated quality-runner fixture also needs an independent project root.
  Cliffy's 80-column interactive help table split the procedure text. A
  noninteractive repetition of the unchanged help test passed. Port 5199
  was busy for both dev-banner cases. A 5-second `aspire ps` timeout changed
  plugin doctor output in the webhook adoption step. Both passed earlier in
  the dedicated scaffold run. Read-only leak checks found only foreign or
  unproven resources, which were left alone. No acceptance condition changed.
