---
rfc: 0000
title: First-class optional Effect support in NetScript
status: Draft
authors: []
created: 2026-12-17
tracking-issue: https://github.com/rickylabs/netscript/issues/3001
target-milestone: https://github.com/rickylabs/netscript/milestone/42
---

# First-class optional Effect support in NetScript

## Summary

Let an application choose Effect for one NetScript handler at a time. An opt-in adapter supplies
verified request context and application services, runs a scoped Effect program, and translates
its result into the ordinary handler contract. NetScript keeps control of admission, authorization,
shutdown and durable delivery. Applications that use only async/await take **zero Effect
dependencies**. Start with a read-only service procedure and a worker attempt. Require separate
evidence for storage, compensation and streams. [Milestone 42](https://github.com/rickylabs/netscript/milestone/42)
groups the design work without committing it to a release.

## Motivation

Consider a price lookup called over HTTP and directly from another service. Both calls must see
the same authorized catalog, return the same public error for an unavailable item and stop work
when their caller leaves. A team using Effect can run a program inside each handler today by
writing its own glue. That leaves each author to decide where to acquire dependencies, how long
a verified identity is valid, what a rejected Promise means and who waits for interrupted work.

Those choices become observable. A catalog Layer that captures the first caller's tenant can
expose the wrong prices. A worker that retries inside a program can repeat a write before its
delivery policy sees one failed attempt. A database operation can look nested in source while
running on a different connection.

The proposal gives teams one integration contract for those decisions. It also lets teams keep
their existing async repositories, share business rules across both styles and test the same
outcomes with controlled time. It introduces no new RPC protocol, workflow engine, schema language
or requirement to rewrite application code.

## Guide-level explanation

### One contract, one price rule

The examples are design sketches. `impl.quote` is a protected procedure with input `{ sku: string }`,
output `{ cents: number }` and a declared `NOT_FOUND` error. The application supplies `catalog`,
which accepts an optional abort signal, and `toQuoteError`, which turns an `Unavailable` into that
declared error without disclosing the item's visibility. Both handlers use the same policy.

```ts
type Price = { readonly cents: number }
type Item = Price & { readonly owner: string, readonly published: boolean }
type Unavailable = { readonly _tag: "Unavailable" }

function quote(item: Item | undefined, subject?: string): Price | Unavailable {
  if (!item || (!item.published && (!subject || item.owner !== subject))) {
    return { _tag: "Unavailable" }
  }
  return { cents: item.cents }
}
```

**Async/await.** Register an ordinary handler. This application needs no Effect imports or setup.

```ts
const getQuote = impl.quote.handler(async ({ input, context, signal }) => {
  const item = await catalog.find(input.sku, signal)
  const result = quote(item, context.principal?.subject)
  if ("_tag" in result) throw toQuoteError(result)
  return result
})
```

**Effect.** In the application composition root, use the application's `Catalog` key to look up
the repository in Effect Context. A Layer describes how to provide a service. Here it lends the
same repository to the host. The proposed `@netscript/service/effect` adapter provides
`Invocation` separately for each call.

```ts
import { Effect, Layer } from "effect"
import { createEffectHost, Invocation } from "@netscript/service/effect"

const CatalogLive = Layer.succeed(Catalog, catalog)
const host = createEffectHost(CatalogLive)

const readQuote = (input: { sku: string }) =>
  Effect.gen(function* () {
    const repo = yield* Catalog
    const call = yield* Invocation
    const item = yield* Effect.promise((signal) => repo.find(input.sku, signal))
    const result = quote(item, call.principal?.subject)
    if ("_tag" in result) return yield* Effect.fail(result)
    return result
  })

const getQuote = impl.quote.handler(host.handler({
  run: readQuote,
  mapFailure: toQuoteError,
}))
```

Choose one registration for `quote`. Other procedures may stay async. Register `host.start()` with
application startup before admitting requests and await `host.stop(budget)` during teardown
using the enclosing runtime's remaining shutdown budget. The host manages the program lifetime.
A handler never starts its own runtime.

The example treats an absent item as expected and an unexpected repository rejection as a defect.
If the repository also declares a recoverable failure, classify that failure explicitly in the
repository adapter and include it in the error mapper. The route, client, schema and price rule
remain the same.

## Reference-level explanation

### Decisions requested

1. **Adapt at the handler boundary.** Support typed Effect authoring through an explicit adapter
   that returns a conventional Promise handler. Keep the existing handler types and wire formats.
2. **Make ownership explicit.** One application-owned host per composition root acquires shared
   services. Each admitted invocation gets its own scope. The enclosing runtime decides when to
   stop, retry, compensate or acknowledge.
3. **Keep integrations optional.** Put Effect types and runtime imports behind dedicated server
   subpaths. Allow an existing async use case to run as a single cancellable operation. Do not
   generate a parallel set of business methods.
4. **Keep transaction ownership physical.** Reuse RFC 0019's PostgreSQL design. Refuse mixed
   transactions in every pilot. Adding a connection bridge would require a separate decision.

### Packages and dependency direction

| Proposed entry point | Responsibility |
| --- | --- |
| `@netscript/service/effect` | `createEffectHost`, `EffectHost`, `Invocation` and the typed procedure adapter. Own the supervised scope lifecycle under Archetype 3. |
| `@netscript/service/effect/testing` | Isolated test host, controllable clock and scope observations. Test-only imports. |
| `@netscript/database-drizzle-postgres/effect` | RFC 0019's `NetScriptEffectDb`, typed `DbError` and transaction behavior. The database integration owns this subpath. |
| `@netscript/kv/effect` and `@netscript/sdk/cache/effect` | Later Archetype 2 adapters over the existing KV and server cache ports. |
| `@netscript/plugin-<kind>-core/effect` | Later per-runtime adapters for opted-in work. Each core owns its conventions. Archetype 5 plugins only wire providers and register definitions. |

The adapter depends on the relevant core contracts. No core imports its Effect adapter, and
the service package never imports a plugin to dispatch work. Inject a scoped executor into a
background adapter at composition time. KV and database adapters accept their own ports and
verified execution inputs without depending on the service package. Each new subpath needs a
named consumer and its own acceptance case.

No Effect import, re-export, type reference, dynamic probe, registration side effect or install
requirement may reach default package roots, generated apps, CLI startup, shared contracts,
DTOs, SDK clients or browser code. Opted-in callers import upstream Effect directly. Only the
optional PostgreSQL integration may introduce `@effect/sql-pg`. Require a single compatible
Effect identity across the selected adapters and application. Diagnose incompatible resolutions
before admitting work. If a subpath pulls Effect into a clean default install through package
metadata, stop the pilot and revisit packaging. Tree shaking cannot establish this guarantee.

### Procedure contract

The following signatures express the proposed constraints. `Layer` and `Effect` refer to upstream
types. `ProcedureArgs<I>` denotes the ordinary handler arguments, including the validated input,
service context and optional signal. `F` represents the procedure's declared error type.

```ts
declare function createEffectHost<R, StartupError>(
  live: Layer.Layer<R, StartupError, never>,
): EffectHost<R>

interface EffectHost<R> {
  start(): Promise<void>
  stop(budget: {
    readonly interrupt: AbortSignal
    readonly deadline: AbortSignal
  }): Promise<void>
  handler<I, O, E, F extends Error>(spec: {
    run: (input: I) => Effect.Effect<O, E, R | Invocation>
    mapFailure: (failure: NoInfer<E>) => F
  }): (args: ProcedureArgs<I>) => Promise<O>
}
```

- `O` must satisfy the existing output contract. The adapter runs a fresh program inside the
  admitted invocation. An unmet service requirement is a type error. Startup Layer requirements
  must be closed before registration. No cast may erase an unsatisfied requirement.
- The mapper must cover the entire inferred error union. A program with `E = never` may use an
  overload without a mapper. The generic `F extends Error` alone cannot enforce a route's error
  schema. Check the mapped code and public data against the procedure definition at the boundary.
  A missing mapping, invalid payload or throwing mapper takes the defect path.
- `Invocation` denotes a framework-owned Context key and its service identifier. Its value is
  a read-only projection with `requestId`, optional verified `principal`, optional trusted
  `tenantId`, effective `signal` and optional `deadlineAt`. Trace context and capability handles
  stay private. Background attempts get their own projections.
- `stop` closes admission immediately. The owner signals `interrupt` at the end of the work
  allowance and `deadline` when cleanup time expires. An expired deadline implies interruption.
  A standalone owner supplies both from its clock. Repeated calls share the first drain.
- A native Effect use case can depend on its own typed repository service. An async use case can
  stay intact behind one lazy, signal-aware lift. Both reuse the same domain policy and storage
  contracts. Keep Effect, oRPC and driver objects out of domain types and serialized results.

### Admission, identity and Layers

The application constructs the host in a clean async root. `start()` acquires the shared Layer
once, before readiness. Partial acquisition failure unwinds acquired resources in reverse order
and fails startup. Borrowed clients retain their original owner. A shared Layer may hold a
connection pool or repository factory. It must never retain a caller, active span, transaction
or request-scoped repository.

For each procedure, the service pipeline applies its existing authentication, authorization,
validation and quota stages. Only a successful admission can supply the adapter with a live
invocation. Use an internal, per-call binding between the pipeline and the adapted handler,
scoped to the target service and procedure. The binding carries an opaque lease that the
pipeline revokes on exit. Keep its representation private and Effect-free. Reject direct calls
with a missing, stale or foreign binding. A public route gets no principal unless the pipeline
verified one. An input field, forwarded context object, raw header or Effect service supplied
by application code cannot grant authority.

Bind the verified projection when the program **executes**. Recheck the private binding for
privileged operations even if application code shadows a Context key. Restore the target
context on continuation and iterator entry. Ambient async-local state is insufficient proof.
HTTP, fetch-link and router-client calls must pass the same checks, including nested calls.
A nested service call enters the destination's own pipeline. A queued message carries only
permitted correlation and durable references. The consumer re-establishes authority from
trusted runtime policy before opening a fresh scope.

### Cancellation and graceful drain

1. Reject pre-aborted or expired work before invoking `run`. Link the caller signal, host
   shutdown signal and effective deadline to one invocation. Preserve the first cause.
2. Interrupt the root fiber on abort. Propagate fiber interruption to child I/O through its
   own `AbortSignal`. Cancelling one child must leave its parent and siblings alone unless
   the program's supervision policy cancels them. Never abort a borrowed controller.
3. Scope child fibers, listeners, leases and timers to the invocation. On exit, fence new work,
   join or interrupt children and await finalizers once in reverse acquisition order. Cleanup
   retains only the private capabilities needed to release resources.
   Detached work gets no live capabilities. Use a durable command to outlive a request.
4. On shutdown the enclosing service or worker stops admission and applies its work-drain
   policy. At its interruption point, cancel remaining scopes and spend only the remaining
   cleanup budget. Close owned Layers after their dependents, then let owners dispose shared
   resources. A host shared across runtimes closes after the last consumer drains.
5. Reject work before startup and after drain begins. A stop during startup cancels pending
   acquisition and unwinds completed acquisitions. A missed deadline reports incomplete cleanup
   to the supervisor, fences late results and discards unsafe resources. A non-cooperative
   Promise can continue running. Never interpret stopping the wait as evidence that a remote
   write was undone.

### Failure and telemetry contract

Inspect the structured Effect exit and its cause before settling the Promise. A rejection
alone cannot distinguish a typed failure from a defect or interruption. Use a single
settlement decision for concurrent completion and cancellation. Once cancellation wins,
preserve any later durable receipt for reconciliation without reopening the response.

| Observed exit | Boundary action |
| --- | --- |
| Success while live | Validate the output and return once through the existing pipeline. |
| One expected failure | Map to a declared, sanitized RPC error or a supported runtime outcome. Preserve the domain code internally. |
| Defect, unexpected rejection or mapper failure | Normalize once at the supervisor, retain a protected diagnostic cause and expose only the standard internal error. |
| Interruption alone | Preserve timeout, caller cancellation or shutdown. Suppress late success. Do not manufacture a domain error or worker acknowledgment. |
| Multiple failures or a failing finalizer | Preserve all causes for supervision. Escalate defects and cleanup failures even during cancellation. Keep any confirmed durable outcome intact. |

Use the enclosing [NetScript telemetry conventions](https://github.com/rickylabs/netscript/blob/main/packages/telemetry/README.md).
Bind the active OpenTelemetry context at entry, restore it across fiber and Promise transitions
and detach on exit. A service call or worker attempt has one owning span. A child operation may
add a span for distinct work. Leave database spans and cache tier events to their adapters.
Propagate permitted W3C trace context through the existing message envelope. Keep correlation
IDs out of metric dimensions. Never export raw causes, credentials, claims, tenant identifiers,
SQL, keys, payloads or connection strings. The host installs no global exporter or signal handler.
With telemetry disabled the same programs must run without an SDK.

### Database transactions and independent dependencies

[RFC 0019](https://github.com/rickylabs/netscript/blob/main/rfcs/0019-drizzle-v1-database-architecture.md)
owns the database contract. This proposal consumes three existing dependencies. Each keeps its
own acceptance decision and evidence. An accepted service pilot cannot satisfy a database gate,
and a database result cannot certify the wider handler design.

| Dependency | Evidence required by the database pilot |
| --- | --- |
| [#2789](https://github.com/rickylabs/netscript/issues/2789) | Alignment with the RFC 0019 tracking scope, narrow ports, capability declarations and error taxonomy. |
| [#2790](https://github.com/rickylabs/netscript/issues/2790) | Independent W0 decisions and evidence for standalone Effect parity, isolation, cancellation and graph boundaries. |
| [#2793](https://github.com/rickylabs/netscript/issues/2793) | Independent PostgreSQL integration acceptance for the W3 behaviors used here, including transaction fencing, row-level security and pool reuse. |

A caller chooses the transaction owner **before checkout**. A native Promise repository may
run its entire unit of work inside an Effect program as a single lifted operation. It keeps
the native transaction from start to finish. An Effect database operation uses
`NetScriptEffectDb` and its own scoped client. Model the native PostgreSQL pool and the
`@effect/sql-pg` pool as **separate physical pools**, with separate limits, health and disposal.
A shared target, URL, tenant, fiber or trace ID establishes no connection identity.

| Requested operation | Required result |
| --- | --- |
| Standalone native or Effect transaction | Pin one connection. Invoke the callback once. Use only transaction-bound repositories, including any same-database outbox append. |
| Supported nesting on the same owner, connection, tenant and target | Use the owner's savepoint discipline. Refuse unsupported capabilities before work. |
| Native inside Effect transaction, Effect inside native transaction, changed tenant or target, missing ownership proof, escaped handle | Fail closed with `db.tx.context_mismatch` before a second checkout or statement. No implicit independent commit, fallback, root parallelism or automatic replay. |
| Missing tenant for a protected space | Return `db.rls.denied` before pool access. Privileged work requires separately injected, durably audited `SystemDbCapability`. |
| Failure or interruption before commit | Fence new operations, roll back on the pinned connection when safe and await cleanup. If cancellation leaves the connection unsafe for rollback, retire it directly. Discard any session with uncertain protocol or rollback state. |
| Commit sent without a definitive reply | Preserve `db.tx.unknown_commit_outcome`. Discard the connection and reconcile by durable identity before considering another attempt. |

Bind `DbExecutionContext` from verified authority at execution. Apply transaction-local role and
tenant settings on the pinned connection, including for protected standalone queries. Carry
an opaque, revocable transaction handle through adapter calls. Check owner, connection, target,
spaces, tenant, signal and callback lifetime on every use. Withhold root clients inside a
transaction. If an adapter cannot detect a conflicting owner across a boundary, disable that
composition. A shared async-local variable cannot establish safety. Use the RFC 0019 `DbError`
channel and its public mapping. Interruption after confirmed commit cannot change the result
of that commit.

### KV, cache and atomic operations

- **KV.** Offer lazy, cancellable reads, writes, lists and scoped watches over injected
  `KvStore` or `WatchableKv` ports. Preserve versionstamps, cursors, expiry, missing entries
  and backend capability errors. Cancel subscriptions on scope exit. A watch notification is
  a hint, never proof of durable delivery.
- **Atomic changes.** Construct a fresh batch inside each execution. One invocation requests
  one commit. Preserve provider-owned conflict handling. A confirmed `ok: false` is contention,
  while `KvAtomicCommitUnconfirmedError` means mutations may have applied. Preserve its reason
  and `possiblyApplied` flag. Reconcile versions and durable operation identity before replay.
  Never retry an increment because a fiber was interrupted while awaiting confirmation.
- **Server cache.** Call the existing SDK provider and preserve partitioning, bypass, TTL,
  stale reads, invalidation and loader sharing. No implicit cache for failures or interruptions.
  One cancelled waiter detaches without cancelling work still needed by others. A background
  refresh needs a host-owned scope and fresh authority or must be skipped. Invalidate only
  after confirmed writes. Use a durable intent when losing invalidation matters.

A single Effect scope cannot atomically commit SQL, KV and cache updates together. Use the
store that owns the business mutation to record an outbox intent, then deliver idempotently.
Reject an atomicity request the selected store cannot satisfy before starting the mutation.

### Workers, triggers, sagas and streams

**Workers and triggers.** The proposed worker adapter takes a program of shape
`(payload: P) => Effect.Effect<A, E, R | JobAttempt>` and returns the existing
`JobHandler<P, A>`. Supply `JobAttempt` with the executor's signal, deadline, correlation ID and
available attempt metadata. Run one program per dispatch and translate its success into a job
result. Map expected failures into the runtime's supported retryable or terminal outcomes.
The worker plugin alone controls delivery retries, backoff, dead letters and acknowledgment. For two
configured retries, at most three handler attempts occur in that retry cycle. A new delivery
can still duplicate work. Use a stable idempotency key across attempts and fresh scopes per
attempt. No automatic Effect retry around a whole job or transaction. Route uncertain writes
to reconciliation before retry. Trigger verification, persistence and acknowledgment stay at
ingress. Only the subsequent processing attempt may opt in.

**Sagas.** Keep transitions and compensation projections synchronous and deterministic. They
return the existing serializable declarations. An Effect program runs in an activity executor,
outside replay. For example, record a reservation intent, deliver it with a stable operation
key, then persist the confirmed result. If a later step fails, the saga records a release
intent for the confirmed reservation using a separate compensation key. Use an allowed saga
message and a subsequent ordinary transition where worker commands are restricted during
compensation. The store owns expected-version checks, per-instance ordering, deduplication and
atomic outbox writes. After a crash, reconcile an uncertain reservation before releasing or
repeating it. A failed release remains pending or escalates under saga policy. Scope finalizers
release local resources only. They cannot decide to compensate a business operation.

**Streams.** Expose an optional scoped source adapter over the existing async iterator. One
downstream pull permits one upstream pull by default. Any prefetch must bound both item count
and bytes and suspend on exhaustion. Keep event metadata and opaque resume tokens intact.
Checkpoint only after successful processing or a confirmed durable handoff. Re-enter the
isolated context for every pull, throw, return and async disposal. On disconnect, interrupt
pending reads and finalize the source once. Keep the invocation open until that point or EOF.

For writes, preserve the producer's bounded FIFO and rejection policy. An accepted write has
only entered the buffer. Await its completion to distinguish delivered, rejected, cancelled
and delivery-unknown. A lost acknowledgment requires reconciliation. The adapter cannot add
an unbounded retry buffer. Only the owner may flush, stop or request terminal close. Cancelling
a subscriber never sends durable EOF.

### Incremental pilots and test gates

Each pilot can stop independently. Keep later adapters out of the public surface until their
cases pass. The database work can proceed on its own track. The service and worker pilots need
no SQL driver or durable schema change.

| Pilot | Evidence required before expanding scope |
| --- | --- |
| 0. Packaging and contracts | Fresh default and opted-in consumer fixtures. Inspect production install, lock, runtime, declaration and browser graphs. Zero Effect packages in the default fixture. The opted-in fixture resolves one compatible Effect instance. Missing Layers, unhandled typed errors and invalid outputs fail type checks. |
| 1. Read-only service | Run the same authorized, denied, missing and successful requests over HTTP, fetch-link and router client in both styles. Compare outputs, error codes and policy invocation counts. Interleave tenants, defer execution, attempt forged context and interrupt during acquisition, work and cleanup. Zero crossed identities, duplicate terminal spans or surviving scoped handles. |
| 2. One idempotent job | Advance virtual time over retry and expiry. Count attempts, settlements and business writes. Lose an acknowledgment and redeliver. Assert one effective mutation, no success after cancellation and one terminal decision per delivery. |
| 3. KV and cache | Exercise version conflict, ambiguous commit, duplicate invocation, cancelled watch, two shared waiters, tenant separation, stale refresh and invalidation after rollback. Require no blind replay or cross-partition hit. |
| 4. PostgreSQL | Require the independent gates above. Compare native and Effect results, RLS and redacted spans. Run RFC 0019's alternating-tenant cancellation matrix with one connection per pool. Include deferred and forked use after return, uncertain commit and both mixed directions. Zero escaped access, stale settings, leaked slots or second-pool operations on refusal. |
| 5. Durable and streaming adapters | Crash before and after intent, external completion and compensation persistence. Replay without duplicate business action. Stall a reader, fill both buffer limits, cancel mid-pull and lose a producer acknowledgment. Assert bounded demand, exact cleanup, no premature checkpoint and no accidental close. |

Provide test Layers for the clock, repository, random source and telemetry recorder. Drive the
Effect scheduler and host deadlines from one controllable timeline. Use barriers to force races
instead of sleeps. Inject acquisition and finalizer failures, check reverse disposal order and
count open scopes, listeners and leases after repeated stops. Export spans to a recorder and
check parentage, redaction sentinels and the telemetry-disabled path. Pair deterministic tests
with real adapter and runtime tests for behaviors a fake cannot establish.

For each implementation slice require scoped source checks, tests, lint and format, the
architecture and quality gates, documented export and publishability checks, compiling consumer
examples and relevant runtime gates. Exercise the full scaffold runtime for changes to generated
projects, database wiring or plugin composition. A skipped negative control leaves its pilot open.

**First pilots in [#3001](https://github.com/rickylabs/netscript/issues/3001).** Limit initial acceptance to pilots 0–2, including a documented migration
and reversal exercised in the consumer fixtures. Stop if type safety requires casts, the
default graph grows an Effect dependency, or a host cannot preserve existing lifecycle or
policy behavior. Decide whether to expand only after reviewing those results. The remaining
rows are independent follow-up proposals.

### Multi-runtime and HTTP experiments

The [accepted runtime contract](https://github.com/rickylabs/netscript/blob/main/rfcs/0018-multi-runtime-architecture.md#L336)
assigns the listener to `@netscript/runtime/http`. Keep that layer responsible for capability
checks, TLS, HTTP protocol negotiation, signals and server shutdown. An optional adapter can
provide those capabilities to Effect through Layers. Connect request aborts to interruption.
For a streaming response, keep the invocation scope alive until the body finishes, fails or
is cancelled. Drain requests before releasing shared services. The host must remain the sole
owner of the listener and of process shutdown.

Test whether one packaged application can run on Deno, Node and Bun without conditional code in
its handlers. Keep native Deno and Bun serving and the RFC 0018 Node 24 srvx HTTP path as controls.
Test interleaved principals and trace parents across at least 32 requests, forked work, a slow
stream reader, disconnects, failure during startup and shutdown while busy. Verify the existing
persistence defaults and boot capability checks on each runtime. Record which platform-specific
adapters can be removed, which still need NetScript policy and which cannot meet the contract.
Keep the sequencing and release criteria of [#2816](https://github.com/rickylabs/netscript/issues/2816)
independent. A change to LD-2 or a mandatory Effect dependency requires a separate design decision.

Run the following comparisons only after the baseline integration and conformance prerequisites
are satisfied. Use the same engine and database driver within each comparison. Reuse one runtime
and the same business logic. Preserve validation, tenant identity, logging and tracing settings.

| Case | Change from the previous case | Question |
| --- | --- | --- |
| A | Current NetScript router, listener and Promise handler | What is the reference cost? |
| B | Adapt one Effect program as the handler | What does entering the Effect runtime cost or save? |
| C | Serve the same program via [HttpRouter.toWebHandler](https://effect.website/docs/v4/api/effect/http/HttpRouter) on the same listener | How much work does routing add? |
| D | Run equivalent routes with an Effect platform server | What changes with server and lifecycle integration? |

On Deno, [DenoHttpServer](https://effect.website/docs/v4/api/platform-deno/DenoHttpServer)
uses the native server. Compare B with C for routing and C with D for server integration. Mark any
case that drops an application contract as diagnostic only. Measure successful requests per core,
p99 latency, errors, abandoned work, startup and dependency cost on balanced repeated runs. Include
a small response, a real authenticated operation, slow dependencies and cancelled requests. Define
the noise tolerance and acceptable regressions before timing. Record the outcome even if only
developer experience improves. Compare database drivers separately.

## Drawbacks

- Maintainers must support another type surface, document error classification and test both
  authoring paths across the same transports. Effect upgrades require compatibility checks
  across all opted-in adapters.
- Opted-in applications acquire a runtime, scopes and finalizers. Teams must budget startup,
  memory, cancellation and shutdown work. Two PostgreSQL clients also consume separate
  connection allocations. Set a combined limit across processes before enabling both.
- A typed program can still call an uncancellable API or initiate a write whose result is
  uncertain. Tracking those cases requires ownership checks and operational recovery procedures.
- Keeping saga projections synchronous and refusing mixed transactions limits which use cases
  can migrate one function at a time.

## Rationale and alternatives

| Option | Benefit | Reason to decline or defer |
| --- | --- | --- |
| Leave integration to each application | No additional framework surface | Each team must prove identity isolation, interruption, failure translation and drain independently. |
| Accept `Promise<A> \| Effect<A, E, R>` everywhere | Familiar registration syntax | Pushes runtime detection and dependency requirements into default handlers and hides who supplies `R`. |
| Implement every core operation in Effect and wrap it for async callers | One internal implementation | Gives default applications a mandatory runtime dependency. |
| Maintain parallel async and Effect frameworks | Each can expose its preferred idioms | Duplicates policy, retry decisions and workflow semantics. Divergence is visible to callers. |
| Use a common transaction marker for both clients | Convenient nesting syntax | A logical marker cannot pin two clients to one physical connection. |

The proposed adapter translates results where NetScript already owns the lifetime.
Teams can select Effect for composition and typed failures while sharing the
domain policy, RPC definition and durable state machine.

## Breaking changes and migration

No breaking change is proposed for existing applications. Default scaffolds, handler signatures,
generated clients, schema definitions, durable records and operational ownership stay unchanged.

1. Capture the current procedure's input, output, declared errors and cancellation tests. Extract
   any business policy embedded in transport code into one shared use case.
2. Add the optional imports to the server composition root. Supply existing repositories through
   Layers, register lifecycle hooks and replace one handler registration. Run both implementations
   against isolated fixtures. Never shadow a production mutation to compare results.
3. Migrate a complete transaction boundary or leave it under its original owner. Keep idempotency
   keys, stored message formats and compensation history readable by either deployment.
4. To revert, stop admission, drain active scopes, reconcile ambiguous operations and restore the
   async registration. Remove unused Layers and dependencies after the final consumer leaves.
   Rollback must preserve pending work and committed data.

## Prior art

- [RFC 0011](https://github.com/rickylabs/netscript/blob/main/rfcs/0011-in-process-service-link.md)
  and [RFC 0012](https://github.com/rickylabs/netscript/blob/main/rfcs/0012-orpc-router-client-pipeline.md)
  define transport parity, scoped identity and isolation for direct calls and streams.
- [RFC 0019](https://github.com/rickylabs/netscript/blob/main/rfcs/0019-drizzle-v1-database-architecture.md)
  establishes the optional Effect database boundary and physical transaction invariants.
- The [composition doctrine](https://github.com/rickylabs/netscript/blob/main/docs/architecture/doctrine/07-composition-and-extension.md)
  and [runtime doctrine](https://github.com/rickylabs/netscript/blob/main/docs/architecture/doctrine/08-runtime-state-failure.md)
  assign ownership of resources, time and failure decisions.
- Existing [KV receipts](https://github.com/rickylabs/netscript/blob/main/packages/kv/README.md),
  [worker attempts](https://github.com/rickylabs/netscript/blob/main/packages/plugin-workers-core/README.md),
  [saga declarations](https://github.com/rickylabs/netscript/blob/main/packages/plugin-sagas-core/README.md)
  and [stream receipts](https://github.com/rickylabs/netscript/blob/main/packages/plugin-streams-core/README.md)
  provide the outcomes the adapters must preserve.

## Unresolved questions

1. Can separate subpaths meet the clean-install gate under every supported package resolver?
   If one fails, should the optional host move to a separate integration package?
2. Can the procedure adapter infer the declared error factories directly from the route while
   preserving portable declarations? The first pilot should compare that design with an
   explicit mapper and runtime schema check.
3. Which Effect version range and resolution rules can the opt-in compatibility suite cover?
   What diagnostic should identify two incompatible runtime copies at startup?
4. Which background operations need a typed authority projection beyond correlation and
   cancellation? Which cache refreshes can safely acquire fresh authority?
5. Should an initial stream adapter allow any prefetch, or require pull-by-pull delivery until
   a concrete consumer demonstrates a need for a bounded window?

## Future possibilities

A later proposal could consider a proven single-connection bridge, other database dialects,
a typed activity authoring API or explicit scaffold recipes. Each would need its own consumer,
failure model and acceptance evidence. A mandatory Effect dependency, a replacement scheduler and
distributed transactions remain outside this proposal.
