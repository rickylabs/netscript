import { readFileSync } from "node:fs";
import { argv, env } from "node:process";
import { strict as assert } from "node:assert";
import { int, mssqlTable } from "drizzle-orm/mssql-core";
import { drizzle } from "drizzle-orm/node-mssql";
import { defineRelations, eq, gt, sql } from "drizzle-orm";

const authors = mssqlTable("w0_authors", { id: int().primaryKey() });
const posts = mssqlTable("w0_posts", {
  id: int().primaryKey(),
  author: int().notNull(),
});
const relations = defineRelations({ authors, posts }, (r) => ({
  authors: { posts: r.many.posts({ from: r.authors.id, to: r.posts.author }) },
}));
const query = {
  where: { id: { gt: 1 } },
  orderBy: { id: "asc" },
  with: { posts: { orderBy: { id: "asc" } } },
} as const;
const preview = argv.includes("--compile-only");
const connection = env.W0_MSSQL_URL;
if (!preview && (!connection || new URL(connection).hostname !== "127.0.0.1")) {
  throw new Error("Disposable SQL Server 2022 loopback URL required");
}
const db = preview
  ? drizzle.mock({ relations })
  : drizzle({ connection: connection!, relations });
const many = db.query.authors.findMany({ ...query, limit: 1, offset: 1 });
const first = db.query.authors.findFirst(query);
const join = db.select({ id: authors.id, post: posts.id }).from(authors)
  .innerJoin(posts, eq(authors.id, posts.author)).where(gt(authors.id, 1))
  .orderBy(authors.id, posts.id);
if (preview) {
  console.log(
    JSON.stringify({
      mode: "compile-only",
      statements: [join.toSQL(), many.toSQL(), first.toSQL()],
    }),
  );
} else {
  try {
    const result = await db.transaction(async (tx) => {
      await tx.execute(
        sql.raw(
          "IF CAST(SERVERPROPERTY('ProductMajorVersion') AS int) <> 16 THROW 50001, 'SQL Server 2022 required', 1;",
        ),
      );
      await tx.execute(sql.raw(readFileSync("./relations.sql", "utf8")));
      const ref = await tx.select({ id: authors.id, post: posts.id }).from(
        authors,
      ).innerJoin(posts, eq(authors.id, posts.author)).where(gt(authors.id, 1))
        .orderBy(authors.id, posts.id);
      assert.deepEqual(ref, [{ id: 2, post: 21 }, { id: 3, post: 31 }, {
        id: 3,
        post: 32,
      }, { id: 4, post: 41 }]);
      const nested = (id: number) => ({
        id,
        posts: ref.filter((r) => r.id === id).map((r) => ({
          author: id,
          id: r.post,
        })),
      });
      const page = await tx.query.authors.findMany({
        ...query,
        limit: 1,
        offset: 1,
      });
      const head = await tx.query.authors.findFirst(query);
      assert.deepEqual(page, [nested(3)]);
      assert.deepEqual(head, nested(2));
      await tx.execute(sql.raw("DROP TABLE w0_posts; DROP TABLE w0_authors;"));
      return { mode: "sql-server-2022", page, head, ref };
    });
    console.log(JSON.stringify(result));
  } finally {
    if (typeof db.$client !== "string") {
      await (await db.$client.$instance()).close();
    }
  }
}
