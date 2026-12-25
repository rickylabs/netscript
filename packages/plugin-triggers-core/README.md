# @netscript/plugin-triggers-core

[![JSR](https://jsr.io/badges/@netscript/plugin-triggers-core)](https://jsr.io/@netscript/plugin-triggers-core)
[![CI](https://github.com/rickylabs/netscript/actions/workflows/ci.yml/badge.svg)](https://github.com/rickylabs/netscript/actions/workflows/ci.yml)
[![Docs](https://img.shields.io/badge/docs-rickylabs.github.io-blue)](https://rickylabs.github.io/netscript/)

**The reusable trigger core for NetScript: a handler-first DSL for webhook, scheduled, and
file-watch triggers, with ack-then-process ingress and durable processing.**

The hard part of triggers is not receiving them; it is surviving them: duplicate webhooks, senders
that retry on slow responses, crashes between the acknowledgement and the work. This package encodes
the discipline. `defineWebhook`, `defineScheduledTrigger`, and `defineFileWatch` take the handler
first and a frozen spec second; ingress verifies and persists an event before responding `202`; and
the processor applies idempotency, retry policy, bounded concurrency, dead-lettering, and
circuit-breaking around every dispatch, all through explicit ports you can swap.

This is the core the deployable
[`@netscript/plugin-triggers`](https://jsr.io/@netscript/plugin-triggers) plugin binds to a
NetScript host; use it directly for custom hosts, libraries, and tests.

## Why teams use it

- **Handler-first authoring**: the handler is the first argument and the immutable spec the second;
  definitions are frozen and type-safe, and handlers emit actions such as `enqueueJob` to hand work
  to the worker pool.
- **Ack-then-process ingress**: `createTriggerIngress` verifies the signature and persists the
  event through its `TriggerEventStorePort` before returning `202`, so a slow handler never blocks
  the sender and a crash after the acknowledgement replays from the stored event.
- **A durable processor runtime**: `createTriggerProcessor` applies idempotency, retry, bounded
  concurrency, DLQ, and circuit-breaking around handler dispatch.
- **Cron you can preview**: `computeNextFireTimes` renders upcoming fire times for a scheduled spec
  without a running scheduler.
- **Every boundary is a port**: ingress, processor, scheduler, event store, idempotency, DLQ,
  clock, file-watcher, and webhook-verifier seams (`TriggerIngressPort`, `TriggerProcessorPort`, and
  siblings) are injected, so adapters stay swappable and tests stay deterministic.

## Architecture

```mermaid
flowchart LR
    W["Inbound webhook"] --> I["createTriggerIngress<br/>verify → persist → 202"]
    I --> E["TriggerEventStorePort"]
    E --> P["createTriggerProcessor<br/>idempotency · retry · DLQ<br/>concurrency · circuit-breaker"]
    C["Scheduled spec<br/>(cron + timezone)"] --> P
    F["File-watch spec"] --> P
    P --> A["Actions<br/>enqueueJob → worker pool"]
```

## Install

```bash
deno add jsr:@netscript/plugin-triggers-core@<version>
```

Pin `<version>` to match your installed CLI; bare `jsr:@netscript/*` specifiers do not resolve on
the pre-release line.

## Quick example

Define a webhook whose handler enqueues a job, then wire ingress and processor:

```typescript
import {
  createTriggerIngress,
  createTriggerProcessor,
  defineWebhook,
  enqueueJob,
} from '@netscript/plugin-triggers-core';
import type {
  LoggerPort,
  TriggerDlqPort,
  TriggerEventStorePort,
  TriggerIdempotencyPort,
  TriggerProcessorOptions,
  WebhookVerifierPort,
} from '@netscript/plugin-triggers-core';
import type { JobDefinition } from '@netscript/plugin-workers-core';

// Your app supplies the job definition and the port adapters.
declare const sendReceiptJob: JobDefinition<'send-receipt'>;
declare const idempotency: TriggerIdempotencyPort;
declare const dlq: TriggerDlqPort;
declare const logger: LoggerPort;
declare const dispatchAction: TriggerProcessorOptions['dispatchAction'];
declare const eventStore: TriggerEventStorePort;
declare const verifier: WebhookVerifierPort;

const stripePayments = defineWebhook(
  async (event) => [
    enqueueJob(sendReceiptJob, {
      payload: event.payload.body,
      idempotencyKey: event.idempotencyKey,
    }),
  ],
  {
    id: 'stripe-payments',
    path: '/webhooks/stripe',
    verifier: 'hmac-sha256',
    secretEnv: 'STRIPE_WEBHOOK_SECRET',
  },
);

const processor = createTriggerProcessor({ idempotency, dlq, logger, dispatchAction });
const ingress = createTriggerIngress({
  definitions: [stripePayments],
  eventStore,
  processor,
  verifier,
  logger,
});
```

Scheduled triggers preview their fire times without a running scheduler:

```typescript
import { computeNextFireTimes, defineScheduledTrigger } from '@netscript/plugin-triggers-core';

const nightlyReindex = defineScheduledTrigger(
  // Handlers are async and return trigger actions (e.g. `enqueueJob`).
  async () => [],
  {
    id: 'nightly-reindex',
    cron: '0 2 * * *',
    timezone: 'UTC',
  },
);
console.log(nightlyReindex.id); // "nightly-reindex"

// Preview the next three fire times from a reference instant.
const upcoming = computeNextFireTimes(
  { cron: '0 2 * * *', timezone: 'UTC' },
  3,
  new Date('2026-01-01T00:00:00Z'),
);
console.log(upcoming);
```

## Public surface

| Entry            | What it gives you                                                                                                                     |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| `.`              | `defineWebhook` / `defineScheduledTrigger` / `defineFileWatch`, `enqueueJob`, ingress and processor factories, `computeNextFireTimes` |
| `./builders`     | The definition builders on their own                                                                                                  |
| `./runtime`      | Processor and ingress runtime composition                                                                                             |
| `./ports`        | The full port vocabulary (`TriggerIngressPort`, `TriggerProcessorPort`, `TriggerEventStorePort`, `WebhookVerifierPort`, …)            |
| `./adapters`     | KV-backed and in-process adapters for the ports                                                                                       |
| `./stores`       | Event-store implementations behind a stable subpath                                                                                   |
| `./domain`       | Branded ids, statuses, trigger kinds, and payload types                                                                               |
| `./config`       | Configuration schemas                                                                                                                 |
| `./contracts/v1` | The versioned triggers API contract                                                                                                   |
| `./telemetry`    | Trigger telemetry names and instrumentation seams                                                                                     |
| `./testing`      | Deterministic in-memory fixtures                                                                                                      |

The always-current symbol list is
[`deno doc jsr:@netscript/plugin-triggers-core@<version>`](https://jsr.io/@netscript/plugin-triggers-core/doc)
(pin `<version>` on the pre-release line, as above).

## Permissions

- **Definitions, builders, ports, contracts, in-memory stores, and `./testing`:** run in memory and
  require no Deno permissions.
- **Runtime and KV stores (`./runtime`, `./stores`, `./adapters`, `./discovery`):** require
  `--unstable-kv` for Deno KV event/state stores, `--allow-env` for Aspire discovery and webhook
  delivery configuration, and `--allow-net` when delivering outbound HTTP webhooks or using remote KV.

## Docs

- **Triggers reference** (the triggers family surface):
  [rickylabs.github.io/netscript/reference/triggers/](https://rickylabs.github.io/netscript/reference/triggers/)
- **Durable Workflows** (durability, retries, and DLQ behavior):
  [rickylabs.github.io/netscript/durable-workflows/](https://rickylabs.github.io/netscript/durable-workflows/)
- **API docs on JSR**:
  [jsr.io/@netscript/plugin-triggers-core/doc](https://jsr.io/@netscript/plugin-triggers-core/doc)

## Compatibility

Definitions and ports are plain TypeScript, importable anywhere. The KV-backed adapters (event
store, enabled-state store) target
[the pinned workspace Deno version](https://github.com/rickylabs/netscript/blob/next/.github/toolchain.env)
(Deno KV); the in-memory fixtures run with zero
permissions.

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

## Discovery metadata

`@netscript/plugin-triggers-core/discovery` exports immutable `NETSCRIPT_CONTRIBUTION_BUILDERS`
patterns for the plugin SDK `additionalBuilders` option. `defineWebhook` → `triggers`,
`defineScheduledTrigger` → `triggers`, `defineFileWatch` → `triggers`. The CLI composes first-party
metadata before walking the project, independently of plugin update order.

## Scheduled event identity and deduplication

The cron adapter identifies each callback by its trigger id and UTC minute, for example
`scheduled_nightly-reindex_2026-10-30T02:00:00.000Z`. Both `event.id` and
`event.idempotencyKey` use this identity. Five-field cron has minute precision; sub-minute
execution jitter, attempts, and processor restarts do not change a slot's key. The next
minute has a different key. `payload.scheduledAt` is the canonical minute and
`payload.firedAt` retains the actual firing time. Timezone controls when the cron provider
fires; it does not change UTC minute boundaries. A callback delayed into a later minute
uses that callback minute; recovering its original intended slot requires provider support.

The plugin's `enqueueJob` dispatch inherits the event key unless the action supplies its own
`idempotencyKey`, so a retained workers applied marker cannot skip the next slot after a
restart. Multiple triggers on the same cron remain independent. A repeated `fireNow` for
the same trigger in the same minute, including a manual fire alongside an automatic fire,
is a duplicate of that minute's slot.

A definition's `deduplication.key(event)` takes precedence over the adapter's event key.
Returning `undefined` preserves the event key and its normal fallbacks. The processor passes
the selected key to the idempotency store, handler, and downstream action dispatcher. An
explicit action key still takes precedence when enqueueing its job. Without a definition
or event key, request idempotency headers retain their existing precedence, then the fallback
hashes the tuple `[triggerId, payload]`. Explicit keys may intentionally group events;
automatic payload hashes are scoped to one trigger. Atomic claim/completion and TTL behavior
are unchanged: delivery remains at least once with key-based deduplication.

Custom key callbacks used with `defer` must also distinguish replay events (for example by
including the replay's `event.id`). A callback that always returns the original event's key
will intentionally collide with that event's completed claim and suppress the replay.
