import { type Context, context } from '@opentelemetry/api';

const pollKey = Symbol('nextDue');

interface Poll {
  readonly sql: string;
  matches: number;
  closed: boolean;
  emit?: () => void;
}

/** Private capability of the compact helper. Only the store can confirm a validated empty poll. */
export async function observeNextDue<T>(
  sql: string,
  read: (empty: () => void) => Promise<T>,
): Promise<T> {
  const poll: Poll = { sql, matches: 0, closed: false };
  const scope = context.active().setValue(pollKey, poll);
  let empty = false;
  let succeeded = false;
  try {
    const result = await context.with(scope, () =>
      read(() => {
        empty = true;
      }));
    succeeded = true;
    return result;
  } finally {
    poll.closed = true;
    // Missing/duplicate hooks, rejection and cancellation cannot confirm one idle statement.
    if (!succeeded || !empty || poll.matches !== 1) poll.emit?.();
    poll.emit = undefined;
  }
}

/** Claim at most one matching physical query. Unrelated statements use normal instrumentation. */
export function pollObservation(parent: Context | undefined, sql: string): Poll | undefined {
  const poll = parent?.getValue(pollKey) as Poll | undefined;
  if (!poll || poll.closed || poll.sql !== sql) return undefined;
  poll.matches++;
  return poll.matches === 1 ? poll : undefined;
}

/** Time the driver callback itself, excluding Prisma decoding and store validation. */
export function runPollQuery<T>(
  poll: Poll,
  query: () => T,
  record: (start: number, end: number, failed: boolean) => void,
): T {
  const start = performance.timeOrigin + performance.now();
  function finish(failed: boolean) {
    const end = performance.timeOrigin + performance.now();
    function emit() {
      try {
        record(start, end, failed);
      } catch {
        // A broken provider must not replace the database result or exception.
      }
    }
    if (failed || poll.closed) emit();
    else poll.emit = emit;
  }
  function reject(reason: unknown): never {
    finish(true);
    throw reason;
  }

  let result: T;
  try {
    result = query();
  } catch (reason) {
    return reject(reason);
  }
  if (
    result && typeof result === 'object' && 'then' in result && typeof result.then === 'function'
  ) {
    return Promise.resolve(result).then((value) => {
      finish(false);
      return value;
    }, reject) as T;
  }
  finish(false);
  return result;
}
