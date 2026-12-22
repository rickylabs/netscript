/**
 * Real-engine MySQL test kit creating an isolated disposable database on a live
 * MySQL 8.0/8.4 server, applying migrations and dropping the database on cleanup.
 *
 * @example
 * ```ts
 * import { createTestMysqlDatabase } from '@netscript/database-drizzle-mysql/testing';
 * async function setup(adminConnection: string) {
 *   return await createTestMysqlDatabase({ adminConnection, spaces: [] });
 * }
 * ```
 * @module
 */
import { createMysql2Pool } from '../adapters/mysql-pool.ts';
import { resolveMysqlConnection } from '../domain/capabilities.ts';
import { mysqlIdentifier, quoteIdent } from '../domain/identifiers.ts';
import { defineDatabase, mysql } from '../../mod.ts';
import { createMysqlMigrationPort } from '../migrations/mod.ts';

/** Options for creating an isolated real MySQL test database. */
export interface TestMysqlDatabaseOptions {
  /** Administrative MySQL connection URI or Aspire ADO.NET string with `CREATE`/`DROP DATABASE`. */
  readonly adminConnection: string;
  /** Logical target name. Defaults to `'main'`. */
  readonly target?: string;
  /** Optional database name prefix. Defaults to `'ns_test'`. */
  readonly prefix?: string;
  /** MySQL spaces to bind and migrate before returning the handle. */
  readonly spaces: readonly ReturnType<
    (typeof import('@netscript/database-drizzle'))['defineDbSpace']
  >[];
}

/** Isolated real MySQL test database handle with automatic `DROP DATABASE` teardown. */
export interface TestMysqlDatabase extends AsyncDisposable {
  /** Physical MySQL database name. */
  readonly databaseName: string;
  /** Connection URI pointing directly at the isolated test database. */
  readonly connection: string;
  /** Connected MySQL database handle ready for space queries and transactions. */
  readonly db: Awaited<
    ReturnType<ReturnType<(typeof import('../../mod.ts'))['defineDatabase']>['connect']>
  >;
  /** Close the database pool and drop the temporary database. Safe to call repeatedly. */
  cleanup(): Promise<void>;
}

/**
 * Create a disposable isolated MySQL database, apply every space migration via
 * `createMysqlMigrationPort`, and return a connected handle with automatic teardown.
 *
 * @param options Administrative MySQL connection, optional prefix and MySQL spaces.
 * @returns A `TestMysqlDatabase` handle implementing `AsyncDisposable`.
 * @example
 * ```ts
 * import { createTestMysqlDatabase } from '@netscript/database-drizzle-mysql/testing';
 * async function run(adminConnection: string) {
 *   await using testDb = await createTestMysqlDatabase({ adminConnection, spaces: [] });
 *   return testDb.databaseName;
 * }
 * ```
 */
export async function createTestMysqlDatabase(
  options: TestMysqlDatabaseOptions,
): Promise<TestMysqlDatabase> {
  const target = options.target ?? 'main';
  const prefix = mysqlIdentifier(options.prefix ?? 'ns_test', 'prefix');
  const suffix = crypto.randomUUID().replaceAll('-', '').slice(0, 12);
  const databaseName = mysqlIdentifier(`${prefix}_${suffix}`, 'database');
  const adminSettings = resolveMysqlConnection(options.adminConnection, target);
  const adminPool = createMysql2Pool({ target, settings: adminSettings, max: 1 });
  const quotedDb = quoteIdent(databaseName, 'database');

  let created = false;
  let cleaned = false;

  const connUrl = new URL(
    `mysql://${encodeURIComponent(adminSettings.user)}:${
      encodeURIComponent(adminSettings.password)
    }@${adminSettings.host}:${adminSettings.port}/${encodeURIComponent(databaseName)}`,
  );
  if (adminSettings.sslMode) connUrl.searchParams.set('sslMode', adminSettings.sslMode);
  const connection = connUrl.toString();

  try {
    const client = await adminPool.acquire();
    try {
      await client.query(`CREATE DATABASE ${quotedDb}`);
      created = true;
    } finally {
      adminPool.release(client);
    }

    if (options.spaces.length > 0) {
      await using port = createMysqlMigrationPort({
        target,
        connection,
        spaces: options.spaces,
      });
      const plan = await port.plan(target);
      if (plan.migrations.length > 0) {
        await port.apply(plan, { expectedDigest: plan.digest });
      }
    }

    const db = await defineDatabase({
      targets: { [target]: mysql({ connection }) },
      spaces: { [target]: options.spaces },
    }).connect();

    const cleanup = async (): Promise<void> => {
      if (cleaned) return;
      cleaned = true;
      try {
        await db.close();
      } finally {
        if (created) {
          const dropClient = await adminPool.acquire();
          try {
            await dropClient.query(`DROP DATABASE IF EXISTS ${quotedDb}`);
          } finally {
            adminPool.release(dropClient);
          }
        }
        await adminPool.end();
      }
    };

    return Object.freeze({
      databaseName,
      connection,
      db,
      cleanup,
      [Symbol.asyncDispose]: cleanup,
    });
  } catch (error) {
    if (created) {
      try {
        const dropClient = await adminPool.acquire();
        try {
          await dropClient.query(`DROP DATABASE IF EXISTS ${quotedDb}`);
        } finally {
          adminPool.release(dropClient);
        }
      } catch {
        // Ignore cleanup failure when propagating root error.
      }
    }
    await adminPool.end().catch(() => {});
    throw error;
  }
}
