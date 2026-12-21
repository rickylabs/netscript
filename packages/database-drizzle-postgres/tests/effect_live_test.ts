/**
 * Live PostgreSQL 18.7 integration suite for `@netscript/database-drizzle-postgres/effect`.
 *
 * Set `NETSCRIPT_TEST_POSTGRES_URL` to a PostgreSQL 18 admin URL (0 skips when set;
 * ignored in unit-only CI shards without PG).
 */
import { assert, assertEquals } from '@std/assert';
import { DbError } from '@netscript/database/contracts';
import { sql } from 'drizzle-orm';
import { createPool } from 'drizzle-orm/postgres';
import { Cause, Duration, Effect, Exit, Fiber } from 'effect';
import { defineDatabase, defineDbSpace, postgres } from '../mod.ts';
import {
  type EffectDbTransaction,
  makeNetScriptEffectDbLayer,
  NetScriptEffectDb,
  withEffectDbExecutionContext,
} from '../src/effect/mod.ts';
import { TENANT_ROLE_NAME, TENANT_SETTING_KEY } from '../src/rls/mod.ts';
import {
  createTestDatabase,
  provisionTestPrincipals,
  withDbExecutionContext,
} from '../src/testing/mod.ts';

const adminUrl = Deno.env.get('NETSCRIPT_TEST_POSTGRES_URL')?.trim() ?? '';
const enabled = adminUrl.length > 0;

const TENANT_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const TENANT_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

async function adminExec(url: string, statements: readonly string[]): Promise<void> {
  const pool = createPool({ url, max: 1 });
  try {
    const conn = await pool.acquire();
    try {
      for (const s of statements) await conn.query(s);
    } finally {
      pool.release(conn);
    }
  } finally {
    await pool.end();
  }
}

async function adminQuery<R = Record<string, unknown>>(
  url: string,
  sqlText: string,
  params: readonly unknown[] = [],
): Promise<readonly R[]> {
  const pool = createPool({ url, max: 1 });
  try {
    const conn = await pool.acquire();
    try {
      const res = await conn.query(sqlText, params, { mode: 'object' });
      return res.rows as unknown as readonly R[];
    } finally {
      pool.release(conn);
    }
  } finally {
    await pool.end();
  }
}

async function waitForPgSleep(url: string, databaseName: string, timeoutMs = 5000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const rows = await adminQuery<{ pid: number }>(
      url,
      `SELECT pid FROM pg_catalog.pg_stat_activity
        WHERE datname = $1 AND state = 'active' AND wait_event = 'PgSleep'
          AND pid <> pg_catalog.pg_backend_pid()`,
      [databaseName],
    );
    if (rows.length > 0) return;
    await new Promise((r) => setTimeout(r, 25));
  }
  throw new Error('Timed out waiting to observe PgSleep in pg_stat_activity');
}

Deno.test({
  name:
    'Effect 4.2.0 live PG 18.7: maxConnections=1 two-tenant RLS, missing tenant refusal, deferred fiber context, escaped child fiber refusal, Fiber.interrupt rollback, and bidirectional Promise<->Effect refusal',
  ignore: !enabled,
  async fn() {
    await using testDb = await createTestDatabase({ adminUrl, prefix: 'w3_eff' });
    await adminExec(testDb.url, [
      'CREATE SCHEMA orders',
      `CREATE TABLE orders.items (
        tenant_id uuid NOT NULL DEFAULT pg_catalog.current_setting('${TENANT_SETTING_KEY}', true)::uuid,
        id uuid NOT NULL,
        label text NOT NULL,
        PRIMARY KEY (tenant_id, id)
      )`,
    ]);
    await using principals = await provisionTestPrincipals({
      adminUrl: testDb.url,
      prefix: 'w3e',
      schemas: ['orders'],
      rlsTables: [{ schema: 'orders', table: 'items' }],
      tableGrants: [
        { schema: 'orders', table: 'items', privileges: ['SELECT', 'INSERT', 'UPDATE', 'DELETE'] },
      ],
    });
    await adminExec(testDb.url, [
      `CREATE POLICY ns_tenant_isolation ON orders.items AS PERMISSIVE FOR ALL TO "${TENANT_ROLE_NAME}"
       USING (tenant_id = pg_catalog.current_setting('${TENANT_SETTING_KEY}', true)::uuid)
       WITH CHECK (tenant_id = pg_catalog.current_setting('${TENANT_SETTING_KEY}', true)::uuid)`,
    ]);

    const layer = makeNetScriptEffectDbLayer({
      target: 'main',
      connection: principals.tenantRuntimeUrl,
      maxConnections: 1,
      rlsEnabled: true,
    });

    // Also open a native Promise DB handle for bidirectional mixed-tx refusal checks
    const ordersSpace = defineDbSpace('orders', { schema: {}, rls: { enabled: true } });
    const promiseDb = await defineDatabase({
      targets: { main: postgres({ connection: principals.tenantRuntimeUrl, max: 1 }) },
      spaces: { main: [ordersSpace] },
    }).connect();

    try {
      const program = Effect.gen(function* () {
        const db = yield* NetScriptEffectDb;

        // 1. Missing tenant fails closed with db.rls.denied BEFORE checkout
        const missingExit = yield* Effect.exit(
          db.query((d) => d.execute(sql`SELECT 1`)),
        );
        assert(Exit.isFailure(missingExit));
        const missingErr = Cause.squash(missingExit.cause);
        assert(missingErr instanceof DbError);
        assertEquals(missingErr.code, 'db.rls.denied');

        // 2. Interleaved two tenants on maxConnections: 1 + deferred Effect.delay/Effect.fork
        const workA = Effect.gen(function* () {
          yield* Effect.sleep(Duration.millis(20));
          yield* db.query((d) =>
            d.execute(
              sql`INSERT INTO orders.items (id, label) VALUES (${crypto.randomUUID()}::uuid, 'eff-a')`,
            )
          );
          const res = yield* db.query((d) => d.execute(sql`SELECT label FROM orders.items`));
          return (res.rows as readonly { label: string }[]).map((r) => r.label);
        }).pipe(withEffectDbExecutionContext({ tenantId: TENANT_A }));

        const workB = Effect.gen(function* () {
          yield* db.query((d) =>
            d.execute(
              sql`INSERT INTO orders.items (id, label) VALUES (${crypto.randomUUID()}::uuid, 'eff-b')`,
            )
          );
          const child = yield* Effect.forkChild(
            Effect.gen(function* () {
              yield* Effect.sleep(Duration.millis(15));
              return yield* db.query((d) => d.execute(sql`SELECT label FROM orders.items`));
            }),
          );
          const res = yield* Fiber.join(child);
          return (res.rows as readonly { label: string }[]).map((r) => r.label);
        }).pipe(withEffectDbExecutionContext({ tenantId: TENANT_B }));

        const [labelsA, labelsB] = yield* Effect.all([workA, workB], { concurrency: 'unbounded' });
        assertEquals(labelsA, ['eff-a']);
        assertEquals(labelsB, ['eff-b']);

        // 3. Escaped child fiber touching tx handle after transaction exits -> db.tx.context_mismatch
        let leakedTx: EffectDbTransaction | undefined;
        yield* db.transaction(
          (tx) =>
            Effect.gen(function* () {
              leakedTx = tx;
              yield* tx.run((d) => d.execute(sql`SELECT 1`));
            }),
        ).pipe(withEffectDbExecutionContext({ tenantId: TENANT_A }));

        const escapedExit = yield* Effect.exit(
          leakedTx!.run((d) => d.execute(sql`SELECT 1`)),
        );
        assert(Exit.isFailure(escapedExit));
        const escapedErr = Cause.squash(escapedExit.cause);
        assert(escapedErr instanceof DbError);
        assertEquals(escapedErr.code, 'db.tx.context_mismatch');

        // 4. Observed pg_sleep + Fiber.interrupt after insert -> rollback + poolStats.used === 0 + empty GUC
        const interruptFiber = yield* Effect.forkChild(
          db.transaction((tx) =>
            Effect.gen(function* () {
              yield* tx.run((d) =>
                d.execute(
                  sql`INSERT INTO orders.items (id, label) VALUES (${crypto.randomUUID()}::uuid, 'must-rollback-eff')`,
                )
              );
              yield* tx.run((d) => d.execute(sql`SELECT pg_catalog.pg_sleep(10)`));
            })
          ).pipe(withEffectDbExecutionContext({ tenantId: TENANT_A })),
        );

        yield* Effect.promise(() => waitForPgSleep(testDb.url, testDb.databaseName));
        yield* Fiber.interrupt(interruptFiber);
        const intExit = yield* Fiber.await(interruptFiber);
        assert(Exit.isFailure(intExit));

        const statsAfterInt = yield* db.poolStats();
        assertEquals(statsAfterInt.used, 0);

        // Verify empty tenant GUC on non-RLS query and zero committed 'must-rollback-eff' rows
        const gucAfter = yield* db.query(
          (d) =>
            d.execute(sql`SELECT pg_catalog.current_setting(${TENANT_SETTING_KEY}, true) AS g`),
          { rls: false },
        );
        const gucVal = (gucAfter.rows as readonly { g: string | null }[])[0]?.g;
        assert(gucVal === null || gucVal === '');

        // 5a. Bidirectional refusal: Effect tx calling Promise DB -> db.tx.context_mismatch
        const effectToPromiseCode = yield* db.transaction(
          () =>
            Effect.promise(async () => {
              try {
                await withDbExecutionContext({ tenantId: TENANT_A }, () =>
                  promiseDb.withSpaces([ordersSpace], () => Promise.resolve('should-fail')));
                return 'unexpected-success';
              } catch (err) {
                return err instanceof DbError ? err.code : 'wrong-error';
              }
            }),
        ).pipe(withEffectDbExecutionContext({ tenantId: TENANT_A }));
        assertEquals(effectToPromiseCode, 'db.tx.context_mismatch');

        // 5b. Bidirectional refusal: Promise tx calling Effect DB -> db.tx.context_mismatch
        const promiseToEffectCode = yield* Effect.promise(() =>
          withDbExecutionContext(
            { tenantId: TENANT_A },
            () =>
              promiseDb.withSpaces([ordersSpace], async () => {
                const ex = await Effect.runPromiseExit(
                  db.transaction((tx) => tx.run((d) => d.execute(sql`SELECT 1`))).pipe(
                    withEffectDbExecutionContext({ tenantId: TENANT_A }),
                  ),
                );
                if (!Exit.isFailure(ex)) return 'unexpected-success';
                const e = Cause.squash(ex.cause);
                return e instanceof DbError ? e.code : 'wrong-error';
              }),
          )
        );
        assertEquals(promiseToEffectCode, 'db.tx.context_mismatch');

        return 'effect-live-ok';
      });

      const outcome = await Effect.runPromise(program.pipe(Effect.provide(layer)));
      assertEquals(outcome, 'effect-live-ok');

      // Admin verifies only the 2 committed rows exist (interrupted insert rolled back)
      const rows = await adminQuery<{ label: string }>(
        testDb.url,
        'SELECT label FROM orders.items ORDER BY label ASC',
      );
      assertEquals(rows.map((r) => r.label), ['eff-a', 'eff-b']);
    } finally {
      await promiseDb.close();
    }
  },
});
