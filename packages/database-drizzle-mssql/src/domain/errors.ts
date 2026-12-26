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
    new DbError('db.connection.unavailable', registeredNames(context));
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

  for (const entry of chain) {
    const name = readProp(entry, 'name');
    if (name === 'AbortError' || name === 'TimeoutError') sawTimeout = true;
    const code = String(readProp(entry, 'code') ?? '');
    const num = readProp(entry, 'number');
    const message = String(readProp(entry, 'message') ?? '');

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
    if (num === 1205) {
      return new DbError('db.tx.deadlock_detected', names);
    }
    if (num === 3960) {
      return new DbError('db.tx.serialization_failure', names);
    }
    if (num === 229 || num === 230 || num === 262 || num === 297 || num === 18456) {
      sawDenied = true;
    }
    if (
      num === 1222 || code === 'ETIMEOUT' || code === 'ETIMEDOUT' ||
      /timed?\s*out|abort(?:ed)?|lock request time out/i.test(message)
    ) {
      sawTimeout = true;
    }
    if (
      code === 'ESOCKET' || code === 'ECONNRESET' || code === 'ECONNREFUSED' ||
      code === 'ECONNCLOSED' || code === 'ENOTFOUND' ||
      /connection\s+(?:is\s+closed|lost|reset)/i.test(message)
    ) {
      sawConnectionLost = true;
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
