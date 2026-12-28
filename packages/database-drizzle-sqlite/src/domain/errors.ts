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
 * Map a `node:sqlite` or Drizzle failure into a sanitized `DbError`.
 * Raw SQL, bound parameter values and filesystem paths are never copied.
 *
 * @param error Unknown error thrown by `node:sqlite` or Drizzle.
 * @param context Optional target/space/entity names and commit-phase flag.
 * @returns A sanitized `DbError` with a closed `DbErrorCode`.
 * @example
 * ```ts
 * import { mapSqliteError } from '@netscript/database-drizzle-sqlite';
 * const mapped = mapSqliteError(new Error('UNIQUE constraint failed: orders__items.id'), { target: 'main' });
 * ```
 */
export function mapSqliteError(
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
  const names = {
    ...(context.target ? { target: context.target } : {}),
    ...(context.space ? { space: context.space } : {}),
    ...(context.entity ? { entity: context.entity } : {}),
  };

  let sawBusyOrTimeout = false;
  for (const entry of chain) {
    const name = readProp(entry, 'name');
    if (name === 'AbortError' || name === 'TimeoutError') sawBusyOrTimeout = true;
    const errstr = String(readProp(entry, 'errstr') ?? '');
    const code = String(readProp(entry, 'code') ?? '');
    const errcode = readProp(entry, 'errcode');
    const message = String(readProp(entry, 'message') ?? '');
    const combined = `${code} ${errstr} ${message}`;

    if (
      errcode === 2067 || errcode === 1555 ||
      /UNIQUE constraint failed|PRIMARY KEY constraint failed|SQLITE_CONSTRAINT_UNIQUE|SQLITE_CONSTRAINT_PRIMARYKEY/i
        .test(combined)
    ) {
      return new DbError('db.constraint.unique', names);
    }
    if (
      errcode === 787 ||
      /FOREIGN KEY constraint failed|SQLITE_CONSTRAINT_FOREIGNKEY/i.test(combined)
    ) {
      return new DbError('db.constraint.foreign_key', names);
    }
    if (
      errcode === 275 || errcode === 1299 ||
      /CHECK constraint failed|NOT NULL constraint failed|SQLITE_CONSTRAINT_CHECK|SQLITE_CONSTRAINT_NOTNULL/i
        .test(combined)
    ) {
      return new DbError('db.constraint.check', names);
    }
    if (
      errcode === 5 || errcode === 6 ||
      /SQLITE_BUSY|SQLITE_LOCKED|database is locked|database table is locked|timed?\s*out|abort(?:ed)?/i
        .test(combined)
    ) {
      sawBusyOrTimeout = true;
    }
  }

  if (context.commitPhase) {
    return new DbError('db.tx.unknown_commit_outcome', names);
  }
  if (sawBusyOrTimeout) {
    return new DbError('db.connection.timeout', names);
  }
  return new DbError('db.connection.unavailable', names);
}
