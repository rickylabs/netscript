/**
 * Live PostgreSQL proof that a migration error shows the text of a refusal that the migration
 * raises itself, and never the text of a trigger, which can contain values of a row.
 *
 * Active whenever `DRIZZLE_POSTGRES_URL` or `NETSCRIPT_TEST_POSTGRES_URL` is set.
 */
import { assertEquals, assertRejects, assertStringIncludes } from '@std/assert';
import { migrationDigest } from '@netscript/database-drizzle/migrations';
import { createPostgresMigrationStore } from '../src/adapters/migration-store.ts';
import { createTestDatabase } from '../src/testing/mod.ts';

const adminUrl = Deno.env.get('DRIZZLE_POSTGRES_URL')?.trim() ||
  Deno.env.get('NETSCRIPT_TEST_POSTGRES_URL')?.trim() ||
  '';

const SETUP = [
  `CREATE TABLE "public"."notes" ("raise" text, "note" text)`,
  `INSERT INTO "public"."notes" VALUES ('a', 'kept private')`,
  `CREATE FUNCTION "public"."guard"() RETURNS trigger LANGUAGE plpgsql AS $$
   BEGIN RAISE EXCEPTION USING MESSAGE = 'Row: ' || OLD.note, HINT = OLD.note; END $$`,
  `CREATE TRIGGER "guard" BEFORE UPDATE ON "public"."notes"
   FOR EACH ROW EXECUTE FUNCTION "public"."guard"()`,
  // Names that look like the one of a `DO` block.
  `CREATE TYPE "public"."inline_code_block" AS ("note" text)`,
  `CREATE FUNCTION "public"."check_note"("row" "public"."inline_code_block") RETURNS void
   LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'Row: %', "row"."note"; END $$`,
  `CREATE SCHEMA "inline_code_block"`,
  `CREATE FUNCTION "inline_code_block"."check_notes"() RETURNS void LANGUAGE plpgsql AS $$
   BEGIN RAISE EXCEPTION 'Row: %', (SELECT "note" FROM "public"."notes"); END $$`,
];

Deno.test({
  name: 'a migration error shows its own refusal, and never the text of a trigger',
  ignore: !adminUrl,
  async fn() {
    const database = await createTestDatabase({ adminUrl, prefix: 'migration_refusal' });
    try {
      await using store = createPostgresMigrationStore({
        target: 'main',
        connection: database.url,
      });
      const commit = (id: string, statements: readonly string[]): Promise<void> =>
        store.withLock(async (session) => {
          const digest = await migrationDigest(statements.join(';\n'));
          await session.commit({ namespace: 'ns_notes', id, digest, statements });
        });
      await commit('0001_init', SETUP);

      const refusal = await assertRejects(() =>
        commit('0002_refusal', [
          `DO $$ BEGIN RAISE EXCEPTION 'Column "note" differs' USING HINT = 'Drop it'; END $$`,
        ])
      );
      assertStringIncludes(String(refusal), 'Column "note" differs\nDrop it');

      const update = `UPDATE "public"."notes" SET "raise" = 'RAISE'`;
      for (
        const statement of [
          update,
          `-- Do not raise\n${update}`,
          `DO $$ BEGIN ${update}; IF false THEN RAISE EXCEPTION 'other'; END IF; END $$`,
          `DO $$ BEGIN EXECUTE $x$${update}$x$; END $$`,
          `SELECT "inline_code_block"."check_notes"()`,
          `SELECT "public"."check_note"(ROW("note")::"public"."inline_code_block")
             FROM "public"."notes"`,
        ]
      ) {
        const error = await assertRejects(() => commit('0002_update', [statement]), Error);
        assertEquals(error.message, 'db.query.failed', statement);
      }
    } finally {
      await database.drop();
    }
  },
});
