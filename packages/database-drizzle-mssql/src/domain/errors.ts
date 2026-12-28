import { DbError } from '@netscript/database/contracts';

const driverErrors = new WeakSet<object>();

const INVALID_INPUT_NUMBERS = new Set([
  220,
  232,
  241,
  242,
  245,
  248,
  295,
  517,
  529,
  535,
  2628,
  8114,
  8115,
  8116,
  8117,
  8134,
  8152,
  8169,
  13609,
]);

const DENIED_NUMBERS = new Set([229, 230, 262, 297, 300, 18452, 18456]);

const TRANSIENT_SERVER_NUMBERS = new Set([
  20,
  64,
  233,
  701,
  802,
  4060,
  8645,
  10053,
  10054,
  10060,
  10928,
  10929,
  17142,
  18401,
  40197,
  40501,
  40540,
  40613,
  49918,
  49919,
  49920,
]);

const TIMEOUT_CODES = new Set(['ETIMEOUT', 'ETIMEDOUT', 'ECANCEL', 'ABORT_ERR']);

const CONNECTION_CODES = new Set([
  'ESOCKET',
  'ECONNCLOSED',
  'ENOTOPEN',
  'ENOCONN',
  'ELOGIN',
  'EINSTLOOKUP',
  'E_POOL_ACQUIRE',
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

/** Mark a raw error thrown directly by an `mssql` (`tedious`) driver or pool call. */
export function markMssqlDriverError(error: unknown): void {
  if (typeof error === 'object' && error !== null) {
    driverErrors.add(error);
  }
}

/**
 * Preserve application callback errors untouched while ensuring driver-originated errors
 * and Drizzle query wrappers are mapped to sanitized `DbError` instances.
 */
export function resolveMssqlCallbackError(
  error: unknown,
  context: ErrorContext = {},
): unknown {
  if (error instanceof DbError) return error;
  if (typeof error === 'object' && error !== null) {
    if (driverErrors.has(error) || readProp(error, 'name') === 'DrizzleQueryError') {
      return mapMssqlError(error, context);
    }
  }
  return error;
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
export function knownMssqlError(error: unknown, context: ErrorContext = {}): DbError | undefined {
  const chain = unwrapChain(error);
  for (const entry of chain) {
    if (entry instanceof DbError) return entry;
  }
  const names = registeredNames(context);

  let sawTimeout = false;
  let sawConnectionLost = false;
  let sawDenied = false;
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
    if (num !== undefined && INVALID_INPUT_NUMBERS.has(num)) {
      return new DbError('db.query.invalid_input', names);
    }
    if (num === 1205) {
      return new DbError('db.tx.deadlock_detected', names);
    }
    if (num === 3960 || num === 3961) {
      return new DbError('db.tx.serialization_failure', names);
    }
    if (num !== undefined && DENIED_NUMBERS.has(num)) {
      sawDenied = true;
      continue;
    }
    if (num === 1222 || num === -2 || TIMEOUT_CODES.has(code)) {
      sawTimeout = true;
      continue;
    }
    if (
      (num !== undefined && TRANSIENT_SERVER_NUMBERS.has(num)) ||
      CONNECTION_CODES.has(code) ||
      code.startsWith('ERR_TLS_') ||
      code.startsWith('ERR_SSL_')
    ) {
      sawConnectionLost = true;
    }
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

  if (context.commitPhase && (sawConnectionLost || sawTimeout)) {
    return new DbError('db.tx.unknown_commit_outcome', names);
  }
  if (sawDenied) return new DbError('db.policy.denied', names);
  if (sawTimeout) return new DbError('db.connection.timeout', names);
  if (sawConnectionLost) return new DbError('db.connection.unavailable', names);
  return undefined;
}
