---
type: guide
title: Operate, compile and deploy
status: shipped
task: Trace a request and prepare a release for its target runtime
when: You need to run a workspace outside development
touches:
  - { path: netscript.config.ts, ownership: yours }
  - { path: shutdown.ts, ownership: yours }
commands:
  - netscript compile
  - netscript deploy desktop package
  - netscript deploy desktop release prepare
  - netscript deploy desktop release serve
symbols:
  - '@netscript/config#defineConfig'
  - '@netscript/runtime-config#loadRuntimeConfig'
  - '@netscript/runtime-config#watchRuntimeConfig'
  - '@netscript/service#createRuntimeHost'
  - '@netscript/fresh/vite#createNetScriptVitePlugin'
---

<!-- role: title -->

# Operate, compile and deploy

<!-- role: lede -->

Follow a request from a Fresh page to a worker, check the child process and drain its work before
deploying a new build.

<!-- role: meta -->

<!-- system-path: Aspire -->

[Open path in Explorer](/explore/?view=system&scenario=aspire&scale=map&node=aspire)

<!-- role: step -->

## Start the AppHost

<!-- role: body -->

The .NET Aspire AppHost in `aspire/apphost.mts` starts the workspace and supplies connection
details. Run a detached instance from the project root for an isolated test.

<!-- role: code -->

```bash
cd aspire
aspire start --isolated --format Json --non-interactive
```

<!-- role: body -->

Use the resource endpoints in Aspire. For a workspace without an AppHost, run
`netscript init my-app --no-aspire`. Start each process yourself and provide the database, cache,
service addresses and telemetry destination.

<!-- role: step -->

## Follow a request

<!-- role: body -->

Submit a Fresh form that calls a service and queues work. Open the request in Aspire Traces. Follow
the OpenTelemetry trace ID through the SDK call, service operation and worker. If the worker starts
a new trace, check the queued message's `traceparent` and the worker's exporter destination.

On the worker's `/health` response, check HTTP 200, `state: ready`, `registryReady: true` and
`dependencyReady: true`. Inspect restart history and `lastFatalError` from the child-health monitor
in `@netscript/plugin/health`. Read server logs for the underlying error.

<!-- role: step -->

## Change a running setting

<!-- role: body -->

Define project structure and environment inputs in `netscript.config.ts` with `@netscript/config`.
For a rollout, write a versioned features file under `runtime/` and update the `current` pointer
after the file is complete.

Load the snapshot with `loadRuntimeConfig` from `@netscript/runtime-config`. Use
`watchRuntimeConfig` to replace the active snapshot on change. Verify the flag in the running
process. To roll back, point `current` at the previous version and check again.

<!-- role: step -->

## Drain resources in order

<!-- role: body -->

Give `createRuntimeHost({ drains })` the shutdown functions that own each resource. The host stops
service traffic first, then workers, queues and database connections. This example registers them in
reverse order to check the report.

<!-- role: code -->

<!-- file: shutdown.ts -->

```ts
import { createRuntimeHost } from '@netscript/service';

type Stop = () => Promise<void>;

export async function stopApp(db: Stop, queue: Stop, jobs: Stop, api: Stop) {
  const host = createRuntimeHost({
    drains: [
      { id: 'members', phase: 'database', drain: db },
      { id: 'events', phase: 'queue', drain: queue },
      { id: 'shipping', phase: 'workers', drain: jobs },
      { id: 'http', phase: 'service', drain: api },
    ],
  });
  return await host.shutdown('deploy');
}
```

<!-- role: body -->

Inspect `outcomes` before replacing the process. The default budget is 30 seconds shared by all
drains. A timeout can leave later phases marked `skipped`.

<!-- role: step -->

## Compile a service or deploy a web app

<!-- role: body -->

From the service directory, build a standalone executable with telemetry. Limit permissions to what
that service needs at runtime.

<!-- role: code -->

```bash
netscript compile src/main.ts --out dist/app --otel --allow-net --allow-env --allow-read=/proc/self/limits
```

<!-- role: body -->

For containers, package each process with its runtime files and run the executable as the image
command. Supply credentials at startup. Check readiness and send a test request before directing
traffic to the new instance.

For a stateless entrypoint, run `netscript deploy deno-deploy plan --org acme --app members` and
review the platform checks. Use `up` in place of `plan` to deploy a preview to Deno Deploy. Keep
persistent workers and local file watchers on a host that runs them continuously.

<!-- role: step -->

## Prepare web and desktop assets

<!-- role: body -->

Add `createNetScriptVitePlugin()` from `@netscript/fresh/vite` to the Fresh app's Vite plugins so
chart styles load. The 16 server-rendered components in `@netscript/charts` include 12 question
components and four plots. Check the chart and its table view before shipping.

Fresh UI includes built-in style packs such as `style-utility`, `style-cupertino`, `style-tonal`,
`style-fluent`, `style-liquid`, `style-bloom` and `style-brutal`. Start with one of the 24 presets
in the [theme builder](/create/) and save the `ns2_` code to reproduce the theme.

<!-- role: step -->

## Ship a signed desktop update

<!-- role: body -->

Run `netscript deploy desktop package` for a desktop-enabled app. Set the target and release
variables for your build. Increment the sequence and supply each supported previous runtime with
`--from`. Keep the signing key outside the release directory.

<!-- role: code -->

```bash
netscript deploy desktop release prepare \
  --target "$TARGET" --version "$VERSION" --sequence "$SEQUENCE" \
  --current-runtime "$RUNTIME" --from "$PREVIOUS=$OLD_RUNTIME" \
  --private-key-file "$SIGNING_KEY_FILE"
netscript deploy desktop release serve
```

<!-- role: body -->

Point a previous installation at the release server. Verify that the client accepts the signed
manifest with the configured public key and that the updated app opens the same member record.

<!-- role: next -->

- [Change the theme](/guides/ui/change-the-theme/)
- [Run a background job](/guides/jobs/run-a-job/)
