import { Redis } from 'ioredis';
import type { RedisDelayedClient } from './redis-transport-delayed.ts';
import type {
  RedisClaimedMessageResult,
  RedisPendingMessageResult,
  RedisStreamReadGroupResult,
  RedisTransportSubscriptionRecord,
} from './redis-transport-subscription.ts';

/** Structural Redis Streams client used by `NetScriptRedisTransport`. */
export interface RedisStreamClient extends RedisDelayedClient {
  /** Create an independent client for subscription reads. */
  duplicate(): RedisStreamClient;
  /** Close the Redis client connection. */
  quit(): Promise<unknown>;
  /** Force-close the underlying socket if a graceful QUIT hangs or rejects. */
  disconnect?(): void;
  /** Add a serialized message envelope to a Redis Stream. */
  xadd(key: string, ...args: (string | number)[]): Promise<unknown>;
  /** Acknowledge one Redis Stream message. */
  xack(streamKey: string, group: string, messageId: string): Promise<unknown>;
  /** Run an XGROUP command used to create consumer groups. */
  xgroup(
    command: 'CREATE',
    streamKey: string,
    group: string,
    id: string,
    mkstream: 'MKSTREAM',
  ): Promise<unknown>;
  /** Read messages for the configured consumer group. */
  xreadgroup(
    groupCommand: 'GROUP',
    group: string,
    consumer: string,
    countCommand: 'COUNT',
    count: number,
    blockCommand: 'BLOCK',
    blockMs: number,
    streamsCommand: 'STREAMS',
    ...keysAndIds: string[]
  ): Promise<RedisStreamReadGroupResult | null>;
  /** Read pending message metadata for recovery. */
  xpending(
    streamKey: string,
    group: string,
    start: string,
    end: string,
    count: number,
  ): Promise<RedisPendingMessageResult>;
  /** Claim one idle pending message for this consumer. */
  xclaim(
    streamKey: string,
    group: string,
    consumer: string,
    minIdleMs: number,
    messageId: string,
  ): Promise<RedisClaimedMessageResult>;
}

/** Redis client factory for tests and custom connection policies. */
export type RedisStreamClientFactory = (
  connection: RedisConnectionOptions,
) => RedisStreamClient;

/** Transport logger hook; no global console usage in framework code. */
export interface RedisTransportLogger {
  /** Record diagnostic transport details. */
  debug(message: string, metadata?: Readonly<Record<string, unknown>>): void;
  /** Record recoverable transport warnings. */
  warn(message: string, metadata?: Readonly<Record<string, unknown>>): void;
  /** Record transport errors. */
  error(message: string, metadata?: Readonly<Record<string, unknown>>): void;
}

/** Redis connection options accepted by the default ioredis factory. */
export type RedisConnectionOptions = Readonly<{
  host?: string;
  port?: number;
  username?: string;
  password?: string;
  db?: number;
  protocol?: 2 | 3;
  tls?: Readonly<{
    rejectUnauthorized?: boolean;
    ca?: string | readonly string[];
    servername?: string;
  }>;
}>;

export type ResolvedRedisTransportOptions = Readonly<{
  id: string;
  redis?: RedisStreamClient;
  connection?: RedisConnectionOptions;
  createRedis: RedisStreamClientFactory;
  keyPrefix: string;
  consumerGroup: string;
  consumerName: string;
  autoCreateGroup: boolean;
  batchSize: number;
  blockTimeoutMs: number;
  maxStreamLength: number;
  approximateMaxLen: boolean;
  delayedPollIntervalMs: number;
  delayedSetKey: string;
  pendingClaimIntervalMs: number;
  minIdleTimeMs: number;
  logger?: RedisTransportLogger;
  now: () => Date;
}>;

export type RedisTransportInputOptions = Readonly<{
  id?: string;
  redis?: RedisStreamClient;
  connection?: RedisConnectionOptions;
  createRedis?: RedisStreamClientFactory;
  keyPrefix?: string;
  consumerGroup?: string;
  consumerName?: string;
  autoCreateGroup?: boolean;
  batchSize?: number;
  blockTimeoutMs?: number;
  maxStreamLength?: number;
  approximateMaxLen?: boolean;
  delayedPollIntervalMs?: number;
  delayedSetKey?: string;
  pendingClaimIntervalMs?: number;
  minIdleTimeMs?: number;
  logger?: RedisTransportLogger;
  now?: () => Date;
}>;

export function resolveRedisTransportOptions(
  options: RedisTransportInputOptions,
): ResolvedRedisTransportOptions {
  const blockTimeoutMs = options.blockTimeoutMs ?? 5000;
  return Object.freeze({
    id: options.id ?? 'redis-saga-transport',
    redis: options.redis,
    connection: options.connection,
    createRedis: options.createRedis ??
      ((connection) => createDefaultRedisClient(connection, blockTimeoutMs)),
    keyPrefix: options.keyPrefix ?? 'saga-bus:',
    consumerGroup: options.consumerGroup ?? 'saga-processor',
    consumerName: options.consumerName ?? `consumer-${crypto.randomUUID()}`,
    autoCreateGroup: options.autoCreateGroup ?? true,
    batchSize: options.batchSize ?? 10,
    blockTimeoutMs,
    maxStreamLength: options.maxStreamLength ?? 0,
    approximateMaxLen: options.approximateMaxLen ?? true,
    delayedPollIntervalMs: options.delayedPollIntervalMs ?? 1000,
    delayedSetKey: options.delayedSetKey ?? 'saga-bus:delayed',
    pendingClaimIntervalMs: options.pendingClaimIntervalMs ?? 30000,
    minIdleTimeMs: options.minIdleTimeMs ?? 60000,
    logger: options.logger,
    now: options.now ?? (() => new Date()),
  });
}

export function redisStreamKey(keyPrefix: string, topic: string): string {
  return `${keyPrefix}stream:${topic}`;
}

export async function addRedisStreamMessage(
  redis: RedisStreamClient,
  streamKey: string,
  envelope: string,
  options: ResolvedRedisTransportOptions,
): Promise<void> {
  await redis.xadd(...redisXaddArgs(streamKey, envelope, options));
}

export function redisXaddArgs(
  streamKey: string,
  envelope: string,
  options: ResolvedRedisTransportOptions,
): [key: string, ...args: (string | number)[]] {
  if (options.maxStreamLength <= 0) {
    return [streamKey, '*', 'data', envelope];
  }
  if (options.approximateMaxLen) {
    return [streamKey, 'MAXLEN', '~', options.maxStreamLength, '*', 'data', envelope];
  }
  return [streamKey, 'MAXLEN', options.maxStreamLength, '*', 'data', envelope];
}

export async function ensureRedisGroup(
  redis: RedisStreamClient,
  record: RedisTransportSubscriptionRecord,
  options: ResolvedRedisTransportOptions,
): Promise<void> {
  if (!options.autoCreateGroup) return;
  try {
    await redis.xgroup('CREATE', record.streamKey, options.consumerGroup, '0', 'MKSTREAM');
  } catch (error) {
    if (!isBusyGroupError(error)) throw error;
  }
}

export function readRedisGroupMessages(
  redis: RedisStreamClient,
  subscriptions: readonly RedisTransportSubscriptionRecord[],
  options: ResolvedRedisTransportOptions,
): Promise<RedisStreamReadGroupResult | null> {
  const streams = subscriptions.map((item) => item.streamKey);
  return redis.xreadgroup(
    'GROUP',
    options.consumerGroup,
    options.consumerName,
    'COUNT',
    options.batchSize,
    'BLOCK',
    options.blockTimeoutMs,
    'STREAMS',
    ...streams,
    ...streams.map(() => '>'),
  );
}

export async function acknowledgeRedisStreamMessage(
  redis: RedisStreamClient,
  streamKey: string,
  messageId: string,
  options: ResolvedRedisTransportOptions,
): Promise<void> {
  await redis.xack(streamKey, options.consumerGroup, messageId);
}

export async function claimRedisPendingMessages(
  redis: RedisStreamClient,
  records: readonly RedisTransportSubscriptionRecord[],
  options: ResolvedRedisTransportOptions,
  processMessage: (
    record: RedisTransportSubscriptionRecord,
    messageId: string,
    fields: readonly string[],
  ) => Promise<void>,
): Promise<void> {
  await Promise.all(
    records.map((record) => claimRedisPendingFor(redis, record, options, processMessage)),
  );
}

export async function claimRedisPendingFor(
  redis: RedisStreamClient,
  record: RedisTransportSubscriptionRecord,
  options: ResolvedRedisTransportOptions,
  processMessage: (
    record: RedisTransportSubscriptionRecord,
    messageId: string,
    fields: readonly string[],
  ) => Promise<void>,
): Promise<void> {
  try {
    const pending = await redis.xpending(
      record.streamKey,
      options.consumerGroup,
      '-',
      '+',
      options.batchSize,
    );
    await Promise.all(
      pending.map((entry) => claimRedisPendingEntry(redis, record, entry, options, processMessage)),
    );
  } catch (error) {
    options.logger?.error('Redis saga transport pending-claim error.', { error });
  }
}

export async function claimRedisPendingEntry(
  redis: RedisStreamClient,
  record: RedisTransportSubscriptionRecord,
  entry: RedisPendingMessageResult[number],
  options: ResolvedRedisTransportOptions,
  processMessage: (
    record: RedisTransportSubscriptionRecord,
    messageId: string,
    fields: readonly string[],
  ) => Promise<void>,
): Promise<void> {
  const [messageId, , idleMs] = entry;
  if (idleMs < options.minIdleTimeMs) return;

  const claimed = await redis.xclaim(
    record.streamKey,
    options.consumerGroup,
    options.consumerName,
    options.minIdleTimeMs,
    messageId,
  );
  await Promise.all(
    claimed.map(([claimedId, fields]) => processMessage(record, claimedId, fields)),
  );
}

/** Build normalized ioredis options for the default Redis Streams client. */
export function buildDefaultRedisClientOptions(
  connection: RedisConnectionOptions,
  blockTimeoutMs = 5000,
): {
  host?: string;
  port?: number;
  username?: string;
  password?: string;
  db?: number;
  protocol?: 2 | 3;
  tls?: { rejectUnauthorized?: boolean; ca?: string | string[]; servername?: string };
  replyMapping: 'legacy';
  clientInfoTag: string;
  blockingTimeout: number;
} {
  return {
    host: connection.host,
    port: connection.port,
    username: connection.username,
    password: connection.password,
    db: connection.db,
    protocol: connection.protocol,
    tls: connection.tls
      ? {
        rejectUnauthorized: connection.tls.rejectUnauthorized,
        ca: connection.tls.ca === undefined
          ? undefined
          : typeof connection.tls.ca === 'string'
          ? connection.tls.ca
          : [...connection.tls.ca],
        servername: connection.tls.servername,
      }
      : undefined,
    replyMapping: 'legacy',
    clientInfoTag: 'netscript-sagas-streams',
    blockingTimeout: Math.max(2_000, blockTimeoutMs + 2_000),
  };
}

/** Close a Redis client with a bounded QUIT deadline, falling back to disconnect(). */
export async function closeRedisClientBounded(
  client: { quit(): Promise<unknown>; disconnect?(): void } | undefined,
  timeoutMs = 2_000,
): Promise<void> {
  if (!client) return;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let timedOut = false;
  try {
    await Promise.race([
      client.quit(),
      new Promise<void>((resolve) => {
        timer = setTimeout(() => {
          timedOut = true;
          resolve();
        }, timeoutMs);
      }),
    ]);
  } catch {
    client.disconnect?.();
    return;
  } finally {
    clearTimeout(timer);
  }
  if (timedOut) {
    client.disconnect?.();
  }
}

/** Await a blocking read loop up to a deadline, forcing disconnect on half-open sockets. */
export async function awaitReadLoopBounded(
  readLoop: Promise<void> | undefined,
  blockingClient: { disconnect?(): void } | undefined,
  timeoutMs: number,
): Promise<void> {
  if (!readLoop) return;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let timedOut = false;
  try {
    await Promise.race([
      readLoop,
      new Promise<void>((resolve) => {
        timer = setTimeout(() => {
          timedOut = true;
          resolve();
        }, timeoutMs);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
  if (timedOut) {
    blockingClient?.disconnect?.();
    // Swallow any late teardown rejection after forcing disconnect.
    let drainTimer: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.race([
        readLoop.catch(() => {}),
        new Promise<void>((resolve) => {
          drainTimer = setTimeout(resolve, 250);
        }),
      ]);
    } finally {
      clearTimeout(drainTimer);
    }
  }
}

function createDefaultRedisClient(
  connection: RedisConnectionOptions,
  blockTimeoutMs = 5000,
): RedisStreamClient {
  return adaptRedisStreamClient(
    new Redis(buildDefaultRedisClientOptions(connection, blockTimeoutMs)),
  );
}

function adaptRedisStreamClient(redis: Redis): RedisStreamClient {
  return {
    duplicate: () => adaptRedisStreamClient(redis.duplicate()),
    quit: () => redis.quit(),
    disconnect: () => redis.disconnect(),
    xadd: (key, ...args) => redis.xadd(key, ...args),
    xack: (streamKey, group, messageId) => redis.xack(streamKey, group, messageId),
    xgroup: (command, streamKey, group, id, mkstream) =>
      redis.xgroup(command, streamKey, group, id, mkstream),
    xreadgroup: async (
      groupCommand,
      group,
      consumer,
      countCommand,
      count,
      blockCommand,
      blockMs,
      streamsCommand,
      ...keysAndIds
    ) => {
      const result: unknown = await redis.call(
        'XREADGROUP',
        groupCommand,
        group,
        consumer,
        countCommand,
        count,
        blockCommand,
        blockMs,
        streamsCommand,
        ...keysAndIds,
      );
      if (result === null || isRedisStreamReadGroupResult(result)) return result;
      throw new TypeError('Redis XREADGROUP returned an invalid response.');
    },
    xpending: async (streamKey, group, start, end, count) => {
      const result: unknown = await redis.xpending(streamKey, group, start, end, count);
      if (isRedisPendingMessageResult(result)) return result;
      throw new TypeError('Redis XPENDING returned an invalid response.');
    },
    xclaim: async (streamKey, group, consumer, minIdleMs, messageId) => {
      const result: unknown = await redis.xclaim(
        streamKey,
        group,
        consumer,
        minIdleMs,
        messageId,
      );
      if (isRedisClaimedMessageResult(result)) return result;
      throw new TypeError('Redis XCLAIM returned an invalid response.');
    },
    zadd: (key, score, member) => redis.zadd(key, score, member),
    zrangebyscore: (key, min, max) => redis.zrangebyscore(key, min, max),
    zrem: (key, member) => redis.zrem(key, member),
  };
}

function isRedisStreamMessages(
  value: unknown,
): value is readonly (readonly [string, readonly string[]])[] {
  return Array.isArray(value) &&
    value.every((message: unknown) =>
      Array.isArray(message) && typeof message[0] === 'string' && Array.isArray(message[1]) &&
      message[1].every((field: unknown) => typeof field === 'string')
    );
}

function isRedisStreamReadGroupResult(value: unknown): value is RedisStreamReadGroupResult {
  return Array.isArray(value) &&
    value.every((stream: unknown) =>
      Array.isArray(stream) && typeof stream[0] === 'string' && isRedisStreamMessages(stream[1])
    );
}

function isRedisPendingMessageResult(value: unknown): value is RedisPendingMessageResult {
  return Array.isArray(value) &&
    value.every((entry: unknown) =>
      Array.isArray(entry) && entry.length >= 4 && typeof entry[0] === 'string' &&
      typeof entry[1] === 'string' && typeof entry[2] === 'number' && typeof entry[3] === 'number'
    );
}

function isRedisClaimedMessageResult(value: unknown): value is RedisClaimedMessageResult {
  return Array.isArray(value) &&
    value.every((entry: unknown) =>
      Array.isArray(entry) && typeof entry[0] === 'string' && Array.isArray(entry[1]) &&
      entry[1].every((field: unknown) => typeof field === 'string')
    );
}

function isBusyGroupError(error: unknown): boolean {
  return error instanceof Error && error.message.includes('BUSYGROUP');
}
