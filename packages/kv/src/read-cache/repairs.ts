/** One bounded, process-local repair scheduler per cache. @module */
import type { FillStore } from '../../types/fill.ts';
import { type CacheEviction, type ReadCacheEvent, ReadCacheUnavailable } from './contract.ts';
import { Budget, DispatchLimit } from './budget.ts';

interface Repair {
  revision: number;
  due: number;
  expires: number;
  backoff: number;
  running: boolean;
}

function jitter(ms: number): number {
  return Math.min(ms, 800) * (1 + Math.random() * 0.25);
}

/** Acknowledgement starts the TTL horizon, including time spent in inline attempts. */
export class Repairs {
  readonly #pending = new Map<string, Repair>();
  #timer?: ReturnType<typeof setTimeout>;
  #running = 0;
  readonly #inline = new DispatchLimit(256);
  readonly #retries = new DispatchLimit(16);

  constructor(
    private readonly kv: FillStore,
    private readonly ttlMs: number,
    private readonly evictionMs: number,
    private readonly limit: number,
    private readonly closing: AbortSignal,
    private readonly report: (event: ReadCacheEvent) => void,
    private readonly forget: (id: string) => void,
  ) {}

  async evict(ids: readonly string[]): Promise<CacheEviction> {
    const expires = performance.now() + this.ttlMs;
    const budget = new Budget(this.evictionMs, this.closing);
    try {
      const results = await Promise.all(ids.map(async (id) => {
        this.forget(id);
        const previous = this.#pending.get(id);
        const revision = previous?.revision;
        try {
          await budget.wait(() => this.#inline.run(() => this.kv.evict([id], budget.signal)));
          if (previous && this.#pending.get(id) === previous && previous.revision === revision) {
            this.#pending.delete(id);
          }
          return 'evicted';
        } catch (error) {
          this.#failure(error);
          return this.#enqueue(id, expires);
        }
      }));
      return results.includes('dropped')
        ? 'dropped'
        : results.includes('queued')
        ? 'queued'
        : 'evicted';
    } finally {
      budget.stop();
      this.#schedule();
    }
  }

  #failure(error: unknown): void {
    if (this.closing.aborted) return;
    this.report(
      error instanceof ReadCacheUnavailable && error.reason === 'capacity'
        ? 'evictionCapacity'
        : 'evictionError',
    );
  }

  #enqueue(id: string, expires: number): CacheEviction {
    const now = performance.now();
    const pending = this.#pending.get(id);
    if (this.closing.aborted || (!pending && this.#pending.size >= this.limit)) {
      this.report('dropped');
      return 'dropped';
    }
    if (expires <= now) {
      this.report('expired');
      return 'dropped';
    }
    if (pending) {
      pending.revision++;
      pending.expires = Math.max(expires, pending.expires);
      pending.backoff = 100;
      pending.due = now + jitter(100);
    } else {
      this.#pending.set(id, {
        revision: 1,
        due: now + jitter(100),
        expires,
        backoff: 100,
        running: false,
      });
    }
    this.report('queued');
    return 'queued';
  }

  #schedule(): void {
    clearTimeout(this.#timer);
    if (this.closing.aborted) return;
    let next = Infinity;
    for (const repair of this.#pending.values()) {
      next = Math.min(next, repair.expires);
      if (!repair.running && this.#running < 4) next = Math.min(next, repair.due);
    }
    if (next !== Infinity) {
      this.#timer = setTimeout(
        () => this.#tick(),
        Math.max(0, Math.ceil(next - performance.now())),
      );
    }
  }

  #tick(): void {
    const now = performance.now();
    for (const [id, repair] of this.#pending) {
      if (now >= repair.expires) {
        this.#pending.delete(id);
        this.report('expired');
      } else if (!repair.running && repair.due <= now && this.#running < 4) {
        void this.#retry(id, repair);
      }
    }
    this.#schedule();
  }

  async #retry(id: string, repair: Repair): Promise<void> {
    const revision = repair.revision;
    repair.running = true;
    this.#running++;
    const budget = new Budget(
      Math.min(this.evictionMs, repair.expires - performance.now()),
      this.closing,
    );
    try {
      this.forget(id);
      // Stop waiting at the deadline. The physical charge survives until
      // settlement, and a late success cannot acknowledge a newer revision.
      await budget.wait(() => this.#retries.run(() => this.kv.evict([id], budget.signal), id));
      if (this.#pending.get(id) === repair && repair.revision === revision) {
        this.#pending.delete(id);
        this.report('repaired');
      }
    } catch (error) {
      if (this.#pending.get(id) === repair && repair.revision === revision) {
        repair.backoff = Math.min(1000, repair.backoff * 2);
        repair.due = performance.now() + jitter(repair.backoff);
        this.#failure(error);
      }
    } finally {
      budget.stop();
      repair.running = false;
      this.#running--;
      this.#schedule();
    }
  }

  close(): void {
    clearTimeout(this.#timer);
    const count = this.#pending.size;
    this.#pending.clear();
    for (let i = 0; i < count; i++) this.report('abandoned');
  }
}
