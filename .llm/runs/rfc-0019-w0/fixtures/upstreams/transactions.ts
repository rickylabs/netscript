import { strict as assert } from "node:assert";
import { createPool, drizzle } from "drizzle-orm/postgres";
import { sql } from "drizzle-orm";
import { cluster } from "../postgres.ts";

// Count backend ReadyForQuery frames across arbitrary stream boundaries. They measure
// protocol synchronization, not TCP packet counts or wall-clock network latency.
function frames(onData: () => void) {
  let bytes = new Uint8Array(0), ready = 0;
  return {
    count: () => ready,
    transform: new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, out) {
        onData();
        const next = new Uint8Array(bytes.length + chunk.length);
        next.set(bytes);
        next.set(chunk, bytes.length);
        bytes = next;
        while (bytes.length >= 5) {
          const length = 1 +
            new DataView(bytes.buffer, bytes.byteOffset).getUint32(1);
          assert(length >= 5 && length < 1_000_000);
          if (bytes.length < length) break;
          if (bytes[0] === 90) ready++;
          bytes = bytes.subarray(length);
        }
        out.enqueue(chunk);
      },
    }),
  };
}
await cluster(async (url) => {
  const target = new URL(url("postgres"));
  const upstreamPort = Number(target.port);
  const listener = Deno.listen({ hostname: "127.0.0.1", port: 0 });
  let sending = false, bursts = 0, done = false;
  const wire = frames(() => {
    sending = false;
  });
  const frontend = new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, out) {
      if (!sending) bursts++;
      sending = true;
      out.enqueue(chunk);
    },
  });
  const forwarding = (async () => {
    const client = await listener.accept();
    const backend = await Deno.connect({
      hostname: "127.0.0.1",
      port: upstreamPort,
    });
    await Promise.all([
      client.readable.pipeThrough(frontend).pipeTo(backend.writable),
      backend.readable.pipeThrough(wire.transform).pipeTo(client.writable),
    ]);
  })().catch((e) => {
    if (!done || !(e instanceof Deno.errors.Interrupted)) throw e;
  });
  const statements: string[] = [];
  target.port = String(listener.addr.port);
  const pool = createPool({
    url: target.href,
    max: 1,
    plugins: [{
      name: "statement-counter",
      onQueryStart(info) {
        statements.push(info.sql.split(" ")[0].toUpperCase());
      },
    }],
  });
  const db = drizzle({ client: pool });
  try {
    await pool.query("CREATE TEMP TABLE attempts(id int primary key)");
    const cases = [];
    for (const mode of ["raw", "qb", "guarded", "pipelined"]) {
      const before = wire.count(), sent = bursts;
      statements.length = 0;
      if (mode === "raw") {
        await pool.query("SELECT 1");
        await pool.query("SELECT 2");
      }
      if (mode === "qb") {
        await db.execute(sql`SELECT 1`);
        await db.execute(sql`SELECT 2`);
      }
      if (mode === "guarded") {
        await db.transaction(async (tx) => {
          await tx.execute(sql`SET LOCAL ROLE netscript_app_tenant`);
          await tx.execute(
            sql`SELECT set_config('netscript.tenant_id','A',true)`,
          );
          await tx.execute(sql`SELECT 1`);
          await tx.execute(sql`SELECT 2`);
        });
      }
      if (mode === "pipelined") {
        assert(
          (await pool.pipeline([
            pool.query("SELECT 1"),
            pool.query("SELECT 2"),
          ])).every((x) => x.status === "fulfilled"),
        );
      }
      cases.push({
        mode,
        sendBursts: bursts - sent,
        statements: [...statements],
        readyForQuery: wire.count() - before,
      });
    }
    const failures = [];
    for (const api of ["pool", "orm"]) {
      for (const code of ["40001", "40P01", "23505"]) {
        let attempts = 0, depth = -1;
        const raise =
          `DO $$ BEGIN RAISE EXCEPTION 'controlled' USING ERRCODE='${code}'; END $$`;
        await assert.rejects(
          api === "orm"
            ? db.transaction(async (tx) => {
              attempts++;
              await tx.execute(sql`INSERT INTO attempts VALUES (1)`);
              await tx.execute(sql.raw(raise));
            })
            : pool.transaction(async (tx) => {
              attempts++;
              await tx.query("INSERT INTO attempts VALUES (1)");
              await tx.query(raise);
            }),
          (e: unknown) => {
            for (
              let cause = e;
              cause instanceof Error && depth < 4;
              cause = cause.cause
            ) {
              depth++;
              if ("code" in cause && cause.code === code) {
                return true;
              }
            }
            return false;
          },
        );
        assert.equal(attempts, 1);
        const remaining =
          (await pool.query("SELECT * FROM attempts")).rows.length;
        assert.equal(remaining, 0);
        failures.push({ api, code, attempts, depth, remaining });
      }
    }
    console.log(JSON.stringify({ cases, failures }));
  } finally {
    done = true;
    await pool.end();
    listener.close();
    await forwarding;
  }
});
