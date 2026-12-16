/** KV-backed quota reservations. @module */
import type { KvKey, KvStore } from '@netscript/kv';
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
import type { RateLimitPolicyConfig, RateLimitStore } from '../ports/rate-limit-store.ts';

/** Configuration for an isolated KV quota namespace. */
export interface KvRateLimitStoreOptions {
  /**
   * Dedicated namespace; separate independent limiters and policy changes with
   * prefixes that are disjoint after backend serialization.
   */
  readonly prefix: KvKey;
  /** Maximum read/CAS attempts per reservation. Default 8, maximum 32. */
  readonly maxAttempts?: number;
  /** Quota policy. Defaults to `{ kind: 'fixed-window' }`. */
  readonly policy?: RateLimitPolicy;
}

/**
 * Creates a KV-backed quota store using `@netscript/kv` version checks and `expireIn`.
 * Defaults to epoch-aligned fixed windows; pass `policy: { kind: 'gcra', burst? }`
 * for alignment-independent rolling quotas with single-key CAS and fixed skew-bounded
 * retention. The caller owns the KV connection. Failed CAS attempts are retried within a
 * fixed budget, then rejected conservatively. Same-turn groups of at most 256
 * reservations share one CAS. Unconfirmed IO rejects after one second. A
 * timed-out write may have committed and is never automatically retried.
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
): RateLimitStore {
  if (!kv.atomic) throw new TypeError('Rate limiting requires KV atomic compare-and-set support');
  if (!options.prefix.length) throw new RangeError('Rate-limit KV prefix must not be empty');
  const prefix = [...options.prefix];
  const maxAttempts = options.maxAttempts ?? 8;
  if (!Number.isSafeInteger(maxAttempts) || maxAttempts < 1 || maxAttempts > 32) {
    throw new RangeError('Rate-limit maxAttempts must be an integer from 1 to 32');
  }
  const policy = normalizeRateLimitPolicy(options.policy);
  const atomic = kv.atomic.bind(kv);

  // Close each group before IO. Only same-turn requests share a read and a CAS,
  // so a stalled operation cannot serialize later arrivals behind it.
  type Waiter = {
    request: RateLimitRequest;
    prepared?: PreparedGcraRequest;
    resetAt: number;
    resolve: (result: RateLimitDecision) => void;
    reject: (error: unknown) => void;
  };
  const pending = new Map<string, Set<Waiter>>();

  async function reserve(key: KvKey, group: Set<Waiter>) {
    const fail = (error: unknown) => {
      for (const waiter of group) waiter.reject(error);
      group.clear();
    };
    const timer = setTimeout(
      () => fail(new DOMException('KV reservation timed out', 'TimeoutError')),
      1000,
    );
    try {
      for (let attempt = 0; attempt < maxAttempts && group.size; attempt++) {
        const entry = await kv.get<unknown>(key);
        if (!group.size) return;
        let state = entry?.value;
        let expireIn = 0;
        const decisions = new Map<Waiter, RateLimitDecision>();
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
            decisions.set(waiter, result.decision);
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
            decisions.set(waiter, { allowed, resetAt: waiter.resetAt });
          }
        }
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
        for (const [waiter, decision] of decisions) waiter.resolve(decision);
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
      fail(error);
    } finally {
      clearTimeout(timer);
    }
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
      const waiting = pending.get(bucket);
      const group = waiting ?? new Set<Waiter>();
      if (!waiting) {
        pending.set(bucket, group);
        queueMicrotask(() => {
          if (pending.get(bucket) === group) pending.delete(bucket);
          if (group.size) void reserve([...prefix, ...parts], group);
        });
      }
      const { promise, resolve, reject } = Promise.withResolvers<RateLimitDecision>();
      const waiter = { request, prepared, resetAt, resolve, reject };
      group.add(waiter);
      if (group.size === 256) pending.delete(bucket);
      const abort = () => {
        group.delete(waiter);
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
