# @netscript/plugin-sagas

[![JSR](https://jsr.io/badges/@netscript/plugin-sagas)](https://jsr.io/@netscript/plugin-sagas)
[![CI](https://github.com/rickylabs/netscript/actions/workflows/ci.yml/badge.svg)](https://github.com/rickylabs/netscript/actions/workflows/ci.yml)
[![Docs](https://img.shields.io/badge/docs-rickylabs.github.io-blue)](https://rickylabs.github.io/netscript/)

**The saga-orchestration plugin for NetScript: one install wires durable multi-step workflows with
compensation, a Saga API service, saga CLI commands, and Aspire orchestration into your app.**

Long-running business flows (checkout, onboarding, provisioning) fail in the middle, and the code
that unwinds a half-finished flow is the code nobody gets right ad hoc. `@netscript/plugin-sagas`
ships saga orchestration as one declarative manifest: `netscript plugin install saga` scaffolds a
sagas workspace, registers the Saga API service, provisions durable state storage, and adds the saga
runtime to your Aspire AppHost so in-flight workflows survive restarts and resume deterministically.

The manifest is plain data. Hosts read it to generate files and wiring; nothing executes until your
app boots. The saga DSL, engine, and runtime ports live in
[`@netscript/plugin-sagas-core`](https://jsr.io/@netscript/plugin-sagas-core); this package binds
them to a NetScript host.

## Why teams use it

- **One manifest, whole capability**: `sagasPlugin` declares the Saga API service, the saga
  runtime, stream topics, database schema, runtime-config topics, contract versions, and Aspire
  resources as typed contribution axes the host turns into running processes.
- **Compensation built in**: workflows declare forward steps and compensations; saga state is
  persisted so a crash mid-flow resumes instead of stranding half-applied effects.
- **Saga API included**: the Aspire-discovered `sagas-api` service backs saga and instance
  introspection over a versioned contract. Publish durably enqueues for the background runner and
  returns a non-2xx response on enqueue failure or deadline expiry.
- **An operations CLI**: `list`, `inspect`, `add-saga`, `update-saga`, `remove-saga`,
  `generate-registry`, and `publish` cover authoring and inspection; `inspect` degrades gracefully
  to a local source scan when the Saga API is not running.
- **Stable identity constants**: `SAGAS_PLUGIN_ID` and `SAGAS_API_SERVICE_NAME` identify the
  contribution.
- **Durable streams + Aspire**: `./streams` publishes saga entities to durable stream topics;
  `./aspire` contributes the saga resources to the AppHost.

## Installing before the first definition

Install without example definitions, then generate the registry:

```sh
netscript plugin install sagas --no-db --saga-store-backend kv --no-samples
netscript generate plugins
netscript plugin doctor
```

An installed plugin with zero definitions gets a typed empty registry. Doctor reports the empty
registry as a warning and exits successfully; a missing or stale registry remains an error. With
its configured dependencies available, the background runner starts idle and reports ready with
zero definitions. Add your first definition and run `netscript generate plugins` again. Removing
the last definition and regenerating keeps a valid empty registry.

## Declaring a self-composing saga module

Keep the saga definition in your application core:

```ts
// packages/operations-core/src/application/agent-action-saga.ts
import { defineSaga } from '@netscript/plugin-sagas-core';

export function defineAgentActionSaga() {
  return defineSaga('agent-action').durability('t1')
    .state({ operationId: '' }).on('ActionAdmitted', () => []).build();
}
```

A runtime module can default-export that composed definition without repeating the native builder
or using the conventional `-saga.ts` filename:

```ts
// sagas/agent-action.ts
import { defineAgentActionSaga } from '../packages/operations-core/src/application/agent-action-saga.ts';

export default defineAgentActionSaga();
```

Declare its id and runtime entrypoint with the existing config-time builder:

```ts
// sagas/agent-action.config.ts
import { defineSagaConfig } from '@netscript/plugin-sagas-core/config';

export default defineSagaConfig('agent-action', 'sagas/agent-action.ts').build();
```

`defineSagaConfig(id, entrypoint)` is the canonical explicit declaration. Registry generation reads
literal calls in `.config.ts` companions below the manifest's scan roots and in the root
`netscript.config.ts`. Entrypoints are project-relative, even in nested companions; a root-config
entrypoint such as `./plugins/sagas/order-saga.ts` is also supported. Explicit paths can name authored
`.ts` or `.tsx` modules anywhere inside the project, independent of conventional scan roots and
filename suffixes. Config modules themselves are never imported into the runtime registry.

Discovery reads source text; it does not execute configs, import application modules or invoke
factories. Use nonempty quoted string literals (single/double quotes or a template without
interpolation) for both arguments. Named import aliases are supported. Computed arguments and
unsupported string escapes fail with a declaration-file diagnostic; use a direct literal with
forward slashes. Runtime modules must export the composed `SagaDefinition` as `default`, `saga` or
`definition`, including export-list aliases and re-exports. The generated registry validates the
runtime value when imported; static discovery cannot prove a factory's return type or runtime id.

Run `netscript generate plugins`, then `netscript plugin doctor`. Both use the same selected runtime
paths, so doctor reports a stale empty or partial registry that omits a declaration. A missing,
escaping, generated or config-file target, a target without a supported runtime export, conflicting
ids/entrypoints, or an active declaration pointing at a manifest-excluded or registry-ignored module
fails generation with remediation before replacing the registry. Remove the declaration when
intentionally removing its runtime module. An ignored or manifest-excluded config companion is
inactive; zero active declarations and zero conventionally discovered definitions still produce a
valid empty registry.

`update-saga` and `remove-saga` refuse to mutate a saga declared in the shared root
`netscript.config.ts`, even if a companion also declares it. Edit that root declaration manually
first; these commands leave every source file unchanged on refusal. Offline `inspect` and local
source-management commands report invalid active declarations as errors with the same remediation.

Standalone `generate-registry` also reads these declarations. The `generateSagaRegistry` API accepts
`roots`, `fileSuffixes` and `exclude` options; the installed root command supplies the manifest's
policy, while standalone generation uses its selected roots and defaults. First-line ignore
directives apply to both paths.

## Excluding helpers from generated registries

`netscript generate plugins` selects definition modules from `sagas/*-saga.ts`. Keep a helper or a
dependency-injected factory beside those definitions by putting this exact comment on its first
line:

```ts
// @netscript-registry-ignore
export function scopedId(scope: string, name: string): string {
  return `${scope}.${name}`;
}
```

For example, add it to `sagas/factory-saga.ts`. The directive is shared by all plugin runtime
registries and standalone registry compilers. It excludes the whole module before generating
imports; ordinary imports from your application keep working. Use a separate module for a top-level
saga definition that should remain registered.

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
Sagas already skips modules without statically discovered definition calls; the explicit exclusion
report covers otherwise eligible saga definition or factory modules. Unmarked modules retain the
plugin's existing definition validation. Keep the CLI, shared plugin package and installed plugins
on matching release versions so their selector and inspection protocol agree.

## Architecture

```mermaid
flowchart LR
    M["sagasPlugin<br/>(manifest: service, runtime,<br/>schema, Aspire resources)"] --> H["NetScript host<br/>(plugin install + sync)"]
    H --> A["sagas-api<br/>Aspire-allocated endpoint"]
    A --> Q["sagas queue<br/>Redis/Garnet or Deno KV"]
    Q --> R["Saga runner<br/>steps + compensations"]
    R --> P["Durable state<br/>(resume after restart)"]
    R --> S["Durable streams<br/>saga entities"]
```

## Install

From the root of a NetScript project:

```bash
netscript plugin install saga --name sagas
```

The plugin owns its setup; the CLI ships no embedded templates. The scaffolder wires the Saga API
service, the saga runtime, stream topics, the `ns_sagas` Drizzle database space, and Aspire
resources into your workspace, then pins the matching `@netscript/*` versions. Sagas require Deno
KV and optionally a relational database for durable state (`--saga-store-backend kv|database`); the
install records these requirements so `netscript db` and Aspire provision them for you.

To consume the plugin programmatically (custom hosts, tests, tooling), add it as a library:

```bash
deno add jsr:@netscript/plugin-sagas@<version>
```

The standalone plugin CLI is also directly runnable:

```bash
deno x -A jsr:@netscript/plugin-sagas@<version>/cli inspect
```

Pin `<version>` to match your installed CLI; bare `jsr:@netscript/*` specifiers do not resolve on
the pre-release line.

## Quick example

Install the plugin, then inspect the saga surface. With no Saga API running, `inspect` reports the
runtime as unreachable and still scans local saga sources:

```bash
$ netscript plugin install saga --name sagas
Installed saga plugin "sagas" with an Aspire-allocated endpoint.
Created 4 plugin files.
Regenerated 12 Aspire helper files.

$ deno x -A jsr:@netscript/plugin-sagas@<version>/cli inspect
Found 0 saga source files.
{
  "source": "local",
  "runtimeError": "fetch failed",
  "roots": [
    "sagas"
  ],
  "entries": []
}
```

As a library, the manifest and identity constants are inspectable data:

```typescript
import {
  SAGAS_API_SERVICE_NAME,
  SAGAS_PLUGIN_ID,
  sagasPlugin,
} from '@netscript/plugin-sagas';

console.log(SAGAS_PLUGIN_ID); // "sagas"
console.log(SAGAS_API_SERVICE_NAME); // "sagas-api"
console.log(sagasPlugin.name); // "@netscript/plugin-sagas"
```

## Public surface

| Entry         | What it gives you                                                    |
| ------------- | -------------------------------------------------------------------- |
| `.`           | `sagasPlugin` plus the `SAGAS_*` identity and service constants      |
| `./cli`       | The saga command group (`list`, `inspect`, `add-saga`, `publish`, …) |
| `./runtime`   | The saga execution runtime composition                               |
| `./public`    | The typed orchestration surface hosts re-export                      |
| `./service` | Start the API with `startSagasService`, your authentication policy and a `streamAuthorizer` for the live events. |
| `./services`  | The Aspire-discovered Saga API service composition (`sagas-api`)     |
| `./streams`   | Durable-stream factory for saga entities                             |
| `./aspire`    | The saga Aspire contribution for the AppHost                         |
| `./contracts` | The versioned saga API contract generated registries bind against    |
| `./scaffold`  | The plugin-owned scaffolder `netscript plugin install saga` executes |

The always-current symbol list is
[`deno doc jsr:@netscript/plugin-sagas@<version>`](https://jsr.io/@netscript/plugin-sagas/doc) (pin
`<version>` on the pre-release line, as above).

## Permissions

- **Root `.`, `./contracts`, `./plugin`, `./public`, `./aspire`, `./streams`, `./database/*`:**
  plain manifest, contract, schema, and Aspire contribution modules requiring no Deno permissions.
- **`./runtime`, `./service`, `./services`, `./streams/server`:** require `--allow-env` for Aspire
  discovery and saga configuration, `--allow-net` for the Saga API listener, database/Redis
  backends, and streams, `--allow-read` for generated saga registries, and `--unstable-kv` when
  using Deno KV stores.
- **`./cli`, `./adapter-cli`, `./scaffold`, `./doctor`, `./e2e`:** require `--allow-read`,
  `--allow-write`, `--allow-env`, and `--allow-net` for scaffolding, registry generation, probes,
  and API inspection.

## Docs

- **Sagas reference** (commands, service, and contract):
  [rickylabs.github.io/netscript/reference/sagas/](https://rickylabs.github.io/netscript/reference/sagas/)
- **Background Processing** (sagas alongside jobs and triggers):
  [rickylabs.github.io/netscript/background-processing/](https://rickylabs.github.io/netscript/background-processing/)
- **Checkout saga tutorial** (build a multi-step saga end to end):
  [rickylabs.github.io/netscript/tutorials/storefront/04-checkout-saga/](https://rickylabs.github.io/netscript/tutorials/storefront/04-checkout-saga/)
- **API docs on JSR**:
  [jsr.io/@netscript/plugin-sagas/doc](https://jsr.io/@netscript/plugin-sagas/doc)

## Compatibility

The saga runtime, CLI, and Saga API service require
[the pinned workspace Deno version](https://github.com/rickylabs/netscript/blob/next/.github/toolchain.env)
(they use `Deno.*` and Deno KV APIs).
The manifest itself is plain data and can be imported anywhere TypeScript runs.

## License

Apache-2.0. See [LICENSE](https://github.com/rickylabs/netscript/blob/main/LICENSE). Published to
JSR with cryptographically verified provenance.

## SQL command outbox and retention

The sagas plugin contributes the `ns_sagas` Drizzle space (including `netscript_command_outbox` and
`saga_runtime_command_applied_key`) across PostgreSQL, MySQL, SQL Server, SQLite, and Turso. Native
Drizzle CHECK constraints and partial due-work indexes ship inside the space's compiled migrations;
`netscript db migrate` applies them before deployment.

Use `createDrizzlePostgresSagaTransitionStore` (or the dialect-matched factory exported from
`@netscript/plugin-sagas/database/*`) to commit state, transitions, applied replay markers, and
outbox intents atomically in a single database transaction.

On PostgreSQL the migrations also prepare the outbox for the recovery relay of
`@netscript/service/commands/relay`. A relay store reads the table with `recovery: true` and with
`nsSagasSpace.namespace` from `@netscript/plugin-sagas/database/postgres` as its `schema`.
[Send saga commands to the workers service](https://rickylabs.github.io/netscript/services-sdk/command-relay/#send-saga-commands-to-the-workers-service)
has the complete example.

See the
[schema and transition contract](https://rickylabs.github.io/netscript/reference/plugin-sagas-core/).

## Compensation persistence and retry

`SagaEngine.commitCompensation` uses the same `SagaTransitionCommitPort` as an ordinary saga
transition. Its replay identity includes the saga, instance and version being compensated. The
replay digest, next state, correlation ownership and transition history commit together:

| Canonical store                                     | Guarantee                                                                                                                                                |
| --------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `KvSagaStore` on Deno KV                            | One atomic compare-and-swap includes every row and the replay digest. A rejected write leaves the previous `compensating` state and no committed digest. |
| `KvSagaStore` on Redis                              | The same atomic batch commits through the Redis adapter; reopening the store preserves the same state/replay relationship.                               |
| `createDrizzlePostgresSagaTransitionStore` (and sibling dialects) | One Drizzle space transaction commits compensation state, replay digest, transition history, and worker-command outbox intents atomically.               |

Retry the **same compensation outcome**, with its original expected version, after a persistence
failure. If the transaction failed, the retry can commit; if the commit succeeded but its
acknowledgement was lost, the retry returns `committed: false` without appending another transition.
This also applies to outcomes that record a compensation handler error as `failed`.

Custom stores must implement the atomic state/replay capability before registration. Granular stores
without it are rejected before handlers execute. `MemorySagaStore` supplies the same logical
contract for tests, without persistence across process restarts.

These guarantees concern canonical compensation outcomes. Redelivering an already committed inbound
message does not reconstruct its cascades. Automatic recovery of scheduled/cascaded effects after
the inbound commit requires the separate effects dispatcher; retrying an outcome does not provide
that delivery guarantee. Query projections also remain separate from the canonical commit.

## KV retention

Topic groups declare `retention.completedDays` (default 7) and `retention.archiveToDb` (default
false). Open `pending`, `running`, and `compensating` instances retain canonical state,
correlations, transition history, applied replay keys, and the KV query projection until they become
terminal. `activeDays` is a legacy active-window hint; it does not expire live replay data.

Terminal `completed`, `failed`, `cancelled`, and `compensated` instances expire after
`completedDays`, measured from the terminal timestamp. Canonical state, forward and reverse
correlations, new terminal transitions, and `saga_instances` query documents use KV `expireIn`. The
saga service applies the same deadline to earlier transitions and applied keys in atomic pages of at
most 10 entries (12 checks and 11 mutations including state and cursor), conservatively bounded for
Deno KV's mutation byte budget even for full-size values. A persistent `sagas/retention` cursor
resumes that work after restart and is deleted once all history has received its TTL. Low-level
`KvSagaStore` callers must drive `cleanupRetention()`; it returns whether work remains. The shipped
durable runtime drains backlog without a polling delay, backs off from 100 ms to 30 seconds while
idle, and logs/retries transient sweep failures with exponential backoff. Retention failures do not
prevent runtime startup. A backlog can delay migration of historical keys, so backend expiry alone
is guaranteed only after their terminal deadline has been assigned. No API read or owner app session
drives cleanup.

Transport reservations already use their separate deduplication TTL. With a KV query projection,
`archiveToDb: true` explicitly enables the optional Drizzle `ns_sagas` archive for that saga group
and requires a host Drizzle database handle containing `ns_sagas`. The default `archiveToDb: false`
skips it, keeping KV-only installs DB-free. With `Sagas.Projection.Backend: database`, the Drizzle
query model remains required runtime state so `listInstances`, `getInstance`, and stream hydration
stay populated independently of archival.

Migration: `KvSagaAppliedKeyStore.activeTtlMs` is deprecated and no longer expires open replay
markers. Configure `completedRetentionDays` to match the canonical terminal window instead. Markers
survive open instances and receive their deadline only after terminal state.

The default runner cancels pending scheduled cascades after the origin's terminal deadline. It does
not cover unscoped schedules or delayed entries held by a native queue provider. A write of a
terminal state assigns its deadline. For terminal records written before this policy was installed,
follow [Backfill legacy KV runtime retention](https://github.com/rickylabs/netscript/blob/main/docs/operations/kv-runtime-retention-backfill.md).

## Instance API state migration

Both `GET /instances/{sagaName}/{correlationId}` and the instance list return business
state verbatim in `response.state`. Runtime lifecycle status, identifiers, version,
and timestamps are sibling response fields. A saga's own `status`, `metadata`,
`instanceId`, or other field is never replaced by runtime data:

```json
{
  "sagaName": "checkout",
  "correlationId": "order-123",
  "state": { "status": "payment_pending", "metadata": { "customer": "example" } },
  "status": "running",
  "version": 1
}
```

Consumers that previously read runtime status from `response.state.status` must use
`response.status`. Read runtime identifiers, version and dates from their top-level
response fields instead of `response.state` or `response.state.metadata`.
`response.state.status` and `response.state.metadata` now belong exclusively to the
application's business state. The v1 route and the published response schema stay
in place; the payload semantics are corrected.

The KV projection stores this separated response document. The Drizzle SQL projection's
JSON `state` column stores the same document with `projectionVersion: 2`; its nested
`state` property is the business payload. Raw SQL readers should check that
version and read `row.state.state` for business data. The relational `row.status`
column is the canonical runtime lifecycle (`SAGA_INSTANCE_STATUSES`); new projections
write it on both insert and update, alongside the versioned JSON document. Instance
lists filter that column through the `[sagaName, status]` index, including `pending`,
`running`, `completed`, `failed`, `compensating`, `compensated` and `cancelled`.
Single-row reads use the same mapper. The legacy `isCompleted` column remains for
existing cleanup consumers; it does not determine the status of new API responses.
Stream startup reconciliation continues to validate the versioned JSON document;
startup snapshots preserve the same business state as live updates.

Existing KV query documents and flat SQL JSON payloads remain readable in their
legacy shape until a new committed transition writes an updated projection or
retention removes them. The database reader accepts rows without the new scalar
value using the existing versioned/flat status mapping. Values already overwritten in an
old projection cannot be recovered by a read-time migration. Restore them from
canonical state or an application-controlled replay if a refreshed projection is
needed; do not infer missing business values from runtime metadata.

With a KV projection, single-instance GET reads the canonical correlation index and
then loads that instance through the configured store, independently of list size
or projection freshness. KV persistence needs exactly two KV reads for an existing
instance; database persistence with a KV projection uses two keyed runtime queries.
Missing or expired canonical state returns `NOT_FOUND` even if an old projection
remains. With a database projection, GET uses one indexed query on saga name and
correlation ID. With projection `none`, GET still reads the canonical store and
lists remain empty. Direct canonical GET can omit optional `lastMessageType`, which
is only recorded in the projection; it does not read transition history to fill it.

### Instance status CHECK constraint

The `ns_sagas` Drizzle schema declares `status` with a CHECK constraint (`saga_instances_status_check`
on PostgreSQL) enforcing `SAGA_INSTANCE_STATUSES`, alongside an index on `(saga_name, status)`.
When the core lifecycle vocabulary changes, ship a new immutable space migration to update that
constraint; never edit an already-applied migration.

## Replaying API event notifications

`GET /api/v1/sagas/subscribe` delivers API publish notifications from a KV journal. Each active
client has its own cursor and receives matching events in successful publish-commit order. Readers
do not consume or delete each other's history. Data events carry stable `epoch:sequence` ids.
Connections without `Last-Event-ID` start live after readiness, and their first heartbeat carries the
id at which they start. Send the last received id in that header, from an event or a heartbeat, to
replay later retained events and then continue live.

The journal retains the latest 256 events globally, using at most 257 keys (256 event slots and a
head), without a time-based expiry. The existing `sagaName` filter applies after advancing through
that shared history. After every 64 events that the filter or the `streamAuthorizer` withholds, a
heartbeat without data carries the current id. Idle subscriptions watch the fixed head key and do not scan the keyspace.
A reader overtaken by retention receives a native oRPC SSE error frame with `CONFLICT` and
`data.reason: 'history-lost'`, including history bounds when available. Fetch a fresh application
snapshot, clear the saved cursor and reconnect. Malformed/future ids produce `BAD_REQUEST`;
backend or corrupt-history failures produce `SERVICE_UNAVAILABLE`. Streaming headers may already
be HTTP 200, so clients must handle the terminal error frame as well as network failures.

This is an observation feed for API publications, with the existing `saga:message_received` default
writer. It does not add runtime lifecycle publishers. Runtime acceptance and journal append are
separate commits. The API answers with the acceptance even if the append fails, logs the failure and
adds the span event `event.write_failed` to the span of the request. Retry a request that ended
without an answer with the same `idempotencyKey`: the saga runs once, and the retry can append
another notification. Deduplicate replay by event id. History survives API restarts when the
configured KV survives; retention and restart durability follow the KV backend. Cancellation releases
the reader and leaves the host-owned KV open.

The stream sends event metadata. Payloads and headers stay in the service unless the
`streamAuthorizer` of `startSagasService` returns them. It decides about each subscription and each
event with the principal from the start of the connection, within 5 seconds per decision. The stream
ends with 401 at the first event after `principal.claims.exp`. See
[Access to the event stream](https://rickylabs.github.io/netscript/durable-workflows/sagas/#access-to-the-event-stream).

Upgrade by draining old API instances and clearing legacy numeric cursors. The new versioned
journal does not read or extend old random event keys; legacy history is not migrated. Its key bound
excludes legacy keys, which can be removed separately through the host's KV maintenance path.
