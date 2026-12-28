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
 * Map a Turso Local, Sync, Serverless or Drizzle failure into a sanitized `DbError`.
 * Raw SQL, parameter values, auth tokens and URLs are never copied.
 *
 * @param error Unknown error thrown by a Turso driver or Drizzle.
 * @param context Optional target/space/entity names and commit-phase flag.
 * @returns A sanitized `DbError` with a closed `DbErrorCode`.
 * @example
 * ```ts
 * import { mapTursoError } from '@netscript/database-drizzle-turso';
 * const mapped = mapTursoError(new Error('UNIQUE constraint failed: orders__items.id'), { target: 'main' });
 * ```
 */
export function mapTursoError(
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

  let sawTimeout = false;
  let sawDenied = false;
  for (const entry of chain) {
    const name = readProp(entry, 'name');
    if (name === 'AbortError' || name === 'TimeoutError') sawTimeout = true;
    const code = String(readProp(entry, 'code') ?? '');
    const message = String(readProp(entry, 'message') ?? '');
    const combined = `${code} ${message}`;

    if (
      /UNIQUE constraint failed|PRIMARY KEY constraint failed|SQLITE_CONSTRAINT_UNIQUE|SQLITE_CONSTRAINT_PRIMARYKEY/i
        .test(combined)
    ) {
      return new DbError('db.constraint.unique', names);
    }
    if (
      /FOREIGN KEY constraint failed|SQLITE_CONSTRAINT_FOREIGNKEY/i.test(combined)
    ) {
      return new DbError('db.constraint.foreign_key', names);
    }
    if (
      /CHECK constraint failed|NOT NULL constraint failed|SQLITE_CONSTRAINT_CHECK|SQLITE_CONSTRAINT_NOTNULL/i
        .test(combined)
    ) {
      return new DbError('db.constraint.check', names);
    }
    if (/401|403|unauthorized|forbidden|invalid.*token/i.test(combined)) {
      sawDenied = true;
    }
    if (
      /SQLITE_BUSY|SQLITE_LOCKED|database is locked|timed?\s*out|abort(?:ed)?/i.test(combined)
    ) {
      sawTimeout = true;
    }
  }

  if (context.commitPhase) {
    return new DbError('db.tx.unknown_commit_outcome', names);
  }
  if (sawDenied) {
    return new DbError('db.policy.denied', names);
  }
  if (sawTimeout) {
    return new DbError('db.connection.timeout', names);
  }
  return new DbError('db.connection.unavailable', names);
}
