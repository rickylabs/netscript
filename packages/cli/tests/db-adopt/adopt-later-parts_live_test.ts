/**
 * Live tests of `db adopt` with parts of a plugin table that a later migration of the plugin
 * brings, and that a person added before.
 */

import { assertEquals, assertRejects, assertStringIncludes } from '@std/assert';
import { join } from '@std/path';
import { splitPostgresSql } from '@netscript/database-drizzle/migrations';
import {
  PLUGIN_ADOPT_CATALOG,
  type PluginAdoptSpaceSpec,
} from '../../src/kernel/adapters/database/drizzle/plugin-adopt-catalog.ts';
import {
  inspectCatalog,
  ShadowStatementError,
} from '../../src/kernel/adapters/database/adoption/catalog/shadow-schema.ts';
import type { AdoptPrismaDatabaseResult } from '../../src/kernel/application/database/adopt-prisma-database.ts';
import {
  type AdoptTestDatabase,
  readDefinitions,
  withAdoptDatabase,
} from '../support/adopt-workspace.ts';
import {
  ADMIN_URL,
  adoptTables,
  assertEqualsNewInstallation,
  loadFixture,
} from '../support/adopt-plugins.ts';

const SAGAS: readonly PluginAdoptSpaceSpec[] = PLUGIN_ADOPT_CATALOG.filter(({ spaceId }) =>
  spaceId === 'ns_sagas'
);
const FIRST_MIGRATION: readonly PluginAdoptSpaceSpec[] = SAGAS.map((spec) => ({
  ...spec,
  migrations: spec.migrations.slice(0, 1),
}));
/** SQL that 0.0.12 has for the relay recovery. */
const RECOVERY = new URL(
  '../../../database/tests/fixtures/command-store/relay-recovery-migration.sql',
  import.meta.url,
);
const FAILURES = `ADD COLUMN "failure_count" integer DEFAULT 0 NOT NULL`;
const RECOVERY_COLUMNS = `${FAILURES}, ADD COLUMN "recovery_count" integer DEFAULT 0 NOT NULL,
  ADD COLUMN "parked_at" timestamptz(3) DEFAULT NULL, ADD COLUMN "terminal_policy" text,
  ADD COLUMN "notification_at" timestamptz(3),
  ADD COLUMN "notification_attempts" integer DEFAULT 0 NOT NULL`;

const change = (text: string, schema = 'public'): string =>
  `ALTER TABLE "${schema}"."netscript_command_outbox" ${text}`;

const insertMessage = (columns = '', values = ''): string => `
  INSERT INTO "netscript_command_outbox" ("id", "execution_id", "command_name", "command_version",
    "destination", "topic", "payload_json", "dedupe_key", "correlation_id", "available_at"${columns})
  VALUES ('m1', 'e1', 'send', 1, 'workers', 'send', '{}', 'k1', 'c1', now()${values})`;

/** Everything that stops the plan, as one text. */
function readProblems({ preflight }: AdoptPrismaDatabaseResult): string {
  const { blockers, unknownColumns, incompatibleColumns, checkViolations } = preflight;
  return [
    ...blockers.map(({ message }) => message),
    ...unknownColumns.map(({ column }) => `unknown ${column}`),
    ...incompatibleColumns.map(({ column, actualType, expectedType }) =>
      `${column}: ${actualType}, not ${expectedType}`
    ),
    ...checkViolations.map(({ constraint, offendingRows }) => `${constraint}: ${offendingRows}`),
  ].join('\n');
}

/** Expect that the command stops with the reason, and that it wrote nothing. */
async function assertRefused(database: AdoptTestDatabase, reason: string): Promise<void> {
  const schemas = ['public', 'ns_sagas'];
  const before = await readDefinitions(database, schemas);
  const result = await adoptTables(database, { catalog: SAGAS });
  assertStringIncludes(readProblems(result), reason);
  assertEquals([result.exitCode, result.stage], [2, 'preflight_failed']);
  assertEquals(await readDefinitions(database, schemas), before);
}

const REFUSED: readonly (readonly [name: string, sql: readonly string[], reason: string])[] = [
  [
    'a column with another type',
    [change('ADD COLUMN "failure_count" bigint')],
    'failure_count: bigint, not integer DEFAULT 0 NOT NULL',
  ],
  [
    'a check of a person on such a column',
    [change(`${FAILURES}, ADD CONSTRAINT "fc_cap" CHECK ("failure_count" < 100)`)],
    'expected no other constraint, found "fc_cap" CHECK ((failure_count < 100))',
  ],
  [
    'a unique index on such a column',
    [
      change('ADD COLUMN "terminal_policy" text'),
      `CREATE UNIQUE INDEX "one ON USING" ON "netscript_command_outbox" ("terminal_policy")`,
    ],
    'expected no unique index, found "one ON USING"',
  ],
  [
    'a foreign key from such a column to a table of the application',
    [
      'CREATE TABLE "policies" ("name" text PRIMARY KEY)',
      change('ADD COLUMN "terminal_policy" text CONSTRAINT "known" REFERENCES "policies"'),
    ],
    'The foreign key "known" of the table "netscript_command_outbox" points to "policies"',
  ],
  [
    'another index with the name of a later one',
    [`CREATE INDEX "command_outbox_delivery_due" ON "netscript_command_outbox" ("id")`],
    'index "command_outbox_delivery_due": expected',
  ],
  [
    'an index on another table with the name of a later one',
    [`CREATE INDEX "command_outbox_delivery_due" ON "saga_instances" ("id")`],
    'but an index of the table "saga_instances" has this name',
  ],
  [
    'a view with the name of a later index',
    [
      'CREATE SCHEMA "ns_sagas"',
      'CREATE VIEW "ns_sagas"."command_outbox_delivery_due" AS SELECT 1 AS "id"',
    ],
    'The plugin needs the name "command_outbox_delivery_due" for an index',
  ],
  [
    'a sequence of a column with the name of a later index',
    [
      'CREATE SCHEMA "ns_sagas"',
      'CREATE TABLE "ns_sagas"."visits" ("id" serial)',
      'ALTER SEQUENCE "ns_sagas"."visits_id_seq" RENAME TO "command_outbox_delivery_due"',
    ],
    'The plugin needs the name "command_outbox_delivery_due" for an index',
  ],
  [
    'an index whose build did not finish',
    [
      `CREATE INDEX "command_outbox_delivery_due" ON "netscript_command_outbox" ("id")`,
      `UPDATE pg_index SET indisvalid = false
        WHERE indexrelid = '"command_outbox_delivery_due"'::regclass`,
    ],
    'The build of the index "command_outbox_delivery_due" did not finish.',
  ],
  [
    'a row that a later check does not allow',
    [change(FAILURES), insertMessage(', "failure_count"', ', -1')],
    'netscript_command_outbox_failure_count_check: 1',
  ],
  [
    'a row that breaks a later check together with a column that is not there yet',
    [
      change('ADD COLUMN "terminal_policy" text'),
      insertMessage(', "terminal_policy"', `, 'drop'`),
    ],
    'command_outbox_recovery_v1: 1',
  ],
  [
    'an empty cell under a rule that nobody checked',
    [
      change('ADD COLUMN "failure_count" integer DEFAULT 0'),
      insertMessage(', "failure_count"', ', NULL'),
      change('ADD CONSTRAINT "fc_filled" NOT NULL "failure_count" NOT VALID'),
    ],
    'failure_count: integer DEFAULT 0, not integer DEFAULT 0 NOT NULL',
  ],
];

Deno.test({
  name: 'db adopt stops before the first change when a part of a later migration differs',
  ignore: !ADMIN_URL,
  fn: (t) =>
    withAdoptDatabase(ADMIN_URL, async (original) => {
      await loadFixture(original, join('older', 'sagas-outbox.sql'));
      for (const [name, statements, reason] of REFUSED) {
        await t.step(name, () =>
          withAdoptDatabase(ADMIN_URL, async (database) => {
            await database.run(statements);
            await assertRefused(database, reason);
          }, original));
      }
      await t.step('parts of a person in a space that is adopted already', () =>
        withAdoptDatabase(ADMIN_URL, async (database) => {
          assertEquals((await adoptTables(database, { catalog: FIRST_MIGRATION })).exitCode, 0);
          const cap = `ADD COLUMN "base" integer DEFAULT 1,
            ADD COLUMN "cap" integer GENERATED ALWAYS AS ("base" * 2) STORED,
            ADD CONSTRAINT "fc_cap" CHECK ("failure_count" < "cap")`;
          await database.run([
            'CREATE TABLE "public"."policies" ("a" text, "b" integer, PRIMARY KEY ("a", "b"))',
            change(
              `${FAILURES}, ADD COLUMN "a) REFERENCES b" text, ADD CONSTRAINT "known"
                FOREIGN KEY ("a) REFERENCES b", "failure_count") REFERENCES "public"."policies"`,
              'ns_sagas',
            ),
          ]);
          await assertRefused(database, 'The foreign key "known"');
          await database.run([
            change('DROP COLUMN "a) REFERENCES b"', 'ns_sagas'),
            change(cap, 'ns_sagas'),
          ]);
          await assertRefused(database, 'expected no other constraint, found "fc_cap"');
          await database.run([change('DROP COLUMN "cap", DROP COLUMN "base"', 'ns_sagas')]);
          assertEquals((await adoptTables(database, { catalog: SAGAS })).exitCode, 0);
          await assertEqualsNewInstallation(database, { spaces: ['ns_sagas'] });
        }, original));
    }),
});

Deno.test({
  name: 'the dry run stops at every exception of a migration',
  ignore: !ADMIN_URL,
  fn: () =>
    withAdoptDatabase(
      ADMIN_URL,
      (database) =>
        inspectCatalog({ target: 'postgres', ownerUrl: database.url }, async (inspector) => {
          const shadow = await inspector.shadow();
          for (
            const [text, message] of [
              [`it''s\nnot $ns_adopt$`, `it's\nnot $ns_adopt$`],
              ['', 'This statement stops itself: DO $x$'],
            ]
          ) {
            const block = `DO $x$ BEGIN RAISE EXCEPTION '${text}'; END $x$`;
            await assertRejects(() => shadow.run([block]), ShadowStatementError, message);
          }
        }),
    ),
});

Deno.test({
  name: 'db adopt takes over equal parts of a later migration with their values',
  ignore: !ADMIN_URL,
  fn: async (t) => {
    const recovery = splitPostgresSql(await Deno.readTextFile(RECOVERY));
    await withAdoptDatabase(ADMIN_URL, async (original) => {
      await loadFixture(original, join('older', 'sagas-outbox.sql'));
      for (
        const [name, statements] of [
          ['the relay recovery of 0.0.12', recovery],
          ['only its columns', [change(RECOVERY_COLUMNS)]],
        ] as const
      ) {
        await t.step(name, () =>
          withAdoptDatabase(ADMIN_URL, async (database) => {
            await database.run(statements);
            await database.run([insertMessage(', "failure_count", "parked_at"', `, 3, now()`)]);
            const adopted = await adoptTables(database, { catalog: SAGAS });
            assertEquals([readProblems(adopted), adopted.exitCode], ['', 0]);
            assertEquals(
              await database.run([`
                SELECT "failure_count", "parked_at" IS NOT NULL AS parked
                  FROM "ns_sagas"."netscript_command_outbox"`]),
              [{ failure_count: 3, parked: true }],
            );
            // `DEFAULT NULL` is the same as no default, and stays.
            await database.run([change('ALTER COLUMN "parked_at" DROP DEFAULT', 'ns_sagas')]);
            await assertEqualsNewInstallation(database, { spaces: ['ns_sagas'] });
          }, original));
      }
      await t.step(
        'a foreign key to a column that only has the name of a later one',
        () =>
          withAdoptDatabase(ADMIN_URL, async (database) => {
            await database.run([
              'CREATE TABLE "policies" ("failure_count" text PRIMARY KEY)',
              change('ADD CONSTRAINT "known" FOREIGN KEY ("id") REFERENCES "policies"'),
            ]);
            const adopted = await adoptTables(database, { catalog: SAGAS });
            assertEquals([readProblems(adopted), adopted.exitCode], ['', 0]);
          }, original),
      );
    });
  },
});
