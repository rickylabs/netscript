import { DbError } from '@netscript/database/contracts';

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
    new DbError('db.connection.unavailable', registeredNames(context));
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

  for (const entry of chain) {
    const name = readProp(entry, 'name');
    if (name === 'AbortError' || name === 'TimeoutError') sawTimeout = true;
    const code = String(readProp(entry, 'code') ?? '');
    const errno = readProp(entry, 'errno');
    const message = String(readProp(entry, 'message') ?? '');

    if (code === 'ER_DUP_ENTRY' || errno === 1062) {
      return new DbError('db.constraint.unique', names);
    }
    if (
      code === 'ER_NO_REFERENCED_ROW_2' || code === 'ER_ROW_IS_REFERENCED_2' ||
      code === 'ER_NO_REFERENCED_ROW' || code === 'ER_ROW_IS_REFERENCED' ||
      errno === 1451 || errno === 1452
    ) {
      return new DbError('db.constraint.foreign_key', names);
    }
    if (
      code === 'ER_CHECK_CONSTRAINT_VIOLATED' || code === 'ER_BAD_NULL_ERROR' ||
      errno === 3819 || errno === 1048
    ) {
      return new DbError('db.constraint.check', names);
    }
    if (code === 'ER_LOCK_DEADLOCK' || errno === 1213) {
      return new DbError('db.tx.deadlock_detected', names);
    }
    if (code === 'ER_LOCK_WAIT_TIMEOUT' || errno === 1205 || code === 'ETIMEDOUT') {
      sawTimeout = true;
    }
    if (
      code === 'ER_DBACCESS_DENIED_ERROR' || code === 'ER_ACCESS_DENIED_ERROR' ||
      code === 'ER_TABLEACCESS_DENIED_ERROR' || code === 'ER_SPECIFIC_ACCESS_DENIED_ERROR' ||
      errno === 1044 || errno === 1045 || errno === 1142 || errno === 1227
    ) {
      sawDenied = true;
    }
    if (
      code === 'PROTOCOL_CONNECTION_LOST' || code === 'ECONNRESET' || code === 'ECONNREFUSED' ||
      code === 'EPIPE' || code === 'ENOTFOUND' ||
      /connection\s+(?:lost|closed)|server has gone away/i.test(message)
    ) {
      sawConnectionLost = true;
    }
    if (/timed?\s*out|abort(?:ed)?/i.test(message)) {
      sawTimeout = true;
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
