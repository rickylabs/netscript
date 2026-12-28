import { DbError } from '@netscript/database/contracts';

const CONNECTION_UNAVAILABLE_CODES = new Set([
  '08000',
  '08001',
  '08003',
  '08006',
  '08007',
  '57P01',
  '57P02',
  '57P03',
]);

const DIRECT_SQLSTATE_MAP: ReadonlyMap<
  string,
  import('@netscript/database/contracts').DbErrorCode
> = new Map([
  ['23505', 'db.constraint.unique'],
  ['23503', 'db.constraint.foreign_key'],
  ['23514', 'db.constraint.check'],
  ['23502', 'db.constraint.check'],
  ['40001', 'db.tx.serialization_failure'],
  ['40P01', 'db.tx.deadlock_detected'],
  ['57014', 'db.connection.timeout'],
  ['QUERY_TIMEOUT', 'db.connection.timeout'],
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

/** A migration that stopped itself with `RAISE EXCEPTION`, in the words of its author. */
export class MigrationRaisedError extends Error {
  /** Name of this error. */
  override readonly name = 'MigrationRaisedError';
}

/** Read the text of a `RAISE EXCEPTION`, or `undefined` for a failure of PostgreSQL itself. */
export function raisedByMigration(error: unknown): MigrationRaisedError | undefined {
  const raised = unwrapChain(error).find((entry) => readProp(entry, 'code') === 'P0001');
  const text = [readProp(raised, 'message'), readProp(raised, 'hint')]
    .filter((part) => typeof part === 'string' && part !== '');
  return text.length ? new MigrationRaisedError(text.join('\n')) : undefined;
}

function isAbortOrTimeout(entry: unknown): boolean {
  const name = readProp(entry, 'name');
  if (name === 'AbortError' || name === 'TimeoutError') return true;
  const code = readProp(entry, 'code');
  if (code === 'QUERY_TIMEOUT' || code === 'ETIMEDOUT') return true;
  const message = readProp(entry, 'message');
  return typeof message === 'string' &&
    /timed?\s*out|abort(?:ed)?|cancel(?:ed|led)?/i.test(message);
}

function looksLikeConnectionLost(entry: unknown): boolean {
  const code = readProp(entry, 'code');
  if (
    typeof code === 'string' &&
    (CONNECTION_UNAVAILABLE_CODES.has(code) ||
      ['ECONNRESET', 'ECONNREFUSED', 'EPIPE', 'ENOTFOUND', 'EHOSTUNREACH'].includes(code))
  ) {
    return true;
  }
  const message = readProp(entry, 'message');
  return typeof message === 'string' &&
    /connection\s+(?:lost|closed|terminated|ended)|socket\s+(?:closed|ended|reset)|unexpected\s+eof/i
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
    new DbError('db.connection.unavailable', registeredNames(context));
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

  let sawConnectionLost = false;
  let sawAbortOrTimeout = false;
  let sqlstate: string | undefined;

  for (const entry of chain) {
    const code = readProp(entry, 'code');
    if (
      typeof code === 'string' && sqlstate === undefined &&
      (DIRECT_SQLSTATE_MAP.has(code) || code === '42501' || CONNECTION_UNAVAILABLE_CODES.has(code))
    ) {
      sqlstate = code;
    }
    if (looksLikeConnectionLost(entry)) sawConnectionLost = true;
    if (isAbortOrTimeout(entry)) sawAbortOrTimeout = true;
  }

  if (context.commitPhase && (sawConnectionLost || sawAbortOrTimeout)) {
    return new DbError('db.tx.unknown_commit_outcome', names);
  }
  if (sqlstate !== undefined) {
    const direct = DIRECT_SQLSTATE_MAP.get(sqlstate);
    if (direct) return new DbError(direct, names);
    if (sqlstate === '42501') {
      return new DbError(
        context.rlsContext && hasRlsPolicyEvidence(chain) ? 'db.rls.denied' : 'db.policy.denied',
        names,
      );
    }
    if (CONNECTION_UNAVAILABLE_CODES.has(sqlstate)) {
      return new DbError('db.connection.unavailable', names);
    }
  }
  if (sawAbortOrTimeout) return new DbError('db.connection.timeout', names);
  if (sawConnectionLost) return new DbError('db.connection.unavailable', names);
  return undefined;
}
