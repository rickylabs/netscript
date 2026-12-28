import { DbError } from '../contracts/error.ts';
import { type DbTransactionHandle, TX_BRAND } from '../ports/kernel.ts';
import {
  currentDbExecutionContext,
  type DbExecutionContext,
  registerProbes,
  transactions,
} from './context.ts';

/** Adapter-owned authority for one transaction port. Keep the issuer private to the adapter. */
export interface DbTransactionScope {
  /** Enter one callback on an existing checkout. A nested callback must use the same checkout. */
  run<T>(
    connection: object,
    spaces: readonly string[],
    work: (tx: DbTransactionHandle) => Promise<T>,
    signal?: AbortSignal,
  ): Promise<T>;
  /** Return the active handle, rejecting expired frames and other ports' transactions. */
  current(): DbTransactionHandle | undefined;
  /** Verify a handle immediately before dispatch on the bound connection and space. */
  assertActive(tx: DbTransactionHandle, connection: object, space: string): void;
}

interface Frame {
  readonly connection: object;
  readonly identity: DbExecutionContext | undefined;
  readonly handle: DbTransactionHandle;
  readonly signal?: AbortSignal;
  readonly parent?: Frame;
  child?: Promise<void>;
}

// Ports sharing a pool must not activate the same physical checkout concurrently.
const leaves = new WeakMap<object, Frame>();

/** Whether a caller gave up. The signal of a handle aborts at the end of its callback as well. */
function abandoned(frame: Frame | undefined): boolean {
  if (!frame) return false;
  const { signal, parent } = frame;
  return (signal !== parent?.handle.signal && signal?.aborted === true) || abandoned(parent);
}

function mismatch(): never {
  throw new DbError('db.tx.context_mismatch');
}

/**
 * Create a transaction authority once per adapter instance. The adapter owns BEGIN, savepoints,
 * finalization and discard. It must validate each dispatch, including deferred work.
 * @param target Configured target name.
 * @returns An issuer that recognizes only its own live handles.
 * @example
 * ```ts
 * import { createTransactionScope } from '@netscript/database/runtime';
 * const scope = createTransactionScope('main');
 * declare const lease: object;
 * await scope.run(lease, ['orders'], (tx) => {
 *   scope.assertActive(tx, lease, 'orders');
 *   return Promise.resolve(tx.depth);
 * });
 * ```
 */
export function createTransactionScope(target: string): DbTransactionScope {
  if (typeof target !== 'string' || !target.trim()) mismatch();
  const frames = new WeakMap<DbTransactionHandle, Frame>();

  function resolve(tx: DbTransactionHandle): Frame {
    const frame = frames.get(tx);
    if (
      !frame || tx !== transactions.getStore() ||
      frame.identity !== currentDbExecutionContext() || leaves.get(frame.connection) !== frame
    ) {
      mismatch();
    }
    if (tx.signal.aborted) {
      if (abandoned(frame)) throw new DbError('db.connection.timeout', { target });
      mismatch();
    }
    return frame;
  }

  function current(): DbTransactionHandle | undefined {
    const tx = transactions.getStore();
    if (tx) resolve(tx);
    return tx;
  }

  function assertActive(tx: DbTransactionHandle, connection: object, space: string): void {
    if (resolve(tx).connection !== connection || !tx.spaces.includes(space)) mismatch();
  }

  async function run<T>(
    connection: object,
    spaces: readonly string[],
    work: (tx: DbTransactionHandle) => Promise<T>,
    signal?: AbortSignal,
  ): Promise<T> {
    const identity = currentDbExecutionContext();
    const ambient = transactions.getStore();
    const parent = ambient && resolve(ambient);
    if (!Array.isArray(spaces)) mismatch();
    const allowed: readonly string[] = Object.freeze([...spaces]);
    if (
      !connection || typeof connection !== 'object' || !allowed.length ||
      allowed.some((name) => typeof name !== 'string' || !name.trim()) ||
      new Set(allowed).size !== allowed.length || signal?.aborted ||
      (parent
        ? parent.connection !== connection ||
          allowed.some((name) => !parent.handle.spaces.includes(name))
        : leaves.has(connection))
    ) {
      mismatch();
    }

    registerProbes();
    const lifetime = new AbortController();
    const signals = [lifetime.signal];
    if (signal) signals.push(signal);
    if (parent) signals.push(parent.handle.signal);
    const handle: DbTransactionHandle = Object.freeze({
      [TX_BRAND]: true as const,
      target,
      spaces: allowed,
      depth: parent ? parent.handle.depth + 1 : 0,
      signal: AbortSignal.any(signals),
    });
    const frame: Frame = { connection, identity, handle, signal, parent };
    const drained = Promise.withResolvers<void>();
    if (parent) parent.child = drained.promise;
    frames.set(handle, frame);
    leaves.set(connection, frame);
    try {
      const result = await transactions.run(handle, work, handle);
      if (frame.child || handle.signal.aborted || identity !== currentDbExecutionContext()) {
        mismatch();
      }
      return result;
    } finally {
      // Revoke before draining a child that the caller forgot to await. The checkout
      // must remain unavailable until that child has finished unwinding.
      frames.delete(handle);
      lifetime.abort();
      if (frame.child) await frame.child;
      if (parent) {
        leaves.set(connection, parent);
        delete parent.child;
      } else {
        leaves.delete(connection);
      }
      drained.resolve();
    }
  }

  return Object.freeze({ run, current, assertActive });
}
