# Compact server and procedure spans

RFC 0023 G, #2942. Reviewed main e39d5eb60 and the accepted consumer. The stack starts at
#2958 (172267f3c) to inherit provider detection. Its only missing main commit is the RFC.
The Prisma adapter in #2978 is independent.

## Reproduce the HTTP slice

Use Deno 2.9.8 at the repository root. The probe starts a private OTLP HTTP/JSON collector,
launches the fixture with native tracing, and checks three loopback requests per mode. Each
request carries exactly one W3C traceparent. Native fetch would add a client span and
a second traceparent. Both listeners shut down in finally blocks.

```sh
p=.llm/runs/2026-12-16-compact-rpc
mkdir -p .llm/tmp
taskset -c 0 deno bundle --frozen --minify --platform deno --packages external \
  -o .llm/tmp/service-trace.mjs "$p/service.ts"
taskset -c 0 deno run -A --frozen "$p/probe.ts" "$p/service.ts" .llm/tmp/service-trace.mjs
```

## Boundary regressions on CPU 0

At `06a528686` the product code was still `5f250eec0`. Five new SDK tests failed and
four controls passed. A native nested request exported five spans instead of seven.
The compact caller lost eight verbose spans. The Hono failure included private
exception text. Processor starts exposed both iterator spans. The bypass also
lost the explicit unsampled parent. The additional fixture at `52c3fc034` caught
a custom host's local span being enriched when the host passed the original request.

At `0ba720d27fe40f02c7a27a21e690825feae4ee43` the source and minified native
fixtures agreed on the counts below. Each sampled call includes one command marker.
The nested mode makes two in-memory calls, one without a traceparent and one with the
outer trace ID and a different parent ID. The wrapped mode inserts a local host span.
Managed uses the NetScript listener. Direct uses a custom Deno.serve callback.

| Native fixture | Success | Failure | Unsampled |
| --- | ---: | ---: | ---: |
| Direct verbose | 10 | 10 | 0 |
| Direct compact | 3 | 3 | 0 |
| Nested compact | 7 | 7 | 0 |
| Wrapped compact | 4 | 4 | 0 |
| Managed compact | 3 | 3 | 0 |

The probe checks server, procedure and marker parent IDs, nested parent IDs, ERROR
on both owners, unchanged host attributes and status, and absence of private text.
The listener captures the server at entry. For an uncaptured custom host, Deno
owns the native status and attributes. A Deno 2.9 request implementation detail
distinguishes that transport from synthetic requests. If that changes a custom
host may see an extra Hono span. Use `captureDenoServerSpan` at entry for explicit
ownership and 4xx enrichment.

The eight source files below passed 26/26 tests. Minifying the four tracing files
gave 11/11. The SDK tests include mixed and reverse nesting, concurrent calls and
streams, late provider registration, omitted and verbose detail, explicit parents,
redaction, Hono metrics and responses, event order, errors and cancellation.
The processor counts span starts before export. No export filters were installed.

```bash
d=.llm/tmp/tracing-2980
mkdir -p "$d"
tracing=(
  packages/service/tests/compact-tracing{,-boundaries}_test.ts
  packages/telemetry/tests/{hono/otel_middleware,orpc/compact}_test.ts
)
taskset -c 0 deno run --allow-read --allow-write --allow-run .llm/tools/run-deno-test.ts -- \
  --frozen -A --unstable-kv "${tracing[@]}" \
  packages/service/tests/{wire-rpc-perf-options,procedure-pipeline-stage1b-lifecycle}_test.ts \
  packages/telemetry/tests/{orpc/plugin,adapters/provider-state}_test.ts
for src in "${tracing[@]}"; do
  taskset -c 0 deno bundle --frozen --minify --platform deno --packages external \
    -o "$d/$(basename "$src" .ts).mjs" "$src"
done
taskset -c 0 deno test --no-config --no-lock --no-check --unstable-kv -A "$d/"*_test.mjs
```

Scoped check, lint and fmt passed for all 11 changed package TypeScript files.
The two native probe files passed standalone check, lint and fmt. A separate
`deno doc --lint` on the Hono and oRPC entry points returned 13 private-type
references. Compared the diagnostic names with the same entry points archived
from `5f250eec0` using the workspace catalog and package imports. All 13 matched.
The earlier package-wide numbers below used a different set of entry points.
This pass did not rerun the database diagnostic, quality gate or runtime suite.

## Earlier CPU 0 results at 7b85fafd7

The source and minified fixture produced the same counts, per sampled POST, for both
success and handler failure. The application marker is a child span named command.
There is no command executor, database or worker in this fixture.

| Instrument | Verbose | Compact |
| --- | ---: | ---: |
| deno | 1 | 1 |
| @hono/otel | 1 | 0 |
| @orpc/otel | 7 | 0 |
| @netscript/telemetry | 0 | 1 |
| probe | 1 | 1 |
| Total | 10 | 3 |

Both modes exported zero spans for the unsampled request. Compact checks the remote
parent → server → procedure → command IDs, both ERROR statuses and absence of the
exception text in spans. The SDK test also counts processor starts, exercises concurrent
verbose, omitted and compact handlers, checks validation failures and covers late provider
registration. The full telemetry suite plus the compact service, wire options and stage
1a procedure suites passed 93/93. Scoped check, lint, fmt and quality:gate passed.
The private lock update checked 487 files. Both lock changes only expose the existing
@orpc/shared 1.17.3 resolution as a direct telemetry dependency.

## Earlier combined diagnostic

In temporary scratch, imported the Prisma tracing entrypoint and per-client adapter
from #2978 at 760ce5b83 with workspace npm specifiers qualified. Wrapped a single
generated Prisma 7.10.1 transaction in the command marker against private PostgreSQL
15.20. Used SELECT 1 for success and SELECT 1/0 for failure. Both builds emitted
four spans per sampled request, one each from deno, @netscript/telemetry, probe and
prisma. Verified each parent ID, ERROR on the server, procedure and failing SQL,
no SQL text in the spans, and zero unsampled exports. The client disconnected and
the private cluster stopped.

## Limits

Deno records native URL fields before application middleware executes. Adding a
redacted duplicate does not erase the original value in the OTLP payload. Apply URL
redaction at collection. The compact span policy does not change application logs.
Matched Batteries CPU, idle relay classification, compiled PG18, full sampled create
through worker completion, CLI runtime and independent evaluation remain open.

Package doc lint exited 1. Compared the structured reports with a separate run at
stack base 172267f3c. They matched exactly. Telemetry has six private type references
and one missing JSDoc. Service has one private type reference in contracts.
