/**
 * @module kernel/adapters/database/drizzle/migration-file-findings
 *
 * The part of the offline `netscript db check` that needs `@netscript/database-drizzle`.
 */

import { migrationMode, recordMigrations } from '@netscript/database-drizzle/control-plane';
import type { DrizzleCheckFinding } from './db-check-fast-path.ts';
import type { ParsedMigrationEntry } from './fast-schema-parser.ts';

/** Migrations of one space that need a closer look. */
export interface MigrationFileQuestion {
  readonly dialect: Parameters<typeof migrationMode>[0];
  readonly space: string;
  /** Entries of `migrations.generated.ts` in order. */
  readonly entries: readonly ParsedMigrationEntry[];
  /** Text of each `migration.sql` that no entry matches, by the path of its folder. */
  readonly files: ReadonlyMap<string, string>;
  /** The migrations to look at. */
  readonly ids: readonly string[];
}

const isDbError = (error: unknown): error is Error =>
  error instanceof Error && error.name === 'DbError';

/** Say why a migration cannot run, or why its file is not recorded. */
async function finding(
  { dialect, space, entries, files }: MigrationFileQuestion,
  id: string,
): Promise<Pick<DrizzleCheckFinding, 'code' | 'message'> | undefined> {
  const file = files.get(id);
  const migration = `Migration ${space}.${id}`;
  try {
    const mode = migrationMode(dialect, file ?? entries.find((entry) => entry.id === id)!.sql);
    if (mode.kind === 'refused') {
      return {
        code: 'migration_mode',
        message: `${migration}: ${mode.problem} ${mode.action}`,
      };
    }
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
    return {
      code: 'migration_mode',
      message: `${migration}: The SQL text is incomplete: ${error.message}`,
    };
  }
  if (file === undefined) return undefined;

  const generate = `run \`netscript db generate --space ${space}\``;
  try {
    const { warnings } = await recordMigrations({
      dialect,
      space,
      entries,
      files: { [`${id}/migration.sql`]: file },
    });
    return {
      code: 'unrecorded_migration',
      message: warnings.length
        ? `${warnings.join(' ')} Otherwise ${generate}.`
        : `${migration} is not in migrations.generated.ts. To record it, ${generate}.`,
    };
  } catch (error) {
    if (!isDbError(error)) throw error;
    return { code: 'unrecorded_migration', message: error.message };
  }
}

/** Find migrations that cannot run, and files that `migrations.generated.ts` does not match. */
export async function migrationFileFindings(
  question: MigrationFileQuestion,
): Promise<readonly DrizzleCheckFinding[]> {
  const findings: DrizzleCheckFinding[] = [];
  for (const migrationId of question.ids) {
    const found = await finding(question, migrationId);
    if (found) findings.push({ ...found, space: question.space, migrationId });
  }
  return findings;
}
