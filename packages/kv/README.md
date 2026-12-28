# @netscript/kv

[![JSR](https://jsr.io/badges/@netscript/kv)](https://jsr.io/@netscript/kv)
[![CI](https://github.com/rickylabs/netscript/actions/workflows/ci.yml/badge.svg)](https://github.com/rickylabs/netscript/actions/workflows/ci.yml)
[![Docs](https://img.shields.io/badge/docs-rickylabs.github.io-blue)](https://rickylabs.github.io/netscript/)

**A reactive key-value primitive for NetScript: one `WatchableKv` contract over Deno KV, Redis, and
in-memory backends, with a shared per-process lifecycle that auto-detects the active provider from
the environment.**

Key-value storage shows up everywhere in a backend (sessions, caches, coordination state, queue
plumbing), and every consumer wants the same three things: typed reads and writes, atomic updates,
and a way to react when a key changes. `@netscript/kv` provides exactly that surface once. `getKv()`
resolves a single shared adapter per process (Redis when the environment advertises one, Deno KV
otherwise), and every backend speaks the same `WatchableKv` contract, so code written against the
in-memory adapter in tests runs unchanged against Redis in production.

The watch capability is the differentiator: `watch` and `watchPrefix` turn the store into an event
source, streaming typed change events as keys are written, which is the primitive NetScript's own
reactive features build on.

## Redis atomic confirmation and recovery

`atomic()` confirms every queued command before returning `ok: true` or publishing watch changes. A
null Redis `EXEC` response is an optimistic conflict and retains bounded conflict retries. A failed
version check returns `ok: false` without executing mutations.

Redis can apply other commands in a transaction even when one command fails. A rejected EXEC,
command error, or malformed receipt throws `KvAtomicCommitUnconfirmedError`, exported from
`@netscript/kv`. Its payload-free `reason` is `command_failed`, `malformed_result`, or
`execution_unconfirmed`, and `possiblyApplied` is true. This is not a rollback or harmless
contention result. Reconcile expected versions and durable identities before retrying, especially
for non-idempotent mutations. Applications that advance source cursors need discoverable recovery
intent before the mutation batch, since an intent written only inside that batch can also fail.

An `ok: true` result confirms data mutation, not receipt of watch notifications. A later watch
publication failure does not undo or automatically replay committed data. Work that requires durable
delivery must use its delivery receipts and reconciliation separately from watch hints.

## Why teams use it

- **One contract, interchangeable backends**: `KvStore` and `WatchableKv` give every adapter the
  same `get` / `set` / `delete` / `list` / `atomic` surface, so swapping providers never touches
  call sites.
- **Shared lifecycle**: `getKv`, `getActiveProvider`, `resetKv`, and `closeKv` resolve one adapter
  per process and let tests reset it deterministically.
- **Reactive reads**: `WatchableKv.watch` and `watchPrefix` stream typed `WatchEvent`s when
  observed keys change, on backends that support it.
- **Opt-in Redis**: `RedisKvAdapter` lives behind `@netscript/kv/redis` and self-registers the
  `'redis'` provider on import; the root entrypoint keeps the Redis driver out of your module graph.
- **kvdex bridge**: `@netscript/kv/kvdex` exposes `createNetscriptDb` to run a typed
  [kvdex](https://jsr.io/@olli/kvdex) document database over whichever provider is active.

## Architecture

```mermaid
flowchart LR
    C["Your code"] --> G["getKv()<br/>shared lifecycle"]
    G -- "env auto-detect" --> P{"provider"}
    P --> D["DenoKvAdapter"]
    P --> R["RedisKvAdapter<br/>(import @netscript/kv/redis)"]
    P --> M["MemoryKvAdapter<br/>(tests)"]
    D & R & M --> W["WatchableKv<br/>get · set · atomic · watch"]
```

Provider detection reads the environment: a discovered Redis/Garnet connection selects Redis (if the
Redis entrypoint has been imported), otherwise Deno KV. Force a choice with
`getKv({ provider: 'deno-kv' })` or the `CACHE_PROVIDER` environment variable. A `'nitro'` provider
id is reserved for a future adapter and is not implemented yet.

## Install

```bash
deno add jsr:@netscript/kv@<version>
```

Pin `<version>` to match your installed CLI; bare `jsr:@netscript/*` specifiers do not resolve on
the pre-release line.

## Quick example

```typescript
import { getKv } from '@netscript/kv';

// Resolve the shared adapter — auto-detects Redis or Deno KV from the
// environment and initializes once for the process.
const kv = await getKv();

await kv.set(['users', 'alice'], { name: 'Alice', role: 'admin' });

const entry = await kv.get<{ name: string; role: string }>(['users', 'alice']);
console.log(entry?.value.name); // "Alice"

// React to changes as they happen.
for await (const events of kv.watch([['users', 'alice']])) {
  for (const event of events) {
    console.log(event.type, event.key, event.value);
  }
}
```

## Ordered listing and cursor pages

`list({ prefix, start, end, limit, reverse })` returns descendants of `prefix` in global key order.
The prefix key itself is excluded. `start` is an exclusive lower bound and `end` an exclusive upper
bound in either direction; `limit` counts entries after filtering. Advance a forward cursor with
`start: lastEntry.key`; advance a reverse cursor with `end: lastEntry.key`. The kvdex bridge
presents native Deno selectors, whose `start` is inclusive. It translates that boundary explicitly
while direct `KvStore.list` calls retain the exclusive contract above.

Redis has no maintained ordering index. Each output window scans the whole Redis database (including
keys outside the selected namespace/prefix) and keeps only the next K distinct matching key names in
a heap, then fetches those values with `MGET`. K is at most `REDIS_MGET_BATCH_SIZE` (default 500),
or the remaining limit if smaller. A page of up to K live entries usually needs one full SCAN cycle,
even with `limit: 1`. Missing/expired or malformed values do not consume the limit; listing advances
past examined keys and refills.

Retained candidate memory is O(K), plus one SCAN reply and one MGET reply. Redis SCAN's COUNT is a
work hint, so it does not strictly bound an individual server reply. For N scanned names, selection
costs O(N log K) per window. Larger or unlimited lists rescan for successive windows, trading O(N ×
ceil(examined candidates / K) × log K) work for memory independent of prefix size. This avoids
adding an index that would need backfill and changes to writes, expiry, and atomic transactions.
Prefix watch discovery uses a private unordered single-pass scan instead, preserving one SCAN cycle
per baseline or poll. Neither listing nor watches promise snapshot isolation across concurrent
writes.

Existing storage-key encoding limitations remain: Redis colon-separated keys coerce all-digit
segments to numbers and do not preserve arbitrary key-part types. Memory compares parts as strings,
while native Deno KV has typed ordering. The shared pagination contract tests use round-trippable,
non-numeric ASCII string parts (for example `k0001`); they do not establish universal typed-key
parity.

## Startup consistency

Use `watch(keys, { initial: true })` when a consumer needs current state followed by changes. The
adapter subscribes before delivering the first snapshot batch. Each watched key appears: existing
keys emit `set` with their value and versionstamp; absent keys emit `delete` with a null value and
versionstamp. Snapshot events carry `initial: true`.

```ts
import { getKv } from '@netscript/kv';

const kv = await getKv();
const controller = new AbortController();
const versions = new Map<string, string | null>();
for await (
  const batch of kv.watch([['config', 'theme']], {
    initial: true,
    signal: controller.signal,
  })
) {
  for (const event of batch) {
    const key = JSON.stringify(event.key);
    if (versions.has(key) && versions.get(key) === event.versionstamp) continue;
    versions.set(key, event.versionstamp);
    console.log(event.initial ? 'snapshot' : 'change', event.type, event.value);
  }
}
```

Writes committed after subscription acknowledgement cannot fall into a startup load/subscribe gap.
Delivery is at least once: a write racing the snapshot read may appear in both the snapshot and a
later change batch. Deduplicate events by equal versionstamp. Redis writers generate their stamps
independently: versionstamps are not ordered across writer processes, so never use them to order
writes from different processes. Deno KV retains its native watch coalescing semantics; this is a
current-state watch, not a durable mutation log. Omitting `initial` preserves the existing backend
behavior. Prefix watches retain their separate `skipInitial` and discovery semantics; `initial`
applies only to fixed-key watches.

The kvdex bridge applies the snapshot directly. For change batches it suppresses equal stamps, then
reads the distinct affected keys once (using the adapter's batch read when available) and applies
their stored values. It emits a frame only when the stored state changes; neither stamp order nor
publication order decides which write wins.

First-party watch handles also expose an optional `ready` promise. Subscriptions start lazily:
request the first batch before awaiting `ready`. It resolves on Redis SUBSCRIBE acknowledgement,
listener registration in memory, or the first native Deno KV frame. Startup failures reject both
readiness and iteration. A watch aborted before readiness rejects `ready` with `AbortError`.
Third-party adapters may return a plain async iterable without this promise.

Prefix watches expose `ready` too. To combine a listing with the changes that follow it, start the
watch with `skipInitial: true` and read the listing after `ready`:

```ts
import { getKv } from '@netscript/kv';

const kv = await getKv();
const watch = kv.watchPrefix<{ status: string }>(['orders'], { skipInitial: true });
const changes = watch[Symbol.asyncIterator]();
const next = changes.next();
await watch.ready;

for await (const order of kv.list<{ status: string }>({ prefix: ['orders'] })) {
  console.log(order.key, order.value.status);
}
console.log(await next);
```

Each write after `ready` arrives as a change. A write that races the listing may appear in both.

When `createLazyKv` wraps an adapter without `ready`, the promise of `watch` resolves on the first
delivered batch, and the promise of `watchPrefix` once its iteration has started. A custom store that
needs time to start can miss a write during its start, so let it provide `ready`. A readiness rejection alone never becomes an iteration error: startup abort completes
cleanly, while an actual adapter failure still rejects iteration.

## Redis watch recovery

Fixed-key Redis watches restore live subscriptions after a lost connection, including when the
driver has exhausted its native reconnect attempts. After Redis acknowledges each restored
subscription, the watch rereads its keys and emits current state. Missing keys appear as `delete`
events with null values. Recovery batches have no `initial` marker and may repeat unchanged values.
Intermediate mutations during an outage can coalesce: this is a current-state watch, not a durable
event log. No idle keyspace scan is added to fixed-key watches.

Recovery has a 30-second total budget from disconnect, including connection attempts, subscription
acknowledgements and state rereads. A watch that cannot recover rejects iteration with
`KvConnectionError`, preserving the cause. Import `KvError`, `KvConnectionError` or `KvClosedError`
from `@netscript/kv` or `@netscript/kv/redis` to catch them. Closing an adapter rejects its active
watches with `KvClosedError`; aborting a watch's own signal completes it normally. Releasing one
watch preserves its siblings, and releasing the last watch cancels its pending recovery. A new watch
can start a fresh recovery after failed watches have ended.

Prefix watches share subscription restoration and typed failure/close handling. Their existing
`pollInterval` still controls discovery of keys changed without a delivered publication.

For a cache or counter that nobody watches, use
`new RedisKvAdapter({ namespace: 'feed-cache', watch: false })`. Reserve the namespace and
its key prefix for cache-only writers across all processes. The adapter rejects empty namespaces,
the default `kv` namespace and prefixes under `kv:`. It cannot detect other clients using a
custom namespace. Never share these keys with watched data.

This skips publication after ordinary writes and atomic commits. A single set or delete sends
one Redis command. Transactions still use Redis `WATCH` for conflict detection. The adapter
reports `supportsWatch === false`, and both watch APIs reject subscriptions with `KvError`.
Omit `watch` to keep the default delivery of committed snapshots.

## Read-through caching with fenced fills

Use a Redis adapter or another `FencedKv` with atomic `openFill`, `fill` and `evict`.
Ordinary KV adapters remain usable without these operations. Redis requires Lua scripting,
`TIME` and absolute millisecond expiry (`SET PXAT`). Cache registers use a binary prefix
(`0xff` followed by `netscript-fill-v1:`) and include the adapter namespace. Ordinary UTF-8
keys cannot alias them, even under the same textual prefix. CRUD, list and watch operate
on ordinary keys. Use one authoritative store and an authoritative origin for misses.

Each Redis adapter opens at most one additional connection on demand for cache commands.
A caller can leave without disconnecting other callers. The driver never queues these commands
offline or replays them after losing a reply. A separate one-second transport deadline retires
a stalled cache socket and fails its outstanding commands. The next acquisition reconnects.
Ordinary KV and subscriber connections retain their own policies. Close the adapter after
closing all caches that use it.

```ts
import { RedisKvAdapter } from '@netscript/kv/redis';
import { createReadCache, evictCacheKeys } from '@netscript/kv/singleflight';

await using kv = new RedisKvAdapter({ url: 'redis://127.0.0.1:6379' });
const notes = createReadCache<{ text: string }>(kv, {
  namespace: 'notes-v1',
  ttlMs: 30_000,
  onEvent: (event) => console.log(event),
});
try {
  // Authorize first. Include every visibility dimension and the normalized ID.
  const key = notes.key('tenant-a', 'editors', String(1));
  const result = await notes.read(key, (_signal) => Promise.resolve({ text: 'example' }));
  console.log(result.value, result.hit);
  // Only after a confirmed commit or replay, before projecting the command result.
  await evictCacheKeys([key]);
} finally {
  await notes.close();
}
```

Use a new namespace when visibility, representation or lifetime changes. Tuple fields must
be nonempty well-formed strings up to 256 UTF-8 bytes, with 1,024 bytes total including framing.
Keys belong to one cache instance. `evictCacheKeys` validates up to 16 keys, deduplicates
per owner and returns the worst outcome (`dropped`, `queued` or `evicted`). An invalid key
refuses the entire batch before any I/O. Keep mapping and
eviction failures separate from the committed business result. Rollbacks never invalidate.

Every admitted read checks the store. Readers in one cache share an active loader only for
the same key and generation. Storage hits and successful joiners report `hit: true`. The
origin caller reports `hit: false`. Nulls, errors and cancelled loads are never filled. An
old loader can return its snapshot to its own readers after eviction but cannot repopulate the
key. Marker and value expiry start together when Redis opens a generation. Hits do not renew
either deadline. The default limits are 64 loaders, 512 readers per key including the leader,
and 2 seconds per caller and loader. Observe the loader signal and pass it to origin I/O.

`ReadCacheUnavailable` has code `READ_CACHE_UNAVAILABLE` and reason `capacity`, `deadline` or
`storage`. Caller cancellation and origin exceptions pass through. A failed lookup only uses
the bounded origin path when `fallbackOnStorageError` is true. With this option the lookup
waits at most 250 ms. The origin can use only the time left in the caller's budget and
cannot fill. Cancellation, shutdown, capacity refusal and expiry of the caller's budget
never trigger an origin read. A failed fill
reports `fillError` and returns the successful origin snapshot. The optional `onEvent` receives
only event names. No keys, values or raw failures are included.

Eviction has one 100 ms budget per owner, including connection acquisition. A timeout after
dispatch is ambiguous. The scheduler waits on at most four retries at once, with jittered
backoff until the TTL from acknowledgement. The default queue holds 1,024 keys. Later failures
supersede older retries. A retry can remove a fresh value. Process loss, failed mapping, queue
saturation or an extended outage can leave stale reads until the original TTL expires.

Timed-out operations still occupy physical capacity until their promises settle. Each cache
allows up to 256 unresolved inline evictions, 16 unresolved retries (at most two per key)
and 4,096 unresolved lookups and fills combined. Redis also caps all cache commands at 4,096
per adapter. A saturated eviction reports `evictionCapacity` and uses the bounded queue and
backoff. When the queue is full, new keys are dropped. Closing reports queued keys as
`abandoned` and interrupted or post-close inline evictions as `dropped`.

Custom stores must observe cancellation before dispatch, bound their own transport queues and
settle dispatched operations within a finite time even after an abort. A lost acknowledgement
must reject without automatic replay. A store that leaves all physical slots unresolved
prevents further work in that pool until a slot settles. Local repair is best effort. The
caller still owns the KV adapter.

## Public surface

| Entry       | What it gives you                                                                                |
| ----------- | ------------------------------------------------------------------------------------------------ |
| `.`         | Shared lifecycle (`getKv`, `resetKv`, `closeKv`), contract types, Deno KV and in-memory adapters |
| `./redis`   | `RedisKvAdapter`; importing it registers the `'redis'` provider                                  |
| `./kvdex`   | `createNetscriptDb`: typed kvdex database over the active provider                              |
| `./singleflight` | `createSingleflight`, `createReadCache`, owned keys, eviction and store contracts |
| `./testing` | Test helpers for KV-backed code                                                                  |

The always-current symbol list is
[`deno doc jsr:@netscript/kv@<version>`](https://jsr.io/@netscript/kv/doc) (pin `<version>` on the
pre-release line, as above).

## Permissions

- **Deno KV backend (`.`):** requires `--unstable-kv` (or `"unstable": ["kv"]` in `deno.json`), plus
  scoped `--allow-read` and `--allow-write` when using a file-backed KV path and `--allow-env` for
  provider auto-detection.
- **`./redis`:** requires `--allow-net` for the Redis/Garnet host and `--allow-env` when reading
  connection strings from the environment.
- **In-memory adapter (`MemoryKvAdapter`), `./quota`, `./singleflight`, `./testing`:** run in memory
  and require no Deno permissions.

## Docs

- **Reference** (lifecycle, adapters, and exports):
  [rickylabs.github.io/netscript/reference/kv/](https://rickylabs.github.io/netscript/reference/kv/)
- **Data & Persistence** (where KV fits in the data layer):
  [rickylabs.github.io/netscript/data-persistence/](https://rickylabs.github.io/netscript/data-persistence/)
- **How-to: queue, KV, and cron together**:
  [rickylabs.github.io/netscript/how-to/queue-kv-cron/](https://rickylabs.github.io/netscript/how-to/queue-kv-cron/)
- **API docs on JSR**: [jsr.io/@netscript/kv/doc](https://jsr.io/@netscript/kv/doc)

## Compatibility

Requires Deno with the `kv` unstable feature (`--unstable-kv` or `"unstable": ["kv"]` in
`deno.json`) for the Deno KV backend. The Redis adapter needs `--allow-net` and `--allow-env`; the
in-memory adapter needs nothing.

## License

Apache-2.0. See [LICENSE](https://github.com/rickylabs/netscript/blob/main/LICENSE). Published to
JSR with cryptographically verified provenance.

## Store-clock fixed-window reservations

Use the optional `WindowKv` port from `@netscript/kv/quota` for changing limits.
Open the Redis adapter explicitly at startup. The opener probes Lua execution and
expiry inspection (`PEXPIRETIME` on Redis 7+/Garnet, or bracketed `PTTL` + `SET ... PXAT`
on Redis 6.2+) before returning the capability and disables command replay on its connection.
The probe connects immediately even when `lazyConnect` is set. Commands time out after
1,000 ms by default. Set `options.commandTimeout` to a positive integer in milliseconds
up to 2,147,483,647 to change that limit. Each reservation shares one deadline
across client acquisition and the reply. A timeout after dispatch leaves the outcome
unknown. The adapter never retries the reservation.

```ts
import { RedisKvAdapter } from '@netscript/kv/redis';

await using kv = await RedisKvAdapter.openFixedWindow({ namespace: 'orders' });
const decision = await kv.reserveFixedWindow(['exports', 'tenant-a', 'user-7'], 20, 60_000);
if (!decision.allowed && decision.reason === 'quota') {
  console.log(decision.resetAt - decision.observedAt);
}
```

One EVAL reads Redis time, verifies the count and absolute expiry, and reserves only
below the current limit. These private versioned counters generate no watch events.
Reserve the `__netscript_quota_v1:` key space for this adapter and use a no-eviction
deployment. A disconnect or timeout may follow a committed write. Never replay that
operation automatically. Ordinary adapters, including Deno KV, retain the static CAS API.
