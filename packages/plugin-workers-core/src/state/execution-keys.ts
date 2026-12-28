import type { KvKey } from '@netscript/kv';

/** The one location of execution records: every writer, reader and watcher uses it. */
export const EXECUTION_PREFIX: KvKey = ['workers', 'executions'];

/** Key of one execution record. */
export function executionKey(executionId: string): KvKey {
  return [...EXECUTION_PREFIX, executionId];
}

/** Execution id of a record key; `undefined` for any other key below the prefix. */
export function executionIdFromKey(key: readonly unknown[]): string | undefined {
  const id = key[EXECUTION_PREFIX.length];
  return key.length === EXECUTION_PREFIX.length + 1 && typeof id === 'string' ? id : undefined;
}
