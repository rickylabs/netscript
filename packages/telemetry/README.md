# @netscript/telemetry

[![JSR](https://jsr.io/badges/@netscript/telemetry)](https://jsr.io/@netscript/telemetry)
[![CI](https://github.com/rickylabs/netscript/actions/workflows/ci.yml/badge.svg)](https://github.com/rickylabs/netscript/actions/workflows/ci.yml)
[![Docs](https://img.shields.io/badge/docs-rickylabs.github.io-blue)](https://rickylabs.github.io/netscript/)

**OpenTelemetry tracing for NetScript: connect scheduler, queue, worker, RPC, and SSE spans into one
distributed trace through explicit ports and adapters, with W3C propagation, fan-in span links, and
a telemetry query read model.**

A background job in NetScript may cross a scheduler tick, a queue message, a worker, and a spawned
subprocess before it answers an RPC call, and the trace should survive the whole journey. This
package makes that a first-party concern: domain tracers name spans by subsystem, context
propagation carries the trace across message headers and `Deno.Command` boundaries, fan-in span
links group many producer traces into one consumer span, and first-party oRPC and Hono
instrumentation follows upstream semantic conventions. A query subpath reads the same telemetry back
for diagnostics and agent tooling.

## Why teams use it

- **Domain tracers**: `getJobTracer`, `getQueueTracer`, `getWorkerTracer`, `getSchedulerTracer`,
  `getSagaTracer`, `getSSETracer`, and `getKVTracer` return cached, canonically named tracers so
  spans group by NetScript subsystem.
- **Span helpers, no raw SDK**: `withSpan`, `withSpanSync`, `createSpan`, and `addSpanEvent` wrap
  OpenTelemetry-compatible `Span` and `Context` types so callers never touch the SDK directly.
- **W3C propagation everywhere**: `injectContext` / `extractContext` carry trace context through
  message headers; `createJobTraceEnv` / `extractJobTraceContext` and `initJobTracing` thread it
  across `Deno.Command` job subprocesses.
- **Fan-in span links**: `createFanInLinks` turns upstream `traceparent` / `tracestate` headers
  into span links, so many producer traces link into one consumer span instead of being re-parented.
- **First-party integrations**: `./orpc` ships a `TracingPlugin` backed by the upstream
  `@orpc/opentelemetry` instrumentation. `./hono` records the service name and matched route on HTTP
  spans. `./instrumentation` covers queue, worker, scheduler, and job
  execution plus worker metrics.
- **Query read model**: `./query` publishes the `TelemetryQueryPort` contract, Standard Schema
  query-filter validators, and the Aspire-backed reader (`createAspireTelemetryQuery`), so tools can
  read traces, logs, and metrics back out.
- **Testable by construction**: `./testing` ships `InMemorySpanRecorder`, a `Tracer` that records
  spans in memory for unit assertions.

## oRPC trace propagation

In verbose mode, set `propagation: { extract: false, inject: true }` on `TracingPlugin` or
`withRPC()` to ignore incoming trace context in oRPC and keep outgoing propagation. Both
directions default to enabled. oRPC shares instrumentation across the process. Configure all
services in the same process consistently. The last explicit setting applies to the shared
tracer. Configure Hono and the SDK's own trace headers separately.

Verbose exception events preserve the thrown `ORPCError` and its cause. Compact mode keeps
the HTTP span and procedure span without recording exception details.

## Compact service tracing

Use `traceDetail: 'compact'` with the service builder's `withRPC`. It coordinates
`createHonoTracingMiddleware` with `TracingPlugin`. Compact skips oRPC's global
instrumentation setup and creates a procedure span around validation and execution.
When a verbose service has enabled oRPC instrumentation, the adapter selects a
non-recording tracer for oRPC steps inside compact requests. Each nested service
chooses its own detail. For event iterators the procedure span covers deferred work
until completion, cancellation or error. Consume or cancel the response body to release
the iterator. Use one version of oRPC across the application and register a context
manager before serving. The default remains verbose.

The compact NetScript listener captures the native server span at entry. In-memory
requests get their own Hono server span, including when they share the caller's trace.
Compact Hono spans keep ERROR status without recording exception messages or stacks.
Deno can record URL fields before middleware runs. Redact those at the collector.

If you host the app in a custom `Deno.serve` callback, call `captureDenoServerSpan`
from `@netscript/telemetry/hono` at entry, before starting any local spans. Pass the
same `Request` object to `app.fetch`. NetScript adds service attributes and marks server
failures (5xx) and uncaught exceptions as errors. A normal 4xx response preserves the
server span status. A failed RPC still records the error on its procedure span.

```ts
import { Hono } from 'hono';
import { captureDenoServerSpan, createHonoTracingMiddleware } from '@netscript/telemetry/hono';

const app = new Hono();
app.use('*', createHonoTracingMiddleware({ serviceName: 'orders', traceDetail: 'compact' }));
app.get('/health', (c) => c.text('ok'));

Deno.serve((request) => {
  captureDenoServerSpan(request);
  return app.fetch(request);
});
```

Keep host spans as children of the active server span. Starting a new trace with
`{ root: true }` separates the procedure from the incoming HTTP trace. On a request
without a `traceparent` header, that new trace can lack a server span. Capture tracks
the request by identity. If you must clone it, capture the object you will forward
while the native span is still active. An uncaptured clone can make Hono attach a
second server span directly to the remote parent, bypassing your local span.

Without capture, NetScript recognizes the original Deno 2.9 request and leaves its
attributes and status to Deno. A change to Deno's internal request representation
could cause this fallback to create an extra Hono span.

## Architecture

```mermaid
flowchart LR
    A["NetScript code<br/>(withSpan, domain tracers)"] --> P["Ports<br/>TracerProviderPort · MeterPort<br/>PropagatorPort · SpanLinkPort"]
    P --> D["OtelDenoTracerProvider<br/>(default: OTEL_DENO=true)"]
    P --> S["OtelSdkTracerProvider<br/>(opt-in: OpenTelemetry JS SDK)"]
    D & S --> O["OTLP endpoint<br/>(Aspire dashboard, collector)"]
    O --> Q["TelemetryQueryPort<br/>(./query read model)"]
```

The package separates **ports** (what NetScript code programs against) from **adapters** (what
actually emits telemetry). `createTelemetryProvider` selects a provider adapter: Deno's built-in
OTLP exporter by default, so tracing works with zero SDK dependencies, or an SDK-backed binding that
also unlocks attribute-preserving span links. Application code only ever sees the port types.

## Install

```bash
deno add jsr:@netscript/telemetry@<version>
```

Pin `<version>` to match your installed CLI; bare `jsr:@netscript/*` specifiers do not resolve on
the pre-release line.

## Quick example

```typescript
import { withSpan } from '@netscript/telemetry/tracer';
import { createInMemorySpanRecorder } from '@netscript/telemetry/testing';

// Any Tracer works here — a domain tracer like getJobTracer() in an app;
// the in-memory recorder makes the span observable without an OTLP endpoint.
const tracer = createInMemorySpanRecorder();

const total = await withSpan(tracer, 'job.import', async (span) => {
  span.setAttribute('netscript.job.source', 'erp-sync');
  return 42;
});

const [snapshot] = tracer.snapshots();
console.log(total, snapshot?.name, snapshot?.attributes['netscript.job.source']);
// 42 "job.import" "erp-sync"
```

Incoming queue messages and trigger deliveries follow their own `traceparent` and `tracestate`.
Without a valid carrier, each delivery starts a fresh trace instead of inheriting the shared worker's
active span. `extractContext` and `resolveParentContextFromHeaders` apply this rule; nested local
operations use the active context so their spans stay beneath the current job.

To continue a job execution's trace inside a spawned job subprocess, extract the propagated context at
the start of the job script:

```typescript
import { initJobTracing } from '@netscript/telemetry';
import { getJobTracer, withSpan } from '@netscript/telemetry/tracer';

const parentContext = initJobTracing();

await withSpan(
  getJobTracer(),
  'job.main',
  (span) => {
    span.setAttribute('netscript.job.step', 'processing');
    // ... job logic
  },
  { parentContext: parentContext ?? undefined },
);
```

## Attribute convention

The NetScript telemetry convention splits attribute ownership in two:

- **Upstream semconv keys** are used wherever OpenTelemetry defines them: `rpc.*` for RPC spans,
  `gen_ai.*` for AI/agent spans, `server.*` / `messaging.*` for HTTP and messaging.
- **NetScript-owned attributes** live under the single proprietary root `netscript.*`: queue-only
  concepts such as delivery count, priority, delay, and DLQ live under `netscript.messaging.*`, and
  correlated spans share `netscript.correlation.id`.

Attribute builders under `./attributes` (`createJobAttributes`, `createMessagingAttributes`,
`createSagaAttributes`, `createGenAiAttributes`, …) apply the split, and `SpanNames` fixes the
canonical span-name vocabulary. The full convention (span naming, SpanKind, status, propagation,
and the required `OTEL_SEMCONV_STABILITY_OPT_IN` value) is on the
[convention page](https://rickylabs.github.io/netscript/reference/telemetry/convention/).

### Cache topology contract

`createCacheAttributes` builds the published `netscript.cache.*` contract used by SDK cache spans
and their ordered tier events. A logical operation is `cache.read`, `cache.write`, or
`cache.invalidate`; tiers are the bounded values `l1`, `l2`, and `durable`; outcomes are `hit`,
`miss`, `stale`, and `error`.

`netscript.cache.namespace` is a normalized operation or contract identity such as `orders.list`. It
is never a raw cache key. Cache keys, serialized inputs, values, URLs, and user data must not be
passed to this builder or copied into other telemetry attributes. Provider systems use stable
identifiers (`deno-kv`, `redis`, `memory`, or an extension's documented lowercase identifier).
`netscript.cache.backend_executed` means the backing loader was actually entered; a miss or elapsed
duration is never a proxy for that fact.

One logical operation uses one INTERNAL span. `cache.lookup`, `cache.write`, `cache.promote`, and
`cache.invalidate` are ordered or bounded per-tier events beneath that span, not per-tier spans.
`netscript.cache.lookup_index` orders lookups; `entry_age_ms` and `ttl_ms` describe freshness;
`write_through` distinguishes propagation/promotion; `inflight_joined` identifies a trace that
awaited work owned elsewhere; and `topology_complete=false` makes missing provider evidence visible.
For an unowned provider, a successful operation has `topology_complete=false` with no `outcome`;
`outcome=error` appears only when the operation throws.
Stale background completion may use one captured-context `cache.write` follow-up span.

## Public surface

| Entry               | What it gives you                                       |
| ------------------- | ------------------------------------------------------- |
| `.`                 | Primary tracing surface, registry, `inspectTelemetry`   |
| `./tracer`          | Domain tracers, span helpers, fan-in span links         |
| `./config`          | Env-driven configuration + Standard Schema validation   |
| `./context`         | W3C context propagation                                 |
| `./attributes`      | `netscript.*` / semconv attribute builders, `SpanNames` |
| `./instrumentation` | Queue/worker/scheduler/job instrumentation + metrics    |
| `./registry`        | Instrumentation registry facade                         |
| `./orpc`            | oRPC tracing/error plugins (`@orpc/opentelemetry`-backed)        |
| `./hono`            | HTTP tracing for Hono services                          |
| `./ai`              | OpenTelemetry adapter for the `@netscript/ai` runtime   |
| `./otel`            | Provider ports + OpenTelemetry adapters                 |
| `./query`           | Read-model contracts + Aspire telemetry reader          |
| `./testing`         | In-memory span recorder for tests                       |

The `./ai` subpath injects GenAI telemetry into the AI runtime without adding an OTel dependency to
`@netscript/ai`: `createAiRuntime({ telemetry: createOtelAiTelemetryPort() })` turns agent-loop chat
operations into `gen_ai.chat` spans with provider-reported token usage.

The always-current symbol list is
[`deno doc jsr:@netscript/telemetry@<version>`](https://jsr.io/@netscript/telemetry/doc) (pin
`<version>` on the pre-release line, as above).

## Permissions

- **`./config`, `./otel`, and `./orpc`:** require `--allow-env` (module initialization and `OTEL_*`
  configuration), plus `--allow-net` for OTLP export when using the SDK exporter.
- **`./query`:** requires `--allow-net` to query the Aspire dashboard telemetry read API.
- **Root `.`, `./tracer`, `./context`, `./attributes`, `./instrumentation`, `./registry`, `./hono`, `./ai`, `./commands`, `./mcp`, and `./testing`:**
  run in memory and require no Deno permissions beyond the active exporter.

## Docs

- **Reference** (tracers, propagation, instrumentation, and query):
  [rickylabs.github.io/netscript/reference/telemetry/](https://rickylabs.github.io/netscript/reference/telemetry/)
- **Telemetry convention** (attribute ownership and span naming rules):
  [rickylabs.github.io/netscript/reference/telemetry/convention/](https://rickylabs.github.io/netscript/reference/telemetry/convention/)
- **Observability** (how traces surface in the Aspire dashboard):
  [rickylabs.github.io/netscript/observability/](https://rickylabs.github.io/netscript/observability/)
- **API docs on JSR**: [jsr.io/@netscript/telemetry/doc](https://jsr.io/@netscript/telemetry/doc)

## Compatibility

Requires Deno 2+. The default provider binds to Deno's built-in OTLP exporter. Set `OTEL_DENO=true`
and point `OTEL_EXPORTER_OTLP_ENDPOINT` at a collector (the NetScript scaffold wires the Aspire
dashboard for you); no OpenTelemetry SDK dependency is needed. Apps that bring the OpenTelemetry JS
SDK 3.x (`@opentelemetry/sdk-trace`, `@opentelemetry/sdk-metrics`, `@opentelemetry/resources`,
`@opentelemetry/core`, `@opentelemetry/context-async-hooks`, and
`@opentelemetry/exporter-*-otlp-http`) can opt into `OtelSdkTracerProvider` for
attribute-preserving span links. Node consumers running the OpenTelemetry JS SDK 3.x and
`@opentelemetry/instrumentation` line require Node 22.15 or newer. Reading environment-driven
configuration needs `--allow-env`.

## License

Apache-2.0. See [LICENSE](https://github.com/rickylabs/netscript/blob/main/LICENSE). Published to
JSR with cryptographically verified provenance.

### Privacy-first command tracing

Import `createOtelCommandTelemetryPort` from `@netscript/telemetry/commands` and pass the
result as the executor's `telemetry` option. Supply the static command definitions at construction:

```ts
import { createOtelCommandTelemetryPort } from '@netscript/telemetry/commands';
const telemetry = createOtelCommandTelemetryPort({
  definitions: [{ name: 'values.update', definitionVersion: 1 }],
});
```

The adapter copies 1–1024 unique name/version pairs. Names follow command definition syntax and
are at most 120 characters; versions are positive safe integers. `CommandSpanNames`,
`CommandAttributes`, `commandStartAttributes`, and `commandResultAttributes` are exported by
`@netscript/telemetry/attributes`. Closed provider/isolation/outcome/idempotency/failure vocabularies
are validated at runtime. Audit/outbox counts range from zero to 64 and appear only for applied or
replayed completions. Malformed observations and throwing telemetry observers preserve operation
result/error identity and never retry an operation.

`command.execute` is INTERNAL beneath the active request. `traceRelay` records the fixed INTERNAL
`command.outbox.relay` lifecycle; `tracePublish` records PRODUCER `command.outbox.publish` and makes
that span active for the existing W3C propagation helpers. The consumer owns its normal consumer
span or a deferred/batch root span linked to the publication. These wrappers perform no relay or
queue work.

Command spans expose only the eight command attributes plus optional stable `error.type`.
There are no exception events, error messages/stacks, metric instruments, or arbitrary attribute
spreads. Raw actors, scope, keys/digests, hashes, row identities, payloads/responses, version tokens,
correlation IDs, and topic/destination strings are excluded. Configured static definition versions
are distinct from private optimistic version tokens.

This policy is stricter than the neighboring messaging and saga conventions. Existing `netscript.correlation.id` and `netscript.idempotency.key` remain owned by
those domains. Their presence does not authorize command emission; command traces join through
span context. Command policy also overrides the general correlation-floor and exception-recording
checklist for this domain. No additional permissions are needed by the adapter; the selected
exporter retains its own documented requirements.

## SDK signal ownership

The opt-in `OtelSdkTracerProvider` observes SIGTERM to start bounded SDK shutdown and removes its
signal listeners before awaiting exporters. It does not terminate the process or select an exit
code. NetScript service and child runtimes own termination after their work and resource drains.
Standalone SDK embedders must compose a runtime or install their own signal/exit policy; explicit
`await provider.shutdown()` remains the reliable awaited shutdown path.
