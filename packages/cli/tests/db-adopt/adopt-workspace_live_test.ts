/**
 * Live PostgreSQL proof of `netscript db adopt` with a whole 0.0.x workspace. The database comes from
 * the SQL that Prisma generates from the same files.
 *
 * Active when `DRIZZLE_POSTGRES_URL` is set.
 */
import { assert, assertEquals } from '@std/assert';
import { splitPostgresSql } from '@netscript/database-drizzle/migrations';
import { join, resolve } from '@std/path';
import { runDrizzleMigrate } from '../../src/kernel/adapters/database/drizzle/control-plane-adapter.ts';
import { PLUGIN_ADOPT_CATALOG } from '../../src/kernel/adapters/database/drizzle/plugin-adopt-catalog.ts';
import type { AdoptPrismaDatabaseResult } from '../../src/kernel/application/database/adopt-prisma-database.ts';
import {
  adopt,
  ADOPT_FIXTURE,
  type AdoptTestDatabase,
  readDefinitions,
  readTree,
  withAdoptDatabase,
  withPrismaProject,
} from '../support/adopt-workspace.ts';
import { checkLive, PLUGIN_SQL, SHOP, SHOP_SQL } from '../support/adopt-shop.ts';
import { useLocalWorkspaceImports } from '../support/local-workspace-imports.ts';

const ADMIN_URL = Deno.env.get('DRIZZLE_POSTGRES_URL')?.trim() ?? '';
const REPO_ROOT = resolve(import.meta.dirname!, '../../../..');
const PLUGIN_SPACES = PLUGIN_ADOPT_CATALOG.map(({ spaceId }) => spaceId);
const ALL_SCHEMAS = ['public', ...PLUGIN_SPACES];
/** Table that `prisma migrate deploy` creates. */
const PRISMA_JOURNAL = `CREATE TABLE "_prisma_migrations" (
  id VARCHAR(36) PRIMARY KEY NOT NULL, checksum VARCHAR(64) NOT NULL, finished_at TIMESTAMPTZ,
  migration_name VARCHAR(255) NOT NULL, logs TEXT, rolled_back_at TIMESTAMPTZ,
  started_at TIMESTAMPTZ NOT NULL DEFAULT now(), applied_steps_count INTEGER NOT NULL DEFAULT 0)`;

async function run(
  args: readonly string[],
  options: { readonly cwd?: string; readonly env?: Record<string, string> } = {},
): Promise<{ readonly code: number; readonly stdout: string; readonly output: string }> {
  const child = await new Deno.Command(Deno.execPath(), {
    args: [...args],
    cwd: options.cwd ?? REPO_ROOT,
    env: { NO_COLOR: '1', ...options.env },
    stdout: 'piped',
    stderr: 'piped',
  }).output();
  const decoder = new TextDecoder();
  const stdout = decoder.decode(child.stdout);
  return { code: child.code, stdout, output: stdout + decoder.decode(child.stderr) };
}

async function netscript<T>(
  args: readonly string[],
  expectedCode: number,
): Promise<T> {
  const bin = join(REPO_ROOT, 'packages', 'cli', 'bin', 'netscript.ts');
  const result = await run(['run', '--allow-all', '--unstable-kv', bin, ...args, '--json']);
  assertEquals(result.code, expectedCode, result.output);
  return JSON.parse(result.stdout) as T;
}

async function loadFixture(database: AdoptTestDatabase): Promise<void> {
  await database.run(['CREATE EXTENSION citext', PRISMA_JOURNAL]);
  await database.run(await Deno.readTextFile(join(ADOPT_FIXTURE, 'database.sql')));
}

/** Create the tables that the workspace and the plugins create in an empty database. */
async function installNew(database: AdoptTestDatabase, workspace: string): Promise<void> {
  await runDrizzleMigrate({
    target: 'main',
    workspaceDir: workspace,
    engine: 'postgres',
    connectionUrl: database.url,
  });
  for (const { migrations } of PLUGIN_ADOPT_CATALOG) {
    for (const { sql } of migrations) {
      await database.run(['BEGIN', ...splitPostgresSql(sql), 'COMMIT']);
    }
  }
}

Deno.test({
  name: 'db adopt converts every nested model, and a new database gets the same definitions',
  ignore: !ADMIN_URL,
  fn: () =>
    withPrismaProject(
      'fixture',
      ({ root, workspace }) =>
        withAdoptDatabase(ADMIN_URL, async (database) => {
          await loadFixture(database);
          const flags = ['--project-root', root, '--url', database.url];
          const files = await readTree(root);
          const prisma = Object.entries(files).filter(([path]) => path.endsWith('.prisma'));
          const models = prisma.flatMap(([file, text]) =>
            [...text.matchAll(/^model (\w+)/gm)].map(([, model]) => `${file} ${model}`)
          ).sort();
          assertEquals(models.length, 30);

          const before = await readDefinitions(database, ALL_SCHEMAS);
          const dry = await netscript<AdoptPrismaDatabaseResult>(
            ['db', 'adopt', '--dry-run', ...flags],
            0,
          );
          const { schema } = dry;
          assert(schema);
          const planned = [...schema.models, ...schema.pluginModels];
          assertEquals(planned.map(({ file, model }) => `${file} ${model}`).sort(), models);
          assertEquals(
            schema.models.find(({ model }) => model === 'Line'),
            {
              file: 'database/postgres/schema/shop/orders/orders.prisma',
              model: 'Line',
              table: 'order_lines',
            },
          );
          assertEquals(schema.extensions, ['citext']);
          assertEquals(schema.onlyInDatabase, []);
          assertEquals(await readTree(root), files);
          assertEquals(await readDefinitions(database, ALL_SCHEMAS), before);

          const done = await netscript<AdoptPrismaDatabaseResult>(
            ['db', 'adopt', '--yes', ...flags],
            0,
          );
          assertEquals(done.execution?.adoptedSpaces, PLUGIN_SPACES);
          assertEquals(done.workspaceCutover?.baseline, schema.baseline);
          assertEquals(
            [schema.baseline?.migration, schema.baseline?.status],
            ['0001_init', 'recorded'],
          );
          const adopted = await readTree(root);
          assertEquals(Object.keys(adopted).filter((path) => path.endsWith('.prisma')), []);
          assertEquals(adopted['appsettings.json'].includes('prisma-studio'), false);

          const live = await netscript<{ data: Awaited<ReturnType<typeof checkLive>> }>([
            'db',
            'check',
            '--live',
            ...flags,
            ...PLUGIN_SPACES.flatMap((id) => ['--include-plugin-space', id]),
          ], 0);
          assertEquals([live.data.changedSpaces, live.data.differences], [[], []]);
          const plan = await netscript<{ data: { migrations: unknown[] } }>(
            ['db', 'plan', ...flags],
            0,
          );
          assertEquals(plan.data.migrations, []);

          await withAdoptDatabase(ADMIN_URL, async (fresh) => {
            await fresh.run(['CREATE EXTENSION citext']);
            await installNew(fresh, workspace);
            assertEquals(
              await readDefinitions(database, ALL_SCHEMAS),
              await readDefinitions(fresh, ALL_SCHEMAS),
            );
            assertEquals((await checkLive(root, fresh.url)).exitCode, 0);
          });

          // The scripts of the workspace use the packages of this checkout and its lock file.
          await useLocalWorkspaceImports(workspace, REPO_ROOT);
          await Deno.copyFile(join(REPO_ROOT, 'deno.lock'), join(workspace, 'deno.lock'));
          const checked = await run(['task', 'check'], { cwd: workspace });
          assertEquals(checked.code, 0, checked.output);
          const env = { DATABASE_URL: database.url };
          const spaces = join(workspace, 'spaces');
          const generated = await readTree(spaces);
          for (const task of ['db:generate', 'db:dto-emit']) {
            const result = await run(['task', task], { cwd: workspace, env });
            assertEquals(result.code, 0, result.output);
            assertEquals(await readTree(spaces), generated, `${task} changed a file`);
          }

          const path = join(spaces, 'public', 'schema.ts');
          await Deno.writeTextFile(
            path,
            generated['public/schema.ts'].replace(
              `  nick: text("nick"),\n`,
              `  nick: text("nick"),\n  phone: text("phone"),\n`,
            ),
          );
          const next = await run(['task', 'db:generate', '--name', 'phone'], {
            cwd: workspace,
            env,
          });
          assertEquals(next.code, 0, next.output);
          const migration = Object.entries(await readTree(join(spaces, 'public', 'migrations')))
            .find(([file]) => file.endsWith('phone/migration.sql'))?.[1];
          assertEquals(migration?.trim(), 'ALTER TABLE "Customer" ADD COLUMN "phone" text;');
          assertEquals((await checkLive(root, database.url)).exitCode, 4);
          await runDrizzleMigrate({
            target: 'main',
            workspaceDir: workspace,
            engine: 'postgres',
            connectionUrl: database.url,
          });
          assertEquals((await checkLive(root, database.url)).exitCode, 0);
        }),
    ),
});

Deno.test({
  name: 'db adopt takes over or names every definition that only the database has',
  ignore: !ADMIN_URL,
  fn: () =>
    withPrismaProject(
      SHOP,
      ({ root, workspace }) =>
        withAdoptDatabase(ADMIN_URL, async (database) => {
          await database.run(SHOP_SQL + PLUGIN_SQL);
          await database.run([
            `DROP INDEX "item_amount"`,
            `CREATE INDEX "item_amount" ON "Item" ("amount", "id") WHERE "amount" > 0`,
            `CREATE UNIQUE INDEX "item_open" ON "Item" ("state") WHERE "state" = 'open'`,
            `ALTER TABLE "Item" ADD CONSTRAINT "item_state"
             CHECK ("state" IN ('open', 'closed', 'late'))`,
            `ALTER TABLE "Entry" RENAME CONSTRAINT "Entry_itemId_fkey" TO "entry_item"`,
            `ALTER TABLE "Item" ALTER COLUMN "amount" SET DEFAULT 5`,
            `CREATE TABLE "Audit Log" (id int)`,
            `CREATE VIEW "Open Items" AS SELECT * FROM "Item" WHERE "state" = 'open'`,
            `CREATE FUNCTION touch() RETURNS trigger LANGUAGE plpgsql AS 'BEGIN RETURN NEW; END'`,
            `CREATE TRIGGER item_touch BEFORE UPDATE ON "Item" FOR EACH ROW EXECUTE FUNCTION touch()`,
          ]);
          const before = await readDefinitions(database, ['public']);
          const result = await adopt({ projectRoot: root, ownerUrl: database.url });
          assertEquals(result.exitCode, 0, JSON.stringify(result.schema));
          const names = (list: readonly { table?: string; part?: string }[]) =>
            list.map(({ table, part }) => [table, part].filter(Boolean).join(' ')).sort();
          assertEquals(names(result.schema!.fromDatabase), [
            'Entry constraint "entry_item"',
            'Item constraint "item_state"',
            'Item default of column "amount"',
            'Item index "item_amount"',
            'Item index "item_open"',
          ]);
          assertEquals(names(result.schema!.onlyInDatabase), [
            'Audit Log',
            'Item trigger "item_touch"',
            'function "touch"',
            'view "Open Items"',
          ]);
          const application = (list: readonly string[]) =>
            list.filter((text) => !/Audit Log|auth_verifications/.test(text));
          assertEquals(
            application(await readDefinitions(database, ['public'])),
            application(before),
          );
          await withAdoptDatabase(ADMIN_URL, async (fresh) => {
            await installNew(fresh, workspace);
            // PostgreSQL writes the list of a check in another way after it reads its own text.
            const plain = (list: readonly string[]) =>
              list.filter((text) =>
                !text.includes('"item_state"') && !text.includes(' item_state ')
              );
            assertEquals(
              plain(await readDefinitions(fresh, ['public'])),
              plain(application(before)),
            );
            await fresh.run(`INSERT INTO "Item" VALUES (1, 'closed')`);
            const refused = await fresh.run(`INSERT INTO "Item" VALUES (2, 'other')`)
              .then(() => false, () => true);
            assertEquals(refused, true);
          });

          const drift = await checkLive(root, database.url);
          assertEquals(drift.exitCode, 4);
          assertEquals(drift.differences, [{
            space: 'public',
            table: 'Audit Log',
            actual: 'table',
          }]);
          const space = join(workspace, 'spaces', 'public', 'space.ts');
          const text = await Deno.readTextFile(space);
          await Deno.writeTextFile(
            space,
            text.replace('dependsOn:', `unmanagedTables: ['Audit Log'],\n  dependsOn:`),
          );
          assertEquals((await checkLive(root, database.url)).exitCode, 0);

          await database.run([`ALTER TABLE "Entry" ALTER COLUMN "id" TYPE bigint`]);
          const changed = await checkLive(root, database.url);
          assertEquals(changed.exitCode, 4);
          assertEquals(changed.differences, [{
            space: 'public',
            table: 'Entry',
            part: 'column "id"',
            expected: 'integer NOT NULL',
            actual: 'bigint NOT NULL',
          }]);
        }),
    ),
});
