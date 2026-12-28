import { DbError } from '@netscript/database/contracts';

const SQLSTATE_PATTERN = /^[0-9A-Z]{5}$/;

const UNIQUE_CODES = new Set([
  'ER_DUP_ENTRY',
  'ER_DUP_KEY',
  'ER_DUP_ENTRY_WITH_KEY_NAME',
]);
const UNIQUE_ERRNOS = new Set([1022, 1062, 1586]);

const FOREIGN_KEY_CODES = new Set([
  'ER_NO_REFERENCED_ROW',
  'ER_ROW_IS_REFERENCED',
  'ER_ROW_IS_REFERENCED_2',
  'ER_NO_REFERENCED_ROW_2',
]);
const FOREIGN_KEY_ERRNOS = new Set([1216, 1217, 1451, 1452]);

const CHECK_CODES = new Set([
  'ER_CHECK_CONSTRAINT_VIOLATED',
  'ER_BAD_NULL_ERROR',
  'ER_NO_DEFAULT_FOR_FIELD',
  'ER_PRIMARY_CANT_HAVE_NULL',
]);
const CHECK_ERRNOS = new Set([1048, 1171, 1364, 3819]);

const INVALID_INPUT_CODES = new Set([
  'ER_WARN_DATA_OUT_OF_RANGE',
  'WARN_DATA_TRUNCATED',
  'ER_TRUNCATED_WRONG_VALUE',
  'ER_DIVISION_BY_ZERO',
  'ER_TRUNCATED_WRONG_VALUE_FOR_FIELD',
  'ER_DATA_TOO_LONG',
  'ER_WRONG_VALUE_FOR_TYPE',
  'ER_WRONG_VALUE',
  'ER_DATA_OUT_OF_RANGE',
  'ER_INVALID_JSON_TEXT',
  'ER_INVALID_JSON_TEXT_IN_PARAM',
  'ER_INVALID_JSON_PATH',
  'ER_INVALID_JSON_CHARSET',
]);
const INVALID_INPUT_ERRNOS = new Set([
  1264,
  1265,
  1292,
  1365,
  1366,
  1406,
  1411,
  1525,
  1690,
  3140,
  3141,
  3143,
  3144,
]);

const DENIED_CODES = new Set([
  'ER_DBACCESS_DENIED_ERROR',
  'ER_ACCESS_DENIED_ERROR',
  'ER_TABLEACCESS_DENIED_ERROR',
  'ER_COLUMNACCESS_DENIED_ERROR',
  'ER_SPECIFIC_ACCESS_DENIED_ERROR',
  'ER_PROCACCESS_DENIED_ERROR',
  'ER_ACCESS_DENIED_NO_PASSWORD_ERROR',
]);
const DENIED_ERRNOS = new Set([1044, 1045, 1142, 1143, 1227, 1370, 1698]);

const TIMEOUT_CODES = new Set([
  'ER_LOCK_WAIT_TIMEOUT',
  'ER_QUERY_INTERRUPTED',
  'ER_QUERY_TIMEOUT',
  'ER_LOCK_NOWAIT',
  'PROTOCOL_SEQUENCE_TIMEOUT',
  'POOL_ACQUIRE_TIMEOUT',
  'ETIMEDOUT',
]);
const TIMEOUT_ERRNOS = new Set([1205, 1317, 3024, 3572]);

const CONNECTION_CODES = new Set([
  'ER_DISK_FULL',
  'ER_OUTOFMEMORY',
  'ER_OUT_OF_SORTMEMORY',
  'ER_CON_COUNT_ERROR',
  'ER_BAD_DB_ERROR',
  'ER_SERVER_SHUTDOWN',
  'ER_FORCING_CLOSE',
  'ER_IPSOCK_ERROR',
  'ER_RECORD_FILE_FULL',
  'ER_ABORTING_CONNECTION',
  'ER_NET_READ_ERROR',
  'ER_NET_READ_INTERRUPTED',
  'ER_NET_ERROR_ON_WRITE',
  'ER_NET_WRITE_INTERRUPTED',
  'ER_TOO_MANY_USER_CONNECTIONS',
  'ER_USER_LIMIT_REACHED',
  'CR_CONNECTION_ERROR',
  'CR_CONN_HOST_ERROR',
  'CR_SERVER_GONE_ERROR',
  'CR_SERVER_LOST',
  'POOL_CLOSED',
  'POOL_ENQUEUELIMIT',
  'POOL_NONEONLINE',
  'POOL_NOEXIST',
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
const CONNECTION_ERRNOS = new Set([
  1021,
  1037,
  1038,
  1040,
  1049,
  1053,
  1080,
  1081,
  1114,
  1152,
  1158,
  1159,
  1160,
  1161,
  1203,
  1226,
  2002,
  2003,
  2006,
  2013,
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

function isDrizzleQueryWrapper(entry: unknown): boolean {
  if (readProp(entry, 'name') === 'DrizzleQueryError') return true;
  const message = readProp(entry, 'message');
  return typeof message === 'string' && message.startsWith('Failed query:');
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
  return knownMysqlError(error, context) ??
    new DbError('db.query.failed', registeredNames(context));
}

type ErrorContext = NonNullable<Parameters<typeof mapMysqlError>[1]>;

function registeredNames(context: ErrorContext) {
  return {
    ...(context.target ? { target: context.target } : {}),
    ...(context.space ? { space: context.space } : {}),
    ...(context.entity ? { entity: context.entity } : {}),
  };
}

/** The `DbError` for a failure with an entry below, or `undefined` for any other failure. */
export function knownMysqlError(error: unknown, context: ErrorContext = {}): DbError | undefined {
  const chain = unwrapChain(error);
  for (const entry of chain) {
    if (entry instanceof DbError) return entry;
  }
  const names = registeredNames(context);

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
    if (code !== '' || errno !== undefined || sqlState !== '') {
      hasAnyCode = true;
    }

    if (UNIQUE_CODES.has(code) || (errno !== undefined && UNIQUE_ERRNOS.has(errno))) {
      return new DbError('db.constraint.unique', names);
    }
    if (FOREIGN_KEY_CODES.has(code) || (errno !== undefined && FOREIGN_KEY_ERRNOS.has(errno))) {
      return new DbError('db.constraint.foreign_key', names);
    }
    if (CHECK_CODES.has(code) || (errno !== undefined && CHECK_ERRNOS.has(errno))) {
      return new DbError('db.constraint.check', names);
    }
    if (
      INVALID_INPUT_CODES.has(code) ||
      (errno !== undefined && INVALID_INPUT_ERRNOS.has(errno)) ||
      sqlState.startsWith('22')
    ) {
      return new DbError('db.query.invalid_input', names);
    }
    if (sqlState.startsWith('23')) {
      return new DbError('db.constraint.check', names);
    }
    if (code === 'ER_LOCK_DEADLOCK' || errno === 1213) {
      return new DbError('db.tx.deadlock_detected', names);
    }
    if (code === 'ER_CHECKREAD' || errno === 1020 || sqlState === '40001') {
      return new DbError('db.tx.serialization_failure', names);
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

  if (context.commitPhase && (sawConnectionLost || sawTimeout)) {
    return new DbError('db.tx.unknown_commit_outcome', names);
  }
  if (sawDenied) return new DbError('db.policy.denied', names);
  if (sawTimeout) return new DbError('db.connection.timeout', names);
  if (sawConnectionLost) return new DbError('db.connection.unavailable', names);
  return undefined;
}
