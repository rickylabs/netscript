import { DbError } from '@netscript/database/contracts';
import type { RealtimeQueryConfig } from './types.ts';

const LSN_PATTERN = /^([0-9A-Fa-f]{1,8})\/([0-9A-Fa-f]{1,8})$/;
const SNAPSHOT_PATTERN = /^[0-9A-Fa-f-]+$/;

function isThenable(value: unknown): boolean {
  if (value === null || (typeof value !== 'object' && typeof value !== 'function')) {
    return false;
  }
  let thenProp: unknown;
  try {
    thenProp = Reflect.get(value, 'then');
  } catch {
    return true;
  }
  if (typeof thenProp !== 'function') return false;
  try {
    Reflect.apply(thenProp, value, [undefined, () => {}]);
  } catch {
    // Suppress hostile getter/thenable throw after failing closed.
  }
  return true;
}

/**
 * Adapt any synchronous Standard Schema v1 or Zod validator into the `.parse(input)`
 * contract required by `drizzle-pulse@0.5.0`'s `PulseRegistry`.
 *
 * Asynchronous / Promise-returning validators are refused fail-closed.
 */
export function wrapStandardSchemaForPulse<TOutput extends Record<string, unknown>>(
  schema: NonNullable<RealtimeQueryConfig<TOutput>['args']>,
): { parse(input: unknown): TOutput } {
  if (typeof schema !== 'object' || schema === null) {
    throw new TypeError('Realtime query args schema must be an object.');
  }
  if ('parse' in schema && typeof schema.parse === 'function') {
    return {
      parse(input: unknown): TOutput {
        const parsed = schema.parse(input);
        if (isThenable(parsed)) {
          throw new TypeError('Realtime query args schema must validate synchronously.');
        }
        return parsed;
      },
    };
  }
  const standard = '~standard' in schema ? schema['~standard'] : undefined;
  if (
    !standard || standard.version !== 1 || typeof standard.validate !== 'function'
  ) {
    throw new TypeError('Realtime query args schema must implement Standard Schema v1 or parse().');
  }
  return {
    parse(input: unknown): TOutput {
      const result = standard.validate(input);
      if (isThenable(result) || typeof result !== 'object' || result === null) {
        throw new TypeError('Realtime query args schema must validate synchronously.');
      }
      if ('issues' in result && result.issues !== undefined) {
        throw new TypeError('Realtime query args failed Standard Schema validation.');
      }
      if (!('value' in result) || isThenable(result.value)) {
        throw new TypeError('Realtime query args validator returned no synchronous value.');
      }
      return result.value;
    },
  };
}

/**
 * Build a deterministic, reconnect-safe idempotency key for a committed realtime or CDC event.
 *
 * @param pk Primary key scalar or composite key string.
 * @param lsn PostgreSQL commit LSN (`X/Y`).
 * @param scope Optional projection or query namespace prefix.
 * @returns Deterministic idempotency key (`${pk}:${lsn}` or `${scope}:${pk}:${lsn}`).
 * @example
 * ```ts
 * import { makeRealtimeIdempotencyKey } from '@netscript/database-drizzle-postgres/realtime';
 * const key = makeRealtimeIdempotencyKey('ord_1', '0/16B3748');
 * ```
 */
export function makeRealtimeIdempotencyKey(
  pk: string | number | bigint,
  lsn: string,
  scope?: string,
): string {
  const pkText = String(pk);
  if (!pkText.trim() || pkText.includes('\0')) {
    throw new TypeError('Realtime idempotency primary key must be non-empty.');
  }
  if (typeof lsn !== 'string' || !lsn.trim() || lsn.includes('\0')) {
    throw new TypeError('Realtime idempotency LSN must be non-empty.');
  }
  if (scope !== undefined) {
    if (!scope.trim() || scope.includes('\0')) {
      throw new TypeError('Realtime idempotency scope must be non-empty when provided.');
    }
    return `${scope}:${pkText}:${lsn}`;
  }
  return `${pkText}:${lsn}`;
}

/** Parse a PostgreSQL LSN string (`hi/lo`) into an exact unsigned 64-bit bigint. */
export function parsePgLsn(lsn: string): bigint {
  const match = LSN_PATTERN.exec(lsn.trim());
  if (!match) {
    throw new TypeError('Invalid PostgreSQL LSN format.');
  }
  const hi = BigInt(`0x${match[1]!}`);
  const lo = BigInt(`0x${match[2]!}`);
  return (hi << 32n) | lo;
}

/** Encode a PostgreSQL LSN string (`hi/lo`) into a 16-char zero-padded lowercase hex watermark. */
export function encodePgLsnWatermark(lsn: string): string {
  return parsePgLsn(lsn).toString(16).padStart(16, '0');
}

/** Compare two PostgreSQL LSNs or 16-char hex watermarks (`-1 | 0 | 1`). */
export function comparePgWatermarks(left: string, right: string): -1 | 0 | 1 {
  const a = LSN_PATTERN.test(left.trim()) ? encodePgLsnWatermark(left) : left.trim().toLowerCase();
  const b = LSN_PATTERN.test(right.trim())
    ? encodePgLsnWatermark(right)
    : right.trim().toLowerCase();
  if (a === b) return 0;
  return a < b ? -1 : 1;
}

/** Validate a PostgreSQL exported snapshot identifier before SQL literal quoting. */
export function validateSnapshotId(snapshot: string, target: string): string {
  if (typeof snapshot !== 'string' || !SNAPSHOT_PATTERN.test(snapshot) || snapshot.length > 128) {
    throw new DbError('db.policy.denied', { target });
  }
  return snapshot;
}

/** Derive a deterministic pair of signed 32-bit advisory lock keys for a materialized view. */
export async function mvAdvisoryLockKeys(
  target: string,
  space: string,
  view: string,
): Promise<readonly [number, number]> {
  const data = new TextEncoder().encode(`netscript:mv:${target}:${space}:${view}`);
  const digest = new DataView(await crypto.subtle.digest('SHA-256', data));
  return [digest.getInt32(0, false), digest.getInt32(4, false)] as const;
}

/** Validate a PostgreSQL replication slot name (`[a-z0-9_]`, 1–63 chars). */
export function validateSlotName(slot: string): string {
  if (!/^[a-z0-9_]{1,63}$/.test(slot)) {
    throw new TypeError('Invalid PostgreSQL replication slot name.');
  }
  return slot;
}
