# Compact server and procedure spans

RFC 0023 G, #2942. Reviewed main e39d5eb60 and the accepted consumer. The stack starts at
#2958 (172267f3c) to inherit provider detection. Its only missing main commit is the RFC.
The Prisma adapter in #2978 is independent.

## Reproduce the HTTP slice

Use Deno 2.9.8 at the repository root. The probe starts a private OTLP HTTP/JSON collector,
launches the fixture with native tracing, and checks three raw loopback requests. Each
request carries exactly one W3C traceparent. Native fetch would add a client span and
a second traceparent. Both listeners shut down in finally blocks.

```sh
p=.llm/runs/2026-12-16-compact-rpc
mkdir -p .llm/tmp
taskset -c 0 deno bundle --frozen --minify --platform deno --packages external \
  -o .llm/tmp/service-trace.mjs "$p/service.ts"
taskset -c 0 deno run -A --frozen "$p/probe.ts" "$p/service.ts" .llm/tmp/service-trace.mjs
```

## CPU 0 results at 7b85fafd7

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

## Combined diagnostic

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
