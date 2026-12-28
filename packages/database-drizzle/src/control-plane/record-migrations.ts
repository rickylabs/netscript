import { DbError } from '@netscript/database/contracts';
import { migrationDigest, normalizeSql } from '../domain/digest.ts';
import { acceptedMode, migrationStepError } from '../application/migration-step-error.ts';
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
  /** File text by path below `migrations`. Every `migration.sql` counts. */
  readonly files: StagedFiles;
}

/** Entries that match the files. */
export interface RecordedMigrations {
  /** All entries in journal order. */
  readonly entries: readonly SpaceMigration[];
  /** IDs of the entries that are new or have a new text. */
  readonly changed: readonly string[];
  /** One sentence or more for each recorded migration whose text changed. */
  readonly warnings: readonly string[];
}

/** `YYYYMMDDHHMMSS_name`, as Drizzle Kit names its folders. */
function hasMigrationName(folder: string): boolean {
  const stamp = /^(\d{14})_[A-Za-z0-9_-]{1,113}$/.exec(folder)?.[1];
  if (stamp === undefined) return false;
  const iso = stamp.replace(/^(.{4})(..)(..)(..)(..)(..)$/, '$1-$2-$3T$4:$5:$6.000Z');
  const time = Date.parse(iso);
  return Number.isFinite(time) && new Date(time).toISOString() === iso;
}

function nameError(space: string, path: string): DbError {
  const folder = path.split('/').at(-2) ?? '';
  const name = folder.replace(/^\d+/, '').replace(/[^A-Za-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '').slice(0, 63) || 'migration';
  const now = new Date().toISOString().replace(/\D/g, '').slice(0, 14);
  const nextAction = `Move the file to \`migrations/${now}_${name}/migration.sql\`, ` +
    `or out of \`migrations\`.`;
  return Object.assign(new DbError('db.policy.denied', { space }), {
    message: `Space ${space}: \`migrations/${path}\` is not recorded, and its folder does not ` +
      `have the form \`YYYYMMDDHHMMSS_name\`. ${nextAction}`,
    nextAction,
  });
}

/** Refuse a text that cannot run as written. */
function checkText(dialect: SpaceDialect, migration: string, sql: string): void {
  let empty: boolean;
  try {
    empty = !splitSqlForDialect(dialect, sql).length;
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
    throw migrationStepError({
      code: 'db.policy.denied',
      migration,
      problem: `The SQL text is incomplete: ${error.message}`,
      action: 'Close the quote, the comment or the block.',
    });
  }
  if (empty) {
    throw migrationStepError({
      code: 'db.policy.denied',
      migration,
      problem: 'The file holds no statement.',
      action: 'Write the statement or delete the folder of the migration.',
    });
  }
  acceptedMode(dialect, migration, sql);
}

/**
 * Bring the entries of a space in line with its migration files.
 *
 * A file without an entry becomes a new entry, in the order of the folder names. Its folder needs
 * the form `YYYYMMDDHHMMSS_name`. An entry whose file has another text takes that text and a new
 * digest, and the result holds a warning, because a database that applied the old text refuses it.
 *
 * @param input Files and entries of one space.
 * @returns The complete entries, the IDs that changed and the warnings. Nothing is written.
 * @throws {DbError} When a folder has another name, or a text cannot run as written.
 * @example
 * ```ts
 * import { recordMigrations } from '@netscript/database-drizzle/control-plane';
 * const { entries, changed } = await recordMigrations({
 *   space: 'app',
 *   entries: [],
 *   files: { '20260301120000_init/migration.sql': 'CREATE TABLE members (id int PRIMARY KEY);' },
 * });
 * ```
 */
export async function recordMigrations(input: MigrationFiles): Promise<RecordedMigrations> {
  const { dialect = 'postgres', space, files } = input;
  const entries = [...input.entries];
  const changed: string[] = [];
  const warnings: string[] = [];
  for (const path of Object.keys(files).sort()) {
    if (path.split('/').at(-1) !== 'migration.sql') continue;
    const id = path.slice(0, -'/migration.sql'.length);
    const at = entries.findIndex((entry) => entry.id === id);
    const sql = normalizeSql(files[path]);
    if (at >= 0 && normalizeSql(entries[at].sql) === sql) continue;
    if (at < 0 && !hasMigrationName(id)) throw nameError(space, path);
    const migration = `${space}.${id}`;
    checkText(dialect, migration, sql);
    entries[at < 0 ? entries.length : at] = { id, sql, digest: await migrationDigest(sql) };
    changed.push(id);
    if (at >= 0) {
      warnings.push(
        `Migration ${migration}: The text changed, and with it the digest. This is right only ` +
          `as long as no database has applied the migration. If one has, restore the old text ` +
          `and write a new migration.`,
      );
    }
  }
  return { entries, changed, warnings };
}
