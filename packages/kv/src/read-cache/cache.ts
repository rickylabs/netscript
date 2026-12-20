/** Read-through cache composition and admission. @module */
import type { FencedKv, FillLimits, OpenFill } from '../../types/fill.ts';
import { Budget, DispatchLimit } from './budget.ts';
import {
  type ReadCache,
  type ReadCacheEvent,
  type ReadCacheOptions,
  ReadCacheUnavailable,
} from './contract.ts';
import { Flights } from './flights.ts';
import { cacheKeys } from './keys.ts';
import { Repairs } from './repairs.ts';

function limit(name: string, value: number, max: number): number {
  if (!Number.isSafeInteger(value) || value < 1 || value > max) {
    throw new RangeError(`${name} must be a safe integer from 1 to ${max}`);
  }
  return value;
}

/**
 * Create an explicitly owned cache. No I/O or timers start until the first operation.
 *
 * @param kv Store providing atomic generation fencing and expiry from its own clock.
 * @param options Namespace, lifetime, admission and diagnostics policy.
 * @returns A cache to close before releasing the store.
 * @example
 * ```ts
 * import { createReadCache, type FencedKv } from '@netscript/kv/singleflight';
 * function notes(kv: FencedKv) {
 *   return createReadCache<{ text: string }>(kv, { namespace: 'notes-v1', ttlMs: 30_000 });
 * }
 * ```
 */
export function createReadCache<T>(kv: FencedKv, options: ReadCacheOptions): ReadCache<T> {
  if (
    typeof kv?.openFill !== 'function' || typeof kv.fill !== 'function' ||
    typeof kv.evict !== 'function'
  ) {
    throw new TypeError('Read cache requires openFill, fill and evict');
  }
  const {
    namespace,
    ttlMs,
    loadMs = 2000,
    loaders = 64,
    waitersPerKey = 512,
    evictionMs = 100,
    repairKeys = 1024,
    fallbackOnStorageError = false,
    onEvent,
  } = options;
  if (
    typeof fallbackOnStorageError !== 'boolean' ||
    (onEvent !== undefined && typeof onEvent !== 'function')
  ) {
    throw new TypeError('Invalid read cache policy');
  }
  const limits: FillLimits = Object.freeze({
    loadMs: limit('loadMs', loadMs, 30_000),
    ttlMs: limit('ttlMs', ttlMs, 86_400_000),
  });
  limit('loaders', loaders, 1024);
  limit('waitersPerKey', waitersPerKey, 4096);
  limit('evictionMs', evictionMs, 1000);
  limit('repairKeys', repairKeys, 16_384);

  // A reason constructed inside close() can retain its receiver via V8's
  // captured stack when an uncooperative store holds the aborted signal.
  const closed = new DOMException('Read cache closed', 'AbortError');
  const closing = new AbortController();
  const report = (event: ReadCacheEvent) => {
    if (onEvent) void Promise.try(onEvent, event).catch(() => {});
  };
  const storage = new DispatchLimit(4096);
  const flights = new Flights<T>(kv, loaders, storage, loadMs, closing.signal, report);
  const repairs = new Repairs(
    kv,
    ttlMs,
    evictionMs,
    repairKeys,
    closing.signal,
    report,
    (id) => flights.forget(id),
  );
  const keys = cacheKeys(namespace, (ids) => repairs.evict(ids));
  const admitted = new Map<string, number>();

  return {
    key: keys.key,
    evict: keys.evict,
    async read(key, load, { signal } = {}) {
      signal?.throwIfAborted();
      closing.signal.throwIfAborted();
      const id = keys.id(key);
      const waiting = admitted.get(id) ?? 0;
      if (waiting >= waitersPerKey) throw new ReadCacheUnavailable('capacity');
      admitted.set(id, waiting + 1);
      const caller = signal
        ? new Budget(loadMs, closing.signal, signal)
        : new Budget(loadMs, closing.signal);
      try {
        let opened: OpenFill<T> | undefined;
        // Leave time for an unfenced origin read only when explicitly enabled.
        // A tighter caller deadline still wins and never starts a fallback.
        const lookup = fallbackOnStorageError && loadMs > 250
          ? new Budget(250, caller.signal)
          : caller;
        try {
          opened = await lookup.wait(() =>
            storage.run(() => kv.openFill<T>([id], limits, lookup.signal))
          );
        } catch (error) {
          caller.check();
          if (error instanceof ReadCacheUnavailable && error.reason === 'capacity') throw error;
          report('lookupError');
          if (!fallbackOnStorageError) throw new ReadCacheUnavailable('storage');
        } finally {
          if (lookup !== caller) lookup.stop();
        }
        if (opened?.hit) return { value: opened.value, hit: true };
        return await flights.join(id, opened?.generation, load, caller);
      } finally {
        caller.stop();
        const remaining = (admitted.get(id) ?? 1) - 1;
        if (remaining) admitted.set(id, remaining);
        else admitted.delete(id);
      }
    },
    close() {
      closing.abort(closed);
      repairs.close();
      return Promise.resolve();
    },
  };
}
