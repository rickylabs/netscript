import { DbError } from '@netscript/database/contracts';
import {
  createDriverErrors,
  type DriverErrors,
  type DriverErrorSite,
} from '@netscript/database/driver';
import {
  CONNECTION_CODES,
  DENIED_NUMBERS,
  DENO_CONNECTION_ERROR_NAMES,
  INVALID_INPUT_NUMBERS,
  SERIALIZATION_NUMBERS,
  SESSION_END_NUMBERS,
  TIMEOUT_CODES,
  TRANSIENT_SERVER_NUMBERS,
} from './error-codes.ts';

/** The place where the raw errors of one SQL Server target become errors of NetScript. */
export type MssqlErrors = DriverErrors<DriverErrorSite>;

/** Create the error boundary of one target. Each connection of the target uses the same one. */
export function createMssqlErrors(target: string): MssqlErrors {
  return createDriverErrors({
    target,
    classify: (raw, { space }) => mapMssqlError(raw, { target, space }),
  });
}

function readProp(value: unknown, key: string): unknown {
  if (typeof value !== 'object' || value === null) return undefined;
  try {
    return Reflect.get(value, key);
  } catch {
    return undefined;
  }
}

function readServerNumber(entry: unknown): number | undefined {
  const direct = readProp(entry, 'number');
  if (typeof direct === 'number') return direct;
  const info = readProp(entry, 'info');
  const nested = readProp(info, 'number');
  return typeof nested === 'number' ? nested : undefined;
}

function unwrapChain(error: unknown): readonly unknown[] {
  const seen = new Set<unknown>();
  const chain: unknown[] = [];
  let current: unknown = error;
  while (current !== undefined && current !== null && !seen.has(current) && chain.length < 10) {
    seen.add(current);
    chain.push(current);
    const orig = readProp(current, 'originalError');
    if (orig && orig !== current && !seen.has(orig)) {
      chain.push(orig);
      seen.add(orig);
    }
    current = readProp(current, 'cause');
  }
  return chain;
}

function isDrizzleQueryWrapper(entry: unknown): boolean {
  if (readProp(entry, 'name') === 'DrizzleQueryError') return true;
  const message = readProp(entry, 'message');
  return typeof message === 'string' && message.startsWith('Failed query:');
}

/**
 * Whether the server answered a statement with an error and keeps the session. After `COMMIT` this
 * means that nothing was written. The driver itself reports `EABORT` for a transaction that the
 * server rolled back before. A severity of 20 or more ends the session.
 */
export function isMssqlRefusal(error: unknown): boolean {
  return unwrapChain(error).some((entry) => {
    if (readProp(entry, 'code') === 'EABORT') return true;
    const number = readServerNumber(entry);
    const severity = readProp(entry, 'class');
    return number !== undefined && number > 0 && !SESSION_END_NUMBERS.has(number) &&
      !(typeof severity === 'number' && severity >= 20);
  });
}

/** Whether the driver refused to send a statement, because another one still runs. */
export function isMssqlUnsent(error: unknown): boolean {
  return unwrapChain(error).some((entry) => {
    const code = readProp(entry, 'code');
    return code === 'EREQINPROG' || code === 'ENOTBEGUN';
  });
}

/**
 * Map a `mssql` (`tedious`) or Drizzle failure into a sanitized `DbError`.
 * Raw SQL, parameter values, credentials and server addresses are never copied.
 *
 * @param error Unknown error thrown by `mssql` or Drizzle.
 * @param context Optional target/space/entity names and commit-phase flag.
 * @returns A sanitized `DbError` with a closed `DbErrorCode`.
 * @example
 * ```ts
 * import { mapMssqlError } from '@netscript/database-drizzle-mssql';
 * const mapped = mapMssqlError({ number: 2627 }, { target: 'main' });
 * ```
 */
export function mapMssqlError(
  error: unknown,
  context: {
    readonly target?: string;
    readonly space?: string;
    readonly entity?: string;
    readonly commitPhase?: boolean;
  } = {},
): InstanceType<(typeof import('@netscript/database/contracts'))['DbError']> {
  for (const entry of unwrapChain(error)) {
    if (entry instanceof DbError) return entry;
  }
  if (context.commitPhase && !isMssqlRefusal(error)) {
    return new DbError('db.tx.unknown_commit_outcome', registeredNames(context));
  }
  return knownMssqlError(error, context) ??
    new DbError('db.query.failed', registeredNames(context));
}

type ErrorContext = NonNullable<Parameters<typeof mapMssqlError>[1]>;

function registeredNames(context: ErrorContext) {
  return {
    ...(context.target ? { target: context.target } : {}),
    ...(context.space ? { space: context.space } : {}),
    ...(context.entity ? { entity: context.entity } : {}),
  };
}

/** The `DbError` for a failure with an entry below, or `undefined` for any other failure. */
function knownMssqlError(error: unknown, context: ErrorContext): DbError | undefined {
  const chain = unwrapChain(error);
  const names = registeredNames(context);

  let sawTimeout = false;
  let sawConnectionLost = false;
  let sawDenied = false;
  let sawServerNumber = false;
  let sawLoginWithoutNumber = false;
  let hasAnyCode = false;

  // Pass 1: classify strictly by structured SQL Server error numbers, tedious codes, and error names.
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
    const num = readServerNumber(entry);
    const message = String(readProp(entry, 'message') ?? '');
    if (code !== '' || num !== undefined) {
      hasAnyCode = true;
    }
    if (num !== undefined) {
      sawServerNumber = true;
    }

    // 1. Constraint violations.
    if (num === 2627 || num === 2601) {
      return new DbError('db.constraint.unique', names);
    }
    if (num === 547) {
      if (/CHECK constraint/i.test(message)) {
        return new DbError('db.constraint.check', names);
      }
      return new DbError('db.constraint.foreign_key', names);
    }
    if (num === 515) {
      return new DbError('db.constraint.check', names);
    }

    // 2. Explicit 400 allowlist for invalid supplied values (excludes 8116/8117/8134 SQL faults).
    if (num !== undefined && INVALID_INPUT_NUMBERS.has(num)) {
      return new DbError('db.query.invalid_input', names);
    }

    // 3. Deadlock and serialization conflicts (including In-Memory OLTP 41302/41305/41325).
    if (num === 1205) {
      return new DbError('db.tx.deadlock_detected', names);
    }
    if (num !== undefined && SERIALIZATION_NUMBERS.has(num)) {
      return new DbError('db.tx.serialization_failure', names);
    }

    // 4. Sign-in and permission denials (including unwrapped ELOGIN 18456/18452).
    if (num !== undefined && DENIED_NUMBERS.has(num)) {
      sawDenied = true;
      continue;
    }

    // 5. Timeouts.
    if (num === 1222 || num === -2 || TIMEOUT_CODES.has(code)) {
      sawTimeout = true;
      continue;
    }

    // 6. Connection outages, AG replica transitions (983), and Azure SQL throttling (10936, etc.).
    if (
      (num !== undefined && TRANSIENT_SERVER_NUMBERS.has(num)) ||
      CONNECTION_CODES.has(code) ||
      code.startsWith('ERR_TLS_') ||
      code.startsWith('ERR_SSL_')
    ) {
      sawConnectionLost = true;
      continue;
    }

    // 7. Bare tedious ELOGIN without a server number stays db.connection.unavailable.
    if (code === 'ELOGIN' && num === undefined) {
      sawLoginWithoutNumber = true;
    }
  }

  if (!sawServerNumber && sawLoginWithoutNumber) {
    sawConnectionLost = true;
  }

  // Pass 2: text may decide only when the error chain carries no code or server error number.
  if (!hasAnyCode && !sawDenied && !sawTimeout && !sawConnectionLost) {
    for (const entry of chain) {
      if (isDrizzleQueryWrapper(entry)) continue;
      const message = String(readProp(entry, 'message') ?? '');
      if (/timed?\s*out|abort(?:ed)?|lock request time out/i.test(message)) {
        sawTimeout = true;
      }
      if (
        /connection\s+(?:is\s+)?(?:closed|lost|reset|terminated|refused)|failed to connect to|socket\s+(?:closed|hang up|reset)|pool\s+is\s+(?:destroyed|closed)/i
          .test(message)
      ) {
        sawConnectionLost = true;
      }
    }
  }

  if (sawDenied) return new DbError('db.policy.denied', names);
  if (sawTimeout) return new DbError('db.connection.timeout', names);
  if (sawConnectionLost) return new DbError('db.connection.unavailable', names);
  return undefined;
}
