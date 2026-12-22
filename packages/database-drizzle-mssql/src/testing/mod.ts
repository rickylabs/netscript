/**
 * Real-engine SQL Server test kit creating an isolated disposable database on a live
 * SQL Server 2022+ instance, applying migrations and dropping the database on cleanup.
 *
 * @example
 * ```ts
 * import { createTestMssqlDatabase } from '@netscript/database-drizzle-mssql/testing';
 * async function setup(adminConnection: string) {
 *   return await createTestMssqlDatabase({ adminConnection, spaces: [] });
 * }
 * ```
 * @module
 */
import { createMssqlPool } from '../adapters/mssql-pool.ts';
import { resolveMssqlConnection } from '../domain/capabilities.ts';
import { mssqlIdentifier, quoteIdent } from '../domain/identifiers.ts';
import { defineDatabase, mssql } from '../../mod.ts';
import { createMssqlMigrationPort } from '../migrations/mod.ts';

/** Options for creating an isolated real SQL Server test database. */
export interface TestMssqlDatabaseOptions {
  /** Administrative SQL Server ADO.NET connection string or URI with `CREATE`/`DROP DATABASE`. */
  readonly adminConnection: string;
  /** Logical target name. Defaults to `'main'`. */
  readonly target?: string;
  /** Optional database name prefix. Defaults to `'ns_test'`. */
  readonly prefix?: string;
  /** SQL Server spaces to bind and migrate before returning the handle. */
  readonly spaces: readonly ReturnType<
    (typeof import('@netscript/database-drizzle'))['defineDbSpace']
  >[];
}

/** Isolated real SQL Server test database handle with automatic `DROP DATABASE` teardown. */
export interface TestMssqlDatabase extends AsyncDisposable {
  /** Physical SQL Server database name. */
  readonly databaseName: string;
  /** ADO.NET connection string pointing directly at the isolated test database. */
  readonly connection: string;
  /** Connected SQL Server database handle ready for space queries and transactions. */
  readonly db: Awaited<
    ReturnType<ReturnType<(typeof import('../../mod.ts'))['defineDatabase']>['connect']>
  >;
  /** Close the database pool and drop the temporary database. Safe to call repeatedly. */
  cleanup(): Promise<void>;
}

function buildAdoNetString(settings: {
  readonly server: string;
  readonly port: number;
  readonly database: string;
  readonly user: string;
  readonly password: string;
  readonly options: { readonly encrypt: boolean; readonly trustServerCertificate: boolean };
}): string {
  const safePwd = settings.password.includes(';')
    ? `"${settings.password.replaceAll('"', '""')}"`
    : settings.password;
  return [
    `Server=${settings.server},${settings.port}`,
    `Database=${settings.database}`,
    `User ID=${settings.user}`,
    `Password=${safePwd}`,
    `Encrypt=${settings.options.encrypt}`,
    `TrustServerCertificate=${settings.options.trustServerCertificate}`,
  ].join(';');
}

/**
 * Create a disposable isolated SQL Server database, apply every space migration via
 * `createMssqlMigrationPort`, and return a connected handle with automatic teardown.
 *
 * @param options Administrative SQL Server connection, optional prefix and spaces.
 * @returns A `TestMssqlDatabase` handle implementing `AsyncDisposable`.
 * @example
 * ```ts
 * import { createTestMssqlDatabase } from '@netscript/database-drizzle-mssql/testing';
 * async function run(adminConnection: string) {
 *   await using testDb = await createTestMssqlDatabase({ adminConnection, spaces: [] });
 *   return testDb.databaseName;
 * }
 * ```
 */
export async function createTestMssqlDatabase(
  options: TestMssqlDatabaseOptions,
): Promise<TestMssqlDatabase> {
  const target = options.target ?? 'main';
  const prefix = mssqlIdentifier(options.prefix ?? 'ns_test', 'prefix');
  const suffix = crypto.randomUUID().replaceAll('-', '').slice(0, 12);
  const databaseName = mssqlIdentifier(`${prefix}_${suffix}`, 'database');
  const adminSettings = resolveMssqlConnection(options.adminConnection, target);
  const masterSettings = { ...adminSettings, database: 'master' };
  const adminPool = createMssqlPool({ target, settings: masterSettings, max: 1 });
  const quotedDb = quoteIdent(databaseName, 'database');
  const connection = buildAdoNetString({ ...adminSettings, database: databaseName });

  let created = false;
  let cleaned = false;

  try {
    await adminPool.query(`CREATE DATABASE ${quotedDb}`);
    created = true;

    if (options.spaces.length > 0) {
      await using port = createMssqlMigrationPort({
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
      targets: { [target]: mssql({ connection }) },
      spaces: { [target]: options.spaces },
    }).connect();

    const cleanup = async (): Promise<void> => {
      if (cleaned) return;
      cleaned = true;
      try {
        await db.close();
      } finally {
        if (created) {
          await adminPool.query(
            `IF DB_ID(N'${databaseName}') IS NOT NULL
             BEGIN
               ALTER DATABASE ${quotedDb} SET SINGLE_USER WITH ROLLBACK IMMEDIATE;
               DROP DATABASE ${quotedDb};
             END`,
          );
        }
        await adminPool.close();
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
      await adminPool.query(
        `IF DB_ID(N'${databaseName}') IS NOT NULL
         BEGIN
           ALTER DATABASE ${quotedDb} SET SINGLE_USER WITH ROLLBACK IMMEDIATE;
           DROP DATABASE ${quotedDb};
         END`,
      ).catch(() => {});
    }
    await adminPool.close().catch(() => {});
    throw error;
  }
}
