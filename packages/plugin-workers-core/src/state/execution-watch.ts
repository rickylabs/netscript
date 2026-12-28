import type { WatchEvent } from '@netscript/kv';
import type { RegistryKvStore } from '../registry/registry-options.ts';
import { EXECUTION_PREFIX, executionIdFromKey, executionKey } from './execution-keys.ts';
import type { ExecutionRecord } from './execution-state.ts';

const DEFAULT_POLL_INTERVAL_MS = 500;

/** One change of the stored executions. */
export type ExecutionChange =
  | Readonly<{
    /** The execution was created or changed. */
    type: 'updated';
    /** Identifier of the execution. */
    executionId: string;
    /** Stored record at the time of the delivery. */
    execution: ExecutionRecord;
  }>
  | Readonly<{
    /** The execution was removed or its retention time ended. */
    type: 'deleted';
    /** Identifier of the execution. The record itself no longer exists. */
    executionId: string;
  }>;

/** Options for watching executions. */
export type WatchExecutionsOptions = Readonly<{
  /** Ends the watch. */
  signal?: AbortSignal;
  /** Time in milliseconds between two scans of a store that has to poll; defaults to 500. */
  pollInterval?: number;
}>;

/** Start a watch over the execution records and wait until it is active. */
export async function watchExecutionRecords(
  kv: RegistryKvStore,
  options: WatchExecutionsOptions,
): Promise<AsyncGenerator<ExecutionChange, void, void>> {
  if (!kv.watchPrefix) throw new Error('Watching executions requires a KV store that can watch.');
  const stop = new AbortController();
  const signal = options.signal ? AbortSignal.any([options.signal, stop.signal]) : stop.signal;
  const watch = kv.watchPrefix<ExecutionRecord>(EXECUTION_PREFIX, {
    signal,
    skipInitial: true,
    pollInterval: options.pollInterval ?? DEFAULT_POLL_INTERVAL_MS,
  });
  const source = watch[Symbol.asyncIterator]();
  // The abort ends a pending wait, the return ends a store that is paused at an event.
  const close = async () => {
    stop.abort();
    await source.return?.();
  };
  // The store subscribes on the first read. A failure also reaches the reader of `changes`.
  const first = source.next();
  void first.catch(() => {});
  try {
    await settledOrAborted(watch.ready, signal);
  } catch (error) {
    if (!signal.aborted) {
      await close();
      throw error;
    }
  }
  if (signal.aborted) {
    // Not awaited: a store that has not started yet may never answer.
    void close().catch(() => {});
    return (async function* () {})();
  }

  const changes = readChanges(kv, source, first, close);
  const finish = changes.return.bind(changes);
  changes.return = async () => {
    // A generator that nobody has read from ends without its `finally`, so close here as well.
    await close();
    return await finish();
  };
  return changes;
}

/** Wait for `ready`; an abort ends the wait, because a store may never settle it. */
async function settledOrAborted(
  ready: Promise<void> | undefined,
  signal: AbortSignal,
): Promise<void> {
  const aborted = Promise.withResolvers<void>();
  const onAbort = () => aborted.resolve();
  signal.addEventListener('abort', onAbort, { once: true });
  if (signal.aborted) onAbort();
  try {
    await Promise.race([ready, aborted.promise]);
  } finally {
    signal.removeEventListener('abort', onAbort);
  }
}

/**
 * An event says only that a record changed: stores may deliver events late or out of order. The
 * record is read when the change is delivered, so a reader never goes back to an older state.
 */
async function* readChanges(
  kv: RegistryKvStore,
  source: AsyncIterator<WatchEvent<ExecutionRecord>>,
  first: Promise<IteratorResult<WatchEvent<ExecutionRecord>>>,
  close: () => Promise<void>,
): AsyncGenerator<ExecutionChange, void, void> {
  let previous: string | undefined;
  try {
    for (let result = await first; !result.done; result = await source.next()) {
      const executionId = executionIdFromKey(result.value.key);
      if (executionId === undefined) continue;
      const entry = await kv.get<ExecutionRecord>(executionKey(executionId));
      const execution = entry?.value ?? null;
      if (execution && execution.id !== executionId) continue;
      // Several events of one record in a row end in one stored state: report it once.
      const state = `${executionId} ${execution ? entry?.versionstamp : 'deleted'}`;
      if (state === previous) continue;
      previous = execution && !entry?.versionstamp ? undefined : state;
      yield execution
        ? { type: 'updated', executionId, execution }
        : { type: 'deleted', executionId };
    }
  } finally {
    await close();
  }
}
