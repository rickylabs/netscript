---
rfc: 0023
title: Production defaults for a compiled NetScript service
status: Accepted
authors: ["@rickylabs"]
created: 2026-12-16
accepted: 2026-12-16
tracking-issue: https://github.com/rickylabs/netscript/issues/2934
target-milestone: 0.0.12
---

# Production defaults for a compiled NetScript service

## Summary

A service author should decide who can call a procedure, what a transaction changes and what
happens after it commits. Today that author also has to adapt a Prisma transaction, unpack a quota
from a cache key, forward trace context, run a relay loop and maintain a compiler script. This
design moves that repeated work into the existing NetScript packages. Each capability is
independently selectable. A service that uses none of them keeps its current behavior.

**Decision, 2026-12-16.** The maintainer accepted decisions A–G for the Deno, Prisma and
PostgreSQL stack after two design reviews and revisions in
[PR #2959](https://github.com/rickylabs/netscript/pull/2959). The
[tracking issue](https://github.com/rickylabs/netscript/issues/2934) remains open for
implementation and verification. The examples describe the accepted contracts. Availability,
compatibility, code size and performance still require the checks below. The experiments
remain optional and do not change runtime defaults.

## Motivation

The 0.0.11 PostgreSQL 18 Batteries example has 413 application lines, 63 configuration lines, 202
build lines and no counted scaffold lines. Eliminating the build scripts alone leaves 476 lines.
Reaching fewer than 250 application lines requires removing at least 164 more from the application
itself. The three largest files are the service wiring (177), relay worker (81) and database module
(53). The domain queries, schemas and authorization decisions should still be easy to find.

The same run recorded 7.36 SQL statements per request in the 50 requests/s diagnostic mix and 36
spans for one sampled create. The SQL count includes transaction control and background polling.
A per-command saving cannot be inferred from the aggregate.
The separate 0.1.0 preview memory screen used a different stack. Its 835 MiB at 200 requests/s on
four vCPUs motivates a new measurement by role. Establish the 0.0.11 baseline independently.

| Decision | User owns | Framework owns | Work |
| --- | --- | --- | --- |
| A. Build and start | Entrypoints, permissions, role and replica count | Bundle, compile, required assets and lifecycle | #2946, #2738 |
| B. Connections | Total budget and role overrides | Deterministic allocation and validation | #2955 |
| C. Admission | Verified identity, limit and bucket scope | Validation, atomic reservation and response | #2953, #2935, #2940 |
| D. Writes | Command, authorization, transaction body and event | Bridge, envelope, replay and error projection | #2947, #2949, #2939, #2943 |
| E. Reads | Visibility partition, key, lifetime and data loader | Read-through, local coalescing and post-commit eviction | #2954, #2949 |
| F. Delivery | Sink effects, deduplication and terminal action | Bounded relay, recovery and trace propagation | #2937, #2944, #2948 |
| G. Diagnostics | Sampling, verbosity and operator policy | Correct attribution and minimal idle work | #2936, #2938, #2941, #2942, #2945, #2950, #2952, #2956 |

## Guide-level explanation

### Compile one service

After generating the application's Prisma client, build the entrypoint directly. A shared
binary selects the role before constructing clients. Both processes inherit the same compiled
heap policy. Use separate web and relay entrypoints when their heap or permission needs differ.

```sh
netscript compile src/main.ts --out dist/app --otel --allow-net --allow-env --allow-read=/proc/self/limits
dist/app web
# In a separate process
dist/app relay
```

The build prints its target, bundled status, included worker entrypoints, tracing capability and
artifact size. It produces no deployment manifests. The existing workspace command
`netscript deploy build` continues to work.

### Make the common policies explicit once

These excerpts show how an existing service would use the additions. The application supplies
`router`, `authenticator`, `authorizer`, `kv` and a function that validates a principal's quota.
The database holds the limit. The procedure stage reads it from the verified principal.

```ts
const service = createService(router, { name: 'notes', version: '1.0.0' })
  .withAuthn({ authenticator })
  .withAuthz({ authorizer })
  .withProcedureRateLimit({
    store: createKvRateLimitStore(kv, { prefix: ['notes-quota-v1'], variable: true }),
    anonymous: 'deny',
    windowMs: 60_000,
    limit: ({ principal }) => quotaFrom(principal),
  })
  .withRPC({ validationStatus: 422, smartCoercion: false, responseHeaders: true, traceDetail: 'compact' });
```

A numeric `limit` still works. The resolver sees a verified principal. Choose `anonymous: 'deny'`
to require one, or set a separate positive budget for unauthenticated public calls.

### Write through the existing command boundary

The application defines a command with [RFC 0003](0003-command-composition-kit.md). It keeps the
response codec, idempotency scope, fingerprint, version, audit policy, transactional ORM call and
`ctx.publish(...)`. The procedure binds the original definition once. The following example assumes
that authenticated subjects are unique across the application and that the event carries the same
tenant and normalized note ID as the authenticated write.

```ts
const transactions = prismaTransactions(prisma);
const notifyCommitted = createPostgresOutboxNotifier(prisma, 'notes_outbox_v1');
const store = createPostgresCommandStore(transactions, {
  transactionTimeoutMs: 5_000, notifyCommitted,
});
const executor = createCommandExecutor({
  store, transactionTimeoutMs: 5_000, receiptClaimWaitMs: 1_000,
});
const notes = createReadCache<Note>(kv, { namespace: 'notes-v1', ttlMs: 30_000 });
const writePolicy = {
  keyMode: 'sha256-hex',
  mapConflict: throwCommandContractError,
  invalidate: ({ value, principal }: { value: Id; principal: Principal }) => [
    notes.key(tenantOf(principal), String(value.id)),
  ],
} as const;
const update = bindCommand(executor, updateNote, {
  ...writePolicy,
  input: (input: Note, principal) => ({ ...input, tenant: tenantOf(principal) }),
});
const edit = os.notes.edit.handler(update);
const remove = os.notes.remove.handler(bindCommand(executor, deleteNote, {
  ...writePolicy,
  input: (input: Id, principal) => ({ ...input, tenant: tenantOf(principal) }),
  output: () => undefined,
}));
```

Both commands return an object containing the note ID. DELETE projects that receipt to an
empty 204 after deriving the cache key. Both operations use the example's existing HTTP
key encoding. Existing services passing keys directly keep literal mode. A second write
reuses the trace carrier, header parser, transaction adapter, conflict mapper and relay.

### Run a relay

```ts
const relayStore = createPostgresCommandOutboxRelayStore(transactions, {
  transactionTimeoutMs: 5_000, recovery: true, root: prisma,
});
const postgresListener = createPostgresRelayListener({ connectionString, channel: 'notes_outbox_v1' });
await runCommandRelay({
  store: relayStore,
  sinks: new Map([['audit', auditSink]]),
  wakeup: postgresListener,
  maxFailures: 3,
  terminalPolicy: 'dead-letter-v1',
  onTerminal: saveDeadLetter,
  signal: shutdown.signal,
});
```

Here `prisma` and `transactions` belong to the relay role. The host owns the shutdown
signal. The audit sink deduplicates on the stable event ID. It receives
the claim number and the trace parent without querying the outbox. The listener uses one
reserved connection. A terminal callback records the stable ID and failure even if decoding
failed. A relay can share a process with the web service when the application explicitly
starts both and awaits both shutdowns.

## Reference-level explanation

### Contracts and boundaries

The [compile-only consumer](../.llm/runs/2026-12-16-service-production-defaults/consumer.ts)
specifies the TypeScript signatures for B–G. It uses the current command definition, contract
mapper, PostgreSQL store and oRPC handler types. New APIs are declarations here. The callback
fixture models a generated client. It cannot establish runtime behavior or Prisma compatibility.
Check it with `deno check --unstable-kv --cached-only --frozen .llm/runs/2026-12-16-service-production-defaults/consumer.ts`.
The implementation gate must repeat these probes with actual exports and a generated Prisma client.

Use the existing [public surface](../docs/architecture/doctrine/02-public-surface.md),
[composition rules](../docs/architecture/doctrine/07-composition-and-extension.md) and
[runtime guarantees](../docs/architecture/doctrine/08-runtime-state-failure.md). No new package,
global service registry, implicit transaction, or second command definition language is proposed.

| Accepted addition | Location | Contract owner |
| --- | --- | --- |
| Single-entrypoint compile action | `@netscript/cli` | CLI tooling, archetype 6 |
| `allocateConnections` | `@netscript/database/adapters/postgres` | Allocation policy, archetype 1 |
| Fixed-window resolver | `@netscript/service/rate-limit` and the existing builder | Builder, archetype 4 |
| `prismaTransactions` | `@netscript/database/commands/prisma` | Adapter, archetype 2 |
| Optional `reserveFixedWindow`, `openFill`, `fill`, `evict` | `@netscript/kv` ports and capable adapters | Storage, archetypes 1 and 2 |
| `bindCommand` | `@netscript/service/commands` | Procedure bridge, archetype 4 |
| `createReadCache` | `@netscript/kv/singleflight` | Cache lifecycle, archetype 3 |
| `traceDetail`, `attachPrismaTracing` | Service RPC options and `@netscript/database/tracing` | Builder and adapter, archetypes 4 and 2 |
| `createPostgresRelayListener`, `createPostgresOutboxNotifier`, recovery store | `@netscript/database/commands/postgres` | Explicit PostgreSQL adapters, archetype 2 |
| `runCommandRelay` | `@netscript/service/commands/relay` | Runtime, archetype 3 |

Place allocation in the existing PostgreSQL adapter. Keep ports type-only.
Expose named types alongside the functions. No new root re-exports. Service composition receives
ports. The database package never imports service or the application's generated client. Keep
Prisma, Redis and collector code out of consumers that do not select them. Construction does no
network I/O, DDL or scheduling. Starting a role is explicit.

### A. Build and role startup

`netscript compile <entry> --out <path> [--target <triple>] [--otel] [--no-bundle]` selects one
entrypoint. It works with a Deno config with or without a NetScript workspace. Reuse the
[deploy compiler](../packages/cli/src/kernel/adapters/deploy/compile/) for CommonJS interop,
assets, worker includes and Prisma support. Rewrite generated imports only in a temporary build
tree. Leave source, generated clients and lock files unchanged. The current compiler's
`--no-lock`, `--minimum-dependency-age=0` and ranged external rewrites are unsuitable defaults.
Require a frozen input graph. Derive an isolated lock for the reachable modules, including
exact external versions, transitive resolutions and integrity metadata. Bundle and compile
against it with the original dependency age policy. Reject missing, conflicting or changed
resolutions. Test offline with a newer matching version in cache and compare lock digests
before and after. In the temporary tree use `nodeModulesDir: "none"` and preserve the recorded
npm peer graph. Where a peer needs pinning use a temporary `package.json` override, as in
[the locked fixture](../.llm/tools/testing/locked-fixture.ts). Reject an ambiguous override
that would collapse two locked resolutions. Verify the resolved graph before emitting anything.
Fail with a path and remediation for a missing asset. Bundling the entry or a declared worker
must succeed unless the caller selected `--no-bundle`. Write output atomically.

Pass explicit runtime permissions and worker assets via repeatable Deno-compatible allow flags,
`--include <path>` and `--unstable-net` as needed. The sample grants network, environment and
limited Linux file access.
Narrow those grants for the deployment. No implicit allow-all. Show the permission set and never widen
it as a fallback. Do not copy build secrets into a binary or its manifest. Build-time Deno tracing
is selected by `--otel`, independent of the ambient build environment. Report the effective flag.
Runtime sampling and exporter configuration cannot add a capability omitted at compile time.
Check requests and relay deliveries on minified builds in the collector. On Linux the descriptor
probe reads `/proc/self/limits`. Without access warn once that descriptor-based load shedding
is unavailable. Test the minimal permissions, denied probe and explicit limits.
V8 flags are fixed when compiling. Accept `--profile auto|linux-container|windows-service`
and an optional positive integer `--max-old-space-size <MiB>` per isolate. Resolve the target
independently of the profile and reject a platform mismatch. Reuse the
[profile resolver](../packages/cli/src/kernel/adapters/deploy/compile/compile-profiles.ts)
with the explicit override or a deterministic target default. Never infer the deployment budget
from the build host's cgroup. Print target, profile, effective cap and its source. Verify that
two differently constrained build hosts produce the same flags. An old-space cap leaves other
V8 spaces and native allocations outside it. Measure each role's evaluated
modules and PSS with both shared and separate builds. Detect hoisted externals with an
initialization sentinel per role. Never assume a branch removes startup work.

Keep the [existing cluster listener](../packages/service/src/builder/service-listener.ts).
Use a single listener by default. On supported POSIX deployments, a declared `cluster.workerUrl`
starts `workers - 1` siblings plus the primary. Bundle each declared worker under the same
lock, rewrite its URL in the build tree and include the emitted artifact. Reserve `--include`
for assets. Require explicit `--worker <path>` declarations for dynamically selected modules.
Verify worker startup offline with the source tree absent. Diagnose missing `--unstable-net`
or unsupported platforms. A worker receives its index and does not recursively start siblings. Each role
constructs clients after role selection. Measure the existing process layout before recommending
worker isolates. No implicit switch of production topology. Stop accepting traffic before draining
and release pools after the last borrower returns. Make readiness depend on sibling startup.
Observe worker errors and detect a silent exit through liveness checks. Kill a sibling and
require loss of readiness and an actionable shutdown diagnostic.

### B. Allocate connections before opening a pool

[Connection budget decision](https://github.com/rickylabs/netscript/issues/2955). Use a pure
function at the composition root. All instances use the same deployment plan. Counts are the
maximum simultaneously live pool owners across all declared replicas, including rollout overlap.
A web isolate with a private pool counts once. A relay sharing that pool does not count twice.

```ts
type ConnectionPlan = Readonly<{
  total: number;
  web: number;
  relays: number;
  relayTotal?: number;
  reserve?: number;
}>;
type Allocation = Readonly<{
  web: readonly number[];
  relays: readonly number[];
  limitFor(role: 'web' | 'relay', index: number): number;
}>;
declare function allocateConnections(plan: ConnectionPlan): Allocation;
```

1. Validate safe integers before opening clients. Require a positive total, nonnegative counts,
   at least one owner and a nonnegative reserve (default zero). Reserve covers connections outside
   pools such as a dedicated notification listener. Reject out-of-range counts before allocating
   arrays. Bound owner count to 1,024 and reject any unsafe sum.
2. Subtract the reserve. Default to one slot per dedicated relay, or honor an explicit relay
   total. For a relay-only deployment give relays the entire available budget by default. Reject
   allocations for an absent role, negative remainders or fewer slots than owners in either role.
3. Within each role, divide by its count and give one extra slot to each lowest index until the
   remainder is exhausted. Return frozen arrays. With 32 slots, four web owners and one dedicated
   relay assigned two, reserve one more for its notification listener. The 29 web slots split
   into 8, 7, 7 and 7. Use `allocation.limitFor('web', index)` as `poolSize`. Throw on
   unknown roles, non-integers and out-of-bounds indices. A missing value would otherwise
   [omit the driver maximum](../packages/database/src/adapters/postgres-driver-factory.ts).
   The current adapter exposes no configurable minimum. Keep its zero floor. Validate any
   external pool floor against the assigned maximum before creating that pool.
4. The supervisor supplies a stable, unique role index. A replacement must wait for the previous
   owner to release its slot or have a separate reserved index. Refuse an unknown index. External
   supervisors must provide distinct indices or independent budgets per replica. This pure
   calculation cannot coordinate unknown processes or police a separate root client.

Compare actual PostgreSQL sessions against the plan under saturation, restart and drain. Track
Redis command, subscriber and exporter connections separately. Do not enlarge the 32-connection
benchmark budget to rescue a bad split. Existing explicit pool settings remain valid outside the
opt-in allocator.

### C. Resolve quota without changing identity

[Quota decision](https://github.com/rickylabs/netscript/issues/2953). Keep the
[existing options](../packages/service/src/rate-limit/middleware/options.ts), numeric
`limit: 120`, custom stores, `now`, `maxAttempts` and [RFC 0008](0008-rolling-service-quotas.md)
fixed-window and GCRA behavior. Preserve the exact shape of `consume` results. Static
consumers must pass their existing tests. Their contention behavior remains work for #2935.

Select `variable: true` at store construction for the separate `reserve` contract. Require
`supportsVariableFixedWindow: true`, a fixed window and a synchronous `limit(context)`.
Reject unsupported adapters, dynamic GCRA, invalid windows, an app clock override and
missing `anonymous` at construction. After authentication and authorization and before schema
validation, run once in the [procedure stage](0012-orpc-router-client-pipeline.md) on HTTP and
local calls. A missing principal on a protected route is always refused. On public procedures
`anonymous: 'deny'` returns 401. A positive budget uses the trusted address bucket, including
the existing shared unknown-address fallback. Never pass an absent principal to the resolver.

Two verified principals may have budgets of 20 and 100. Validate a positive safe integer
before I/O. A throwing, async or invalid resolver yields a redacted configuration error
(500) with no reservation. Encode versioned length-delimited UTF-8 tuples internally,
separating quota, receipt and cache purposes. Tag absent tenants and anonymous addresses.
Reject malformed components and fields over 256 bytes. Preserve the same tenant and subject
boundaries in custom keys. Test delimiter collisions and reused tenant-local subjects.
A limit change never changes the key. Lowering the limit below the used count blocks further
admissions. Raising it grants only the difference. Keep static key formats intact.

**#2935 is a prerequisite.** The [legacy decision](../packages/service/src/rate-limit/domain/rate-limit.ts)
cannot distinguish exhaustion from contention. The new operation returns `observedAt` and
`resetAt` in store epoch milliseconds plus `allowed: true` or `allowed: false` with reason
`quota`, `contention` or `capacity`. Only quota yields 429. Set `Retry-After` to at least one
second, rounding the store's remaining interval up. Explicitly map missing reasons, malformed
decisions, exhausted CAS budgets and store exceptions to redacted 503 in the procedure
stage. Preserve cancellation. Never retry an ambiguous reservation.

**One clock per window.** The optional KV operation
`reserveFixedWindow(key, limit, windowMs, signal?)` owns the clock. Use a private, versioned
key per identity and duration. In one atomic Redis operation read `TIME` and compute
`resetAt = (floor(observedAt / windowMs) + 1) * windowMs`. Validate all arithmetic. Admit
only below the limit and keep expiry at that boundary. Check existing count and expiry
before writing. Fail closed on corrupt or non-expiring state. Require Redis 7 expiry
inspection or proven equivalent semantics before advertising the capability. (On Redis 6.2,
where `PEXPIRETIME` is unavailable, `openFixedWindow()` probes Lua execution, `PTTL`, and
`SET ... XX PXAT` at open time — rejecting Redis 6.0, non-Lua stores, and ACL-denied
`PEXPIRETIME` — and runs a single atomic Lua script that brackets `PTTL` between two `TIME`
reads `[reset - after, reset - now]`, resetting `count = 0` only when `PTTL == 0` at a
window boundary and failing closed on missing, negative, or out-of-bracket expiries.) Other stores
must pass the same classification and clock tests. Inject fake time in the test store.
No watch traffic. Coordinate changes of duration or namespace at a drained boundary.

A caller timestamp of 59,999 ms and store time of 60,000 ms select the **new** minute.
Test this crossing with network delay and two skewed callers. Require no spurious 503 or
double reservation. Stop Redis and require 503. Across processes reserve 256 times with
100 slots and require exactly 100 admissions and 156 quota denials. Repeat with spare quota.

The [Redis 7 experiment](https://github.com/rickylabs/netscript/pull/2972) at `7fe88f951`
used four processes. Across three bursts per limit, all 256 reservations succeeded with
spare quota. At a limit of 100 each burst recorded 100 admissions and 156 quota denials.
Each burst recorded 256 EVAL calls and zero PUBLISH calls. That experiment supplied a
caller-computed end and rejected requests crossing a window. Repeat it with the storage
clock design above. It does not verify that design, HTTP behavior, migration or latency.

### D. Bind an authenticated procedure to a command

The [existing command](../packages/service/src/commands/domain/definition.ts) stays authoritative.
The new adapter consumes a genuine definition and the executor for the same transaction type.
Do not copy the opaque definition, relax codec validation or implement a second executor.

- `prismaTransactions(client)` returns a [transaction port](../packages/database/ports/transaction-client.ts)
  over the generated PostgreSQL callback client. Preserve model delegate inference and the
  [bound SQL methods](../packages/database/src/commands/ports/postgres-command-client.ts).
  Refuse a root client passed as the callback client. Hide nested transactions, connection
  lifecycle, extension and registration methods both statically and at runtime. Keep invocation
  binding intact. Reject callback reentry and use after completion. Do not retry the transaction,
  reuse a root pool for side records or patch Prisma globally. Exercise a stock generated client
  without consumer casts and an adversarial fake that supplies the root.
- At `070773b7f` the package ships the transaction port and PostgreSQL store. The
  [consumer bridge](../packages/database/tests/fixtures/command-store/command-store.ts.template)
  is a test fixture. The [database guide](../packages/database/README.md) and
  [RFC 0003](0003-command-composition-kit.md#schema-and-bridge-ownership) describe a proposed
  generator. Preserve the fixture's `transactionClient(root)` call shape as a compatibility
  probe. If the generator ships, it can delegate to the accepted adapter. Narrow the adapter's
  transaction options to PostgreSQL isolation levels. Reject `Snapshot` at runtime before
  opening a transaction even when called through a wider legacy port.
- Hiding root method names at the top level is insufficient. Test `tx.$parent` and
  `tx.note.$parent` against a real generated client, including retained delegates and
  extracted methods after settlement. Neither the callback nor its model delegates may expose
  a root transaction through a parent reference. Verify property lookup, membership and
  descriptor access as well as static types. Keep the model-specific inference and receiver
  binding of supported operations. The type exhibit covers only the declared fixture shape.
- Guard both client and delegate handles against assignment, deletion, property definition,
  prototype changes and freezing, including after expiry. A failed mutation must leave the
  root client usable and extensible. Verify that inherited methods, symbol access, internal
  raw methods and descriptor getters cannot return an unguarded client. Check identity for
  repeated model access. Preserve ordinary promise resolution when a callback returns a
  handle. Returning it must neither change the commit decision nor extend the handle's
  lifetime. After commit and rollback test extracted calls, lazy promises and chained
  relation queries. A late query must reject without issuing SQL or using a root connection.
  Accept a proven provider lifetime check. Avoid wrapping every promise speculatively.
- Start with stock generated Prisma clients. Explicitly reject unsupported extensions before
  invoking business code. Require independent coverage of relations, TypedSQL and nested
  transaction behavior before advertising wider compatibility. The consumer fixture is
  a compatibility probe for a trusted application. It provides no sandbox for untrusted code.
- `bindCommand(executor, definition, options)` returns an oRPC handler with the definition's
  input and output. It receives the validated input, verified procedure context and cancellation
  signal. The [service context](../packages/service/src/builder/service-pipeline-wiring.ts)
  has an optional `principal` and `requestId`. Require a verified principal before any
  projection. Default the actor to its subject. For tenant-local subjects use `actor(principal)`
  to provide a stable tenant-qualified principal within the existing 256-byte limit.
  Keep receipt scope and fingerprint tenant-safe. The synchronous `input` projection runs
  before fingerprinting. `expectedVersion` returns a normalized string token.
- HTTP ingress snapshots the key and resolved request ID into private request metadata
  before context merging. Use the existing correlation slot when a custom field shadows
  `requestId`. Carry the ID as `correlationId` or generate a bounded ID if absent. Inject
  active W3C context and forward the signal to [execute](../packages/service/src/commands/domain/execution.ts).
  Trusted local ingress supplies `requestId` and `idempotencyKey` directly. HTTP body,
  query and custom context cannot override the verified identity or detached key.
- `keyMode` defaults to `'literal'` with the [existing 16–256 byte contract](../packages/service/src/commands/application/command-identity.ts).
  The optional `'sha256-hex'` mode accepts a single nonempty 1–256 byte UTF-8 header and converts
  **every** key to lowercase SHA-256 hex before handing it to the unchanged executor. Reject
  present-but-empty, whitespace-only, repeated and combined keys, even in optional mode.
  The HTTP adapter accepts one visible ASCII token with no comma,
  control byte or whitespace after HTTP field normalization. Never switch encoding
  based on length. The executor still hashes its input for storage. This preserves the example's
  previous double digest. Missing optional keys stay absent. Missing required keys fail before
  a transaction. Do not log keys, tokens, payloads or tenant identifiers.
- Return the stored or newly committed value through the same pure `output` projection on
  both paths. For DELETE persist the ID and project to `undefined` after cache key derivation.
  A projection failure after commit is a server error. Never repeat the mutation to fix it.
- The current executor supplies a 5,000 ms timeout and overrides the store fallback. Add
  `transactionTimeoutMs?: number` to its options, default 5,000, range 1–60,000 ms.
  For explicit settings require a store-valid claim wait plus 500 ms headroom strictly below
  the selected timeout before starting. Retain the validated policy privately on executors.
  The new binding checks the effective timeout even when omitted. Reject an unverifiable
  policy at binding. Preserve the existing 5,000 ms default for direct callers. The
  sample uses a 1,000 ms wait and 5,000 ms for both the override and the store fallback.
  Require a 12-way duplicate burst to return twelve 201s and a single ID in conformance.
  Block a leader and verify an admitted duplicate gets `COMMAND_IN_PROGRESS` without running
  the handler. Each waiting transaction holds a connection. Separately saturate the pool
  and verify bounded admission and a retryable service failure on checkout exhaustion.
- `mapConflict` receives only the three recognized command conflicts and the handler's
  typed constructors. Pass [the current mapper](../packages/contracts/src/application/command-contract.ts)
  on routes declaring command errors. Keep the dependency at the composition root. Preserve
  legacy wire codes through existing routes. The matrix checks status 409 for key reuse.
  The binding must translate the remaining command failures below before generic error
  handling. Test retryable transaction failure (SQLSTATE 40001), client disconnect and
  server deadline independently. Never infer a status by matching an exception message.

| Outcome | Procedure behavior |
| --- | --- |
| `optimistic_conflict` | 409 `COMMAND_CONFLICT` |
| `idempotency_key_reuse` | 409 `IDEMPOTENCY_KEY_REUSE` |
| `in_progress` | 409 `COMMAND_IN_PROGRESS` including bounded retry advice when present |
| Missing credentials or denied role | 401 or 403 before command execution |
| Invalid client key or required key absent | Input validation failure before transaction |
| `invalid_envelope` from malformed internal actor, correlation or trace | Redacted 500, no store call |
| `aborted` | Propagate cancellation. If still connected at a server deadline return 504. Never infer rollback. |
| `store_failure` | Redacted 503 if retryable, otherwise 500. Resolve uncertain commit by replaying the same key. |
| `receipt_corrupt`, `codec_failure`, `unsupported_capability` | Fail closed with 500 and bounded diagnostic. Never rerun a handler on a corrupt receipt. |
| Declared business rejection | Preserve its typed error and status. Unknown exceptions yield a redacted 500. |

**HTTP validation.** Add `validationStatus?: 400 | 422` to `withRPC` for the OpenAPI
projection only. Keep defaults and the native RPC envelope. Tag malformed JSON at decode
and schema failures at input validation before error encoding. Map only those failures and
invalid client keys to the selected status and `{"code":"VALIDATION_ERROR"}`. Preserve 413,
business 400s, output failures and cancellation. The application maps the known missing-author
case inside the command to a declared 422 and rolls back. A blanket Prisma `P2003` rewrite
would misclassify other foreign keys. Test malformed JSON, numeric strings, booleans,
fractions, overflow and unknown authors with zero writes or events.

In oRPC 1.17.3 compact decoding can replace a body ID with the path ID or discard a
non-object body before handler validation. For mutations combining path and body use
`inputStructure: 'detailed'` with separate parameter and strict object body schemas.
Reject duplicate identity fields, arrays, scalars and null. A bodyless DELETE explicitly
requires an absent body. Project validated fields into the existing command with `input`. Limit coercion to path and query. Keep `smartCoercion: false`.
Test a PATCH to ID 5 with body ID 99 and assert that neither row changes. A procedure
interceptor alone cannot recover discarded fields. Do not change valid scalar or array
contracts on unrelated routes.

### E. Bound stale reads and make failed eviction observable

[Invalidation decision](https://github.com/rickylabs/netscript/issues/2954). Bind a typed cache
to a capable KV store, versioned namespace and explicit TTL (1–86,400,000 ms). Keys are opaque,
bound to their cache and encoded as in C. Normalize IDs with the route schema. Partition on
every dimension affecting visibility, including permission scope. Authorize every read before
entering the cache. Use the authoritative database for cache misses. A lagging replica can
refill a stale value even after a successful eviction.

**Proposed limits, subject to load tests.** Default to 64 concurrent loaders (1–1,024),
512 waiters per key (1–4,096), 2,000 ms per load (1–30,000), 100 ms for the entire inline
eviction (1–1,000) and 1,024 repair keys (1–16,384). Require safe integers. Cap each complete
key at 1,024 bytes. Reject unsupported storage at construction. No unguarded fallback to
`get` followed by `set`. Set `withRPC({ responseHeaders: true })` for HTTP reads, even
on a service without quotas. Reuse the existing response-header plugin once. Preserve
caller-owned fields. A quota stage still enables the plugin. The handler maps a null result
to its 404 and sets `X-Cache: HIT` or `MISS` on successful reads from the returned `hit` flag.
KV remains HTTP-free. The service recognizes `ReadCacheUnavailable` by its stable
`READ_CACHE_UNAVAILABLE` code and bounded reason (capacity, deadline or storage) and maps it
to a redacted 503 before generic error handling. Preserve caller cancellation and origin
business errors.

1. On **every** read, `openFill(key, { loadMs, ttlMs }, signal)` atomically returns a value
   or a live random 128-bit generation. On creation record the load deadline and value
   expiry from the same store clock. Expire the marker at the earlier of those deadlines.
   Use one register per key or colocated records in one Redis slot. No immortal key,
   absent-key sentinel, caller epoch or sliding expiry. A reader reusing a marker cannot
   extend its lifetime. A crashed loader does not block another replica from loading.
2. On a miss [coalesce](../packages/kv/singleflight.ts) by **key and generation** locally.
   Later requests cannot join a pre-eviction flight. Bound admission and detach cancelled
   waiters. Use monotonic timers for caller and loader budgets. Release rejected flights
   and cancel unused work. There is no distributed singleflight guarantee. A waiter sharing
   a successful result or a storage hit reports a hit. The origin caller reports a miss.
   Never cache null, errors or timed-out loads.
3. `fill(key, generation, value, signal)` atomically consumes a matching live marker.
   Set only the remaining TTL using the stored expiry and current store time. A late or
   mismatched fill is discarded, including after a load crossing two mutations. Return
   loader's own snapshot to the current caller without retrying the load. The next miss can
   open a new generation. Test a crashed leader, skewed callers, the one-second list TTL,
   and a hit that never extends lifetime. `fallbackOnStorageError` defaults to false.
   When enabled, a failed lookup may use the same bounded origin path without a fill.
   A failed fill never reruns the loader. Record the storage fault in either case.
4. Immediately after a confirmed commit or replay, derive up to 16 keys synchronously
   from **command** input, decoded output and verified principal. The same pure mapping
   applies on replay. Validate, deduplicate and group by owner. Await one bounded eviction
   attempt per key in parallel. Each atomic `evict` removes both value and live marker,
   even if no value exists. Forget local flights for the old generation. Successful eviction
   prevents a later ordinary read from returning the pre-commit value. This assumes one
   authoritative KV history and fresh origin reads. Test delayed fills, expiry, a second
   replica, missing keys and a paused loader crossing two mutations.
5. A rollback, conflict or refused claim never evicts. A lost commit reply is uncertain.
   Resolve it by keyed replay. If the post-commit key mapper, eviction or repair fails,
   still return the committed result through the normal output projection. Record
   separate redacted metrics for mapping errors, queued repairs, successful retries, drops
   and expiry. If the mapping itself fails there may be no key to repair.

The inline budget includes [waiting for a Redis client](../packages/kv/adapters/redis/connection.ts).
Detach an aborted waiter without cancelling a connection shared by other callers. Check
the signal again before dispatch. Account for outstanding commands until they settle.
A timeout after dispatch has an unknown result. Retry eviction idempotently and never
attach an unbounded offline queue. Verify a 100 ms caller budget during a five-second
disconnect, bounded connections, no leaked waiters and successful subsequent repairs.

For failed evictions enqueue local retries by opaque key, deduplicated with a monotonic
revision per queued key. A successful old attempt cannot clear a later failed eviction.
Use one scheduler per cache with at most four concurrent retries, jittered exponential
backoff starting at 100 ms and capped at 1 s. Stop at success or acknowledgement time plus
the TTL. Saturation drops new keys with a metric. `close()` stops timers, cancels in-flight
work, reports abandoned repairs and releases references. It leaves caller-owned KV open.
Test a five-second Redis outage after commit with a 30-second detail TTL. Require observable
repair after reconnection and before expiry, even if the audit has already succeeded.

A process crash, invalid mapping, full queue or prolonged outage can leave only finite TTL
protection. Detail TTL is 30 seconds and page TTL one second in this workload. No promise
of immediate consistency during an outage. An existing durable event may also carry enough
information for a best-effort eviction after a crash. Never charge an audit attempt for a
cache failure. Applications requiring durable repair need an independent outbox destination
and retry policy. Do not add a second event to the single-event workload.

### F. Run and stop a relay safely

Use the [relay](../packages/service/commands-relay.ts) decoder, acceptance checks and stable
identities. The new runner requires an enhanced store. It fails before I/O on a legacy
store. Existing `drainOnce` callers and the meaning of `attemptCount` remain unchanged.
Copy a finite registry of 1–64 distinct sinks and verify map keys against sink IDs. Start
only on `runCommandRelay(options)`. A sink deduplicates by stable event ID. Include claim
number, correlation, dedupe key and trace parent without another query. The runner restores
the validated parent and starts the worker span around each delivery, including retries.

| Option | Proposed default and range |
| --- | --- |
| `batchSize`, `concurrency` | 32 and 4. Allow 1–64 and concurrency at most batch size. |
| `leaseMs`, `drainMs` | 30,000 and 10,000. Allow leases 2,000–60,000 and drain 1–60,000. Reserve 500 ms for settlement. |
| `maxFailures`, `maxRecoveries` | Three each, independently in 1–10,000. |
| Retry delay | Exponential from 250 ms with jitter and a 30 s ceiling. Validate `maxRetryDelayMs` in 1–86,400,000 at startup. |

Accept the existing clock, ID, failure classifier and telemetry ports. Default to system
time, secure random IDs and `unavailable` for unclassified errors. Use an injectable
monotonic scheduler for deadlines and sleep. A supplied observer requires the PostgreSQL
provider. With tracing enabled and no override, use the framework observer. Validate the
shape of overrides at startup and each returned retry delay against its ceiling. On an
invalid delay alert and use the bounded default. Never discard pending work.

**Wake and pool ownership.** `createPostgresRelayListener({ connectionString, channel })`
owns one reserved connection outside Prisma. Use the same validated channel for the listener and
`createPostgresOutboxNotifier(root, channel)`. The listener's `listen(wake, signal)`
returns an async cleanup function after subscription. Subscribe before scanning,
remember wakes during scans, coalesce bursts, resubscribe and rescan on reconnection.
Start degraded polling and report the outage if subscription fails.

Pass the notifier to `createPostgresCommandStore` as `notifyCommitted(signal)`. Give it
the application-owned root at composition. After an acknowledged commit with events,
invoke the notifier outside the transaction. It coalesces payload-free `pg_notify` calls
using that same web pool. No hidden pool or extra reserved producer slot. Keep at most one in flight and
one pending. A 100 ms timeout drops the hint and records a metric. Count a still-running
query against the limit until it settles. A lost hint never fails a write. After draining
writes, await `notifyCommitted.close()` to stop hints and drain or cancel them before
the owner disconnects the pool.

The opt-in PostgreSQL recovery store takes the relay's root for an autocommit `nextDue`
query and its transaction bridge for fenced writes. Both share the relay's pool. Return
relative delays for delivery and terminal work in **one** indexed query, including lease
expiry (zero when due, null when absent). Scope pending work to the registered terminal
policy and report incompatible pending rows at startup. Check once per second when idle, earlier for
known retries or notifications. Issue only the relevant claim. Avoid empty claim loops.
A lost hint or crashed producer adds up to the fallback interval plus service time.
The 100 ms pickup goal applies to healthy, unsaturated notification delivery. Measure
commit-to-claim p99, lost hints, idle statements and notification cost. Count transaction
control and listener setup separately.

**Isolated evidence.** In [the PostgreSQL relay probe](https://github.com/rickylabs/netscript/pull/2969)
at `123f010cb`, 20 empty claims produced 80 statements, 20 commits and 140 full-detail
spans. Twenty due checks still produced 20 statements. Settling 64 rows individually
required 256 statements and 64 commits. One experimental grouped update took four statements
and one commit, including transaction control. The probe checked expiry, stale ownership and
duplicate settlement. Counts held across three fresh processes per tracing mode. This measures
store operations on one connection. It does not establish idle SQL per second, end-to-end
pickup latency, worker crash recovery or HTTP capacity.

**Lease and recovery rules**

1. Claim at most the available publisher slots. Never queue eight rounds of work under one
   lease. Establish ownership using store time and a fresh claim token. Return the remaining
   lease in milliseconds. Conservatively deduct elapsed claim and transport time on the
   local monotonic clock. Recheck after tracing and immediately before dispatch. Abort at
   the remaining budget less 500 ms.
   Settle every row against ID, token, live expiry and unsettled state in the database.
   A stale or ambiguous response never authorizes release. Only settle acknowledged sink
   acceptance. A crash can cause redelivery. Check every affected ID in batch settlements.
   Test the four-transactions-per-64 target with at least 16 free slots and enough due work.
   Report the four-slot default separately.
2. A claim increments `attempt_count`, including replacement of expired leases. On a
   verified retryable publication failure atomically increment `failure_count`, record the
   classification and schedule the retry, or transition to terminal at `maxFailures`.
   A claim includes `failureCount`. Pass the next verified count to `retryDelayMs`.
   Supply relative delays for both delivery and pending notification retries. Compute
   absolute due times inside storage, using the notification's own attempt count for its
   backoff. Test both directions of five-second host skew. No delay uses a host timestamp.
   Permanent decode or configuration errors go directly to terminal with their own class.
   A deadline with unknown effect leaves the lease for recovery. It is unsafe to claim
   that the sink failed when the acknowledgement was lost.
3. Expiry of an unsettled lease records an interruption under a row lock. Permit three
   replacement claims by default **even after the last ordinary claim**. On the next
   expiry park the event for operator reconciliation, alert and preserve it. Never label
   an interruption as confirmed failure or acknowledge a parked event. Reconcile by
   stable ID before explicit redrive. This bounds a repeatedly crashing handler. The
   interruption fix in #2960 alone does not provide this separate accounting.
4. Terminal settlement must persist the final reason and, if configured, **pending**
   notification in the same transaction. Pass stable ID, destination, original claim number
   and final failure class to `onTerminal`. On successful decoding also pass `decoded: true`,
   topic and the frozen canonical payload. A poison event can now supply `kind`, `chirp_id`
   and `attempts` directly to an idempotent dead-letter insert. No outbox reread by the app.
   If decoding fails pass `decoded: false` without raw bytes. Record the ID for quarantine
   instead of inventing a domain ID. Never log the payload. A separate claim uses the same
   fencing rules. Acknowledge only after the idempotent handler succeeds. On failure retry
   independently with bounded backoff and at most one live notification lease per ID.
   Alert after three errors or expired notification leases. Keep retrying until acknowledged,
   including after a crash before the first invocation. Never republish a terminal event.
   A crash after the callback but before acknowledgement repeats it with the same ID.
   Require the same `terminalPolicy` ID (1–128 UTF-8 bytes) on every replica and persist
   it with pending work. Require it and `onTerminal` together. Without both, settlement
   stores the terminal reason alone.
   A restart with a missing callback cannot silently acknowledge or drop pending work.
5. Use separate stop-claiming and abort-delivery signals. The existing `stop()` aborts
   immediately. Never forward the host signal directly to active publishers. First stop
   claims and release never-started rows under their live tokens without charging a failure.
   Allow active deliveries, terminal work and settlements to finish within the drain budget
   and each lease. Only then abort unfinished work, leave ambiguous leases to expire and
   call the lower-level `stop()`. Test a 500 ms successful delivery during a 10 s drain and
   require its settlement. A sink ignoring cancellation requires supervised process
   termination. Mark the stop incomplete and never report it as drained. For co-hosting,
   join the runner before the service listener can call `Deno.exit`. Close subscriptions
   and pools in ownership order. Fault-test shutdown at every boundary.

On transient database errors keep the runner alive with the same bounded
backoff, reconnect, rescan and respect outstanding leases. Unsupported schema or policy
is a startup error. A normal stop resolves the returned promise. A fatal failure rejects it.

Require an explicit additive migration for failure counts, recoveries, parked rows and
terminal notification ownership before enabling the runner. No startup DDL. Prove
upgrade, rollback, two competing replicas and recovery from a database outage. Existing
rows cannot reveal their historical failure counts. Drain or reconcile them first.
The store implements `CommandOutboxRetentionStore`. At deletion `pruneSettled` rechecks
pending, leased and parked work and excludes it until acknowledged or explicitly reconciled.
Configure receipt retention beyond the client retry horizon, outbox retention
beyond downstream dedupe needs and audit retention per operator policy. Warn when pruning
is unconfigured. Never imply that the service schedules it automatically.

### G. Make each performance change measurable

Set `traceDetail: 'compact' | 'verbose'` on `withRPC` and `enablePrismaTracing` at
composition. Use the same choice for each role. Omission preserves existing diagnostics.
For the candidate select compact explicitly. Making compact the general default in #2942
requires separate compatibility and performance evidence.

Compact mode retains one server span, a procedure span, command execution, actual SQL
statements, worker consumption, parentage, sampling and error status. Avoid duplicate
request and internal lookup, decode, middleware, schema and serialization spans at the
source. Do not filter by name at export and leave children pointing to missing parents.
Record failures on their owning spans. Suppress only successful empty polls and test
idle export over five seconds. Count every exported span for a sampled create through
worker completion, grouped by instrument and role. The count depends on enabled
instrumentation. If required work exceeds 18 spans, report the miss. Do not suppress
SQL or change sampling to meet the target. Check provider identity after minification
as in [#2958](https://github.com/rickylabs/netscript/pull/2958).

**Prisma attachment (#2941).** Call the existing `enablePrismaTracing` before constructing
clients. The opt-in `attachPrismaTracing(client)` binds a constructed client before its first
query. Apply once in generated wiring or explicitly to a consumer-owned client. Ordinary reads
also pass through the loader, so keep attachment independent of the transaction bridge. Preserve
the client type. Prefer an upstream hook. Isolate any private compatibility layer behind version
and capability checks. Fail before mutation on unsupported shapes. Never patch global prototypes,
synthesize SQL spans or repeat queries. Reject duplicate ownership. The owner stops new
queries before awaiting `dispose(): Promise<void>`. Concurrent disposals share completion.
Drain captured jobs, remove only the owned wrapper, preserve later replacements and allow
reattachment. Test a delayed query across disposal. The application disconnects the client.

Restore each independent job's captured parent and sampling decision. For a genuinely shared
statement an independent linked root cannot satisfy per-request SQL attribution. Reject that
design. Partition eligible work by owning context before batching only where transaction
semantics, ordering and result correspondence survive. A trace ID and sampled bit alone
cannot identify two different request parents in one trace. Verify sibling spans as well
as unrelated traces. Never split an explicit transaction.
If this cannot be guaranteed, reject the per-request profile with a clear unsupported-case
diagnostic. Count lost batching and any added statements. Never issue SQL for tracing alone.

The [isolated experiment](https://github.com/rickylabs/netscript/pull/2965) at `68662e660`
reported 1 of 50 correct parents before attachment, 50 after, 1 after disposal and 50 after
reattachment on Prisma 7.10.1 and PostgreSQL 18.6, in source and minified builds.
At `7f823a4cf`, 25 of 25 sampled independent queries had their correct parents and zero
of 25 unsampled queries were exported. One physical batched query recorded
on an independent root leaked SQL from two unsampled parents with always-on root sampling
and lost SQL for two sampled parents with always-off root sampling. Reject both outcomes.
Require mixed HTTP bursts, both parent orders and root samplers, two clients, unsupported
shapes, disabled overhead and generated-client type checks before release.

A failed SQL operation must also report an error. [The status correction](https://github.com/rickylabs/netscript/pull/2970)
at `5d1a97fca` reports that a PostgreSQL division by zero changed from `UNSET` to `ERROR`
with both full and SQL-only tracing. Guard synchronous throws and rejected promises, end
the span once and preserve the original exception. Never attach raw error details to the
status. Verify that removing successful idle spans still exposes failures.

Allow a dedicated cache-only Redis adapter to opt out of watch publication at construction.
Reject watch subscriptions in that mode and require a separate compatible namespace. Preserve
watch semantics by default. A key-only notification followed by an unversioned GET can lose
intermediate values. Require an ordering and recovery proof before replacing any watched payload.

Profile command JSON, SQL, polling and telemetry separately. The [codec](../packages/service/src/commands/application/json-codec.ts)
calls helpers that each [construct a snapshot and canonical text](../packages/service/src/commands/application/canonical-json.ts).
Test reuse within one validation boundary only. Keep schema checks on both sides and the byte,
item, depth, Unicode and replay rules. For receipt SQL preserve lock timeout scope and restoration,
contention diagnostics, transaction isolation and single invocation. Reject changes that save
round trips by changing those guarantees.

### Optimization experiments from design review

These are hypotheses. Test the first four independently before adding more tuning options.

| Order | Experiment | Evidence and stop condition |
| --- | --- | --- |
| 1 | Combine receipt completion, audit and outbox inserts where applicable. Compare with the two-statement claim in [#2964](https://github.com/rickylabs/netscript/pull/2964). Restore lock timeouts before domain SQL. | Count protocol exchanges and statements for keyed writes. Restore timeouts, preserve isolation and kill at commit boundaries. |
| 2 | Batch same-database effects and settlement in a transaction. | Measure 64-event drain time and poison-event isolation. Fall back per event on batch failure. Preserve per-event ancestry and dedupe. |
| 3 | Opt into bounded authentication caching and coalesce identical lookups. | Check SQL and p99 for repeated and distinct principals. Start TTL before lookup. Never cache failures. Reject any revocation beyond two seconds on any replica. |
| 4 | Compare shared binary, per-role builds and code cache. Vary the per-isolate heap cap and co-hosted relay separately. | Measure readiness, PSS, cgroup peak, GC pauses and crash isolation. Reject apparent savings from lower completed work. |
| 5 | Reuse validated JSON snapshots and test small-input hashing. | Measure allocations and CPU. Require byte-identical digests, mutation tests and replay of old receipts. |
| 6 | Bound prepared statement names on compatible connections. | Compare PostgreSQL CPU and tail latency. Disable where pooler semantics cannot preserve statements. |
| 7 | Profile repeated list serialization before caching encoded output. | Require equal bytes, schema-versioned entries, intact output validation, authorization and quota. Stop if any check is lost. |
| 8 | Reuse explicit command defaults, partition encoding and per-role connection limits. | Count the cost of a second mutation, test tenant collisions and extra replicas, and preserve migration headroom. |
| 9 | Compare transactional `pg_notify` in the outbox insert with coalesced post-commit hints. | Measure commit p99, contention, SQL, missed wakes and pickup under write load. Fault-test notification failure and producer crash. Keep fallback scans and the listener reserve. |

## Evidence required for 0.0.12

Use the `rickylabs/laravel-framework-benchmarking-2026` suite. Pin the benchmark revision, active
source and config hashes, framework commit, toolchain, dependency lock, image digests, hardware
and CPU layout with each result. Archive the inputs with the receipts when a suite revision is
unpublished. Label all candidate runs as unreleased. These targets still require measurement.

| Check | Method and decision |
| --- | --- |
| Consumer effort (#2949) | From a clean scaffold, build and run the default Batteries app. Require **under 250 application lines**, **under 350 lines total** and **zero application-specific build scripts**. Include config, scaffold and build in the total. |
| Reproducibility | Use `extended/code-size/measure.ts`, 100-column normalization, active imports and executed build branches. Publish file lists, counts and language tokens. Disclose generated ORM output separately. Count any required edits to generated files and any custom script moved to a Dockerfile, template or external helper. |
| Change cost | Add a second mutation with the same policies. Show the exact files and lines touched. Check that no new transaction, worker loop, trace carrier or cache plumbing was copied. |
| Contract | Run `extended/pg18-matrix/SPEC.md` protocol 2.2.0, Raw `crud/1.0.0` and `batteries/1.0.0`. Require every applicable check. Keep auth, revocation within two seconds, atomic quota, shared reads, retry, dead letters, replay and per-request trace attribution. |
| Runtime | Compare compiled 0.0.11 and the candidate with Prisma and identical PG18, Redis, collector, data, request mix, worker and memory budgets. At 1, 2 and 4 vCPU run at least two matched blocks, alternate order and retain both results and any failures. Four vCPUs use two physical cores with SMT. |
| Latency and CPU | Report p50, p99, errors, CPU per completed request and queue drain at the same offered load, including 200 requests/s. Report closed-loop capacity at 64 clients separately. Measure SQL at 50 requests/s outside timing. Preserve sampling. Separate diagnostic profiling from timing. |
| Work per operation | Target at most five extra round trips per keyed write, four transactions per 64 successful settlements, two idle SQL statements/s, pickup within 100 ms under healthy notification delivery and at most 18 spans on a sampled create in compact mode. Retain error spans and test idle exports. |
| Memory | At 1 and 4 vCPU measure web only, relay only and both. Record readiness, warm, 200 requests/s, 64 clients and drain. Report cgroup usage less inactive file, per-process PSS, V8 used and committed heap, external buffers, GC pauses, connections, restarts and OOM events. Keep backing services separate. |
| Startup | Record 30 fresh process launches per compared build on the same host, with image pulls excluded and readiness defined by the same successful probe. Report median, exploratory p95, failures, binary bytes and image bytes. |

**Line budget for the same Prisma application.** These are hypothetical ceilings.
They provide no evidence that the implementation will fit.

| Consumer responsibility | 0.0.11 | Proposed budget | Decision |
| --- | ---: | ---: | --- |
| Database queries, contracts and schema | 53 + 36 + 33 | 122 | B, D |
| Role entrypoint | 17 | 17 | A, B |
| Service, authorization, cache, writes and tracing | 177 + 16 | 86 | C, D, E, G |
| Worker and terminal handling | 81 | 24 | F |
| Application total | 413 | 249 | All |
| Configuration and counted scaffold | 63 + 0 | 100 | All |
| Application-specific build scripts | 195 + 7 | 0 | A |
| Total | 678 | 349 | All |

Count scaffold retained by the clean consumer, including unedited active files. Identify
generated, edited and handwritten files. Explain differences from the baseline file list.
Repeat the count with a second mutation. Never move required logic into uncounted deployment
files or omit the worker. Publish the actual counts if the targets prove too tight.

**SQL accounting.** A round trip is a client-to-server exchange that waits for a result.
Use driver or protocol evidence alongside `pg_stat_statements`. Report BEGIN, isolation
setup, claim and lock-timeout restoration, domain queries, receipt and side-record flush,
COMMIT and notifications. Extra trips are all foreground waits beyond the identical domain
queries. Separate web statements per request, delivery statements per event and idle
statements per second. Report duplicate amplification separately. A smaller statement
count alone does not establish fewer round trips.

**Claims.** Two matched blocks are exploratory. Show median, range, provenance and faults
without ranking. Confirmation requires a frozen hashed plan, at least eight randomized paired
blocks at different times, all planned receipts and the suite's analysis. Apply the SPEC's
95% paired interval and Holm-adjusted test above 1.10, including search bounds for capacity.
Keep releases and previews separate in public claims.

For each proposed improvement, vary one factor first and repeat the combined configuration at
the end. Preserve identical sampling, workload and resource accounting. If the effect is within
run-to-run spread, report it as inconclusive. Reject a lower peak caused by less completed work. A repeatable tail-latency, capacity, recovery or memory regression requires a
documented trade-off and an explicit maintainer decision before changing a default.

### Negative controls and delivery sequence

1. Pin current conformance failures in focused tests first. Internal fixes and profiling can
   proceed now. Protect the existing [command compatibility rules](../docs/site/services-sdk/command-compatibility.md).
2. Land contracts and typed examples before adapters.
   Exercise both old and new consumers using the public package exports. Run the architecture,
   export, documentation and package gates applicable to the changed packages.
3. Test two tenants sharing subject and ID values, malformed quotas, a quota change mid-window,
   256 parallel reservations against 100 available slots, invalid bodies, revoked sessions,
   replay conflicts and a lost reply. Verify quotas, trace ancestry, stored effects and returned
   values independently.
4. Kill a worker immediately before delivery and after sink success but before settlement.
   Expire a final lease, restart the database, interrupt terminal acknowledgement, race a read
   against eviction and disconnect Redis after a commit. Verify recovery by querying durable
   state, including exactly one audit effect per successful logical event and one dead letter
   per exhausted event. Never infer durability solely from HTTP responses.
5. Build and smoke-test a clean consumer with the public CLI, generated Prisma client, compiled
   service, clustered listeners and relay. Run the full scaffold runtime suite for the affected
   implementation. Repeat on the published artifacts after release. Link the receipts and any
   remaining gaps on the tracking issue.

## Drawbacks

A wider builder input, optional store capabilities and a durable terminal notification all have
maintenance cost. A budget based on explicit topology cannot adapt to an unannounced replica.
Inline deletion adds a cache round trip to writes. Delivery repair can evict a fresh value.
Separating web and relay entrypoints may increase aggregate artifact size. A shorter example is
only valuable if an operator can still discover defaults, understand failures and override them.

## Rationale and alternatives

- A new all-in-one command builder would hide version, fingerprint and replay choices while
  duplicating RFC 0003. Bind the existing definition and keep those decisions in one place.
- More scaffolding alone would copy maintenance into every app. Generate domain-specific
  bindings where needed and distribute stable behavior in versioned packages.
- Encoding a quota into the identity can reset a bucket on plan change. Resolve the limit
  separately. Dynamic rolling policies need their own migration semantics.
- Inline eviction alone loses the repair opportunity after a process crash. A separate
  invalidation event adds another durable write. Reusing an existing event is appropriate
  when it carries the required key and the application accepts finite TTL consistency.
- A same-database dead letter can be written in the settlement transaction. An arbitrary
  callback cannot commit atomically with a remote effect. Persisting pending work also
  prevents a callback error from rolling back the failure decision and repeatedly invoking
  the original publisher.
- A blanket heap cap can exchange memory for GC time. Compare allocation owners before
  selecting limits. Keep a production tuning change reversible.

## Breaking changes and migration

Existing numeric limits, direct executors, literal idempotency keys, single-row relay stores,
worker entrypoints, explicit pool settings, RPC status defaults and deploy builds continue to
work. All new paths are opt-in. A change to existing wire behavior, stored bytes, attempt meaning
or plugin contracts requires an explicit compatibility decision before release.

Deploy optional schema additions first. Upgrade readers and sinks before emitting any new
event shape. Drain old claimers before enabling changed lease accounting. Roll back to the
old claim protocol only once outstanding leases and pending terminal callbacks are reconciled.
Keep dual readers for any changed payload until the replay and delivery windows have expired.
Do not switch key encoding or receipt scope in place. Retain the old route for retries or wait
out the supported retry window with writes quiesced. Switch quota namespaces at a window
boundary and avoid overlapping active counters. Version cache keys when visibility changes.

## Prior art

The current [transaction and command contracts](0003-command-composition-kit.md), the
[fixed and rolling quota policies](0008-rolling-service-quotas.md), the
[shared procedure pipeline](0012-orpc-router-client-pipeline.md), the
[existing relay guide](../docs/site/services-sdk/command-relay.md) and the
[CLI deployment compiler](../packages/cli/src/kernel/adapters/deploy/compile/compile-runner.ts)
provide the starting points. [RFC 0019](0019-drizzle-v1-database-architecture.md) owns the
later Drizzle transition. Its CDC invalidation path has different ordering requirements.

## Unresolved questions

- Does the pure allocation helper materially increase adapter import or bundle cost? Measure
  this before considering a dedicated subpath.
- What is the smallest durable representation of terminal callback acknowledgement and crash
  recovery that supports rollback with the current PostgreSQL migration?
- Can compact tracing meet the span budget and still retain every required statement on the
  supported Prisma version? Keep verbose mode while testing actual concurrent traces.
- Do the proposed cache limits survive saturation and meet the intended tail latency?
  Require a reproducible saturation and outage test before enabling the preset.

## Future possibilities

Distributed singleflight leases, dynamically changing rolling quotas,
non-PostgreSQL adapters and other runtimes can build on separate evidence. None is required to
prove the current Deno and Prisma path.
