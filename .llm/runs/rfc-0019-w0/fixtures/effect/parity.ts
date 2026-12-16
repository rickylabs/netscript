import { otel } from "drizzle-orm/postgres/client/telemetry";
import { strict as assert } from "node:assert";
import {
  BasicTracerProvider,
  InMemorySpanExporter,
  SimpleSpanProcessor,
} from "@opentelemetry/sdk-trace-base";
import { SpanKind } from "@opentelemetry/api";
import { createPool, drizzle } from "drizzle-orm/postgres";
import { makeWithDefaults } from "drizzle-orm/effect-postgres";
import { integer, pgSchema, text } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { Cause, Effect, Exit, ManagedRuntime, Redacted } from "effect";
import * as Pg from "@effect/sql-pg/PgClient";
import { cluster } from "../postgres.ts";

const items = pgSchema("parity").table("items", {
  id: integer().primaryKey(),
  tenant: text().notNull(),
});
const role = sql`SET LOCAL ROLE netscript_app_tenant`;
const local = (tenant: string) =>
  sql`SELECT set_config('netscript.tenant_id',${tenant},true)`;
const status =
  sql`SELECT current_user, coalesce(current_setting('netscript.tenant_id',true),'') AS tenant`;
const exporter = new InMemorySpanExporter();
const provider = new BasicTracerProvider({
  spanProcessors: [new SimpleSpanProcessor(exporter)],
});
const tracer = provider.getTracer("w0");
const tenants = ["tenant-sentinel-A", "tenant-sentinel-B"];
type Row = typeof items.$inferSelect;
const expected: Row[][] = tenants.map((tenant, i) => [{ id: i + 1, tenant }]);

// Only metadata crosses the wrapper boundary. Inspect the exported data including errors.
async function traced<T>(driver: string, work: () => Promise<T>): Promise<T> {
  const span = tracer.startSpan("db.transaction", {
    kind: SpanKind.CLIENT,
    attributes: { "db.system.name": "postgresql", driver },
  });
  try {
    return await work();
  } catch (e) {
    span.setStatus({ code: 2 });
    throw e;
  } finally {
    span.end();
  }
}
async function deadline<T>(p: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      p,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error("borrow deadline")), 2000);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}
await cluster(async (url) => {
  const admin = createPool({ url: url("postgres"), max: 1 });
  let redactedError = false, redactedStatus = false, attributeViolations = 0;
  const plugin = otel({
    captureText: false,
    tracer: {
      startSpan(name, opts) {
        // Inspect the raw plugin boundary separately from the exported spans. Do
        // not rely on assertions inside a callback the driver can swallow.
        const attrs = opts?.attributes ?? {};
        if (
          name !== "pg.query" || attrs["db.system.name"] !== "postgresql" ||
          attrs["db.namespace"] !== "postgres" ||
          (attrs["server.address"] !== undefined &&
            attrs["server.address"] !== "127.0.0.1") ||
          !/^(DO|BEGIN|SET|SELECT|INSERT|COMMIT|ROLLBACK|RESET|SHOW|SAVEPOINT|RELEASE)$/
            .test(String(attrs["db.operation.name"])) ||
          Object.keys(attrs).some((k) =>
            ![
              "db.system.name",
              "db.namespace",
              "server.address",
              "db.operation.name",
            ].includes(k)
          )
        ) {
          attributeViolations++;
        }
        const span = tracer.startSpan(name, {
          attributes: { "db.system.name": "postgresql" },
        });
        // An error may contain user data even with captureText disabled. Never forward
        // exception payloads, SQL, bind values or resource addresses to the recording SDK.
        return {
          recordException(value) {
            if (String(value).includes("tenant-sentinel-A")) {
              redactedError = true;
            }
          },
          setStatus(status) {
            if (status.message?.includes("tenant-sentinel-A")) {
              redactedStatus = true;
            }
            span.setStatus({ code: status.code });
          },
          end() {
            span.end();
          },
        };
      },
    },
  });
  const pool = createPool({
    url: url("tenant_runtime"),
    max: 1,
    plugins: [plugin],
  });
  const native = drizzle({ client: pool });
  const runtime = ManagedRuntime.make(
    Pg.layer({ url: Redacted.make(url("tenant_runtime")), maxConnections: 1 }),
  );
  try {
    for (const user of ["migration_owner", "replication_reader"]) {
      const isolated = createPool({ url: url(user), max: 1 });
      try {
        assert.equal(
          (await isolated.query("SELECT * FROM parity.items")).rows.length,
          0,
        );
        await assert.rejects(
          async () => await isolated.query("SET ROLE netscript_app_tenant"),
          /permission denied/,
        );
      } finally {
        await isolated.end();
      }
    }
    await assert.rejects(
      async () => await pool.query("SELECT * FROM parity.items"),
      /permission denied/,
    );
    await assert.rejects(
      async () =>
        await pool.query(
          "DO $$ BEGIN RAISE EXCEPTION 'tenant-sentinel-A'; END $$",
        ),
      /tenant-sentinel-A/,
    );
    const db = await runtime.runPromise(makeWithDefaults());
    const results = [];
    for (const driver of ["native", "effect"]) {
      let escaped: () => Promise<unknown> = () => Promise.resolve();
      let direct: () => Promise<unknown> = () =>
        Promise.reject(new Error("no tx"));
      let probe: () => Promise<unknown> = direct;
      // Deliberately bypass the facade in a negative control. A denied tenant read alone
      // cannot demonstrate handle expiry, so separately try an unprivileged SELECT.
      const raw = { reads: 0, denied: 0, usable: 0, closed: 0 };
      const afterExit = async () => {
        await assert.rejects(deadline(escaped()), /db.tx.closed/);
        raw.reads++;
        try {
          await deadline(direct());
        } catch (e) {
          assert.doesNotMatch(String(e), /borrow deadline|no tx/);
          raw.denied++;
        }
        try {
          await deadline(probe());
          raw.usable++;
        } catch (e) {
          assert.doesNotMatch(String(e), /borrow deadline|no tx/);
          raw.closed++;
        }
      };
      const observed: Row[][] = [];
      const rows: Row[][] = [];
      const borrow: number[] = [];
      const attempt = async (i: number, rollback: boolean) => {
        const tenant = tenants[i % 2];
        let open = true;
        try {
          if (driver === "native") {
            return await native.transaction(async (tx) => {
              await tx.execute(role);
              await tx.execute(local(tenant));
              const read = async () => {
                if (!open) throw new Error("db.tx.closed");
                return await tx.select().from(items);
              };
              direct = async () => await tx.select().from(items);
              probe = async () => await tx.execute(sql`SELECT 1`);
              escaped = read;
              const data = await read();
              if (rollback) {
                assert.deepEqual(data, expected[i % 2]);
                await tx.insert(items).values({ tenant, id: 100 + i });
                const cancel = new AbortController();
                cancel.abort();
                cancel.signal.throwIfAborted();
              }
              return data;
            });
          }
          const exit = await runtime.runPromiseExit(
            db.transaction((tx) =>
              Effect.gen(function* () {
                yield* tx.execute(role);
                yield* tx.execute(local(tenant));
                const read = Effect.suspend(() =>
                  open
                    ? Effect.gen(function* () {
                      return yield* tx.select().from(items);
                    })
                    : Effect.die(new Error("db.tx.closed"))
                );
                direct = () =>
                  runtime.runPromise(Effect.gen(function* () {
                    return yield* tx.select().from(items);
                  }));
                probe = () =>
                  runtime.runPromise(Effect.gen(function* () {
                    return yield* tx.execute(sql`SELECT 1`);
                  }));
                escaped = () => runtime.runPromise(read);
                const data = yield* read;
                if (rollback) {
                  assert.deepEqual(data, expected[i % 2]);
                  yield* tx.insert(items).values({ tenant, id: 100 + i });
                  return yield* Effect.interrupt;
                }
                return data;
              })
            ),
          );
          if (Exit.isFailure(exit)) {
            assert(
              rollback && Cause.hasInterruptsOnly(exit.cause),
              Cause.pretty(exit.cause),
            );
            throw new DOMException("interrupted", "AbortError");
          }
          return exit.value;
        } finally {
          open = false;
        }
      };
      for (let i = 0; i < 2; i++) {
        rows.push(await traced(driver, () => attempt(i, false)));
        await afterExit();
      }
      assert.deepEqual(rows, expected);
      for (let i = 0; i < 100; i++) {
        await assert.rejects(traced(driver, () => attempt(i, true)), {
          name: "AbortError",
        });
        await afterExit();
        const start = performance.now();
        const state = await deadline<readonly unknown[]>(
          driver === "native"
            ? pool.execute(
              "SELECT current_user, coalesce(current_setting('netscript.tenant_id',true),'') AS tenant",
              [],
              { mode: "object" },
            ).then((x) => x.rows)
            : runtime.runPromise(Effect.gen(function* () {
              return (yield* db.execute(status)).rows;
            })),
        );
        borrow.push(performance.now() - start);
        assert.deepEqual(JSON.parse(JSON.stringify(state)), [{
          current_user: "tenant_runtime",
          tenant: "",
        }]);
        if (i === 99) observed.push(await deadline(attempt(i + 1, false)));
      }
      assert.deepEqual(observed, [expected[0]]);
      const count = await admin.query(
        "SELECT id FROM parity.items WHERE id>=100",
      );
      assert.equal(count.rows.length, 0);
      const used = driver === "native"
        ? pool.size - pool.idleCount
        : (await runtime.runPromise(db.$client.poolStats)).used;
      assert.equal(used, 0);
      await provider.forceFlush();
      const spans = exporter.getFinishedSpans().filter((s) =>
        s.attributes.driver === driver
      );
      assert.equal(spans.length, 102);
      assert.equal(spans.filter((s) => s.status.code === 2).length, 100);
      const payload = JSON.stringify(
        spans.map(
          (s) => [
            s.name,
            s.attributes,
            s.events,
            s.status,
            s.links,
            s.resource.attributes,
          ],
        ),
      );
      assert(
        !/tenant-sentinel|SELECT|INSERT|SET LOCAL|postgresql:\/\/|parity\.items|set_config/i
          .test(payload),
      );
      assert.equal(raw.denied, 102);
      results.push({
        raw,
        driver,
        rows,
        cycles: borrow.length,
        borrowMs: borrow,
        maxBorrowMs: Math.max(...borrow),
        poolSize: 1,
        used,
        committed: count.rows.length,
        escaped: 0,
        stale: 0,
        spans: spans.length,
        leaks: 0,
        wrapperStatements: [
          "BEGIN",
          "SET LOCAL ROLE",
          "set_config",
          "COMMIT or ROLLBACK",
        ],
      });
    }
    const queries = exporter.getFinishedSpans().filter((s) =>
      s.name === "pg.query"
    );
    const failures = queries.filter((s) => s.status.code === 2).length;
    assert(queries.length > 100 && failures > 0 && redactedError);
    assert(
      redactedStatus,
      "missing status message sentinel on the pre-filter path",
    );
    assert.equal(attributeViolations, 0);
    const leaks = queries.filter((s) =>
      /tenant-sentinel|SELECT|INSERT|SET LOCAL|postgresql:\/\/|parity\.items|set_config/i
        .test(
          JSON.stringify([
            s.name,
            s.attributes,
            s.events,
            s.status,
            s.links,
            s.resource.attributes,
          ]),
        )
    ).length;
    assert.equal(leaks, 0);
    console.log(
      JSON.stringify({
        postgres: "18.6",
        effectOtel: "wrapper-only",
        nativeOtel: {
          captureText: false,
          filter: "metadata-only",
          redactedError,
          redactedStatus,
          attributeViolations,
          spans: queries.length,
          failures,
          leaks,
        },
        denied: [
          "migration_owner",
          "replication_reader",
          "tenant_runtime without role",
        ],
        results,
      }),
    );
  } finally {
    await runtime.dispose();
    await pool.end();
    await admin.end();
    await provider.shutdown();
  }
});
