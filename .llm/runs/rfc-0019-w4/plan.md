# RFC 0019 W4 Plan — PostgreSQL Realtime, `DbCdcPort`, Views & `@netscript/sdk` Server Caching

- **Tracking Issue:** `#2794` (`Part of #2789`, Milestone `37` — `Drizzle v1 Database Architecture`)
- **Baseline:** `origin/next` at `87f2edfc6` (W3 `#3204` merged)
- **Archetype:** Archetype 2 (Integration — `@netscript/database-drizzle-postgres/realtime`, `@netscript/sdk/cache/db-invalidation`, `@netscript/plugin-streams-core/cdc`)

## Decisions Locked (with Rationale)

1. **Dedicated Subpaths to Preserve F-5 (`<= 20` exports) and Avoid Debt Growth:**
   - `@netscript/database-drizzle-postgres/realtime` (`./src/realtime/mod.ts`, **20** named exports, 0 defaults, strict `isolatedDeclarations: true`, `doc:lint` 0 errors). Strictly isolated from `.`, `./migrations`, `./extensions`, `./rls`, `./effect`, and `./testing` via `graph_test.ts` (zero `drizzle-pulse` / `@drizzle-team/minipg` / `@netscript/kv` leakage into the other 6 entrypoints).
   - `@netscript/sdk/cache/db-invalidation` (`./src/cache/db-invalidation.ts`, **14** named exports, 0 defaults). Lives inside existing `packages/sdk/src/cache/` so zero new immediate child directories are added under `packages/sdk/src/` (honoring `sdk-stream-source-placement-2100`) and zero symbols are added to over-cap `packages/sdk/src/cache/mod.ts`.
   - `@netscript/plugin-streams-core/cdc` (`./cdc.ts`, **10** named exports, 0 defaults). Uses structural contracts (`CdcProjectionContract`, `CdcCommitLike`, `CdcChangePayloadLike`) so `@netscript/plugin-streams-core` has zero dependency on `@netscript/database-drizzle-postgres` and zero symbols are added to over-cap `mod.ts` or `proxy.ts`.
2. **Clean Split Between `drizzle-pulse/embedded` and `drizzle-orm/postgres/cdc`:**
   - `defineRealtimeQueries` + `createEmbeddedRealtime` wraps `drizzle-pulse/embedded` (`pull: false`, zero HTTP polling routes), adapts `StandardSchemaV1` args schemas via a synchronous `.parse()` bridge (rejecting async/thenable validators fail-closed), normalizes row events to column-pruned `{ op, row, oldRow, pk, lsn, idempotencyKey }`, and refuses composite-PK tables with `DbError('db.capability.unsupported')` (matching `drizzle-pulse@0.5.0`'s documented single-PK limit).
   - `defineCdcStreamProjection` + `createPostgresCdcPort` implements `@netscript/database` `DbCdcPort` directly on `drizzle-orm/postgres/cdc` (`replicate()`), supporting composite PK `(tenant_id, id)` & `REPLICA IDENTITY` verification (`pg_catalog`), `wal_level = logical` / publication / slots / senders preflight, `REPEATABLE READ` exported-snapshot backfill pinned to `streamStartLsn`, strict `fields` allowlist pruning, fail-closed `routingKey`, paired retract+upsert on tenant move, deterministic `(sourceGenerationId, commitLsn, changeOrdinal)` event IDs, and acking PG WAL strictly after `handlers.deliver(commit)` resolves.
3. **Zero Static `ioredis` in `@netscript/sdk`:**
   - `packages/sdk/src/cache/db-invalidation.ts` imports `@netscript/kv/singleflight` (pure TypeScript, zero Node/Redis deps) and defines a narrow `RedisEvalClient` structural port for `createRedisDbCacheGenerationStore` (atomic Lua `EVAL` script comparing monotonic watermarks and bumping generation integers only on strictly newer watermarks). Works natively with real Garnet/`ioredis` on the server and in-memory doubles in unit tests without pulling `ioredis` into Vite/browser graphs.
4. **Materialized View Refresh Coordination:**
   - `createMaterializedViewRefresher` (in `@netscript/database-drizzle-postgres/realtime`) records dirty state and highest pending WAL watermark durably in `<space>.__ns_mv_watermarks` (PostgreSQL table), schedules a single 100 ms debounce timer from the first dirty event without extending on subsequent commits in that window, coalesces per-process via `createSingleflight({ softTtlMs: 0, staleWhileRevalidateMs: 0 })`, coordinates replicas via PostgreSQL session advisory lock (`pg_advisory_lock(k1, k2)`), verifies unique index + populated status, executes `REFRESH MATERIALIZED VIEW CONCURRENTLY`, updates published watermark, and invokes `onPublished` ONLY after commit succeeds. New commits arriving during refresh schedule a follow-up for the newer watermark; failed refreshes leave the view dirty/retryable and never publish generation; dirty reads either invoke caller's authorized live fallback or wait within `readDeadlineMs` (failing with retryable `db.connection.timeout` if exceeded).
5. **RFC 0009 `bindCdcStreamProxy` + Durable Streams Publisher:**
   - `createCdcStreamPublisher` maps `CdcCommit` changes onto per-stream-key `StreamProducerPort` instances (`upsert`/`delete` with `messageId = ${sourceGenerationId}:${commitLsn}:${changeOrdinal}`, `correlationId = commitLsn`), awaits every `StreamWriteReceiptV1.completion`, and throws `CdcStreamDeliveryError` on `'rejected' | 'cancelled' | 'delivery-unknown'` so WAL never acks before durable `'delivered'`.
   - `bindCdcStreamProxy(endpoint, projection, options)` wraps RFC 0009 `bindStreamProxy`, enforcing `endpoint.clientAuth`, fail-closed `authorize`, `resolveStreamKey(grant)` -> deterministic stream path `/${projection.slotName}/${encodeURIComponent(streamKey)}`, `recheck`, and `revocationSource`, compatible with both `ReadableStream` SSE and opt-in `tcpConnSse`.
6. **Trigger & Worker Dispatch Proofs:**
   - Proven in `realtime_test.ts` through existing `@netscript/plugin-workers-core` (`SchedulerPort` + `WorkerIdempotencyPort` / `KvWorkerIdempotencyStore`) and `@netscript/plugin-triggers-core` (`TriggerProcessor` / `TriggerIdempotencyPort` / `KvTriggerIdempotencyStore`) ports keyed idempotently on `${projection}:${event.pk}:${lsn}`. Production PostgreSQL bindings remain scoped to W5 (`#2795`).

## Open-Decision Sweep

All W4 design questions are resolved against RFC 0019 and empirical package inspection:
- `drizzle-pulse@0.5.0` HTTP polling routes: never exposed; embedded-only (`pull: false`) + `@netscript/plugin-streams` RFC 0009 proxy.
- `drizzle-pulse@0.5.0` `.parse()` vs `StandardSchemaV1`: bridged synchronously inside `src/realtime/standard-schema.ts`.
- `drizzle-pulse@0.5.0` single-PK vs composite-PK: single-PK via `createEmbeddedRealtime`; composite-PK multi-tenant via `createPostgresCdcPort` (`drizzle-orm/postgres/cdc`).
- Redis generation fencing & outage handling: atomic Lua watermark comparison; Redis failure bypasses cache to authorized live source query and queues invalidations durably for retry.
- `pgMaterializedView` cross-tenant access: verified zero `SELECT` privilege for `tenant_runtime` / `netscript_app_tenant` (reusing W3 `verifyRlsPrincipals` invariant).

## Deferred Scope

- **W5 (`#2795` + `#3057`):** First-party plugin PostgreSQL 18 spaces (`ns_auth`, `ns_sagas`, `ns_workers`, `ns_triggers`), Better Auth Drizzle adapter, `@netscript/service` vertical slice & concurrent SQL spans proof.
- **W6 (`#2796`):** CLI verbs, AutoSeed, Aspire 17 AppHost auto-WAL wiring.
- **W7 (`#2797`):** Multi-engine adapters (MySQL, MSSQL, Turso, SQLite, gated PGlite) & non-PG views.
- **W8 (`#2798`)–W10 (`#2800`) & `#3075`:** Governed MCP, Prisma decommissioning, release gate & `finance` starter.

## Commit Slices (< 30 files per slice)

### Slice 1 — Catalog Pins, Locks & `@netscript/database-drizzle-postgres/realtime` Core (`DbCdcPort`, Embedded Pulse, MV Refresher)
- **Files (~15):**
  - `deno.json`, `deno.lock`, `packages/fresh-ui/deno.lock`, `resources/examples/expo-streams/deno.json`, `packages/fresh/tests/type-fixtures/streamdb-consumer-deno.json`, `packages/plugin-streams-core/tests/type-fixtures/producer-consumer-deno.json`, `.llm/tools/docs/snippet-compiler_test.ts`
  - `packages/database-drizzle-postgres/deno.json` (add `./realtime` export, `@netscript/kv`, `@drizzle-team/minipg`, `drizzle-pulse`, update `tasks.check`)
  - `packages/database-drizzle-postgres/src/realtime/{mod,types,standard-schema,embedded,projection,cdc-port,materialized-view,fanout}.ts` (every file `<= 400` LOC, zero `any`, zero `as unknown as`, strict `isolatedDeclarations: true`, barrel `= 20` exports)
- **Gates:** `deno task --cwd packages/database-drizzle-postgres check`, `deno task doc:lint --root packages/database-drizzle-postgres`, `deno task deps:check`, `packages/database-drizzle-postgres/tests/{manifest,graph,declarations}_test.ts` updated for 7 subpaths + `./realtime` isolation.

### Slice 2 — `@netscript/sdk/cache/db-invalidation` & Live Garnet/Redis Invalidation Suite
- **Files (~4):**
  - `packages/sdk/deno.json` (add `./cache/db-invalidation` export, `@netscript/kv` sibling import, update `tasks.check`)
  - `packages/sdk/src/cache/db-invalidation.ts` (`<= 420` LOC, `<= 16` exports: `buildDbCacheQueryKey`, `buildDbCachePrefix`, `defineDbCacheRegistry`, `createDbCacheCoordinator`, `createRedisDbCacheGenerationStore`, `createMemoryDbCacheGenerationStore`, `compareWatermarks`, types)
  - `packages/sdk/src/cache/db-invalidation_test.ts` (in-flight load fence, duplicate/older watermark idempotency, unrelated prefix isolation, Redis outage bypass + durable pending retry, missed local notification safety, `execute()` `shared`/`stale` assertions, live Garnet/Redis atomic Lua script test when `NETSCRIPT_TEST_GARNET_URL` / `NETSCRIPT_TEST_REDIS_URL` is set + disposable Garnet verification)
- **Gates:** `deno task --cwd packages/sdk check`, `deno task doc:lint --root packages/sdk`, `deno test --allow-all --unstable-kv packages/sdk/src/cache/db-invalidation_test.ts`, `packages/sdk/tests/query/define-services-browser-import_test.ts` (zero `ioredis`/`node:` leak into browser).

### Slice 3 — `@netscript/plugin-streams-core/cdc` (`bindCdcStreamProxy`, `createCdcStreamPublisher`) & `plugins/streams/tests/db-cdc-proxy_test.ts`
- **Files (~5):**
  - `packages/plugin-streams-core/deno.json` (add `./cdc` export, update `tasks.check` & `publish.include`)
  - `packages/plugin-streams-core/cdc.ts` (`<= 120` LOC, `<= 12` exports)
  - `packages/plugin-streams-core/src/application/proxy/bind-cdc-stream-proxy.ts` (`<= 220` LOC)
  - `packages/plugin-streams-core/src/application/cdc-stream-publisher.ts` (`<= 220` LOC)
  - `plugins/streams/tests/db-cdc-proxy_test.ts` (end-to-end real `startStreamsService` + `DurableStreamProducer` + `bindCdcStreamProxy` + `ReadableStream` SSE + opt-in `tcpConnSse` fan-out: tenant-scoped delivery, cross-tenant denial, append-before-ack failure preventing WAL ack, mid-stream subscriber revocation closing stream cleanly, paired retract+upsert on tenant move, `rejected`/`cancelled`/`delivery-unknown` handling)
- **Gates:** `deno task --cwd packages/plugin-streams-core check`, `deno task doc:lint --root packages/plugin-streams-core`, `deno test --allow-all --unstable-kv plugins/streams/tests/db-cdc-proxy_test.ts`.

### Slice 4 — Live PostgreSQL 18.7 Realtime Test Suite (`realtime_test.ts`), Reference Docs, Carriers & Full Merge Gates
- **Files (~8):**
  - `packages/database-drizzle-postgres/tests/realtime_test.ts` (live PG 18.7 with `wal_level = logical`:
    1. Embedded `drizzle-pulse` (`createEmbeddedRealtime` + `StandardSchemaV1` args bridge + column-pruned `{ op, row, oldRow, pk, lsn, idempotencyKey }` + single-PK composite refusal + zero HTTP polling).
    2. `DbCdcPort` (`createPostgresCdcPort`) with composite PK `(tenant_id, id)` + `verifyCdcPrerequisites` negative controls (missing `tenant_id` in replica identity, missing publication, wrong `wal_level`), `REPEATABLE READ` exported-snapshot backfill + resumed live WAL covering all committed events in exact order with zero extra columns, unroutable fail-closed refusal, tenant-move paired retract+upsert, and forced append-before-ack crash verifying unacked replay without WAL advancement!
    3. `pgMaterializedView` `CONCURRENTLY` coalesced refresh: 100 ms single-window debounce, concurrent refresh across 2 simulated replicas proving `<= 1` concurrent `REFRESH MATERIALIZED VIEW CONCURRENTLY` via advisory lock + singleflight, failed refresh leaving view dirty without publishing generation, new commit arriving mid-refresh scheduling follow-up and publishing pending watermark after recovery, dirty read live-fallback / deadline refusal, and cross-tenant MV zero `tenant_runtime` privilege check!
    4. Trigger & worker reactive enqueue proofs against real `@netscript/plugin-workers-core` (`SchedulerPort` + `KvWorkerIdempotencyStore`) and `@netscript/plugin-triggers-core` (`TriggerProcessor` + `KvTriggerIdempotencyStore`) proving reconnect replay on identical `(event.pk, lsn)` produces **zero duplicate durable side effects**!)
  - `packages/database-drizzle-postgres/README.md`, `packages/database-drizzle-postgres/docs/architecture.md`
  - `docs/site/reference/database-drizzle-postgres/index.md` (`mode: complete` covering `./realtime`), `docs/site/reference/sdk/index.md` (adding `./cache/db-invalidation`), `docs/site/reference/plugin-streams-core/index.md` (adding `./cdc`)
  - Generated carriers (`gen:assets-barrel`, `gen:agent-docs-prose`, `gen:mcp-export-corpus`, `gen:publish-assets`, `aspire-surface-manifest.tsv`)
- **Gates:** Exact RFC W4 command (`deno test --allow-all --unstable-kv packages/database-drizzle-postgres/tests/realtime_test.ts packages/sdk/src/cache/db-invalidation_test.ts plugins/streams/tests/db-cdc-proxy_test.ts`), full W3 live suite + `verify-compiled.ts`, `quality:gate`, `publish:dry-run` (all 50 members), `docs:copy`, `docs:exports-drift`, `docs:jsdoc-examples`, `check-public-jsdoc-codenames_test.ts`, `scaffold.runtime --cleanup`, and independent Helium `IMPL-EVAL`.

## Gate Set Selected (Archetype 2 — Integration)

| Gate | Requirement | Verification |
| --- | --- | --- |
| F-1 | File size bounds (`domain <= 300`, `application <= 500`, `adapters <= 500`, barrels `<= 200`) | `deno task quality:gate` |
| F-2 | Strict TypeScript & `isolatedDeclarations: true` | `deno task --cwd <pkg> check` + `declarations_test.ts` |
| F-3 | Zero `any`, zero `as unknown as`, zero `deno-lint-ignore` in new W4 code | `deno task quality:gate` + static grep |
| F-4 | Doctrine 05 layering & subpath isolation (`./realtime`, `./effect`, `./testing`, no `drizzle-kit`, no `ioredis` in SDK browser graph) | `graph_test.ts` + `define-services-browser-import_test.ts` |
| F-5 | Export barrel cap (`<= 20` on all new subpaths, 0 defaults) | `declarations_test.ts` + `deno doc --json` |
| F-6 | JSR doc-lint & complete JSDoc (`@module`, `@example`, 0 `private-type-ref`, 0 internal codenames) | `deno task doc:lint` + `docs:jsdoc-examples` + `check-public-jsdoc-codenames_test.ts` |
| F-7 | Publish dry-run & catalog materialization | `deno task publish:dry-run` + `manifest_test.ts` |
| F-8 | Dependency & lock hygiene | `deno task deps:check` |
| F-9 | Minimal permission declarations & compiled binary check | `verify-compiled.ts` + README permissions |
| F-10 | Error sanitization & fail-closed boundaries (zero SQL/credential/extra-column leaks) | `realtime_test.ts`, `db-cdc-proxy_test.ts`, `postgres_unit_test.ts` |
| F-11 | Deterministic tests with explicit negative controls & zero skipped mandatory live cases | `realtime_test.ts`, `db-invalidation_test.ts`, `db-cdc-proxy_test.ts` |
| F-12 | Documentation accuracy, copy rules & export-drift parity | `docs:copy`, `docs:exports-drift`, `docs:links`, `docs:tagline:check` |
| F-13 | Saga and runtime invariants | `n/a` (Archetype 2; saga space binding is W5) |
| F-14..F-19 | Generated carriers, Aspire parity, Streams types, full workspace lint/fmt/test | All 5 carrier checks + `check:streams-types` + `scaffold.runtime --cleanup` |
| F-21 | Independent plan & implementation evaluation | Fresh read-only Gemini Helium (`high`) sessions |

## JSR Readiness Rubric (`jsr-audit`)

- **Exports & entrypoints:** Every new subpath (`./realtime`, `./cache/db-invalidation`, `./cdc`) has explicit `deno.json` export entries, matching `tasks.check` coverage, `@module` JSDoc, `@example` blocks compiling cleanly under `docs:jsdoc-examples`, zero default exports, `<= 20` named exports, and `0` `private-type-ref` / `missing-jsdoc` / `slow-type` diagnostics under `deno task doc:lint`.
- **Packaging:** `publish.include` / `publish.exclude` retains all new runtime modules and excludes `*_test.ts` / `tests/**`; `materializeCatalogImports` expands all `catalog:` pins (`@drizzle-team/minipg`, `drizzle-pulse`, etc.) cleanly; `deno task publish:dry-run` passes across all 50 workspace members.
- **No internal codenames in published JSDoc:** Verified by `.llm/tools/fitness/check-public-jsdoc-codenames_test.ts`.

## Risk Register & Mitigations

| Risk | Mitigation |
| --- | --- |
| `drizzle-pulse@0.5.0` rejects composite PKs and requires `.parse()` | Encapsulate `StandardSchemaV1 -> .parse()` bridge in `standard-schema.ts`; explicitly refuse composite-PK tables in `createEmbeddedRealtime` with `db.capability.unsupported` and handle composite PK `(tenant_id, id)` in `createPostgresCdcPort` (`drizzle-orm/postgres/cdc`). |
| `drizzle-pulse` / `@drizzle-team/minipg` leaking into non-realtime subpaths or compiled binary | Isolate exclusively under `packages/database-drizzle-postgres/src/realtime/`; assert zero leakage across all other 6 subpaths in `graph_test.ts` and verify `verify-compiled.ts` remains minimal. |
| `ioredis` leaking into `@netscript/sdk` browser bundles | Use narrow structural `RedisEvalClient` port in `db-invalidation.ts` (zero static `ioredis` import) and run `packages/sdk/tests/query/define-services-browser-import_test.ts`. |
| Flaky timing in 100 ms MV debounce or WAL delivery tests | Inject optional deterministic clock / debounce duration override (`debounceMs`, default `100`) while testing real 100 ms debounce + live PG 18.7 `wal_level = logical` + explicit barriers/promises (zero blind `sleep` races). |
| `locked-fixture.ts` or standalone consumer catalogs drifting on 2 new catalog pins | Mirror `@drizzle-team/minipg` & `drizzle-pulse` in all 3 standalone consumer catalogs, update `snippet-compiler_test.ts` (`57 -> 59`), and verify `deps:check` + `locked-fixture_test.ts` + `postgres-normalizer_test.ts`. |
