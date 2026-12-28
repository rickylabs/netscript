/**
 * Bridge adapter that implements the kvdex `DenoKv` interface on top of
 * `@netscript/kv`'s {@linkcode WatchableKv}.
 *
 * This enables kvdex collections to work transparently over Redis/Garnet
 * backends that are already supported by `@netscript/kv` adapters, without
 * requiring a native `Deno.Kv` instance.
 *
 * @module
 */

import {
  compareKeys,
  generateVersionstamp,
  keyHasPrefix,
  keyToString,
} from '../application/keys.ts';
import { decodeKvdexBridgeKey, encodeKvdexBridgeKey } from './_kvdex-key-codec.ts';
import type { WatchableKv } from '../types/watchable-kv.ts';
import type { AtomicCheck, KvEntry, KvListOptions, WatchEvent } from '../types/common.ts';
import type { AtomicMutation } from '../types/kv-store.ts';

// ---------------------------------------------------------------------------
// kvdex-compatible types
//
// These mirror the shapes kvdex expects from its `DenoKv` parameter.
// Defined locally to avoid coupling to kvdex's internal type module —
// structural typing ensures compatibility.
// ---------------------------------------------------------------------------

/** Key part types accepted by kvdex. */
export type DenoKvKeyPart = string | number | bigint | boolean | Uint8Array;

/** Strict key type — a readonly tuple of key parts. */
export type DenoKvStrictKey = readonly DenoKvKeyPart[];

/** Entry shape returned by `get()` / `getMany()` / `list()`. */
export type DenoKvEntryMaybe<T = unknown> =
  | {
    /** The key of the entry. */
    key: DenoKvStrictKey;
    /** The stored value. */
    value: T;
    /** Optimistic-concurrency stamp for the stored value. */
    versionstamp: string;
  }
  | {
    /** The requested missing key. */
    key: DenoKvStrictKey;
    /** Missing entries have no value. */
    value: null;
    /** Missing entries have no versionstamp. */
    versionstamp: null;
  };

/** Selector variants for `list()`. */
export type DenoKvListSelector =
  | { prefix: DenoKvStrictKey }
  | { prefix: DenoKvStrictKey; start: DenoKvStrictKey }
  | { prefix: DenoKvStrictKey; end: DenoKvStrictKey }
  | { start: DenoKvStrictKey; end: DenoKvStrictKey };

/** Options for `list()`. */
export interface DenoKvListOptions {
  /** Maximum number of entries to return. */
  limit?: number;
  /** Opaque cursor to resume iteration from. */
  cursor?: string;
  /** When `true`, iterate in reverse lexicographic key order. */
  reverse?: boolean;
  /** Consistency level hint (ignored for Redis backends). */
  consistency?: 'strong' | 'eventual';
  /** Hint for the number of entries to fetch per underlying batch. */
  batchSize?: number;
}

/** The async-iterable list iterator with a `cursor` property. */
export interface DenoKvListIterator<T = unknown>
  extends AsyncIterableIterator<DenoKvEntryMaybe<T>> {
  /** Opaque cursor representing the current position in the iteration. */
  cursor: string;
}

/** Options for `set()`. */
export interface DenoKvSetOptions {
  /** Time-to-live in milliseconds. */
  expireIn?: number;
}

/** Options for `get()`. */
export interface DenoKvGetOptions {
  /** Consistency level hint (ignored for Redis backends). */
  consistency?: 'strong' | 'eventual';
}

/** Options for `enqueue()`. */
export interface DenoKvEnqueueOptions {
  /** Delay in milliseconds before delivery. */
  delay?: number;
  /** Keys to write the value to if delivery fails. */
  keysIfUndelivered?: DenoKvStrictKey[];
}

/** Options for `watch()`. */
export interface DenoKvWatchOptions {
  /** When `true`, emit raw entries without transformation. */
  raw?: boolean;
}

/** Commit result on success. */
export interface DenoKvCommitResult {
  /** Discriminant — always `true` for a successful commit. */
  ok: true;
  /** Versionstamp assigned to the committed mutations. */
  versionstamp: string;
}

/** Commit result on failure. */
export interface DenoKvCommitError {
  /** Discriminant — always `false` for a failed commit. */
  ok: false;
}

/** Version check for atomic operations. */
export interface DenoAtomicCheck {
  /** Key to check. */
  key: DenoKvStrictKey;
  /** Expected versionstamp (`null` means the key must not exist). */
  versionstamp: string | null;
}

// ---------------------------------------------------------------------------
// DenoAtomicOperation — chain builder for atomic transactions
// ---------------------------------------------------------------------------

/**
 * Atomic operation builder that buffers mutations and delegates to
 * {@linkcode WatchableKv.atomic} on {@linkcode commit}.
 *
 * kvdex only uses `set`, `delete`, and `check` internally for index
 * maintenance. `sum`/`min`/`max` are passed through to the adapter, which
 * combines them with the stored value.
 */
export interface DenoAtomicOperation {
  /** Add version checks that must pass for the commit to succeed. */
  check(...checks: DenoAtomicCheck[]): this;
  /** Execute all buffered mutations as a single atomic transaction. */
  commit(): Promise<DenoKvCommitResult | DenoKvCommitError>;
  /** Buffer a delete mutation. */
  delete(key: DenoKvStrictKey): this;
  /** Buffer an enqueue mutation (stub — not used). */
  enqueue(value: unknown, options?: DenoKvEnqueueOptions): this;
  /** Buffer a max mutation; combines with the stored value. */
  max(key: DenoKvStrictKey, n: bigint): this;
  /** Buffer a min mutation; combines with the stored value. */
  min(key: DenoKvStrictKey, n: bigint): this;
  /** Buffer a set mutation. */
  set(key: DenoKvStrictKey, value: unknown, options?: DenoKvSetOptions): this;
  /** Buffer a sum mutation; combines with the stored value. */
  sum(key: DenoKvStrictKey, n: bigint): this;
}

/** Buffered operation descriptor. */
type BufferedOp =
  | { type: 'set'; key: DenoKvStrictKey; value: unknown; expireIn?: number }
  | { type: 'delete'; key: DenoKvStrictKey }
  | { type: 'sum'; key: DenoKvStrictKey; value: bigint }
  | { type: 'min'; key: DenoKvStrictKey; value: bigint }
  | { type: 'max'; key: DenoKvStrictKey; value: bigint };

class RedisAtomicOperation implements DenoAtomicOperation {
  readonly #kv: WatchableKv;
  readonly #ops: BufferedOp[] = [];
  readonly #checks: DenoAtomicCheck[] = [];

  constructor(kv: WatchableKv) {
    this.#kv = kv;
  }

  check(...checks: DenoAtomicCheck[]): this {
    this.#checks.push(...checks);
    return this;
  }

  set(key: DenoKvStrictKey, value: unknown, options?: DenoKvSetOptions): this {
    this.#ops.push({ type: 'set', key, value, expireIn: options?.expireIn });
    return this;
  }

  delete(key: DenoKvStrictKey): this {
    this.#ops.push({ type: 'delete', key });
    return this;
  }

  sum(key: DenoKvStrictKey, n: bigint): this {
    this.#ops.push({ type: 'sum', key, value: n });
    return this;
  }

  min(key: DenoKvStrictKey, n: bigint): this {
    this.#ops.push({ type: 'min', key, value: n });
    return this;
  }

  max(key: DenoKvStrictKey, n: bigint): this {
    this.#ops.push({ type: 'max', key, value: n });
    return this;
  }

  enqueue(_value: unknown, _options?: DenoKvEnqueueOptions): this {
    // No-op — we use @netscript/queue, not kvdex queue system
    return this;
  }

  async commit(): Promise<DenoKvCommitResult | DenoKvCommitError> {
    const kv = this.#kv;

    // If the underlying KvStore doesn't support atomic(), fall back to
    // sequential operations (no transactional guarantees).
    if (!kv.atomic) {
      return this.#commitSequential();
    }

    const checks: AtomicCheck[] = this.#checks.map((c) => ({
      key: encodeKvdexBridgeKey(c.key),
      versionstamp: c.versionstamp,
    }));

    const mutations: AtomicMutation[] = this.#ops.map((op): AtomicMutation => {
      const key = encodeKvdexBridgeKey(op.key);
      switch (op.type) {
        case 'set':
          return { type: 'set', key, value: op.value, expireIn: op.expireIn };
        case 'delete':
          return { type: 'delete', key };
        case 'sum':
          return { type: 'sum', key, value: op.value };
        case 'min':
          return { type: 'min', key, value: op.value };
        case 'max':
          return { type: 'max', key, value: op.value };
      }
    });

    const result = await kv.atomic(checks, mutations);

    if (!result.ok) {
      return { ok: false };
    }

    return {
      ok: true as const,
      versionstamp: result.versionstamp ?? generateVersionstamp(),
    };
  }

  /**
   * Fallback for stores that don't implement `atomic()` (e.g. MemoryKvAdapter).
   * Runs operations sequentially without transactional guarantees.
   */
  async #commitSequential(): Promise<DenoKvCommitResult | DenoKvCommitError> {
    const kv = this.#kv;

    // Check versionstamps first
    for (const check of this.#checks) {
      const entry = await kv.get(encodeKvdexBridgeKey(check.key));
      const currentVs = entry?.versionstamp ?? null;
      if (currentVs !== check.versionstamp) {
        return { ok: false };
      }
    }

    // Apply mutations
    const versionstamp = generateVersionstamp();
    for (const op of this.#ops) {
      const key = encodeKvdexBridgeKey(op.key);
      switch (op.type) {
        case 'set':
          await kv.set(key, op.value, { expireIn: op.expireIn });
          break;
        case 'delete':
          await kv.delete(key);
          break;
        case 'sum':
        case 'min':
        case 'max':
          // Fall through to set — same as Redis adapter behavior
          await kv.set(key, op.value);
          break;
      }
    }

    return { ok: true as const, versionstamp };
  }
}

// ---------------------------------------------------------------------------
// WatchableKvBridge — the main bridge class
// ---------------------------------------------------------------------------

/**
 * Adapts a {@linkcode WatchableKv} instance to the `DenoKv` interface expected
 * by kvdex.
 *
 * This bridge enables kvdex collections, secondary indexes, and atomic
 * operations to work transparently over any `@netscript/kv` backend
 * (Redis/Garnet, Memory, or future adapters).
 *
 * ### Design decisions
 *
 * - **`get()` never returns null** — kvdex expects `{ key, value: null,
 *   versionstamp: null }` for missing keys.
 * - **`list()` uses a streaming async generator** wrapping
 *   `WatchableKv.list()`, exposing a `.cursor` property on the iterator.
 * - **`atomic()` delegates to `WatchableKv.atomic()`** — the Redis adapter
 *   already implements MULTI/EXEC with WATCH-based CAS.
 * - **`watch()` returns a `ReadableStream`** — adapts from the WatchableKv
 *   event-based watch to the stream-based interface kvdex expects.
 * - **`enqueue`/`listenQueue` are stubs** — we use `@netscript/queue`.
 *
 * @example
 * ```ts
 * import { getKv } from '@netscript/kv';
 * import { WatchableKvBridge } from '@netscript/kv/kvdex';
 * import { kvdex, collection, model } from '@olli/kvdex';
 *
 * const watchableKv = await getKv();
 * const bridge = new WatchableKvBridge(watchableKv);
 * const db = kvdex({
 *   kv: bridge,
 *   schema: {
 *     items: collection({ model: model<{ name: string }>() }),
 *   },
 * });
 * ```
 */
export class WatchableKvBridge {
  readonly #kv: WatchableKv;

  /**
   * Create a new bridge wrapping an existing `WatchableKv` instance.
   *
   * @param kv - The `WatchableKv` adapter to delegate operations to.
   */
  constructor(kv: WatchableKv) {
    this.#kv = kv;
  }

  // -------------------------------------------------------------------------
  // get / getMany
  // -------------------------------------------------------------------------

  /**
   * Get a single entry. Returns `{ key, value: null, versionstamp: null }` for
   * missing keys — **never** returns null directly.
   */
  async get<T = unknown>(
    key: DenoKvStrictKey,
    _options?: DenoKvGetOptions,
  ): Promise<DenoKvEntryMaybe<T>> {
    const entry = await this.#kv.get<T>(encodeKvdexBridgeKey(key));
    if (!entry) {
      return { key, value: null, versionstamp: null };
    }
    return {
      key: decodeKvdexBridgeKey(entry.key),
      value: entry.value,
      versionstamp: entry.versionstamp ?? generateVersionstamp(),
    };
  }

  /**
   * Get multiple entries in parallel.
   *
   * kvdex's internal `kvGetMany` already batches in groups of 10, so the
   * parallel fan-out here is bounded.
   */
  getMany<T = unknown>(
    keys: DenoKvStrictKey[],
    _options?: DenoKvGetOptions,
  ): Promise<DenoKvEntryMaybe<T>[]> {
    return Promise.all(keys.map((key) => this.get<T>(key)));
  }

  // -------------------------------------------------------------------------
  // set / delete
  // -------------------------------------------------------------------------

  /**
   * Set a key-value pair. Returns a commit result with a versionstamp.
   */
  async set(
    key: DenoKvStrictKey,
    value: unknown,
    options?: DenoKvSetOptions,
  ): Promise<DenoKvCommitResult> {
    await this.#kv.set(encodeKvdexBridgeKey(key), value, { expireIn: options?.expireIn });
    return { ok: true as const, versionstamp: generateVersionstamp() };
  }

  /**
   * Delete a key.
   */
  async delete(key: DenoKvStrictKey): Promise<void> {
    await this.#kv.delete(encodeKvdexBridgeKey(key));
  }

  // -------------------------------------------------------------------------
  // list — streaming implementation with cursor
  // -------------------------------------------------------------------------

  /**
   * List entries matching a selector. Returns a `DenoKvListIterator` — an
   * async iterable iterator with a mutable `.cursor` property.
   *
   * ### Strategy
   *
   * - Wraps `WatchableKv.list()` in a streaming async generator.
   * - Restores native inclusive start around the exclusive `KvStore` range.
   * - Streams the adapter's global order in either direction.
   * - The `.cursor` property is updated as iteration progresses.
   */
  list<T = unknown>(
    selector: DenoKvListSelector,
    options?: DenoKvListOptions,
  ): DenoKvListIterator<T> {
    // deno-lint-ignore no-this-alias
    const bridge = this;
    const reverse = options?.reverse ?? false;
    const limit = options?.limit;
    const cursor = options?.cursor;

    // Extract and encode selector components so kvdex index keys are colon-free
    // and sort in exact Deno KV order across Redis/Garnet and memory backends.
    const prefix = 'prefix' in selector ? encodeKvdexBridgeKey(selector.prefix) : undefined;
    const start = 'start' in selector ? encodeKvdexBridgeKey(selector.start) : undefined;
    const end = 'end' in selector ? encodeKvdexBridgeKey(selector.end) : undefined;

    // Build KvListOptions for WatchableKv.list()
    const kvListOpts: KvListOptions = {
      prefix: (prefix ?? start ?? end)!,
      reverse,
    };

    if (start) kvListOpts.start = start;
    if (end) kvListOpts.end = end;

    // The adapter orders both directions. Omit its limit for cursor resumption,
    // since the cursor filter may skip entries before yielding a result.
    if (limit && !cursor) {
      kvListOpts.limit = limit;
    }

    // State shared between the generator and the iterator wrapper
    let currentCursor = cursor ?? '';

    /** Native selectors include start; KvStore excludes it. Merge that one entry in key order. */
    async function* entries(): AsyncGenerator<KvEntry<T>> {
      const withinPrefix = start && (!prefix ||
        (start.length > prefix.length && keyHasPrefix(start, prefix)));
      const withinEnd = start && (!end || compareKeys(start, end) < 0);
      if (!reverse && withinPrefix && withinEnd) {
        const first = await bridge.#kv.get<T>(start);
        if (first) yield first;
      }
      yield* bridge.#kv.list<T>(kvListOpts);
      if (reverse && withinPrefix && withinEnd) {
        const last = await bridge.#kv.get<T>(start);
        if (last) yield last;
      }
    }

    async function* generate(): AsyncGenerator<DenoKvEntryMaybe<T>> {
      let count = 0;

      if (reverse) {
        // When a cursor is active, entries at or after the cursor are
        // skipped (reverse iteration moves toward smaller keys).
        for await (const entry of entries()) {
          if (limit && count >= limit) break;

          const keyStr = JSON.stringify(entry.key);

          // Apply cursor filter if resuming
          if (cursor && keyStr >= cursor) continue;

          const mapped: DenoKvEntryMaybe<T> = {
            key: decodeKvdexBridgeKey(entry.key),
            value: entry.value,
            versionstamp: entry.versionstamp ?? generateVersionstamp(),
          };

          currentCursor = keyStr;
          yield mapped;
          count++;
          if (limit && count >= limit) return;
        }
      } else {
        // Forward streaming — yield entries as they come
        for await (const entry of entries()) {
          if (limit && count >= limit) break;

          const keyStr = JSON.stringify(entry.key);

          // Skip entries at or before cursor
          if (cursor && keyStr <= cursor) continue;

          const mapped: DenoKvEntryMaybe<T> = {
            key: decodeKvdexBridgeKey(entry.key),
            value: entry.value,
            versionstamp: entry.versionstamp ?? generateVersionstamp(),
          };

          currentCursor = keyStr;
          yield mapped;
          count++;
          if (limit && count >= limit) return;
        }
      }
    }

    // Wrap the generator so we can attach the `.cursor` property
    const gen = generate();
    const iterator: DenoKvListIterator<T> = {
      get cursor() {
        return currentCursor;
      },
      set cursor(value: string) {
        currentCursor = value;
      },
      next(): Promise<IteratorResult<DenoKvEntryMaybe<T>>> {
        return gen.next();
      },
      return(value?: unknown): Promise<IteratorResult<DenoKvEntryMaybe<T>>> {
        return gen.return(value as DenoKvEntryMaybe<T>);
      },
      throw(e?: unknown): Promise<IteratorResult<DenoKvEntryMaybe<T>>> {
        return gen.throw(e);
      },
      [Symbol.asyncIterator]() {
        return this;
      },
    };

    return iterator;
  }

  // -------------------------------------------------------------------------
  // atomic
  // -------------------------------------------------------------------------

  /**
   * Create an atomic operation builder. Buffers operations and delegates to
   * `WatchableKv.atomic()` on commit.
   */
  atomic(): DenoAtomicOperation {
    return new RedisAtomicOperation(this.#kv);
  }

  // -------------------------------------------------------------------------
  // watch — ReadableStream adapter
  // -------------------------------------------------------------------------

  /**
   * Watch keys for changes. Returns a `ReadableStream<DenoKvEntryMaybe[]>`
   * that emits the current values whenever any watched key changes.
   *
   * The acknowledged snapshot is applied directly. Change batches suppress
   * exact-equal stamps and read only their distinct affected keys, using the
   * adapter's batch read when available. Stored values determine the frame;
   * versionstamps and publication order never determine write order. Batches
   * whose stored state is unchanged do not produce a frame.
   *
   * Wrapped adapters may return a plain iterable without readiness and ignore
   * `initial`. If their first batch has no initial events, one full `getMany`
   * (or per-key reads when unavailable) seeds the frame before reconciliation.
   * This fallback observes current storage, not an acknowledged snapshot boundary;
   * a silent source produces no initial frame until its first batch arrives.
   * Later batches read only their affected keys and retain the other entries.
   *
   * kvdex's `createWatcher` reads from this stream via `.getReader()`.
   */
  watch<T = unknown>(
    keys: DenoKvStrictKey[],
    _options?: DenoKvWatchOptions,
  ): ReadableStream<DenoKvEntryMaybe<T>[]> {
    const abortController = new AbortController();
    const kv = this.#kv;
    const storageKeys = keys.map((key) => encodeKvdexBridgeKey(key));
    const storageKeyStrings = storageKeys.map((key) => keyToString(key));
    const iterator = kv.watch<T>(storageKeys, {
      initial: true,
      signal: abortController.signal,
    })[Symbol.asyncIterator]();
    const state = new Map<string, DenoKvEntryMaybe<T>>();
    // Keep delete stamps separately: kvdex's absent entry must expose null.
    const versions = new Map<string, string>();
    let initialized = false;
    let ended = false;

    return new ReadableStream<DenoKvEntryMaybe<T>[]>({
      async pull(controller) {
        try {
          // Suppressed replays do not produce an identical kvdex frame. Keep
          // pulling until state changes, the source ends, or cancellation wins.
          while (!ended) {
            const { value: events, done } = await iterator.next();
            if (ended) return;
            if (done) {
              ended = true;
              controller.close();
              return;
            }
            let changed = false;
            if (!initialized) {
              initialized = true;
              if (!events.some((event) => event.initial)) {
                const entries = kv.getMany
                  ? await kv.getMany<T>(storageKeys)
                  : await Promise.all(storageKeys.map((key) => kv.get<T>(key)));
                if (ended) return;
                for (let index = 0; index < keys.length; index++) {
                  const key = keys[index];
                  const entry = entries[index];
                  const keyString = storageKeyStrings[index];
                  state.set(keyString, {
                    key,
                    value: entry ? entry.value : null,
                    versionstamp: entry?.versionstamp ?? null,
                  } as DenoKvEntryMaybe<T>);
                  if (entry?.versionstamp != null) versions.set(keyString, entry.versionstamp);
                }
                // Even absent or unchanged keys constitute the initial full frame.
                changed = true;
              }
            }
            const affected = new Map<string, WatchEvent<T>>();
            for (const event of events) {
              const key = keyToString(event.key);
              if (event.initial) {
                // Subscription has already been acknowledged. Apply the
                // snapshot itself; reading again would move its boundary.
                state.set(key, {
                  key: decodeKvdexBridgeKey(event.key),
                  value: event.value,
                  versionstamp: event.type === 'delete' ? null : event.versionstamp,
                } as DenoKvEntryMaybe<T>);
                if (event.versionstamp !== null) versions.set(key, event.versionstamp);
                changed = true;
              } else if (event.versionstamp === null || event.versionstamp !== versions.get(key)) {
                affected.set(key, event);
              }
            }
            if (affected.size > 0) {
              // Neither Redis ULID order nor publication order is commit
              // order. Read each distinct affected key once, as one batch
              // when the adapter supports it; never apply change payloads.
              const changes = [...affected.values()];
              const changedKeys = changes.map((event) => event.key);
              const entries = kv.getMany
                ? await kv.getMany<T>(changedKeys)
                : await Promise.all(changedKeys.map((key) => kv.get<T>(key)));
              if (ended) return;
              for (let index = 0; index < changes.length; index++) {
                const event = changes[index];
                const key = keyToString(event.key);
                const entry = entries[index];
                const versionstamp = entry?.versionstamp ?? null;
                // Retain a delete's equality token even though kvdex's absent
                // entry must expose null. Present entries use stored stamps.
                const duplicateStamp = versionstamp ?? event.versionstamp;
                if (duplicateStamp !== null) versions.set(key, duplicateStamp);
                else versions.delete(key);
                const current = state.get(key);
                if (current && current.versionstamp === versionstamp) continue;
                state.set(key, {
                  key: decodeKvdexBridgeKey(event.key),
                  value: entry ? entry.value : null,
                  versionstamp,
                } as DenoKvEntryMaybe<T>);
                changed = true;
              }
            }
            if (!changed) continue;
            controller.enqueue(
              keys.map((key, index) =>
                state.get(storageKeyStrings[index]) ?? { key, value: null, versionstamp: null }
              ),
            );
            return;
          }
        } catch (error) {
          if (!ended) {
            ended = true;
            controller.error(error);
          }
        }
      },
      async cancel() {
        ended = true;
        abortController.abort();
        await iterator.return?.();
      },
    });
  }

  // -------------------------------------------------------------------------
  // close
  // -------------------------------------------------------------------------

  /**
   * Close the underlying KV connection.
   */
  async close(): Promise<void> {
    await this.#kv.close();
  }

  // -------------------------------------------------------------------------
  // enqueue / listenQueue — stubs
  // -------------------------------------------------------------------------

  /**
   * Stub — we use `@netscript/queue`, not kvdex's built-in queue system.
   */
  enqueue(
    _value: unknown,
    _options?: DenoKvEnqueueOptions,
  ): Promise<DenoKvCommitResult> {
    throw new Error(
      'Queue operations are not supported via the bridge — use @netscript/queue instead.',
    );
  }

  /**
   * No-op listener — kvdex only invokes this when user code explicitly calls
   * `collection.listenQueue()`. Since we never do, this resolves immediately.
   */
  async listenQueue(_handler: (value: unknown) => unknown): Promise<void> {
    // Intentional no-op
  }

  // -------------------------------------------------------------------------
  // Symbol.asyncDispose — required by KvStore contract
  // -------------------------------------------------------------------------

  /** Alias for {@linkcode close} — enables the `await using` pattern. */
  async [Symbol.asyncDispose](): Promise<void> {
    await this.close();
  }
}
