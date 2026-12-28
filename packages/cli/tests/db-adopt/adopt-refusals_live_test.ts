/**
 * Live PostgreSQL proof that `netscript db adopt` stops before its first change when it cannot keep
 * a value or a definition. Each case runs in its own copy of a 0.0.x database with rows.
 *
 * Active when `DRIZZLE_POSTGRES_URL` is set.
 */
import { assertEquals, assertMatch } from '@std/assert';
import { migrationDigest } from '@netscript/database-drizzle/migrations';
import {
  PLUGIN_ADOPT_CATALOG,
  type PluginAdoptSpaceSpec,
} from '../../src/kernel/adapters/database/drizzle/plugin-adopt-catalog.ts';
import {
  ADMIN_URL,
  adoptTables,
  loadFixture,
  PLUGIN_ROWS,
  readRows,
  SPACES,
} from '../support/adopt-plugins.ts';
import {
  type AdoptTestDatabase,
  readDefinitions,
  withAdoptDatabase,
} from '../support/adopt-workspace.ts';

interface Refusal {
  readonly name: string;
  /** Statements that give the database something that the space cannot take. */
  readonly change?: readonly string[];
  readonly catalog?: readonly PluginAdoptSpaceSpec[];
  /** Text of the database URL after the name of the database. */
  readonly urlQuery?: string;
  /** Findings of the report as JSON. */
  readonly reason: RegExp;
}

async function readState(database: AdoptTestDatabase) {
  return {
    definitions: await readDefinitions(database, ['public', ...SPACES]),
    rows: await readRows(database),
  };
}

/** Run each case, and prove that no row and no definition changed. */
async function assertRefusals(test: Deno.TestContext, cases: readonly Refusal[]): Promise<void> {
  await withAdoptDatabase(ADMIN_URL, async (original) => {
    await loadFixture(original);
    await original.run(PLUGIN_ROWS);
    for (const { name, change = [], catalog, urlQuery = '', reason } of cases) {
      await test.step(name, () =>
        withAdoptDatabase(ADMIN_URL, async (database) => {
          await database.run(change);
          const before = await readState(database);
          const result = await adoptTables({ url: database.url + urlQuery }, { catalog })
            .catch((error: unknown) => String(error));
          assertEquals(await readState(database), before);
          if (typeof result === 'string') throw new Error(result);
          assertEquals([result.exitCode, result.stage], [2, 'preflight_failed']);
          const { spaces: _, eventTriggers: __, lockNotice: ___, ...findings } = result.preflight;
          assertMatch(JSON.stringify(findings), reason);
        }, original));
    }
  });
}

Deno.test({
  name: 'db adopt refuses a column whose values the space would lose',
  ignore: !ADMIN_URL,
  fn: (test) =>
    assertRefusals(test, [{
      name: 'a generated column',
      change: [
        `ALTER TABLE "job_definitions" DROP COLUMN "description"`,
        `ALTER TABLE "job_definitions"
           ADD COLUMN "description" text GENERATED ALWAYS AS ("name" || '!') STORED`,
      ],
      reason:
        /"table":"job_definitions","column":"description","actualType":"text GENERATED ALWAYS AS .*STORED","expectedType":"text"/,
    }, {
      name: 'an identity column',
      change: [
        `ALTER TABLE "saga_runtime_transition"
           ALTER COLUMN "version" ADD GENERATED ALWAYS AS IDENTITY`,
      ],
      reason:
        /"table":"saga_runtime_transition","column":"version","actualType":"integer GENERATED ALWAYS AS IDENTITY.*","expectedType":"integer"/,
    }, {
      name: 'a time with more digits',
      change: [
        `ALTER TABLE "auth_users" ALTER COLUMN "created_at" TYPE timestamp(6)`,
        `UPDATE "auth_users" SET "created_at" = '2026-01-15 10:00:00.123456'`,
      ],
      reason: /"column":"created_at","actualType":"timestamp\(6\) without time zone"/,
    }, {
      name: 'a history column with another type',
      change: [
        `ALTER TABLE "job_execution_history" ALTER COLUMN "archived_at" TYPE timestamp(6)`,
        `UPDATE "job_execution_history" SET "archived_at" = '2026-01-15 12:01:00.123456'`,
      ],
      reason: /"column":"archived_at","actualType":"timestamp\(6\) without time zone"/,
    }, {
      name: 'history columns next to a record with other values',
      change: [
        `ALTER TABLE "job_execution_history" ADD COLUMN "record" jsonb NOT NULL DEFAULT '{}'`,
      ],
      reason: /"unknownColumns":\[.*"table":"job_execution_history","column":"worker_id"/,
    }]),
});

Deno.test({
  name: 'db adopt refuses rows that a rule of the space does not allow',
  ignore: !ADMIN_URL,
  fn: (test) =>
    assertRefusals(test, [{
      name: 'a row without its parent',
      change: [
        `ALTER TABLE "task_definitions" DROP CONSTRAINT "task_definitions_job_id_fkey"`,
        `INSERT INTO "task_definitions" ("id", "name", "type", "entrypoint", "updated_at", "job_id")
         VALUES ('t1', 'T', 'deno', 'mod.ts', now(), 'export-job'),
                ('t2', 'T', 'deno', 'mod.ts', now(), 'gone')`,
      ],
      reason:
        /"table":"task_definitions","constraint":"task_definitions_job_id_fkey","offendingRows":1/,
    }, {
      name: 'two rows with the same key',
      change: [
        `DROP INDEX "auth_accounts_provider_id_account_id_key"`,
        `INSERT INTO "auth_accounts" ("id", "account_id", "provider_id", "user_id", "updated_at")
         VALUES ('a1', 'ada', 'github', 'usr_1', now()), ('a2', 'ada', 'github', 'usr_1', now())`,
      ],
      reason:
        /"table":"auth_accounts","constraint":"auth_accounts_provider_account","offendingRows":1/,
    }, {
      name: 'an empty cell',
      change: [
        `ALTER TABLE "auth_users" ALTER COLUMN "email" DROP NOT NULL`,
        `UPDATE "auth_users" SET "email" = NULL`,
      ],
      reason: /"table":"auth_users","constraint":"NOT NULL \\"email\\"","offendingRows":1/,
    }, {
      name: 'two rows for a key of a later migration',
      catalog: withAuthMigration(
        `CREATE UNIQUE INDEX "one_name" ON "ns_auth"."auth_users" ("name");`,
      ),
      change: [
        `INSERT INTO "auth_users" ("id", "name", "email", "updated_at")
         SELECT 'usr_2', "name", 'other@example.com', "updated_at" FROM "auth_users"`,
      ],
      reason: /"table":"auth_users","constraint":"one_name","offendingRows":1/,
    }]),
});

/** The space `ns_auth` with one more migration. */
function withAuthMigration(sql: string): readonly PluginAdoptSpaceSpec[] {
  return PLUGIN_ADOPT_CATALOG.map((spec) =>
    spec.spaceId === 'ns_auth'
      ? { ...spec, migrations: [...spec.migrations, { id: '0002_more', sql }] }
      : spec
  );
}

const authDigest = await migrationDigest(PLUGIN_ADOPT_CATALOG[0].migrations[0].sql);
const journal = (rows: string): readonly string[] => [
  `CREATE SCHEMA "ns_auth"`,
  `CREATE TABLE "ns_auth"."__ns_migrations" (seq bigserial PRIMARY KEY, id text NOT NULL UNIQUE,
     digest text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now())`,
  `INSERT INTO "ns_auth"."__ns_migrations" (id, digest) VALUES ${rows}`,
];

Deno.test({
  name: 'db adopt refuses what PostgreSQL would stop at, and names it',
  ignore: !ADMIN_URL,
  fn: (test) =>
    assertRefusals(test, [{
      name: 'a view of a column that gets another type',
      change: [`CREATE VIEW "recent users" AS SELECT "id", "created_at" FROM "auth_users"`],
      reason: /"table":"auth_users","message":"The view \\"recent users\\" uses a part of this/,
    }, {
      name: 'a foreign key of an application table to such a column',
      change: [
        `CREATE TABLE "audit" ("run" uuid REFERENCES "job_execution_history" ("id"))`,
      ],
      reason:
        /"table":"job_execution_history","message":"The constraint audit_run_fkey on table audit/,
    }, {
      name: 'a migration that must run outside a transaction',
      catalog: withAuthMigration(
        `-- @netscript-no-transaction\nCREATE INDEX CONCURRENTLY "late" ON "ns_auth"."auth_users" ("name");`,
      ),
      reason: /"message":"The migration \\"0002_more\\" must run outside a transaction/,
    }, {
      name: 'a database URL with another PostgreSQL schema',
      urlQuery: '?schema=sales',
      reason: /The database URL names the PostgreSQL schema \\"sales\\"/,
    }, {
      name: 'a journal with another version of a migration',
      change: journal(`('0001_init', '${'0'.repeat(64)}')`),
      reason: /"space":"ns_auth","message":"The space has another version of the migration/,
    }, {
      name: 'a journal with a migration that the CLI does not know',
      change: journal(`('0001_init', '${authDigest}'), ('0009_later', '${'0'.repeat(64)}')`),
      reason: /"space":"ns_auth","message":"The space has the migration \\"0009_later\\"/,
    }]),
});

Deno.test({
  name: 'db adopt names the privilege that the user of the database URL needs',
  ignore: !ADMIN_URL,
  fn: () =>
    withAdoptDatabase(ADMIN_URL, async (database) => {
      await loadFixture(database);
      const role = `adopt_${crypto.randomUUID().slice(0, 8)}`;
      await database.run([
        `CREATE ROLE "${role}" LOGIN PASSWORD '${role}'`,
        `GRANT ALL ON ALL TABLES IN SCHEMA public TO "${role}"`,
      ]);
      try {
        const before = await readState(database);
        const url = new URL(database.url);
        url.username = url.password = role;
        const { exitCode, preflight } = await adoptTables({ url: url.href });
        assertEquals(exitCode, 2);
        const name = url.pathname.slice(1);
        assertEquals(
          preflight.blockers,
          SPACES.map((space) => ({
            space,
            message: `The user "${role}" needs the CREATE privilege on the database "${name}", ` +
              'because the command creates PostgreSQL schemas.',
          })),
        );
        assertEquals(await readState(database), before);
      } finally {
        await database.run([`DROP OWNED BY "${role}"`, `DROP ROLE "${role}"`]);
      }
    }),
});

Deno.test({
  name: 'db adopt names the event triggers that run for its statements',
  ignore: !ADMIN_URL,
  fn: () =>
    withAdoptDatabase(ADMIN_URL, async (database) => {
      await loadFixture(database);
      await database.run([
        `CREATE FUNCTION watch_ddl() RETURNS event_trigger LANGUAGE plpgsql AS 'BEGIN END'`,
        `CREATE EVENT TRIGGER "watch" ON ddl_command_end EXECUTE FUNCTION watch_ddl()`,
        `CREATE EVENT TRIGGER "off" ON ddl_command_end EXECUTE FUNCTION watch_ddl()`,
        `ALTER EVENT TRIGGER "off" DISABLE`,
      ]);
      const expected = [{ name: 'watch', event: 'ddl_command_end', function: 'watch_ddl' }];
      const dry = await adoptTables(database, { dryRun: true });
      assertEquals([dry.exitCode, dry.stage], [0, 'dry_run']);
      assertEquals(dry.preflight.eventTriggers, expected);
      let confirmed: unknown;
      const adopted = await adoptTables(database, {
        yes: false,
        confirm: ({ eventTriggers }) => {
          confirmed = eventTriggers;
          return Promise.resolve(true);
        },
      });
      assertEquals(adopted.exitCode, 0);
      assertEquals(confirmed, expected);
    }),
});
