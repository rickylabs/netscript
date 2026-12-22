import type { TriggerEvent, TriggerIdempotencyTerminalStatus } from '../domain/mod.ts';

/** Idempotency key resolution input. */
export type TriggerIdempotencyKeyInput = Readonly<{
  event: TriggerEvent;
  requestHeaders?: Readonly<Record<string, string>>;
}>;

/** Idempotency claim result. */
export type TriggerIdempotencyClaim = Readonly<{
  claimed: boolean;
  key: string;
  source: 'caller' | 'request-header' | 'payload-hash';
  /** Present when `claimed` is `false`: `true` if already completed, `false` if actively leased. */
  alreadyCompleted?: boolean;
  /** Terminal status recorded when `alreadyCompleted` is `true` (`'completed' | 'dlq' | 'deferred'`). */
  terminalStatus?: TriggerIdempotencyTerminalStatus;
}>;

/** Event-boundary idempotency store with a renewable active lease and completion TTL window. */
export interface TriggerIdempotencyPort {
  /** Active lease duration in milliseconds, used to pace handler lease renewals. */
  readonly activeClaimTtlMs?: number;
  /** Resolve and claim an idempotency key for a trigger event. */
  resolveKey(input: TriggerIdempotencyKeyInput): Promise<TriggerIdempotencyClaim>;
  /** Mark a claimed idempotency key as settled for the TTL window, recording its terminal status. */
  markCompleted(
    key: string,
    ttlMs: number,
    terminalStatus?: TriggerIdempotencyTerminalStatus,
  ): Promise<void>;
  /** Release a claimed idempotency key after a failed attempt. */
  release(key: string): Promise<void>;
  /** Extend an active claim lease while a handler is still executing. */
  renew?(key: string): Promise<boolean>;
}
