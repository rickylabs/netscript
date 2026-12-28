import { DbError } from '@netscript/database/contracts';
import {
  createDriverErrors,
  type DriverErrors,
  type DriverErrorSite,
} from '@netscript/database/driver';

const UNIQUE_ERRCODES = new Set([1555, 2067, 2579]);
const CHECK_ERRCODES = new Set([19, 275, 531, 1043, 1299, 2323, 2835]);
// Explicit 400 allowlist: SQLITE_TOOBIG (18) and SQLITE_MISMATCH (20); SQLITE_RANGE (25) stays 500.
const INVALID_INPUT_PRIMARY_CODES = new Set([18, 20]);
const DENIED_PRIMARY_CODES = new Set([3, 8, 23]);
const TIMEOUT_PRIMARY_CODES = new Set([5, 6, 9]);
const UNAVAILABLE_PRIMARY_CODES = new Set([7, 10, 13, 14, 15]);
const CORRUPT_PRIMARY_CODES = new Set([11, 26]);
/** After these primary codes a write can be in the file, in the journal, or nowhere. */
const UNCERTAIN_PRIMARY_CODES = new Set([
  ...UNAVAILABLE_PRIMARY_CODES,
  ...CORRUPT_PRIMARY_CODES,
  9,
]);
const UNAVAILABLE_CODES = new Set([
  'ERR_SQLITE_CLOSED',
  'ENOENT',
  'EIO',
  'ENOSPC',
  'EMFILE',
  'ENFILE',
]);

function matchesSqliteFamily(code: string, family: string): boolean {
  return code === family || code.startsWith(family + '_');
}

function readProp(value: unknown, key: string): unknown {
  if (typeof value !== 'object' || value === null) return undefined;
  try {
    return Reflect.get(value, key);
  } catch {
    return undefined;
  }
}

function unwrapChain(error: unknown): readonly unknown[] {
  const seen = new Set<unknown>();
  const chain: unknown[] = [];
  let current: unknown = error;
  while (current !== undefined && current !== null && !seen.has(current) && chain.length < 8) {
    seen.add(current);
    chain.push(current);
    current = readProp(current, 'cause');
  }
  return chain;
}

function isDrizzleQueryWrapper(entry: unknown): boolean {
  if (readProp(entry, 'name') === 'DrizzleQueryError') return true;
  const message = readProp(entry, 'message');
  return typeof message === 'string' && message.startsWith('Failed query:');
}

/** The place where the raw errors of one SQLite target become errors of NetScript. */
export type SqliteErrors = DriverErrors<DriverErrorSite>;

/** Create the error boundary of one target. */
export function createSqliteErrors(target: string): SqliteErrors {
  return createDriverErrors({
    target,
    classify: (raw, { space }) => mapSqliteError(raw, { target, space }),
  });
}

/** Whether SQLite answered a statement with an error that leaves the database file as it was. */
export function isSqliteRefusal(error: unknown): boolean {
  return unwrapChain(error).some((entry) => {
    const errcode = readProp(entry, 'errcode');
    return typeof errcode === 'number' && errcode > 0 &&
      !UNCERTAIN_PRIMARY_CODES.has(errcode & 0xff);
  });
}

/**
 * Map a `node:sqlite` or Drizzle failure into a sanitized `DbError`.
 * Raw SQL, bound parameter values and filesystem paths are never copied.
 *
 * @param error Unknown error thrown by `node:sqlite` or Drizzle.
 * @param context Optional target/space/entity names and commit-phase flag.
 * @returns A sanitized `DbError` with a closed `DbErrorCode`.
 * @example
 * ```ts
 * import { mapSqliteError } from '@netscript/database-drizzle-sqlite';
 * const mapped = mapSqliteError(new Error('UNIQUE constraint failed: orders__items.id'), { target: 'main' });
 * ```
 */
export function mapSqliteError(
  error: unknown,
  context: {
    readonly target?: string;
    readonly space?: string;
    readonly entity?: string;
    readonly commitPhase?: boolean;
  } = {},
): InstanceType<(typeof import('@netscript/database/contracts'))['DbError']> {
  const known = unwrapChain(error).find((entry) => entry instanceof DbError);
  if (known instanceof DbError) return known;
  if (context.commitPhase && !isSqliteRefusal(error)) {
    return new DbError('db.tx.unknown_commit_outcome', registeredNames(context));
  }
  return knownSqliteError(error, context) ??
    new DbError('db.query.failed', registeredNames(context));
}

type ErrorContext = NonNullable<Parameters<typeof mapSqliteError>[1]>;

function registeredNames(context: ErrorContext) {
  return {
    ...(context.target ? { target: context.target } : {}),
    ...(context.space ? { space: context.space } : {}),
    ...(context.entity ? { entity: context.entity } : {}),
  };
}

/** The `DbError` for a failure with an entry below, or `undefined` for any other failure. */
function knownSqliteError(error: unknown, context: ErrorContext): DbError | undefined {
  const chain = unwrapChain(error);
  const names = registeredNames(context);

  let sawBusyOrTimeout = false;
  let sawUnavailable = false;
  let sawDenied = false;
  let hasStructuredCode = false;

  // Pass 1: classify by numeric SQLite errcode, driver code, and error name.
  for (const entry of chain) {
    const name = readProp(entry, 'name');
    if (name === 'AbortError' || name === 'TimeoutError' || name === 'TimedOut') {
      sawBusyOrTimeout = true;
    }
    if (name === 'BadResource') {
      sawUnavailable = true;
    }
    const rawCode = readProp(entry, 'code');
    const code = typeof rawCode === 'string' ? rawCode : '';
    const rawErrcode = readProp(entry, 'errcode');
    const errcode = typeof rawErrcode === 'number' ? rawErrcode : undefined;
    const primary = errcode !== undefined ? errcode & 0xff : undefined;
    if (errcode !== undefined || (code !== '' && code !== 'ERR_SQLITE_ERROR')) {
      hasStructuredCode = true;
    }

    if (errcode !== undefined && UNIQUE_ERRCODES.has(errcode)) {
      return new DbError('db.constraint.unique', names);
    }
    if (errcode === 787) {
      return new DbError('db.constraint.foreign_key', names);
    }
    if (primary === 25 || code === 'SQLITE_RANGE') {
      return undefined;
    }
    if (errcode === 3091 || (primary !== undefined && INVALID_INPUT_PRIMARY_CODES.has(primary))) {
      return new DbError('db.query.invalid_input', names);
    }
    // Application trigger RAISE(ABORT, ...) or SQLITE_ABORT stays a 500 query failure.
    if (errcode === 1811 || primary === 4 || code === 'SQLITE_CONSTRAINT_TRIGGER') {
      continue;
    }
    if (errcode === 19 || code === 'SQLITE_CONSTRAINT') {
      const msg = String(readProp(entry, 'message') ?? '');
      if (/^(?:UNIQUE|PRIMARY KEY) constraint failed(?::|$)/i.test(msg)) {
        return new DbError('db.constraint.unique', names);
      }
      if (/^FOREIGN KEY constraint failed(?::|$)/i.test(msg)) {
        return new DbError('db.constraint.foreign_key', names);
      }
      return new DbError('db.constraint.check', names);
    }
    if (errcode !== undefined && CHECK_ERRCODES.has(errcode)) {
      return new DbError('db.constraint.check', names);
    }
    if (
      (primary !== undefined && DENIED_PRIMARY_CODES.has(primary)) ||
      matchesSqliteFamily(code, 'SQLITE_READONLY') ||
      matchesSqliteFamily(code, 'SQLITE_AUTH') ||
      code === 'SQLITE_PERM'
    ) {
      sawDenied = true;
      continue;
    }
    if (
      (primary !== undefined && CORRUPT_PRIMARY_CODES.has(primary)) ||
      matchesSqliteFamily(code, 'SQLITE_CORRUPT') ||
      code === 'SQLITE_NOTADB'
    ) {
      continue;
    }
    if (
      code === 'ETIMEDOUT' ||
      (primary !== undefined && TIMEOUT_PRIMARY_CODES.has(primary)) ||
      matchesSqliteFamily(code, 'SQLITE_BUSY') ||
      matchesSqliteFamily(code, 'SQLITE_LOCKED') ||
      code === 'SQLITE_INTERRUPT'
    ) {
      sawBusyOrTimeout = true;
      continue;
    }
    if (
      UNAVAILABLE_CODES.has(code) ||
      (primary !== undefined && UNAVAILABLE_PRIMARY_CODES.has(primary)) ||
      matchesSqliteFamily(code, 'SQLITE_IOERR') ||
      matchesSqliteFamily(code, 'SQLITE_CANTOPEN') ||
      code === 'SQLITE_FULL' ||
      code === 'SQLITE_NOMEM' ||
      code === 'SQLITE_PROTOCOL'
    ) {
      sawUnavailable = true;
    }
  }

  // Pass 2: text may decide only when the error chain carries no numeric errcode or driver code.
  if (!hasStructuredCode && !sawDenied && !sawBusyOrTimeout && !sawUnavailable) {
    for (const entry of chain) {
      if (isDrizzleQueryWrapper(entry)) continue;
      const errstr = String(readProp(entry, 'errstr') ?? '');
      const rawCode = readProp(entry, 'code');
      const code = typeof rawCode === 'string' ? rawCode : '';
      const message = String(readProp(entry, 'message') ?? '');
      const combined = `${code} ${errstr} ${message}`;

      if (
        /^(?:UNIQUE|PRIMARY KEY) constraint failed(?::|$)/i.test(message) ||
        /\b(?:SQLITE_CONSTRAINT_UNIQUE|SQLITE_CONSTRAINT_PRIMARYKEY)\b/.test(combined)
      ) {
        return new DbError('db.constraint.unique', names);
      }
      if (
        /^FOREIGN KEY constraint failed(?::|$)/i.test(message) ||
        /\bSQLITE_CONSTRAINT_FOREIGNKEY\b/.test(combined)
      ) {
        return new DbError('db.constraint.foreign_key', names);
      }
      if (
        /SQLITE_MISMATCH|SQLITE_TOOBIG|SQLITE_CONSTRAINT_DATATYPE|datatype mismatch|cannot store .* value in .* column|string or blob too big|integer overflow/i
          .test(combined)
      ) {
        return new DbError('db.query.invalid_input', names);
      }
      if (
        /^(?:CHECK|NOT NULL) constraint failed(?::|$)/i.test(message) ||
        /\b(?:SQLITE_CONSTRAINT_CHECK|SQLITE_CONSTRAINT_NOTNULL)\b/.test(combined)
      ) {
        return new DbError('db.constraint.check', names);
      }
      if (
        /SQLITE_READONLY|SQLITE_AUTH|SQLITE_PERM|attempt to write a readonly database/i.test(
          combined,
        )
      ) {
        sawDenied = true;
        continue;
      }
      if (
        /SQLITE_CORRUPT|SQLITE_NOTADB|database disk image is malformed|file is not a database/i
          .test(
            combined,
          )
      ) {
        continue;
      }
      if (
        /SQLITE_BUSY|SQLITE_LOCKED|SQLITE_INTERRUPT|database is locked|database table is locked|database schema is locked|timed?\s*out|abort(?:ed)?/i
          .test(combined)
      ) {
        sawBusyOrTimeout = true;
        continue;
      }
      if (
        /SQLITE_CANTOPEN|SQLITE_IOERR|SQLITE_FULL|SQLITE_NOMEM|SQLITE_PROTOCOL|unable to open database|disk I\/O error|I\/O failure|database or disk is full|database(?: connection)? is not open|database is closed/i
          .test(combined)
      ) {
        sawUnavailable = true;
      }
    }
  }

  if (sawDenied) return new DbError('db.policy.denied', names);
  if (sawBusyOrTimeout) return new DbError('db.connection.timeout', names);
  if (sawUnavailable) return new DbError('db.connection.unavailable', names);
  return undefined;
}
