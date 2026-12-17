/** Variable fixed-window identity and decision invariants. @module */
import type { Reservation } from '@netscript/kv/quota';

const encoder = new TextEncoder();

/** Encode one unambiguous UTF-8 field. Never normalize or replace invalid input. */
export function quotaField(value: unknown): string {
  if (typeof value !== 'string' || !value.length || value.length > 256 || !value.isWellFormed()) {
    throw new TypeError('Invalid quota field');
  }
  const length = encoder.encode(value).length;
  if (length > 256) throw new RangeError('Quota field exceeds 256 bytes');
  return length + ':' + value;
}

/** A malformed or unclassified decision can never establish quota exhaustion. */
export function quotaRetryAfter(decision: Reservation, windowMs: number): number | undefined {
  const { observedAt, resetAt, allowed } = decision;
  if (
    !Number.isSafeInteger(observedAt) || observedAt < 0 ||
    !Number.isSafeInteger(resetAt) || resetAt !== observedAt - observedAt % windowMs + windowMs
  ) throw new TypeError('Invalid reservation timestamps');
  if (allowed === true && !('reason' in decision)) return;
  if (allowed === false && decision.reason === 'quota') {
    return Math.max(1, Math.ceil((resetAt - observedAt) / 1000));
  }
  throw new Error('No confirmed quota decision');
}
