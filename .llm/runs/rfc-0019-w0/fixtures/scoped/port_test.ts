import { strict as assert } from "node:assert";
import { Effect } from "effect";
import { sql } from "drizzle-orm";
import { approved, evaluate, refused } from "./repository.ts";
import type { Physical, Pool } from "./pool.ts";
import {
  cancelled,
  committedCleanup,
  type Handle,
  mismatch,
  port,
  rolledBack,
  type TransactionPort,
  unavailable,
  unknownCommit,
} from "./port.ts";

// Deterministic fault injection only. The recorded outcomes come from the independent PG probe.
function script(
  control?: (text: string, signal: AbortSignal) => Promise<string>,
  failRelease = false,
  permitted = approved,
) {
  const calls: string[] = [], retired: boolean[] = [];
  const session: Physical = {
    async query(text, _params, signal) {
      calls.push(text);
      if (text === "COMMIT" || text === "ROLLBACK") {
        return {
          command: control ? await control(text, signal) : text,
          rows: [],
        };
      }
      if (text === "SELECT 1") throw new Error("transport lost during query");
      return {
        command: text.split(" ")[0],
        rows: [{ pid: 5, current_user: "tenant_runtime", tenant: "" }],
      };
    },
    values: () => Promise.reject(new Error("unused")),
    release(discard) {
      retired.push(discard);
      return failRelease
        ? Promise.reject(new Error("failed retirement"))
        : Promise.resolve();
    },
  };
  const pool: Pool = {
    driver: "native",
    acquire: () => Promise.resolve(session),
    close: () => Promise.resolve(),
    occupancy: () => Promise.reject(new Error("unused")),
  };
  const api = port(pool, permitted);
  const typed: TransactionPort = api;
  return { calls, retired, api, typed };
}
const opts = { tenant: "tenant-sentinel-A" } as const;

Deno.test("generic result and opaque handle, cross-target, forged handle and transaction SQL", async () => {
  const { api, typed, calls } = script();
  const result: { version: number; handle: Handle } = await typed.transaction(
    async (tx) => {
      assert.throws(() => api.native({ ...tx }), (err) => err === mismatch);
      assert.equal("pipeline" in api.native(tx), false);
      assert.equal("parallel" in api.native(tx), false);
      await refused(async () => await api.native(tx).execute(sql`COMMIT`));
      await refused(() =>
        api.transaction(() => Promise.resolve(3), { target: "other" })
      );
      return { version: 9, handle: tx };
    },
    opts,
  );
  assert.equal(result.version, 9);
  assert.throws(() => api.native(result.handle), (err) => err === mismatch);
  assert.equal(calls.filter((x) => x === "COMMIT").length, 1);
});

Deno.test("no terminal SQL on aborted or interrupted callbacks even if retirement fails", async () => {
  for (const effect of [false, true]) {
    const { api, calls, retired } = script(undefined, true);
    const stop = new AbortController();
    await assert.rejects(
      api.transaction(async (tx) => {
        if (effect) return await evaluate(Effect.interrupt);
        stop.abort();
        await refused(async () => await api.native(tx).execute(sql`SELECT 1`));
      }, { ...opts, signal: stop.signal }),
      (err) => err === cancelled,
    );
    assert.deepEqual(retired, [true]);
    assert(!calls.some((q) => ["SELECT 1", "COMMIT", "ROLLBACK"].includes(q)));
  }
});

Deno.test("a caught transport error poisons the session and never triggers a rollback query", async () => {
  const { api, calls, retired } = script();
  await assert.rejects(
    api.transaction(async (tx) => {
      await assert.rejects(async () =>
        await api.native(tx).execute(sql`SELECT 1`)
      );
      return 1;
    }, opts),
    (err) => err === unavailable,
  );
  assert.equal(calls.at(-1), "SELECT 1");
  assert.deepEqual(retired, [true]);
});

Deno.test("even a non-cooperative rollback is bounded and the session is retired", async () => {
  const { api, calls, retired } = script(() => new Promise(() => {}));
  await assert.rejects(
    api.transaction(() => Promise.reject(new Error("reject")), opts),
    (err) => err === unavailable,
  );
  assert.equal(calls.at(-1), "ROLLBACK");
  assert.deepEqual(retired, [true]);
});

Deno.test("abort while rollback is pending preserves cancellation through failed cleanup", async () => {
  const stop = new AbortController();
  const { api, retired } = script((text, signal) => {
    assert.equal(text, "ROLLBACK");
    stop.abort();
    assert(signal.aborted);
    return Promise.reject(new Error("lost rollback"));
  }, true);
  await assert.rejects(
    api.transaction(() => Promise.reject(new Error("reject")), {
      ...opts,
      signal: stop.signal,
    }),
    (err) => err === cancelled && Reflect.get(err, "retryable") === false,
  );
  assert.deepEqual(retired, [true]);
});

Deno.test("sent COMMIT retains its outcome through concurrent cancellation or release failure", async () => {
  for (const outcome of ["COMMIT", "ROLLBACK", "lost", "release"]) {
    const stop = new AbortController();
    const { api, calls, retired } = script(() => {
      stop.abort();
      return outcome === "lost"
        ? Promise.reject(new Error("no response"))
        : Promise.resolve(outcome === "release" ? "COMMIT" : outcome);
    }, outcome === "lost" || outcome === "release");
    const tx = api.transaction(() => Promise.resolve(7), {
      ...opts,
      signal: stop.signal,
    });
    if (outcome === "COMMIT") assert.equal(await tx, 7);
    else {await assert.rejects(tx, (err) =>
        err === (outcome === "lost"
            ? unknownCommit
            : outcome === "ROLLBACK"
            ? rolledBack
            : committedCleanup) && Reflect.get(err, "retryable") === false);}
    assert.equal(calls.at(-1), "COMMIT");
    assert.deepEqual(retired, [true]);
  }
});

Deno.test("abort in the checkout queue settles immediately and releases a late clean lease once", async () => {
  const pending = Promise.withResolvers<Physical>();
  const releases: boolean[] = [];
  const api = port({
    driver: "native",
    acquire: () => pending.promise,
    close: () => Promise.resolve(),
    occupancy: () => Promise.resolve({ waiting: 1, used: 1, idle: 0 }),
  }, approved);
  const stop = new AbortController();
  let calls = 0;
  const result = api.transaction(() => Promise.resolve(++calls), {
    ...opts,
    signal: stop.signal,
  });
  stop.abort();
  await assert.rejects(result, (e) => e === cancelled);
  pending.resolve({
    query: () => Promise.reject("unexpected SQL"),
    values: () => Promise.reject("unexpected SQL"),
    release: (bad) => {
      releases.push(bad);
      return Promise.resolve();
    },
  });
  await pending.promise;
  assert.deepEqual(releases, [false]);
  assert.equal(calls, 0);
});

Deno.test("an open handle cannot create a new binding outside its frame, during suspension or after abort", async () => {
  const { api, calls, retired } = script();
  const stop = new AbortController();
  const entered = Promise.withResolvers<Handle>();
  const resume = Promise.withResolvers<void>();
  const work = api.transaction(async (tx) => {
    entered.resolve(tx);
    await resume.promise;
    await api.transaction(() => {
      assert.throws(() => api.native(tx), (e) => e === mismatch);
      return Promise.resolve();
    });
    api.native(tx);
    stop.abort();
    assert.throws(() => api.native(tx), (e) => e === mismatch);
  }, { ...opts, signal: stop.signal });
  const handle = await entered.promise;
  try {
    assert.throws(() => api.native(handle), (e) => e === mismatch);
  } finally {
    resume.resolve();
    await assert.rejects(work, (e) => e === cancelled);
  }
  assert.deepEqual(retired, [true]);
  assert.equal(calls.at(-1), "RELEASE SAVEPOINT w0_1");
});

Deno.test("the transaction port alone owns native nesting even if BEGIN is admitted", async () => {
  const { api, calls } = script(
    undefined,
    false,
    new Set([...approved, "BEGIN", "COMMIT"]),
  );
  let called = false;
  await api.transaction(async (tx) => {
    const db = api.native(tx);
    const nested = () => {
      called = true;
      return Promise.resolve();
    };
    // @ts-expect-error The builder has no public transaction capability.
    await refused(async () => await db.transaction(nested));
    const session = Reflect.get(db, "session");
    await refused(async () => await session.transaction(nested));
  }, opts);
  assert.equal(called, false);
  assert.equal(calls.filter((line) => line === "BEGIN").length, 1);
});
