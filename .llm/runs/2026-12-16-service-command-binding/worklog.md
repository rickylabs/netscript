# Service command binding and read cache, 2026-12-16

Draft #2991 targets #2989 from `6034447559824ce8b1ebc054d50bc88a2087b0e8`. This is partial
implementation evidence for RFC 0023 D/E, #2949 and #2954 under #2934. All local probes used
CPU 0. No shared rig, Docker, scaffold runtime or scored workload was used.

## Decision and drift

- The binding uses the existing command executor, conflict mapper at the composition root,
  verified service principal and detached HTTP metadata. Local context is trusted. It validates
  explicit executor budgets at construction and implicit ones when binding. Direct legacy
  executors retain their 5,000 ms default.
- Reuse the KV parent for fenced loading, key ownership, grouping, bounded eviction and repairs.
  Map opaque keys on both commit and replay before output. Mapping failures increment a redacted
  counter. Cache storage and repair diagnostics use the existing cache event callback.
- Use detailed inputs, strict body objects, path-only coercion and absent-body DELETE for the
  example routes. Leave smart coercion defaults alone. The existing response header plugin
  covers both quota and explicit opt-in.
- The first real checkout test returned 500. With a single occupied connection and 300 ms max
  wait, Prisma 7.10.1 reported P2028 before callback entry without a SQLSTATE. Commit
  `c0beac914` classifies only that admission shape as retryable. The same code after callback
  entry still fails closed. This small database change is needed for the service 503.

## Results

- 119 focused service tests passed with zero ignored, including negative type probes, actual
  HTTP authorization, input rejection, 413, native RPC, typed business errors, cancellation,
  deadline, replay, ambiguous commit, mapper failure, failed eviction and queued repair. Two
  Redis clients fenced a delayed fill across two writes and maintained tenant isolation.
- 17 PostgreSQL error adapter tests and four parent Redis integration tests passed. The latter
  include the five-second disconnect, bounded inline wait and observed repair before expiry.
  Seven service invalidation and read tests also passed with only KV imports mapped read-only to
  the later #2989 revision `108dffd9b3930112b271f4ec898716dff3142d3a`.
- Deno check, lint and formatting passed for 179 service TypeScript files and the two changed
  database TypeScript files. `deno task quality:gate` passed with warnings. The commands entry
  passes documentation lint. `deno task doc:lint --root packages/service` reports one existing
  private reference to `NetScriptMcpMeta` through root/auth at
  `packages/contracts/src/domain/procedure-meta.ts:205`. Those paths are unchanged.
- The RFC consumer and negative probes type-checked against local D/E exports. Sections outside
  this change retain their design declarations. The generated Prisma probe below uses the
  pre-existing command-store fixture bridge. The production adapter must be verified separately.

## Native probe

Private PostgreSQL 18.6 on a Unix socket, Prisma 7.10.1, private loopback Redis 7.0.15 and
a loopback Deno HTTP server produced the following result on the final pass.

```json
{"version":{"server_version":"18.6"},"checkout":{"status":503,"code":"SERVICE_UNAVAILABLE"},"burst":12,"ids":1,"conflict":409,"rejection":422,"serial":503,"busy":"COMMAND_IN_PROGRESS","effects":[2,2,2],"invalidations":13}
```

All twelve duplicate POSTs returned 201 with the same ID. Only one handler ran and persisted one
project, receipt and outbox row. All twelve responses derived cache keys. Key reuse returned 409.
A declared 422 and a database-raised 40001 (redacted 503) left counts and cached data unchanged.
An admitted duplicate behind a held leader returned 409 with 1,000 ms retry advice. Only the
leader committed. This accounts for the second row in each table and thirteenth invalidation.
A separate pool of one with the connection held returned 503 without entering the handler.
The probe shuts down its HTTP listener, cache, Redis client and Prisma pools. Disposable servers
were stopped by their launchers.

## Reproduction

From the repo root use an empty private PostgreSQL 18 database named `postgres` on port 5432
with Unix socket directory `COMMAND_POSTGRES_SOCKET` and test role `node`. Apply
`packages/database/tests/fixtures/command-store/migration.sql` once to the empty database.
Set `NETSCRIPT_TEST_REDIS_URL` to a disposable Redis on 127.0.0.1. Use a fresh database for
each run. The probe inserts test rows and never resets an existing schema.

```bash
run=.llm/runs/2026-12-16-service-command-binding
scratch=.llm/tmp/service-binding
deno run --frozen --allow-read --allow-write="$scratch" "$run/prepare.ts"
deno run --frozen -A npm:prisma@7.10.1 generate --schema "$scratch/schema.prisma"
if ! test -f "$scratch/deno.lock"; then cp deno.lock "$scratch/deno.lock"; fi
opts=(--unstable-kv --config="$scratch/deno.json" --lock="$scratch/deno.lock")
deno check "${opts[@]}" --frozen=false "$run/pg-check.ts" "$scratch/consumer.ts"
deno check "${opts[@]}" --frozen "$run/pg-check.ts" "$scratch/consumer.ts"
deno run "${opts[@]}" --frozen -A "$run/pg-check.ts"
deno run --allow-read --allow-run --allow-write .llm/tools/run-deno-test.ts -- \
  --unstable-kv --frozen -A packages/service/tests/{command*,handlers,procedure-pipeline-stage1a,procedure-pipeline-stage1b-auth,procedure-pipeline-stage1b-nested,procedure-pipeline-stage1b-principal,rpc-debug-redaction,rpc-protocol-guard,service-builder,wire-rpc-perf-options}_test.ts
deno run --allow-read --allow-run --allow-write .llm/tools/run-deno-test.ts -- \
  --unstable-kv --frozen -A packages/database/tests/commands-postgres-errors_test.ts packages/kv/tests/read-cache-redis_test.ts
```

The generated client needs a scratch compiler config without isolated declarations. Only that
scratch lock is writable for the initial check. Generated files and machine paths stay local.

## Integration and remaining evidence

- #2979 shares the executor. Preserve timeout validation, policy retention and the confirmed
  commit boundary when integrating combined SQL.
- #2962 shares handler error processing. Keep a single log record and classify input and cache
  failures before generic normalization.
- #2980 shares builder and handler configuration. Keep trace detail alongside validation status.
- #2988 shares builder and pipeline work. Retain exactly one response-header plugin with quota,
  explicit opt-in or both.
- Keep the issues open for the combined stack, clean scaffold runtime, independently buildable
  consumer under 250 application and 350 total lines with zero application build scripts,
  generated output and token counts, second mutation cost, and the matched PG18 Batteries
  conformance, SQL/Redis counts, throughput and p99.

## Cache integration and client errors

The merge at `70576e873` includes #2989 at `108dffd9b`. Its tree
`d1c3f94916483df9c9f414b2bc3871e00625fe25` passed 61 existing checks. A separate SDK probe
exposed an error-contract gap. An unavailable read cache produced HTTP 503 with the right
code, but both SDK transports classified it as undeclared. The contract's error data schema
requires an object even when all fields are optional.

The tests at `7a4bce398` reproduce the failure via real loopback HTTP, the in-process SDK
and a bound command. At `4a440f064` the service supplies empty data for declared 401 and
503 errors. oRPC validates the actual schema. An undeclared route still returns no data
and remains untyped. No cache reason, command cause or principal details are exposed.

With a private Redis 7.0.15 server, the following selection passed 166 tests with zero
skips on CPU 0. The scoped check, lint, format, command documentation and quality gates
passed. Existing warnings remain. The original PostgreSQL probe above was not repeated
for the error projection change.

```bash
deno run --allow-read --allow-write --allow-run .llm/tools/run-deno-test.ts -- \
  --unstable-kv --allow-all --cached-only --frozen \
  packages/sdk/tests/integration/declared-cache_test.ts \
  packages/service/tests/{command*,handlers,procedure-pipeline-stage1a,procedure-pipeline-stage1b-auth,procedure-pipeline-stage1b-nested,procedure-pipeline-stage1b-principal,rpc-debug-redaction,rpc-protocol-guard,service-builder,wire-rpc-perf-options}_test.ts \
  packages/database/tests/commands-postgres-errors_test.ts packages/kv/tests/read-cache*_test.ts
```

Set `NETSCRIPT_TEST_REDIS_URL` to a disposable loopback instance and
`NETSCRIPT_TEST_REDIS_SERVER` to its executable for the Redis cases.

## Independent review corrections

The review of the initial service changes with the revised cache found two defects.
Both reproduced at `799c8b506`. Test `900686d38` returned HTTP 500 for an otherwise
valid PATCH carrying a 257-byte request ID. The export corpus check also failed.

- `8cbdd723d` keeps valid HTTP IDs and substitutes a UUID when the resolved ID falls
  outside the command envelope's UTF-8 byte limit. Local envelope validation is unchanged.
  The test covers ASCII IDs at 256 and 257 bytes and multibyte IDs at 256 and 258 bytes.
  Repeating each request with a different header leaves one receipt and one outbox
  message with the original correlation ID.
- `08541d5f7` documents the fallback and the fresh context needed for a trusted local call.
  The HTTP snapshot stays attached for the bound handler to verify identity and key.
- `0a23d8279` regenerates only the service root and commands entries. Decoding the rows
  verified all six command exports plus `responseHeaders` and `validationStatus`.
  `deno task check:mcp-export-corpus` passed with the same hash as the generator.

The Redis-backed selection above passed 167 tests with zero skips. Scoped check, lint,
format, command documentation lint, service README structure, and the quality gate
passed with existing warnings. Repeat `deno task check:mcp-export-corpus` after integrating
other changes to the builder and generated entries. Full scaffold and matched workload
acceptance remain open.
