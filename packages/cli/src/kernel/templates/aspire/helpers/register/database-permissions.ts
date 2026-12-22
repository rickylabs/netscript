import { dirname } from '@std/path/posix';
import type { DatabaseEntry } from '@netscript/aspire/types';
import type { DatabaseDriver } from '../../../../domain/db-engine.ts';

/** Engine, mode, driver, and file write-path options for database permission synthesis. */
export interface DatabasePermissionOptions {
  /** Provisioning mode for the target database (`Local`, `Sync`, `External`, `Container`). */
  readonly mode?: DatabaseEntry['Mode'];
  /** Active database driver family (`'prisma'` vs `'drizzle'`). */
  readonly driver?: DatabaseDriver;
  /** Scoped write directories required for file-backed SQLite / Turso targets. */
  readonly writePaths?: readonly string[];
}

/** Resolve relative workspace write directories needed by a file-backed database entry. */
export function resolveDatabaseWritePaths(
  entry: DatabaseEntry | undefined,
  name: string | undefined,
): readonly string[] {
  if (!entry || !name) return [];
  const mode = entry.Mode ??
    (entry.Engine === 'Turso' || entry.Engine === 'Sqlite' ? 'Local' : 'Container');
  const isFileBacked = entry.Engine === 'Sqlite' ||
    (entry.Engine === 'Turso' && mode !== 'External');
  if (!isFileBacked) return [];

  const rawPath = entry.DataPath ??
    (entry.Engine === 'Turso'
      ? `.data/${name}/${entry.DatabaseName ?? `${name}.db`}`
      : entry.DatabaseName);
  const paths = new Set<string>(['.data', `database/${entry.Engine.toLowerCase()}`]);
  if (rawPath) {
    const normalized = rawPath.replaceAll('\\', '/');
    const parent = dirname(normalized);
    if (parent && parent !== '.' && parent !== '/') {
      paths.add(parent);
    } else if (!normalized.includes('/')) {
      paths.add(`database/${name}`);
    }
  }
  return [...paths];
}

/**
 * Adds permissions required by the selected database engine, mode, and driver without duplicates.
 *
 * - Legacy Prisma SQLite (`Engine === 'Sqlite' && driver !== 'drizzle'`): grants `--allow-ffi`.
 * - Drizzle SQLite (`Engine === 'Sqlite' && driver === 'drizzle'`): zero `--allow-ffi` (`node:sqlite`).
 * - Turso `Local` / `Sync`: grants `--allow-ffi` (native `@tursodatabase/database` / `@tursodatabase/sync`).
 * - Turso `External`: zero `--allow-ffi` (`@tursodatabase/serverless` over HTTP).
 * - File-backed SQLite and Turso (`Local` / `Sync`) targets append scoped `--allow-write=<dir>`
 *   entries whenever `--allow-all` or unscoped `--allow-write` is not already present.
 */
export function withDatabasePermissions(
  permissions: readonly string[],
  databaseEngine?: DatabaseEntry['Engine'],
  options?: DatabasePermissionOptions,
): readonly string[] {
  const allowAll = permissions.includes('--allow-all') || permissions.includes('-A');
  if (allowAll) return permissions;

  const extras: string[] = [];

  const needsFfi = (databaseEngine === 'Sqlite' && options?.driver !== 'drizzle') ||
    (databaseEngine === 'Turso' && options?.mode !== 'External');
  if (needsFfi && !permissions.includes('--allow-ffi')) {
    extras.push('--allow-ffi');
  }

  const hasUnscopedWrite = permissions.includes('--allow-write');
  if (!hasUnscopedWrite && options?.writePaths && options.writePaths.length > 0) {
    for (const dir of options.writePaths) {
      const flag = `--allow-write=${dir}`;
      if (!permissions.includes(flag) && !extras.includes(flag)) {
        extras.push(flag);
      }
    }
  }

  return extras.length === 0 ? permissions : [...permissions, ...extras];
}
