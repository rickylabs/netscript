import type { DbErrorCode } from '@netscript/database/contracts';

const SQLSTATE_PATTERN = /^[0-9A-Z]{5}$/;

const DIRECT_SQLSTATE_MAP: ReadonlyMap<string, DbErrorCode> = new Map([
  ['23505', 'db.constraint.unique'],
  ['23P01', 'db.constraint.unique'],
  ['23503', 'db.constraint.foreign_key'],
  ['23001', 'db.constraint.foreign_key'],
  ['23514', 'db.constraint.check'],
  ['23502', 'db.constraint.check'],
  ['23000', 'db.constraint.check'],
  ['40002', 'db.constraint.check'],
  ['40001', 'db.tx.serialization_failure'],
  ['40P01', 'db.tx.deadlock_detected'],
  ['42501', 'db.policy.denied'],
  ['57014', 'db.connection.timeout'],
  ['55P03', 'db.connection.timeout'],
  ['25P03', 'db.connection.timeout'],
  ['25P04', 'db.connection.timeout'],
]);

/**
 * Explicit allowlist of class 22 SQLSTATEs that mean a supplied value does not fit
 * its type, range, length, encoding, or JSON text syntax. Server expression faults
 * such as `22012` (division by zero) remain `db.query.failed` (500).
 */
const INVALID_INPUT_SQLSTATES: ReadonlySet<string> = new Set([
  '22001',
  '22003',
  '22007',
  '22008',
  '22021',
  '22026',
  '22032',
  '22P02',
  '22P03',
  '22P05',
]);

/** SQLSTATEs mapped to `db.connection.unavailable` (outage, failover read-only, missing prepared statement). */
const CONNECTION_UNAVAILABLE_SQLSTATES: ReadonlySet<string> = new Set([
  '57P01',
  '57P02',
  '57P03',
  '57P04',
  '57P05',
  '3D000',
  '40003',
  '25006',
  '26000',
]);

/** Class 58 SQLSTATEs that reflect a missing file/object rather than a broken connection. */
const SYSTEM_QUERY_FAILED_SQLSTATES: ReadonlySet<string> = new Set([
  '58P01',
]);

/** Five-character POSIX errno names that match `[0-9A-Z]{5}` but are never SQLSTATE codes. */
const POSIX_NON_SQLSTATE_CODES: ReadonlySet<string> = new Set([
  'EPERM',
  'EBADF',
  'ENXIO',
  'E2BIG',
  'EBUSY',
  'EXDEV',
  'EFBIG',
  'EROFS',
  'ELOOP',
  'EPIPE',
]);

/**
 * Classify a five-character SQLSTATE code into a bounded `DbErrorCode`.
 * Returns `undefined` when `code` is not a valid SQLSTATE (for example a POSIX errno name).
 *
 * @param code Candidate SQLSTATE string.
 * @param options Optional structured server routine name (such as `RevalidateCachedQuery`).
 * @returns The mapped `DbErrorCode`, or `undefined` when `code` is not a SQLSTATE.
 * @example
 * ```ts
 * import { classifySqlstate } from '@netscript/database-drizzle';
 * const mapped = classifySqlstate('23505');
 * ```
 */
export function classifySqlstate(
  code: string,
  options?: { readonly routine?: string },
): InstanceType<(typeof import('@netscript/database/contracts'))['DbError']>['code'] | undefined {
  if (!SQLSTATE_PATTERN.test(code) || POSIX_NON_SQLSTATE_CODES.has(code)) {
    return undefined;
  }
  const direct = DIRECT_SQLSTATE_MAP.get(code);
  if (direct) return direct;
  if (code.startsWith('28')) return 'db.policy.denied';
  if (INVALID_INPUT_SQLSTATES.has(code)) return 'db.query.invalid_input';
  if (code.startsWith('23')) return 'db.constraint.check';
  if (code === '0A000' && options?.routine === 'RevalidateCachedQuery') {
    return 'db.connection.unavailable';
  }
  if (SYSTEM_QUERY_FAILED_SQLSTATES.has(code)) return 'db.query.failed';
  if (
    code.startsWith('08') ||
    code.startsWith('53') ||
    code.startsWith('58') ||
    CONNECTION_UNAVAILABLE_SQLSTATES.has(code)
  ) {
    return 'db.connection.unavailable';
  }
  return 'db.query.failed';
}
