import { boundaries } from "./boundaries.ts";
import { createHash } from "node:crypto";
import { strict as assert } from "node:assert";
import { dirname, join } from "node:path";
import { createPool } from "drizzle-orm/postgres";
import { cluster } from "../postgres.ts";
import { journal, raw } from "../../reruns/lifetime/witness.ts";
import { disconnect } from "../../reruns/lifetime/fault.ts";
import { type Driver, type Pool, shared } from "./pool.ts";
import { deadline, failure, type Handle, port } from "./port.ts";
import {
  approved,
  block,
  type Call,
  lookup,
  refused,
  repository,
  type Work,
} from "./repository.ts";
import { logFile } from "../../reruns/executor/log.ts";

const A = "tenant-sentinel-A", B = "tenant-sentinel-B";
type Log = ReturnType<typeof logFile>;
type Admin = ReturnType<typeof createPool>;
type Environment = { driver: Driver; pool: Pool; admin: Admin; log: Log };
const until = async (check: () => Promise<boolean>) => {
  const limit = AbortSignal.timeout(1800);
  while (!await check()) {
    limit.throwIfAborted();
    await new Promise((resolve) => setTimeout(resolve, 8));
  }
};
function audit(env: Environment) {
  const { driver, pool, log } = env;
  const pids: number[] = [],
    retired: boolean[] = [],
    attempts: { operation: string; code: string; serverBytes: number }[] = [],
    steps: string[] = [];
  let sealed: ((depth: number) => Promise<void>) | undefined;
  const api = port(pool, approved, {
    checkout: (pid) => {
      pids.push(pid);
    },
    released: (bad) => {
      retired.push(bad);
    },
    sealed: async (depth) => {
      await sealed?.(depth);
    },
    progress: (event) => {
      steps.push(event);
    },
  });
  async function deny(stage: string, calls: Record<string, Call>) {
    for (const [name, call] of Object.entries(calls)) {
      const before = log.size(), index = steps.length;
      const code = await refused(call);
      const serverBytes = log.size() - before;
      assert.equal(
        serverBytes,
        0,
        "server activity during " + stage + "." + name,
      );
      if (name !== "handle") {
        assert.deepEqual(steps.slice(index), ["refusal"], name);
      }
      attempts.push({ operation: stage + "." + name, code, serverBytes });
    }
  }
  return {
    pids,
    retired,
    attempts,
    api,
    deny,
    steps,
    onSeal: (fn?: typeof sealed) => {
      sealed = fn;
    },
    repo: (tx: Handle) => repository(api, driver, tx),
  };
}
const rows = async (
  admin: Admin,
  text: string,
): Promise<Record<string, unknown>[]> =>
  (await admin.query(text, [], { mode: "object" })).rows;
const persisted = async (admin: Admin) =>
  (await rows(admin, "SELECT id FROM parity.items WHERE id>2 ORDER BY id")).map(
    (r) => r.id,
  );
async function retiredBackend(admin: Admin, pid: number) {
  let gone = false;
  await until(async () =>
    gone =
      !(await rows(admin, "SELECT pid FROM pg_stat_activity WHERE pid=" + pid))
        .length
  );
  return gone;
}

async function savepoints(env: Environment) {
  const { admin, log } = env;
  const { api, repo, pids, retired, attempts, deny, onSeal } = audit(env);
  const depths: number[] = [];
  let root!: Work,
    child!: Work,
    grand!: Work,
    sibling!: Work,
    delayed: Call | undefined;
  const open: Work[] = [];
  const observe = (tx: Handle) => {
    assert(Object.isFrozen(tx) && Object.isFrozen(tx.spaces));
    assert.deepEqual(tx.spaces, ["parity"]);
    assert.equal(tx.target, "primary");
    assert.equal(tx.signal.aborted, false);
    depths.push(tx.depth);
    return open[tx.depth] = repo(tx);
  };
  onSeal(async (depth) => {
    await deny("sealed-" + depth, open[depth].stale);
  });
  const answer = await api.transaction(async (tx) => {
    root = observe(tx);
    delayed = await root.fork?.();
    const forbidden = () => Promise.reject(new Error("unexpected invocation"));
    await refused(() => api.transaction(forbidden, { tenant: B }));
    await refused(() => api.transaction(forbidden, { target: "analytics" }));
    await root.append(20);
    const result = await api.transaction(async (nested) => {
      child = observe(nested);
      await deny("parent-suspended", root.stale);
      await child.append(21);
      await assert.rejects(
        api.transaction(async (n) => {
          grand = observe(n);
          await grand.append(22);
          throw new Error("rollback inner");
        }),
        (e) => failure(e).code === "callback_rejected",
      );
      await deny("grandchild-closed", grand.stale);
      return await child.read();
    }, { tenant: A, target: "primary" });
    await deny("child-closed", child.stale);
    await assert.rejects(
      api.transaction(async (n) => {
        sibling = observe(n);
        await deny("same-depth", child.stale);
        await sibling.append(23);
        await sibling.append(1);
      }),
      (e) => failure(e).state === "23505",
    );
    await deny("sibling-closed", sibling.stale);
    return { result, outer: await root.read(), tag: "typed result" };
  }, { tenant: A });
  await deny("after-return", root.stale);
  const [owner] = log.take(pids[0]);
  onSeal();
  const other = await api.transaction(async (tx) => {
    const borrower = repo(tx);
    const before = await borrower.read();
    await deny("tenant-B", root.stale);
    if (delayed) await deny("tenant-B", { fork: delayed });
    return [before, await borrower.read()];
  }, { tenant: B });
  const [borrower] = log.take(pids[1]);
  const durable = await persisted(admin);
  await admin.query("DELETE FROM parity.items WHERE id>2");
  return {
    depths,
    answer,
    owner,
    other,
    borrower,
    durable,
    attempts,
    retired,
    same: pids[0] === pids[1],
  };
}

type Case =
  | "cancel"
  | "abandon"
  | "interrupt"
  | "constraint"
  | "lost-commit"
  | "lost-rollback";
async function trial(
  env: Environment,
  mode: Case,
  proxy?: ReturnType<typeof disconnect>,
) {
  const { admin, pool, log } = env;
  const { pids, retired, attempts, api, deny, repo, onSeal, steps } = audit(
    env,
  );
  const abort = new AbortController();
  const blocked = ["cancel", "abandon", "interrupt"].includes(mode);
  const entered = Promise.withResolvers<void>(),
    resume = Promise.withResolvers<void>();
  const second = Promise.withResolvers<void>();
  let owner!: Work, unjoined: Promise<unknown> | undefined;
  let calls = 0, borrowers = 0;
  onSeal(async () => {
    if (pids.length !== 1) return;
    assert.equal(
      steps.filter((x) => x === "dispatch").length,
      steps.filter((x) => x === "settled").length,
    );
    await deny("sealed", owner.stale);
    proxy?.arm(mode === "lost-commit" ? "COMMIT" : "ROLLBACK");
  });
  if (blocked) await admin.query("SELECT pg_advisory_lock(19019)");
  const first = api.transaction(async (tx) => {
    calls++;
    owner = repo(tx);
    await owner.append(30);
    assert.deepEqual(await owner.read(), [1, 30]);
    if (mode === "constraint") await owner.duplicate();
    if (blocked) unjoined = owner.block().catch((error) => failure(error));
    entered.resolve();
    await resume.promise;
    if (blocked) {
      await deny("concurrent", { builder: owner.stale.builder });
      if (mode === "abandon") return 42;
      if (mode === "cancel") abort.abort();
      if (mode === "interrupt") await owner.interrupt!();
      await unjoined;
    }
    if (mode === "lost-rollback") throw new Error("rollback");
    return 42;
  }, { tenant: A, signal: abort.signal }).then(
    (value) => ({ value }),
    (error) => failure(error),
  );
  let next: Promise<number[][]> | undefined;
  try {
    await Promise.race([entered.promise, first]);
    assert.equal(pids.length, 1);
    if (blocked) {
      await until(async () => {
        const [row] = await rows(
          admin,
          "SELECT state,wait_event_type,wait_event,query FROM pg_stat_activity WHERE pid=" +
            pids[0],
        );
        return row?.state === "active" && row.wait_event_type === "Lock" &&
          row.wait_event === "advisory" && row.query === block;
      });
    }
    next = api.transaction(async (tx) => {
      borrowers++;
      const borrower = repo(tx);
      await second.promise;
      const before = await borrower.read();
      await deny("tenant-B", owner.stale);
      return [before, await borrower.read()];
    }, { tenant: B });
    await until(async () => (await pool.occupancy()).waiting === 1);
    const queued = await pool.occupancy();
    assert.equal(borrowers, 0);
    resume.resolve();
    const outcome = await deadline(first, 4000);

    const backendGone = await retiredBackend(admin, pids[0]);
    await until(() => Promise.resolve(borrowers === 1));
    await deny("after-return", owner.stale);
    second.resolve();
    const visible = await deadline(next);
    const [ownerSql, borrowerSql] = log.take(...pids);
    const durable = await persisted(admin);
    return {
      mode,
      blocked,
      queued,
      calls,
      borrowers,
      outcome,
      withheld: proxy?.evidence() ?? null,
      retired,
      replacement: pids[0] !== pids[1],
      backendGone,
      visible,
      durable,
      ownerSql,
      borrowerSql,
      steps: steps.filter((x) => x !== "refusal"),
      attempts,
      idle: await pool.occupancy(),
    };
  } finally {
    abort.abort();
    resume.resolve();
    second.resolve();
    if (blocked) await admin.query("SELECT pg_advisory_unlock(19019)");
    await Promise.allSettled([first, next, unjoined]);
    await admin.query("DELETE FROM parity.items WHERE id>2");
  }
}

// Sequential correctness assertions only. No rate or latency collection.
async function alternate(env: Environment) {
  const { driver, log, pool } = env;
  const { pids, retired, api, deny, attempts } = audit(env);
  const visible: number[][][] = [];
  let previous: ReturnType<typeof lookup> | undefined;
  for (let i = 0; i < 104; i++) {
    const tenant = i % 2 === 0 ? A : B;
    const key = tenant === A ? 1 : 2;
    const result = await api.transaction(async (tx) => {
      const query = lookup(api, driver, tx);
      const own = await query(key);
      const stale = previous;
      if (stale) await deny(String(i), { placeholder: () => stale(key) });
      previous = query;
      return [own, await query(3 - key)];
    }, { tenant });
    assert.deepEqual(result, [[key], []]);
    visible.push(result);
  }
  assert.equal(new Set(pids).size, 1);
  const [sql] = log.take(pids[0]);
  return {
    visible,
    attempts,
    connections: new Set(pids).size,
    callbacks: pids.length,
    discarded: retired.filter(Boolean).length,
    commands: sql.length,
    sqlSha256: createHash("sha256").update(JSON.stringify(sql)).digest("hex"),
    idle: await pool.occupancy(),
  };
}

async function probe(driver: Driver, url: string, admin: Admin, path: string) {
  const control = await raw(driver, url, journal(path));
  const log = logFile(path);
  const pool = await shared(driver, url);
  const env = { driver, admin, pool, log };
  const trials = [];
  let nested, cycles;
  try {
    nested = await savepoints(env);
    cycles = await alternate(env);
    for (
      const mode of ["cancel", "abandon", "interrupt", "constraint"] as const
    ) {
      if (driver === "native" && mode === "interrupt") continue;
      trials.push(await trial(env, mode));
    }
  } finally {
    await pool.close();
  }
  for (const mode of ["lost-commit", "lost-rollback"] as const) {
    const proxy = disconnect(url);
    try {
      const pool = await shared(driver, proxy.url);
      try {
        trials.push(await trial({ ...env, pool }, mode, proxy));
      } finally {
        await pool.close();
      }
    } finally {
      await proxy.close();
    }
  }
  const extra = await boundaries({
    driver,
    url,
    log,
    sql: (text) => rows(admin, text),
  });
  assert.deepEqual(log.take(), []);
  return { driver, control, nested, cycles, trials, extra };
}

await cluster(async (url) => {
  const admin = createPool({ url: url("postgres"), max: 1 });
  try {
    const data =
      Object.values((await admin.query("show data_directory")).rows[0])[0];
    assert(typeof data === "string");
    const path = join(dirname(data), "pg.log");
    await admin.query("ALTER ROLE tenant_runtime SET log_statement='all'");
    await admin.query(
      "ALTER ROLE tenant_runtime SET log_error_verbosity='verbose'",
    );
    await admin.query("ALTER ROLE tenant_runtime SET statement_timeout='5s'");
    await admin.query(
      "CREATE TABLE parity.deferred_key(id integer UNIQUE DEFERRABLE INITIALLY DEFERRED)",
    );
    await admin.query("INSERT INTO parity.deferred_key VALUES (1)");
    await admin.query(
      "GRANT INSERT ON parity.deferred_key TO netscript_app_tenant",
    );
    await admin.query(
      "CREATE FUNCTION parity.hold_commit() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN PERFORM pg_advisory_xact_lock(19020); RETURN NEW; END $$",
    );
    await admin.query(
      "CREATE CONSTRAINT TRIGGER w0_commit AFTER INSERT ON parity.items DEFERRABLE INITIALLY DEFERRED FOR EACH ROW WHEN (NEW.id=44) EXECUTE FUNCTION parity.hold_commit()",
    );
    const results = [];
    for (const driver of ["native", "effect"] as const) {
      results.push(await probe(driver, url("tenant_runtime"), admin, path));
    }
    console.log(JSON.stringify({ server: "18.6", results }));
  } finally {
    await admin.end();
  }
});
