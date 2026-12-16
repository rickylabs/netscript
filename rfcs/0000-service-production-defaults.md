---
rfc: 0000
title: Production defaults for a compiled NetScript service
status: Draft
authors: ["@rickylabs"]
created: 2026-12-16
tracking-issue: https://github.com/rickylabs/netscript/issues/2934
target-milestone: 0.0.12
---

# Production defaults for a compiled NetScript service

## Summary

A service author should decide who can call a procedure, what a transaction changes and what
happens after it commits. Today that author also has to adapt a Prisma transaction, unpack a quota
from a cache key, forward trace context, run a relay loop and maintain a compiler script. This
proposal moves that repeated work into the existing NetScript packages. Each capability is
independently selectable. A service that uses none of them keeps its current behavior.

This is a proposal for the Deno, Prisma and PostgreSQL stack. The names in the examples below are
proposed APIs. The maintainer can accept, amend or defer each decision independently. The
[tracking issue](https://github.com/rickylabs/netscript/issues/2934) records the disposition of each
decision. An unresolved decision does not authorize an implementation.

## Motivation

The 0.0.11 PostgreSQL 18 Batteries example has 413 application lines, 63 configuration lines, 202
build lines and no counted scaffold lines. Eliminating the build scripts alone leaves 476 lines.
Reaching fewer than 250 application lines requires removing at least 164 more from the application
itself. The three largest files are the service wiring (177), relay worker (81) and database module
(53). The domain queries, schemas and authorization decisions should still be easy to find.

The same run recorded 7.36 SQL statements per request in the 50 requests/s diagnostic mix and 36
spans for one sampled create. Neither figure tells us how much CPU a particular change will save.
The separate 0.1.0 preview memory screen used a different stack. Its 835 MiB at 200 requests/s on
four vCPUs motivates a new measurement by role. Establish the 0.0.11 baseline independently.

| Decision | User owns | Framework owns | Work |
| --- | --- | --- | --- |
| A. Build and start | Entrypoints, permissions, role and replica count | Bundle, compile, required assets and lifecycle | #2946, #2738 |
| B. Connections | Total budget and role overrides | Deterministic allocation and validation | #2955 |
| C. Admission | Verified identity, limit and bucket scope | Validation, atomic reservation and response | #2953, #2935 |
| D. Writes | Command, authorization, transaction body and event | Bridge, envelope, replay and error projection | #2947, #2949 |
| E. Reads | Visibility partition, key, lifetime and data loader | Read-through, local coalescing and post-commit eviction | #2954, #2949 |
| F. Delivery | Sink effects, deduplication and terminal action | Bounded relay, recovery and trace propagation | #2937, #2944, #2948 |
| G. Diagnostics | Sampling, verbosity and operator policy | Correct attribution and minimal idle work | #2936, #2941, #2942, #2945, #2952, #2956 |

## Guide-level explanation

### Compile one service

After generating the application's Prisma client, build the entrypoint directly. The same binary
can select a web or relay role before importing its role-specific dependencies.

```sh
netscript compile src/main.ts --out dist/app --otel --allow-net --allow-env
dist/app web
# In a separate process
dist/app relay
```

The build prints its target, bundled status, included worker entrypoints, tracing capability and
artifact size. It produces no deployment manifests. The existing workspace command
`netscript deploy build` continues to work.

### Make the common policies explicit once

These excerpts show the proposed additions to an existing service. The application supplies
`router`, `authenticator`, `authorizer`, `kv` and a function that validates a principal's quota.
The database holds the limit. The procedure stage reads it from the verified principal.

```ts
const service = createService(router, { name: 'notes', version: '1.0.0' })
  .withAuthn({ authenticator })
  .withAuthz({ authorizer })
  .withProcedureRateLimit({
    store: createKvRateLimitStore(kv, { prefix: ['notes-quota-v1'] }),
    windowMs: 60_000,
    resolveLimit: ({ principal }) => quotaFrom(principal),
  })
  .withRPC({ validationStatus: 422, smartCoercion: 'path-and-query' });
```

A numeric `limit` still works. Only services selecting the new resolver need to handle a missing
principal. A public procedure must choose its own explicit anonymous policy.

### Write through the existing command boundary

The application defines a command with [RFC 0003](0003-command-composition-kit.md). It keeps the
response codec, idempotency scope, fingerprint, version, audit policy, transactional ORM call and
`ctx.publish(...)`. The procedure binds the original definition once. The following example assumes
that authenticated subjects are unique across the application and that the event carries the same
tenant and normalized note ID as the authenticated write.

```ts
const transactions = prismaTransactions(prisma);
const store = createPostgresCommandStore(transactions, { transactionTimeoutMs: 10_000 });
const executor = createCommandExecutor({ store, receiptClaimWaitMs: 5_000 });
const notes = createReadCache(kv, { namespace: 'notes-v1', ttlMs: 30_000 });
const update = commandHandler(executor, updateNote, {
  keyMode: 'sha256-hex',
  invalidate: ({ input, principal }) => [notes.key(tenantOf(principal), String(input.id))],
});
const edit = os.notes.edit.handler(update);
```

The key mode shown matches the example's existing HTTP adapter. Existing services passing keys
directly use the default literal mode. A second write can reuse the same bindings. It does not need
its own trace carrier, header parser, transaction adapter, conflict mapper or polling loop.

### Run a relay

```ts
await runCommandRelay({
  store: relayStore,
  sinks: new Map([['audit', auditSink]]),
  maxAttempts: 3,
  onTerminal: saveDeadLetter,
  signal: shutdown.signal,
});
```

The host owns the shutdown signal. The audit sink deduplicates on the stable event ID. It receives
the delivery attempt and the trace parent without querying the outbox. A sink that also repairs
evictions uses the original event's tenant and record ID. A relay can share a process with the
web service when the application explicitly starts both and awaits both shutdowns.

## Reference-level explanation

### Boundaries

Use the existing [public surface](../docs/architecture/doctrine/02-public-surface.md),
[composition rules](../docs/architecture/doctrine/07-composition-and-extension.md) and
[runtime guarantees](../docs/architecture/doctrine/08-runtime-state-failure.md). No new package,
global service registry, implicit transaction, or second command definition language is proposed.

| Proposed addition | Location | Contract owner |
| --- | --- | --- |
| Single-entrypoint compile action | `@netscript/cli` | CLI tooling, archetype 6 |
| `allocateConnections` | `@netscript/database/pool` | Allocation policy, archetype 1 |
| Fixed-window resolver overload | `@netscript/service/rate-limit` and the existing builder | Builder, archetype 4 |
| `prismaTransactions` | `@netscript/database/commands/prisma` | Adapter, archetype 2 |
| `commandHandler` | `@netscript/service/commands` | Procedure bridge, archetype 4 |
| `createReadCache` | `@netscript/kv/singleflight` | Cache lifecycle, archetype 3 |
| `runCommandRelay` | `@netscript/service/commands/relay` | Runtime, archetype 3 |

Prefer the dedicated `@netscript/database/pool` subpath for executable policy. Keep ports type-only.
Expose named types alongside the functions. No new root re-exports. Service composition receives
ports. The database package never imports service or the application's generated client. Keep
Prisma, Redis and collector code out of consumers that do not select them. Construction does no
network I/O, DDL or scheduling. Starting a role is explicit.

### A. Build and role startup

`netscript compile <entry> --out <path> [--target <triple>] [--otel] [--no-bundle]` selects one
entrypoint. It works with a Deno config with or without a NetScript workspace. Reuse the
[deploy compiler](../packages/cli/src/kernel/adapters/deploy/compile/) for CommonJS interop,
assets, worker includes and Prisma support. Rewrite generated imports only in a temporary build
tree. Leave source, generated clients and lock files unchanged. Respect the pinned dependency
graph and fail with a path and remediation if a required runtime asset is missing. A bundle failure
is fatal unless the caller explicitly selected unbundled compilation. Write output atomically.

Pass explicit runtime permissions and worker assets via repeatable Deno-compatible allow flags,
`--include <path>` and `--unstable-net` as needed. The sample grants network and environment access.
Narrow those grants for the deployment. No implicit allow-all. Show the permission set and never widen
it as a fallback. Do not copy build secrets into a binary or its manifest. Build-time Deno tracing
is selected by `--otel`, independent of the ambient build environment. Report the effective flag.
Runtime sampling and exporter configuration cannot add a capability omitted at compile time.
Verify both minified artifacts by sending a request to each and inspecting the collector.

Keep the [existing cluster listener](../packages/service/src/builder/service-listener.ts).
Use a single listener by default. On supported POSIX deployments, a declared `cluster.workerUrl`
starts `workers - 1` siblings plus the primary. Compile all declared worker modules and diagnose
missing `--unstable-net` or unsupported platforms. Resolve dynamic worker paths through explicit
build includes. A worker receives its index and does not recursively start siblings. Each role
constructs clients after role selection. Measure the existing process layout before recommending
worker isolates. No implicit switch of production topology. Stop accepting traffic before draining
and release pools after the last borrower returns. A failed sibling must be visible in readiness
and shutdown diagnostics.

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
type Allocation = Readonly<{ web: readonly number[]; relays: readonly number[] }>;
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
   relay assigned two, web limits are 8, 8, 7 and 7. Set actual driver maxima, including any pool
   minimum. The minimum cannot exceed its assigned maximum.
4. The supervisor supplies a stable, unique role index. A replacement must wait for the previous
   owner to release its slot or have a separate reserved index. Refuse an unknown index. External
   supervisors must provide distinct indices or independent budgets per replica. This pure
   calculation cannot coordinate unknown processes or police a separate root client.

Compare actual PostgreSQL sessions against the plan under saturation, restart and drain. Track
Redis command, subscriber and exporter connections separately. Do not enlarge the 32-connection
benchmark budget to rescue a bad split. Existing explicit pool settings remain valid outside the
opt-in allocator.

### C. Resolve quota without changing identity

[Quota decision](https://github.com/rickylabs/netscript/issues/2953). Keep the existing numeric
[procedure options](../packages/service/src/rate-limit/middleware/options.ts) intact. Add a
builder overload taking the same options with `limit` omitted and a synchronous
`resolveLimit(context: ProcedureRateLimitKeyContext): number`. Require exactly one form at
construction. Dynamic limits require a store explicitly advertising fixed-window support for
changing limits. The first-party fixed-window stores advertise this capability. Reject unknown
stores and rolling GCRA at construction for the dynamic form. Add an optional read-only `supportsVariableFixedWindow?: true` capability
to the store port. Only stores that preserve the consumed count and distinguish contention from
exhaustion may set it. The static form keeps all existing
[RFC 0008](0008-rolling-service-quotas.md) behavior.

Run once in the [RFC 0012](0012-orpc-router-client-pipeline.md) procedure stage after authentication
and authorization, before input validation. HTTP and in-process calls use the same verified
context. A transport-only limiter keeps its separate namespace. Validate the window at startup
and each resolved positive safe integer against the store before I/O, including the existing synchronous validation hook. A thrown or invalid policy
result fails closed with a redacted configuration error, never a synthetic quota denial. A store
failure or exhausted contention budget returns 503 without executing the procedure. Only a real denial returns 429 and the existing integer Retry-After.

Default the new form to an unambiguous, versioned encoding of tenant and subject, with a
disjoint namespace for anonymous callers. Reject malformed or unbounded components. Custom
keys must preserve these boundaries. The budget value never enters the key. For each reservation
atomically admit if `consumed < resolvedLimit`, increment only on admission and retain the same
window end. A decrease can block the next call. An increase permits only the unused difference.
Stale claims remain subject to the stated authentication cache bound. Use one Redis operation
with expiry and a bounded contention policy elsewhere. Preserve static custom store behavior.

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
- `commandHandler(executor, definition, options?)` returns an oRPC handler with the definition's
  input and output. It receives the validated input, verified procedure context and cancellation
  signal. Derive a principal actor from the verified identity, take the correlation ID from the
  bounded request context or generate one, inject active W3C trace context and pass the signal to
  [execute](../packages/service/src/commands/domain/execution.ts). Reject unverified calls.
  The application defines a tenant-safe receipt scope and supplies a validated expected version
  when applicable. For tenant-local subjects, derive a stable tenant-qualified actor or include
  the verified tenant in the command scope and fingerprint before execution. A client field cannot
  select a different tenant. Offer an explicit typed input projection for that enrichment.
- `keyMode` defaults to `'literal'` with the [existing 16–256 byte contract](../packages/service/src/commands/application/command-identity.ts).
  The optional `'sha256-hex'` mode accepts a single nonempty 1–256 byte UTF-8 header and converts
  **every** key to lowercase SHA-256 hex before handing it to the unchanged executor. Reject
  malformed or combined keys. The HTTP adapter accepts one visible ASCII token with no comma,
  control byte or whitespace after HTTP field normalization. Never switch encoding
  based on length. The executor still hashes its input for storage. This preserves the example's
  previous double digest. Missing optional keys stay absent. Missing required keys fail before
  a transaction. Do not log keys, tokens, payloads or tenant identifiers.
- Return the stored or newly committed value. Translate only `idempotency_key_reuse` and
  `in_progress` to distinct 409 errors under the selected projection, retaining any bounded retry
  advice for the latter. Keep business errors and other command failures distinct. A lost response
  after commit is resolved by replay with the same scope and key. Never rerun the handler to fix
  a failed cache operation.
- Add `validationStatus?: 400 | 422` and the `'path-and-query'` coercion mode to the RPC
  configuration. Apply the status to input schema failures only. Keep malformed JSON, body size,
  authorization, output validation and domain errors distinct. Coerce only values with known path
  or query provenance. JSON bodies and typed in-process input remain strict in this mode. Reject
  ambiguous field origins. Existing booleans, status defaults and error declarations keep their
  meaning. Map error bodies through the declared contract, including the example's
  `{"code":"VALIDATION_ERROR"}`, without rewriting arbitrary HTTP 400 responses.

### E. Bound stale reads and make failed eviction observable

[Invalidation decision](https://github.com/rickylabs/netscript/issues/2954). Use a read cache
bound to an injected KV port, namespace, positive finite TTL and bounded load deadline.
`cache.key(partition, ...components)` returns an opaque key bound to that cache. Encode the
versioned tuple unambiguously before handing it to KV or singleflight. Reject unsupported or
oversized components. Normalize IDs through the same validated schema on reads and writes.
Partition on every dimension that affects visibility, including tenant and permission scope.
Authentication and authorization precede cache access on every request.

`cache.read(key, load, { signal })` returns `{ value, hit }`. A KV value or shared successful
in-flight result counts as a hit. The caller that loaded from the origin reports a miss.
Use [singleflight](../packages/kv/singleflight.ts) per cache instance with no additional soft TTL.
A null result, exception or timeout never becomes a cache entry. Bound concurrent loaders and
waiters, detach cancelled waiters, clear rejected flights and never let a late result outlive
its deadline. This offers one overlapping load per key per process. It promises no distributed
lock. Redis outages cannot bypass authentication or quota. An explicit read fallback may use
a bounded origin load subject to the same controls.

`invalidate` returns a bounded list of opaque keys derived synchronously from the verified
principal and validated input before executing a command. Validate and deduplicate the list
before opening a transaction. Only a confirmed commit or successful replay triggers eviction.
Await one deadline-bounded eviction attempt before returning. Forget local flights and delete
the shared keys. Keep Redis calls outside the business transaction. Do not expose a general
post-commit callback for arbitrary external effects.

| Outcome | Action and caller-visible result |
| --- | --- |
| Rollback, refusal or key conflict | No eviction. Propagate the original failure. |
| Acknowledged commit and successful eviction | Return the command value. Subsequent ordinary reads reload. |
| Commit acknowledged, eviction failed | Keep success, record a bounded failure metric and a trace event. Rely on the repair path and finite TTL. |
| Process death or uncertain commit | Never infer rollback from a missing reply. The committed event can repair eviction. A keyed retry resolves the receipt. |
| Replay or duplicate delivery | Deletion is idempotent. It may evict a newer cache value, but cannot overwrite one or create another business event. |

For the example, the existing business event carries the key material needed by the relay. A
registered sink attempts the same bounded eviction on delivery, before the business effect.
Failure of that optional repair is reported separately and does not poison an audit delivery or
consume its retry budget. A crash after commit still leaves the original durable event. A
terminal delivery or prolonged outage can prevent repair. The ultimate bound is expiration.
An application without that event has only the inline attempt and TTL. An application requiring
durable external work must publish a proper outbox intent.

The selected cache-aside policy permits a read already in progress to fill a stale entry.
Compute remaining TTL from the start of the load and skip expired fills. Bound the underlying
write deadline and account for delayed server-side completion. Never claim linearizable reads or
a hard wall-clock staleness guarantee under unbounded transport delay. Ordinary detail TTL is
30 seconds and list TTL is one second in the workload. A stronger policy would need version
fencing across writers and loaders. Keep it out of this fast path.

### F. Run and stop a relay safely

Build `runCommandRelay` on the existing [relay](../packages/service/commands-relay.ts). Accept
the raw store and an explicit finite sink registry. Require a stop signal. Return a promise that
settles after draining or a fatal configuration failure. The host maps SIGTERM to that signal.
No auto-discovery via module side effects. Expose the one-based attempt from the claimed row to
the runner's sink without a per-delivery SQL query. Retain trace context, delivery ID, dedupe key
and checked sink acceptance. Each handler is responsible for its idempotent business effect.

Use the current option bounds. Proposed defaults are batch 32, concurrency 4, a 30 s lease,
three attempts and capped exponential backoff with jitter. Validate overrides at startup.
Bound sink work to the lease interval with a safety margin. Reject impossible concurrency and
lease combinations. Keep `drainOnce` and its existing callers working.

1. Claim due rows under a fresh generation. Use a notification listener with reconnect and
   a periodic catch-up scan where available. Subscribe before scanning. A wakeup is a hint.
   Include the listener in decision B. Use due-time scheduling for retries and a bounded fallback
   on disconnect. Record latency in both connected and degraded modes.
2. Deliver only under a valid lease. Settle successes and retry dispositions in bounded batches
   when the store advertises support. Each row compares its own ID, claim token, unexpired lease
   and unsettled state. Check affected IDs individually. Do not release on ambiguous settlement.
   Preserve per-event acceptance. A crash can cause redelivery with the same identity.
3. On stop, cease claims and wait for active work up to the configured deadline. Relinquish
   unstarted or interrupted deliveries under ownership checks without charging a sink failure.
   A crash during the final lease cannot establish that the handler failed. Recover it under a
   new lease with the original identity, without incrementing an exhausted failure budget or
   fabricating a configuration error. Bound repeated crash recovery and surface exhausted
   recovery to operators. A verified third sink failure still goes to dead letters.
4. Persist terminal state before invoking `onTerminal`. A store offering this option must retain
   pending terminal notifications, lease them across replicas and record acknowledgement under
   a live token. A crash before acknowledgement retries the same callback with the same event ID.
   Retention must not delete pending notifications. Record idempotent dead letters by event ID.
   Reject a store without this capability when the callback is requested. Never rely solely on
   a process-local callback. Restart after transient database outages with bounded backoff.

The PostgreSQL adapter may need an additive, explicitly applied migration for interruption
accounting and terminal acknowledgements. Require a reviewed migration, compatibility tests,
upgrade order and rollback before enabling those options. No startup DDL. A custom store can
continue to use the existing [single-row port](../packages/database/ports/command-outbox-relay.ts).

### G. Make each performance change measurable

Maintain the current tracing configuration for existing services. Offer an explicit compact
profile for the candidate and retain verbose diagnostics. In compact mode keep the server,
procedure, database, command and worker evidence, parent links, error status and sampling
decisions. Suppress internal serialization spans and empty successful polls. Retain failures.
A real SQL statement cannot be attributed to the first request in an unrelated concurrent group.
Test mixed sampled and unsampled requests, including ORM batching. A provider detector must
work after minification and cannot infer global availability from one unsampled span.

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
| Startup | Record 30 fresh process launches per compared build on the same host, with image pulls excluded and readiness defined by the same successful probe. Report median and p95, failures, binary bytes and image bytes. |

For each claimed improvement, vary one factor first and repeat the combined configuration at
the end. Preserve identical sampling, workload and resource accounting. If the effect is within
run-to-run spread, report it as inconclusive. A lower peak caused by less completed work is
insufficient. A repeatable tail-latency, capacity, recovery or memory regression requires a
documented trade-off and an explicit maintainer decision before changing a default.

### Negative controls and delivery sequence

1. Pin current conformance failures in focused tests first. Internal fixes and profiling can
   proceed now. Protect the existing [command compatibility rules](../docs/site/services-sdk/command-compatibility.md).
2. After the relevant decision is accepted, land contracts and typed examples before adapters.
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

An extra overload, optional store capabilities and a durable terminal notification all have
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

- Is a dedicated pool subpath justified over a pure function in the current PostgreSQL adapter?
  Compare import cost and the second deployment's requirements before adding an export.
- What is the smallest durable representation of terminal callback acknowledgement and crash
  recovery that supports rollback with the current PostgreSQL migration?
- Can compact tracing meet the span budget and still retain every required statement on the
  supported Prisma version? Keep verbose mode while testing actual concurrent traces.
- What bounds on cache waiters, load deadlines and eviction deadlines fit real workloads?
  Document the defaults and a reproducible saturation test before enabling the preset.

## Future possibilities

A version-fenced cache, a distributed singleflight lease, dynamically changing rolling quotas,
non-PostgreSQL adapters and other runtimes can build on separate evidence. None is required to
prove the current Deno and Prisma path.
