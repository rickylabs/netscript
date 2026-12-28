import { DbError } from '@netscript/database/contracts';
import { classifySqlstate } from '@netscript/database-drizzle';
import {
  CONNECTION_DRIVER_CODES,
  DENO_CONNECTION_ERROR_NAMES,
  DRIZZLE_CONNECTION_LOST,
  TIMEOUT_DRIVER_CODES,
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

/** A migration that stopped itself with `RAISE EXCEPTION`, in the words of its author. */
export class MigrationRaisedError extends Error {
  /** Name of this error. */
  override readonly name = 'MigrationRaisedError';
}

/**
 * Context of an exception that a `DO` block raises itself: one line without brackets. PostgreSQL
 * writes brackets after the name of each function, and one more line for the block that starts it.
 */
const RAISED_BY_BLOCK = /^[^()\n]*\binline_code_block\b[^()\n]*\bRAISE\b[^()\n]*$/;

/**
 * Read the text of a `RAISE EXCEPTION` in a `DO` block of a migration.
 *
 * Returns `undefined` for a failure of PostgreSQL itself, and for the exception of a trigger or a
 * function that the migration only starts, because that text can contain values of a row.
 */
export function raisedByMigration(error: unknown): MigrationRaisedError | undefined {
  const raised = unwrapChain(error).find((entry) => readProp(entry, 'code') === 'P0001');
  if (!RAISED_BY_BLOCK.test(String(readProp(raised, 'where')))) return undefined;
  const text = [readProp(raised, 'message'), readProp(raised, 'hint')]
    .filter((part) => typeof part === 'string' && part !== '');
  return text.length ? new MigrationRaisedError(text.join('\n')) : undefined;
}

function hasDrizzleConnectionLostMark(entry: unknown): boolean {
  if (typeof entry !== 'object' || entry === null) return false;
  try {
    return DRIZZLE_CONNECTION_LOST in entry;
  } catch {
    return false;
  }
}

function isDrizzleQueryWrapper(entry: unknown): boolean {
  if (readProp(entry, 'name') === 'DrizzleQueryError') return true;
  const message = readProp(entry, 'message');
  return typeof message === 'string' && message.startsWith('Failed query:');
}

function isStructuredTimeout(entry: unknown): boolean {
  const name = readProp(entry, 'name');
  if (name === 'AbortError' || name === 'TimeoutError' || name === 'TimedOut') return true;
  const code = readProp(entry, 'code');
  return typeof code === 'string' && TIMEOUT_DRIVER_CODES.has(code);
}

function isStructuredConnectionLost(entry: unknown): boolean {
  if (hasDrizzleConnectionLostMark(entry)) return true;
  const name = readProp(entry, 'name');
  if (typeof name === 'string' && DENO_CONNECTION_ERROR_NAMES.has(name)) return true;
  const code = readProp(entry, 'code');
  if (
    typeof code === 'string' &&
    (CONNECTION_DRIVER_CODES.has(code) || code.startsWith('ERR_TLS_') ||
      code.startsWith('ERR_SSL_'))
  ) {
    return true;
  }
  if (name === 'InvalidData') {
    const message = readProp(entry, 'message');
    if (
      typeof message === 'string' && /invalid peer certificate|tls|ssl|handshake/i.test(message)
    ) {
      return true;
    }
  }
  return false;
}

function matchesTimeoutText(entry: unknown): boolean {
  if (isDrizzleQueryWrapper(entry)) return false;
  const message = readProp(entry, 'message');
  return typeof message === 'string' &&
    /timed?\s*out|abort(?:ed)?|cancel(?:ed|led)?/i.test(message);
}

function matchesConnectionLostText(entry: unknown): boolean {
  if (isDrizzleQueryWrapper(entry)) return false;
  const message = readProp(entry, 'message');
  return typeof message === 'string' &&
    /connection\s+(?:is\s+)?(?:lost|closed|terminated|ended|refused)|socket\s+(?:closed|ended|reset)|unexpected\s+eof|pool\s+is\s+closed|pool\s+(?:is\s+)?exhausted|too\s+many\s+connections|server\s+closed\s+the\s+connection|endpoint\s+(?:is|has\s+been)\s+disabled|tls\s+handshake|ssl\s+handshake/i
      .test(message);
}

function hasRlsPolicyEvidence(entry: unknown): boolean {
  const routine = readProp(entry, 'routine');
  if (routine === 'check_enable_rls' || routine === 'ExecWithCheckOptions') {
    return true;
  }
  const message = readProp(entry, 'message');
  return typeof message === 'string' && /row-level security policy/i.test(message);
}

/**
 * Map a PostgreSQL, Drizzle or Effect driver failure into a sanitized `DbError`.
 * Raw SQL, parameter values, `PgError.detail`, hints and connection URIs are never copied.
 *
 * @param error Unknown error thrown by the driver or Drizzle.
 * @param context Optional registered target/space names and execution phase flags.
 * @returns A sanitized `DbError` with a closed `DbErrorCode`.
 * @example
 * ```ts
 * import { mapPostgresError } from '@netscript/database-drizzle-postgres';
 * const mapped = mapPostgresError({ code: '23505', detail: 'Key (email)=(a@b) already exists.' }, { target: 'main' });
 * ```
 */
export function mapPostgresError(
  error: unknown,
  context: {
    readonly target?: string;
    readonly space?: string;
    readonly entity?: string;
    readonly commitPhase?: boolean;
    readonly rlsContext?: boolean;
  } = {},
): InstanceType<(typeof import('@netscript/database/contracts'))['DbError']> {
  return knownPostgresError(error, context) ??
    new DbError('db.query.failed', registeredNames(context));
}

type ErrorContext = NonNullable<Parameters<typeof mapPostgresError>[1]>;

function registeredNames(context: ErrorContext) {
  return {
    ...(context.target ? { target: context.target } : {}),
    ...(context.space ? { space: context.space } : {}),
    ...(context.entity ? { entity: context.entity } : {}),
  };
}

/** The `DbError` for a failure with an entry below, or `undefined` for any other failure. */
export function knownPostgresError(
  error: unknown,
  context: ErrorContext = {},
): DbError | undefined {
  const chain = unwrapChain(error);
  for (const entry of chain) {
    if (entry instanceof DbError) return entry;
  }
  const names = registeredNames(context);

  let sqlstate: string | undefined;
  let sqlstateRoutine: string | undefined;
  let sqlstateEntry: unknown;
  let hasAnyCode = false;
  let sawStructuredConnectionLost = false;
  let sawStructuredTimeout = false;

  for (const entry of chain) {
    const code = readProp(entry, 'code');
    if (typeof code === 'string' && code.length > 0) {
      hasAnyCode = true;
      if (
        sqlstate === undefined &&
        !CONNECTION_DRIVER_CODES.has(code) &&
        !TIMEOUT_DRIVER_CODES.has(code) &&
        classifySqlstate(code) !== undefined
      ) {
        sqlstate = code;
        sqlstateEntry = entry;
        const routine = readProp(entry, 'routine');
        sqlstateRoutine = typeof routine === 'string' && routine.length > 0 ? routine : undefined;
      }
    }
    if (isStructuredConnectionLost(entry)) sawStructuredConnectionLost = true;
    if (isStructuredTimeout(entry)) sawStructuredTimeout = true;
  }

  // An error carrying an SQLSTATE is classified strictly by its SQLSTATE (and structured routine from the same entry), never by message text.
  if (sqlstate !== undefined) {
    if (sqlstate === '42501' && context.rlsContext && hasRlsPolicyEvidence(sqlstateEntry)) {
      return new DbError('db.rls.denied', names);
    }
    const mapped = classifySqlstate(sqlstate, { routine: sqlstateRoutine })!;
    if (
      context.commitPhase &&
      (mapped === 'db.connection.unavailable' || mapped === 'db.connection.timeout')
    ) {
      return new DbError('db.tx.unknown_commit_outcome', names);
    }
    return new DbError(mapped, names);
  }

  let sawConnectionLost = sawStructuredConnectionLost;
  let sawTimeout = sawStructuredTimeout;

  // Text may decide only when the error chain carries no code.
  if (!hasAnyCode && !sawConnectionLost && !sawTimeout) {
    for (const entry of chain) {
      if (matchesConnectionLostText(entry)) sawConnectionLost = true;
      if (matchesTimeoutText(entry)) sawTimeout = true;
    }
  }

  if (context.commitPhase && (sawConnectionLost || sawTimeout)) {
    return new DbError('db.tx.unknown_commit_outcome', names);
  }
  if (sawTimeout) return new DbError('db.connection.timeout', names);
  if (sawConnectionLost) return new DbError('db.connection.unavailable', names);
  return undefined;
}
