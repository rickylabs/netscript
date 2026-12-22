/** Private Redis fixed-window counters, disjoint from watchable KV entries. @module */
import { abortable } from '@std/async';
import type { KvKey, Reservation, WindowKv } from '../../quota.ts';

/** Minimal Redis client subset required by fixed-window quota reservations. */
export interface RedisQuotaClient {
  call(command: string, ...args: (string | number)[]): Promise<unknown>;
  eval(script: string, numkeys: number, ...args: (string | number)[]): Promise<unknown>;
}

/** Minimal connection provider accepted by `openReservation`. */
export interface RedisQuotaConnection {
  ensureClient(): Promise<RedisQuotaClient>;
}

// Validate everything before the only write. Lua's default number-to-string
// conversion rounds large safe integers, so format both decimal arguments.
const RESERVE_PEXPIRETIME = `
local clock = redis.call('TIME')
local now = tonumber(clock[1]) * 1000 + math.floor(tonumber(clock[2]) / 1000)
local window = tonumber(ARGV[2])
local reset = (math.floor(now / window) + 1) * window
if now < 0 or reset <= now or reset > 9007199254740991 then
  return redis.error_reply('Invalid quota clock')
end
local raw = redis.call('GET', KEYS[1])
local expiry = redis.call('PEXPIRETIME', KEYS[1])
local count = 0
if raw then
  if #raw > 16 or not string.match(raw, '^[1-9]%d*$') then
    return redis.error_reply('Invalid quota counter')
  end
  count = tonumber(raw)
  if count > 9007199254740991 then
    return redis.error_reply('Unsafe quota counter')
  end
  if expiry ~= reset then
    if expiry == -2 then
      local later = redis.call('TIME')
      local after = tonumber(later[1]) * 1000 + math.floor(tonumber(later[2]) / 1000)
      if after >= reset then
        now = after
        reset = (math.floor(now / window) + 1) * window
        if reset <= now or reset > 9007199254740991 then
          return redis.error_reply('Invalid quota clock')
        end
        count = 0
      elseif now == reset - window then
        count = 0
      else
        return redis.error_reply('Invalid quota expiry')
      end
    -- Redis can still expose the previous key in the exact millisecond of expiry.
    elseif expiry == now and expiry == reset - window then
      count = 0
    else
      return redis.error_reply('Invalid quota expiry')
    end
  end
elseif expiry ~= -2 then
  return redis.error_reply('Inconsistent quota state')
end
if count >= tonumber(ARGV[1]) then return {0, now, reset} end
redis.call('SET', KEYS[1], string.format('%.0f', count + 1), 'PXAT', string.format('%.0f', reset))
return {1, now, reset}
`;

// Redis 6.2 fallback using PTTL bracketed by two TIME reads when PEXPIRETIME is unavailable.
const RESERVE_PTTL = `
local clock = redis.call('TIME')
local now = tonumber(clock[1]) * 1000 + math.floor(tonumber(clock[2]) / 1000)
local window = tonumber(ARGV[2])
local reset = (math.floor(now / window) + 1) * window
if now < 0 or reset <= now or reset > 9007199254740991 then
  return redis.error_reply('Invalid quota clock')
end
local raw = redis.call('GET', KEYS[1])
local pttl = redis.call('PTTL', KEYS[1])
local later = redis.call('TIME')
local after = tonumber(later[1]) * 1000 + math.floor(tonumber(later[2]) / 1000)
local count = 0
if raw then
  if #raw > 16 or not string.match(raw, '^[1-9]%d*$') then
    return redis.error_reply('Invalid quota counter')
  end
  count = tonumber(raw)
  if count > 9007199254740991 then
    return redis.error_reply('Unsafe quota counter')
  end
  if pttl == -2 then
    if after >= reset then
      now = after
      reset = (math.floor(now / window) + 1) * window
      if reset <= now or reset > 9007199254740991 then
        return redis.error_reply('Invalid quota clock')
      end
      count = 0
    elseif now == reset - window then
      count = 0
    else
      return redis.error_reply('Invalid quota expiry')
    end
  elseif pttl < 0 then
    return redis.error_reply('Invalid quota expiry')
  elseif pttl > reset - now or pttl < reset - after then
    -- Redis can still expose the previous key in the exact millisecond of expiry (PTTL == 0).
    if pttl ~= 0 or now ~= reset - window then
      return redis.error_reply('Invalid quota expiry')
    end
    count = 0
  end
elseif pttl ~= -2 then
  return redis.error_reply('Inconsistent quota state')
end
if count >= tonumber(ARGV[1]) then return {0, now, reset} end
redis.call('SET', KEYS[1], string.format('%.0f', count + 1), 'PXAT', string.format('%.0f', reset))
return {1, now, reset}
`;

// Probe Lua execution, expiry inspection, and SET ... PXAT in a single round trip so
// stores without Lua (e.g. Garnet without --lua), servers without PXAT (Redis < 6.2),
// or ACL-restricted PEXPIRETIME fail honestly at open time.
const PROBE = `
local ok, expiry = pcall(redis.call, 'PEXPIRETIME', KEYS[1])
if ok then
  if expiry ~= -2 then return redis.error_reply('Invalid expiry probe') end
  return 1
end
local msg = type(expiry) == 'table' and expiry.err or tostring(expiry)
if not string.find(string.lower(msg), 'unknown', 1, true) then
  return redis.error_reply(msg)
end
local pttl = redis.call('PTTL', KEYS[1])
if pttl ~= -2 then return redis.error_reply('Invalid expiry probe') end
redis.call('SET', KEYS[1], '1', 'XX', 'PXAT', 1)
return 0
`;

const encoder = new TextEncoder();
const PREFIX = '__netscript_quota_v1:';

function field(part: Deno.KvKeyPart): string {
  if (part instanceof Uint8Array) {
    if (!part.length || part.length > 256) throw new TypeError('Invalid quota key');
    return 'b' + part.byteLength + ':' + part.toHex();
  }
  if (typeof part === 'number' && !Number.isFinite(part)) throw new TypeError('Invalid quota key');
  const value = Object.is(part, -0) ? '-0' : String(part);
  if (
    !['string', 'bigint', 'boolean', 'number'].includes(typeof part) ||
    !value || value.length > 256 || !value.isWellFormed()
  ) {
    throw new TypeError('Invalid quota key');
  }
  const length = encoder.encode(value).length;
  if (length > 256) throw new RangeError('Quota field exceeds 256 bytes');
  return typeof part + length + ':' + value;
}

/** Encode typed tuple boundaries independently of the legacy colon-joined KV codec. */
export function fixedWindowKey(namespace: string, key: KvKey, windowMs: number): string {
  if (!Array.isArray(key) || !key.length) throw new TypeError('Empty quota key');
  return PREFIX + windowMs + ':' + field(namespace) + Array.from(key, field).join('');
}

/** Probe Lua and expiry inspection before exposing the port. No per-command fallback or replay. */
export async function openReservation(
  connection: RedisQuotaConnection,
  namespace: string,
  commandTimeout: number,
): Promise<WindowKv['reserveFixedWindow']> {
  field(namespace);
  const client = await connection.ensureClient();
  const mode = await client.call('EVAL', PROBE, 1, PREFIX + crypto.randomUUID());
  if (mode !== 1 && mode !== 0) {
    throw new TypeError('Redis Lua and expiry inspection required');
  }
  const script = mode === 1 ? RESERVE_PEXPIRETIME : RESERVE_PTTL;

  return async (key, limit, windowMs, signal): Promise<Reservation> => {
    signal?.throwIfAborted();
    if (
      !Number.isSafeInteger(limit) || limit < 1 || !Number.isSafeInteger(windowMs) || windowMs < 1
    ) {
      throw new RangeError('Invalid quota bounds');
    }
    const counter = fixedWindowKey(namespace, key, windowMs);
    // A reconnect may outlast a reservation. Detach this waiter without
    // cancelling the shared connection or retrying a possibly committed write.
    const deadline = performance.now() + commandTimeout;
    const timer = new AbortController();
    const cutoff = signal ? AbortSignal.any([signal, timer.signal]) : timer.signal;
    const expire = () =>
      timer.abort(new DOMException('Quota reservation timed out', 'TimeoutError'));
    const id = setTimeout(expire, commandTimeout);
    let reply: unknown;
    try {
      const redis = await abortable(connection.ensureClient(), cutoff);
      if (performance.now() >= deadline) expire();
      cutoff.throwIfAborted();
      reply = await abortable(redis.eval(script, 1, counter, limit, windowMs), cutoff);
      if (performance.now() >= deadline) expire();
      cutoff.throwIfAborted();
    } finally {
      clearTimeout(id);
    }
    if (!Array.isArray(reply) || reply.length !== 3) throw new Error('Invalid reservation reply');
    const [flag, observedAt, resetAt] = reply;
    if (
      (flag !== 0 && flag !== 1) || !Number.isSafeInteger(observedAt) || observedAt < 0 ||
      !Number.isSafeInteger(resetAt) || resetAt !== observedAt - observedAt % windowMs + windowMs
    ) {
      throw new Error('Invalid reservation reply');
    }
    return flag === 1
      ? { observedAt, resetAt, allowed: true }
      : { observedAt, resetAt, allowed: false, reason: 'quota' };
  };
}
