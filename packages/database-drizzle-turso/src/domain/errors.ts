import { DbError } from '@netscript/database/contracts';
import {
  createDriverErrors,
  type DriverErrors,
  type DriverErrorSite,
} from '@netscript/database/driver';
import {
  ANCHORED_CHECK_TEXT,
  ANCHORED_FK_TEXT,
  ANCHORED_INPUT_TEXT,
  ANCHORED_LOCKED_TEXT,
  ANCHORED_UNIQUE_TEXT,
  CHECK_ERRCODES,
  CLOSED_HANDLE_TEXT,
  CORRUPT_PRIMARY_CODES,
  DENIED_CODES,
  DENIED_PRIMARY_CODES,
  DENO_CONNECTION_ERROR_NAMES,
  INVALID_INPUT_PRIMARY_CODES,
  LOCAL_ENGINE_PREFIX,
  matchesSqliteFamily,
  REMOTE_CHECK_TEXT,
  REMOTE_CORRUPT_TEXT,
  REMOTE_DENIED_TEXT,
  REMOTE_FK_TEXT,
  REMOTE_INPUT_TEXT,
  REMOTE_TIMEOUT_TEXT,
  REMOTE_UNAVAILABLE_TEXT,
  REMOTE_UNIQUE_TEXT,
  TIMEOUT_CODES,
  TIMEOUT_PRIMARY_CODES,
  UNAVAILABLE_CODES,
  UNAVAILABLE_PRIMARY_CODES,
  UNCERTAIN_CODE,
  UNCERTAIN_PRIMARY_CODES,
  UNCERTAIN_TEXT,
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

type TursoMode = NonNullable<ErrorContext['mode']>;

/** The place where the raw errors of one Turso target become errors of NetScript. */
export type TursoErrors = DriverErrors<DriverErrorSite>;

/** Create the error boundary of one target. */
export function createTursoErrors(target: string, mode: TursoMode): TursoErrors {
  return createDriverErrors({
    target,
    classify: (raw, { space }) => mapTursoError(raw, { target, space, mode }),
  });
}

/**
 * Whether the engine answered a statement with an error that leaves the database as it was. A
 * remote answer has a SQLite code. The local engine runs in this process and gives a message.
 */
export function isTursoRefusal(error: unknown, mode?: TursoMode): boolean {
  let engine = false;
  for (const entry of unwrapChain(error)) {
    const code = readProp(entry, 'code');
    const errcode = readProp(entry, 'errcode') ?? code;
    if (typeof errcode === 'number' && errcode > 0) {
      return !UNCERTAIN_PRIMARY_CODES.has(errcode & 0xff);
    }
    if (typeof code === 'string' && code.startsWith('SQLITE_')) return !UNCERTAIN_CODE.test(code);
    const message = String(readProp(entry, 'message') ?? '');
    if (UNCERTAIN_TEXT.test(message)) return false;
    engine ||= mode === 'Local' || LOCAL_ENGINE_PREFIX.test(message);
  }
  return engine;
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
    readonly mode?: 'Local' | 'Sync' | 'External';
  } = {},
): InstanceType<(typeof import('@netscript/database/contracts'))['DbError']> {
  const known = unwrapChain(error).find((entry) => entry instanceof DbError);
  if (known instanceof DbError) return known;
  if (context.commitPhase && !isTursoRefusal(error, context.mode)) {
    return new DbError('db.tx.unknown_commit_outcome', registeredNames(context));
  }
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
function knownTursoError(error: unknown, context: ErrorContext): DbError | undefined {
  const chain = unwrapChain(error);
  const names = registeredNames(context);

  let sawTimeout = false;
  let sawUnavailable = false;
  let sawDenied = false;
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
    if (primary === 25 || code === 'SQLITE_RANGE') return undefined;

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
      if (/^(?:UNIQUE|PRIMARY KEY) constraint failed(?::|$)/i.test(msg)) {
        return new DbError('db.constraint.unique', names);
      }
      if (/^FOREIGN KEY constraint failed(?::|$)/i.test(msg)) {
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

    // 4. Corruption (500).
    if (
      (primary !== undefined && CORRUPT_PRIMARY_CODES.has(primary)) ||
      matchesSqliteFamily(code, 'SQLITE_CORRUPT') ||
      code === 'SQLITE_NOTADB'
    ) {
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
  if (!hasStructuredCode && !sawDenied && !sawTimeout && !sawUnavailable) {
    for (const entry of chain) {
      if (isDrizzleQueryWrapper(entry)) continue;
      const message = String(readProp(entry, 'message') ?? '');
      const localEngineError = context.mode === 'Local' || LOCAL_ENGINE_PREFIX.test(message);
      const body = localEngineError ? message.replace(LOCAL_ENGINE_PREFIX, '') : message;

      if (ANCHORED_UNIQUE_TEXT.test(body)) return new DbError('db.constraint.unique', names);
      if (ANCHORED_FK_TEXT.test(body)) return new DbError('db.constraint.foreign_key', names);
      if (ANCHORED_INPUT_TEXT.test(body)) return new DbError('db.query.invalid_input', names);
      if (ANCHORED_CHECK_TEXT.test(body)) return new DbError('db.constraint.check', names);
      if (ANCHORED_LOCKED_TEXT.test(body)) {
        sawTimeout = true;
        continue;
      }
      if (CLOSED_HANDLE_TEXT.test(message)) {
        sawUnavailable = true;
        continue;
      }
      if (localEngineError) continue;

      if (REMOTE_UNIQUE_TEXT.test(message)) return new DbError('db.constraint.unique', names);
      if (REMOTE_FK_TEXT.test(message)) return new DbError('db.constraint.foreign_key', names);
      if (REMOTE_INPUT_TEXT.test(message)) return new DbError('db.query.invalid_input', names);
      if (REMOTE_CHECK_TEXT.test(message)) return new DbError('db.constraint.check', names);
      if (REMOTE_DENIED_TEXT.test(message)) {
        sawDenied = true;
        continue;
      }
      if (REMOTE_CORRUPT_TEXT.test(message)) {
        continue;
      }
      if (REMOTE_TIMEOUT_TEXT.test(message)) {
        sawTimeout = true;
        continue;
      }
      if (REMOTE_UNAVAILABLE_TEXT.test(message)) {
        sawUnavailable = true;
      }
    }
  }

  if (sawDenied) return new DbError('db.policy.denied', names);
  if (sawTimeout) return new DbError('db.connection.timeout', names);
  if (sawUnavailable) return new DbError('db.connection.unavailable', names);
  return undefined;
}
