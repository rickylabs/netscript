import {
  type DbCacheGenerationStore,
  encodeMonotonicWatermark,
  type RedisEvalClient,
} from './db-invalidation-core.ts';

/**
 * Atomic Redis / Garnet Lua script comparing fixed-width 16-char lowercase hex watermarks
 * lexicographically so 64-bit PostgreSQL LSNs never lose precision in Lua 5.1 IEEE-754 doubles.
 */
const ADVANCE_WATERMARK_LUA = [
  "local cur = redis.call('GET', KEYS[2])",
  'if cur and cur >= ARGV[1] then',
  "  local gen = tonumber(redis.call('GET', KEYS[1]) or '0')",
  '  return {0, gen, cur}',
  'end',
  "local nextGen = redis.call('INCR', KEYS[1])",
  "redis.call('SET', KEYS[2], ARGV[1])",
  'local ttl = tonumber(ARGV[2])',
  'if ttl and ttl > 0 then',
  "  redis.call('EXPIRE', KEYS[1], ttl)",
  "  redis.call('EXPIRE', KEYS[2], ttl)",
  'end',
  'return {1, nextGen, ARGV[1]}',
].join('\n');

/**
 * Create an in-memory monotonic {@link DbCacheGenerationStore} for single-process execution
 * and unit testing.
 *
 * @returns In-memory generation and watermark store.
 * @example
 * ```ts
 * import { createMemoryDbCacheGenerationStore } from '@netscript/sdk/cache/db-invalidation';
 * const store = createMemoryDbCacheGenerationStore();
 * ```
 */
export function createMemoryDbCacheGenerationStore(): DbCacheGenerationStore {
  const generations = new Map<string, number>();
  const watermarks = new Map<string, string>();

  return {
    getGeneration(prefix: string): Promise<number> {
      return Promise.resolve(generations.get(prefix) ?? 0);
    },
    getGenerations(prefixes: readonly string[]): Promise<readonly number[]> {
      return Promise.resolve(prefixes.map((p) => generations.get(p) ?? 0));
    },
    getWatermark(prefix: string): Promise<string | null> {
      return Promise.resolve(watermarks.get(prefix) ?? null);
    },
    advance(prefix: string, rawWatermark: string): Promise<
      Readonly<{
        readonly advanced: boolean;
        readonly generation: number;
        readonly watermark: string;
      }>
    > {
      const incoming = encodeMonotonicWatermark(rawWatermark);
      const current = watermarks.get(prefix);
      if (current !== undefined && current >= incoming) {
        return Promise.resolve(Object.freeze({
          advanced: false,
          generation: generations.get(prefix) ?? 0,
          watermark: current,
        }));
      }
      const nextGen = (generations.get(prefix) ?? 0) + 1;
      generations.set(prefix, nextGen);
      watermarks.set(prefix, incoming);
      return Promise.resolve(Object.freeze({
        advanced: true,
        generation: nextGen,
        watermark: incoming,
      }));
    },
  };
}

/**
 * Create a Redis/Garnet-backed monotonic {@link DbCacheGenerationStore} using an atomic Lua
 * script comparing fixed-width 16-char lowercase hex watermarks without importing `ioredis`.
 *
 * @param options Structural `RedisEvalClient`, optional key namespace prefix, and optional TTL in seconds.
 * @returns Shared Redis/Garnet {@link DbCacheGenerationStore}.
 * @example
 * ```ts
 * import { createRedisDbCacheGenerationStore, type RedisEvalClient } from '@netscript/sdk/cache/db-invalidation';
 * declare const client: RedisEvalClient;
 * const store = createRedisDbCacheGenerationStore({ client, namespace: 'ns:cache' });
 * ```
 */
export function createRedisDbCacheGenerationStore(
  options: Readonly<{
    readonly client: RedisEvalClient;
    readonly namespace?: string;
    readonly ttlSeconds?: number;
  }>,
): DbCacheGenerationStore {
  const namespace = options.namespace?.trim() || 'ns:dbcache';
  const ttlSeconds = options.ttlSeconds ?? 0;
  if (!Number.isInteger(ttlSeconds) || ttlSeconds < 0) {
    throw new RangeError('Redis DB cache generation ttlSeconds must be a non-negative integer.');
  }

  const genKey = (prefix: string): string => `${namespace}:gen:${prefix}`;
  const wmKey = (prefix: string): string => `${namespace}:wm:${prefix}`;

  const parseGen = (raw: string | null): number => {
    if (raw === null || raw === '') return 0;
    const parsed = Number.parseInt(raw, 10);
    return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : 0;
  };

  return {
    async getGeneration(prefix: string): Promise<number> {
      return parseGen(await options.client.get(genKey(prefix)));
    },
    async getGenerations(prefixes: readonly string[]): Promise<readonly number[]> {
      if (prefixes.length === 0) return Object.freeze([]);
      const keys = prefixes.map(genKey);
      if (typeof options.client.mget === 'function') {
        const values = await options.client.mget(...keys);
        return Object.freeze(values.map(parseGen));
      }
      const values = await Promise.all(keys.map((k) => options.client.get(k)));
      return Object.freeze(values.map(parseGen));
    },
    async getWatermark(prefix: string): Promise<string | null> {
      return await options.client.get(wmKey(prefix));
    },
    async advance(prefix: string, rawWatermark: string): Promise<
      Readonly<{
        readonly advanced: boolean;
        readonly generation: number;
        readonly watermark: string;
      }>
    > {
      const encoded = encodeMonotonicWatermark(rawWatermark);
      const reply = await options.client.eval(
        ADVANCE_WATERMARK_LUA,
        2,
        genKey(prefix),
        wmKey(prefix),
        encoded,
        String(ttlSeconds),
      );
      if (!Array.isArray(reply) || reply.length < 3) {
        throw new Error('Unexpected Redis Lua reply while advancing DB cache generation.');
      }
      const advanced = Number(reply[0]) === 1;
      const generation = Number(reply[1]);
      const watermark = String(reply[2]);
      if (!Number.isSafeInteger(generation) || generation < 0) {
        throw new Error('Invalid Redis DB cache generation counter returned by Lua script.');
      }
      return Object.freeze({ advanced, generation, watermark });
    },
  };
}
