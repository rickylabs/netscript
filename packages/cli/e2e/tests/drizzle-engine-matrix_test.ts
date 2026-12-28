/**
 * RFC 0019 W7 (`#2797`) Cross-Dialect Engine Matrix E2E Test Suite.
 *
 * Covers all 4 engine lanes with ZERO skips when `NETSCRIPT_MATRIX_REQUIRE_ALL=1`:
 * - Lane 1: PostgreSQL 18 (`postgres:18-alpine`)
 * - Lane 2: MySQL 8.4 (`mysql:8.4`) — mid-step DDL failure/recovery (`B4`),
 *   `mysqlView`, multi-valued JSON `tags` + `MEMBER OF`, `FOR UPDATE SKIP LOCKED`,
 *   `RoleScoped` DML-only user (`B7`), Better Auth, PG-only RLS/CDC refusal
 * - Lane 3: SQL Server 2022 (`mssql/server:2022-latest`) — `mssqlSchema`, `mssqlView`,
 *   `WITH (UPDLOCK, READPAST)`, `OPENJSON` tags + `MERGE` lease, `RoleScoped` DML-only
 *   user (`B7`), Better Auth custom QB adapter (`N5`), gated `RQBv2` refusal, PG-only refusal
 * - Lane 4: SQLite (`node:sqlite` under `--deny-ffi`, `sqliteView`, `json_each`, async
 *   rollback, `db doctor` multi-writer Local warning) + Turso `Local` (2-process
 *   `multiprocess_wal` contention, WASM refusal) + Turso `Sync` (live `tursodb 0.8.4`
 *   `--sync-server` DDL + 2-replica `push`/`pull`/`status` + `db sync` CLI verb +
 *   offline DDL refusal) + Turso `External` (live `libsql-server` under `--deny-ffi`)
 */

import { assert, assertEquals, assertRejects, assertThrows } from '@std/assert';
import { dirname, join, resolve } from '@std/path';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { defineView } from '@netscript/database-drizzle';
import {
  int as mysqlInt,
  mysqlTable,
  mysqlView,
  varchar as mysqlVarchar,
} from 'drizzle-orm/mysql-core';
import { int as mssqlInt, mssqlSchema, nvarchar as mssqlNvarchar } from 'drizzle-orm/mssql-core';
import {
  integer as sqliteInt,
  sqliteTable,
  sqliteView,
  text as sqliteText,
} from 'drizzle-orm/sqlite-core';
import { DbError } from '@netscript/database/contracts';
import { migrationDigest } from '@netscript/database-drizzle/migrations';
import { createNetscriptBetterAuth } from '@netscript/auth-better-auth';
import { defineDatabase as definePgDatabase, postgres } from '@netscript/database-drizzle-postgres';
import { createPostgresMigrationPort } from '@netscript/database-drizzle-postgres/migrations';
import {
  defineDatabase as defineMysqlDatabase,
  defineDbSpace as defineMysqlSpace,
  mysql,
} from '@netscript/database-drizzle-mysql';
import { createMysqlMigrationPort } from '@netscript/database-drizzle-mysql/migrations';
import {
  defineDatabase as defineMssqlDatabase,
  defineDbSpace as defineMssqlSpace,
  mssql,
} from '@netscript/database-drizzle-mssql';
import { createMssqlMigrationPort } from '@netscript/database-drizzle-mssql/migrations';
import {
  defineDatabase as defineSqliteDatabase,
  defineDbSpace as defineSqliteSpace,
  sqlite,
} from '@netscript/database-drizzle-sqlite';
import { createSqliteMigrationPort } from '@netscript/database-drizzle-sqlite/migrations';
import {
  defineDatabase as defineTursoDatabase,
  defineDbSpace as defineTursoSpace,
  turso,
} from '@netscript/database-drizzle-turso';
import { createTursoMigrationPort } from '@netscript/database-drizzle-turso/migrations';
import { nsAuthSpace as pgAuthSpace } from '@netscript/plugin-auth/database/postgres';
import { nsAuthSpace as mysqlAuthSpace } from '@netscript/plugin-auth/database/mysql';
import { nsAuthSpace as mssqlAuthSpace } from '@netscript/plugin-auth/database/mssql';
import {
  nsAuthSpace as sqliteAuthSpace,
  nsAuthTursoSpace as tursoAuthSpace,
} from '@netscript/plugin-auth/database/sqlite';
import {
  createDrizzleMysqlJobStorage as createMysqlJobStore,
  nsWorkersSpace as mysqlWorkersSpace,
} from '@netscript/plugin-workers/database/mysql';
import {
  createDrizzleMssqlJobStorage as createMssqlJobStore,
  nsWorkersSpace as mssqlWorkersSpace,
} from '@netscript/plugin-workers/database/mssql';
import {
  createDrizzleSqliteJobStorage as createSqliteJobStore,
  nsWorkersSpace as sqliteWorkersSpace,
  nsWorkersTursoSpace as tursoWorkersSpace,
} from '@netscript/plugin-workers/database/sqlite';
import {
  createDrizzleMysqlTriggerIdempotency,
  nsTriggersSpace as mysqlTriggersSpace,
} from '@netscript/plugin-triggers/database/mysql';
import {
  createDrizzleMssqlTriggerIdempotency,
  nsTriggersSpace as mssqlTriggersSpace,
} from '@netscript/plugin-triggers/database/mssql';
import type {
  TriggerEvent,
  TriggerEventId,
  TriggerId,
} from '@netscript/plugin-triggers-core/domain';
import { runDrizzleSync } from '../../src/kernel/adapters/database/drizzle/control-plane-adapter.ts';
import {
  verifyDrizzleMssqlRoleScopedRuntime,
  verifyDrizzleMysqlRoleScopedRuntime,
  verifyDrizzleSqliteZeroFfiRuntime,
  verifyDrizzleTursoGeneratedMigrator,
} from '../src/application/gates/drizzle/verify-drizzle-multi-engine.ts';

const REQUIRE_ALL = Deno.env.get('NETSCRIPT_MATRIX_REQUIRE_ALL') === '1';
const PG_URL = Deno.env.get('NETSCRIPT_TEST_POSTGRES_URL') ??
  Deno.env.get('DRIZZLE_POSTGRES_URL');
const MYSQL_URL = Deno.env.get('NETSCRIPT_TEST_MYSQL_URL');
const MSSQL_URL = Deno.env.get('NETSCRIPT_TEST_MSSQL_URL');
const TURSO_SYNC_URL = Deno.env.get('NETSCRIPT_TEST_TURSO_SYNC_URL');
const TURSO_EXTERNAL_URL = Deno.env.get('NETSCRIPT_TEST_TURSO_EXTERNAL_URL');
const REPO_ROOT = resolve(dirname(new URL(import.meta.url).pathname), '../../../..');

async function withTempDir(prefix: string, fn: (dir: string) => Promise<void>): Promise<void> {
  const dir = await Deno.makeTempDir({ prefix });
  try {
    await fn(dir);
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
}

async function verifyBetterAuthSignup(
  space: unknown,
  email: string,
): Promise<void> {
  const auth = createNetscriptBetterAuth({
    space: space as Extract<
      Parameters<typeof createNetscriptBetterAuth>[0],
      { readonly space: unknown }
    >['space'],
    secret: 'matrix-test-secret-0123456789abcdef0123456789abcdef',
    baseURL: 'http://localhost:8094',
    advanced: { disableCSRFCheck: true },
    betterAuthOptions: {
      emailAndPassword: { enabled: true },
    },
  });
  const res = await auth.handler(
    new Request('http://localhost:8094/api/auth/sign-up/email', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email, password: 'MatrixPassword!2026', name: 'Matrix User' }),
    }),
  );
  assertEquals(res.status, 200, `Better Auth sign-up failed for ${email}: ${await res.text()}`);
}

function makeJobDefinition(id: string, name: string, tags: readonly string[]) {
  return {
    id,
    name,
    topic: 'default',
    source: 'database' as const,
    executionType: 'deno',
    timezone: 'UTC',
    timeout: 300_000,
    maxRetries: 3,
    retryDelay: 1000,
    priority: 50,
    maxConcurrency: 1,
    persist: true,
    enabled: true,
    tags: [...tags],
  };
}

// ============================================================================
// Lane 1 — PostgreSQL 18
// ============================================================================
Deno.test({
  name: 'Lane 1 (PostgreSQL 18): migrations, Better Auth round-trip, and health check',
  ignore: !PG_URL && !REQUIRE_ALL,
  async fn() {
    assert(PG_URL, 'NETSCRIPT_TEST_POSTGRES_URL or DRIZZLE_POSTGRES_URL is required');
    await using port = createPostgresMigrationPort({
      target: 'matrix_pg',
      connection: PG_URL,
      spaces: [pgAuthSpace],
    });
    const plan = await port.plan('matrix_pg');
    await port.apply(plan);

    const db = await definePgDatabase({
      targets: { matrix_pg: postgres({ connection: PG_URL, max: 2 }) },
      spaces: { matrix_pg: [pgAuthSpace] },
    }).connect();
    try {
      assertEquals((await db.checkHealth()).healthy, true);
      await verifyBetterAuthSignup(
        db.spaces.ns_auth,
        `pg-matrix-${crypto.randomUUID().slice(0, 8)}@example.com`,
      );
    } finally {
      await db.close();
    }
  },
});

// ============================================================================
// Lane 2 — MySQL 8.4
// ============================================================================
Deno.test({
  name:
    'Lane 2 (MySQL 8.4): B4 mid-step DDL recovery, multi-valued tags + SKIP LOCKED, B7 RoleScoped DML-only, Better Auth, PG-only refusal',
  ignore: !MYSQL_URL && !REQUIRE_ALL,
  async fn() {
    assert(MYSQL_URL, 'NETSCRIPT_TEST_MYSQL_URL is required');
    const dbSuffix = `ns_m_${crypto.randomUUID().replaceAll('-', '').slice(0, 8)}`;

    // 1. PG-only RLS/CDC capability refusal on MySQL
    assertThrows(
      () =>
        defineMysqlSpace('bad_rls', {
          schema: {},
          migrations: [],
          rls: { enabled: true },
        }),
      DbError,
      'db.capability.unsupported',
    );

    // 2. Create isolated database on MySQL 8.4 server
    const adminUrl = new URL(MYSQL_URL);
    const baseDb = defineMysqlSpace('admin', { schema: {}, migrations: [] });
    const adminHandle = await defineMysqlDatabase({
      targets: { admin: mysql({ connection: MYSQL_URL, max: 1 }) },
      spaces: { admin: [baseDb] },
    }).connect();
    try {
      await adminHandle.spaces.admin.execute(async (d) => {
        await d.execute(sql.raw(`CREATE DATABASE \`${dbSuffix}\``));
      });
    } finally {
      await adminHandle.close();
    }

    adminUrl.pathname = `/${dbSuffix}`;
    const isolatedUrl = adminUrl.toString();

    try {
      // 3. Generated MySQL migrator RoleScoped provisioning (with `\` and `'` in password), live drift, and escaped reset
      await withTempDir('ns-matrix-mysql-', async (dir) => {
        await verifyDrizzleMysqlRoleScopedRuntime(dir, isolatedUrl, "Mysql\\Scoped'Pass!2026");
      });

      // 4. Plugin migrations, mysqlView, multi-valued JSON tags + SKIP LOCKED + Better Auth + B7 binary collation + d.transaction rollback
      const myOrdersTbl = mysqlTable('mv__items', {
        id: mysqlInt('id').primaryKey(),
        label: mysqlVarchar('label', { length: 64 }).notNull(),
      });
      const myActiveView = mysqlView('mv__active_items', {
        id: mysqlInt('id').notNull(),
        label: mysqlVarchar('label', { length: 64 }).notNull(),
      }).as(sql`SELECT \`id\`, \`label\` FROM \`mv__items\``);
      const myMvSql = [
        'CREATE TABLE `mv__items` (`id` int PRIMARY KEY NOT NULL, `label` varchar(64) NOT NULL) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;',
        'CREATE VIEW `mv__active_items` AS SELECT `id`, `label` FROM `mv__items`;',
      ].join('\n');
      const myMvSpace = defineMysqlSpace('mv', {
        schema: { myOrdersTbl, myActiveView },
        views: [
          defineView(myActiveView, {
            dto: z.object({ id: z.number(), label: z.string() }),
            sources: [{ space: 'mv', table: 'mv__items' }],
            scope: 'public',
          }),
        ],
        migrations: [{ id: '0001_mv', sql: myMvSql, digest: await migrationDigest(myMvSql) }],
      });

      await using port = createMysqlMigrationPort({
        target: 'matrix_my',
        connection: isolatedUrl,
        spaces: [mysqlAuthSpace, mysqlWorkersSpace, mysqlTriggersSpace, myMvSpace],
      });
      await port.apply(await port.plan('matrix_my'));

      const db = await defineMysqlDatabase({
        targets: { matrix_my: mysql({ connection: isolatedUrl, max: 2 }) },
        spaces: { matrix_my: [mysqlAuthSpace, mysqlWorkersSpace, mysqlTriggersSpace, myMvSpace] },
      }).connect();
      try {
        await verifyBetterAuthSignup(db.spaces.ns_auth, 'mysql-matrix@example.com');
        const jobs = createMysqlJobStore(db.spaces.ns_workers);
        await jobs.saveJob(makeJobDefinition('my-job-1', 'email.send', ['billing', 'priority']));
        const tagged = await jobs.findJobsByTag('billing');
        assertEquals(tagged.length, 1);

        // Verify mysqlView + execute(d => d.transaction(fn)) rollback
        await db.spaces.mv.execute(async (d) => {
          await d.insert(myOrdersTbl).values({ id: 1, label: 'visible-my' });
        });
        const myViewRows = await db.spaces.mv.execute((d) => d.select().from(myActiveView));
        assertEquals(myViewRows, [{ id: 1, label: 'visible-my' }]);

        await assertRejects(
          () =>
            db.spaces.mv.execute((d) =>
              d.transaction(async (tx) => {
                await tx.insert(myOrdersTbl).values({ id: 2, label: 'rolled-back' });
                throw new Error('rollback mysql d.transaction');
              })
            ),
          Error,
          'rollback mysql d.transaction',
        );
        assertEquals((await db.spaces.mv.execute((d) => d.select().from(myOrdersTbl))).length, 1);

        // Verify B7 binary collation case-sensitivity, >255 key hashing, and renewable trigger lease
        const trigIdemp = createDrizzleMysqlTriggerIdempotency(db.spaces.ns_triggers);
        const nowIso = new Date().toISOString();
        const baseEv: TriggerEvent = {
          id: 'ev-my-1' as TriggerEventId,
          triggerId: 'wh-my' as TriggerId,
          kind: 'webhook',
          status: 'pending',
          payload: { body: {}, headers: {}, method: 'POST', path: '/hook' },
          attempt: 1,
          detectedAt: nowIso,
          updatedAt: nowIso,
        };
        const lower = await trigIdemp.resolveKey({
          event: { ...baseEv, idempotencyKey: 'CaseKey' },
        });
        const upper = await trigIdemp.resolveKey({
          event: { ...baseEv, idempotencyKey: 'casekey' },
        });
        assertEquals(lower.claimed, true);
        assertEquals(upper.claimed, true);
        assertEquals(await trigIdemp.renew?.(lower.key), true);
        await trigIdemp.markCompleted(lower.key, 60_000, 'dlq');
        const replay = await trigIdemp.resolveKey({
          event: { ...baseEv, idempotencyKey: 'CaseKey' },
        });
        assertEquals(replay.terminalStatus, 'dlq');
        await trigIdemp.release(upper.key);

        const longKey = 'm'.repeat(280);
        const longA = await trigIdemp.resolveKey({
          event: { ...baseEv, idempotencyKey: `${longKey}-A` },
        });
        const longB = await trigIdemp.resolveKey({
          event: { ...baseEv, idempotencyKey: `${longKey}-B` },
        });
        assertEquals(longA.claimed, true);
        assertEquals(longB.claimed, true);
        await trigIdemp.release(longA.key);
        await trigIdemp.release(longB.key);

        // Verify FOR UPDATE SKIP LOCKED executes cleanly on MySQL 8.4
        await db.spaces.ns_workers.execute(async (d) => {
          const [lockedRows] = await d.execute(
            sql.raw(
              `SELECT \`id\` FROM \`ns_workers__job_definitions\` WHERE \`id\` = 'my-job-1' FOR UPDATE SKIP LOCKED`,
            ),
          ) as unknown as [{ id: string }[]];
          assertEquals(lockedRows.length, 1);
        });
      } finally {
        await db.close();
      }

      // 5. B4 Non-transactional mid-step DDL failure leaves `pending` -> fails closed
      const partialSql =
        `CREATE TABLE \`fail_b4__ok_step\` (\`id\` int PRIMARY KEY);\nCREATE TABLE \`fail_b4__bad_step\` (SYNTAX ERROR HERE);`;
      const failSpace = defineMysqlSpace('fail_b4', {
        schema: {
          ok: mysqlTable('fail_b4__ok_step', {
            id: mysqlInt('id').primaryKey(),
            name: mysqlVarchar('name', { length: 32 }),
          }),
        },
        migrations: [
          {
            id: '0001_partial_boom',
            sql: partialSql,
            digest: await migrationDigest(partialSql),
          },
        ],
      });
      await using failPort = createMysqlMigrationPort({
        target: 'matrix_my_b4',
        connection: isolatedUrl,
        spaces: [failSpace],
      });
      const failPlan = await failPort.plan('matrix_my_b4');
      await assertRejects(
        () => failPort.apply(failPlan),
        DbError,
        'db.tx.unknown_commit_outcome',
      );
      const drift = await failPort.verifyNoDrift('matrix_my_b4');
      assert(drift.changedSpaces.includes('fail_b4'));
    } finally {
      try {
        const cleanup = await defineMysqlDatabase({
          targets: { admin: mysql({ connection: MYSQL_URL, max: 1 }) },
          spaces: { admin: [baseDb] },
        }).connect();
        try {
          await cleanup.spaces.admin.execute(async (d) => {
            await d.execute(sql.raw(`DROP DATABASE IF EXISTS \`${dbSuffix}\``));
          });
        } finally {
          await cleanup.close();
        }
      } catch (cleanupErr) {
        console.error('Lane 2 cleanup warning:', cleanupErr);
      }
    }
  },
});

// ============================================================================
// Lane 3 — SQL Server 2022
// ============================================================================
Deno.test({
  name:
    'Lane 3 (SQL Server 2022): mssqlSchema/mssqlView, OPENJSON tags, B7 RoleScoped DML-only, Better Auth custom QB, RQBv2 & PG-only refusal',
  ignore: !MSSQL_URL && !REQUIRE_ALL,
  async fn() {
    assert(MSSQL_URL, 'NETSCRIPT_TEST_MSSQL_URL is required');
    const dbSuffix = `ns_ms_${crypto.randomUUID().replaceAll('-', '').slice(0, 8)}`;

    // 1. PG-only RLS refusal on MSSQL
    assertThrows(
      () =>
        defineMssqlSpace('bad_rls', {
          schema: {},
          migrations: [],
          rls: { enabled: true },
        }),
      DbError,
      'db.capability.unsupported',
    );

    const adminSpace = defineMssqlSpace('admin', { schema: {}, migrations: [] });
    const admin = await defineMssqlDatabase({
      targets: { admin: mssql({ connection: MSSQL_URL, max: 1 }) },
      spaces: { admin: [adminSpace] },
    }).connect();
    try {
      await admin.spaces.admin.execute(async (d) => {
        await d.execute(sql.raw(`CREATE DATABASE [${dbSuffix}]`));
      });
    } finally {
      await admin.close();
    }

    const isolatedUrl = MSSQL_URL.replace(
      /(?:Database|Initial\s+Catalog)\s*=\s*[^;]+/i,
      `Database=${dbSuffix}`,
    );

    try {
      // 2. B7 RoleScoped DML-only runtime provisioning & verification
      await withTempDir('ns-matrix-mssql-', async (dir) => {
        await verifyDrizzleMssqlRoleScopedRuntime(dir, isolatedUrl, 'Mssql_Scoped_Pass!2026');
      });

      // 3. Plugin migrations, OPENJSON tags, Better Auth custom QB, and gated RQBv2 refusal
      const viewSchema = mssqlSchema('mv');
      const items = viewSchema.table('items', {
        id: mssqlInt('id').primaryKey(),
        label: mssqlNvarchar('label', { length: 64 }).notNull(),
      });
      const mvSql =
        `IF NOT EXISTS (SELECT 1 FROM sys.schemas WHERE name = 'mv') EXEC('CREATE SCHEMA [mv]');
CREATE TABLE [mv].[items] ([id] int PRIMARY KEY NOT NULL, [label] nvarchar(64) NOT NULL);
GO
CREATE VIEW [mv].[active_items] AS SELECT [id], [label] FROM [mv].[items];`;
      const mvSpace = defineMssqlSpace('mv', {
        schema: { items },
        migrations: [{ id: '0001_mv', sql: mvSql, digest: await migrationDigest(mvSql) }],
      });

      await using port = createMssqlMigrationPort({
        target: 'matrix_ms',
        connection: isolatedUrl,
        spaces: [mssqlAuthSpace, mssqlWorkersSpace, mssqlTriggersSpace, mvSpace],
      });
      await port.apply(await port.plan('matrix_ms'));

      const db = await defineMssqlDatabase({
        targets: { matrix_ms: mssql({ connection: isolatedUrl, max: 2 }) },
        spaces: { matrix_ms: [mssqlAuthSpace, mssqlWorkersSpace, mssqlTriggersSpace, mvSpace] },
      }).connect();
      try {
        await verifyBetterAuthSignup(db.spaces.ns_auth, 'mssql-matrix@example.com');

        const jobs = createMssqlJobStore(db.spaces.ns_workers);
        await jobs.saveJob(
          makeJobDefinition('ms-job-1', 'invoice.sync', ['finance', 'urgent']),
        );
        assertEquals((await jobs.findJobsByTag('finance')).length, 1);

        // Verify WITH (UPDLOCK, READPAST) executes cleanly on SQL Server 2022
        await db.spaces.ns_workers.execute(async (d) => {
          const lockedRes = await d.execute(
            sql.raw(
              `SELECT TOP (1) [id] FROM [ns_workers].[job_definitions] WITH (UPDLOCK, READPAST) WHERE [id] = N'ms-job-1'`,
            ),
          ) as { recordset?: { id: string }[] };
          assertEquals(lockedRes.recordset?.length, 1);
        });

        // Verify MERGE trigger lease, Latin1_General_100_BIN2 case-sensitivity, and >450 key hashing
        const msTrigIdemp = createDrizzleMssqlTriggerIdempotency(db.spaces.ns_triggers);
        const nowIso = new Date().toISOString();
        const msEv: TriggerEvent = {
          id: 'ev-ms-1' as TriggerEventId,
          triggerId: 'wh-ms' as TriggerId,
          kind: 'webhook',
          status: 'pending',
          payload: { body: {}, headers: {}, method: 'POST', path: '/hook' },
          attempt: 1,
          detectedAt: nowIso,
          updatedAt: nowIso,
        };
        const msLower = await msTrigIdemp.resolveKey({
          event: { ...msEv, idempotencyKey: 'CaseKey' },
        });
        const msUpper = await msTrigIdemp.resolveKey({
          event: { ...msEv, idempotencyKey: 'casekey' },
        });
        assertEquals(msLower.claimed, true);
        assertEquals(msUpper.claimed, true);
        assertEquals(await msTrigIdemp.renew?.(msLower.key), true);
        await msTrigIdemp.markCompleted(msLower.key, 60_000, 'dlq');
        const msReplay = await msTrigIdemp.resolveKey({
          event: { ...msEv, idempotencyKey: 'CaseKey' },
        });
        assertEquals(msReplay.terminalStatus, 'dlq');
        await msTrigIdemp.release(msUpper.key);

        const longMsKey = 's'.repeat(480);
        const longMsA = await msTrigIdemp.resolveKey({
          event: { ...msEv, idempotencyKey: `${longMsKey}-A` },
        });
        const longMsB = await msTrigIdemp.resolveKey({
          event: { ...msEv, idempotencyKey: `${longMsKey}-B` },
        });
        assertEquals(longMsA.claimed, true);
        assertEquals(longMsB.claimed, true);
        await msTrigIdemp.release(longMsA.key);
        await msTrigIdemp.release(longMsB.key);

        // Verify mssqlView query, execute(d => d.transaction(fn)) rollback (B1), & RQBv2 fail-closed refusal
        await db.spaces.mv.execute(async (d) => {
          await d.insert(items).values({ id: 1, label: 'visible' });
          const viewRes = await d.execute(
            sql.raw('SELECT [id], [label] FROM [mv].[active_items]'),
          ) as { recordset?: { id: number; label: string }[] };
          assertEquals(viewRes.recordset?.length, 1);

          assertThrows(
            () => {
              // Accessing gated RQBv2 db.query must fail closed with db.capability.unsupported
              void (d as unknown as { query: unknown }).query;
            },
            DbError,
            'db.capability.unsupported',
          );
        });

        await assertRejects(
          () =>
            db.spaces.mv.execute((d) =>
              d.transaction(async (tx) => {
                await tx.insert(items).values({ id: 2, label: 'ms-rolled-back' });
                throw new Error('rollback mssql d.transaction');
              })
            ),
          Error,
          'rollback mssql d.transaction',
        );
        const afterMsRb = await db.spaces.mv.execute((d) => d.select().from(items));
        assertEquals(afterMsRb.length, 1);
      } finally {
        await db.close();
      }
    } finally {
      try {
        const cleanup = await defineMssqlDatabase({
          targets: { admin: mssql({ connection: MSSQL_URL, max: 1 }) },
          spaces: { admin: [adminSpace] },
        }).connect();
        try {
          await cleanup.spaces.admin.execute(async (d) => {
            await d.execute(
              sql.raw(
                `ALTER DATABASE [${dbSuffix}] SET SINGLE_USER WITH ROLLBACK IMMEDIATE; DROP DATABASE [${dbSuffix}];`,
              ),
            );
          });
        } finally {
          await cleanup.close();
        }
      } catch (cleanupErr) {
        console.error('Lane 3 cleanup warning:', cleanupErr);
      }
    }
  },
});

// ============================================================================
// Lane 4A — SQLite (`node:sqlite`, zero `--allow-ffi`)
// ============================================================================
Deno.test('Lane 4A (SQLite): zero-FFI runtime, json_each tags, async rollback, Better Auth, multi-writer doctor warning, PG-only refusal', async () => {
  // 1. PG-only RLS refusal
  assertThrows(
    () =>
      defineSqliteSpace('bad_rls', {
        schema: {},
        migrations: [],
        rls: { enabled: true },
      }),
    DbError,
    'db.capability.unsupported',
  );

  // 2. Generated workspace zero-FFI runtime + db doctor multi-writer Local advisory warning
  await withTempDir('ns-matrix-sqlite-', async (dir) => {
    const res = await verifyDrizzleSqliteZeroFfiRuntime(dir);
    assertEquals(res.rowCount, 1);
    assert(res.doctorWarnings.length >= 1);

    // 3. In-process plugin conformance (Better Auth + sqliteView + json_each tags + real async & d.transaction rollback)
    const dbFile = join(dir, 'plugins.db');
    const url = `file:${dbFile}`;
    const sqItems = sqliteTable('sqmv__items', {
      id: sqliteInt('id').primaryKey(),
      label: sqliteText('label').notNull(),
    });
    const sqActiveView = sqliteView('sqmv__active_items', {
      id: sqliteInt('id').notNull(),
      label: sqliteText('label').notNull(),
    }).as(sql`SELECT "id", "label" FROM "sqmv__items"`);
    const sqMvSql = [
      'CREATE TABLE "sqmv__items" ("id" integer PRIMARY KEY NOT NULL, "label" text NOT NULL);',
      'CREATE VIEW "sqmv__active_items" AS SELECT "id", "label" FROM "sqmv__items";',
    ].join('\n');
    const sqMvSpace = defineSqliteSpace('sqmv', {
      schema: { sqItems, sqActiveView },
      views: [
        defineView(sqActiveView, {
          dto: z.object({ id: z.number(), label: z.string() }),
          sources: [{ space: 'sqmv', table: 'sqmv__items' }],
          scope: 'public',
        }),
      ],
      migrations: [{ id: '0001_sqmv', sql: sqMvSql, digest: await migrationDigest(sqMvSql) }],
    });

    await using port = createSqliteMigrationPort({
      target: 'matrix_sq',
      connection: url,
      spaces: [sqliteAuthSpace, sqliteWorkersSpace, sqMvSpace],
    });
    await port.apply(await port.plan('matrix_sq'));

    const db = await defineSqliteDatabase({
      targets: { matrix_sq: sqlite({ connection: url }) },
      spaces: { matrix_sq: [sqliteAuthSpace, sqliteWorkersSpace, sqMvSpace] },
    }).connect();
    try {
      await verifyBetterAuthSignup(db.spaces.ns_auth, 'sqlite-matrix@example.com');
      const jobs = createSqliteJobStore(db.spaces.ns_workers);
      await jobs.saveJob(makeJobDefinition('sq-job-1', 'digest.build', ['edge', 'batch']));
      assertEquals((await jobs.findJobsByTag('edge')).length, 1);

      await db.spaces.sqmv.execute((d) => d.insert(sqItems).values({ id: 1, label: 'committed' }));
      assertEquals(await db.spaces.sqmv.execute((d) => d.select().from(sqActiveView)), [
        { id: 1, label: 'committed' },
      ]);

      // Real async rollback verification (mutates row, yields, throws, asserts 0 rolled-back rows).
      await assertRejects(async () => {
        await db.transaction(async () => {
          await db.spaces.sqmv.execute(async (d) => {
            await d.insert(sqItems).values({ id: 2, label: 'async-rolled-back' });
          });
          await new Promise((r) => setTimeout(r, 5));
          throw new DbError('db.policy.denied');
        });
      }, DbError);
      assertEquals((await db.spaces.sqmv.execute((d) => d.select().from(sqItems))).length, 1);

      // execute(d => d.transaction(fn)) must not deadlock and must roll back writes (B2).
      await assertRejects(
        () =>
          db.spaces.sqmv.execute((d) =>
            d.transaction(async (tx) => {
              await tx.insert(sqItems).values({ id: 3, label: 'dtx-rolled-back' });
              throw new Error('rollback sqlite d.transaction');
            })
          ),
        Error,
        'rollback sqlite d.transaction',
      );
      assertEquals((await db.spaces.sqmv.execute((d) => d.select().from(sqItems))).length, 1);
    } finally {
      await db.close();
    }
  });
});

// ============================================================================
// Lane 4B — Turso `Local` (2-process multiprocess_wal, WASM refusal, plugins)
// ============================================================================
Deno.test('Lane 4B (Turso Local): WASM & PG-only refusal, plugins conformance, and 2-process multiprocess_wal contention', async () => {
  assertThrows(
    () => turso({ mode: 'Local', connection: ':memory:', driver: 'wasm' }),
    DbError,
    'db.capability.unsupported',
  );
  assertThrows(
    () =>
      defineTursoSpace('bad_rls', {
        schema: {},
        migrations: [],
        rls: { enabled: true },
      }),
    DbError,
    'db.capability.unsupported',
  );

  await withTempDir('ns-matrix-turso-local-', async (dir) => {
    const dbFile = join(dir, 'local.db');
    const items = sqliteTable('mp__items', {
      id: sqliteInt('id').primaryKey({ autoIncrement: true }),
      writer: sqliteText('writer').notNull(),
    });
    const mpSql =
      'CREATE TABLE IF NOT EXISTS "mp__items" ("id" integer PRIMARY KEY AUTOINCREMENT NOT NULL, "writer" text NOT NULL);';
    const mpSpace = defineTursoSpace('mp', {
      schema: { items },
      migrations: [{ id: '0001_mp', sql: mpSql, digest: await migrationDigest(mpSql) }],
    });

    await using port = createTursoMigrationPort({
      target: 'matrix_tl',
      mode: 'Local',
      connection: dbFile,
      spaces: [tursoAuthSpace, tursoWorkersSpace, mpSpace],
    });
    await port.apply(await port.plan('matrix_tl'));

    const db = await defineTursoDatabase({
      targets: { matrix_tl: turso({ mode: 'Local', connection: dbFile }) },
      spaces: { matrix_tl: [tursoAuthSpace, tursoWorkersSpace, mpSpace] },
    }).connect();
    try {
      await verifyBetterAuthSignup(db.spaces.ns_auth, 'turso-matrix@example.com');
      const jobs = createSqliteJobStore(db.spaces.ns_workers);
      await jobs.saveJob(makeJobDefinition('tl-job-1', 'edge.run', ['turso-local']));
      assertEquals((await jobs.findJobsByTag('turso-local')).length, 1);

      // 2-process OS concurrency contention proof on shared multiprocess_wal file
      const workerCode = (workerId: string) =>
        [
          `import { defineDatabase, defineDbSpace, turso } from '@netscript/database-drizzle-turso';`,
          `import { integer, sqliteTable, text } from 'drizzle-orm/sqlite-core';`,
          `const items = sqliteTable('mp__items', { id: integer('id').primaryKey({ autoIncrement: true }), writer: text('writer').notNull() });`,
          `const mp = defineDbSpace('mp', { schema: { items } });`,
          `const handle = await defineDatabase({ targets: { mp: turso({ mode: 'Local', connection: ${
            JSON.stringify(dbFile)
          } }) }, spaces: { mp: [mp] } }).connect();`,
          `try { for (let i = 0; i < 10; i++) { await handle.spaces.mp.execute((d) => d.insert(items).values({ writer: ${
            JSON.stringify(workerId)
          } + '-' + i })); } } finally { await handle.close(); }`,
        ].join('\n');

      const e2eDir = join(REPO_ROOT, 'packages', 'cli', 'e2e');
      const [p1, p2] = await Promise.all([
        new Deno.Command(Deno.execPath(), {
          cwd: e2eDir,
          args: [
            'eval',
            '--no-lock',
            '--unstable-kv',
            '--allow-all',
            workerCode('w1'),
          ],
        }).output(),
        new Deno.Command(Deno.execPath(), {
          cwd: e2eDir,
          args: [
            'eval',
            '--no-lock',
            '--unstable-kv',
            '--allow-all',
            workerCode('w2'),
          ],
        }).output(),
      ]);
      assert(
        p1.success,
        `Turso multiprocess_wal w1 failed: ${new TextDecoder().decode(p1.stderr)}`,
      );
      assert(
        p2.success,
        `Turso multiprocess_wal w2 failed: ${new TextDecoder().decode(p2.stderr)}`,
      );
      const rows = await db.spaces.mp.execute((d) => d.select().from(items));
      assertEquals(rows.length, 20);

      // execute(d => d.transaction(fn)) must not deadlock and must roll back writes (B2).
      await assertRejects(
        () =>
          db.spaces.mp.execute((d) =>
            d.transaction(async (tx) => {
              await tx.insert(items).values({ writer: 'turso-dtx-rb' });
              throw new Error('rollback turso d.transaction');
            })
          ),
        Error,
        'rollback turso d.transaction',
      );
      assertEquals((await db.spaces.mp.execute((d) => d.select().from(items))).length, 20);
    } finally {
      await db.close();
    }
  });

  // Generated Turso Local scripts/migrate.ts under AppHost --allow-ffi + absolute --allow-write (B9, B12).
  await withTempDir('ns-matrix-turso-local-gen-', async (dir) => {
    await verifyDrizzleTursoGeneratedMigrator({ projectRoot: dir, mode: 'Local' });
  });
});

// ============================================================================
// Lane 4C — Turso `Sync` (live `tursodb 0.8.4 --sync-server`)
// ============================================================================
Deno.test({
  name:
    'Lane 4C (Turso Sync): live remote-primary DDL, 2-replica push/pull/status, db sync CLI verb, and offline DDL refusal',
  ignore: !TURSO_SYNC_URL && !REQUIRE_ALL,
  async fn() {
    assert(TURSO_SYNC_URL, 'NETSCRIPT_TEST_TURSO_SYNC_URL is required');
    await withTempDir('ns-matrix-turso-sync-', async (dir) => {
      const suffix = crypto.randomUUID().replaceAll('-', '').slice(0, 6);
      const syncSpaceId = `sync_${suffix}`;
      const tableName = `${syncSpaceId}__items`;
      const items = sqliteTable(tableName, {
        id: sqliteInt('id').primaryKey(),
        label: sqliteText('label').notNull(),
      });
      const initSql =
        `CREATE TABLE IF NOT EXISTS "${tableName}" ("id" integer PRIMARY KEY NOT NULL, "label" text NOT NULL);`;
      const syncSpace = defineTursoSpace(syncSpaceId, {
        schema: { items },
        migrations: [{ id: '0001_sync', sql: initSql, digest: await migrationDigest(initSql) }],
      });

      const repA = join(dir, 'replica-a.db');
      const repB = join(dir, 'replica-b.db');

      // 1. Remote-primary DDL via Sync migration port
      await using port = createTursoMigrationPort({
        target: 'matrix_sync',
        mode: 'Sync',
        connection: repA,
        sync: { remoteUrl: TURSO_SYNC_URL, pullOnConnect: false },
        spaces: [syncSpace],
      });
      await port.apply(await port.plan('matrix_sync'));

      // 2. Write on replica A, push via CLI `runDrizzleSync`, pull on replica B
      const dbA = await defineTursoDatabase({
        targets: {
          matrix_sync: turso({
            mode: 'Sync',
            connection: repA,
            sync: { remoteUrl: TURSO_SYNC_URL, pullOnConnect: false },
          }),
        },
        spaces: { matrix_sync: [syncSpace] },
      }).connect();
      try {
        await dbA.spaces[syncSpaceId].execute(async (d) => {
          await d.insert(items).values({ id: 1, label: 'from-replica-a' });
        });
      } finally {
        await dbA.close();
      }

      const pushOut = await runDrizzleSync({
        engine: 'turso',
        mode: 'Sync',
        target: 'matrix_sync',
        connectionUrl: repA,
        syncUrl: TURSO_SYNC_URL,
        action: 'push',
      });
      assertEquals(pushOut.ok, true);

      const statusOut = await runDrizzleSync({
        engine: 'turso',
        mode: 'Sync',
        target: 'matrix_sync',
        connectionUrl: repA,
        syncUrl: TURSO_SYNC_URL,
        action: 'status',
      });
      assertEquals(statusOut.ok, true);

      const pullOut = await runDrizzleSync({
        engine: 'turso',
        mode: 'Sync',
        target: 'matrix_sync',
        connectionUrl: repB,
        syncUrl: TURSO_SYNC_URL,
        action: 'pull',
      });
      assertEquals(pullOut.ok, true);

      const dbB = await defineTursoDatabase({
        targets: {
          matrix_sync: turso({
            mode: 'Sync',
            connection: repB,
            sync: { remoteUrl: TURSO_SYNC_URL, pullOnConnect: false },
          }),
        },
        spaces: { matrix_sync: [syncSpace] },
      }).connect();
      try {
        const rows = await dbB.spaces[syncSpaceId].execute((d) => d.select().from(items));
        assertEquals(rows.length, 1);
        assertEquals(rows[0]!.label, 'from-replica-a');
      } finally {
        await dbB.close();
      }

      // 3. Offline remote-primary DDL refusal
      await using offlinePort = createTursoMigrationPort({
        target: 'matrix_sync_offline',
        mode: 'Sync',
        connection: join(dir, 'offline.db'),
        sync: { remoteUrl: 'http://127.0.0.1:1', pullOnConnect: false },
        spaces: [syncSpace],
      });
      await assertRejects(
        () => offlinePort.plan('matrix_sync_offline'),
        DbError,
        'db.connection.unavailable',
      );
    });

    // 4. Generated Turso Sync scripts/migrate.ts (--sync --status + fail-closed --reset, B10, B11).
    await withTempDir('ns-matrix-turso-sync-gen-', async (dir) => {
      await verifyDrizzleTursoGeneratedMigrator({
        projectRoot: dir,
        mode: 'Sync',
        syncUrl: TURSO_SYNC_URL,
      });
    });
  },
});

// ============================================================================
// Lane 4D — Turso `External` (live `libsql-server` under `--deny-ffi`)
// ============================================================================
Deno.test({
  name: 'Lane 4D (Turso External): live libsql-server executes under strict --deny-ffi',
  ignore: !TURSO_EXTERNAL_URL && !REQUIRE_ALL,
  async fn() {
    assert(TURSO_EXTERNAL_URL, 'NETSCRIPT_TEST_TURSO_EXTERNAL_URL is required');
    await withTempDir('ns-matrix-turso-ext-', async (dir) => {
      const probe = join(dir, 'verify_ext.ts');
      await Deno.writeTextFile(
        probe,
        `import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { defineView } from '@netscript/database-drizzle';
import { defineDatabase, defineDbSpace, turso } from '@netscript/database-drizzle-turso';
const sp = defineDbSpace('ext', { schema: {}, migrations: [] });
const db = await defineDatabase({
  targets: { ext: turso({ mode: 'External', connection: ${JSON.stringify(TURSO_EXTERNAL_URL)} }) },
  spaces: { ext: [sp] },
}).connect();
try {
  const h = await db.checkHealth();
  if (!h.healthy) throw new Error('unhealthy');
  const rows = await db.spaces.ext.execute((d) => d.all(sql\`SELECT 42 AS answer\`));
  console.log(JSON.stringify({ ok: true, rows }));
} finally {
  await db.close();
}
`,
      );
      const e2eDir = join(REPO_ROOT, 'packages', 'cli', 'e2e');
      const out = await new Deno.Command(Deno.execPath(), {
        args: [
          'eval',
          '--no-lock',
          '--deny-ffi',
          '--allow-net',
          '--allow-read',
          '--allow-env',
          await Deno.readTextFile(probe),
        ],
        cwd: e2eDir,
        stdout: 'piped',
        stderr: 'piped',
      }).output();
      const stderr = new TextDecoder().decode(out.stderr).trim();
      const stdout = new TextDecoder().decode(out.stdout).trim();
      assert(out.success, `Turso External --deny-ffi failed (${out.code}): ${stderr}`);
      const parsed = JSON.parse(stdout.split(/\r?\n/).at(-1) ?? '{}') as { ok?: boolean };
      assertEquals(parsed.ok, true);
    });
  },
});
