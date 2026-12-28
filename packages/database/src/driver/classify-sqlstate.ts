import type { DbErrorCode } from '../contracts/error.ts';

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
  '22009',
  '22021',
  '22026',
  '22030',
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

/**
 * Valid two-character SQLSTATE classes defined by ISO/IEC 9075 (SQL standard) and
 * PostgreSQL Appendix A. Rejects five-character non-SQLSTATE strings such as `EINTR`,
 * `ESRCH`, `EPERM`, `EPIPE`, and `ERROR`.
 */
const VALID_SQLSTATE_CLASSES: ReadonlySet<string> = new Set([
  '00',
  '01',
  '02',
  '03',
  '07',
  '08',
  '09',
  '0A',
  '0B',
  '0D',
  '0E',
  '0F',
  '0K',
  '0L',
  '0M',
  '0N',
  '0P',
  '0S',
  '0T',
  '0U',
  '0V',
  '0W',
  '0X',
  '0Y',
  '0Z',
  '10',
  '20',
  '21',
  '22',
  '23',
  '24',
  '25',
  '26',
  '27',
  '28',
  '2B',
  '2C',
  '2D',
  '2E',
  '2F',
  '2H',
  '30',
  '33',
  '34',
  '35',
  '36',
  '38',
  '39',
  '3B',
  '3C',
  '3D',
  '3F',
  '40',
  '42',
  '44',
  '45',
  '53',
  '54',
  '55',
  '57',
  '58',
  '72',
  'F0',
  'HV',
  'HY',
  'HZ',
  'P0',
  'XX',
]);

/**
 * Classify a five-character SQLSTATE code into a bounded `DbErrorCode`.
 * Returns `undefined` for a code that is no SQLSTATE, for example the POSIX error names `EINTR`,
 * `ESRCH`, `EPERM` and `ERROR`.
 *
 * @param code Candidate SQLSTATE string.
 * @param report Other fields of the same error. With a `severity` the code comes from the server,
 * so a code of the application such as `Z1234` counts too. `routine` names the server function.
 * @returns The mapped `DbErrorCode`, or `undefined` when `code` is not a SQLSTATE.
 * @example
 * ```ts
 * import { classifySqlstate } from '@netscript/database/driver';
 * const mapped = classifySqlstate('23505');
 * ```
 */
export function classifySqlstate(
  code: string,
  report?: { readonly routine?: unknown; readonly severity?: unknown },
): DbErrorCode | undefined {
  if (!SQLSTATE_PATTERN.test(code)) return undefined;
  if (!VALID_SQLSTATE_CLASSES.has(code.slice(0, 2))) {
    return typeof report?.severity === 'string' ? 'db.query.failed' : undefined;
  }
  const direct = DIRECT_SQLSTATE_MAP.get(code);
  if (direct) return direct;
  if (code.startsWith('28')) return 'db.policy.denied';
  if (INVALID_INPUT_SQLSTATES.has(code)) return 'db.query.invalid_input';
  if (code.startsWith('23')) return 'db.constraint.check';
  if (code === '0A000' && report?.routine === 'RevalidateCachedQuery') {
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
