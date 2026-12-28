# @netscript/watchers

[![JSR](https://jsr.io/badges/@netscript/watchers)](https://jsr.io/@netscript/watchers)
[![CI](https://github.com/rickylabs/netscript/actions/workflows/ci.yml/badge.svg)](https://github.com/rickylabs/netscript/actions/workflows/ci.yml)
[![Docs](https://img.shields.io/badge/docs-rickylabs.github.io-blue)](https://rickylabs.github.io/netscript/)

**A composable file-watching runtime for NetScript that turns filesystem changes into a normalized
event stream, auto-selecting native OS notifications or polling and filtering every event through a
glob, stability, and dedup pipeline.**

Raw filesystem watching lies to you: native events fire mid-write, network shares drop notifications
entirely, and editors emit bursts of duplicates for one save. `@netscript/watchers` absorbs all of
that. `createWatcher` picks the right strategy per path (native events locally, polling on network
mounts) and yields a `WatchEvent` only after it clears a configurable filter pipeline: glob
patterns to select files, a stability window so half-written uploads never surface, and content-hash
dedup so one logical change is one event. The result is the event stream a processing pipeline
actually wants to consume.

## Why teams use it

- **Explicit native mode**: `strategy: 'native'` emits an error diagnostic and rejects on failure
  without starting polling. Explicit strategy selection overrides automatic heuristics.
- **Auto-selected strategy**: `FileWatcher` chooses native OS notifications for local paths and
  polling for network shares; set `forcePolling: true` for SMB/NFS mounts where native events are
  unreliable.
- **Composable filter pipeline**: events flow through `GlobFilter` (filename patterns),
  `DebounceFilter` (collapses rapid burst events per path), `StabilityFilter` (waits for writes to finish), and `DedupFilter` (skips repeated content hashes)
  in configured order.
- **Deterministic shutdown**: `watch()` is an async generator, `stop()` is idempotent, and a
  supplied `AbortSignal` chains into the watcher's internal controller, so a host runtime can bind
  watcher lifetime to a larger supervisor.
- **Resilient filesystem access**: `safeReadFile`, `safeStat`, and `computeContentHash` swallow
  only missing/inaccessible errors, and `AccessFailureTracker` surfaces persistent per-path
  failures.
- **Typed event contract**: `WatchEvent`, `WatcherOptions`, `EventKind`, and `WatchStrategy` model
  the surface, so consumers like NetScript's file-watch trigger ingress build on a stable contract.

## Architecture

```mermaid
flowchart LR
    FS["Filesystem"] --> S{"strategy"}
    S --> N["Native<br/>OS events"]
    S --> P["Polling<br/>network paths"]
    N & P --> G["GlobFilter"] --> DB["DebounceFilter"] --> ST["StabilityFilter"] --> D["DedupFilter"] --> E["WatchEvent<br/>stream"]
```

## Install

```bash
deno add jsr:@netscript/watchers@<version>
```

Pin `<version>` to match your installed CLI; bare `jsr:@netscript/*` specifiers do not resolve on
the pre-release line.

## Quick example

```typescript
import { createWatcher } from '@netscript/watchers';

const controller = new AbortController();
const watcher = createWatcher({
  paths: ['./incoming'],
  patterns: ['*.csv'],
  events: ['create', 'modify'],
  processExisting: true,
  maxFileAge: 86400000,
  debounceMs: 500,
  stabilityThreshold: { checkIntervalMs: 1000, stableChecks: 3 },
  signal: controller.signal,
});

try {
  for await (const event of watcher.watch()) {
    console.log(`${event.kind}: ${event.path}`);
  }
} finally {
  watcher.stop();
}
```

The loop yields each `*.csv` created or modified under `./incoming`, scanning existing files on startup within 24h, debouncing rapid bursts per path, and waiting until the file has stayed unchanged for three consecutive checks before downstream processing consumes it.

## Native mode and recovery

```ts
import { createWatcher } from '@netscript/watchers';

const watcher = createWatcher({
  paths: ['./incoming'],
  strategy: 'native',
  onError: ({ error }) => console.error('Native watch failed', error),
});
try {
  for await (const event of watcher.watch()) console.log(event.path);
} finally {
  watcher.stop();
}
```

Native mode never selects polling, including when native setup fails. `onError` receives a typed
error diagnostic before the iterator rejects with the original error. Error-hook failures cannot
mask it. `onReady` reports acquired resources without waiting for a file change; cancellation
completes without an error diagnostic. A removed root fails the watch even if `remove` events are
filtered out. Standalone watchers do not retry: create a fresh instance for each session or recovery
attempt. The trigger adapter adds bounded retry and per-trigger health.

Explicit `strategy` values (`native`, `polling`, `hybrid`) override `forcePolling` and network-path
heuristics. Omitting `strategy` preserves automatic selection. Detection is best effort; changes
during downtime are not replayed. Each watch processes its stream serially, and `stop()` cancels
pending native or polling waits.

## Public surface

| Symbol group                                                             | What it gives you                          |
| ------------------------------------------------------------------------ | ------------------------------------------ |
| `createWatcher`, `FileWatcher`                                           | The watcher runtime and its factory        |
| `GlobFilter`, `DebounceFilter`, `StabilityFilter`, `DedupFilter`         | The composable filter pipeline             |
| `NativeStrategy`, `PollingStrategy`, `HybridStrategy`                    | Internal strategy types; select through watcher options |
| `safeReadFile`, `safeStat`, `computeContentHash`, `AccessFailureTracker` | Resilient filesystem helpers               |
| `WatchEvent`, `WatcherErrorEvent`, `WatcherOptions`, `EventKind`, `WatchStrategy` | The typed event and diagnostic contracts                   |

The always-current symbol list is
[`deno doc jsr:@netscript/watchers@<version>`](https://jsr.io/@netscript/watchers/doc) (pin
`<version>` on the pre-release line, as above).

## Permissions

Requires `--allow-read` on the watched directory paths for `Deno.watchFs`, `safeStat`,
`safeReadFile`, and content hashing. Pure glob filters require no Deno permissions.

## Docs

- **Reference** (watcher options, filters, and exports):
  [rickylabs.github.io/netscript/reference/watchers/](https://rickylabs.github.io/netscript/reference/watchers/)
- **Background Processing** (where watchers fit the background stack):
  [rickylabs.github.io/netscript/background-processing/](https://rickylabs.github.io/netscript/background-processing/)
- **Triggers** (the file-watch ingress built on this package):
  [rickylabs.github.io/netscript/reference/triggers/](https://rickylabs.github.io/netscript/reference/triggers/)
- **API docs on JSR**: [jsr.io/@netscript/watchers/doc](https://jsr.io/@netscript/watchers/doc)

## Compatibility

Designed for Deno; watching needs `--allow-read` on the watched paths. Native OS notifications are
used where the platform provides them; use `forcePolling` for network filesystems.

## License

Apache-2.0. See [LICENSE](https://github.com/rickylabs/netscript/blob/main/LICENSE). Published to
JSR with cryptographically verified provenance.
