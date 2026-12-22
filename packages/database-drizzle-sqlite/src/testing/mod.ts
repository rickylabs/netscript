/**
 * Real-engine SQLite test kit creating an isolated temporary file database,
 * applying all registered space migrations and cleaning up automatically.
 *
 * @example
 * ```ts
 * import { createTestSqliteDatabase } from '@netscript/database-drizzle-sqlite/testing';
 * const handle = await createTestSqliteDatabase({ spaces: [] });
 * await handle.cleanup();
 * ```
 * @module
 */
import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import { defineDatabase, sqlite } from '../../mod.ts';
import { createSqliteMigrationPort } from '../migrations/mod.ts';

/** Options for creating an isolated real SQLite test database. */
export interface TestSqliteDatabaseOptions {
  /** Logical target name. Defaults to `'main'`. */
  readonly target?: string;
  /** SQLite spaces to bind and migrate before returning the handle. */
  readonly spaces: readonly ReturnType<
    (typeof import('@netscript/database-drizzle'))['defineDbSpace']
  >[];
  /** Optional custom busy timeout in milliseconds. */
  readonly busyTimeoutMs?: number;
}

/** Isolated real SQLite test database handle with automatic temp directory cleanup. */
export interface TestSqliteDatabase extends AsyncDisposable {
  /** Absolute filesystem path of the temporary SQLite database file. */
  readonly path: string;
  /** Connected SQLite database handle ready for space queries and transactions. */
  readonly db: Awaited<
    ReturnType<ReturnType<(typeof import('../../mod.ts'))['defineDatabase']>['connect']>
  >;
  /** Close the database and remove the temporary directory and WAL/SHM sidecars. */
  cleanup(): Promise<void>;
}

/**
 * Provision an isolated temporary SQLite file database, apply every registered
 * space migration via `createSqliteMigrationPort`, and return a connected handle.
 *
 * @param options Target name and SQLite spaces to migrate and bind.
 * @returns A `TestSqliteDatabase` handle implementing `AsyncDisposable`.
 * @example
 * ```ts
 * import { createTestSqliteDatabase } from '@netscript/database-drizzle-sqlite/testing';
 * await using testDb = await createTestSqliteDatabase({ spaces: [] });
 * ```
 */
export async function createTestSqliteDatabase(
  options: TestSqliteDatabaseOptions,
): Promise<TestSqliteDatabase> {
  const target = options.target ?? 'main';
  const tempDir = await Deno.makeTempDir({ prefix: 'ns-sqlite-test-' });
  const dbPath = join(tempDir, `${target}.db`);
  let cleaned = false;

  try {
    if (options.spaces.length > 0) {
      await using port = createSqliteMigrationPort({
        target,
        connection: dbPath,
        busyTimeoutMs: options.busyTimeoutMs,
        spaces: options.spaces,
      });
      const plan = await port.plan(target);
      if (plan.migrations.length > 0) {
        await port.apply(plan, { expectedDigest: plan.digest });
      }
    }

    const db = await defineDatabase({
      targets: {
        [target]: sqlite({ connection: dbPath, busyTimeoutMs: options.busyTimeoutMs }),
      },
      spaces: { [target]: options.spaces },
    }).connect();

    const cleanup = async (): Promise<void> => {
      if (cleaned) return;
      cleaned = true;
      try {
        await db.close();
      } finally {
        await rm(tempDir, { recursive: true, force: true });
      }
    };

    return Object.freeze({
      path: dbPath,
      db,
      cleanup,
      [Symbol.asyncDispose]: cleanup,
    });
  } catch (error) {
    await rm(tempDir, { recursive: true, force: true }).catch(() => {});
    throw error;
  }
}
