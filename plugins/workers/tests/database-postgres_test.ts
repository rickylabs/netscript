import { assertEquals, assertRejects } from '@std/assert';
import { verifyEmission } from '@netscript/database-drizzle/control-plane';
import { workersPlugin } from '../mod.ts';
import {
  createRealtimeWorkerEnqueueHandler,
  nsWorkersMigrations,
  nsWorkersSchema,
  nsWorkersSpace,
} from '../database/postgres/mod.ts';
import { nsWorkersSpaceEmission } from '../database/postgres/emission.ts';
import type { WorkerIdempotencyPort } from '@netscript/plugin-workers-core/runtime';

Deno.test('ns_workers generated files match deterministic emitSpace output and manifest contribution', async () => {
  const base = new URL('../database/postgres/', import.meta.url);
  const files = {
    'dto.ts': await Deno.readTextFile(new URL('dto.ts', base)),
    'space.generated.ts': await Deno.readTextFile(new URL('space.generated.ts', base)),
    'migrations.generated.ts': await Deno.readTextFile(new URL('migrations.generated.ts', base)),
  };
  await verifyEmission(nsWorkersSpaceEmission, files);

  assertEquals(nsWorkersSpace.id, 'ns_workers');
  assertEquals(nsWorkersSpace.dialect, 'postgres');
  assertEquals(nsWorkersMigrations.length, 1);
  assertEquals(nsWorkersMigrations[0]!.sql.includes('USING gin ("tags")'), true);
  assertEquals('workerIdempotency' in nsWorkersSchema, true);

  const space = workersPlugin.contributions.databaseSpaces?.find((s) => s.id === 'ns_workers');
  assertEquals(space, {
    id: 'ns_workers',
    dialect: 'postgres',
    module: '@netscript/plugin-workers/database/postgres',
    export: 'nsWorkersSpace',
    requires: ['skipLocked'],
    dialectModules: {
      postgres: {
        module: '@netscript/plugin-workers/database/postgres',
        export: 'nsWorkersSpace',
        requires: ['skipLocked'],
      },
      mysql: {
        module: '@netscript/plugin-workers/database/mysql',
        export: 'nsWorkersSpace',
        requires: ['skipLocked'],
      },
      mssql: {
        module: '@netscript/plugin-workers/database/mssql',
        export: 'nsWorkersSpace',
        requires: ['skipLocked'],
      },
      sqlite: {
        module: '@netscript/plugin-workers/database/sqlite',
        export: 'nsWorkersSpace',
        requires: [],
      },
      turso: {
        module: '@netscript/plugin-workers/database/sqlite',
        export: 'nsWorkersTursoSpace',
        requires: [],
      },
    },
  });
});

Deno.test('createRealtimeWorkerEnqueueHandler deduplicates replays by (event.pk, lsn)', async () => {
  const applied = new Set<string>();
  const active = new Set<string>();
  const idempotency: WorkerIdempotencyPort = {
    claim(input) {
      const key = `${input.concept}:${input.targetId}:${input.idempotencyKey}`;
      if (applied.has(key) || active.has(key)) {
        return Promise.resolve({
          claimed: false,
          key,
          source: 'caller',
          alreadyApplied: applied.has(key),
        });
      }
      active.add(key);
      return Promise.resolve({
        claimed: true,
        key,
        source: 'caller',
        alreadyApplied: false,
        token: 'tok-1',
      });
    },
    markApplied(key) {
      active.delete(key);
      applied.add(key);
      return Promise.resolve();
    },
    release(key) {
      active.delete(key);
      return Promise.resolve();
    },
  };

  let enqueuedCount = 0;
  const handler = createRealtimeWorkerEnqueueHandler({
    idempotency,
    jobId: 'send-receipt',
    enqueue: () => {
      enqueuedCount += 1;
      return Promise.resolve();
    },
  });

  const first = await handler({ op: 'insert', pk: 'ord_1', row: { id: 'ord_1' } }, '0/100');
  const replay = await handler({ op: 'insert', pk: 'ord_1', row: { id: 'ord_1' } }, '0/100');
  const nextLsn = await handler({ op: 'update', pk: 'ord_1', row: { id: 'ord_1' } }, '0/108');

  assertEquals(first.enqueued, true);
  assertEquals(first.deduplicated, false);
  assertEquals(replay.enqueued, false);
  assertEquals(replay.deduplicated, true);
  assertEquals(nextLsn.enqueued, true);
  assertEquals(enqueuedCount, 2);

  // Active/crashed uncompleted claim must reject so upstream CDC does not ack WAL.
  active.add('job:send-receipt:ord_crashed:0/300');
  await assertRejects(
    () => handler({ op: 'insert', pk: 'ord_crashed', row: { id: 'ord_crashed' } }, '0/300'),
    Error,
    'Worker idempotency claim is still active or quarantined',
  );
  assertEquals(enqueuedCount, 2);
});

Deno.test('createRealtimeWorkerEnqueueHandler preserves enqueue error if release fails', async () => {
  const idempotency: WorkerIdempotencyPort = {
    claim: (input) =>
      Promise.resolve({
        claimed: true,
        key: `${input.concept}:${input.targetId}:${input.idempotencyKey}`,
        source: 'caller',
        alreadyApplied: false,
        token: 'tok-fail',
      }),
    markApplied: () => Promise.resolve(),
    release: () => Promise.reject(new Error('release-transient-error')),
  };
  const handler = createRealtimeWorkerEnqueueHandler({
    idempotency,
    jobId: 'send-receipt',
    enqueue: () => Promise.reject(new Error('enqueue-primary-boom')),
  });
  await assertRejects(
    () => handler({ op: 'insert', pk: 'ord_err', row: { id: 'ord_err' } }, '0/400'),
    Error,
    'enqueue-primary-boom',
  );
});
