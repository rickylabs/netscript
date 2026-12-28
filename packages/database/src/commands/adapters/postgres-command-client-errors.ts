import {
  type DbDriverErrorMapper,
  DbError,
  type DbErrorBoundaryContext,
  type DbErrorCode,
  type DbErrorPhase,
} from '../../contracts/mod.ts';

const SQLSTATE_PATTERN = /^[0-9A-Z]{5}$/;
const CONSTRAINT_NAME_PATTERN = /^[a-zA-Z_][a-zA-Z0-9_$.-]{0,127}$/;

const VALID_SQLSTATE_CLASSES = new Set([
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

const TIMEOUT_DRIVER_CODES = new Set([
  'QUERY_TIMEOUT',
  'CONNECT_TIMEOUT',
  'ETIMEDOUT',
]);

const CONNECTION_DRIVER_CODES = new Set([
  'CONNECTION_ENDED',
  'CONNECTION_CLOSED',
  'CONNECTION_DESTROYED',
  'ECONNCLOSED',
  'ECONNRESET',
  'ECONNREFUSED',
  'ECONNABORTED',
  'EPIPE',
]);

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
  ['57014', 'db.connection.timeout'],
  ['55P03', 'db.connection.timeout'],
  ['25P03', 'db.connection.timeout'],
  ['25P04', 'db.connection.timeout'],
  ['42501', 'db.policy.denied'],
  ['57P01', 'db.connection.unavailable'],
  ['57P02', 'db.connection.unavailable'],
  ['57P03', 'db.connection.unavailable'],
  ['57P04', 'db.connection.unavailable'],
  ['57P05', 'db.connection.unavailable'],
  ['3D000', 'db.connection.unavailable'],
  ['40003', 'db.connection.unavailable'],
  ['25006', 'db.connection.unavailable'],
  ['26000', 'db.connection.unavailable'],
]);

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

function readProp(value: unknown, key: string): unknown {
  if (typeof value !== 'object' || value === null) return undefined;
  try {
    return Reflect.get(value, key);
  } catch {
    return undefined;
  }
}

function isThenable(value: unknown): boolean {
  if ((typeof value !== 'object' && typeof value !== 'function') || value === null) {
    return false;
  }
  try {
    return typeof Reflect.get(value, 'then') === 'function';
  } catch {
    return true;
  }
}

function defaultCommandDbError(raw: unknown, phase: DbErrorPhase): DbError {
  if (raw instanceof DbError) return raw;
  const rawCode = readProp(raw, 'code');
  const code = typeof rawCode === 'string' ? rawCode : '';
  const rawConstraint = readProp(raw, 'constraint');
  const constraint =
    typeof rawConstraint === 'string' && CONSTRAINT_NAME_PATTERN.test(rawConstraint)
      ? rawConstraint
      : undefined;
  const sqlState = SQLSTATE_PATTERN.test(code) &&
      VALID_SQLSTATE_CLASSES.has(code.slice(0, 2)) &&
      !TIMEOUT_DRIVER_CODES.has(code) &&
      !CONNECTION_DRIVER_CODES.has(code)
    ? code
    : undefined;
  const details = {
    ...(sqlState ? { sqlState } : {}),
    ...(constraint ? { constraint } : {}),
  };

  let mapped: DbErrorCode | undefined;
  if (sqlState !== undefined) {
    mapped = DIRECT_SQLSTATE_MAP.get(sqlState);
    if (mapped === undefined) {
      if (INVALID_INPUT_SQLSTATES.has(sqlState)) mapped = 'db.query.invalid_input';
      else if (sqlState.startsWith('23')) mapped = 'db.constraint.check';
      else if (sqlState.startsWith('28')) mapped = 'db.policy.denied';
      else if (sqlState === '0A000' && readProp(raw, 'routine') === 'RevalidateCachedQuery') {
        mapped = 'db.connection.unavailable';
      } else if (sqlState === '58P01') mapped = 'db.query.failed';
      else if (
        sqlState.startsWith('08') || sqlState.startsWith('53') || sqlState.startsWith('58')
      ) {
        mapped = 'db.connection.unavailable';
      } else {
        mapped = 'db.query.failed';
      }
    }
  } else {
    const name = readProp(raw, 'name');
    if (
      name === 'AbortError' || name === 'TimeoutError' || name === 'TimedOut' ||
      TIMEOUT_DRIVER_CODES.has(code)
    ) {
      mapped = 'db.connection.timeout';
    } else if (CONNECTION_DRIVER_CODES.has(code)) {
      mapped = 'db.connection.unavailable';
    } else {
      mapped = 'db.query.failed';
    }
  }

  if (
    phase === 'commit' &&
    (mapped === 'db.connection.unavailable' || mapped === 'db.connection.timeout')
  ) {
    return new DbError('db.tx.unknown_commit_outcome', details);
  }
  return new DbError(mapped, details);
}

/**
 * Invoke an optional synchronous `DbDriverErrorMapper` for synthesized command-client
 * deadlines (`acquire`, `transaction`), returning the mapped error or the default `DbError`.
 */
export function resolveCommandDeadlineError(
  mapError: DbDriverErrorMapper | undefined,
  phase: 'acquire' | 'transaction',
  rawMessage: string,
): Error {
  const defaultError = new DbError('db.connection.timeout');
  if (!mapError) return defaultError;
  const raw = new DOMException(rawMessage, 'TimeoutError');
  const ctx: DbErrorBoundaryContext = Object.freeze({ phase, defaultError });
  try {
    const mapped: unknown = mapError(raw, ctx);
    if (mapped !== undefined) {
      if (isThenable(mapped)) {
        void Promise.resolve(mapped).catch(() => {});
      } else if (mapped instanceof Error) {
        return mapped;
      }
    }
  } catch {
    // Fall back to default DbError if the opt-in hook throws.
  }
  return defaultError;
}

/**
 * Invoke an optional synchronous `DbDriverErrorMapper` on a raw PostgreSQL driver failure
 * (`begin`, `query`, `commit`). Returns the mapped `Error` when provided, or the original
 * driver error unchanged so downstream `CommandStore` classifiers keep raw `PostgresError` codes.
 */
export function resolveCommandDriverError(
  mapError: DbDriverErrorMapper | undefined,
  raw: unknown,
  phase: 'begin' | 'query' | 'commit',
): unknown {
  if (!mapError) return raw;
  const defaultError = defaultCommandDbError(raw, phase);
  const ctx: DbErrorBoundaryContext = Object.freeze({
    phase,
    ...(defaultError.sqlState ? { sqlState: defaultError.sqlState } : {}),
    ...(defaultError.constraint ? { constraint: defaultError.constraint } : {}),
    defaultError,
  });
  try {
    const mapped: unknown = mapError(raw, ctx);
    if (mapped !== undefined) {
      if (isThenable(mapped)) {
        void Promise.resolve(mapped).catch(() => {});
      } else if (mapped instanceof Error) {
        return mapped;
      }
    }
  } catch {
    // Fall back to the original error if the opt-in hook throws.
  }
  return raw;
}
