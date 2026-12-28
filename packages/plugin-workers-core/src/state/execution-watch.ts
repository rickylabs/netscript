import type { WatchEvent } from '@netscript/kv';
import type { RegistryKvStore } from '../registry/registry-options.ts';
import { EXECUTION_PREFIX, executionIdFromKey } from './execution-keys.ts';
import type { ExecutionRecord } from './execution-state.ts';

const DEFAULT_POLL_INTERVAL_MS = 500;

/** One change of the stored executions. */
export type ExecutionChange =
  | Readonly<{
    /** The execution was created or changed. */
    type: 'updated';
    /** Identifier of the execution. */
    executionId: string;
    /** Stored record after the change. */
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
  // The store subscribes on the first read. A failure also reaches the reader of `changes`.
  const first = source.next();
  void first.catch(() => {});
  try {
    await watch.ready;
  } catch (error) {
    if (!signal.aborted) throw error;
  }

  const changes = readChanges(source, first);
  const finish = changes.return.bind(changes);
  changes.return = () => {
    // The watch is already running, also when nobody has read from `changes` yet.
    stop.abort();
    return finish();
  };
  return changes;
}

async function* readChanges(
  source: AsyncIterator<WatchEvent<ExecutionRecord>>,
  first: Promise<IteratorResult<WatchEvent<ExecutionRecord>>>,
): AsyncGenerator<ExecutionChange, void, void> {
  for (let result = await first; !result.done; result = await source.next()) {
    const change = toExecutionChange(result.value);
    if (change) yield change;
  }
}

function toExecutionChange(event: WatchEvent<ExecutionRecord>): ExecutionChange | undefined {
  const executionId = executionIdFromKey(event.key);
  if (executionId === undefined) return undefined;
  if (event.type === 'delete' || event.value === null) return { type: 'deleted', executionId };
  if (event.value.id !== executionId) return undefined;
  return { type: 'updated', executionId, execution: event.value };
}
