# RFC 0019 W4 Plan — PostgreSQL Realtime, `DbCdcPort`, Views & `@netscript/sdk` Server Caching

- **Tracking Issue:** `#2794` (`Part of #2789`, Milestone `37` — `Drizzle v1 Database Architecture`)
- **Baseline:** `origin/next` at `87f2edfc643d09834833e0d8110ced200f04eef6` (W3 `#3204` merged)
- **Archetype:** Archetype 2 (Integration — `@netscript/database-drizzle-postgres/realtime`, `@netscript/sdk/cache/db-invalidation`, `@netscript/plugin-streams-core/cdc`)

## Decisions Locked (with Rationale)

1. **Dedicated Subpaths to Preserve F-5 (`<= 20` exports) and Avoid Debt Growth:**
   - `@netscript/database-drizzle-postgres/realtime` (`./src/realtime/mod.ts`, **20** named exports, 0 defaults, strict `isolatedDeclarations: true`, `doc:lint` 0 errors). Strictly isolated from `.`, `./migrations`, `./extensions`, `./rls`, `./effect`, and `./testing` via `graph_test.ts` (zero `drizzle-pulse`, `@drizzle-team/minipg`, or `@netscript/kv` leakage into the 6 non-realtime subpaths; zero `effect`, `drizzle-kit`, or `src/testing/` leakage into `src/realtime/`). Excluded from `verify-compiled.ts` so the minimal compiled binary stays free of `drizzle-pulse` / `@drizzle-team/minipg`.
   - `@netscript/sdk/cache/db-invalidation` (`./src/cache/db-invalidation.ts`, **18** named exports, 0 defaults). Lives inside existing `packages/sdk/src/cache/` so zero new immediate child directories are added under `packages/sdk/src/` (`sdk-stream-source-placement-2100`) and zero symbols are added to over-cap `packages/sdk/src/cache/mod.ts`. Completely type-self-contained so it adds 0 diagnostics to `packages/sdk`'s `doc:lint` output.
   - `@netscript/plugin-streams-core/cdc` (`./cdc.ts`, **10** named exports, 0 defaults). Uses structural contracts so `@netscript/plugin-streams-core` has zero dependency on `@netscript/database-drizzle-postgres` and zero symbols are added to over-cap `mod.ts` or `proxy.ts`. Also declares `"@netscript/contracts": "jsr:@netscript/contracts@0.0.12"` explicitly in `packages/plugin-streams-core/deno.json` (closing pre-existing implicit workspace resolution).

2. **Clean Split Between `drizzle-pulse/embedded` and `drizzle-orm/postgres/cdc`:**
   - `defineRealtimeQueries` + `createEmbeddedRealtime` wraps `drizzle-pulse/embedded` (`pull: false`, zero HTTP polling routes), bridges `StandardSchemaV1` args schemas synchronously via `.parse()` (rejecting async/thenable results fail-closed and throwing on `issues`), normalizes row events to column-pruned `{ op, row, oldRow, pk, lsn, idempotencyKey }`, and refuses composite-PK tables fail-closed with `DbError('db.capability.unsupported')` (matching `drizzle-pulse@0.5.0`'s single-PK limit).
   - `defineCdcStreamProjection` + `createPostgresCdcPort` implements `@netscript/database` `DbCdcPort` directly on `drizzle-orm/postgres/cdc` (`replicate()`), enforcing:
     - **Preflight + mid-stream `relation` `REPLICA IDENTITY` verification:** `verifyCdcPrerequisites` verifies `wal_level = 'logical'`, `max_replication_slots`, `max_wal_senders`, publication existence & tables, and `pg_class.relreplident` + `pg_index`/`pg_attribute` ensuring immutable `tenantColumn` is carried in the replica identity. In addition, every mid-stream `{ kind: 'relation' }` event is re-checked (`replicaIdentity === 'f'` OR `columns.some((c) => c.key && c.name === tenantColumn)`); any post-start DDL downgrade fails closed with `DbError('db.rls.denied')`.
     - **Transaction chunk assembly & exact `endLsn` vs `commitLsn`:** `onTransaction` buffers `done: false` chunks per `xid` (never invoking `handlers.deliver` or acknowledging mid-transaction) until `done: true` arrives. Only on `done: true` does it assemble one `CdcCommit` with:
       - `checkpoint`: `${sourceGenerationId}:${batch.endLsn}` (recording the authoritative ack position `endLsn` paired with generation identity; `commitLsn` is never used as the ack cursor).
       - `changes[i].eventId`: `${sourceGenerationId}:${batch.commitLsn}:${changeOrdinal}`.
       - `changes[i].payload`: strictly `fields`-pruned `CdcProjectedChange` (zero unlisted columns ever leave the WAL boundary).
       - Fail-closed `routingKey(row)`: empty/whitespace/non-string or missing `tenantColumn` fails closed with `DbError('db.rls.denied')`. Tenant move (`routingKey(oldRow) !== routingKey(newRow)`) emits paired `delete` on old key + `upsert` on new key within the same commit before ack.
     - **Ack-strictly-after-deliver & `idleAck` safety:** `onTransaction` awaits `handlers.deliver(commit)` and propagates any rejection so `drizzle-orm/postgres/cdc` never advances `confirmed_flush_lsn`. `idleAck` is set to `false` (or explicitly verified not to advance past any unacked failed delivery). `onWarning` emits strictly non-secret structured diagnostics (never DSNs or row payloads).
     - **Exported-snapshot `REPEATABLE READ` backfill:** Inside `replicate({ backfill })`, validates `snapshot` strictly against `/^[0-9A-Fa-f-]+$/` before quoting via `quoteLiteral(snapshot)` and executing `BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ` + `SET TRANSACTION SNAPSHOT '...'` on a dedicated connection, streaming snapshot batches through `handlers.deliver(commit)` pinned to `streamStartLsn` before live WAL begins.
     - **`spec.after`, `onResume`, and `SlotInvalidatedError`:** `spec.after` accepts either raw LSN (`X/Y`) or `${generationId}:${endLsn}`. In `onResume({ confirmedFlush, restartLsn, isReconnect })`, if `spec.after` has a mismatched generation ID OR `lsnFromString(confirmedFlush) > lsnFromString(afterLsn)` (slot moved ahead of consumer's durable checkpoint), `onResume` returns `'recreate'` (triggering fresh snapshot backfill and rotating `sourceGenerationId`); otherwise it resumes cleanly. `SlotInvalidatedError` with `cause === 'system-changed'` ALWAYS remains terminal (`DbError('db.connection.unavailable')` via `onFatalError`, never recreating on standby promotion); `'absent' | 'wal-lost' | 'no-confirmed-flush'` honors caller's `onSlotInvalidated: 'error' | 'recreate'` policy (default `'error'`).

3. **Zero Static `ioredis` in `@netscript/sdk` + Exact 64-Bit Watermark Lua Comparison:**
   - `packages/sdk/src/cache/db-invalidation.ts` imports `@netscript/kv/singleflight` (pure TS, zero Node/Redis deps) and defines a narrow `RedisEvalClient` structural port (`eval(script, numkeys, ...args)` + `get(key)` / `mget(...keys)`).
   - **Exact 64-bit PG LSN encoding for Lua 5.1:** `encodeMonotonicWatermark(raw)` converts PostgreSQL `'hi/lo'` hex LSNs (validating `0 <= hi, lo <= 0xffffffff`) to a fixed-width **16-char lowercase zero-padded hex string** (e.g., `'0/16B3748'` -> `'00000000016b3748'`) — or validates an unsigned 64-bit bigint/decimal token into the same 16-char hex representation. Redis Lua 5.1 compares stored vs incoming fixed-width 16-char hex strings lexicographically (`incoming > current`), avoiding Lua 5.1's 53-bit IEEE-754 double precision loss completely!
   - **Atomic Lua generation bump:** Only increments generation counter when `incoming > currentWatermark`; duplicate or older watermarks return `{ advanced: false, generation }` idempotently without touching unrelated prefixes.
   - **Durable pending-invalidation port:** `PendingInvalidationStorePort` (`enqueue(record)`, `list()`, `acknowledge(id)`) retains invalidations durably during Redis outages; `createDbCacheCoordinator` bypasses cache to the authorized live source loader on Redis failure and flushes pending invalidations on recovery. `db-invalidation_test.ts` proves restart durability against a real `Deno.openKv` temp-file `PendingInvalidationStorePort` and proves live atomic Lua `EVAL` against disposable Garnet 2.2.14 (`--lua --lua-transaction-mode`) using a tiny self-contained RESP2 TCP client over `Deno.connect` inside the test file (zero `ioredis` dependency in `packages/sdk`, zero silent skips).

4. **Materialized View Refresh Coordination:**
   - `createMaterializedViewRefresher` uses a distinct advisory-lock namespace `netscript:mv:${target}:${space}:${view}` (never colliding with `netscript:migration:${target}` in `identifiers.ts`) and requires explicit `migration_owner` provisioning of `<space>.__ns_mv_watermarks` via `ensureMaterializedViewWatermarkTable` (never implicit `CREATE TABLE` under `tenant_runtime`).
   - Marks dirty and persists highest pending watermark before scheduling a single 100 ms debounce timer (configurable `debounceMs`, default `100`) from the first dirty event without extending on subsequent commits in that window.
   - Coalesces per-process via `createSingleflight({ softTtlMs: 0, staleWhileRevalidateMs: 0 })` keyed by `${target}:${space}:${view}` and coordinates across replicas via PostgreSQL session advisory lock (`pg_advisory_lock(k1, k2)`).
   - Under the advisory lock, rechecks the durable pending watermark, verifies `pg_matviews.ispopulated = true` + unique index (`pg_index.indisunique` matching `ViewDescriptor.materialized.uniqueIndex`), runs `REFRESH MATERIALIZED VIEW CONCURRENTLY`, commits, persists published watermark, and ONLY THEN calls `onPublished` to advance the SDK cache generation.
   - A newer commit arriving mid-refresh advances pending watermark and schedules a follow-up refresh; a failed refresh leaves the view dirty and retryable without publishing generation; reads while dirty execute caller's authorized live fallback or wait within `readDeadlineMs` (failing with retryable `DbError('db.connection.timeout')` if exceeded). Cross-tenant materialized views are verified to hold zero `SELECT` privilege for `tenant_runtime` / `netscript_app_tenant`.

5. **RFC 0009 `bindCdcStreamProxy` + Durable Streams Publisher:**
   - `createCdcStreamPublisher` maps `CdcCommitContract` changes onto per-stream-key `StreamProducerPort` instances (`upsert`/`delete` with `messageId = eventId`, `correlationId = commit.checkpoint`), validates receipts strictly following `stream-command-sink.ts:69-81` (`receipt.accepted === true`, `receipt.completion instanceof Promise`, `outcome.status === 'delivered' && Number.isSafeInteger(outcome.attempts) && outcome.attempts > 0`), and throws `CdcStreamDeliveryError` on `'rejected' | 'cancelled' | 'delivery-unknown'` so PG WAL never acks before durable `'delivered'`.
   - `bindCdcStreamProxy(endpoint, projection, options)` wraps RFC 0009 `bindStreamProxy`, enforcing `endpoint.clientAuth`, fail-closed `authorize`, `resolveStreamKey(grant)` -> deterministic stream path `/${projection.slotName}/${encodeURIComponent(streamKey)}`, `recheck`, and `revocationSource`. Compatible with both default `ReadableStream` SSE and upstream `startStreamsService({ tcpConnSse: true })` (tested against both in `db-cdc-proxy_test.ts`).

6. **Trigger & Worker Dispatch Proofs:**
   - Proven in `realtime_test.ts` through existing `@netscript/plugin-workers-core` (`SchedulerPort` + `KvWorkerIdempotencyStore`) and `@netscript/plugin-triggers-core` (`TriggerProcessor` + `KvTriggerIdempotencyStore`) keyed idempotently on `${projection}:${event.pk}:${lsn}`. Production PostgreSQL bindings remain scoped to W5 (`#2795`).

## Exact Planned Public Export Closure (`<= 20` per Subpath, 0 Defaults, 0 `private-type-ref`)

### 1. `@netscript/database-drizzle-postgres/realtime` (`./src/realtime/mod.ts` — **20** exports: 9 values + 11 types)
- **Values (9):**
  1. `defineRealtimeQueries`
  2. `createEmbeddedRealtime`
  3. `defineCdcStreamProjection`
  4. `createPostgresCdcPort`
  5. `verifyCdcPrerequisites`
  6. `ensureMaterializedViewWatermarkTable`
  7. `createMaterializedViewRefresher`
  8. `createCdcFanoutDeliverer`
  9. `makeRealtimeIdempotencyKey`
- **Types (11):**
  10. `RealtimeQueryConfig`
  11. `RealtimeEvent`
  12. `RealtimeCollection`
  13. `EmbeddedRealtimeRuntime`
  14. `CdcStreamProjection`
  15. `CdcStreamProjectionOptions`
  16. `CdcProjectedChange`
  17. `PostgresCdcPortOptions`
  18. `PostgresCdcPreflightReport`
  19. `MaterializedViewRefresher`
  20. `CdcDurableSink`
  *(Note: `MaterializedViewRefreshOptions` and `ensureMaterializedViewWatermarkTable` options use inline `Readonly<{ ... }>` or folded parameter shapes so ZERO unexported named interfaces leak under `doc:lint` and total stays strictly `20 <= 20`.)*

### 2. `@netscript/sdk/cache/db-invalidation` (`./src/cache/db-invalidation.ts` — **18** exports: 8 values + 10 types)
- **Values (8):**
  1. `buildDbCachePrefix`
  2. `buildDbCacheQueryKey`
  3. `encodeMonotonicWatermark`
  4. `compareWatermarks`
  5. `defineDbCacheRegistry`
  6. `createMemoryDbCacheGenerationStore`
  7. `createRedisDbCacheGenerationStore`
  8. `createDbCacheCoordinator`
- **Types (10):**
  9. `DbCacheScope`
  10. `DbCacheRegistryEntry`
  11. `DbCacheRegistry`
  12. `DbCacheGenerationStore`
  13. `PendingInvalidationStorePort`
  14. `PendingInvalidationRecord`
  15. `RedisEvalClient`
  16. `DbCacheCoordinatorOptions`
  17. `DbCacheCoordinator`
  18. `DbCacheCommitInput`

### 3. `@netscript/plugin-streams-core/cdc` (`./cdc.ts` — **10** exports: 3 values + 7 types)
- **Values (3):**
  1. `bindCdcStreamProxy`
  2. `createCdcStreamPublisher`
  3. `CdcStreamDeliveryError`
- **Types (7):**
  4. `CdcProjectionContract`
  5. `CdcChangePayloadContract`
  6. `CdcCommitContract`
  7. `CdcStreamProxyOptions`
  8. `CdcStreamPublisherOptions`
  9. `CdcStreamPublisher`
  10. `CdcStreamDeliveryFailureReason`

## Open-Decision Sweep

All W4 technical, protocol, packaging, and test-client questions are locked:
- `drizzle-pulse@0.5.0` HTTP polling routes: never exposed; embedded-only (`pull: false`) + `@netscript/plugin-streams` RFC 0009 proxy.
- `drizzle-pulse@0.5.0` `.parse()` vs `StandardSchemaV1`: bridged synchronously in `src/realtime/standard-schema.ts`.
- `drizzle-pulse@0.5.0` single-PK vs composite-PK: single-PK via `createEmbeddedRealtime`; composite-PK multi-tenant via `createPostgresCdcPort` (`drizzle-orm/postgres/cdc`).
- `endLsn` vs `commitLsn` & `done: false` chunking: buffered per `xid` until `done: true`; `checkpoint = ${sourceGenerationId}:${endLsn}`; `eventId = ${sourceGenerationId}:${commitLsn}:${changeOrdinal}`.
- Mid-stream `relation` `REPLICA IDENTITY` downgrade: re-verified on every `relation` announce, failing closed.
- `spec.after`, `onResume`, `SlotInvalidatedError`: locked above (`system-changed` always terminal; `confirmedFlush > after` returns `'recreate'` & rotates `sourceGenerationId`).
- Snapshot literal: validated `/^[0-9A-Fa-f-]+$/` + `quoteLiteral`.
- Redis Lua 5.1 64-bit LSN comparison: fixed-width 16-char lowercase zero-padded hex string comparison (exact for all uint64 LSNs).
- Redis live test client: self-contained RESP2 TCP client over `Deno.connect` inside `db-invalidation_test.ts` against Garnet 2.2.14 (`--lua --lua-transaction-mode`) with zero `ioredis` in `packages/sdk`.
- Durable pending invalidations: `PendingInvalidationStorePort`, proven across restarts with `Deno.openKv` temp store.
- MV advisory lock & watermark table: distinct `netscript:mv:${target}:${space}:${view}` lock hash + explicit `migration_owner` `ensureMaterializedViewWatermarkTable`.

## Deferred Scope

- **W5 (`#2795` + `#3057`):** First-party plugin PostgreSQL 18 spaces (`ns_auth`, `ns_sagas`, `ns_workers`, `ns_triggers`), Better Auth Drizzle adapter, `@netscript/service` vertical slice & concurrent SQL spans proof.
- **W6 (`#2796`):** CLI verbs, AutoSeed, Aspire 17 AppHost auto-WAL wiring.
- **W7 (`#2797`):** Multi-engine adapters (MySQL, MSSQL, Turso, SQLite, gated PGlite) & non-PG views.
- **W8 (`#2798`)–W10 (`#2800`) & `#3075`:** Governed MCP, Prisma decommissioning, release gate & `finance` starter.

## Commit Slices (< 30 files per slice)

### Slice 1 — Catalog Pins, Locks & `@netscript/database-drizzle-postgres/realtime` Core (21 files)
- **Files:**
  - `deno.json`, `deno.lock`, `packages/fresh-ui/deno.lock`, `packages/cli/e2e/fixtures/desktop-native/deno.lock`, `resources/examples/expo-streams/deno.json`, `resources/examples/expo-streams/deno.lock`, `packages/fresh/tests/type-fixtures/streamdb-consumer-deno.json`, `packages/plugin-streams-core/tests/type-fixtures/producer-consumer-deno.json`, `.llm/tools/docs/snippet-compiler_test.ts` (`57 → 59`)
  - `packages/database-drizzle-postgres/deno.json` (add `./realtime` export, `@netscript/kv`, `@drizzle-team/minipg`, `drizzle-pulse`, update `tasks.check`)
  - `packages/database-drizzle-postgres/docs/architecture.md` (document `src/realtime/` isolation boundary)
  - `packages/database-drizzle-postgres/src/realtime/{mod,types,standard-schema,embedded,projection,cdc-port,materialized-view,fanout}.ts` (every file `<= 400` LOC, 20 exports in `mod.ts`, 0 `any`, 0 `as unknown as`, strict `isolatedDeclarations: true`)
  - `packages/database-drizzle-postgres/tests/{manifest_test,graph_test,declarations_test}.ts` (updated for 7 entrypoints, exact 20-export `./realtime` check, strict `./realtime` isolation: zero `drizzle-pulse`/`@drizzle-team/minipg`/`@netscript/kv` in the 6 other subpaths and zero `effect`/`drizzle-kit`/`testing` in `src/realtime/`)
- **Gates:** `deno task --cwd packages/database-drizzle-postgres check`, `deno task doc:lint --root packages/database-drizzle-postgres`, `deno task deps:check`, `deno test --allow-all --unstable-kv packages/database-drizzle-postgres/tests/{manifest,graph,declarations,postgres_unit}_test.ts`, `deno test --allow-all --unstable-kv .llm/tools/docs/snippet-compiler_test.ts`.

### Slice 2 — `@netscript/sdk/cache/db-invalidation` & Live Garnet/Redis Invalidation Suite (4 files)
- **Files:**
  - `packages/sdk/deno.json` (add `./cache/db-invalidation` export, `@netscript/kv` sibling import, update `tasks.check`)
  - `packages/sdk/src/cache/db-invalidation.ts` (`<= 450` LOC, 18 exports, 0 defaults, 0 static `ioredis` / `node:*`)
  - `packages/sdk/src/cache/db-invalidation_test.ts` (in-flight load generation fence, duplicate/older 64-bit LSN watermark idempotency, unrelated prefix isolation, Redis outage cache bypass + durable `Deno.openKv` restart-surviving pending-invalidation flush, missed local notification safety, `execute()` `shared`/`stale` assertions, live Garnet 2.2.14 `--lua --lua-transaction-mode` RESP2 `EVAL` proof)
  - `packages/sdk/tests/query/define-services-browser-import_test.ts` (assert `./cache/db-invalidation` has zero `ioredis` and zero `node:*` static edges)
- **Gates:** `deno task --cwd packages/sdk check`, `deno task doc:lint --root packages/sdk`, `deno test --allow-all --unstable-kv packages/sdk/src/cache/db-invalidation_test.ts packages/sdk/tests/query/define-services-browser-import_test.ts`.

### Slice 3 — `@netscript/plugin-streams-core/cdc` (`bindCdcStreamProxy`, `createCdcStreamPublisher`) & `plugins/streams/tests/db-cdc-proxy_test.ts` (5 files)
- **Files:**
  - `packages/plugin-streams-core/deno.json` (add `./cdc` export, `@netscript/contracts` import, update `tasks.check` & `publish.include`)
  - `packages/plugin-streams-core/cdc.ts` (`<= 120` LOC, 10 exports, 0 defaults)
  - `packages/plugin-streams-core/src/application/proxy/bind-cdc-stream-proxy.ts` (`<= 220` LOC)
  - `packages/plugin-streams-core/src/application/cdc-stream-publisher.ts` (`<= 220` LOC, reusing `stream-command-sink.ts:69-81` receipt guards)
  - `plugins/streams/tests/db-cdc-proxy_test.ts` (end-to-end real `startStreamsService` — both default `ReadableStream` SSE and `tcpConnSse: true` — + `DurableStreamProducer` + `bindCdcStreamProxy`: tenant-scoped delivery, cross-tenant denial, append-before-ack failure preventing WAL ack, `rejected`/`cancelled`/`delivery-unknown` handling, mid-stream subscriber revocation closing stream cleanly, paired retract+upsert on tenant move)
- **Gates:** `deno task --cwd packages/plugin-streams-core check`, `deno task doc:lint --root packages/plugin-streams-core`, `deno test --allow-all --unstable-kv plugins/streams/tests/db-cdc-proxy_test.ts`.

### Slice 4 — Live PostgreSQL 18.7 `realtime_test.ts`, Reference Docs, Carriers & Full Merge Gates (~10 files)
- **Files:**
  - `packages/database-drizzle-postgres/tests/realtime_test.ts` (live PG 18.7 with `wal_level = logical`: embedded `drizzle-pulse` + `StandardSchemaV1` args bridge + column pruning + composite-PK refusal + zero HTTP polling; `DbCdcPort` composite-PK `(tenant_id, id)` + preflight & mid-stream `relation` `REPLICA IDENTITY` negative controls + `REPEATABLE READ` exported-snapshot backfill + resumed live WAL + `done: false` chunk assembly + unroutable fail-closed + tenant-move paired retract+upsert + forced append-before-ack crash verifying unacked replay & `idleAck` non-advancement + `onResume` recreate; `pgMaterializedView` `CONCURRENTLY` 100 ms single-window debounce + 2-replica advisory-lock concurrency `<= 1` + failed refresh leaving view dirty without publishing generation + mid-refresh commit follow-up & recovery watermark publication + dirty read fallback/deadline + cross-tenant MV zero `tenant_runtime` grant; reactive worker & trigger enqueue proofs against `SchedulerPort` + `KvWorkerIdempotencyStore` and `TriggerProcessor` + `KvTriggerIdempotencyStore` proving zero duplicate durable side effects on `(event.pk, lsn)` replay)
  - `packages/database-drizzle-postgres/README.md`
  - `docs/site/reference/database-drizzle-postgres/index.md` (`mode: complete` covering all 7 entrypoints), `docs/site/reference/sdk/index.md` (adding `./cache/db-invalidation`), `docs/site/reference/plugin-streams-core/index.md` (adding `./cdc`)
  - `.llm/tools/docs/check-exports-drift.ts` (`six` -> `seven` PostgreSQL 18 Drizzle adapter entrypoints)
  - Generated carriers (`gen:assets-barrel`, `gen:agent-docs-prose`, `gen:mcp-export-corpus`, `gen:publish-assets`, `aspire-surface-manifest.tsv`)
- **Gates:** Exact RFC W4 command (`deno test --allow-all --unstable-kv packages/database-drizzle-postgres/tests/realtime_test.ts packages/sdk/src/cache/db-invalidation_test.ts plugins/streams/tests/db-cdc-proxy_test.ts`), full W3 live suite + `verify-compiled.ts`, `quality:gate`, `publish:dry-run` (all 50 members), `docs:copy`, `docs:exports-drift`, `docs:jsdoc-examples`, `check-public-jsdoc-codenames_test.ts`, `locked-fixture_test.ts`, `postgres-normalizer_test.ts`, `scaffold.runtime --cleanup`, and independent Helium `IMPL-EVAL`.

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
| F-8 | Dependency & lock hygiene (incl. both reference locks + `fresh-ui` private lock) | `deno task deps:check` |
| F-9 | Minimal permission declarations & compiled binary exclusion of `./realtime` | `verify-compiled.ts` + README permissions |
| F-10 | Error sanitization & fail-closed boundaries (zero SQL/credential/extra-column leaks; non-secret `onWarning`) | `realtime_test.ts`, `db-cdc-proxy_test.ts`, `postgres_unit_test.ts` |
| F-11 | Deterministic tests with explicit negative controls & zero skipped mandatory live cases | `realtime_test.ts`, `db-invalidation_test.ts`, `db-cdc-proxy_test.ts` |
| F-12 | Documentation accuracy, copy rules & export-drift parity | `docs:copy`, `docs:exports-drift`, `docs:links`, `docs:tagline:check` |
| F-13 | Saga and runtime invariants | `n/a` (Archetype 2; saga space binding is W5) |
| F-14..F-19 | Generated carriers, Aspire parity, Streams types, full workspace lint/fmt/test | All 5 carrier checks + `check:streams-types` + `scaffold.runtime --cleanup` |
| F-21 | Independent plan & implementation evaluation | Fresh read-only Gemini Helium (`high`) sessions |

## JSR Readiness Rubric (`jsr-audit`)

- **Exports & entrypoints:** Every new subpath (`./realtime` 20, `./cache/db-invalidation` 18, `./cdc` 10) has explicit `deno.json` export entries, matching `tasks.check` coverage, `@module` JSDoc, `@example` blocks compiling cleanly under `docs:jsdoc-examples`, zero default exports, `<= 20` named exports, and `0` `private-type-ref` / `missing-jsdoc` / `slow-type` diagnostics under `deno task doc:lint`.
- **Packaging:** `publish.include` / `publish.exclude` retains all new runtime modules (`cdc.ts`, `src/realtime/**/*.ts`, `src/cache/db-invalidation.ts`) and excludes `*_test.ts` / `tests/**`; `materializeCatalogImports` expands all `catalog:` pins (`@drizzle-team/minipg`, `drizzle-pulse`, etc.) cleanly; `deno task publish:dry-run` passes across all 50 workspace members.
- **No internal codenames in published JSDoc:** Verified by `.llm/tools/fitness/check-public-jsdoc-codenames_test.ts`.

## Risk Register & Mitigations

| Risk | Mitigation |
| --- | --- |
| `drizzle-pulse@0.5.0` rejects composite PKs and requires `.parse()` | Encapsulate `StandardSchemaV1 -> .parse()` bridge in `standard-schema.ts`; explicitly refuse composite-PK tables in `createEmbeddedRealtime` with `db.capability.unsupported` and handle composite PK `(tenant_id, id)` in `createPostgresCdcPort` (`drizzle-orm/postgres/cdc`). |
| `drizzle-pulse` / `@drizzle-team/minipg` / `@netscript/kv` leaking into non-realtime subpaths or compiled binary | Isolate exclusively under `packages/database-drizzle-postgres/src/realtime/`; assert zero leakage across all 6 other subpaths in `graph_test.ts` and keep `./realtime` excluded from `verify-compiled.ts`. |
| `ioredis` leaking into `@netscript/sdk` browser bundles | Use narrow structural `RedisEvalClient` port in `db-invalidation.ts` + RESP2 TCP client inside `db-invalidation_test.ts` (zero `ioredis` in `packages/sdk`); assert in `define-services-browser-import_test.ts`. |
| Lua 5.1 53-bit float precision truncating 64-bit PG LSN comparisons | Normalize all PG `X/Y` and uint64 watermarks to fixed-width 16-char lowercase zero-padded hex strings and compare lexicographically in Lua. |
| Flaky timing in 100 ms MV debounce or WAL delivery tests | Inject optional `debounceMs` (default `100`) and test real 100 ms debounce + live PG 18.7 `wal_level = logical` with deterministic promise barriers (zero blind `sleep` races). |
| Reference lockfiles / standalone consumer catalogs drifting on 2 new catalog pins | Mirror `@drizzle-team/minipg` & `drizzle-pulse` in all 3 standalone consumer catalogs, refresh all 4 lockfiles (`deno.lock`, `fresh-ui`, `desktop-native`, `expo-streams`), update `snippet-compiler_test.ts` (`57 -> 59`), and verify `deps:check` + `locked-fixture_test.ts`. |
