import { assertEquals } from '@std/assert';
import { verifyEmission } from '@netscript/database-drizzle/control-plane';
import type { TriggerId } from '@netscript/plugin-triggers-core/domain';
import type { TriggerIdempotencyPort } from '@netscript/plugin-triggers-core/ports';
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

Deno.test('createRealtimeTriggerHandler deduplicates replays by (event.pk, lsn)', async () => {
  const seen = new Set<string>();
  const idempotency: TriggerIdempotencyPort = {
    resolveKey({ event }) {
      const key = `${event.triggerId}:caller:${event.idempotencyKey}`;
      if (seen.has(key)) return Promise.resolve({ claimed: false, key, source: 'caller' });
      seen.add(key);
      return Promise.resolve({ claimed: true, key, source: 'caller' });
    },
    markCompleted() {
      return Promise.resolve();
    },
    release(key) {
      seen.delete(key);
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
});
