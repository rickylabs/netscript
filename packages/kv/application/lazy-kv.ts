import { createWatchHandle } from './watch-handle.ts';
import type {
  KvEntry,
  KvKey,
  KvListOptions,
  KvSetOptions,
  WatchableKv,
  WatchEvent,
  WatchOptions,
  WatchPrefixOptions,
  WatchPrefixStream,
  WatchStream,
} from '../types/mod.ts';
import { getKv, type SharedKvConfig } from './shared.ts';

class LazyKv implements WatchableKv {
  readonly supportsWatch = true;
  #kv: Promise<WatchableKv> | undefined;

  constructor(private readonly config?: SharedKvConfig) {}

  get<T = unknown>(key: KvKey): Promise<KvEntry<T> | null> {
    return this.resolve().then((kv) => kv.get<T>(key));
  }

  set(key: KvKey, value: unknown, options?: KvSetOptions): Promise<void> {
    return this.resolve().then((kv) => kv.set(key, value, options));
  }

  delete(key: KvKey): Promise<void> {
    return this.resolve().then((kv) => kv.delete(key));
  }

  has(key: KvKey): Promise<boolean> {
    return this.resolve().then((kv) => kv.has(key));
  }

  list<T = unknown>(options: KvListOptions): AsyncIterable<KvEntry<T>> {
    return this.listResolved<T>(options);
  }

  watch<T = unknown>(
    keys: KvKey[],
    options?: WatchOptions,
  ): WatchStream<T> {
    return createWatchHandle((ready) => this.watchResolved<T>(keys, options, ready));
  }

  watchPrefix<T = unknown>(
    prefix: KvKey,
    options?: WatchPrefixOptions,
  ): WatchPrefixStream<T> {
    return createWatchHandle((ready) => this.watchPrefixResolved<T>(prefix, options, ready));
  }

  close(): Promise<void> {
    return this.resolve().then((kv) => kv.close());
  }

  [Symbol.asyncDispose](): Promise<void> {
    return this.close();
  }

  private resolve(): Promise<WatchableKv> {
    this.#kv ??= getKv(this.config);
    return this.#kv;
  }

  private async *listResolved<T>(options: KvListOptions): AsyncIterable<KvEntry<T>> {
    yield* (await this.resolve()).list<T>(options);
  }

  private async *watchResolved<T>(
    keys: KvKey[],
    options: WatchOptions | undefined,
    ready: () => void,
  ): AsyncIterable<WatchEvent<T>[]> {
    yield* forwardWatch((await this.resolve()).watch<T>(keys, options), ready);
  }

  private async *watchPrefixResolved<T>(
    prefix: KvKey,
    options: WatchPrefixOptions | undefined,
    ready: () => void,
  ): AsyncIterable<WatchEvent<T>> {
    const stream = (await this.resolve()).watchPrefix<T>(prefix, options);
    yield* forwardWatch(stream, ready, 'start');
  }
}

/**
 * Forward iteration and readiness. A handle without its own signal is ready with its first item,
 * or with `start` once its iteration has started: a quiet prefix may never deliver an item.
 */
async function* forwardWatch<T>(
  handle: AsyncIterable<T> & { readonly ready?: Promise<void> },
  ready: () => void,
  readyWithout: 'first-item' | 'start' = 'first-item',
): AsyncIterable<T> {
  const iterator = handle[Symbol.asyncIterator]();
  try {
    let pending = iterator.next();
    if (handle.ready) {
      // Observe both failures even if readiness rejects before the first batch.
      void pending.catch(() => {});
      // Readiness is a separate signal, not an iteration failure. A startup
      // abort ends pending cleanly; a real failure is thrown by pending below.
      await handle.ready.then(ready, () => {});
    } else if (readyWithout === 'start') {
      ready();
    }
    while (true) {
      const result = await pending;
      if (result.done) break;
      if (!handle.ready) ready();
      yield result.value;
      pending = iterator.next();
    }
  } finally {
    await iterator.return?.();
  }
}

/**
 * Create a `WatchableKv` that resolves the shared adapter on first use.
 *
 * @param config - Optional initialization overrides applied on first use
 * @returns A lazy forwarding adapter backed by the shared KV lifecycle
 */
export function createLazyKv(config?: SharedKvConfig): WatchableKv {
  return new LazyKv(config);
}
