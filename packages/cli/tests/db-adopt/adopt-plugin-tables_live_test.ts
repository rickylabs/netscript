/**
 * Live PostgreSQL proof of what `netscript db adopt` does with the tables of the first-party plugins.
 * The 0.0.x tables come from the SQL that Prisma generates from the files of the plugins.
 *
 * Active when `DRIZZLE_POSTGRES_URL` is set.
 */
import { assert, assertEquals } from '@std/assert';
import { join } from '@std/path';
import { migrationDigest, splitPostgresSql } from '@netscript/database-drizzle/migrations';
import { createPostgresMigrationStore } from '@netscript/database-drizzle-postgres/migrations';
import { PLUGIN_ADOPT_CATALOG } from '../../src/kernel/adapters/database/drizzle/plugin-adopt-catalog.ts';
import type { AdoptPrismaDatabaseResult } from '../../src/kernel/application/database/adopt-prisma-database.ts';
import {
  adopt,
  ADOPT_FIXTURE,
  type AdoptTestDatabase,
  readDefinitions,
  withAdoptDatabase,
} from '../support/adopt-workspace.ts';

const ADMIN_URL = Deno.env.get('DRIZZLE_POSTGRES_URL')?.trim() ?? '';
const SPACES: readonly string[] = PLUGIN_ADOPT_CATALOG.map(({ spaceId }) => spaceId);
const JOURNAL = SPACES.map((space) =>
  `SELECT '${space}' AS space, id, digest FROM "${space}"."__ns_migrations"`
).join(' UNION ALL ');

async function loadFixture(database: AdoptTestDatabase, file = 'database.sql'): Promise<void> {
  await database.run(['CREATE EXTENSION citext']);
  await database.run(await Deno.readTextFile(join(ADOPT_FIXTURE, file)));
}

/** Adopt the plugin tables, and leave the files of the project out. */
async function adoptTables(
  database: AdoptTestDatabase,
  options: Parameters<typeof adopt>[1] & { readonly yes?: boolean } = {},
): Promise<AdoptPrismaDatabaseResult> {
  const { yes = true, ...ports } = options;
  return await adopt(
    { projectRoot: '/unused', ownerUrl: database.url, skipWorkspaceCutover: true, yes },
    ports,
  );
}

/** Create the plugin spaces in an empty database, as the plugins do. */
async function installPlugins(database: AdoptTestDatabase): Promise<void> {
  await using store = createPostgresMigrationStore({ target: 'main', connection: database.url });
  await store.withLock(async (session) => {
    for (const { spaceId, migrations } of PLUGIN_ADOPT_CATALOG) {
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

/** Compare the spaces with a new installation: definitions and recorded migrations. */
async function assertEqualsNewInstallation(
  database: AdoptTestDatabase,
  spaces: readonly string[] = SPACES,
): Promise<void> {
  await withAdoptDatabase(ADMIN_URL, async (fresh) => {
    await installPlugins(fresh);
    const adopted = await readDefinitions(database, spaces);
    assert(adopted.length > 50, `found ${adopted.length} definitions`);
    assertEquals(adopted, await readDefinitions(fresh, spaces));
    const journal = async (from: AdoptTestDatabase) =>
      (await from.run([`${
        spaces.length === SPACES.length ? JOURNAL : JOURNAL.split(' UNION ALL ')
          .filter((text) => spaces.some((space) => text.includes(`'${space}'`))).join(' UNION ALL ')
      } ORDER BY 1, 2`])).map(({ space, id, digest }) => [space, id, digest]);
    assertEquals(await journal(database), await journal(fresh));
  });
}

const ROWS = `
INSERT INTO "auth_users" ("id", "name", "email", "updated_at")
VALUES ('usr_1', 'Ada Lovelace', 'ada@example.com', '2026-01-15 10:00:00.123');
INSERT INTO "saga_definitions" ("name", "display_name", "tags", "updated_at")
VALUES ('OrderSaga', 'Order Saga', NULL, '2026-01-15 10:00:00.000');
INSERT INTO "saga_instances" ("id", "saga_name", "correlation_id", "status", "state", "updated_at")
VALUES ('si_1', 'OrderSaga', 'corr_1', 'bogus_status', '{}', '2026-01-15 10:00:00.000');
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

Deno.test({
  name: 'db adopt keeps the rows of the plugin tables and gives them the current definitions',
  ignore: !ADMIN_URL,
  fn: () =>
    withAdoptDatabase(ADMIN_URL, async (database) => {
      await loadFixture(database);
      await database.run(ROWS);
      const schemas = ['public', ...SPACES];
      const before = await readDefinitions(database, schemas);

      // A row that a check of the space refuses stops the command.
      const refused = await adoptTables(database);
      assertEquals([refused.exitCode, refused.stage], [2, 'preflight_failed']);
      assertEquals(refused.preflight.checkViolations, [{
        space: 'ns_sagas',
        table: 'saga_instances',
        constraint: 'saga_instances_status_check',
        offendingRows: 1,
      }]);
      assertEquals(await readDefinitions(database, schemas), before);
      await database.run([`UPDATE "saga_instances" SET "status" = 'running'`]);

      const declined = await adoptTables(database, {
        yes: false,
        confirm: () => Promise.resolve(false),
      });
      assertEquals([declined.exitCode, declined.stage], [3, 'aborted']);
      assertEquals(await readDefinitions(database, schemas), before);

      const adopted = await adoptTables(database);
      assertEquals(adopted.exitCode, 0);
      assertEquals(adopted.execution?.adoptedSpaces, SPACES);
      await assertEqualsNewInstallation(database);

      const [job] = await database.run([
        `SELECT "id", "topic", "concept", "record" FROM "ns_workers"."job_execution_history"`,
      ]);
      const { record, ...columns } = job as { record: Record<string, unknown> };
      assertEquals(columns, {
        id: '11111111-2222-3333-4444-555555555555',
        topic: 'default',
        concept: 'job',
      });
      assertEquals(record.workerId, 'worker-alpha');
      assertEquals([record.attempt, record.maxAttempts], [2, 3]);
      assertEquals(record.correlationId, 'corr-job-1');
      assertEquals(record.payload, { batch: 7 });
      assertEquals(record.triggeredAt, '2026-01-15T12:00:00.250Z');
      assertEquals(record.archivedAt, '2026-01-15T12:01:00.000Z');

      // Prisma wrote UTC into columns without a time zone.
      const utc = (column: string) =>
        `to_char("${column}" AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS') AS ${column}`;
      assertEquals(
        await database.run([
          `SELECT ${utc('detected_at')}, ${utc('created_at')} FROM "ns_triggers"."trigger_events"`,
        ]),
        [{ detected_at: '2026-01-15T12:34:56.789', created_at: '2026-01-15T12:34:56.789' }],
      );
      assertEquals(
        await database.run([
          `SELECT s."tags" AS saga, j."tags" AS job, t."tags" AS trigger
             FROM "ns_sagas"."saga_definitions" s, "ns_workers"."job_definitions" j,
                  "ns_triggers"."trigger_definitions" t`,
        ]),
        [{ saga: [], job: [], trigger: [] }],
      );

      const again = await adoptTables(database);
      assertEquals(again.exitCode, 0);
      assertEquals(again.execution, {
        target: 'main',
        adoptedSpaces: [],
        skippedSpaces: [...SPACES],
      });
    }),
});

for (const file of ['sagas-first.sql', 'sagas-outbox.sql']) {
  Deno.test({
    name: `db adopt gives the older tables of ${file} the current definitions`,
    ignore: !ADMIN_URL,
    fn: () =>
      withAdoptDatabase(ADMIN_URL, async (database) => {
        await loadFixture(database, join('older', file));
        const adopted = await adoptTables(database);
        assertEquals(adopted.execution?.adoptedSpaces, ['ns_sagas']);
        await assertEqualsNewInstallation(database, ['ns_sagas']);
      }),
  });
}

Deno.test({
  name: 'db adopt keeps an index of a person, and stops when a table is in two places',
  ignore: !ADMIN_URL,
  fn: () =>
    withAdoptDatabase(ADMIN_URL, async (database) => {
      await loadFixture(database);
      await database.run([
        `CREATE INDEX "events by status" ON "trigger_events" ("status")`,
        `CREATE INDEX "worker" ON "job_execution_history" ("status", "worker_id")`,
        `CREATE SCHEMA "ns_auth"`,
        `CREATE TABLE "ns_auth"."auth_users" ("id" text PRIMARY KEY)`,
      ]);
      const twice = await adoptTables(database);
      assertEquals([twice.exitCode, twice.stage], [2, 'preflight_failed']);
      assertEquals(twice.preflight.duplicateTables, [{ space: 'ns_auth', table: 'auth_users' }]);
      await database.run([`DROP SCHEMA "ns_auth" CASCADE`]);

      const adopted = await adoptTables(database);
      assertEquals(adopted.exitCode, 0);
      assertEquals(
        adopted.preflight.spaces.flatMap(({ keptDefinitions }) => keptDefinitions ?? []),
        [{
          table: 'trigger_events',
          definition: 'index "events by status"',
          text: 'CREATE INDEX "events by status" ON trigger_events USING btree (status)',
        }],
      );
      // The history of a job has no column for the worker any more.
      assertEquals(
        adopted.preflight.spaces.flatMap(({ droppedDefinitions }) => droppedDefinitions ?? []),
        [{
          table: 'job_execution_history',
          definition: 'index "worker"',
          text: 'CREATE INDEX worker ON job_execution_history USING btree (status, worker_id)',
        }],
      );
      const indexes = await database.run([
        `SELECT indexname FROM pg_indexes WHERE indexname = 'events by status'`,
      ]);
      assertEquals(indexes.length, 1);
      await database.run([`DROP INDEX "ns_triggers"."events by status"`]);
      await assertEqualsNewInstallation(database);
    }),
});
