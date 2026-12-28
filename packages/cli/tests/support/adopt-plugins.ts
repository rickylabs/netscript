import { assert, assertEquals } from '@std/assert';
import { join } from '@std/path';
import { migrationDigest, splitPostgresSql } from '@netscript/database-drizzle/migrations';
import { createPostgresMigrationStore } from '@netscript/database-drizzle-postgres/migrations';
import {
  PLUGIN_ADOPT_CATALOG,
  type PluginAdoptSpaceSpec,
} from '../../src/kernel/adapters/database/drizzle/plugin-adopt-catalog.ts';
import {
  executeAdoptSpaces,
  preflightAdoptDatabase,
} from '../../src/kernel/adapters/database/drizzle/adopt-reconciler.ts';
import type { AdoptPrismaDatabaseResult } from '../../src/kernel/application/database/adopt-prisma-database.ts';
import {
  adopt,
  ADOPT_FIXTURE,
  type AdoptTestDatabase,
  readDefinitions,
  withAdoptDatabase,
} from './adopt-workspace.ts';

/** URL of the test server, or an empty text when the live tests do not run. */
export const ADMIN_URL: string = Deno.env.get('DRIZZLE_POSTGRES_URL')?.trim() ?? '';

/** Spaces of the first-party plugins. */
export const SPACES: readonly string[] = PLUGIN_ADOPT_CATALOG.map(({ spaceId }) => spaceId);

/** One row of 0.0.x for each part of the plugins, with values that the space writes in another way. */
export const PLUGIN_ROWS: string = `
INSERT INTO "auth_users" ("id", "name", "email", "updated_at")
VALUES ('usr_1', 'Ada Lovelace', 'ada@example.com', '2026-01-15 10:00:00.123');
INSERT INTO "saga_definitions" ("name", "display_name", "tags", "updated_at")
VALUES ('OrderSaga', 'Order Saga', NULL, '2026-01-15 10:00:00.000');
INSERT INTO "saga_instances" ("id", "saga_name", "correlation_id", "status", "state", "updated_at")
VALUES ('si_1', 'OrderSaga', 'corr_1', 'running', '{}', '2026-01-15 10:00:00.000');
INSERT INTO "job_definitions" ("id", "name", "tags", "updated_at")
VALUES ('export-job', 'Export Job', NULL, '2026-01-15 10:00:00.000');
INSERT INTO "job_execution_history" (
  "id", "job_id", "status", "triggered_by", "triggered_at", "started_at", "completed_at",
  "exit_code", "duration", "worker_id", "attempt", "payload", "correlation_id", "archived_at")
VALUES ('11111111-2222-3333-4444-555555555555', 'export-job', 'completed', 'schedule',
  '2026-01-15 12:00:00.250', '2026-01-15 12:00:01.000', '2026-01-15 12:00:05.500',
  0, 4500, 'worker-alpha', 2, '{"batch":7}', 'corr-job-1', '2026-01-15 12:01:00.000');
INSERT INTO "trigger_events" (
  "id", "trigger_id", "trigger_type", "status", "payload", "created_at", "updated_at")
VALUES ('aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee', 'webhook-1', 'webhook', 'completed', '{"ok":true}',
  '2026-01-15 12:34:56.789', '2026-01-15 12:34:57.000');
INSERT INTO "trigger_definitions" ("id", "name", "type", "tags", "updated_at")
VALUES ('webhook-1', 'Webhook 1', 'webhook', NULL, '2026-01-15 12:34:56.000');`;

/** Create the 0.0.x tables from a file of the fixture. */
export async function loadFixture(
  database: AdoptTestDatabase,
  file = 'database.sql',
): Promise<void> {
  await database.run(['CREATE EXTENSION citext']);
  await database.run(await Deno.readTextFile(join(ADOPT_FIXTURE, file)));
}

/** Adopt the plugin tables, and leave the files of the project out. */
export async function adoptTables(
  database: Pick<AdoptTestDatabase, 'url'>,
  options: Parameters<typeof adopt>[1] & {
    readonly yes?: boolean;
    readonly dryRun?: boolean;
    readonly catalog?: readonly PluginAdoptSpaceSpec[];
  } = {},
): Promise<AdoptPrismaDatabaseResult> {
  const { yes = true, dryRun = false, catalog, ...ports } = options;
  return await adopt(
    { projectRoot: '/unused', ownerUrl: database.url, skipWorkspaceCutover: true, yes, dryRun },
    {
      ...(catalog && {
        preflight: (input) => preflightAdoptDatabase(input, catalog),
        executeSpaces: (input) => executeAdoptSpaces(input, catalog),
      }),
      ...ports,
    },
  );
}

/** Create the plugin spaces in an empty database, as the plugins do. */
export async function installPlugins(
  database: AdoptTestDatabase,
  catalog: readonly PluginAdoptSpaceSpec[] = PLUGIN_ADOPT_CATALOG,
): Promise<void> {
  await using store = createPostgresMigrationStore({ target: 'main', connection: database.url });
  await store.withLock(async (session) => {
    for (const { spaceId, migrations } of catalog) {
      for (const { id, sql } of migrations) {
        await session.commit({
          namespace: spaceId,
          id,
          digest: await migrationDigest(sql),
          statements: splitPostgresSql(sql),
        });
      }
    }
  });
}

/** Read the recorded migrations of the spaces that the database has. */
export async function readJournals(
  database: AdoptTestDatabase,
): Promise<readonly (readonly unknown[])[]> {
  const found = await database.run([`
    SELECT n.nspname AS space FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE c.relname = '__ns_migrations' ORDER BY 1`]);
  if (found.length === 0) return [];
  const journals = found.map(({ space }) =>
    `SELECT '${space}' AS space, id, digest FROM "${space}"."__ns_migrations"`
  );
  return (await database.run([`${journals.join(' UNION ALL ')} ORDER BY 1, 2`]))
    .map(({ space, id, digest }) => [space, id, digest]);
}

/** One table of `public` or of a plugin with its columns, ready for SQL. */
export interface TableColumns {
  readonly name: string;
  readonly columns: string;
}

/** Read the tables of `public` and of the plugins with their columns. */
export async function readTables(database: AdoptTestDatabase): Promise<readonly TableColumns[]> {
  const rows = await database.run([`
    SELECT format('%I.%I', n.nspname, c.relname) AS name,
           (SELECT string_agg(format('%I', a.attname), ', ' ORDER BY a.attnum) FROM pg_attribute a
             WHERE a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped) AS columns
      FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE c.relkind = 'r' AND (n.nspname = 'public' OR n.nspname LIKE 'ns\\_%') ORDER BY 1`]);
  return rows.map(({ name, columns }) => ({ name: String(name), columns: String(columns) }));
}

/**
 * Read a hash of the rows of each table.
 *
 * @param tables Tables and columns to read. Columns that a migration added later do not count then.
 */
export async function readRows(
  database: AdoptTestDatabase,
  tables?: readonly TableColumns[],
): Promise<readonly Record<string, unknown>[]> {
  const text = (value: string) => `'${value.replaceAll("'", "''")}'`;
  const hashes = (tables ?? await readTables(database)).map(({ name, columns }) => {
    const query = `SELECT ${columns} FROM ${name} ORDER BY 1`;
    return `SELECT ${text(name)} AS name,
                   md5(query_to_xml(${text(query)}, true, false, '')::text) AS rows`;
  });
  return await database.run([`${hashes.join(' UNION ALL ')} ORDER BY 1`]);
}

/** Compare the spaces with a new installation: definitions and recorded migrations. */
export async function assertEqualsNewInstallation(
  database: AdoptTestDatabase,
  options: {
    readonly spaces?: readonly string[];
    readonly catalog?: readonly PluginAdoptSpaceSpec[];
  } = {},
): Promise<void> {
  const { spaces = SPACES, catalog = PLUGIN_ADOPT_CATALOG } = options;
  const used = catalog.filter(({ spaceId }) => spaces.includes(spaceId));
  await withAdoptDatabase(ADMIN_URL, async (fresh) => {
    await installPlugins(fresh, used);
    const adopted = await readDefinitions(database, spaces);
    assert(adopted.length > 50, `found ${adopted.length} definitions`);
    assertEquals(adopted, await readDefinitions(fresh, spaces));
    assertEquals(await readJournals(database), await readJournals(fresh));
  });
}
