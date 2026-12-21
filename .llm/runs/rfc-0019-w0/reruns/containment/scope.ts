// W0 experiment only. The caller gets terminal operations with no arbitrary SQL or generic results.
import { Effect, Exit } from 'effect';

export type Decision = 'commit' | 'rollback';
export type Fault = Readonly<{ code: 'db.tx.context_mismatch' | 'db.operation_failed' }>;
export const mismatch: Fault = Object.freeze({ code: 'db.tx.context_mismatch' });
const failed: Fault = Object.freeze({ code: 'db.operation_failed' });
export type Native = Readonly<{
  ping: () => Promise<1>;
  ids: () => Promise<readonly number[]>;
  append: () => Promise<void>;
}>;
export type Deferred = Readonly<{
  ping: () => Effect.Effect<1, Fault>;
  ids: () => Effect.Effect<readonly number[], Fault>;
  append: () => Effect.Effect<void, Fault>;
}>;

// Per invocation. Forget the backing operations, including the Effect transaction context,
// while the driver still owns the connection. Retained functions cannot acquire a new binding.
function lease(operations: Native) {
  let current: Native | undefined = operations;
  let pending: Promise<unknown> | undefined;
  const revoke = () => {
    current = undefined;
  };
  async function invoke<T>(select: (ops: Native) => Promise<T>): Promise<T> {
    if (!current || pending) throw mismatch;
    try {
      const result = select(current);
      pending = result;
      return await result;
    } catch {
      throw failed;
    } finally {
      pending = undefined;
    }
  }
  // Freeze individual lexical methods too. Neither the receiver nor user-supplied arguments
  // can substitute an operation, transaction, tenant or statement.
  const view = Object.freeze({
    __proto__: null,
    ping: Object.freeze(() => invoke((x) => x.ping())),
    ids: Object.freeze(() => invoke((x) => x.ids())),
    append: Object.freeze(() => invoke((x) => x.append())),
  });
  async function finish() {
    revoke();
    if (pending) {
      // Unsupported fire-and-forget work must settle before rollback can release the session.
      await pending.catch(() => {});
      throw mismatch;
    }
  }
  return { view, revoke, finish };
}

export async function nativeScope(
  operations: Native,
  signal: AbortSignal,
  body: (api: Native) => Promise<Decision>,
): Promise<void> {
  const scope = lease(operations);
  signal.throwIfAborted();
  signal.addEventListener('abort', scope.revoke, { once: true });
  try {
    const decision = await body(scope.view);
    signal.throwIfAborted();
    if (decision !== 'commit') throw new Error('rollback');
  } finally {
    scope.revoke();
    signal.removeEventListener('abort', scope.revoke);
    await scope.finish();
  }
}

function lazy<T>(op: () => Promise<T>) {
  // Only a thunk for the guarded operation is deferred. No Drizzle object is an Effect operand.
  return Object.freeze(() =>
    Effect.tryPromise({
      try: () => op(),
      catch: (error): Fault => error === mismatch ? mismatch : failed,
    })
  );
}

export async function effectScope(
  operations: Native,
  body: (api: Deferred) => Effect.Effect<Decision, Fault | 'rejected'>,
): Promise<Exit.Exit<Decision, Fault | 'rejected'>> {
  const scope = lease(operations);
  const view = Object.freeze({
    __proto__: null,
    ping: lazy(scope.view.ping),
    ids: lazy(scope.view.ids),
    append: lazy(scope.view.append),
  });
  // The callback runs in an empty Effect runtime. Only private operations re-enter
  // the transaction context. Interrupts run this finalizer before reaching the driver.
  try {
    return await Effect.runPromiseExit(Effect.ensuring(
      Effect.suspend(() => body(view)),
      Effect.sync(scope.revoke),
    ));
  } finally {
    await scope.finish();
  }
}
