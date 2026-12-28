/**
 * Live PostgreSQL proof of what `netscript db adopt` does with the tables of the first-party plugins.
 * The 0.0.x tables come from the SQL that Prisma generates from the files of the plugins.
 *
 * Active when `DRIZZLE_POSTGRES_URL` is set.
 */
import { assertEquals, assertStringIncludes } from '@std/assert';
import { join } from '@std/path';
import { splitPostgresSql } from '@netscript/database-drizzle/migrations';
import {
  ADMIN_URL,
  adoptTables,
  assertEqualsNewInstallation,
  loadFixture,
  PLUGIN_ROWS,
  SPACES,
} from '../support/adopt-plugins.ts';
import { readDefinitions, withAdoptDatabase } from '../support/adopt-workspace.ts';

Deno.test({
  name: 'db adopt keeps the rows of the plugin tables and gives them the current definitions',
  ignore: !ADMIN_URL,
  fn: () =>
    withAdoptDatabase(ADMIN_URL, async (database) => {
      await loadFixture(database);
      await database.run([
        ...splitPostgresSql(PLUGIN_ROWS),
        `UPDATE "saga_instances" SET "status" = 'bogus_status'`,
      ]);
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
      assertStringIncludes(
        adopted.preflight.lockNotice,
        'ns_auth writes whole tables and their indexes again, for a new column or column type: ' +
          '"auth_accounts", "auth_sessions", "auth_users", "auth_verifications"\n',
      );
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
        await assertEqualsNewInstallation(database, { spaces: ['ns_sagas'] });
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

Deno.test({
  name:
    'db adopt takes over a column that a later migration brings, and stops when it is different',
  ignore: !ADMIN_URL,
  fn: () =>
    withAdoptDatabase(ADMIN_URL, async (database) => {
      await loadFixture(database);
      await database.run([
        ...splitPostgresSql(PLUGIN_ROWS),
        `ALTER TABLE "netscript_command_outbox" ADD COLUMN "failure_count" bigint`,
      ]);
      const schemas = ['public', ...SPACES];
      const before = await readDefinitions(database, schemas);
      const different = await adoptTables(database);
      assertEquals([different.exitCode, different.stage], [2, 'preflight_failed']);
      assertEquals(different.preflight?.incompatibleColumns, [{
        space: 'ns_sagas',
        table: 'netscript_command_outbox',
        column: 'failure_count',
        actualType: 'bigint',
        expectedType: 'integer DEFAULT 0 NOT NULL',
      }]);
      assertEquals(await readDefinitions(database, schemas), before);

      await database.run([
        `ALTER TABLE "netscript_command_outbox" DROP COLUMN "failure_count"`,
        `ALTER TABLE "netscript_command_outbox" ADD COLUMN "failure_count" integer DEFAULT 0 NOT NULL`,
      ]);
      const equal = await adoptTables(database);
      assertEquals([equal.exitCode, equal.execution?.adoptedSpaces], [0, SPACES]);
      await assertEqualsNewInstallation(database);
    }),
});
