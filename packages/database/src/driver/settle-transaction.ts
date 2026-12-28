import { DbError } from '../contracts/error.ts';
import { callbackError, type CommitResult } from './driver-errors.ts';

/** The steps of one transaction on one connection. */
export interface TransactionSteps<T> {
  /** Identity of the connection. Until this transaction ended, another one on it is refused. */
  readonly connection?: object;
  /**
   * Begin the transaction and run the callback. Pass the value of the callback through `done` as
   * soon as there is one. A frame around the callback can still refuse it.
   */
  run(done: (value: T) => T): Promise<unknown>;
  /** Signal of the caller. `commit()` reports an abort that came after the callback. */
  readonly signal?: AbortSignal;
  /** Send `COMMIT` and describe its result. Never reject. */
  commit(): Promise<CommitResult>;
  /** Undo an open transaction. Resolve to `true` only when the server confirmed it. */
  rollback(): Promise<boolean>;
  /** Give up the connection, because nobody can tell its state. */
  retire?(): void | Promise<void>;
  /** Tell observers how the transaction ended. They cannot change it. */
  observe?(phase: 'afterCommit' | 'afterRollback'): Promise<unknown>;
}

/** Connections with an open transaction. A frame around the callback ends before `COMMIT` does. */
const busy = new WeakSet<object>();

/**
 * Run one transaction to its end. The value of the callback returns only after the server
 * confirmed `COMMIT`, and then nothing takes it back. An error of the callback stays the same
 * object, whatever the rollback does.
 *
 * @param steps The transaction as its adapter performs it.
 * @returns The value of the callback.
 * @example
 * ```ts
 * import { settleTransaction } from '@netscript/database/driver';
 * declare const connection: { send(sql: string): Promise<void> };
 * const total = await settleTransaction<number>({
 *   run: async (done) => {
 *     await connection.send('BEGIN');
 *     done(42);
 *   },
 *   commit: async () => {
 *     await connection.send('COMMIT');
 *     return { outcome: 'committed' };
 *   },
 *   rollback: () => connection.send('ROLLBACK').then(() => true, () => false),
 * });
 * ```
 */
export async function settleTransaction<T>(steps: TransactionSteps<T>): Promise<T> {
  const { connection } = steps;
  if (!connection) return await settle(steps);
  if (busy.has(connection)) throw new DbError('db.tx.context_mismatch');
  busy.add(connection);
  try {
    return await settle(steps);
  } finally {
    busy.delete(connection);
  }
}

async function settle<T>(steps: TransactionSteps<T>): Promise<T> {
  async function observe(phase: 'afterCommit' | 'afterRollback'): Promise<void> {
    try {
      await steps.observe?.(phase);
    } catch {
      // The end of the transaction is a fact by now.
    }
  }

  async function undo(): Promise<void> {
    if (await steps.rollback()) await observe('afterRollback');
    else await steps.retire?.();
  }

  let returned: { readonly value: T } | undefined;
  try {
    await steps.run((value) => {
      returned = { value };
      return value;
    });
    if (!returned) throw new TypeError('The transaction ended without a value.');
  } catch (error) {
    if (!returned || !steps.signal?.aborted) {
      await undo();
      throw callbackError(error);
    }
  }

  const result = await steps.commit();
  if (result.outcome === 'committed') {
    await observe('afterCommit');
    return returned.value;
  }
  if (result.outcome === 'refused') await observe('afterRollback');
  else if (result.outcome === 'unknown') await steps.retire?.();
  else await undo();
  throw result.error;
}
