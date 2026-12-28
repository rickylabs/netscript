/**
 * Redis connection lifecycle management for the `@netscript/kv` Redis adapter.
 *
 * Encapsulates client creation, retry logic (via `@std/async/retry`), and
 * subscriber management. Extracted from `redis.adapter.ts` so that the adapter
 * class can focus on KV semantics (CRUD, watch, atomic) rather than connection
 * plumbing.
 *
 * @module
 */

import { retry } from '@std/async/retry';
import { createPackageLogger } from '@netscript/logger';
import { maskRedisUrl } from '../../application/auto-detect.ts';
import { KvClosedError, KvConnectionError } from '../../application/errors.ts';
import { toErrorMessage } from './serialization.ts';
import { REDIS_COMMAND_TIMEOUT_MS, REDIS_CONNECT_TIMEOUT_MS, REDIS_KEEPALIVE_MS } from './types.ts';
import { Redis, type RedisOptions } from 'ioredis';

const logger = createPackageLogger('kv');

/**
 * Retry configuration shared by both client and subscriber connections.
 *
 * - **3 attempts** covers transient container startup delays.
 * - **500 ms → 5 s** exponential backoff with jitter prevents thundering herd.
 */
const RETRY_OPTIONS = {
  maxAttempts: 3,
  minTimeout: 500,
  maxTimeout: 5_000,
  jitter: 1,
} as const;

// A late connection was never installed. QUIT is best effort: it can fail
// or hang if the transport changed after ready. Always cancel native reconnect.
function discardLate(client: Redis): void {
  if (client.status === 'ready') void client.quit().catch(() => {});
  if (client.status !== 'end') client.disconnect();
}

// Close a connected client cleanly, falling back to disconnect() when QUIT
// fails (for example during a Smart Client Handoff pause with offline queue off).
async function closeClientSafely(client: Redis): Promise<void> {
  if (client.status === 'ready') {
    try {
      await client.quit();
    } catch {
      client.disconnect();
    }
    return;
  }
  client.disconnect();
}

const IOREDIS_RECONNECT_ATTEMPTS = 5;
const IOREDIS_RECONNECT_MAX_DELAY_MS = 1_000;

/**
 * Manages the lifecycle of ioredis client and subscriber connections for the
 * Redis KV adapter.
 *
 * The manager owns two independent Redis connections:
 *
 * 1. **Primary client** — used for all CRUD, SCAN, and MULTI/EXEC operations.
 * 2. **Subscriber** — a dedicated connection that isolates pub/sub lifecycle,
 *    recovery, and RESP2/Garnet subscribe-mode compatibility from ordinary
 *    commands.
 *
 * Both connections use `@std/async/retry` to handle transient failures common
 * in containerized environments (Aspire, Docker Compose) where Redis/Garnet
 * may not be ready at adapter startup.
 *
 * @example
 * ```ts
 * const mgr = new RedisConnectionManager("redis://localhost:6379", {});
 * const client = await mgr.ensureClient();
 * await client.set("key", "value");
 * await mgr.close();
 * ```
 */
export class RedisConnectionManager {
  private client: Redis | null = null;
  private subscriber: Redis | null = null;
  private clientPromise: Promise<Redis> | null = null;
  private subscriberPromise: Promise<Redis> | null = null;
  private closed = false;
  private readonly closing = new AbortController();

  /**
   * @param url     - Redis connection URL.
   * @param options - Additional ioredis client options.
   * @param role - Isolate cache commands from ordinary KV retry policy.
   */
  constructor(
    private readonly url: string,
    private readonly options: RedisOptions,
    private readonly role: 'ordinary' | 'cache' = 'ordinary',
  ) {}

  // ---------------------------------------------------------------------------
  // Public API
  // ---------------------------------------------------------------------------

  /**
   * Resolve the primary Redis client, connecting on first access.
   *
   * Concurrent callers share the same connection promise so that only one
   * physical connection is established.
   *
   * @returns Connected Redis client.
   * @throws {KvClosedError} If the manager has been closed.
   */
  async ensureClient(): Promise<Redis> {
    if (this.closed) {
      throw new KvClosedError('RedisKvAdapter is closed.');
    }

    if (this.client?.status === 'end') {
      this.client = null;
      this.clientPromise = null;
    }

    if (this.client) {
      return this.client;
    }

    if (!this.clientPromise) {
      this.clientPromise = this.connect().then((client) => {
        if (this.closed) {
          discardLate(client);
          throw new KvClosedError('RedisKvAdapter is closed.');
        }
        this.client = client;
        return client;
      }).catch((error: unknown) => {
        this.clientPromise = null;
        throw error;
      });
    }

    const client = await this.clientPromise;
    if (this.closed) throw new KvClosedError('RedisKvAdapter is closed.');
    return client;
  }

  /**
   * Resolve the dedicated subscriber client, connecting on first access.
   *
   * A dedicated ioredis instance isolates pub/sub subscription lifecycle and
   * recovery from ordinary commands and remains compatible with RESP2 servers.
   *
   * @param signal - Cancel pending connection/retry work.
   * @returns Connected Redis subscriber client.
   */
  async ensureSubscriber(signal?: AbortSignal): Promise<Redis> {
    if (this.closed) {
      throw new KvClosedError('RedisKvAdapter is closed.');
    }
    signal?.throwIfAborted();
    if (this.subscriber?.status === 'end') {
      this.subscriber = null;
      this.subscriberPromise = null;
    }
    if (this.subscriber) {
      return this.subscriber;
    }

    const connectionSignal = signal
      ? AbortSignal.any([signal, this.closing.signal])
      : this.closing.signal;
    this.subscriberPromise ??= retry(
      () => this.connectSubscriberOnce(connectionSignal),
      { ...RETRY_OPTIONS, signal: connectionSignal },
    ).then((subscriber) => {
      if (this.closed) {
        discardLate(subscriber);
        throw new KvClosedError('RedisKvAdapter is closed.');
      }
      if (connectionSignal.aborted) {
        subscriber.disconnect();
        throw connectionSignal.reason;
      }
      this.subscriber = subscriber;
      return subscriber;
    }).catch((error: unknown) => {
      this.subscriberPromise = null;
      throw error;
    });
    const subscriber = await this.subscriberPromise;
    if (this.closed) throw new KvClosedError('RedisKvAdapter is closed.');
    return subscriber;
  }

  /**
   * Gracefully close both the primary and subscriber connections.
   *
   * Safe to call multiple times — subsequent calls are no-ops.
   */
  async close(): Promise<void> {
    if (this.closed) {
      return;
    }

    this.closed = true;
    this.closing.abort(new KvClosedError('RedisKvAdapter is closed.'));

    const subscriber = this.subscriber;
    this.subscriber = null;
    if (subscriber) {
      await closeClientSafely(subscriber);
    }

    const client = this.client;
    this.client = null;
    if (client) {
      if (this.role === 'cache') {
        // There is no safe QUIT round trip on a stalled command socket.
        if (client.status === 'ready') client.stream.destroy();
        client.disconnect();
      } else {
        await closeClientSafely(client);
      }
    }
  }

  /**
   * Whether the manager has been closed.
   */
  get isClosed(): boolean {
    return this.closed;
  }

  // ---------------------------------------------------------------------------
  // Private — Connection Establishment
  // ---------------------------------------------------------------------------

  /**
   * Connect the primary Redis client with automatic retry.
   *
   * Wraps {@linkcode connectOnce} with `@std/async/retry` to handle transient
   * connection failures.
   *
   * @returns Connected Redis client.
   */
  private async connect(): Promise<Redis> {
    try {
      return await retry(() => this.connectOnce(), {
        ...RETRY_OPTIONS,
        signal: this.closing.signal,
      });
    } catch (error) {
      if (this.closed) throw this.closing.signal.reason;
      const connectionError = new KvConnectionError(
        `RedisKvAdapter could not connect to ${
          maskRedisUrl(this.url)
        } after ${RETRY_OPTIONS.maxAttempts} attempts: ${toErrorMessage(error)}`,
        { cause: error },
      );
      logger.error('Redis KV adapter connection failed', {
        url: maskRedisUrl(this.url),
        error: connectionError.message,
      });
      throw connectionError;
    }
  }

  /**
   * Attempt a single primary client connection.
   *
   * @returns Connected Redis client.
   * @throws {KvConnectionError} When the connection attempt fails.
   */
  private async connectOnce(): Promise<Redis> {
    const { signal } = this.closing;
    signal.throwIfAborted();
    const client = new Redis(this.url, this.createRedisOptions());
    // Bound a stalled handshake as well as the TCP connect itself. Cache
    // callers detach independently while this shared attempt is still alive.
    const handshake = this.role === 'cache'
      ? setTimeout(() => client.disconnect(), REDIS_CONNECT_TIMEOUT_MS)
      : undefined;
    // A ready client awaiting acknowledgement is quit by ensureClient exactly once.
    const abort = () => {
      if (client.status !== 'ready') client.disconnect();
    };

    try {
      await new Promise<void>((resolve, reject) => {
        signal.addEventListener('abort', abort, { once: true });
        client.once('end', () => reject(new KvClosedError('Redis connection ended.')));
        client.once('ready', () => resolve());
        client.once('error', (error: Error) => reject(error));
      });
    } catch (error: unknown) {
      client.disconnect();
      throw new KvConnectionError(
        `Failed to connect RedisKvAdapter to ${maskRedisUrl(this.url)}: ${toErrorMessage(error)}`,
        { cause: error },
      );
    } finally {
      clearTimeout(handshake);
      signal.removeEventListener('abort', abort);
    }

    logger.info('Connected Redis KV adapter', { url: maskRedisUrl(this.url) });

    client.on('error', (error: Error) => {
      logger.error('Redis KV client reported an error', { error: error.message });
    });

    return client;
  }

  /**
   * Attempt a single subscriber connection.
   *
   * @returns Connected Redis subscriber.
   * @throws {KvConnectionError} When the connection attempt fails.
   */
  private async connectSubscriberOnce(signal: AbortSignal): Promise<Redis> {
    signal.throwIfAborted();
    const subscriber = new Redis(this.url, {
      ...this.createRedisOptions('subscriber'),
      // The lease owner restores only channels that still have consumers, then
      // rereads their state after acknowledgement. Stale commands cannot replay.
      autoResubscribe: false,
      autoResendUnfulfilledCommands: false,
    });

    try {
      await new Promise<void>((resolve, reject) => {
        const cleanup = (): void => {
          subscriber.off('ready', onReady);
          subscriber.off('error', onError);
          signal.removeEventListener('abort', onAbort);
        };
        const onReady = (): void => {
          cleanup();
          resolve();
        };
        const onError = (error: Error): void => {
          cleanup();
          reject(error);
        };
        const onAbort = (): void => {
          // A native connection may already be ready while its acknowledgement
          // is in flight. Send QUIT once, then guarantee the socket is closed.
          discardLate(subscriber);
          cleanup();
          reject(signal.reason);
        };
        subscriber.once('ready', onReady);
        subscriber.once('error', onError);
        signal.addEventListener('abort', onAbort, { once: true });
        if (signal.aborted) onAbort();
      });
    } catch (error: unknown) {
      subscriber.disconnect();
      if (signal.aborted) throw signal.reason;
      throw new KvConnectionError(
        `Failed to connect RedisKvAdapter subscriber to ${maskRedisUrl(this.url)}: ${
          toErrorMessage(error)
        }`,
        { cause: error },
      );
    }

    subscriber.on('error', (error: Error) => {
      logger.error('Redis KV subscriber reported an error', { error: error.message });
    });

    logger.debug('Connected Redis KV subscriber', { url: maskRedisUrl(this.url) });
    return subscriber;
  }

  // ---------------------------------------------------------------------------
  // Private — Configuration
  // ---------------------------------------------------------------------------

  /**
   * Build the ioredis options object used by both clients.
   *
   * @returns Normalized Redis client options.
   */
  private createRedisOptions(kind: 'primary' | 'subscriber' = 'primary'): RedisOptions {
    const defaultClientInfoTag = this.role === 'cache'
      ? 'netscript-kv-cache'
      : kind === 'subscriber'
      ? 'netscript-kv-sub'
      : 'netscript-kv';
    const options: RedisOptions = {
      connectTimeout: REDIS_CONNECT_TIMEOUT_MS,
      commandTimeout: REDIS_COMMAND_TIMEOUT_MS,
      keepAlive: REDIS_KEEPALIVE_MS,
      lazyConnect: false,
      maxRetriesPerRequest: 3,
      clientInfoTag: defaultClientInfoTag,
      ...(this.role === 'cache' ? { maintNotifications: 'disabled' as const } : {}),
      ...this.options,
      // These are adapter guarantees rather than caller preferences: commands
      // must never disappear into an offline queue, unfulfilled MULTI/EXEC
      // commands must never resend unguarded without their WATCH, readiness
      // must be proven, reply shapes must stay RESP2-compatible even on RESP3
      // connections, and reconnect attempts must be bounded without disabling
      // recovery.
      enableOfflineQueue: false,
      enableReadyCheck: true,
      autoResendUnfulfilledCommands: false,
      replyMapping: 'legacy',
      retryStrategy: (attempt) =>
        attempt <= IOREDIS_RECONNECT_ATTEMPTS
          ? Math.min(attempt * 100, IOREDIS_RECONNECT_MAX_DELAY_MS)
          : null,
    };

    if (this.url.startsWith('rediss://') && !options.tls) {
      options.tls = { rejectUnauthorized: false };
      logger.warn('Using rediss:// with rejectUnauthorized=false for Redis KV adapter', {
        url: maskRedisUrl(this.url),
      });
    }

    if (this.role === 'cache') {
      // Each failed socket ends and flushes its queue. A subsequent acquire
      // reconnects lazily. A command timer alone leaves the wire queue intact.
      return {
        ...options,
        lazyConnect: false,
        commandTimeout: undefined,
        socketTimeout: undefined,
        autoResendUnfulfilledCommands: false,
        enableAutoPipelining: false,
        maxRetriesPerRequest: 0,
        reconnectOnError: null,
        retryStrategy: null,
        disconnectTimeout: 50,
      };
    }
    return options;
  }
}
