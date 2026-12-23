import { assertEquals, assertRejects } from '@std/assert';
import { createPool } from 'drizzle-orm/postgres';
import { DbError } from '@netscript/database/contracts';
import { migrationDigest } from '@netscript/database-drizzle/migrations';
import { defineDbSpace } from '../mod.ts';
import { createPostgresMigrationPort } from '../src/migrations/mod.ts';
import { createTestDatabase } from '../src/testing/mod.ts';

const adminUrl = Deno.env.get('DRIZZLE_POSTGRES_URL')?.trim() ||
  Deno.env.get('NETSCRIPT_TEST_POSTGRES_URL')?.trim() || '';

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
  text: string,
  params: readonly unknown[] = [],
): Promise<readonly R[]> {
  const pool = createPool({ url, max: 1 });
  try {
    const conn = await pool.acquire();
    try {
      const res = await conn.query(text, params, { mode: 'object' });
      return res.rows as unknown as readonly R[];
    } finally {
      pool.release(conn);
    }
  } finally {
    await pool.end();
  }
}

Deno.test({
  name:
    'PG 18 live: dollar-quoted DO block fixture applies CHECK constraints and rejects stale/tampered plans',
  ignore: !adminUrl,
  async fn() {
    await using testDb = await createTestDatabase({ adminUrl, prefix: 'w9c_do_block' });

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

    // Stale plan refused after apply.
    await assertRejects(() => sagasPort.apply(plan1), DbError);

    // Journal tamper refused on next plan.
    await adminExec(testDb.url, [
      `UPDATE ns_sagas.__ns_migrations SET digest = '0000000000000000000000000000000000000000000000000000000000000000' WHERE id = '0001_table'`,
    ]);
    await assertRejects(() => sagasPort.plan('main'), DbError);
  },
});
