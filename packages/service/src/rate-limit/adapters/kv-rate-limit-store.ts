/** KV-backed quota reservations. @module */
import type { KvEntry, KvKey, KvStore } from '@netscript/kv';
import type { WindowKv } from '@netscript/kv/quota';
import {
  evaluateGcra,
  gcraContentionFallback,
  parseStoredGcraState,
  type PreparedGcraRequest,
  prepareGcraRequest,
  validateGcraPolicy,
} from '../domain/gcra.ts';
import {
  normalizeRateLimitPolicy,
  type RateLimitDecision,
  type RateLimitPolicy,
  type RateLimitRequest,
  rateLimitWindow,
  validateRateLimitBounds,
} from '../domain/rate-limit.ts';
import { quotaField } from '../domain/variable-window.ts';
import type {
  RateLimitPolicyConfig,
  RateLimitStore,
  VariableWindowStore,
} from '../ports/rate-limit-store.ts';

/** Configuration for an isolated KV quota namespace. */
export interface KvRateLimitStoreOptions {
  /**
   * Dedicated namespace; separate independent limiters and policy changes with
   * prefixes that are disjoint after backend serialization.
   */
  readonly prefix: KvKey;
  /** Select the legacy consume contract (default). */
  readonly variable?: false;
  /** Maximum read/CAS attempts per reservation. Default 8, maximum 32. */
  readonly maxAttempts?: number;
  /** Quota policy. Defaults to `{ kind: 'fixed-window' }`. */
  readonly policy?: RateLimitPolicy;
}

/** Fixed-window configuration requiring a store-clock reservation port. */
export interface VariableKvRateLimitStoreOptions {
  /** Dedicated namespace. */
  readonly prefix: KvKey;
  /** Use classified reservations without a caller clock. */
  readonly variable: true;
  /** Store-clock operations cannot retry ambiguous reservations. */
  readonly maxAttempts?: never;
  /** Variable rolling policies are unsupported. */
  readonly policy?: { readonly kind: 'fixed-window' };
}

/** Create a variable fixed-window store. The caller owns the supplied KV connection. */
export function createKvRateLimitStore(
  kv: WindowKv,
  options: VariableKvRateLimitStoreOptions,
): VariableWindowStore;
/**
 * Creates a KV-backed quota store using `@netscript/kv` version checks and `expireIn`.
 * Defaults to epoch-aligned fixed windows; pass `policy: { kind: 'gcra', burst? }`
 * for alignment-independent rolling quotas with single-key CAS and fixed skew-bounded
 * retention. The caller owns the KV connection. Failed CAS attempts are retried within a
 * fixed budget, then rejected conservatively. Up to 256 reservations share one
 * CAS. Each key has one waiting group and up to two in flight. Excess work is
 * denied with the same fallback as an exhausted CAS retry budget. The group
 * shares a one-second deadline starting with its first request, including wait
 * time. A timed-out write may have committed and is never automatically retried.
 * Missing atomic support fails at construction.
 *
 * @param kv - KV store with atomic compare-and-set support.
 * @param options - Dedicated key prefix, bounded retry budget, and optional quota policy.
 * @returns Atomic quota store; it never closes the supplied KV connection.
 * @example
 * ```ts
 * import { getKv } from '@netscript/kv';
 * import { createKvRateLimitStore } from '@netscript/service/rate-limit';
 * const kv = await getKv();
 * const store = createKvRateLimitStore(kv, {
 *   prefix: ['device', 'throttle'],
 *   policy: { kind: 'gcra' },
 * });
 * store.validate?.({ limit: 5, windowMs: 60_000 });
 * await store.consume({ key: '192.0.2.1', limit: 5, windowMs: 60_000, now: Date.now() });
 * ```
 */
export function createKvRateLimitStore(
  kv: KvStore,
  options: KvRateLimitStoreOptions,
): RateLimitStore;
export function createKvRateLimitStore(
  kv: KvStore,
  options: KvRateLimitStoreOptions | VariableKvRateLimitStoreOptions,
): RateLimitStore | VariableWindowStore {
  if (options.variable !== undefined && typeof options.variable !== 'boolean') {
    throw new TypeError('Rate-limit variable must be boolean');
  }
  if (options.variable === true) return variableStore(kv, options);
  if (!kv.atomic) throw new TypeError('Rate limiting requires KV atomic compare-and-set support');
  if (!options.prefix.length) throw new RangeError('Rate-limit KV prefix must not be empty');
  const prefix = [...options.prefix];
  const maxAttempts = options.maxAttempts ?? 8;
  if (!Number.isSafeInteger(maxAttempts) || maxAttempts < 1 || maxAttempts > 32) {
    throw new RangeError('Rate-limit maxAttempts must be an integer from 1 to 32');
  }
  const policy = normalizeRateLimitPolicy(options.policy);
  const atomic = kv.atomic.bind(kv);

  type Waiter = {
    request: RateLimitRequest;
    prepared?: PreparedGcraRequest;
    resetAt: number;
    decision?: RateLimitDecision;
    resolve: (result: RateLimitDecision) => void;
    reject: (error: unknown) => void;
  };
  type Group = { waiters: Set<Waiter>; start: () => void; cancelIfEmpty: () => void };
  type Lane = { active: number; waiting?: Group; retrying?: Set<Set<Waiter>> };
  const pending = new Map<string, Lane>();

  function fail(group: Set<Waiter>, error: unknown) {
    for (const waiter of group) waiter.reject(error);
    group.clear();
  }

  // Retain only live waiters across an atomic write. Detachment and timeout
  // also drop each provisional decision, even when the write never returns.
  function fold(entry: KvEntry<unknown> | null, group: Set<Waiter>) {
    let state = entry?.value;
    let expireIn = 0;
    for (const waiter of group) {
      const { request, prepared } = waiter;
      if (prepared) {
        const stored = state === undefined && entry === null
          ? undefined
          : parseStoredGcraState(state, request.limit);
        const result = evaluateGcra(prepared, stored);
        if (result.allowed) {
          state = result.nextState;
          expireIn = result.expireIn;
        }
        waiter.decision = result.decision;
      } else {
        const count = state ?? 0;
        if (typeof count !== 'number' || !Number.isSafeInteger(count) || count < 0) {
          throw new TypeError('Invalid rate-limit counter in KV');
        }
        const allowed = count < request.limit;
        if (allowed) {
          state = count + 1;
          expireIn = Math.max(expireIn, waiter.resetAt - request.now);
        }
        waiter.decision = { allowed, resetAt: waiter.resetAt };
      }
    }
    return { state, expireIn };
  }

  async function reserve(key: KvKey, group: Set<Waiter>, lane: Lane) {
    try {
      for (let attempt = 0; attempt < maxAttempts && group.size; attempt++) {
        const entry = await kv.get<unknown>(key);
        if (!group.size) return;
        const { state, expireIn } = fold(entry, group);
        // Only a confirmed comparison conflict allows retry. A lost write reply
        // rejects the whole group and must never initiate a second reservation.
        if (expireIn > 0) {
          const result = await atomic([{ key, versionstamp: entry?.versionstamp ?? null }], [{
            type: 'set',
            key,
            value: state,
            expireIn,
          }]);
          if (!result.ok) {
            // A stream of successors can otherwise repeatedly beat the same group
            // between its read and CAS, exhausting the retry budget on our own writes.
            (lane.retrying ??= new Set()).add(group);
            if (attempt + 1 === maxAttempts) {
              // Never include tentative admissions in the contention fallback.
              for (const waiter of group) {
                if (!waiter.prepared) continue;
                const stored = entry === null
                  ? undefined
                  : parseStoredGcraState(entry.value, waiter.request.limit);
                waiter.resetAt = evaluateGcra(waiter.prepared, stored).lastObservedResetAt;
              }
            }
            continue;
          }
        }
        for (const waiter of group) {
          if (!waiter.decision) throw new Error('Missing rate-limit decision');
          waiter.resolve(waiter.decision);
        }
        return;
      }
      for (const waiter of group) {
        waiter.resolve(
          waiter.prepared
            ? gcraContentionFallback(waiter.prepared, waiter.resetAt)
            : { allowed: false, resetAt: waiter.resetAt },
        );
      }
    } catch (error) {
      fail(group, error);
    }
  }

  // Seal a snapshot before its read. Arrivals during IO share a single
  // successor so independent microtasks and HTTP handlers do not race for the
  // same version. A stalled head can be bypassed after 20 ms. Keep counting
  // outstanding IO even after a timeout: a KV read/write cannot be cancelled.
  function enqueue(bucket: string, key: KvKey, lane: Lane): Group {
    const waiters = new Set<Waiter>();
    const group = { waiters, start, cancelIfEmpty };
    lane.waiting = group;
    const bypass = setTimeout(start, 20);
    const deadline = setTimeout(() => {
      fail(waiters, new DOMException('KV reservation timed out', 'TimeoutError'));
      if (lane.waiting === group) delete lane.waiting;
      else if (lane.retrying?.has(waiters)) lane.waiting?.start();
    }, 1000);
    queueMicrotask(() => {
      if (!lane.active) start();
    });

    function cancelIfEmpty() {
      // Never let a future caller inherit an abandoned group's deadline.
      // Reads already submitted still count against the two-operation limit.
      if (waiters.size) return;
      if (lane.waiting !== group) {
        if (lane.retrying?.has(waiters)) lane.waiting?.start();
        return;
      }
      clearTimeout(bypass);
      clearTimeout(deadline);
      delete lane.waiting;
      if (!lane.active) pending.delete(bucket);
    }

    function start() {
      if (lane.waiting !== group || lane.active >= 2) return;
      // Aborted and timed-out groups still occupy their IO slot but cannot
      // prevent the other slot making progress.
      if (lane.retrying) {
        for (const retry of lane.retrying) if (retry.size) return;
      }
      delete lane.waiting;
      clearTimeout(bypass);
      lane.active++;
      void reserve(key, waiters, lane).finally(() => {
        lane.retrying?.delete(waiters);
        clearTimeout(deadline);
        lane.active--;
        if (lane.waiting) lane.waiting.start();
        else if (!lane.active) pending.delete(bucket);
      });
    }
    return group;
  }

  return {
    validate(config: RateLimitPolicyConfig) {
      if (policy.kind === 'gcra') validateGcraPolicy(config.limit, config.windowMs, policy.burst);
      else validateRateLimitBounds(config.limit, config.windowMs);
    },
    async consume(input: RateLimitRequest): Promise<RateLimitDecision> {
      const request = { ...input };
      const { key, windowMs, limit, signal } = request;
      signal?.throwIfAborted();
      const prepared = policy.kind === 'gcra'
        ? prepareGcraRequest(request, policy.burst)
        : undefined;
      const resetAt = prepared?.defaultResetAt ?? rateLimitWindow(request);
      const parts = prepared
        ? ['v1', 'gcra', key, windowMs, limit, prepared.effectiveBurst]
        : [key, windowMs, resetAt];
      const bucket = JSON.stringify(parts);
      let lane = pending.get(bucket);
      if (!lane) {
        lane = { active: 0 };
        pending.set(bucket, lane);
      }
      if (lane.waiting?.waiters.size === 256) {
        lane.waiting.start();
        if (lane.waiting) {
          return prepared ? gcraContentionFallback(prepared, resetAt) : { allowed: false, resetAt };
        }
      }
      const group = lane.waiting ?? enqueue(bucket, [...prefix, ...parts], lane);
      const { promise, resolve, reject } = Promise.withResolvers<RateLimitDecision>();
      const waiter = { request, prepared, resetAt, resolve, reject };
      group.waiters.add(waiter);
      const abort = () => {
        group.waiters.delete(waiter);
        group.cancelIfEmpty();
        reject(signal?.reason);
      };
      signal?.addEventListener('abort', abort, { once: true });
      try {
        return await promise;
      } finally {
        signal?.removeEventListener('abort', abort);
      }
    },
  };
}

function supportsReservations(kv: KvStore): kv is WindowKv {
  return 'reserveFixedWindow' in kv && typeof kv.reserveFixedWindow === 'function';
}

function variableStore(kv: KvStore, options: VariableKvRateLimitStoreOptions): VariableWindowStore {
  if (
    !supportsReservations(kv) ||
    normalizeRateLimitPolicy(options.policy).kind !== 'fixed-window' ||
    options.maxAttempts !== undefined
  ) {
    throw new TypeError('Variable quotas require fixed-window reservation support');
  }
  if (!Array.isArray(options.prefix) || !options.prefix.length) {
    throw new RangeError('Rate-limit KV prefix must not be empty');
  }
  const prefix = Array.from(options.prefix, (part: Deno.KvKeyPart) => {
    if (part instanceof Uint8Array) {
      if (!part.length || part.length > 256) throw new TypeError('Invalid quota prefix');
      return part.slice();
    }
    if (
      !['number', 'bigint', 'boolean', 'string'].includes(typeof part) ||
      typeof part === 'number' && !Number.isFinite(part)
    ) {
      throw new TypeError('Invalid quota prefix');
    }
    quotaField(String(part));
    return part;
  });
  const reserve = kv.reserveFixedWindow.bind(kv);
  const encoder = new TextEncoder();
  return {
    supportsVariableFixedWindow: true,
    reserve({ key, limit, windowMs, signal }) {
      validateRateLimitBounds(limit, windowMs);
      signal?.throwIfAborted();
      // A tuple containing several valid 256-byte fields may itself exceed
      // one KV part. A final numeric arity separates chunked keys from both
      // string keys and buckets belonging to a longer namespace.
      if (!key || !key.isWellFormed()) throw new TypeError('Invalid quota identity');
      if (key.length * 3 > 256) {
        const bytes = encoder.encode(key);
        if (bytes.length > 256) {
          const chunks: Uint8Array[] = [];
          for (let i = 0; i < bytes.length; i += 256) chunks.push(bytes.subarray(i, i + 256));
          return reserve([...prefix, ...chunks, chunks.length], limit, windowMs, signal);
        }
      }
      return reserve([...prefix, key], limit, windowMs, signal);
    },
  };
}
