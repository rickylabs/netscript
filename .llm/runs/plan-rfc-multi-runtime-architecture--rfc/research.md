# Research — `plan-rfc-multi-runtime-architecture--rfc`

## Re-baseline (`origin/main` @ `65652e201`)

- **Audit Snapshot:** Programmatic TypeScript compiler AST walker + `deno doc --json` sweep executed
  inside `/home/agent/projects/netscript/worktrees/rfc-multi-runtime-architecture` at
  **`65652e201`** (artifacts saved in `/tmp/ts65652e_audit.json` & `/tmp/doc_leaks_65652e.json`),
  reconciled against Spike Lane 7 (`fly-leaf-ant`) and sibling Fresh 3 RFC
  (`rfcs/0000-fresh3-unified-web-runtime.md` on branch `docs/rfc-fresh3-web-runtime`).

---

## Findings (`origin/main` @ `65652e201`)

### 1. Workspace Topology & Non-Erasable Syntax Audit (`191` Total Files: `167` in `packages/`+`plugins/` + `24` Non-Package/Plugin, `0` `TS1484`)

- **Members & Files:** `39` workspace members (`32` `packages/*`, `6` `plugins/*`, `1`
  `packages/cli/e2e`; `37` publishable), **`4,614` total `.ts`/`.tsx` files**, **`1,327` `Deno.test`
  files**.
- **Compiler Flags:** Root `deno.json` enables `isolatedDeclarations: true` and lint rules
  `no-process-global` / `no-node-globals` (`deno.json:238-239`), setting neither
  `erasableSyntaxOnly` nor `verbatimModuleSyntax`. Node `24.20.0` rejects `enum` by default and
  executes `enum` ONLY with `--experimental-transform-types`; NetScript targets **zero-flag** native
  strip-only (`0` `TS1294`, `0` `TS1484`).
- **Measured `TS1484` (`verbatimModuleSyntax`):** **`0`** violations workspace-wide.
- **Measured `TS1294` (`191` files total across workspace):**
  - `packages/` + `plugins/` (`167` files / `284` diagnostics across `8` buckets):
    - `non_cli_src`: **`46` files** (`3` enums [`mysql-adapter/src/conversion.ts:15`,
      `queue/ports/options.ts:14`, `queue/ports/errors.ts:12`] + `43` param-prop files / `97`
      diagnostics across `52` constructors; `0` runtime namespaces).
    - `non_cli_test`: **`17` files** (`35` diagnostics).
    - `cli_kernel`: **`24` files** (`44` diagnostics).
    - `cli_public`: **`39` files** (`50` diagnostics).
    - `cli_maint`: **`1` file** (`create-maintainer-cli.ts`).
    - `cli_local`: **`1` file** (`create-local-contributor-cli.ts`).
    - `cli_tests`: **`23` files** (`29` diagnostics).
    - `cli_e2e`: **`16` files** (`24` diagnostics).
  - Non-`packages`/`plugins` (`24` files across `tools/`, `docs/`, `.llm/` — `S3j`): `tools/` (`3`),
    `docs/` (`1`: `docs/site/reference/contracts/examples_test.ts`), `.llm/` (`20`), including `21`
    files (`33` diagnostics) in the import closure of CI shards & `tools/design-sync/`.

### 2. Non-CLI `Deno.*` TS-AST & Plugin Resource Emitter Audit (`201` AST + `7` Plugin Resource Emitters = `208` Files; `0` `Deno.dlopen`)

Includes executable template interpolations (`generated-jobs.ts:170` `${Deno.cwd()}`), excludes
properties named `.Deno` (`deploy-config-resolvers.ts:58`), and reconciles all `7` string-emitting
`plugins/*/src/adapter/resources/**` files (`R7-B5`):

- **Migrated Runtime, Core Library & Plugin Resource Subset (`155` files: `150` across
  `S5a-1`–`S6e` + `5` in `S7a-4`):**
  - `S5a-1` (`13` src + `4` `deno.json` + `4` tests + `1` allowlist <= `22`): `config` (`4`),
    `logger` (`2`), `telemetry` (`5`), `runtime-config` (`2`).
  - `S5a-2` (`5` src + `4` `deno.json` + `4` tests + `1` allowlist <= `14`): `ai` (`1`),
    `aspire/config.ts` (`1`), `directory-ldap` (`1`), `auth-kv-oauth` (`2`).
  - `S5b` (`16` src + `2` `deno.json` + `2` tests + `1` allowlist <= `21`): `service` (`12` incl.
    `installation-secret.ts:112`, `service-listener.ts:116`, `service-cors.ts:29`, `health.ts:240`,
    `database-connectivity.ts`) + `sdk` (`4`).
  - `S5c` (`16` src + `3` `deno.json` + `3` tests + `1` allowlist <= `23`): `watchers` (`6`) + `kv`
    (`8`) + `cron` (`2`) (isolating `deno-kv.adapter.ts` & `cron/adapters/deno.adapter.ts` in driver
    exemptions while migrating `auto-detect.ts:166` / `cron/mod.ts` with `LD-4` fail-closed guards).
  - `S5d` (`21` src + `3` `deno.json` + `3` tests + `1` allowlist <= `28`): `queue` (`9`) +
    `database` deployed (`6`: `mssql.adapter.ts:293`, `mysql.adapter.ts`, `sql-json.extension.ts`,
    `mod.ts`, `prisma-tracing.ts`, `testing/mock-database.ts`) + `fresh` (`6`).
  - `S6a-1` (`11` src + `1` `deno.json` + `2` tests + `1` allowlist <= `15`): `plugin` (`11` incl.
    `project-files.ts`, `run-child-health-process.ts`, `test_fixtures.ts`).
  - `S6a-2` (`9` src + `4` `deno.json` + `4` tests + `1` allowlist <= `18`): `plugin-directory-core`
    (`1`), `plugin-sagas-core` (`1`), `plugin-streams-core` (`3`), `plugin-triggers-core` (`4`).
  - `S6b` (`14` src + `1` `deno.json` + `1` test + `1` allowlist <= `17`): `plugin-workers-core`
    (`14`, incl. `EnvironmentReader` at `command-spec.ts:16`).
  - `S6c-1` (`9` src + `2` `deno.json` + `2` tests + `1` allowlist <= `14`): `plugins/auth` (`4`),
    `plugins/sagas` runtime (`5`).
  - `S6c-2` (`10` src + `2` `deno.json` + `2` tests + `1` allowlist <= `15`): `plugins/streams`
    services (`4`), `plugins/triggers` jobs/runtime (`6`).
  - `S6d` (`13` src + `1` `deno.json` + `1` test + `1` allowlist <= `16`): `plugins/workers`
    deployed runtime + worker test utils (`13`).
  - `S6e` (`13` src + `1` `deno.json` + `1` test + `1` allowlist <= `16`): `packages/mcp` runtime
    (`13` incl. `cli.ts`, `telemetry-query-adapter.ts:73`).
  - `S7a-4` (`5` non-KV `plugins/*/src/adapter/resources/**` emitters +
    `workspace-mutator{,_test}.ts`
    - `6` plugin/command tests = `14` exact files):
      `plugins/{workers,sagas,triggers}/src/adapter/resources/glue/runtime.stub.ts` (`3`),
      `plugins/workers/src/adapter/resources/job/sample-health-check.stub.ts`, and
      `plugins/ai/src/adapter/resources/mcp-server/mcp-server.ts`.
- **Classified Non-Migrated Tooling / Authoring / E2E / Script / Example & `LD-4` KV Starter Subset
  (`53` files = `51` AST + `2` `LD-4` plugin KV stubs):** `bench` (`10`), `fresh-ui/scripts` (`8`),
  `database/scripts` (`5`), `prisma-adapter-mysql/examples` (`1`), `mcp/benchmarks` (`1`),
  `plugins/ai` (`4`), `plugins/auth/scaffold.ts` (`1`), `plugins/sagas` `cli`/`e2e` (`4`),
  `plugins/streams` `cli`/`e2e` (`8`), `plugins/triggers/cli` (`3`), `plugins/workers` `cli`/`e2e`
  (`6`), plus `2` opt-in single-host Deno-KV starter stubs classified under `LD-4`
  (`plugins/workers/src/adapter/resources/job/webhook-delivery.stub.ts:200,213,218` keeping
  `webhook-delivery.test.ts:182` green;
  `plugins/ai/src/adapter/resources/thread-store/thread-store.stub.ts:27-28`). Total =
  **`155 + 53 = 208` files** (zero orphaned files).

### 3. Public `deno doc --json` Leaks (`18` Members: `30` Type-Ref/Query + `2` Default Args)

- **`30` Type-Ref/Type-Query Entries across `16` Members:** `@netscript/{auth-kv-oauth,auth-workos}`
  (`KvKey`), `@netscript/fresh` (`App`, `NetScriptChatStreamProxyHandler`), `@netscript/kv`
  (`DenoKvAdapter`, `KvKey`, `getRawKv`), `plugin-auth` (`ServiceEnvironment`), `plugin-sagas`
  (`RunSagaRunnerOptions`), `plugin-sagas-core` (`KvKey`), `plugin-streams` (`ServiceEnvironment`),
  `plugin-streams-core` (`StreamProxyMountContext`, `StreamProxyRequestContext`),
  `plugin-triggers-core` (`KvKey`, `DenoKvTriggerEventStoreDouble`), `plugin-workers`
  (`ServiceEnvironment`), `plugin-workers-core` (`RuntimeCommandBuildContext`, `KvKey`), `queue`
  (`DenoKvAdapter*`, `KvDeadLetterStore*`, `KvKey`), `sdk` (`CacheQuery`, `CacheKey`), `service`
  (`KvKey`, `ServiceEnvironment`, `ShutdownContext`, `StreamProxyMountContext`), `watchers`
  (`NativeStrategy`).
- **`2` Public Default-Argument Leaks across `2` Members:** `@netscript/mcp` `./cli`
  (`resolveDocsRoot(default=[Deno.args])`) and `@netscript/plugin` `./adapter`
  (`runPluginScaffoldCli(default=[Deno.args])`).
- **Separated Non-Public/Prose Citations:** `RunPrismaWithRetryOptions`
  (`@netscript/database/scripts`, JSDoc prose only) and `NativeStrategy.mapEvents` (private field).

### 4. Scaffold Templates & String Generators (`27` `.template` + `16` Active `kernel/templates/**` TS Files)

- **`27` of `178` `.template` files (`109` hits, `25` `Deno.env`):** `16` deployed templates
  (`S7a-1`–`S7a-3`), `4` showcase AI FS/env templates (`S7b`), `1` `LD-4` Deno-KV starter template
  (`showcase/ai/server/thread-store.ts.template:5-10`, plus `Deno.openKv` in
  `runtime.ts.template:49,64,80` and `scenarios.ts.template:21,43`), and `6` authoring/test/setup
  templates (`aspire/helpers/run-tool`, `database/scripts/generate-zod`,
  `generated/database/generate-prisma-config-1`,
  `service/{application/entity.memory_test,domain/entity_test}`, `showcase/setup`).
- **`16` active `Deno.*`-emitting `packages/cli/src/kernel/templates/**` TS files (`108` emitted
  string `Deno.*` hits):** `2` deployed runtime generators (`S7b`: `generate-database-seed.ts`,
  `generate-engine-mod.ts`) + `4` workspace task generators + `10` `*_test.ts` files (`14`
  authoring/test TS files; `generate-register-infrastructure.ts:236,239` [comments only] and
  `generate-register-plugins.ts:95` [`.Deno.WatchMode` property read only] are verified `0`-hit and
  excluded from `S7b`).

### 5. Doctrine, Packaging & Runtime Conformance Verification

- **Archetype (`06-archetypes.md:41-77` & `F-11`):** Primary **Archetype 2 — Integration**
  (`src/adapters/{deno,node,bun}/`, NO `drivers/`, NO `adapters/ant/`) + **Archetype 3** lifecycle
  state (`idle->starting->running->draining->stopped|failed`), cleanup, idempotent `stop()`,
  cancellation, and diagnostics; reuses `EnvironmentReader`, `ServiceUrlEnvironmentSources`,
  `FileSystemPort`, `ProcessPort`, `ServiceEnvironment`.
- **`deno pack` & `F-5`/`F-6`/`F-7`:** `audit-jsr-package.ts --no-dry-run` skips slow-types
  (`line 325`); `doc:lint` takes `--root <pkg>` without `--`; `F-7` is external JSR doc score;
  `F-1`/`F-16` require hard-failing tests; `@netscript/service` `deno pack` omitted `36` `.d.ts`
  modules requiring `S1b` repair + clean-temp-dir `npm`/`bun` + `tsc --strict` CI gate.
- **Spike Lane 7 (`REPORT.md:136-142`):** Both `deno-native` (`10,991` ev/s) AND `deno-flyleaf`
  (`7,622` ev/s) measured **`41.1` MiB/1k** SSE memory; Ant (`17.0.2f2c03cb.0` GitHub release,
  `ant ./file.ts`) failed ALS across both `Promise.resolve()` and `setTimeout`.

---

## Exact `65652e201` Per-File Allocation Appendix

### A. `TS1294` Slices (`S3a`–`S3j` = `191` Exact Files, Zero Unplanned Files)

- **`S3a (enums, 3)`:** `packages/prisma-adapter-mysql/src/conversion.ts`,
  `packages/queue/ports/errors.ts`, `packages/queue/ports/options.ts`
- **`S3b (non-CLI src 1, 22)`:** `packages/aspire/src/domain/errors.ts`,
  `packages/fresh/src/application/builders/define-page/search-params.ts`,
  `packages/fresh/src/runtime/navigation/coordinator.ts`, `packages/kv/adapters/deno-kv.adapter.ts`,
  `packages/kv/adapters/redis/connection.ts`, `packages/kv/adapters/redis/watch-subscriptions.ts`,
  `packages/kv/application/errors.ts`, `packages/kv/application/lazy-kv.ts`,
  `packages/mcp/src/application/runner/truncation.ts`,
  `packages/mcp/src/application/service-endpoint-directory.ts`,
  `packages/mcp/src/infrastructure/aspire-doctor-family.ts`,
  `packages/mcp/src/infrastructure/plugin-doctor-family.ts`,
  `packages/mcp/src/infrastructure/project-wiring-doctor-family.ts`,
  `packages/mcp/src/infrastructure/spawn-command-executor.ts`,
  `packages/mcp/src/infrastructure/telemetry/dashboard-telemetry-api.ts`,
  `packages/plugin-sagas-core/src/adapters/kv-saga-event-feed.ts`,
  `packages/plugin-sagas-core/src/telemetry/otel-saga-telemetry.ts`,
  `packages/plugin-sagas-core/src/transports/list-transport-subscription.ts`,
  `packages/plugin-sagas-core/src/transports/redis-transport-subscription.ts`,
  `packages/plugin/src/domain/errors.ts`, `packages/plugin/src/sdk/discovery/manifest-resolver.ts`,
  `packages/prisma-adapter-mysql/src/adapter.ts`
- **`S3c (non-CLI src 2, 21)`:** `packages/queue/adapters/_kv-queue/connection.ts`,
  `packages/queue/adapters/_kv-queue/routes.ts`,
  `packages/queue/adapters/_kv-queue/undelivered-recovery.ts`,
  `packages/queue/adapters/_redis-delayed-runtime.ts`,
  `packages/queue/adapters/_redis-delayed-script.ts`,
  `packages/queue/adapters/_redis-lease-connection.ts`, `packages/queue/adapters/_redis-lease.ts`,
  `packages/queue/adapters/_redis-listener.ts`, `packages/queue/adapters/amqp.adapter.ts`,
  `packages/queue/adapters/redis.adapter.ts`, `packages/queue/internal/parallel-queue.ts`,
  `packages/sdk/src/client/stream-source/application/fetch-stream-source.ts`,
  `packages/sdk/src/client/stream-source/internal/replay-buffer.ts`,
  `packages/sdk/src/client/stream-source/internal/sse-parser.ts`,
  `packages/service/src/commands/application/create-command-executor.ts`,
  `plugins/streams/services/src/bounded-segment-log.ts`,
  `plugins/streams/services/src/sliding-stream-access.ts`,
  `plugins/streams/src/aspire/streams-contribution.ts`, `plugins/streams/src/cli/streams-cli.ts`,
  `plugins/workers/src/runtime/settlement-persistence.ts`,
  `plugins/workers/worker/delivery-lease.ts`
- **`S3d (non-CLI test, 17)`:** `packages/aspire/tests/runtime/contribution-registry_test.ts`,
  `packages/bench/tests/deno-http_test.ts`,
  `packages/fresh-ui/tests/desktop/desktop-chrome.test.ts`,
  `packages/fresh/src/runtime/navigation/coordinator_test.ts`,
  `packages/mcp/tests/telemetry-fixtures.ts`,
  `packages/plugin-auth-core/src/telemetry/telemetry_test.ts`,
  `packages/plugin-sagas-core/tests/runtime/saga-scheduler_test.ts`,
  `packages/plugin-sagas-core/tests/telemetry/saga-engine-spans_test.ts`,
  `packages/queue/tests/_fixtures/redis-lease-harness.ts`,
  `packages/queue/tests/_fixtures/redis-lease-proxy.ts`,
  `packages/sdk/tests/streams/fetch-stream-event-source_test.ts`,
  `plugins/auth/tests/services/auth-service_test.ts`,
  `plugins/auth/tests/services/signout-ownership-http_test.ts`,
  `plugins/auth/tests/streams/streams_test.ts`,
  `plugins/sagas/tests/services/event-feed-http_test.ts`,
  `plugins/workers/tests/settlement-receipt-scope_test.ts`,
  `plugins/workers/worker/job-dispatcher_test.ts`
- **`S3e (CLI kernel, 24)`:** `packages/cli/src/kernel/adapters/aspire/apphost-doctor-inspector.ts`,
  `packages/cli/src/kernel/adapters/aspire/docker-topology-inspector.ts`,
  `packages/cli/src/kernel/adapters/config/runtime-config/deno-runtime-config-store.ts`,
  `packages/cli/src/kernel/adapters/contracts/version-registry.ts`,
  `packages/cli/src/kernel/adapters/contracts/workspace-resolver.ts`,
  `packages/cli/src/kernel/adapters/database/operations/workspace-task-runner.ts`,
  `packages/cli/src/kernel/adapters/database/scaffolder.ts`,
  `packages/cli/src/kernel/adapters/database/workspace-mutator.ts`,
  `packages/cli/src/kernel/adapters/database/workspace-resolver.ts`,
  `packages/cli/src/kernel/adapters/plugin/registry-scaffolder.ts`,
  `packages/cli/src/kernel/adapters/plugin/scaffolder.ts`,
  `packages/cli/src/kernel/adapters/plugin/workspace-mutator.ts`,
  `packages/cli/src/kernel/adapters/runtime/process/deno-generated-source-formatter.ts`,
  `packages/cli/src/kernel/adapters/scaffold/scaffolder.ts`,
  `packages/cli/src/kernel/adapters/scaffold/template-adapter.ts`,
  `packages/cli/src/kernel/adapters/service/client-scaffolder.ts`,
  `packages/cli/src/kernel/adapters/service/port-allocator.ts`,
  `packages/cli/src/kernel/adapters/service/scaffolder.ts`,
  `packages/cli/src/kernel/adapters/service/workspace-resolver.ts`,
  `packages/cli/src/kernel/adapters/ui/fetch-ui-registry.ts`,
  `packages/cli/src/kernel/application/ui/v2/install-registry.ts`,
  `packages/cli/src/kernel/domain/errors.ts`,
  `packages/cli/src/kernel/presentation/output/renderers/human-output-renderer.ts`,
  `packages/cli/src/kernel/presentation/output/renderers/json-output-renderer.ts`
- **`S3f (CLI public 1, 21)`:** `packages/cli/src/public/features/agent/mcp/cli-mcp-adapters.ts`,
  `packages/cli/src/public/features/db/add/add-db-command.ts`,
  `packages/cli/src/public/features/db/add/add-db.ts`,
  `packages/cli/src/public/features/db/init/init-db-command.ts`,
  `packages/cli/src/public/features/db/migrate/migrate-db-command.ts`,
  `packages/cli/src/public/features/db/operations/db-operation-command.ts`,
  `packages/cli/src/public/features/deploy/build/build-deploy-command.ts`,
  `packages/cli/src/public/features/deploy/build/build-deploy.ts`,
  `packages/cli/src/public/features/deploy/install/install-deploy-command.ts`,
  `packages/cli/src/public/features/deploy/install/install-service-deploy.ts`,
  `packages/cli/src/public/features/deploy/target/desktop/package/desktop-package-contract.ts`,
  `packages/cli/src/public/features/deploy/target/desktop/release/native-release-contract.ts`,
  `packages/cli/src/public/features/deploy/target/desktop/release/release-store.ts`,
  `packages/cli/src/public/features/deploy/uninstall/uninstall-deploy-command.ts`,
  `packages/cli/src/public/features/deploy/uninstall/uninstall-service-deploy.ts`,
  `packages/cli/src/public/features/plugins/ai/ai-plugin-command.ts`,
  `packages/cli/src/public/features/plugins/auth/auth-session-client.ts`,
  `packages/cli/src/public/features/plugins/dispatch/plugin-verb-command.ts`,
  `packages/cli/src/public/features/plugins/doctor/jsr-export-map-loader-port.ts`,
  `packages/cli/src/public/features/plugins/host/host-plugin-command.ts`,
  `packages/cli/src/public/features/plugins/host/plugin-loader.ts`
- **`S3g (CLI public 2 + local + maint, 20)`:**
  `packages/cli/src/local/composition/create-local-contributor-cli.ts`,
  `packages/cli/src/maintainer/composition/create-maintainer-cli.ts`,
  `packages/cli/src/public/adapters/agent/deno-agent-docs-generator.ts`,
  `packages/cli/src/public/adapters/packaged-deployment-bootstrap.ts`,
  `packages/cli/src/public/adapters/servy-os-service.ts`,
  `packages/cli/src/public/adapters/systemd-os-service.ts`,
  `packages/cli/src/public/composition/create-public-cli.ts`,
  `packages/cli/src/public/features/generate/aspire/generate-aspire.ts`,
  `packages/cli/src/public/features/generate/plugins/generate-installed-plugin-registries.ts`,
  `packages/cli/src/public/features/generate/plugins/generate-plugin-registries-command.ts`,
  `packages/cli/src/public/features/generate/resource/generate-resource-command.ts`,
  `packages/cli/src/public/features/generate/resource/generate-resource.ts`,
  `packages/cli/src/public/features/generate/routes/generate-routes-command.ts`,
  `packages/cli/src/public/features/generate/runtime-schemas/generate-runtime-schemas-command.ts`,
  `packages/cli/src/public/features/generate/runtime-schemas/generate-runtime-schemas.ts`,
  `packages/cli/src/public/features/ui/migrate/migrate-ui-command.ts`,
  `packages/cli/src/public/features/ui/migrate/migrate-ui-variants-use-case.ts`,
  `packages/cli/src/public/infra/jsr/fetch-jsr-plugin-validator.ts`,
  `packages/cli/src/public/infra/jsr/read-jsr-resource.ts`,
  `packages/cli/src/public/infra/jsr/verify-jsr-package-integrity.ts`
- **`S3h (CLI tests, 23)`:**
  `packages/cli/src/kernel/adapters/aspire/apphost-doctor-inspector_test.ts`,
  `packages/cli/src/kernel/adapters/aspire/docker-topology-inspector_test.ts`,
  `packages/cli/src/kernel/adapters/config/project-config-loader_test.ts`,
  `packages/cli/src/kernel/adapters/database/operations/operation-runner_test.ts`,
  `packages/cli/src/kernel/adapters/deno-deploy/deno-deploy-cli_test.ts`,
  `packages/cli/src/kernel/adapters/runtime/process/deno-generated-source-formatter_test.ts`,
  `packages/cli/src/kernel/application/scaffold/support/format-generated-files_test.ts`,
  `packages/cli/src/kernel/application/scaffold/support/post-scripts-init_test.ts`,
  `packages/cli/src/kernel/domain/deploy/activation-convention_test.ts`,
  `packages/cli/src/kernel/domain/deploy/deno-deploy-target_test.ts`,
  `packages/cli/src/kernel/domain/deploy/health-gate_test.ts`,
  `packages/cli/src/kernel/domain/deploy/rollback-convention_test.ts`,
  `packages/cli/src/kernel/domain/deploy/secrets-convention_test.ts`,
  `packages/cli/src/kernel/templates/aspire/helpers/tests/background-infrastructure-health_test.ts`,
  `packages/cli/src/kernel/templates/aspire/helpers/tests/installation-provisioning_test.ts`,
  `packages/cli/src/kernel/templates/aspire/helpers/tests/workspace-cors-support.ts`,
  `packages/cli/src/public/adapters/systemd-os-service_test.ts`,
  `packages/cli/src/public/features/deploy/target/desktop/package/package-desktop_test.ts`,
  `packages/cli/src/public/features/generate/plugins/installed-runtime-registry-generator_test.ts`,
  `packages/cli/src/public/features/plugins/dispatch/dispatch-plugin-verb_test.ts`,
  `packages/cli/src/public/features/plugins/host/plugin-loader_test.ts`,
  `packages/cli/src/public/features/plugins/install/install-plugin_test.ts`,
  `packages/cli/src/public/infra/jsr/fetch-jsr-plugin-validator_test.ts`
- **`S3i (CLI e2e, 16)`:** `packages/cli/e2e/src/adapters/commands/deno-command-adapter.ts`,
  `packages/cli/e2e/src/adapters/commands/docker-resource-cleaner.ts`,
  `packages/cli/e2e/src/adapters/reporting/composite-reporter.ts`,
  `packages/cli/e2e/src/adapters/reporting/log-file-reporter.ts`,
  `packages/cli/e2e/src/adapters/reporting/pretty-reporter.ts`,
  `packages/cli/e2e/src/adapters/reporting/report-file-reporter.ts`,
  `packages/cli/e2e/src/application/gates/command-gate.ts`,
  `packages/cli/e2e/src/application/gates/http-gate.ts`,
  `packages/cli/e2e/src/application/gates/quickstart/aspire-walk.ts`,
  `packages/cli/e2e/src/application/gates/scaffold/aspire-mcp/evaluate.ts`,
  `packages/cli/e2e/src/application/runner/suite-lease.ts`,
  `packages/cli/e2e/tests/application/gates/command-gate_test.ts`,
  `packages/cli/e2e/tests/application/gates/http-gate_test.ts`,
  `packages/cli/e2e/tests/application/gates/probe-plugin-resource_test.ts`,
  `packages/cli/e2e/tests/application/runner/suite-runner_test.ts`,
  `packages/cli/e2e/tests/presentation/quickstart-walk-suite_test.ts`
- **`S3j (non-packages/plugins TS1294 + root deno.json, 25)`:** `tools/design-sync/src/closure.ts`,
  `tools/design-sync/src/registry-source.ts`, `tools/streams-subscriber-capacity/reader.ts`,
  `docs/site/reference/contracts/examples_test.ts`,
  `.llm/tools/agentic/claude/hybrid-delegation.ts`,
  `.llm/tools/agentic/claude/hybrid-mcp-server.ts`,
  `.llm/tools/agentic/claude/hybrid-opencode-adapter.ts`,
  `.llm/tools/agentic/claude/hybrid-opencode-adapter_test.ts`,
  `.llm/tools/agentic/opencode/opencode-boundary-plugin.ts`,
  `.llm/tools/agentic/openhands/watch-openhands-verdict.ts`,
  `.llm/tools/agentic/runtime/adapters/foundation-adapter.ts`,
  `.llm/tools/agentic/runtime/adapters/local-codex-remote-adapter.ts`,
  `.llm/tools/agentic/runtime/adapters/local-sender-lease-repair-adapter.ts`,
  `.llm/tools/agentic/runtime/adapters/local-sender-ownership-adapter.ts`,
  `.llm/tools/agentic/runtime/adapters/local-state-adapter.ts`,
  `.llm/tools/agentic/runtime/cli/rollout-canary-runner_test.ts`,
  `.llm/tools/agentic/runtime/codex-remote-repair_test.ts`,
  `.llm/tools/agentic/runtime/sender-lease-repair_test.ts`, `.llm/tools/e2e/scaffold-e2e-test.ts`,
  `.llm/tools/gates/receipt-store.ts`, `.llm/tools/release/canary-label.ts`,
  `.llm/tools/validation/acceptance-evidence.ts`, `.llm/tools/validation/check-close-gate.ts`,
  `.llm/tools/validation/mirror-acceptance-evidence.ts`, `deno.json` (flip
  `erasableSyntaxOnly: true`
  - `verbatimModuleSyntax: true`)

### B. Non-CLI `Deno.*` & Plugin Resource Migration (`S5a-1`–`S6e` + `S7a-4` = `155` + Classified `53` = `208` Exact Files)

- **`S5a-1 (13)`:** `packages/config/define-config.ts`, `packages/config/env.ts`,
  `packages/config/loader.ts`, `packages/config/workspace.ts`, `packages/logger/config.ts`,
  `packages/logger/orpc-plugin.ts`, `packages/telemetry/src/adapters/otel/otel-sdk.ts`,
  `packages/telemetry/src/config/environment.ts`,
  `packages/telemetry/src/context/payload-context.ts`,
  `packages/telemetry/src/instrumentation/worker.ts`, `packages/telemetry/src/orpc/error-plugin.ts`,
  `packages/runtime-config/src/application/loader.ts`,
  `packages/runtime-config/src/application/watcher.ts` (+ `4` `deno.json`, `4` portable tests, `1`
  allowlist `01-foundation-a.json` = `<= 22`)
- **`S5a-2 (5)`:** `packages/ai/src/adapters/openrouter.adapter.ts`, `packages/aspire/config.ts`,
  `packages/directory-ldap/src/adapters/ldap-session.ts`, `packages/auth-kv-oauth/src/crypto.ts`,
  `packages/auth-kv-oauth/src/store.ts` (+ `4` `deno.json`, `4` portable tests, `1` allowlist
  `01-foundation-a.json` = `<= 14`)
- **`S5b (16)`:** `packages/service/src/auth/internal-credential/installation-secret.ts`,
  `packages/service/src/builder/service-listener.ts`,
  `packages/service/src/builder/service-shutdown.ts`,
  `packages/service/src/builder/service-stream-proxy.ts`,
  `packages/service/src/builder/stream-proxy-guard.ts`,
  `packages/service/src/builder/stream-proxy-mount.ts`,
  `packages/service/src/diagnostics/database-connectivity.ts`,
  `packages/service/src/middleware/service-cors.ts`,
  `packages/service/src/presets/define-service.ts`, `packages/service/src/primitives/handlers.ts`,
  `packages/service/src/primitives/health.ts`, `packages/service/src/types.ts`,
  `packages/sdk/src/cache/cache-query.ts`, `packages/sdk/src/discovery/kv-connection.ts`,
  `packages/sdk/src/discovery/service-url.ts`, `packages/sdk/src/ports/cache-store.ts`
- **`S5c (16)`:** `packages/watchers/src/file-watcher.ts`, `packages/watchers/src/filters/glob.ts`,
  `packages/watchers/src/fs.ts`, `packages/watchers/src/strategies/hybrid.ts`,
  `packages/watchers/src/strategies/native.ts`, `packages/watchers/src/strategies/polling.ts`,
  `packages/kv/adapters/deno-kv.adapter.ts`, `packages/kv/adapters/redis.adapter.ts`,
  `packages/kv/adapters/redis/serialization.ts`, `packages/kv/adapters/redis/types.ts`,
  `packages/kv/application/auto-detect.ts`, `packages/kv/application/shared.ts`,
  `packages/kv/src/testing/scenario.ts`, `packages/kv/types/common.ts`,
  `packages/cron/adapters/deno.adapter.ts`, `packages/cron/mod.ts`
- **`S5d (21)`:** `packages/queue/adapters/_kv-queue/connection.ts`,
  `packages/queue/adapters/_kv-queue/dispatcher.ts`, `packages/queue/adapters/_kv-queue/parked.ts`,
  `packages/queue/adapters/_kv-queue/registry.ts`,
  `packages/queue/adapters/_kv-queue/write-retry.ts`,
  `packages/queue/adapters/_redis-lease-state.ts`, `packages/queue/adapters/deno-kv.adapter.ts`,
  `packages/queue/adapters/kv-dead-letter-store.ts`, `packages/queue/factory/create-queue.ts`,
  `packages/database/adapters/mssql.adapter.ts`, `packages/database/adapters/mysql.adapter.ts`,
  `packages/database/extensions/sql-json.extension.ts`, `packages/database/mod.ts`,
  `packages/database/prisma-tracing.ts`, `packages/database/testing/mock-database.ts`,
  `packages/fresh/src/application/route/manifest.ts`, `packages/fresh/src/application/vite/vite.ts`,
  `packages/fresh/src/internal/authorized-chat-stream-proxy.ts`,
  `packages/fresh/src/internal/chat-proxy-guard.ts`,
  `packages/fresh/src/runtime/ai/stream-proxy.ts`, `packages/fresh/src/runtime/server/sse.ts`
- **`S6a-1 (11)`:** `packages/plugin/src/adapter/defaults.ts`,
  `packages/plugin/src/adapter/scaffold-cli-runner.ts`,
  `packages/plugin/src/adapter/test_fixtures.ts`,
  `packages/plugin/src/adapters/file-child-restart-history.ts`,
  `packages/plugin/src/cli/adapters/project-files.ts`, `packages/plugin/src/diagnostics/probes.ts`,
  `packages/plugin/src/diagnostics/verify-plugin.ts`,
  `packages/plugin/src/presentation/run-child-health-process.ts`,
  `packages/plugin/src/sdk/discovery/filesystem-walker.ts`,
  `packages/plugin/src/sdk/discovery/manifest-resolver.ts`,
  `packages/plugin/src/sdk/runtime/plugin-service-context-factory.ts` (+ `1` `deno.json`, `2`
  portable tests, `1` allowlist `03-plugin-cores.json` = `<= 15`)
- **`S6a-2 (9)`:** `packages/plugin-directory-core/src/testing/conformance.ts`,
  `packages/plugin-sagas-core/src/stores/kv-saga-store.ts`,
  `packages/plugin-streams-core/src/application/proxy/credentials.ts`,
  `packages/plugin-streams-core/src/application/stream-url-resolver.ts`,
  `packages/plugin-streams-core/src/domain/stream-proxy-contract.ts`,
  `packages/plugin-triggers-core/src/adapters/watchers-file-watcher-adapter.ts`,
  `packages/plugin-triggers-core/src/runtime/create-webhook-test-delivery.ts`,
  `packages/plugin-triggers-core/src/stores/kv-trigger-runtime-stores.ts`,
  `packages/plugin-triggers-core/src/testing/deno-kv-trigger-event-store-double.ts` (+ `4`
  `deno.json`, `4` tests, `1` allowlist `03-plugin-cores.json` = `<= 18`)
- **`S6b (14)`:** `packages/plugin-workers-core/src/domain/job-spec.ts`,
  `packages/plugin-workers-core/src/executor/adapters/argv-builder.ts`,
  `packages/plugin-workers-core/src/executor/adapters/cmd-runtime-adapter.ts`,
  `packages/plugin-workers-core/src/executor/adapters/command-spec.ts`,
  `packages/plugin-workers-core/src/executor/adapters/dax-process-runner.ts`,
  `packages/plugin-workers-core/src/executor/adapters/deno-runtime-adapter.ts`,
  `packages/plugin-workers-core/src/executor/adapters/dotnet-runtime-adapter.ts`,
  `packages/plugin-workers-core/src/executor/adapters/executable-runtime-adapter.ts`,
  `packages/plugin-workers-core/src/executor/adapters/path-resolution.ts`,
  `packages/plugin-workers-core/src/executor/adapters/powershell-runtime-adapter.ts`,
  `packages/plugin-workers-core/src/executor/adapters/python-runtime-adapter.ts`,
  `packages/plugin-workers-core/src/executor/adapters/shell-runtime-adapter.ts`,
  `packages/plugin-workers-core/src/executor/process-tree.ts`,
  `packages/plugin-workers-core/src/stores/kv-worker-idempotency-markers.ts`
- **`S6c-1 (9)`:** `plugins/auth/services/src/backend-registry.ts`,
  `plugins/auth/services/src/init.ts`, `plugins/auth/services/src/main.ts`,
  `plugins/auth/streams/producer.ts`, `plugins/sagas/services/src/main.ts`,
  `plugins/sagas/src/runtime/project-registry-module.ts`,
  `plugins/sagas/src/runtime/saga-endpoint-resolver.ts`,
  `plugins/sagas/src/runtime/saga-publisher.ts`, `plugins/sagas/src/runtime/saga-runner.ts` (+ `2`
  `deno.json`, `2` tests, `1` allowlist `04-plugins-runtime.json` = `<= 14`)
- **`S6c-2 (10)`:** `plugins/streams/services/src/bounded-file-store.ts`,
  `plugins/streams/services/src/durability.ts`, `plugins/streams/services/src/proxy.ts`,
  `plugins/streams/services/src/service.ts`, `plugins/triggers/jobs/file-import.ts`,
  `plugins/triggers/jobs/file-relay.ts`, `plugins/triggers/jobs/staged-cleanup.ts`,
  `plugins/triggers/services/src/main.ts`,
  `plugins/triggers/src/runtime/project-trigger-registry.ts`,
  `plugins/triggers/src/runtime/trigger-processor.ts` (+ `2` `deno.json`, `2` tests, `1` allowlist
  `04-plugins-runtime.json` = `<= 15`)
- **`S6d (13)`:** `plugins/workers/bin/runtime.ts`, `plugins/workers/jobs/health-check.ts`,
  `plugins/workers/services/src/main.ts`, `plugins/workers/services/src/service-runtime.ts`,
  `plugins/workers/services/src/service.ts`, `plugins/workers/src/runtime/concurrency.ts`,
  `plugins/workers/src/runtime/generated-jobs.ts`, `plugins/workers/src/runtime/seed-sample.ts`,
  `plugins/workers/src/runtime/settlement-retry.ts`, `plugins/workers/test-api.ts`,
  `plugins/workers/worker/job-execution.ts`,
  `plugins/workers/worker/test_utils/redis-worker-crash.ts`,
  `plugins/workers/worker/test_utils/redis-worker-task.ts` (+ `1` `deno.json`, `1` test, `1`
  allowlist `04-plugins-runtime.json` = `<= 16`)
- **`S6e (13)`:** `packages/mcp/cli.ts`, `packages/mcp/src/infrastructure/aspire-doctor-family.ts`,
  `packages/mcp/src/infrastructure/aspire-ps-dashboard-reader.ts`,
  `packages/mcp/src/infrastructure/filesystem-diagnostic-evidence.ts`,
  `packages/mcp/src/infrastructure/filesystem-docs-corpus.ts`,
  `packages/mcp/src/infrastructure/project-wiring-doctor-family.ts`,
  `packages/mcp/src/infrastructure/service-endpoints/appsettings-endpoint-source.ts`,
  `packages/mcp/src/infrastructure/service-endpoints/aspire-cli-command.ts`,
  `packages/mcp/src/infrastructure/service-endpoints/aspire-cli-endpoint-source.ts`,
  `packages/mcp/src/infrastructure/service-endpoints/override-endpoint-source.ts`,
  `packages/mcp/src/infrastructure/service-endpoints/run-manifest-endpoint-source.ts`,
  `packages/mcp/src/infrastructure/spawn-command-executor.ts`,
  `packages/mcp/src/infrastructure/telemetry/telemetry-query-adapter.ts`
- **`Classified Non-Migrated Authoring/CLI/E2E/Bench/Scripts/Examples (51)`:**
  `packages/bench/cli.ts`, `packages/bench/src/adapters/agent/claude-code-adapter.ts`,
  `packages/bench/src/adapters/command/deno-command-executor.ts`,
  `packages/bench/src/adapters/sandbox/local-workspace.ts`,
  `packages/bench/src/adapters/test-runner/reference-harness.ts`,
  `packages/bench/src/presentation/cli.ts`,
  `packages/bench/tasks/t1-storefront-api/reference/netscript/main.ts`,
  `packages/bench/tasks/t1-storefront-api/reference/netscript/store.ts`,
  `packages/bench/tasks/t2-saga-queue-cron/reference/netscript/main.ts`,
  `packages/bench/tasks/t2-saga-queue-cron/reference/netscript/store.ts`,
  `packages/database/scripts/fix-zod-imports.ts`, `packages/database/scripts/generate-zod.ts`,
  `packages/database/scripts/migrate.ts`, `packages/database/scripts/patch-prisma-client.ts`,
  `packages/database/scripts/plugin-migrations.ts`, `packages/fresh-ui/scripts/build-tokens.ts`,
  `packages/fresh-ui/scripts/check-tokens.ts`, `packages/fresh-ui/scripts/embed-registry-assets.ts`,
  `packages/fresh-ui/scripts/embed-token-assets.ts`,
  `packages/fresh-ui/scripts/figma-provenance.ts`,
  `packages/fresh-ui/scripts/import-figma-tokens.ts`,
  `packages/fresh-ui/scripts/report-token-contrast.ts`,
  `packages/fresh-ui/scripts/sync-theme-registry.ts`, `packages/mcp/benchmarks/doc-retrieval.ts`,
  `packages/prisma-adapter-mysql/examples/basic-usage.ts`, `plugins/ai/cli.ts`,
  `plugins/ai/src/cli/ai-project.ts`, `plugins/ai/src/cli/ai-registry-compiler.ts`,
  `plugins/ai/src/cli/generate-runtime-registries.ts`, `plugins/auth/scaffold.ts`,
  `plugins/sagas/src/cli/adapters/runtime-api-client.ts`,
  `plugins/sagas/src/cli/generate-runtime-registries.ts`, `plugins/sagas/src/cli/mod.ts`,
  `plugins/sagas/src/e2e/probes/probe-context.ts`,
  `plugins/streams/src/cli/adapters/artifact-writer.ts`,
  `plugins/streams/src/cli/adapters/runtime-client.ts`,
  `plugins/streams/src/cli/adapters/topic-walker.ts`, `plugins/streams/src/cli/composition/main.ts`,
  `plugins/streams/src/e2e/probes/probe-context.ts`,
  `plugins/streams/src/e2e/probes/producer-reconnect.ts`,
  `plugins/streams/src/e2e/probes/publish.ts`, `plugins/streams/src/e2e/probes/subscribe.ts`,
  `plugins/triggers/src/cli/composition/main.ts`,
  `plugins/triggers/src/cli/generate-runtime-registries.ts`,
  `plugins/triggers/src/cli/http-triggers-service.ts`,
  `plugins/workers/src/cli/adapters/runtime-api-client.ts`,
  `plugins/workers/src/cli/composition/main.ts`,
  `plugins/workers/src/cli/generate-runtime-registries.ts`,
  `plugins/workers/src/cli/official-sample-configuration.ts`,
  `plugins/workers/src/cli/runtime-registry-generator.ts`,
  `plugins/workers/src/e2e/probes/probe-context.ts`
- **`S7a-4` Migrated Non-KV Plugin Adapter Resource Emitters (`5`):**
  `plugins/workers/src/adapter/resources/glue/runtime.stub.ts` (`:17,40`),
  `plugins/sagas/src/adapter/resources/glue/runtime.stub.ts` (`:14,41`),
  `plugins/triggers/src/adapter/resources/glue/runtime.stub.ts` (`:14,31`),
  `plugins/workers/src/adapter/resources/job/sample-health-check.stub.ts` (`:31`),
  `plugins/ai/src/adapter/resources/mcp-server/mcp-server.ts` (`:26`).
- **Classified Opt-In Single-Host Deno-KV Plugin Starter Stubs Under `LD-4` (`2`):**
  `plugins/workers/src/adapter/resources/job/webhook-delivery.stub.ts` (`:200,213,218`,
  `KvDeadLetterStore` single-host KV stub; `webhook-delivery.test.ts:182` remains green),
  `plugins/ai/src/adapter/resources/thread-store/thread-store.stub.ts` (`:27-28`,
  `--persist-threads` single-host `Deno.Kv` starter stub).

### C. Scaffold Templates & String Generators (`27` `.template` + `16` Active `kernel/templates/**` TS + `S7a-4`/`S7b` Test/Carrier Files)

- **`S7a-1` (`auth/bff.ts.template`, `1`):** `packages/cli/src/kernel/assets/auth/bff.ts.template`
- **`S7a-2` `app/*` Runtime `.template` Assets (`6`):**
  `packages/cli/src/kernel/assets/app/lib/scaffold-capabilities.ts.template`,
  `packages/cli/src/kernel/assets/app/lib/scaffold-plugin-capabilities.ts.template`,
  `packages/cli/src/kernel/assets/app/main.ts.template`,
  `packages/cli/src/kernel/assets/app/routes/(_shared)/health.ts.template`,
  `packages/cli/src/kernel/assets/app/routes/(design)/design/_middleware.ts.template`,
  `packages/cli/src/kernel/assets/app/routes/examples/telemetry/(_shared)/telemetry-trace.ts.template`
- **`S7a-3` Remaining Deployed Runtime `.template` Assets (`9`):**
  `packages/cli/src/kernel/assets/generated/database/generate-engine-mod-1.ts.template`,
  `packages/cli/src/kernel/assets/generated/plugins/generate-plugin-samples-1.ts.template`,
  `packages/cli/src/kernel/assets/generated/plugins/generate-plugin-samples-2.ts.template`,
  `packages/cli/src/kernel/assets/generated/plugins/generate-plugin-service-1.ts.template`,
  `packages/cli/src/kernel/assets/generated/plugins/generate-plugin-service-3.ts.template`,
  `packages/cli/src/kernel/assets/service/adapters/record-activity.ts.template`,
  `packages/cli/src/kernel/assets/service/main.memory.ts.template`,
  `packages/cli/src/kernel/assets/service/main.ts.template`,
  `packages/cli/src/kernel/assets/showcase/ai/app/loader.ts.template`
- **`S7b` Showcase AI Runtime `.template` (`4` migrated FS/env + `1` `LD-4` Deno-KV classified):**
  `packages/cli/src/kernel/assets/showcase/ai/integration/stream-secret.ts.template`
  (`@netscript/runtime/{detect,env,fs,process}`),
  `packages/cli/src/kernel/assets/showcase/ai/integration/streams-host.ts.template`
  (`@netscript/runtime/{env,fs,process}`),
  `packages/cli/src/kernel/assets/showcase/ai/server/provider.ts.template`
  (`@netscript/runtime/env`),
  `packages/cli/src/kernel/assets/showcase/ai/server/runtime.ts.template` (migrates `:17-19,48`
  `Deno.{stat,mkdir}` onto `@netscript/runtime/fs`; classifies `:49,64,80` `Deno.openKv` under
  `LD-4`). Classified `LD-4` single-host Deno-KV starter storage (not migrated to
  `@netscript/runtime`):
  `packages/cli/src/kernel/assets/showcase/ai/server/thread-store.ts.template` (`:5-10`) and
  `packages/cli/tests/showcase-ai/scenarios.ts.template` (`:21,43`).
- **`S7b` Deployed Runtime TS Generators (`2` active):**
  `packages/cli/src/kernel/templates/database/generate-database-seed.ts` (`@netscript/runtime/fs`
  incl. `link`), `packages/cli/src/kernel/templates/database/generate-engine-mod.ts`
  (`@netscript/runtime/env`). Excluded zero-hit generators: `generate-register-infrastructure.ts`
  (comments at `:236,239` only) and `generate-register-plugins.ts` (`.Deno.WatchMode` property at
  `:95` only).
- **Classified Authoring / Test / Setup `.template` (`6`):**
  `packages/cli/src/kernel/assets/aspire/helpers/run-tool.ts.template`,
  `packages/cli/src/kernel/assets/database/scripts/generate-zod.ts.template`,
  `packages/cli/src/kernel/assets/generated/database/generate-prisma-config-1.ts.template`,
  `packages/cli/src/kernel/assets/service/application/entity.memory_test.ts.template`,
  `packages/cli/src/kernel/assets/service/domain/entity_test.ts.template`,
  `packages/cli/src/kernel/assets/showcase/setup.ts.template`
- **Classified Authoring / Task / Test TS Files (`14`; note `route-templates_test.ts`,
  `service/generators_test.ts`, `database/generators_test.ts`,
  `database/postgres-normalizer_test.ts`, and `database/sample-records_test.ts:70-81` retain
  classified authoring test `Deno.*` calls while updating emitted runtime assertions or local
  fixture workspace staging in `S7a-2`/`S7a-3`/`S7b`):**
  `packages/cli/src/kernel/templates/app/route-templates_test.ts`,
  `packages/cli/src/kernel/templates/aspire/helpers/tests/aspire-compat-tool-manifest_test.ts`,
  `packages/cli/src/kernel/templates/aspire/helpers/tests/run-tool-diagnostics-budget_test.ts`,
  `packages/cli/src/kernel/templates/aspire/helpers/tests/run-tool-template_test.ts`,
  `packages/cli/src/kernel/templates/aspire/helpers/tests/service-environment-runtime_test.ts`,
  `packages/cli/src/kernel/templates/database/generators_test.ts`,
  `packages/cli/src/kernel/templates/database/postgres-normalizer_test.ts`,
  `packages/cli/src/kernel/templates/database/prisma-config-env_test.ts`,
  `packages/cli/src/kernel/templates/service/generators_test.ts`,
  `packages/cli/src/kernel/templates/workspace/aspire-cli-task.ts`,
  `packages/cli/src/kernel/templates/workspace/dependency-closure-verifier.ts`,
  `packages/cli/src/kernel/templates/workspace/node-modules-verifier.ts`,
  `packages/cli/src/kernel/templates/workspace/quality-runner.ts`,
  `packages/cli/src/kernel/templates/workspace/quality-runner_test.ts`

### D. Exact Per-File Lists for `S1a-1` (`27`), `S1a-2` (`15`), `S1b` (`25`), `S2b` (`23`), `S4a`–`S4e` (`18` Members), `S7a-1` (`11`), `S7a-2` (`14`), `S7a-3` (`19`), `S7a-4` (`14`), and `S7b` (`9`)

- **`S1a-1` (`27` exact = `25` source/doctrine/lock/test/shard + `2` export carriers):** `deno.lock`
  (root `deno.json` untouched since `"packages/*"` discovers `packages/runtime`),
  `packages/fresh-ui/deno.lock`, `packages/runtime/deno.json` (`"license": "Apache-2.0"`,
  `"exports"` pointing to `./src/entrypoints/*.ts`), `packages/runtime/README.md`,
  `packages/runtime/mod.ts`, `packages/runtime/src/entrypoints/detect.ts`,
  `packages/runtime/src/entrypoints/env.ts`, `packages/runtime/src/entrypoints/process.ts`,
  `packages/runtime/src/entrypoints/capabilities.ts`,
  `packages/runtime/src/domain/runtime-types.ts`, `packages/runtime/src/ports/core-ports.ts`,
  `packages/runtime/src/state/signal-coordinator.ts`,
  `packages/runtime/src/application/create-runtime.ts`,
  `packages/runtime/src/adapters/deno/core.ts`, `packages/runtime/src/adapters/node/core.ts`,
  `packages/runtime/src/adapters/bun/core.ts`, `packages/runtime/tests/core_capabilities_test.ts`,
  `docs/architecture/doctrine/06-archetypes.md`,
  `docs/architecture/doctrine/10-codebase-verdict-and-handoff.md`,
  `.llm/tools/fitness/check-doctrine-docs_test.ts`, `.llm/tools/fitness/check-doctrine_test.ts`,
  `.llm/tools/quality/check-root-coverage_test.ts`,
  `.llm/tools/docs/jsdoc-example-compiler_test.ts`, `.llm/tools/docs/snippet-compiler_test.ts`,
  `.github/scripts/ci-test-shards.json`, `packages/cli/src/kernel/assets/agent-docs.generated.ts`,
  `packages/mcp/src/infrastructure/export-surfaces/export-surface-corpus.generated.ts` (no
  `publish:readiness` until `S1a-2`).
- **`S1a-2` (`15` exact = `11` docs/CLI/test + `4` doc/provenance carriers):**
  `docs/site/reference/runtime/index.md`, `docs/site/_data/xref.ts`,
  `.llm/tools/docs/check-exports-drift.ts`,
  `packages/cli/src/kernel/constants/scaffold/scaffold-workspace-packages.ts`,
  `packages/cli/src/kernel/constants/scaffold/scaffold-packages.ts` (`S1a-1` subpaths only until
  `S7a-1`), `packages/cli/src/kernel/constants/jsr-specifiers.ts`,
  `packages/cli/src/kernel/adapters/scaffold/import-resolver.ts`,
  `packages/cli/src/maintainer/adapters/local-import-resolver.ts`,
  `packages/cli/src/maintainer/adapters/packages-copier_test.ts`,
  `packages/cli/src/public/adapters/jsr-import-resolver.ts`,
  `packages/cli/src/public/adapters/jsr-import-resolver_test.ts`,
  `packages/cli/src/kernel/assets/agent-docs.generated.ts`,
  `packages/mcp/src/infrastructure/docs/agent-docs-prose.generated.ts`,
  `.llm/assets/agent-docs/provenance.json`, `packages/mcp/src/publish-assets.generated.ts` (runs
  `deno task publish:readiness`).
- **`S1b` (`25` exact = `20` source/docs/test + `5` shared carriers; `<= 29` if root `srvx` catalog
  - `.llm/tools/docs/snippet-compiler_test.ts:23,40` `42 -> 43` + `deno.lock` +
    `packages/fresh-ui/deno.lock` needed):** `packages/runtime/deno.json`,
    `packages/runtime/src/entrypoints/fs.ts` (`<= 20` F-5 cap, incl. `link`, `lstat`, `chmod`,
    `realPath`, `writeTextFile({ createNew, mode })`),
    `packages/runtime/src/entrypoints/fs-sync.ts`, `packages/runtime/src/entrypoints/http.ts`,
    `packages/runtime/src/entrypoints/net.ts`, `packages/runtime/src/entrypoints/watch.ts`,
    `packages/runtime/src/entrypoints/testing.ts`, `packages/runtime/src/domain/io-types.ts`,
    `packages/runtime/src/ports/io-ports.ts`, `packages/runtime/src/state/server-lifecycle.ts`,
    `packages/runtime/src/diagnostics/io-diagnostics.ts`,
    `packages/runtime/src/testing/memory-runtime.ts`,
    `packages/runtime/src/testing/portable-test-registrar.ts`,
    `packages/runtime/src/adapters/deno/io.ts`, `packages/runtime/src/adapters/node/io.ts`,
    `packages/runtime/src/adapters/bun/io.ts`, `packages/runtime/tests/io_lifecycle_test.ts`,
    `packages/runtime/tests/pack-consumer-smoke_test.ts`, `docs/site/reference/runtime/index.md`,
    `.github/scripts/ci-test-shards.json`,
    `packages/mcp/src/infrastructure/export-surfaces/export-surface-corpus.generated.ts`,
    `packages/cli/src/kernel/assets/agent-docs.generated.ts`,
    `packages/mcp/src/infrastructure/docs/agent-docs-prose.generated.ts`,
    `.llm/assets/agent-docs/provenance.json`, `packages/mcp/src/publish-assets.generated.ts`.
- **`S2b` (`23` exact = `19` source/docs/CI/test + `4` doc/provenance carriers):**
  `.llm/tools/docs/generate-runtime-matrix.ts`, `.llm/tools/docs/generate-runtime-matrix_test.ts`,
  `.llm/tools/docs/check-diagrams-stale_test.ts`, `.llm/tools/docs/pages-workflow_test.ts`,
  `docs/site/_diagrams/runtime-compatibility.mmd`,
  `docs/site/assets/diagrams/runtime-compatibility.svg`,
  `docs/site/orchestration-runtime/multi-runtime-matrix.md`,
  `docs/site/orchestration-runtime/index.md`, `docs/site/_data/xref.ts`, `deno.json`,
  `.github/workflows/ci.yml`, `.github/workflows/pages.yml`,
  `.llm/harness/archetypes/ARCHETYPE-1-small-contract.md`,
  `.llm/harness/archetypes/ARCHETYPE-2-integration.md`,
  `.llm/harness/archetypes/ARCHETYPE-3-runtime-behavior.md`,
  `.llm/harness/archetypes/ARCHETYPE-4-dsl-builder.md`,
  `.llm/harness/archetypes/ARCHETYPE-5-plugin.md`,
  `docs/architecture/doctrine/ref-migration-map.md`, `.llm/harness/gates/README.md`,
  `packages/cli/src/kernel/assets/agent-docs.generated.ts`,
  `packages/mcp/src/infrastructure/docs/agent-docs-prose.generated.ts`,
  `.llm/assets/agent-docs/provenance.json`, `packages/mcp/src/publish-assets.generated.ts`.
- **`S4a` (`24` exact = `19` source/docs/tests + `5` shared carriers):**
  `packages/{kv,queue,sdk,auth-kv-oauth}/deno.json` (`4`),
  `packages/{kv,queue,sdk,auth-kv-oauth}/portable.ts` (`4`),
  `docs/site/reference/{kv,queue,sdk,auth-kv-oauth}/index.md` (`4`),
  `docs/architecture/doctrine/09-anti-patterns-and-fitness-functions.md` (`1`),
  `packages/kv/types/common.ts` (`1`),
  `packages/{kv,queue,sdk,auth-kv-oauth}/tests/fixtures/portable-compat_test.ts` (`4`),
  `packages/cli/src/kernel/domain/dependency-closures/netscript-web-runtime-closure_test.ts`
  (`:79-88`, filtering `'./portable'` out of `Object.keys(sdk.exports)` equality check against
  `NETSCRIPT_WEB_RUNTIME_EXPORTS`), + `5` shared carriers (`export-surface-corpus.generated.ts`,
  `agent-docs.generated.ts`, `agent-docs-prose.generated.ts`,
  `.llm/assets/agent-docs/provenance.json`, `packages/mcp/src/publish-assets.generated.ts`).
- **`S4b` (`21` exact = `16` source/docs/tests + `5` shared carriers):**
  `packages/{auth-workos,plugin-workers-core,plugin-triggers-core,plugin-sagas-core}/deno.json`
  (`4`),
  `packages/{auth-workos,plugin-workers-core,plugin-triggers-core,plugin-sagas-core}/portable.ts`
  (`4`),
  `docs/site/reference/{auth-workos,plugin-workers-core,plugin-triggers-core,plugin-sagas-core}/index.md`
  (`4`),
  `packages/{auth-workos,plugin-workers-core,plugin-triggers-core,plugin-sagas-core}/tests/fixtures/portable-compat_test.ts`
  (`4`), + `5` shared carriers.
- **`S4c` (`26` exact = `21` source/docs/tests + `5` shared carriers):**
  `packages/{service,plugin-streams-core,watchers,fresh,database}/deno.json` (`5`),
  `packages/{service,plugin-streams-core,watchers,fresh,database}/portable.ts` (`5`),
  `docs/site/reference/{service,plugin-streams-core,watchers,fresh,database}/index.md` (`5`),
  `packages/{service,plugin-streams-core,watchers,fresh,database}/tests/fixtures/portable-compat_test.ts`
  (`5`), `packages/cli/src/kernel/domain/dependency-closures/netscript-web-runtime-closure_test.ts`
  (`:79-88`, filtering `'./portable'` out of `Object.keys(fresh.exports)` equality check against
  `NETSCRIPT_WEB_RUNTIME_EXPORTS`), + `5` shared carriers.
- **`S4d` (`22` exact = `17` source/docs/tests + `5` shared carriers):**
  `plugins/{streams,workers,auth,sagas}/deno.json` (`4`),
  `plugins/{streams,workers,auth,sagas}/portable.ts` (`4`),
  `docs/site/reference/{streams,workers,plugin-auth,sagas}/index.md` (`4`),
  `plugins/{streams,workers,auth,sagas}/tests/fixtures/portable-compat_test.ts` (`4`),
  `plugins/workers/tests/public/type-refs_test.ts` (`:30-47,85-98`, adding `'./portable'` to
  expected `manifest.exports` `14 -> 15` & `deno doc --lint`), + `5` shared carriers.
- **`S4e` (`11` exact = `6` source/docs/tests + `5` shared carriers):** `packages/mcp/cli.ts`,
  `packages/plugin/src/adapter/scaffold-cli-runner.ts`, `docs/site/reference/{mcp,plugin}/index.md`,
  `packages/mcp/tests/cli-portable_test.ts`,
  `packages/plugin/tests/scaffold-cli-portable_test.ts`, + `5` shared carriers.
- **`S7a-1` (`11` exact = `6` CLI resolver/reconciler/workspace files + `3` tests + `1` BFF template
  - `1` carrier):** `packages/cli/src/kernel/constants/scaffold/scaffold-packages.ts`
    (`@netscript/runtime/{fs,fs-sync,http,net,watch,testing}`),
    `packages/cli/src/kernel/adapters/scaffold/import-resolver.ts`,
    `packages/cli/src/maintainer/adapters/local-import-resolver.ts`,
    `packages/cli/src/public/adapters/jsr-import-resolver.ts`,
    `packages/cli/src/public/adapters/jsr-import-resolver_test.ts`,
    `packages/cli/src/kernel/templates/workspace/deno-json.ts` (`:57-71,230-236,264-267,284-286`
    registering `@netscript/runtime` + `@netscript/runtime/{env,fs,process,detect}` in
    `<projectRoot>/deno.json`), `packages/cli/src/kernel/templates/workspace/generators_test.ts`
    (`:46-52,230-236,264-267,284-286`),
    `packages/cli/src/kernel/adapters/plugin/browser-auth-reconciler.ts` (`:119-130` guard against
    JSR injection when `./packages/runtime` is in `deno.workspace`),
    `packages/cli/src/kernel/adapters/plugin/browser-auth-reconciler_test.ts`,
    `packages/cli/src/kernel/assets/auth/bff.ts.template`,
    `packages/cli/src/kernel/assets/embedded.generated.ts`.
- **`S7a-2` (`14` exact = `6` `app/*` templates + `1` `deno.json` generator + `1` fitness gate + `5`
  app/writer test suites + `1` carrier):** the `6` `S7a-2` `app/*` `.template` files above,
  `packages/cli/src/kernel/adapters/templates/app/generate-app-deno-json.ts`,
  `.llm/tools/fitness/check-scaffold-provider-boundary.ts` (`:73-84,109-126`, resolving/shimming
  `@netscript/runtime/fs` `stat`/`isNotFoundError` in `providerBoundaryFixture` so
  `checkBuiltLoader()` runs `probeScaffoldPlugin()` for happy path & `--negative-control`),
  `packages/cli/src/kernel/templates/app/generators-config_test.ts`,
  `packages/cli/src/kernel/templates/app/route-templates_test.ts` (`:509-516`, retains authoring
  test `Deno.*` harness calls),
  `packages/cli/src/kernel/application/scaffold/writers/workspace-capabilities_test.ts`
  (`:15-35,229-249`), `packages/cli/src/kernel/application/scaffold/writers/workspace-pages_test.ts`
  (`:138-152`), `packages/cli/src/kernel/application/scaffold/writers/scaffold-health_test.ts`
  (`:19-37,120-136`), and `packages/cli/src/kernel/assets/embedded.generated.ts`.
- **`S7a-3` (`19` exact = `9` remaining templates + `3` `deno.json` generators + `6` test suites +
  `1` carrier):** the `9` `S7a-3` `.template` files above,
  `packages/cli/src/kernel/templates/service/generate-service-deno-json.ts`,
  `packages/cli/src/kernel/templates/plugins/generate-plugin-deno-json.ts`,
  `packages/cli/src/kernel/templates/database/generate-db-deno-json.ts` (`:124-140`, emitting BOTH
  `@netscript/runtime/env` AND `@netscript/runtime/fs`),
  `packages/cli/src/kernel/templates/service/generators_test.ts` (retains classified authoring test
  `Deno.*` calls), `packages/cli/src/kernel/adapters/service/scaffolder_test.ts` (`:69-70`),
  `packages/cli/src/kernel/adapters/service/record-activity_test.ts` (`:126-130`),
  `packages/cli/src/kernel/adapters/plugin/scaffolder_test.ts`,
  `packages/cli/src/kernel/templates/database/generators_test.ts` (retains classified authoring test
  `Deno.*` calls), `packages/cli/src/kernel/templates/database/postgres-normalizer_test.ts`
  (`:35-68`, adds `'packages/runtime'` to `workspaceMembers` and stages `${root}/packages/runtime`
  in `withFixture('local', ...)`; retains classified authoring test `Deno.*` calls), and
  `packages/cli/src/kernel/assets/embedded.generated.ts`.
- **`S7a-4` (`14` exact = `5` non-KV plugin resource emitters + `1` workspace mutator + `8`
  mutator/plugin tests):** `plugins/workers/src/adapter/resources/glue/runtime.stub.ts` (`:17,40`),
  `plugins/sagas/src/adapter/resources/glue/runtime.stub.ts` (`:14,41`),
  `plugins/triggers/src/adapter/resources/glue/runtime.stub.ts` (`:14,31`),
  `plugins/workers/src/adapter/resources/job/sample-health-check.stub.ts` (`:31`),
  `plugins/ai/src/adapter/resources/mcp-server/mcp-server.ts` (`:26`),
  `packages/cli/src/kernel/adapters/plugin/workspace-mutator.ts` (`:77-310,447-486`,
  `!isLocalSourceProject`-gated `@netscript/runtime` bare alias, excluding `@netscript/runtime*` JSR
  pins in local-source mode, and preserving existing `file:`/`./` `useLocalWorkspaceImports` entries
  at `:480-486`), `packages/cli/src/kernel/adapters/plugin/workspace-mutator_test.ts`
  (`:950-1060,1148-1296`), `plugins/ai/src/cli/mcp-commands.test.ts` (`:32`),
  `plugins/sagas/tests/runtime/generated-saga-health_test.ts`,
  `plugins/workers/tests/runtime/generated-jobs_test.ts`, and
  `plugins/{ai,workers,sagas,triggers}/src/adapter/resources/resources.test.ts` (`4`).
- **`S7b` (`9` exact itemized files = `4` showcase AI templates + `2` DB string generators + `2`
  tests + `1` carrier):**
  `packages/cli/src/kernel/assets/showcase/ai/integration/stream-secret.ts.template`,
  `packages/cli/src/kernel/assets/showcase/ai/integration/streams-host.ts.template`,
  `packages/cli/src/kernel/assets/showcase/ai/server/provider.ts.template`,
  `packages/cli/src/kernel/assets/showcase/ai/server/runtime.ts.template` (`:17-19,48` FS only;
  `:49,64,80` `Deno.openKv`, `thread-store.ts.template:5-10`, and `scenarios.ts.template:21,43`
  classified under `LD-4`), `packages/cli/src/kernel/templates/database/generate-database-seed.ts`,
  `packages/cli/src/kernel/templates/database/generate-engine-mod.ts`,
  `packages/cli/src/kernel/adapters/database/sample-records_test.ts` (`:70-81`, rewrites
  `'@netscript/runtime/fs'` to repo `packages/runtime/src/entrypoints/fs.ts`),
  `packages/cli/src/kernel/templates/database/generators_test.ts` (`:253-254`), and
  `packages/cli/src/kernel/assets/embedded.generated.ts`.
