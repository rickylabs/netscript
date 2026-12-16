/** Optional store-clock fixed-window reservation port. @module */
import type { KvKey, KvStore } from './types/mod.ts';

/** One atomic decision with epoch milliseconds measured by the store. */
export type Reservation =
  & Readonly<{ observedAt: number; resetAt: number }>
  & (
    | { readonly allowed: true }
    | { readonly allowed: false; readonly reason: 'quota' | 'contention' | 'capacity' }
  );

/**
 * A KV backend that can choose the window and reserve a slot atomically.
 * The duration partitions buckets. Changing the limit preserves the count.
 * Reject unconfirmed outcomes without replaying the reservation.
 */
export interface WindowKv extends KvStore {
  /** Reserve against a private counter without generating KV watch events. */
  reserveFixedWindow(
    key: KvKey,
    limit: number,
    windowMs: number,
    signal?: AbortSignal,
  ): Promise<Reservation>;
}

export type {
  AtomicCheck,
  AtomicMutation,
  AtomicResult,
  KvEntry,
  KvKey,
  KvListOptions,
  KvSetOptions,
  KvStore,
} from './types/mod.ts';
