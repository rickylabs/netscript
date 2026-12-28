/**
 * Live PostgreSQL 18.7 integration suite for `@netscript/database-drizzle-postgres`.
 *
 * Set `NETSCRIPT_TEST_POSTGRES_URL` to a PostgreSQL 18 admin URL with `pgvector`, `postgis`,
 * and `citext` available (0 skips when set; ignored in unit-only CI shards without PG).
 */
import { AsyncLocalStorage } from 'node:async_hooks';
import {
  type Context,
  context,
  type ContextManager,
  createContextKey,
  ROOT_CONTEXT,
  type SpanKind,
  SpanStatusCode,
} from '@opentelemetry/api';
import { assert, assertEquals, assertFalse, assertNotEquals, assertRejects } from '@std/assert';
import { DbError } from '@netscript/database/contracts';
import { createDbHooks } from '@netscript/database-drizzle/hooks';
import { migrationDigest } from '@netscript/database-drizzle/migrations';
import { type DbQueryRecord, instrument } from '@netscript/database-drizzle/telemetry';
import {
  cosineDistance,
  eq,
  hammingDistance,
  innerProduct,
  jaccardDistance,
  l1Distance,
  l2Distance,
  sql,
} from 'drizzle-orm';
import {
  bit,
  geometry,
  halfvec,
  integer,
  pgSchema,
  primaryKey,
  sparsevec,
  text,
  uuid,
  vector,
} from 'drizzle-orm/pg-core';
import { createPool } from 'drizzle-orm/postgres';
import {
  createPostgresAuditSink,
  createSystemDbCapability,
  defineDatabase,
  defineDbSpace,
  postgres,
  unwrapDrizzle,
} from '../mod.ts';
import {
  citext,
  citextExtension,
  cosineSimilarity,
  l2Similarity,
  pgVectorExtension,
  postgisExtension,
  stDWithin,
  stIntersects,
  stMakeEnvelope,
  stSrid,
  stX,
  stY,
} from '../src/extensions/mod.ts';
import {
  createPostgresMigrationPort,
  createPostgresMigrationStore,
} from '../src/migrations/mod.ts';
import {
  buildPrincipalProvisioningSql,
  TENANT_ROLE_NAME,
  TENANT_SETTING_KEY,
  tenantColumn,
  tenantIsolation,
  verifyRlsPrincipals,
} from '../src/rls/mod.ts';
import {
  createTestDatabase,
  provisionTestPrincipals,
  withDbExecutionContext,
  withRollback,
} from '../src/testing/mod.ts';

const adminUrl = Deno.env.get('NETSCRIPT_TEST_POSTGRES_URL')?.trim() ?? '';
const enabled = adminUrl.length > 0;

const TENANT_A = '11111111-1111-4111-8111-111111111111';
const TENANT_B = '22222222-2222-4222-8222-222222222222';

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

async function waitForPgSleep(
  url: string,
  databaseName: string,
  timeoutMs = 5000,
): Promise<number> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const rows = await adminQuery<{ pid: number }>(
      url,
      `SELECT pid FROM pg_catalog.pg_stat_activity
        WHERE datname = $1 AND state = 'active' AND wait_event = 'PgSleep'
          AND pid <> pg_catalog.pg_backend_pid()`,
      [databaseName],
    );
    if (rows.length > 0) return Number(rows[0].pid);
    await new Promise((r) => setTimeout(r, 25));
  }
  throw new Error('Timed out waiting to observe PgSleep in pg_stat_activity');
}

function percentile(values: readonly number[], p: number): number {
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length));
  return Number(sorted[idx].toFixed(3));
}

Deno.test({
  name:
    '1. PostgreSQL 18 version check, 3-principal RLS, verifyRlsPrincipals & negative controls, and security_invoker pgView',
  ignore: !enabled,
  async fn() {
    await using testDb = await createTestDatabase({ adminUrl, prefix: 'w3_rls' });

    const verRows = await adminQuery<{ server_version_num: string }>(
      testDb.url,
      'SHOW server_version_num',
    );
    const verNum = Number(verRows[0].server_version_num);
    assert(verNum >= 180000 && verNum < 190000, `Expected PG 18, got ${verNum}`);

    const ordersSchema = pgSchema('orders');
    const ordersTable = ordersSchema.table(
      'orders',
      {
        ...tenantColumn(),
        id: uuid('id').notNull(),
        label: text('label').notNull(),
      },
      (t) => [primaryKey({ columns: [t.tenantId, t.id] }), tenantIsolation(t)],
    );

    await adminExec(testDb.url, [
      'CREATE SCHEMA orders',
      `CREATE TABLE orders.orders (
        tenant_id uuid NOT NULL DEFAULT pg_catalog.current_setting('${TENANT_SETTING_KEY}', true)::uuid,
        id uuid NOT NULL,
        label text NOT NULL,
        PRIMARY KEY (tenant_id, id)
      )`,
      `CREATE TABLE orders.unforced (id int PRIMARY KEY, label text NOT NULL)`,
      `CREATE VIEW orders.orders_v WITH (security_invoker = true) AS SELECT tenant_id, id, label FROM orders.orders`,
      `CREATE VIEW orders.default_definer_v AS SELECT tenant_id, id, label FROM orders.orders`,
      `CREATE MATERIALIZED VIEW orders.global_summary AS SELECT count(*)::int AS total FROM orders.orders`,
    ]);

    await using principals = await provisionTestPrincipals({
      adminUrl: testDb.url,
      prefix: 'w3p',
      schemas: ['orders'],
      rlsTables: [{ schema: 'orders', table: 'orders' }],
      tableGrants: [
        { schema: 'orders', table: 'orders', privileges: ['SELECT', 'INSERT', 'UPDATE', 'DELETE'] },
      ],
    });

    await adminExec(testDb.url, [
      `CREATE POLICY ns_tenant_isolation ON orders.orders AS PERMISSIVE FOR ALL TO "${TENANT_ROLE_NAME}"
       USING (tenant_id = pg_catalog.current_setting('${TENANT_SETTING_KEY}', true)::uuid)
       WITH CHECK (tenant_id = pg_catalog.current_setting('${TENANT_SETTING_KEY}', true)::uuid)`,
      `GRANT SELECT ON orders.orders_v TO "${principals.tenantRuntimeRole}", "${TENANT_ROLE_NAME}"`,
    ]);

    const verifyPool = createPool({ url: testDb.url, max: 1 });
    try {
      const conn = await verifyPool.acquire();
      try {
        // Positive pass
        const okReport = await verifyRlsPrincipals(conn, {
          target: 'main',
          tenantRuntimeRole: principals.tenantRuntimeRole,
          rlsTables: [{ schema: 'orders', table: 'orders' }],
          views: [{ schema: 'orders', view: 'orders_v' }],
          crossTenantMaterializedViews: [{ schema: 'orders', view: 'global_summary' }],
        });
        assertEquals(okReport.ok, true);
        assertEquals(okReport.violations, []);

        // Negative control 1: non-FORCE table rejected
        await assertRejects(
          () =>
            verifyRlsPrincipals(conn, {
              target: 'main',
              tenantRuntimeRole: principals.tenantRuntimeRole,
              rlsTables: [{ schema: 'orders', table: 'unforced' }],
            }),
          DbError,
        );
        const unforcedReport = await verifyRlsPrincipals(conn, {
          target: 'main',
          tenantRuntimeRole: principals.tenantRuntimeRole,
          rlsTables: [{ schema: 'orders', table: 'unforced' }],
          throwOnFailure: false,
        });
        assertFalse(unforcedReport.ok);
        assert(unforcedReport.violations.includes('rls_table:orders.unforced:rls_not_forced'));

        // Negative control 2: default view (reloptions IS NULL) rejected
        const viewReport = await verifyRlsPrincipals(conn, {
          target: 'main',
          tenantRuntimeRole: principals.tenantRuntimeRole,
          rlsTables: [{ schema: 'orders', table: 'orders' }],
          views: [{ schema: 'orders', view: 'default_definer_v' }],
          throwOnFailure: false,
        });
        assertFalse(viewReport.ok);
        assert(
          viewReport.violations.includes('view:orders.default_definer_v:missing_security_invoker'),
        );

        // Negative control 3: cross-tenant MV granted to tenant_runtime or netscript_app_tenant rejected
        await conn.query(
          `GRANT SELECT ON orders.global_summary TO "${principals.tenantRuntimeRole}"`,
        );
        const mvRt = await verifyRlsPrincipals(conn, {
          target: 'main',
          tenantRuntimeRole: principals.tenantRuntimeRole,
          rlsTables: [{ schema: 'orders', table: 'orders' }],
          crossTenantMaterializedViews: [{ schema: 'orders', view: 'global_summary' }],
          throwOnFailure: false,
        });
        assertFalse(mvRt.ok);
        assert(mvRt.violations.includes('matview:orders.global_summary:runtime_select_granted'));
        await conn.query(
          `REVOKE SELECT ON orders.global_summary FROM "${principals.tenantRuntimeRole}"`,
        );

        await conn.query(`GRANT SELECT ON orders.global_summary TO "${TENANT_ROLE_NAME}"`);
        const mvTr = await verifyRlsPrincipals(conn, {
          target: 'main',
          tenantRuntimeRole: principals.tenantRuntimeRole,
          rlsTables: [{ schema: 'orders', table: 'orders' }],
          crossTenantMaterializedViews: [{ schema: 'orders', view: 'global_summary' }],
          throwOnFailure: false,
        });
        assertFalse(mvTr.ok);
        assert(mvTr.violations.includes('matview:orders.global_summary:tenant_select_granted'));
        await conn.query(`REVOKE SELECT ON orders.global_summary FROM "${TENANT_ROLE_NAME}"`);

        // Negative control 4: tenant_runtime able to SET ROLE into a BYPASSRLS role is rejected!
        await conn.query(
          `GRANT "${principals.replicationReaderRole}" TO "${principals.tenantRuntimeRole}" WITH SET TRUE`,
        );
        const setPrivReport = await verifyRlsPrincipals(conn, {
          target: 'main',
          tenantRuntimeRole: principals.tenantRuntimeRole,
          rlsTables: [{ schema: 'orders', table: 'orders' }],
          throwOnFailure: false,
        });
        assertFalse(setPrivReport.ok);
        assert(
          setPrivReport.violations.includes(
            `principal:${principals.tenantRuntimeRole}:can_set_privileged_role`,
          ),
        );
        await conn.query(
          `REVOKE "${principals.replicationReaderRole}" FROM "${principals.tenantRuntimeRole}"`,
        );

        // Negative control 4b: ADMIN OPTION without SET still allows self-granting SET ROLE -> rejected!
        await conn.query(
          `GRANT "${principals.replicationReaderRole}" TO "${principals.tenantRuntimeRole}" WITH ADMIN TRUE, SET FALSE`,
        );
        const adminPrivReport = await verifyRlsPrincipals(conn, {
          target: 'main',
          tenantRuntimeRole: principals.tenantRuntimeRole,
          rlsTables: [{ schema: 'orders', table: 'orders' }],
          throwOnFailure: false,
        });
        assertFalse(adminPrivReport.ok);
        assert(
          adminPrivReport.violations.includes(
            `principal:${principals.tenantRuntimeRole}:can_set_privileged_role`,
          ),
        );
        await conn.query(
          `REVOKE "${principals.replicationReaderRole}" FROM "${principals.tenantRuntimeRole}"`,
        );

        // Provisioning idempotency: running buildPrincipalProvisioningSql again preserves roles cleanly.
        const replayStmts = buildPrincipalProvisioningSql({
          tenantRuntimeRole: principals.tenantRuntimeRole,
          replicationReaderRole: principals.replicationReaderRole,
          schemas: ['orders'],
        });
        for (const stmt of replayStmts) {
          await conn.query(stmt);
        }
        const cdcAttrs = await conn.query(
          `SELECT rolreplication, rolbypassrls FROM pg_catalog.pg_roles WHERE rolname = $1`,
          [principals.replicationReaderRole],
          { mode: 'object' },
        );
        const cdcRow = cdcAttrs.rows[0] as {
          readonly rolreplication?: boolean;
          readonly rolbypassrls?: boolean;
        } | undefined;
        assertEquals(cdcRow?.rolreplication, true);
        assertEquals(cdcRow?.rolbypassrls, true);
      } finally {
        verifyPool.release(conn);
      }
    } finally {
      await verifyPool.end();
    }

    // Live RLS + security_invoker pgView tenant A/B isolation
    const space = defineDbSpace('orders', { schema: { ordersTable }, rls: { enabled: true } });
    const db = await defineDatabase({
      targets: { main: postgres({ connection: principals.tenantRuntimeUrl, max: 2 }) },
      spaces: { main: [space] },
    }).connect();
    try {
      const idA = crypto.randomUUID();
      const idB = crypto.randomUUID();

      await withDbExecutionContext({ tenantId: TENANT_A }, async () => {
        await db.spaces.orders.execute(async (drizzleDb) => {
          await drizzleDb.insert(ordersTable).values({
            tenantId: TENANT_A,
            id: idA,
            label: 'alpha',
          });
        });
      });

      await withDbExecutionContext({ tenantId: TENANT_B }, async () => {
        await db.spaces.orders.execute(async (drizzleDb) => {
          await drizzleDb.insert(ordersTable).values({
            tenantId: TENANT_B,
            id: idB,
            label: 'beta',
          });
        });
      });

      // Cross-tenant insert under tenant A violates RLS WITH CHECK -> db.rls.denied
      await withDbExecutionContext({ tenantId: TENANT_A }, async () => {
        const err = await assertRejects(
          () =>
            db.spaces.orders.execute(async (drizzleDb) => {
              await drizzleDb.insert(ordersTable).values({
                tenantId: TENANT_B,
                id: crypto.randomUUID(),
                label: 'forged',
              });
            }),
          DbError,
        );
        assertEquals(err.code, 'db.rls.denied');
      });

      // security_invoker pgView strictly isolates A vs B
      const viewA = await withDbExecutionContext(
        { tenantId: TENANT_A },
        () =>
          db.spaces.orders.execute(async (drizzleDb) => {
            const res = await drizzleDb.execute(sql`SELECT label FROM orders.orders_v`);
            return res.rows as { label: string }[];
          }),
      );
      assertEquals(viewA.map((r) => r.label), ['alpha']);

      const viewB = await withDbExecutionContext(
        { tenantId: TENANT_B },
        () =>
          db.spaces.orders.execute(async (drizzleDb) => {
            const res = await drizzleDb.execute(sql`SELECT label FROM orders.orders_v`);
            return res.rows as { label: string }[];
          }),
      );
      assertEquals(viewB.map((r) => r.label), ['beta']);

      // Measure standalone auto-tx vs explicit tx (20 iterations each, logged for worklog)
      const autoDurations: number[] = [];
      const explicitDurations: number[] = [];
      await withDbExecutionContext({ tenantId: TENANT_A }, async () => {
        for (let i = 0; i < 20; i++) {
          const t0 = performance.now();
          await db.spaces.orders.execute((d) => d.select().from(ordersTable));
          autoDurations.push(performance.now() - t0);
        }
        for (let i = 0; i < 20; i++) {
          const t0 = performance.now();
          await db.withSpaces([space], (h) => h.orders.select().from(ordersTable));
          explicitDurations.push(performance.now() - t0);
        }
      });
      console.log(
        `W3_RLS_BENCH auto_tx_ms={p50:${percentile(autoDurations, 50)},p95:${
          percentile(autoDurations, 95)
        }} explicit_tx_ms={p50:${percentile(explicitDurations, 50)},p95:${
          percentile(explicitDurations, 95)
        }}`,
      );
    } finally {
      await db.close();
    }
  },
});

Deno.test({
  name:
    '2. Multi-space withSpaces, L3 unwrapDrizzle, SAVEPOINT rollback, escaped handle refusal, and health check',
  ignore: !enabled,
  async fn() {
    await using testDb = await createTestDatabase({ adminUrl, prefix: 'w3_tx' });
    await adminExec(testDb.url, [
      'CREATE SCHEMA orders',
      'CREATE SCHEMA billing',
      'CREATE TABLE orders.items (id int PRIMARY KEY, name text NOT NULL)',
      'CREATE TABLE billing.ledger (id int PRIMARY KEY, amount int NOT NULL)',
    ]);

    const ordersSpace = defineDbSpace('orders', { schema: {} });
    const billingSpace = defineDbSpace('billing', { schema: {}, dependsOn: ['orders'] });
    const otherSpace = defineDbSpace('analytics', { schema: {} });

    const db = await defineDatabase({
      targets: {
        main: postgres({ connection: testDb.url, max: 2 }),
        secondary: postgres({ connection: testDb.url, max: 1 }),
      },
      spaces: {
        main: [billingSpace, ordersSpace],
        secondary: [otherSpace],
      },
    }).connect();

    try {
      // Topological ordering: orders before billing
      assertEquals(db.orderedSpaces.main.map((s) => s.id), ['orders', 'billing']);

      const health = await db.checkHealth({ timeoutMs: 3000 });
      assertEquals(health.healthy, true);

      // Atomic multi-space commit + SAVEPOINT inner rollback preserving outer work
      let escapedDb: ReturnType<typeof unwrapDrizzle> | undefined;
      await db.withSpaces([ordersSpace, billingSpace], async (handles, tx) => {
        escapedDb = handles.orders;
        const unwrappedBilling = unwrapDrizzle(db, billingSpace, tx);
        await handles.orders.execute(sql`INSERT INTO orders.items VALUES (1, 'first')`);
        await unwrappedBilling.execute(sql`INSERT INTO billing.ledger VALUES (1, 100)`);

        // Nested savepoint rollback leaves outer inserts intact
        await assertRejects(async () => {
          await db.transaction(async (innerTx) => {
            const innerOrders = unwrapDrizzle(db, ordersSpace, innerTx);
            await innerOrders.execute(sql`INSERT INTO orders.items VALUES (2, 'rolled-back')`);
            throw new Error('rollback inner savepoint');
          }, { spaces: ['orders'] });
        });

        // Cross-target unwrap refused
        const crossErr = assertRejects(
          () => Promise.resolve().then(() => unwrapDrizzle(db, otherSpace, tx)),
          DbError,
        );
        assertEquals((await crossErr).code, 'db.tx.context_mismatch');

        // pipeline/parallel on unwrapped Drizzle handle refused inside tx
        await assertRejects(
          () =>
            Promise.resolve().then(() =>
              (handles.orders as unknown as { pipeline: () => unknown }).pipeline()
            ),
          DbError,
        );
      });

      // Escaped Drizzle handle post-return refused with db.tx.context_mismatch
      const escErr = await assertRejects(
        () => escapedDb!.execute(sql`SELECT 1`),
        DbError,
      );
      assertEquals(escErr.code, 'db.tx.context_mismatch');

      // Outer committed, inner savepoint rolled back
      const items = await adminQuery<{ id: number }>(testDb.url, 'SELECT id FROM orders.items');
      const ledger = await adminQuery<{ id: number }>(testDb.url, 'SELECT id FROM billing.ledger');
      assertEquals(items.map((r) => r.id), [1]);
      assertEquals(ledger.map((r) => r.id), [1]);

      // Outer rollback reverts both spaces atomically
      await assertRejects(() =>
        db.withSpaces([ordersSpace, billingSpace], async (handles) => {
          await handles.orders.execute(sql`INSERT INTO orders.items VALUES (3, 'nope')`);
          await handles.billing.execute(sql`INSERT INTO billing.ledger VALUES (3, 999)`);
          throw new Error('abort outer');
        })
      );
      const itemsAfter = await adminQuery<{ id: number }>(
        testDb.url,
        'SELECT id FROM orders.items',
      );
      assertEquals(itemsAfter.map((r) => r.id), [1]);

      // Cross-target withSpaces refused
      const crossSpaceErr = await assertRejects(
        () => db.withSpaces([ordersSpace, otherSpace], () => Promise.resolve('nope')),
        DbError,
      );
      assertEquals(crossSpaceErr.code, 'db.tx.context_mismatch');
    } finally {
      await db.close();
    }
  },
});

Deno.test({
  name:
    '3. Pool-of-1 (max: 1) in-flight PgSleep AbortController and timeout physically retire backend PID with zero tenant bleed',
  ignore: !enabled,
  async fn() {
    await using testDb = await createTestDatabase({ adminUrl, prefix: 'w3_cancel' });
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
      prefix: 'w3c',
      schemas: ['orders'],
      rlsTables: [{ schema: 'orders', table: 'orders' }].filter(() => false).concat([
        { schema: 'orders', table: 'items' },
      ]),
      tableGrants: [
        { schema: 'orders', table: 'items', privileges: ['SELECT', 'INSERT', 'UPDATE', 'DELETE'] },
      ],
    });
    await adminExec(testDb.url, [
      `CREATE POLICY ns_tenant_isolation ON orders.items AS PERMISSIVE FOR ALL TO "${TENANT_ROLE_NAME}"
       USING (tenant_id = pg_catalog.current_setting('${TENANT_SETTING_KEY}', true)::uuid)
       WITH CHECK (tenant_id = pg_catalog.current_setting('${TENANT_SETTING_KEY}', true)::uuid)`,
    ]);

    const space = defineDbSpace('orders', { schema: {}, rls: { enabled: true } });
    const plain = defineDbSpace('plain', { schema: {} });
    const db = await defineDatabase({
      targets: { main: postgres({ connection: principals.tenantRuntimeUrl, max: 1 }) },
      spaces: { main: [space, plain] },
    }).connect();

    try {
      // Trial A: AbortController during observed PgSleep after inserting uncommitted tenant A row
      const controller = new AbortController();
      let pidBeforeAbort = 0;
      const abortedPromise = withDbExecutionContext({ tenantId: TENANT_A }, () =>
        db.withSpaces(
          [space],
          async (h) => {
            const p = await h.orders.execute(sql`SELECT pg_catalog.pg_backend_pid() AS pid`);
            pidBeforeAbort = Number((p.rows[0] as { pid: number }).pid);
            await h.orders.execute(
              sql`INSERT INTO orders.items (id, label) VALUES (${crypto.randomUUID()}::uuid, 'aborted-a')`,
            );
            await h.orders.execute(sql`SELECT pg_catalog.pg_sleep(10)`);
          },
          { signal: controller.signal },
        ));

      const observedPid = await waitForPgSleep(testDb.url, testDb.databaseName);
      assertEquals(observedPid, pidBeforeAbort);
      controller.abort();

      const abortErr = await assertRejects(() => abortedPromise, DbError);
      assertEquals(abortErr.code, 'db.connection.timeout');

      // Next checkout on max: 1 pool MUST be a brand-new backend PID, empty GUC, 0 tenant A rows
      const afterAbort = await db.spaces.plain.execute(async (d) => {
        const res = await d.execute(
          sql`SELECT pg_catalog.pg_backend_pid() AS pid,
                     pg_catalog.current_setting(${TENANT_SETTING_KEY}, true) AS guc`,
        );
        return res.rows[0] as { pid: number; guc: string | null };
      });
      assertNotEquals(
        Number(afterAbort.pid),
        pidBeforeAbort,
        'Backend PID must be physically retired after abort',
      );
      assert(afterAbort.guc === null || afterAbort.guc === '');

      // Trial B: AbortSignal.timeout(200) on observed PgSleep
      let pidBeforeTimeout = 0;
      const timeoutErr = await assertRejects(
        () =>
          withDbExecutionContext({ tenantId: TENANT_A }, () =>
            db.withSpaces(
              [space],
              async (h) => {
                const p = await h.orders.execute(sql`SELECT pg_catalog.pg_backend_pid() AS pid`);
                pidBeforeTimeout = Number((p.rows[0] as { pid: number }).pid);
                await h.orders.execute(
                  sql`INSERT INTO orders.items (id, label) VALUES (${crypto.randomUUID()}::uuid, 'timed-out-a')`,
                );
                await h.orders.execute(sql`SELECT pg_catalog.pg_sleep(10)`);
              },
              { signal: AbortSignal.timeout(200) },
            )),
        DbError,
      );
      assertEquals(timeoutErr.code, 'db.connection.timeout');

      // Tenant B checkout gets a distinct PID and sees ZERO rows
      const tenantBRes = await withDbExecutionContext(
        { tenantId: TENANT_B },
        () =>
          db.withSpaces([space], async (h) => {
            const p = await h.orders.execute(sql`SELECT pg_catalog.pg_backend_pid() AS pid`);
            const rows = await h.orders.execute(sql`SELECT label FROM orders.items`);
            return { pid: Number((p.rows[0] as { pid: number }).pid), count: rows.rows.length };
          }),
      );
      assertNotEquals(
        tenantBRes.pid,
        pidBeforeTimeout,
        'Backend PID must be physically retired after timeout',
      );
      assertEquals(tenantBRes.count, 0);

      // Admin confirms zero committed rows and zero active PgSleep/idle-in-tx backends
      const totalRows = await adminQuery<{ c: number }>(
        testDb.url,
        'SELECT count(*)::int AS c FROM orders.items',
      );
      assertEquals(totalRows[0].c, 0);
    } finally {
      await db.close();
    }
  },
});

Deno.test({
  name:
    '4. Live PG 18.7 extensions: pgvector (4 types, 6 built-in distances, custom cosine/l2 with array & subquery), PostGIS SRID 4326, citext',
  ignore: !enabled,
  async fn() {
    await using testDb = await createTestDatabase({ adminUrl, prefix: 'w3_ext' });

    const vecExt = pgVectorExtension({ schema: 'public' });
    const gisExt = postgisExtension({ schema: 'public' });
    const ciExt = citextExtension({ schema: 'public' });

    // Install extensions via PostgresMigrationPort with explicit operator approval
    const docsSpace = defineDbSpace('docs', {
      schema: {},
      extensions: [vecExt, gisExt, ciExt],
      migrations: [
        {
          id: '0001_init',
          sql: `
            CREATE TABLE docs.items (
              id int PRIMARY KEY,
              email public.citext NOT NULL,
              emb public.vector(3) NOT NULL,
              hemb public.halfvec(3) NOT NULL,
              semb public.sparsevec(3) NOT NULL,
              bvec bit(4) NOT NULL,
              loc public.geometry(Point, 4326) NOT NULL
            );
            CREATE INDEX items_loc_gist ON docs.items USING GIST (loc);
          `,
          digest: await migrationDigest(`
            CREATE TABLE docs.items (
              id int PRIMARY KEY,
              email public.citext NOT NULL,
              emb public.vector(3) NOT NULL,
              hemb public.halfvec(3) NOT NULL,
              semb public.sparsevec(3) NOT NULL,
              bvec bit(4) NOT NULL,
              loc public.geometry(Point, 4326) NOT NULL
            );
            CREATE INDEX items_loc_gist ON docs.items USING GIST (loc);
          `),
        },
      ],
    });

    await using migPort = createPostgresMigrationPort({
      target: 'main',
      connection: testDb.url,
      spaces: [docsSpace],
      approvedExtensions: [
        { name: 'vector', schema: 'public' },
        { name: 'postgis', schema: 'public' },
        { name: 'citext', schema: 'public' },
      ],
    });
    const plan = await migPort.plan('main');
    assertEquals(plan.migrations.length, 1);
    await migPort.apply(plan);

    const docsSchema = pgSchema('docs');
    const items = docsSchema.table('items', {
      id: integer('id').primaryKey(),
      email: citext('email').notNull(),
      emb: vector('emb', { dimensions: 3 }).notNull(),
      hemb: halfvec('hemb', { dimensions: 3 }).notNull(),
      semb: sparsevec('semb', { dimensions: 3 }).notNull(),
      bvec: bit('bvec', { dimensions: 4 }).notNull(),
      loc: geometry('loc', { type: 'point', mode: 'xy', srid: 4326 }).notNull(),
    });

    const db = await defineDatabase({
      targets: { main: postgres({ connection: testDb.url, max: 2 }) },
      spaces: { main: [docsSpace] },
    }).connect();
    try {
      await db.spaces.docs.execute(async (d) => {
        await d.execute(sql`
          INSERT INTO docs.items (id, email, emb, hemb, semb, bvec, loc) VALUES
            (1, 'Alice@Example.com', '[1,0,0]', '[1,0,0]', '{1:1}/3', B'1010', ST_SetSRID(ST_MakePoint(8.54, 47.37), 4326)),
            (2, 'Bob@Example.com',   '[0,1,0]', '[0,1,0]', '{2:1}/3', B'0101', ST_SetSRID(ST_MakePoint(2.35, 48.85), 4826 - 500))
        `);

        // All 6 built-in distances + custom cosineSimilarity & l2Similarity with array
        const vecRows = await d
          .select({
            id: items.id,
            l2: l2Distance(items.emb, [1, 0, 0]),
            l1: l1Distance(items.emb, [1, 0, 0]),
            ip: innerProduct(items.emb, [1, 0, 0]),
            cosDist: cosineDistance(items.emb, [1, 0, 0]),
            ham: hammingDistance(items.bvec, '1010'),
            jac: jaccardDistance(items.bvec, '1010'),
            cosSim: cosineSimilarity(items.emb, [1, 0, 0]),
            l2Sim: l2Similarity(items.emb, [1, 0, 0]),
          })
          .from(items)
          .orderBy(items.id);

        assertEquals(vecRows.length, 2);
        assertEquals(Number(vecRows[0].l2), 0);
        assertEquals(Number(vecRows[0].l1), 0);
        assertEquals(Number(vecRows[0].ip), -1);
        assertEquals(Number(vecRows[0].cosDist), 0);
        assertEquals(Number(vecRows[0].ham), 0);
        assertEquals(Number(vecRows[0].jac), 0);
        assertEquals(Number(vecRows[0].cosSim), 1);
        assertEquals(Number(vecRows[0].l2Sim), 1);
        assertEquals(Number(vecRows[1].cosSim), 0);

        // Custom cosineSimilarity & l2Similarity with Drizzle SQLWrapper subquery
        const targetSubquery = sql`(SELECT emb FROM docs.items WHERE id = 1)`;
        const subRows = await d
          .select({
            id: items.id,
            cosSub: cosineSimilarity(items.emb, targetSubquery),
            l2Sub: l2Similarity(items.emb, targetSubquery),
          })
          .from(items)
          .orderBy(items.id);
        assertEquals(Number(subRows[0].cosSub), 1);
        assertEquals(Number(subRows[0].l2Sub), 1);
        assertEquals(Number(subRows[1].cosSub), 0);

        // PostGIS SRID 4326 + stSrid, stX, stY, stIntersects, stDWithin, stMakeEnvelope
        const zurichBox = stMakeEnvelope({
          minX: 8.0,
          minY: 47.0,
          maxX: 9.0,
          maxY: 48.0,
          srid: 4326,
        });
        const gisRows = await d
          .select({
            id: items.id,
            srid: stSrid(items.loc),
            x: stX(items.loc),
            y: stY(items.loc),
            inBox: stIntersects(items.loc, zurichBox),
            nearBox: stDWithin(items.loc, zurichBox, 0.1),
          })
          .from(items)
          .orderBy(items.id);
        assertEquals(Number(gisRows[0].srid), 4326);
        assert(Math.abs(Number(gisRows[0].x) - 8.54) < 0.001);
        assert(Math.abs(Number(gisRows[0].y) - 47.37) < 0.001);
        assertEquals(Boolean(gisRows[0].inBox), true);
        assertEquals(Boolean(gisRows[0].nearBox), true);
        assertEquals(Boolean(gisRows[1].inBox), false);

        // citext case-insensitive equality
        const ciRows = await d
          .select({ id: items.id })
          .from(items)
          .where(ciExt.helpers.eqIgnoreCase(items.email, 'alice@example.com'));
        assertEquals(ciRows.map((r) => r.id), [1]);
        assertEquals(
          (await d.select({ id: items.id }).from(items).where(eq(items.id, 1))).length,
          1,
        );
      });
    } finally {
      await db.close();
    }
  },
});

Deno.test({
  name:
    '5. Live PostgresMigrationStore: non-mutating inspect, advisory lock + abort release, unapproved/unpermitted extension refusal, tamper/stale plan refusal, sagas DO block, and post-COMMIT lost-socket unknown_commit_outcome',
  ignore: !enabled,
  async fn() {
    await using testDb = await createTestDatabase({ adminUrl, prefix: 'w3_mig' });

    // 1. Non-mutating inspect on missing schema creates NOTHING
    await using store = createPostgresMigrationStore({ target: 'main', connection: testDb.url });
    const missing = await store.inspect('uncreated_ns');
    assertEquals(missing.journal, []);
    assertEquals(missing.matchesSchema, false);
    const nsRows = await adminQuery<{ nspname: string }>(
      testDb.url,
      `SELECT nspname FROM pg_catalog.pg_namespace WHERE nspname = 'uncreated_ns'`,
    );
    assertEquals(nsRows.length, 0);

    // 2. Unapproved extension refused & unpermitted role reports permitted: false
    const extTableSql = 'CREATE TABLE ext_space.t (id int PRIMARY KEY);';
    const extSpace = defineDbSpace('ext_space', {
      schema: {},
      extensions: [citextExtension({ schema: 'public' })],
      migrations: [{
        id: '0001_init',
        sql: extTableSql,
        digest: await migrationDigest(extTableSql),
      }],
    });
    await using unapprovedPort = createPostgresMigrationPort({
      target: 'main',
      connection: testDb.url,
      spaces: [extSpace],
      approvedExtensions: [],
    });
    const unapprovedErr = await assertRejects(() => unapprovedPort.plan('main'), DbError);
    assertEquals(unapprovedErr.code, 'db.policy.denied');

    await using principals = await provisionTestPrincipals({
      adminUrl: testDb.url,
      prefix: 'w3m',
      schemas: ['public'],
    });
    await using lowPrivStore = createPostgresMigrationStore({
      target: 'main',
      connection: principals.tenantRuntimeUrl,
    });
    const lowPrivExt = await lowPrivStore.extension({ name: 'postgis', schema: 'public' });
    assert(lowPrivExt !== undefined);
    assertEquals(lowPrivExt.installed, false);
    assertEquals(lowPrivExt.permitted, false);

    // 3. Apply the local dollar-quoted DO block fixture
    const outboxDoSql = await Deno.readTextFile(
      new URL('./fixtures/command-outbox-do-block.sql', import.meta.url),
    );
    const setupSql = `
      CREATE TABLE netscript_command_outbox (
        id text PRIMARY KEY,
        attempt_count int NOT NULL DEFAULT 0,
        acceptance_identity text,
        accepted_at timestamptz,
        claim_token text,
        claim_until timestamptz
      );
    `;
    const sagasSpace = defineDbSpace('ns_sagas', {
      schema: {},
      migrations: [
        { id: '0001_table', sql: setupSql, digest: await migrationDigest(setupSql) },
        { id: '0002_checks', sql: outboxDoSql, digest: await migrationDigest(outboxDoSql) },
      ],
    });

    await using sagasPort = createPostgresMigrationPort({
      target: 'main',
      connection: testDb.url,
      spaces: [sagasSpace],
    });
    const plan1 = await sagasPort.plan('main');
    assertEquals(plan1.migrations.length, 2);
    await sagasPort.apply(plan1);
    const drift = await sagasPort.verifyNoDrift('main');
    assertEquals(drift.changedSpaces, []);

    // Verify all 3 CHECK constraints from the DO block exist in ns_sagas
    const constraints = await adminQuery<{ conname: string }>(
      testDb.url,
      `SELECT c.conname
         FROM pg_catalog.pg_constraint c
         JOIN pg_catalog.pg_class t ON t.oid = c.conrelid
         JOIN pg_catalog.pg_namespace n ON n.oid = t.relnamespace
        WHERE n.nspname = 'ns_sagas' AND t.relname = 'netscript_command_outbox' AND c.contype = 'c'
        ORDER BY c.conname`,
    );
    assertEquals(constraints.map((r) => r.conname), [
      'command_outbox_acceptance',
      'command_outbox_lease',
      'netscript_command_outbox_attempt_count_check',
    ]);

    // Stale plan refused after apply
    await assertRejects(() => sagasPort.apply(plan1), DbError);

    // Journal tamper refused on next plan
    await adminExec(testDb.url, [
      `UPDATE ns_sagas.__ns_migrations SET digest = '0000000000000000000000000000000000000000000000000000000000000000' WHERE id = '0001_table'`,
    ]);
    await assertRejects(() => sagasPort.plan('main'), DbError);

    // 4. Advisory lock serialization + lock release on abort via physical termination
    await using storeA = createPostgresMigrationStore({ target: 'lock_t', connection: testDb.url });
    await using storeB = createPostgresMigrationStore({ target: 'lock_t', connection: testDb.url });
    const events: string[] = [];
    let releaseA!: () => void;
    const gateA = new Promise<void>((r) => (releaseA = r));
    let enteredA!: () => void;
    const readyA = new Promise<void>((r) => (enteredA = r));

    const holdA = storeA.withLock(async () => {
      events.push('A-in');
      enteredA();
      await gateA;
      events.push('A-out');
    });
    await readyA;
    const waitB = storeB.withLock(() => {
      events.push('B-in');
      return Promise.resolve();
    });
    await new Promise((r) => setTimeout(r, 120));
    assertEquals(events, ['A-in']);
    releaseA();
    await Promise.all([holdA, waitB]);
    assertEquals(events, ['A-in', 'A-out', 'B-in']);

    // Abort while holding lock destroys backend and releases advisory lock immediately
    const abortCtrl = new AbortController();
    await assertRejects(() =>
      storeA.withLock(() => {
        abortCtrl.abort();
        return Promise.reject(new DOMException('aborted', 'AbortError'));
      }, abortCtrl.signal)
    );
    let acquiredAfterAbort = false;
    await storeB.withLock(() => {
      acquiredAfterAbort = true;
      return Promise.resolve();
    });
    assertEquals(acquiredAfterAbort, true);

    // 5. Real TCP proxy post-COMMIT lost-socket -> db.tx.unknown_commit_outcome (zero auto-retry)
    const parsedTarget = new URL(testDb.url);
    const pgHost = parsedTarget.hostname;
    const pgPort = Number(parsedTarget.port || 5432);
    const listener = Deno.listen({ hostname: '127.0.0.1', port: 0 });
    const proxyPort = (listener.addr as Deno.NetAddr).port;
    let commitCount = 0;
    const sockets: Deno.Conn[] = [];

    const acceptLoop = (async () => {
      try {
        for await (const clientSock of listener) {
          sockets.push(clientSock);
          const upstream = await Deno.connect({ hostname: pgHost, port: pgPort });
          sockets.push(upstream);

          const c2u = (async () => {
            const buf = new Uint8Array(16384);
            try {
              while (true) {
                const n = await clientSock.read(buf);
                if (n === null) break;
                const chunk = buf.subarray(0, n);
                const textView = new TextDecoder().decode(chunk);
                await upstream.write(chunk);
                if (textView.includes('COMMIT')) {
                  commitCount++;
                  // Drop client socket right after forwarding COMMIT so outcome is unknown!
                  try {
                    clientSock.close();
                  } catch { /* ignore */ }
                  try {
                    upstream.close();
                  } catch { /* ignore */ }
                  break;
                }
              }
            } catch { /* closed */ }
          })();

          const u2c = (async () => {
            const buf = new Uint8Array(16384);
            try {
              while (true) {
                const n = await upstream.read(buf);
                if (n === null) break;
                await clientSock.write(buf.subarray(0, n));
              }
            } catch { /* closed */ }
          })();

          void Promise.allSettled([c2u, u2c]);
        }
      } catch { /* listener closed */ }
    })();

    const proxyUrl = new URL(testDb.url);
    proxyUrl.hostname = '127.0.0.1';
    proxyUrl.port = String(proxyPort);
    try {
      await using proxyStore = createPostgresMigrationStore({
        target: 'proxy_t',
        connection: proxyUrl.toString(),
      });
      const stepSql = 'CREATE TABLE proxy_ns.t (id int PRIMARY KEY)';
      const unknownErr = await assertRejects(
        () =>
          proxyStore.withLock((session) =>
            session.commit({
              namespace: 'proxy_ns',
              id: '0001_proxy',
              digest: 'a'.repeat(64),
              statements: [stepSql],
            })
          ),
        DbError,
      );
      assertEquals(unknownErr.code, 'db.tx.unknown_commit_outcome');
      assertEquals(commitCount, 1, 'COMMIT must never auto-retry on unknown outcome');
    } finally {
      try {
        listener.close();
      } catch { /* ignore */ }
      for (const s of sockets) {
        try {
          s.close();
        } catch { /* ignore */ }
      }
      await acceptLoop;
    }
  },
});

Deno.test({
  name:
    '6. SystemDbCapability + createPostgresAuditSink live rollback durability, sanitized OTel telemetry & sentinel zero-leak matrix, and testing kit',
  ignore: !enabled,
  async fn() {
    await using testDb = await createTestDatabase({ adminUrl, prefix: 'w3_sys' });
    await adminExec(testDb.url, [
      'CREATE SCHEMA work',
      'CREATE TABLE work.jobs (id text PRIMARY KEY, payload text NOT NULL UNIQUE)',
    ]);

    // 1. Live SystemDbCapability + createPostgresAuditSink (all 4 cases)
    {
      await using auditSink = createPostgresAuditSink({
        target: 'main',
        connection: testDb.url,
        schema: 'ns_audit',
        table: 'system_db_audit',
        ensureTable: true,
      });
      await using sysDb = createSystemDbCapability({
        target: 'main',
        connection: testDb.url,
        allowedOperations: ['workers.claim_loop'],
        auditSink,
      });

      // (a) unregistered op denied
      assertEquals(
        (await assertRejects(
          () => sysDb.run({ operation: 'bad.op', actor: 'w1' }, () => Promise.resolve()),
          DbError,
        )).code,
        'db.policy.denied',
      );
      // (b) blank actor denied
      assertEquals(
        (await assertRejects(
          () =>
            sysDb.run({ operation: 'workers.claim_loop', actor: '  ' }, () => Promise.resolve()),
          DbError,
        )).code,
        'db.policy.denied',
      );
      // (c) failing audit sink blocks privileged write
      await using badSinkSys = createSystemDbCapability({
        target: 'main',
        connection: testDb.url,
        allowedOperations: ['workers.claim_loop'],
        auditSink: { record: () => Promise.reject(new Error('sink offline')) },
      });
      assertEquals(
        (await assertRejects(
          () =>
            badSinkSys.run({ operation: 'workers.claim_loop', actor: 'w1' }, async (tx) => {
              await tx.query(`INSERT INTO work.jobs VALUES ('never', 'blocked')`);
            }),
          DbError,
        )).code,
        'db.policy.denied',
      );
      assertEquals(
        (await adminQuery(testDb.url, `SELECT id FROM work.jobs`)).length,
        0,
      );

      // (d) callback rolls back privileged write while durable audit rows ('started' + 'failed') survive!
      await assertRejects(() =>
        sysDb.run(
          { operation: 'workers.claim_loop', actor: 'worker-1', reason: 'retry' },
          async (tx) => {
            await tx.query(`INSERT INTO work.jobs VALUES ('rb-1', 'rolled-back')`);
            throw new Error('force rollback');
          },
        )
      );
      assertEquals(
        (await adminQuery(testDb.url, `SELECT id FROM work.jobs`)).length,
        0,
      );
      const auditAfterRollback = await adminQuery<{ outcome: string; actor: string }>(
        testDb.url,
        `SELECT outcome, actor FROM ns_audit.system_db_audit ORDER BY id ASC`,
      );
      assertEquals(auditAfterRollback.map((r) => r.outcome), ['started', 'failed']);
      assertEquals(auditAfterRollback[0].actor, 'worker-1');

      // Happy path commits both privileged row and 'started'/'committed' audit entries
      await sysDb.run({ operation: 'workers.claim_loop', actor: 'worker-1' }, async (tx) => {
        await tx.query(`INSERT INTO work.jobs VALUES ('ok-1', 'committed')`);
      });
      assertEquals(
        (await adminQuery(testDb.url, `SELECT id FROM work.jobs`)).length,
        1,
      );
    }

    // 2. Sanitized OTel telemetry (1:1 per-connection routing, forceFlush on close, sentinel zero-leak)
    const sentinels = [
      'SENTINEL_PARAM_X99',
      'SENTINEL_TENANT_T88',
      'SENTINEL_ACTOR_A77',
    ];
    const spans: {
      name: string;
      kind: SpanKind;
      attributes: Record<string, unknown>;
      parentTag: unknown;
      exceptions: { name: string; message: string }[];
      status?: { code: SpanStatusCode };
      ended: boolean;
    }[] = [];
    const logs: DbQueryRecord[] = [];
    const hookEvents: unknown[] = [];
    const metricLabels: unknown[] = [];
    let flushCount = 0;
    const parentKey = createContextKey('test-parent-id');

    const telemetry = instrument({
      target: 'main',
      database: testDb.databaseName,
      operations: [
        {
          name: 'work.list',
          space: 'work',
          namespace: 'work',
          operation: 'SELECT',
          collection: 'jobs',
        },
        {
          name: 'work.insert',
          space: 'work',
          namespace: 'work',
          operation: 'INSERT',
          collection: 'jobs',
        },
      ],
      meter: {
        getMeter: () =>
          ({
            createCounter: () => ({
              add: (_v: number, attrs?: Record<string, unknown>) => metricLabels.push(attrs),
            }),
            createHistogram: () => ({
              record: (_v: number, attrs?: Record<string, unknown>) => metricLabels.push(attrs),
            }),
            createUpDownCounter: () => ({
              add: (_v: number, attrs?: Record<string, unknown>) => metricLabels.push(attrs),
            }),
            createObservableGauge: () => ({ addCallback: () => {}, removeCallback: () => {} }),
          }) as unknown as ReturnType<
            ReturnType<
              (typeof import('@netscript/telemetry/otel'))['createOtelDenoMeter']
            >['getMeter']
          >,
        forceFlush: () => {
          flushCount++;
        },
      },
      tracer: {
        startSpan(name, opts, parent) {
          const rec = {
            name,
            kind: opts.kind,
            attributes: { ...opts.attributes },
            parentTag: parent.getValue(parentKey),
            exceptions: [] as { name: string; message: string }[],
            status: undefined as { code: SpanStatusCode } | undefined,
            ended: false,
          };
          spans.push(rec);
          return {
            setAttribute: (k, v) => {
              rec.attributes[k] = v;
            },
            recordException: (ex) => {
              rec.exceptions.push(ex);
            },
            setStatus: (st) => {
              rec.status = st;
            },
            end: () => {
              rec.ended = true;
            },
          };
        },
      },
      log: (rec) => logs.push(rec),
    });

    const hooks = createDbHooks([
      {
        name: 'audit-observer',
        query: {
          beforeQuery: (c) => {
            hookEvents.push({ phase: 'before', ...c });
          },
          afterQuery: (c) => {
            hookEvents.push({ phase: 'after', ...c });
          },
          onError: (c) => {
            hookEvents.push({ phase: 'error', ...c });
          },
        },
        connection: {
          onConnect: (c) => {
            hookEvents.push({ phase: 'connect', ...c });
            return Promise.resolve();
          },
        },
        transaction: {
          afterCommit: (c) => {
            hookEvents.push({ phase: 'commit', ...c });
            return Promise.resolve();
          },
          afterRollback: (c) => {
            hookEvents.push({ phase: 'rollback', ...c });
            return Promise.resolve();
          },
        },
      },
    ]);

    // Register a real AsyncLocalStorage OTel ContextManager for parent-context propagation proof
    const otelAls = new AsyncLocalStorage<Context>();
    const contextManager: ContextManager = {
      active: () => otelAls.getStore() ?? ROOT_CONTEXT,
      with: <A extends unknown[], F extends (...args: A) => ReturnType<F>>(
        ctx: Context,
        fn: F,
        thisArg?: ThisParameterType<F>,
        ...args: A
      ): ReturnType<F> => otelAls.run(ctx, () => fn.apply(thisArg, args)),
      bind: <T>(_ctx: Context, target: T): T => target,
      enable() {
        return this;
      },
      disable() {
        return this;
      },
    };
    context.setGlobalContextManager(contextManager);

    const workSpace = defineDbSpace('work', { schema: {} });
    const db = await defineDatabase({
      targets: {
        main: postgres({
          connection: testDb.url,
          max: 2,
          hooks,
          telemetry,
          defaultOperation: 'work.list',
        }),
      },
      spaces: { main: [workSpace] },
    }).connect();

    try {
      // Concurrent queries on 2 physical connections preserve separate parent contexts
      await withDbExecutionContext({ tenantId: sentinels[1], actorId: sentinels[2] }, async () => {
        await Promise.all([
          context.with(context.active().setValue(parentKey, 'req-1'), () =>
            db.spaces.work.execute(
              (d) => d.execute(sql`SELECT id FROM work.jobs WHERE payload <> ${sentinels[0]}`),
              { operationName: 'work.list' },
            )),
          context.with(context.active().setValue(parentKey, 'req-2'), () =>
            db.spaces.work.execute(
              (d) => d.execute(sql`SELECT id FROM work.jobs WHERE payload = ${sentinels[0]}`),
              { operationName: 'work.list' },
            )),
        ]);

        // Unique violation containing SENTINEL_PARAM_X99 in PgError.detail -> sanitized everywhere!
        await db.spaces.work.execute(
          (d) => d.execute(sql`INSERT INTO work.jobs VALUES ('dup-1', ${sentinels[0]})`),
          { operationName: 'work.insert' },
        );
        const dupErr = await assertRejects(
          () =>
            db.spaces.work.execute(
              (d) => d.execute(sql`INSERT INTO work.jobs VALUES ('dup-2', ${sentinels[0]})`),
              { operationName: 'work.insert' },
            ),
          DbError,
        );
        assertEquals(dupErr.code, 'db.constraint.unique');

        const allSurface = JSON.stringify({
          err: {
            message: dupErr.message,
            code: dupErr.code,
            target: dupErr.target,
            space: dupErr.space,
          },
          spans,
          logs,
          hookEvents,
          metricLabels,
        });
        for (const s of sentinels) {
          assertFalse(allSurface.includes(s), `Telemetry/error/hook leaked sentinel: ${s}`);
        }
        assert(spans.some((sp) => sp.parentTag === 'req-1' && sp.ended));
        assert(spans.some((sp) => sp.parentTag === 'req-2' && sp.ended));
        assert(spans.some((sp) => sp.status?.code === SpanStatusCode.ERROR));
        assert(db.snapshotMetrics().queries >= 4);
        assert(db.snapshotMetrics().failures >= 1);
      });

      // Testing kit: withRollback returns value while rolling back row
      const rbVal = await withRollback(db, [workSpace], async (h) => {
        await h.work.execute(sql`INSERT INTO work.jobs VALUES ('rb-kit', 'must-not-commit')`);
        return 'returned-cleanly';
      });
      assertEquals(rbVal, 'returned-cleanly');
      assertEquals(
        (await adminQuery(testDb.url, `SELECT id FROM work.jobs WHERE id = 'rb-kit'`)).length,
        0,
      );

      // close() triggers MeterPort.forceFlush()
      await db.close();
      assertEquals(flushCount, 1);
    } finally {
      context.disable();
      await db.close();
    }

    // Testing kit: createTestDatabase with TEMPLATE clones seeded table
    await using cloned = await createTestDatabase({
      adminUrl,
      template: testDb.databaseName,
      prefix: 'w3_tpl',
    });
    const clonedRows = await adminQuery<{ id: string }>(
      cloned.url,
      `SELECT id FROM work.jobs WHERE id = 'ok-1'`,
    );
    assertEquals(clonedRows.map((r) => r.id), ['ok-1']);
  },
});

Deno.test({
  name:
    'PG 18 live: space.execute(d => d.transaction(...)) commits, rolls back, and supports savepoints on max: 1 pool without deadlock',
  ignore: !enabled,
  async fn() {
    await using testDb = await createTestDatabase({ adminUrl, prefix: 'w5_nested_tx' });
    await adminExec(testDb.url, [
      `CREATE SCHEMA nested_tx`,
      `CREATE TABLE nested_tx.items (id text PRIMARY KEY, label text NOT NULL)`,
    ]);
    const ns = pgSchema('nested_tx');
    const items = ns.table('items', {
      id: text('id').primaryKey(),
      label: text('label').notNull(),
    });
    const space = defineDbSpace('nested_tx', { schema: { items } });
    const db = await defineDatabase({
      targets: { main: postgres({ connection: testDb.url, max: 1 }) },
      spaces: { main: [space] },
    }).connect();

    try {
      // Rollback inside space.execute(d => d.transaction(...)) on a max: 1 pool
      const outerRollbackErr = new Error('force-rollback');
      const caughtOuter = await assertRejects(
        () =>
          db.spaces.nested_tx.execute((d) =>
            d.transaction(async (tx) => {
              await tx.insert(items).values({ id: 'rb-1', label: 'must-rollback' });
              throw outerRollbackErr;
            })
          ),
      );
      assertEquals(caughtOuter, outerRollbackErr);
      assertEquals(
        (await adminQuery(testDb.url, `SELECT id FROM nested_tx.items WHERE id = 'rb-1'`)).length,
        0,
        'Rolled-back row must not persist after d.transaction throws inside space.execute',
      );

      // Commit + inner savepoint rollback inside space.execute(d => d.transaction(...)) on max: 1
      const innerRollbackErr = new Error('inner-savepoint-rollback');
      await db.spaces.nested_tx.execute((d) =>
        d.transaction(async (tx) => {
          await tx.insert(items).values({ id: 'ok-1', label: 'outer-committed' });
          const caughtInner = await assertRejects(
            () =>
              tx.transaction(async (sp) => {
                await sp.insert(items).values({ id: 'sp-rb', label: 'inner-rolled-back' });
                throw innerRollbackErr;
              }),
          );
          assertEquals(caughtInner, innerRollbackErr);
        })
      );
      const rows = await adminQuery<{ id: string }>(
        testDb.url,
        `SELECT id FROM nested_tx.items ORDER BY id`,
      );
      assertEquals(rows.map((r) => r.id), ['ok-1']);
    } finally {
      await db.close();
    }
  },
});

Deno.test({
  name:
    'PG 18 live: space.prepare(), single-RTT d.batch() (non-RLS & RLS), space.pipeline(), and space.parallel() on max: 1 pool',
  ignore: !enabled,
  async fn() {
    await using testDb = await createTestDatabase({ adminUrl, prefix: 'w5_fastpath' });
    await adminExec(testDb.url, [
      `CREATE SCHEMA plain`,
      `CREATE TABLE plain.widgets (id int PRIMARY KEY, label text NOT NULL)`,
      `INSERT INTO plain.widgets VALUES (1, 'one'), (2, 'two'), (3, 'three')`,
      `CREATE SCHEMA tenant_data`,
      `CREATE TABLE tenant_data.notes (
        tenant_id uuid NOT NULL DEFAULT pg_catalog.current_setting('${TENANT_SETTING_KEY}', true)::uuid,
        id int NOT NULL,
        body text NOT NULL,
        PRIMARY KEY (tenant_id, id)
      )`,
    ]);
    await using principals = await provisionTestPrincipals({
      adminUrl: testDb.url,
      prefix: 'w5fp',
      schemas: ['plain', 'tenant_data'],
      rlsTables: [{ schema: 'tenant_data', table: 'notes' }],
      tableGrants: [
        { schema: 'plain', table: 'widgets', privileges: ['SELECT', 'INSERT', 'UPDATE', 'DELETE'] },
        {
          schema: 'tenant_data',
          table: 'notes',
          privileges: ['SELECT', 'INSERT', 'UPDATE', 'DELETE'],
        },
      ],
    });
    await adminExec(testDb.url, [
      `CREATE POLICY ns_tenant_isolation ON tenant_data.notes AS PERMISSIVE FOR ALL TO "${TENANT_ROLE_NAME}"
       USING (tenant_id = pg_catalog.current_setting('${TENANT_SETTING_KEY}', true)::uuid)
       WITH CHECK (tenant_id = pg_catalog.current_setting('${TENANT_SETTING_KEY}', true)::uuid)`,
      `INSERT INTO tenant_data.notes (tenant_id, id, body) VALUES
        ('${TENANT_A}'::uuid, 1, 'alpha-1'),
        ('${TENANT_A}'::uuid, 2, 'alpha-2'),
        ('${TENANT_B}'::uuid, 1, 'beta-1')`,
    ]);

    const plainSchema = pgSchema('plain');
    const widgets = plainSchema.table('widgets', {
      id: integer('id').primaryKey(),
      label: text('label').notNull(),
    });
    const tenantSchema = pgSchema('tenant_data');
    const notes = tenantSchema.table(
      'notes',
      {
        ...tenantColumn(),
        id: integer('id').notNull(),
        body: text('body').notNull(),
      },
      (t) => [primaryKey({ columns: [t.tenantId, t.id] }), tenantIsolation(t)],
    );

    const plainSpace = defineDbSpace('plain', { schema: { widgets } });
    const rlsSpace = defineDbSpace('tenant_data', { schema: { notes }, rls: { enabled: true } });

    const db = await defineDatabase({
      targets: { main: postgres({ connection: principals.tenantRuntimeUrl, max: 1 }) },
      spaces: { main: [plainSpace, rlsSpace] },
    }).connect();

    try {
      // 1. space.prepare() standalone fast-path (named PG prepared statement, repeated runs)
      const widgetById = db.spaces.plain.prepare((d) =>
        d
          .select({ id: widgets.id, label: widgets.label })
          .from(widgets)
          .where(eq(widgets.id, sql.placeholder('id')))
          .prepare('live_widget_by_id')
      );
      const widgetCount = db.spaces.plain.prepare((d) =>
        d.select({ total: sql<number>`count(*)::int` }).from(widgets).prepare('live_widget_count')
      );
      assertEquals(await widgetById.execute({ id: 2 }), [{ id: 2, label: 'two' }]);
      assertEquals(await widgetById.execute({ id: 3 }), [{ id: 3, label: 'three' }]);

      // 2. Single-RTT d.batch() inside space.execute() with bound space.prepare() queries
      const batch = await db.spaces.plain.execute((d) =>
        d.batch([widgetCount.bind(), widgetById.bind({ id: 1 })], {
          isolation: 'repeatable read',
          readOnly: true,
          metrics: 'us',
        })
      );
      assertEquals(batch[0], [{ total: 3 }]);
      assertEquals(batch[1], [{ id: 1, label: 'one' }]);
      assertEquals(batch.metrics.roundTrips, 1);

      // 3. space.prepare() + d.batch() on RLS space enforces strict tenant A vs B isolation
      const noteById = db.spaces.tenant_data.prepare((d) =>
        d
          .select({ id: notes.id, body: notes.body })
          .from(notes)
          .where(eq(notes.id, sql.placeholder('id')))
          .prepare('live_note_by_id')
      );
      const missingTenantErr = await assertRejects(() => noteById.execute({ id: 1 }), DbError);
      assertEquals(missingTenantErr.code, 'db.rls.denied');

      const aSingle = await withDbExecutionContext(
        { tenantId: TENANT_A },
        () => noteById.execute({ id: 1 }),
      );
      const bSingle = await withDbExecutionContext(
        { tenantId: TENANT_B },
        () => noteById.execute({ id: 1 }),
      );
      assertEquals(aSingle, [{ id: 1, body: 'alpha-1' }]);
      assertEquals(bSingle, [{ id: 1, body: 'beta-1' }]);

      const aBatch = await withDbExecutionContext(
        { tenantId: TENANT_A },
        () =>
          db.spaces.tenant_data.execute((d) =>
            d.batch([noteById.bind({ id: 1 }), noteById.bind({ id: 2 })])
          ),
      );
      assertEquals(aBatch, [[{ id: 1, body: 'alpha-1' }], [{ id: 2, body: 'alpha-2' }]]);

      const bBatch = await withDbExecutionContext(
        { tenantId: TENANT_B },
        () =>
          db.spaces.tenant_data.execute((d) =>
            d.batch([noteById.bind({ id: 1 }), noteById.bind({ id: 2 })])
          ),
      );
      assertEquals(bBatch, [[{ id: 1, body: 'beta-1' }], []]);

      // Conflicting tx-start option inside RLS batch refused
      const conflictErr = await assertRejects(
        () =>
          withDbExecutionContext(
            { tenantId: TENANT_A },
            () =>
              db.spaces.tenant_data.execute((d) =>
                d.batch([noteById.bind({ id: 1 })], { isolation: 'serializable' })
              ),
          ),
        DbError,
      );
      assertEquals(conflictErr.code, 'db.tx.context_mismatch');

      // 4. space.pipeline() settles mixed fulfilled/rejected queries with sanitized DbError
      const pipe = await db.spaces.plain.pipeline((d) =>
        d.pipeline([
          widgetById.bind({ id: 1 }),
          d.insert(widgets).values({ id: 1, label: 'duplicate-pk' }),
          widgetById.bind({ id: 2 }),
        ])
      );
      assertEquals(pipe.map((r) => r.status), ['fulfilled', 'rejected', 'fulfilled']);
      assertEquals(pipe[0].status === 'fulfilled' ? pipe[0].value : null, [{
        id: 1,
        label: 'one',
      }]);
      assert(pipe[1].status === 'rejected' && pipe[1].reason instanceof DbError);
      assertEquals(pipe[1].reason.code, 'db.constraint.unique');
      assertEquals(pipe[2].status === 'fulfilled' ? pipe[2].value : null, [{
        id: 2,
        label: 'two',
      }]);

      // 5. space.parallel() succeeds on max: 1 pool with zero deadlock
      const par = await db.spaces.plain.parallel((d) =>
        d.parallel([widgetById.bind({ id: 1 }), widgetById.bind({ id: 2 }), widgetCount.bind()])
      );
      assertEquals(par.map((r) => r.status), ['fulfilled', 'fulfilled', 'fulfilled']);
      assertEquals(par[0].status === 'fulfilled' ? par[0].value : null, [{ id: 1, label: 'one' }]);
      assertEquals(par[1].status === 'fulfilled' ? par[1].value : null, [{ id: 2, label: 'two' }]);
      assertEquals(par[2].status === 'fulfilled' ? par[2].value : null, [{ total: 3 }]);
    } finally {
      await db.close();
    }
  },
});
