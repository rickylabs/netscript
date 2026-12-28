/** Validate the complete Redis EXEC receipt before certifying a commit. */
import { WatchError } from 'ioredis';
import { KvAtomicCommitUnconfirmedError } from '../../application/errors.ts';

/**
 * Require one successful command tuple for every queued mutation.
 *
 * Null EXEC is handled by the caller as an optimistic conflict. A null detail
 * inside a successful tuple is valid; explicit presence of both tuple slots
 * with a `null` error slot and defined detail proves command success. Sparse
 * holes and `undefined` details fail closed as `malformed_result`. ioredis
 * wraps a failed command as a one-element `[Error]` tuple. A command failure
 * can leave other mutations applied.
 *
 * @param result - Non-null result returned by the transport.
 * @param commands - Exact number of queued Redis commands.
 * @throws {KvAtomicCommitUnconfirmedError} On missing or failed confirmation.
 */
export function assertRedisAtomicResult(result: unknown, commands: number): void {
  if (!Array.isArray(result) || result.length !== commands) {
    throw new KvAtomicCommitUnconfirmedError('malformed_result');
  }
  for (let index = 0; index < result.length; index++) {
    if (!Object.hasOwn(result, index)) {
      throw new KvAtomicCommitUnconfirmedError('malformed_result');
    }
    const command = result[index];
    if (!Array.isArray(command) || command.length < 1 || command.length > 2) {
      throw new KvAtomicCommitUnconfirmedError('malformed_result');
    }
    if (!Object.hasOwn(command, 0)) {
      throw new KvAtomicCommitUnconfirmedError('malformed_result');
    }
    if (command[0] instanceof Error) {
      throw new KvAtomicCommitUnconfirmedError('command_failed');
    }
    if (
      command.length !== 2 || command[0] !== null || !Object.hasOwn(command, 1) ||
      command[1] === undefined
    ) {
      throw new KvAtomicCommitUnconfirmedError('malformed_result');
    }
  }
}

/**
 * Return true when `ioredis` rejected a command locally before writing because
 * a Smart Client Handoff paused writes while `enableOfflineQueue` is `false`.
 */
export function isRedisHandoffQueueError(error: unknown): boolean {
  return error instanceof Error &&
    error.message.includes('during a connection handoff') &&
    error.message.includes('enableOfflineQueue is false');
}

/**
 * Execute a queued `MULTI` transaction and confirm every command receipt.
 *
 * Returns `'conflict'` when Redis aborts the transaction with a `null` EXEC
 * reply or when `ioredis` rejects with `WatchError` before sending anything
 * after a Smart Client Handoff invalidated `WATCH`. Returns `'handoff'` when
 * `ioredis` refused to queue `MULTI`/`EXEC` locally during a handoff write
 * pause (nothing was sent; caller should retry after a short delay). Returns
 * `'committed'` when every queued command receipt is confirmed, or throws a
 * payload-free `KvAtomicCommitUnconfirmedError` on any other rejection,
 * command failure, or malformed receipt.
 */
export async function execRedisAtomic(
  multi: Pick<import('ioredis').ChainableCommander, 'exec'>,
  commands: number,
): Promise<'committed' | 'conflict' | 'handoff'> {
  let executed: unknown;
  try {
    executed = await multi.exec();
  } catch (error) {
    if (error instanceof WatchError) {
      return 'conflict';
    }
    if (isRedisHandoffQueueError(error)) {
      return 'handoff';
    }
    throw new KvAtomicCommitUnconfirmedError('execution_unconfirmed');
  }
  if (executed === null) {
    return 'conflict';
  }
  assertRedisAtomicResult(executed, commands);
  return 'committed';
}

/** Release WATCH state after a failure without masking the original error. */
export async function unwatchRedisSafely(
  client: Pick<import('ioredis').Redis, 'unwatch'>,
  onCleanupFailure: () => void,
): Promise<void> {
  try {
    await client.unwatch();
  } catch {
    onCleanupFailure();
  }
}
