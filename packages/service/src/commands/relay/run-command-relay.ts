import {
  type CommandOutboxSettlement,
  type CommandPendingRow,
  CommandRecoveryConfigurationError,
  type CommandRecoveryRow,
} from '@netscript/database/commands';
import { commandString } from '../application/command-identity.ts';
import { notifyTerminal, publish } from './runner-delivery.ts';
import { type Runner, runnerPolicy } from './runner-policy.ts';
import type { RunCommandRelayOptions } from './runner-ports.ts';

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
async function wave(runner: Runner, pending: boolean, signal: AbortSignal): Promise<number> {
  const claim = { limit: runner.concurrency, leaseMs: runner.leaseMs, claimToken: runner.token() };
  const start = runner.now();
  if (runner.signal.aborted || signal.aborted) return 0;
  const rows = pending
    ? await runner.store.claimPending({ ...claim, terminalPolicy: runner.terminalPolicy! }, signal)
    : await runner.store.claimDue({
      ...claim,
      maxRecoveries: runner.maxRecoveries,
      onParked: (id) => runner.alert('parked', id),
    }, signal);
  if (!rows.length || signal.aborted) return 0;
  validateClaims(rows, runner, claim.claimToken, pending);

  const deadline = start + Math.min(...rows.map((row) => row.remainingMs)) - 500;
  const budget = new AbortController(), timer = new AbortController();
  const dispatch = AbortSignal.any([signal, budget.signal]);
  const wait = deadline - runner.now();
  if (wait <= 0) budget.abort();
  const timeout = wait <= 0 ? undefined : runner.sleep(wait, timer.signal).then(() => {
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
  return rows.length;
}

async function supervise(runner: Runner, active: AbortSignal) {
  const { signal, store, wakeup, terminalPolicy } = runner;
  let close: (() => Promise<void>) | undefined;
  let idle: AbortController | undefined;
  let notified = false, pendingFirst = true, failures = 0, subscribeAfter = 0;
  function wake() {
    notified = true;
    idle?.abort();
  }
  try {
    while (!signal.aborted) {
      if (wakeup && !close && runner.now() >= subscribeAfter) {
        try {
          close = await wakeup.listen(wake, signal);
          if (typeof close !== 'function') {
            throw new CommandRecoveryConfigurationError('Invalid listener cleanup');
          }
        } catch (error) {
          if (error instanceof CommandRecoveryConfigurationError) throw error;
          if (signal.aborted) return;
          runner.alert('subscription');
          subscribeAfter = runner.now() + 1000;
        }
      }
      if (signal.aborted) return;
      notified = false;
      let pause = 1000;
      try {
        const { deliveryInMs, pendingInMs } = await store.nextDue(terminalPolicy, signal);
        if (signal.aborted) return;
        if (pendingInMs !== null && !terminalPolicy) {
          throw new CommandRecoveryConfigurationError('Missing terminal policy');
        }
        for (const ms of [deliveryInMs, pendingInMs]) {
          if (ms !== null && (!Number.isFinite(ms) || ms < 0)) {
            throw new CommandRecoveryConfigurationError('Invalid due delay');
          }
        }
        if (deliveryInMs === 0 || pendingInMs === 0) {
          const pending: boolean = pendingInMs === 0 && (deliveryInMs !== 0 || pendingFirst);
          pendingFirst = !pending;
          pause = await wave(runner, pending, active) ? 0 : 50;
        } else {
          pause = Math.min(pause, deliveryInMs ?? Infinity, pendingInMs ?? Infinity);
        }
        failures = 0;
      } catch (error) {
        if (error instanceof CommandRecoveryConfigurationError) throw error;
        if (signal.aborted) {
          if (
            !active.aborted && error !== signal.reason &&
            !(error instanceof DOMException && error.name === 'AbortError')
          ) {
            throw error;
          }
          return;
        }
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
  } finally {
    await close?.();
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
  const active = new AbortController(), cancel = new AbortController();
  const timeout = Promise.withResolvers<never>();
  function stop() {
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
    await Promise.race([supervise(runner, active.signal), timeout.promise]);
  } finally {
    runner.signal.removeEventListener('abort', stop);
    cancel.abort();
    active.abort();
  }
}
