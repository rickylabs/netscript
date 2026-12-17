# RFC 0017 S4d · Generated Fresh resolver consumers

Local slice under #2809 and #2803. [Validation and controls](./gates.md) cover the
generated applications and the resolver fixes. Integration and issue closure stay
with the coordinator.

## Provenance

The clean checkout was on `feat/fresh3-s4c3-local` at
`13aea86e281377fe84d1fa20dece7c2e5398454b`. That ref was preserved. The new
`feat/fresh3-s4d-resolvers-local` branch starts directly at the coordinator's
`76f9c5e8e0a1d3ec91b2e70895d3e7eda664d5a2`, including the public navigation
implementation and guides.

| Commit | Tree | Scope |
| --- | --- | --- |
| `613da92a77e5022abef3300e8b335a53199e8d0a` | `18db5a782a950815bb90f57dd76b74353f551d77` | Recognize installed JSR island entries and their client asset references |
| `a1202a3e9304e940c60e7f7c4eee45d1c976a3b9` | `f90aa1a25a0eb5e705a8ff377e3652eeb72da091` | Keep defer forms hydratable across packing, add and register both browser suites |

The implementation spans eight paths, +607/−21. The SHA-256 of
`git diff --binary 76f9c5e8e a1202a3e9` is
`1f4227d7b445b9af1a79778af6de9221981d4748af3159548359805ba6a490ba`.
The follow-up adds this log and the gate ledger only.

## What failed and why

1. Vite 8 sent Rolldown a virtual entry for the packed defer island without an
   importer. Deno had already resolved and indexed that source. The plugin
   skipped the graph and Rolldown failed to find a file on disk. The runtime
   commit adds seven lines across `packages/fresh-runtime/src/build/deno-graph.ts`
   and `vite-plugin.ts`. The resolver recognizes only IDs held in the installed
   source map, also allowing Nitro's `?assets=client` suffix. Client import
   guards, npm export conditions, SSR externalization and package selection
   are unchanged. The coordinator was alerted to this overlap.
2. Once the build succeeded, the packed server rendered a hidden form and
   serializable island marker, yet Chromium sent zero partial requests.
   `deno pack` emitted `_jsxTemplate` with `_jsxAttr("ref", formRef)`. The
   effect saw a null form ref. Adding `form` and `input` to the member JSX
   precompile skip list also reproduced that failure and was discarded.
   `packages/fresh/src/application/defer/DeferIsland.tsx` now uses Preact
   `h` for those two elements. The submit policy, query handling, names,
   keys, transport attributes and public type are unchanged. The test
   requires a real request carrying a hidden field.
3. These production paths were additional to the RFC's two missing suites
   and member task. The tests in `packages/fresh/tests/` share
   `_fixtures/generated-app.ts` and `_fixtures/generated-registry.ts`.
   `packages/fresh/deno.json` appends both resolver cases to the original
   nine browser files. No existing assertions or task entries were removed.

## Consumer boundary and observed drift

- Both projects come from `init resolver --app-name dashboard --db none
  --no-aspire --no-git --editor none --ci --yes --force` with an isolated
  `--path` under the checkout. The local case uses `netscript-dev.ts` and
  copied members. The public case uses `netscript.ts` and its exact JSR
  mappings. Both run the generated `build` task including dependency
  closure and node_modules verification. The emitted Nitro server runs
  on an ephemeral loopback port.
- The RFC calls for zero package.json files. The current CLI already writes
  a private workspace-root engine declaration and the local copier carries
  package manifests. Both tests enforce an unchanged engine-only root
  and no package.json in the app or plugin. There is no new dependency
  override or app-side npm manifest.
- A lockless install rejected the recently published transitive
  `@orpc/standard-server@1.17.4` under Deno's 24-hour age policy. Both
  workspaces start without node_modules or output and seed **only their
  temporary lock** from the existing README consumer at 1.17.3. The first
  install resolves the additional entries. A second cached-only frozen
  install and type check run before the frozen build. Lock bytes must stay
  identical through the build and browser run. These are cold project
  installs with the machine's normal Deno cache and a unique JSR origin.
  A completely empty global npm cache and lockless resolution remain
  outside this result.
- The README consumer allows Preact 11.3.0 with preact-render-to-string
  6.8.4. The root lock uses 11.2.0 and 6.8.3. Both select Vite 8.4.1,
  Nitro 3.0.261103-rc, Rolldown 1.3.4, signals 2.11.4 and signals-core
  1.15.0. No catalog, override, checked-in lock or package version changed.
- Deno's pack output is an npm-layout archive. The in-process proxy
  extracts both actual 0.0.11 tarballs, uses their export targets, hashes
  the unmodified files and advertises adjacent declarations via
  `X-TypeScript-Types`. URL scopes represent each workspace package's bare
  imports. Other NetScript packages are served from their workspace sources.
  No NetScript request can fall back to a published release. Locked third
  parties may be fetched from jsr.io during installation. All generated
  route and island entries must be installed before shutdown, including
  the generated desktop island's SDK subpath. Frozen checks, build and
  boot run after shutdown, with package proxies pointed at the retired
  listener for JSR. This verifies a staged JSR graph. Live registry publication
  and standalone npm installation of the archives remain untested.

## Integration and rollback

Apply the two implementation commits in order. Preserve the coordinator's
separate SSR and optional-package work when combining the two runtime files.
Rerun both resolver cases in that combined tree. The public guides, carriers,
earlier browser cases, S3d harness retirement and other integration work
remain with the coordinator. No CLI or dependency source edits, CI changes,
Docker, full CLI runtime suite, remote writes, releases or S5 work here.

For a scoped rollback, revert `a1202a3e9` then `613da92a7`. This removes
the suites and restores the previous packed-form and entry resolution
behavior. No lock regeneration or data migration is required. Preserve
the evidence and any independent SSR fixes.
