import { strict as assert } from "node:assert";
import { eq, sql } from "drizzle-orm";
import { integer, pgSchema, text } from "drizzle-orm/pg-core";
import { Cause, Effect, Exit, Fiber, Option } from "effect";
import type { Driver } from "./pool.ts";
import {
  cancelled,
  failure,
  type Handle,
  mismatch,
  type port,
  type Tenant,
} from "./port.ts";

const parity = pgSchema("parity");
export const items = parity.table("items", {
  id: integer().primaryKey(),
  tenant: text().notNull(),
});
const deferred = parity.table("deferred_key", { id: integer().notNull() });
export const block = "SELECT pg_advisory_xact_lock(19019)";
// The experiment admits exact repository statement shapes, never caller-supplied control SQL.
export const approved = new Set([
  "SELECT 1",
  block,
  'select "id" from "parity"."items" where "parity"."items"."id" = $1',
  'select "id" from "parity"."items" order by "parity"."items"."id"',
  'insert into "parity"."items" ("id", "tenant") values ($1, $2)',
  'insert into "parity"."deferred_key" ("id") values ($1)',
]);

export async function evaluate<A, E>(work: Effect.Effect<A, E>): Promise<A> {
  const result = await Effect.runPromiseExit(work);
  if (Exit.isSuccess(result)) return result.value;
  if (Cause.hasInterruptsOnly(result.cause)) throw cancelled;
  throw Option.getOrThrow(Cause.findErrorOption(result.cause));
}

export async function refused(work: () => Promise<unknown>) {
  let observed: string | undefined;
  await assert.rejects(work, (error) => {
    const reason = failure(error);
    observed = reason.code;
    return reason === mismatch;
  });
  assert(observed);
  return observed;
}

export type Call = () => Promise<unknown>;
export type Work = {
  read: () => Promise<number[]>;
  append: (id: number) => Promise<void>;
  duplicate: () => Promise<void>;
  block: Call;
  interrupt?: () => Promise<void>;
  stale: Record<string, Call>;
  fork?: () => Promise<Call>;
};

export function repository(
  api: ReturnType<typeof port>,
  driver: Driver,
  tx: Handle,
  tenant: Tenant = "tenant-sentinel-A",
): Work {
  const row = (id: number) => ({ id, tenant });
  if (driver === "native") {
    const db = api.native(tx);
    const read = db.select({ id: items.id }).from(items).orderBy(items.id);
    const write = db.insert(items).values(row(99));
    const prepared = read.prepare("retained");
    const ping = db.execute(sql`SELECT 1`);
    const extracted = prepared.execute.bind(prepared);
    return {
      read: async () => (await read).map((r) => r.id),
      append: async (id) => {
        await db.insert(items).values(row(id));
      },
      duplicate: async () => {
        await db.insert(deferred).values({ id: 1 });
      },
      block: async () => await db.execute(sql.raw(block)),
      stale: {
        handle: async () => await api.native(tx).execute(sql`SELECT 1`),
        db: async () => await db.execute(sql`SELECT 1`),
        raw: async () => await ping,
        builder: async () => await read,
        write: async () => await write,
        prepared: () => prepared.execute(),
        extracted: () => extracted(),
      },
    };
  }
  const db = api.effect(tx);
  const read = db.select({ id: items.id }).from(items).orderBy(items.id);
  const write = db.insert(items).values(row(99));
  const prepared = read.prepare("retained");
  const ping = db.execute(sql`SELECT 1`);
  const extracted = prepared.execute.bind(prepared);
  const program = prepared.execute();
  const waiting = Effect.gen(function* () {
    yield* db.execute(sql.raw(block));
  });
  let interrupt: (() => Promise<void>) | undefined;
  return {
    read: () =>
      evaluate(Effect.gen(function* () {
        return (yield* read).map((r) => r.id);
      })),
    append: (id) =>
      evaluate(Effect.gen(function* () {
        yield* db.insert(items).values(row(id));
      })),
    duplicate: () =>
      evaluate(Effect.gen(function* () {
        yield* db.insert(deferred).values({ id: 1 });
      })),
    block: () => {
      const fiber = Effect.runFork(waiting);
      interrupt = () => Effect.runPromise(Fiber.interrupt(fiber));
      return evaluate(Fiber.join(fiber));
    },
    interrupt: () => {
      assert(interrupt);
      return interrupt();
    },
    stale: {
      handle: async () => {
        const db = api.effect(tx);
        return await evaluate(Effect.gen(function* () {
          yield* db.execute(sql`SELECT 1`);
        }));
      },
      db: () =>
        evaluate(Effect.gen(function* () {
          yield* db.execute(sql`SELECT 1`);
        })),
      raw: () =>
        evaluate(Effect.gen(function* () {
          yield* ping;
        })),
      builder: () =>
        evaluate(Effect.gen(function* () {
          yield* read;
        })),
      write: () =>
        evaluate(Effect.gen(function* () {
          yield* write;
        })),
      prepared: () => evaluate(prepared.execute()),
      extracted: () => evaluate(extracted()),
      deferred: () => evaluate(program),
    },
    async fork() {
      const gate = Promise.withResolvers<void>();
      const started = Promise.withResolvers<void>();
      const fiber = await evaluate(Effect.forkDetach(Effect.gen(function* () {
        started.resolve();
        yield* Effect.promise(() => gate.promise);
        return yield* program;
      })));
      await started.promise;
      return () => {
        gate.resolve();
        return evaluate(Fiber.join(fiber));
      };
    },
  };
}

export function lookup(
  api: ReturnType<typeof port>,
  driver: Driver,
  tx: Handle,
) {
  if (driver === "native") {
    const prepared = api.native(tx).select({ id: items.id }).from(items).where(
      eq(items.id, sql.placeholder("key")),
    ).prepare("lookup");
    return async (key: number) =>
      (await prepared.execute({ key })).map((row) => row.id);
  }
  const prepared = api.effect(tx).select({ id: items.id }).from(items).where(
    eq(items.id, sql.placeholder("key")),
  ).prepare("lookup");
  return async (key: number) =>
    (await evaluate(prepared.execute({ key }))).map((row) => row.id);
}
