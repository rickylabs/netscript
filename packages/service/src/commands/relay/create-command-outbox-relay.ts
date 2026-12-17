import {
  type ClaimedCommandOutboxRow,
  COMMAND_RELAY_FAILURE_CLASSES,
  type CommandOutboxRelease,
  type CommandRelayFailureClass,
} from '@netscript/database/commands';
import type {
  CommandOutboxRelayOptions,
  CommandOutboxSink,
  RunningCommandOutboxRelay,
} from './relay-ports.ts';
import { CommandRelayError } from './command-relay-error.ts';
import { relayAcceptance, relayDelivery } from './relay-delivery.ts';
import { observeRelay, relayPublicationContext, withRelayParent } from './relay-observer.ts';
import { commandString } from '../application/command-identity.ts';

const POLICY_CEILINGS = Object.freeze({
  batchSize: 64,
  concurrency: 64,
  leaseMs: 60000,
  maxAttempts: 10000,
  maxRetryDelayMs: 86400000,
});
/**
 * Compose one bounded decoded relay; callers own scheduling and shutdown.
 *
 * Publication precedes a live-token settlement, so a crash after acceptance redelivers
 * stable identities. Overlapping drains queue under one concurrency ceiling. stop aborts
 * new work, signals supplied publishers, and waits for all active/queued drains. Sinks that
 * ignore cancellation are still awaited. Claim/settlement errors surface to the scheduler;
 * uncertain publication settlement leaves the row leased for later expiry and redelivery.
 *
 * @example
 * ```ts
 * import { createCommandOutboxRelay, type CommandOutboxRelayOptions } from '@netscript/service/commands/relay';
 * declare const options: CommandOutboxRelayOptions;
 * const relay = createCommandOutboxRelay(options);
 * await relay.drainOnce();
 * await relay.stop();
 * ```
 */
export function createCommandOutboxRelay(
  options: CommandOutboxRelayOptions,
): RunningCommandOutboxRelay {
  for (
    const key of ['batchSize', 'concurrency', 'leaseMs', 'maxAttempts', 'maxRetryDelayMs'] as const
  ) {
    if (
      !Number.isSafeInteger(options[key]) || options[key] < 1 || options[key] > POLICY_CEILINGS[key]
    ) throw new TypeError('[netscript.command.relay] bounded policy required');
  }
  if (
    options.concurrency > options.batchSize || typeof options.classify !== 'function' ||
    typeof options.retryAt !== 'function' ||
    typeof options.clock?.now !== 'function' || typeof options.ids?.next !== 'function' ||
    options.sinks.size > 64 ||
    (options.telemetry &&
      (!options.provider || !['postgres', 'mssql', 'mysql', 'sqlite'].includes(options.provider)))
  ) {
    throw new TypeError('[netscript.command.relay] explicit valid composition required');
  }
  const { store, batchSize, concurrency, leaseMs, maxAttempts, maxRetryDelayMs, telemetry } =
    options;
  const clock = options.clock.now.bind(options.clock), nextId = options.ids.next.bind(options.ids);
  const classify = options.classify,
    retryAt = options.retryAt,
    provider = options.provider ?? 'postgres';
  const sinks = new Map<string, CommandOutboxSink>();
  for (const [key, sink] of options.sinks) {
    if (
      !commandString(key) || !key.trim() || key !== sink.id || typeof sink.publish !== 'function'
    ) throw new TypeError('[netscript.command.relay] invalid sink registry');
    sinks.set(key, Object.freeze({ id: key, publish: sink.publish.bind(sink) }));
  }
  function now(): Date {
    const value = clock();
    if (!(value instanceof Date) || !Number.isFinite(value.getTime())) {
      throw new TypeError('[netscript.command.relay] invalid clock');
    }
    return new Date(value.getTime());
  }
  function failure(error: unknown): CommandRelayFailureClass {
    if (error instanceof CommandRelayError) return error.failure;
    try {
      const value = classify(error);
      if (COMMAND_RELAY_FAILURE_CLASSES.includes(value)) return value;
    } catch { /* Invalid classifier is finite configuration failure. */ }
    return 'misconfigured';
  }
  // Until the store distinguishes interruptions from failures, cap total claims.
  // Allow three replacement claims after the ordinary budget, even for small budgets.
  const claimCeiling = maxAttempts + 3;
  async function release(
    row: ClaimedCommandOutboxRow,
    classification: CommandRelayFailureClass,
    signal: AbortSignal,
    unstarted: Set<ClaimedCommandOutboxRow>,
  ): Promise<void> {
    const current = now();
    let request: CommandOutboxRelease = {
      id: row.id,
      claimToken: row.claimToken,
      now: current,
      failure: classification,
      disposition: 'terminal',
      terminalAt: current,
    };
    if (row.attemptCount < maxAttempts) {
      try {
        const at = retryAt(row.attemptCount, new Date(current.getTime()));
        if (
          !(at instanceof Date) || !Number.isFinite(at.getTime()) ||
          at.getTime() <= current.getTime() || at.getTime() - current.getTime() > maxRetryDelayMs
        ) throw new TypeError('invalid retry');
        request = {
          id: row.id,
          claimToken: row.claimToken,
          now: current,
          failure: classification,
          disposition: 'retry',
          retryAt: new Date(at.getTime()),
        };
      } catch {
        request = { ...request, failure: 'misconfigured' };
      }
    }
    if (signal.aborted || row.claimUntil <= current) return;
    unstarted.delete(row);
    await store.release(request);
  }
  const stopping = new AbortController(), active = new Set<Promise<number>>();
  let tail: Promise<void> = Promise.resolve(),
    stopped = false,
    stopPromise: Promise<void> | undefined;
  async function drain(signal: AbortSignal): Promise<number> {
    if (signal.aborted) return 0;
    const token = nextId();
    if (!commandString(token) || !token.trim()) {
      throw new TypeError('[netscript.command.relay] invalid lease generation');
    }
    const rows = await store.claim(
      { limit: batchSize, leaseMs, now: now(), claimToken: token },
      signal,
    );
    if (rows.length > batchSize || rows.some((row) => row.claimToken !== token)) {
      throw new CommandRelayError('invalid_response');
    }
    let cursor = 0, published = 0;
    // A publisher may ignore cancellation indefinitely. Return the unstarted
    // part of this bounded batch without waiting for that publisher. Each row
    // gets one fenced attempt, even when another release throws or loses its lease.
    const unstarted = new Set(rows);
    let returns: Promise<PromiseSettledResult<void>[]> | undefined;
    function onAbort() {
      const remaining = unstarted.values();
      async function returnRows(): Promise<void> {
        const failures: unknown[] = [];
        for (const row of remaining) {
          try {
            const current = now();
            if (row.claimUntil <= current) continue;
            await store.release({
              id: row.id,
              claimToken: row.claimToken,
              now: current,
              failure: 'unavailable',
              disposition: 'retry',
              retryAt: new Date(current.getTime() + 1),
            });
          } catch (error) {
            failures.push(error);
          }
        }
        if (failures.length) throw failures[0];
      }
      returns = Promise.allSettled(
        Array.from({ length: Math.min(concurrency, unstarted.size) }, returnRows),
      );
    }

    async function deliver(row: ClaimedCommandOutboxRow): Promise<boolean> {
      if (signal.aborted || row.claimUntil <= now()) return false;
      if (!Number.isSafeInteger(row.attemptCount) || row.attemptCount < 1) {
        await release(row, 'misconfigured', signal, unstarted);
        return false;
      }
      if (row.attemptCount > claimCeiling) {
        await release(row, 'timeout', signal, unstarted);
        return false;
      }
      let delivery;
      try {
        delivery = relayDelivery(row);
        if (!sinks.has(delivery.destination)) throw new CommandRelayError('misconfigured');
      } catch (error) {
        await release(row, failure(error), signal, unstarted);
        return false;
      }
      const sink = sinks.get(delivery.destination);
      if (!sink) throw new CommandRelayError('misconfigured');
      const start = {
        name: row.commandName,
        definitionVersion: row.commandVersion,
        provider,
        isolation: 'default' as const,
        idempotency: 'claimed' as const,
      };
      return await withRelayParent(
        delivery,
        () =>
          observeRelay(telemetry, 'traceRelay', start, async () => {
            if (signal.aborted) return false;
            let acceptance;
            try {
              acceptance = await observeRelay(telemetry, 'tracePublish', start, async () => {
                const message = relayPublicationContext(delivery, Boolean(telemetry));
                // Observers can await work before invoking us. Recheck at dispatch.
                if (row.claimUntil <= now()) return false as const;
                signal.throwIfAborted();
                unstarted.delete(row);
                return relayAcceptance(await sink.publish(message, signal));
              }, (result) => result !== false);
            } catch (error) {
              if (!signal.aborted) {
                await release(row, failure(error), signal, unstarted);
              }
              return false;
            }
            if (acceptance === false) return false;
            const publishedAt = now();
            const remaining = row.claimUntil.getTime() - publishedAt.getTime();
            if (!(remaining > 0)) return false;
            // A checked acknowledgement can arrive during stop. Keep the original lease
            // fence and give only that final settlement a fresh cooperative deadline.
            let settlement = signal;
            if (signal.aborted) {
              if (!stopping.signal.aborted || !acceptance) return false;
              settlement = AbortSignal.timeout(Math.min(remaining, 500));
            }
            // Settlement failures deliberately surface: uncertain commit cannot be repaired by releasing a lease.
            return await store.markPublished({
              id: row.id,
              claimToken: row.claimToken,
              publishedAt,
              ...(acceptance === undefined ? {} : { acceptance }),
            }, settlement);
          }, (value) => value),
      );
    }
    async function worker(): Promise<void> {
      while (!signal.aborted && cursor < rows.length) {
        const row = rows[cursor++];
        if (await deliver(row)) published++;
      }
    }
    if (signal.aborted) onAbort();
    else signal.addEventListener('abort', onAbort, { once: true });
    const outcomes = await Promise.allSettled(
      Array.from({ length: Math.min(concurrency, rows.length) }, () => worker()),
    );
    signal.removeEventListener('abort', onAbort);
    const returned = returns ? await returns : [];
    for (const outcome of [...outcomes, ...returned]) {
      if (outcome.status === 'rejected') throw outcome.reason;
    }
    return published;
  }
  return Object.freeze<RunningCommandOutboxRelay>({
    drainOnce(signal) {
      if (stopped) return Promise.resolve(0);
      const combined = signal ? AbortSignal.any([stopping.signal, signal]) : stopping.signal;
      const task = tail.then(() => drain(combined));
      active.add(task);
      task.then(() => active.delete(task), () => active.delete(task));
      tail = task.then(() => {}, () => {});
      return task;
    },
    stop() {
      if (!stopPromise) {
        stopped = true;
        stopping.abort();
        stopPromise = Promise.allSettled([...active]).then(() => {});
      }
      return stopPromise;
    },
  });
}
