/** Store-clock cache registers, independent of ordinary KV entries. @module */
import type { KvKey } from './common.ts';
import type { KvStore } from './kv-store.ts';

/** Both durations start when the store creates a generation. */
export interface FillLimits {
  /** Maximum marker lifetime, in milliseconds. */
  readonly loadMs: number;
  /** Maximum lifetime of the resulting value, in milliseconds. */
  readonly ttlMs: number;
}

/** A stored value or permission to attempt a conditional fill. */
export type OpenFill<T> =
  | { hit: true; value: T }
  | { hit: false; generation: string };

/**
 * Optional atomic register operations. Implement all three to host a read cache.
 * Check cancellation before dispatch. Bound outstanding work and settle dispatched
 * operations even after cancellation. Reject ambiguous outcomes without replay.
 */
export interface FillStore {
  /** Read or create a random generation without extending an existing deadline. */
  openFill<T>(key: KvKey, limits: FillLimits, signal: AbortSignal): Promise<OpenFill<T>>;
  /** Consume a matching live generation. Return false for an expired or displaced marker. */
  fill<T>(key: KvKey, generation: string, value: T, signal: AbortSignal): Promise<boolean>;
  /** Remove the value or marker, including when the value has never been filled. */
  evict(key: KvKey, signal: AbortSignal): Promise<void>;
}

/** A KV adapter with store-clock generation fencing. */
export type FencedKv = KvStore & FillStore;
