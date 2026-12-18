import { strict as assert } from "node:assert";
import { disconnect } from "../../reruns/lifetime/fault.ts";
import { type logFile } from "../../reruns/executor/log.ts";
import { type Driver, native, type Pool, shared } from "./pool.ts";
import {
  cancelled,
  constraint,
  deadline,
  failure,
  port,
  timeout,
} from "./port.ts";
import {
  approved,
  block,
  type Call,
  refused,
  repository,
} from "./repository.ts";

const A = "tenant-sentinel-A", B = "tenant-sentinel-B";
interface Environment {
  driver: Driver;
  url: string;
  log: ReturnType<typeof logFile>;
  sql: (text: string) => Promise<Record<string, unknown>[]>;
}
async function until(test: () => Promise<boolean>) {
  const deadline = AbortSignal.timeout(1800);
  while (!await test()) {
    deadline.throwIfAborted();
    await new Promise((resolve) => setTimeout(resolve, 8));
  }
}
function harness({ driver, log, sql }: Environment, pool: Pool) {
  const pids: number[] = [],
    retired: boolean[] = [],
    refusals: { name: string; code: string; serverBytes: number }[] = [];
  const api = port(pool, approved, {
    checkout: (p) => pids.push(p),
    released: (r) => retired.push(r),
  });
  const repo = (handle: Parameters<typeof api.native>[0]) =>
    repository(api, driver, handle);
  async function deny(name: string, call: Call) {
    const before = log.size();
    const code = await refused(call);
    const serverBytes = log.size() - before;
    assert.equal(serverBytes, 0);
    refusals.push({ name, code, serverBytes });
  }
  async function waiting(query: string) {
    await until(() => Promise.resolve(pids.length > 0));
    const condition =
      "usename='tenant_runtime' AND state='active' AND wait_event_type='Lock' AND wait_event='advisory' AND pid=" +
      pids[0] + " AND query='" + query + "'";
    let evidence: Record<string, unknown> | undefined;
    await until(async () => {
      [evidence] = await sql(
        "SELECT state,wait_event_type,wait_event,query FROM pg_stat_activity WHERE " +
          condition,
      );
      return !!evidence;
    });
    return { condition, evidence };
  }
  async function gone() {
    await until(async () =>
      (await sql("SELECT pid FROM pg_stat_activity WHERE pid=" + pids[0]))
        .length === 0
    );
    return pids[0] !== pids[1];
  }
  return { api, pids, retired, repo, deny, refusals, waiting, gone };
}

async function checkout(
  env: Environment,
  mode: "abort" | "timeout" | "end-reject",
) {
  let ends = 0;
  const pool = mode === "end-reject"
    ? native(env.url, () => {
      ends++;
      return Promise.reject(
        new Error("injected native end rejection before close"),
      );
    })
    : await shared(env.driver, env.url, mode === "timeout" ? 350 : 2000);
  const { api, pids, retired, repo, gone } = harness(env, pool);
  const entered = Promise.withResolvers<void>(),
    resume = Promise.withResolvers<void>();
  const stop = new AbortController();
  let calls = 0;
  const owner = api.transaction(async (t) => {
    const seen = await repo(t).read();
    entered.resolve();
    await resume.promise;
    return seen;
  }, { tenant: A, signal: mode === "end-reject" ? stop.signal : undefined })
    .catch(failure);
  const borrow = (signal?: AbortSignal) =>
    api.transaction((tx) => {
      calls++;
      return repo(tx).read();
    }, { tenant: B, signal }).catch(failure);
  let waiter: ReturnType<typeof borrow> | undefined;
  try {
    await deadline(Promise.race([entered.promise, owner]));
    const before = env.log.size();
    waiter = borrow(mode === "abort" ? stop.signal : undefined);
    await until(async () => (await pool.occupancy()).waiting === 1);
    const queued = await pool.occupancy();
    if (mode !== "timeout") stop.abort();
    const refusal = mode === "end-reject" ? null : await deadline(waiter);
    const serverBytes = env.log.size() - before;
    assert.equal(calls, 0);
    if (mode !== "end-reject") {
      assert.equal(refusal, mode === "abort" ? cancelled : timeout);
    }
    resume.resolve();
    const first = await deadline(owner, 4000);
    if (mode === "end-reject") assert.equal(first, cancelled);
    else await until(async () => (await pool.occupancy()).idle === 1);
    const second = await deadline(mode === "end-reject" ? waiter : borrow());
    const replaced = mode === "end-reject" ? await gone() : pids[0] !== pids[1];
    const transcript = env.log.take(...new Set(pids));
    return {
      mode,
      queued,
      refusal,
      serverBytes,
      first,
      second,
      calls,
      replaced,
      ends,
      retired,
      transcript,
      idle: await pool.occupancy(),
    };
  } finally {
    resume.resolve();
    await Promise.allSettled([owner, waiter]);
    await pool.close();
  }
}

async function frames(env: Environment) {
  const { log, sql } = env;
  const pool = await shared(env.driver, env.url);
  const { api, repo, pids, deny, refusals, waiting, retired } = harness(
    env,
    pool,
  );
  const foreign = port(pool, approved);
  let calls = 0, afterExit: Call | undefined;
  const unexpected = () => Promise.resolve(++calls);
  try {
    const result = await api.transaction(async (tx) => {
      const root = repo(tx);
      await deny(
        "foreign-handle",
        () => Promise.resolve().then(() => foreign[env.driver](tx)),
      );
      await deny(
        "mixed-driver",
        () =>
          Promise.resolve().then(() =>
            api[env.driver === "native" ? "effect" : "native"](tx)
          ),
      );
      await deny(
        "foreign-port",
        () => foreign.transaction(unexpected, { tenant: A }),
      );
      await sql("SELECT pg_advisory_lock(19019)");
      const active = root.block();
      try {
        await waiting(block);
        await deny("same-frame-query", root.stale.builder);
        await deny("same-frame-nesting", () => api.transaction(unexpected));
      } finally {
        await sql("SELECT pg_advisory_unlock(19019)");
        await active;
      }
      const suspended = await root.fork?.();
      afterExit = await root.fork?.();
      const enter = Promise.withResolvers<void>(),
        leave = Promise.withResolvers<void>();
      let childLate!: Call;
      const child = api.transaction(async (nested) => {
        const work = repo(nested);
        childLate = await work.fork?.() ?? work.stale.prepared;
        enter.resolve();
        await leave.promise;
        await work.append(33);
        await assert.rejects(
          work.append(1),
          (err) => failure(err) === constraint,
        );
        await deny("caught-constraint", work.stale.builder);
        return 99;
      }).catch(failure);
      try {
        await deadline(Promise.race([enter.promise, child]));
        await deny("sibling-while-active", () => api.transaction(unexpected));
        await deny("parent-while-active", root.stale.prepared);
        if (suspended) await deny("fork-while-suspended", suspended);
      } finally {
        leave.resolve();
      }
      const caught = await child;
      assert.equal(caught, constraint);
      await deny("child-after-exit", childLate);
      return { caught, visible: await root.read() };
    }, { tenant: A });
    if (afterExit) await deny("fork-after-exit", afterExit);
    const transcript = log.take(pids[0]);
    const persisted = await sql("SELECT id FROM parity.items WHERE id>2");
    return { calls, result, refusals, retired, transcript, persisted };
  } finally {
    await pool.close();
  }
}

async function committing(env: Environment, mode: "ack" | "cancel" | "lost") {
  const { sql, log } = env;
  const proxy = mode === "lost" ? disconnect(env.url) : undefined;
  const pool = await shared(env.driver, proxy?.url ?? env.url);
  const { api, pids, retired, repo, waiting, gone } = harness(env, pool);
  const stop = new AbortController();
  let calls = 0;
  await sql("SELECT pg_advisory_lock(19020)");
  const tx = api.transaction(async (handle) => {
    calls++;
    await repo(handle).append(44);
    proxy?.arm("COMMIT");
    return "committed";
  }, { tenant: A, signal: stop.signal }).catch(failure);
  let matched = 0;
  let observed: Record<string, unknown> | undefined;
  try {
    try {
      const { condition, evidence } = await waiting("COMMIT");
      observed = evidence;
      stop.abort();
      if (mode === "cancel") {
        // Only the exact disposable runtime backend currently waiting in the deferred trigger.
        const cancelled = await sql(
          "SELECT pg_cancel_backend(pid) AS sent FROM pg_stat_activity WHERE " +
            condition,
        );
        assert.deepEqual(cancelled.map((x) => x.sent), [true]);
        matched = cancelled.length;
        await deadline(tx);
      }
    } finally {
      await sql("SELECT pg_advisory_unlock(19020)");
    }
    const result = await deadline(tx);
    const second = await api.transaction((t) => repo(t).read(), { tenant: B });
    const replaced = await gone();
    const transcript = log.take(...pids);
    const persisted =
      (await sql("SELECT id FROM parity.items WHERE id>2 ORDER BY id")).map(
        (x) => x.id,
      );
    return {
      mode,
      calls,
      observed,
      aborted: stop.signal.aborted,
      matched,
      result,
      second,
      replaced,
      retired,
      transcript,
      persisted,
      withheld: proxy?.evidence() ?? null,
    };
  } finally {
    await tx;
    try {
      await pool.close();
    } finally {
      await proxy?.close();
    }
    await sql("DELETE FROM parity.items WHERE id>2");
  }
}

export async function boundaries(env: Environment) {
  const queue = [];
  for (const mode of ["abort", "timeout", "end-reject"] as const) {
    if (mode === "end-reject" && env.driver === "effect") continue;
    queue.push(await checkout(env, mode));
  }
  const scopes = await frames(env);
  const commits = [];
  for (const mode of ["ack", "cancel", "lost"] as const) {
    commits.push(await committing(env, mode));
  }
  return { queue, scopes, commits };
}
