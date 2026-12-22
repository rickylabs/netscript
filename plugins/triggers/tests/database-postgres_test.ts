import { assertEquals, assertRejects } from '@std/assert';
import { verifyEmission } from '@netscript/database-drizzle/control-plane';
import type { TriggerId } from '@netscript/plugin-triggers-core/domain';
import type {
  TriggerEventStorePort,
  TriggerIdempotencyPort,
} from '@netscript/plugin-triggers-core/ports';
import { triggersPlugin } from '../mod.ts';
import {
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
  assertEquals(nsTriggersMigrations.length, 1);
  assertEquals(nsTriggersMigrations[0]!.sql.includes('USING gin ("tags")'), true);
  assertEquals('triggerEvents' in nsTriggersSchema, true);
  assertEquals('triggerIdempotency' in nsTriggersSchema, true);
  assertEquals('triggerDlq' in nsTriggersSchema, true);

  const space = triggersPlugin.contributions.databaseSpaces?.find((s) => s.id === 'ns_triggers');
  assertEquals(space, {
    id: 'ns_triggers',
    dialect: 'postgres',
    module: '@netscript/plugin-triggers/database/postgres',
    export: 'nsTriggersSpace',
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
