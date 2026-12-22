import { TriggerDeduplicatedError, type TriggerEvent, TriggersError } from '../domain/mod.ts';
import type {
  ProcessableTriggerDefinition,
  TriggerEventStorePort,
  TriggerEventSubscriptionPort,
  TriggerProcessResult,
} from '../ports/mod.ts';

/** Inputs required to sweep and recover uncompleted trigger events. */
export type TriggerRecoveryLoopOptions = Readonly<{
  eventStore: TriggerEventStorePort;
  definitions: ReadonlyMap<string, ProcessableTriggerDefinition>;
  activeEventIds: ReadonlySet<string>;
  process: (
    event: TriggerEvent,
    definition: ProcessableTriggerDefinition,
  ) => Promise<TriggerProcessResult>;
  eventSubscription?: TriggerEventSubscriptionPort;
  now: () => Date;
  signal: AbortSignal;
  intervalMs: number;
  periodic: boolean;
  /** Optional sink invoked when a sweep pass fails (transient storage errors do not abort the loop). */
  onSweepError?: (error: unknown) => void;
}>;

function isRecoverableStatus(status: TriggerEvent['status']): boolean {
  return status === 'pending' || status === 'in-flight';
}

/** Sweep pending/in-flight events once, reclaiming any whose prior lease expired. */
export async function sweepPendingTriggerEvents(
  options: Omit<TriggerRecoveryLoopOptions, 'intervalMs' | 'periodic' | 'onSweepError'>,
): Promise<void> {
  if (options.definitions.size === 0 || options.signal.aborted) {
    return;
  }
  const [pending, inFlight] = await Promise.all([
    options.eventStore.list({ status: 'pending' }),
    options.eventStore.list({ status: 'in-flight' }),
  ]);
  const candidates = [...pending, ...inFlight].filter((event) =>
    !options.activeEventIds.has(event.id) && options.definitions.has(event.triggerId)
  );
  if (candidates.length === 0) return;

  await Promise.allSettled(candidates.map(async (event) => {
    if (options.signal.aborted) return;
    const definition = options.definitions.get(event.triggerId);
    if (definition === undefined || options.activeEventIds.has(event.id)) return;
    const latest = await options.eventStore.load(event.id);
    if (latest === undefined || !isRecoverableStatus(latest.status)) return;
    try {
      const result = await options.process(latest, definition);
      await options.eventStore.updateStatus(latest.id, result.status, {
        actionsDispatched: result.actionsDispatched,
        recovered: true,
      });
      await publishRecoveredEvent(options, latest, result.status);
    } catch (error) {
      if (options.signal.aborted) return;
      if (error instanceof TriggerDeduplicatedError) {
        if (error.alreadyCompleted !== false) {
          const current = await options.eventStore.load(latest.id);
          if (current === undefined || !isRecoverableStatus(current.status)) {
            return;
          }
          const settledStatus = error.terminalStatus === 'dlq' ? 'dlq' : 'completed';
          await options.eventStore.updateStatus(latest.id, settledStatus, {
            deduplicated: true,
            idempotencyKey: error.idempotencyKey,
          });
          await publishRecoveredEvent(options, latest, settledStatus);
        }
        // If alreadyCompleted is false, another process or a not-yet-expired lease
        // holds the key; leave the event pending until the lease completes or expires.
        return;
      }
      if (error instanceof TriggersError && error.code === 'TRIGGER_VALIDATION_FAILED') {
        return;
      }
      await options.eventStore.updateStatus(latest.id, 'failed', {
        error: error instanceof Error ? error.message : String(error),
      });
      await publishRecoveredEvent(options, latest, 'failed');
    }
  }));
}

/** Run the startup (and optional periodic) pending-event recovery sweep until aborted. */
export async function runTriggerRecoveryLoop(
  options: TriggerRecoveryLoopOptions,
): Promise<void> {
  while (!options.signal.aborted) {
    try {
      await sweepPendingTriggerEvents(options);
    } catch (error) {
      if (options.signal.aborted) return;
      options.onSweepError?.(error);
    }
    if (!options.periodic) return;
    try {
      await sleepWithAbort(options.intervalMs, options.signal);
    } catch (error) {
      if (options.signal.aborted) return;
      throw error;
    }
  }
}

async function publishRecoveredEvent(
  options: Pick<TriggerRecoveryLoopOptions, 'eventSubscription' | 'now'>,
  event: TriggerEvent,
  status: TriggerEvent['status'],
): Promise<void> {
  if (options.eventSubscription === undefined) return;
  const type = status === 'failed'
    ? 'trigger:failed'
    : status === 'dlq'
    ? 'trigger:dlq'
    : 'trigger:completed';
  const timestamp = options.now().toISOString();
  await options.eventSubscription.publish({
    type,
    timestamp,
    event: { ...event, status, updatedAt: timestamp },
  });
}

function sleepWithAbort(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(signal.reason);
      return;
    }
    const timeout = setTimeout(resolve, ms);
    signal.addEventListener('abort', () => {
      clearTimeout(timeout);
      reject(signal.reason);
    }, { once: true });
  });
}
