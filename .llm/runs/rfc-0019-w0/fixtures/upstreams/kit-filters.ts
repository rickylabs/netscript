import { strict as assert } from "node:assert";
import { createPool } from "drizzle-orm/postgres";
import { cluster } from "../postgres.ts";

// Both pushes target the disposable cluster. Install the schemas beside Kit so
// a missing module in a temporary directory cannot impersonate a SQL failure.
const decoder = new TextDecoder();
const node = await new Deno.Command("node", { args: ["--version"] }).output();
assert(node.success);
const result = await cluster(async (url) => {
  const conn = url("postgres");
  const db = createPool({ url: conn, max: 1 });
  try {
    await db.query(
      "CREATE TYPE public.priority_level AS ENUM ('high','normal')",
    );
    await db.query(
      "CREATE TABLE public.other_entry (id int, p public.priority_level)",
    );
    await db.query("CREATE SCHEMA isolated");
    const push = async (separate: boolean) => {
      const schema = separate ? "isolated" : "public";
      const file = schema + ".ts";
      const declaration = separate
        ? 'export const space = pgSchema("isolated"); export const docs = space.table'
        : "export const docs = pgTable";
      await Deno.writeTextFile(
        file,
        'import {pgSchema,pgTable,integer} from "drizzle-orm/pg-core";\n' +
          declaration + '("docs", {id:integer().primaryKey()});\n',
        { createNew: true },
      );
      const filters = separate
        ? ["--schemaFilter=isolated"]
        : ["--tablesFilter=docs", "--schemaFilter=public"];
      const response = await new Deno.Command("node", {
        args: [
          "node_modules/drizzle-kit/bin.js",
          "push",
          "--dialect=postgresql",
          "--schema=./" + file,
          "--url=" + conn,
          ...filters,
          "--output=json",
          "--force",
        ],
      }).output();
      // Never include the URL, arbitrary SQL, or driver diagnostics in public evidence.
      const output = JSON.parse(decoder.decode(response.stdout));
      if (separate) {
        assert(response.success && output.status === "ok");
      } else {
        assert(response.code === 1 && output.status === "error");
        assert(output.error.code === "query_error");
        assert(output.error.sql === 'DROP TYPE "priority_level";');
        assert(
          decoder.decode(response.stderr).includes(
            "other objects depend on it",
          ),
        );
      }
      const state = await db.query(
        "SELECT to_regclass('" + schema + ".docs') IS NOT NULL, " +
          "to_regclass('public.other_entry') IS NOT NULL, " +
          "to_regtype('public.priority_level') IS NOT NULL, " +
          "to_regclass('public.docs') IS NOT NULL",
      );
      assert.deepEqual(state.rows, [[true, true, true, !separate]]);
      return {
        filters,
        exit: response.code,
        attemptedDrop: !separate,
        targetExists: state.rows[0][0],
        siblingExists: state.rows[0][1],
        enumExists: state.rows[0][2],
        publicDocs: state.rows[0][3],
      };
    };
    // Prove the scoped push creates no public table before testing the unsafe filter.
    return [await push(true), await push(false)];
  } finally {
    await db.end();
  }
});
console.log(
  JSON.stringify({ node: decoder.decode(node.stdout).trim(), result }),
);
