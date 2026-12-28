/** Abort-aware supervision of the public durable stream read seam. @module */

import { DurableStreamError, FetchError } from '@durable-streams/client';
import type {
  DurableStream,
  JsonBatch,
  StreamOptions,
  StreamResponse,
} from '@durable-streams/client';
import type {
  NetScriptStreamDBFailure,
  NetScriptStreamDBReconnectOptions,
  NetScriptStreamDBStatus,
} from './create-stream-db.ts';
import { createStreamDBStatusTracker, type StreamDBStatusListener } from './stream-db-status.ts';

/** Clock port for recovery backoff; abort must interrupt the wait. */
export type StreamDBRecoveryWait = (delayMs: number, signal: AbortSignal) => Promise<void>;

/** Supervised read side of one StreamDB. */
export interface StreamDBRecovery {
  /** Native handle whose `stream()` recovers and resumes. */
  readonly stream: DurableStream;
  /** Status after the latest change. */
  readonly status: NetScriptStreamDBStatus;
  /** Follow later status changes; the returned function ends the subscription. */
  onStatusChange(listener: StreamDBStatusListener): () => void;
  /** Read again from the last consumed batch; false when this consumer cannot continue. */
  restart(): boolean;
  /** Settle with `pending`, or reject with the failure that keeps it from settling. */
  orFailure<T>(pending: Promise<T>): Promise<T>;
  /** Cancel reads, backoff and pauses for good. */
  stop(): void;
}

/** Last batch that the subscriber consumed. */
interface Position {
  readonly offset: string;
  readonly consumed: boolean;
  /** False makes the next read return at once instead of waiting for new events. */
  readonly upToDate: boolean;
  readonly cursor?: string;
}

/** One finite read and the controller that cancels it. */
interface Attempt<TJson> {
  readonly session: StreamResponse<TJson>;
  readonly controller: AbortController;
  readonly longPoll: boolean;
}

const START: Position = { offset: '-1', consumed: false, upToDate: false };

/** Abort reason that tells a restart apart from a stop. */
const RESTART = Symbol('StreamDB restart');

/** The stream no longer holds the consumed position, so a new read would skip events. */
class StreamPositionLostError extends Error {
  override readonly name = 'StreamPositionLostError';

  constructor(requested: string, received: string) {
    super(
      `The stream answered offset ${requested} with the earlier offset ${received}, so it was ` +
        'replaced. Create a new StreamDB to load it from the start.',
    );
  }
}

/** The collections stopped the consumer, so they may hold a part of the batch. */
class StreamBatchRefusedError extends Error {
  override readonly name = 'StreamBatchRefusedError';

  constructor() {
    super(
      'The collections refused a batch of the stream; the console shows the reason. ' +
        'Create a new StreamDB after the event or the schema is corrected.',
    );
  }
}

/** Default clock adapter removes its abort listener on either completion path. */
async function waitForRecovery(delayMs: number, signal: AbortSignal): Promise<void> {
  signal.throwIfAborted();
  await new Promise<void>((resolve, reject) => {
    const finish = () => {
      signal.removeEventListener('abort', abort);
      resolve();
    };
    const timer = setTimeout(finish, delayMs);
    const abort = () => {
      clearTimeout(timer);
      signal.removeEventListener('abort', abort);
      reject(signal.reason);
    };
    signal.addEventListener('abort', abort, { once: true });
  });
}

function isRecoverableReadError(error: unknown): boolean {
  if (error instanceof FetchError || error instanceof DurableStreamError) {
    const status = error.status;
    return status === 404 || status === 429 || (status !== undefined && status >= 500);
  }
  // Native fetch rejects network failures with TypeError. Subscriber exceptions
  // are separately tagged before reaching this classification boundary.
  return error instanceof TypeError;
}

/** Close the transport of one read; an earlier abort reason stays readable. */
function release({ session, controller }: Attempt<unknown>): void {
  controller.abort();
  session.cancel();
}

/** Resolve when the signal aborts; the signal itself carries the reason. */
function aborted(signal: AbortSignal): Promise<void> {
  if (signal.aborted) return Promise.resolve();
  return new Promise((resolve) =>
    signal.addEventListener('abort', () => resolve(), { once: true })
  );
}

/**
 * Retain the native handle while supervising only StreamDB's JSON subscription.
 *
 * StreamDB starts its consumer once and cannot start another. A read whose budget is used up
 * therefore pauses in `failed` and keeps the consumer, and `restart()` continues it.
 */
export function createStreamDBRecoveryAdapter(
  native: DurableStream,
  options: NetScriptStreamDBReconnectOptions = {},
  wait: StreamDBRecoveryWait = waitForRecovery,
): StreamDBRecovery {
  const maxRetries = options.maxRetries ?? 5;
  const initialDelayMs = options.initialDelayMs ?? 100;
  const maxDelayMs = options.maxDelayMs ?? 5_000;
  if (
    !Number.isSafeInteger(maxRetries) || maxRetries < 0 ||
    !Number.isFinite(initialDelayMs) || initialDelayMs <= 0 ||
    !Number.isFinite(maxDelayMs) || maxDelayMs < initialDelayMs
  ) throw new TypeError('StreamDB recovery requires finite retries and positive capped delays.');

  const lifetime = new AbortController();
  const status = createStreamDBStatusTracker();
  const waiting = new Set<(error: unknown) => void>();
  let position = START;
  /** Retries of the present outage. A completed read ends it. */
  let retries = 0;
  /** Long polls in a row that failed. A catch-up read between them does not show that they work. */
  let failedLongPolls = 0;
  /** The read, backoff or pause in progress; there is never more than one. */
  let step: AbortController | undefined;
  let failure: NetScriptStreamDBFailure | undefined;
  /** The producer closed the stream, and the batch that says so arrived completely. */
  let ended = false;

  function stop(): void {
    lifetime.abort();
    status.close();
  }

  function resetBudget(): void {
    retries = 0;
    failedLongPolls = 0;
  }

  function restart(): boolean {
    if (lifetime.signal.aborted || ended || failure?.restartable === false) return false;
    if (status.current === 'idle' || status.current === 'stopped') return false;
    resetBudget();
    // The open request already is the new connection.
    if (status.current === 'connecting') return true;
    failure = undefined;
    position = { ...position, upToDate: false };
    step?.abort(RESTART);
    status.set('connecting');
    return true;
  }

  async function orFailure<T>(pending: Promise<T>): Promise<T> {
    let reject!: (error: unknown) => void;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const failed = new Promise<never>((_, rejectFailed) => {
      // Collections that loaded before the failure, or that caused it, settle `pending`
      // in microtasks. Their result is the better one.
      reject = (error) => timer ??= setTimeout(() => rejectFailed(error), 0);
    });
    if (failure) reject(failure.error);
    waiting.add(reject);
    try {
      return await Promise.race([pending, failed]);
    } finally {
      waiting.delete(reject);
      clearTimeout(timer);
    }
  }

  async function read<TJson>(
    readOptions: Omit<StreamOptions, 'url'> = {},
  ): Promise<StreamResponse<TJson>> {
    const signal = readOptions.signal
      ? AbortSignal.any([lifetime.signal, readOptions.signal])
      : lifetime.signal;
    signal.throwIfAborted();
    signal.addEventListener('abort', () => step?.abort(signal.reason), { once: true });
    position = { ...START, offset: readOptions.offset ?? START.offset };
    resetBudget();
    failure = undefined;
    ended = false;
    status.set('connecting');

    function begin(): AbortController {
      signal.throwIfAborted();
      step = new AbortController();
      return step;
    }

    /** Record the failure and pass it to every caller that waits for the consumer. */
    function fail(error: unknown, restartable: boolean): void {
      const observers = [...waiting];
      failure = { error, restartable };
      status.fail(failure);
      for (const reject of observers) reject(error);
    }

    /** End the consumer: neither a retry nor a restart can continue it correctly. */
    function endWith(error: unknown): never {
      fail(error, false);
      throw error;
    }

    /** Keep the consumer in `failed` until `restart()` or `stop()`. */
    async function pause(error: unknown): Promise<void> {
      const { signal: resumed } = begin();
      // StreamDB logs only the failures that end its read.
      if (waiting.size === 0) console.error('StreamDB stopped reading its stream', error);
      fail(error, true);
      await aborted(resumed);
      signal.throwIfAborted();
    }

    /** Return when the next read may start. */
    async function recover(
      error: unknown,
      { controller, longPoll }: Omit<Attempt<TJson>, 'session'>,
    ): Promise<void> {
      const restarted = controller.signal.reason === RESTART;
      controller.abort();
      signal.throwIfAborted();
      if (restarted) return;
      if (error instanceof FetchError && error.status === 410 && position.consumed) endWith(error);
      const failures = longPoll ? failedLongPolls : retries;
      if (!isRecoverableReadError(error) || failures >= maxRetries) return await pause(error);
      // The read after a failed long poll is the first retry of a new outage.
      retries = longPoll ? 1 : retries + 1;
      if (longPoll) failedLongPolls++;

      const backoff = begin();
      const delayMs = Math.min(maxDelayMs, initialDelayMs * 2 ** failures);
      // A long poll of a quiet stream answers late. Read without waiting first, so
      // that the end of the outage does not depend on the next event.
      position = { ...position, upToDate: false };
      status.set('retrying');
      try {
        await wait(delayMs, backoff.signal);
      } catch (error) {
        signal.throwIfAborted();
        if (backoff.signal.reason !== RESTART) endWith(error);
      }
      signal.throwIfAborted();
    }

    async function connect(): Promise<Attempt<TJson>> {
      while (true) {
        const controller = begin();
        const { offset, cursor, upToDate: longPoll } = position;
        try {
          const session = await native.stream<TJson>({
            ...readOptions,
            signal: controller.signal,
            offset,
            live: false,
            params: {
              ...readOptions.params,
              ...(longPoll ? { live: 'long-poll' } : {}),
              ...(cursor ? { cursor } : {}),
            },
          });
          // Native closed may settle before consumption. Observe its rejection
          // without using it to decide whether a batch was parsed or committed.
          void session.closed.catch(() => {});
          if (controller.signal.aborted) session.cancel();
          controller.signal.throwIfAborted();
          return { session, controller, longPoll };
        } catch (error) {
          await recover(error, { controller, longPoll });
        }
      }
    }

    const first = await connect();
    let resolveClosed!: () => void;
    let rejectClosed!: (error: unknown) => void;
    const closed = new Promise<void>((resolve, reject) => {
      resolveClosed = resolve;
      rejectClosed = reject;
    });
    void closed.catch(() => {});
    let subscribed = false;

    function subscribeJson<T = TJson>(subscriber: (batch: JsonBatch<T>) => void | Promise<void>) {
      if (subscribed) throw new TypeError('StreamDB read already has a subscriber.');
      subscribed = true;

      /** Hand one batch over and commit its offset; true when the stream is closed. */
      async function consumeBatch({ session, controller, longPoll }: Attempt<TJson>) {
        // Native json() spreads the parsed array into push, exceeding V8's
        // argument limit on large catch-up batches. text() keeps the same
        // finite response boundary without accumulating via spread.
        const text = await session.text();
        // A canceled body may end early. Only a complete one may move the offset.
        controller.signal.throwIfAborted();
        const parsed = JSON.parse(text.trim() || '[]');
        const items: T[] = Array.isArray(parsed) ? parsed : [parsed];
        const batch: JsonBatch<T> = {
          items,
          offset: session.offset,
          cursor: session.cursor,
          upToDate: session.upToDate,
          streamClosed: session.streamClosed,
        };
        // Offsets of one stream sort lexicographically. An earlier one belongs to a
        // stream that was deleted and created again.
        if (position.consumed && batch.offset < position.offset) {
          endWith(new StreamPositionLostError(position.offset, batch.offset));
        }
        // No read follows, so a restart from here on has nothing to continue.
        ended = batch.streamClosed;
        try {
          await subscriber(batch);
        } catch (error) {
          lifetime.signal.throwIfAborted();
          endWith(error);
        }
        lifetime.signal.throwIfAborted();
        // StreamDB reports a batch that it cannot apply only by aborting its read.
        if (signal.aborted) endWith(new StreamBatchRefusedError());
        position = {
          offset: batch.offset,
          cursor: batch.cursor,
          consumed: true,
          upToDate: batch.upToDate,
        };
        retries = 0;
        if (longPoll || items.length > 0) failedLongPolls = 0;
        // After a failed long poll, an empty catch-up read does not show that events arrive again.
        if (failedLongPolls === 0) status.set('live');
        return batch.streamClosed;
      }

      async function consume(): Promise<void> {
        let current = first;
        while (true) {
          let streamClosed = false;
          try {
            streamClosed = await consumeBatch(current);
            release(current);
          } catch (error) {
            release(current);
            if (failure?.restartable === false) throw error;
            await recover(error, current);
          }
          if (streamClosed) break;
          current = await connect();
        }
        status.close();
      }
      void consume().then(resolveClosed, rejectClosed);
      return stop;
    }

    return new Proxy(first.session, {
      get(target, key) {
        if (key === 'closed') return closed;
        if (key === 'subscribeJson') return subscribeJson;
        if (key === 'offset') return position.offset;
        const value = Reflect.get(target, key, target);
        return typeof value === 'function' ? value.bind(target) : value;
      },
    });
  }

  const stream = new Proxy(native, {
    get(target, key) {
      if (key === 'stream') return read;
      const value = Reflect.get(target, key, target);
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
  return {
    stream,
    get status() {
      return status.current;
    },
    onStatusChange: status.subscribe,
    restart,
    orFailure,
    stop,
  };
}
