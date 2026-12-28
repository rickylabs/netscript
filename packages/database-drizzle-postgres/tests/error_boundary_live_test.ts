/**
 * Live PostgreSQL 18 regression tests for #3356 (cases (a)-(e)):
 * (a) application callback instanceof & identity passthrough after rollback (+ rollback-failure retirement)
 * (b) immediate 23000 / P0001 PL/pgSQL trigger containing "cancel"
 * (c) deferred DEFERRABLE INITIALLY DEFERRED P0001 / 23000 trigger at COMMIT
 * (d) 57014 statement timeout vs 57014 administrative cancellation (pg_cancel_backend)
 * (e) simulated lost COMMIT acknowledgement via local TCP proxy vs pre-COMMIT dropped connection
 */
import { assert, assertEquals, assertFalse, assertRejects, assertStrictEquals } from '@std/assert';
import {
  type DbDriverErrorMapper,
  DbError,
  type DbErrorBoundaryContext,
} from '@netscript/database/contracts';
import { type DbQueryRecord, instrument } from '@netscript/database-drizzle/telemetry';
import { sql } from 'drizzle-orm';
import { integer, pgSchema, text } from 'drizzle-orm/pg-core';
import { createPool } from 'drizzle-orm/postgres';
import { defineAppDatabase, defineDbSpace, postgres, unwrapDrizzle } from '../mod.ts';
import { createTestDatabase } from '../src/testing/mod.ts';

const adminUrl = Deno.env.get('DRIZZLE_POSTGRES_URL')?.trim() ||
  Deno.env.get('NETSCRIPT_TEST_POSTGRES_URL')?.trim() ||
  '';
const enabled = adminUrl.length > 0;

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

async function waitForPgSleepPid(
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
    if (rows.length > 0) return Number(rows[0]!.pid);
    await new Promise((r) => setTimeout(r, 25));
  }
  throw new Error('Timed out waiting for PgSleep backend');
}

class DomainConflictError extends Error {
  readonly kind = 'conflict';
}

class CancellationImmutableError extends Error {
  readonly kind = 'cancellation_immutable';
}

class DeferredCancellationError extends Error {
  readonly kind = 'deferred_cancellation';
}

class StatementTimeoutError extends Error {
  readonly kind = 'statement_timeout';
}

class AdminCancelledError extends Error {
  readonly kind = 'admin_cancelled';
}

Deno.test({
  name:
    'PG 18 live (#3356 a-d): callback passthrough, immediate/deferred cancel triggers, 57014 timeout vs admin cancel, and zero telemetry leaks',
  ignore: !enabled,
  async fn() {
    await using testDb = await createTestDatabase({ adminUrl, prefix: 'err_bdy' });

    await adminExec(testDb.url, [
      'CREATE SCHEMA orders',
      `CREATE TABLE orders.orders (
        id integer PRIMARY KEY,
        status text NOT NULL,
        code text UNIQUE
      )`,
      `CREATE FUNCTION orders.guard_immediate_fn() RETURNS trigger AS $$
      BEGIN
        IF NEW.status = 'cancel_p0001' THEN
          RAISE EXCEPTION 'Cancellation #% is immutable (secret_payload_xyz)', NEW.id
            USING ERRCODE = 'P0001', CONSTRAINT = 'orders_cancel_immutable';
        END IF;
        IF NEW.status = 'cancel_23000' THEN
          RAISE EXCEPTION 'Cancellation #% violates integrity (secret_payload_xyz)', NEW.id
            USING ERRCODE = '23000', CONSTRAINT = 'orders_cancel_integrity';
        END IF;
        RETURN NEW;
      END;
      $$ LANGUAGE plpgsql`,
      `CREATE TRIGGER trg_orders_immediate
        BEFORE INSERT ON orders.orders
        FOR EACH ROW EXECUTE FUNCTION orders.guard_immediate_fn()`,
      `CREATE FUNCTION orders.guard_deferred_fn() RETURNS trigger AS $$
      BEGIN
        IF NEW.status = 'deferred_p0001' THEN
          RAISE EXCEPTION 'Deferred cancellation invariant failed (secret_payload_xyz)'
            USING ERRCODE = 'P0001', CONSTRAINT = 'orders_deferred_cancel';
        END IF;
        IF NEW.status = 'deferred_23000' THEN
          RAISE EXCEPTION 'Deferred integrity violation (secret_payload_xyz)'
            USING ERRCODE = '23000', CONSTRAINT = 'orders_deferred_integrity';
        END IF;
        RETURN NEW;
      END;
      $$ LANGUAGE plpgsql`,
      `CREATE CONSTRAINT TRIGGER trg_orders_deferred
        AFTER INSERT ON orders.orders
        DEFERRABLE INITIALLY DEFERRED
        FOR EACH ROW EXECUTE FUNCTION orders.guard_deferred_fn()`,
    ]);

    const ordersSchema = pgSchema('orders');
    const ordersTable = ordersSchema.table('orders', {
      id: integer('id').primaryKey(),
      status: text('status').notNull(),
      code: text('code'),
    });
    const space = defineDbSpace('orders', { schema: { orders: ordersTable } });

    // --- Default database (no mapError) ---
    await using defaultDb = await defineAppDatabase({
      target: postgres({ connection: testDb.url, max: 4 }),
      space,
    }).connect();

    // (a) Callback instanceof & exact identity passthrough after real ROLLBACK + savepoint + rollback-failure retirement
    const domainErr = new DomainConflictError('order state conflict');
    const caughtTx = await assertRejects(
      () =>
        defaultDb.transaction(async (tx) => {
          const d = unwrapDrizzle(defaultDb, space, tx);
          await d.execute(sql`INSERT INTO orders.orders (id, status) VALUES (1, 'ok')`);
          throw domainErr;
        }),
    );
    assertStrictEquals(caughtTx, domainErr);
    assert(caughtTx instanceof DomainConflictError);
    assertEquals((await adminQuery(testDb.url, 'SELECT id FROM orders.orders')).length, 0);

    // Nested savepoint preserves outer insert and rethrows exact inner domain error
    const spErr = new DomainConflictError('inner savepoint conflict');
    await defaultDb.transaction(async (tx) => {
      const d = unwrapDrizzle(defaultDb, space, tx);
      await d.execute(sql`INSERT INTO orders.orders (id, status, code) VALUES (10, 'ok', 'u10')`);
      const caughtSp = await assertRejects(
        () =>
          defaultDb.transaction(async (innerTx) => {
            const inner = unwrapDrizzle(defaultDb, space, innerTx);
            await inner.execute(sql`INSERT INTO orders.orders (id, status) VALUES (11, 'ok')`);
            throw spErr;
          }),
      );
      assertStrictEquals(caughtSp, spErr);
    });
    assertEquals(
      (await adminQuery<{ id: number }>(testDb.url, 'SELECT id FROM orders.orders ORDER BY id'))
        .map((r) => r.id),
      [10],
    );

    // Rethrown driver error inside callback stays mapped to DbError with sqlState & constraint
    const caughtDriver = await assertRejects(
      () =>
        defaultDb.transaction(async (tx) => {
          const d = unwrapDrizzle(defaultDb, space, tx);
          try {
            await d.execute(
              sql`INSERT INTO orders.orders (id, status, code) VALUES (12, 'ok', 'u10')`,
            );
          } catch (err) {
            throw err;
          }
        }),
      DbError,
    );
    assertEquals(caughtDriver.code, 'db.constraint.unique');
    assertEquals(caughtDriver.sqlState, '23505');
    assertEquals(caughtDriver.constraint, 'orders_code_key');

    // When ROLLBACK itself fails (backend terminated before throw), connection is retired and caller still gets its own error
    const rollbackFailErr = new DomainConflictError('preserve me even if rollback fails');
    const caughtAfterKill = await assertRejects(
      () =>
        defaultDb.transaction(async (tx) => {
          const d = unwrapDrizzle(defaultDb, space, tx);
          const pidRows = await d.execute(sql`SELECT pg_catalog.pg_backend_pid() AS pid`);
          const pid = Number((pidRows.rows[0] as { pid: number }).pid);
          await adminQuery(testDb.url, 'SELECT pg_catalog.pg_terminate_backend($1)', [pid]);
          await new Promise((r) => setTimeout(r, 40));
          throw rollbackFailErr;
        }),
    );
    assertStrictEquals(caughtAfterKill, rollbackFailErr);
    // Pool recovers cleanly on next transaction because the dead backend was retired
    const recovered = await defaultDb.transaction(async (tx) => {
      const d = unwrapDrizzle(defaultDb, space, tx);
      const res = await d.execute(sql`SELECT 1 AS ok`);
      return Number((res.rows[0] as { ok: number }).ok);
    });
    assertEquals(recovered, 1);

    // (b) Immediate P0001 and 23000 triggers containing "Cancellation" (default mapping)
    const immP0001 = await assertRejects(
      () =>
        defaultDb.spaces.orders.execute((d) =>
          d.execute(sql`INSERT INTO orders.orders (id, status) VALUES (20, 'cancel_p0001')`)
        ),
      DbError,
    );
    assertEquals(immP0001.code, 'db.query.failed');
    assertEquals(immP0001.status, 500);
    assertEquals(immP0001.retryable, false);
    assertEquals(immP0001.sqlState, 'P0001');
    assertEquals(immP0001.constraint, 'orders_cancel_immutable');
    assertFalse(JSON.stringify(immP0001).includes('secret_payload_xyz'));

    const imm23000 = await assertRejects(
      () =>
        defaultDb.spaces.orders.execute((d) =>
          d.execute(sql`INSERT INTO orders.orders (id, status) VALUES (21, 'cancel_23000')`)
        ),
      DbError,
    );
    assertEquals(imm23000.code, 'db.constraint.check');
    assertEquals(imm23000.status, 400);
    assertEquals(imm23000.retryable, false);
    assertEquals(imm23000.sqlState, '23000');
    assertEquals(imm23000.constraint, 'orders_cancel_integrity');

    // (c) Deferred P0001 and 23000 triggers at COMMIT (default mapping -> NOT unknown_commit_outcome!)
    const defP0001 = await assertRejects(
      () =>
        defaultDb.transaction(async (tx) => {
          const d = unwrapDrizzle(defaultDb, space, tx);
          await d.execute(
            sql`INSERT INTO orders.orders (id, status) VALUES (30, 'deferred_p0001')`,
          );
        }),
      DbError,
    );
    assertEquals(defP0001.code, 'db.query.failed');
    assertEquals(defP0001.sqlState, 'P0001');
    assertEquals(defP0001.constraint, 'orders_deferred_cancel');
    assertEquals(defP0001.retryable, false);

    const def23000 = await assertRejects(
      () =>
        defaultDb.transaction(async (tx) => {
          const d = unwrapDrizzle(defaultDb, space, tx);
          await d.execute(
            sql`INSERT INTO orders.orders (id, status) VALUES (31, 'deferred_23000')`,
          );
        }),
      DbError,
    );
    assertEquals(def23000.code, 'db.constraint.check');
    assertEquals(def23000.sqlState, '23000');
    assertEquals(def23000.constraint, 'orders_deferred_integrity');
    assertEquals(
      (await adminQuery(testDb.url, 'SELECT id FROM orders.orders WHERE id IN (30, 31)')).length,
      0,
    );

    // --- Hooked database with telemetry (cases b, c, d) ---
    const spanErrors: string[] = [];
    const logs: DbQueryRecord[] = [];
    const telemetry = {
      ...instrument({
        target: 'main',
        database: testDb.databaseName,
        operations: [
          {
            name: 'orders.insert.orders',
            operation: 'INSERT',
            space: 'orders',
            namespace: 'orders',
            collection: 'orders',
          },
          {
            name: 'orders.select.orders',
            operation: 'SELECT',
            space: 'orders',
            namespace: 'orders',
            collection: 'orders',
          },
          {
            name: 'orders.other.orders',
            operation: 'OTHER',
            space: 'orders',
            namespace: 'orders',
            collection: 'orders',
          },
        ],
        meter: {
          getMeter: () => ({
            createHistogram: () => ({ record() {} }),
            createObservableGauge: () => ({ addCallback() {}, removeCallback() {} }),
          }),
          forceFlush: () => {},
        } as never,
        tracer: {
          startSpan: () => ({
            setAttribute: (k: string, v: string) => {
              if (k === 'error.type') spanErrors.push(v);
            },
            recordException() {},
            setStatus() {},
            end() {},
          }),
        },
        log: (rec) => logs.push(rec),
      }),
      operation: (sp: string, op: string, col: string) =>
        op === 'INSERT' || op === 'SELECT'
          ? `${sp}.${op.toLowerCase()}.${col === 'orders' ? 'orders' : sp}`
          : `${sp}.other.${sp}`,
    };

    const seenPhases: string[] = [];
    const mapError: DbDriverErrorMapper = (raw: unknown, ctx: DbErrorBoundaryContext) => {
      seenPhases.push(`${ctx.phase}:${ctx.sqlState ?? ctx.defaultError.code}`);
      const msg = raw instanceof Error ? raw.message : '';
      if (ctx.phase === 'query' && ctx.sqlState === 'P0001' && /Cancellation/i.test(msg)) {
        return new CancellationImmutableError('cannot mutate cancelled order');
      }
      if (
        ctx.phase === 'commit' && ctx.sqlState === 'P0001' && /Deferred cancellation/i.test(msg)
      ) {
        return new DeferredCancellationError('deferred cancellation rejected');
      }
      if (ctx.sqlState === '57014') {
        if (/statement timeout/i.test(msg)) return new StatementTimeoutError('statement timeout');
        if (/user request/i.test(msg)) return new AdminCancelledError('admin cancel');
      }
      return undefined;
    };

    await using hookedDb = await defineAppDatabase({
      target: postgres({ connection: testDb.url, max: 4, telemetry, mapError }),
      space,
    }).connect();

    // (b) Hook maps immediate P0001 without leaking raw text to telemetry/logs
    await assertRejects(
      () =>
        hookedDb.spaces.orders.execute((d) =>
          d.execute(sql`INSERT INTO orders.orders (id, status) VALUES (40, 'cancel_p0001')`)
        ),
      CancellationImmutableError,
    );

    // (c) Hook maps deferred P0001 at COMMIT with phase === 'commit'
    await assertRejects(
      () =>
        hookedDb.transaction(async (tx) => {
          const d = unwrapDrizzle(hookedDb, space, tx);
          await d.execute(
            sql`INSERT INTO orders.orders (id, status) VALUES (41, 'deferred_p0001')`,
          );
        }),
      DeferredCancellationError,
    );
    assert(seenPhases.includes('commit:P0001'));

    // (d-1) 57014 statement timeout -> StatementTimeoutError
    await assertRejects(
      () =>
        hookedDb.transaction(async (tx) => {
          const d = unwrapDrizzle(hookedDb, space, tx);
          await d.execute(sql`SET LOCAL statement_timeout = '50ms'`);
          await d.execute(sql`SELECT pg_catalog.pg_sleep(2)`);
        }),
      StatementTimeoutError,
    );

    // (d-2) 57014 administrative cancellation via pg_cancel_backend -> AdminCancelledError
    const sleepPromise = hookedDb.transaction(async (tx) => {
      const d = unwrapDrizzle(hookedDb, space, tx);
      await d.execute(sql`SELECT pg_catalog.pg_sleep(5)`);
    });
    const sleepPid = await waitForPgSleepPid(testDb.url, testDb.databaseName);
    await adminQuery(testDb.url, 'SELECT pg_catalog.pg_cancel_backend($1)', [sleepPid]);
    await assertRejects(() => sleepPromise, AdminCancelledError);

    // Telemetry never saw raw PostgreSQL text or secret payload!
    const serializedTelemetry = JSON.stringify([spanErrors, logs]);
    assertFalse(serializedTelemetry.includes('secret_payload_xyz'));
    assertFalse(serializedTelemetry.includes('statement timeout'));
    assertFalse(serializedTelemetry.includes('user request'));
    assert(spanErrors.includes('db.query.failed'));
    assert(spanErrors.includes('db.connection.timeout'));

    await telemetry.shutdown();
  },
});

Deno.test({
  name:
    'PG 18 live (#3356 e): lost COMMIT acknowledgement via TCP proxy -> db.tx.unknown_commit_outcome (non-retryable), while pre-COMMIT disconnect -> db.connection.unavailable',
  ignore: !enabled,
  async fn() {
    await using testDb = await createTestDatabase({ adminUrl, prefix: 'err_commit' });

    await adminExec(testDb.url, [
      'CREATE SCHEMA orders',
      'CREATE TABLE orders.orders (id integer PRIMARY KEY, status text NOT NULL)',
    ]);

    const ordersSchema = pgSchema('orders');
    const ordersTable = ordersSchema.table('orders', {
      id: integer('id').primaryKey(),
      status: text('status').notNull(),
    });
    const space = defineDbSpace('orders', { schema: { orders: ordersTable } });

    const upstream = new URL(testDb.url);
    const upstreamHost = upstream.hostname;
    const upstreamPort = Number(upstream.port || '5432');

    // Mode 1: drop TCP socket right AFTER forwarding COMMIT bytes to PostgreSQL
    let proxyMode: 'drop_after_commit' | 'drop_on_signal' = 'drop_after_commit';
    const activeSockets = new Set<Deno.Conn>();
    const listener = Deno.listen({ hostname: '127.0.0.1', port: 0 });
    const proxyAddr = listener.addr as Deno.NetAddr;
    const proxyUrl = new URL(testDb.url);
    proxyUrl.hostname = '127.0.0.1';
    proxyUrl.port = String(proxyAddr.port);

    const proxyLoop = (async () => {
      for await (const clientConn of listener) {
        activeSockets.add(clientConn);
        const serverConn = await Deno.connect({ hostname: upstreamHost, port: upstreamPort });
        activeSockets.add(serverConn);
        const closeBoth = () => {
          try {
            clientConn.close();
          } catch {
            // already closed
          }
          try {
            serverConn.close();
          } catch {
            // already closed
          }
          activeSockets.delete(clientConn);
          activeSockets.delete(serverConn);
        };
        const c2s = (async () => {
          const buf = new Uint8Array(8192);
          try {
            while (true) {
              const n = await clientConn.read(buf);
              if (n === null) break;
              const slice = buf.subarray(0, n);
              await serverConn.write(slice);
              if (
                proxyMode === 'drop_after_commit' &&
                new TextDecoder().decode(slice).includes('COMMIT')
              ) {
                // Cut the client socket right after COMMIT hits PostgreSQL!
                try {
                  clientConn.close();
                } catch {
                  // ignore
                }
                // Let PostgreSQL finish committing briefly, then close server side too.
                await new Promise((r) => setTimeout(r, 30));
                closeBoth();
                break;
              }
            }
          } catch {
            closeBoth();
          }
        })();
        const s2c = (async () => {
          const buf = new Uint8Array(8192);
          try {
            while (true) {
              const n = await serverConn.read(buf);
              if (n === null) break;
              await clientConn.write(buf.subarray(0, n));
            }
          } catch {
            closeBoth();
          }
        })();
        void Promise.allSettled([c2s, s2c]).then(() => closeBoth());
      }
    })();

    const observedCommitPhases: string[] = [];
    const proxyDb = await defineAppDatabase({
      target: postgres({
        connection: proxyUrl.toString(),
        max: 2,
        mapError(_raw, ctx) {
          observedCommitPhases.push(`${ctx.phase}:${ctx.defaultError.code}`);
          return undefined;
        },
      }),
      space,
    }).connect();

    try {
      // (e-1) Lost COMMIT acknowledgement -> db.tx.unknown_commit_outcome (500, retryable: false)
      const lostCommitErr = await assertRejects(
        () =>
          proxyDb.transaction(async (tx) => {
            const d = unwrapDrizzle(proxyDb, space, tx);
            await d.execute(sql`INSERT INTO orders.orders (id, status) VALUES (100, 'committed')`);
          }),
        DbError,
      );
      assertEquals(lostCommitErr.code, 'db.tx.unknown_commit_outcome');
      assertEquals(lostCommitErr.status, 500);
      assertEquals(lostCommitErr.retryable, false);
      assertEquals(observedCommitPhases.at(-1), 'commit:db.tx.unknown_commit_outcome');

      // Prove PostgreSQL actually committed row 100 even though the ack was lost!
      await new Promise((r) => setTimeout(r, 50));
      const committedRows = await adminQuery<{ id: number }>(
        testDb.url,
        'SELECT id FROM orders.orders WHERE id = 100',
      );
      assertEquals(committedRows.map((r) => r.id), [100]);

      // (e-2) Connection dropped BEFORE COMMIT is sent -> db.connection.unavailable (503, retryable: true)
      proxyMode = 'drop_on_signal';
      const preCommitErr = await assertRejects(
        () =>
          proxyDb.transaction(async (tx) => {
            const d = unwrapDrizzle(proxyDb, space, tx);
            await d.execute(
              sql`INSERT INTO orders.orders (id, status) VALUES (200, 'uncommitted')`,
            );
            // Sever the proxied sockets BEFORE returning to COMMIT and allow TCP FIN to arrive.
            for (const sock of activeSockets) {
              try {
                sock.close();
              } catch {
                // ignore
              }
            }
            activeSockets.clear();
            await new Promise((r) => setTimeout(r, 60));
          }),
        DbError,
      );
      assertEquals(preCommitErr.code, 'db.connection.unavailable');
      assertEquals(preCommitErr.status, 503);
      assertEquals(preCommitErr.retryable, true);
      assertEquals(observedCommitPhases.at(-1), 'commit:db.connection.unavailable');
      const uncommittedRows = await adminQuery<{ id: number }>(
        testDb.url,
        'SELECT id FROM orders.orders WHERE id = 200',
      );
      assertEquals(uncommittedRows.length, 0);
    } finally {
      await proxyDb.close();
      listener.close();
      for (const sock of activeSockets) {
        try {
          sock.close();
        } catch {
          // ignore
        }
      }
      await proxyLoop.catch(() => {});
    }
  },
});
