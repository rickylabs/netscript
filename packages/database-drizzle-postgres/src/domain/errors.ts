import { DbError, type DbErrorCode } from '@netscript/database/contracts';
import {
  CONNECTION_DRIVER_CODES,
  CONNECTION_UNAVAILABLE_SQLSTATES,
  CONSTRAINT_NAME_PATTERN,
  DENO_CONNECTION_ERROR_NAMES,
  DIRECT_SQLSTATE_MAP,
  DRIZZLE_CONNECTION_LOST,
  POSIX_NON_SQLSTATE_CODES,
  SQLSTATE_PATTERN,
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

function classifySqlstate(
  sqlstate: string,
  chain: readonly unknown[],
  rlsContext: boolean | undefined,
): DbErrorCode | undefined {
  const direct = DIRECT_SQLSTATE_MAP.get(sqlstate);
  if (direct) return direct;
  if (sqlstate === '42501') {
    return rlsContext && hasRlsPolicyEvidence(chain) ? 'db.rls.denied' : 'db.policy.denied';
  }
  if (sqlstate.startsWith('22')) return 'db.query.invalid_input';
  if (sqlstate.startsWith('23')) return 'db.constraint.check';
  if (sqlstate.startsWith('28')) return 'db.policy.denied';
  if (
    sqlstate.startsWith('08') ||
    sqlstate.startsWith('53') ||
    sqlstate.startsWith('58') ||
    CONNECTION_UNAVAILABLE_SQLSTATES.has(sqlstate)
  ) {
    return 'db.connection.unavailable';
  }
  return undefined;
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

function hasRlsPolicyEvidence(chain: readonly unknown[]): boolean {
  for (const entry of chain) {
    const routine = readProp(entry, 'routine');
    if (routine === 'check_enable_rls' || routine === 'ExecWithCheckOptions') {
      return true;
    }
    const message = readProp(entry, 'message');
    if (typeof message === 'string' && /row-level security policy/i.test(message)) {
      return true;
    }
  }
  return false;
}

interface ExtractedDiagnostics {
  readonly sqlState?: string;
  readonly constraint?: string;
  readonly hasAnyCode: boolean;
  readonly sawStructuredConnectionLost: boolean;
  readonly sawStructuredTimeout: boolean;
}

function extractDiagnostics(chain: readonly unknown[]): ExtractedDiagnostics {
  let sqlState: string | undefined;
  let constraint: string | undefined;
  let hasAnyCode = false;
  let sawStructuredConnectionLost = false;
  let sawStructuredTimeout = false;

  for (const entry of chain) {
    const code = readProp(entry, 'code');
    if (typeof code === 'string' && code.length > 0) {
      hasAnyCode = true;
      if (
        sqlState === undefined &&
        SQLSTATE_PATTERN.test(code) &&
        !CONNECTION_DRIVER_CODES.has(code) &&
        !TIMEOUT_DRIVER_CODES.has(code) &&
        !POSIX_NON_SQLSTATE_CODES.has(code)
      ) {
        sqlState = code;
      }
    }
    if (constraint === undefined && !isDrizzleQueryWrapper(entry)) {
      const rawConstraint = readProp(entry, 'constraint');
      if (typeof rawConstraint === 'string' && CONSTRAINT_NAME_PATTERN.test(rawConstraint)) {
        constraint = rawConstraint;
      }
    }
    if (isStructuredConnectionLost(entry)) sawStructuredConnectionLost = true;
    if (isStructuredTimeout(entry)) sawStructuredTimeout = true;
  }

  return {
    sqlState,
    constraint,
    hasAnyCode,
    sawStructuredConnectionLost,
    sawStructuredTimeout,
  };
}

/**
 * Map a PostgreSQL, Drizzle or Effect driver failure into a sanitized `DbError`.
 * Validated `sqlState` and schema `constraint` identifiers are preserved for server-side
 * branching; raw SQL, parameter values, table/column names, `detail`, `hint`, and connection
 * URIs are never copied.
 *
 * @param error Unknown error thrown by the driver or Drizzle.
 * @param context Optional registered target/space names and execution phase flags.
 * @returns A sanitized `DbError` with a closed `DbErrorCode`.
 * @example
 * ```ts
 * import { mapPostgresError } from '@netscript/database-drizzle-postgres';
 * const mapped = mapPostgresError({ code: '23505', constraint: 'users_email_key', detail: 'Key (email)=(a@b) already exists.' }, { target: 'main' });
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
  const chain = unwrapChain(error);
  for (const entry of chain) {
    if (entry instanceof DbError) return entry;
  }
  const diag = extractDiagnostics(chain);
  const details = buildDetails(context, diag.sqlState, diag.constraint);
  return classifyFromChain(chain, diag, context, details) ??
    new DbError('db.query.failed', details);
}

type ErrorContext = NonNullable<Parameters<typeof mapPostgresError>[1]>;

function buildDetails(
  context: ErrorContext,
  sqlState?: string,
  constraint?: string,
) {
  return {
    ...(context.target ? { target: context.target } : {}),
    ...(context.space ? { space: context.space } : {}),
    ...(context.entity ? { entity: context.entity } : {}),
    ...(sqlState ? { sqlState } : {}),
    ...(constraint ? { constraint } : {}),
  };
}

function classifyFromChain(
  chain: readonly unknown[],
  diag: ExtractedDiagnostics,
  context: ErrorContext,
  details: ReturnType<typeof buildDetails>,
): DbError | undefined {
  // An error carrying an SQLSTATE is classified strictly by its SQLSTATE, never by message text.
  if (diag.sqlState !== undefined) {
    const mapped = classifySqlstate(diag.sqlState, chain, context.rlsContext);
    if (mapped !== undefined) {
      if (
        context.commitPhase &&
        (mapped === 'db.connection.unavailable' || mapped === 'db.connection.timeout')
      ) {
        return new DbError('db.tx.unknown_commit_outcome', details);
      }
      return new DbError(mapped, details);
    }
    return undefined;
  }

  let sawConnectionLost = diag.sawStructuredConnectionLost;
  let sawTimeout = diag.sawStructuredTimeout;

  // Text may decide only when the error chain carries no code.
  if (!diag.hasAnyCode && !sawConnectionLost && !sawTimeout) {
    for (const entry of chain) {
      if (matchesConnectionLostText(entry)) sawConnectionLost = true;
      if (matchesTimeoutText(entry)) sawTimeout = true;
    }
  }

  if (context.commitPhase && (sawConnectionLost || sawTimeout)) {
    return new DbError('db.tx.unknown_commit_outcome', details);
  }
  if (sawTimeout) return new DbError('db.connection.timeout', details);
  if (sawConnectionLost) return new DbError('db.connection.unavailable', details);
  return undefined;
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
  const diag = extractDiagnostics(chain);
  const details = buildDetails(context, diag.sqlState, diag.constraint);
  return classifyFromChain(chain, diag, context, details);
}
