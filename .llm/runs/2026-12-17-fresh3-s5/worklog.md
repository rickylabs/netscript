# RFC 0017 S5 · One service across unified and split Fresh deployments

This local implementation addresses [#2810](https://github.com/rickylabs/netscript/issues/2810)
under [#2803](https://github.com/rickylabs/netscript/issues/2803), part of
[#823](https://github.com/rickylabs/netscript/issues/823).
[Validation, failure controls and hashes](./gates.md) accompany it. The coordinator
owns integration and any decision on issue closure.

## Provenance and scope

The clean checkout switched from `feat/fresh3-s4d-resolvers-local`
(`1d825591af38631d4f8dbef9c4e4bcffac700000`, preserved) to a new branch
`feat/fresh3-s5-local` based directly on
`77d3b56bdecd683ba1797026c716442d76917809`. Its parent is the reviewed S4d tree
`301eb66c607bd880f9e2b51d5fc1e7322e4e4ff4`. The base adds replay evidence
and descends from protected next `922f679c28cbab7a3f162457c2253e93402e1320`.
S2 and S4c-2 are the accepted prerequisites.

| Commit | Tree | Content |
| --- | --- | --- |
| `d446e9c8d97578b5c27e16f862d16ff1fc4f756a` | `83e37428b5dca0ebc6154882c342bd3b60ad9d16` | Fresh service mounts, Nitro lifecycle, production fixture and tests |
| `c4afd596675494dddac4f851da555fb2550f7e52` | `536c9bdefd9818f6d8cdd15729ed4b5e1c7e25be` | Clean-source MCP export corpus for `fresh/server` and `fresh/vite` |

The combined implementation changes 13 paths (+996/−23). SHA-256 of
`git diff --binary 77d3b56bd c4afd5966` is
`388ba939e6c2986d1873b8dd70328bcee5f665d8ec93e8bf7072c4631f511394`.
Only the two records in this run follow those commits.

## Runtime contract and adoption

- Leave the normal split configuration alone. For a production build that
  owns started services, pass `unifiedRuntime: { serverDir: 'server' }` to
  `createNetScriptVitePlugin`. This activates the integrated Vite build even
  without extra islands and forwards the optional Nitro server directory.
  The helper runs at production build time. Development servers retain their
  existing behavior.
- The application composition root owns transport selection, a clean
  `captureInProcessRootSnapshot()`, one awaited `ordersServiceBuilder.start()`,
  one registration of `handle.app`, and unregistering that same binding on
  shutdown. The real builder returns a `StartedService`. The handle itself
  has no start method. The fixture also handles failures before ownership
  passes to Nitro, including failure just after registration.
- Pass `unifiedServices: { orders: { handle, routerName: 'orders-rpc' } }` to
  `defineFreshApp` and inject the SDK client into request state. The route
  only supplies authorization and its abort signal. The public server entry
  keeps its existing `createDefine` export. The browser entry is untouched.
- The bridge takes the host request. The canonical RPC mount derived by
  `@netscript/service/rpc-path` forwards the same object to `handle.app.fetch`.
  REST replaces only the literal `/api/orders` prefix with `/api`, preserving
  body, query, cancellation, runtime and a receiver-bound `waitUntil`.
  Sibling prefixes and an RPC tunnel through REST are refused. Conflicting
  router mounts and mismatched service names fail before installation.
- The original app owns an idempotent async disposer. It waits for all
  handles and collects stop failures. An omitted map installs no disposer.
  The fixture's default web process does not start or register a service.
  Both transports use one build of the same route and service. A distinct
  process serves the HTTP API for the split case.

## Explicit changes from the accepted plan

1. **Two approved additional paths.** At the base, the generated SSR entry
   exported only `fetch`, and `bindAssets` created a separate app. Disposing
   that fork would lose the composition root. In
   `packages/fresh-runtime/src/build/codegen.ts` the virtual entry forwards
   the original root's optional bound async disposer. The generated request
   path still uses the asset-bound app. This is a generic lifecycle bridge
   with no Service or SDK import in Fresh Runtime.
   `packages/fresh/src/application/vite/unified-runtime.ts` isolates the
   production plugin from the 499-line Vite entry. It records the emitted SSR
   entry, loads it eagerly by the same module ID used for requests, registers
   close synchronously before initialization completes, and returns the
   startup promise to Nitro's async plugin request gate. Close waits for
   that same promise. A rejected import fails startup and leaves partial
   cleanup with its composition root. The first relative virtual plugin ID
   was rewritten by Nitro and caused `UNRESOLVED_IMPORT`. An absolute virtual
   ID addresses that without writing a source file.
2. **§3.2 structural handle.** Importing even the type of the Service builder
   result from the package root forced a split consumer to resolve Hono. The
   unchanged packed S4d consumer failed offline. The approved public
   `NitroServiceHandle` accepts the SDK's `InProcessServiceApp`, `name` and
   `stop(): Promise<void>`. The fixture and compile-time assertions bind this
   port to real `StartedService` values and reject both a raw app and a
   missing stop operation. No extra root dependency, JSR proxy expansion,
   SDK or Service edit was needed. The frozen graph and checks are in the ledger.
3. **Fixture graph.** Deno 2.9.8 treats a nested fixture `deno.json` as
   independent during `deno info`. It wanted a new lock and selected oRPC
   1.17.4 instead of the locked 1.17.3. Linking the workspace then failed
   on the Zod catalog. The fixture's tasks change to the repository root.
   For Vite, the test stages byte-for-byte copies of its four source files
   in a unique temporary directory under the Fresh member, using the real
   workspace graph. Both the builder and emitted server execute with
   `--frozen --cached-only`. Only the output directory is used as the
   deployment working directory. The test clears CI and TEST in the server
   subprocess to exercise srvx's production SIGTERM handler and bounds
   shutdown with a forced-exit watchdog. It cleans up its own staging and
   output directories.

## Integration and rollback

The generated corpus has a shared owner. If another slice changes public
types, regenerate it from clean combined sources and run its check again.
Keep both lifecycle changes together. The production plugin depends on
the installed Nitro async startup gate and a single SSR entry. Recheck
those assumptions on Vite or Nitro upgrades.

To opt back into split delivery, omit the started-service map and build
option, keep the usual `islandSpecifiers` configuration for a Fresh build,
and use the HTTP SDK transport. To remove the implementation from this
stack, revert the corpus and feature changes in reverse order or regenerate
the corpus after reverting the feature if other public exports have landed.
No data migration or lock change is required. Keep run evidence intact.

S6a scaffold defaults, health discovery, CLI deploy and host E2E, S7 and
all later release work remain separate. No CLI, CI, catalog, dependency,
version, website, Service, SDK, Drizzle or lock edits. No Docker, Aspire,
full CLI runtime E2E, remote writes, merge or publishing.
