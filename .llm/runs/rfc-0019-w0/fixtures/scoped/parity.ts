// RFC 0019 line 1309. Separate from the ordinary 104 checkouts and stock controls.
import { strict as assert } from "node:assert";
import { dirname, join } from "node:path";
import { sql } from "drizzle-orm";
import { createPool } from "drizzle-orm/postgres";
import { Effect } from "effect";
import { cluster } from "../postgres.ts";
import { logFile } from "../../reruns/executor/log.ts";
import { type Driver, type Pool, shared } from "./pool.ts";
import {
  cancelled,
  deadline,
  failure,
  type Handle,
  port,
  rejected,
  unavailable,
} from "./port.ts";
import {
  approved,
  block,
  type Call,
  evaluate,
  items,
  refused,
  repository,
  type Work,
} from "./repository.ts";
import { recording } from "./telemetry.ts";

const tenants = ["tenant-sentinel-A", "tenant-sentinel-B"] as const;
const projection = {
  id: items.id,
  tenant: items.tenant,
  principal: sql<string>`current_user`,
  setting: sql<string>`current_setting('netscript.tenant_id')`,
};
type Row = typeof items.$inferSelect & { principal: string; setting: string };
const allowed = new Set([
  ...approved,
  `select "id", "tenant", current_user, current_setting('netscript.tenant_id') from "parity"."items" order by "parity"."items"."id"`,
]);
type Admin = ReturnType<typeof createPool>;
type Log = ReturnType<typeof logFile>;
type Endpoint = (role: string) => string;
const rows = async (
  admin: Admin,
  query: string,
): Promise<Record<string, unknown>[]> =>
  (await admin.query(query, [], { mode: "object" })).rows;
const persisted = (admin: Admin) =>
  rows(admin, "SELECT id,tenant FROM parity.items WHERE id>2 ORDER BY id");
async function until(check: () => Promise<boolean>) {
  const limit = AbortSignal.timeout(1800);
  while (!await check()) {
    limit.throwIfAborted();
    await new Promise((resolve) => setTimeout(resolve, 4));
  }
}

function harness(pool: Pool, log: Log, trace: ReturnType<typeof recording>) {
  const { driver } = pool;
  const sessions: { role: string; tenant: string }[] = [],
    pids: number[] = [],
    retired: boolean[] = [];
  let seal: (() => Promise<void>) | undefined;
  const api = port(pool, allowed, {
    checkout(pid, role, tenant) {
      pids.push(pid);
      sessions.push({ role, tenant });
    },
    released: (bad) => retired.push(bad),
    sealed: async () => {
      await seal?.();
    },
    progress: trace.progress,
  });
  function read(tx: Handle): () => Promise<Row[]> {
    if (driver === "native") {
      const qb = api.native(tx).select(projection).from(items).orderBy(
        items.id,
      );
      return async () => await qb;
    }
    const qb = api.effect(tx).select(projection).from(items).orderBy(items.id);
    return () =>
      evaluate(Effect.gen(function* () {
        return yield* qb;
      }));
  }
  const attempts: { name: string; code: string; serverBytes: number }[] = [];
  async function deny(stage: string, calls: Record<string, Call>) {
    for (const [key, call] of Object.entries(calls)) {
      const before = log.size();
      const code = await refused(call);
      const serverBytes = log.size() - before;
      assert.equal(serverBytes, 0);
      attempts.push({ name: stage + "." + key, code, serverBytes });
    }
  }
  return {
    api,
    read,
    deny,
    pids,
    retired,
    sessions,
    attempts,
    onSeal: (fn: () => Promise<void>) => {
      seal = fn;
    },
  };
}

async function rollback(
  pool: Pool,
  log: Log,
  trace: ReturnType<typeof recording>,
  admin: Admin,
) {
  const { api, read, sessions, pids, retired, deny, attempts } = harness(
    pool,
    log,
    trace,
  );
  const tenant = tenants[0];
  let seen: Row[] = [];
  const outcome = await trace.transaction(() =>
    api.transaction(async (tx) => {
      // Even a JS caller ignoring the omitted TypeScript member cannot nest here.
      const db = api[pool.driver](tx);
      const nest = (target: object) => () =>
        Promise.resolve().then(() =>
          Reflect.apply(Reflect.get(target, "transaction"), target, [
            () => Promise.resolve(0),
          ])
        );
      await deny("active", {
        database: nest(db),
        session: nest(Reflect.get(db, "session")),
      });
      await repository(api, pool.driver, tx, tenant).append(41);
      seen = await read(tx)();
      throw new Error("throw-sentinel " + tenant);
    }, { tenant })
  ).catch(failure);
  assert.equal(outcome, rejected);
  return {
    outcome,
    attempts,
    seen,
    sessions,
    retired,
    transcript: log.take(...pids),
    persisted: await persisted(admin),
    spans: await trace.take(),
  };
}

async function cycle(
  pool: Pool,
  log: Log,
  trace: ReturnType<typeof recording>,
  admin: Admin,
  index: number,
) {
  const { driver } = pool;
  const tenant = tenants[index % 2], nextTenant = tenants[1 - index % 2];
  const { api, read, deny, pids, retired, sessions, attempts, onSeal } =
    harness(pool, log, trace);
  const abort = new AbortController();
  let owner!: Work, handle!: Handle, typed!: Call, fork: Call | undefined;
  let seen: Row[] = [], signalAborted = false;
  let queryOutcome: unknown, calls = 0, borrowers = 0;
  onSeal(async () => {
    if (pids.length === 1) await deny("sealed", { ...owner.stale, typed });
  });
  const first = trace.transaction(() =>
    api.transaction(async (tx) => {
      calls++;
      handle = tx;
      owner = repository(api, driver, tx, tenant);
      const select = read(tx);
      typed = select;
      fork = await owner.fork?.();
      await owner.append(42);
      seen = await select();
      queryOutcome = await owner.block().catch(failure);
      signalAborted = tx.signal.aborted;
      // Even if the callback catches the query error, the port must refuse commit.
    }, { tenant, signal: abort.signal })
  ).catch(failure);
  let observed: Record<string, unknown> | undefined;
  let next: Promise<Row[][]> | undefined;
  try {
    await until(async () => {
      if (!pids.length) return false;
      [observed] = await rows(
        admin,
        "SELECT state,wait_event_type,wait_event,query FROM pg_stat_activity WHERE usename='tenant_runtime' AND pid=" +
          pids[0],
      );
      return observed?.state === "active" &&
        observed.wait_event_type === "Lock" &&
        observed.wait_event === "advisory" && observed.query === block;
    });
    await deny("outside", {
      binding: () => Promise.resolve().then(() => api[driver](handle)),
    });
    const started = performance.now();
    next = deadline(trace.transaction(() =>
      api.transaction(async (tx) => {
        borrowers++;
        const select = read(tx);
        const before = await select();
        await deny("borrower", {
          ...owner.stale,
          typed,
          ...fork ? { fork } : {},
        });
        return [before, await select()];
      }, { tenant: nextTenant })
    ));
    // Observe rejection immediately even if a failed checkout beats the queue witness.
    next.catch(() => {});
    await until(async () => (await pool.occupancy()).waiting === 1);
    const queued = await pool.occupancy();
    assert.equal(borrowers, 0);
    if (driver === "native") abort.abort();
    else await owner.interrupt!();
    const visible = await next;
    const borrowMs = performance.now() - started;
    assert(borrowMs >= 0 && borrowMs < 2000);
    const outcome = await deadline(first);
    assert.equal(outcome, cancelled);
    assert.equal(queryOutcome, cancelled);
    await until(async () =>
      !(await rows(
        admin,
        "SELECT pid FROM pg_stat_activity WHERE pid=" + pids[0],
      )).length
    );
    const remaining = await rows(
      admin,
      "SELECT pid FROM pg_stat_activity WHERE usename='tenant_runtime'",
    );
    assert.deepEqual(remaining.map((r) => r.pid), [pids[1]]);
    return {
      borrowMs,
      witness: {
        tenant,
        nextTenant,
        calls,
        borrowers,
        seen,
        visible,
        observed,
        queued,
        trigger: driver === "native" ? "AbortController" : "Fiber.interrupt",
        callerAborted: abort.signal.aborted,
        signalAborted,
        queryOutcome,
        outcome,
        sessions,
        retired,
        replaced: pids[0] !== pids[1],
        liveBackends: remaining.length,
        attempts,
        transcript: log.take(...pids),
        persisted: await persisted(admin),
        idle: await pool.occupancy(),
        spans: await trace.take(),
      },
    };
  } finally {
    abort.abort();
    await Promise.allSettled([first, next]);
  }
}

// Fail the invalidation call before the driver can remove a real, still-pinned
// connection. This generation must never execute another command for a caller.
async function quarantine(url: Endpoint, log: Log, admin: Admin) {
  let injected = 0, callbacks = 0;
  const pool = await shared("effect", url("tenant_runtime"), 2000, () => {
    injected++;
    return Promise.reject(new Error("injected invalidation failure"));
  });
  const pids: number[] = [];
  const api = port(pool, allowed, { checkout: (pid) => pids.push(pid) });
  const stop = new AbortController();
  const entered = Promise.withResolvers<void>(),
    resume = Promise.withResolvers<void>();
  const owner = api.transaction(async (tx) => {
    await repository(api, "effect", tx).append(43);
    entered.resolve();
    await resume.promise;
  }, { tenant: tenants[0], signal: stop.signal }).catch(failure);
  const borrow = () =>
    api.transaction(() => Promise.resolve(++callbacks), { tenant: tenants[1] })
      .catch(failure);
  let waiter: ReturnType<typeof borrow> | undefined,
    queued,
    waiting,
    later,
    outcome;
  try {
    await deadline(Promise.race([entered.promise, owner]));
    waiter = borrow();
    await until(async () => (await pool.occupancy()).waiting === 1);
    queued = await pool.occupancy();
    stop.abort();
    resume.resolve();
    outcome = await deadline(owner);
    waiting = await deadline(waiter);
    later = await deadline(borrow());
    assert.equal(outcome, cancelled);
    assert.equal(waiting, unavailable);
    assert.equal(later, unavailable);
  } finally {
    resume.resolve();
    await Promise.allSettled([owner, waiter]);
    await deadline(pool.close());
  }
  await until(async () =>
    !(await rows(
      admin,
      "SELECT pid FROM pg_stat_activity WHERE pid=" + pids[0],
    )).length
  );
  return {
    injected,
    callbacks,
    queued,
    outcome,
    waiting,
    later,
    transcript: log.take(...pids),
    persisted: await persisted(admin),
  };
}

async function probe(
  driver: Driver,
  url: Endpoint,
  admin: Admin,
  path: string,
) {
  const denied = [];
  for (const role of ["migration_owner", "replication_reader"]) {
    const foreign = await shared(driver, url(role));
    try {
      let calls = 0;
      const outcome = await port(foreign, allowed).transaction(
        () => Promise.resolve(++calls),
        { tenant: tenants[0] },
      ).catch(failure);
      assert.equal(outcome, unavailable);
      denied.push({ role, calls, outcome });
    } finally {
      await foreign.close();
    }
  }
  const trace = recording(driver);
  const log = logFile(path);
  const pool = await shared(driver, url("tenant_runtime"));
  const patterns: string[] = [], trials = [];
  let thrown;
  try {
    thrown = await rollback(pool, log, trace, admin);
    for (let i = 0; i < 100; i++) {
      const { borrowMs, witness } = await cycle(pool, log, trace, admin, i);
      // Losslessly intern identical evidence. A single different observation
      // produces another pattern, which the independent verifier rejects.
      const key = JSON.stringify(witness);
      if (!patterns.includes(key)) patterns.push(key);
      trials.push({ pattern: patterns.indexOf(key), borrowMs });
    }
  } finally {
    await pool.close();
    await trace.close();
  }
  const invalidation = driver === "effect"
    ? await quarantine(url, log, admin)
    : null;
  assert.deepEqual(log.take(), []);
  return {
    driver,
    denied,
    thrown,
    patterns: patterns.map((p) => JSON.parse(p)),
    trials,
    maxBorrowMs: Math.max(...trials.map((t) => t.borrowMs)),
    invalidation,
  };
}

await cluster(async (url) => {
  const admin = createPool({ url: url("postgres"), max: 1 });
  try {
    const [{ data_directory: data }] = await rows(admin, "show data_directory");
    assert(typeof data === "string");
    const path = join(dirname(data), "pg.log");
    await admin.query("ALTER ROLE tenant_runtime SET log_statement='all'");
    await admin.query(
      "ALTER ROLE tenant_runtime SET log_error_verbosity='verbose'",
    );
    await admin.query("ALTER ROLE tenant_runtime SET statement_timeout='5s'");
    await admin.query("SELECT pg_advisory_lock(19019)");
    const results = [];
    for (const driver of ["native", "effect"] as const) {
      results.push(await probe(driver, url, admin, path));
    }
    console.log(
      JSON.stringify({
        postgres: "18.6",
        boundary: "transaction-port-only",
        results,
      }),
    );
  } finally {
    await admin.end();
  }
});
