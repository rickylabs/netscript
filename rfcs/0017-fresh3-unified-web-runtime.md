---
rfc: 0017
title: NetScript-Owned Fresh 3 Web Runtime (Vite 8 + Nitro v3 + Preact 11) and Unified Single-Runtime Deployment
status: Accepted
authors: ['@rickylabs']
created: 2026-12-03
tracking-issue: https://github.com/rickylabs/netscript/issues/2803
target-milestone: Fresh 3 Web Runtime
---

# NetScript-Owned Fresh 3 Web Runtime (Vite 8 + Nitro v3 + Preact 11) and Unified Single-Runtime Deployment

## Summary

This RFC establishes the architectural plan to **house a NetScript-owned fork of the Fresh 3
kernel** (`@frsh/fresh@3.0.0-alpha.202610031718`, MIT) inside a dedicated sibling workspace runtime
package (`packages/fresh-runtime` / `@netscript/fresh-runtime`, **Archetype 3 — Runtime/Behavior**)
on **Vite `8.4.1` (Rolldown + Oxc)**, **Nitro `3.0.261103-rc`**, and **Preact `11.2.0`**, while
migrating `@netscript/fresh`, `@netscript/fresh-ui`, `@netscript/cli`, `@netscript/aspire`,
first-party plugins (`plugins/ai`, `plugins/streams`), and the re-baselined single-runtime
composition architecture (**Epic `#823`**) onto a single coherent web-runtime platform.

Spike Lane 5 (`fresh3-vite8-nitro`) established substantial infrastructure gains for Vite 8 + Nitro
v3 (`21.45×` faster clean builds on 1 vCPU, `-68.4%` peak container memory vs Fresh 2, `-60.3%`
smaller production container image, `2.03×` faster cold start, `-28.7%` to `-45.7%` smaller gzip
client JS, zero runtime `node_modules/`, and `3.20×`–`5.62×` faster raw H3 `serverFetch()` transport
ceiling). Inspection of `@frsh/fresh` simultaneously identified five concrete upstream alpha defects
(`double renderToString()` in `dist/server/render.js`, `preact.render()` instead of `hydrate()`,
missing streaming SSR composition, broken pure `deno.json` Vite 8/Rolldown resolution + `srvx/deno`
abort warnings, and missing `RouteConfig` / programmatic routing seams), while the raw Nitro +
Preact 11 spike also changed hooks, serialization, assets, and shell code — leaving **causal
attribution of single-pass rendering overhead explicitly gated by `[web-runtime S7]`'s forked A/B
comparison** (`NETSCRIPT_FRESH_SSR_PASSES=1` vs `2`). Owning the modular TypeScript rewrite (`6,401`
total `dist/` JS LOC = `5,640` kernel + `761` vendored `devalue`) resolves every alpha defect
in-house, fixes navigation issues `#2623`, `#2624`, `#2625`, and `#2647` natively in the
Navigation-API partial engine and public `@netscript/fresh/navigation` coordinator, preserves **`+0`
root `packages/fresh/mod.ts` export delta** (Doctrine `F-5`), keeps an independently green catalog
contract on every commit slice, and emits a self-contained `.output/` artifact hosting web SSR
alongside co-hosted Hono/oRPC services (`rfcs/0011`, `rfcs/0012`).

---

## Governance, Umbrella Boundary & Related Issues (`F2`, `#2444`)

Per maintainer direction (`F2`), post-review issue filing creates a **standalone umbrella epic**
(`epic:web-runtime`, milestone **`Fresh 3 & Unified Web Runtime`**) cleanly partitioned from
adjacent platform umbrellas:

- **`epic:web-runtime` (this RFC umbrella):** Owns `packages/fresh-runtime`
  (`@netscript/fresh-runtime`), Vite 8 + Preact 11 catalog & UI migration, `@netscript/fresh`
  cutover, Nitro v3 `.output/` runtime artifact contract, CLI/compile/Aspire `.output/` integration,
  and `#823`'s re-baselined single-runtime composition spec. Never carries GitHub closing keywords
  itself.
- **`#892` (Deploy Adapters):** Retains cloud deployment adapter ownership (Cloudflare, Vercel, Fly,
  PaaS providers) consuming `.output/` cleanly.
- **`#830` (Desktop Packaging):** Retains desktop singleton-graph deployment ownership
  (`packages/desktop` / Tauri / CEF).
- **`#327` / `#823` Shared Containment:** Shared remediation tracking for `#451`, `#453`, `#454`,
  and `#455` remains intact as recorded on `#327` and `#823`.
- **`#2623`, `#2624`, `#2625`, `#2647` (Navigation Leaf Closures):**
  - `[web-runtime S2]` implements and Chromium-verifies the Navigation-API kernel repairs inside
    `packages/fresh-runtime` before `@netscript/fresh` consumers cut over, referencing
    `Refs #2623
    #2624 #2625 #2647` (without closing prematurely).
  - **`[web-runtime S4d]`** switches the public `@netscript/fresh/navigation` coordinator
    (`packages/fresh/src/runtime/navigation/coordinator.ts:148`) onto `@netscript/fresh-runtime`,
    lands the required public documentation (`#2624`, `#2647`), passes real-app Chromium Playwright
    tests calling `installPartialNavigationCoordinator()`, and **closes `#2623`, `#2624`, `#2625`,
    and `#2647`** via exact `Closes #...` keywords.
- **`#2444` (`deps: migrate to Fresh 3 with preact 11 and vite 8`):** Open backlog issue `#2444`
  currently conditions the migration on upstream `@fresh/core` 3.x reaching stability. Because
  NetScript now houses its owned fork (`@netscript/fresh-runtime`) rather than waiting on external
  upstream GA, **this RFC supersedes `#2444`'s upstream-wait premise** across `[web-runtime S4c-1]`
  / `[web-runtime S4c-2]` / `[web-runtime S4c-3]` (CLI pre-cutover registry + workspace catalog +
  Fresh/Vite 8/Preact 11 + legacy `@fresh/init` removal) and **`[web-runtime S6a/S6b]`** (standalone
  `.output/`, Aspire, plugins, and codemods). Update `#2444` post-acceptance to record the fork
  resolution, reference `#2444` in `S4c-2`/`S6a`, and carry `Closes #2444` on the final
  `[web-runtime S6b]` rollout PR.

---

## Motivation

### Why Fresh 2 (`@fresh/core@^2.3.3` + Vite `7.3.8`) Must Be Replaced

On rebased `origin/main` (`65652e201`, NetScript `0.0.10`, incorporating RFC `0014` S4–S6 `#2757`,
`#2759`, `#2761`), NetScript applications scaffolded by `@netscript/cli` bundle with Vite `7.3.8` /
Rollup into `_fresh/server.js` and ship the full Deno workspace (`packages/`, `plugins/`,
`contracts/`) inside runtime containers (`443.10 MB`). Under 1-vCPU DinD benchmark conditions
(`Wave F2 netscript-s1`), a single clean Vite 7 production build takes **`21,556.97 ms`**, and the
running Deno Fresh 2 container peaks at **`598.10 MiB`** container memory (`docker stats`, `4.75×`
Next.js 16 and `3.41×` Rails 8) with a **`695.96 ms`** cold start.

Four architectural pressures converge on the same runtime boundary:

1. **Unified Single-Runtime Composition (`#823`):** Re-baselined to align Aspire 17 (`AddDenoApp`),
   RFC `0011` (`@netscript/sdk/in-process`), RFC `0012` (oRPC v1 on `0.0.10`; oRPC v2 staged behind
   **RFC `0013` / PR `#2674`**), and Fresh 3 + Nitro v3 into one portable `.output/` artifact for
   single-node apps while keeping extraction to standalone Aspire services identical at the
   composition root.
2. **Fresh Navigation & Hydration Deficits (`#2623`, `#2624`, `#2625`, `#2647`):** Currently worked
   around by monkey-patching `globalThis.fetch` and `history.{pushState,replaceState}` inside
   `packages/fresh/src/runtime/navigation/coordinator.ts`, which remains structurally fragile for
   exact scroll preservation (`#2624`), non-`/partials/` region isolation & signal lifetime
   (`#2625`), native POST partial races & uncertain outcomes (`#2647`), and direct-only intent
   prefetch (`#2623`).
3. **Preact 11 Ecosystem Shift:** `preact@11.2.0` removes HTML/input/button/anchor attribute
   interfaces from `JSX.*` (`JSXInternal`) in favor of top-level `'preact'` exports
   (`preact@10.29.8` already exports `* from './dom'`, enabling safe pre-migration) and tightens
   ARIA role typing (`<a role='listitem'>` in
   `packages/fresh-ui/registry/components/ui/sidebar-shell.tsx`). At rebased `65652e201`,
   `@netscript/fresh-ui` also exports `./a2ui` and `./mcp-apps` (`91` Preact 11-migrated files
   total: `87` `JSX.*` + `4` non-`JSX.*` `Toast.tsx`, `hover-card.tsx`, `desktop-update-prompt.tsx`,
   and test DOM fixture `minimal-dom.ts`), and `@netscript/fresh` runs **8** Playwright browser
   suites.
4. **Upstream Alpha Gaps:** Consuming `@frsh/fresh@3.0.0-alpha.202610031718` verbatim performs
   double rendering (`renderPage()` calling `renderToString` twice), calls `preact.render()` instead
   of `hydrate()`, lacks native `renderToReadableStream` integration, breaks `defineFreshApp` /
   `definePage` / `definePartial` / `DeferPage` / `DeferIsland`, and fails `deno.json`-only Vite
   resolution without a `package.json` shim.

### Measured Before vs. After Evidence (Spike Lane 5, 1-vCPU DinD + Chromium 156)

Every value below comes directly from `results/spikes/fresh3-vite8-nitro/summary.json` and
`extended/subsystems/wave2/summary.json` under sequential DinD locks (`--cpus=1.0 --cpuset-cpus=2`).
Memory numbers in both Wave F2 and Spike Lane 5 record **sampled container memory**
(`docker stats
--no-stream {{.MemUsage}}` via `harness-lib.ts:661` -> `appPeakMemMiB` in
`summary.json:75`), **not** single-process Linux RSS:

| Target (`stack-variant`)                                                 |      Clean Build (`ms`) | SSR RPS (`c=16`, `p50/p99 ms`) | Stream TTFC (`ms`) | Cold Start `p50` (`ms`) | Client JS Raw/Gzip (`KB`, chunks) | Hydration (`ms`) | App Img (`MB`) | Peak Container Mem (`MiB`) | LH Cold/Warm Perf (Cold LCP `ms`) |
| ------------------------------------------------------------------------ | ----------------------: | -----------------------------: | -----------------: | ----------------------: | --------------------------------: | ---------------: | -------------: | -------------------------: | --------------------------------- |
| `netscript-s1` (Wave F2 Fresh 2 + Vite 7)                                |               21,556.97 |         476.51 (`33.74/85.13`) |               5.71 |                  695.96 |             103.38 / 37.08 (`12`) |              740 |         443.10 |                     598.10 | `99` / `100` (`843.65`)           |
| `fresh3-deno-s1` (Alpha Fresh 3 + Vite 8 + Deno `2.9.8`)                 | **1,005.01** (`21.45×`) |         475.46 (`31.84/89.50`) |               7.12 |                  343.11 |              73.67 / 26.42 (`10`) |              581 |     **175.88** |                     188.90 | `99` / `100` (`805.41`)           |
| `fresh3-node-s1` (Alpha Fresh 3 + Vite 8 + Node `24.20`)                 |   **980.06** (`22.00×`) |         472.10 (`29.79/98.48`) |               8.50 |              **330.02** |              73.67 / 26.42 (`10`) |              548 |         231.49 |                     269.10 | `99` / `100` (`804.70`)           |
| `nitro-preact-deno-s1` (Raw Nitro v3 + Preact 11 + Deno `2.9.8`, `#823`) |     1,136.00 (`18.98×`) |     **966.90** (`14.84/44.21`) |               9.56 |                  330.27 |           **60.25 / 20.12** (`1`) |              631 |     **175.76** |                 **132.90** | **`100` / `100`** (`687.37`)      |
| `nitro-preact-node-s1` (Raw Nitro v3 + Preact 11 + Node `24.20`, `#823`) |   **958.94** (`22.48×`) |         928.83 (`14.21/46.01`) |           **3.83** |                  359.51 |           **60.25 / 20.12** (`1`) |              550 |         231.38 |                     193.40 | **`100` / `100`** (`690.31`)      |
| **S7 Binding Budget (`@netscript/fresh-runtime` Deno S1)**               |          **`<= 2,500`** |                   **`>= 850`** |       **`<= 7.0`** |            _Obs <= 360_ |                **`<= 27.0` gzip** |     _Obs <= 600_ |   _Obs <= 180_ |               **`<= 165`** | **`>= 99` Cold** (_Warm 100 obs_) |

Additionally, 3-hop in-process dispatch via Nitro `serverFetch()` (`nitro-preact-deno-s1`, `c=16`,
3s) measured **`9,244.09` RPS** (`1.32 ms` p50, **`3.20×`** faster than HTTP loopback `2,887.19`
RPS) and **`6,469.42` RPS** on Node 24 (**`5.62×`** faster than loopback `1,151.68` RPS) —
representing raw H3 transport ceiling without `@netscript/service` Zod validation or KV middleware
(`479.46` RPS on `netscript-s2-in-process`). Causal single-pass vs two-pass attribution on identical
runtime code is explicitly verified in `[web-runtime S7]`.

---

## Guide-level explanation

From an application developer's perspective, page/partial/UI authoring ergonomics remain NetScript
canonical (`defineFreshApp`, `definePage`, `definePartial`, `DeferPage`, `Form`, `KeyedPartial`,
`@netscript/fresh-ui`), while transport/composition wiring, build tooling, and deployment output
become unified and compile against shipped SDK and service interfaces (`packages/sdk/deno.json`,
`packages/service/src/types.ts:98`):

1. **Single Composition Root (`main.ts` / server bootstrap) & Dependency-Injected Service Clients:**
   Transport mode (`in-process` vs `http`), `captureInProcessRootSnapshot()`, `service.start()`
   (`packages/service/src/builder/service-builder-impl.ts:741` returning `StartedService` with
   `{ app, name, stop }`), single registration into `@netscript/sdk/in-process`, and Nitro shutdown
   drain (`ordersServiceHandle.stop()`) live **exclusively in the app's composition root** — never
   inside individual route files. Switching between unified single-runtime `.output/` (`#823`) and
   distributed Aspire macro-services requires zero edits in `routes/**`:

   ```ts
   // apps/web/main.ts (Composition Root — compiles cleanly with `deno check`)
   import process from 'node:process';
   import { createServiceClient } from '@netscript/sdk/client';
   import { getServiceUrl } from '@netscript/sdk/discovery';
   import {
     captureInProcessRootSnapshot,
     createInProcessTransport,
     registerInProcessService,
   } from '@netscript/sdk/in-process';
   import { defineFreshApp } from '@netscript/fresh/server';
   import type { StartedService } from '@netscript/service';
   import { ordersContract } from '../../services/orders/contracts/v1.ts';
   import { ordersServiceBuilder } from '../../services/orders/app.ts';
   import type { State } from './utils.ts';

   const remoteOrdersUrl = process.env.services__orders__http__0;
   const unifiedMode = !remoteOrdersUrl;

   let ordersServiceHandle: StartedService | undefined;
   if (unifiedMode) {
     captureInProcessRootSnapshot();
     ordersServiceHandle = await ordersServiceBuilder.start();
     // Registered ONCE at composition root (never duplicated inside defineFreshApp).
     registerInProcessService('orders', ordersServiceHandle.app, { replace: false });
   }

   export const ordersClient = createServiceClient({
     serviceName: 'orders',
     // Distinct routerName verifies /api/rpc/v1/<routerName> mapping separately from serviceName.
     routerName: 'orders-rpc',
     contract: ordersContract,
     transport: unifiedMode ? createInProcessTransport() : { kind: 'http' },
     resolveServiceUrl: unifiedMode
       ? undefined
       : (serviceName, protocol) => getServiceUrl(serviceName, protocol),
   });

   export const app = defineFreshApp<State>({
     name: 'web',
     // Optional Nitro mount of already-started handle (mount uses `handle.app.fetch(req)` and hooks
     // Nitro `close` lifecycle -> `await ordersServiceHandle.stop()`).
     unifiedServices: ordersServiceHandle
       ? { orders: { handle: ordersServiceHandle, routerName: 'orders-rpc' } }
       : undefined,
     middleware: [
       (ctx) => {
         ctx.state.ordersClient = ordersClient;
         return ctx.next();
       },
     ],
   });
   ```

   ```tsx
   // apps/web/routes/orders/index.tsx (Transport-agnostic Route!)
   import { appRoutes } from '@app/router.ts';
   import { definePage } from '@app/utils.ts';

   export const ordersPage = definePage()
     .withRoute(appRoutes.orders)
     .withLayer('panel', OrdersView, {
       loader: async (ctx) => ({
         orders: await ctx.state.ordersClient.list(),
       }),
     })
     .withStreaming()
     .withLayout((slots) => slots.panel())
     .build();

   export const { handlers, default: page } = ordersPage;
   export { page as default };
   ```

2. **Vite 8 + Nitro v3 App Config (`apps/web/vite.config.ts`) & Standalone `.output/` Artifact:**

   ```ts
   import tailwindCSS from '@tailwindcss/vite';
   import { defineConfig } from 'vite';
   import { createNetScriptVitePlugin } from '@netscript/fresh/vite';

   export default defineConfig({
     plugins: [
       createNetScriptVitePlugin({
         // Composes @netscript/fresh-runtime/vite + Nitro v3 + Deno deno.json resolution +
         // embeds static runtime health manifest + optional unified serverDir mounts.
         unifiedRuntime: { serverDir: 'server' },
       }),
       tailwindCSS(),
     ],
   });
   ```

   Running `deno task build` invokes Vite 8 / Rolldown (`~1.0 s`) and emits `.output/`
   (`.output/server/index.mjs`, `.output/public/**`, `.output/nitro.json`, `.output/deno.json` on
   `deno-server`, `.output/package.json` on `node-server`, `.output/THIRD_PARTY_NOTICES.md`, and
   `.output/public/THIRD_PARTY_NOTICES.txt`). Copying **only `.output/`** outside the repo checkout
   runs cleanly via `deno run -A --unstable-no-legacy-abort .output/server/index.mjs` or
   `node .output/server/index.mjs` with working SSR, hashed assets, mounted service RPC & REST
   endpoints, and healthy JSON `/health` reporting connected services.

3. **Migrating Existing Fresh 2 / Preact 10 Apps:** Existing `apps/*` upgrade deterministically via:
   ```sh
   netscript ui:migrate preact11 --app web --dry-run
   netscript ui:migrate fresh3 --app web --dry-run
   ```
   Updating `JSX.*` attribute imports to `'preact'`, fixing `<a role='listitem'>` in
   `sidebar-shell.tsx`, updating `deno.json` (`_fresh/` -> `.output/`,
   `--unstable-no-legacy-abort`), `vite.config.ts`, `createDefine` imports (`'fresh'` ->
   `'@netscript/fresh/server'`), `Partial` imports in `_layout.tsx`, `IS_BROWSER`, `HttpError`, and
   static `export const handler` patterns with atomic rollback on ambiguity.

---

## Reference-level explanation

### §1. Housing Boundary, Doctrine Archetype 3, Licensing, `rou3`, `deno.lock` & Catalog Contract

#### §1.1 Dedicated Sibling Package `packages/fresh-runtime` (`@netscript/fresh-runtime`)

NetScript **rejects** both consuming `npm:@frsh/fresh@3.0.0-alpha.202610031718` as an external
dependency and nesting the forked kernel inside `packages/fresh/src/internal/`. Instead, NetScript
houses the fork inside **`packages/fresh-runtime`** (`@netscript/fresh-runtime`), implementing
**Archetype 3 — Runtime/Behavior** (`docs/architecture/doctrine/06-archetypes.md:85`):

- **Archetype 3 Behavioral Mapping (`packages/fresh-runtime`):**
  - **Lifecycle (`start` / `stop`):** Explicit server/app lifecycle hooks wrapping Nitro's server
    startup and `close` shutdown hook so co-hosted `StartedService` handles invoke `handle.stop()`
    cleanly on drain.
  - **Per-request State Isolation:** Zero mutable module-level render state (`currentRender`,
    `currentConfig`); active SSR render & config state lives inside request-scoped
    `AsyncLocalStorage<ServerRenderContext>` (`node:async_hooks`) propagated cleanly across `await`
    and Suspense boundaries.
  - **Port / Runtime Boundaries:** Vite 8 + Rolldown + Nitro v3 preset wiring isolated strictly
    under `src/build/nitro-preset.ts` (`deno-server` canonical, `node-server` portable), keeping
    runtime entrypoints Node/Deno env-portable while passing workspace `deno task lint`
    (`no-process-global`, `no-node-globals` explicitly scoped via `node:process` where runtime
    portability requires it).
  - **Diagnostics & Cancel Safety:** Structured request/SSR error extraction, telemetry span
    forwarding, and stream cancellation routed through `AbortSignal` / readable cancel controllers
    without calling `.cancel()` on locked streams.
- **Why Sibling Package over `packages/fresh/src/internal/`:**
  1. Isolates MIT upstream copyright/notices (`@frsh/fresh`, vendored `devalue`, Preact DOM prop
     port) cleanly from `@netscript/fresh`'s Apache-2.0 DSL and Durable Streams/AI code.
  2. Keeps `@netscript/fresh/{ai,ai/sandbox,query,streams,navigation}` browser-safe without pulling
     Vite 8, Rolldown, Nitro, `@prefresh/vite`, or `magic-string`
     (`tests/ai-browser-import_test.ts`).
  3. Splits monolithic upstream bundles (`dist/server/render.js` `1,127` LOC;
     `dist/client/partials.js` `799` LOC) so **every source file satisfies strictDoctrine caps
     (`<= 500` LOC generally; `<= 300` under `domain/`, `*types.ts`, `*schemas.ts` per
     `check-doctrine.ts:374`)** enforced by a failing CI gate, since `check-doctrine.ts:373-408`
     only emits `WARN`.
  4. Guarantees **`+0` root `packages/fresh/mod.ts` export delta** (`F-5`, verified by a failing
     exact 5-symbol AST/JSON export equality test `root-surface-freeze_test.ts`, because
     `surface-diff.ts:252-257` only fails on `undeclaredMajors` and permits additive exports!).

#### §1.2 Doctrine Folder Layout (`packages/fresh-runtime`)

Every directory enforces `<= 12` immediate children, max depth `<= 3` below `src/` (`F-16`), zero
`utils/`/`helpers/`/`common/`/`interfaces/` folders (`F-11`), zero nested `src/` barrels (`F-18`),
and strict line caps (`F-1`):

```text
packages/fresh-runtime/
├── deno.json                      # name: "@netscript/fresh-runtime", "license": "Apache-2.0", strict publish.include
├── THIRD_PARTY_NOTICES.md         # Verbatim MIT notices: @frsh/fresh, devalue (2018-19), Preact setProperty (2015-present)
├── UPSTREAM.md                    # Pinned baseline SHA/tarball, patch ledger & cherry-pick policy
├── README.md                      # Archetype 3 lifecycle, permissions, standalone .output/ docs & quickstart
├── mod.ts                         # Thin root (<= 15 exports: App, createDefine, defineConfig, Head, Partial, navigating)
├── scripts/
│   └── check-upstream-delta.ts    # Computes structured diff vs pinned @frsh/fresh@3.0.0-alpha.202610031718
├── src/
│   ├── domain/                    # Pure types (<= 300 LOC each), RouteConfig, HandlerResult, Error types
│   ├── server/
│   │   ├── app.ts                 # App class (.use, .get/.post/.all subrouter via rou3@1 / H3)
│   │   ├── context.ts             # RequestContext, MiddlewareContext, waitUntil, redirect, isPartial
│   │   ├── handler.ts             # Route + layout + middleware + partial dispatch + handler/handlers compat
│   │   ├── render-hooks.ts        # Preact options hooks reading AsyncLocalStorage<ServerRenderContext>
│   │   ├── render-page.ts         # Single-pass sync & streaming HTML renderer + buffered/reconciled <Head>
│   │   ├── render-partial.ts      # Partial fragment slicing, head delta & island state emission
│   │   ├── serialization.ts       # Vendored devalue (isolated) + signals/events serializer
│   │   └── modules.ts             # Route/layout/middleware/config validators
│   ├── client/
│   │   ├── boot.ts                # ./internal/client boot (DEV preact/debug + islands/partials)
│   │   ├── islands.ts             # preact.hydrate() + createRootFragment + bootNodes + MIT setProperty attribution
│   │   ├── partials-engine.ts     # Navigation API interceptor, decoupled region AbortController (#2625), POST fence (#2647)
│   │   ├── partials-dom.ts        # Fragment swap, kept islands, exact X/Y scroll retention (#2624), head sync
│   │   ├── partials-prefetch.ts   # Opt-in same-origin GET f-intent="prefetch" + drain-to-EOF (#2623)
│   │   ├── signals.ts             # Built-in reactive signals & prop/text bindings
│   │   ├── events.ts              # Serializable event binding hydration
│   │   ├── head.ts                # Client <Head> reconciliation & dedupe
│   │   ├── markers.ts             # Comment marker walker/pairer
│   │   └── slot.ts                # Grafted island slot support
│   ├── runtime/                   # Shared isomorphic components: Head, Partial, navigating, IS_BROWSER (@deprecated{removal: 0.2}), errors
│   ├── build/
│   │   ├── vite-plugin.ts         # Fresh 3 + Vite 8/Rolldown + Deno deno.json resolveId + runtime-manifest + Nitro + Prefresh
│   │   ├── fs-routes.ts           # routes/ + (_islands)/ + entry.{client,server} + RouteConfig + additionalRouteRoots
│   │   ├── codegen.ts             # Virtual route/router/ssr/client module generation (@netscript/fresh-runtime/*)
│   │   ├── island-transform.ts    # SSR __FRESH_SERIALIZABLE_FUNCTION instrumentation via magic-string
│   │   ├── types-codegen.ts       # .fresh/types/* + tsconfig generation
│   │   └── nitro-preset.ts        # Dual deno-server / node-server Nitro v3 config, THIRD_PARTY_NOTICES emission & serverDir
│   └── entrypoints/               # Thin concrete subpath entries (vite, types, errors, runtime, signals, events, serializable, nitro, internal-client, internal-server)
└── tests/
```

#### §1.3 Third-Party Code Audit & Verbatim Notice Content Verification (`M5`)

Three upstream MIT sources enter `@netscript/fresh-runtime` and MUST preserve verbatim notice texts
in **both** the published JSR tarball (`packages/fresh-runtime/deno.json` `"publish.include"`
includes `THIRD_PARTY_NOTICES.md`) **and** both emitted Nitro runtime paths
(`.output/THIRD_PARTY_NOTICES.md` and `.output/public/THIRD_PARTY_NOTICES.txt` via
`nitro-preset.ts`):

1. **`@frsh/fresh@3.0.0-alpha.202610031718` kernel** (`MIT`,
   `Copyright (c) 2026 the Fresh authors`).
2. **Vendored `devalue` serializer** (`dist/vendor/devalue/LICENSE`, `MIT`,
   `Copyright (c) 2018-19`).
3. **Preact DOM property setter port** (`setProperty` / `IS_NON_DIMENSIONAL` in
   `dist/client/islands.js:355`, `MIT`, `Copyright (c) 2015-present Jason Miller` / Preact
   contributors).

S1 & S6 acceptance tests assert non-empty verbatim **text matches** (all three copyright strings and
MIT license clauses) inside packed dry-run file outputs AND inside both `.output/` paths — never
mere filename presence.

#### §1.4 Strict `isolatedDeclarations`, Pre-Merge Doc-Lint vs JSR `F-7`, `deno.lock` & Scoped Catalog Gates (`B1`, `M5`)

- **JSR Readiness (`F-6`, `F-7`):** `packages/fresh-runtime` compiles cleanly with
  `isolatedDeclarations: true` and is **NOT** added to `ORPC_SLOW_TYPES_ALLOWLIST`
  (`.llm/tools/fitness/audit-jsr-package.ts:57`). Gate distinction per
  `docs/architecture/doctrine/09-anti-patterns-and-fitness-functions.md:262`:
  - **Pre-merge (`S1`):** `deno doc --lint` reports **`0` diagnostics** across every declared
    entrypoint, and `deno publish --dry-run --allow-dirty` succeeds with zero slow-type errors.
  - **JSR Doc-Score (`F-7`):** JSR's external package documentation score (`100` required for stable
    packages, or `@experimental` declaration on pre-1.0 alpha/canary) is verified
    post-canary/publish in the JSR release pipeline (not conflated with local `deno doc --lint`).
- **`deno.lock` & Catalog Contract Across `S1a`–`S4c-3` (`B1`):** Every slice owns the exact
  lockfile updates required to keep `--frozen` checks green for its new dependency graph while never
  breaking `packages/cli/src/kernel/constants/scaffold/scaffold-app-catalog_test.ts` or
  `packages/fresh/tests/package-manifest_test.ts`:
  1. **`[web-runtime S1a]`–`[web-runtime S1c]`:** `S1a` adds `nitro: "3.0.261103-rc"`,
     `rolldown: "^1.2.12"`, `@prefresh/vite: "^4.0.1"`, `magic-string: "^1.4.2"`, and
     `srvx: "^1.0.8"` to root `deno.json` `"catalog"` (root `deno.json:3-9` ALREADY declares
     `"packages/*"`, which auto-discovers `packages/fresh-runtime` — do NOT add a duplicate
     `./packages/fresh-runtime` entry in root `deno.json` `"workspace"` or
     `discoverWorkspaceMembers()` will double-count `workspaceMembers`);
     `packages/fresh-runtime/deno.json` declares `"version": "0.0.10"` (matching root `deno.json:2`)
     and `"license": "Apache-2.0"`, uses `"catalog:"` for those 5 deps, and keeps scoped `"npm:..."`
     pins ONLY for `vite@8.4.1`, `preact@^11.2.0`, and `rou3@^1.0.0`. To prevent
     `resolveWorkspaceSurface()` (`.llm/tools/docs/snippet-workspace.ts`) from throwing on
     per-member `vite`, `preact`, and permanent `rou3` (`^0.7.12` in `packages/service` vs `^1.0.0`
     in `packages/fresh-runtime`) divergences, `S1a` extends `snippet-workspace.ts`,
     `snippet-compiler.ts`, and `jsdoc-example-compiler.ts` to emit W3C/Deno import-map `scopes`
     driven by an explicit `SCOPED_MEMBER_IMPORTS` allowlist (`packages/service/deno.json`: `rou3`;
     `packages/fresh-runtime/deno.json`: permanent `rou3` + temporary `S1a`–`S4c-2` `vite`,
     `preact`, `preact/hooks`, `preact/jsx-runtime`, `preact/jsx-dev-runtime`), preserving strict
     conflict errors for all non-allowlisted imports. Both root `deno.lock` and member-private
     `packages/fresh-ui/deno.lock` (`deno task --cwd packages/fresh-ui lock:update`, keeping
     `"preact": "npm:preact@^10.29.8"` in `packages/fresh-ui/deno.json` until `S4c-2`) update ONLY
     for the new workspace graph (`S1a`, and conditionally in `S1c` if any new npm transitive
     enters) so `deno task deps:check` (`check-private-lock-workspace.ts`) and `packages/fresh-ui`'s
     `--frozen` tasks remain green, while `root/deno.json` `"catalog"."vite"` (`7.3.8`), `"preact"`
     (`^10.29.8`), `packages/fresh/deno.json`, `packages/fresh-ui/deno.json`, and
     `SCAFFOLD_APP_CATALOG` stay untouched (`scaffold-app-catalog_test.ts` remains 100% green).
     Catalog compliance is enforced via
     `scan-npm-catalog-compliance.ts --fail-on-package-prefix=...` for all 5 newly added catalog
     deps (`nitro`, `rolldown`, `@prefresh/vite`, `magic-string`, `srvx`).
  2. **`[web-runtime S3d]` (Root-Check-Isolated `--frozen`-Safe UI Harness):** Because
     `packages/fresh-ui/deno.json:32,61,64` retains `"preact": "npm:preact@^10.29.8"`
     (`--lock=deno.lock --frozen`) AND root `deno.json:39,170,181`
     (`run-deno-check.ts`/`run-deno-lint.ts`/`run-deno-fmt.ts`) scans
     `--root packages --root plugins` without reading per-member `exclude` fields, `S3d` places the
     `5` isolated Vite `8.4.1` + Preact `11.2.0` harness files OUTSIDE `packages/` under
     **`tools/compat/fresh-ui-preact11/`** (`deno.json`, `deno.lock`, `fixture/vite.config.ts`,
     `fixture/app.tsx`, `preact11-stack_browser.ts`), leaving both `packages/fresh-ui`'s `--frozen`
     Preact 10 checks AND root `deno task check` / `lint` / `fmt:check` completely clean until `S4d`
     deletes the temporary harness.
  3. **`[web-runtime S4c-1]` / `[web-runtime S4c-2]` / `[web-runtime S4c-3]` (Zero-Breakage CLI
     Registry + Atomic Catalog Cutover + Legacy Adapter Removal, Zero Bare-Specifier Import-Map
     Aliases):**
     - First, **`S4c-1` (`28` files; Vite 7 / Preact 10 untouched)** adds `@netscript/fresh-runtime`
       (`./`, `./runtime`, `./vite`) to CLI JSR specifiers
       (`packages/cli/src/kernel/constants/jsr-specifiers.ts:8`), `scaffold-packages.ts:60`,
       `scaffold-workspace-packages.ts`, `netscript-web-runtime-closure{,_test}.ts`,
       `dependency-closure-verifier{,_test}.ts`, `import-resolver.ts:113`,
       `local-import-resolver.ts:48`, `packages-copier{,_test}.ts` (adding `".output"` ignore),
       `plugin-file-collector.ts:40` (`'.output'` ignore), `jsr-import-resolver{,_test}.ts:82`,
       `workspace-mutator{,_test}.ts`, `generate-app-deno-json.ts:49-116`
       (`resolveNetScriptImports`), `generators-config_test.ts`, `packed-build.ts:19` (`'.output'`
       ignore), `showcase/ai/app/page.tsx.template` (`@netscript/fresh-runtime/runtime`),
       `showcase/ai/app/NorthwindChat.tsx.template:52,55` (`useRef<... | undefined>(undefined)`),
       regenerated `embedded.generated.ts`, `showcase-ai/fixture.ts:159`
       (`@netscript/fresh-runtime`), `probe-generated-guarded-service.ts:147` (forwarding
       `'@netscript/fresh-runtime'` alongside conditional `appConfig.imports.fresh` during
       transition), `generated-guarded-service_test.ts:64,111,142` (`utils.ts` ->
       `@netscript/fresh-runtime` + mapping `@netscript/fresh-runtime` in `imports.json`),
       `generated-browser-auth-policy_test.ts:51,68` (`@netscript/fresh-runtime`), and
       `plugins/streams/src/adapter/resources/{consumer/consumer.stub.ts,resources.test.ts}` (`:113`
       / `:121` / `:192` -> `@netscript/fresh-runtime`, keeping `deno task check:emitted-samples`
       green) — eliminating bare-specifier `'fresh'` aliases cleanly on Preact 10 prior to Vite 8
       cutover.
     - Second, **`S4c-2` (`29` files)** atomically updates `root/deno.json` `"catalog"`
       (`vite: "8.4.1"`, `preact: "^11.2.0"`), root `deno.lock`, `packages/fresh/deno.json`,
       `packages/fresh-ui/deno.{json,lock}`, `packages/fresh-ui/registry.json`
       (`3847, 3926, 5554,
       5586, 5617, 5649` -> `"npm:preact@^11.2.0"`) + regenerated
       `packages/fresh-ui/src/registry/assets/registry.generated.ts`,
       `packages/fresh-ui/tests/registry/markdown-renderer.test.ts:74,256` (`preact@^11.2.0` +
       `.output/server/index.mjs`), `fresh-compat.ts`, `vite.ts` (**without `S5`'s
       `unifiedRuntime`**), `tests/_fixtures/{vite,browser}-runtime.ts`,
       `tests/package-manifest_test.ts:18-24` (asserts `"catalog:"` in workspace `deno.json`,
       verifies resolved `deno pack` / `deno publish --dry-run` `npm:` specifiers for all 5
       `runtimeCatalogDependencies`, and executes a clean-`DENO_DIR` Vite 8 SSR probe),
       `SCAFFOLD_APP_CATALOG` + `_test` (drops `FRESH_CORE`, `SCAFFOLD_APP_IMPORTS.fresh`,
       `SCAFFOLD_APP_IMPORTS['@fresh/plugin-vite']` — zero `'fresh'` import-map aliases; keeps ONLY
       unused `FRESH_PLUGIN_VITE` string constant for `fresh-adapter.ts` until `S4c-3`),
       `generate-app-deno-json.ts:139-153`
       (`start: 'deno run -A --unstable-no-legacy-abort .output/server/index.mjs'`, dropping
       `@fresh/update` & `'fresh'` lint tag, setting `exclude: ['**/.output/*']`),
       `packages/cli/src/kernel/templates/app/{generators-config_test.ts:112,165-188,427-432,route-templates_test.ts:355,production-theme_test.ts:23-41}`
       (`production-theme_test.ts` captures `createNetScriptVitePlugin` options), core CLI templates
       (`vite.config.ts.template` preserving verbatim
       `ignore: mode === 'development' ? [] : [DESIGN_ROUTE_GROUP_PATTERN],` & `islandSpecifiers` on
       `createNetScriptVitePlugin`, `utils.ts.template` `@netscript/fresh-runtime`,
       `routes/_layout.tsx.template` `@netscript/fresh-runtime/runtime`), regenerated
       `embedded.generated.ts`, `generated-browser-fixture.ts:3,101-108` (`Middleware` + `utils.ts`
       -> `@netscript/fresh-runtime`), `generated-quality-probes.ts:148,182`,
       `generated-client-cache_test.ts:15,103,147-164,190-217` (Nitro
       `.output/public/.vite/manifest.json` `"name": "fresh.boot"`, `.output/nitro.json`
       `"serverEntry": "server/index.mjs"`, `PORT`/`HOST` env vars),
       `plugins/streams/src/adapter/resources/resources.test.ts:193-194` (`preact@^11.2.0` +
       `'preact/hooks': 'npm:preact@^11.2.0/hooks'`),
       `.llm/tools/fitness/check-scaffold-provider-boundary.ts:4` (`npm:vite@7.3.8` ->
       `npm:vite@8.4.1`), and `export-surface-corpus.generated.ts`.
     - Third, **`S4c-3` (`20` files)** switches `packages/fresh-runtime/deno.json` temporary
       `vite`/`preact` `npm:` pins to `"catalog:"`, retires the legacy `@fresh/init` adapter &
       `FRESH_PLUGIN_VITE` across `scaffold-app-catalog{,_test}.ts`, `fresh-adapter{,_test}.ts`, and
       `write-init.ts` (writing Vite 8 apps directly via `writeNormalizedAppFiles`), drops the
       legacy `appConfig.imports.fresh` fallback in `probe-generated-guarded-service.ts:147`, and
       updates all remaining Preact 10 references across CLI/plugins/tests/tools
       (`registry-deno-json.ts:7`
       - `_test.ts:98`, `plugins/ai/src/adapter/{plugin.ts:41,resources/resources.test.ts:90}`,
         `packages/fresh-ui/tests/{contracts/utility-prose.ts:50,registry/gaps-install.test.ts:43,registry/secret-kv-chips-lock.test.ts:18}`,
         `render-resource-slice_test.ts:384-385,441-475`,
         `tools/docs-site/fresh-ui/generate.ts:105-107`, and
         `tools/fresh-ui-browser/{gap.deno.json:13,render-variant-cases.mjs:1,variant-parity.imports.json:3-8}`),
         and updates `.llm/tools/docs/snippet-workspace.ts` to strip temporary `vite`/`preact*`
         entries from `SCOPED_MEMBER_IMPORTS['packages/fresh-runtime/deno.json']` (leaving only
         permanent `rou3`). Note: **Never** invoke bare
         `scan-npm-catalog-compliance.ts --fail-on-violation` workspace-wide (149–154 pre-existing
         findings incl. `packages/service/deno.json:29`'s retained `rou3` pin!). Enforce compliance
         via a **failing scoped filter** over `scan-npm-catalog-compliance.ts
       --json`
         asserting `0` findings across `packages/fresh-runtime/deno.json`,
         `packages/fresh/deno.json`, and `packages/fresh-ui/deno.json` for adopted packages (`fresh`
         & `fresh-ui` in `S4c-2`; all three in `S4c-3`) alongside
         `deno task check:scaffold-versions`.
     - Fourth, **`S4d` (`22` files)** switches public `coordinator.ts:148` (+
       `coordinator_test.ts`), updates docs (+ `docs/site/reference/fresh-runtime/index.md`,
       `docs/site/_data/xref.ts`, `.llm/tools/docs/check-exports-drift.ts`, & `4` regenerated
       doc/provenance carriers), runs real-app Chromium Playwright suites, registers resolver suites
       in `packages/fresh/deno.json:27`, and deletes `tools/compat/fresh-ui-preact11/`.

#### §1.5 `rou3` Versioning Boundary (`B2`)

Inspection of workspace `deno.lock:211,1943,3099-3104` and pinned manifests shows **four `rou3`
references** in the combined graph:

- `packages/service/deno.json:29` -> **`npm:rou3@^0.7.12`** (resolved `@0.7.12`, also used by
  `@orpc/openapi` at `deno.lock:1943`).
- `better-call@1.4.6` (`deno.lock:3099-3104`) -> transitively resolves **`rou3@0.9.2`** inside the
  auth dependency tree.
- Upstream `@frsh/fresh@3.0.0-alpha.202610031718/package.json:80` -> `^0.11.0`.
- Upstream `nitro@3.0.261103-rc/package.json:84` -> **`^1.0.0`**.

**Locked Decision:**

- **`@netscript/fresh-runtime` & Nitro standardize on `rou3@^1.0.0`** (eliminating `.output/`
  `0.11.0` + `1.0.0` duplication).
- **`@netscript/service` explicitly retains `npm:rou3@^0.7.12`** (logged in
  `.llm/harness/debt/arch-debt.md` as a permitted non-catalog pin so OpenAPI matcher precedence does
  not silently shift); `better-call`'s transitive `rou3@0.9.2` remains isolated cleanly to auth
  internals.
- **Failing S1 Graph & Matcher Gate (`[web-runtime S1c]`):** Acknowledge `.llm/tools/deps/why.ts:82`
  (`deps:why`) is informational only. Add failing test
  **`packages/fresh-runtime/tests/rou3-graph_test.ts`** inspecting `deno info --json` for the three
  target graphs (`packages/service/mod.ts`, `packages/fresh-runtime/mod.ts`, and
  **`packages/fresh-runtime/src/entrypoints/vite.ts`**) and failing unless: `@netscript/service`
  resolves ONLY `0.7.x`, `@netscript/fresh-runtime` generated matcher + Nitro resolve ONLY `1.0.x`,
  and zero `rou3@0.11.0` exists anywhere in those targets — verified alongside
  `contract-procedure-index-conformance_test.ts` (`0.7.12`) and
  `packages/fresh-runtime/tests/router-specificity_test.ts` (`1.0.0`).

---

### §2. Five Mandatory Upstream Alpha Defects Fixed In-House (`B4`, `M1`–`M4`)

#### Defect 1 — Single-Pass Renderer, Shell Contract, `<Head>`, `AsyncLocalStorage` & `srvx/deno` Abort (`B4`)

- **Upstream Root Cause:** `dist/server/render.js:206-270` stores mutable module-level globals
  (`currentRender`, `currentConfig`), always executes two `renderToString()` passes, expects
  `DefaultApp = (props) => h('html', ..., props.children)` (so passing only `Component` leaves
  `DefaultApp` body empty), and omits `renderToReadableStream`. Meanwhile
  `packages/fresh/src/runtime/server/stream.ts:106,117` calls `renderStream.cancel()` inside
  `onAbort` (risking locked-stream failure), and
  `packages/fresh/tests/stream-eventsource-terminal_browser.ts:39` launches raw `Deno.serve` rather
  than `srvx/deno`.
- **In-House Contract:**
  1. **Dual Shell Convention (`src/server/render-page.ts`):** Construct lazy `<InnerPage />` and
     pass `{ ...pageProps, Component: InnerPage, children: h(InnerPage, null) }` into `h(App, ...)`,
     satisfying **both** NetScript `_app.tsx` (`Component`) AND upstream `DefaultApp`
     (`props.children`) in **one** render pass with zero empty bodies (gated via single-pass
     counter).
  2. **Per-Request `AsyncLocalStorage<ServerRenderContext>` (`src/server/render-hooks.ts`):** Wrap
     every sync and streaming render inside `renderContextStorage.run(ctx, ...)` so concurrent
     suspended renders isolate `<title>`, `<Head>`, island props, signal IDs, and `renderConfig`
     across every `await` boundary.
  3. **Pre-Flush & Post-Flush `<Head>` Metadata (`define-page/runtime/render.tsx:71`):** Collect
     `withMeta` / synchronous `<Head>` entries before releasing the opening `<head>...</head>` flush
     buffer, and emit inline `<template data-fresh-head>` reconciliation deltas for late Suspense
     `<Head>` tags resolved post-flush (reconciled + deduped by `client/head.ts`).
  4. **Cache Startup Asset Manifests:** Resolve client/CSS/island preload graphs once at server
     startup instead of per-request async imports.
  5. **Safe Stream Cancellation (`packages/fresh/src/runtime/server/stream.ts` + `srvx/deno`):**
     Forward `AbortSignal` / readable cancel callback directly to the stream producer instead of
     `.cancel()` on a potentially locked stream, and gate with a real `srvx/deno` test running under
     `--unstable-no-legacy-abort` (`srvx-deno-abort_test.ts`) + overlapping concurrent suspended
     streams (`streaming-concurrency_test.ts`).

#### Defect 2 — True `hydrate()` (`M2`) & Native Kernel Fixes for `#2623`, `#2624`, `#2625`, `#2647` (`M1`)

- **Hydration (`M2`, `src/client/islands.ts`):** Replace `render()` with `preact.hydrate()` over
  `createRootFragment`. Because Preact 11 (`node_modules/preact/src/render.js:37`) passes
  `parentDom.firstChild` to diff on ordinary `render()` too and Fresh's subsequent document-wide
  signal/event scan (`dist/client/islands.js:78`) assumes island wrappers have unwrapped cleanly,
  S2's `hydration_browser.ts` requires:
  1. **Negative control** proving temporarily switching to `preact.render()` fails pre-boot
     `<input>` value/focus preservation,
  2. Pre-boot user typing inside an island `<input>` and `document.activeElement` focus surviving
     `hydrate()`,
  3. Post-unwrap interactive click handler firing **once** (`clicks === 1`),
  4. Kept islands updating props cleanly across `f-partial` swaps without remounting.
- **Individually Closeable Navigation Contract (`M1`, `src/client/partials-*.ts` -> `S4d`
  `coordinator.ts`):**
  1. **`#2624` (Scroll):** `event.intercept({ scroll: 'manual', handler })` preserves exact
     `window.scrollX` and `window.scrollY` (`0 px` vertical and horizontal drift) on region-only
     `f-partial` swaps / `f-no-scroll`; resets to `(0, 0)` on page-boundary swaps without
     `f-no-scroll`; restores browser/entry coordinates on `traverse` (`history.back()`). Requires
     public docs updates in `docs/site/web-layer/partials.md` and `docs/site/web-layer/route.md`.
  2. **`#2625` (Decoupled Region Signal Lifetime):** Classify `f-partial` / `DeferComponent` /
     `FormRegion` as `'region'` regardless of pathname (no `/partials/` path rule) and **decouple
     per-region `AbortController`s from `NavigateEvent.signal`** (`dist/client/partials.js:219`)
     keyed by target `<Partial>` region name set, so region `A` swaps never abort concurrent
     `DeferPage` or sibling region `B` fetches.
  3. **`#2647` (POST Partial Generation Fencing & Keys):** Fence client-nav
     `POST`/`PUT`/`PATCH`/`DELETE` partial submissions via monotonic navigation generations:
     - Single submission & single server effect (`submissions === 1`, `serverSideEffects === 1`),
     - Both the **command's idempotency key** (`submissionId` / idempotency header) AND the
       **navigation entry key** (`navigation.currentEntry.key`) stay unchanged,
     - Stale POST answers arriving after a newer close/GET drain cleanly with zero DOM/history
       reopen,
     - Inline **4xx/5xx validation errors** render inside the region without losing user input,
     - **Network errors / mid-flight aborts** transition to explicit `'uncertain'` state (no
       automatic command retry),
     - Unmount/disposal cleans listeners cleanly, and a later deliberate reopen works cleanly.
       Requires public docs updates in `docs/site/web-layer/form.md` &
       `docs/site/web-layer/partials.md`.
  4. **`#2623` (Direct-Only Intent Prefetch):** Support `<a f-client-nav f-intent="prefetch">`
     scoped to **same-origin `GET`**, respecting **both `navigator.connection?.saveData === true`
     AND `prefers-reduced-data`**, storing at most one in-memory pending entry (`claimWindowMs`)
     without HTTP/CacheStorage caching (`Cache-Control: private, no-store` safe), validating
     **matching target URL + current navigation generation** when claiming on click, draining
     unclaimed responses to EOF on expiry/eviction, and recording telemetry
     (`intent.prefetch.started`, `.claimed`, `.drained`, click-minus-intent time saved).

#### Defect 3 — Native Streaming SSR (`renderToReadableStream`) & `@netscript/fresh/defer`

- Implement `renderPageStream()` backed by `renderToReadableStream`, buffered `<head>` + post-flush
  `<Head>` delta scripts, single island/signal boot trailer on `allReady`, and safe `stream.ts`
  cancel wiring supporting both `Fresh-Partial: true` (`Vary: Fresh-Partial`) and
  `fresh-partial=true`.

#### Defect 4 — Deno-Native Vite 8 + Rolldown Specifier Resolution & RFC `0010` Seam (`M3`)

- Emit `@netscript/fresh-runtime/*` virtual imports in `codegen.ts` + Deno-native `resolveId` plugin
  inside `@netscript/fresh/vite` walking `deno.json` `"imports"` with `normalizePath` — **zero
  `package.json` runtime dependencies in generated apps**.
- **Seam Distinction (`M3`, `S7`):** **`@netscript/fresh/vite`**
  (`packages/fresh/src/application/vite/vite.ts`) is the Vite 8 build plugin seam (handling virtual
  routes, `@layer ns-plugins, ns-app;`, `islandSpecifiers: ['@netscript/fresh/defer/island']`,
  production exclusion of `routes/(design)/`, and `@preact/signals` + `@preact/signals-core` dedupe
  relative to `appRoot`), distinct from RFC `0010`'s runtime plugin adapter
  **`@netscript/fresh/plugins`** (`packages/fresh/src/runtime/plugins/` in
  `rfcs/0010-frontend-contribution.md:213` — `GuardedPluginApp`, `<FrontendZone>`,
  `FrontendPluginCatalog`), which remains predecessor-gated on RFC `0010` / `#931`
  (`@netscript/plugin-frontend-core`, unshipped at `65652e201`).

#### Defect 5 — `RouteConfig`, `App` Subrouter, `createDefine`, & `defineFreshApp` Option Parity (`M4`)

- Restore `RouteConfig` (`skipAppWrapper`, `skipInheritedLayouts`), `App` `.get/.post/.all/.use`
  over Nitro `rou3@1`/H3, plural `handlers` + `@deprecated` singular `handler` & async `page(ctx)`
  compat, `@deprecated{removal: 0.2} IS_BROWSER`, and `@netscript/fresh/error` `HttpError`.
- Re-export **`createDefine`** cleanly from **`@netscript/fresh/server`** (`S4a`, matching
  `packages/fresh-runtime/mod.ts` from `S1a`) and preserve **100% compatibility** across every field
  in `DefineFreshAppOptions` (`app`, `freshConfig`, `createApp`, `staticFiles: Middleware | false`,
  `middleware`, `preConfigure`, `configure`, `fsRoutes: fn | false | 'prefix'`, `telemetry`,
  `queryCacheInvalidation`) — verified with explicit tests for `fsRoutes: false`,
  `fsRoutes: '/admin'`, and `staticFiles: customMiddleware`.

---

### §3. Unified Single-Runtime (`#823`), Standalone `.output/` Contract (`B3`, `B5`, `M7`, `N2`)

#### §3.1 Dual-Runtime Nitro v3 Presets (`deno-server` Canonical, `node-server` Portable)

- **`deno-server` (Default):** Canonical Nitro preset name **`deno-server`**
  (`nitro/dist/_presets.mjs:1081`, `deno` is an alias), emitting `.output/server/index.mjs`,
  `.output/public/**`, `.output/nitro.json`, `.output/THIRD_PARTY_NOTICES.md`,
  `.output/public/THIRD_PARTY_NOTICES.txt`, and `.output/deno.json` with
  `--unstable-no-legacy-abort`.
- **`node-server` (Portable Opt-In):** `NITRO_PRESET=node-server` emits `.output/` runnable under
  `node:24-slim` (`node .output/server/index.mjs`) with zero route source changes.

#### §3.2 Bridging Nitro H3 (`serverDir`), `@netscript/service` & `@netscript/sdk` (`B3`, `N2`)

1. **Single Handler Adapter Name (`N2`):** `@netscript/fresh/server` exports
   **`createNitroServiceHandler(handle: StartedService, options?)`**, forwarding `H3Event.req` to
   **`handle.app.fetch(req)`** (matching `StartedService` `{ app, name, stop }` in
   `packages/service/src/types.ts:98`, never `handle.fetch`) with `runtime`/`waitUntil` context.
2. **Lifecycle Ownership & Single Registration (`B3`):** Composition root (`main.ts`) calls
   `captureInProcessRootSnapshot()`, awaits `handle = await ordersServiceBuilder.start()`
   (`service-builder-impl.ts:741`), calls `registerInProcessService(name, handle.app)` once, creates
   `createServiceClient({ serviceName, routerName, contract, transport, resolveServiceUrl })`
   (`service-client.ts:162-181`), and injects that client into routes. Nitro's `close` hook invokes
   `await handle.stop()`.
3. **Exact Path Mapping (`rpc-path.ts:24`, `service-rpc.ts:42`, `service-client.ts:181`):**
   - `createServiceClient` targets `/api/rpc/v1/<routerName>` (`routerName ?? serviceName`), while
     `ServiceBuilder` mounts oRPC RPC at `/api/rpc` and OpenAPI REST at `/api`.
   - `createNitroServiceHandler` mounts canonical RPC paths directly at
     **`/api/rpc/v1/<routerName>/**`** (forwarding untouched `/api/rpc/...` to
     `handle.app.fetch(req)`, which assumes service routers nest procedures under `v1.<routerName>`
     or configure matching `rpcPath` on `createServiceClient` / `ServiceBuilder`) and OpenAPI REST
     at **`/api/<serviceName>/**`** (stripping `<serviceName>` prefix -> `/api/...` cleanly so
     public REST HTTP callers and `createServiceClient({ routerName })` resolve identically even
     when `routerName !== serviceName`!).
4. **oRPC Staging (`rfcs/0012:375`):** Workspace `0.0.10` pins `@orpc/*@^1.17.3` (oRPC v1). Any oRPC
   v2 (`0.1.0`) integration (`createRouterClientTransport`) depends on **RFC `0013` / PR `#2674`**.

#### §3.3 Standalone `.output/` Runtime, Health Discovery & Env Contract (`B5`)

Copying **only `.output/`** outside the repo checkout requires eliminating all checkout-only and
Deno-only server assumptions:

1. **Build-Time Health Manifest (`health.ts.template:52,123`):** Embed
   `fresh:internal/runtime-manifest` at `vite build` time from `appsettings.json` +
   `readScaffoldPluginIdentities(root)` (supporting optional live workspace/env override),
   eliminating `findWorkspaceRoot(Deno.cwd())` degraded `'Workspace configuration'` failures outside
   repo checkouts.
2. **Runtime-Portable Discovery & Env (`main.ts.template:17`, `service-cors.ts:29`,
   `packages/sdk/src/discovery/service-url.ts:135`):** `health.ts.template:52` calls
   `getServiceUrl(name)` whose server branch (`service-url.ts:135`) currently calls
   `getDenoEnvironment()` (`typeof Deno !== 'undefined' ? Deno.env : undefined`), throwing under
   Node 24! Update `service-url.ts:63,135`, `service-cors.ts:29`, and `main.ts.template:17` to read
   a shared Deno-and-Node portable env reader (`node:process` fallback + `Deno.env`, passing
   `deno task lint`) so `PORT`, `HOST`, `MODE`, `NETSCRIPT_CORS_ORIGINS`, `OTEL_*`, and
   `services__<name>__http__0` resolve identically on Deno `2.9.x` and Node `24.x`.
3. **Enabled-Service Health Proof & Aspire `dev` Distinction (`generate-register-apps.ts:233`):**
   Because Aspire's `addDenoApp` defaults to `dev` (not `start`), S6 verifies BOTH
   `deno task e2e:cli run scaffold.runtime --cleanup --format pretty` AND clean out-of-tree
   standalone `.output/` launches (`packages/cli/e2e/tests/standalone-deno-output_test.ts` &
   `standalone-node-output_test.ts`) with an **enabled, named service (`orders`)** asserting parsed
   JSON `GET /health` returns `status === 'healthy'` AND `resources` includes
   `{ name: 'orders',
   kind: 'Service', state: 'healthy' }` (zero `'Workspace configuration'`),
   alongside SSR HTML 200, hashed assets 200, mounted service RPC/REST 200, verbatim notices,
   assigned `PORT`, and SIGTERM exit.

#### §3.4 Existing Single-Binary Build (`netscript deploy build`, `M7`)

`netscript deploy build` (`packages/cli/src/public/features/deploy/deploy-group.ts:41` ->
`build-windows-strategy.ts` -> `compile-targets.ts:140` + `compile-bundler.ts:54` +
`compile-runner.ts:119`) is migrated in Slice `S6a` (not deferred):

- Update **both** `compile-bundler.ts:54` AND **`compile-runner.ts:119`**
  (`target.entrypoint.endsWith('.js')` -> `/\.(?:m?js)$/.test(target.entrypoint)`) so pre-built
  Nitro `.output/server/index.mjs` skips `deno bundle` AND emits its minimal filtered
  `.compile-<app>.json` compile config cleanly!
- Update `compile-targets.ts:155`
  (`include: ['.output/server', '.output/public',
  '.output/THIRD_PARTY_NOTICES.md']`, entrypoint
  `.output/server/index.mjs`, `--unstable-no-legacy-abort`).
- **Mandatory Out-of-Tree Binary Gate (`S6a`):** Configure `deploy.compileTarget` for the host
  platform (`x86_64-unknown-linux-gnu` on Linux CI; `x86_64-pc-windows-msvc` on Windows), run
  `netscript deploy build`, copy ONLY the built executable outside the checkout on that target
  platform, and assert SSR 200, asset 200, parsed JSON `/health` (`orders` `state: 'healthy'`), and
  SIGTERM exit 0.

---

### §4. Preact 11 (`11.2.0`) & `@netscript/fresh-ui` Migration & CLI Codemod (`B6`, `M4`)

#### §4.1 Concrete Audited Surface (`91` Preact 11-Migrated Files on `65652e201`) & Sub-30-File Shards (`B6`)

Rebased scan and empirical `preact@^11.2.0` (`strict: true`, `isolatedDeclarations: true`)
`deno check` + test sweeps across all `259` `packages/fresh-ui/{src,registry}/**/*.{ts,tsx}` modules
and UI test fixtures at `65652e201` verified **`91` files** requiring Preact 11 updates: **`87`
`JSX.*` files** (`19` core `src/{presentation,runtime}/**`, `4` RFC `0014` `src/{a2ui,mcp-apps}/**`
[`src/a2ui/presentation/{basic-components,fresh-ui-components}.tsx`,
`src/a2ui/presentation/render-helpers.ts`,
`src/mcp-apps/presentation/create-mcp-app-component.tsx`], `63` `JSX.*` in
`registry/components/ui/**` [incl. `flow-diagram.tsx`, `tool-approval-card.tsx`,
`sidebar-shell.tsx`], and `1` `registry/islands/SidebarToggle.tsx`) PLUS **`4` non-`JSX.*` Preact
11-breaking files** (`registry/components/ui/desktop-update-prompt.tsx:46,89`
[`<div ... role='status'>`], `registry/components/ui/hover-card.tsx:48,53` [0-arg `useRef()`],
`registry/islands/Toast.tsx:39-41,110` [0-arg `useRef()`], and
`packages/fresh-ui/tests/_fixtures/minimal-dom.ts:20-69` [`MinimalNode.remove(): void` delegating to
`this.parentNode?.removeChild(this)` for `preact@11.2.0/src/util.js:12`]), giving **`65`** files in
`registry/components/ui/**`, **`2`** in `registry/islands/`, and **`1`** in `tests/_fixtures/`
alongside `<a role='listitem'>` ARIA semantics in `sidebar-shell.tsx:83-87` (`<div role='listitem'>`
wrapper). Note `packages/fresh-ui/tests/` uses `JSX.` zero times (`0` hits) and already tests
`npm:preact-render-to-string@^6.8.3`.

Because `preact@10.29.8/src/index.d.ts:7` exports `* from './dom'` (and lacks
`HeadingHTMLAttributes`, `NavHTMLAttributes`, and `AsideHTMLAttributes`), migrating `JSX.*` ->
top-level `'preact'` imports in S3 uses **dual `10.29.8`/`11.2.0`-compatible patterns** verified
empirically to pass `deno check` + tests under both Preact `10.29.8` and `11.2.0`:

- Eliminate `TS2312` (`interface ... extends AnchorHTMLAttributes<HTMLAnchorElement>`) in
  `src/presentation/data-grid.tsx:26,389` and `registry/components/ui/button.tsx:26` via type
  aliases intersecting `Omit<AnchorHTMLAttributes<HTMLAnchorElement>, 'href' | 'role'>`.
- Fix 0-arg `useRef<...>()` (`TS2554`) and `TS2322` in `hover-card.tsx:48,53` and
  `Toast.tsx:39-41,110` via `useRef<ReturnType<typeof setTimeout> | undefined>(undefined)`, fix
  `<aside ... role='status'>` (`TS2322`) in `desktop-update-prompt.tsx:46,89` via
  `<div ... role='status'>`, and add `MinimalNode.remove(): void` in
  `tests/_fixtures/minimal-dom.ts:20-69` (fixing all `6` Preact 11 removal failures in
  `a2ui_surface_renderer_test.tsx` & `mcp_apps_frame_and_policy_test.tsx`).
- Keep `readonly role?: 'dialog' | 'alertdialog'` explicitly on `DialogContentElementProps`
  (`src/runtime/dialog/dialog.types.ts`) and `SheetContentElementProps`
  (`src/runtime/sheet/sheet.types.ts`) rather than blanket-omitting `role`, so `use-dialog.ts:122`,
  `use-sheet.ts:130`, and `alert-dialog.tsx:81` pass under `preact@^11.2.0`.
- Type `input.tsx:11-27` spreads as `{ ...props, type }` typed via
  `InputHTMLAttributes<HTMLInputElement>` (instead of collapsing Preact 11's `type`-discriminated
  union with `Omit<InputHTMLAttributes<...>, 'type' | 'class' | 'role'>` + `<input type={type} />`),
  and pass `type='password'` explicitly on the `<input {...field.getInputProps(...)}>` callsites at
  `key-value-editor.tsx:180-181` and `secret-field.tsx:277-278` (matching
  `secret-field.types.ts:94`).
- Branch `<a>` rendering when `href?: string` is optional/conditional (`pagination.tsx:92-96`), and
  use `Omit<HTMLAttributes<...>, 'role'>`, `Omit<SelectHTMLAttributes<...>, 'role'>`,
  `Omit<AnchorHTMLAttributes<...>, 'href' | 'role'>`, and element-specific attribute types across
  the remaining spreads (`Accordion.tsx:46`, `Drawer.tsx:38,43`, `Popover.tsx:57` /
  `popover.types.ts:14,71`, `use-combobox.ts:117`, `breadcrumb.tsx:29`, `checkbox.tsx:34`,
  `citation-chip.tsx:13`, `dropzone.tsx:41`, `input-group.tsx`, `input-otp.tsx:72`,
  `navigation-menu.tsx:51`, `prompt-input.tsx:81`, `radio-group.tsx`, `search.tsx:14`,
  `select.tsx:54`, `sidebar-shell.tsx:83`, `SidebarToggle.tsx:10`, and `tool-call-card.tsx:19`).

Everything stays green on Preact `10.29.8` until `S4c-2` catalog cutover while certifying Preact
`11.2.0` + Vite `8.4.1` inside an **isolated sub-manifest directory outside `packages/`
(`tools/compat/fresh-ui-preact11/`, excluded from root `deno.json:39,170,181`'s
`--root packages --root plugins` scans and `packages/fresh-ui`'s `--frozen` Preact 10 lock until
`S4d`, `< 30` files/commit across 4 shards)**:

- **`[web-runtime S3a]` (`28` files):** `19` core `src/` + `4` `src/{a2ui,mcp-apps}` +
  `SidebarToggle.tsx` + `sidebar-shell.tsx` (`JSX.*` + `<div role='listitem'>` + `data-grid.tsx`
  `TS2312` + preserved `role?: 'dialog' | 'alertdialog'` on
  `DialogContentElementProps`/`SheetContentElementProps` + dual-compat element/role-omitted spreads)
  - `2` regenerated registry artifacts (`src/registry/assets/registry.generated.ts`,
    `registry.generated.ts`) + regenerated
    `packages/mcp/src/infrastructure/export-surfaces/export-surface-corpus.generated.ts`.
- **`[web-runtime S3b]` (`27` files):** `24` `JSX.*` files in `registry/components/ui/`
  (`alert.tsx`..`flow-diagram.tsx`, incl. `button.tsx:26` `TS2312`, `alert-dialog.tsx:81`,
  `breadcrumb.tsx`, `checkbox.tsx`, `citation-chip.tsx`, `dropzone.tsx`) +
  `desktop-update-prompt.tsx:46,89` + `2` regenerated registry artifacts.
- **`[web-runtime S3c]` (`27` files):** `24` `JSX.*` files in `registry/components/ui/`
  (`form-field.tsx`..`secret-field.tsx`, incl. `pagination.tsx:92-96` conditional `href`,
  `input.tsx:11-27` `{ ...props, type }` typed as `InputHTMLAttributes<HTMLInputElement>`, explicit
  `type='password'` on `<input {...field.getInputProps(...)}>` in `key-value-editor.tsx:180-181` &
  `secret-field.tsx:277-278`, and `input-group`/`input-otp`/
  `navigation-menu`/`prompt-input`/`radio-group`/`search` dual-compat spreads) +
  `hover-card.tsx:48,53` + `2` regenerated registry artifacts.
- **`[web-runtime S3d]` (`24` files; depends on `S1c`, `S2` [repaired `hydrate()`], `S3a`–`S3c`):**
  Remaining `14` `JSX.*` files in `registry/components/ui/`
  (`section-divider.tsx`..`tool-call-card.tsx`, including `select.tsx:54` role-omitted select spread
  and `tool-approval-card.tsx`), `registry/islands/Toast.tsx:39-41,110`
  (`useRef<ReturnType<typeof setTimeout> | undefined>(undefined)`),
  `packages/fresh-ui/tests/_fixtures/minimal-dom.ts:20-69` (`MinimalNode.remove(): void`), `2`
  regenerated registry artifacts, `packages/fresh-ui/deno.json` (adding ONLY `"test:preact11"`
  pointing at `tools/compat/fresh-ui-preact11/`, leaving member `--frozen` `deno.lock` at
  `preact@^10.29.8` and root `deno task check` / `lint` / `fmt:check` completely untouched), and `5`
  isolated files under **`tools/compat/fresh-ui-preact11/`** (`deno.json`, `deno.lock`,
  `fixture/vite.config.ts`, `fixture/app.tsx`, `preact11-stack_browser.ts`) exercising Vite `8.4.1`
  - Preact `11.2.0` + `@netscript/fresh-runtime`.

#### §4.2 Live `@netscript/fresh-ui` Certification Matrix (`S3d`, Rebased `65652e201`)

`S3d` certifies inside `tools/compat/fresh-ui-preact11/` (independently of `S4c-2`'s root catalog
cutover, using `S2`'s repaired `hydrate()` in `@netscript/fresh-runtime`):

- Resolved runtime `preact` (`11.x`) and `vite` (`8.x`),
- `Dialog`/`Drawer`/`Sheet` modal top-layer interaction (`fresh-ui-modal` assertions),
- Real `@tanstack/react-db` `useLiveQuery` via `preact/compat` across **SSR + `hydrate()`**,
- `@tanstack/preact-query` hydration,
- **Shipped RFC `0014` subpaths `@netscript/fresh-ui/a2ui`** (`A2uiSurface`,
  `FRESH_UI_A2UI_CATALOG`, `a2ui_surface_renderer_test.tsx`) and **`@netscript/fresh-ui/mcp-apps`**
  (`McpAppFrame`, `mcp_apps_frame_and_policy_test.tsx` + compatibility with `packages/fresh`'s 8th
  browser suite `mcp-two-origin-sandbox_browser.ts`) under Preact `11.2.0`,
- Member tasks `deno task --cwd packages/fresh-ui check`, `lint`, `test`, `tokens:check`,
  `registry:embed:check`, `test:preact11` (which also executes `deno check` under `preact@^11.2.0`
  across **all** `packages/fresh-ui/{src,registry}/**/*.{ts,tsx}` files so zero `TS2322`/`TS2312`
  breaks escape to `S4c-2`), plus **root `deno.json:128,131,161` tasks**
  `deno task check:assets-barrel`, `deno task check:publish-assets`, and
  `deno task publish:dry-run`, and a CLI `ui:add` copied component `deno check` under Preact 11.

#### §4.3 Transactional AST CLI Codemod (`netscript ui:migrate preact11` & `fresh3`, `M4`)

Built on `MigrateUiVariantsUseCase` (`packages/cli/src/public/features/ui/migrate/`):

1. **`netscript ui:migrate preact11`:** Rewrites `JSX.<DomAttributes>` to `'preact'` type imports
   across `components/ui/**`, `islands/**`, `routes/**`; updates `sidebar-shell.tsx`
   `<a role='listitem'>` or emits exact manual diagnostics; updates `deno.json` `preact` pins.
2. **`netscript ui:migrate fresh3`:** Updates app `deno.json` (`_fresh/` -> `.output/`, `start` ->
   `deno run -A --unstable-no-legacy-abort .output/server/index.mjs`, drops `'fresh'` /
   `@fresh/plugin-vite`), updates `vite.config.ts`, migrates `createDefine` (`utils.ts`, `'fresh'`
   -> `'@netscript/fresh/server'`), migrates `Partial` (`_layout.tsx`, `'fresh/runtime'` ->
   `'@netscript/fresh-runtime/runtime'` / `'@netscript/fresh/navigation'`), replaces `IS_BROWSER`
   (`typeof document !== 'undefined'`), updates `HttpError` (`'@netscript/fresh/error'`), and
   converts static `export const handler` -> `export const handlers`.
3. **Mandatory Previous-Scaffold Acceptance (`S6b`):** Verify against a checked-in Fresh 2 / Preact
   10 scaffolded app fixture containing customized `_app.tsx` + custom `middleware` +
   `_layout.tsx` + `utils.ts` across `--dry-run`, apply, second apply (`0` diffs), `deno check`,
   `vite build`, and standalone `.output/` HTTP launch + interactive hydration.

---

### §5. Public Surface, Full `page-compat` & 33 Form Types Inventory (`B7 + F1`), & Debt Schedule (`0.2.0`)

#### §5.1 `@netscript/fresh/*` Subpath Surface (`+0` Root `mod.ts` Delta)

- **`.` (`mod.ts`):** Exact 5 cache entry helpers (`+0` delta gated by
  `root-surface-freeze_test.ts`).
- **`./builders` & `./form`:** See full §5.2 inventory below.
- **`./route`, `./server` (`createDefine`, `createNitroServiceHandler`, full
  `DefineFreshAppOptions`), `./vite` (build plugin hook), `./navigation`
  (`installPartialNavigationCoordinator`, `KeyedPartial`), `./defer`, `./error`, `./query`,
  `./streams`, `./ai`, `./ai/sandbox`, `./desktop`, `./testing`:** Author-facing APIs preserved; all
  **8** `packages/fresh/deno.json:27` Playwright browser suites (including 8th
  `mcp-two-origin-sandbox_browser.ts`) pass against `.output/`.

#### §5.2 Complete `page-compat.ts` (33 Form Types + 7 `page-compat/*` Modules) & `FormPageProps` Disposition (`B7`, `F1`)

Inspection of `packages/fresh/src/application/builders/mod.ts:16-24`, `define-partial.tsx:11-15`,
`define-page/page-compat.ts:1-49`, `page-compat/*`, `form/mod.ts:64-110`, and
`form/_internal/page-types.ts` yields the **exhaustive inventory** (note: **zero `DefinePageForm`
declaration exists anywhere in `packages/fresh`**):

| Source & Exported Symbols                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | Canonical Subpath & Replacement Exports (`0.1.0` Promotion + Existing Public Exports)                                                                                                                                                                                                                                                                                                                                   | `0.1.0` -> `0.2.0` Disposition                                                                                                                                                                                                                                            |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **`page-compat.ts:8-42` (33 Direct Form Re-Exports):** `CollectionDescriptor`, `CollectionItem`, `CollectionKeyInputProps`, `CollectionKeyMap`, `ControlProps`, `DescriptionProps`, `ErrorFormReplyInit`, `ErrorProps`, `FieldConstraints`, `FieldDescriptor`, `FieldDescriptorMap`, `FormCsrfInputProps`, `FormElementProps`, `FormErrorMessages`, `FormFieldErrors`, `FormFieldPath`, `FormIntent`, `FormIntentResult`, `FormReplyHelpers`, `FormReplyInit`, `FormSubmissionErrorResult`, `FormSubmissionInitialResult`, `FormSubmissionInvalidResult`, `FormSubmissionRedirectResult`, `FormSubmissionResult`, `FormSubmissionSuccessResult`, `FormValues`, `IntentButtonProps`, `InvalidFormReplyInit`, `LabelProps`, `RedirectFormReplyInit`, **`RuntimeFormState`**, `SuccessFormReplyInit` | **All 33 are ALREADY exported publicly from `@netscript/fresh/form`** (`packages/fresh/src/application/form/mod.ts:64-110`). Every type **remains 100% public at `@netscript/fresh/form` permanently.**                                                                                                                                                                                                                 | Convenience re-export on `@netscript/fresh/builders` marked `@deprecated{removal: 0.2} Import from '@netscript/fresh/form'`; migrate `docs/site/web-layer/form.md:162,203` & `fixtures/builders/form-page.tsx:5` -> `./form`; drop `./builders` re-export in **`0.2.0`**. |
| `page-compat/builder-types.ts`: `PageBuilder`, `PageRootBuilder`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | `DefinePageBuilder`, `DefinePageRootBuilder` (`@netscript/fresh/builders`, promoted from internal `define-page/builder/state.ts:190`)                                                                                                                                                                                                                                                                                   | Rewire `definePage()` return type (`builders/mod.ts:22`) to `DefinePageRootBuilder<TState>`; deprecate `Page*` -> `0.2.0`.                                                                                                                                                |
| `page-compat/shared-types.ts`: `EmptyRecord`, `UnknownRecord`, `PageLayerMap`, `PageRenderable`, `ComponentLike`, `PartialRouteConfig`, `PageCacheEntry`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | `EmptyRecord`, `UnknownRecord`, `DefinePageLayerMap`, `ComponentChildren` (`'preact'`), `ComponentLike` (promoted), `RouteConfig` (`@netscript/fresh/server` / `@netscript/fresh-runtime/types`), `DefinePageCacheEntry` (`@netscript/fresh/builders`)                                                                                                                                                                  | Rewire `define-partial.tsx:11-12` (`ComponentLike`, `EmptyRecord`); mark `Page*`/`PartialRouteConfig` `@deprecated{removal: 0.2}`.                                                                                                                                        |
| `page-compat/context-types.ts`: `PageRequestContext`, `PageRenderContext`, `PageDeferPolicyProfile`, `PageDeferPolicyInput`, `PageTelemetryConfig`, `PageLayerDelivery`, `PageRoutePath`, `PageRouteSearch`, `SchemaOutput`, `SchemaInput`, `Simplify`, `PageContext`, `PageLayoutContext`, `PageResourceFactory`, `PageLayerLoader`, `PageLayerConfig`                                                                                                                                                                                                                                                                                                                                                                                                                                           | `DefinePageRequestContext`, `DefinePageRenderContext`, `DeferPolicyProfile` / `DeferPolicyInput` (`./defer`), `DefinePageTelemetryConfig`, `DefinePageLayerDelivery`, `InferRoutePath`, `InferRouteSearch`, `InferSchemaOutput`, `DefinePageSchemaInput`, `Simplify`, `DefinePageLayerContext`, `DefinePageLayoutContext`, `DefinePageResourceFactory`, `DefinePageLayerLoader`, `DefinePageLayerConfig` (`./builders`) | Promote `DefinePage*` public on `./builders`; rewire `define-partial.tsx:13`; mark `Page*` `@deprecated{removal: 0.2}`.                                                                                                                                                   |
| `page-compat/definition-types.ts`: `PageSlot`, `PageSlots`, `PageMetaDescriptor`, `PageMetaResolver`, `PageHeaderResolver`, `PageLayout`, `PageHandlers`, `PageBuildOptions`, `PageDefinition`, `PageHooks`, `RoutedPageDefinition`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | `DefinePageSlot`, `DefinePageSlots`, `DefinePageMetaDescriptor`, `DefinePageMetaResolver`, `DefinePageHeaderResolver`, `DefinePageLayout`, `DefinePageHandlers`, `DefinePageBuildOptions`, `DefinePageDefinition`, `DefinePageHooks`, `DefinePageRoutedDefinition` (`./builders`)                                                                                                                                       | Export canonical `DefinePage*` suite from `./builders`; migrate fixtures + docs + mark `Page*` `@deprecated{removal: 0.2}`.                                                                                                                                               |
| `page-compat/form-types.ts`: `PageMethod`, `PageMethodHandler`, `PageFormHandlerContext`, `PageFormConfig`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | `DefinePageMethod`, `DefinePageMethodHandler`, `DefinePageFormHandlerContext` (promoted alias), `DefinePageFormConfigFor` (`./builders`)                                                                                                                                                                                                                                                                                | Rewire `define-partial.tsx:14` to `DefinePageMethod`; deprecate `Page*` -> **`0.2.0`**.                                                                                                                                                                                   |
| `page-compat/route-types.ts`: `PagePathParamInput`, `PageSearchParamValue`, `PageSearchParamInput`, `PageSchemaParseSuccess`, `PageSchemaParseFailure`, `PageSchemaParseResult`, `PagePathSchema`, `PageSearchSchema`, `PageErrorPrimitives`, `PageLinkProps`, `PageRouteHrefInput`, `PageRouteGetLinkPropsInput`, `PageRouteLinkComponentProps`, `PageRouteNavigation`, `PagePairedRouteHrefInput`, `PagePartialLinkProps`, `PagePairedRouteTarget`, `PageRouteTarget`, `PageRouteReference`                                                                                                                                                                                                                                                                                                     | `PathParamInput`, `SearchParamValue`, `SearchParamInput`, `SchemaParseSuccess`, `SchemaParseFailure`, `SchemaParseResult`, `PathParamSchema`, `SearchParamSchema`, `ErrorPrimitives` (`./error`), plus `LinkProps`, `FreshPartialLinkAttributes`, `GetLinkPropsInput`, `BoundGetLinkPropsInput`, `BoundLinkProps`, `TypedRouteTarget`, `RouteReference`, `BoundRouteContract` (`./builders` & `./route`)                | Rewire `define-partial.tsx:15` to `ErrorPrimitives`; mark `Page*` `@deprecated{removal: 0.2}` -> **`0.2.0`**.                                                                                                                                                             |
| `page-compat/partial-types.ts`: `DefinedPartialRoute`, `DefinePartialOptions`, `DefineRoutedPartialOptions`, `DefineStatsPartialOptions`, `PartialRouteContext`, `PartialRouteHandler`, `PartialRouteHandlers`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | Canonical exports directly from `./define-partial.tsx` (`@netscript/fresh/builders`)                                                                                                                                                                                                                                                                                                                                    | Export directly from `./define-partial.tsx` (bypass `page-compat` cleanly); deprecate `page-compat/partial-types.ts` -> `0.2.0`.                                                                                                                                          |
| `form/_internal/page-types.ts` (`form/mod.ts:92,94`): `FormPageProps`, `FormPageInvalidateContext`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | `RuntimeFormState`, `EnhancedFormProps`, `FormReplyHelpers` (`@netscript/fresh/form`) + `definePage().withForm()`                                                                                                                                                                                                                                                                                                       | Retain with `@deprecated{removal: 0.2}` through `0.1.0`; hard deletion scheduled in **`0.2.0`**.                                                                                                                                                                          |

**Exact Concrete Consumers, Fixtures & Dual Compile Gates (`[web-runtime S8a]` /
`[web-runtime S8b]`):**

- **All checked-in playground/builder fixtures & browser consumers migrated off legacy shims:**
  - `packages/fresh/tests/fixtures/builders/{form-page,layer-page,partial-page,search-page,static-page,routed-page/[id]}.tsx`
  - `packages/fresh/tests/fixtures/{form-navigation-browser,defer-client-navigation-browser,route-binding-browser}/app.tsx`
  - `packages/fresh/tests/_fixtures/docs-examples_test.ts`,
    `packages/fresh/src/application/builders/define-page/tests/surface.test.ts`
  - `packages/fresh/deno.json:29` (wiring `builders-legacy-compat-0.1_type.tsx` &
    `builders-canonical_type.tsx` into `check`)
  - `docs/site/web-layer/{builders,form,partials}.md`, `docs/site/reference/fresh/index.md`
  - `packages/mcp/tests/{embedded-export-surface-corpus_test,export-surface-flows_test,fixtures/export-surfaces/corpus.fixture}.ts`
- **Dual Compilation Verification (`0.1.0` Compatibility + Canonical Migration):**
  1. Legacy `0.1.0` compatibility fixture (preserving `@deprecated{removal: 0.2}`):
     `deno check --unstable-kv packages/fresh/tests/type-fixtures/builders-legacy-compat-0.1_type.tsx`
  2. Migrated canonical consumers & fixtures:
     `deno check --unstable-kv packages/fresh/tests/fixtures/builders/form-page.tsx packages/fresh/tests/fixtures/builders/layer-page.tsx packages/fresh/tests/fixtures/builders/partial-page.tsx packages/fresh/tests/fixtures/builders/search-page.tsx packages/fresh/tests/fixtures/builders/static-page.tsx "packages/fresh/tests/fixtures/builders/routed-page/[id].tsx" packages/fresh/tests/fixtures/form-navigation-browser/app.tsx packages/fresh/tests/fixtures/defer-client-navigation-browser/app.tsx packages/fresh/tests/fixtures/route-binding-browser/app.tsx packages/fresh/tests/type-fixtures/tutorial-examples_type.tsx packages/fresh/tests/type-fixtures/builders-canonical_type.tsx`
  3. Update `.llm/harness/debt/arch-debt.md` (`PAGEBUILDER-LEGACY-COMPAT-TREE` &
     `FORMPAGEPROPS-PLAYGROUND-MIGRATION`) explicitly scheduling breaking deletion + semver-major
     surface declaration for **`0.2.0`** (`docs/architecture/doctrine/02-public-surface.md:244`).

---

### §6. Risk Register & Explicit Kill / Switch Criteria (`N2` Fixed)

| ID     | Risk                                                                                         | Impact | Likelihood | Concrete Mitigation                                                                                                                                                                                 | Explicit Kill / Switch Trigger                                                                                                                                                    |
| ------ | -------------------------------------------------------------------------------------------- | ------ | ---------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **R1** | Nitro `3.0.261103-rc` prerelease churn or `deno-server` regressions                          | High   | Medium     | Pin `"3.0.261103-rc"` in root `catalog`; isolate Nitro solely under `src/build/nitro-preset.ts`; run both `deno-server` & `node-server` gates in S6a                                                | If two consecutive Nitro releases break `srvx/deno` streaming or port binding, switch default runtime preset to `node-server` or keep H3 + Vite 8 entry until Nitro GA stabilizes |
| **R2** | Single-pass `_app` + page SSR fails `<Head>` ordering or S7 performance budget               | High   | Medium     | Buffered shell `<head>` + `AsyncLocalStorage` + late inline `<Head>` delta reconciliation (`render-page.ts`)                                                                                        | If S7 A/B + DinD fails **`>= 850` RPS** or **`<= 165 MiB`** peak container memory, keep thin single-pass `_app` shell mode or direct Vite 8 + H3 path as default                  |
| **R3** | `@tanstack/react-db@0.5.12` (`preact/compat`) breakage on `preact@11.2.0`                    | Medium | Medium     | Certify real `useLiveQuery` SSR + `hydrate()` in `S3d`'s isolated Vite 8 + Preact 11 harness immediately before `S4c-2` catalog cutover                                                             | If unpatchable under `preact/compat`, upgrade `@tanstack/react-db` or isolate Streams collection peer resolution before `S4c-2` lands                                             |
| **R4** | Upstream `@frsh/fresh` maintenance divergence                                                | Low    | High       | `UPSTREAM.md` + `check-upstream-delta.ts` track cherry-picked fixes cleanly                                                                                                                         | Fork is modular and self-owned; NetScript advances independently if upstream pivots or stalls                                                                                     |
| **R5** | `rou3@^0.7.12` (`service`), `0.9.2` (`better-call`), `1.0.0` (`fresh-runtime`/`nitro`) drift | Low    | Low        | Keep `@netscript/service` pinned to `^0.7.12` (verified by `contract-procedure-index-conformance_test.ts`) and verify target graphs independently in `S1`                                           | Revisit `@netscript/service` `rou3` bump only after separate oRPC OpenAPI precedence certification                                                                                |
| **R6** | Deno `minimumDependencyAge` 24h failures on new JSR or npm releases (`N2`)                   | Low    | High       | Add `'fresh-runtime'` to `SCAFFOLD_WORKSPACE_PACKAGES` (`deno-json.ts:78` excludes `jsr:@netscript/*` automatically); hold newly published npm bumps `> 24h` post-publish or use reviewed CI policy | CI fails on brand-new `< 24h` npm release -> hold lock bump until 24h cooldown passes                                                                                             |

---

### §7. Ordered Implementation Slices & Close-Gated Acceptance Checkboxes

Every slice ships as `< 30` changed files per commit PR
(`.llm/harness/evaluator/plan-protocol.md:35`) with cross-family `IMPL-EVAL` before merge and closes
under `epic:web-runtime`:

#### `[web-runtime S1a]` — Package Scaffold, Verbatim Notices, Doctrine/Lock Sync, Catalog & Scoped Workspace Surface (`25` exact files; Dependencies: None)

**Exact files (`25`):** `deno.json` (root: add 5 `"catalog"` entries ONLY — root `"packages/*"`
auto-discovers `packages/fresh-runtime`, so `"workspace"` is untouched; `vite` `7.3.8` / `preact`
`^10.29.8` untouched), `deno.lock` (root lock updated strictly for `@netscript/fresh-runtime`),
`packages/fresh-ui/deno.lock` (refreshed via `deno task --cwd packages/fresh-ui lock:update` while
keeping `preact@^10.29.8` in `packages/fresh-ui/deno.json` so `check-private-lock-workspace.ts` &
`--frozen` checks stay green),
`packages/fresh-runtime/{deno.json,THIRD_PARTY_NOTICES.md,UPSTREAM.md,README.md}` (`4`, declaring
`"version": "0.0.10"`, `"license": "Apache-2.0"`, `"isolatedDeclarations": true`, initial `"."` /
`"./types"` / `"./errors"` concrete exports), `packages/fresh-runtime/mod.ts` (initial root
surface + `createDefine`, `< 15` exports), `packages/fresh-runtime/src/domain/types.ts`,
`packages/fresh-runtime/src/entrypoints/{types,errors}.ts` (`2`),
`packages/fresh-runtime/tests/doctrine-shape_test.ts`,
`packages/fresh/tests/root-surface-freeze_test.ts`,
`docs/architecture/doctrine/{06-archetypes,10-codebase-verdict-and-handoff}.md` (`2`, `38 -> 39`
doctrine roots), `.llm/tools/fitness/{check-doctrine-docs,check-doctrine}_test.ts` (`2`,
`38 -> 39`), `.llm/tools/quality/check-root-coverage_test.ts` (`workspaceMembers: 39 -> 40`,
`membersInsideBoundary: 39 -> 40`, `publishableMembersInsideBoundary: 37 -> 38`),
`.llm/tools/docs/{snippet-workspace,snippet-compiler,jsdoc-example-compiler}.ts` (`3`, adding W3C
import-map `scopes` support to `WorkspaceSurface` + temp `deno.json` configs via an explicit
`SCOPED_MEMBER_IMPORTS` allowlist: permanently `'packages/service/deno.json': ['rou3']` and
`'packages/fresh-runtime/deno.json': ['rou3']`, plus temporarily `'vite'`, `'preact'`,
`'preact/hooks'`, `'preact/jsx-runtime'`, `'preact/jsx-dev-runtime'` on
`'packages/fresh-runtime/deno.json'` until `S4c-3`),
`.llm/tools/docs/{jsdoc-example-compiler,snippet-compiler}_test.ts` (`2`, updating
`memberCount: 37 -> 38` and `39 -> 40`, **`catalogCount: 42 -> 47`** at
`snippet-compiler_test.ts:23,40`, and asserting `scopes` isolates `rou3@^0.7.12` vs `rou3@^1.0.0`),
`packages/cli/src/kernel/assets/agent-docs.generated.ts`, and
`packages/mcp/src/infrastructure/export-surfaces/export-surface-corpus.generated.ts`.

- [ ] `deno task --cwd packages/fresh-runtime check`, `lint`, `fmt:check`,
      `deno task --cwd packages/fresh-ui check`,
      `deno test --allow-all packages/fresh-runtime/tests/doctrine-shape_test.ts`, and all `5`
      workspace-count test suites (`check-doctrine-docs_test.ts`, `check-doctrine_test.ts`,
      `check-root-coverage_test.ts`, `deno task docs:jsdoc-examples:test`,
      `deno task docs:snippets:test`) pass (`isolatedDeclarations: true`, zero slow-type exemption
      in `audit-jsr-package.ts:57`, every file `<= 500` LOC / `<= 300` LOC in `domain/`,
      `*types.ts`, `*schemas.ts` per `check-doctrine.ts:374`, dirs `<= 12` children, depth `<= 4`).
- [ ] `deno test --allow-all packages/fresh/tests/root-surface-freeze_test.ts` passes
      (`delta === 0`), AND `deno task docs:jsdoc-examples`, `deno task docs:snippets`, and
      `deno task docs:readme-fences` exit `0` with `resolveWorkspaceSurface()` emitting valid
      `scopes`.
- [ ] `deno doc --lint` across S1a's declared `packages/fresh-runtime` entrypoints reports **`0`
      diagnostics**, AND `deno publish --dry-run --allow-dirty` in `packages/fresh-runtime` passes
      while asserting **all three verbatim MIT notice texts** (`@frsh/fresh`, `devalue`, Preact
      `setProperty`) inside packed `THIRD_PARTY_NOTICES.md` (`F-7` JSR `100` score tracked
      post-canary/publish).
- [ ] `deno task check:assets-barrel`, `deno task check:mcp-export-corpus`, `deno task deps:check`,
      `deno test --allow-all --frozen packages/cli/src/kernel/constants/scaffold/scaffold-app-catalog_test.ts`,
      `deno task check:scaffold-versions`, and
      `deno run --allow-read .llm/tools/deps/scan-npm-catalog-compliance.ts --fail-on-package-prefix=nitro --fail-on-package-prefix=rolldown --fail-on-package-prefix=@prefresh/vite --fail-on-package-prefix=magic-string --fail-on-package-prefix=srvx`
      exit `0`.

#### `[web-runtime S1b]` — Core Server, Runtime Components, Upstream Delta & `rou3` Router (`15` exact files; Dependencies: `S1a`)

**Exact files (`15`):** `packages/fresh-runtime/mod.ts` (wire `App` + runtime helpers),
`packages/fresh-runtime/scripts/check-upstream-delta.ts`,
`packages/fresh-runtime/src/runtime/mod.ts`,
`packages/fresh-runtime/src/server/{app,context,handler,serialization,modules,render-hooks,render-page,render-partial}.ts`
(`8`), `packages/fresh-runtime/tests/{router-specificity,doctrine-shape}_test.ts` (`2`),
`packages/cli/src/kernel/assets/agent-docs.generated.ts`, and
`packages/mcp/src/infrastructure/export-surfaces/export-surface-corpus.generated.ts`.

- [ ] `deno task --cwd packages/fresh-runtime check`, `lint`, `fmt:check`, `doctrine-shape_test.ts`,
      `router-specificity_test.ts` (`rou3@1.0.0`), `deno task check:assets-barrel`,
      `deno task check:mcp-export-corpus`, `deno task docs:jsdoc-examples:test`, and
      `deno task docs:snippets:test` pass.

#### `[web-runtime S1c]` — Build, Client Base, Concrete Vite/Nitro/Internal Entrypoints & `rou3` Graph Verification (`22` base files, `<= 25` w/ locks + `arch-debt.md`; Dependencies: `S1b`)

**Exact files (`22` base):** `packages/fresh-runtime/deno.json` (declare concrete non-wildcard
subpaths `./vite`, `./runtime`, `./signals`, `./events`, `./serializable`, `./nitro`,
`./internal/client`, `./internal/server`),
`packages/fresh-runtime/src/client/{boot,islands,signals,events}.ts` (`4`),
`packages/fresh-runtime/src/build/{vite-plugin,fs-routes,codegen,island-transform,types-codegen,nitro-preset}.ts`
(`6`),
`packages/fresh-runtime/src/entrypoints/{vite,runtime,signals,events,serializable,nitro,internal-client,internal-server}.ts`
(`8`, total `10 <= 12` children in `src/entrypoints/`),
`packages/fresh-runtime/tests/rou3-graph_test.ts`,
`packages/cli/src/kernel/assets/agent-docs.generated.ts`, and
`packages/mcp/src/infrastructure/export-surfaces/export-surface-corpus.generated.ts` (plus
conditional `deno.lock` & `packages/fresh-ui/deno.lock` if new npm transitives enter + optional
`.llm/harness/debt/arch-debt.md` = max `25`, `< 30`).

- [ ] `deno task --cwd packages/fresh-runtime check`, `lint`, `fmt:check`, `doctrine-shape_test.ts`,
      `deno task --cwd packages/fresh-ui check`, `deno doc --lint` (`0` diagnostics across all
      concrete subpaths incl. `./vite`, `./internal/client`, `./internal/server`),
      `deno publish --dry-run --allow-dirty` (zero wildcard export errors),
      `deno task check:assets-barrel`, `deno task check:mcp-export-corpus`, and
      `deno task deps:check` pass.
- [ ] `deno test --allow-all packages/fresh-runtime/tests/rou3-graph_test.ts` (inspecting
      `deno info --json` for `packages/service/mod.ts`, `packages/fresh-runtime/mod.ts`, and
      **`packages/fresh-runtime/src/entrypoints/vite.ts`**) asserts `service` -> `0.7.x` only,
      `fresh-runtime` + `nitro` -> `1.0.x` only, and zero `0.11.0` (`better-call` `0.9.2` isolated);
      `contract-procedure-index-conformance_test.ts` (`0.7.12`) AND `router-specificity_test.ts`
      (`1.0.0`) pass.

#### `[web-runtime S2]` — Kernel Repairs, Hydration, Streaming & Navigation Engine (`18` files; Dependencies: `S1c`; `Refs #2623 #2624 #2625 #2647`)

**Exact files (`18`):**
`packages/fresh-runtime/src/server/{render-hooks,render-page,render-partial}.ts`,
`packages/fresh-runtime/src/client/{islands,partials-engine,partials-dom,partials-prefetch,head,markers,slot}.ts`,
`packages/fresh-runtime/tests/{render-single-pass,streaming-concurrency,srvx-deno-abort}_test.ts`,
`packages/fresh-runtime/tests/{hydration,nav-scroll,nav-region-concurrency,nav-post-fence,nav-prefetch}_browser.ts`.

- [ ] `deno test --allow-all packages/fresh-runtime/tests/render-single-pass_test.ts` passes on BOTH
      upstream `DefaultApp` (`props.children` non-empty) AND NetScript `_app.tsx` (`Component`),
      proving `renderToStringCalls === 1`, synchronous `withMeta` `<head>` flush, and post-flush
      `<Head>` delta reconciliation.
- [ ] `deno test --allow-all packages/fresh-runtime/tests/streaming-concurrency_test.ts` +
      `deno test --allow-all packages/fresh-runtime/tests/srvx-deno-abort_test.ts` (real `srvx/deno`
      with `--unstable-no-legacy-abort` + safe abort propagation) pass with two overlapping
      suspended streams isolating `<title>` + island props cleanly and zero `req.signal` warnings.
- [ ] `deno test --allow-all packages/fresh-runtime/tests/hydration_browser.ts` passes in Chromium:
      pre-boot `<input>` value + `document.activeElement` focus survive `hydrate()`, click invokes
      once (`clicks === 1`), kept island updates props across `f-partial` swap, AND negative control
      restoring `preact.render()` fails preservation.
- [ ] `deno test --allow-all packages/fresh-runtime/tests/nav-scroll_browser.ts` passes: region-only
      `f-partial` keeps `scrollX === beforeX` and `scrollY === beforeY` (`0` px drift), page nav
      resets to `(0, 0)`, and `history.back()` restores saved coordinates.
- [ ] `deno test --allow-all packages/fresh-runtime/tests/nav-region-concurrency_browser.ts` passes:
      custom-path `f-partial` region (`/items/7/tabs/logs`) completes cleanly without aborting
      concurrent `DeferPage` or sibling region `B` (`AbortController` decoupled from
      `NavigateEvent.signal`).
- [ ] `deno test --allow-all packages/fresh-runtime/tests/nav-post-fence_browser.ts` passes:
      superseded POST increments mutation count `=== 1`, preserves **both command `submissionId`
      idempotency key AND `navigation.currentEntry.key`**, drains stale body, suppresses DOM/history
      reopen, renders inline 4xx validation errors, surfaces `'uncertain'` state on abort, and
      supports dispose + later deliberate reopen.
- [ ] `deno test --allow-all packages/fresh-runtime/tests/nav-prefetch_browser.ts` passes:
      `f-intent="prefetch"` sends same-origin GET `Fresh-Partial: true`, skips on **both
      `saveData: true` AND `prefers-reduced-data`**, verifies URL + current navigation generation
      match on one-shot claim, avoids caching `no-store` replies across two clicks, drains unclaimed
      bodies to EOF, and emits `intent.prefetch.{started,claimed,drained}` + time-saved telemetry.

#### `[web-runtime S3]` — Preact 11 & `@netscript/fresh-ui` Rebased (`91` Files across `S3a`–`S3d`, `< 30` Files Each; Dependencies: `S1c`, `S2` for `S3d`, `S3a`–`S3c`)

- [ ] **`S3a` (`28` files):** Migrate `19` core `packages/fresh-ui/src/{presentation,runtime}/**` +
      `4` RFC `0014` `src/{a2ui,mcp-apps}/**` + `SidebarToggle.tsx` + `sidebar-shell.tsx`
      (`<div role='listitem'>`, fixing `data-grid.tsx:26,389` `TS2312` via type alias intersecting
      `Omit<AnchorHTMLAttributes<HTMLAnchorElement>, 'href' | 'role'>`, explicitly preserving
      `readonly role?: 'dialog' | 'alertdialog'` on `DialogContentElementProps` in
      `src/runtime/dialog/dialog.types.ts` & `SheetContentElementProps` in
      `src/runtime/sheet/sheet.types.ts` so `use-dialog.ts:122` & `use-sheet.ts:130` remain valid,
      and replacing other element-specific `JSX.HTMLAttributes` spreads with dual
      `10.29.8`/`11.2.0`-compatible Preact element attribute types and
      `Omit<HTMLAttributes<...>, 'role'>`) + `2` regenerated registry artifacts
      (`src/registry/assets/registry.generated.ts`, `registry.generated.ts`) + regenerated
      `packages/mcp/src/infrastructure/export-surfaces/export-surface-corpus.generated.ts` -> member
      tasks `deno task --cwd packages/fresh-ui check`, `lint`, `test`, `registry:embed:check` + root
      tasks `deno task check:assets-barrel` (`deno.json:128`) and
      `deno task check:mcp-export-corpus` (`deno.json:127`) pass.
- [ ] **`S3b` (`27` files):** Migrate `24` `JSX.*` files in `registry/components/ui/`
      (`alert.tsx`..`flow-diagram.tsx`, fixing `button.tsx:26` `TS2312`, preserving
      `alert-dialog.tsx:81` `role` via `DialogContentElementProps`, and applying dual-compat
      role-omitted spreads across `breadcrumb.tsx:29`, `checkbox.tsx:34`, `citation-chip.tsx:13`,
      `dropzone.tsx:41`) + `registry/components/ui/desktop-update-prompt.tsx:46,89`
      (`<div ... role='status'>`) + `2` regenerated artifacts -> member tasks `check`, `lint`,
      `test`, `registry:embed:check` + root task `deno task check:assets-barrel` pass.
- [ ] **`S3c` (`27` files):** Migrate `24` `JSX.*` files in `registry/components/ui/`
      (`form-field.tsx`..`secret-field.tsx`, fixing `pagination.tsx:92-96` conditional `href`
      branched `<a>` rendering, typing `{ ...props, type }` in `input.tsx:11-27` via
      `InputHTMLAttributes<HTMLInputElement>`, passing explicit `type='password'` on
      `<input {...field.getInputProps(...)}>` in `key-value-editor.tsx:180-181` &
      `secret-field.tsx:277-278`, and applying dual-compat role-omitted spreads across
      `input-group.tsx`, `input-otp.tsx:72`, `navigation-menu.tsx:51`, `prompt-input.tsx:81`,
      `radio-group.tsx`, `search.tsx:14`) + `registry/components/ui/hover-card.tsx:48,53`
      (`useRef<ReturnType<typeof setTimeout> | undefined>(undefined)`) + `2` regenerated artifacts
      -> member tasks `check`, `lint`, `test`, `registry:embed:check` + root task
      `deno task check:assets-barrel` pass.
- [ ] **`S3d` (`24` files; depends on `S1c`, `S2`, `S3a`–`S3c`):** Migrate remaining `14` `JSX.*`
      components (`section-divider.tsx`..`tool-call-card.tsx`, including `select.tsx:54`
      `Omit<SelectHTMLAttributes<...>, 'role'>`, `tool-approval-card.tsx`, and replacing remaining
      `JSX.HTMLAttributes` spreads with dual-compatible `ButtonHTMLAttributes` /
      `LabelHTMLAttributes` / `FormHTMLAttributes` / `DetailsHTMLAttributes` /
      `FieldsetHTMLAttributes`), update `registry/islands/Toast.tsx:39-41,110`
      (`useRef<ReturnType<typeof setTimeout> | undefined>(undefined)`), implement
      `MinimalNode.remove(): void` in `packages/fresh-ui/tests/_fixtures/minimal-dom.ts:20-69` (for
      `preact@11.2.0`'s `node.remove()`), regenerate the `2` registry artifacts, add `test:preact11`
      task in `packages/fresh-ui/deno.json` pointing outside `--root packages --root plugins`
      (keeping member `--frozen` `packages/fresh-ui/deno.lock` at `preact@^10.29.8` and root
      `deno.json:39,170,181` checks clean until `S4d`), and add `5` isolated files under
      **`tools/compat/fresh-ui-preact11/`** (`deno.json`, `deno.lock`, `fixture/vite.config.ts`,
      `fixture/app.tsx`, `preact11-stack_browser.ts`). Gate: member tasks
      `deno task --cwd packages/fresh-ui check`, `lint`, `test`, `tokens:check`,
      `registry:embed:check`, `test:preact11` (explicitly type-checking **all**
      `packages/fresh-ui/{src,registry}/**/*.{ts,tsx}` modules under `npm:preact@^11.2.0` +
      `strict` + `isolatedDeclarations: true` alongside Playwright) + root tasks
      `deno task check:assets-barrel`, `deno task check:publish-assets`, and
      `deno task publish:dry-run` (`deno.json:128,131,161`) pass, verifying
      `preact@11.x`/`vite@8.x`, modals, `@tanstack/react-db` `useLiveQuery` SSR+hydration,
      `@tanstack/preact-query`, **`@netscript/fresh-ui/a2ui`**, **`@netscript/fresh-ui/mcp-apps`**
      (aligned with 8th sandbox suite), and `ui:add` component `deno check`.

#### `[web-runtime S4]` — Sharded `@netscript/fresh` Migration (`42` Audited Importers/Fixtures/Runners + `route/manifest.ts:20` + `link.tsx` + `stream.ts` + Form `ControlProps`), Pre-Cutover CLI Registry, Atomic Catalog & Closing Navigation Leaf (`S4a`–`S4d`, `< 30` Files Each; Dependencies: `S1c`, `S2`, `S3d`)

- [ ] **`S4a` (`28` unique files, compat facade, `createDefine` re-export, Preact 11 `link.tsx` &
      Form `ControlProps`, `stream.ts` cancel fix & `.output` route ignore):** Add
      `packages/fresh/src/internal/fresh-compat.ts`, update
      `packages/fresh/src/application/vite/vite.ts`, add `'.output'` alongside `'_fresh'` in
      `packages/fresh/src/application/route/manifest.ts:20` (`IGNORED_DIRECTORIES`), rewire
      `packages/fresh/src/application/builders/define-page/navigation/link.tsx:1,48`
      (`import type { AnchorHTMLAttributes, ComponentChildren, JSX } from 'preact'`, exporting
      explicit 15-member union
      `export type FreshLinkAriaRole = 'link' | 'button' | 'checkbox' | 'menuitem' | 'menuitemcheckbox' | 'menuitemradio' | 'option' | 'radio' | 'switch' | 'tab' | 'treeitem' | 'doc-backlink' | 'doc-biblioref' | 'doc-glossref' | 'doc-noteref';`
      and
      `export interface FreshLinkAttributes extends
      Omit<AnchorHTMLAttributes<HTMLAnchorElement>, 'role'> { role?: FreshLinkAriaRole;
      'f-client-nav'?: boolean; }`,
      verified under both `preact@^10.29.8` and `preact@^11.2.0` with zero `role` `TS2322` /
      `TS2312`), remove `readonly type?: string;` (`:134`) and `readonly list?: string;` (`:164`)
      alongside `readonly role?: <full AriaRole union>` (`:165-299`) from `ControlProps` in
      `packages/fresh/src/application/form/_internal/prop-types.ts:134-299` AND use
      `const TOverrides extends Record<string, unknown>` across `controlProps<const TOverrides>` in
      `packages/fresh/src/application/form/_internal/descriptor-types.ts:46-48`,
      `packages/fresh/src/application/form/field-descriptors/descriptor.ts:69-71`, and
      `mergeControlProps<const TOverrides>` in
      `packages/fresh/src/application/form/field-descriptors/aria-data.ts:14-17` so BOTH 0-argument
      `<input {...state.fields.email.controlProps()} />` and overridden
      `controlProps({ type: 'email' })` / `<select>` / `<textarea>` in
      `packages/fresh/src/application/form/control-props-element-assignability_test.tsx` compile
      cleanly under both `preact@^10.29.8` and `^11.2.0` (while preserving caller-supplied overrides
      via `const TOverrides`), fix locked-stream `.cancel()` in
      `packages/fresh/src/runtime/server/stream.ts`, rewire all **`17`** `packages/fresh/src/**`
      importers (`12` source incl. `packages/fresh/src/runtime/server/mod.ts` re-exporting
      `createDefine` from `@netscript/fresh-runtime` + `5` unit tests; excluding
      `packages/fresh/src/runtime/desktop/bind-desktop-rpc-window_test.ts:182`
      `client.echo('fresh')` string literal) onto `fresh-compat.ts` (`catalog` Vite 7 / Preact 10
      unchanged), and regenerate
      `packages/mcp/src/infrastructure/export-surfaces/export-surface-corpus.generated.ts`;
      `deno task --cwd packages/fresh check`, `test`, `test:browser` (8 suites), and
      `deno task check:mcp-export-corpus` pass.
- [ ] **`S4b` (`25` files, fixture & runner consolidation):** Consolidate all **`18`** fixture files
      across the **`9`** fixture dirs (`db-collection-browser/{main.ts,vite.config.ts}`,
      `defer-client-navigation-browser/{app.tsx,vite.config.ts}`,
      `defer-island-client/{main.ts,vite.config.ts}`,
      `form-navigation-browser/{app.tsx,vite.config.ts}`,
      `fresh-ui-modal-browser/{main.ts,vite.config.ts}`,
      `partial-navigation-browser/{app.tsx,vite.config.ts}`,
      `query-hydration-age-browser/{main.ts,vite.config.ts}` [excluding unrelated `app.tsx:8`
      `mode: 'old' | 'fresh'`], `route-binding-browser/{app.tsx,vite.config.ts}`,
      `route-purity-browser/{main.ts,vite.config.ts}`), `2` shared harness helpers
      (`tests/_fixtures/{vite-runtime,browser-runtime}.ts`), and all **`5`** hardcoded Vite
      7/`_fresh`/`.vite` test runners (`query-hydration-age_browser.ts:27`,
      `db-collection_browser.ts:41`, `fresh-ui-modal_browser.ts:83`, `route-purity_browser.ts:44`,
      `defer-island-client-bundle_test.ts:37`); `deno task --cwd packages/fresh check`, `test`,
      `test:browser` (8 suites), and `defer-island-client-bundle_test.ts` pass.
- [ ] **`S4c-1` (`28` files, Pre-Cutover CLI `@netscript/fresh-runtime` Registry, Closures, Copiers,
      `.output` Ignores & E2E/Showcase/Streams Imports; Deps: `S1c`, `S2`):** Keep root `catalog`
      Vite `7.3.8` / Preact `^10.29.8` and Fresh 2 app tasks/`SCAFFOLD_APP_IMPORTS` untouched while
      wiring `@netscript/fresh-runtime` (`./`, `./runtime`, `./vite`) across `(1)`
      `packages/cli/src/kernel/constants/jsr-specifiers.ts:8`, `(2)` `scaffold-packages.ts:60`
      (`NETSCRIPT_FRESH_RUNTIME`, `NETSCRIPT_FRESH_RUNTIME_RUNTIME`,
      `NETSCRIPT_FRESH_RUNTIME_VITE`), `(3)` `scaffold-workspace-packages.ts` (`'fresh-runtime'`),
      `(4–5)` `netscript-web-runtime-closure{,_test}.ts`, `(6–7)`
      `dependency-closure-verifier{,_test}.ts`, `(8)` `import-resolver.ts:113`, `(9)`
      `local-import-resolver.ts:48`, `(10–11)` `packages-copier.ts:63` (add `".output"` alongside
      `"_fresh"`) + `packages-copier_test.ts:5-34`, `(12)` `plugin-file-collector.ts:40` (add
      `'.output'` alongside `'_fresh'`), `(13–14)` `jsr-import-resolver{,_test}.ts:82`, `(15–16)`
      `workspace-mutator{,_test}.ts`, `(17)` `generate-app-deno-json.ts:49-116` (resolve & emit
      `NETSCRIPT_FRESH_RUNTIME` + `./runtime` + `./vite` via `resolveNetScriptImports`), `(18)`
      `generators-config_test.ts`, `(19)`
      `packages/cli/e2e/src/adapters/showcase/packed-build.ts:19` (add `'.output'` alongside
      `'_fresh'`), `(20)` `showcase/ai/app/page.tsx.template` (`@netscript/fresh-runtime/runtime`),
      `(21)` `showcase/ai/app/NorthwindChat.tsx.template:52,55`
      (`useRef<NetScriptChatConnection | undefined>(undefined)` and
      `useRef<AbortController | undefined>(undefined)`), `(22)` regenerated
      `packages/cli/src/kernel/assets/embedded.generated.ts`, `(23)`
      `packages/cli/tests/showcase-ai/fixture.ts:159` (`@netscript/fresh-runtime`), `(24)`
      `packages/cli/e2e/src/application/gates/scaffold/probe-generated-guarded-service.ts:147`
      (forward `'@netscript/fresh-runtime': appConfig.imports['@netscript/fresh-runtime']` alongside
      conditional `...(appConfig.imports.fresh ? { fresh: appConfig.imports.fresh } : {})`), `(25)`
      `packages/cli/e2e/src/application/gates/scaffold/generated-guarded-service_test.ts:64,111,142`
      (`import { createDefine } from '@netscript/fresh-runtime'` +
      `'@netscript/fresh-runtime': new URL('packages/fresh-runtime/mod.ts', repo).href` in
      `imports.json`), `(26)`
      `packages/cli/e2e/tests/application/gates/scaffold/generated-browser-auth-policy_test.ts:51,68`
      (`import { createDefine } from '@netscript/fresh-runtime'`, dropping
      `.replaceAll("'fresh'", ...)`), and `(27–28)`
      `plugins/streams/src/adapter/resources/{consumer/consumer.stub.ts,resources.test.ts}` (`:113`
      / `:121` -> `@netscript/fresh-runtime` and map `'@netscript/fresh-runtime'` in
      `resources.test.ts:192`). Root `deno task check`, `check-netscript-jsr-specifiers.ts`,
      `deps:check`, `deno task check:emitted-samples`, `showcase-ai`, `e2e` scaffold gates, all 4
      `check:*` carrier gates, and `deno task --cwd packages/cli test` pass.
- [ ] **`S4c-2` (`29` files, Atomic Catalog + Runtime + Core CLI Vite 8 Switch; Deps: `S4a`, `S4b`,
      `S4c-1`, `S3d`; `Refs #2444`):** Atomically update `(1–5)` `root/deno.json` `catalog`
      (`vite: "8.4.1"`, `preact: "^11.2.0"`), root `deno.lock`, `packages/fresh/deno.json` (drop
      `fresh` / `@fresh/plugin-vite`, use `"catalog:"`, exclude `.output/`),
      `packages/fresh-ui/deno.{json,lock}` (`"catalog:"`, `preact@^11.2.0`); `(6–7)`
      `packages/fresh-ui/registry.json` (`3847, 3926, 5554, 5586, 5617, 5649` ->
      `"npm:preact@^11.2.0"`) + regenerated
      `packages/fresh-ui/src/registry/assets/registry.generated.ts`; `(8)`
      `packages/fresh-ui/tests/registry/markdown-renderer.test.ts:74,256` (`preact@^11.2.0` +
      `.output/server/index.mjs`); `(9–13)` `fresh-compat.ts`, `vite.ts` (**without `S5`'s
      `unifiedRuntime`**), `tests/_fixtures/{vite,browser}-runtime.ts` (Nitro `.output/`),
      `tests/package-manifest_test.ts:18-24` (`"catalog:"` + `deno pack` resolved `npm:` specifiers
      + clean-`DENO_DIR` Vite 8 SSR probe); `(14–15)` `scaffold-app-catalog{,_test}.ts` (sets
      `VITE: '8.4.1'`, `PREACT: '^11.2.0'`, drops `FRESH_CORE`, `SCAFFOLD_APP_IMPORTS.fresh`, and
      `SCAFFOLD_APP_IMPORTS['@fresh/plugin-vite']` — **zero bare-specifier `'fresh'` import-map
      aliases**; keeps ONLY unused `FRESH_PLUGIN_VITE` string constant for `fresh-adapter.ts` until
      `S4c-3`); `(16)`
      `packages/cli/src/kernel/adapters/templates/app/generate-app-deno-json.ts:139-153`
      (`start: 'deno run -A --unstable-no-legacy-abort .output/server/index.mjs'`, drops
      `@fresh/update` & `'fresh'` lint tag, sets `exclude: ['**/.output/*']`); `(17–19)`
      `packages/cli/src/kernel/templates/app/{generators-config_test.ts:112,165-188,427-432,route-templates_test.ts:355,production-theme_test.ts:23-41}`
      (`production-theme_test.ts` captures `createNetScriptVitePlugin` options instead of legacy
      `fresh`); `(20–22)`
      `packages/cli/src/kernel/assets/app/{vite.config.ts.template,utils.ts.template,routes/_layout.tsx.template}`
      (preserving verbatim `ignore: mode === 'development' ? [] : [DESIGN_ROUTE_GROUP_PATTERN],` and
      `islandSpecifiers` on `createNetScriptVitePlugin` in `vite.config.ts.template` for
      `generators-config_test.ts:379,395`, `production-theme_test.ts:23-41`, and
      `generated-quality-probes.ts:43`); `(23)` regenerated
      `packages/cli/src/kernel/assets/embedded.generated.ts`; `(24)`
      `packages/cli/e2e/tests/application/gates/scaffold/generated-browser-fixture.ts:3,101-108`
      (`Middleware` on line `3` & `utils.ts` on `101-108` -> `@netscript/fresh-runtime`, dropping
      `'fresh'` replacement); `(25)`
      `packages/cli/e2e/src/application/gates/scaffold/generated-quality-probes.ts:148,182`; `(26)`
      `packages/cli/e2e/tests/application/gates/scaffold/generated-client-cache_test.ts:15,103,147-164,190-217`
      (read `.output/public/.vite/manifest.json` `"name": "fresh.boot"`, read `.output/nitro.json`
      `"serverEntry": "server/index.mjs"`, spawn
      `deno run -A --unstable-no-legacy-abort .output/server/index.mjs` via `PORT`/`HOST` env vars);
      `(27)` `plugins/streams/src/adapter/resources/resources.test.ts:193-194` (`preact@^11.2.0` +
      `'preact/hooks': 'npm:preact@^11.2.0/hooks'` for `prepareLockedFixture`); `(28)`
      `.llm/tools/fitness/check-scaffold-provider-boundary.ts:4` (`npm:vite@7.3.8` ->
      `npm:vite@8.4.1`, verified under frozen root `deno.lock`); and `(29)`
      `packages/mcp/src/infrastructure/export-surfaces/export-surface-corpus.generated.ts`. Gate:
      root `deno task check` (incl. `packages/cli/e2e`), `deno task check:emitted-samples`,
      `deno task check:scaffold-provider-boundary`, `deno task deps:check`,
      `deno task --cwd packages/fresh-ui test` (incl. `markdown-renderer.test.ts:256`) +
      `registry:embed:check`, `scaffold-app-catalog_test.ts`, `generators-config_test.ts`,
      `production-theme_test.ts`, `check:scaffold-versions`, scoped failing
      `scan-npm-catalog-compliance.ts --json` across `packages/fresh/deno.json` &
      `packages/fresh-ui/deno.json` (with `packages/fresh-runtime/deno.json` completing catalog
      switch in `S4c-3`), `root-surface-freeze_test.ts`, `packages/fresh` `check` / `doc-lint` /
      `publish:dry-run` / `ai-browser-import_test.ts` / `test` / `test:browser` (8 suites),
      `packages/cli` tests, `e2e` scaffold gates, and all 4 `check:*` carrier checks.
- [ ] **`S4c-3` (`20` files, Legacy `@fresh/init` Adapter Removal, `fresh-runtime` Catalog
      Completion & Remaining Preact 11 Sweep; Deps: `S4c-2`):** `(1)` Switch
      `packages/fresh-runtime/deno.json` temporary `vite`/`preact` `npm:` pins to `"catalog:"`;
      `(2–6)` retire legacy `@fresh/init` adapter and unused `FRESH_PLUGIN_VITE` constant across
      `packages/cli/src/kernel/constants/scaffold/{scaffold-app-catalog,scaffold-app-catalog_test}.ts`,
      `packages/cli/src/kernel/adapters/scaffold/{fresh-adapter,tests/fresh-adapter_test}.ts`, and
      `packages/cli/src/kernel/application/scaffold/writers/write-init.ts` (remove `jsr:@fresh/init`
      subprocess branch; write Vite 8 app directly via `writeNormalizedAppFiles`); `(7)` drop legacy
      `appConfig.imports.fresh` fallback in
      `packages/cli/e2e/src/application/gates/scaffold/probe-generated-guarded-service.ts:147`;
      `(8–9)`
      `packages/cli/src/kernel/application/ui/{registry-deno-json.ts:7,registry-deno-json_test.ts:98}`
      (`preact: 'npm:preact@^11.2.0'` for standalone `netscript ui:add`); `(10–11)`
      `plugins/ai/src/adapter/{plugin.ts:41,resources/resources.test.ts:90}` (`^11.2.0`); `(12–14)`
      `packages/fresh-ui/tests/{contracts/utility-prose.ts:50,registry/gaps-install.test.ts:43,registry/secret-kv-chips-lock.test.ts:18}`
      (`preact@^11.2.0`); `(15)`
      `packages/cli/src/kernel/application/resource-slice/render-resource-slice_test.ts:384-385,441-475`
      (updating `preact@^11.2.0` at `:384-385` AND migrating `writeConsumerFixture`'s inline
      `components.tsx` at `:441-475` from `JSX.HTMLAttributes` to top-level Preact element attribute
      types `HTMLAttributes` / `ButtonHTMLAttributes` / `InputHTMLAttributes` with role-omitted
      spreads, and typing `InlineNotice` at `:468-470` as
      `Omit<HTMLAttributes<HTMLDivElement>, 'role'> & { readonly variant: string; readonly title: string; readonly role?: 'status' | 'alert' }`
      rendering `<div {...props}>` against `resource-form.tsx.template:39,42` so
      `checkGeneratedFiles` passes under `preact@^11.2.0`); `(16)`
      `tools/docs-site/fresh-ui/generate.ts:105-107`; and `(17–19)`
      `tools/fresh-ui-browser/{gap.deno.json:13,render-variant-cases.mjs:1,variant-parity.imports.json:3-8}`;
      and `(20)` `.llm/tools/docs/snippet-workspace.ts` (remove temporary `vite`/`preact*` entries
      from `SCOPED_MEMBER_IMPORTS['packages/fresh-runtime/deno.json']`, keeping only permanent
      `rou3`). Scoped `scan-npm-catalog-compliance.ts --json` across all three (`fresh-runtime`,
      `fresh`, `fresh-ui`), `deno task --cwd packages/fresh-ui test`,
      `deno task --cwd packages/cli test`, `deno task check:emitted-samples`,
      `deno task docs:jsdoc-examples:test`, `deno task docs:snippets:test`, and root
      `deno task check` pass.
- [ ] **`S4d` (`22` files; Dependencies: `S4c-3`; `Closes #2623`, `Closes #2624`, `Closes #2625`,
      `Closes #2647`):** Switch public `packages/fresh/src/runtime/navigation/coordinator.ts:148` +
      `packages/fresh/src/runtime/navigation/coordinator_test.ts` onto `@netscript/fresh-runtime`,
      update `docs/site/web-layer/{partials,route,form}.md` (`3`, aligning
      `docs/site/web-layer/form.md:215,226-232,270` to drop the obsolete `role={undefined}`
      workaround callout and match 0-arg `controlProps()`), add
      `docs/site/reference/fresh-runtime/index.md`, wire `docs/site/_data/xref.ts` &
      `.llm/tools/docs/check-exports-drift.ts` (`3`), regenerate the `4` doc/provenance carriers
      (`packages/mcp/src/infrastructure/docs/agent-docs-prose.generated.ts`,
      `.llm/assets/agent-docs/provenance.json`, `packages/mcp/src/publish-assets.generated.ts`,
      `packages/cli/src/kernel/assets/agent-docs.generated.ts`), run `deno task docs:links`,
      `deno task docs:exports-drift`, `deno task publish:readiness`, `deno task docs:snippets`, and
      all 4 `check:*` carrier checks, pass `coordinator_test.ts` + real-app Chromium Playwright
      tests executing `installPartialNavigationCoordinator()`
      (`form-navigation_browser.ts:14,22-23,280-336` +
      `generated-app-{local,jsr}-resolver_browser.ts`, where `generated-app-jsr-resolver_browser.ts`
      runs against an **in-process local HTTP JSR proxy serving `deno pack` tarballs** of
      `@netscript/fresh` & `@netscript/fresh-runtime` prior to `0.1.0` publish — testing
      `@netscript/fresh/defer/island`, `@app/*`, plugin island, `@preact/signals-core`, prod
      `routes/(design)/` exclusion, zero `package.json`), register both resolver suites in
      `packages/fresh/deno.json:27`, drop temporary `test:preact11` from
      `packages/fresh-ui/deno.json`, and delete the `5` temporary files under
      `tools/compat/fresh-ui-preact11/`.

#### `[web-runtime S5]` — Unified Single-Runtime (`#823`), Nitro H3 Bridge & Service Invariance (`11` files; Dependencies: `S2`, `S4c-2`)

**Exact files (`11`):**
`packages/fresh/src/runtime/server/{mod.ts,define-fresh-app.ts,nitro-service-handler.ts}`,
`packages/fresh/src/application/vite/vite.ts` (adds `unifiedRuntime`),
`packages/fresh/tests/fixtures/unified-runtime-composition/{deno.json,main.ts,utils.ts,orders.ts,routes/index.tsx}`,
`packages/fresh/tests/unified-runtime-invariance_test.ts`, and
`packages/mcp/src/infrastructure/export-surfaces/export-surface-corpus.generated.ts`.

- [ ] `@netscript/fresh/server` (`packages/fresh/src/runtime/server/mod.ts`) exports
      `createNitroServiceHandler` (calling `handle.app.fetch(req)`), `createDefine`, and
      `defineFreshApp({ unifiedServices })` wiring `StartedService.start()`, Nitro `close`
      `handle.stop()`, `/api/rpc/v1/<routerName>/**` (assuming router `v1.<routerName>` nesting or
      aligned `rpcPath`), and `/api/<serviceName>/**` mounts, while
      `deno task check:mcp-export-corpus` passes.
- [ ] `deno check --unstable-kv packages/fresh/tests/fixtures/unified-runtime-composition/main.ts`
      passes cleanly.
- [ ] `deno test --allow-all packages/fresh/tests/unified-runtime-invariance_test.ts` executes the
      **exact same compiled route + service source (`serviceName: 'orders'`, distinct
      `routerName: 'orders-rpc'`)** across BOTH unified `.output/` (`in-process`) and split HTTP
      (`http`), making direct HTTP `fetch` calls to BOTH `/api/rpc/v1/orders-rpc/...` and
      `/api/orders/...` mounts plus the SSR route, verifying 200 responses, `401`/`403` auth,
      concurrent principal ALS isolation, OTel spans, `AbortSignal` cancel, and `handle.stop()`.

#### `[web-runtime S6a]` — Standalone `.output/`, Health Discovery, Aspire, `deploy build` & E2E Smoke (`18` files; Dependencies: `S4d`, `S5`; `Refs #2444`)

**Exact files (`18`):**
`packages/cli/src/kernel/assets/app/{vite.config.ts.template [wires S5 unifiedRuntime],main.ts.template,routes/(_shared)/health.ts.template}`,
`packages/cli/src/kernel/assets/embedded.generated.ts`,
`packages/sdk/src/discovery/service-url.ts:135`,
`packages/service/src/middleware/service-cors.ts:29`,
`packages/cli/src/kernel/templates/aspire/helpers/register/generate-register-apps.ts:233`,
`packages/cli/src/kernel/adapters/config/deploy-config/deploy-config-resolvers.ts:252,278` (resolve
`.output/server/index.mjs` vs `'main.ts'`),
`packages/cli/src/kernel/adapters/deno-deploy/{deno-deploy-preflight.ts:10,deno-deploy-cli.ts}`,
`packages/cli/src/kernel/adapters/deploy/compile/{compile-targets.ts:149,155,compile-bundler.ts:54,compile-runner.ts:119,compile_test.ts}`,
`packages/cli/src/public/features/deploy/build/build-windows-prebuild.ts`,
`packages/cli/e2e/tests/{standalone-deno-output_test.ts,standalone-node-output_test.ts,deploy-build-binary_test.ts}`.

- [ ] `deno task e2e:cli run scaffold.runtime --cleanup --format pretty`,
      `check-netscript-jsr-specifiers.ts`, `deps:check`, all 4 `check:*` carrier gates,
      `deploy-config` & `compile_test.ts`, and
      `defineFreshApp({ fsRoutes: false | '/admin', staticFiles: customStatic })` pass.
- [ ] **Standalone `.output/` & Out-of-Tree Binary Gates (`S6a`):**
  - `deno test --allow-all packages/cli/e2e/tests/standalone-deno-output_test.ts`: Copy ONLY
    `.output/` of an `acme` web+`orders` app outside checkout, run
    `deno run -A --unstable-no-legacy-abort .output/server/index.mjs`, assert SSR 200, hashed asset
    200, parsed `GET /health` `status === 'healthy'` with
    `{ name: 'orders', kind: 'Service', state: 'healthy' }`, RPC/REST 200, **verbatim MIT notice
    contents** in `.output/THIRD_PARTY_NOTICES.md` & `.output/public/THIRD_PARTY_NOTICES.txt`,
    assigned `PORT`, and SIGTERM exit 0.
  - `deno test --allow-all packages/cli/e2e/tests/standalone-node-output_test.ts`: Same fixture
    built with `NITRO_PRESET=node-server`, launched outside checkout via
    `node .output/server/index.mjs`, asserting identical SSR, assets, `orders` `healthy` JSON
    `/health`, RPC/REST 200, verbatim MIT notices, `PORT`, and SIGTERM exit 0.
  - `deno test --allow-all packages/cli/e2e/tests/deploy-build-binary_test.ts`: Run
    `netscript deploy build` targeting host platform (`x86_64-unknown-linux-gnu` /
    `x86_64-pc-windows-msvc`), copy ONLY built executable outside checkout on that target platform,
    assert SSR 200, asset 200, parsed `/health` `orders` `healthy`, and SIGTERM exit 0.

#### `[web-runtime S6b]` — UI/Fresh 3 Migration Codemods (`14` files; Dependencies: `S6a`; `Closes #2444`)

- [ ] Implement `netscript ui:migrate preact11` & `fresh3` under
      `packages/cli/src/public/features/ui/migrate/**` (~10 files) + Fresh 2/Preact 10
      customized-`_app.tsx` / `middleware` / `_layout.tsx` / `utils.ts` fixture (~4 files); gate
      `--dry-run` -> apply -> second apply (`0` diffs) -> `deno check` -> `vite build` -> standalone
      `.output/` HTTP launch + hydration.

#### `[web-runtime S7]` — Reproducible Benchmark Contract & RFC `0010` Seam (`8` files; Dependencies: `S5`, `S6a`)

**Exact files (`8`):** `tools/bench/fresh3-s1-regression.ts` (created inside NetScript's
repository), `packages/fresh-runtime/src/server/render-page.ts` (`NETSCRIPT_FRESH_SSR_PASSES` A/B
flag), `packages/fresh/tests/vite-rfc0010-plugin_browser.ts`, `packages/fresh/deno.json`,
`packages/fresh/tests/fixtures/vite-rfc0010/{deno.json,vite.config.ts,main.ts,routes/index.tsx}`.

**Authoritative S7 Benchmark Contract (`M6`):**

- **Fixture & Preset:** Track S1 50-chirp feed (`GET /`), chunked stream (`GET /stream`), and live
  SSE filter island (`GET /events`) on scaffolded `@netscript/fresh` + `_app.tsx` +
  `<SidebarShell>`, built with canonical Nitro preset **`NITRO_PRESET=deno-server`**.
- **Exact Standalone Runner:** Executed directly inside NetScript's repository via
  **`deno run --allow-all tools/bench/fresh3-s1-regression.ts --preset deno-server --port 18080`**
  (self-hosting the built app on `--port`, or wrapped in `extended/spikes/with-bench-lock.sh` when
  executed on the external `1 vCPU` `--cpus=1.0 --cpuset-cpus=2` DinD benchmark host) driving
  **`autocannon -c 16 -d 10 --warmup [-c 4 -d 2]`** and Chromium 156 Lighthouse
  (`chirper-wave2-lighthouse:latest`).
- **Sampling & Aggregation:** `clean build` = median of `5` cold `deno task build` runs; `SSR RPS` =
  median of `3` `autocannon` runs; `TTFC` = median across `20` `GET /stream` runs;
  `Peak Container Memory` = peak across `200 ms`-polled
  `docker stats --no-stream --format '{{.MemUsage}}'` samples during SSR; Lighthouse = median of `5`
  cold + `5` warm runs.
- **Explicit Fork A/B Command:** Runs
  `deno run --allow-all tools/bench/fresh3-s1-regression.ts --ab-single-pass --preset deno-server`
  executing the exact same built app + `autocannon` workload toggling
  **`NETSCRIPT_FRESH_SSR_PASSES=1`** vs **`NETSCRIPT_FRESH_SSR_PASSES=2`**.
- **Acceptance Checkboxes:**
  - [ ] Fork A/B confirms causal single-pass advantage
        (`medianRps(1-pass) >= 1.50 * medianRps(2-pass)` and lower peak container memory on
        `1-pass`).
  - [ ] Binding DinD S1 thresholds pass: clean build **`<= 2,500 ms`**, SSR RPS **`>= 850`**, TTFC
        **`<= 7.0 ms`**, gzip JS **`<= 27.0 KB`**, container memory peak **`<= 165 MiB`**, Cold LH
        Perf **`>= 99`** (and observational `Node 24`, Warm LH, cold start, hydration, image size
        logged).
  - [ ] `deno test --allow-all packages/fresh/tests/vite-rfc0010-plugin_browser.ts` proves
        `@netscript/fresh/vite` (build plugin hook, distinct from RFC `0010`'s `#931` runtime
        adapter `@netscript/fresh/plugins` at `rfcs/0010:213`) handles virtual plugin route aliases,
        `@layer ns-plugins, ns-app;`, and `@preact/signals-core` host-plugin state resolution
        relative to `appRoot`.

#### `[web-runtime S8a]` — Legacy `page-compat`, 33 Form Types & `FormPageProps` Surface + Builders Fixtures (`29` files; Dependencies: `S7`; `F1`, `B7`)

**Exact files (`29`):** `packages/fresh/deno.json:29`,
`packages/fresh/src/application/route/{types.ts:283,mod.ts}`,
`packages/fresh/src/application/builders/{mod.ts,define-partial.tsx,define-page/{mod.ts,catalog.ts:193,page-compat.ts,page-compat/{builder-types,context-types,definition-types,form-types,partial-types,route-types,shared-types}.ts,tests/surface.test.ts}}`,
`packages/fresh/src/application/form/_internal/page-types.ts` (deprecations on `FormPageProps` &
`FormPageInvalidateContext` propagate through `form/mod.ts:92-94`),
`packages/fresh/tests/fixtures/builders/{form-page,layer-page,partial-page,search-page,static-page,routed-page/[id]}.tsx`,
`packages/fresh/tests/fixtures/{form-navigation-browser,defer-client-navigation-browser,route-binding-browser}/app.tsx`,
`packages/fresh/tests/type-fixtures/builders-legacy-compat-0.1_type.tsx`,
`packages/fresh/tests/type-fixtures/builders-canonical_type.tsx`, and
`packages/mcp/src/infrastructure/export-surfaces/export-surface-corpus.generated.ts`.

- [ ] Promote missing canonical replacements (`DefinePageRootBuilder`, `DefinePageMethodHandler`
      from `catalog.ts:193`, `DefinePageRequestContext`, `ComponentLike`,
      `DefinePageFormHandlerContext`, `./navigation/mod.ts:24-39` types, `PairedRouteTarget` from
      `route/types.ts:283`) onto `@netscript/fresh/builders` & `./route` (zero `DefinePageForm`),
      annotate `page-compat.ts` (incl. all 33 `./form` re-exports), `page-compat/**`, and
      `FormPageProps` / `FormPageInvalidateContext` `@deprecated{removal: 0.2}` through `0.1.0`, and
      rewire `definePage()` (`builders/mod.ts:22`) + `definePartial()` (`define-partial.tsx:11-15`)
      plus all `9` builder/browser fixtures.
- [ ] Wire new type fixtures into `packages/fresh/deno.json:29`; BOTH
      `deno check --unstable-kv packages/fresh/tests/type-fixtures/builders-legacy-compat-0.1_type.tsx`
      AND canonical migration `deno check` across all updated fixtures + `surface.test.ts` +
      `packages/fresh` `doc-lint` / `publish:dry-run` / `arch:check` +
      `deno task check:mcp-export-corpus` pass.

#### `[web-runtime S8b]` — Docs, MCP Export Corpus Tests & `0.2.0` Debt Schedule (`<= 14` files; Dependencies: `S8a`; `F1`, `B7`)

**Exact files (`<= 14`):** `packages/fresh/tests/_fixtures/docs-examples_test.ts`,
`docs/site/web-layer/{builders,form,partials}.md` (`partials.md:92,130`),
`docs/site/reference/fresh/index.md`,
`packages/mcp/tests/{embedded-export-surface-corpus_test,export-surface-flows_test,fixtures/export-surfaces/corpus.fixture}.ts`,
`.llm/harness/debt/arch-debt.md` (`9` source/docs/debt files + up to `5` doc/provenance carrier
files; `export-surface-corpus.generated.ts` already updated in `S8a`).

- [ ] Rewire docs (`docs/site/web-layer/{builders,form,partials}.md`, `reference/fresh/index.md`),
      MCP tests & corpus, update `.llm/harness/debt/arch-debt.md` (`PAGEBUILDER-LEGACY-COMPAT-TREE`
      & `FORMPAGEPROPS-PLAYGROUND-MIGRATION`) scheduling breaking deletion + semver-major
      declaration for **`0.2.0`** (`docs/architecture/doctrine/02-public-surface.md:244`), and pass
      `docs-examples_test.ts`, `docs:exports-drift`, `docs/site check:links`, MCP export-surface
      tests, and all 4 ordered `check:*` carrier checks.

---

## Drawbacks

1. **Fork maintenance surface (`6,401` JS LOC rewritten to TS):** NetScript assumes ownership of
   Fresh 3's SSR hooks, island hydration script, Navigation API partial engine, and Vite/Nitro build
   codegen. Mitigated by modular `<= 500`/`300` LOC TypeScript design, `UPSTREAM.md`, and
   `scripts/check-upstream-delta.ts`.
2. **Pre-1.0 RC pinning (`nitro@3.0.261103-rc`, `vite@8.4.1`, `preact@11.2.0`):** Mitigated by
   isolating Nitro behind `src/build/nitro-preset.ts` and gating both `deno-server` and
   `node-server`.
3. **Downstream `components/ui/**` migration:** Existing repos with copied registry components must
   run `netscript ui:migrate preact11` and `fresh3` (automated with `--dry-run` and rollback).

---

## Rationale and alternatives

1. **Alternative A — Depend on `npm:@frsh/fresh@3.0.0-alpha.202610031718` directly:** _Rejected._
   Suffers from double `renderToString`, `preact.render()` islands, missing streaming SSR, broken
   pure `deno.json` Vite resolution, duplicate `rou3` copies, and missing `RouteConfig` / subrouter.
2. **Alternative B — Stay on Fresh 2 + Vite 7:** _Rejected._ Sustains `21.56 s` clean builds,
   `598.10 MiB` container memory (`443.10 MB` images), lacks `.output/` unified composition
   (`#823`), and perpetuates monkey-patched `coordinator.ts` navigation hacks.
3. **Alternative C — Abandon Fresh abstractions for raw Nitro v3 + H3 (`nitro-preact-s1`):**
   _Rejected._ Breaks `definePage()`, `definePartial()`, `<Partial>`, `DeferPage`, `FormRegion`, and
   file-system routing ergonomics.
4. **Alternative D — Nest the forked kernel inside `packages/fresh/src/internal/`:** _Rejected._
   Pollutes browser-safe `@netscript/fresh/*` packages with build dependencies, mixes MIT notices
   with Apache-2.0 source, and violates `F-1` / `F-16` inside `packages/fresh`.

---

## Breaking changes and migration

This proposal upgrades the runtime baseline (`Fresh 2` + `Vite 7` + `Preact 10` ->
`@netscript/fresh-runtime` + `Vite 8` + `Nitro v3` + `Preact 11`) while preserving
`@netscript/fresh/*` high-level contracts cleanly across `0.1.0`:

1. **Build output & start command (`_fresh/` -> `.output/`):** `start` scripts move to
   `deno run -A --unstable-no-legacy-abort .output/server/index.mjs`; custom Dockerfiles copy
   `.output/`.
2. **Preact 11 JSX imports & ARIA:** `JSX.<DomAttributes>` move to `'preact'`, and
   `sidebar-shell.tsx` wraps links inside `<div role='listitem'>` (automated via
   `netscript ui:migrate preact11`).
3. **Raw Fresh 2 low-level bypasses (`app.fsRoutes()`, `staticFiles()`, `createDefine` from
   `'fresh'`, `Partial` from `'fresh/runtime'`):** Apps using `@netscript/fresh/*` upgrade
   transparently (`createDefine` re-exported on `@netscript/fresh/server`,
   `@deprecated{removal: 0.2}` on `IS_BROWSER`, `staticFiles`, `handler`, `PageBuilder` /
   `page-compat/**` + 33 `./builders` form re-exports, and `FormPageProps`); raw `'fresh'` bypasses
   migrate via `netscript ui:migrate fresh3`. Deletion of deprecated compat shims is deferred
   explicitly to **`0.2.0`**.

---

## Prior art

- **Spike Lane 5 (`fresh3-vite8-nitro`):** Empirical 1-vCPU DinD + Chromium 156 benchmarks comparing
  Fresh 2 (`Wave F2`), Fresh 3 Alpha (`Deno 2.9.8` & `Node 24.20`), and Nitro v3 + Preact 11
  (`#823`).
- **RFC `0011` (`#451`) & RFC `0012` (`#2671`):** `@netscript/sdk/in-process` transport seam,
  `AsyncLocalStorage.snapshot()`, `ServiceBuilder.start()`, and oRPC pipeline staging (RFC `0013` /
  `#2674` staging oRPC v2).
- **RFC `0010` (`#931`) & RFC `0014` (`#2741`):** `@layer ns-plugins, ns-app;`,
  `@preact/signals-core` dedupe (`M6`), `@netscript/fresh-ui/{a2ui,mcp-apps}`, and `+0` root export
  discipline (`F-5`).

---

## Unresolved questions

Non-blocking details resolved within their assigned slices:

1. **RFC number & acceptance:** Assigned `RFC 0017` (`rfcs/0017-fresh3-unified-web-runtime.md`);
   **Accepted** on `2026-12-04` and tracked via
   [Epic `#2803`](https://github.com/rickylabs/netscript/issues/2803) (`Fresh 3 Web Runtime`
   milestone `#38`), with slice execution scheduled to start Wednesday, `2026-12-09`.
2. **Nitro preset selection override (`netscript.config.ts` vs `--target` flag):** Finalize CLI
   override ergonomics (`NITRO_PRESET=deno-server | node-server`) inside `[web-runtime S6a]`.

---

## Future possibilities

- **Multi-runtime Edge Targets via Nitro v3 Presets:** Extending Slice `S6a` beyond `deno-server`
  and `node-server` to Nitro's Cloudflare Workers or edge presets without modifying app code (deploy
  adapters coordinated under `#892`).
- **GPUIX Native Desktop Convergence (`rfcs/0007`):** Reusing `@netscript/fresh-runtime`'s clean
  separation between handler `{ data }` results and `VNode` render components to drive native
  desktop renderers alongside SSR web output (`#830`).
