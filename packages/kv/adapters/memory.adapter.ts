/**
 * In-memory `WatchableKv` implementation for tests and local development.
 *
 * @module
 */

import { createWatchHandle } from '../application/watch-handle.ts';
import { delay } from '@std/async';
import { BinaryHeap } from '@std/data-structures';
import { combineAtomicValue } from '../application/atomic-combine.ts';
import { KvClosedError } from '../application/errors.ts';
import {
  compareKeys,
  generateVersionstamp,
  keyHasPrefix,
  keyToString,
} from '../application/keys.ts';
import type { AtomicMutation } from '../types/kv-store.ts';
import type { WatchableKv } from '../types/watchable-kv.ts';
import type {
  AtomicCheck,
  AtomicResult,
  KvEntry,
  KvKey,
  KvListOptions,
  KvSetOptions,
  WatchEvent,
  WatchOptions,
  WatchPrefixOptions,
  WatchPrefixStream,
  WatchStream,
} from '../types/common.ts';

interface StorageEntry<T = unknown> {
  key: KvKey;
  value: T;
  versionstamp: string;
  expiresAt?: number;
}

/** Heap entry for TTL-based key expiration. */
interface ExpirationEntry {
  /** When the key should expire (epoch ms). */
  expiresAt: number;
  /** Serialized key string for Map lookup. */
  keyStr: string;
}

/**
 * Volatile adapter that keeps all data in process memory.
 */
export class MemoryKvAdapter implements WatchableKv {
  private readonly storage = new Map<string, StorageEntry>();
  private readonly watchers = new Map<string, Set<(event: WatchEvent) => void>>();
  private readonly prefixWatchers = new Map<string, {
    prefix: KvKey;
    handlers: Set<(event: WatchEvent) => void>;
  }>();
  private readonly expirationHeap = new BinaryHeap<ExpirationEntry>(
    (a, b) => a.expiresAt - b.expiresAt,
  );
  private closed = false;
  private expirationTimer?: ReturnType<typeof setInterval>;

  /**
   * The memory adapter supports watch operations.
   */
  readonly supportsWatch: boolean = true;

  /**
   * Create a new in-memory adapter.
   */
  constructor() {
    this.startExpirationChecker();
  }

  /**
   * Read a value by key.
   *
   * @param key - Key to resolve
   * @returns Stored entry or `null`
   */
  get<T = unknown>(key: KvKey): Promise<KvEntry<T> | null> {
    this.assertOpen();
    const keyStr = keyToString(key);
    const entry = this.storage.get(keyStr) as StorageEntry<T> | undefined;

    if (!entry) {
      return Promise.resolve(null);
    }

    if (entry.expiresAt && entry.expiresAt <= Date.now()) {
      this.storage.delete(keyStr);
      return Promise.resolve(null);
    }

    return Promise.resolve({
      key: entry.key,
      value: entry.value,
      versionstamp: entry.versionstamp,
    });
  }

  /**
   * Store a value.
   *
   * @param key - Key to write
   * @param value - Value to store
   * @param options - Optional TTL settings
   */
  set(key: KvKey, value: unknown, options?: KvSetOptions): Promise<void> {
    this.assertOpen();
    this.notifyWatchers(this.writeEntry(key, value, generateVersionstamp(), options?.expireIn));
    return Promise.resolve();
  }

  /**
   * Delete a value by key.
   *
   * @param key - Key to remove
   */
  delete(key: KvKey): Promise<void> {
    this.assertOpen();
    const event = this.removeEntry(key, generateVersionstamp());
    if (event) this.notifyWatchers(event);
    return Promise.resolve();
  }

  /**
   * Check whether a key exists.
   *
   * @param key - Key to inspect
   * @returns `true` when the key exists
   */
  async has(key: KvKey): Promise<boolean> {
    return (await this.get(key)) !== null;
  }

  /**
   * List entries under a prefix or range.
   *
   * @param options - Selector and pagination options
   * @returns Async iterable of matching entries
   */
  async *list<T = unknown>(options: KvListOptions): AsyncIterable<KvEntry<T>> {
    this.assertOpen();
    const now = Date.now();
    const entries: StorageEntry<T>[] = [];

    for (const entry of this.storage.values()) {
      if (entry.expiresAt && entry.expiresAt <= now) {
        continue;
      }

      if (entry.key.length === options.prefix.length || !keyHasPrefix(entry.key, options.prefix)) {
        continue;
      }

      if (options.start && compareKeys(entry.key, options.start) <= 0) {
        continue;
      }

      if (options.end && compareKeys(entry.key, options.end) >= 0) {
        continue;
      }

      entries.push(entry as StorageEntry<T>);
    }

    entries.sort((left, right) => {
      const result = compareKeys(left.key, right.key);
      return options.reverse ? -result : result;
    });

    const limit = options.limit ?? entries.length;
    for (const entry of entries.slice(0, limit)) {
      yield {
        key: entry.key,
        value: entry.value,
        versionstamp: entry.versionstamp,
      };
    }
  }

  /**
   * Execute an in-memory atomic mutation batch.
   *
   * Checks and writes run synchronously as one unit, so no other caller can
   * observe or interleave with a partial commit. Every entry written by the
   * commit, and every watch event it fires, carries the single versionstamp
   * that is returned. Notifications are dispatched only after all mutations
   * have been applied, so watch-triggered reads see the complete commit.
   *
   * @param checks - Version checks that must succeed
   * @param mutations - Mutations to apply
   * @returns Atomic operation result
   */
  atomic(
    checks: AtomicCheck[],
    mutations: AtomicMutation[],
  ): Promise<AtomicResult> {
    this.assertOpen();

    for (const check of checks) {
      const currentVersionstamp = this.liveEntry(keyToString(check.key))?.versionstamp ?? null;
      if (currentVersionstamp !== check.versionstamp) {
        return Promise.resolve({ ok: false });
      }
    }

    const versionstamp = generateVersionstamp();
    const events: WatchEvent[] = [];
    for (const mutation of mutations) {
      const event = this.applyMutation(mutation, versionstamp);
      if (event) events.push(event);
    }
    for (const event of events) this.notifyWatchers(event);

    return Promise.resolve({ ok: true, versionstamp });
  }

  /**
   * Close the adapter and clear all in-memory state.
   */
  close(): Promise<void> {
    if (this.closed) {
      return Promise.resolve();
    }

    this.closed = true;

    if (this.expirationTimer) {
      clearInterval(this.expirationTimer);
    }

    this.storage.clear();
    this.expirationHeap.clear();
    this.watchers.clear();
    this.prefixWatchers.clear();
    return Promise.resolve();
  }

  /**
   * Enable `await using` explicit resource management.
   *
   * @returns Result of {@linkcode close}
   */
  [Symbol.asyncDispose](): Promise<void> {
    return this.close();
  }

  /**
   * Watch a fixed set of keys for changes.
   *
   * @param keys - Keys to observe
   * @param options - Watch stream options
   * @returns Async iterable of event batches
   */
  watch<T = unknown>(
    keys: KvKey[],
    options?: WatchOptions,
  ): WatchStream<T> {
    return createWatchHandle((ready) => this.watchKeys<T>(keys, options, ready));
  }

  /** Subscribe, acknowledge readiness, and deliver fixed-key batches. */
  private async *watchKeys<T>(
    keys: KvKey[],
    options: WatchOptions | undefined,
    ready: () => void,
  ): AsyncIterable<WatchEvent<T>[]> {
    this.assertOpen();
    const eventQueue: WatchEvent<T>[] = [];
    let resolveNext: (() => void) | null = null;

    const handler = (event: WatchEvent): void => {
      eventQueue.push(event as WatchEvent<T>);
      resolveNext?.();
      resolveNext = null;
    };

    for (const key of keys) {
      const keyStr = keyToString(key);
      if (!this.watchers.has(keyStr)) {
        this.watchers.set(keyStr, new Set());
      }
      this.watchers.get(keyStr)!.add(handler);
    }

    const onAbort = (): void => {
      resolveNext?.();
    };
    options?.signal?.addEventListener('abort', onAbort, { once: true });

    try {
      if (options?.signal?.aborted) return;
      ready();
      if (options?.initial) {
        const entries = await Promise.all(keys.map((key) => this.get<T>(key)));
        if (options.signal?.aborted) return;
        yield keys.map((key, index) => ({
          key,
          timestamp: new Date(),
          type: entries[index] ? 'set' : 'delete',
          value: entries[index]?.value ?? null,
          versionstamp: entries[index]?.versionstamp ?? null,
          initial: true,
        }));
      }
      while (!options?.signal?.aborted && !this.closed) {
        if (eventQueue.length === 0) {
          let timeoutId: ReturnType<typeof setTimeout> | undefined;
          await Promise.race([
            new Promise<void>((resolve) => {
              resolveNext = resolve;
            }),
            new Promise<void>((resolve) => {
              timeoutId = setTimeout(resolve, 1000);
            }),
          ]);
          if (timeoutId !== undefined) {
            clearTimeout(timeoutId);
          }
        }

        if (eventQueue.length === 0) {
          continue;
        }

        const events = [...eventQueue];
        eventQueue.length = 0;

        if (options?.debounce && !(await this.debounce(options.debounce, options.signal))) {
          break;
        }

        yield events;
      }
    } finally {
      options?.signal?.removeEventListener('abort', onAbort);
      for (const key of keys) {
        const keyStr = keyToString(key);
        const keyWatchers = this.watchers.get(keyStr);
        if (!keyWatchers) {
          continue;
        }

        keyWatchers.delete(handler);
        if (keyWatchers.size === 0) {
          this.watchers.delete(keyStr);
        }
      }
    }
  }

  /**
   * Watch a key prefix, including newly created keys.
   *
   * @param prefix - Prefix to observe
   * @param options - Prefix watch options
   * @returns Async iterable of individual events
   */
  watchPrefix<T = unknown>(
    prefix: KvKey,
    options?: WatchPrefixOptions,
  ): WatchPrefixStream<T> {
    return createWatchHandle((ready) => this.watchPrefixEvents<T>(prefix, options, ready));
  }

  /** Read the prefix changes and call `ready` once the watch misses no later write. */
  private async *watchPrefixEvents<T>(
    prefix: KvKey,
    options: WatchPrefixOptions | undefined,
    ready: () => void,
  ): AsyncIterable<WatchEvent<T>> {
    this.assertOpen();

    const prefixStr = keyToString(prefix);
    const eventQueue: WatchEvent<T>[] = [];
    let resolveNext: (() => void) | null = null;

    const handler = (event: WatchEvent): void => {
      eventQueue.push(event as WatchEvent<T>);
      resolveNext?.();
      resolveNext = null;
    };

    if (!this.prefixWatchers.has(prefixStr)) {
      this.prefixWatchers.set(prefixStr, { prefix, handlers: new Set() });
    }
    this.prefixWatchers.get(prefixStr)!.handlers.add(handler);
    const wake = (): void => {
      resolveNext?.();
      resolveNext = null;
    };
    options?.signal?.addEventListener('abort', wake, { once: true });
    ready();

    try {
      if (!options?.skipInitial) {
        const entries = await Array.fromAsync(this.list<T>({ prefix }));
        const baseline = new Map(
          entries.map(({ key, versionstamp }) => [keyToString(key), versionstamp]),
        );
        // A write during the read is in the baseline and in the queue: deliver it once.
        const raced = eventQueue.splice(0).filter((event) =>
          baseline.get(keyToString(event.key)) !== event.versionstamp
        );
        eventQueue.push(...raced);
        for (const { key, value, versionstamp } of entries) {
          yield { key, timestamp: new Date(), type: 'set', value, versionstamp };
        }
      }

      while (!options?.signal?.aborted && !this.closed) {
        if (eventQueue.length === 0) {
          let timeoutId: ReturnType<typeof setTimeout> | undefined;
          await Promise.race([
            new Promise<void>((resolve) => {
              resolveNext = resolve;
            }),
            new Promise<void>((resolve) => {
              timeoutId = setTimeout(resolve, options?.pollInterval ?? 1000);
            }),
          ]);
          if (timeoutId !== undefined) {
            clearTimeout(timeoutId);
          }
        }

        while (eventQueue.length > 0) {
          const event = eventQueue.shift()!;
          if (options?.debounce && !(await this.debounce(options.debounce, options.signal))) {
            return;
          }
          yield event;
        }
      }
    } finally {
      options?.signal?.removeEventListener('abort', wake);
      const entry = this.prefixWatchers.get(prefixStr);
      if (entry) {
        entry.handlers.delete(handler);
        if (entry.handlers.size === 0) {
          this.prefixWatchers.delete(prefixStr);
        }
      }
    }
  }

  /**
   * Clear all entries from the in-memory store.
   */
  clear(): void {
    this.storage.clear();
  }

  /**
   * Get the current number of stored entries.
   */
  get size(): number {
    return this.storage.size;
  }

  /**
   * Get every stored key.
   *
   * @returns Snapshot of all keys in the adapter
   */
  keys(): KvKey[] {
    return Array.from(this.storage.values(), (entry) => entry.key);
  }

  /**
   * Wait out a watch debounce window, ending early when the watch is aborted.
   *
   * @param ms - Debounce window in milliseconds
   * @param signal - Watch abort signal
   * @returns `true` when the window elapsed, `false` when the watch was aborted
   */
  private async debounce(ms: number, signal?: AbortSignal): Promise<boolean> {
    try {
      await delay(ms, { signal });
      return true;
    } catch (error: unknown) {
      if (signal?.aborted) return false;
      throw error;
    }
  }

  /**
   * Apply one atomic mutation under the commit versionstamp.
   *
   * @param mutation - Mutation to apply
   * @param versionstamp - Versionstamp of the enclosing commit
   * @returns The deferred event, if storage changed
   */
  private applyMutation(mutation: AtomicMutation, versionstamp: string): WatchEvent | undefined {
    switch (mutation.type) {
      case 'set':
        return this.writeEntry(mutation.key, mutation.value, versionstamp, mutation.expireIn);
      case 'delete':
        return this.removeEntry(mutation.key, versionstamp);
      default: {
        const stored = this.liveEntry(keyToString(mutation.key))?.value;
        return this.writeEntry(
          mutation.key,
          combineAtomicValue(mutation.type, stored, mutation.value),
          versionstamp,
        );
      }
    }
  }

  /**
   * Store an entry and describe its change without notifying watchers.
   *
   * @param key - Key to write
   * @param value - Value to store
   * @param versionstamp - Versionstamp of the write
   * @param expireIn - Optional TTL in milliseconds
   * @returns The event to dispatch after storage updates finish
   */
  private writeEntry(
    key: KvKey,
    value: unknown,
    versionstamp: string,
    expireIn?: number,
  ): WatchEvent {
    const keyStr = keyToString(key);
    const existing = this.storage.get(keyStr);
    const entry: StorageEntry = {
      expiresAt: expireIn ? Date.now() + expireIn : undefined,
      key,
      value,
      versionstamp,
    };

    this.storage.set(keyStr, entry);

    if (entry.expiresAt) {
      this.expirationHeap.push({ expiresAt: entry.expiresAt, keyStr });
    }

    return {
      key,
      value,
      previousValue: existing?.value ?? null,
      type: 'set',
      versionstamp,
      timestamp: new Date(),
    };
  }

  /**
   * Remove an entry, if present, and describe its change without notifying watchers.
   *
   * @param key - Key to remove
   * @param versionstamp - Versionstamp of the deletion
   * @returns The deletion event, or undefined when the key was absent
   */
  private removeEntry(key: KvKey, versionstamp: string): WatchEvent | undefined {
    const keyStr = keyToString(key);
    const existing = this.storage.get(keyStr);
    if (!existing) {
      return;
    }

    this.storage.delete(keyStr);
    return {
      key,
      value: null,
      previousValue: existing.value,
      type: 'delete',
      versionstamp,
      timestamp: new Date(),
    };
  }

  /**
   * Resolve a stored entry that has not expired.
   *
   * @param keyStr - Serialized key
   * @returns The live entry, or `undefined`
   */
  private liveEntry(keyStr: string): StorageEntry | undefined {
    const entry = this.storage.get(keyStr);
    if (entry?.expiresAt && entry.expiresAt <= Date.now()) {
      return undefined;
    }
    return entry;
  }

  /**
   * Ensure the adapter has not been closed.
   */
  private assertOpen(): void {
    if (this.closed) {
      throw new KvClosedError('MemoryKvAdapter is closed.');
    }
  }

  /**
   * Start the periodic expiration sweep.
   */
  private startExpirationChecker(): void {
    this.expirationTimer = setInterval(() => {
      const now = Date.now();

      while (this.expirationHeap.length > 0) {
        const top = this.expirationHeap.peek()!;
        if (top.expiresAt > now) break;
        this.expirationHeap.pop();

        // Verify the entry still exists and hasn't been overwritten with a new TTL
        const entry = this.storage.get(top.keyStr);
        if (!entry || !entry.expiresAt || entry.expiresAt > now) continue;

        const event = this.removeEntry(entry.key, generateVersionstamp());
        if (event) this.notifyWatchers(event);
      }
    }, 1000);
  }

  /**
   * Notify key and prefix watchers about a mutation.
   *
   * @param event - Change whose storage updates have completed
   */
  private notifyWatchers(event: WatchEvent): void {
    const { key } = event;
    const keyWatchers = this.watchers.get(keyToString(key));
    if (keyWatchers) {
      for (const watcher of keyWatchers) {
        try {
          watcher(event);
        } catch {
          // Ignore watcher failures to avoid breaking the adapter.
        }
      }
    }

    for (const [, { prefix, handlers }] of this.prefixWatchers) {
      if (!keyHasPrefix(key, prefix)) {
        continue;
      }

      for (const watcher of handlers) {
        try {
          watcher(event);
        } catch {
          // Ignore watcher failures to avoid breaking the adapter.
        }
      }
    }
  }
}
