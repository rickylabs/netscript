import { join } from '@std/path';
import { copy } from '@std/fs/copy';
import { sql } from 'drizzle-orm';
import { splitPostgresSql } from '@netscript/database-drizzle/migrations';
import { defineDatabase, defineDbSpace, postgres } from '@netscript/database-drizzle-postgres';
import { createTestDatabase } from '@netscript/database-drizzle-postgres/testing';
import {
  adoptPrismaDatabase,
  type AdoptPrismaDatabasePorts,
  type AdoptPrismaDatabaseRequest,
  type AdoptPrismaDatabaseResult,
} from '../../src/kernel/application/database/adopt-prisma-database.ts';
import {
  applyAdoptWorkspace,
  draftAdoptWorkspace,
} from '../../src/kernel/adapters/database/adoption/workspace/adopt-workspace.ts';
import {
  executeAdoptSpaces,
  preflightAdoptDatabase,
} from '../../src/kernel/adapters/database/drizzle/adopt-reconciler.ts';

/**
 * A 0.0.x workspace: nested application files, the files of the first-party plugins as the last
 * 0.0.x release wrote them, and `database.sql`, which Prisma generated from all of them.
 */
export const ADOPT_FIXTURE: string = join(import.meta.dirname!, '..', 'fixtures', 'db-adopt');

/** Files of a test workspace below `database/postgres`, by path. */
export type PrismaFiles = Readonly<Record<string, string>>;

/** Create a 0.0.x project in a temporary folder, and remove it after the test. */
export async function withPrismaProject(
  files: PrismaFiles | 'fixture',
  work: (project: { readonly root: string; readonly workspace: string }) => Promise<void>,
): Promise<void> {
  const root = await Deno.makeTempDir({ prefix: 'ns-db-adopt-' });
  const workspace = join(root, 'database', 'postgres');
  try {
    await Deno.mkdir(workspace, { recursive: true });
    await Deno.writeTextFile(
      join(root, 'appsettings.json'),
      JSON.stringify({
        NetScript: {
          Name: 'shop',
          Version: '1.0.0',
          PrimaryDatabase: 'main',
          Databases: { main: { Engine: 'Postgres', Mode: 'Container', DatabaseName: 'shop-db' } },
          Tools: { 'prisma-studio': { Enabled: true, TaskName: 'db:studio', Database: 'main' } },
        },
      }),
    );
    if (files === 'fixture') {
      await copy(join(ADOPT_FIXTURE, 'schema'), join(workspace, 'schema'));
      await writePrismaFiles(workspace, {
        'prisma.config.ts': `import { defineConfig } from 'prisma/config';\n\n` +
          `export default defineConfig({ schema: 'schema' });\n`,
      });
    } else await writePrismaFiles(workspace, files);
    await work({ root, workspace });
  } finally {
    await Deno.remove(root, { recursive: true });
  }
}

/** Write files below a folder. */
export async function writePrismaFiles(folder: string, files: PrismaFiles): Promise<void> {
  for (const [path, content] of Object.entries(files)) {
    await Deno.mkdir(join(folder, path, '..'), { recursive: true });
    await Deno.writeTextFile(join(folder, path), content);
  }
}

/** Read every file below a folder, by path. */
export async function readTree(folder: string): Promise<Readonly<Record<string, string>>> {
  const tree: Record<string, string> = {};
  const visit = async (path: string): Promise<void> => {
    for await (const { name, isDirectory } of Deno.readDir(join(folder, path))) {
      const entry = join(path, name);
      if (isDirectory) await visit(entry);
      else tree[entry] = await Deno.readTextFile(join(folder, entry));
    }
  };
  await visit('.');
  return tree;
}

/** Database of one test. */
export interface AdoptTestDatabase {
  readonly url: string;
  /** Run statements one by one, and return the rows of the last one. */
  run(statements: string | readonly string[]): Promise<readonly Record<string, unknown>[]>;
}

/** Create a database, empty or as a copy of another one, and drop it after the test. */
export async function withAdoptDatabase(
  adminUrl: string,
  work: (database: AdoptTestDatabase) => Promise<void>,
  original?: AdoptTestDatabase,
): Promise<void> {
  const database = await createTestDatabase({
    adminUrl,
    prefix: 'db_adopt',
    ...(original && { template: new URL(original.url).pathname.slice(1) }),
  });
  try {
    await work({
      url: database.url,
      async run(statements) {
        const handle = await defineDatabase({
          targets: { main: postgres({ connection: database.url, max: 1 }) },
          spaces: { main: [defineDbSpace('ns_test', { schema: {}, migrations: [] })] },
        }).connect();
        try {
          return await handle.spaces.ns_test.execute(async (db) => {
            let rows: readonly Record<string, unknown>[] = [];
            const list = typeof statements === 'string' ? splitPostgresSql(statements) : statements;
            for (const statement of list) {
              const result: unknown = await db.execute(sql.raw(statement));
              ({ rows } = result as { readonly rows: typeof rows });
            }
            return rows;
          });
        } finally {
          await handle.close();
        }
      },
    });
  } finally {
    await database.drop();
  }
}

/** Describe each definition of the given schemas with the text of PostgreSQL, sorted. */
export async function readDefinitions(
  database: AdoptTestDatabase,
  schemas: readonly string[],
): Promise<readonly string[]> {
  const list = schemas.map((schema) => `'${schema}'`).join(', ');
  const own = `c.relname NOT IN ('__ns_migrations', '_prisma_migrations')`;
  const rows = await database.run([`
    WITH tables AS (
      SELECT c.oid, n.nspname || '.' || c.relname AS name
        FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
       WHERE n.nspname IN (${list}) AND c.relkind = 'r' AND ${own})
    SELECT 'table ' || name AS definition FROM tables
    UNION ALL
    SELECT 'column ' || t.name || '.' || a.attname || ' ' ||
           format_type(a.atttypid, a.atttypmod) || ' ' || a.attnotnull::text || ' ' ||
           a.attgenerated::text || ' ' || coalesce(pg_get_expr(d.adbin, d.adrelid), '-')
      FROM tables t JOIN pg_attribute a ON a.attrelid = t.oid AND a.attnum > 0
       AND NOT a.attisdropped
      LEFT JOIN pg_attrdef d ON d.adrelid = t.oid AND d.adnum = a.attnum
    UNION ALL
    SELECT pg_get_indexdef(i.indexrelid) FROM pg_index i JOIN tables t ON t.oid = i.indrelid
    UNION ALL
    SELECT 'constraint ' || t.name || ' ' || o.conname || ' ' || pg_get_constraintdef(o.oid)
      FROM pg_constraint o JOIN tables t ON t.oid = o.conrelid WHERE o.contype <> 'n'
    UNION ALL
    SELECT 'enum ' || n.nspname || '.' || t.typname || ' ' ||
           string_agg(e.enumlabel, ',' ORDER BY e.enumsortorder)
      FROM pg_enum e JOIN pg_type t ON t.oid = e.enumtypid
      JOIN pg_namespace n ON n.oid = t.typnamespace
     WHERE n.nspname IN (${list}) GROUP BY n.nspname, t.typname
    ORDER BY 1`]);
  return rows.map(({ definition }) => String(definition));
}

/** Run `db adopt` in this process with the ports of the command. */
export async function adopt(
  request: Omit<AdoptPrismaDatabaseRequest, 'target'>,
  ports: Partial<AdoptPrismaDatabasePorts> = {},
): Promise<AdoptPrismaDatabaseResult> {
  return await adoptPrismaDatabase({ target: 'main', yes: true, ...request }, {
    preflight: preflightAdoptDatabase,
    confirm: () => Promise.resolve(true),
    draftWorkspace: draftAdoptWorkspace,
    executeSpaces: executeAdoptSpaces,
    applyWorkspace: applyAdoptWorkspace,
    ...ports,
  });
}
