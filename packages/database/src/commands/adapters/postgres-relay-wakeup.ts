import { type Context, context, ROOT_CONTEXT, trace } from '@opentelemetry/api';
import type { PostgresCommandRecoveryOptions } from './postgres-relay-recovery.ts';

/** One dedicated LISTEN connection, outside the application pool. */
export interface PostgresRelayListener {
  /** Resolve after subscribing. Await cleanup before releasing the reserved slot. */
  listen(wake: () => void, signal: AbortSignal): Promise<() => Promise<void>>;
}

/** Best-effort hints on the application's root connection pool. */
export interface PostgresOutboxNotifier {
  /** Invoke only after successful commit. Concurrent requests share one pending hint. */
  (signal: AbortSignal): Promise<void>;
  /** Drop queued hints and await the physical in-flight query before disconnecting. */
  close(): Promise<void>;
  /** Count batches dropped by shutdown, failure or timeout without recording payloads. */
  readonly dropped: number;
}

function validateChannel(channel: string) {
  if (typeof channel !== 'string' || !/^[A-Za-z_][A-Za-z0-9_]{0,62}$/.test(channel)) {
    throw new TypeError('Invalid PostgreSQL relay channel');
  }
}

/**
 * Prepare a lazy subscriber. The PostgreSQL driver resubscribes on connection loss.
 * A successful subscription (including reconnection) wakes a fresh scan.
 * @example
 * ```ts
 * const listener = createPostgresRelayListener({connectionString:'postgres://localhost/db', channel:'events'});
 * ```
 */
export function createPostgresRelayListener(
  { connectionString, channel }: { connectionString: string; channel: string },
): PostgresRelayListener {
  validateChannel(channel);
  // Parser errors can include the whole connection string.
  const protocol = typeof connectionString === 'string'
    ? URL.parse(connectionString)?.protocol
    : undefined;
  if (protocol !== 'postgres:' && protocol !== 'postgresql:') {
    throw new TypeError('PostgreSQL relay connection string required');
  }
  return Object.freeze<PostgresRelayListener>({
    async listen(wake, signal) {
      signal.throwIfAborted();
      const { default: postgres } = await import('postgres');
      signal.throwIfAborted();
      const sql = postgres(connectionString, { max: 1, connect_timeout: 2, fetch_types: false });
      const cancelled = Promise.withResolvers<never>();
      let closed: Promise<void> | undefined;
      function close() {
        signal.removeEventListener('abort', cancel);
        return closed ??= sql.end({ timeout: 0 });
      }
      function cancel() {
        // Settle acquisition before ending the socket rejects the pending LISTEN.
        // The catch below still awaits shutdown and propagates cleanup failures.
        cancelled.reject(signal.reason);
        void close().catch(() => {});
      }
      function hint() {
        if (!closed && !signal.aborted) wake();
      }
      signal.addEventListener('abort', cancel, { once: true });
      try {
        await Promise.race([sql.listen(channel, hint, hint), cancelled.promise]);
        signal.throwIfAborted();
        return close;
      } catch (error) {
        await close();
        throw error;
      }
    },
  });
}

type Hint = { owner: Context; done: Promise<void>; finish(drop: boolean): void };

function sameOwner(left: Context, right: Context): boolean {
  if (left === right) return true;
  const a = trace.getSpanContext(left);
  const b = trace.getSpanContext(right);
  return !!a && !!b && a.traceId === b.traceId && a.spanId === b.spanId &&
    a.traceFlags === b.traceFlags && !!a.isRemote === !!b.isRemote;
}

/**
 * Coalesce payload-free hints. A timeout releases callers but never frees the physical
 * query slot early. Lost hints are recovered by the runner's periodic scan.
 * @example
 * ```ts
 * import {
 *   createPostgresOutboxNotifier,
 *   type PostgresCommandRecoveryOptions,
 * } from '@netscript/database/commands/postgres';
 *
 * declare const root: PostgresCommandRecoveryOptions['root'];
 * const notify = createPostgresOutboxNotifier(root, 'events');
 * await notify(new AbortController().signal);
 * await notify.close();
 * ```
 */
export function createPostgresOutboxNotifier(
  root: PostgresCommandRecoveryOptions['root'],
  channel: string,
): PostgresOutboxNotifier {
  validateChannel(channel);
  if (typeof root?.$transaction !== 'function' || typeof root.$queryRawUnsafe !== 'function') {
    throw new TypeError('An application-owned root client is required');
  }
  let closed = false, dropped = 0;
  let running: Promise<void> | undefined, queued: Hint | undefined;
  function pump() {
    if (running || !queued || closed) return;
    const batch = queued;
    queued = undefined;
    running = Promise.resolve().then(async () => {
      // close() can run after reserving the slot but before this microtask.
      if (closed) return batch.finish(true);
      try {
        // The previous query's finally may have pumped this batch. Await even
        // a lazy Prisma promise inside the owner's scope, through dispatch.
        await context.with(batch.owner, async () => {
          await root.$queryRawUnsafe("SELECT pg_notify($1::text, '')::text", channel);
        });
        batch.finish(false);
      } catch {
        batch.finish(true);
      }
    }).finally(() => {
      running = undefined;
      pump();
    });
  }
  function notify(signal: AbortSignal): Promise<void> {
    if (closed || signal.aborted) return Promise.resolve();
    const owner = context.active();
    if (queued) {
      // A payload-free wake shared across owners belongs to the relay.
      // Once shared, later callers cannot claim it for their own trace.
      if (!sameOwner(queued.owner, owner)) queued.owner = ROOT_CONTEXT;
      return queued.done;
    }
    const { promise, resolve } = Promise.withResolvers<void>();
    let settled = false;
    const timer = setTimeout(() => batch.finish(true), 100);
    const batch: Hint = {
      owner,
      done: promise,
      finish(drop) {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (drop) dropped++;
        if (queued === batch) queued = undefined;
        resolve();
      },
    };
    queued = batch;
    pump();
    return promise;
  }
  return Object.freeze(Object.defineProperty(
    Object.assign(notify, {
      async close() {
        closed = true;
        queued?.finish(true);
        await running;
      },
    }),
    'dropped',
    { get: () => dropped },
  ) as PostgresOutboxNotifier);
}
