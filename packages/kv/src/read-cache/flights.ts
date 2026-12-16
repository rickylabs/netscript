/** Locally coalesce only callers holding the same store generation. @module */
import type { FillStore } from '../../types/fill.ts';
import { Budget } from './budget.ts';
import { type ReadCacheEvent, type ReadCacheResult, ReadCacheUnavailable } from './contract.ts';

interface Flight<T> {
  settled: boolean;
  cancel: AbortController;
  waiters: Set<PromiseWithResolvers<T | null>>;
}

/** A detached or timed-out loader still consumes capacity until the origin settles. */
export class Flights<T> {
  readonly #byKey = new Map<string, Map<string, Flight<T>>>();
  #active = 0;

  constructor(
    private readonly kv: FillStore,
    private readonly limit: number,
    private readonly loadMs: number,
    private readonly closing: AbortSignal,
    private readonly report: (event: ReadCacheEvent) => void,
  ) {}

  forget(id: string): void {
    // Existing callers keep their snapshot. Their conditional fills still require
    // the old generation and cannot overwrite a newer value or recreate a marker.
    this.#byKey.delete(id);
  }

  async join(
    id: string,
    generation: string | undefined,
    load: (signal: AbortSignal) => Promise<T | null>,
    caller: Budget,
  ): Promise<ReadCacheResult<T>> {
    caller.check();
    // A failed lookup supplies no fencing token. Never join an older origin
    // request when a remote eviction may have occurred in the meantime.
    const entries = this.#byKey.get(id) ?? new Map<string, Flight<T>>();
    const existing = generation === undefined ? undefined : entries.get(generation);
    if (!existing && this.#active >= this.limit) throw new ReadCacheUnavailable('capacity');
    const flight: Flight<T> = existing ??
      { settled: false, cancel: new AbortController(), waiters: new Set() };
    const waiter = Promise.withResolvers<T | null>();
    flight.waiters.add(waiter);

    const unlink = () => {
      flight.settled = true;
      if (generation !== undefined && entries.get(generation) === flight) {
        entries.delete(generation);
        if (!entries.size && this.#byKey.get(id) === entries) this.#byKey.delete(id);
      }
    };
    if (!existing) {
      if (generation !== undefined) {
        entries.set(generation, flight);
        this.#byKey.set(id, entries);
      }
      this.#run(id, generation, load, flight.cancel.signal).then(
        (value) => {
          unlink();
          for (const reader of flight.waiters) reader.resolve(value);
        },
        (error) => {
          unlink();
          for (const reader of flight.waiters) reader.reject(error);
        },
      );
    }

    try {
      const value = await caller.wait(() => waiter.promise);
      return { value, hit: !!existing };
    } finally {
      flight.waiters.delete(waiter);
      if (!flight.waiters.size && !flight.settled) {
        unlink();
        flight.cancel.abort();
      }
    }
  }

  async #run(
    id: string,
    generation: string | undefined,
    load: (signal: AbortSignal) => Promise<T | null>,
    unused: AbortSignal,
  ): Promise<T | null> {
    const budget = new Budget(this.loadMs, this.closing, unused);
    try {
      const value = await budget.wait(async () => {
        this.#active++;
        try {
          return await load(budget.signal);
        } finally {
          this.#active--;
        }
      });
      if (value != null && generation !== undefined) {
        try {
          await budget.wait(() => this.kv.fill([id], generation, value, budget.signal));
        } catch {
          budget.check();
          // The authoritative read has already succeeded. Never repeat it.
          this.report('fillError');
        }
      }
      return value;
    } finally {
      budget.stop();
    }
  }
}
