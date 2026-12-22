/**
 * Real-engine Turso test kit creating an isolated temporary file database,
 * applying all registered space migrations and cleaning up automatically.
 *
 * @example
 * ```ts
 * import { createTestTursoDatabase } from '@netscript/database-drizzle-turso/testing';
 * const handle = await createTestTursoDatabase({ spaces: [] });
 * await handle.cleanup();
 * ```
 * @module
 */
import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import { defineDatabase, turso } from '../../mod.ts';
import { createTursoMigrationPort } from '../migrations/mod.ts';

/** Options for creating an isolated real Turso Local test database. */
export interface TestTursoDatabaseOptions {
  /** Logical target name. Defaults to `'main'`. */
  readonly target?: string;
  /** Turso spaces to bind and migrate before returning the handle. */
  readonly spaces: readonly ReturnType<
    (typeof import('@netscript/database-drizzle'))['defineDbSpace']
  >[];
  /** Optional busy timeout in milliseconds. */
  readonly busyTimeoutMs?: number;
}

/** Isolated real Turso test database handle with automatic temp directory cleanup. */
export interface TestTursoDatabase extends AsyncDisposable {
  /** Absolute filesystem path of the temporary Turso database file. */
  readonly path: string;
  /** Connected Turso database handle ready for space queries and transactions. */
  readonly db: Awaited<
    ReturnType<ReturnType<(typeof import('../../mod.ts'))['defineDatabase']>['connect']>
  >;
  /** Close the database and remove the temporary directory and WAL/SHM sidecars. */
  cleanup(): Promise<void>;
}

/**
 * Provision an isolated temporary Turso Local database with `multiprocess_wal`,
 * apply all space migrations via `createTursoMigrationPort`, and return a connected handle.
 *
 * @param options Target name and Turso spaces to migrate and bind.
 * @returns A `TestTursoDatabase` handle implementing `AsyncDisposable`.
 * @example
 * ```ts
 * import { createTestTursoDatabase } from '@netscript/database-drizzle-turso/testing';
 * await using testDb = await createTestTursoDatabase({ spaces: [] });
 * ```
 */
export async function createTestTursoDatabase(
  options: TestTursoDatabaseOptions,
): Promise<TestTursoDatabase> {
  const target = options.target ?? 'main';
  const tempDir = await Deno.makeTempDir({ prefix: 'ns-turso-test-' });
  const dbPath = join(tempDir, `${target}.db`);
  let cleaned = false;

  try {
    if (options.spaces.length > 0) {
      await using port = createTursoMigrationPort({
        target,
        mode: 'Local',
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
        [target]: turso({
          mode: 'Local',
          connection: dbPath,
          busyTimeoutMs: options.busyTimeoutMs,
        }),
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
