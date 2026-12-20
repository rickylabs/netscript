import { strict as assert } from "node:assert";
import { DatabaseSync } from "node:sqlite";
import { connect } from "@tursodatabase/database";
import { drizzle as sqlite } from "drizzle-orm/node-sqlite";
import { integer, sqliteTable, text } from "drizzle-orm/sqlite-core";
import { drizzle as turso } from "drizzle-orm/tursodatabase/database";

const items = sqliteTable("items", {
  id: integer().primaryKey(),
  name: text().notNull(),
});
const ddl = "CREATE TABLE items (id INTEGER PRIMARY KEY, name TEXT NOT NULL)";
const first = { id: 1, name: "first" };
const last = { id: 3, name: "last" };
const discard = { id: 2, name: "discard" };
const stop = new Error("intentional rollback");

// RC.6 commits node:sqlite when the synchronous callback returns. Never await inside it.
function syncRows() {
  const client = new DatabaseSync(":memory:");
  try {
    client.exec(ddl);
    const db = sqlite({ client });
    db.transaction((tx) => {
      tx.insert(items).values(first).run();
      assert.throws(() =>
        tx.transaction((nested) => {
          nested.insert(items).values(discard).run();
          assert.deepEqual(
            nested.select().from(items).orderBy(items.id).all(),
            [first, discard],
          );
          throw stop;
        }), (e) => e === stop);
      tx.insert(items).values(last).run();
    });
    assert.throws(() =>
      db.transaction((tx) => {
        tx.insert(items).values(discard).run();
        assert.deepEqual(tx.select().from(items).orderBy(items.id).all(), [
          first,
          discard,
          last,
        ]);
        throw stop;
      }), (e) => e === stop);
    return db.select().from(items).orderBy(items.id).all();
  } finally {
    client.close();
  }
}

async function asyncRows() {
  const client = await connect(":memory:");
  try {
    await client.exec(ddl);
    const db = turso({ client });
    await db.transaction(async (tx) => {
      await tx.insert(items).values(first);
      await assert.rejects(
        tx.transaction(async (nested) => {
          await nested.insert(items).values(discard);
          assert.deepEqual(
            await nested.select().from(items).orderBy(items.id),
            [first, discard],
          );
          throw stop;
        }),
        (e) => e === stop,
      );
      await tx.insert(items).values(last);
    });
    await assert.rejects(
      db.transaction(async (tx) => {
        await tx.insert(items).values(discard);
        assert.deepEqual(await tx.select().from(items).orderBy(items.id), [
          first,
          discard,
          last,
        ]);
        throw stop;
      }),
      (e) => e === stop,
    );
    return await db.select().from(items).orderBy(items.id);
  } finally {
    await client.close();
  }
}

const rows = { sqlite: syncRows(), turso: await asyncRows() };
for (const result of Object.values(rows)) {
  assert.deepEqual(result, [first, last]);
}
console.log(JSON.stringify(rows));
