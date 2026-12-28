/**
 * Shared public types for `@netscript/kv`.
 *
 * These contracts intentionally mirror the semantics of Deno KV while staying
 * package-owned so the adapter surface can remain stable across Redis,
 * in-memory, and future non-Deno backends.
 *
 * @module
 */

/**
 * Portable key format for all KV adapters.
 *
 * This shape is intentionally compatible with `Deno.KvKey`.
 */
export type KvKey = readonly Deno.KvKeyPart[];

/**
 * Key-value entry returned from `get()` and `list()`.
 */
export interface KvEntry<T = unknown> {
  /** The key of the entry */
  key: KvKey;
  /** The value stored at this key */
  value: T;
  /** Version stamp for optimistic concurrency */
  versionstamp: string | null;
}

/**
 * Event emitted when an observed key changes.
 */
export interface WatchEvent<T = unknown> {
  /** The key that changed */
  key: KvKey;
  /** The new value (null if deleted) */
  value: T | null;
  /** Previous value before the change (if available) */
  previousValue?: T | null;
  /** Type of change */
  type: 'set' | 'delete';
  /** Timestamp of the change */
  timestamp: Date;
  /** Version stamp after the change */
  versionstamp: string | null;
  /**
   * True only for events in the opt-in snapshot delivered before changes.
   * Snapshot events omit previousValue. Deduplicate by equal versionstamp;
   * Redis stamps are not ordered across writer processes and must not be used
   * to order their writes.
   */
  initial?: true;
}

/**
 * A watch iterable with optional subscription readiness.
 *
 * First-party adapters provide `ready`. Start iteration before awaiting it;
 * subscriptions are lazy. Direct adapters resolve on backend acknowledgement.
 * A lazy adapter forwards the inner readiness signal, or resolves on the first
 * batch if the inner adapter has no signal. Startup failure or an early abort
 * rejects readiness; iteration retains the underlying adapter's completion or
 * error behavior. Third-party adapters may return a plain async iterable.
 */
export type WatchStream<T = unknown> = AsyncIterable<WatchEvent<T>[]> & {
  readonly ready?: Promise<void>;
};

/**
 * A prefix watch with optional readiness.
 *
 * First-party adapters provide `ready`. Start iteration before awaiting it;
 * subscriptions are lazy. With `skipInitial: true`, it resolves once every
 * later write under the prefix is a change for this watch. State read after
 * that point leaves no gap to the watched changes, although a write that races
 * the read may appear in both. Without `skipInitial`, the watch delivers the
 * current entries itself. Startup failure or an early abort rejects readiness.
 * Third-party adapters may return a plain async iterable. It counts as ready
 * once its iteration has started, so a write during its own start can be missed.
 */
export type WatchPrefixStream<T = unknown> = AsyncIterable<WatchEvent<T>> & {
  readonly ready?: Promise<void>;
};

/**
 * Options for `KvStore.set()`.
 */
export interface KvSetOptions {
  /** Time-to-live in milliseconds */
  expireIn?: number;
}

/**
 * Options for `KvStore.list()`.
 */
export interface KvListOptions {
  /** Key prefix selecting descendants (the prefix key itself is excluded) */
  prefix: KvKey;
  /** Maximum number of entries to return */
  limit?: number;
  /** Exclusive lower key bound, including when reverse is true */
  start?: KvKey;
  /** Exclusive upper key bound, including when reverse is true */
  end?: KvKey;
  /** Return the selected range in descending key order */
  reverse?: boolean;
  /** Consistency level */
  consistency?: 'strong' | 'eventual';
}

/**
 * Options for `WatchableKv.watch()`.
 */
export interface WatchOptions {
  /**
   * Subscribe first, then emit current values as the first batch, marked
   * `initial: true`. Absent keys emit `delete` with a null value/versionstamp.
   * Writes after acknowledgement cannot fall into a load/subscribe gap. A
   * write racing the snapshot may also appear as a change; dedupe by
   * equal versionstamp. Redis stamps are not ordered across writer processes;
   * never use them to order writes from different processes. Omitted or false
   * preserves the backend's default behavior.
   * This option applies to fixed-key `watch`; prefixes retain `skipInitial`.
   */
  initial?: boolean;
  /** Abort signal for cleanup */
  signal?: AbortSignal;
  /** Debounce rapid changes (ms) */
  debounce?: number;
  /** Raw mode - emit raw Deno.Kv entries without transformation */
  raw?: boolean;
}

/**
 * Options for `WatchableKv.watchPrefix()`.
 */
export interface WatchPrefixOptions extends WatchOptions {
  /** Polling interval for discovering new keys (ms) - default 1000 */
  pollInterval?: number;
  /** Skip emitting initial state - only emit changes after connection (default: false) */
  skipInitial?: boolean;
}

/**
 * Version check used by atomic compare-and-swap operations.
 */
export interface AtomicCheck {
  /** Key to check */
  key: KvKey;
  /** Expected versionstamp (null means key should not exist) */
  versionstamp: string | null;
}

/**
 * Result returned from an atomic operation.
 */
export interface AtomicResult {
  /**
   * Whether every mutation was confirmed committed. This does not confirm
   * delivery of watch notifications. Redis may instead throw a payload-free
   * KvAtomicCommitUnconfirmedError when mutations may have partially applied;
   * callers must reconcile rather than treating that as an ordinary false check.
   */
  ok: boolean;
  /** New versionstamp if successful */
  versionstamp?: string;
}
