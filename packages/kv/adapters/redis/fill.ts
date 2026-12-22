/** Single-register Redis implementation of the optional store-clock fill port. @module */
import { Buffer } from 'node:buffer';
import { KvConnectionError } from '../../application/errors.ts';
import { ReadCacheUnavailable } from '../../src/read-cache/contract.ts';
import type { KvKey } from '../../types/common.ts';
import type { FillLimits, FillStore, OpenFill } from '../../types/fill.ts';
import { decodeEnvelope, encodeEnvelope } from './codec.ts';

// GET observes Redis expiry. PXAT ties both writes to the clock sampled at
// creation, even when a second reader has a different TTL or a delayed fill.
const OPEN = `
local record = redis.call('GET', KEYS[1])
if record then return record end
local time = redis.call('TIME')
local now = time[1] * 1000 + math.floor(time[2] / 1000)
local deadline = now + tonumber(ARGV[2])
local expires = now + tonumber(ARGV[3])
local marker = 'm' .. ARGV[1] .. ':' .. deadline .. ':' .. expires
redis.call('SET', KEYS[1], marker, 'PXAT', math.min(deadline, expires))
return marker
`;

const FILL = `
local record = redis.call('GET', KEYS[1])
if not record or string.sub(record, 1, 1) ~= 'm' then return 0 end
local generation, deadline, expires = string.match(record, '^m(%x+):(%d+):(%d+)$')
if generation ~= ARGV[1] then return 0 end
local time = redis.call('TIME')
local now = time[1] * 1000 + math.floor(time[2] / 1000)
if now >= tonumber(deadline) or now >= tonumber(expires) then return 0 end
redis.call('SET', KEYS[1], ARGV[2], 'PXAT', expires)
return 1
`;

// A UTF-8 namespace cannot encode a leading 0xff byte, even if the ordinary
// key has the same textual prefix and serialized tuple as a register.
const PREFIX = Buffer.from('\xffnetscript-fill-v1:', 'latin1');

// The cache has its own keyspace. Ordinary list/watch and legacy colon
// serialization must never see a marker or alias two distinct portable keys.
function register(namespace: string, key: KvKey): Buffer {
  const parts = key.map((part) => {
    if (part instanceof Uint8Array) return 'bytes:' + part.toHex();
    return typeof part + ':' + (Object.is(part, -0) ? '-0' : String(part));
  });
  return Buffer.concat([PREFIX, Buffer.from(JSON.stringify([namespace, ...parts]))]);
}

const MAX_OUTSTANDING = 4096;
const CACHE_COMMAND_MS = 1000;

const encoder = new TextEncoder();

async function sha1Hex(script: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-1', encoder.encode(script));
  return new Uint8Array(digest).toHex();
}

function isNoScriptError(error: unknown): boolean {
  return error instanceof Error && /^NOSCRIPT\b/.test(error.message);
}

let openShaValue: string | undefined;
let openShaPending: Promise<string> | undefined;
let fillShaValue: string | undefined;
let fillShaPending: Promise<string> | undefined;

function getOpenSha(): Promise<string> | string {
  if (openShaValue !== undefined) return openShaValue;
  openShaPending ??= sha1Hex(OPEN).then(
    (sha) => (openShaValue = sha),
    (error) => {
      openShaPending = undefined;
      throw error;
    },
  );
  return openShaPending;
}

function getFillSha(): Promise<string> | string {
  if (fillShaValue !== undefined) return fillShaValue;
  fillShaPending ??= sha1Hex(FILL).then(
    (sha) => (fillShaValue = sha),
    (error) => {
      fillShaPending = undefined;
      throw error;
    },
  );
  return fillShaPending;
}

/** Minimal Redis client subset required by `RedisFills`. */
export interface RedisFillClient {
  readonly status: string;
  readonly stream: { destroy(): void };
  evalsha(
    sha: string,
    numkeys: number,
    ...args: (string | number | Buffer)[]
  ): Promise<unknown>;
  eval(
    script: string,
    numkeys: number,
    ...args: (string | number | Buffer)[]
  ): Promise<unknown>;
  del(key: Buffer): Promise<unknown>;
}

/** Minimal connection provider accepted by `RedisFills`. */
export interface RedisFillConnection {
  ensureClient(): Promise<RedisFillClient>;
}

// Redis guarantees NOSCRIPT is returned before script execution, so falling
// back to EVAL strictly on NOSCRIPT preserves the no-replay transport contract.
async function evalCachedScript(
  client: RedisFillClient,
  signal: AbortSignal,
  script: string,
  sha: string,
  numkeys: number,
  ...args: (string | number | Buffer)[]
): Promise<unknown> {
  try {
    return await client.evalsha(sha, numkeys, ...args);
  } catch (error) {
    if (!isNoScriptError(error)) throw error;
    signal.throwIfAborted();
    return await client.eval(script, numkeys, ...args);
  }
}

/** Cache commands share a dedicated, lazy, non-replaying adapter connection. */
export class RedisFills implements FillStore {
  #outstanding = 0;
  readonly #waiting = new Set<PromiseWithResolvers<RedisFillClient>>();

  constructor(
    private readonly connection: RedisFillConnection,
    private readonly namespace: string,
  ) {}

  /** Open the current generation or return the value, without refreshing either. */
  async openFill<T>(key: KvKey, limits: FillLimits, signal: AbortSignal): Promise<OpenFill<T>> {
    const { loadMs, ttlMs } = limits;
    if (
      !Number.isSafeInteger(loadMs) || loadMs < 1 || loadMs > 30_000 ||
      !Number.isSafeInteger(ttlMs) || ttlMs < 1 || ttlMs > 86_400_000
    ) {
      throw new RangeError('Invalid cache lifetime');
    }
    const id = register(this.namespace, key);
    const token = crypto.getRandomValues(new Uint8Array(16)).toHex();
    const sha = await getOpenSha();
    const result = await this.#command(
      signal,
      (client) => evalCachedScript(client, signal, OPEN, sha, 1, id, token, loadMs, ttlMs),
    );
    if (typeof result === 'string') {
      if (/^m[0-9a-f]{32}:\d+:\d+$/.test(result)) {
        return { hit: false, generation: result.slice(1, 33) };
      }
      if (result.startsWith('v')) {
        const { value } = decodeEnvelope<{ value: T }>(result.slice(1));
        if (value != null) return { hit: true, value };
      }
    }
    throw new KvConnectionError('Invalid Redis cache register');
  }

  /** Atomically replace only the matching, live marker. */
  async fill<T>(key: KvKey, generation: string, value: T, signal: AbortSignal): Promise<boolean> {
    if (value == null) return false;
    const id = register(this.namespace, key);
    const payload = 'v' + encodeEnvelope({ value });
    const sha = await getFillSha();
    const result = await this.#command(
      signal,
      (client) => evalCachedScript(client, signal, FILL, sha, 1, id, generation, payload),
    );
    if (result !== 0 && result !== 1) throw new KvConnectionError('Unconfirmed Redis cache fill');
    return result === 1;
  }

  /** One DEL invalidates either state, including an unfilled marker. */
  async evict(key: KvKey, signal: AbortSignal): Promise<void> {
    const id = register(this.namespace, key);
    const result = await this.#command(signal, (client) => client.del(id));
    if (result !== 0 && result !== 1) {
      throw new KvConnectionError('Unconfirmed Redis cache eviction');
    }
  }

  async #command(
    signal: AbortSignal,
    dispatch: (client: RedisFillClient) => Promise<unknown>,
  ): Promise<unknown> {
    signal.throwIfAborted();
    if (this.#outstanding >= MAX_OUTSTANDING) {
      throw new ReadCacheUnavailable('capacity');
    }
    this.#outstanding++;
    try {
      const client = await this.#acquire(signal);
      signal.throwIfAborted();
      // A waiter abort cannot invalidate its peers. Retire the cache-only
      // socket at its independent transport deadline, then wait for the driver
      // to settle the actual command before releasing capacity.
      const timer = setTimeout(() => {
        if (client.status === 'ready') client.stream.destroy();
      }, CACHE_COMMAND_MS);
      try {
        return await dispatch(client);
      } finally {
        clearTimeout(timer);
      }
    } finally {
      this.#outstanding--;
    }
  }

  #connecting = false;

  async #acquire(signal: AbortSignal): Promise<RedisFillClient> {
    // One reaction per connection attempt, not one retained promise reaction
    // for every aborted caller during a prolonged disconnect.
    const waiter = Promise.withResolvers<RedisFillClient>();
    const abort = () => waiter.reject(signal.reason);
    this.#waiting.add(waiter);
    signal.addEventListener('abort', abort, { once: true });
    if (!this.#connecting) {
      this.#connecting = true;
      this.connection.ensureClient().then(
        (client) => {
          this.#connecting = false;
          for (const pending of this.#waiting) pending.resolve(client);
        },
        (error) => {
          this.#connecting = false;
          for (const pending of this.#waiting) pending.reject(error);
        },
      );
    }
    try {
      return await waiter.promise;
    } finally {
      signal.removeEventListener('abort', abort);
      this.#waiting.delete(waiter);
    }
  }
}
