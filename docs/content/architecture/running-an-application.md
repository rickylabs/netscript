---
type: concept
title: Running an application
status: shipped
task: Trace a request and order the shutdown of its dependencies
when: You are choosing a deployment target or diagnosing a process
symbols:
  - '@netscript/service#createRuntimeHost'
---

<!-- role: title -->

# Running an application

<!-- role: lede -->

The .NET Aspire AppHost starts resources and supplies service addresses. OpenTelemetry connects the
requests that cross those processes.

<!-- role: meta -->

[Request trace](/explore/?scale=network&node=telemetry)

<!-- role: section -->

## AppHost startup

<!-- role: body -->

Use the AppHost with `@netscript/aspire` for local orchestration and service discovery. Pass
`--no-aspire` when scaffolding a project that manages its own processes. For agents and CI, start
the AppHost detached from the Aspire directory.

<!-- role: code -->
<!-- file: Terminal -->

```bash
aspire start --isolated --format Json --non-interactive
```

<!-- role: section -->

## Request timeline

<!-- role: body -->

Open the trace in Aspire and match client and server spans by parent ID. In this local Deno capture,
the dashboard calls orders, which checks inventory. The spans overlap. Adding their durations would
count the same time twice.

<!-- role: figure -->
<!-- drawing: request-trace -->

Local Deno trace `02eb0bad` started at 20:38:30.542 UTC and ran for 64.92 ms.

<!-- role: body -->

Use `@netscript/telemetry` to connect HTTP, oRPC and database spans. Match the trace ID in
`@netscript/logger` output to the request before investigating a slow child span.

<!-- role: section -->

## Runtime settings

<!-- role: body -->

`@netscript/config` loads startup settings. `@netscript/runtime-config` applies versioned overrides
while the process runs. When two instances behave differently, compare the active override versions
before restarting either process.

<!-- role: section -->

## Health and shutdown

<!-- role: body -->

The child-health monitor in `@netscript/plugin/health` records restart history. Check dependency
readiness and recent restarts in DevTools before routing traffic to a child.

<!-- role: body -->

`createRuntimeHost({ drains })` shares one shutdown budget across four phases. The default is 30
seconds in total. The service stops accepting work first so workers can finish before the queue and
database close.

<!-- role: code -->
<!-- file: Shutdown order -->

```text
service  →  workers  →  queue  →  database
```

<!-- role: section -->

## Deployment

<!-- role: body -->

`@netscript/cli` has 12 command groups plus 16 `ui:*` commands for 28 entries. Use
`netscript compile` for a standalone binary. Choose a container for a process with system
dependencies. Use Deno Deploy for a compatible web entry point and run long-lived worker processes
separately.

<!-- role: section -->

## Benchmarks

<!-- role: body -->

Compare throughput and latency from `@netscript/bench` under the same workload, connection count and
CPU allocation.

<!-- role: next -->

- [Benchmarks](/benchmarks/)
