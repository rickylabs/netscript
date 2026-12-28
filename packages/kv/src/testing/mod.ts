/**
 * Testing utilities for `@netscript/kv`.
 *
 * Import this subpath from adapter tests to run the shared KV port contract
 * against a custom backend.
 *
 * @example
 * ```ts
 * import {
 *   createMemoryKvAdapter,
 *   runAtomicKvStoreContract,
 *   runKvStoreContract,
 *   runWatchableKvContract,
 * } from "@netscript/kv/testing";
 *
 * runKvStoreContract({
 *   name: "memory",
 *   make: () => createMemoryKvAdapter(),
 * });
 * runAtomicKvStoreContract({
 *   name: "memory",
 *   make: () => createMemoryKvAdapter(),
 * });
 * runWatchableKvContract({
 *   name: "memory",
 *   make: () => createMemoryKvAdapter(),
 * });
 * ```
 *
 * @module
 */

export {
  createMemoryKvAdapter,
  type KvStoreContractOptions,
  runKvStoreContract,
} from './memory-kv.ts';
export { runAtomicKvStoreContract } from './atomic-contract.ts';
export {
  runWatchableKvContract,
  type WatchableKvContractOptions,
} from './watchable-kv-contract.ts';
export { MemoryKvAdapter } from '../../adapters/memory.adapter.ts';
export type { AtomicMutation, KvStore } from '../../types/kv-store.ts';
export type { WatchableKv } from '../../types/watchable-kv.ts';
export type {
  AtomicCheck,
  AtomicResult,
  KvEntry,
  KvKey,
  KvListOptions,
  KvSetOptions,
  WatchEvent,
  WatchOptions,
  WatchPrefixOptions,
  WatchPrefixStream,
  WatchStream,
} from '../../types/common.ts';
