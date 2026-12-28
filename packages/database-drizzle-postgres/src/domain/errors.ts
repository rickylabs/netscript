import { type DbDriverErrorMapper, DbError } from '@netscript/database/contracts';
import {
  classifyPostgresError,
  createDriverErrors,
  type DriverErrors,
  type DriverErrorSite,
  isPostgresRefusal,
} from '@netscript/database/driver';

/** Where a PostgreSQL call failed. */
export interface PostgresErrorSite extends DriverErrorSite {
  /** Whether the statement ran under a tenant policy. */
  readonly rlsContext?: boolean;
}

/** The place where the raw errors of one PostgreSQL target become errors of NetScript. */
export type PostgresErrors = DriverErrors<PostgresErrorSite>;

/** Create the error boundary of one target. Each connection of the target uses the same one. */
export function createPostgresErrors(
  target: string,
  mapError?: DbDriverErrorMapper,
): PostgresErrors {
  return createDriverErrors<PostgresErrorSite>({
    target,
    mapError,
    classify: (raw, { space, rlsContext }) => mapPostgresError(raw, { target, space, rlsContext }),
  });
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
 *
 * @param raw Error of the driver, before the boundary discards it.
 */
export function raisedByMigration(raw: unknown): MigrationRaisedError | undefined {
  let entry = raw;
  for (let depth = 0; depth < 8 && typeof entry === 'object' && entry !== null; depth++) {
    const { code, where, message, hint, cause } = entry as Readonly<Record<string, unknown>>;
    if (code === 'P0001') {
      if (!RAISED_BY_BLOCK.test(String(where))) return undefined;
      const text = [message, hint].filter((part) => typeof part === 'string' && part !== '');
      return text.length ? new MigrationRaisedError(text.join('\n')) : undefined;
    }
    entry = cause;
  }
  return undefined;
}

/**
 * Map a PostgreSQL, Drizzle or Effect driver failure into a sanitized `DbError`.
 * The `sqlState` and the name of the violated `constraint` stay readable for decisions on the
 * server. Raw SQL, parameter values, table and column names, `detail`, `hint` and connection URIs
 * are never copied.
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
  const mapped = classifyPostgresError(error, context);
  if (context.commitPhase && !(mapped === error || isPostgresRefusal(error))) {
    return new DbError('db.tx.unknown_commit_outcome', {
      ...context,
      sqlState: mapped?.sqlState,
    });
  }
  return mapped ?? new DbError('db.query.failed', context);
}
