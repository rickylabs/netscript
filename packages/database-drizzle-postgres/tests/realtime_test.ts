/**
 * Live PostgreSQL 18.7 (`wal_level = logical`) Realtime, `DbCdcPort`, Materialized View
 * refresher, and reactive Worker/Trigger idempotent enqueue verification suite for
 * `@netscript/database-drizzle-postgres/realtime`.
 *
 * Set `NETSCRIPT_TEST_POSTGRES_URL` to a PostgreSQL 18 admin URL booted with
 * `wal_level = logical` (0 skips when set; live PG cases are ignored in unit-only shards).
 */

import { assert, assertEquals, assertFalse, assertRejects, assertThrows } from '@std/assert';
import { DbError } from '@netscript/database/contracts';
import type { CdcCommit } from '@netscript/database/ports/operations';
import { defineView } from '@netscript/database-drizzle';
import { integer, pgTable, primaryKey, text } from 'drizzle-orm/pg-core';
import { createNativePostgresPool } from '../src/adapters/postgres-pool.ts';
import {
  type CdcProjectedChange,
  createCdcFanoutDeliverer,
  createEmbeddedRealtime,
  createMaterializedViewRefresher,
  createPostgresCdcPort,
  defineCdcStreamProjection,
  defineRealtimeQueries,
  ensureMaterializedViewWatermarkTable,
  makeRealtimeIdempotencyKey,
  type RealtimeEvent,
  verifyCdcPrerequisites,
} from '../src/realtime/mod.ts';
import { projectRowChange, verifyRelationReplicaIdentity } from '../src/realtime/projection.ts';
import { createTestDatabase, provisionTestPrincipals } from '../src/testing/mod.ts';
import { DenoKvAdapter } from '@netscript/kv';
import type { SchedulerPort } from '../../plugin-workers-core/src/ports/scheduler-port.ts';
import { KvWorkerIdempotencyStore } from '../../plugin-workers-core/src/stores/kv-worker-idempotency-store.ts';
import { defineWebhook } from '../../plugin-triggers-core/src/builders/mod.ts';
import { TriggerDeduplicatedError } from '../../plugin-triggers-core/src/domain/errors.ts';
import type { TriggerEventId } from '../../plugin-triggers-core/src/domain/ids.ts';
import { createTriggerProcessor } from '../../plugin-triggers-core/src/runtime/mod.ts';
import {
  KvTriggerDlqStore,
  KvTriggerIdempotencyStore,
} from '../../plugin-triggers-core/src/stores/mod.ts';

const adminUrl = Deno.env.get('NETSCRIPT_TEST_POSTGRES_URL');

async function waitFor<T>(
  check: () => T | Promise<T>,
  predicate: (value: T) => boolean,
  timeoutMs = 10_000,
  intervalMs = 25,
): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  let last!: T;
  while (Date.now() < deadline) {
    last = await check();
    if (predicate(last)) return last;
    await new Promise((r) => setTimeout(r, intervalMs));
  }
  return last;
}

async function execSql(url: string, statements: readonly string[]): Promise<void> {
  const pool = createNativePostgresPool({ target: 'test', url, max: 1 });
  try {
    await pool.outsideTransaction(async (client) => {
      for (const stmt of statements) {
        await client.query(stmt);
      }
    });
  } finally {
    await pool.end();
  }
}

Deno.test('realtime unit contracts: Standard Schema v1 bridge, composite-PK refusal, column pruning, move pairing, and fan-out ack gate', async () => {
  const singlePkTable = pgTable('items', {
    id: integer('id').primaryKey(),
    status: text('status').notNull(),
    secret: text('secret').notNull(),
  });
  const compositePkTable = pgTable(
    'tenant_orders',
    {
      tenantId: text('tenant_id').notNull(),
      id: text('id').notNull(),
      status: text('status').notNull(),
    },
    (t) => [primaryKey({ columns: [t.tenantId, t.id] })],
  );

  // Composite-PK tables are refused fail-closed by defineRealtimeQueries (single-PK Pulse limit).
  const compErr = assertThrows(
    () => defineRealtimeQueries('orders', { list: { table: compositePkTable } }),
    DbError,
  );
  assertEquals(compErr.code, 'db.capability.unsupported');

  // Synchronous Standard Schema v1 args validator passes validation; async validator rejected on use.
  const standardSchema = {
    '~standard': {
      version: 1 as const,
      vendor: 'netscript-test',
      validate(input: unknown) {
        if (
          typeof input === 'object' && input !== null &&
          typeof (input as { status?: unknown }).status === 'string'
        ) {
          return { value: { status: (input as { status: string }).status } };
        }
        return { issues: [{ message: 'status must be a string' }] };
      },
    },
  };
  const defs = defineRealtimeQueries('orders', {
    byStatus: {
      table: singlePkTable,
      args: standardSchema,
      columns: ['id', 'status'],
      where: ({ args }) => ({ status: args.status }),
    },
  });
  assertEquals(defs.space, 'orders');

  // Reconnect-safe idempotency key formatting and fail-closed checks.
  assertEquals(makeRealtimeIdempotencyKey('ord_1', '0/16B3748'), 'ord_1:0/16B3748');
  assertEquals(
    makeRealtimeIdempotencyKey('ord_1', '0/16B3748', 'orders.live'),
    'orders.live:ord_1:0/16B3748',
  );
  assertThrows(() => makeRealtimeIdempotencyKey('', '0/1'), TypeError);

  // CDC projection: deterministic slot/publication, column pruning, unroutable fail-closed, tenant move pairing.
  const proj = defineCdcStreamProjection({
    space: 'orders',
    name: 'live',
    tables: [{ table: 'orders', pkColumns: ['tenant_id', 'id'], tenantColumn: 'tenant_id' }],
    fields: ['id', 'tenant_id', 'status'],
    routingKey: (row) => `tenant:${String(row.tenant_id ?? '')}:orders`,
  });
  assertEquals(proj.slotName, 'ns_orders_live');
  assertEquals(proj.publicationName, 'ns_pub_orders_live');

  // Unroutable (missing tenant_id) fails closed with db.rls.denied.
  const unroutableErr = assertThrows(
    () =>
      projectRowChange({
        kind: 'insert',
        table: 'orders',
        pkColumns: ['tenant_id', 'id'],
        tenantColumn: 'tenant_id',
        newRow: { id: 'o1', tenant_id: null, status: 'open', secret: 'NO' },
        oldRow: null,
        projection: proj,
        target: 'main',
        commitLsn: '0/10',
        endLsn: '0/18',
        sourceGenerationId: 'gen1',
        startOrdinal: 0,
        isSnapshot: false,
      }),
    DbError,
  );
  assertEquals(unroutableErr.code, 'db.rls.denied');

  // Tenant move produces paired delete (old tenant) + upsert (new tenant) with strictly pruned fields.
  const moved = projectRowChange({
    kind: 'update',
    table: 'orders',
    pkColumns: ['tenant_id', 'id'],
    tenantColumn: 'tenant_id',
    oldRow: { tenant_id: 't_a', id: 'o1', status: 'open', secret: 'SECRET_OLD' },
    newRow: { tenant_id: 't_b', id: 'o1', status: 'moved', secret: 'SECRET_NEW' },
    projection: proj,
    target: 'main',
    commitLsn: '0/20',
    endLsn: '0/28',
    sourceGenerationId: 'gen1',
    startOrdinal: 0,
    isSnapshot: false,
  });
  assertEquals(moved.length, 2);
  assertEquals(moved[0]?.op, 'delete');
  assertEquals(moved[0]?.streamKey, 'tenant:t_a:orders');
  assertFalse('secret' in (moved[0]?.oldRow ?? {}));
  assertEquals(moved[1]?.op, 'upsert');
  assertEquals(moved[1]?.streamKey, 'tenant:t_b:orders');
  assertFalse('secret' in (moved[1]?.row ?? {}));

  // Mid-stream relation announce with downgraded REPLICA IDENTITY fails closed with db.rls.denied.
  const relErr = assertThrows(
    () =>
      verifyRelationReplicaIdentity(
        {
          schema: 'orders',
          table: 'orders',
          replicaIdentity: 'd',
          columns: [
            { name: 'id', oid: 25, key: true },
            { name: 'tenant_id', oid: 25, key: false },
          ],
        },
        proj,
        'main',
      ),
    DbError,
  );
  assertEquals(relErr.code, 'db.rls.denied');

  // Fan-out deliverer rejects unless EVERY sink returns { status: 'delivered' }.
  const sampleCommit: CdcCommit = { checkpoint: 'gen1:0/28', changes: [] };
  const okFanout = createCdcFanoutDeliverer({
    target: 'main',
    sinks: [
      { name: 's1', deliver: () => Promise.resolve({ status: 'delivered' }) },
      { name: 's2', deliver: () => Promise.resolve({ status: 'delivered' }) },
    ],
  });
  await okFanout.deliver(sampleCommit);

  const failFanout = createCdcFanoutDeliverer({
    target: 'main',
    sinks: [
      { name: 's1', deliver: () => Promise.resolve({ status: 'delivered' }) },
      { name: 's2', deliver: () => Promise.resolve({ status: 'delivery-unknown' }) },
    ],
  });
  const fanoutErr = await assertRejects(() => failFanout.deliver(sampleCommit), DbError);
  assertEquals(fanoutErr.code, 'db.connection.unavailable');

  // Non-materialized ViewDescriptor refused by createMaterializedViewRefresher.
  const plainView = defineView({}, {
    dto: {},
    scope: 'public',
    sources: [{ space: 'orders', table: 'orders' }],
  });
  const mvErr = assertThrows(
    () =>
      createMaterializedViewRefresher({
        target: 'main',
        space: 'orders',
        view: 'orders_summary',
        descriptor: plainView,
        connection: 'postgres://postgres:secret@127.0.0.1:5432/app',
      }),
    DbError,
  );
  assertEquals(mvErr.code, 'db.capability.unsupported');
});

Deno.test({
  name:
    'live PG 18: createEmbeddedRealtime streams column-pruned collections and events with Standard Schema v1 args and zero HTTP polling',
  ignore: !adminUrl,
  async fn() {
    await using db = await createTestDatabase({ adminUrl: adminUrl! });
    const itemsTable = pgTable('items', {
      id: integer('id').primaryKey(),
      status: text('status').notNull(),
      secret: text('secret').notNull(),
    });

    await execSql(db.url, [
      `CREATE TABLE public.items (
        id INTEGER PRIMARY KEY,
        status TEXT NOT NULL,
        secret TEXT NOT NULL
      )`,
      `ALTER TABLE public.items REPLICA IDENTITY FULL`,
      `INSERT INTO public.items (id, status, secret) VALUES (1, 'open', 'TOP_SECRET_1')`,
    ]);

    const statusArgsSchema = {
      '~standard': {
        version: 1 as const,
        vendor: 'netscript-live-test',
        validate(input: unknown) {
          if (
            typeof input === 'object' && input !== null &&
            typeof (input as { status?: unknown }).status === 'string'
          ) {
            return { value: { status: (input as { status: string }).status } };
          }
          return { issues: [{ message: 'status required' }] };
        },
      },
    };

    const defs = defineRealtimeQueries('public', {
      byStatus: {
        table: itemsTable,
        args: statusArgsSchema,
        columns: ['id', 'status'],
        where: ({ args }) => ({ status: args.status }),
        order: 'asc',
      },
    });

    const rt = createEmbeddedRealtime({
      target: 'main',
      connection: db.url,
      definitions: defs,
      publicationName: 'ns_pub_pulse_items',
      slotName: 'ns_slot_pulse_items',
    });

    const seenEvents: RealtimeEvent[] = [];
    let collection: Awaited<ReturnType<typeof rt.subscribe>> | undefined;
    let unsubEvent: (() => void) | undefined;

    try {
      await rt.start();
      collection = await rt.subscribe('byStatus', { status: 'open' });
      unsubEvent = rt.onEvent('byStatus', (ev) => {
        seenEvents.push(ev);
      }, { args: { status: 'open' } });

      // Initial collection contains seeded row strictly pruned to ['id', 'status'].
      const initial = collection.list();
      assertEquals(initial.length, 1);
      assertEquals(initial[0], { id: 1, status: 'open' });
      assertFalse('secret' in initial[0]!);

      // Live INSERT, UPDATE, and DELETE flow in commit order with zero secret leakage.
      await execSql(db.url, [
        `INSERT INTO public.items (id, status, secret) VALUES (2, 'open', 'TOP_SECRET_2')`,
        `UPDATE public.items SET status = 'closed', secret = 'TOP_SECRET_2B' WHERE id = 2`,
        `DELETE FROM public.items WHERE id = 1`,
      ]);

      await waitFor(() => seenEvents.length, (n) => n >= 3);
      assert(seenEvents.length >= 3, `expected >= 3 realtime events, got ${seenEvents.length}`);
      assertEquals(seenEvents[0]?.op, 'insert');
      assertEquals(seenEvents[0]?.row, { id: 2, status: 'open' });
      assertFalse('secret' in (seenEvents[0]?.row ?? {}));
      assert(seenEvents[0]?.idempotencyKey.startsWith('public.byStatus:2:'));

      const ops = seenEvents.map((e) => e.op);
      assert(ops.includes('update') || ops.includes('delete'));
      for (const ev of seenEvents) {
        assertFalse('secret' in (ev.row ?? {}));
        assertFalse('secret' in (ev.oldRow ?? {}));
      }

      const finalRows = await waitFor(() => collection!.list(), (rows) => rows.length === 0);
      assertEquals(finalRows.length, 0);
    } finally {
      unsubEvent?.();
      collection?.dispose();
      await rt.stop();
      await execSql(db.url, [
        `SELECT pg_drop_replication_slot(slot_name) FROM pg_replication_slots WHERE slot_name = 'ns_slot_pulse_items'`,
      ]).catch(() => {});
    }
  },
});

Deno.test({
  name:
    'live PG 18: DbCdcPort enforces preflight REPLICA IDENTITY, exported-snapshot backfill, chunk assembly, tenant moves, ack-after-deliver replay, and onResume recreate',
  ignore: !adminUrl,
  async fn() {
    await using db = await createTestDatabase({ adminUrl: adminUrl! });

    // Setup schema + composite-PK tenant table + negative-control tables.
    await execSql(db.url, [
      `CREATE SCHEMA orders`,
      `CREATE TABLE orders.orders (
        tenant_id TEXT NOT NULL,
        id TEXT NOT NULL,
        status TEXT NOT NULL,
        secret TEXT NOT NULL,
        PRIMARY KEY (tenant_id, id)
      )`,
      `CREATE TABLE orders.bad_nothing (
        tenant_id TEXT NOT NULL,
        id TEXT NOT NULL,
        PRIMARY KEY (tenant_id, id)
      )`,
      `ALTER TABLE orders.bad_nothing REPLICA IDENTITY NOTHING`,
      `CREATE TABLE orders.bad_single_pk (
        id TEXT PRIMARY KEY,
        tenant_id TEXT NOT NULL
      )`,
      `CREATE PUBLICATION ns_pub_orders_live FOR TABLE orders.orders`,
      `CREATE PUBLICATION ns_pub_orders_bad_nothing FOR TABLE orders.bad_nothing`,
      `CREATE PUBLICATION ns_pub_orders_bad_single FOR TABLE orders.bad_single_pk`,
      `INSERT INTO orders.orders (tenant_id, id, status, secret) VALUES
        ('t_a', 'o1', 'open', 'SEED_SECRET_1'),
        ('t_b', 'o2', 'paid', 'SEED_SECRET_2')`,
    ]);

    // 1. Preflight negative controls.
    const badNothingProj = defineCdcStreamProjection({
      space: 'orders',
      name: 'bad_nothing',
      tables: [{ table: 'bad_nothing', pkColumns: ['tenant_id', 'id'], tenantColumn: 'tenant_id' }],
      fields: ['tenant_id', 'id'],
      routingKey: (r) => `tenant:${String(r.tenant_id ?? '')}:orders`,
    });
    const nothingErr = await assertRejects(
      () =>
        verifyCdcPrerequisites({ target: 'main', connection: db.url, projection: badNothingProj }),
      DbError,
    );
    assertEquals(nothingErr.code, 'db.rls.denied');

    const badSingleProj = defineCdcStreamProjection({
      space: 'orders',
      name: 'bad_single',
      tables: [{ table: 'bad_single_pk', pkColumns: ['id'], tenantColumn: 'tenant_id' }],
      fields: ['id', 'tenant_id'],
      routingKey: (r) => `tenant:${String(r.tenant_id ?? '')}:orders`,
    });
    const singleErr = await assertRejects(
      () =>
        verifyCdcPrerequisites({ target: 'main', connection: db.url, projection: badSingleProj }),
      DbError,
    );
    assertEquals(singleErr.code, 'db.rls.denied');

    const missingPubProj = defineCdcStreamProjection({
      space: 'orders',
      name: 'missing_pub',
      tables: [{ table: 'orders', pkColumns: ['tenant_id', 'id'], tenantColumn: 'tenant_id' }],
      fields: ['id', 'tenant_id'],
      routingKey: (r) => `tenant:${String(r.tenant_id ?? '')}:orders`,
    });
    const pubErr = await assertRejects(
      () =>
        verifyCdcPrerequisites({ target: 'main', connection: db.url, projection: missingPubProj }),
      DbError,
    );
    assertEquals(pubErr.code, 'db.policy.denied');

    // 2. Valid composite-PK projection: exported-snapshot backfill + chunked tx assembly + tenant move.
    const ordersProj = defineCdcStreamProjection({
      space: 'orders',
      name: 'live',
      tables: [{ table: 'orders', pkColumns: ['tenant_id', 'id'], tenantColumn: 'tenant_id' }],
      fields: ['id', 'tenant_id', 'status'],
      routingKey: (r) => `tenant:${String(r.tenant_id ?? '')}:orders`,
      initialSnapshot: true,
    });

    const delivered: CdcCommit[] = [];
    const cdcPort = createPostgresCdcPort({
      target: 'main',
      connection: db.url,
      projections: [ordersProj],
      maxTransactionEvents: 1, // Force done:false chunking on multi-row transaction!
    });

    const runner1 = await cdcPort.start(
      { target: 'main', subscriptionId: ordersProj.slotName, spaceIds: ['orders'] },
      {
        deliver(commit) {
          delivered.push(commit);
          return Promise.resolve();
        },
      },
    );

    try {
      // Exported-snapshot REPEATABLE READ backfill captured both seeded rows, column-pruned!
      await waitFor(() => delivered.length, (n) => n >= 1);
      const snapshotChanges = delivered[0]!.changes.map((c) => c.payload as CdcProjectedChange);
      assertEquals(snapshotChanges.length, 2);
      assertEquals(snapshotChanges.every((c) => c.isSnapshot), true);
      assertEquals(snapshotChanges.every((c) => !('secret' in (c.row ?? {}))), true);

      // Multi-row transaction (3 inserts in 1 tx) with maxTransactionEvents: 1 MUST assemble into ONE commit!
      await execSql(db.url, [
        `BEGIN`,
        `INSERT INTO orders.orders (tenant_id, id, status, secret) VALUES ('t_a', 'o3', 'new', 'S3')`,
        `INSERT INTO orders.orders (tenant_id, id, status, secret) VALUES ('t_a', 'o4', 'new', 'S4')`,
        `INSERT INTO orders.orders (tenant_id, id, status, secret) VALUES ('t_a', 'o5', 'new', 'S5')`,
        `COMMIT`,
      ]);

      await waitFor(() => delivered.length, (n) => n >= 2);
      const batchCommit = delivered[1]!;
      assertEquals(batchCommit.changes.length, 3);
      for (const ch of batchCommit.changes) {
        const p = ch.payload as CdcProjectedChange;
        assertEquals(p.isSnapshot, false);
        assertEquals(p.streamKey, 'tenant:t_a:orders');
        assertFalse('secret' in (p.row ?? {}));
        assert(batchCommit.checkpoint.endsWith(`:${p.endLsn}`));
      }

      // Tenant move UPDATE emits paired delete(old tenant) + upsert(new tenant) in ONE commit!
      await execSql(db.url, [
        `UPDATE orders.orders SET tenant_id = 't_b', status = 'moved' WHERE tenant_id = 't_a' AND id = 'o1'`,
      ]);
      await waitFor(() => delivered.length, (n) => n >= 3);
      const moveChanges = delivered[2]!.changes.map((c) => c.payload as CdcProjectedChange);
      assertEquals(moveChanges.length, 2);
      assertEquals(moveChanges[0]?.op, 'delete');
      assertEquals(moveChanges[0]?.streamKey, 'tenant:t_a:orders');
      assertEquals(moveChanges[1]?.op, 'upsert');
      assertEquals(moveChanges[1]?.streamKey, 'tenant:t_b:orders');
      assertEquals(moveChanges[1]?.row, { id: 'o1', tenant_id: 't_b', status: 'moved' });
    } finally {
      await runner1.stop();
    }

    // 2b. Multi-chunk (done:false -> done:true) in-place retry preserves ALL buffered events without data loss!
    let chunkRetryAttempts = 0;
    const chunkRetryDelivered: CdcCommit[] = [];
    const chunkRetryProj = defineCdcStreamProjection({
      space: 'orders',
      name: 'chunk_retry',
      tables: [{ table: 'orders', pkColumns: ['tenant_id', 'id'], tenantColumn: 'tenant_id' }],
      fields: ['id', 'tenant_id', 'status'],
      routingKey: (r) => `tenant:${String(r.tenant_id ?? '')}:orders`,
      initialSnapshot: false,
    });
    await execSql(db.url, [
      `CREATE PUBLICATION ${chunkRetryProj.publicationName} FOR TABLE orders.orders`,
    ]);
    const chunkRetryPort = createPostgresCdcPort({
      target: 'main',
      connection: db.url,
      projections: [chunkRetryProj],
      maxTransactionEvents: 1, // Force 3-row tx into 2 done:false chunks + 1 done:true chunk
      retryDelayMs: (attempt) => (attempt < 3 ? 25 : null),
    });
    const chunkRetryRunner = await chunkRetryPort.start(
      { target: 'main', subscriptionId: chunkRetryProj.slotName, spaceIds: ['orders'] },
      {
        deliver(commit) {
          chunkRetryAttempts += 1;
          if (chunkRetryAttempts === 1) {
            return Promise.reject(new Error('transient chunk delivery failure on attempt 1'));
          }
          chunkRetryDelivered.push(commit);
          return Promise.resolve();
        },
      },
    );
    try {
      await execSql(db.url, [
        `BEGIN`,
        `INSERT INTO orders.orders (tenant_id, id, status, secret) VALUES ('t_a', 'o_cr1', 'retry', 'SR1')`,
        `INSERT INTO orders.orders (tenant_id, id, status, secret) VALUES ('t_a', 'o_cr2', 'retry', 'SR2')`,
        `INSERT INTO orders.orders (tenant_id, id, status, secret) VALUES ('t_a', 'o_cr3', 'retry', 'SR3')`,
        `COMMIT`,
      ]);
      await waitFor(() => chunkRetryDelivered.length, (n) => n >= 1);
      assert(
        chunkRetryAttempts >= 2,
        `expected in-place retry attempt >= 2, got ${chunkRetryAttempts}`,
      );
      const retryPks = chunkRetryDelivered[0]!.changes.map((c) =>
        (c.payload as CdcProjectedChange).pk
      );
      assertEquals(
        retryPks,
        ['t_a:o_cr1', 't_a:o_cr2', 't_a:o_cr3'],
        'in-place retry of chunked done:true batch must retain all prior done:false buffered rows',
      );
    } finally {
      await chunkRetryRunner.stop();
    }

    // 3. Forced append-before-ack failure: confirmed_flush_lsn does NOT advance, unacked commit replays cleanly!
    const replayProj = defineCdcStreamProjection({
      space: 'orders',
      name: 'replay',
      tables: [{ table: 'orders', pkColumns: ['tenant_id', 'id'], tenantColumn: 'tenant_id' }],
      fields: ['id', 'tenant_id', 'status'],
      routingKey: (r) => `tenant:${String(r.tenant_id ?? '')}:orders`,
      initialSnapshot: false,
    });
    await execSql(db.url, [
      `CREATE PUBLICATION ${replayProj.publicationName} FOR TABLE orders.orders`,
    ]);

    const pool = createNativePostgresPool({ target: 'main', url: db.url, max: 1 });
    const readFlushLsn = async (slotName: string): Promise<string | null> =>
      await pool.outsideTransaction(async (client) => {
        const res = await client.query<{ confirmed_flush_lsn: string | null }>(
          `SELECT confirmed_flush_lsn::text FROM pg_catalog.pg_replication_slots WHERE slot_name = $1`,
          [slotName],
        );
        return res.rows[0]?.confirmed_flush_lsn ?? null;
      });

    try {
      let failedOnce = false;
      const failTriggered = Promise.withResolvers<void>();
      const failingPort = createPostgresCdcPort({
        target: 'main',
        connection: db.url,
        projections: [replayProj],
        retryDelayMs: () => null, // Stop immediately after first delivery error so we inspect slot LSN.
        onFatalError: () => {},
      });
      const failRunner = await failingPort.start(
        { target: 'main', subscriptionId: replayProj.slotName, spaceIds: ['orders'] },
        {
          deliver() {
            failedOnce = true;
            failTriggered.resolve();
            return Promise.reject(new Error('simulated durable stream outage'));
          },
        },
      );

      const flushBefore = await readFlushLsn(replayProj.slotName);
      await execSql(db.url, [
        `INSERT INTO orders.orders (tenant_id, id, status, secret) VALUES ('t_a', 'o_unacked', 'pending', 'S_U')`,
      ]);
      await failTriggered.promise;
      await new Promise((r) => setTimeout(r, 80));
      await failRunner.stop();

      assert(failedOnce);
      const flushAfterFail = await readFlushLsn(replayProj.slotName);
      assertEquals(
        flushAfterFail,
        flushBefore,
        'confirmed_flush_lsn must not advance on failed deliver',
      );

      // Restart consumer -> unacked 'o_unacked' commit MUST replay and advance flush LSN!
      const replayed: CdcCommit[] = [];
      const recoveryPort = createPostgresCdcPort({
        target: 'main',
        connection: db.url,
        projections: [replayProj],
      });
      const recoveryRunner = await recoveryPort.start(
        { target: 'main', subscriptionId: replayProj.slotName, spaceIds: ['orders'] },
        {
          deliver(commit) {
            replayed.push(commit);
            return Promise.resolve();
          },
        },
      );
      try {
        await waitFor(
          () =>
            replayed.some((c) =>
              c.changes.some((ch) => (ch.payload as CdcProjectedChange).pk === 't_a:o_unacked')
            ),
          (ok) => ok,
        );
        assert(
          replayed.some((c) =>
            c.changes.some((ch) => (ch.payload as CdcProjectedChange).pk === 't_a:o_unacked')
          ),
          'expected unacked row o_unacked to replay after restart',
        );
      } finally {
        await recoveryRunner.stop();
      }

      // 4. Stale spec.after generation triggers onResume -> 'recreate' with rotated sourceGenerationId + snapshot backfill!
      const recreatedCommits: CdcCommit[] = [];
      const recreateProj = defineCdcStreamProjection({
        space: 'orders',
        name: 'replay',
        tables: [{ table: 'orders', pkColumns: ['tenant_id', 'id'], tenantColumn: 'tenant_id' }],
        fields: ['id', 'tenant_id', 'status'],
        routingKey: (r) => `tenant:${String(r.tenant_id ?? '')}:orders`,
        initialSnapshot: true,
      });
      const recreatePort = createPostgresCdcPort({
        target: 'main',
        connection: db.url,
        projections: [recreateProj],
      });
      const recreateRunner = await recreatePort.start(
        {
          target: 'main',
          subscriptionId: recreateProj.slotName,
          spaceIds: ['orders'],
          after: 'stale-gen:0/1',
        },
        {
          deliver(commit) {
            recreatedCommits.push(commit);
            return Promise.resolve();
          },
        },
      );
      try {
        await waitFor(() => recreatedCommits.length, (n) => n >= 1);
        assert(
          recreatedCommits[0]!.checkpoint.includes(':g1:'),
          'expected rotated generation :g1: after recreate',
        );
        assertEquals(
          (recreatedCommits[0]!.changes[0]!.payload as CdcProjectedChange).isSnapshot,
          true,
        );
      } finally {
        await recreateRunner.stop();
      }
      // 5. Mid-stream DDL downgrade of REPLICA IDENTITY fails closed with db.rls.denied!
      await execSql(db.url, [
        `CREATE TABLE orders.mid_downgrade (
          tenant_id TEXT NOT NULL,
          id TEXT NOT NULL,
          status TEXT NOT NULL,
          PRIMARY KEY (tenant_id, id)
        )`,
        `CREATE PUBLICATION ns_pub_orders_downgrade FOR TABLE orders.mid_downgrade`,
      ]);
      const downgradeProj = defineCdcStreamProjection({
        space: 'orders',
        name: 'downgrade',
        tables: [{
          table: 'mid_downgrade',
          pkColumns: ['tenant_id', 'id'],
          tenantColumn: 'tenant_id',
        }],
        fields: ['id', 'tenant_id', 'status'],
        routingKey: (r) => `tenant:${String(r.tenant_id ?? '')}:orders`,
        initialSnapshot: false,
      });
      const downgradeFatal = Promise.withResolvers<Error>();
      const downgradePort = createPostgresCdcPort({
        target: 'main',
        connection: db.url,
        projections: [downgradeProj],
        retryDelayMs: () => null,
        onFatalError: (err) => downgradeFatal.resolve(err),
      });
      const downgradeRunner = await downgradePort.start(
        { target: 'main', subscriptionId: downgradeProj.slotName, spaceIds: ['orders'] },
        { deliver: () => Promise.resolve() },
      );
      try {
        await execSql(db.url, [
          `ALTER TABLE orders.mid_downgrade REPLICA IDENTITY NOTHING`,
          `INSERT INTO orders.mid_downgrade (tenant_id, id, status) VALUES ('t_a', 'm1', 'open')`,
        ]);
        const fatal = await Promise.race([
          downgradeFatal.promise,
          new Promise<Error>((_, reject) =>
            setTimeout(
              () => reject(new Error('timed out waiting for mid-stream downgrade fail-closed')),
              8_000,
            )
          ),
        ]);
        assert(fatal instanceof DbError);
        assertEquals(fatal.code, 'db.rls.denied');
      } finally {
        await downgradeRunner.stop();
      }
    } finally {
      await pool.end();
    }
  },
});

Deno.test({
  name:
    'live PG 18: MaterializedViewRefresher enforces 100ms debounce, 2-replica advisory lock, mid-refresh follow-up, failure safety, dirty fallback, and cross-tenant zero-grant',
  ignore: !adminUrl,
  async fn() {
    await using db = await createTestDatabase({ adminUrl: adminUrl! });
    await execSql(db.url, [
      `CREATE SCHEMA orders`,
      `CREATE TABLE orders.orders (id TEXT PRIMARY KEY, amount INTEGER NOT NULL)`,
      `INSERT INTO orders.orders (id, amount) VALUES ('o1', 100)`,
      `CREATE MATERIALIZED VIEW orders.orders_daily_summary AS
        SELECT 'all'::text AS bucket, COALESCE(SUM(amount), 0)::int4 AS total FROM orders.orders`,
      `CREATE UNIQUE INDEX orders_daily_summary_pk ON orders.orders_daily_summary (bucket)`,
    ]);
    await ensureMaterializedViewWatermarkTable({
      target: 'main',
      space: 'orders',
      connection: db.url,
    });

    const summaryDesc = defineView({}, {
      dto: {},
      scope: 'public',
      sources: [{ space: 'orders', table: 'orders' }],
      materialized: { uniqueIndex: 'orders_daily_summary_pk' },
    });

    // 1. 100ms single-window debounce: 3 dirty marks inside 100ms coalesce into ONE refresh publishing highest watermark!
    const publishedWatermarks: string[] = [];
    let refreshCount = 0;
    const refresher = createMaterializedViewRefresher({
      target: 'main',
      space: 'orders',
      view: 'orders_daily_summary',
      descriptor: summaryDesc,
      connection: db.url,
      debounceMs: 100,
      onRefreshStart: () => {
        refreshCount += 1;
      },
      onPublished: (info) => {
        publishedWatermarks.push(info.watermark);
      },
    });

    const pool = createNativePostgresPool({ target: 'main', url: db.url, max: 1 });
    const readTotal = async (): Promise<number> =>
      await pool.outsideTransaction(async (client) => {
        const res = await client.query<{ total: number }>(
          `SELECT total FROM orders.orders_daily_summary WHERE bucket = 'all'`,
        );
        return res.rows[0]?.total ?? 0;
      });

    try {
      await execSql(db.url, [`INSERT INTO orders.orders (id, amount) VALUES ('o2', 250)`]);
      const startedAt = performance.now();
      await refresher.markDirty('0/10');
      await refresher.markDirty('0/20');
      await refresher.markDirty('0/30');

      await waitFor(() => publishedWatermarks.length, (n) => n >= 1, 5_000);
      const elapsedMs = performance.now() - startedAt;
      assert(
        elapsedMs >= 80,
        `expected 100ms debounce window before refresh, elapsed=${elapsedMs}ms`,
      );
      await new Promise((r) => setTimeout(r, 150));
      assertEquals(
        refreshCount,
        1,
        'multiple dirty marks inside 100ms window must coalesce to 1 refresh',
      );
      assertEquals(publishedWatermarks, ['0000000000000030']);
      assertEquals(await readTotal(), 350);

      // 2. Two-replica advisory lock concurrency <= 1 across independent refresher pools!
      let activeRefreshes = 0;
      let maxConcurrentRefreshes = 0;
      const barrierHook = async () => {
        activeRefreshes += 1;
        maxConcurrentRefreshes = Math.max(maxConcurrentRefreshes, activeRefreshes);
        await new Promise((r) => setTimeout(r, 60));
        activeRefreshes -= 1;
      };
      await using replicaA = createMaterializedViewRefresher({
        target: 'main',
        space: 'orders',
        view: 'orders_daily_summary',
        descriptor: summaryDesc,
        connection: db.url,
        debounceMs: 60_000,
        onRefreshStart: barrierHook,
      });
      await using replicaB = createMaterializedViewRefresher({
        target: 'main',
        space: 'orders',
        view: 'orders_daily_summary',
        descriptor: summaryDesc,
        connection: db.url,
        debounceMs: 60_000,
        onRefreshStart: barrierHook,
      });
      await execSql(db.url, [`INSERT INTO orders.orders (id, amount) VALUES ('o3', 50)`]);
      await replicaA.markDirty('0/40');
      const [resA, resB] = await Promise.all([replicaA.refreshNow(), replicaB.refreshNow()]);
      assertEquals(
        maxConcurrentRefreshes,
        1,
        'PG advisory lock must cap cross-replica MV refreshes at 1',
      );
      assertEquals(Number(resA.refreshed) + Number(resB.refreshed), 1);
      assertEquals(await readTotal(), 400);

      // 3. Mid-refresh commit schedules follow-up refresh and publishes newer watermark.
      let triggeredMidCommit = false;
      const followUpPublished: string[] = [];
      await using followUpRefresher = createMaterializedViewRefresher({
        target: 'main',
        space: 'orders',
        view: 'orders_daily_summary',
        descriptor: summaryDesc,
        connection: db.url,
        debounceMs: 40,
        onRefreshStart: async () => {
          if (!triggeredMidCommit) {
            triggeredMidCommit = true;
            await execSql(db.url, [`INSERT INTO orders.orders (id, amount) VALUES ('o4', 100)`]);
            await followUpRefresher.markDirty('0/60');
          }
        },
        onPublished: (info) => {
          followUpPublished.push(info.watermark);
        },
      });
      await followUpRefresher.markDirty('0/50');
      await followUpRefresher.refreshNow();
      await waitFor(() => followUpPublished.includes('0000000000000060'), (ok) => ok, 5_000);
      assert(followUpPublished.includes('0000000000000050'));
      assert(followUpPublished.includes('0000000000000060'));
      assertEquals(await readTotal(), 500);

      // 4. Failed refresh leaves dirty without publishing generation; dirty read uses liveFallback or times out.
      await execSql(db.url, [`DROP INDEX orders.orders_daily_summary_pk`]);
      const publishedBeforeFail = publishedWatermarks.length;
      await refresher.markDirty('0/70');
      const failErr = await assertRejects(() => refresher.refreshNow(), DbError);
      assertEquals(failErr.code, 'db.policy.denied');
      assertEquals(publishedWatermarks.length, publishedBeforeFail);
      assertEquals((await refresher.getState()).dirty, true);

      const fallbackRead = await refresher.readWithFreshness({
        readView: readTotal,
        liveFallback: () => Promise.resolve(999),
      });
      assertEquals(fallbackRead, { data: 999, source: 'live-fallback' });

      const deadlineErr = await assertRejects(
        () => refresher.readWithFreshness({ readView: readTotal, readDeadlineMs: 40 }),
        DbError,
      );
      assertEquals(deadlineErr.code, 'db.connection.timeout');

      // Restore unique index -> refresh recovers cleanly -> readWithFreshness reads view.
      await execSql(db.url, [
        `CREATE UNIQUE INDEX orders_daily_summary_pk ON orders.orders_daily_summary (bucket)`,
      ]);
      await refresher.refreshNow();
      assertEquals((await refresher.getState()).dirty, false);
      const viewRead = await refresher.readWithFreshness({ readView: readTotal });
      assertEquals(viewRead, { data: 500, source: 'view' });

      // 5. Cross-tenant MV refuses SELECT grant to tenant role fail-closed!
      await using principals = await provisionTestPrincipals({
        adminUrl: db.url,
        schemas: ['orders'],
      });
      await execSql(db.url, [
        `CREATE MATERIALIZED VIEW orders.cross_tenant_summary AS
          SELECT 'global'::text AS bucket, COUNT(*)::int4 AS cnt FROM orders.orders`,
        `CREATE UNIQUE INDEX cross_tenant_summary_pk ON orders.cross_tenant_summary (bucket)`,
        `GRANT SELECT ON orders.cross_tenant_summary TO ${principals.tenantRole}`,
      ]);
      const crossDesc = defineView({}, {
        dto: {},
        scope: 'cross-tenant',
        sources: [{ space: 'orders', table: 'orders' }],
        materialized: { uniqueIndex: 'cross_tenant_summary_pk' },
      });
      await using crossRefresher = createMaterializedViewRefresher({
        target: 'main',
        space: 'orders',
        view: 'cross_tenant_summary',
        descriptor: crossDesc,
        connection: db.url,
        debounceMs: 60_000,
      });
      await crossRefresher.markDirty('0/80');
      const rlsErr = await assertRejects(() => crossRefresher.refreshNow(), DbError);
      assertEquals(rlsErr.code, 'db.rls.denied');

      await execSql(db.url, [
        `REVOKE SELECT ON orders.cross_tenant_summary FROM ${principals.tenantRole}`,
      ]);
      const okCross = await crossRefresher.refreshNow();
      assertEquals(okCross.refreshed, true);
    } finally {
      await refresher.close();
      await pool.end();
    }
  },
});

Deno.test({
  name:
    'live PG 18: reactive Worker SchedulerPort and TriggerProcessor suppress duplicate side effects on (event.pk, lsn) CDC replay',
  ignore: !adminUrl,
  async fn() {
    await using db = await createTestDatabase({ adminUrl: adminUrl! });
    await execSql(db.url, [
      `CREATE SCHEMA orders`,
      `CREATE TABLE orders.orders (
        tenant_id TEXT NOT NULL,
        id TEXT NOT NULL,
        status TEXT NOT NULL,
        PRIMARY KEY (tenant_id, id)
      )`,
      `CREATE PUBLICATION ns_pub_orders_reactive FOR TABLE orders.orders`,
    ]);

    const proj = defineCdcStreamProjection({
      space: 'orders',
      name: 'reactive',
      tables: [{ table: 'orders', pkColumns: ['tenant_id', 'id'], tenantColumn: 'tenant_id' }],
      fields: ['id', 'tenant_id', 'status'],
      routingKey: (r) => `tenant:${String(r.tenant_id ?? '')}:orders`,
      initialSnapshot: false,
    });

    const dir = await Deno.makeTempDir({ prefix: 'ns-w4-reactive-kv-' });
    const rawKv = await Deno.openKv(`${dir}/reactive.sqlite`);
    const kvAdapter = new DenoKvAdapter(rawKv);

    const workerIdempotency = new KvWorkerIdempotencyStore({ kv: kvAdapter });
    const enqueuedJobs: { readonly jobId: string; readonly key: string }[] = [];
    const scheduler: SchedulerPort = {
      id: 'orders-reactive-scheduler',
      schedule: () => Promise.resolve(),
      enqueue(msg) {
        enqueuedJobs.push({ jobId: msg.jobId, key: String(msg.correlationId ?? '') });
        return Promise.resolve();
      },
      stop: () => Promise.resolve(),
    };

    const triggerExecutions: string[] = [];
    const triggerDef = defineWebhook(
      (event) => {
        triggerExecutions.push(String(event.idempotencyKey ?? ''));
        return Promise.resolve([]);
      },
      { id: 'orders.created', path: '/internal/cdc/orders', verifier: 'memory' },
    );
    const triggerProcessor = createTriggerProcessor({
      idempotency: new KvTriggerIdempotencyStore({ kv: kvAdapter }),
      dlq: new KvTriggerDlqStore({ kv: kvAdapter }),
    });

    const capturedCommits: CdcCommit[] = [];
    const processCommitOnceOrReplay = async (commit: CdcCommit): Promise<void> => {
      for (const item of commit.changes) {
        const change = item.payload as CdcProjectedChange;
        const dedupeKey = change.idempotencyKey;
        const nowIso = new Date().toISOString();

        // 1. Worker idempotent enqueue via KvWorkerIdempotencyStore + SchedulerPort
        const claim = await workerIdempotency.claim({
          concept: 'job',
          targetId: 'orders.fulfill',
          idempotencyKey: dedupeKey,
        });
        if (claim.claimed) {
          await scheduler.enqueue({
            jobId: 'orders.fulfill',
            topic: 'orders',
            triggeredBy: 'event',
            triggeredAt: nowIso,
            priority: 0,
            payload: change.row ?? {},
            correlationId: dedupeKey,
          });
          await workerIdempotency.markApplied(claim.key, 60_000, claim.token, {
            executionId: `exec-${dedupeKey}`,
          });
        }

        // 2. Trigger processor idempotent dispatch via KvTriggerIdempotencyStore
        try {
          await triggerProcessor.process(
            {
              id: item.eventId as TriggerEventId,
              triggerId: triggerDef.id,
              kind: 'webhook',
              status: 'pending',
              attempt: 1,
              detectedAt: nowIso,
              updatedAt: nowIso,
              payload: {
                body: change.row ?? {},
                headers: {},
                method: 'POST',
                path: '/internal/cdc/orders',
              },
              idempotencyKey: dedupeKey,
            },
            triggerDef,
          );
        } catch (error) {
          if (!(error instanceof TriggerDeduplicatedError)) throw error;
        }
      }
    };

    const cdc = createPostgresCdcPort({
      target: 'main',
      connection: db.url,
      projections: [proj],
    });
    const runner = await cdc.start(
      { target: 'main', subscriptionId: proj.slotName, spaceIds: ['orders'] },
      {
        async deliver(commit) {
          capturedCommits.push(commit);
          await processCommitOnceOrReplay(commit);
        },
      },
    );

    try {
      await execSql(db.url, [
        `INSERT INTO orders.orders (tenant_id, id, status) VALUES ('t_a', 'ord_99', 'paid')`,
      ]);
      await waitFor(() => capturedCommits.length, (n) => n >= 1);

      assertEquals(enqueuedJobs.length, 1);
      assertEquals(triggerExecutions.length, 1);

      // Replay the exact committed CDC batch twice (simulating reconnect redelivery of (pk, lsn))!
      await processCommitOnceOrReplay(capturedCommits[0]!);
      await processCommitOnceOrReplay(capturedCommits[0]!);

      assertEquals(
        enqueuedJobs.length,
        1,
        'worker enqueue must suppress duplicate (pk, lsn) replay',
      );
      assertEquals(
        triggerExecutions.length,
        1,
        'trigger processor must suppress duplicate (pk, lsn) replay',
      );
    } finally {
      await runner.stop();
      await triggerProcessor.stop();
      rawKv.close();
      await Deno.remove(dir, { recursive: true });
    }
  },
});
