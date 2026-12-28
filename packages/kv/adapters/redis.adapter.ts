/**
 * Redis-backed `WatchableKv` implementation.
 *
 * Connection lifecycle, key serialization, and shared constants are extracted
 * into focused submodules under `./redis/`:
 *
 * - `redis/types.ts` — constants, `StoredValue`, `RedisKvOptions`
 * - `redis/serialization.ts` — `keyToRedisKey`, `redisKeyToKey`
 * - `redis/connection.ts` — `RedisConnectionManager` (retry, pub/sub)
 *
 * This module contains the adapter class itself, focused on KV semantics:
 * CRUD, list (SCAN), atomic transactions, and watch/watchPrefix.
 *
 * @module
 */

import { delay } from '@std/async/delay';
import { createWatchHandle } from '../application/watch-handle.ts';
import { KvConnectionError, KvError } from '../application/errors.ts';
import { createPackageLogger } from '@netscript/logger';
import { readKvRuntimeEnv } from '../application/_runtime-env.ts';
import { combineAtomicValue } from '../application/atomic-combine.ts';
import { generateVersionstamp, keyHasPrefix, keyToString } from '../application/keys.ts';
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

import {
  decodeEnvelope,
  encodeEnvelope,
  encodeStoredValue,
  encodeWatchSet,
  type WatchMessage,
} from './redis/codec.ts';
import type { WindowKv } from '../quota.ts';
import { openReservation } from './redis/fixed-window.ts';
import { RedisFills } from './redis/fill.ts';
import type { FillStore } from '../types/fill.ts';
import { RedisConnectionManager } from './redis/connection.ts';
import {
  execRedisAtomic,
  isRedisHandoffQueueError,
  unwatchRedisSafely,
} from './redis/atomic-result.ts';
import { listEntries, scanEntries } from './redis/list-entries.ts';
import { keyToRedisKey } from './redis/serialization.ts';
import { WatchBatchQueue } from './redis/watch-batch-queue.ts';
import { WatchSubscriptions } from './redis/watch-subscriptions.ts';
import { watchFixedKeys } from './redis/watch-fixed-keys.ts';
import {
  DEFAULT_REDIS_NAMESPACE,
  DEFAULT_REDIS_URL,
  REDIS_ATOMIC_HANDOFF_BASE_DELAY_MS,
  REDIS_ATOMIC_MAX_ATTEMPTS,
  REDIS_MGET_BATCH_SIZE,
  type StoredValue,
  WATCH_CHANNEL_SUFFIX,
} from './redis/types.ts';

export type { RedisKvOptions } from './redis/types.ts';

const logger = createPackageLogger('kv');

/** A change to publish on the watch channel once its write has committed. */
type WatchChange =
  | { key: KvKey; type: 'set'; stored: string }
  | { key: KvKey; type: 'delete'; value: null };

type CombineMutation = Extract<AtomicMutation, { type: 'sum' | 'min' | 'max' }>;

function isCombineMutation(mutation: AtomicMutation): mutation is CombineMutation {
  return mutation.type === 'sum' || mutation.type === 'min' || mutation.type === 'max';
}

/**
 * Distributed Redis adapter for `@netscript/kv`.
 *
 * Provides a full `WatchableKv` implementation backed by Redis (or
 * Garnet). Connection management is delegated to
 * {@linkcode RedisConnectionManager}; key serialization lives in
 * `redis/serialization.ts`.
 *
 * @example
 * ```ts
 * import { RedisKvAdapter } from '@netscript/kv/redis';
 *
 * const kv = new RedisKvAdapter({ url: 'redis://localhost:6379' });
 * await kv.set(['users', '123'], { name: 'Ada' });
 * ```
 *
 * @example Explicit resource management (Deno 2.3+)
 * ```ts
 * await using kv = new RedisKvAdapter();
 * await kv.set(['key'], 'value');
 * // Automatically closed when scope exits
 * ```
 */
export class RedisKvAdapter implements WatchableKv {
  private readonly connection: RedisConnectionManager;
  private readonly cacheConnection: RedisConnectionManager;
  private readonly namespace: string;
  private readonly subscriptions: WatchSubscriptions<WatchMessage>;
  /** Open a store-clock cache generation or read its value. */
  readonly openFill: FillStore['openFill'];
  /** Publish only into a matching live cache generation. */
  readonly fill: FillStore['fill'];
  /** Remove a cache register, including an unfilled marker. */
  readonly evict: FillStore['evict'];

  private atomicTail: Promise<void> = Promise.resolve();

  /**
   * Whether this adapter publishes changes and accepts watch subscriptions.
   */
  readonly supportsWatch: boolean;

  /**
   * Open a Redis adapter (Redis 6.2+ or Garnet with `--lua`) with store-clock
   * quota reservations. Probe Lua execution and expiry inspection once
   * (`PEXPIRETIME` on Redis 7+/Garnet, or bracketed `PTTL` + `SET ... PXAT` on
   * Redis 6.2) and disable command replay even when the caller opts into
   * reconnection. The caller owns the returned adapter and must close it.
   */
  static async openFixedWindow(
    config: import('./redis/types.ts').RedisKvOptions = {},
  ): Promise<RedisKvAdapter & WindowKv> {
    const commandTimeout = config.options?.commandTimeout ?? 1000;
    if (
      typeof commandTimeout !== 'number' || !Number.isInteger(commandTimeout) ||
      commandTimeout < 1 || commandTimeout > 2_147_483_647
    ) {
      throw new RangeError('Redis quota commandTimeout must be a positive timer duration');
    }
    const kv = new RedisKvAdapter({
      ...config,
      options: {
        // Quota reservations enforce strict command deadlines; disable Smart
        // Client Handoff timeout relaxation unless the caller opted in.
        maintNotifications: 'disabled',
        ...config.options,
        // The capability probe waits for ready before it can issue the first command.
        lazyConnect: false,
        commandTimeout,
        maxRetriesPerRequest: 0,
        reconnectOnError: null,
      },
    });
    try {
      const reserveFixedWindow = await openReservation(kv.connection, kv.namespace, commandTimeout);
      return Object.assign(kv, { reserveFixedWindow });
    } catch (error) {
      await kv.close();
      throw error;
    }
  }

  /**
   * Create a Redis-backed adapter.
   *
   * @param config - Redis connection configuration
   */
  constructor(config: import('./redis/types.ts').RedisKvOptions = {}) {
    const url = config.url ??
      readKvRuntimeEnv('REDIS_URI') ??
      readKvRuntimeEnv('GARNET_URI') ??
      DEFAULT_REDIS_URL;
    this.namespace = config.namespace ?? DEFAULT_REDIS_NAMESPACE;
    this.supportsWatch = config.watch !== false;
    if (
      !this.supportsWatch && (
        !this.namespace.trim() || this.namespace === DEFAULT_REDIS_NAMESPACE ||
        this.namespace.startsWith(`${DEFAULT_REDIS_NAMESPACE}:`)
      )
    ) {
      throw new TypeError('Redis watch: false requires a dedicated non-default namespace');
    }
    const options = (config.options as import('ioredis').RedisOptions | undefined) ?? {};
    this.connection = new RedisConnectionManager(url, options);
    this.cacheConnection = new RedisConnectionManager(url, options, 'cache');
    const fills = new RedisFills(this.cacheConnection, this.namespace);
    this.openFill = fills.openFill.bind(fills);
    this.fill = fills.fill.bind(fills);
    this.evict = fills.evict.bind(fills);
    this.subscriptions = new WatchSubscriptions(
      (signal) => this.connection.ensureSubscriber(signal),
      (message) => this.parseWatchMessage(message),
    );
  }

  // ---------------------------------------------------------------------------
  // CRUD Operations
  // ---------------------------------------------------------------------------

  /**
   * Read a value by key.
   *
   * @param key - Key to resolve
   * @returns Stored entry or `null`
   */
  async get<T = unknown>(key: KvKey): Promise<KvEntry<T> | null> {
    const client = await this.connection.ensureClient();
    const data = await client.get(keyToRedisKey(key, this.namespace));

    if (data === null) {
      return null;
    }

    const stored = this.decodeStored<T>(data);
    return { key, value: stored.value, versionstamp: stored.versionstamp };
  }

  /**
   * Store a value.
   *
   * @param key - Key to write
   * @param value - Value to store
   * @param options - Optional TTL settings
   */
  async set(key: KvKey, value: unknown, options?: KvSetOptions): Promise<void> {
    const client = await this.connection.ensureClient();
    const redisKey = keyToRedisKey(key, this.namespace);
    const versionstamp = generateVersionstamp();
    const stored = encodeStoredValue(value, versionstamp);

    if (options?.expireIn) {
      await client.psetex(redisKey, options.expireIn, stored);
    } else {
      await client.set(redisKey, stored);
    }

    if (this.supportsWatch) await this.publishChanges([{ key, type: 'set', stored }], versionstamp);
  }

  /**
   * Delete a value by key.
   *
   * @param key - Key to remove
   */
  async delete(key: KvKey): Promise<void> {
    const client = await this.connection.ensureClient();
    await client.del(keyToRedisKey(key, this.namespace));
    if (this.supportsWatch) {
      await this.publishChanges([{ key, type: 'delete', value: null }], generateVersionstamp());
    }
  }

  /**
   * Check whether a key exists.
   *
   * @param key - Key to inspect
   * @returns `true` when the key exists
   */
  async has(key: KvKey): Promise<boolean> {
    const client = await this.connection.ensureClient();
    return (await client.exists(keyToRedisKey(key, this.namespace))) === 1;
  }

  // ---------------------------------------------------------------------------
  // Batch Read
  // ---------------------------------------------------------------------------

  /**
   * Batch-read multiple keys in a single `MGET` round-trip.
   *
   * Returns an array whose indices correspond 1-to-1 with the input `keys`.
   * Missing or expired keys are returned as `null`.
   *
   * For large key sets the call is internally sub-batched at
   * {@linkcode REDIS_MGET_BATCH_SIZE} to bound per-call memory usage.
   *
   * @param keys - Array of keys to retrieve
   * @returns Array of entries (or `null`), same length and order as `keys`
   */
  async getMany<T = unknown>(keys: KvKey[]): Promise<(KvEntry<T> | null)[]> {
    if (keys.length === 0) return [];

    const client = await this.connection.ensureClient();
    const redisKeys = keys.map((k) => keyToRedisKey(k, this.namespace));
    const results: (KvEntry<T> | null)[] = new Array(keys.length);

    // Sub-batch MGET to keep per-call payload bounded.
    for (let offset = 0; offset < redisKeys.length; offset += REDIS_MGET_BATCH_SIZE) {
      const batchEnd = Math.min(offset + REDIS_MGET_BATCH_SIZE, redisKeys.length);
      const batchKeys = redisKeys.slice(offset, batchEnd);
      const values = await client.mget(...batchKeys);

      for (let i = 0; i < batchKeys.length; i++) {
        const data = values[i];
        const idx = offset + i;
        if (data === null) {
          results[idx] = null;
          continue;
        }
        const stored = this.decodeStored<T>(data);
        results[idx] = { key: keys[idx], value: stored.value, versionstamp: stored.versionstamp };
      }
    }

    return results;
  }

  // ---------------------------------------------------------------------------
  // List (SCAN + MGET)
  // ---------------------------------------------------------------------------

  /**
   * List globally ordered entries with exclusive bounds and bounded key selection memory.
   *
   * Each output window scans the keyspace before fetching selected values. See the
   * package README for the repeated-scan cost of large or unlimited iterations.
   *
   * @param options - Selector and pagination options
   * @returns Async iterable of matching entries
   */
  async *list<T = unknown>(options: KvListOptions): AsyncIterable<KvEntry<T>> {
    const client = await this.connection.ensureClient();
    yield* listEntries<T>(client, this.namespace, options);
  }

  /** Watch discovery needs one unordered SCAN pass, regardless of prefix cardinality. */
  private async *scanPrefix<T>(prefix: KvKey): AsyncIterable<KvEntry<T>> {
    const client = await this.connection.ensureClient();
    yield* scanEntries<T>(client, this.namespace, prefix);
  }

  // ---------------------------------------------------------------------------
  // Atomic Transactions
  // ---------------------------------------------------------------------------

  /**
   * Execute an optimistic-concurrency Redis transaction.
   *
   * @param checks - Version checks that must succeed
   * @param mutations - Mutations to apply
   * @returns Atomic operation result
   */
  async atomic(
    checks: AtomicCheck[],
    mutations: AtomicMutation[],
  ): Promise<AtomicResult> {
    const previous = this.atomicTail;
    const next = Promise.withResolvers<void>();
    this.atomicTail = next.promise;
    await previous;

    try {
      return await this.executeAtomic(checks, mutations);
    } finally {
      next.resolve();
    }
  }

  /**
   * Commit optimistically, retrying while only a concurrent write to a
   * watched key prevented `EXEC`.
   *
   * A retry re-runs the checks, so a commit whose check key changed still
   * fails; a retry only rescues commits that conflicted on a `sum`/`min`/`max`
   * operand, which Deno KV never reports as a failure.
   */
  private async executeAtomic(
    checks: AtomicCheck[],
    mutations: AtomicMutation[],
  ): Promise<AtomicResult> {
    const client = await this.connection.ensureClient();

    for (let attempt = 1; attempt <= REDIS_ATOMIC_MAX_ATTEMPTS; attempt++) {
      const outcome = await this.tryCommit(client, checks, mutations);
      if (outcome === 'handoff') {
        if (attempt < REDIS_ATOMIC_MAX_ATTEMPTS) {
          await delay(REDIS_ATOMIC_HANDOFF_BASE_DELAY_MS * attempt);
        }
        continue;
      }
      if (outcome !== 'conflict') {
        return outcome;
      }
    }

    logger.warn('Redis atomic commit kept conflicting with concurrent writes', {
      attempts: REDIS_ATOMIC_MAX_ATTEMPTS,
    });
    return { ok: false };
  }

  /**
   * One optimistic attempt: `WATCH` every key the commit reads, verify the
   * checks and read the combine operands in one `MGET`, then `EXEC` every
   * write under a single versionstamp.
   *
   * @returns The commit result, or `'conflict'` when a watched key changed
   *   before `EXEC`.
   */
  private async tryCommit(
    client: import('ioredis').Redis,
    checks: AtomicCheck[],
    mutations: AtomicMutation[],
  ): Promise<AtomicResult | 'conflict' | 'handoff'> {
    const readKeys = [
      ...new Set([
        ...checks.map((check) => keyToRedisKey(check.key, this.namespace)),
        ...mutations.filter(isCombineMutation).map((mutation) =>
          keyToRedisKey(mutation.key, this.namespace)
        ),
      ]),
    ];

    if (readKeys.length > 0) {
      try {
        await client.watch(...readKeys);
      } catch (error: unknown) {
        if (isRedisHandoffQueueError(error)) return 'handoff';
        throw error;
      }
    }

    try {
      const current = await this.readStored(client, readKeys);
      for (const check of checks) {
        const stored = current.get(keyToRedisKey(check.key, this.namespace));
        if ((stored?.versionstamp ?? null) !== check.versionstamp) {
          await client.unwatch();
          return { ok: false };
        }
      }

      const versionstamp = generateVersionstamp();
      const multi = client.multi();
      const changes = this.queueMutations(multi, mutations, current, versionstamp);

      const execOutcome = await execRedisAtomic(multi, mutations.length);
      if (execOutcome === 'conflict' || execOutcome === 'handoff') return execOutcome;

      if (changes) await this.publishChanges(changes, versionstamp);
      return { ok: true, versionstamp };
    } catch (error: unknown) {
      await unwatchRedisSafely(
        client,
        () => logger.warn('Redis atomic cleanup failed after an operation failure'),
      );
      if (isRedisHandoffQueueError(error)) return 'handoff';
      throw error;
    }
  }

  /**
   * Read stored envelopes for the given Redis keys in one `MGET`.
   *
   * @param client - Command client
   * @param redisKeys - Keys to read; bounded by the size of one commit
   * @returns Envelope per key, `null` when absent
   */
  private async readStored(
    client: import('ioredis').Redis,
    redisKeys: string[],
  ): Promise<Map<string, StoredValue | null>> {
    const stored = new Map<string, StoredValue | null>();
    if (redisKeys.length === 0) {
      return stored;
    }

    const values = await client.mget(...redisKeys);
    redisKeys.forEach((redisKey, index) => {
      const data = values[index];
      stored.set(redisKey, data === null ? null : this.decodeStored(data));
    });
    return stored;
  }

  /**
   * Queue every mutation of a commit on `multi` under one versionstamp.
   *
   * `sum`/`min`/`max` combine with the value stored before the commit, or
   * with the value an earlier mutation of the same commit wrote.
   *
   * @returns The changes to publish once the commit succeeds
   */
  private queueMutations(
    multi: import('ioredis').ChainableCommander,
    mutations: AtomicMutation[],
    current: ReadonlyMap<string, StoredValue | null>,
    versionstamp: string,
  ): WatchChange[] | undefined {
    const written = new Map<string, unknown>();
    const changes: WatchChange[] | undefined = this.supportsWatch ? [] : undefined;

    for (const mutation of mutations) {
      const redisKey = keyToRedisKey(mutation.key, this.namespace);

      if (mutation.type === 'delete') {
        multi.del(redisKey);
        written.set(redisKey, undefined);
        changes?.push({ key: mutation.key, type: 'delete', value: null });
        continue;
      }

      const value = mutation.type === 'set' ? mutation.value : combineAtomicValue(
        mutation.type,
        written.has(redisKey) ? written.get(redisKey) : current.get(redisKey)?.value,
        mutation.value,
      );
      const stored = encodeStoredValue(value, versionstamp);
      if (mutation.type === 'set' && mutation.expireIn) {
        multi.psetex(redisKey, mutation.expireIn, stored);
      } else {
        multi.set(redisKey, stored);
      }
      written.set(redisKey, value);
      changes?.push({ key: mutation.key, type: 'set', stored });
    }

    return changes;
  }

  // ---------------------------------------------------------------------------
  // Lifecycle
  // ---------------------------------------------------------------------------

  /**
   * Close the Redis clients owned by the adapter.
   */
  async close(): Promise<void> {
    this.subscriptions.close();
    await Promise.all([this.cacheConnection.close(), this.connection.close()]);
  }

  /**
   * Enable `await using` explicit resource management.
   *
   * @returns Result of {@linkcode close}
   */
  [Symbol.asyncDispose](): Promise<void> {
    return this.close();
  }

  // ---------------------------------------------------------------------------
  // Watch — Fixed Keys
  // ---------------------------------------------------------------------------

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
    this.requireWatch();
    return createWatchHandle((ready) =>
      watchFixedKeys<T>(keys, options, ready, {
        channel: this.getWatchChannel(),
        subscriptions: this.subscriptions,
        getMany: (keys) => this.getMany<T>(keys),
      })
    );
  }

  // ---------------------------------------------------------------------------
  // Watch — Prefix
  // ---------------------------------------------------------------------------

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
    this.requireWatch();
    if (options?.signal?.aborted) return;
    const channel = this.getWatchChannel();
    const pollInterval = options?.pollInterval ?? 1000;
    const knownVersions = new Map<string, string>();

    const queue = new WatchBatchQueue<WatchEvent<T>>();
    // Keys that have a queued notification while a scan runs. The queue delivers them, because a
    // scan result next to an older notification would move the consumer backwards.
    let queuedKeys: Set<string> | undefined = new Set();
    const messageHandler = (data: WatchMessage): void => {
      if (!keyHasPrefix(data.key, prefix)) return;
      const versionstamp = data.versionstamp ?? generateVersionstamp();
      queuedKeys?.add(keyToString(data.key));
      queue.push({
        key: data.key,
        timestamp: new Date(data.timestamp),
        type: data.type,
        value: data.value as T | null,
        versionstamp,
      });
    };
    let release: () => Promise<void>;
    try {
      release = await this.subscriptions.acquire(channel, messageHandler, {
        error: (error) => queue.fail(error),
        signal: options?.signal,
      });
    } catch (error) {
      if (options?.signal?.aborted) return;
      throw error;
    }
    try {
      if (!options?.skipInitial) ready();
      for await (const entry of this.scanPrefix<T>(prefix)) {
        const keyStr = keyToString(entry.key);
        const versionstamp = entry.versionstamp ?? generateVersionstamp();
        if (queuedKeys.has(keyStr)) continue;
        knownVersions.set(keyStr, versionstamp);
        if (!options?.skipInitial) {
          yield {
            key: entry.key,
            timestamp: new Date(),
            type: 'set',
            value: entry.value,
            versionstamp,
          };
        }
      }
      // skipInitial suppresses the baseline only, never a subscribed change.
      if (options?.skipInitial) {
        for (const key of queuedKeys) knownVersions.delete(key);
        // Not earlier: a write that the scan records before its notification
        // arrives belongs to the baseline and is never delivered as a change.
        ready();
      }
      queuedKeys = undefined;
      let nextScanAt = Date.now() + pollInterval;
      while (!options?.signal?.aborted) {
        const poll = new AbortController();
        const timeout = setTimeout(() => poll.abort(), Math.max(0, nextScanAt - Date.now()));
        let events: WatchEvent<T>[];
        try {
          const signal = options?.signal
            ? AbortSignal.any([options.signal, poll.signal])
            : poll.signal;
          // Discovery bounds the empty wait, not the debounce or queued events.
          // Drain notifications before scanning so a queued delete is not
          // first synthesized by the scan and then delivered a second time.
          events = await queue.next(options?.debounce, options?.signal, signal);
        } finally {
          clearTimeout(timeout);
        }
        for (const event of events) {
          if (options?.signal?.aborted) break;
          const keyStr = keyToString(event.key);
          if (knownVersions.get(keyStr) === event.versionstamp) continue;
          if (event.type === 'delete') knownVersions.delete(keyStr);
          else knownVersions.set(keyStr, event.versionstamp!);
          yield event;
        }

        if (options?.signal?.aborted) {
          break;
        }
        if (Date.now() < nextScanAt) continue;

        const seenKeys = new Set<string>();

        await this.subscriptions.waitForRecovery(options?.signal);
        queuedKeys = new Set(queue.pending.map((event) => keyToString(event.key)));
        for await (const entry of this.scanPrefix<T>(prefix)) {
          const keyStr = keyToString(entry.key);
          const versionstamp = entry.versionstamp ?? generateVersionstamp();
          seenKeys.add(keyStr);
          if (queuedKeys.has(keyStr)) continue;

          const existingVersion = knownVersions.get(keyStr);
          if (existingVersion === versionstamp) {
            continue;
          }

          knownVersions.set(keyStr, versionstamp);
          yield {
            key: entry.key,
            timestamp: new Date(),
            type: 'set',
            value: entry.value,
            versionstamp,
          };
        }

        for (const keyStr of [...knownVersions.keys()]) {
          if (seenKeys.has(keyStr) || queuedKeys.has(keyStr)) {
            continue;
          }

          knownVersions.delete(keyStr);
          yield {
            key: JSON.parse(keyStr) as KvKey,
            timestamp: new Date(),
            type: 'delete',
            value: null,
            versionstamp: null,
          };
        }
        queuedKeys = undefined;
        nextScanAt = Date.now() + pollInterval;
      }
    } catch (error) {
      if (options?.signal?.aborted) return;
      throw error instanceof KvError ? error : new KvConnectionError(
        'Redis prefix watch failed.',
        { cause: error },
      );
    } finally {
      await release();
    }
  }

  // ---------------------------------------------------------------------------
  // Private Helpers
  // ---------------------------------------------------------------------------

  private requireWatch(): void {
    if (!this.supportsWatch) throw new KvError('Redis watch is disabled for this cache namespace');
  }

  /**
   * Get the pub/sub channel used for watch notifications.
   *
   * @returns Watch channel name
   */
  private getWatchChannel(): string {
    return `${this.namespace}:${WATCH_CHANNEL_SUFFIX}`;
  }

  /**
   * Publish watch notifications for committed writes in one pipeline.
   *
   * @param changes - Committed changes, in commit order
   * @param versionstamp - Versionstamp of the commit
   */
  private async publishChanges(
    changes: readonly WatchChange[],
    versionstamp: string,
  ): Promise<void> {
    try {
      const client = await this.connection.ensureClient();
      const pipeline = client.pipeline();
      const timestamp = Date.now();
      for (const change of changes) {
        const message = change.type === 'set'
          ? encodeWatchSet(change.key, change.stored, timestamp)
          : encodeEnvelope({ ...change, timestamp, versionstamp });
        pipeline.publish(this.getWatchChannel(), message);
      }
      await pipeline.exec();
    } catch {
      logger.warn('Redis KV write committed but watch publication is unconfirmed');
    }
  }

  /**
   * Parse a watch-channel message.
   *
   * @param message - Raw pub/sub payload
   * @returns The decoded message, or `null` when malformed
   */
  private parseWatchMessage<T>(message: string): WatchMessage<T> | null {
    try {
      return decodeEnvelope<WatchMessage<T>>(message);
    } catch {
      logger.warn('Ignoring malformed Redis watch message');
      return null;
    }
  }

  /**
   * Decode a stored envelope, tolerating values written without one.
   *
   * @param data - Raw Redis value
   * @returns The envelope; legacy raw (non-JSON) values get a fresh versionstamp
   * @throws {TypeError} When the envelope's bigint metadata is malformed
   */
  private decodeStored<T = unknown>(data: string): StoredValue<T> {
    try {
      return decodeEnvelope<StoredValue<T>>(data);
    } catch (error: unknown) {
      if (!(error instanceof SyntaxError)) {
        throw error;
      }
      return { value: data as T, versionstamp: generateVersionstamp() };
    }
  }
}
