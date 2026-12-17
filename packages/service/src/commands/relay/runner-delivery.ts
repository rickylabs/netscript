import type {
  CommandOutboxLease,
  CommandOutboxSettlement,
  CommandPendingRow,
  CommandRecoveryRow,
} from '@netscript/database/commands';
import { isTracingEnabled } from '@netscript/telemetry';
import { createOtelCommandTelemetryPort } from '@netscript/telemetry/commands';
import { relayAcceptance, relayDelivery } from './relay-delivery.ts';
import { observeRelay, relayPublicationContext, withRelayParent } from './relay-observer.ts';
import type { CommandTerminalEvent } from './runner-ports.ts';
import type { Runner } from './runner-policy.ts';

function lease({ id, claimToken, claimUntil }: CommandRecoveryRow): CommandOutboxLease {
  return { id, claimToken, claimUntil };
}

/** A deadline with an unknown effect intentionally produces no settlement. */
export async function publish(
  runner: Runner,
  row: CommandRecoveryRow,
  signal: AbortSignal,
  deadline: number,
): Promise<CommandOutboxSettlement | undefined> {
  const ownership = lease(row);
  const unstarted = { ...ownership, result: 'unstarted' as const };
  const expired = () => signal.aborted || runner.now() >= deadline;
  if (runner.signal.aborted || expired()) return unstarted;
  let delivery;
  try {
    delivery = relayDelivery(row);
  } catch {
    return { ...ownership, result: 'failed', failure: 'misconfigured', retryDelayMs: null };
  }
  const sink = runner.sinks.get(delivery.destination);
  if (!sink) {
    return { ...ownership, result: 'failed', failure: 'misconfigured', retryDelayMs: null };
  }
  const start = {
    name: row.commandName,
    definitionVersion: row.commandVersion,
    provider: 'postgres' as const,
    isolation: 'default' as const,
    idempotency: 'claimed' as const,
  };
  let observer = runner.telemetry;
  try {
    if (!observer && isTracingEnabled()) {
      observer = createOtelCommandTelemetryPort({ definitions: [start] });
    }
  } catch { /* A malformed observation cannot prevent delivery. */ }
  const success = (value: CommandOutboxSettlement | undefined) => value?.result === 'published';
  return await withRelayParent(
    delivery,
    () =>
      observeRelay(observer, 'traceRelay', start, () =>
        observeRelay(
          observer,
          'tracePublish',
          start,
          async (): Promise<CommandOutboxSettlement | undefined> => {
            const event = Object.freeze({
              ...relayPublicationContext(delivery, Boolean(observer)),
              attempt: row.attemptCount,
            });
            if (runner.signal.aborted || expired()) return unstarted;
            try {
              const accepted = await sink.publish(event, signal);
              // A valid acknowledgement is still fenced by the database lease.
              // An unusable acknowledgement cannot prove a failed effect.
              let acceptance;
              try {
                acceptance = relayAcceptance(accepted);
              } catch {
                return;
              }
              return { ...ownership, result: 'published', ...(acceptance && { acceptance }) };
            } catch (error) {
              if (expired()) {
                return;
              }
              const failure = runner.failure(error);
              if (failure === 'timeout' || failure === 'invalid_response') {
                return;
              }
              return {
                ...ownership,
                result: 'failed',
                failure,
                retryDelayMs: failure === 'misconfigured'
                  ? null
                  : runner.delay(row.failureCount + 1),
              };
            }
          },
          success,
        ), success),
  );
}

function terminalEvent(row: CommandPendingRow): CommandTerminalEvent {
  const base = {
    id: row.id,
    destination: row.destination,
    attempt: row.attemptCount,
    failure: row.failure,
  };
  try {
    const { topic, payload } = relayDelivery(row);
    return Object.freeze({ ...base, decoded: true, topic, payload });
  } catch {
    return Object.freeze({ ...base, decoded: false });
  }
}

/** The callback has a separate retry sequence and never re-enters the publisher. */
export async function notifyTerminal(
  runner: Runner,
  row: CommandPendingRow,
  signal: AbortSignal,
  deadline: number,
  settlement: AbortSignal,
): Promise<void> {
  const expired = () => signal.aborted || runner.now() >= deadline;
  // The fourth claim can be the first observer of a third expired lease.
  // Prior callback errors were already reported after their retry committed.
  if (row.notificationAttempts === 4 && row.replacedExpired) runner.alert('notification');
  const event = terminalEvent(row);
  let outcome: 'ack' | 'unstarted' | { retryDelayMs: number };
  if (runner.signal.aborted || expired()) {
    outcome = 'unstarted';
  } else {
    try {
      await runner.onTerminal!(event, signal);
      outcome = 'ack';
    } catch {
      if (expired()) return;
      outcome = { retryDelayMs: runner.delay(row.notificationAttempts) };
    }
  }
  if (settlement.aborted) return;
  if (!await runner.store.settlePending(lease(row), outcome, settlement)) {
    runner.alert('lost-lease');
  } else if (typeof outcome === 'object' && row.notificationAttempts === 3) {
    runner.alert('notification');
  }
}
