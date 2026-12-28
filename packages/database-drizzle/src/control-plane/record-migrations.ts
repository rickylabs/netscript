import { migrationDigest, normalizeSql } from '../domain/digest.ts';
import { migrationMode } from '../domain/migration-mode.ts';
import { localId } from '../domain/migration-plan.ts';
import { acceptedMode, MigrationStepError } from '../application/migration-step-error.ts';
import type { SpaceDialect, SpaceMigration } from '../domain/space.ts';
import { splitSqlForDialect } from '../domain/split.ts';
import type { StagedFiles } from '../ports/kit-runner.ts';

/** Migration files of one space and the entries that already name them. */
export interface MigrationFiles {
  /** Database dialect. PostgreSQL by default. */
  readonly dialect?: SpaceDialect;
  /** Space that owns the migrations. */
  readonly space: string;
  /** Entries of `migrations.generated.ts`. */
  readonly entries: readonly SpaceMigration[];
  /** File text by path. Only `<id>/migration.sql` counts. */
  readonly files: StagedFiles;
}

/** Entries that match the files. */
export interface RecordedMigrations {
  /** All entries in journal order. */
  readonly entries: readonly SpaceMigration[];
  /** IDs of the entries that are new or have a new text. */
  readonly changed: readonly string[];
}

/**
 * Add the migration files that have no entry yet, in the order of their names.
 *
 * An existing entry takes the text of its file only when one of the two has a concurrent index
 * statement or the line `-- @netscript-no-transaction`. Any other entry keeps its text and digest.
 *
 * @param input Files and entries of one space.
 * @returns The complete entries and the IDs that changed. Nothing is written.
 * @throws {MigrationStepError} When a new text cannot run as written.
 * @example
 * ```ts
 * import { recordMigrations } from '@netscript/database-drizzle/control-plane';
 * const { entries, changed } = await recordMigrations({
 *   space: 'app',
 *   entries: [],
 *   files: { '0001_init/migration.sql': 'CREATE TABLE members (id int PRIMARY KEY);' },
 * });
 * ```
 */
export async function recordMigrations(input: MigrationFiles): Promise<RecordedMigrations> {
  const { dialect = 'postgres', space, files } = input;
  const entries = [...input.entries];
  const changed: string[] = [];
  for (const path of Object.keys(files).sort()) {
    const id = /^([^/]+)\/migration\.sql$/.exec(path)?.[1];
    if (id === undefined) continue;
    const sql = files[path];
    const at = entries.findIndex((entry) => entry.id === id);
    if (at >= 0) {
      const texts = [entries[at].sql, sql];
      if (
        normalizeSql(texts[0]) === normalizeSql(texts[1]) ||
        texts.every((text) => migrationMode(dialect, text).kind === 'transaction')
      ) continue;
    }
    const migration = `${space}.${localId(id)}`;
    if (!splitSqlForDialect(dialect, sql).length) {
      throw new MigrationStepError({
        code: 'db.policy.denied',
        migration,
        problem: 'The file holds no statement.',
        action: 'Write the statement or delete the directory of the migration.',
      });
    }
    acceptedMode(dialect, migration, sql);
    entries[at < 0 ? entries.length : at] = { id, sql, digest: await migrationDigest(sql) };
    changed.push(id);
  }
  return { entries, changed };
}
