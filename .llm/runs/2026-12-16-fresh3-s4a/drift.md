# S4a drift and open gates

## Source count and boundaries

The RFC planned 17 importers in `packages/fresh/src`. The preserved base contains
20 (15 production, five tests) and 21 references, including the inline type query
in `define-partial.tsx`. The count excludes the desktop `client.echo('fresh')`
literal. All 20 files changed. The 15 production paths, relative to `src`, were

- `application/builders/define-page/{page-compat/shared-types.ts,runtime/render.tsx}`
  and `application/builders/define-partial.tsx`
- `application/defer/{DeferIsland,DeferPage}.tsx` and `application/form/components/form-region.tsx`
- `application/query/{hydration-script.tsx,query-client.ts,query-island.tsx}`
- `diagnostics/error/extract.ts` and `runtime/navigation/keyed-partial.tsx`
- `runtime/server/{define-fresh-app,fresh-app-telemetry,mod,query-cache-invalidation}.ts`

The tests were `define-partial.test.tsx`, `DeferIsland.test.ts`, `keyed-partial_test.tsx`,
`define-fresh-app.test.ts` and `query-cache-invalidation.test.ts`. Two small, internal
binding modules now contain the remaining Fresh 2 specifiers. Keeping only
`Head`, `IS_BROWSER` and `Partial` in the browser module keeps its graph at 13
modules. Using the same explicit Preact 10 map for all three probes, combining
the two modules grew the graph to 131. Adding only the RouteConfig type export
also reached 131, including the server App and build cache. App, error
identity, static middleware and application types stay on the server. An attempted
cross-application call failed TS2345 because Fresh 2 context lacks `waitUntil`.
The factory test exercises each application with its own context.

Native, cancellation, watcher, query and public entry tests plus the extra imports
and server boundary took the combined change past the RFC's 28 paths. The two
review steps and overlap are recorded in the [worklog](./worklog.md). No S4b
fixture edit, dependency switch or public root expansion is bundled with them.

## Two separate failure mechanisms

**Simulated browser in member tests.** Replaying the eval child with `--no-lock`
resolved Preact 10.29.8, renderer 6.8.4 and Query 5.108.7. Both consumers bound
Preact 11.3.0. Even a plain paragraph rendered to an empty string. The frozen
child bound renderer 6.8.3 and Query 5.108.4 to Preact 10.29.8 and returned
`<p>hello</p>`. The test now uses that frozen graph and first renders an explicit
paragraph sentinel. All singleton, cache sharing and reset checks remain. The
separate unlocked dependency-graph check still runs.

**Real browser fixtures.** Ran `deno task --cwd packages/fresh test:browser` with
`@playwright/cli@0.1.17` and local Chromium headless shell 159.0.8154.6. Browser
selection, the headless sandbox setting and daemon directories were scoped to these
child processes. The repository gate failed on both 1 and 2 with two passes and
nine failures across eight files. Native EventSource termination and the two-origin
MCP sandbox passed. Four form/navigation cases, defer, Query age, worker Collection,
route purity and modals failed. Route purity expected `transcript-A` and actually
received `<!DOCTYPE html>`. Full stdout for the final failure has digest
`48a5e97634e16d6ea34b794f0912d67c5374c13c415dd924417f3e77777f8d8b` in the receipt.

Replayed the full task against a source-only archive of `01e626641` with that
commit's workspace manifests and lock. Verified all tracked Fresh test bytes
against the base first. It passed two and failed nine in 5m16s. The sets of
failing file, line and column triples match exactly across this replay and both
repository gates. This is a pre-existing S4a acceptance blocker.

### Reproduction and controlled comparison

In a source archive of the parent and a disposable copy of step 2, start the Query
fixture on loopback from `packages/fresh/tests/fixtures/query-hydration-age-browser`
with `DEBUG=vite:resolve deno run --frozen --cached-only -A vite --config vite.config.ts --host 127.0.0.1 --port <free-port> --strictPort`.
Fetch `/?hydrationNow=1775000000000`. The fixture's own unlocked Vite 7 runner
also reproduced the short response. The frozen probe alone is sufficient.

| Input | Vite Preact resolutions | HTTP 200 body |
| --- | --- | --- |
| Preserved base, shared graph | 10.29.8 and 11.2.0 | 15 bytes, only the doctype |
| Step 2, shared graph | 10.29.8 and 11.2.0 | 15 bytes, only the doctype |
| Step 2, scratch Fresh 2 graph | 10.29.8 | 803 bytes, island and server snapshot |

For the last two rows the same source copy started with the root configuration
and lock from `dbaac9744`. Only in that copy, appended `!packages/fresh-runtime`
to `workspace` and ran `deno install --lockfile-only --frozen=false --cached-only`.
The lock changed only in scratch. The dependency graph was regenerated, with the
runtime as the sole removed workspace member. No override or alias was added to
that comparison. Compared every tracked Fresh test and fixture byte with the
implementation before invoking the task. A separate exploratory copy with
private Fresh 2 overrides and both workspace members still returned 15 bytes.
Another exploratory run hit Playwright's socket path length limit. The measured
source-copy browser runs used short, dedicated temporary directories.

The scratch Fresh 2 graph passed **11 of 11** in 2m36s. This includes native
document redirect, superseded partial bodies, generated routes, a hydrated
route-local island, defer, both Query ages, production worker Collection
hydration and teardown, route purity, modal behavior, EventSource and the MCP
sandbox. Both Query snapshots reported a client, hydration and interactivity.
This is differential evidence only. All nine fixture Vite configs call the
upstream Fresh plugin directly. Changing the NetScript Vite watcher cannot
isolate those resolver graphs. S4b owns fixture and runner consolidation.

Excluding the runtime also makes `deno check --unstable-kv --frozen --cached-only
packages/fresh/src/runtime/server/mod.ts` fail TS2307 on the new factory
re-export. The same server check passes in the repository. Removing the runtime
from the workspace would break the public server. The generated app template
imports `@netscript/fresh/server`. Keep the runtime registry and closure work in
S4c-1 ahead of any consumer rollout. No CLI E2E verdict is implied.

## Other diagnostic differences

The supplementary member `doc-lint` task reported 46 errors. Baseline and
pre-rewire member results had 45 (28 private type references and 17 missing
JSDoc). The extra private type reference is `createDefine` returning `Define`.
That interface is public through `@netscript/fresh-runtime/types`. Passing all
17 Fresh and 11 runtime entry points together to `deno doc --lint --frozen`
produced the same 45 diagnostic headings with the same multiplicities as the
base. No suppression or extra public export was added. This remains a failing
diagnostic outside the RFC's S4a gate list.

A supplementary `deno pack` comparison reported identical missing declaration
sets for 38 modules on the base and step 2. The archive retained bare workspace
imports. A successful member JSR dry run does not establish npm consumer closure.

## Retained inputs and evidence

The run-local files below are relative to `.llm/tmp/fresh3-s4a/` unless identified
as repository inputs. The source and test changes are committed. Scratch archives,
private locks, browser output and local gate receipts remain outside the diff.

| File or probe | SHA-256 |
| --- | --- |
| Repository `deno.json` | `53385999a2f5c57a19ebce666c0d33412f9bb13d348417e64929b7293b839f9c` |
| Repository `deno.lock` | `696cf36ab3a7285ce9adee90b07d3c90a167683ee37bf466a4edbd2e3b876161` |
| Repository `packages/fresh/deno.json` | `e2d387c46a8fddda2d79647e2d9dc09766adbbeb80d6bf3be1225486fe5e2bcf` |
| Repository `packages/fresh/package.json` | `64ac3232d3b338aabdb1b47db52bec24a480647874c715b39a8d0ce45ecf783d` |
| Repository `packages/fresh-ui/deno.lock` | `911876ad9fb78e5a4a9a91188d1ce616e657302f2bb615fb1904085b0b65fed3` |
| Repository `tools/compat/fresh-ui-preact11/deno.lock` | `c65d8250d66ee4d680f746277d97cdbe7fb58a8d84abcc5b57da15fd572b4e19` |
| `10.29.8/deno.lock` | `f24d2e84e2d341d8cb1ed87aefa585a76f949ce5f6754445e01405b7195bec11` |
| `10.29.8/stream.lock` | `f6ae2d226609f83305731eae55e1af0221b012b78f9c144c5779325e115203ae` |
| `11.2.0/deno.lock` | `81bb883b52cbc2fa2a1485cec7ce7e12cf1a52fdfc9d3ef525fd8e6a6d8047cf` |
| `11.2.0/stream.lock` | `a900b123f0e0014e86d193106cf2d346688bdf03a1b8b6d0bda84e952436a91c` |
| `baseline-browser` | `3bdb2fbec01898f6c0e06193d68b962614434c3efd1180beb35c9c68cd2baf44` |
| `baseapp-trace` | `b25be8e9951ad826a8bbe13071557d14f9b41a83258339b86e131ed093b2018a` |
| `all-control` | `f3c88dded132b359921b2ad4fecb7ab1e4da16080ffcf0147f97cef09f7d596f` |
| `without-control` | `2bba0d38533264ab997a218dafdae4f0040f1c252baa9ef78bea58bfdfbeaf2b` |
| `control-source/deno.lock` | `d65c87fa0815e986fe6b13eebeb85b72ea57133c6bd0ad621a509e1026fd0e91` |
| `control-browser` | `fdfaac605dccab984e35b694bc373c54ad8749fd2ecb5f0f8ec2a7ce86f7d33a` |
| `without-check-server` | `885c9e6bdc0118d46a8209d74f6db64c52d822644c5a109ecbaf170224b0ee2a` |
