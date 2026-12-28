import { DbError, type DbErrorCode } from '@netscript/database/contracts';
import { type MigrationMode, migrationMode } from '../domain/migration-mode.ts';
import type { SpaceDialect } from '../domain/space.ts';

/** Name the migration, what is wrong with it and what to do before the next run. */
export function migrationStepError(
  failure: {
    readonly code: DbErrorCode;
    readonly migration: string;
    readonly problem: string;
    readonly action: string;
  },
): DbError {
  const { code, migration, problem, action } = failure;
  return Object.assign(new DbError(code), {
    message: `Migration ${migration}: ${problem} ${action}`,
    nextAction: action,
  });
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
  throw migrationStepError({ code, migration, problem, action });
}
