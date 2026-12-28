import { DbError } from '@netscript/database/contracts';
import {
  CHECK_CODES,
  CHECK_ERRNOS,
  CONNECTION_CODES,
  CONNECTION_ERRNOS,
  DENIED_CODES,
  DENIED_ERRNOS,
  DENO_CONNECTION_ERROR_NAMES,
  FOREIGN_KEY_CODES,
  FOREIGN_KEY_ERRNOS,
  INVALID_INPUT_CODES,
  INVALID_INPUT_ERRNOS,
  SQLSTATE_PATTERN,
  TIMEOUT_CODES,
  TIMEOUT_ERRNOS,
  UNIQUE_CODES,
  UNIQUE_ERRNOS,
} from './error-codes.ts';

const driverErrors = new WeakSet<object>();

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

/** Mark a raw error thrown directly by a `mysql2` driver or pool call. */
export function markMysqlDriverError(error: unknown): void {
  if (typeof error === 'object' && error !== null) {
    driverErrors.add(error);
  }
}

/**
 * Preserve application callback errors untouched while ensuring driver-originated errors
 * and Drizzle query wrappers are mapped to sanitized `DbError` instances.
 */
export function resolveMysqlCallbackError(
  error: unknown,
  context: ErrorContext = {},
): unknown {
  if (error instanceof DbError) return error;
  if (typeof error === 'object' && error !== null) {
    if (driverErrors.has(error) || readProp(error, 'name') === 'DrizzleQueryError') {
      return mapMysqlError(error, context);
    }
  }
  return error;
}

/**
 * Map a `mysql2` or Drizzle failure into a sanitized `DbError`.
 * Raw SQL, parameter values, credentials and server addresses are never copied.
 *
 * @param error Unknown error thrown by `mysql2` or Drizzle.
 * @param context Optional target/space/entity names and commit-phase flag.
 * @returns A sanitized `DbError` with a closed `DbErrorCode`.
 * @example
 * ```ts
 * import { mapMysqlError } from '@netscript/database-drizzle-mysql';
 * const mapped = mapMysqlError({ code: 'ER_DUP_ENTRY', errno: 1062 }, { target: 'main' });
 * ```
 */
export function mapMysqlError(
  error: unknown,
  context: {
    readonly target?: string;
    readonly space?: string;
    readonly entity?: string;
    readonly commitPhase?: boolean;
  } = {},
): InstanceType<(typeof import('@netscript/database/contracts'))['DbError']> {
  const chain = unwrapChain(error);
  for (const entry of chain) {
    if (entry instanceof DbError) return entry;
  }
  let sqlState: string | undefined;
  for (const entry of chain) {
    const rawSqlState = readProp(entry, 'sqlState');
    if (typeof rawSqlState === 'string' && SQLSTATE_PATTERN.test(rawSqlState)) {
      sqlState = rawSqlState;
      break;
    }
  }
  return knownMysqlError(error, context) ??
    new DbError('db.query.failed', registeredNames(context, sqlState));
}

type ErrorContext = NonNullable<Parameters<typeof mapMysqlError>[1]>;

function registeredNames(context: ErrorContext, sqlState?: string) {
  return {
    ...(context.target ? { target: context.target } : {}),
    ...(context.space ? { space: context.space } : {}),
    ...(context.entity ? { entity: context.entity } : {}),
    ...(sqlState ? { sqlState } : {}),
  };
}

/** The `DbError` for a failure with an entry below, or `undefined` for any other failure. */
export function knownMysqlError(error: unknown, context: ErrorContext = {}): DbError | undefined {
  const chain = unwrapChain(error);
  for (const entry of chain) {
    if (entry instanceof DbError) return entry;
  }

  let firstSqlState: string | undefined;
  let sawTimeout = false;
  let sawConnectionLost = false;
  let sawDenied = false;
  let hasAnyCode = false;

  // Pass 1: classify strictly by structured error codes, errnos, sqlStates and error names.
  for (const entry of chain) {
    const name = readProp(entry, 'name');
    if (name === 'AbortError' || name === 'TimeoutError' || name === 'TimedOut') {
      sawTimeout = true;
    }
    if (typeof name === 'string' && DENO_CONNECTION_ERROR_NAMES.has(name)) {
      sawConnectionLost = true;
    }
    const rawCode = readProp(entry, 'code');
    const code = typeof rawCode === 'string' ? rawCode : '';
    const rawErrno = readProp(entry, 'errno');
    const errno = typeof rawErrno === 'number' ? rawErrno : undefined;
    const rawSqlState = readProp(entry, 'sqlState');
    const sqlState = typeof rawSqlState === 'string' && SQLSTATE_PATTERN.test(rawSqlState)
      ? rawSqlState
      : '';
    if (sqlState !== '' && firstSqlState === undefined) firstSqlState = sqlState;
    if (code !== '' || errno !== undefined || sqlState !== '') {
      hasAnyCode = true;
    }

    const details = registeredNames(context, firstSqlState);
    if (UNIQUE_CODES.has(code) || (errno !== undefined && UNIQUE_ERRNOS.has(errno))) {
      return new DbError('db.constraint.unique', details);
    }
    if (FOREIGN_KEY_CODES.has(code) || (errno !== undefined && FOREIGN_KEY_ERRNOS.has(errno))) {
      return new DbError('db.constraint.foreign_key', details);
    }
    if (CHECK_CODES.has(code) || (errno !== undefined && CHECK_ERRNOS.has(errno))) {
      return new DbError('db.constraint.check', details);
    }
    if (
      INVALID_INPUT_CODES.has(code) ||
      (errno !== undefined && INVALID_INPUT_ERRNOS.has(errno)) ||
      sqlState.startsWith('22')
    ) {
      return new DbError('db.query.invalid_input', details);
    }
    if (sqlState.startsWith('23')) {
      return new DbError('db.constraint.check', details);
    }
    if (code === 'ER_LOCK_DEADLOCK' || errno === 1213) {
      return new DbError('db.tx.deadlock_detected', details);
    }
    if (code === 'ER_CHECKREAD' || errno === 1020 || sqlState === '40001') {
      return new DbError('db.tx.serialization_failure', details);
    }
    if (
      DENIED_CODES.has(code) ||
      (errno !== undefined && DENIED_ERRNOS.has(errno)) ||
      sqlState.startsWith('28')
    ) {
      sawDenied = true;
    }
    if (TIMEOUT_CODES.has(code) || (errno !== undefined && TIMEOUT_ERRNOS.has(errno))) {
      sawTimeout = true;
      continue;
    }
    if (
      CONNECTION_CODES.has(code) ||
      (errno !== undefined && CONNECTION_ERRNOS.has(errno)) ||
      code.startsWith('PROTOCOL_') ||
      code.startsWith('ERR_TLS_') ||
      code.startsWith('ERR_SSL_') ||
      sqlState.startsWith('08')
    ) {
      sawConnectionLost = true;
    }
  }

  // Pass 2: text may decide only when the error chain carries no code, errno, or sqlState.
  if (!hasAnyCode && !sawDenied && !sawTimeout && !sawConnectionLost) {
    for (const entry of chain) {
      if (isDrizzleQueryWrapper(entry)) continue;
      const message = String(readProp(entry, 'message') ?? '');
      if (
        /connection\s+(?:is\s+)?(?:lost|closed|terminated|ended|refused)|server\s+has\s+gone\s+away|pool\s+is\s+closed|too\s+many\s+connections|can't\s+connect\s+to\s+mysql/i
          .test(message)
      ) {
        sawConnectionLost = true;
      }
      if (/timed?\s*out|abort(?:ed)?/i.test(message)) {
        sawTimeout = true;
      }
    }
  }

  const names = registeredNames(context, firstSqlState);
  if (context.commitPhase && (sawConnectionLost || sawTimeout)) {
    return new DbError('db.tx.unknown_commit_outcome', names);
  }
  if (sawDenied) return new DbError('db.policy.denied', names);
  if (sawTimeout) return new DbError('db.connection.timeout', names);
  if (sawConnectionLost) return new DbError('db.connection.unavailable', names);
  return undefined;
}
