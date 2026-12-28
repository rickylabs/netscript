import { assertEquals, assertRejects } from '@std/assert';
import { PgDialect } from 'drizzle-orm/pg-core';
import type { SQL } from 'drizzle-orm';
import { verifyEmission } from '@netscript/database-drizzle/control-plane';
import { MemoryKvAdapter } from '@netscript/kv';
import type {
  TriggerEvent,
  TriggerEventId,
  TriggerId,
} from '@netscript/plugin-triggers-core/domain';
import type {
  TriggerEventStorePort,
  TriggerIdempotencyPort,
} from '@netscript/plugin-triggers-core/ports';
import { KvTriggerIdempotencyStore } from '@netscript/plugin-triggers-core/stores';
import { triggersPlugin } from '../mod.ts';
import {
  createDrizzlePostgresTriggerIdempotency,
  createRealtimeTriggerHandler,
  nsTriggersMigrations,
  nsTriggersSchema,
  nsTriggersSpace,
} from '../database/postgres/mod.ts';
import { nsTriggersSpaceEmission } from '../database/postgres/emission.ts';

Deno.test('ns_triggers generated files match deterministic emitSpace output and manifest contribution', async () => {
  const base = new URL('../database/postgres/', import.meta.url);
  const files = {
    'dto.ts': await Deno.readTextFile(new URL('dto.ts', base)),
    'space.generated.ts': await Deno.readTextFile(new URL('space.generated.ts', base)),
    'migrations.generated.ts': await Deno.readTextFile(new URL('migrations.generated.ts', base)),
  };
  await verifyEmission(nsTriggersSpaceEmission, files);

  assertEquals(nsTriggersSpace.id, 'ns_triggers');
  assertEquals(nsTriggersSpace.dialect, 'postgres');
  assertEquals(nsTriggersMigrations.length, 2);
  assertEquals(nsTriggersMigrations[0]!.sql.includes('USING gin ("tags")'), true);
  assertEquals(nsTriggersMigrations[1]!.sql.includes('"owner_token"'), true);
  assertEquals('triggerEvents' in nsTriggersSchema, true);
  assertEquals('triggerIdempotency' in nsTriggersSchema, true);
  assertEquals('triggerDlq' in nsTriggersSchema, true);

  const space = triggersPlugin.contributions.databaseSpaces?.find((s) => s.id === 'ns_triggers');
  assertEquals(space, {
    id: 'ns_triggers',
    dialect: 'postgres',
    module: '@netscript/plugin-triggers/database/postgres',
    export: 'nsTriggersSpace',
    dialectModules: {
      postgres: {
        module: '@netscript/plugin-triggers/database/postgres',
        export: 'nsTriggersSpace',
      },
      mysql: {
        module: '@netscript/plugin-triggers/database/mysql',
        export: 'nsTriggersSpace',
      },
      mssql: {
        module: '@netscript/plugin-triggers/database/mssql',
        export: 'nsTriggersSpace',
      },
      sqlite: {
        module: '@netscript/plugin-triggers/database/sqlite',
        export: 'nsTriggersSpace',
      },
      turso: {
        module: '@netscript/plugin-triggers/database/sqlite',
        export: 'nsTriggersTursoSpace',
      },
    },
  });
});

Deno.test('createRealtimeTriggerHandler deduplicates completed replays and rejects active uncompleted claims', async () => {
  const active = new Set<string>();
  const completed = new Set<string>();
  const idempotency: TriggerIdempotencyPort = {
    resolveKey({ event }) {
      const key = `${event.triggerId}:caller:${event.idempotencyKey}`;
      if (completed.has(key)) {
        return Promise.resolve({
          claimed: false,
          key,
          source: 'caller',
          alreadyCompleted: true,
        } as Awaited<ReturnType<TriggerIdempotencyPort['resolveKey']>>);
      }
      if (active.has(key)) {
        return Promise.resolve({
          claimed: false,
          key,
          source: 'caller',
          alreadyCompleted: false,
        } as Awaited<ReturnType<TriggerIdempotencyPort['resolveKey']>>);
      }
      active.add(key);
      return Promise.resolve({ claimed: true, key, source: 'caller' });
    },
    markCompleted(key) {
      active.delete(key);
      completed.add(key);
      return Promise.resolve();
    },
    release(key) {
      active.delete(key);
      return Promise.resolve();
    },
  };

  let dispatches = 0;
  const handler = createRealtimeTriggerHandler({
    idempotency,
    triggerId: 'order-created' as TriggerId,
    dispatch: () => {
      dispatches += 1;
      return Promise.resolve();
    },
  });

  const first = await handler({ op: 'insert', pk: 'ord_1', row: { id: 'ord_1' } }, '0/200');
  const replay = await handler({ op: 'insert', pk: 'ord_1', row: { id: 'ord_1' } }, '0/200');
  const nextLsn = await handler({ op: 'update', pk: 'ord_1', row: { id: 'ord_1' } }, '0/208');

  assertEquals(first.dispatched, true);
  assertEquals(first.deduplicated, false);
  assertEquals(replay.dispatched, false);
  assertEquals(replay.deduplicated, true);
  assertEquals(nextLsn.dispatched, true);
  assertEquals(dispatches, 2);

  // Active/crashed uncompleted claim must reject (never silently deduplicate).
  active.add('order-created:caller:ord_crashed:0/300');
  await assertRejects(
    () => handler({ op: 'insert', pk: 'ord_crashed', row: { id: 'ord_crashed' } }, '0/300'),
    Error,
    'Trigger idempotency claim is still active',
  );
  assertEquals(dispatches, 2);
});

Deno.test('createRealtimeTriggerHandler releases claim and preserves dispatch error when updateStatus fails', async () => {
  const active = new Set<string>();
  const completed = new Set<string>();
  let releaseCalls = 0;
  const idempotency: TriggerIdempotencyPort = {
    resolveKey({ event }) {
      const key = `${event.triggerId}:caller:${event.idempotencyKey}`;
      if (completed.has(key)) {
        return Promise.resolve({
          claimed: false,
          key,
          source: 'caller',
          alreadyCompleted: true,
        } as Awaited<ReturnType<TriggerIdempotencyPort['resolveKey']>>);
      }
      if (active.has(key)) {
        return Promise.resolve({
          claimed: false,
          key,
          source: 'caller',
          alreadyCompleted: false,
        } as Awaited<ReturnType<TriggerIdempotencyPort['resolveKey']>>);
      }
      active.add(key);
      return Promise.resolve({ claimed: true, key, source: 'caller' });
    },
    markCompleted(key) {
      active.delete(key);
      completed.add(key);
      return Promise.resolve();
    },
    release(key) {
      releaseCalls += 1;
      active.delete(key);
      return Promise.resolve();
    },
  };
  const eventStore: TriggerEventStorePort = {
    save: () => Promise.resolve(),
    load: () => Promise.resolve(undefined),
    updateStatus: (_id, status) => {
      if (status === 'failed') {
        return Promise.reject(new Error('audit-table-transient-failure'));
      }
      return Promise.resolve();
    },
    list: () => Promise.resolve([]),
  };

  let attempt = 0;
  const handler = createRealtimeTriggerHandler({
    idempotency,
    eventStore,
    triggerId: 'order-created' as TriggerId,
    dispatch: () => {
      attempt += 1;
      if (attempt === 1) return Promise.reject(new Error('downstream-dispatch-boom'));
      return Promise.resolve();
    },
  });

  await assertRejects(
    () => handler({ op: 'insert', pk: 'ord_retry', row: { id: 'ord_retry' } }, '0/400'),
    Error,
    'downstream-dispatch-boom',
  );
  assertEquals(releaseCalls, 1);

  // Claim was released cleanly despite updateStatus failure, so immediate retry succeeds.
  const retry = await handler({ op: 'insert', pk: 'ord_retry', row: { id: 'ord_retry' } }, '0/400');
  assertEquals(retry.dispatched, true);
  assertEquals(retry.deduplicated, false);
});

Deno.test('createDrizzlePostgresTriggerIdempotency fences stale renew, release, and markCompleted via ownerToken', async () => {
  type IdempotencyRow = {
    key: string;
    state: string;
    ownerToken: string | null;
    expiresAt: Date;
    createdAt: Date;
    updatedAt: Date;
  };
  const rows = new Map<string, IdempotencyRow>();
  const dialect = new PgDialect();

  function parseWhere(expr: SQL): Record<string, unknown> {
    const query = dialect.sqlToQuery(expr);
    const conditions: Record<string, unknown> = {};
    const regex = /"trigger_idempotency"\."([^"]+)"\s*(<=|=)\s*\$(\d+)/g;
    for (const match of query.sql.matchAll(regex)) {
      const col = match[1]!;
      const op = match[2]!;
      const idx = Number(match[3]!) - 1;
      conditions[`${col}:${op}`] = query.params[idx];
    }
    return conditions;
  }

  function matchesRow(row: IdempotencyRow, cond: Record<string, unknown>): boolean {
    if ('key:=' in cond && row.key !== cond['key:=']) return false;
    if ('state:=' in cond && row.state !== cond['state:=']) return false;
    if ('owner_token:=' in cond && row.ownerToken !== cond['owner_token:=']) return false;
    if ('expires_at:<=' in cond) {
      const limit = cond['expires_at:<='];
      const limitMs = limit instanceof Date ? limit.getTime() : Date.parse(String(limit));
      if (row.expiresAt.getTime() > limitMs) return false;
    }
    return true;
  }

  const space = {
    execute<T>(work: (db: unknown) => Promise<T>): Promise<T> {
      const fakeDb = {
        insert() {
          let insertedValues: IdempotencyRow | undefined;
          let conflictSet: Partial<IdempotencyRow> | undefined;
          let conflictWhere: SQL | undefined;
          return {
            values(v: IdempotencyRow) {
              insertedValues = { ...v };
              return this;
            },
            onConflictDoUpdate(cfg: { set: Partial<IdempotencyRow>; setWhere?: SQL }) {
              conflictSet = cfg.set;
              conflictWhere = cfg.setWhere;
              return this;
            },
            returning() {
              const v = insertedValues!;
              const existing = rows.get(v.key);
              if (!existing) {
                rows.set(v.key, { ...v });
                return Promise.resolve([{ key: v.key }]);
              }
              const cond = conflictWhere ? parseWhere(conflictWhere) : {};
              if (matchesRow(existing, cond)) {
                rows.set(v.key, { ...existing, ...conflictSet });
                return Promise.resolve([{ key: v.key }]);
              }
              return Promise.resolve([]);
            },
          };
        },
        select() {
          let whereExpr: SQL | undefined;
          return {
            from() {
              return this;
            },
            where(expr: SQL) {
              whereExpr = expr;
              return this;
            },
            limit() {
              const cond = whereExpr ? parseWhere(whereExpr) : {};
              const matched = [...rows.values()].filter((row) => matchesRow(row, cond));
              return Promise.resolve(matched.slice(0, 1));
            },
          };
        },
        update() {
          let setValues: Partial<IdempotencyRow> | undefined;
          let whereExpr: SQL | undefined;
          const apply = (): IdempotencyRow[] => {
            const cond = whereExpr ? parseWhere(whereExpr) : {};
            const matched: IdempotencyRow[] = [];
            for (const [k, row] of rows) {
              if (matchesRow(row, cond)) {
                const updated = { ...row, ...setValues };
                rows.set(k, updated);
                matched.push(updated);
              }
            }
            return matched;
          };
          return {
            set(v: Partial<IdempotencyRow>) {
              setValues = v;
              return this;
            },
            where(expr: SQL) {
              whereExpr = expr;
              let applied = false;
              const runOnce = (): IdempotencyRow[] => {
                if (applied) return [];
                applied = true;
                return apply();
              };
              return {
                returning: () => Promise.resolve(runOnce().map((r) => ({ key: r.key }))),
                then: <TResult1 = IdempotencyRow[], TResult2 = never>(
                  onfulfilled?:
                    | ((value: IdempotencyRow[]) => TResult1 | PromiseLike<TResult1>)
                    | null,
                  onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null,
                ) => Promise.resolve(runOnce()).then(onfulfilled, onrejected),
              };
            },
          };
        },
        delete() {
          return {
            where(expr: SQL) {
              const cond = parseWhere(expr);
              for (const [k, row] of rows) {
                if (matchesRow(row, cond)) {
                  rows.delete(k);
                }
              }
              return Promise.resolve();
            },
          };
        },
      };
      return work(fakeDb as never);
    },
  };

  let nowMs = Date.parse('2026-10-31T10:00:00.000Z');
  const now = () => new Date(nowMs);
  const holderA = createDrizzlePostgresTriggerIdempotency(space, { activeClaimTtlMs: 1_000, now });
  const holderB = createDrizzlePostgresTriggerIdempotency(space, { activeClaimTtlMs: 1_000, now });
  const event: TriggerEvent<'webhook'> = {
    id: 'evt_pg_1' as TriggerEventId,
    triggerId: 'order-created' as TriggerId,
    kind: 'webhook',
    status: 'pending',
    payload: { body: { id: 1 }, headers: {}, method: 'POST', path: '/webhooks/orders' },
    attempt: 0,
    detectedAt: now().toISOString(),
    updatedAt: now().toISOString(),
    idempotencyKey: 'pg-fence-1',
  };

  const claimA = await holderA.resolveKey({ event });
  assertEquals(claimA.claimed, true);
  const rowAfterA = rows.get(claimA.key)!;
  assertEquals(typeof rowAfterA.ownerToken, 'string');

  // Holder A renews before expiry -> extends deadline.
  nowMs += 600;
  assertEquals(await holderA.renew!(claimA.key), true);

  // Lease expires without further renewal -> Holder B reclaims with a fresh ownerToken.
  nowMs += 1_100;
  const claimB = await holderB.resolveKey({ event });
  assertEquals(claimB.claimed, true);
  assertEquals(rows.get(claimB.key)!.ownerToken !== rowAfterA.ownerToken, true);

  // Stale Holder A cannot renew, release, or markCompleted Holder B's active claim.
  assertEquals(await holderA.renew!(claimA.key), false);
  await holderA.release(claimA.key);
  assertEquals(rows.has(claimB.key), true);
  await holderA.markCompleted(claimA.key, 60_000, 'completed');
  assertEquals(rows.get(claimB.key)!.state, 'claimed');

  // Current Holder B can still renew and settle as 'dlq'.
  assertEquals(await holderB.renew!(claimB.key), true);
  await holderB.markCompleted(claimB.key, 60_000, 'dlq');
  const afterSettle = await holderA.resolveKey({ event });
  assertEquals(afterSettle.claimed, false);
  assertEquals(afterSettle.alreadyCompleted, true);
  assertEquals(afterSettle.terminalStatus, 'dlq');
});

Deno.test('createRealtimeTriggerHandler renews active idempotency leases while slow dispatch runs', async () => {
  await using kv = new MemoryKvAdapter();
  const idempotencyA = new KvTriggerIdempotencyStore({ kv, activeTtlMs: 120 });
  const idempotencyB = new KvTriggerIdempotencyStore({ kv, activeTtlMs: 120 });
  let dispatchCount = 0;

  const handlerA = createRealtimeTriggerHandler({
    idempotency: idempotencyA,
    triggerId: 'order-created' as TriggerId,
    leaseRenewalIntervalMs: 30,
    dispatch: async () => {
      dispatchCount += 1;
      await new Promise((resolve) => setTimeout(resolve, 220));
    },
  });
  const handlerB = createRealtimeTriggerHandler({
    idempotency: idempotencyB,
    triggerId: 'order-created' as TriggerId,
    leaseRenewalIntervalMs: 30,
    dispatch: () => {
      dispatchCount += 1;
      return Promise.resolve();
    },
  });

  const rowEvent = { op: 'insert' as const, pk: 'ord_slow', row: { id: 'ord_slow' } };
  const firstRun = handlerA(rowEvent, '0/900');

  // Wait beyond activeTtlMs (120ms) while handlerA is still dispatching -> redelivery must reject.
  await new Promise((resolve) => setTimeout(resolve, 160));
  await assertRejects(
    () => handlerB(rowEvent, '0/900'),
    Error,
    'Trigger idempotency claim is still active',
  );

  const firstResult = await firstRun;
  assertEquals(firstResult.dispatched, true);
  assertEquals(dispatchCount, 1);

  // Subsequent replay after completion deduplicates cleanly.
  const replay = await handlerB(rowEvent, '0/900');
  assertEquals(replay.dispatched, false);
  assertEquals(replay.deduplicated, true);
  assertEquals(dispatchCount, 1);
});
