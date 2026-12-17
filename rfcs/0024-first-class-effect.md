---
rfc: 0024
title: First-class optional Effect support in NetScript
status: Accepted
authors: ["NetScript Architecture Maintainers"]
created: 2026-12-17
accepted: 2026-12-17
tracking-issue: https://github.com/rickylabs/netscript/issues/3001
target-milestone: First-class Effect support
---

# First-class optional Effect support in NetScript

## Summary

Let teams opt in to Effect one handler at a time. A separate `@netscript/effect` package will
supply typed services, own resource scopes and translate a program's exit into an ordinary
NetScript result. Applications using async/await keep their dependency graph and public APIs.
This decision covers three pilots in [#3001](https://github.com/rickylabs/netscript/issues/3001)
under [milestone 42](https://github.com/rickylabs/netscript/milestone/42). Start with packaging
and typing, then try an authenticated price lookup and one idempotent in-process job. Each
pilot needs evidence before adoption. No release date or performance improvement is implied.

**Decision, 2026-12-17.** The maintainer accepted the design for pilots 0–2 after two
independent reviews and revisions in [PR #3002](https://github.com/rickylabs/netscript/pull/3002).
The first review led to a separate package and explicit lifecycle prerequisites. The second
clarified worker composition, admission during drain and interruption handling. The
[tracking issue](https://github.com/rickylabs/netscript/issues/3001) stays open for implementation
and validation. The remaining integrations and experiments require separate decisions.

## Motivation

A team may already have a catalog written in Effect. Calling it from an HTTP route, an internal
client and a job should preserve the same price rule. Today the author must decide when to
acquire the catalog, how to connect a disconnect to the running program, who disposes its
resources and which errors a client may see.

Those choices matter. A long-lived Layer that captures a request's tenant can give the next
caller the wrong price. Two retry policies can multiply a single delivery into several writes.
A program may finish waiting for a Promise while the underlying operation still holds a lease.
First-class support means the framework tests these boundaries and documents how to migrate
in both directions.

## Guide-level explanation

### One contract, one price rule

Suppose `impl.quote` requires authentication, accepts `{ sku: string }`, returns
`{ cents: number }` and declares `NOT_FOUND` with data `{ kind: "unavailable" }`. A missing item
and an item invisible to the caller have the same public response. Both handlers call the
same policy through a catalog already bound to the verified caller. An untrusted input never
selects the tenant.

Choose either registration below. The examples illustrate the proposed API. The client,
schema, policy middleware and route stay unchanged.

```ts
const getQuote = impl.quote.handler(async ({ input, context, signal, errors }) => {
  const result = await catalogFor(context).quote(input.sku, signal)
  if (result === undefined) throw errors.NOT_FOUND({ data: { kind: "unavailable" } })
  return result
})
```

The opted-in composition root starts one host. A shared Layer supplies the repository.
A trusted callback binds the per-call `Catalog` service to the admitted principal. Its
`quote` method returns an Effect with a typed `Unavailable` failure. This example has one
failure variant. Add an exhaustive mapping when the catalog adds another variant.

```ts
import { Effect } from "effect"

const getQuote = impl.quote.handler((args) => host.runProcedure(args, {
  run: () => Effect.gen(function* () {
    const catalog = yield* Catalog
    return yield* catalog.quote(args.input.sku)
  }),
  mapFailure: (_failure, errors) => errors.NOT_FOUND({ data: { kind: "unavailable" } }),
}))
```

The builder infers the input before calling the adapter. A handler supplies a lazy program,
so refusing a call never starts its work. A request acquires its own resources. The next
request can reuse the pool without inheriting the previous request's authority.

## Reference-level explanation

### Accepted decisions

1. Keep Effect optional at installation, declaration and execution time. Place the host and
   pilot adapters in a separate server package. The host owns one application scope per
   independently drained runtime.
2. Adapt a unary procedure inside its ordinary handler. Preserve contract inference, admission,
   authentication, authorization, quotas, error serialization and telemetry. Require the
   Effect-free service lifecycle and admission hooks below before enabling this adapter.
3. Adapt one statically registered job through the worker plugin's in-process path. Keep the
   existing retry and settlement policy. Require the worker lifecycle participant below and
   a business operation that can safely withstand redelivery.
4. Limit this decision to pilots 0–2. The [future work](#future-possibilities) names questions
   and prerequisites. It authorizes no storage API, isolate protocol, stream adapter, router
   change or replacement of the platform layer.

### Packaging and compatibility

`@netscript/effect` is a proposed [Archetype 3 runtime](../docs/architecture/doctrine/06-archetypes.md).
Its root owns startup, supervision and disposal. `./service` supplies the procedure adapter,
`./workers` the in-process job adapter and `./testing` the deterministic test host. Each
entry point has a pilot consumer. Keep test dependencies out of production entry points.
The runtime accepts narrow ports. Adapters depend only on published contracts. The service,
worker core, first-party plugin wiring and generated consumers have no reverse import.

Keep Effect out of default manifests, re-exports, declaration files, dynamic probes, CLI
startup, contracts and browser clients. Pilot 0 covers clean async-only service and worker consumers,
including their ordinary generated client and CLI paths, without an optional database integration.
A core package subpath is insufficient when a registry combines dependencies across exports.
Check installed artifacts and transitive metadata. Measure what each export adds to the
installed manifest, especially
`./workers` and `./testing`. Report any worker-core cost in the service-only fixture. If the
price lookup pulls in a worker runtime, test-only packages, a database driver or a telemetry
SDK, split the responsible adapter into another opt-in artifact or stop the pilot.

Use Effect 4.2.0 as the initial **test pin**. Check the application, host and every installed
adapter against one exact resolution. At composition, compare `getCurrentVersion()` from
`effect/Version` and the identities of `Context.Service` and `Effect.runFork` from each
module's own imports. The version API is unstable and its value can be overridden.
Compare these witnesses with the host before Layer acquisition. Reject missing or mismatched
witnesses with a stable configuration diagnostic.
Treat this as a compatibility check for cooperating modules. Also inspect the resolved graph
for duplicate copies, including equal-version duplicates. Do not depend on a global symbol
alone. Prove each registry path before widening the version range.

### Procedure contract

The following sketch specifies the inference boundary for `./service`. `R` is supplied by
the application Layer, `C` by the trusted call factory and `Invocation` by the adapter.
The actual `args` come from oRPC's handler. Keep `input` on that original argument so the
route infers it. The structural view below fixes the shape required at the boundary.
`M` is the route's concrete error constructor map.

```ts
type Declared<M> = { [K in keyof M]: M[K] extends (...args: never[]) => infer F ? F : never }[keyof M]
type Call<M> = {
  readonly input: unknown
  readonly context: object
  readonly procedure: object
  readonly path: readonly string[]
  readonly signal?: AbortSignal
  readonly errors: M
}
interface ProcedureHost<R, C> {
  runProcedure<M, O, E>(args: Call<M>, spec: {
    readonly run: () => Effect.Effect<O, E, R | C | Invocation | Scope.Scope>
    readonly mapFailure: (e: NoInfer<E>, errors: NoInfer<M>) => Declared<NoInfer<M>>
  }): Promise<O>
}
```

Infer `E` from the program alone. The mapper covers that union and returns a result of a
declared constructor. Use a `never` exhaustiveness check for discriminated unions. A separate
overload can omit the mapper only for a program whose failure channel is `never`. Verify the
mapped code and data at the existing contract boundary. Structural typing cannot establish
the origin of an arbitrary object. A throwing mapper, invalid output or invalid mapped error
takes the defect path. Preserve the ordinary output validation and error serializer. Do not
access private oRPC builder fields or widen public declarations to `any`.

Pilot 1 accepts unary materialized outputs only. At entry, match the public `args.procedure`
and path against the owning service's admitted unary contract before running the program.
The inline signature alone permits streaming routes. Reject unrecognized and streaming
procedures, and report a contract failure for an unexpected lazy response before scope exit.
Never return a live scoped capability as a DTO.

### Admission and trusted call services

The proposed core hook runs **after** the ordinary service pipeline admits the call. It
reuses the service's [verified principal and request scope](../packages/service/src/runtime/verified-principal.ts).
Only the owning service can create a binding. Supply a narrow, Effect-free resolver at
composition. It checks the exact invocation context identity, service instance, procedure
path, live request scope and the original principal's expiry and revocation. A copied context,
a caller-supplied principal, a different service or a direct call outside the pipeline cannot
satisfy it. Bind each admitted execution separately even when a transport shares a request.
If the existing context object can be reused, the pipeline must issue a fresh per-call view.
Redeem the single-use admission token at procedure entry for a per-call capability.
No public constructor can mint either. Check the signal passed through the pipeline.
Verify where input validation runs before relying on input object identity. The service must
bind the validated input at the handler boundary if validation replaces the original value.
Revoke business access on return, request end or cancellation. Only release operations
remain available until finalization ends.

The service retains the private trust record. Its resolver supplies a checked projection and
a liveness check to a trusted composition callback. This callback, `deriveCallContext`,
runs once per admitted call with requirements `R | Scope.Scope` and produces `Context.Context<C>`.
With no callback, `C` is `never`. Reject collisions with shared or framework service keys.
Derive tenant and actor using the configured identity policy here. The factory's only typed
failure is a host-owned denial, including missing required authority. Use the ordinary pipeline
authorization denial code and sanitized payload, count the decision once and bypass the
program's error mapper. Never guess a tenant claim or a service deadline.

`Invocation` exposes a read-only path, effective abort signal, optional request ID and a
minimal verified principal projection when present. A program can shadow a public Context
key. Treat it as informational. The trusted factory closes over the original binding when
creating the catalog. Privileged adapters require the original private call capability and
check the private binding for the currently executing call against the captured binding
at each operation. A live catalog borrowed from another concurrent invocation must also be
refused. Missing, replaced, suspended or expired authority fails closed. A fiber-local or
async-local value alone never grants access. This model assumes trusted application code.
It cannot contain a deliberate transfer of both the lender's entire execution context and
its catalog, or application code that already holds a raw client.
Fixtures exercise the supported service pipeline. An isolated unit test may instead supply
an explicitly fake catalog without production authority.

### Ownership, startup and drain

One supervisor owns one host and starts it from a clean composition root. Service and worker
lifetimes use distinct hosts. Borrowed clients retain their original owner. The owner must
keep them alive through drain. A shared Layer never captures invocation state.

| Transition | Required behavior |
| --- | --- |
| Idle to starting | Concurrent starts join one operation. Only the initiating owner's signal can abort it. Verify resolution and a clean async root. Build the closed `Layer.Layer<R, StartupError, never>` eagerly in an owned scope. |
| Starting to running | Publish readiness only after acquisition succeeds. Repeated starts while running do nothing. A partial failure unwinds in reverse order, reports the typed startup failure to the owner and enters failed. |
| Starting to draining | A stop interrupts acquisition, prevents readiness, and includes late acquisitions in cleanup. Stop before start goes directly to stopped. |
| Running to draining | The owner closes new admissions and signals both cutoffs from one monotonic budget. Honor existing service admissions until the work cutoff. Concurrent stops join the first operation. |
| Draining to stopped or failed | After dependent work finishes, close owned Layers once in reverse order. A missed deadline or cleanup error yields failed. Return the same report on later stops. Reject restart from draining or either terminal state. |

The host design exposes `start(signal?)` and `stop({ interrupt, deadline })`. Startup returns a
discriminated success or failure result to the owner, including a typed acquisition error
when applicable. Defects and cancellation have distinct outcomes. The two stop inputs are
owner-controlled abort signals. An expired deadline implies interruption. The stop report
includes `timedOut`, interrupted and outstanding scope counts, outstanding operations and
sanitized finalizer failure codes. The owner receives the report even on timeout and treats
incomplete disposal as a supervision failure. The report intentionally extends the ordinary
`stop(): Promise<void>` convention. A lifecycle participant delivers the report to the owner
and preserves the outer stop signature. No host installs process signal handlers.

**Service prerequisite.** Introduce an Effect-free lifecycle participant in the service core.
Use the same admission and work-cancellation tracking for `start()` and `serve()`. The
[shutdown coordinator](../packages/service/src/builder/service-shutdown.ts) can skip ordinary
hooks after a timeout, and signal-only cleanup omits manual stop. Register the participant
before startup. On manual stop, abort or signal, begin its drain **before awaiting the
listener**, concurrently with server shutdown. Reserve cleanup time inside the original
deadline. Signal interruption at the work cutoff, even if server shutdown is still pending.
Always collect the participant report or record a timeout, including startup rollback and
zero-budget shutdown. A finally path must fence admission and start any outstanding cleanup.
A late server completion cannot reset the budget. Preserve existing behavior for services
without participants. Until these hooks are available the service pilot stays blocked.
Mounting a bare `build()` result and sharing a host through unrelated runtime phases are
outside the pilot.

During drain, preserve the [service's admission rule](../packages/service/src/runtime/started-service.ts).
An HTTP request admitted before drain may enter its procedure during drain. Accept its live
binding up to the work cutoff, while honoring the service's cancellation signal on the same
terms as an ordinary handler. Reject new calls without a live admission. Keep shared Layers
alive until outstanding admissions have entered or expired and active calls have drained.
Record the timing of `shutdownSignal` relative to interruption in both service paths.

**Worker prerequisite.** The [worker shutdown manager](../packages/plugin-workers-core/src/shutdown/shutdown-manager.ts)
currently calls `stop(reason)` and can finish waiting on timeout. Add a participant with the
same owner-controlled budget signals and report delivery as the service participant. Preserve
the report even if the manager times out. Until this exists, pilot 2 stays blocked.

The in-process supervisor starts its own host before dispatch. On stop
it stops scheduling, closes host admission and starts the runner's stop in the same turn.
Runner cancellation and the host's interrupt signal reach active attempts. Join both under
the same outer budget. The host tracks outstanding work independently of the runner's abort
grace period. Neither an early return from the runner nor an expired timer proves disposal.

### Cancellation and finalization

After admission create an invocation scope. Combine the caller's signal, any actual owner
deadline and shutdown interruption. Preserve the first cancellation reason, handle already
aborted inputs and remove listeners on every exit. Never abort someone else's controller.
Run the program in its own scope, supervise child fibers and forbid detached work from
retaining privileges. On exit fence further work, interrupt or join children, then await
finalizers once in reverse acquisition order. Release-only capabilities stay available for
cleanup. Use a durable command to outlive a request.

A lifted Promise with cleanup must register its actual completion before dispatch. Signal
abort, then join the underlying operation including its `finally` work before releasing the
lease. Use an interruptible callback with an awaited cancellation finalizer or an explicit
acquire/release pair. A bare `Effect.promise` is sufficient only for work that needs no such
join. A deadline bounds the supervisor's wait. It cannot stop arbitrary JavaScript. Quarantine
resources still in use, prevent reuse, report outstanding work and arrange late disposal
once it settles. Escalate to the owner for process retirement if it never settles. Do not
dispose a dependency underneath non-cooperative work or count an abandoned operation as clean.

### Exit and telemetry contract

Select the caller outcome once at a settlement barrier. A cancellation observed before
settlement wins over a later value. A settled result stays settled. Report any later defect
to supervision without writing another response. Durable reconciliation reads the business
store or outbox independently of the interrupted fiber. A dropped Promise value supplies
no receipt.

For Effect 4 inspect all structured cause reasons, with the following precedence while the
response is open.

1. A defect, unrecognized exit shape or failed finalizer takes the internal failure path.
   Preserve protected diagnostics for supervision. If cancellation already won, only report
   the defect. A business write may have committed before cleanup failed. Safe redelivery
   depends on the operation's durable idempotency record.
2. If external interruption won, preserve its recorded timeout, cancellation or shutdown
   reason. Interruption alone without an external reason is a defect. Return the ordinary
   internal HTTP 500 or a sanitized job failure subject to normal retries. Never synthesize
   an abort reason for self-interruption.
3. Map the first typed failure in the observed reason sequence. Sibling interrupts do not
   obscure it. Retain other failures for protected diagnostics. Parallel ordering can vary.
   Programs needing a specific domain precedence must combine those failures explicitly.
4. A successful, live exit is validated and returned once. An unexplained empty failure cause
   is a defect.

The outer service or job owns its entry span. Implement a fiber-aware tracer over the
[NetScript telemetry ports](../packages/telemetry/README.md). At entry, bridge the active
OpenTelemetry parent into the Effect tracer as an external parent. For every fiber resume
and async lift, activate that fiber's corresponding context through the telemetry context
port, including suppression, then restore the prior context on exit. Effect child spans
must parent ordinary async spans and vice versa. Do not install another global provider or
duplicate transport spans. With telemetry disabled use the no-op path without an SDK.

Start host background fibers in the clean root, never under a request or startup span.
The service core supplies a detached runner using its existing
[clean-root check](../packages/service/src/runtime/async-context-isolation.ts). Worker
composition must provide equivalent isolation without importing service internals. Refuse
a contaminated root. Preserve permitted trace context through the existing message envelope.
Never export raw causes, credentials, claims, tenant IDs, SQL, keys, payloads or connection
strings. Keep correlation IDs out of metric dimensions.

### In-process job contract

Pilot 2 runs [executeWorkerJob](../plugins/workers/worker/job-execution.ts) through
[WorkerPool](../plugins/workers/worker/job-runner-pool.ts) with `poolSize: 1` and
[InProcessJobRunner](../packages/plugin-workers-core/src/runtime/in-process-job-runner.ts).
The plugin wraps execution with the retry policy. The runner owns a dispatch and its progress
lifetime. The enclosing delivery path owns acknowledgment, quarantine and settlement.
Require a static registry entry for the Effect job and refuse isolate configuration.
The existing pool enables dynamic fallback. The pilot must disable it for this handler and
reject a missing entry before import. Preserve ordinary registrations.

Supply a fresh scoped program per attempt with requirements limited to the worker
host's services, trusted attempt services, `JobAttempt` and `Scope.Scope`. Derive the
projection from [JobContext](../packages/plugin-workers-core/src/domain/job-context.ts).
Preserve `id`, validated `payload` and `signal`, plus optional `job`, `deadlineAt`,
`correlationId`, `traceparent` and `tracestate`. If `reportProgress` exists, lift it lazily,
check cancellation and liveness at dispatch and await completion. Do not infer an attempt
number, retry count or idempotency key from fields the handler never receives. Here `id`
identifies the job definition, so it cannot distinguish two deliveries.

Map live success to `{ success: true, data }` and expected failures to a sanitized
`{ success: false, error }`. Surface defects to the owner and propagate a sanitized failure.
Transport real cancellation with the runner's existing abort reason. The
[retry loop](../packages/plugin-workers-core/src/runtime/job-retry.ts) controls retries of
ordinary failures and throws. It offers no per-error terminal flag. Do not synthesize an
abort for a domain failure or add an Effect retry schedule. Choose a pilot whose ordinary
failures are safe under this policy. Different terminal semantics require a separate core
decision.

Use a validated stable operation key in the business payload. The receiving store records
the key and result atomically with the mutation. On retry, verify the same input and return
the stored outcome. Reject a key reused with different input. Exercise a crash between the
mutation and `markApplied`, an unconfirmed marker and a lost delivery acknowledgment.
Reconcile an ambiguous outcome before a further write. The pilot proves one effective
mutation for this store, with no
general exactly-once guarantee for remote effects.

### Pilot gates

These are implementation acceptance tests. Acceptance of the design alone cannot satisfy
them. A skipped negative control keeps its pilot open.

| Pilot | Evidence required |
| --- | --- |
| 0. Packaging | Install packed default and opted-in consumers in clean directories. Inspect production installs, manifests, locks, runtime, browser and declaration graphs. Exercise Deno and the [RFC 0018](0018-multi-runtime-architecture.md) distribution paths as supported, including Node 24 and Bun. Require zero Effect packages in default consumers. Reject duplicate identities, incompatible versions and missing witnesses before acquisition. |
| 0. Types | Compile an ordinary handler and opted-in consumer. Prove scoped acquire/release compiles. Reject missing services, invalid inputs and outputs, undeclared codes, wrong error data and mappers that leave a variant unhandled. A deliberate catch-all is total. Require isolated declarations, public docs and publication dry runs without slow-type exemptions. |
| 1. Service | Compare authorized, denied, missing and successful outcomes, policy counts and error payloads across HTTP, fetch-link and router client. Test forged or copied context, public Context shadowing, expiry, deferred work, cross-service calls and trusted factory denial. Reject streaming routes before execution and verify input binding after validation. Require zero crossed identities or surviving capabilities. |
| 1. Lifetime | Exercise both entry points, manual stop and signals. Force startup, listener, caller and shutdown races. Compare a pre-admitted request entering during drain in both styles. Hang the listener and an async finalizer separately. Check reverse disposal, fencing, late cleanup and timeout reports. Test failure plus interrupt, two failures, failure plus defect and interruption plus finalizer defect. A lone self-interrupt returns 500. |
| 1. Telemetry | Interleave 32 callers and forked work mixing Effect and async spans. Check parent IDs, sampling, suppression, clean roots and redaction sentinels with native tracing, SDK-backed tracing and tracing off. Require zero cross-parent or duplicate entry spans. |
| 2. Worker | Reject isolates and missing static handlers without dynamic import. With two retries, verify three attempts for ordinary failure and for self-interruption. Check that the host report reaches the owner on manager timeout. Cancel during progress and backoff. Lose acknowledgments and restart around the durable write. Count attempts, mutations and settlements. Require one effective mutation, no late success, no duplicate settlement and bounded drain. |

Supply test Layers for the clock, repositories, random source and recorder. Drive the Effect
scheduler and owner deadlines from a controlled timeline. Use barriers for races. Check
listeners, leases and scope counts on every path. Pair deterministic checks with real
consumer and runtime evidence. Require scoped tests, typing, lint, format, architecture,
package quality and the full CLI runtime gate before implementation merge. Verify a working
migration and reversal. Stop expansion if a contract requires unsafe casts, a default
consumer acquires Effect or a policy or lifetime guarantee changes.

## Drawbacks

The optional package adds a compatibility matrix, a scheduler, context propagation and another
lifetime to debug. The service requires a core extension even if few teams opt in. A typed
program may still depend on an uncooperative Promise. Teams must budget CPU, startup, memory,
sockets and cleanup time. Tests must catch privacy and ownership regressions that an output
comparison would miss.

## Rationale and alternatives

| Alternative | Benefit | Cost |
| --- | --- | --- |
| Application-owned glue | No framework change | Every app has to prove isolation, error handling and cleanup. |
| Subpaths in existing core packages | Short imports | A combined package manifest can install Effect for every consumer. |
| Accept Effect and Promise values in every handler | Fewer explicit adapters | Adds runtime detection and hides dependency ownership in default paths. |
| Make Effect the core runtime | One internal execution model | Forces an ecosystem and migration cost on all users. |
| Replace the platform layer with Effect | Potential sharing of application services | Leaves the platform requirements of ordinary applications unsolved. |

A separate adapter concentrates the compatibility cost in consumers who opt in. Keeping the
ordinary handler boundary makes comparisons and rollback possible.

## Breaking changes and migration

Existing applications keep their handlers, client types, stored messages and deployment
defaults. The proposed lifecycle and admission hooks must be additive and pass regression
tests with no participant registered.

1. Record the existing contract, authentication, errors, retry and cancellation behavior.
2. Add the optional package on the server and register the host with its owner. Supply the
   existing catalog through Layers. Change one read registration and compare isolated fixtures.
3. For the job, verify the operation key and deduplication window cover redelivery. Test one
   implementation at a time. Never run a second production mutation as a comparison.
4. To roll back, close admission, drain and reconcile outstanding outcomes. Restore the
   ordinary handler and runner registration. Remove unused Layers and dependencies. Verify
   the default install again and confirm pending work remains readable.

## Prior art

- [RFC 0011](0011-in-process-service-link.md) and
  [RFC 0012](0012-orpc-router-client-pipeline.md) govern direct calls, authorization and isolation.
- [RFC 0018](0018-multi-runtime-architecture.md) owns distribution and platform capabilities.
  [RFC 0019](0019-drizzle-v1-database-architecture.md) owns the optional database integration.
- The [composition doctrine](../docs/architecture/doctrine/07-composition-and-extension.md)
  and [runtime doctrine](../docs/architecture/doctrine/08-runtime-state-failure.md) assign
  resource and failure ownership. The [worker idempotency port](../packages/plugin-workers-core/src/ports/worker-idempotency-port.ts)
  documents the gap between a remote effect and its durable marker.

## Unresolved questions

1. Which supported distribution paths can demonstrate isolated installation and portable
   declarations? Record a result for each resolver before claiming support.
2. What minimal public shape can expose the lifecycle participant and a checked call resolver
   while keeping the underlying authentication records private? Require a concrete consumer
   and a separate core review before stabilizing those contracts.
3. Which Effect upgrades can pass the identity, tracing and cancellation matrix? Keep the
   initial pin until the compatibility suite answers this.
4. For RFC 0019 owners, does the PostgreSQL package's optional subpath add Effect to
   ordinary installations through registry metadata even if the module graph is clean?
   This decision does not amend RFC 0019 or its independent gates.

## Future possibilities

Everything below is exploratory. Each proposal needs an independent decision before a public
adapter or architecture change. A pilot can fail or stop without changing existing milestones.

### PostgreSQL and mixed transactions

Keep [#2789](https://github.com/rickylabs/netscript/issues/2789),
[#2790](https://github.com/rickylabs/netscript/issues/2790) and
[#2793](https://github.com/rickylabs/netscript/issues/2793) independent. Consume accepted
RFC 0019 evidence before testing a database-backed handler. The trusted call factory derives
`DbExecutionContext` once from verified policy. Recheck the private capability on execution.
Budget both physical pools together, check each required pool for readiness and verify disposal.
Test default package metadata separately even for the optional database subpath.

Choose the transaction owner before checkout. Allow a whole native unit lifted with its own
transaction, or a whole Effect unit on one reserved connection. Inside a transaction supply
only owner-bound repositories. Exclude root clients and arbitrary lifts. Require every managed
checkout to check a revocable owner token propagated through both execution contexts. A
conflicting or missing required token rejects with `db.tx.context_mismatch` before any second
checkout. An ambient marker can veto, never authorize. Test both nesting directions, lost
context, escaped builders, forked work, tenant alternation, unknown commits and retirement.
Unsupported captured raw clients cannot be fenced by an adapter. If a composition can bypass
the check, refuse it and keep mixed transactions unsupported.

### KV, cache and durable work

Preserve backend capabilities, versionstamps, expiry, watch cleanup and ambiguous commit
receipts. Only promise cancellation where the provider supports it. Never replay a possibly
applied mutation blindly. Share a cache loader only with an independently authorized,
partition-bound owner. Otherwise skip sharing or refresh. Cancelling one waiter must not
invalidate another caller's authority. Invalidate after confirmed writes.

Worker isolates require explicit per-isolate startup, budgets and shutdown. Do not transfer
a live host through a message. A terminal domain failure flag needs a worker-core decision.
Keep trigger delivery and saga transitions deterministic. Run external actions in existing
dispatched handlers. Persist intents, results and distinct compensation keys. Reconcile an
unknown effect before replay or compensation. A finalizer cannot compensate a business action.

### Streaming

Study oRPC event iterators separately from durable stream producers. Keep reader scope and
authority until EOF, cancellation or disposal. Start with one item per pull and no prefetch.
Test chunks, stalled readers and cancellation mid-pull. Any buffering needs item and byte
limits with a defined size measure. A producer enqueue is distinct from a delivery receipt.
Preserve checkpoints, ambiguous outcomes and ownership of terminal close.

### HTTP cost and runtime portability

After pilots 0–2 and baseline conformance, compare A, the ordinary handler, with B, the
Effect handler on the **same** listener, Hono and oRPC stack. Preserve input, wire codec,
identity, policies, telemetry, engine, driver and resources. Predeclare noise and regression
budgets. Use balanced, repeated, open-loop fixed rates at 1, 2 and 4 vCPUs. Include a small
response, a real protected read, slow dependencies, overload and disconnects. Pair tracing
on and off. Report the highest sustained successful requests per second per core meeting
the predeclared latency and error budgets. Also report p50/p95/p99, errors, startup,
peak resident memory, dependency cost and downstream operations begun after a disconnect. Record inconclusive or
negative results. Compare database drivers separately.

An Effect router or platform server can be studied in a separate diagnostic experiment.
Verify availability and stability on each pinned runtime first. Dropping oRPC, codecs or
middleware changes the workload. Such results cannot isolate router cost or justify a
listener change. Require equivalent behavior and a separate decision before proposing one.

Test a single packed application against Deno, Node 24 with srvx and Bun under
[#2816](https://github.com/rickylabs/netscript/issues/2816),
[#2817](https://github.com/rickylabs/netscript/issues/2817) and
[#2819](https://github.com/rickylabs/netscript/issues/2819). Check capability failures, TLS,
identity, cancellation, drain, streaming and persistence defaults on each supported path.
Measure application code shared through Layers. RFC 0018 retains the platform adapters,
listener and process ownership for all applications. Changing LD-2 or making Effect mandatory
requires another design decision.
