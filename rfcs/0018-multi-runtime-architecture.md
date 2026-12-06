---
rfc: 0018
title: Multi-Runtime Architecture (@netscript/runtime, Portability, Multi-Runtime CI & Docs Matrix)
status: Accepted
authors: ['NetScript Architecture Maintainers']
created: 2026-12-03
tracking-issue: https://github.com/rickylabs/netscript/issues/2816
target-milestone: Multi-Runtime Architecture (0.2.0)
---

# Multi-Runtime Architecture (`@netscript/runtime`, Portability & Multi-Runtime CI/Docs)

## Summary

NetScript currently couples **`201` non-CLI AST files** (`800` stripped TS-AST `Deno.*` code hits
across `32` workspace packages/plugins: `150` library/runtime files to migrate + `51` classified
authoring, benchmark, script, E2E, and example files) plus **`7` string-emitting
`plugins/*/src/adapter/resources/**` files** (`5` migrated in `S7a-4` + `2` classified KV starter
stubs under `LD-4` = **`208` total: `155` migrated + `53` classified**), **`191` non-erasable
TypeScript files** (`167` files / `284` `TS1294` diagnostics across `8` buckets in
`packages/`+`plugins/`

- `24` `TS1294` files across `tools/`/`docs/`/`.llm/`, with `0` `TS1484` violations), **`27` of
  `178` `.template` files** (`109` `Deno.*` hits, `25` `Deno.env`) plus **`16` active
  `Deno.*`-emitting `packages/cli/src/kernel/templates/**` TS files** (`2` deployed runtime string
  generators + `14` authoring/task/test TS files; `generate-register-{infrastructure,plugins}.ts`
  verified `0`-hit), and **`18` workspace members** exporting `Deno.*` references (`30`
  `deno doc --json` type-reference/type-query declarations across `16` members + `2` public
  default-argument expressions across `2` members) to Deno-exclusive globals and unstable APIs
  (`Deno.Kv`). With Deno's engineering team joining Cloudflare on `2026-10-09` and runtime
  maintenance winding down on roughly a one-year horizon
  ([`rfcs/0007-gpuix-native-desktop-renderer.md`](./0007-gpuix-native-desktop-renderer.md) lines
  40–48, `#2602`), leaving shipped services and packages bound solely to `Deno.*` creates
  existential platform risk.

This RFC establishes a two-phase transition grounded in **empirical `origin/main` (`65652e201`) AST
audits** and the four ratified **Locked Owner Decisions (`LD-1..LD-4`)**:

1. Introduces clean-room **Apache-2.0** **`@netscript/runtime`** (`packages/runtime`, **Archetype 2
   — Integration** primary structure under `src/adapters/{deno,node,bun}/` with **Archetype 3**
   lifecycle state, cleanup, cancellation, and diagnostics overlays).
2. Ships an AST-backed static boundary ratchet (`F-20`, sharded per-cluster allowlists, zero
   base-ref cap regressions), blocking multi-runtime CI (`Deno 2.9.8+`, `Node 24.20+ LTS`,
   `Bun 1.4+`) backed by repaired `deno pack` `.d.ts` output and a portable test runner
   (`executedTests > 0`), plus a generated compatibility matrix & offline Mermaid SVG docs pipeline
   wired directly into CI/Pages.
3. Eliminates all `191` `TS1294` files (`S3a`–`S3j`), adds backwards-compatible portable subpaths
   across `0.0.x` (`S4a`–`S4e`), migrates all `150` non-CLI AST + `5` plugin-resource stub files
   (`S5a-1`–`S6e`, `S7a-4`), migrates deployed scaffold templates/generators (`S7a-1`–`S7c`), and
   enforces fail-closed Tier-1 ALS checks and fail-closed Node/Bun KV/cron defaults (`LD-4`).
4. Implements **JSR + `@jsr/*` npm compatibility + `deno pack` tarball CI smoke (`LD-1`)**,
   **`srvx@^1.0.x` only on Node 24 (`LD-2`, zero `node-http-fast`)**, and **Ant as an experimental
   nightly non-required CI probe (`LD-3`, checksum-pinned GitHub release binary, auto-install
   disabled, zero `adapters/ant` or `--runtime ant-edge`)**.

---

## Motivation & Two-Phase Strategic Roadmap (`#2602`, `rfcs/0007`)

### 1. Deno EOL Horizon & Two-Phase Transition Strategy

As documented in
[`rfcs/0007-gpuix-native-desktop-renderer.md`](./0007-gpuix-native-desktop-renderer.md) (lines
40–48):

> Deno's team joined Cloudflare (`2026-10-09`) and runtime development ends about a year later.
> NetScript keeps Deno for now and prepares a gradual migration.

To resolve strategic uncertainty cleanly without disrupting active `0.0.x` delivery:

- **Phase 1 — Shipped Runtime & Library Portability (This RFC, `S1a`–`S8`):** Makes **100% of
  shipped framework libraries, services, background plugins, and generated applications** natively
  runnable on **Deno `2.9.8+`, Node `24.20+ LTS`, and Bun `1.4+`**, while eliminating non-erasable
  TypeScript syntax workspace-wide (`erasableSyntaxOnly: true` & `verbatimModuleSyntax: true`) and
  shipping `deno pack` npm-compatible tarballs verified by CI.
- **Phase 2 — Authoring CLI, E2E & Release-Plumbing Port (Follow-on RFC / Triggered Gate):**
  `packages/cli` host authoring commands (`netscript`, `netscript-dev`), `packages/cli/e2e` (`1,327`
  workspace `Deno.test` files / harness), `deno compile`, and `deno publish` remain Deno-hosted
  during Phase 1 because NetScript's authoring toolchain relies on Deno today. Phase 2 activates
  automatically via a dedicated tracking RFC when **any** trigger fires: (a) official Deno security
  maintenance announces an end date `< 6 months` away, (b) upstream Deno `2.x`/`3.x` drops or breaks
  `deno pack` / JSR / npm compatibility on Node 24/Bun 1.4, or (c) Q4 2027 milestone review —
  whichever comes first — migrating `packages/cli` (already cleanly stripped of `TS1294` in
  `S3e`–`S3j`!) and the test harness onto `@netscript/runtime` + a Node/Bun runner.

### 2. Coordination Boundaries with Sibling Initiatives & Fresh 3 Ownership Matrix

This RFC does **not** duplicate or collide with parallel work:

| Initiative / Artifact                                               | Owner                                                                                                       | Boundary & Landing Coordination (`65652e201`)                                                                                                                                                                                                                                                       |
| ------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **`@netscript/fresh-runtime`, Vite 8 + Nitro `.output/`**           | **Fresh 3 RFC** (`rfcs/0017-fresh3-unified-web-runtime.md` on branch `docs/rfc-fresh3-web-runtime`, `#823`) | Fresh 3 owns `@netscript/fresh-runtime`, Vite/Nitro `.output/`, `main.ts.template`, `health.ts.template` (`fresh:internal/runtime-manifest`), `compile-targets.ts`, `compile-bundler.ts`, `srvx@^1.0.8` pin.                                                                                        |
| **`@netscript/runtime`, `service-cors.ts` & Multi-Runtime Targets** | **Multi-Runtime RFC** (this document)                                                                       | Multi-Runtime owns `@netscript/runtime`, converges `@netscript/fresh-runtime` / `service-url.ts` / `service-cors.ts` env readers onto `@netscript/runtime/env` (`S5b`/`S7a-1`–`S7a-3` if not already converged), and layers `--runtime node-24 \| bun-1.4` targets onto Fresh 3 `.output/` (`S7c`). |
| **Cloud Deploy Adapters (`#892`)**                                  | `#892`                                                                                                      | Consumes portable services, Nitro `.output/`, and `@netscript/runtime`; retains provider deploy plugins.                                                                                                                                                                                            |
| **Native Desktop (`rfcs/0007`, `#2602`, `#830`)**                   | `#830` / `#2602`                                                                                            | Owns GPUIX native shell and desktop bundling.                                                                                                                                                                                                                                                       |
| **Service Isolation (`rfcs/0011`, `rfcs/0012`, `#2100`)**           | Existing runtime invariants                                                                                 | Supplies the `AsyncLocalStorage.snapshot()` & OTel trace invariants enforced by `assertTier1Capabilities()`.                                                                                                                                                                                        |

### 3. Verified Empirical Audit Baseline (`origin/main` @ `65652e201`)

All counts below were measured directly on `origin/main` = `65652e201` via a TypeScript compiler AST
walker and `deno doc --json` (covering **`39` workspace members** [`32` `packages/*`, `6`
`plugins/*`, `1` `packages/cli/e2e`; **`37` publishable**], **`4,614` total `.ts`/`.tsx` files**,
and **`1,327` `Deno.test` files**):

| Metric (`origin/main` @ `65652e201`)                           | Verified Exact Measurement                                                                                                                                                                                                                                                 | Notes & Nuances                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| -------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Non-CLI `Deno.*` TS-AST + plugin resource stubs**            | **`800` AST hits across `201` files + `7` string-emitting `plugins/*/src/adapter/resources/**` files (`208` total)**                                                                                                                                                       | AST audit covers `32` packages/plugins (including executable template interpolations `${Deno.cwd()}`, excluding `.Deno` properties; **`0` `Deno.dlopen` calls**); plus `7` string-emitting plugin adapter resource files reconciled under `R7-B5`.                                                                                                                                                                                                                  |
| — Deployed runtime / core library + plugin stub subset         | **`155` files** (`150` non-CLI AST [`149` + `project-files.ts`] + `5` plugin adapter resource files in `S7a-4`)                                                                                                                                                            | Migrated to `0` unexempt hits across `S5a-1`–`S6e` and `S7a-4` (preserving explicit driver exemptions `kv/deno`, `kv/kvdex`, `cron/adapters/deno.adapter.ts`).                                                                                                                                                                                                                                                                                                      |
| — Classified non-migrated / single-host Deno-KV starter subset | **`53` files** (`51` authoring/bench/scripts/e2e + `2` `LD-4` single-host KV stubs: `webhook-delivery.stub.ts:200,213,218`, `thread-store.stub.ts:27-28`)                                                                                                                  | Explicit classification in `S6e`/`research.md` (`155 + 53 = 208`, zero orphaned files).                                                                                                                                                                                                                                                                                                                                                                             |
| **TS `TS1294` non-erasable syntax (`deno.json` check scope)**  | **`191` files across workspace** (`167` files / `284` diags in `packages/`+`plugins/` across `8` buckets + `24` files in `tools/`/`docs/`/`.llm/`; `0` `TS1484`)                                                                                                           | Root `deno.json` sets `isolatedDeclarations: true` without `erasableSyntaxOnly` or `verbatimModuleSyntax` today; `0` runtime `namespace` decls. `deno task check` / `gates:test` / CI shards pull in those `24` non-package/plugin files too.                                                                                                                                                                                                                       |
| — `TS1294` per-bucket breakdown                                | `packages/`+`plugins/` (`167`): `non_cli_src`: `46`, `non_cli_test`: `17`, `cli_kernel`: `24`, `cli_public`: `39`, `cli_maint`: `1`, `cli_local`: `1`, `cli_tests`: `23`, `cli_e2e`: `16`; **non-`packages`/`plugins` (`24`)**: `tools/`: `3`, `docs/`: `1`, `.llm/`: `20` | `non_cli_src` covers `52` constructors across `43` files + `3` enums; CLI covers `65` `src/` + `23` `tests/` + `16` `e2e/`; non-pkg/plugin `24` includes `21` files in CI shard / `tools/design-sync/` import closures (`33` diags).                                                                                                                                                                                                                                |
| **Node `24.20.0` TS stripping verification**                   | Fails by default on `enum` / param properties; executes `enum` only under `--experimental-transform-types`                                                                                                                                                                 | NetScript targets **zero-flag** native Node 24 strip-only compatibility (`erasableSyntaxOnly: true` + `verbatimModuleSyntax: true`).                                                                                                                                                                                                                                                                                                                                |
| **Public `deno doc --json` `Deno.*` leaks**                    | **`30` type-ref/type-query decls (`16` members) + `2` default-arg leaks (`2` members) = `18` members**                                                                                                                                                                     | Includes `@netscript/mcp` `./cli` `resolveDocsRoot(default=[Deno.args])` & `@netscript/plugin` `./adapter` `runPluginScaffoldCli`; separates JSDoc prose (`RunPrismaWithRetryOptions`) & private fields (`NativeStrategy.mapEvents`).                                                                                                                                                                                                                               |
| **Scaffold `.template` & string generators**                   | **`27` of `178` `.template` files** (`109` hits, `25` `Deno.env`) + **`16` active `Deno.*`-emitting `kernel/templates/**` TS files**                                                                                                                                       | Separated into `auth/bff.ts.template` (`S7a-1`), `6` `app/*` (`S7a-2`), `9` `generated`/`service`/`showcase` (`S7a-3`), `4` `showcase/ai` migrated (`S7b`) + `1` `thread-store.ts.template` (`LD-4` Deno-KV starter) + `6` authoring/test/setup `.template` files; + `2` deployed TS generators (`generate-database-seed.ts`, `generate-engine-mod.ts` in `S7b`) & `14` authoring/test TS files (`generate-register-{infrastructure,plugins}.ts` verified `0`-hit). |
| **Workspace test surface**                                     | **`1,327` `Deno.test` files** (including `3` helpers inside published `./testing` entrypoints)                                                                                                                                                                             | Requires portable test runner (`S2a`) + `PortableTestRegistrar` (`S1b`) before claiming Node/Bun unit CI coverage.                                                                                                                                                                                                                                                                                                                                                  |

**Unmapped `Deno.*` Capabilities Identified & Closed by Design:** Beyond basic
env/async-fs/spawn/http, the AST audit surfaced **synchronous FS calls** (~26 across 9 production
files), **bounded/seekable file handles** (`Deno.open` / `FsFile` / `SeekMode` — security-critical
bounded secret read in
[`packages/service/src/auth/internal-credential/installation-secret.ts:112`](../packages/service/src/auth/internal-credential/installation-secret.ts#L112)
and `plugins/streams/services/src/bounded-file-store.ts`), **process exit & stdio** (`18` hits +
streams), **TLS/mTLS `Deno.createHttpClient` / `HttpClient`**
(`packages/mcp/src/infrastructure/telemetry/telemetry-query-adapter.ts:73`), **deployed DB lookups**
(`packages/database/adapters/{mssql,mysql}.adapter.ts`, `mod.ts`, `prisma-tracing.ts`), and
**`Deno.test` inside published `./testing` helpers**
(`packages/plugin/src/adapter/test_fixtures.ts`,
`packages/plugin-directory-core/src/testing/conformance.ts`,
`packages/database/testing/mock-database.ts`). Section §2.2 assigns a concrete contract to every one
of them.

---

## Guide-level explanation

Once `@netscript/runtime` ships and workspace slices complete, framework code and generated
applications import explicit runtime ports from focused subpaths—never mutating `globalThis.Deno` or
loading runtime monkey-patches—and boot **fail closed**:

```ts
import { getEnv } from '@netscript/runtime/env';
import { isNotFoundError, readTextFile } from '@netscript/runtime/fs';
import { createSignalCoordinator } from '@netscript/runtime/process';
import { assertTier1Capabilities } from '@netscript/runtime/capabilities';
import { serveHttp } from '@netscript/runtime/http';

// Fail closed before binding any socket or starting stateful children
await assertTier1Capabilities({ requireAsyncLocalStorage: true });

const port = Number.parseInt(getEnv('PORT') ?? '3000', 10);
const server = await serveHttp(
  { port, hostname: '127.0.0.1' },
  (request) => new Response(`acme service ok: ${new URL(request.url).pathname}`),
);

const signals = createSignalCoordinator();
signals.onShutdown(async () => {
  await server.stop();
});

try {
  await readTextFile('./config/acme.json');
} catch (error) {
  if (!isNotFoundError(error)) throw error;
}
```

Operators run identical built/packed code natively across all three **Tier-1 runtimes**:

- **Deno `2.9.8+` (Tier-1 + authoring CLI):** `deno task dev` / `deno test --allow-all`
- **Node `24.20+ LTS` (Tier-1):** `deno pack` `.tgz` tarball installed via `@jsr` npm compat,
  `.output/server/index.mjs`, or portable test runner (zero `--experimental-transform-types`)
- **Bun `1.4+` (Tier-1):** `bun run .output/server/index.mjs` or `bun test` / `deno pack` consumer
- **Ant `v17+` (Experimental nightly probe only, `LD-3`):** Executed nightly with auto-install
  disabled as `ant ./probe.ts` (`ant run` selects `package.json` scripts and is NOT used); excluded
  from shipped `@netscript/runtime` adapters and CLI `--runtime` targets until all 4 Promotion Gate
  suites pass.

---

## Reference-level explanation

### §1. Clean-Room Engineering, Doctrine Fit & Fresh 3 Bar

#### §1.1 Zero `@ltgc/fly-leaf` Dependency & Provenance Gate

Spike Lane 7 evaluated `jsr:@ltgc/fly-leaf@0.0.5` (`@ltgc/rochelle@0.3.5`,
`@ltgc/seamstress@0.1.2`). NetScript selects an independently implemented **Apache-2.0** package to
avoid **LGPLv3 relinking and combined-work redistribution obligations** (`fly-leaf-src/LICENSE:41`),
reject global `globalThis` / `Function` / `eval` / `setTimeout` monkey-patching (`loader.mjs`
crashes on Node/Bun/Ant and degrades Deno `-17%` to `-44%`), and supply missing primitives
(`RuntimeFsError`, `watchPath`, `serveHttp`, signals, `openFile`, TLS `fetch`). Architecture follows
NetScript's own Doctrine ports-and-adapters pattern:

- Implementer briefs for `@netscript/runtime` **explicitly exclude `fly-leaf-src/`** from readable
  references (citing only problem/benchmark requirements).
- Clean-room fitness gate runs `deno why` / lockfile inspection asserting **zero `@ltgc/*` direct or
  transitive dependency**.

#### §1.2 Doctrine Classification: Primary **Archetype 2 — Integration** + **Archetype 3 Lifecycle Overlay**

Following [`06-archetypes.md:41-77`](../docs/architecture/doctrine/06-archetypes.md#L41-L77)
decision order and
[`09-anti-patterns-and-fitness-functions.md:281-285`](../docs/architecture/doctrine/09-anti-patterns-and-fitness-functions.md#L281-L285)
(`F-11`), `@netscript/runtime` is structured primarily as **Archetype 2 — Integration** (`ports/` +
one adapter folder per runtime under **`src/adapters/{deno,node,bun}/`** — **zero `drivers/`
folder**, which violates `F-11`, and **zero `adapters/ant/`** per `LD-3`), composed via
`createRuntime()` and `./testing`, **overlaid with Archetype 3 lifecycle discipline** (`src/state/`,
`src/diagnostics/`, `stop()`, `AbortSignal`) on active resources (`RunningRuntimeServer`,
`RuntimeFsWatcher`, `SignalCoordinator`).

---

### §2. `@netscript/runtime` Contract, Lifecycle State Machine & Defaults Ledger

#### §2.1 Package Layout & Hard Doctrine Gates (`F-1`, `F-5`, `F-6`, `F-7`, `F-16`, `F-18`)

```text
packages/runtime/
  deno.json                      # "license": "Apache-2.0"; exports: ., ./detect, ./env, ./fs, ./fs-sync, ./process, ./http, ./net, ./watch, ./capabilities, ./testing -> ./src/entrypoints/<subpath>.ts
  README.md                      # Required permissions + Tier-1 support matrix + quickstart (root repo Apache-2.0 LICENSE covers workspace packages; omit duplicate per-pkg LICENSE)
  mod.ts                         # <= 12 symbols: detectRuntime, runtimeInfo, createRuntime, types (strictly <= 20 F-5 cap); root children = 4 <= 12 (F-16)
  src/
    entrypoints/                 # Non-root subpaths (10 <= 12 children, depth <= 4 F-16): pointed to by deno.json exports
      detect.ts                  # ./detect — 100% browser-safe zero-node:* detection (<= 15 symbols)
      env.ts                     # ./env — <= 15 symbols
      fs.ts                      # ./fs — async FS + bounded RuntimeFileHandle + RuntimeFileInfo + link + RuntimeFsError (<= 20 Doctrine F-5 cap)
      fs-sync.ts                 # ./fs-sync — sync FS primitives for sync startup/config paths (<= 15 symbols)
      process.ts                 # ./process — spawn, args, cwd, os, exit, stdio, signals, type-guarded unrefTimer (<= 15 symbols)
      http.ts                    # ./http — serveHttp (Deno/Bun native, Node srvx@^1.0.x only per LD-2), HTTP/2 ALPN TLS (<= 15 symbols)
      net.ts                     # ./net — TCP + Unix socket addresses, createPortableFetch (TLS/mTLS client) (<= 15 symbols)
      watch.ts                   # ./watch — recursive watchPath + AbortSignal/stop() (<= 15 symbols)
      capabilities.ts            # ./capabilities — async probeCapabilities() + await assertTier1Capabilities() (<= 15 symbols)
      testing.ts                 # ./testing — createMemoryRuntime(), fakes, PortableTestRegistrar (<= 15 symbols)
    domain/                      # runtime-types.ts, io-types.ts (pure types/errors, <= 300 LOC each)
    ports/                       # core-ports.ts, io-ports.ts (single-concern ports; reuses/aligns EnvironmentReader & FileSystemPort/ProcessPort)
    state/                       # signal-coordinator.ts, server-lifecycle.ts (idle->starting->running->draining->stopped|failed)
    application/                 # create-runtime.ts (lazy dynamic import('node:...') inside server init; zero module-eval node:* imports)
    diagnostics/                 # io-diagnostics.ts
    adapters/
      deno/                      # core.ts, io.ts — ONLY Deno.* site in @netscript/runtime
      node/                      # core.ts, io.ts — explicit node:process/buffer/fs/http/http2/net/undici/srvx (no globals!)
      bun/                       # core.ts, io.ts — Reflect.get(globalThis,'Bun') with strict type guards (zero `as` casts)
    testing/                     # memory-runtime.ts, portable-test-registrar.ts
  tests/
```

**Enforced Doctrine & Clean-Room Gates (`S1a-1`/`S1b`):**

- `F-1` (`<= 500` LOC / file) & `F-16` (`<= 12` children/dir, depth `<= 4`) enforced as **hard
  failing test assertions** (because `check-doctrine.ts` reports them as warnings today). Placing
  all `10` non-root subpath entrypoints under `src/entrypoints/` keeps `packages/runtime/` root at
  `4` non-test children (`deno.json`, `README.md`, `mod.ts`, `src/`), `src/` at `8` children, and
  `src/entrypoints/` at `10` children (all `<= 12`, max depth `4`).
- `F-5`: Root `mod.ts <= 12` symbols (within `<= 20` F-5 bar); `./fs <= 20` symbols (matching
  Doctrine `F-5` `<= 20` cap for the complete async FS + file-handle surface); every other subpath
  `<= 15` symbols; full JSDoc + `@param`/`@returns`/`@example`.
- `F-6`: **`deno publish --dry-run`** MUST succeed with `isolatedDeclarations: true`, zero slow
  types, and **NOT** in `ORPC_SLOW_TYPES_ALLOWLIST` (**never** use
  `audit-jsr-package.ts --no-dry-run`, which skips the slow-type check at
  `audit-jsr-package.ts:325`).
- `F-7`: Run `deno task doc:lint --root packages/runtime` (`0` diagnostics pre-merge — **no** `--`
  flag); distinguish JSR's post-canary `>= 95` / `100` external doc-score tracked in release smoke.
- **Zero `as` casts** (`unrefTimer` uses an `'unref' in timer && typeof timer.unref === 'function'`
  type guard), zero ambient `process`/`Buffer` globals (`no-process-global`, `no-node-globals`), and
  zero `@ltgc/*` dependency (`deno why`).

#### §2.2 Full Capability Coverage, Existing Seam Convergence & Active Resource Lifecycles

1. **Inventory of Existing Seams:** `@netscript/runtime` wraps and stays structurally compatible
   with `EnvironmentReader`
   (`packages/plugin-workers-core/src/executor/adapters/command-spec.ts:16`),
   `ServiceUrlEnvironmentSources` (`packages/sdk/src/discovery/service-url.ts:45`), CLI
   `FileSystemPort` / `ProcessPort` (`packages/cli/src/kernel/ports/{file-system,process}-port.ts`),
   and `ServiceEnvironment` (`packages/service/src/types.ts:14`) rather than inventing parallel
   incompatible interfaces. `./detect` stays completely separate from `./env`, `./fs`, and
   `./fs-sync` so Vite 8 client builds import detection safely without Node polyfills.
2. **Active Lifecycle State Machine (`RunningRuntimeServer`, `RuntimeFsWatcher`,
   `SignalCoordinator`):**
   - Named states: **`idle -> starting -> running -> draining -> stopped | failed`**.
   - **Partial-start cleanup:** If binding listener sockets succeeds before signal/watcher hook
     registration throws, startup catches and closes the listener immediately, transitioning to
     `failed` with zero leaked FDs.
   - **Concurrent / repeated `stop()`:** First `stop()` enters `draining`, awaits active
     request/stream drain up to `drainTimeoutMs`, closes handles, and transitions to `stopped`;
     concurrent or subsequent `stop()` calls await the **same single-flight drain promise**
     idempotently.
   - **Cancellation & Diagnostics:** Async operations honor `AbortSignal` (`F-13`), emitting
     structured `state` transitions and unsupported-signal diagnostics rather than throwing
     silently.
3. **Every Unmapped `Deno.*` Capability Covered:**
   - **Async FS (`@netscript/runtime/fs`, `<= 20` F-5 symbols):** `readFile`, `writeFile`,
     `readTextFile`, `writeTextFile` (with `{ createNew?: boolean; mode?: number }`), `stat`,
     `lstat` returning `RuntimeFileInfo` (`isFile`, `isDirectory`, `isSymlink`, `size`, `mode`,
     `uid`, `nlink`), `mkdir` (with `{ recursive?: boolean; mode?: number }`), `chmod`, `realPath`,
     `readDir`, `remove`, `rename`, **`link(oldPath, newPath)`** (`Deno.link` / `node:fs/promises`
     `link` for `generate-database-seed.ts:45` atomic no-clobber handoff), **`openFile` ->
     `RuntimeFileHandle`** (`read(buf)`, `seek(offset, whence)`, `stat()`, `close()`,
     `[Symbol.asyncDispose]()` backed by `Deno.open` on Deno and `node:fs/promises` `FileHandle` on
     Node/Bun, preserving `using file = await openFile(...)` semantics for bounded secret reads in
     `packages/service/src/auth/internal-credential/installation-secret.ts:112` and
     `plugins/streams/services/src/bounded-file-store.ts`), `isNotFoundError`,
     `isAlreadyExistsError`, and `RuntimeFsError`.
   - **Sync FS (`@netscript/runtime/fs-sync`):** `readTextFileSync`, `writeTextFileSync`,
     `openSync`, `statSync`, `mkdirSync`, `readDirSync`, `realPathSync`, `chmodSync`, `renameSync`
     backing synchronous config/startup paths (`runtime-config`, `mcp`, `watchers`, `plugin`).
   - **Process Exit & Stdio (`@netscript/runtime/process`):** `setExitCode`, `exitProcess`,
     `getStdin`/`writeStdout`/`writeStderr` streams, plus type-guarded `unrefTimer`.
   - **TLS / mTLS Fetch Client (`@netscript/runtime/net` `createPortableFetch`):** Wraps
     `Deno.createHttpClient` on Deno and `undici` `Agent` / Bun `tls` options on Node/Bun for
     `telemetry-query-adapter.ts:73`, supporting `[Symbol.dispose]` cleanup.
   - **Published `./testing` Helpers (`@netscript/runtime/testing` `PortableTestRegistrar`):**
     Registers tests across `Deno.test`, `node:test`, and `bun:test` for
     `packages/plugin/src/adapter/test_fixtures.ts`,
     `packages/plugin-directory-core/src/testing/conformance.ts`, and
     `packages/database/testing/mock-database.ts`.

#### §2.3 Fail-Closed Tier-1 ALS Probe (`assertTier1Capabilities`)

- `await assertTier1Capabilities({ requireAsyncLocalStorage: true })` runs **before binding sockets
  or starting stateful children**, verifying **6 real async propagation invariants** on every Tier-1
  runtime (`Deno 2.9.8`, `Node 24.20.0`, `Bun 1.4.5`):
  1. Retention across `await Promise.resolve()`
  2. Retention across `await setTimeout` timer boundaries
  3. Concurrent overlapping principals (`>= 32` interleaved async fibers with zero tenant bleed)
  4. Clean-root snapshot detachment (`AsyncLocalStorage.snapshot()`, matching
     `packages/service/src/runtime/async-context-isolation.ts:77`)
  5. Web `ReadableStream` chunk continuations (for SSE/Streams)
  6. `@opentelemetry/context-async-hooks` parent trace ID propagation.

#### §2.4 Defaults & Trade-Offs Ledger (DX & Security First Policy + `LD-4`)

| Behavior                                                                     | Deno `2.9.8+` Default                                      | Node `24.20+ LTS` & Bun `1.4+` Default (`LD-4` / Policy)                                                                                                    | Required Verification / Invariant                                                                                         |
| ---------------------------------------------------------------------------- | ---------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| **`getKv()`, `createQueue()`, `createCron()`, `healthChecks.kv()` (`LD-4`)** | Preserves local Deno KV (`auto-detect.ts:166`) & Deno Cron | **Fail closed** with explicit `ConfigurationError` unless durable backend (`REDIS_URL` / Postgres / AMQP) OR dev/test `{ allowInMemory: true }` is supplied | Assert unavailable-backend throws on startup, `healthChecks.kv()` returns `unhealthy`, restart persists on Redis/Postgres |
| **HTTP Server Adapter (`LD-2`)**                                             | Native `Deno.serve`                                        | `srvx@^1.0.x` (HTTP) + `node:http2` `createSecureServer({ allowHTTP1: true })` / Bun TLS ALPN when TLS `cert`/`key` given (`service-listener.ts:116`)       | Assert HTTP/1.1 + HTTP/2 ALPN negotiation parity, streaming backpressure, cancel abort, graceful drain                    |
| **Boot Capability Check**                                                    | Passes silently (cached verified report after 1 probe)     | Must `await assertTier1Capabilities({ requireAsyncLocalStorage: true })` before socket listen or stateful plugins                                           | Assert synthetic ALS-broken mock fails closed before listen                                                               |
| **CORS Origin Validation**                                                   | `service-cors.ts` (`@netscript/runtime/env`)               | Identical strict origin/wildcard rules via `@netscript/runtime/env`; never loosens defaults                                                                 | Cross-runtime CORS preflight + credentialed request parity test                                                           |
| **OS Signal Registration**                                                   | Native `Deno.addSignalListener`                            | Node/Bun `node:process.on`; unsupported OS signals (e.g. `SIGBREAK` on POSIX) emit structured warning diagnostic rather than silent failure                 | Assert `SIGINT`/`SIGTERM` drain active HTTP requests to 0 across all 3 Tier-1 runtimes                                    |
| **Permission Sandbox (`F-9`)**                                               | Enforced by Deno flags + `F-9` README audit                | Node/Bun lack Deno-style fine-grained CLI capability flags (`--allow-net`, `--allow-read`); `F-9` documents runtime sandbox parity difference transparently | Keep `F-9` README permissions synced from `./env`/`./fs`/`./net` port usage + document Node `--permission` opt-in         |
| **Ant Runtime Auto-Install (`LD-3`)**                                        | Disabled in experimental probe                             | **Disabled** (`--no-install` / cached checksum-pinned binary only); zero runtime fetch of `npm:`/`jsr:`                                                     | Enforced by experimental nightly workflow step                                                                            |

---

### §3. Backwards Compatibility, Node/Bun Execution Model, Erasable TS & CLI Boundary

#### §3.1 Preserving `0.0.x` Root Compatibility via Additive Portable Entrypoints (`S4a`–`S4e`)

To ensure **zero breakage** for existing Deno callers while eliminating public `Deno.*` leaks:

1. **Preserve legacy root exports untouched through `0.0.x` (removal deferred via
   `@deprecated{removal: 0.2}` to `0.2.0`):**
   - `@netscript/kv` root keeps `DenoKvAdapter`, `getRawKv`, and `KvKey` (`Deno.KvKeyPart`, which in
     Deno 2.9.8 includes `symbol`!); existing `Deno.KvKey` assignments compile with zero `TS2322`
     errors.
   - `@netscript/queue` preserves **both** value (`QueueProvider.Redis`) **and type-position**
     (`type P = QueueProvider.Redis`) spellings via erasable const + companion type-only namespace:
     ```ts
     export const QueueProvider = {
       DenoKv: 'deno-kv',
       Redis: 'redis',
       RabbitMQ: 'rabbitmq',
       Postgres: 'postgres',
     } as const;
     export type QueueProvider = (typeof QueueProvider)[keyof typeof QueueProvider];
     export namespace QueueProvider {
       export type DenoKv = 'deno-kv';
       export type Redis = 'redis';
       export type RabbitMQ = 'rabbitmq';
       export type Postgres = 'postgres';
     }
     ```
     (Verified 100% erasable under `"erasableSyntaxOnly": true` because the namespace contains ONLY
     `type` aliases and zero runtime code!).
   - `@netscript/service` preserves root `ServiceEnvironment` (`Deno.Addr`) and `ShutdownContext`
     (`Deno.Signal`), while new `PortableAddr` supports TCP, UDP, **and Unix socket
     `{ transport: 'unix'; path: string }`**, and `RuntimeSignal` covers portable shutdown signals.
2. **Introduce Additive Portable Entrypoints (`@netscript/kv/portable`, `@netscript/queue/portable`,
   `@netscript/sdk/portable`, `@netscript/service/portable`, etc.):**
   - Portable entrypoints export `PortableKvKey`, `KvStore`, `PortableAddr`, `RuntimeSignal`,
     `RuntimeCommandBuildContext`, etc. with **zero** `Deno.*` AST references (`deno doc --json` =
     `0` leaks), zero `"deno.unstable"` in member `lib`.
   - `S4a`–`S4d` compile **two explicit fixture suites** per migrated package: (a) **legacy Deno
     caller fixture** (`Deno.KvKey`, `Deno.Addr`, `getRawKv()`, `type P = QueueProvider.Redis`) and
     (b) **zero-Deno-ambient portable fixture** (`--no-default-lib` / Node `tsc --strict` with zero
     `@types/deno` globals). `F-20`'s zero-doc-leak gate applies strictly to all portable
     entrypoints now and freezes legacy root leaks behind an immutable allowlist until `0.2.0`
     removal.
   - Public default-argument expressions (`= Deno.args` in `@netscript/mcp/cli` `resolveDocsRoot`
     and `@netscript/plugin/adapter` `runPluginScaffoldCli`) move lazily inside the function body
     via `@netscript/runtime`.

#### §3.2 Proved Node 24 / Bun 1.4 Execution, Resolution, `deno pack` & Portable Test Runner Model

Blocking Node 24 / Bun 1.4 CI CANNOT run bare `node ./apps/acme/main.ts` or `node --test` against
`Deno.test` files because Node/Bun do not resolve `deno.json` import maps, workspace `@netscript/*`
names, or `Deno.test`:

1. **`deno pack` Declaration Emission Repair (Mandatory in `S1b`):** During R1 review, `deno pack`
   on `@netscript/service` exited `0` yet emitted omitted declarations for `36` modules, breaking
   clean-dir Node `ERR_MODULE_NOT_FOUND` on `@netscript/logger` and failing `tsc --strict` on
   `@netscript/contracts/streams` & `@netscript/logger/middleware`. Therefore, starting in
   **`S1b`**, every package flipping to `status: "supported"` MUST pass an out-of-tree
   clean-temp-dir **`deno pack` Consumer Gate**:
   - Run `deno pack --output <tmpdir>/pkg.tgz` (failing if any shipped module reports omitted
     `.d.ts` outside documented exemptions).
   - Run clean-dir `npm install` (via `@jsr` `.npmrc` mapping) and `bun install`.
   - Execute real Node 24 ESM import smoke (`ERR_MODULE_NOT_FOUND` = fail) AND
     `tsc --noEmit --strict` against every declared exported subpath.
2. **In-Repo Node 24 / Bun 1.4 Portable Test Execution (`S2a`):**
   `.llm/tools/runtime/run-portable-tests.ts` discovers packages marked `status: "supported"` in
   `docs/architecture/runtime-compatibility.json`, generates/resolves `.tgz` / Node-Bun test harness
   shims (`PortableTestRegistrar` from `@netscript/runtime/testing` mapping tests cleanly to
   `node:test` and `bun:test`), and fails unless **`executedTests > 0`** on every blocking lane
   (`deno-2.9`, `node-24`, `bun-1.4`).
3. **Production App Execution:** Built apps execute Fresh 3 Nitro `.output/server/index.mjs`
   directly under `deno`, `node`, or `bun` with zero runtime `node_modules/` / `deno.json`
   dependency.

#### §3.3 Eliminating All `191` `TS1294` Files & Flipping Root `erasableSyntaxOnly` + `verbatimModuleSyntax` (`S3a`–`S3j`)

Root `deno task check` includes `packages/`, `plugins/`, AND `packages/cli/e2e` (`167` files / `284`
TS1294 diagnostics; `0` TS1484), AND its import graph plus `deno task gates:test`, `close-gate`, and
CI `check-test-shard` also pull in **`24` non-`packages`/`plugins` `TS1294` files** (`tools/` `3`,
`docs/` `1`, `.llm/` `20`). Notably, `packages/fresh-ui/tests/registry-design-sync.test.ts:5`
imports `tools/design-sync/src/registry-source.ts:58` inside `deno task check`, while
`.llm/tools/gates/` & `.llm/tools/validation/` break `gates:test` / `close-gate` and
`docs/site/reference/contracts/examples_test.ts:33` breaks CI Shard 5. To keep every single PR
strictly `< 30` files AND guarantee flipping `"erasableSyntaxOnly": true` +
`"verbatimModuleSyntax": true` turns root `deno task check`, `deno task gates:test`, and CI shards
green immediately:

- **`S3a` (`<= 10`):** Eliminate all `3` TS enums (`mysql-adapter`, `queue` `QueueProvider` &
  `QueueErrorCode`) + `type P = QueueProvider.Redis` & value fixtures + zero-flag `node` strip-only
  import smoke.
- **`S3b` (`22` files)** & **`S3c` (`21` files):** All `43` non-CLI `src/` parameter-property files.
- **`S3d` (`<= 20`):** All **`17` `non_cli_test`** parameter-property files.
- **`S3e` (`<= 26`):** `packages/cli/src/kernel/` (`24` files).
- **`S3f` (`<= 24`):** `packages/cli/src/public/` Part 1 (`21` files:
  `features/{db,deploy,plugins,agent}`).
- **`S3g` (`<= 24`):** `packages/cli/src/public/` Part 2 + `local/` + `maintainer/` (`20` files:
  `features/{generate,ui}`, `infra/jsr`, `adapters/*`, `composition`,
  `create-local-contributor-cli.ts`, `create-maintainer-cli.ts`).
- **`S3h` (`<= 25`):** `packages/cli` unit tests (`23` `cli_tests` files).
- **`S3i` (`<= 18`):** `packages/cli/e2e` (`16` `cli_e2e` files ONLY; no root `deno.json` flip yet).
- **`S3j` (`25` exact files):** Eliminate all `24` verified non-`packages`/`plugins` `TS1294` files
  (`tools/` `3`, `docs/` `1`, `.llm/` `20`) + flip root `deno.json:214-224`
  `"erasableSyntaxOnly": true` & `"verbatimModuleSyntax": true` -> prove full `deno task check`,
  `deno task gates:test`, `close-gate`/`acceptance-evidence` tests,
  `packages/fresh-ui/tests/registry-design-sync.test.ts`, and
  `docs/site/reference/contracts/examples_test.ts` pass cleanly (`0` `TS1294`, `0` `TS1484`).

---

### §4. Ant Runtime (`themackabu/ant v17+`) — Experimental Nightly Probe Only (`LD-3`)

Live verification on Ant `v17.0.2f2c03cb.0` (`14.81 MB` image, `141.6 ms` cold start, `24.61 MiB`
peak RSS) proved `AsyncLocalStorage` drops its store across **both** `await Promise.resolve()` and
`setTimeout`, disqualifying Ant from Tier-1 NetScript apps (`async-context-isolation.ts:77`,
`root-snapshot.ts:10`, `plugins/auth`, `plugins/streams`, OTel). Note also Docker Hub hosts
`17.0.556ee66a.0` while the tested `2f2c03cb` binary came from GitHub Releases, and Ant executes
modules as **`ant ./file.ts`** (`ant run` selects a `package.json` script).

Per Ratified Owner Decision **`LD-3`**:

- **Experimental Classification Only:** Do **NOT** ship `packages/runtime/src/adapters/ant/` in
  `S1`, do **NOT** add `--runtime ant-edge` to `packages/cli` (`S7c`), and do **NOT** make
  `ant-edge` a required PR check.
- **Nightly Checksum-Pinned Non-Required CI Probe (`S2a`):** Downloads a SHA-256 checksum-pinned
  GitHub release binary (`v17+`), explicitly disables runtime auto-install of `npm:`/`jsr:`
  packages, invokes `ant ./probe.ts` to run the 4-part **Ant Promotion Gate** (concurrency ALS
  across await/timer/snapshot/stream/OTel, subprocess bytes + signals, FS watch + TLS HTTP, core
  package subset), and emits telemetry JSON without failing CI when
  `asyncLocalStorageAcrossAwait === false`.
- **Promotion Rule:** Ant advances to Tier-1 or supported Tier-2 adapter ONLY after passing all 4
  Promotion Gate suites cleanly AND a separate owner decision ratifies the tier change.

#### §4.1 Empirical Spike Lane 7 Benchmark Reference (`1 vCPU`, `4 GiB` DinD, `0` Errors)

| Runtime / Driver                     | Image MB | Cold Start p50 | Idle / Peak RSS    | Ping RPS | Auth RBAC RPS (`%`) | HMAC RPS | SSE ev/s (`MiB/1k`) |
| ------------------------------------ | -------- | -------------- | ------------------ | -------- | ------------------- | -------- | ------------------- |
| `deno-native` (`2.9.8`)              | `182.5`  | `320.3 ms`     | `23.5 / 50.6 MiB`  | `25,313` | `15,093` (`59.6%`)  | `9,085`  | `10,991` (`41.1`)   |
| `deno-flyleaf` _(rejected)_          | `182.3`  | `344.8 ms`     | `24.1 / 51.1 MiB`  | `20,929` | `18,628` (`89.0%`)  | `5,065`  | `7,622` (`41.1`)    |
| `node24-srvx` (`24.20.0`, `LD-2`)    | `239.0`  | `413.2 ms`     | `27.8 / 239.2 MiB` | `6,818`  | `4,556` (`66.8%`)   | `5,497`  | `10,317` (`4.0`)    |
| `node24-raw-http` _(dropped `LD-2`)_ | `239.0`  | `307.1 ms`     | `28.5 / 100.3 MiB` | `9,895`  | `9,955` (`100.6%`)  | `6,962`  | `12,024` (`3.4`)    |
| `bun-flyleaf` (`1.4.5`)              | `240.7`  | `211.9 ms`     | `12.7 / 21.1 MiB`  | `28,424` | `19,729` (`69.4%`)  | `11,237` | `12,331` (`7.0`)    |
| `ant-native` _(experimental `LD-3`)_ | `14.8`   | `141.6 ms`     | `2.3 / 24.6 MiB`   | `23,090` | `19,389` (`84.0%`)  | `10,511` | `21,122` (`25.3`)   |

Per **`LD-2`**, the raw server buffered bodies & wrote SSE without backpressure against older
`srvx@0.8.16`; any future fast-path requires re-measurement on `srvx@^1.0.x` through
`@netscript/service` first with zero protocol/DX/security trade-offs.

---

### §5. Static Ratchet (`F-20`), Multi-Runtime CI & Docs Pipeline (`S2a`–`S2b`)

#### §5.1 Registering `F-20` & Anti-Cheat Cluster Allowlists (`S2a`)

- Explicitly registers **`F-20` (Deno-Global Boundary & Public Type-Leak Ratchet)** across
  `docs/architecture/doctrine/09-anti-patterns-and-fitness-functions.md`,
  `10-codebase-verdict-and-handoff.md`, `.llm/tools/fitness/check-doctrine.ts`, and `.llm/harness/`
  gate/archetype registries (updating all `F-1..F-19` tables cleanly across `S2a`/`S2b`).
- Executes via
  `deno run --allow-read --allow-run=deno .llm/tools/fitness/check-deno-global-boundary.ts`
  (explicit `--allow-run=deno` so spawned `deno doc --json` works!).
- **Cluster Allowlists (Zero Merge Conflicts):** Stores counts in 6 lane-aligned JSON files under
  `.llm/tools/fitness/deno-boundary-allowlists/{01-foundation-a,02-foundation-b,03-plugin-cores,04-plugins-runtime,05-mcp-tooling,06-cli-templates}.json`
  with an automatic **`baseRef` cap check** rejecting any PR that raises its own allowlist cap.
- Negative-control suite covers `${Deno.cwd()}` template interpolation (`generated-jobs.ts:170`),
  config property literal `Deno` (`deploy-config-resolvers.ts:58`), clean-file `Deno.*` leak,
  default-arg leak, portable entrypoint doc leak, and base-ref cap-increase rejection.

#### §5.2 Single Authority Matrix, CI Triggers & Docs/SVG Gate (`S2a`–`S2b`)

- **`S2a` creates `docs/architecture/runtime-compatibility.json` ONCE** as the sole machine-readable
  authority (status vocabulary: `supported | migrating | deno-only | experimental | planned`),
  consumed by **both** `runtime-compat.yml` (`S2a`) and `docs/site/` SVG/Markdown generation
  (`S2b`).
- **Classifier & Aggregator (`S2a`):** `.github/scripts/ci-classify-changes.ts` exports
  `needs_runtime_compat` triggered on `packages/**`, `plugins/**`, `deno.json`, `deno.lock`,
  `jsr-package-settings.json`, `docs/architecture/runtime-compatibility.json`,
  `.llm/tools/fitness/deno-boundary-allowlists/**`, `.llm/tools/docs/generate-runtime-matrix.ts`,
  and `.github/workflows/runtime-compat.yml`; backed by an always-run `runtime-compat-gate` required
  status check aggregator.
- **OD1 SVG + Docs CI Enforcement (`S2b`):** Wires `deno task docs:runtime-matrix:check` AND
  `deno task --cwd docs/site diagrams:check` directly into **both** `.github/workflows/ci.yml` and
  `.github/workflows/pages.yml` (fixing the gap where neither `ci.yml` nor `pages.yml` runs
  `docs:maintenance` / `diagrams:check`), adds a **negative stale-SVG fixture test**, and verifies
  rendered `docs/site/orchestration-runtime/multi-runtime-matrix.md` includes the accessible SVG +
  all package rows.
- **Mandatory Ordered Carrier Chain:** Any slice altering published JSDoc or `docs/site/` reference
  Markdown MUST run `docs:exports-drift` -> `docs/site check:links` -> `gen:mcp-export-corpus` ->
  `gen:agent-docs-prose` -> `gen:assets-barrel` -> `gen:publish-assets` (last!) and commit updated
  carriers cleanly so all 4 `check:*` gates pass together.

---

### §6. Ordered Implementation Slices & Close-Gated Checkboxes (`S1a`–`S8`, Strictly `< 30` Files/PR)

Every exact per-file allocation on `origin/main` = `65652e201` (`S1a-1`, `S1a-2`, `S1b`, `S2b`,
`S3a`–`S3j` [`191` files], `S4a`–`S4e`, `S5a-1`–`S6e`, the `53` classified non-migrated / `LD-4`
starter files, `S7a-1`–`S7b`, and all `18` `deno doc` / default-arg leak members) is tabulated
path-by-path in
[`.llm/runs/plan-rfc-multi-runtime-architecture--rfc/research.md`](../.llm/runs/plan-rfc-multi-runtime-architecture--rfc/research.md#exact-65652e201-per-file-allocation-appendix).

#### `[multi-runtime S1a-1]` — `@netscript/runtime` Core, Adapters, Doctrine/Lock Sync (`38 -> 39`), Count Tests & Discovery (`27` exact files; Deps: None)

**Exact files (`25` source/doctrine/lock/test/shard + `2` export carriers = `27`):** `deno.lock`
(root lock updated strictly for `@netscript/runtime`; root `deno.json:3-9` already declares
`"workspace": ["packages/*", ...]` which automatically discovers `packages/runtime` — do NOT add a
duplicate `./packages/runtime` entry in root `deno.json` or `discoverWorkspaceMembers()` will
double-count `workspaceMembers: 41` vs `40` and break `check-root-coverage_test.ts`),
`packages/fresh-ui/deno.lock` (refreshed via `deno task --cwd packages/fresh-ui lock:update` so
`check-private-lock-workspace.ts` & `--frozen` checks stay green),
`packages/runtime/{deno.json,README.md,mod.ts}` +
`packages/runtime/src/entrypoints/{detect,env,process,capabilities}.ts` (`7`, with
`"license": "Apache-2.0"` set in `packages/runtime/deno.json` per `publish-readiness.ts:335-341` and
zero redundant per-package `LICENSE` file; `exports` maps `./{detect,env,process,capabilities}` to
`./src/entrypoints/*.ts` so `packages/runtime/` keeps `4 <= 12` root children per `F-16`),
`packages/runtime/src/{domain/runtime-types,ports/core-ports,state/signal-coordinator,application/create-runtime}.ts`
(`4`), `packages/runtime/src/adapters/{deno,node,bun}/core.ts` (`3`),
`packages/runtime/tests/core_capabilities_test.ts` (`1`),
`docs/architecture/doctrine/{06-archetypes,10-codebase-verdict-and-handoff}.md` (`2`, updating `38`
-> `39` doctrine roots), `.llm/tools/fitness/{check-doctrine-docs,check-doctrine}_test.ts` (`2`,
updating `38 -> 39`), `.llm/tools/quality/check-root-coverage_test.ts` (`1`, updating
`workspaceMembers: 39 -> 40`, `membersInsideBoundary: 39 -> 40`,
`publishableMembersInsideBoundary: 37 -> 38`), `.llm/tools/docs/jsdoc-example-compiler_test.ts`
(`1`, updating `surface.memberCount: 37 -> 38`), `.llm/tools/docs/snippet-compiler_test.ts` (`1`,
updating `surface.memberCount` & `result.memberCount: 39 -> 40`),
`.github/scripts/ci-test-shards.json` (`1`), plus the `2` export carriers
(`packages/cli/src/kernel/assets/agent-docs.generated.ts`,
`packages/mcp/src/infrastructure/export-surfaces/export-surface-corpus.generated.ts`; no
`docs/site/` edits yet).

- [ ] `deno task --cwd packages/runtime check`, `lint`, `fmt:check`,
      `deno task --cwd packages/fresh-ui check`, `deno task doc:lint --root packages/runtime` (`0`
      diagnostics), `deno publish --dry-run` (slow-type clean, NOT in `ORPC_SLOW_TYPES_ALLOWLIST`),
      `deno why` zero-`@ltgc/*` check, `deno task deps:check`, all `5` workspace-count test suites
      (`check-doctrine-docs_test.ts`, `check-doctrine_test.ts`, `check-root-coverage_test.ts`,
      `deno task docs:jsdoc-examples:test`, `deno task docs:snippets:test`), `check:assets-barrel`,
      `check:mcp-export-corpus`, and hard-failing `F-1`/`F-5`/`F-11`/`F-16` assertions pass.
- [ ] `core_capabilities_test.ts` proves `await assertTier1Capabilities()` fails closed when ALS
      drops and passes all 6 ALS checks, signal `idle->running->draining->stopped|failed` cleanup,
      and `F-9` permissions check (`27` exact files, `< 30`).

#### `[multi-runtime S1a-2]` — Runtime Reference Docs, `publish:readiness` & Early CLI Scaffold Registration (`15` exact files; Deps: `S1a-1`)

**Exact files (`11` docs/CLI/test + `4` doc/provenance carriers = `15`):**
`docs/site/reference/runtime/index.md` (`1`), `docs/site/_data/xref.ts` (`1`),
`.llm/tools/docs/check-exports-drift.ts` (`1`), all `8` CLI scaffold workspace-package &
import-resolver files registering `packages/runtime` in `SCAFFOLD_WORKSPACE_PACKAGES` plus ONLY
`S1a-1`'s existing subpaths (`@netscript/runtime`, `./detect`, `./env`, `./process`,
`./capabilities`; post-`S1b` subpaths `./fs`, `./fs-sync`, `./http`, `./net`, `./watch`, `./testing`
join in `S7a-1`)
(`packages/cli/src/kernel/constants/scaffold/{scaffold-workspace-packages,scaffold-packages}.ts`,
`packages/cli/src/kernel/constants/jsr-specifiers.ts`,
`packages/cli/src/kernel/adapters/scaffold/import-resolver.ts`,
`packages/cli/src/maintainer/adapters/local-import-resolver.ts`,
`packages/cli/src/maintainer/adapters/packages-copier_test.ts`,
`packages/cli/src/public/adapters/jsr-import-resolver{,_test}.ts`), plus the `4` regenerated
doc/provenance carriers (`packages/cli/src/kernel/assets/agent-docs.generated.ts`,
`packages/mcp/src/infrastructure/docs/agent-docs-prose.generated.ts`,
`.llm/assets/agent-docs/provenance.json`, `packages/mcp/src/publish-assets.generated.ts`). Landing
`SCAFFOLD_WORKSPACE_PACKAGES` before `S5a-1` guarantees `--import-mode=local` scaffolds copy
`packages/runtime/` seamlessly once workspace packages import `@netscript/runtime`.

- [ ] `deno task publish:readiness`, `deno task docs:exports-drift`,
      `deno task check:netscript-jsr-specifiers`, `packages-copier_test.ts`,
      `jsr-import-resolver_test.ts`, `deno task --cwd packages/cli test` (scaffold subset), and all
      `4` carrier `check:*` gates (`check:assets-barrel`, `check:agent-docs-prose`,
      `check:publish-assets`, `check:mcp-export-corpus`) pass (`15` exact files, `< 30`).

#### `[multi-runtime S1b]` — `./fs`, `./fs-sync`, `./http`, `./net`, `./watch`, `./testing` & First `deno pack` Consumer Gate (`25` exact files, `<= 29` w/ root `srvx` catalog, count test & locks; Deps: `S1a-2`)

**Exact files (`20` source/docs/test + `5` shared doc/export/MCP/provenance carriers = `25`):**
`packages/runtime/deno.json` +
`packages/runtime/src/entrypoints/{fs,fs-sync,http,net,watch,testing}.ts` (`7`, maintaining
`packages/runtime/` = `4`, `src/` = `8`, and `src/entrypoints/` = `10` children `<= 12` per `F-16`),
`packages/runtime/src/{domain/io-types,ports/io-ports,state/server-lifecycle,diagnostics/io-diagnostics,testing/{memory-runtime,portable-test-registrar}}.ts`
(`6`), `packages/runtime/src/adapters/{deno,node,bun}/io.ts` (`3`),
`packages/runtime/tests/{io_lifecycle,pack-consumer-smoke}_test.ts` (`2`),
`docs/site/reference/runtime/index.md` (`1`), `.github/scripts/ci-test-shards.json` (`1`), plus the
`5` shared carriers (`export-surface-corpus.generated.ts`, `agent-docs.generated.ts`,
`agent-docs-prose.generated.ts`, `.llm/assets/agent-docs/provenance.json`,
`packages/mcp/src/publish-assets.generated.ts`) — plus conditional root `deno.json`,
`.llm/tools/docs/snippet-compiler_test.ts:23,40` (`catalogCount: 42 -> 43`), root `deno.lock`, and
`packages/fresh-ui/deno.lock` (`25 + 4 = 29`, `< 30`) ONLY if `srvx` catalog entry has not yet
landed from Fresh 3 (verified with `deno task docs:snippets:test`, `deno task deps:check`, &
`deno task --cwd packages/fresh-ui check`).

- [ ] `deno publish --dry-run`, `doc:lint --root packages/runtime`, `io_lifecycle_test.ts`
      (partial-start listener cleanup, concurrent `stop()`, `link()`, `lstat()`, `chmod()`,
      `realPath()`, `writeTextFile({ createNew, mode })`, `openFile()` bounded read/seek/`dispose`,
      `fs-sync`, `createPortableFetch`, `watchPath`, HTTP/2 ALPN TLS, `PortableTestRegistrar`) pass.
- [ ] **`pack-consumer-smoke_test.ts` (blocking `deno pack` gate):** packs `@netscript/runtime`
      tarball to clean temp dir (`0` omitted `.d.ts`), runs clean `npm install` + `bun install`
      (`@jsr` `.npmrc`), executes ESM imports across ALL subpaths, and passes
      `tsc --noEmit --strict` without Deno ambient types.

#### `[multi-runtime S2a]` — `runtime-compatibility.json`, `F-20` Ratchet, Doctrine/Harness Registration, Portable Test Runner & `runtime-compat.yml` (`23` exact files; Deps: `S1b`)

**Exact files (`23`):** `docs/architecture/runtime-compatibility.json`,
`.llm/tools/fitness/{check-deno-global-boundary,check-deno-global-boundary_test}.ts`,
`.llm/tools/fitness/deno-boundary-allowlists/{01-foundation-a,02-foundation-b,03-plugin-cores,04-plugins-runtime,05-mcp-tooling,06-cli-templates}.json`
(`6`), `.llm/tools/runtime/run-portable-tests.ts`,
`docs/architecture/doctrine/{09-anti-patterns-and-fitness-functions,10-codebase-verdict-and-handoff}.md`,
`.llm/tools/fitness/check-doctrine.ts`,
`.llm/harness/{DOCTRINE-REF,gates/archetype-gate-matrix,gates/fitness-gates,templates/evaluate}.md`,
`deno.json`, `.github/scripts/{ci-classify-changes.{ts,test.ts},ci-test-shards.json}`,
`.github/workflows/runtime-compat.yml`, `jsr-package-settings.json`.

- [ ] `check-deno-global-boundary_test.ts` passes (`${Deno.cwd()}`, `Deno` config prop, synthetic
      leak, base-ref cap-increase rejection); `deno task arch:check`
      (`--allow-read --allow-run=deno`) passes.
- [ ] `runtime-compat.yml` passes `deno-2.9`, `node-24`, `bun-1.4` (`executedTests > 0` +
      `deno pack` smoke) + `runtime-compat-gate` aggregator; experimental `ant-edge` nightly job
      runs checksum-pinned release binary with auto-install disabled via `ant ./probe.ts`
      non-blockingly.

#### `[multi-runtime S2b]` — OD1 Compatibility SVG, Matrix Docs, Harness Archetype `F-20` Sync & CI/Pages Wiring (`23` exact files; Deps: `S2a`)

**Exact files (`19` source/docs/CI/test + `4` doc/provenance carriers = `23`):**
`.llm/tools/docs/{generate-runtime-matrix,generate-runtime-matrix_test,check-diagrams-stale_test,pages-workflow_test}.ts`
(`4`), `docs/site/_diagrams/runtime-compatibility.mmd` (`1`),
`docs/site/assets/diagrams/runtime-compatibility.svg` (`1`),
`docs/site/orchestration-runtime/{multi-runtime-matrix,index}.md` (`2`), `docs/site/_data/xref.ts`
(`1`), `deno.json` (`1`), `.github/workflows/{ci,pages}.yml` (`2`),
`.llm/harness/archetypes/{ARCHETYPE-1-small-contract,ARCHETYPE-2-integration,ARCHETYPE-3-runtime-behavior,ARCHETYPE-4-dsl-builder,ARCHETYPE-5-plugin}.md`
(`5`), `docs/architecture/doctrine/ref-migration-map.md` (`1`), `.llm/harness/gates/README.md` (`1`,
`Doctrine F-1 through F-19` -> `F-20`), plus the `4` doc/provenance carriers
(`packages/cli/src/kernel/assets/agent-docs.generated.ts`,
`packages/mcp/src/infrastructure/docs/agent-docs-prose.generated.ts`,
`.llm/assets/agent-docs/provenance.json`, `packages/mcp/src/publish-assets.generated.ts`).

- [ ] `docs:runtime-matrix:check`, `diagrams:check`, `generate-runtime-matrix_test.ts`,
      `check-diagrams-stale_test.ts`, `pages-workflow_test.ts`,
      `tools/docs-site/inline-diagram_test.ts`, and `docs/site verify` pass cleanly in CI & Pages
      paths (`23` files, `< 30`).

#### `[multi-runtime S3a]`–`[multi-runtime S3j]` — Erasable TypeScript Cleanup Across All `191` Files (`< 26`/PR) (Deps: `S2a`)

- [ ] **`S3a` (`<= 10`):** Eliminate `3` enums (`prisma-adapter-mysql/src/conversion.ts`,
      `queue/ports/{options,errors}.ts`) + erasable `QueueProvider` value &
      `type P = QueueProvider.Redis` compile fixtures + zero-flag `node` strip-only import smoke.
- [ ] **`S3b` (`22` src + tests <= `25`):** Non-CLI `src/` paramProps Part 1 (`aspire` 1, `fresh` 2,
      `kv` 5, `mcp` 7, `plugin` 2, `plugin-sagas-core` 4, `prisma-adapter-mysql` 1).
- [ ] **`S3c` (`21` src + tests <= `24`):** Non-CLI `src/` paramProps Part 2 (`queue` 11, `sdk` 3,
      `service` 1, `plugins/streams` 4, `plugins/workers` 2).
- [ ] **`S3d` (`17` + tests <= `20`):** All `17` `non_cli_test` param-prop files.
- [ ] **`S3e` (`24` + tests <= `26`):** All `24` `packages/cli/src/kernel/` param-prop files.
- [ ] **`S3f` (`21` + tests <= `24`):** `packages/cli/src/public/` Part 1
      (`features/{db:5,deploy:9,plugins:6,agent:1}`).
- [ ] **`S3g` (`20` + tests <= `24`):** `packages/cli/src/public/` Part 2
      (`features/{generate:8,ui:2}`, `infra/jsr:3`, `adapters:4`, `composition:1`) + `local/`
      (`1`) + `maintainer/` (`1`).
- [ ] **`S3h` (`23` + <= `25`):** All `23` `cli_tests` param-prop test files.
- [ ] **`S3i` (`16` `cli_e2e` ONLY <= `18`):** Eliminate all `16` `cli_e2e` paramProps and pass E2E
      type-check & unit tests (no root `deno.json` flip yet).
- [ ] **`S3j` (`25` exact files: `24` non-`packages`/`plugins` `TS1294` files + root `deno.json`):**
      Eliminate parameter properties across `tools/design-sync/src/{closure,registry-source}.ts`
      (`2`), `tools/streams-subscriber-capacity/reader.ts` (`1`),
      `docs/site/reference/contracts/examples_test.ts` (`1`), and all `20` `.llm/tools/**` files
      (`.llm/tools/agentic/**` `14`, `.llm/tools/e2e/scaffold-e2e-test.ts`,
      `.llm/tools/gates/receipt-store.ts`, `.llm/tools/release/canary-label.ts`,
      `.llm/tools/validation/{acceptance-evidence,check-close-gate,mirror-acceptance-evidence}.ts`),
      flip root `deno.json:214-224` `"erasableSyntaxOnly": true` & `"verbatimModuleSyntax": true`,
      and prove full `deno task check`, `deno task gates:test`, `close-gate`/`acceptance-evidence`
      tests, `packages/fresh-ui/tests/registry-design-sync.test.ts`, and
      `docs/site/reference/contracts/examples_test.ts` pass (`0` `TS1294`, `0` `TS1484`).

#### `[multi-runtime S4a]`–`[multi-runtime S4e]` — Backwards-Compatible Public Type-Leak Decoupling (`18` Members; `< 27`/PR) (Deps: `S1b`, `S2a`, `S3a`)

- [ ] **`S4a` (`24` exact files; Deps: `S1b`, `S2a`, `S3a`):** Additive `./portable` entrypoints for
      `packages/{kv,queue,sdk,auth-kv-oauth}` (`4` `deno.json` + `4` `portable.ts` + `4`
      `docs/site/reference/{kv,queue,sdk,auth-kv-oauth}/index.md` + `packages/kv/types/common.ts`
      preserving `symbol` on legacy root `KvKey` & `getRawKv`/`DenoKvAdapter` +
      `docs/architecture/doctrine/09-anti-patterns-and-fitness-functions.md` `F-8` + `4` dual
      compile fixtures +
      `packages/cli/src/kernel/domain/dependency-closures/netscript-web-runtime-closure_test.ts:79-88`
      [filter `'./portable'` out of `Object.keys(sdk.exports)` equality check against
      `NETSCRIPT_WEB_RUNTIME_EXPORTS` without adding `'./portable'` to
      `NETSCRIPT_WEB_RUNTIME_EXPORTS`] + `5` shared carriers [`export-surface-corpus.generated.ts`,
      `agent-docs.generated.ts`, `agent-docs-prose.generated.ts`,
      `.llm/assets/agent-docs/provenance.json`, `packages/mcp/src/publish-assets.generated.ts`]).
- [ ] **`S4b` (`21` exact files; Deps: `S4a`):** Additive `./portable` entrypoints for
      `packages/{auth-workos,plugin-workers-core,plugin-triggers-core,plugin-sagas-core}` (`4`
      `deno.json` + `4` `portable.ts` + `4` `docs/site/reference/*/index.md` + `4` dual compile
      fixtures + `5` shared carriers [`export-surface-corpus`, `agent-docs`, `agent-docs-prose`,
      `provenance.json`, `mcp/publish-assets`]).
- [ ] **`S4c` (`26` exact files; Deps: `S4b`):** Additive `./portable` entrypoints for
      `packages/{service,plugin-streams-core,watchers,fresh,database}` (preserving `./scripts` on
      `database`: `5` `deno.json` + `5` `portable.ts` + `5` `docs/site/reference/*/index.md` + `5`
      dual compile fixtures +
      `packages/cli/src/kernel/domain/dependency-closures/netscript-web-runtime-closure_test.ts:79-88`
      [filter `'./portable'` out of `Object.keys(fresh.exports)` equality check against
      `NETSCRIPT_WEB_RUNTIME_EXPORTS`] + `5` shared carriers).
- [ ] **`S4d` (`22` exact files; Deps: `S4c`):** Additive `./portable` entrypoints for
      `plugins/{streams,workers,auth,sagas}` (`4` `deno.json` + `4` `portable.ts` + `4` ref docs
      `docs/site/reference/{streams,workers,plugin-auth,sagas}/index.md` + `4` dual compile fixtures
      + `plugins/workers/tests/public/type-refs_test.ts:30-47,85-98` [add `'./portable'` to expected
      `manifest.exports` `14 -> 15` and run `deno doc --lint` on `'./portable'`] + `5` shared
      carriers).
- [ ] **`S4e` (`11` exact files; Deps: `S4d`):** Move default-arg `Deno.args` inside function bodies
      in `packages/mcp/cli.ts` (`resolveDocsRoot`) &
      `packages/plugin/src/adapter/scaffold-cli-runner.ts` (`runPluginScaffoldCli`) +
      `docs/site/reference/{mcp,plugin}/index.md` + `2` regression tests
      (`packages/mcp/tests/cli-portable_test.ts`,
      `packages/plugin/tests/scaffold-cli-portable_test.ts`) + `5` shared carriers (`F-20` reports
      `0` leaks on all `./portable` entrypoints & `deno doc --json`!).

#### `[multi-runtime S5a-1]`–`[multi-runtime S5d]` — Foundation Runtime Migration (`71` Files, `<= 28`/PR) (Deps: `S1a-2`, `S1b`, `S4e`)

- [ ] **`S5a-1` (`<= 22` files: `13` src + `4` `deno.json` `@netscript/runtime` imports + `4`
      portable tests + `1` allowlist `01-foundation-a.json`):** `config` (`4`), `logger` (`2`),
      `telemetry` (`5`, type-guarded `unrefTimer`), `runtime-config` (`2`,
      `@netscript/runtime/watch`) -> portable tests green on `deno-2.9`, `node-24`, `bun-1.4`
      (`executedTests > 0`).
- [ ] **`S5a-2` (`<= 14` files: `5` src + `4` `deno.json` `@netscript/runtime` imports + `4`
      portable tests + `1` allowlist `01-foundation-a.json`; Deps: `S5a-1`):** `ai` (`1`),
      `aspire/config.ts` (`1`), `directory-ldap` (`1`), `auth-kv-oauth` (`2`) -> portable tests
      green on `deno-2.9`, `node-24`, `bun-1.4`.
- [ ] **`S5b` (`<= 21` files: `16` src + `2` `deno.json` + `2` tests + `1` allowlist):** `service`
      (`12` incl. `installation-secret.ts` bounded `openFile()`, `service-listener.ts` HTTP/2 ALPN
      TLS + drain, `service-cors.ts`, `health.ts:240` routed via `LD-4` `getKv()`,
      `database-connectivity.ts`) + `sdk` (`4`) -> real HTTP + HTTP/2 TLS + SSE + ALS 6-scenario
      suite passes on `deno-2.9`, `node-24`, `bun-1.4`.
- [ ] **`S5c` (`<= 23` files: `16` src + `3` `deno.json` + `3` tests + `1` allowlist):** `watchers`
      (`6`) + `kv` (`8`, isolating `deno-kv.adapter.ts` to `@netscript/kv/deno` exempt driver) +
      `cron` (`2`, isolating `adapters/deno.adapter.ts`) -> **proves `LD-4` fail-closed on Node 24 /
      Bun 1.4 without Redis/Postgres or `{ allowInMemory: true }`** and Redis KV/Cron persistence
      pass on all 3 Tier-1 runtimes.
- [ ] **`S5d` (`<= 28` files: `21` src + `3` `deno.json` + `3` tests + `1` allowlist):** `queue`
      (`9`) + **`database` runtime (`6`: `mssql.adapter.ts`, `mysql.adapter.ts`,
      `sql-json.extension.ts`, `mod.ts`, `prisma-tracing.ts`, `testing/mock-database.ts`)** +
      **`fresh` (`6`)** -> all pass across `deno-2.9`, `node-24`, `bun-1.4` (`executedTests > 0`).

#### `[multi-runtime S6a-1]`–`[multi-runtime S6e]` — Plugin Cores, Deployed Plugin Runtimes & MCP (`79` + `5` in `S7a-4`, `51` + `2` Classified = `208` Total; `<= 22`/PR) (Deps: `S5d`)

- [ ] **`S6a-1` (`<= 15` files: `11` src + `1` `deno.json` + `2` portable tests + `1` allowlist
      `03-plugin-cores.json`):** `@netscript/plugin` (`11` incl. `project-files.ts`,
      `run-child-health-process.ts`, `test_fixtures.ts`).
- [ ] **`S6a-2` (`<= 18` files: `9` src + `4` `deno.json` + `4` portable tests + `1` allowlist
      `03-plugin-cores.json`; Deps: `S6a-1`):** `plugin-directory-core` (`1`,
      `PortableTestRegistrar`), `plugin-sagas-core` (`1`), `plugin-streams-core` (`3`),
      `plugin-triggers-core` (`4`).
- [ ] **`S6b` (`<= 17` files: `14` src + `1` `deno.json` + `1` portable test + `1` allowlist):**
      `@netscript/plugin-workers-core` (`14`, `command-spec.ts` `EnvironmentReader`,
      `process-tree.ts`, `dax-process-runner.ts`, `job-spec.ts`).
- [ ] **`S6c-1` (`<= 14` files: `9` src + `2` `deno.json` + `2` portable tests + `1` allowlist
      `04-plugins-runtime.json`):** Deployed plugin runtimes Part 1A: `plugins/auth` (`4`),
      `plugins/sagas` (`5`).
- [ ] **`S6c-2` (`<= 15` files: `10` src + `2` `deno.json` + `2` portable tests + `1` allowlist
      `04-plugins-runtime.json`; Deps: `S6c-1`):** Deployed plugin runtimes Part 1B:
      `plugins/streams` (`4` incl. `bounded-file-store.ts`), `plugins/triggers` (`6`).
- [ ] **`S6d` (`<= 16` files: `13` src + `1` `deno.json` + `1` portable test + `1` allowlist):**
      `plugins/workers` deployed runtime + worker test utils (`13`).
- [ ] **`S6e` (`<= 16` files: `13` src + `1` `deno.json` + `1` portable test + `1` allowlist):**
      `packages/mcp` runtime (`13` files incl. `cli.ts`, `telemetry-query-adapter.ts`
      `createPortableFetch`); **`01..05` cluster allowlists reach `0`**; audit table explicitly
      classifies the remaining **`51` authoring/e2e/bench/scripts/examples** files (`bench` `10`,
      `fresh-ui/scripts` `8`, `database/scripts` `5`, `mysql/examples` `1`, `mcp/benchmarks` `1`,
      `plugins/{ai:4,auth/scaffold:1,sagas/{cli,e2e}:4,streams/{cli,e2e}:8,triggers/cli:3,workers/{cli,e2e}:6}`).

#### `[multi-runtime S7a-1]`–`[multi-runtime S7c]` — Subpath Resolvers, Templates, `deno.json` Generators, String Emitters & Multi-Runtime `.output/` Builds (`<= 18`/PR; Deps: `S1b`, `S6e` + Fresh 3 `.output/`)

- [ ] **`S7a-1` (`11` exact files; Deps: `S1b`, `S6e` — Post-`S1b` CLI Subpath Resolvers, Workspace
      Generator Tests & Root BFF Auth Wiring):** Register post-`S1b` subpaths
      (`@netscript/runtime/{fs,fs-sync,http,net,watch,testing}`) across
      `packages/cli/src/kernel/constants/scaffold/scaffold-packages.ts`
      (`NETSCRIPT_RUNTIME_{FS,FS_SYNC,HTTP,NET,WATCH,TESTING}`),
      `packages/cli/src/kernel/adapters/scaffold/import-resolver.ts`,
      `packages/cli/src/maintainer/adapters/local-import-resolver.ts`, and
      `packages/cli/src/public/adapters/jsr-import-resolver{,_test}.ts`; update
      `packages/cli/src/kernel/templates/workspace/{deno-json.ts,generators_test.ts}` (`:57-71`,
      `:230-236` `jsr`, `:264-267`, `:284-286` non-workspace `local` — emit `@netscript/runtime` +
      `@netscript/runtime/{env,fs,process,detect}` in root `<projectRoot>/deno.json` so root
      auth/showcase files resolve cleanly) and
      `packages/cli/src/kernel/adapters/plugin/browser-auth-reconciler{,_test}.ts` (note
      `reconcileBrowserAuth()` at `:119-130` takes no `importMode` argument and MUST NOT inject a
      JSR specifier into `<projectRoot>/deno.json` when `./packages/runtime` is already present in
      `deno.workspace`, adding `@netscript/runtime/env` alongside `@std/http/cookie` ONLY when
      absent); migrate `packages/cli/src/kernel/assets/auth/bff.ts.template`
      (`Deno.env.get('NETSCRIPT_AUTH_COOKIE_NAME')` -> `@netscript/runtime/env`); and regenerate
      `packages/cli/src/kernel/assets/embedded.generated.ts`. Gate: `jsr-import-resolver_test.ts`,
      `templates/workspace/generators_test.ts`, `browser-auth-reconciler_test.ts`,
      `deno task check:netscript-jsr-specifiers`, `deno task check:assets-barrel`, and full
      `deno task --cwd packages/cli test` pass (`11` exact files, `< 30`).
- [ ] **`S7a-2` (`14` exact files; Deps: `S7a-1` — App Runtime `.template` Assets, App `deno.json`
      Generator, Provider-Boundary Gate & App/Writer Tests):** Migrate the `6` `app/*` deployed
      runtime `.template` assets coordinating `main.ts` & `health.ts` with Fresh 3
      (`packages/cli/src/kernel/assets/app/{lib/scaffold-capabilities.ts.template,lib/scaffold-plugin-capabilities.ts.template,main.ts.template,routes/(_shared)/health.ts.template,routes/(design)/design/_middleware.ts.template,routes/examples/telemetry/(_shared)/telemetry-trace.ts.template}`),
      update `packages/cli/src/kernel/adapters/templates/app/generate-app-deno-json.ts` (`1`),
      update `.llm/tools/fitness/check-scaffold-provider-boundary.ts:73-84,109-126` (`1`,
      resolving/shimming `@netscript/runtime/fs` `stat`/`isNotFoundError` inside
      `providerBoundaryFixture` so `checkBuiltLoader()` runs `probeScaffoldPlugin()` for happy path
      & `--negative-control`), update all `5` affected app/writer unit test suites
      (`packages/cli/src/kernel/templates/app/generators-config_test.ts`,
      `packages/cli/src/kernel/templates/app/route-templates_test.ts:509-516`
      [`_middleware.ts.template:4` assertion, while retaining classified authoring test `Deno.*`
      harness calls],
      `packages/cli/src/kernel/application/scaffold/writers/workspace-capabilities_test.ts:15-35,229-249`,
      `packages/cli/src/kernel/application/scaffold/writers/workspace-pages_test.ts:138-152`,
      `packages/cli/src/kernel/application/scaffold/writers/scaffold-health_test.ts:19-37,120-136` —
      rewriting or stubbing `@netscript/runtime/*` in `data:application/typescript,...` harness
      imports), and regenerate `packages/cli/src/kernel/assets/embedded.generated.ts` (`1`). Gate:
      `deno task check:scaffold-provider-boundary`, `check:assets-barrel`, and full
      `deno task --cwd packages/cli test` pass (`14` exact files, `< 30`).
- [ ] **`S7a-3` (`19` exact files; Deps: `S7a-2` — Service, Plugin, Database & Showcase Runtime
      `.template` Assets, `3` Resource `deno.json` Generators & Tests):** Migrate the remaining `9`
      deployed runtime `.template` assets
      (`packages/cli/src/kernel/assets/generated/database/generate-engine-mod-1.ts.template` `1`,
      `packages/cli/src/kernel/assets/generated/plugins/{generate-plugin-samples-1,generate-plugin-samples-2,generate-plugin-service-1,generate-plugin-service-3}.ts.template`
      `4`,
      `packages/cli/src/kernel/assets/service/{adapters/record-activity,main.memory,main}.ts.template`
      `3`, `packages/cli/src/kernel/assets/showcase/ai/app/loader.ts.template` `1`), add
      `@netscript/runtime` subpath imports across the remaining `3` resource `deno.json` generators
      (`packages/cli/src/kernel/templates/service/generate-service-deno-json.ts`,
      `packages/cli/src/kernel/templates/plugins/generate-plugin-deno-json.ts`,
      `packages/cli/src/kernel/templates/database/generate-db-deno-json.ts:124-140` — emitting BOTH
      `@netscript/runtime/env` AND `@netscript/runtime/fs` so `./scripts/seed.ts` resolves
      `@netscript/runtime/fs` in `S7b`), update all `6` affected
      generator/scaffolder/record-activity/postgres-normalizer unit test suites
      (`packages/cli/src/kernel/templates/service/generators_test.ts`,
      `packages/cli/src/kernel/adapters/service/scaffolder_test.ts:69-70`,
      `packages/cli/src/kernel/adapters/service/record-activity_test.ts:126-130`,
      `packages/cli/src/kernel/adapters/plugin/scaffolder_test.ts`,
      `packages/cli/src/kernel/templates/database/generators_test.ts`,
      `packages/cli/src/kernel/templates/database/postgres-normalizer_test.ts:35-68` [adding
      `'packages/runtime'` to `workspaceMembers` and staging `${root}/packages/runtime` alongside
      `${root}/packages/database` in `withFixture('local', ...)` so `checkGeneratedFiles` at
      `:208-219` and `probe(...)` at `:136-142,229-230,260` resolve `@netscript/runtime/env`]),
      regenerate `packages/cli/src/kernel/assets/embedded.generated.ts` (`1`), pass
      `check:assets-barrel` & full `deno task --cwd packages/cli test` (`0` broken
      `@netscript/runtime/*` imports across `app`/`service`/`plugin`/`database`), and classify the
      `6` authoring/test/setup `.template` files (`19` exact files, `< 30`).
- [ ] **`S7a-4` (`14` exact files; Deps: `S7a-3` — Plugin Adapter Resource Emitters &
      `PluginWorkspaceMutator` Closure):** Migrate the `5` non-KV
      `plugins/*/src/adapter/resources/**` emitters
      (`plugins/workers/src/adapter/resources/glue/runtime.stub.ts:17,40` ->
      `@netscript/runtime/env`, `plugins/sagas/src/adapter/resources/glue/runtime.stub.ts:14,41` ->
      `@netscript/runtime/env`, `plugins/triggers/src/adapter/resources/glue/runtime.stub.ts:14,31`
      -> `@netscript/runtime/env`,
      `plugins/workers/src/adapter/resources/job/sample-health-check.stub.ts:31` ->
      `@netscript/runtime/fs` `readDir`,
      `plugins/ai/src/adapter/resources/mcp-server/mcp-server.ts:26` emitting
      `import { getEnv } from '@netscript/runtime/env'` when `input.authEnv` is set), wire
      `@netscript/runtime` bare JSR pin solely under `!isLocalSourceProject`-gated
      `PLUGIN_KIND_SOURCE_IMPORTS` (or exclude `@netscript/runtime*` from `PLUGIN_KIND_ROOT_IMPORTS`
      / `PLUGIN_SERVICE_SOURCE_IMPORTS` whenever `isLocalSourceProject === true`, keeping
      `./packages/runtime` workspace resolution intact for `netscript-dev init`,
      `kv-only-plugins_test.ts`, and `scaffold.runtime`) in
      `packages/cli/src/kernel/adapters/plugin/workspace-mutator.ts:77-310,447-486`, AND preserve
      any existing local `file:` or relative `./` mapping in `raw.imports[specifier]` at `:480-486`
      so `useLocalWorkspaceImports` overrides are never overwritten with unpublished
      `jsr:@netscript/runtime@<version>`, update
      `packages/cli/src/kernel/adapters/plugin/workspace-mutator_test.ts:950-1060,1148-1296`,
      `plugins/ai/src/cli/mcp-commands.test.ts:32`,
      `plugins/sagas/tests/runtime/generated-saga-health_test.ts`,
      `plugins/workers/tests/runtime/generated-jobs_test.ts`, and all `4` resource test suites
      (`plugins/{ai,workers,sagas,triggers}/src/adapter/resources/resources.test.ts`). Classify the
      remaining `2` opt-in single-host Deno-KV starter stubs under `LD-4`
      (`plugins/workers/src/adapter/resources/job/webhook-delivery.stub.ts:200,213,218` keeping
      `webhook-delivery.test.ts:182` green, and
      `plugins/ai/src/adapter/resources/thread-store/thread-store.stub.ts:27-28`), and verify
      `deno task check:emitted-samples`, `workspace-mutator_test.ts`, `kv-only-plugins_test.ts`,
      full `deno task --cwd packages/cli test`, and plugin test suites pass (`14` exact files,
      `< 30`).
- [ ] **`S7b` (`9` exact itemized files; Deps: `S7a-4` — Showcase AI Templates & Active Database TS
      String Generators):** Migrate `4` showcase AI `.template` files
      (`packages/cli/src/kernel/assets/showcase/ai/integration/stream-secret.ts.template`
      [`@netscript/runtime/{detect,env,fs,process}`],
      `packages/cli/src/kernel/assets/showcase/ai/integration/streams-host.ts.template`
      [`@netscript/runtime/{env,fs,process}`],
      `packages/cli/src/kernel/assets/showcase/ai/server/provider.ts.template`
      [`@netscript/runtime/env`], and
      `packages/cli/src/kernel/assets/showcase/ai/server/runtime.ts.template` [migrating `:17-19,48`
      `Deno.{stat,mkdir}` onto `@netscript/runtime/fs` while explicitly classifying `:49,64,80`
      `Deno.openKv`, `showcase/ai/server/thread-store.ts.template:5-10`, and
      `packages/cli/tests/showcase-ai/scenarios.ts.template:21,43` as single-host Deno-KV starter
      showcase storage under `LD-4`]) + `2` deployed TS string generators
      (`packages/cli/src/kernel/templates/database/generate-database-seed.ts`
      [`@netscript/runtime/fs` incl. `link`],
      `packages/cli/src/kernel/templates/database/generate-engine-mod.ts`
      [`@netscript/runtime/env`]; `generate-register-{infrastructure,plugins}.ts` have `0` `Deno.*`
      runtime hits and are omitted) +
      `packages/cli/src/kernel/adapters/database/sample-records_test.ts:70-81` (rewrite
      `'@netscript/runtime/fs'` to repo `packages/runtime/src/entrypoints/fs.ts` file URL) +
      `packages/cli/src/kernel/templates/database/generators_test.ts:253-254` (update
      `generateEngineMod()` assertion) + regenerate
      `packages/cli/src/kernel/assets/embedded.generated.ts`, classifying the `14` authoring/test TS
      files and passing `sample-records_test.ts`, `generators_test.ts`,
      `generate-database-seed_test.ts`, `postgres-normalizer_test.ts`,
      `packages/cli/tests/showcase-ai/`, and
      `deno task e2e:cli run scaffold.runtime --cleanup --format pretty` (`9` exact files, `< 30`).
- [ ] **`S7c` (`<= 18`):** Add `--runtime deno | node-24 | bun-1.4` build targets layered over Fresh
      3 `.output/` (zero `--runtime ant-edge` per `LD-3`), copy **ONLY `.output/`** out of tree,
      boot on Deno `2.9`, Node `24.20`, and Bun `1.4`, and assert SSR 200, authenticated JSON
      `/health` `status === 'healthy'` with real enabled resources, oRPC roundtrip, and SIGTERM
      drain.

#### `[multi-runtime S8]` — `deno pack` Distribution Closure & Matrix Completion (`<= 18` files; Deps: `S7c`, `LD-1..LD-4`)

- [ ] Run clean-temp-dir `deno pack` (`0` omitted `.d.ts`) + `@jsr` `npm install` + `bun install` +
      real ESM import + `tsc --noEmit --strict` across ALL `supported` workspace members (`LD-1`).
- [ ] Reconcile `jsr-package-settings.json`, regenerate compatibility matrix + OD1 SVG
      (`docs:runtime-matrix:check`, `diagrams:check`), run ordered carrier chain (`check:*` all
      green), pass `F-20`, `arch:check`, `ci:quality`, and confirm experimental nightly `ant-edge`
      telemetry reporting (`LD-3`; **no** `node-http-fast` per `LD-2`).

---

## Drawbacks

1. Maintaining two clean `.output/` / `deno pack` runtime lanes (`Node 24` & `Bun 1.4` alongside
   `Deno 2.9`) adds ~4–6 min CI runtime on `runtime-compat` PRs.
2. Keeping Phase 2 authoring CLI on Deno until the explicit EOL/breakage trigger fires means
   dev-time `netscript` CLI remains Deno-hosted during `0.0.x`/`0.1.x`.

## Rationale and alternatives

- **Rejected `@ltgc/fly-leaf@0.0.5`:** LGPLv3 relinking obligations, `loader.mjs` crashes &
  `-17%`–`-44%` overhead, missing FS errors/watch/serve/signals/openFile/TLS.
- **Rejected immediate npmjs dual-publish (`LD-1`):** `deno pack` tarballs still depend on `@jsr/*`
  scopes (`@jsr/std__async`, `@jsr/std__fs`), yielding zero config reduction over `@jsr/*` npm
  compat while doubling release credentials and provenance surface.
- **Rejected `node-http-fast` in this epic (`LD-2`):** Spike raw server buffered bodies & wrote SSE
  without backpressure against old `srvx@0.8.16`; optimizing `node:http` prematurely before
  measuring `@netscript/service` over pinned `srvx@^1.0.x` risks protocol/DX/security regressions.

## Breaking changes and migration

Additive and **100% backwards-compatible across `0.0.x`/`0.1.x`**: root `@netscript/kv`,
`@netscript/queue`, and `@netscript/service` Deno signatures remain valid (`symbol` in `KvKeyPart`,
`type P = QueueProvider.Redis`, Unix `Addr.path`, `getRawKv`) with `@deprecated{removal: 0.2}`
markers; portable callers adopt explicit `./portable` entrypoints and durable backends (or explicit
`{ allowInMemory: true }` in dev/test per `LD-4`).

## Prior art

- Spike Lane 7 (`fly-leaf-ant` conformance & 1-vCPU DinD benchmarks across `deno`, `node`, `bun`,
  `ant`).
- [`rfcs/0007-gpuix-native-desktop-renderer.md`](./0007-gpuix-native-desktop-renderer.md) & `#2602`.
- `rfcs/0017-fresh3-unified-web-runtime.md` (sibling draft on branch `docs/rfc-fresh3-web-runtime`).

## Locked Owner Decisions (`LD-1`–`LD-4`)

All owner design forks from pre-evaluation are **locked** — zero unresolved owner forks remain.
Accepted on `2026-12-04` as the **NetScript `0.2.0` release gate** (tracked via
[Epic `#2816`](https://github.com/rickylabs/netscript/issues/2816), Milestone `#39`), scheduled to
begin once all foundational `0.1.0` RFCs (Drizzle ORM v1 `#2789`, Fresh 3 Web Runtime `#2803`, oRPC
v2 / Query / MCP) have merged:

1. **`LD-1` — Distribution (`@jsr` Compat + `deno pack` CI Gate):** Rely solely on JSR and `@jsr/*`
   npm compatibility; do **not** add an npmjs publish pipeline in this epic; gate every `supported`
   package via `deno pack` tarball install + `tsc --strict` in CI (`S1b` -> `S8`).
2. **`LD-2` — Node 24 HTTP (`srvx@^1.0.x` Only):** Use `srvx@^1.0.x` only on Node 24 (matching Fresh
   3 Nitro `.output/`); drop `node-http-fast` from this epic. Any future opt-in transport adapter
   requires benchmarking `@netscript/service` on `srvx@^1.x` first and proving zero DX, security,
   TLS, HTTP/2 ALPN, backpressure, or graceful drain trade-offs.
3. **`LD-3` — Ant Runtime (Experimental Nightly Non-Required Probe Only):** Label Ant strictly
   `experimental`; run nightly non-required CI on a SHA-256 checksum-pinned GitHub release binary
   with auto-install disabled and `ant ./file.ts` CLI syntax; omit `src/adapters/ant` and
   `--runtime ant-edge` until all 4 Promotion Gate suites pass AND a separate owner decision
   promotes it.
4. **`LD-4` — Fail-Closed Storage/Cron Defaults on Node 24 & Bun 1.4:** Preserve Deno's local
   KV/cron defaults; on Node 24 and Bun 1.4, `getKv()`, `createQueue()`, `createCron()`, and
   `healthChecks.kv()` MUST fail closed unless configured with a durable backend (`REDIS_URL` /
   Postgres / AMQP) or explicit dev/test `{ allowInMemory: true }`.

## Future possibilities

- Phase 2 Authoring CLI & `deno.test` Runner migration off Deno upon EOL trigger (Motivation §1).
- Cloudflare `workerd` adapter following the identical `@netscript/runtime` Archetype 2 + Promotion
  Gate bar.
