import { DbError, type DbErrorCode } from '@netscript/database/contracts';

const SQLSTATE_PATTERN = /^[0-9A-Z]{5}$/;
const DRIZZLE_CONNECTION_LOST = Symbol.for('@drizzle-team/postgres/connectionLost');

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
]);

const CONNECTION_UNAVAILABLE_SQLSTATES = new Set([
  '57P01',
  '57P02',
  '57P03',
  '57P04',
  '57P05',
  '3D000',
  '40003',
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
  'POOL_EXHAUSTED',
  'ECONNRESET',
  'ECONNREFUSED',
  'ECONNABORTED',
  'EPIPE',
  'ENOTFOUND',
  'EHOSTUNREACH',
  'ENETUNREACH',
  'ENETDOWN',
  'EHOSTDOWN',
  'EAI_AGAIN',
  'EAI_NONAME',
  'EADDRNOTAVAIL',
  'ESHUTDOWN',
  'EPROTO',
  'DEPTH_ZERO_SELF_SIGNED_CERT',
  'SELF_SIGNED_CERT_IN_CHAIN',
  'UNABLE_TO_VERIFY_LEAF_SIGNATURE',
  'UNABLE_TO_GET_ISSUER_CERT',
  'UNABLE_TO_GET_ISSUER_CERT_LOCALLY',
  'CERT_UNTRUSTED',
  'CERT_REVOKED',
  'CERT_HAS_EXPIRED',
  'CERT_NOT_YET_VALID',
  'ERR_TLS_CERT_ALTNAME_INVALID',
]);

const DENO_CONNECTION_ERROR_NAMES = new Set([
  'ConnectionRefused',
  'ConnectionReset',
  'ConnectionAborted',
  'BrokenPipe',
  'UnexpectedEof',
  'AddrNotAvailable',
  'NetworkUnreachable',
  'HostUnreachable',
]);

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
  let hasAnyCode = false;
  let sawStructuredConnectionLost = false;
  let sawStructuredTimeout = false;

  for (const entry of chain) {
    const code = readProp(entry, 'code');
    if (typeof code === 'string' && code.length > 0) {
      hasAnyCode = true;
      if (
        sqlstate === undefined &&
        SQLSTATE_PATTERN.test(code) &&
        !CONNECTION_DRIVER_CODES.has(code) &&
        !TIMEOUT_DRIVER_CODES.has(code)
      ) {
        sqlstate = code;
      }
    }
    if (isStructuredConnectionLost(entry)) sawStructuredConnectionLost = true;
    if (isStructuredTimeout(entry)) sawStructuredTimeout = true;
  }

  // An error carrying an SQLSTATE is classified strictly by its SQLSTATE, never by message text.
  if (sqlstate !== undefined) {
    const mapped = classifySqlstate(sqlstate, chain, context.rlsContext);
    if (mapped !== undefined) {
      if (
        context.commitPhase &&
        (mapped === 'db.connection.unavailable' || mapped === 'db.connection.timeout')
      ) {
        return new DbError('db.tx.unknown_commit_outcome', names);
      }
      return new DbError(mapped, names);
    }
    return undefined;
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
