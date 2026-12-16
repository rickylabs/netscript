import { strict as assert } from "node:assert";
import { createPool, drizzle } from "drizzle-orm/postgres";
import { replicate } from "drizzle-orm/postgres/cdc";
import { integer, pgTable, text } from "drizzle-orm/pg-core";
import { pulse } from "drizzle-pulse";
import { createRuntime } from "drizzle-pulse/embedded";
import { createPulseRegistry } from "drizzle-pulse/server";
import { createPulseHonoRouter } from "drizzle-pulse/server/hono";
import { z } from "zod";
import { cluster } from "../postgres.ts";
import * as kit from "drizzle-kit/cli";

async function within<T>(work: Promise<T>) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      work,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error("WAL deadline")), 10000);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}
const kitExports = Object.keys(kit).sort();
for (const name of ["pull", "push", "generate", "exportSql", "check", "up"]) {
  assert(kitExports.includes(name));
}
const routes = createPulseHonoRouter(
  {} as Parameters<typeof createPulseHonoRouter>[0],
).routes.map((r) => [r.method, r.path]);
assert.deepEqual(routes, [["POST", "/subscribe"], ["POST", "/pull"], [
  "POST",
  "/load-more",
]]);
const entries = pgTable("entries", {
  id: integer().primaryKey(),
  tenant: text().notNull(),
});
const byTenant = pulse(entries).args(z.object({ tenant: z.string() })).query(
  (ctx) => ctx.query({ tenant: ctx.args.tenant }),
);
const registry = createPulseRegistry({ byTenant });
assert.deepEqual(
  registry.resolve("byTenant", { tenant: "a" }, { userId: null }).where,
  { tenant: "a" },
);
assert.throws(() =>
  registry.resolve("byTenant", { tenant: 42 }, { userId: null })
);
const broken = pulse(entries).args(
  {
    "~standard": {
      version: 1,
      vendor: "w0",
      validate: (x: unknown) => ({ value: x }),
    },
  } as never,
).query((ctx) => ctx.query({ tenant: "a" }));
assert.throws(
  () => createPulseRegistry({ broken }).resolve("broken", {}, { userId: null }),
  /parse/,
);
await cluster(async (url) => {
  const pool = createPool({ url: url("postgres"), max: 2 });
  try {
    await pool.query(
      "CREATE TABLE entries (id integer primary key,tenant text NOT NULL)",
    );
    await pool.query("ALTER TABLE entries REPLICA IDENTITY FULL");
    await pool.query("CREATE PUBLICATION w0 FOR TABLE entries");
    const received = Promise.withResolvers<string[]>();
    const handle = replicate({
      url: url("postgres"),
      slot: "temporary",
      publications: ["w0"],
      onTransaction: (batch) => {
        received.resolve(batch.events.map((e) => e.kind));
      },
      onFatalError: (e) => received.reject(e),
    });
    let wal;
    try {
      await within(handle.ready);
      await pool.transaction(async (tx) => {
        await tx.query("INSERT INTO entries VALUES (1,'a')");
        await tx.query("UPDATE entries SET tenant='b' WHERE id=1");
        await tx.query("DELETE FROM entries WHERE id=1");
      });
      wal = await within(received.promise);
      assert.deepEqual(wal, ["relation", "insert", "update", "delete"]);
    } finally {
      await handle.stop();
    }
    await pool.query("DROP PUBLICATION w0");
    const rt = createRuntime({
      databaseUrl: url("postgres"),
      sourceDb: drizzle({ client: pool }),
      queries: { byTenant },
    });
    const done = Promise.withResolvers<void>();
    try {
      await within(rt.start());
      const col = await within(rt.client.byTenant({ tenant: "a" }));
      try {
        const off = col.onChange(() => done.resolve());
        await pool.query("INSERT INTO entries VALUES (2,'a'),(3,'b')");
        await within(done.promise);
        off();
        assert.deepEqual(JSON.parse(JSON.stringify(col.list())), [{
          id: 2,
          tenant: "a",
        }]);
      } finally {
        col.dispose();
      }
    } finally {
      await rt.stop();
    }
    console.log(
      JSON.stringify({
        kitExports,
        routes,
        wal,
        requiresParse: true,
        embedded: [2],
      }),
    );
  } finally {
    await pool.end();
  }
});
