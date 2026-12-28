/**
 * Live PostgreSQL proof of what `netscript db adopt` does with plugin spaces that exist already, and
 * with plugins that have more than one migration.
 *
 * Active when `DRIZZLE_POSTGRES_URL` is set.
 */
import { assert, assertArrayIncludes, assertEquals, assertMatch } from '@std/assert';
import { join } from '@std/path';
import { migrationDigest } from '@netscript/database-drizzle/migrations';
import { createPostgresMigrationStore } from '@netscript/database-drizzle-postgres/migrations';
import {
  PLUGIN_ADOPT_CATALOG,
  type PluginAdoptSpaceSpec,
} from '../../src/kernel/adapters/database/drizzle/plugin-adopt-catalog.ts';
import type { AdoptPrismaDatabaseResult } from '../../src/kernel/application/database/adopt-prisma-database.ts';
import {
  ADMIN_URL,
  adoptTables,
  assertEqualsNewInstallation,
  installPlugins,
  loadFixture,
  PLUGIN_ROWS,
  readJournals,
  readRows,
  readTables,
  SPACES,
} from '../support/adopt-plugins.ts';
import {
  ADOPT_FIXTURE,
  type AdoptTestDatabase,
  readDefinitions,
  withAdoptDatabase,
} from '../support/adopt-workspace.ts';

/** Migrations that the first version of the command recorded for `older/first-adoption.sql`. */
const FIRST_MIGRATIONS: Readonly<Record<string, readonly string[]>> = {
  ns_auth: ['0001_init'],
  ns_sagas: ['0001_init'],
  ns_workers: ['0001_init'],
  ns_triggers: ['0001_init', '0002_idempotency_owner_token'],
};

/** Give a 0.0.x database the spaces that the first version of the command left. */
async function adoptWithFirstVersion(database: AdoptTestDatabase): Promise<void> {
  await database.run(
    await Deno.readTextFile(join(ADOPT_FIXTURE, 'older', 'first-adoption.sql')),
  );
  await using store = createPostgresMigrationStore({ target: 'main', connection: database.url });
  await store.withLock(async (session) => {
    for (const { spaceId, migrations } of PLUGIN_ADOPT_CATALOG) {
      for (const { id, sql } of migrations) {
        if (!FIRST_MIGRATIONS[spaceId].includes(id)) continue;
        const digest = await migrationDigest(sql);
        await session.commit({ namespace: spaceId, id, digest, statements: [] });
      }
    }
  });
}

/** Read the lines of the lock notice that name work. */
function readLockedWork({ preflight }: AdoptPrismaDatabaseResult): readonly string[] {
  const [advice, ...work] = preflight.lockNotice.split('\n').map((line) => line.trim());
  assertMatch(advice, /Run the command when the app is stopped or quiet\./);
  return work;
}

Deno.test({
  name: 'db adopt gives spaces that its first version adopted the current definitions',
  ignore: !ADMIN_URL,
  fn: () =>
    withAdoptDatabase(ADMIN_URL, async (database) => {
      await loadFixture(database);
      await database.run(PLUGIN_ROWS);
      await adoptWithFirstVersion(database);
      await database.run([
        `CREATE INDEX "mine" ON "ns_triggers"."trigger_events" ("status")`,
        `ALTER TABLE "ns_auth"."auth_users" ADD COLUMN "nick" text DEFAULT 'none'`,
      ]);
      const before = await readDefinitions(database, SPACES);
      const recorded = await readJournals(database);
      // The journals get the migrations that came after the first version of the command.
      const tables = (await readTables(database))
        .filter(({ name }) => !name.endsWith('.__ns_migrations'));
      const rows = await readRows(database, tables);

      const dry = await adoptTables(database, { dryRun: true });
      assertEquals([dry.exitCode, dry.stage], [0, 'dry_run']);
      const { spaces } = dry.preflight;
      assertEquals(spaces.map(({ status }) => status), SPACES.map(() => 'ready'));
      const differences = spaces.flatMap(({ differences = [] }) => differences);
      assertEquals(
        differences.find(({ part }) => part === 'constraint "task_definitions_job_id_fkey"'),
        {
          space: 'ns_workers',
          table: 'task_definitions',
          part: 'constraint "task_definitions_job_id_fkey"',
          expected: 'FOREIGN KEY (job_id) REFERENCES job_definitions(id) ON DELETE SET NULL',
          actual: 'FOREIGN KEY (job_id) REFERENCES job_definitions(id) ON UPDATE CASCADE ' +
            'ON DELETE SET NULL',
        },
      );
      // The notice names the work of these statements, and not of another adoption.
      assertEquals(readLockedWork(dry), [
        'ns_auth checks all rows for a foreign key: "auth_accounts", "auth_sessions"',
        'ns_sagas builds indexes: "netscript_command_outbox"',
        'ns_sagas checks all rows for another constraint: "netscript_command_outbox"',
        'ns_workers checks all rows for a foreign key: "task_definitions"',
      ]);
      assertEquals(await readDefinitions(database, SPACES), before);

      const declined = await adoptTables(database, {
        yes: false,
        confirm: () => Promise.resolve(false),
      });
      assertEquals([declined.exitCode, declined.stage], [3, 'aborted']);
      assertEquals(await readDefinitions(database, SPACES), before);

      const adopted = await adoptTables(database);
      assertEquals([adopted.exitCode, adopted.execution?.adoptedSpaces], [0, SPACES]);
      assertEquals(await readRows(database, tables), rows);
      const recordedNow = await readJournals(database);
      for (const entry of recorded) assertArrayIncludes(recordedNow, [entry]);
      assertEquals(
        adopted.preflight.spaces.flatMap(({ keptDefinitions = [] }) =>
          keptDefinitions.map(({ table, definition }) => `${table} ${definition}`)
        ),
        ['auth_users column "nick"', 'trigger_events index "mine"'],
      );
      const again = await adoptTables(database);
      assertEquals(again.execution?.skippedSpaces, SPACES);

      await database.run([
        `DROP INDEX "ns_triggers"."mine"`,
        `ALTER TABLE "ns_auth"."auth_users" DROP COLUMN "nick"`,
      ]);
      await assertEqualsNewInstallation(database);
    }),
});

Deno.test({
  name: 'db adopt finds nothing to do in spaces that the plugins created',
  ignore: !ADMIN_URL,
  fn: () =>
    withAdoptDatabase(ADMIN_URL, async (database) => {
      await installPlugins(database);
      const result = await adoptTables(database, {
        yes: false,
        confirm: () => Promise.reject(new Error('There is nothing to confirm.')),
      });
      assertEquals([result.exitCode, result.execution], [
        0,
        { target: 'main', adoptedSpaces: [], skippedSpaces: SPACES },
      ]);
      assertEquals(
        result.preflight.spaces.map(({ status, plannedSql }) => `${status} ${plannedSql.length}`),
        SPACES.map(() => 'already_adopted 0'),
      );
      await assertEqualsNewInstallation(database);
    }),
});

/** The plugins with more migrations than they have today. */
const LONGER_CATALOG: readonly PluginAdoptSpaceSpec[] = PLUGIN_ADOPT_CATALOG.map((spec) => {
  const more: Readonly<Record<string, readonly { readonly id: string; readonly sql: string }[]>> = {
    ns_auth: [{
      id: '0002_level',
      sql: `ALTER TABLE "ns_auth"."auth_users" ADD COLUMN "level" integer;
CREATE TABLE "ns_auth"."auth_levels" ("level" integer PRIMARY KEY NOT NULL);
CREATE INDEX "auth_users_level" ON "ns_auth"."auth_users" ("level");`,
    }, {
      id: '0003_fill',
      sql: `-- Every user gets a level.
UPDATE "ns_auth"."auth_users" SET "level" = 100 / length("name");
ALTER TABLE "ns_auth"."auth_users" ALTER COLUMN "level" SET NOT NULL;`,
    }],
    ns_sagas: [{
      id: '0002_note',
      sql: `ALTER TABLE "ns_sagas"."saga_instances" ADD COLUMN "note" text NOT NULL DEFAULT '';`,
    }],
  };
  return { ...spec, migrations: [...spec.migrations, ...more[spec.spaceId] ?? []] };
});

Deno.test({
  name: 'db adopt runs every migration of a plugin in order, and continues after the last one',
  ignore: !ADMIN_URL,
  fn: () =>
    withAdoptDatabase(ADMIN_URL, async (database) => {
      await loadFixture(database);
      await database.run(PLUGIN_ROWS);
      // The third migration of the first plugin fails for a user without a name.
      await database.run([`UPDATE "auth_users" SET "name" = ''`]);
      const stopped = await adoptTables(database, { catalog: LONGER_CATALOG })
        .then(() => undefined, (error: unknown) => error);
      assert(stopped instanceof Error);
      assertMatch(String(stopped.message), /ns_auth|0003_fill|db\./);
      assertEquals((await readJournals(database)).map(([space, id]) => [space, id]), [
        ['ns_auth', '0001_init'],
        ['ns_auth', '0002_level'],
      ]);

      await database.run([`UPDATE "ns_auth"."auth_users" SET "name" = 'Ada'`]);
      const dry = await adoptTables(database, { catalog: LONGER_CATALOG, dryRun: true });
      assertEquals(dry.preflight.spaces.map(({ status }) => status), SPACES.map(() => 'ready'));
      assertEquals(
        dry.preflight.spaces.map(({ pendingMigrationIds }) => pendingMigrationIds),
        LONGER_CATALOG.map(({ spaceId, migrations }) =>
          spaceId === 'ns_auth' ? ['0003_fill'] : migrations.map(({ id }) => id)
        ),
      );
      assertEquals(readLockedWork(dry).filter((line) => line.startsWith('ns_auth')), [
        'ns_auth checks all rows for another constraint: "auth_users"',
        'ns_auth changes rows: "auth_users"',
      ]);
      assertEquals([dry.exitCode, dry.preflight.blockers], [0, []]);
      const adopted = await adoptTables(database, { catalog: LONGER_CATALOG });
      assertEquals([adopted.exitCode, adopted.execution?.adoptedSpaces], [0, SPACES]);
      await assertEqualsNewInstallation(database, { catalog: LONGER_CATALOG });
      assertEquals(await database.run([`SELECT "level" FROM "ns_auth"."auth_users"`]), [
        { level: 33 },
      ]);
    }),
});
