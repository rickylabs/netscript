/** Monotonic deadlines for callers, loaders and eviction attempts. @module */
import { ReadCacheUnavailable } from './contract.ts';

/** A deadline also checks elapsed time synchronously before a continuation can publish. */
export class Budget {
  readonly #controller = new AbortController();
  readonly #expires: number;
  readonly #timer: ReturnType<typeof setTimeout>;
  readonly signal: AbortSignal;

  constructor(ms: number, ...parents: AbortSignal[]) {
    this.#expires = performance.now() + ms;
    this.signal = AbortSignal.any([this.#controller.signal, ...parents]);
    this.#timer = setTimeout(() => this.#timeout(), ms);
    this.signal.addEventListener('abort', this.#clear, { once: true });
  }

  #timeout() {
    this.#controller.abort(new ReadCacheUnavailable('deadline'));
  }

  check(): void {
    if (performance.now() >= this.#expires) this.#timeout();
    this.signal.throwIfAborted();
  }

  /** Release the caller even when an underlying operation ignores its signal. */
  async wait<T>(start: () => Promise<T>): Promise<T> {
    this.check();
    const cancelled = Promise.withResolvers<never>();
    const abort = () => cancelled.reject(this.signal.reason);
    this.signal.addEventListener('abort', abort, { once: true });
    try {
      const result = await Promise.race([cancelled.promise, Promise.try(start)]);
      this.check();
      return result;
    } finally {
      this.signal.removeEventListener('abort', abort);
    }
  }

  readonly #clear = () => clearTimeout(this.#timer);

  stop(): void {
    this.signal.removeEventListener('abort', this.#clear);
    this.#clear();
  }
}

/**
 * Physical admission is independent of the logical waiter budget. A stalled
 * promise retains only this small counter and (for repairs) its charged key.
 * Never attach the scheduler, store, observer or cache to its settlement.
 */
export class DispatchLimit {
  #outstanding = 0;
  readonly #perKey = new Map<string, number>();

  constructor(private readonly capacity: number) {}

  run<T>(start: () => Promise<T>, repairKey?: string): Promise<T> {
    // A few uncooperative keys must not consume the entire retry reserve.
    const count = repairKey === undefined ? 0 : this.#perKey.get(repairKey) ?? 0;
    if (this.#outstanding >= this.capacity || count >= 2) {
      throw new ReadCacheUnavailable('capacity');
    }
    this.#outstanding++;
    if (repairKey !== undefined) this.#perKey.set(repairKey, count + 1);
    return Promise.try(start).finally(this.#release.bind(this, repairKey));
  }

  #release(key: string | undefined): void {
    this.#outstanding--;
    if (key === undefined) return;
    const count = this.#perKey.get(key)!;
    if (count === 1) this.#perKey.delete(key);
    else this.#perKey.set(key, count - 1);
  }
}
