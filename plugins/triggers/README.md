# @netscript/plugin-triggers

[![JSR](https://jsr.io/badges/@netscript/plugin-triggers)](https://jsr.io/@netscript/plugin-triggers)
[![CI](https://github.com/rickylabs/netscript/actions/workflows/ci.yml/badge.svg)](https://github.com/rickylabs/netscript/actions/workflows/ci.yml)
[![Docs](https://img.shields.io/badge/docs-rickylabs.github.io-blue)](https://rickylabs.github.io/netscript/)

**The trigger-processing plugin for NetScript: one install wires webhook ingress, scheduled and
file-watch triggers, durable processing, a Triggers API service, CLI commands, and Aspire
orchestration into your app.**

Webhooks are easy until one arrives twice, one arrives during a deploy, or a slow handler makes the
sender time out and retry. `@netscript/plugin-triggers` ships trigger processing as one declarative
manifest: `netscript plugin install trigger` scaffolds a triggers workspace, registers the Triggers
API service, provisions the event store, and adds the processor runtime to your Aspire AppHost.
Ingress acknowledges and persists first, then processes, so a crash after the `202` is recoverable
and duplicates are absorbed by idempotency.

The manifest is plain data. Hosts read it to generate files and wiring; nothing executes until your
app boots. The handler-first trigger DSL and runtime ports live in
[`@netscript/plugin-triggers-core`](https://jsr.io/@netscript/plugin-triggers-core); this package
binds them to a NetScript host.

## Why teams use it

- **One manifest, whole capability**: `triggersPlugin` declares the Triggers API service, the
  trigger processor, stream topics, database schema, runtime-config topics, contract versions, and
  Aspire resources as typed contribution axes the host turns into running processes.
- **Three trigger kinds, one runtime**: webhook, scheduled, and file-watch triggers drain through
  the same processor with at-least-once delivery, idempotency, and dead-lettering.
- **Ack-then-process ingress**: inbound webhooks are verified and persisted before the `202`
  acknowledgement, so slow handlers never block the sender and crashes replay from the stored event.
- **Concurrent by default**: the processor fans out with a default concurrency of 10
  (`TRIGGER_CONCURRENCY`) for bursty workloads.
- **Triggers API included**: the `triggers-api` service uses an Aspire-allocated endpoint and backs
  trigger and event introspection over a versioned contract.
- **An operations CLI**: `list`, `add-webhook`, `add-scheduled`, `add-file-watch`, `fire`,
  `preview`, `test`, `events`, and `enable`/`disable` cover authoring and operating triggers.

## Installing before the first definition

Install without example definitions, then generate the registry:

```sh
netscript plugin install triggers --no-db --no-samples
netscript generate plugins
netscript plugin doctor
```

An installed plugin with zero definitions gets a typed empty registry. Doctor reports the empty
registry as a warning and exits successfully; a missing or stale registry remains an error. With
its configured dependencies available, the background runner starts idle and reports ready with
zero definitions. Add your first definition and run `netscript generate plugins` again. Removing
the last definition and regenerating keeps a valid empty registry.

## Excluding helpers from generated registries

`netscript generate plugins` selects definition modules from `triggers/*.ts`. Keep a helper or a
dependency-injected factory beside those definitions by putting this exact comment on its first
line:

```ts
// @netscript-registry-ignore
export function scopedId(scope: string, name: string): string {
  return `${scope}.${name}`;
}
```

For example, add it to `triggers/helper.ts`. The directive is shared by all plugin runtime
registries and standalone registry compilers. It excludes the whole module before generating
imports; ordinary imports from your application keep working. Use a separate module for a top-level
trigger definition that should remain registered.

The marker must be the complete first-line comment, before any license header or code. Indentation,
a UTF-8 BOM and CRLF are accepted; a later comment, a string containing the marker, or extra text on
the line does not opt out. Existing manifest suffix and filename exclusions still apply.

Regenerate and inspect the result:

```sh
netscript generate plugins
netscript plugin doctor
```

Doctor names eligible modules carrying the directive as `Explicitly excluded registry modules`, on
both healthy and stale registries. Remove the directive and regenerate to register the module again.
Unmarked modules retain the plugin's existing definition validation. Keep the CLI, shared plugin
package and installed plugins on matching release versions so their selector and inspection protocol
agree.

## Architecture

```mermaid
flowchart LR
    W["Webhook / cron / file event"] --> I["Ingress<br/>verify + persist, then 202"]
    I --> E["Event store"]
    E --> P["Processor<br/>idempotency · retry · DLQ"]
    P --> J["Handler actions<br/>(enqueue jobs, …)"]
    M["triggersPlugin manifest"] --> H["NetScript host"]
    H --> A["triggers-api<br/>Aspire-allocated endpoint"]
```

## Install

From the root of a NetScript project:

```bash
netscript plugin install trigger --name triggers
```

The plugin owns its setup; the CLI ships no embedded templates. The scaffolder wires the Triggers
API service, the processor runtime, stream topics, database schema, and Aspire resources into your
workspace, then pins the matching `@netscript/*` versions. Triggers require Deno KV and optionally
Postgres; the install records both so `netscript db` and Aspire provision them for you.

To consume the plugin programmatically (custom hosts, tests, tooling), add it as a library:

```bash
deno add jsr:@netscript/plugin-triggers@<version>
```

The standalone plugin CLI is also directly runnable:

```bash
deno x -A jsr:@netscript/plugin-triggers@<version>/cli list
```

Pin `<version>` to match your installed CLI; bare `jsr:@netscript/*` specifiers do not resolve on
the pre-release line.

## Quick example

Install the plugin, then list the trigger definitions it manages:

```bash
$ netscript plugin install trigger --name triggers
Installed trigger plugin "triggers" on port <allocated-port>.
Created 5 plugin files.
Regenerated 12 Aspire helper files.

$ deno x -A jsr:@netscript/plugin-triggers@<version>/cli list
Found 0 trigger definitions.
{
  "triggers": []
}
```

As a library, the manifest and identity constants are inspectable data:

```typescript
import {
  TRIGGERS_API_SERVICE_NAME,
  TRIGGERS_PLUGIN_ID,
  triggersPlugin,
} from '@netscript/plugin-triggers';

console.log(TRIGGERS_PLUGIN_ID); // "triggers"
console.log(TRIGGERS_API_SERVICE_NAME); // "triggers-api"
console.log(triggersPlugin.name); // "@netscript/plugin-triggers"
```

## Public surface

| Entry        | What it gives you                                                                                                         |
| ------------ | ------------------------------------------------------------------------------------------------------------------------- |
| `.`          | `triggersPlugin` plus the `TRIGGERS_*` identity and service constants                                                     |
| `./cli`      | The trigger command group (`list`, `add-webhook`, `fire`, `events`, …)                                                    |
| `./runtime`  | The processor runtime (`createRuntimeTriggerProcessor`) with KV-backed event store, idempotency, and dead-letter adapters |
| `./public`   | The typed trigger surface hosts re-export                                                                                 |
| `./service` | Start the API with `startTriggersService` and a host-supplied authentication policy. |
| `./services` | The Triggers API service composition (`triggers-api`, Aspire-allocated port)                                              |
| `./streams`  | Durable-stream factory for trigger entities                                                                               |
| `./aspire`   | The trigger Aspire contribution for the AppHost                                                                           |
| `./scaffold` | The plugin-owned scaffolder `netscript plugin install trigger` executes                                                   |

The always-current symbol list is
[`deno doc jsr:@netscript/plugin-triggers@<version>`](https://jsr.io/@netscript/plugin-triggers/doc)
(pin `<version>` on the pre-release line, as above).

## File-watch availability

The generated background child includes `fileWatches` in its existing `/health` response. Each entry
identifies the trigger and reports `watching` or `unavailable` with an ISO transition time. Missing
roots and failed watches remain visible while other triggers continue processing. The adapter
retries with bounded exponential backoff and reports recovery after reopening the root. It does not
replay files changed during an outage. Shutdown cancels retries and drains handlers.

Custom background glue can use `TriggerHealthMonitor` from the runtime subpath and provide its
snapshot to `runChildHealthProcess`. Aggregate child readiness remains independent of individual
watch availability, including the starter watch before its directory exists.

## Permissions

- **Root `.`, `./plugin`, `./public`, `./aspire`, `./streams`, `./database/*`:**
  plain manifest, schema, and Aspire contribution modules requiring no Deno permissions.
- **`./runtime`, `./service`, `./services`, `./streams/server`:** require `--allow-env`,
  `--allow-net` for HTTP/webhook ingress, API listeners, and database/Redis backends, `--allow-read`
  for generated trigger registries and file-watch triggers, `--allow-write` for staged file-import
  jobs, and `--unstable-kv` when using Deno KV stores.
- **`./cli`, `./adapter-cli`, `./scaffold`:** require `--allow-read`, `--allow-write`,
  `--allow-env`, and `--allow-net`.

## Docs

- **Triggers reference** (commands, service, and contract):
  [rickylabs.github.io/netscript/reference/triggers/](https://rickylabs.github.io/netscript/reference/triggers/)
- **Background Processing** (triggers alongside jobs and sagas):
  [rickylabs.github.io/netscript/background-processing/](https://rickylabs.github.io/netscript/background-processing/)
- **API docs on JSR**:
  [jsr.io/@netscript/plugin-triggers/doc](https://jsr.io/@netscript/plugin-triggers/doc)

## Compatibility

The processor runtime, CLI, and Triggers API service require
[the pinned workspace Deno version](https://github.com/rickylabs/netscript/blob/next/.github/toolchain.env)
(they use `Deno.*` and Deno
KV APIs). The manifest itself is plain data and can be imported anywhere TypeScript runs.

## License

Apache-2.0. See [LICENSE](https://github.com/rickylabs/netscript/blob/main/LICENSE). Published to
JSR with cryptographically verified provenance.

## KV retention

Trigger groups declare `retention.kvDays` (default 7). Runtime startup resolves that policy per
trigger and applies it to terminal event records, their `triggers/by-trigger` indexes, DLQ entries,
and their `triggers/dlq/by-trigger` indexes. Store callers can inject `kvRetentionDays` and a clock
for a custom composition. Each record/index pair receives the same `expireIn` in one atomic write.
Event TTL starts at terminal `updatedAt`; DLQ TTL starts at `failedAt`, so rewriting old failures
does not extend their window. Manual fire now persists its processing outcome before returning.

Pending, in-flight, and deferred events keep their durable state until processing settles. When a
deferred action fires, the original event becomes terminal and its event/index pair receives TTL.
Each replay is persisted separately; a further deferral keeps that replay open until its own action
fires. The service shares its ingress event store with the background replay processor. Active
idempotency claims and completed deduplication markers retain their existing claim/deduplication
TTLs. Deferred replay records are removed on successful replay or explicit cancellation; enabled
state remains configuration. Existing terminal records written without TTL need a migration; this
policy applies when records are written or their status changes. Runtime/backend expiry does not
depend on an API read or a phone/web app being open.
