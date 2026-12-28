import { DbError, type DbErrorCode } from '@netscript/database/contracts';
import { type MigrationMode, migrationMode } from '../domain/migration-mode.ts';
import type { SpaceDialect } from '../domain/space.ts';

/**
 * A migration that cannot run as written, or whose statement stopped halfway.
 * The message names the migration, the problem and the next step.
 *
 * @example
 * ```ts
 * import { MigrationStepError } from '@netscript/database-drizzle/migrations';
 * const instructions = (error: unknown) =>
 *   error instanceof MigrationStepError ? error.nextAction : undefined;
 * ```
 */
export class MigrationStepError extends DbError {
  /** Qualified migration ID. */
  readonly migration: string;
  /** What to do before the next run. */
  override readonly nextAction: string;

  /**
   * Describe one migration. The text may hold names from the schema, never data.
   *
   * @param failure The failure code, the logical target when known, the qualified migration ID,
   * what is wrong, what to do before the next run, and the sanitized failure of the statement.
   */
  constructor(
    failure: {
      readonly code: DbErrorCode;
      readonly target?: string;
      readonly migration: string;
      readonly problem: string;
      readonly action: string;
      readonly cause?: DbError;
    },
  ) {
    const { code, target, migration, problem, action, cause } = failure;
    super(code, target === undefined ? {} : { target });
    this.name = 'MigrationStepError';
    this.message = `Migration ${migration}: ${problem} ${action}`;
    this.migration = migration;
    this.nextAction = action;
    if (cause) this.cause = cause;
  }
}

/** Read how a migration runs, or throw the reason why it cannot run. */
export function acceptedMode(
  dialect: SpaceDialect,
  migration: string,
  sql: string,
): Exclude<MigrationMode, { readonly kind: 'refused' }> {
  const mode = migrationMode(dialect, sql);
  if (mode.kind !== 'refused') return mode;
  const { code, problem, action } = mode;
  throw new MigrationStepError({ code, migration, problem, action });
}
