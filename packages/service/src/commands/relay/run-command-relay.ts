import {
  type CommandOutboxSettlement,
  type CommandPendingRow,
  CommandRecoveryConfigurationError,
  type CommandRecoveryRow,
  CommandStoreError,
} from '@netscript/database/commands';
import { commandString } from '../application/command-identity.ts';
import { notifyTerminal, publish } from './runner-delivery.ts';
import { type Runner, runnerPolicy } from './runner-policy.ts';
import type { RunCommandRelayOptions } from './runner-ports.ts';

// Only acquisition is cancelled by the host. A settlement uses the independent
// drain signal, so even an AbortError there must surface during shutdown.
function cancelledAcquisition(signal: AbortSignal, error: unknown): boolean {
  if (!signal.aborted || error instanceof CommandRecoveryConfigurationError) return false;
  if (error instanceof CommandStoreError) return error.failure.kind === 'aborted';
  return error === signal.reason ||
    (error instanceof DOMException && error.code === DOMException.ABORT_ERR);
}

function fatal(error: unknown): boolean {
  return error instanceof CommandRecoveryConfigurationError ||
    (error instanceof CommandStoreError && !error.failure.retryable);
}

function validateClaims(
  rows: readonly CommandRecoveryRow[],
  runner: Runner,
  token: string,
  pending: boolean,
) {
  if (
    rows.length > runner.concurrency || new Set(rows.map((row) => row.id)).size !== rows.length ||
    rows.some((row) =>
      !commandString(row.id) || row.claimToken !== token ||
      !Number.isFinite(row.claimUntil?.getTime()) || !Number.isSafeInteger(row.remainingMs) ||
      row.remainingMs < 0 || row.remainingMs > runner.leaseMs ||
      !Number.isSafeInteger(row.attemptCount) || row.attemptCount < 1 ||
      !Number.isSafeInteger(row.failureCount) || row.failureCount < 0 ||
      (pending &&
        (!('notificationAttempts' in row) || !Number.isSafeInteger(row.notificationAttempts) ||
          Number(row.notificationAttempts) < 1))
    )
  ) {
    throw new CommandRecoveryConfigurationError('Invalid recovery claim');
  }
}

async function settle(runner: Runner, rows: CommandOutboxSettlement[], signal: AbortSignal) {
  if (!rows.length || signal.aborted) return;
  const ids = await runner.store.settle(rows, {
    maxFailures: runner.maxFailures,
    terminalPolicy: runner.terminalPolicy,
  }, signal);
  const expected = new Set(rows.map((row) => row.id));
  for (const id of ids) {
    if (!expected.delete(id)) {
      throw new CommandRecoveryConfigurationError('Invalid settlement result');
    }
  }
  if (expected.size) runner.alert('lost-lease');
}

// One wave owns at most the free slots. All handlers start in this wave, never in a
// second queue under the same lease. The shortest budget reserves time for one CAS.
async function wave(
  runner: Runner,
  pending: boolean,
  signal: AbortSignal,
  dispatchStop: AbortSignal,
): Promise<number> {
  const claim = { limit: runner.concurrency, leaseMs: runner.leaseMs, claimToken: runner.token() };
  const start = runner.now();
  if (runner.signal.aborted || signal.aborted) return 0;
  let parked = 0;
  let rows: readonly CommandRecoveryRow[];
  try {
    rows = pending
      ? await runner.store.claimPending(
        { ...claim, terminalPolicy: runner.terminalPolicy! },
        runner.signal,
      )
      : await runner.store.claimDue({
        ...claim,
        maxRecoveries: runner.maxRecoveries,
        onParked(id) {
          parked++;
          runner.alert('parked', id);
        },
      }, runner.signal);
  } catch (error) {
    if (cancelledAcquisition(runner.signal, error)) return 0;
    throw error;
  }
  if (!rows.length || signal.aborted) return parked;
  validateClaims(rows, runner, claim.claimToken, pending);

  const deadline = start + Math.min(...rows.map((row) => row.remainingMs)) - 500;
  const budget = new AbortController(), timer = new AbortController();
  const dispatch = AbortSignal.any([signal, dispatchStop, budget.signal]);
  const wait = deadline - runner.now();
  if (wait <= 0) budget.abort();
  const timeout = wait <= 0
    ? undefined
    : runner.sleep(wait, AbortSignal.any([timer.signal, signal])).then(() => {
      if (!timer.signal.aborted) budget.abort();
    });
  try {
    if (pending) {
      const results = await Promise.allSettled((rows as readonly CommandPendingRow[]).map(
        (row) => notifyTerminal(runner, row, dispatch, deadline, signal),
      ));
      for (const result of results) if (result.status === 'rejected') throw result.reason;
    } else {
      const results = await Promise.allSettled(
        rows.map((row) => publish(runner, row, dispatch, deadline)),
      );
      const batch: CommandOutboxSettlement[] = [];
      for (const result of results) {
        if (result.status === 'fulfilled' && result.value) batch.push(result.value);
      }
      await settle(runner, batch, signal);
      for (const result of results) if (result.status === 'rejected') throw result.reason;
    }
  } finally {
    timer.abort();
    await timeout;
  }
  return rows.length + parked;
}

// Establish LISTEN before the first scan. After an outage, retry in the
// background so a slow subscription cannot block the fallback poll.
async function subscribe(runner: Runner, listener: AsyncDisposableStack, wake: () => void) {
  const { wakeup } = runner;
  const stop = new AbortController();
  const signal = AbortSignal.any([runner.signal, stop.signal]);
  let failures = 0, retryAt = Infinity;
  let pending: Promise<void> | undefined;
  let fatalFailure: { error: unknown } | undefined;
  async function attempt() {
    if (!wakeup || signal.aborted) return;
    try {
      const close = await wakeup.listen(wake, signal);
      if (typeof close !== 'function') {
        throw new CommandRecoveryConfigurationError('Invalid listener cleanup');
      }
      if (listener.disposed) {
        try {
          await close();
        } catch {
          runner.alert('subscription');
        }
        return;
      }
      listener.defer(close);
      if (failures) wake();
    } catch (error) {
      if (cancelledAcquisition(signal, error)) return;
      if (fatal(error) || signal.aborted) throw error;
      runner.alert('subscription');
      const cap = Math.min(30000, 1000 * 2 ** failures++);
      retryAt = runner.now() + Math.round(1000 + (cap - 1000) * Math.random());
    }
  }
  await attempt();
  return {
    retry() {
      if (fatalFailure) throw fatalFailure.error;
      if (runner.now() < retryAt) return;
      retryAt = Infinity;
      pending = attempt().catch((error) => {
        fatalFailure = { error };
        wake();
      });
    },
    async [Symbol.asyncDispose]() {
      stop.abort();
      await pending;
      if (fatalFailure && runner.signal.aborted) throw fatalFailure.error;
    },
  };
}

async function supervise(
  runner: Runner,
  active: AbortSignal,
  dispatchStop: AbortSignal,
  listener: AsyncDisposableStack,
) {
  const { signal, store, terminalPolicy } = runner;
  let idle: AbortController | undefined;
  let notified = false, pendingFirst = true, failures = 0;
  function wake() {
    notified = true;
    idle?.abort();
  }
  await using subscription = await subscribe(runner, listener, wake);
  while (!signal.aborted) {
    subscription.retry();
    notified = false;
    let pause = 1000;
    try {
      let due;
      try {
        due = await store.nextDue(terminalPolicy, signal);
      } catch (error) {
        if (cancelledAcquisition(signal, error)) return;
        throw error;
      }
      const { deliveryInMs, pendingInMs } = due;
      if (pendingInMs !== null && !terminalPolicy) {
        throw new CommandRecoveryConfigurationError('Missing terminal policy');
      }
      for (const ms of [deliveryInMs, pendingInMs]) {
        if (ms !== null && (!Number.isFinite(ms) || ms < 0)) {
          throw new CommandRecoveryConfigurationError('Invalid due delay');
        }
      }
      if (signal.aborted) return;
      if (deliveryInMs === 0 || pendingInMs === 0) {
        const pending: boolean = pendingInMs === 0 && (deliveryInMs !== 0 || pendingFirst);
        pendingFirst = !pending;
        let progress = await wave(runner, pending, active, dispatchStop);
        if (!progress && !signal.aborted && deliveryInMs === 0 && pendingInMs === 0) {
          progress = await wave(runner, !pending, active, dispatchStop);
        }
        // Only a complete loss to competing claimers calls for throttling.
        if (!progress && !signal.aborted) await runner.sleep(50, signal);
        pause = 0;
      } else {
        pause = Math.min(pause, deliveryInMs ?? Infinity, pendingInMs ?? Infinity);
      }
      failures = 0;
    } catch (error) {
      if (fatal(error) || signal.aborted) throw error;
      runner.alert('database');
      await runner.sleep(runner.delay(++failures, false), signal);
      continue;
    }
    if (!notified && pause && !signal.aborted) {
      idle = new AbortController();
      await runner.sleep(pause, AbortSignal.any([signal, idle.signal]));
      idle = undefined;
    }
  }
}

/**
 * Run a recovery-capable relay until host shutdown. Claims stop immediately. In-flight
 * publishers use independent deadlines and may finish within the graceful drain.
 * A timeout rejects with incomplete shutdown. The host must supervise uncooperative sinks.
 *
 * @example
 * ```ts
 * import { runCommandRelay, type RunCommandRelayOptions } from '@netscript/service/commands/relay';
 * declare const options: RunCommandRelayOptions;
 * await runCommandRelay(options);
 * ```
 */
export async function runCommandRelay(options: RunCommandRelayOptions): Promise<void> {
  const runner = runnerPolicy(options);
  if (runner.signal.aborted) return;
  // Lifetime belongs to the runner, independent of a blocked or late wave.
  await using listener = new AsyncDisposableStack();
  const dispatchStop = new AbortController();
  const active = new AbortController(), cancel = new AbortController();
  const timeout = Promise.withResolvers<never>();
  function stop() {
    const reserve = Math.min(500, Math.floor(runner.drainMs / 2));
    if (reserve) {
      void runner.sleep(runner.drainMs - reserve, cancel.signal).then(() => {
        if (!cancel.signal.aborted) dispatchStop.abort();
      }, timeout.reject);
    }
    void runner.sleep(runner.drainMs, cancel.signal).then(() => {
      if (cancel.signal.aborted) return;
      active.abort();
      runner.alert('incomplete-stop');
      timeout.reject(new Error('Command relay drain incomplete'));
    }, timeout.reject);
  }
  runner.signal.addEventListener('abort', stop, { once: true });
  try {
    if (!options.retentionConfigured) runner.alert('retention-unconfigured');
    await Promise.race([
      supervise(runner, active.signal, dispatchStop.signal, listener),
      timeout.promise,
    ]);
  } finally {
    runner.signal.removeEventListener('abort', stop);
    cancel.abort();
    active.abort();
  }
}
