import { AsyncLocalStorage } from "node:async_hooks";
import { Cause, Option } from "effect";
import {
  type Dispatch,
  effectDatabase,
  promiseDatabase,
} from "../../reruns/executor/builders.ts";
import type { Physical, Pool } from "./pool.ts";

const brand = Symbol("W0 transaction");
export interface Handle {
  readonly [brand]: true;
  readonly target: string;
  readonly spaces: readonly string[];
  readonly depth: number;
  readonly signal: AbortSignal;
}
export type Tenant = "tenant-sentinel-A" | "tenant-sentinel-B";
export type Options = {
  target?: string;
  tenant?: Tenant;
  signal?: AbortSignal;
};
type Callback<T> = (tx: Handle) => Promise<T>;
export interface TransactionPort {
  transaction<T>(fn: Callback<T>, options?: Options): Promise<T>;
}
const fault = (code: string, retryable = false, state?: string) =>
  Object.freeze({ code, retryable, state: state ?? null });
export const mismatch = fault("db.tx.context_mismatch");
export const cancelled = fault("AbortError");
export const unknownCommit = fault("db.tx.unknown_commit_outcome");
export const timeout = fault("db.connection.timeout", true);
export const unavailable = fault("db.connection.unavailable", true);
export const constraint = fault("db.constraint.unique", false, "23505");
export const committedCleanup = fault("committed_cleanup_failed");
export const rolledBack = fault("ROLLBACK");
export const rejected = fault("callback_rejected");
type Failure = typeof mismatch;
const failures = new Set([
  mismatch,
  cancelled,
  unknownCommit,
  unavailable,
  timeout,
  constraint,
  rolledBack,
  committedCleanup,
  rejected,
]);

// Compare only private sentinel identities, also through Drizzle's two query error types.
export function failure(error: unknown): Failure {
  for (let i = 0; i < 5 && error && typeof error === "object"; i++) {
    if (failures.has(error as Failure)) return error as Failure;
    if (Cause.isCause(error)) {
      error = Option.getOrUndefined(Cause.findErrorOption(error));
    } else error = Reflect.get(error, "cause");
  }
  return rejected;
}

// Only applied to the direct, reserved driver's error, never to a thrown callback value.
function serverCode(error: unknown): string | undefined {
  if (!(error instanceof Error)) return;
  const reason = "reason" in error ? error.reason : undefined;
  const cause = reason && typeof reason === "object" && "cause" in reason
    ? reason.cause
    : error;
  if (
    !(cause instanceof Error) || !("code" in cause) ||
    typeof cause.code !== "string"
  ) return;
  if (
    cause.code === "57014" &&
    cause.message !== "canceling statement due to user request"
  ) return;
  return cause.code;
}

export async function deadline<T>(work: Promise<T>, ms = 2000): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      work,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(unavailable), ms);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

// connect() does not accept an AbortSignal on the native path. Cancel the caller
// immediately, and check a late, untouched lease back in without issuing SQL.
export function checkout(pool: Pool, signal?: AbortSignal): Promise<Physical> {
  if (signal?.aborted) return Promise.reject(cancelled);
  return new Promise((resolve, reject) => {
    const abort = () => reject(cancelled);
    signal?.addEventListener("abort", abort, { once: true });
    pool.acquire().then((connection) => {
      signal?.removeEventListener("abort", abort);
      if (signal?.aborted) {
        void connection.release(false).catch(() => pool.close()).catch(
          () => {},
        );
      } else resolve(connection);
    }, (error) => {
      signal?.removeEventListener("abort", abort);
      const message = error instanceof Error ? error.message : "";
      const expired =
        /^@drizzle\/postgres: pool acquire timed out after /.test(message) ||
        message === "PgPool: Timed out waiting for a pooled connection";
      reject(signal?.aborted ? cancelled : expired ? timeout : unavailable);
    });
  });
}

type Root = {
  connection: Physical;
  tenant: Tenant;
  stop: AbortController;
  uncertain: boolean;
  pending?: Promise<unknown>;
  current?: Frame;
};
type Frame = {
  root: Root;
  handle: Handle;
  closed: boolean;
  child?: Promise<unknown>;
  failed?: Failure;
  owner: symbol;
};
const ambient = new AsyncLocalStorage<Frame>();
const state =
  "SELECT pg_backend_pid() AS pid, current_user, coalesce(current_setting('netscript.tenant_id',true),'') AS tenant";

function check(frame: Frame) {
  const root = frame.root;
  if (
    frame.closed || root.stop.signal.aborted || root.uncertain ||
    frame.failed ||
    root.current !== frame || ambient.getStore() !== frame || root.pending
  ) throw mismatch;
}

async function command(
  root: Root,
  text: string,
  expected: string,
  signal?: AbortSignal,
) {
  if (root.stop.signal.aborted) throw cancelled;
  if (root.uncertain) throw unavailable;
  const timeout = AbortSignal.timeout(1800);
  try {
    const response = await deadline(
      root.connection.query(
        text,
        [],
        signal ? AbortSignal.any([signal, timeout]) : timeout,
      ),
    );
    if (text === "COMMIT" && response.command === "ROLLBACK") throw rolledBack;
    if (response.command !== expected) throw unavailable;
    return response.rows;
  } catch (error) {
    root.uncertain = true;
    if (error === rolledBack) throw rolledBack;
    if (text === "COMMIT") {
      // A local abort on its own says nothing about a COMMIT already on the wire.
      const state = serverCode(error);
      if (state === "57014" && root.stop.signal.aborted) throw cancelled;
      throw state === "23505" ? constraint : unknownCommit;
    }
    throw root.stop.signal.aborted ? cancelled : unavailable;
  }
}

// Hooks are private test observers. Application callbacks never see a connection or a pool.
export type Hooks = {
  checkout?: (pid: number, role: string, tenant: string) => void;
  sealed?: (depth: number) => Promise<void>;
  released?: (retired: boolean) => void;
  progress?: (
    event: "dispatch" | "refusal" | "settled",
    failed?: boolean,
  ) => void;
};

// Remove Drizzle nesting at the type boundary and on both runtime entry points.
// In rc.6 native pg-proxy rejects with a generic error. Never depend on that
// implementation or the repository SQL allowlist to enforce ownership.
function queriesOnly<T extends object>(db: T): Omit<T, "transaction"> {
  const deny = () => {
    throw mismatch;
  };
  for (const target of [db, Reflect.get(db, "session")]) {
    Object.defineProperty(target, "transaction", { value: deny });
  }
  return db;
}

export function port(
  pool: Pool,
  allowed: ReadonlySet<string>,
  hooks: Hooks = {},
) {
  const owner = Symbol();
  const permitted = new Set(allowed);
  const bindings = new WeakMap<Handle, { frame: Frame; send: Dispatch }>();

  function bind(frame: Frame): Dispatch {
    // Erasing the binding on exit also drops the physical connection from retained builders.
    let active: Frame | undefined = frame;
    const dispatch: Dispatch = async (text, params, arrays, fiber) => {
      const scope = active;
      try {
        if (!scope || fiber?.aborted || !permitted.has(text)) throw mismatch;
        check(scope);
      } catch {
        hooks.progress?.("refusal");
        throw mismatch;
      }
      const root = scope.root;
      const interrupt = () => root.stop.abort();
      fiber?.addEventListener("abort", interrupt, { once: true });
      const run = async () => {
        hooks.progress?.("dispatch");
        let failed = true;
        try {
          const result = arrays
            ? await root.connection.values(text, params, root.stop.signal)
            : (await root.connection.query(text, params, root.stop.signal))
              .rows;
          if (root.stop.signal.aborted) throw cancelled;
          failed = false;
          return [...result];
        } catch (error) {
          if (root.stop.signal.aborted) throw cancelled;
          if (serverCode(error) === "23505") {
            scope.failed = constraint;
            throw constraint;
          }
          root.uncertain = true;
          throw unavailable;
        } finally {
          fiber?.removeEventListener("abort", interrupt);
          hooks.progress?.("settled", failed);
        }
      };
      const pending = run();
      root.pending = pending;
      try {
        return await pending;
      } finally {
        root.pending = undefined;
      }
    };
    revocations.set(frame, () => {
      active = undefined;
    });
    return dispatch;
  }
  const revocations = new WeakMap<Frame, () => void>();
  function resolve(tx: Handle, driver: Pool["driver"]) {
    if (driver !== pool.driver) throw mismatch;
    const binding = bindings.get(tx);
    if (!binding) throw mismatch;
    check(binding.frame);
    return binding.send;
  }

  async function invoke<T>(
    root: Root,
    fn: Callback<T>,
    parent?: Frame,
  ): Promise<T> {
    if (root.stop.signal.aborted) throw cancelled;
    const depth = parent ? parent.handle.depth + 1 : 0;
    const handle: Handle = Object.freeze({
      [brand]: true as const,
      target: "primary",
      spaces: Object.freeze(["parity"]),
      depth,
      signal: root.stop.signal,
    });
    const frame: Frame = { root, handle, closed: false, owner };
    root.current = frame;
    bindings.set(handle, { frame, send: bind(frame) });
    let answer: { value: T } | { error: Failure };
    try {
      answer = { value: await ambient.run(frame, () => fn(handle)) };
    } catch (error) {
      const reason = failure(error);
      if (reason === cancelled) root.stop.abort();
      answer = { error: reason };
    } finally {
      frame.closed = true;
      bindings.delete(handle);
      revocations.get(frame)!();
      revocations.delete(frame);
      if (root.pending || frame.child) {
        // No command may follow an abandoned query or unjoined savepoint.
        root.stop.abort();
        const active = [root.pending, frame.child].filter(Boolean);
        await deadline(Promise.allSettled(active)).catch(() => {
          root.uncertain = true;
        });
      }
      root.current = undefined;
      await hooks.sealed?.(depth);
    }
    if (root.stop.signal.aborted) throw cancelled;
    if (root.uncertain) throw unavailable;
    if (frame.failed) throw frame.failed;
    if ("error" in answer) throw answer.error;
    return answer.value;
  }

  async function nested<T>(parent: Frame, fn: Callback<T>, options: Options) {
    check(parent);
    const root = parent.root;
    if (
      parent.owner !== owner ||
      options.tenant !== undefined && options.tenant !== root.tenant ||
      options.signal !== undefined && options.signal !== root.stop.signal
    ) throw mismatch;
    root.current = undefined;
    const name = "w0_" + (parent.handle.depth + 1);
    async function savepoint() {
      await command(root, "SAVEPOINT " + name, "SAVEPOINT");
      try {
        const value = await invoke(root, fn, parent);
        await command(root, "RELEASE SAVEPOINT " + name, "RELEASE");
        return value;
      } catch (error) {
        if (!root.stop.signal.aborted && !root.uncertain) {
          await command(
            root,
            "ROLLBACK TO SAVEPOINT " + name,
            "ROLLBACK",
            root.stop.signal,
          );
          await command(root, "RELEASE SAVEPOINT " + name, "RELEASE");
        }
        throw error;
      }
    }
    const work = savepoint();
    parent.child = work;
    try {
      return await work;
    } finally {
      parent.child = undefined;
      if (!parent.closed) root.current = parent;
    }
  }

  async function transaction<T>(
    fn: Callback<T>,
    options: Options = {},
  ): Promise<T> {
    if (options.target !== undefined && options.target !== "primary") {
      throw mismatch;
    }
    const parent = ambient.getStore();
    if (parent) return await nested(parent, fn, options);
    const tenant = options.tenant;
    if (tenant !== "tenant-sentinel-A" && tenant !== "tenant-sentinel-B") {
      throw mismatch;
    }
    if (options.signal?.aborted) throw cancelled;
    const connection = await checkout(pool, options.signal);
    if (options.signal?.aborted) {
      await deadline(connection.release(false)).catch(() =>
        pool.close().catch(() => {})
      );
      throw cancelled;
    }
    const root: Root = {
      connection,
      tenant,
      stop: new AbortController(),
      uncertain: false,
    };
    const cancel = () => root.stop.abort();
    options.signal?.addEventListener("abort", cancel, { once: true });
    let reusable = false;
    let primary: unknown;
    try {
      const [row] = await command(root, state, "SELECT");
      if (
        row.current_user !== "tenant_runtime" || row.tenant !== "" ||
        typeof row.pid !== "number"
      ) throw unavailable;
      hooks.checkout?.(row.pid, row.current_user, row.tenant);
      await command(root, "BEGIN", "BEGIN");
      await command(root, "SET LOCAL ROLE netscript_app_tenant", "SET");
      await command(
        root,
        tenant === "tenant-sentinel-A"
          ? "SELECT set_config('netscript.tenant_id','tenant-sentinel-A',true)"
          : "SELECT set_config('netscript.tenant_id','tenant-sentinel-B',true)",
        "SELECT",
      );
      let value: T;
      try {
        value = await invoke(root, fn);
      } catch (error) {
        // On cancellation or unknown protocol state, destroy. Never queue ROLLBACK there.
        if (root.stop.signal.aborted) throw cancelled;
        if (root.uncertain) throw unavailable;
        await command(root, "ROLLBACK", "ROLLBACK", root.stop.signal);
        if (root.stop.signal.aborted) throw cancelled;
        reusable = true;
        throw error;
      }
      // A sent COMMIT can no longer be converted into cancellation. Its reply decides.
      await command(root, "COMMIT", "COMMIT");
      reusable = true;
      return value;
    } catch (error) {
      primary = error;
      throw error;
    } finally {
      options.signal?.removeEventListener("abort", cancel);
      const retire = !reusable || root.stop.signal.aborted || root.uncertain;
      await deadline(connection.release(retire)).then(
        () => hooks.released?.(retire),
        () => {
          // Do not mask a known cancellation, constraint failure or unknown commit with
          // a transient cleanup error. Failed release is never reported as successful.
          if (primary === undefined) throw committedCleanup;
        },
      );
    }
  }
  return {
    transaction,
    native: (tx: Handle) => queriesOnly(promiseDatabase(resolve(tx, "native"))),
    effect: (tx: Handle) => queriesOnly(effectDatabase(resolve(tx, "effect"))),
  };
}
