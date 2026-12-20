# S4c-2 observations and remaining boundaries

## Graph and lock behavior

- Deno 2.9.8. Regenerated root and private UI locks. The root and UI
  graphs each have a single Preact 11.2.0, preact-render-to-string 6.8.3
  with that peer and Vite 8.4.1. There is no Vite 7 or Preact 10 npm
  resolution in either. npm `fresh@2.0.0` is the HTTP freshness library.
  Fresh 2's JSR core and plugin edges are gone.
- A normal UI lock refresh initially retained two renderer specifiers with
  a dangling Preact 10 peer. The new graph assertion rejected them. Resolved
  both specifiers afresh in a scratch copy, preserving the rest of the graph,
  then reran `deno task --cwd packages/fresh-ui lock:update` and compared
  the bytes. The resulting UI member check stays frozen.
- Root `deno install --lockfile-only` pruned test-only resolutions. Restored
  the CLI entry-point dependency with Deno. The first root check then restored
  a renderer specifier for UI tests and a separate Preact 10 for a notification
  test. A frozen check against the pruned lock failed on
  `packages/fresh-ui/tests/data-grid.test.tsx` asking for
  `npm:preact-render-to-string@^6.7.0`. Resolved that exact entry against
  6.8.3 with Preact 11.2.0 and froze it. Running
  `plugins/notifications/tests/e2e_full_flow_test.ts` against that graph
  still required the Preact 10 graph. Migrated its direct test import and
  verified the real inbox, KV, local Web Push and FCM loopback test.
- Desktop-native and Expo streams own independent locks. Updated their
  generated workspace rows, the Expo catalog projection and the Fresh stream
  type fixture. The remaining producer fixture already covered its imports.
  The DB guard previously parsed only literal npm specifiers. It now expands
  declared catalog entries before checking both cold graphs and rejects a
  missing, renamed or non-npm dependency. Both identify
  `@tanstack/db@0.15.2_typescript@7.0.2`.
- Scoped catalog audit fails on any out-of-catalog declaration with a
  root entry. Fresh and UI have zero. The raw scan reports four Fresh
  declarations without catalog entries (TanStack AI, AI client, AI Preact,
  and Durable Streams AI transport) and UI's highlight.js. The runtime
  still has six temporary catalog-eligible declarations and separate rou3
  ownership for S4c-3. There is no blanket catalog clean claim.
- A forced re-resolution in scratch copies reported the same three AI peer
  warnings on both sides of the migration. AI Anthropic 0.18.3, OpenAI
  0.22.3 and AI Preact 0.14.4 request ^0.52.0 while the reported resolution
  is 0.68.0. The dedicated AI peer check passed with 0.68.0. No AI pins changed.
  The base scratch copy also proposed unrelated lock churn and was discarded
  as an update source.

## Production and consumer evidence

A cold generated app with ordinary package metadata used
`deno install --lockfile-only` followed by `deno ci` in an isolated
`DENO_DIR`. Both the local-source and public CLI cases used the actual
`init staged-closure --app-name dashboard --db none --no-aspire --editor none --ci --yes --no-git --force`
flow with an explicit temporary parent. The maintainer command requires
the project underneath the checkout. For the public scaffold the emitted
app and root package JSON were byte-compared before and after staging all
37 workspace packages through the copier. Its exact JSR specifiers resolve
to the matching workspace versions. No public release is assumed.

For each, checked `current.ts main.ts`, `vite.config.ts`, the Vite
re-export in isolation, and the combined executable probe with
`deno check --unstable-kv --frozen --cached-only`. All returned zero. The
probe compares the server definition factory and runtime Head identities,
checks `fresh` is callable and verifies all four resolved URLs. Closure
verification and the probe ran frozen and cached-only. A production build
with `CI=true` and `DENO_FROZEN=1` rendered `staged-closure — Overview`,
an island marker and boot chunk at `/`. `/design` returned 404. Both cold
graphs resolved one Preact 11.3.0 and renderer 6.8.4 under the allowed
ranges. Vite was exactly 8.4.1 for the app, Prefresh and Tailwind.

| Consumer lock | Identical SHA-256 before CI and after production build |
| --- | --- |
| Local | `6ede10999102db5380962525a6d888771e558690f35f928113021dcd6ff15d59` |
| Public scaffold, staged workspace | `d6bcd5e917a66a1597cadbc2fc75f7574db0f7e897fe19c96f23ff31431fa970` |

The negative command `deno run --frozen --cached-only -A npm:vite --version`
required a wildcard lock edge on both fresh consumers. The app alias
`vite` succeeded. The previous generated build added precisely that wildcard.
The new production cache regression rejects it and compares the actual
resolved version with the generated pin on both builds.

The recommended staging path above differs from two additional file-URL
projections. Both projections installed, type-checked the Vite config,
built, resolved the expected identities, verified closure and served SSR
with a boot entry. Source packages outside workspace membership produced
nine TS2875 diagnostics for JSX resolution. Direct file URLs to unpacked
JavaScript produced three TS2558 diagnostics on generic calls and showed
the shell title (`dashboard`) instead of `Overview`. Colocating those files
beneath the app workspace did not correct the discrepancy. Deno pack emits
the title via `_jsxTemplate` in the latter case. The preview of those files
does not establish behavior through an HTTP JSR resolver. Fresh's pack
reports 39 modules without declarations compared with 38 at the base.
The additional omitted declaration is internal `src/internal/fresh-compat.d.ts`.
Check packed metadata again in the S4d resolver test. No staging shortcut
is present in the runtime.

## Why other paths moved

Vite 8 probes `/proc/sys/fs/binfmt_misc/WSLInterop` at startup on this
Linux host. Deno denied it under the previous read, write, run, env, FFI
and sys grants. Only the provider-boundary task switched to `--allow-all`,
with `--frozen` explicit. Its six capability states and deliberately invalid
provider inclusion remain enforced.

Nitro emits a standalone configuration inside `.output`. A launch using
only the RFC flags ignored the parent workspace and failed to load
`@netscript/ai/agent` in a generated source module. Passing the app's
configuration restored resolution. The real generated AI route test
checks the missing-key response, local provider capture, forged requests
and streamed in-process response. Both generated launch probes use the
same configuration and loopback address as the app.

Removed the fixture-only Vite peer and catalog resolvers. App fixtures
now exercise the shipped build. The SSR environment resolves managed CJS
separately from client imports and shares one Preact instance across core,
hooks, compat and rendering. The existing server import checks remain.
Client startup participates in boot hashing. The manifest keeps project
paths out of public keys. In-place deploy checks compare boot, island and
lazy chunk URLs, immutable headers and user clicks with a real warm cache.

The old Query probe held the browser at 1775000000000 while SSR used the
host's current time. Raw HTML marked both modes as fetching. Hydration
retained the wrong stale attributes even with zero fresh requests. The
test now samples the host clock after startup, keeps the browser clock
fixed for both navigations, and also requires the raw server attributes.
It still requires one refetch at minus 60 seconds, zero at the fresh
timestamp, exact snapshot ages and interactive clicks.

The route transform test still requires runtime host reads. Vite 8 no
longer inlines the old literal Deno environment read. The transformed
negative control now verifies Vite's compile-time `import.meta.env.MODE`
inlining alongside the preserved literal and computed Deno reads. The
design probe accepted clean production, rejected a planted design route,
restored the file, and accepted the rebuild. On the dev host
`MODE=development` gave a 302 from `/design` to `/design/tokens` and 200
for both tokens and composition. `MODE=production` gave 404 on all three.
The production Nitro host also returned all three 404s, 200 for home and
sign-in, and byte-identical 3,471-byte notices. The generated lock stayed
unchanged and the process group closed its loopback listener.

## Remaining checks

- The public coordinator still wraps `history.pushState` and the legacy
  partial protocol. Native Navigation API interception does not call its
  wrapper. The final ordered A/B/A test fails on the missing
  `push:/a?phase=final`. It reaches that assertion after all other checks.
  One document, final A title and heading, preserved sentinel, two keyed
  remounts, eight HTTP 200 partials, both stale bodies drained once,
  zero cancellations and no page or console errors were observed. Retained
  the assertion and left coordinator integration to S4d.
- The first loaded run had extra navigation timeouts, a reload and a second
  defer request. The quiet rerun narrowed this to Query and the event.
  After aligning the Query clock, the direct rerun and both later gate
  receipts had only the public event failure. No retries are built into
  the tests.
- The UI gap-install fixture explicitly pins Preact 10 at line 43. A matched
  pair of scratch test copies used absolute paths for the test's imports
  and repository location. All generated application source remained relative.
  With 10.29.8 the Alert scope, root, body and title assertions failed. With
  only the Preact range changed to ^11.2.0 the entire test passed. The first
  scratch attempt accidentally rewrote generated consumer import paths and
  failed to find code-block.tsx. Discarded that setup and repeated both sides
  with only the test prologue relocated. The checked-in S4c-3 fixture is untouched.
- The docs carrier fails while type-checking the preview. Core follows
  Preact 11, while `tools/docs-site/fresh-ui/generate.ts` still gives
  hooks and JSX runtime Preact 10. Observed TS2345 on the collapsible toggle
  event's missing `source`. A scratch import map changing just those two
  subpaths to ^11.2.0 passed the same preview check. The generator is S4c-3.
- Fresh member `doc-lint` reports 50 diagnostics versus 46 at the base.
  The additions are cross-package private references from Middleware to
  HandlerContext, AppConfig.app to PageComponent, App.route to RouteModule,
  and App.get to RequestHandler. Checking all 17 Fresh and 11 runtime entry
  points together shows the same 45 diagnostics as the base, including
  source paths and multiplicities. Runtime's own doc lint passes. The
  member task and public budgets are unchanged.
