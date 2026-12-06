# Plan: Multi-Runtime Architecture (`@netscript/runtime`, Portability & Multi-Runtime CI/Docs)

## Run Metadata

| Field     | Value                                                                                          |
| --------- | ---------------------------------------------------------------------------------------------- |
| Run ID    | `plan-rfc-multi-runtime-architecture--rfc`                                                     |
| Branch    | `docs/rfc-multi-runtime-architecture` (`origin/main` = `65652e201`)                            |
| Archetype | `2 - Integration` primary (`src/adapters/{deno,node,bun}/`) + `3 - Runtime/Behavior` overlay   |
| Status    | Revised for Round-9 Hydrogen `xhigh` Verification (`LD-1..LD-4` locked; zero open owner forks) |

## Locked Owner Decisions (`LD-1`–`LD-4`) & Architectural Rules

1. **`LD-1` (Packaging):** JSR + `@jsr/*` npm compatibility only; **zero npmjs publish in this
   epic**; fix `deno pack` `.d.ts` omission bug in `S1b` and gate every `supported` package via
   clean-dir `deno pack` `.tgz` + `npm install` + `bun install` + ESM import +
   `tsc --noEmit --strict`.
2. **`LD-2` (Node 24 HTTP):** **`srvx@^1.0.x` only** (`http2` ALPN TLS parity test included); drop
   `node-http-fast` from this epic.
3. **`LD-3` (Ant Runtime):** **Experimental** nightly non-required CI probe on a SHA-256
   checksum-pinned GitHub release binary, auto-install disabled, invoked as `ant ./file.ts`; omit
   `src/adapters/ant` and `--runtime ant-edge` until all 4 Promotion Gate suites pass + separate
   owner decision.
4. **`LD-4` (Node/Bun Storage/Cron Fail-Closed):** Preserve Deno's local KV/cron defaults; **fail
   closed** on Node 24 & Bun 1.4 (`getKv()`, `createQueue()`, `createCron()`, `healthChecks.kv()`)
   unless configured with a durable backend (`REDIS_URL` / Postgres / AMQP) or explicit dev/test
   `{ allowInMemory: true }`.
5. **Backwards-Compatible `0.0.x` Surface (`S4a`–`S4e`):** Keep legacy root Deno exports untouched
   (`DenoKvAdapter`, `getRawKv`, `symbol` in `KvKeyPart`, erasable `type P = QueueProvider.Redis`,
   Unix `Addr.path`) marked `@deprecated{removal: 0.2}` -> `0.2.0`; add `./portable` entrypoints
   with `0` `deno doc --json` leaks and test dual legacy+portable compile fixtures.
6. **Doctrine & Clean-Room Gates:** Primary Archetype 2 (`src/adapters/{deno,node,bun}/`, zero
   `drivers/`) with Archetype 3 lifecycle state machine
   (`idle->starting->running->draining->stopped|failed`), partial-start cleanup, idempotent
   `stop()`, cancellation, diagnostics, `./fs-sync`, `openFile()` `RuntimeFileHandle`,
   `createPortableFetch`, `PortableTestRegistrar`, F-5 `<= 12` root / `<= 20` `./fs` / `<= 15` other
   subpath exports, hard-failing F-1 (`<= 500`) & F-16 (`<= 12` children / depth `<= 4`; non-root
   subpaths in `src/entrypoints/*.ts`), real `deno publish --dry-run` (NEVER `--no-dry-run`),
   `deno task doc:lint --root packages/runtime` (no `--`), zero `as` casts, `deno why`
   zero-`@ltgc/*` gate, and excluding `fly-leaf-src/` from briefs.
7. **Ordered Slice Table (`<= 29` files/PR, strictly `< 30` files across ALL `S1a`–`S8`):**
   - `S1a-1` (`27` exact: `25` source/doctrine/lock/test/shard + `2` export carriers): Core +
     `src/entrypoints/{detect,env,process,capabilities}.ts` + `adapters/{deno,node,bun}/core.ts`
     (`"license": "Apache-2.0"`, zero per-pkg `LICENSE`; NO duplicate root `deno.json` edit since
     `"packages/*"` already discovers `packages/runtime`; root children = `4 <= 12` `F-16`) + root
     `deno.lock` + `packages/fresh-ui/deno.lock` + doctrine `06`/`10` (`38 -> 39`) + all `5`
     workspace-count test files (`check-doctrine-docs_test.ts`, `check-doctrine_test.ts`,
     `check-root-coverage_test.ts`, `jsdoc-example-compiler_test.ts`, `snippet-compiler_test.ts`) +
     `ci-test-shards.json` + `agent-docs.generated.ts` + `export-surface-corpus.generated.ts`
     (`deps:check` & `--cwd packages/fresh-ui check`; NO `publish:readiness` yet).
   - `S1a-2` (`15` exact: `11` docs/CLI/test + `4` doc/provenance carriers): Runtime ref docs
     (`reference/runtime/index.md`, `xref.ts`, `check-exports-drift.ts`), `publish:readiness` gate,
     `4` carriers, AND all `8` CLI scaffold workspace-package & resolver files registering
     `packages/runtime` in `SCAFFOLD_WORKSPACE_PACKAGES` + ONLY `S1a-1`'s existing subpaths
     (`scaffold-workspace-packages.ts`, `scaffold-packages.ts`, `jsr-specifiers.ts`,
     `import-resolver.ts`, `local-import-resolver.ts`, `packages-copier_test.ts`,
     `jsr-import-resolver{,_test}.ts`) landed before `S5a-1` so local scaffolds never fail on
     unpublished `@netscript/runtime`.
   - `S1b` (`25` exact, `<= 29` w/ root `srvx` catalog, `snippet-compiler_test.ts` & locks): `20`
     source/docs/test (`src/entrypoints/{fs,fs-sync,http,net,watch,testing}.ts`, `./fs` incl.
     `link`/`lstat`/`chmod`/`realPath`/`writeTextFile({ createNew, mode })`,
     `portable-test-registrar.ts`, HTTP/2 ALPN TLS, first `deno pack` Node/Bun clean-dir smoke) +
     `5` shared carriers (+ conditional root `deno.json`,
     `.llm/tools/docs/snippet-compiler_test.ts:23,40` `42 -> 43`, `deno.lock`, &
     `packages/fresh-ui/deno.lock`).
   - `S2a` (`23` exact): `docs/architecture/runtime-compatibility.json`, `F-20` AST+`deno doc`
     scanner + 6 cluster allowlists (`deno-boundary-allowlists/*.json`) + `baseRef` anti-cheat,
     doctrine/harness `F-20` registration, `.llm/tools/runtime/run-portable-tests.ts`,
     `.github/scripts/{ci-classify-changes.{ts,test.ts},ci-test-shards.json}` (`3` files,
     `needs_runtime_compat`), `runtime-compat.yml` (blocking `deno-2.9`/`node-24`/`bun-1.4`
     `executedTests > 0` + aggregator + experimental nightly checksum-pinned Ant probe).
   - `S2b` (`23` exact: `19` source/docs/CI/test + `4` carriers): OD1
     `docs/site/_diagrams/runtime-compatibility.mmd` ->
     `docs/site/assets/diagrams/runtime-compatibility.svg` +
     `docs/site/orchestration-runtime/{multi-runtime-matrix,index}.md` + stale-SVG &
     `pages-workflow_test.ts` + wired into `pages.yml` & `ci.yml` +
     `ARCHETYPE-{1-small-contract..5-plugin}.md`, `ref-migration-map.md`, &
     `.llm/harness/gates/README.md` (`F-19` -> `F-20`) + `4` carriers.
   - `S3a` (`<= 10`): Eliminate `3` enums + `QueueProvider` erasable companion
     (`type P = QueueProvider.Redis`) + zero-flag `node` smoke.
   - `S3b` (`<= 25`): `22` non-CLI `src/` paramProps Part 1 (`aspire`, `fresh`, `kv`, `mcp`,
     `plugin`, `plugin-sagas-core`, `prisma-adapter-mysql`).
   - `S3c` (`<= 24`): `21` non-CLI `src/` paramProps Part 2 (`queue`, `sdk`, `service`,
     `plugins/streams`, `plugins/workers`).
   - `S3d` (`<= 20`): `17` `non_cli_test` files.
   - `S3e` (`<= 26`): `24` `packages/cli/src/kernel/` files.
   - `S3f` (`<= 24`): `21` `packages/cli/src/public/` Part 1.
   - `S3g` (`<= 24`): `20` `packages/cli/src/public/` Part 2 + `local/` + `maintainer/`.
   - `S3h` (`<= 25`): `23` `cli_tests` files.
   - `S3i` (`<= 18`): `16` `cli_e2e` files ONLY (no root `deno.json` flip yet).
   - `S3j` (`25` exact): `24` non-`packages`/`plugins` `TS1294` files (`tools/` `3`, `docs/` `1`,
     `.llm/` `20`) + flip root `deno.json:214-224` `erasableSyntaxOnly: true` &
     `verbatimModuleSyntax: true` + `deno task check`, `gates:test`, `close-gate`,
     `registry-design-sync.test.ts`, and `contracts/examples_test.ts` green (`191` total `TS1294`
     files cleaned).
   - `S4a` (`24`), `S4b` (`21`), `S4c` (`26`), `S4d` (`22`), `S4e` (`11`): All `18` doc/default-arg
     leak members decoupled on `./portable` subpaths (`F-8`, `packages/kv/types/common.ts`, ref
     docs, `5` shared doc/export/MCP carriers, dual compile/regression fixtures, plus
     `netscript-web-runtime-closure_test.ts:79-88` in `S4a` & `S4c` and
     `workers/tests/public/type-refs_test.ts:30-47,85-98` in `S4d`).
   - `S5a-1` (`<= 22`), `S5a-2` (`<= 14`), `S5b` (`<= 21`), `S5c` (`<= 23`), `S5d` (`<= 28`): `71`
     deployed foundation files (incl. `deno.json` `@netscript/runtime` additions + portable tests +
     allowlist JSON) across `deno-2.9`, `node-24`, `bun-1.4` (`LD-4` fail-closed tests + `database`
     runtime + `fresh`).
   - `S6a-1` (`<= 15`), `S6a-2` (`<= 18`), `S6b` (`<= 17`), `S6c-1` (`<= 14`), `S6c-2` (`<= 15`),
     `S6d` (`<= 16`), `S6e` (`<= 16`): `79` plugin-core / deployed-plugin / MCP files (incl.
     `deno.json` + tests + allowlist) + `5` non-KV `adapter/resources` emitters in `S7a-4` + `53`
     classified non-migrated / `LD-4` starter files (`71+79+5 = 155` migrated + `53` classified =
     `208` total).
   - `S7a-1` (`11` exact; Deps: `S1b`, `S6e`): Post-`S1b` subpath resolver additions
     (`@netscript/runtime/{fs,fs-sync,http,net,watch,testing}` in `scaffold-packages.ts`,
     `import-resolver.ts`, `local-import-resolver.ts`, `jsr-import-resolver{,_test}.ts`) +
     `templates/workspace/{deno-json.ts,generators_test.ts}` (register `@netscript/runtime` +
     `{env,fs,process,detect}` in `<projectRoot>/deno.json`) + `browser-auth-reconciler{,_test}.ts`
     (no `importMode` param; guard against JSR injection when `./packages/runtime` is in
     `deno.workspace`) + `auth/bff.ts.template` + `embedded.generated.ts`.
   - `S7a-2` (`14` exact; Deps: `S7a-1`): `6` `app/*` runtime `.template` files +
     `generate-app-deno-json.ts` +
     `.llm/tools/fitness/check-scaffold-provider-boundary.ts:73-84,109-126`
     - `5` app/writer tests (`app/generators-config_test.ts`, `app/route-templates_test.ts:509-516`,
       `writers/workspace-capabilities_test.ts:15-35,229-249`,
       `writers/workspace-pages_test.ts:138-152`, `writers/scaffold-health_test.ts:19-37,120-136`) +
       `embedded.generated.ts`.
   - `S7a-3` (`19` exact; Deps: `S7a-2`): remaining `9` deployed `.template` assets + `3` resource
     `deno.json` generators (`service`, `plugins`, `database:124-140` emitting BOTH
     `@netscript/runtime/env` AND `@netscript/runtime/fs`) + `6` test suites
     (`service/generators_test.ts`, `adapters/service/scaffolder_test.ts:69-70`,
     `adapters/service/record-activity_test.ts:126-130`, `adapters/plugin/scaffolder_test.ts`,
     `database/generators_test.ts`, `database/postgres-normalizer_test.ts:35-68`) +
     `embedded.generated.ts` (`6` classified authoring/test `.template` files).
   - `S7a-4` (`14` exact; Deps: `S7a-3`): `5` non-KV plugin resource emitters
     (`{workers,sagas,triggers}/.../glue/runtime.stub.ts`,
     `workers/.../sample-health-check.stub.ts`, `ai/.../mcp-server.ts`) +
     `workspace-mutator.ts:77-310,447-486` (`!isLocalSourceProject`-gated `@netscript/runtime` bare
     alias + `@netscript/runtime*` exclusion in local-source mode + preserving existing `file:`/`./`
     `useLocalWorkspaceImports` overrides at `:480-486`) +
     `workspace-mutator_test.ts:950-1060,1148-1296` + `mcp-commands.test.ts:32` +
     `generated-saga-health_test.ts` + `generated-jobs_test.ts` + `4`
     `plugins/{ai,workers,sagas,triggers}/.../resources.test.ts` (`webhook-delivery.stub.ts` &
     `thread-store.stub.ts` classified under `LD-4`; `kv-only-plugins_test.ts` +
     `deno task --cwd packages/cli test` gated).
   - `S7b` (`9` exact itemized; Deps: `S7a-4`): `4` showcase AI templates (`stream-secret`,
     `streams-host`, `provider`, `runtime` `:17-19,48` FS only; `Deno.openKv` / `thread-store` /
     `scenarios` classified under `LD-4`) + `2` active TS generators (`generate-database-seed.ts`,
     `generate-engine-mod.ts`; `generate-register-*` verified `0`-hit) +
     `sample-records_test.ts:70-81` + `database/generators_test.ts:253-254` +
     `embedded.generated.ts` (`14` classified authoring/test TS files) +
     `deno task e2e:cli run scaffold.runtime --cleanup --format pretty`.
   - `S7c` (`<= 18`): `--runtime deno | node-24 | bun-1.4` over Fresh 3 `.output/` + standalone
     `.output/` HTTP/health/RPC/SIGTERM smoke.
   - `S8` (`<= 18`): Clean-dir `deno pack` + `npm`/`bun` + `tsc --strict` closure across ALL
     `supported` packages (`LD-1`), `jsr-package-settings.json`, OD1 matrix + ordered carrier
     checks + `arch:check` + nightly experimental Ant telemetry (`LD-3`; zero `node-http-fast` per
     `LD-2`).
