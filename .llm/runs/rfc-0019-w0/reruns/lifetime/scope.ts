// W0 only. A callback receives fixed operations, never a session, ORM or SQL constructor.
import { Cause, Effect, Exit } from 'effect';

export type Operations = { ping: 1; ids: readonly number[]; append: void; wait: void };
export type Native = { readonly [K in keyof Operations]: () => Promise<Operations[K]> };
export type Deferred = {
  readonly [K in keyof Operations]: () => Effect.Effect<Operations[K], Fault>;
};
export type Private = {
  [K in keyof Operations]: (signal: AbortSignal) => Promise<Operations[K]>;
};
export type Callback =
  | { driver: 'native'; run: (ops: Native) => Promise<unknown> }
  | { driver: 'effect'; run: (ops: Deferred) => Effect.Effect<unknown, unknown> };
export const mismatch = Object.freeze({ code: 'db.tx.context_mismatch', retryable: false });
const failed = Object.freeze({ code: 'db.operation_failed', retryable: false });
export type Fault = typeof mismatch | typeof failed;
type Decision =
  | 'commit'
  | 'rollback'
  | 'rejected'
  | 'aborted'
  | 'interrupted'
  | typeof mismatch.code;

function lease(operations: Private) {
  let current: Private | undefined = operations;
  let pending: Promise<unknown> | undefined;
  let tainted = false;
  const stop = new AbortController();
  const revoke = () => {
    current = undefined;
  };
  const cancel = () => {
    revoke();
    stop.abort();
  };
  async function invoke<T>(
    select: (ops: Private, signal: AbortSignal) => Promise<T>,
    fiber?: AbortSignal,
  ): Promise<T> {
    if (!current || pending) throw mismatch;
    fiber?.addEventListener('abort', cancel, { once: true });
    try {
      if (fiber?.aborted) {
        cancel();
        throw mismatch;
      }
      const result = select(current, stop.signal);
      pending = result;
      return await result;
    } catch {
      tainted = true;
      revoke();
      throw stop.signal.aborted ? mismatch : failed;
    } finally {
      fiber?.removeEventListener('abort', cancel);
      pending = undefined;
    }
  }
  function method<T>(select: (ops: Private, signal: AbortSignal) => Promise<T>) {
    return {
      now: Object.freeze(() => invoke(select)),
      // Defer the check itself. Effect operands contain no query builder or driver service.
      later: Object.freeze(() =>
        Effect.tryPromise({
          try: (signal) => invoke(select, signal),
          catch: (error): Fault => error === mismatch ? mismatch : failed,
        })
      ),
    };
  }
  const ping = method((ops, s) => ops.ping(s)), ids = method((ops, s) => ops.ids(s));
  const append = method((ops, s) => ops.append(s)), wait = method((ops, s) => ops.wait(s));
  const native = Object.freeze({
    __proto__: null,
    ping: ping.now,
    ids: ids.now,
    append: append.now,
    wait: wait.now,
  });
  const effect = Object.freeze({
    __proto__: null,
    ping: ping.later,
    ids: ids.later,
    append: append.later,
    wait: wait.later,
  });
  async function seal() {
    revoke();
    if (pending) {
      // Never issue transaction control on top of abandoned work.
      cancel();
      await pending.catch(() => {});
    }
    return { cancelled: stop.signal.aborted, tainted };
  }
  return { native, effect, cancel, revoke, seal };
}

export async function scoped(ops: Private, callback: Callback, signal: AbortSignal) {
  const scope = lease(ops);
  signal.addEventListener('abort', scope.cancel, { once: true });
  let decision: Decision = 'rejected';
  try {
    signal.throwIfAborted();
    let value: unknown;
    if (callback.driver === 'native') {
      value = await callback.run(scope.native);
    } else {
      // Empty runtime. Only private operations enter the driver runtime.
      const result = await Effect.runPromiseExit(
        Effect.ensuring(
          Effect.suspend(() => callback.run(scope.effect)),
          Effect.sync(scope.revoke),
        ),
        { signal },
      );
      if (Exit.isFailure(result)) {
        if (Cause.hasInterruptsOnly(result.cause)) decision = 'interrupted';
        throw failed;
      }
      value = result.value;
    }
    decision = value === 'commit' || value === 'rollback' ? value : mismatch.code;
  } catch {
    // Never return the callback's thrown object, a database error or an Effect Cause.
  } finally {
    scope.revoke();
    signal.removeEventListener('abort', scope.cancel);
  }
  const { cancelled, tainted } = await scope.seal();
  const discard = cancelled || signal.aborted || decision === 'interrupted' || tainted;
  if (discard && decision !== 'interrupted') decision = signal.aborted ? 'aborted' : 'rejected';
  return { decision, discard };
}
