import { DbError } from '@netscript/database/contracts';
import {
  CHECK_ERRCODES,
  CORRUPT_PRIMARY_CODES,
  DENIED_CODES,
  DENIED_PRIMARY_CODES,
  DENO_CONNECTION_ERROR_NAMES,
  INVALID_INPUT_PRIMARY_CODES,
  TIMEOUT_CODES,
  TIMEOUT_PRIMARY_CODES,
  UNAVAILABLE_CODES,
  UNAVAILABLE_PRIMARY_CODES,
  UNIQUE_ERRCODES,
} from './error-codes.ts';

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

function matchesSqliteFamily(code: string, family: string): boolean {
  return code === family || code.startsWith(family + '_');
}

/**
 * Map a Turso Local, Sync, Serverless or Drizzle failure into a sanitized `DbError`.
 * Raw SQL, parameter values, auth tokens and URLs are never copied.
 *
 * @param error Unknown error thrown by a Turso driver or Drizzle.
 * @param context Optional target/space/entity names and commit-phase flag.
 * @returns A sanitized `DbError` with a closed `DbErrorCode`.
 * @example
 * ```ts
 * import { mapTursoError } from '@netscript/database-drizzle-turso';
 * const mapped = mapTursoError(new Error('UNIQUE constraint failed: orders__items.id'), { target: 'main' });
 * ```
 */
export function mapTursoError(
  error: unknown,
  context: {
    readonly target?: string;
    readonly space?: string;
    readonly entity?: string;
    readonly commitPhase?: boolean;
  } = {},
): InstanceType<(typeof import('@netscript/database/contracts'))['DbError']> {
  return knownTursoError(error, context) ??
    new DbError('db.query.failed', registeredNames(context));
}

type ErrorContext = NonNullable<Parameters<typeof mapTursoError>[1]>;

function registeredNames(context: ErrorContext) {
  return {
    ...(context.target ? { target: context.target } : {}),
    ...(context.space ? { space: context.space } : {}),
    ...(context.entity ? { entity: context.entity } : {}),
  };
}

/** The `DbError` for a failure with an entry below, or `undefined` for any other failure. */
export function knownTursoError(error: unknown, context: ErrorContext = {}): DbError | undefined {
  const chain = unwrapChain(error);
  for (const entry of chain) {
    if (entry instanceof DbError) return entry;
  }
  const names = registeredNames(context);

  let sawTimeout = false;
  let sawUnavailable = false;
  let sawDenied = false;
  let sawCorrupt = false;
  let hasStructuredCode = false;

  // Pass 1: classify by structured errcode, extended SQLite string code family, HTTP status, and error name.
  for (const entry of chain) {
    const name = readProp(entry, 'name');
    if (name === 'AbortError' || name === 'TimeoutError' || name === 'TimedOut') {
      sawTimeout = true;
    }
    if (typeof name === 'string' && DENO_CONNECTION_ERROR_NAMES.has(name)) {
      sawUnavailable = true;
    }
    const rawCode = readProp(entry, 'code');
    const code = typeof rawCode === 'string' ? rawCode : '';
    const rawErrcode = readProp(entry, 'errcode');
    const errcode = typeof rawErrcode === 'number'
      ? rawErrcode
      : typeof rawCode === 'number'
      ? rawCode
      : undefined;
    const primary = errcode !== undefined ? errcode & 0xff : undefined;
    const rawStatus = readProp(entry, 'status');
    const httpStatus = typeof rawStatus === 'number' ? rawStatus : undefined;
    const isGenericCode = code === '' || code === 'GenericFailure' || code === 'ERR_SQLITE_ERROR';
    if (errcode !== undefined || !isGenericCode || httpStatus !== undefined) {
      hasStructuredCode = true;
    }

    // 1. SQL/binding faults (SQLITE_RANGE = 25) remain 500 db.query.failed.
    if (primary === 25 || code === 'SQLITE_RANGE') {
      return undefined;
    }

    // 2. Constraints & explicit 400 allowlist.
    if (
      (errcode !== undefined && UNIQUE_ERRCODES.has(errcode)) ||
      code === 'SQLITE_CONSTRAINT_UNIQUE' ||
      code === 'SQLITE_CONSTRAINT_PRIMARYKEY'
    ) {
      return new DbError('db.constraint.unique', names);
    }
    if (errcode === 787 || code === 'SQLITE_CONSTRAINT_FOREIGNKEY') {
      return new DbError('db.constraint.foreign_key', names);
    }
    if (
      errcode === 3091 ||
      (primary !== undefined && INVALID_INPUT_PRIMARY_CODES.has(primary)) ||
      code === 'SQLITE_MISMATCH' ||
      code === 'SQLITE_TOOBIG' ||
      code === 'SQLITE_CONSTRAINT_DATATYPE'
    ) {
      return new DbError('db.query.invalid_input', names);
    }
    if (errcode === 1811 || primary === 4 || code === 'SQLITE_CONSTRAINT_TRIGGER') {
      continue;
    }
    if (errcode === 19 || code === 'SQLITE_CONSTRAINT') {
      const msg = String(readProp(entry, 'message') ?? '');
      if (/UNIQUE constraint failed|PRIMARY KEY constraint failed/i.test(msg)) {
        return new DbError('db.constraint.unique', names);
      }
      if (/FOREIGN KEY constraint failed/i.test(msg)) {
        return new DbError('db.constraint.foreign_key', names);
      }
      return new DbError('db.constraint.check', names);
    }
    if (
      (errcode !== undefined && CHECK_ERRCODES.has(errcode)) ||
      code === 'SQLITE_CONSTRAINT_CHECK' ||
      code === 'SQLITE_CONSTRAINT_NOTNULL'
    ) {
      return new DbError('db.constraint.check', names);
    }

    // 3. Policy / auth denials (HTTP 401/403 or SQLITE_READONLY*/AUTH*/PERM).
    if (
      httpStatus === 401 ||
      httpStatus === 403 ||
      DENIED_CODES.has(code) ||
      matchesSqliteFamily(code, 'SQLITE_READONLY') ||
      matchesSqliteFamily(code, 'SQLITE_AUTH') ||
      (primary !== undefined && DENIED_PRIMARY_CODES.has(primary))
    ) {
      sawDenied = true;
      continue;
    }

    // 4. Corruption (500 unless commitPhase).
    if (
      (primary !== undefined && CORRUPT_PRIMARY_CODES.has(primary)) ||
      matchesSqliteFamily(code, 'SQLITE_CORRUPT') ||
      code === 'SQLITE_NOTADB'
    ) {
      sawCorrupt = true;
      continue;
    }

    // 5. Timeouts & lock contention (HTTP 408/504, SQLITE_BUSY_*, SQLITE_LOCKED_*).
    if (
      httpStatus === 408 ||
      httpStatus === 504 ||
      TIMEOUT_CODES.has(code) ||
      matchesSqliteFamily(code, 'SQLITE_BUSY') ||
      matchesSqliteFamily(code, 'SQLITE_LOCKED') ||
      (primary !== undefined && TIMEOUT_PRIMARY_CODES.has(primary))
    ) {
      sawTimeout = true;
      continue;
    }

    // 6. Unavailable / transient remote HTTP (429/502/503) & extended SQLITE_IOERR_*/CANTOPEN_*.
    if (
      httpStatus === 429 ||
      httpStatus === 502 ||
      httpStatus === 503 ||
      UNAVAILABLE_CODES.has(code) ||
      matchesSqliteFamily(code, 'SQLITE_IOERR') ||
      matchesSqliteFamily(code, 'SQLITE_CANTOPEN') ||
      code.startsWith('ERR_TLS_') ||
      code.startsWith('ERR_SSL_') ||
      (primary !== undefined && UNAVAILABLE_PRIMARY_CODES.has(primary))
    ) {
      sawUnavailable = true;
    }
  }

  // Pass 2: text may decide only when the error chain carries no structured code or HTTP status.
  if (!hasStructuredCode && !sawDenied && !sawTimeout && !sawUnavailable && !sawCorrupt) {
    for (const entry of chain) {
      if (isDrizzleQueryWrapper(entry)) continue;
      const message = String(readProp(entry, 'message') ?? '');
      // Turso Local prefixes VM step errors (including RAISE(ABORT, ...) triggers) with `step failed:`.
      // Never apply generic network/HTTP timeout or auth text heuristics to a local VM step message.
      const isLocalStepFailure = message.startsWith('step failed:');

      if (
        /UNIQUE constraint failed|PRIMARY KEY constraint failed|SQLITE_CONSTRAINT_UNIQUE|SQLITE_CONSTRAINT_PRIMARYKEY/i
          .test(message)
      ) {
        return new DbError('db.constraint.unique', names);
      }
      if (/FOREIGN KEY constraint failed|SQLITE_CONSTRAINT_FOREIGNKEY/i.test(message)) {
        return new DbError('db.constraint.foreign_key', names);
      }
      if (
        /SQLITE_MISMATCH|SQLITE_TOOBIG|SQLITE_CONSTRAINT_DATATYPE|datatype mismatch|cannot store .* value in .* column|string or blob too big|integer overflow|only finite numbers.*can be passed|outside SQLite's signed 64-bit integer range/i
          .test(message)
      ) {
        return new DbError('db.query.invalid_input', names);
      }
      if (
        /CHECK constraint failed|NOT NULL constraint failed|SQLITE_CONSTRAINT_CHECK|SQLITE_CONSTRAINT_NOTNULL/i
          .test(message)
      ) {
        return new DbError('db.constraint.check', names);
      }
      if (
        /SQLITE_READONLY|SQLITE_AUTH|SQLITE_PERM|attempt to write a readonly database/i
          .test(message) ||
        (!isLocalStepFailure &&
          /HTTP error!\s*status:\s*(?:401|403)\b|unauthorized|forbidden|invalid.*token|HRANA_UNAUTHORIZED|AUTH_INVALID/i
            .test(message))
      ) {
        sawDenied = true;
        continue;
      }
      if (
        /SQLITE_CORRUPT|SQLITE_NOTADB|database disk image is malformed|file is not a database/i
          .test(message)
      ) {
        sawCorrupt = true;
        continue;
      }
      if (
        /SQLITE_BUSY|SQLITE_LOCKED|SQLITE_INTERRUPT|database is locked|database table is locked|database schema is locked/i
          .test(message) ||
        (!isLocalStepFailure &&
          /HTTP error!\s*status:\s*(?:408|504)\b|HRANA_TIMEOUT|STREAM_EXPIRED|timed?\s*out|abort(?:ed)?/i
            .test(message))
      ) {
        sawTimeout = true;
        continue;
      }
      if (
        /SQLITE_CANTOPEN|SQLITE_IOERR|SQLITE_FULL|SQLITE_NOMEM|SQLITE_PROTOCOL|unable to open database|disk I\/O error|I\/O failure|database or disk is full|database(?: connection)? is not open|database is closed/i
          .test(message) ||
        (!isLocalStepFailure &&
          /HTTP error!\s*status:\s*(?:429|502|503)\b|no response body|no cursor response received|error sending request|fetch failed|failed to fetch|network\s+(?:error|reset|unreachable|failure)|connection\s+(?:is\s+)?(?:lost|closed|terminated|ended|refused|reset)|remote primary.*unreachable|tls\s+handshake|ssl\s+handshake/i
            .test(message))
      ) {
        sawUnavailable = true;
      }
    }
  }

  if (context.commitPhase && (sawTimeout || sawUnavailable || sawCorrupt)) {
    return new DbError('db.tx.unknown_commit_outcome', names);
  }
  if (sawDenied) return new DbError('db.policy.denied', names);
  if (sawTimeout) return new DbError('db.connection.timeout', names);
  if (sawUnavailable) return new DbError('db.connection.unavailable', names);
  return undefined;
}
