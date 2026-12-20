---
type: concept
title: Jobs, workflows and streams
status: shipped
task: Choose who retries work and what a reconnecting client can replay
when: Work outlives the request that started it
symbols:
  - '@netscript/plugin-workers-core/executor#MultiRuntimeTaskExecutor'
  - '@netscript/plugin-streams-core#createDurableStream'
---

<!-- role: title -->

# Jobs, workflows and streams

<!-- role: lede -->

Workers retry a unit of work. Sagas record progress across steps. Streams let readers replay events
from an offset.

<!-- role: meta -->

[Polyglot task](/explore/?view=system&scenario=polyglot-task&scale=path&path=polyglot-task)

<!-- role: section -->

## Polyglot tasks

<!-- role: body -->

Use `defineTask` in `@netscript/plugin-workers-core` when a
[background job](/guides/jobs/run-a-job/) needs a subprocess. `MultiRuntimeTaskExecutor` selects one
of seven built-in adapters, `deno`, `python`, `dotnet`, `shell`, `powershell`, `cmd` or
`executable`. Use `executable` for a compiled Go, Rust or C++ program. For a custom runtime, import
`TaskRuntimeAdapter` from `@netscript/plugin-workers-core/abstracts` or
`@netscript/plugin-workers-core/executor`.

<!-- role: figure -->
<!-- drawing: polyglot-task -->

Send diagnostics to stderr.

<!-- role: body -->

The runner passes `TRACEPARENT`, `TRACESTATE` and `CORRELATION_ID` when present. The child inherits
the host environment. Only Deno tasks accept permission flags. Omitting permissions defaults to
`--allow-all`. Restrict other runtimes with operating system controls.

<!-- role: section -->

## Durable work

<!-- role: body -->

A worker in `plugins/workers` claims a job under a lease. If the worker stops renewing it, another
worker can repeat the job. Use an idempotency key for external effects and configure persistence for
the queue and run store.

<!-- role: body -->

Use `plugins/sagas` when a failure should resume at a recorded step. A saga persists timers and
compensation steps. The `@netscript/plugin-sagas-core/agent` entry point is reserved for AI agent
sagas. Use `defineAgent` to name and define the saga.

<!-- role: section -->

## Replayable streams

<!-- role: body -->

`plugins/streams` validates writes and serves authorized readers over HTTP and server-sent events
(SSE). Use `@netscript/plugin-streams-core/tcp-sse` for dedicated HTTP/1.1 fanout. A reader can
replay only the events the stream still retains.

<!-- role: body -->

An Expo client can resume at a saved offset with `@netscript/sdk/streams/consumer`. Use
`@netscript/sdk/streams/collections` to update TanStack DB collections and
`@netscript/sdk/streams/react` to render live rows.

<!-- role: section -->

## Triggers and delivery

<!-- role: body -->

Verify inbound webhook signatures with HMAC in `plugins/triggers`. Use `@netscript/cron` for
schedules tied to a time zone and `@netscript/watchers` for file changes.

<!-- role: body -->

For an outbound webhook, commit the delivery request in the
[command outbox](/architecture/services-and-contracts/#transactional-commands). Have the relay
enqueue a worker delivery job.

<!-- role: section -->

## Storage and queues

<!-- role: body -->

`@netscript/database` supports `postgres`, `mssql`, `mysql` and `sqlite`. For PostgreSQL, use
`./pg-fast` for the fast path and `./commands/postgres` for the command store.

<!-- role: body -->

`@netscript/kv` exposes `./kvdex` for collections, `./singleflight` to share a pending lookup,
`./quota` for usage limits and `./redis` for Redis. Choose the queue provider independently.
`@netscript/queue` accepts `deno-kv`, `redis`, `rabbitmq` or `postgres`.

<!-- role: section -->

## Dead letters

<!-- role: body -->

Choose a KV, PostgreSQL or Redis dead letter store. Inspect the last failure and
[check the retry history](/concepts/durability/) before replaying a job with its original key.

<!-- role: next -->

- [AI agents and interfaces](/architecture/ai-agents-and-interfaces/)
