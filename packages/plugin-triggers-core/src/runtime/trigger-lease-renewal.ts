import { DEFAULT_TRIGGER_ACTIVE_CLAIM_TTL_MS } from '../domain/mod.ts';
import type { TriggerIdempotencyPort } from '../ports/mod.ts';
import type { LoggerPort } from './logger.ts';

/** Options for starting a non-overlapping active idempotency lease renewal loop. */
export type TriggerLeaseRenewalOptions = Readonly<{
  idempotency: TriggerIdempotencyPort;
  key: string;
  /** Renewal cadence in milliseconds; defaults to one-third of `activeClaimTtlMs` (min 100 ms). */
  intervalMs?: number;
  logger?: LoggerPort;
}>;

/**
 * Start a chained, non-overlapping heartbeat that renews an active idempotency lease
 * until the returned stop callback is awaited.
 *
 * Transient `renew()` rejections are logged and retried on the next tick so a single
 * storage hiccup cannot silently drop the lease. Renewal stops only when the caller
 * invokes `stop()` or when `renew()` explicitly returns `false` (lease lost/fenced).
 */
export function startTriggerLeaseRenewal(
  options: TriggerLeaseRenewalOptions,
): () => Promise<void> {
  const renew = options.idempotency.renew;
  if (typeof renew !== 'function') {
    return () => Promise.resolve();
  }
  const leaseTtlMs = options.idempotency.activeClaimTtlMs ?? DEFAULT_TRIGGER_ACTIVE_CLAIM_TTL_MS;
  const intervalMs = options.intervalMs ?? Math.max(100, Math.floor(leaseTtlMs / 3));
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let inFlight: Promise<void> | undefined;

  const schedule = (): void => {
    if (stopped) return;
    timer = setTimeout(() => {
      timer = undefined;
      if (stopped) return;
      inFlight = Promise.resolve()
        .then(() => renew.call(options.idempotency, options.key))
        .then(
          (renewed) => {
            inFlight = undefined;
            if (renewed && !stopped) {
              schedule();
            }
          },
          (error) => {
            inFlight = undefined;
            options.logger?.warn('trigger.idempotency.renew_failed', {
              idempotencyKey: options.key,
              error: error instanceof Error ? error.message : String(error),
            });
            if (!stopped) {
              schedule();
            }
          },
        );
    }, intervalMs);
  };

  schedule();

  return async () => {
    stopped = true;
    if (timer !== undefined) {
      clearTimeout(timer);
      timer = undefined;
    }
    if (inFlight !== undefined) {
      await inFlight;
    }
  };
}
