---
layout: layouts/base.vto
title: Tune a service for production
description: Share a Linux listener, budget database connections, compile a container binary and measure the cost of caching and tracing.
templateEngine: [vento, md]
order: 108
---

# Tune a service for production

Start with one process. Record successful requests per second, CPU time per correct response,
p99 latency and peak memory under a fixed request mix. Include a cold start and the time it takes
background work to finish. Repeat at the same offered load after each change. A faster response
can hide a growing relay backlog.

## Share the listener and divide the pool

On Linux, a supervisor can launch several copies of the same service on one port. Give each copy
the same worker count greater than one and start Deno with `--unstable-net`. For two supervised processes,
each entrypoint can use this pattern.

```ts
import { createService, type ServiceRouter } from '@netscript/service';

export function startReplica(router: ServiceRouter) {
  return createService(router, { name: 'catalog' }).withRPC().serve({
    hostname: '0.0.0.0',
    port: 8000,
    cluster: { workers: 2 },
  });
}
```

Without a `workerUrl`, this enables `reusePort` and the supervisor starts both processes.
With `workerUrl`, the first listener starts one fewer Web Worker than the configured total.
Supply a worker module that handles `netscript:cluster:listen`, binds the supplied address with
port sharing, drains on `netscript:cluster:shutdown` and replies with
`netscript:cluster:shutdown-complete`. For raw `deno compile`, include the worker with
`--include`. Both NetScript compilers discover literal local `workerUrl` references. Choose
one launch strategy. Windows does not support this multi-listener mode.

For supervised Web Workers, append `#netscript-cluster-v1` to the module URL. Each sibling
must check the shared admission flag before every request, report readiness after binding,
and answer heartbeat probes. Follow the protocol in the
[service package](https://jsr.io/@netscript/service). Test a silent sibling exit and verify
that the primary stops admitting requests before it drains the group. Existing worker modules
without this opt-in only receive listen and shutdown messages.

Send requests over multiple fresh connections and check per-process counts. A persistent
connection can stay on one listener. Stop one replica and verify drain and recovery. Increase
the count only while throughput improves without exhausting memory or the database.

Count every pool that can be live together, including replacement processes. With 32 connections
available, two reserved for a relay pool and two for other clients, four web pools can each use
seven. A fifth overlapping web process would exceed the limit. Drain an old process first or
budget for five. Set each PostgreSQL driver's maximum explicitly, keep any minimum within that
maximum, and budget Redis connections separately. Check peak sessions in `pg_stat_activity`
during load and restart. Confirm that the relay can still write while HTTP is saturated.

Use `allocateConnections` from `@netscript/database/adapters/postgres` to split this budget.
For example, with `{ total: 32, web: 4, relays: 1, relayTotal: 2, reserve: 2 }`, each web
process gets seven slots. Give each process a unique zero-based index and pass
`limits.limitFor('web', index)` as its pool size. Count a dedicated LISTEN connection in
the reserve.

## Compile one service

Run the compiler from the project root after generating any Prisma client. Commit the lockfile
and declare the permissions the service needs. For a service that listens on a port from
`PORT` and uses native tracing, run the following command.

```sh
netscript compile src/main.ts --out dist/app --target x86_64-unknown-linux-gnu --otel --allow-net --allow-env --allow-read=/proc/self/limits
```

`@netscript/service` reads all environment variable names at startup, so `--allow-env` takes no
list here. The Linux read grant supports descriptor-based load shedding. For clustered listeners add
`--unstable-net`. Keep worker entrypoints in local project files and declare every dynamic
target with `--worker src/worker.ts`. The standalone compiler skips worker discovery inside
remote dependencies. Use `--include` for individual assets. The build fails if the bundler
cannot complete. Try the binary without its source directory and check the reported permissions
and tracing settings before deploying.

## Build the workspace for the container

The current `netscript deploy build` command reads its binary target from
`deploy.targets.windows.compileTarget` in `netscript.config.ts`, even for a Linux container.
The default is `x86_64-pc-windows-msvc`. Selecting the Linux V8 profile alone can still produce
a Windows `.exe`. For an x86-64 Linux container with glibc, merge this setting into your
existing deploy configuration. Restore the Windows target before using it for Windows builds.

```ts
import type { DeployConfig } from '@netscript/config';

export const deploy = {
  targets: {
    windows: { compileTarget: 'x86_64-unknown-linux-gnu' },
  },
} satisfies DeployConfig;
```

For compiled listeners sharing a port, add `"net"` to the root `deno.json` file's `unstable`
array before building. Preserve existing entries. If the array is absent, adding it replaces
the compiler defaults. Keep `kv`, `temporal`, `tsgo`, `worker-options` and `raw-imports` to retain
them alongside `net`. Grant network access to the listener. Deno 2.9.8 exits with code 70
if it tries to enable `reusePort` without unstable net.

Use the Linux V8 profile and supply the container memory ceiling in MiB.

```sh
netscript deploy build --profile linux-container --container-memory-mb 1024 --no-cli --output-dir ./dist
```

Inspect the executable with `file` and confirm it is an x86-64 ELF. Start two listeners in
the target image and verify that both receive traffic over fresh connections.
Check the build log for bundle failures and compare the resulting binary size and startup time
with the previous build. The profile sizes V8 old space at compile time. Allow headroom for
native memory, buffers and other isolates. A lower heap limit can increase garbage collection
and tail latency. Measure resident memory and GC pauses under load before lowering it.

## Cache authentication only within the revocation window

Wrap an authenticator only if successful credentials may be reused across requests. Choose a
short lifetime, bound the number of entries and propagate revocations to every process.

```ts
import { type AuthenticatorPort, createCachedAuthenticator } from '@netscript/service/auth';

export function cachedAuth(upstream: AuthenticatorPort) {
  return createCachedAuthenticator(upstream, { ttlMs: 5_000, maxEntries: 2_048 });
}
```

Pass the wrapper to your authentication middleware. Check upstream lookup counts, revoke a
test token and verify the next request is refused on every replica. Call `close()` at shutdown.
Skip caching when authorization depends on request-specific inputs outside the cache key or
when immediate revocation cannot be enforced.

## Coalesce concurrent misses

Keep one singleflight group per isolate. Use a key that includes every visibility boundary.
This example assumes every authorized reader in a tenant sees the same item.

```ts
import { createSingleflight } from '@netscript/kv/singleflight';

const misses = createSingleflight();
export function loadItem<T>(tenant: string, id: string, read: () => Promise<T>) {
  return misses.do(JSON.stringify(['item', tenant, id]), read);
}
```

Call it on a cache miss. Count database reads during a burst on one cold key, then repeat from
a different tenant. Without a soft TTL the group shares an in-flight load only. It does not
coordinate processes or invalidate values after writes.

For ordinary Redis cache writes, `new RedisKvAdapter({ namespace: 'feed-cache', watch: false })`
skips publication. Give that cache its own namespace across every process. Keep publication on
when any client watches those keys. For reads that must survive a concurrent mutation, use
`createReadCache` with fenced fills and evict affected keys after a confirmed commit or replay.

## Disable redundant RPC plugins

If an upstream gateway enforces CORS and your contracts handle path and query parsing, skip
the oRPC CORS and smart coercion plugins. Keep the defaults when browser access or conversion
of URL strings still depends on them.

```ts
import { createService, type ServiceRouter } from '@netscript/service';

export function strictService(router: ServiceRouter) {
  return createService(router, { name: 'catalog' })
    .withRPC({ cors: false, smartCoercion: false });
}
```

Exercise preflights from allowed and disallowed origins. Test numeric path and query parameters
and malformed JSON bodies against the same contract before deploying.

## Verify tracing in the final binary

For native Deno tracing, set `OTEL_DENO=true` when compiling a traced binary. Verify the result
with the intended collector. Changing a runtime environment variable alone cannot add missing
compiled instrumentation. Compare a traced and an untraced build with the same workload.
Inspect one successful request, one failing request and the background delivery. Count exported
spans per sampled request and during idle polling. Check that SQL belongs to the right request
under concurrency before relying on those traces.

Verbose tracing is the default. To reduce span volume, set `traceDetail: 'compact'` on
`withRPC` and `enablePrismaTracing`. Attach each Prisma client with `attachPrismaTracing`
and await disposal after its last query. Verify that successful empty recovery polls emit
no spans while failed queries remain visible. Redact `url.full` and `url.query` at the
collector because native Deno can capture the URL before middleware runs.

Prisma tracing accepts `ignoreSpanTypes` for explicit exclusions. Keep SQL and error evidence,
and check that a filter leaves the expected trace structure. Use full detail when diagnosing a
missing operation. For rollout and shutdown, see [Deploy a workspace](/orchestration-runtime/how-to/deploy/)
and [Services and contracts](/services-sdk/services/).
