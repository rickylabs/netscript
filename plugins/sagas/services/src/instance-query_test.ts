import { assert, assertEquals, assertRejects } from '@std/assert';
import { call } from '@orpc/server';
import { MemoryKvAdapter } from '@netscript/kv';
import { createTestSqliteDatabase } from '@netscript/database-drizzle-sqlite/testing';
import { KvSagaStore } from '@netscript/plugin-sagas-core/stores';
import type {
  SagaCorrelationKey,
  SagaId,
  SagaInstanceId,
} from '@netscript/plugin-sagas-core/domain';
import {
  createDrizzleSqliteSagaProjection,
  nsSagasSpace as sqliteSpace,
} from '../../database/sqlite/mod.ts';
import { loadSagaBackendSettings } from '../../src/runtime/saga-runner.ts';
import { resolveSagaInstanceQuery } from './instance-query.ts';
import { sagasV1 } from './routers/v1-handlers.ts';

for (const backend of ['kv', 'database'] as const) {
  for (const projection of ['kv', 'database', 'none'] as const) {
    Deno.test(`API read wiring honors canonical ${backend} and projection ${projection}`, async () => {
      await using kv = new MemoryKvAdapter();
      await using testDb = await createTestSqliteDatabase({ spaces: [sqliteSpace] });
      // Conflicting project settings prove the processor override used by the runner wins.
      const appsettings = await loadSagaBackendSettings('.', {
        Sagas: { Store: { Backend: backend === 'kv' ? 'database' : 'kv' } },
        NetScript: {
          BackgroundProcessors: {
            sagas: {
              Sagas: { Store: { Backend: backend }, Projection: { Backend: projection } },
            },
          },
        },
      });
      let kvOpens = 0;
      let dbLoads = 0;
      const { context, database } = await resolveSagaInstanceQuery({ env: {}, appsettings }, {
        openKv: () => {
          kvOpens++;
          return Promise.resolve(kv);
        },
        loadDatabase: () => {
          dbLoads++;
          return Promise.resolve(testDb.db);
        },
      });
      assertEquals(context.useKvProjection, projection === 'kv');
      assertEquals(kvOpens, backend === 'kv' ? 1 : 0);
      assertEquals(dbLoads, projection === 'database' || backend === 'database' ? 1 : 0);
      assertEquals(database !== undefined, projection === 'database');
      if (backend === 'kv') {
        assert(context.sagaStore instanceof KvSagaStore);
      } else {
        assertEquals(
          (context.sagaStore as { readonly id?: string } | undefined)?.id,
          'drizzle-sqlite-saga-transition-store',
        );
      }
      const sagaId = 'query-wiring' as SagaId;
      const correlationKey = 'one' as SagaCorrelationKey;
      const instanceId = 'arbitrary-key' as SagaInstanceId;
      const now = new Date();
      const envelope = {
        metadata: {
          instanceId,
          sagaId,
          version: 1,
          status: 'running' as const,
          durability: 't1' as const,
          createdAt: now,
          updatedAt: now,
        },
        state: { status: 'business' },
      };
      if (projection === 'database') {
        const drizzleProjection = createDrizzleSqliteSagaProjection(testDb.db.spaces.ns_sagas);
        await drizzleProjection.upsert({
          sagaId,
          correlationKey,
          instanceId,
          envelope,
          transition: {
            version: 1,
            transition: {
              from: {},
              to: { status: 'business' },
              status: 'running',
              message: { type: 'Started', payload: {} },
              occurredAt: now,
            },
          },
        });
        const instance = await call(sagasV1.getInstance, {
          sagaName: sagaId,
          correlationId: correlationKey,
        }, { context });
        assertEquals(instance.state, { status: 'business' });
        assertEquals(instance.status, 'running');
        const list = await call(sagasV1.listInstances, { limit: 10, offset: 0 }, { context });
        assertEquals(list.total, 1);
      } else {
        // Exercise the actual route with the composed canonical store.
        const canonical = context.sagaStore as unknown as {
          save: (env: typeof envelope) => Promise<void>;
          saveCorrelation: (
            entry: {
              sagaId: SagaId;
              correlationKey: SagaCorrelationKey;
              instanceId: SagaInstanceId;
            },
          ) => Promise<void>;
        };
        await canonical.save(envelope);
        await canonical.saveCorrelation({ sagaId, correlationKey, instanceId });
        const instance = await call(sagasV1.getInstance, {
          sagaName: sagaId,
          correlationId: correlationKey,
        }, { context });
        assertEquals(instance.state, { status: 'business' });
        assertEquals(instance.status, 'running');
        if (projection === 'none') {
          const list = await call(sagasV1.listInstances, { limit: 10, offset: 0 }, { context });
          assertEquals(list.instances, []);
        }
      }
    });
  }
}

Deno.test('API defaults to KV and respects environment overrides without loading database', async () => {
  await using kv = new MemoryKvAdapter();
  for (
    const input of [
      { env: {} },
      {
        env: { NETSCRIPT_SAGA_STORE: 'kv', NETSCRIPT_SAGA_PROJECTION: 'none' },
        appsettings: { Sagas: { Store: { Backend: 'database' } } },
      },
    ]
  ) {
    const { context } = await resolveSagaInstanceQuery(input, {
      openKv: () => Promise.resolve(kv),
      loadDatabase: () => {
        throw new Error('KV-only reads must not load database');
      },
    });
    assert(context.sagaStore instanceof KvSagaStore);
  }
});

Deno.test('Database canonical GET with KV projection does not open KV', async () => {
  await using testDb = await createTestSqliteDatabase({ spaces: [sqliteSpace] });
  const { context } = await resolveSagaInstanceQuery({
    env: { NETSCRIPT_SAGA_STORE: 'database', NETSCRIPT_SAGA_PROJECTION: 'kv' },
  }, {
    loadDatabase: () => Promise.resolve(testDb.db),
    openKv: () => {
      throw new Error('Database canonical lookup must not open KV');
    },
  });
  assertEquals(
    (context.sagaStore as { readonly id?: string } | undefined)?.id,
    'drizzle-sqlite-saga-transition-store',
  );
});

Deno.test('API settings share the runner project-file loader and processor override', async () => {
  await using testDb = await createTestSqliteDatabase({ spaces: [sqliteSpace] });
  const root = await Deno.makeTempDir();
  try {
    await Deno.writeTextFile(
      `${root}/appsettings.json`,
      JSON.stringify({
        Sagas: { Store: { Backend: 'kv' } },
        NetScript: {
          BackgroundProcessors: {
            sagas: { Sagas: { Store: { Backend: 'database' }, Projection: { Backend: 'none' } } },
          },
        },
      }),
    );
    const input = { env: {}, appsettings: await loadSagaBackendSettings(root) };
    const { context } = await resolveSagaInstanceQuery(input, {
      loadDatabase: () => Promise.resolve(testDb.db),
    });
    assertEquals(
      (context.sagaStore as { readonly id?: string } | undefined)?.id,
      'drizzle-sqlite-saga-transition-store',
    );
  } finally {
    await Deno.remove(root, { recursive: true });
  }
});

Deno.test('Removed prisma selector fails closed with actionable migration guidance', async () => {
  await assertRejects(
    () =>
      resolveSagaInstanceQuery({ env: { NETSCRIPT_SAGA_STORE: 'prisma' } }, {
        loadDatabase: () => {
          throw new Error('removed selector must fail before loading database');
        },
      }),
    Error,
    'nextAction',
  );
  await assertRejects(
    () =>
      resolveSagaInstanceQuery({ env: { NETSCRIPT_SAGA_PROJECTION: 'prisma' } }, {
        loadDatabase: () => {
          throw new Error('removed selector must fail before loading database');
        },
      }),
    Error,
    'nextAction',
  );
});

Deno.test('NETSCRIPT_SAGA_STORE=database and NETSCRIPT_SAGA_PROJECTION=database fail closed without Drizzle handle', async () => {
  await assertRejects(
    () =>
      resolveSagaInstanceQuery({
        env: { NETSCRIPT_SAGA_STORE: 'database', NETSCRIPT_SAGA_PROJECTION: 'none' },
      }, {
        loadDatabase: () => Promise.resolve({}),
      }),
    Error,
    'Drizzle saga store backend requires a database handle with the ns_sagas space.',
  );

  await assertRejects(
    () =>
      resolveSagaInstanceQuery({ env: { NETSCRIPT_SAGA_PROJECTION: 'database' } }, {
        loadDatabase: () => Promise.resolve({}),
      }),
    Error,
    'Drizzle saga projection requires a database handle with the ns_sagas space.',
  );

  let executeCalls = 0;
  const trackingHandle = {
    spaces: {
      ns_sagas: {
        execute: () => {
          executeCalls += 1;
          return Promise.resolve([]);
        },
      },
    },
    withSpaces: () => Promise.resolve({ committed: true }),
  };
  await using kv = new MemoryKvAdapter();
  for (const storeBackend of ['database', 'kv'] as const) {
    executeCalls = 0;
    const wired = await resolveSagaInstanceQuery(
      { env: { NETSCRIPT_SAGA_STORE: storeBackend, NETSCRIPT_SAGA_PROJECTION: 'database' } },
      {
        openKv: () => Promise.resolve(kv),
        loadDatabase: () => Promise.resolve(trackingHandle),
      },
    );
    assertEquals(wired.context.useKvProjection, false);
    const listed = await call(sagasV1.listInstances, { limit: 10, offset: 0 }, {
      context: wired.context,
    });
    assertEquals(listed.total, 0);
    assert(
      executeCalls >= 2,
      `Expected listInstances to query ns_sagas (findMany + count) in store=${storeBackend} mode, got ${executeCalls}`,
    );
    const history = await call(sagasV1.getInstanceHistory, {
      sagaName: 'checkout',
      correlationId: 'order-1',
      limit: 10,
      offset: 0,
    }, { context: wired.context });
    assertEquals(history.total, 0);
    assert(
      executeCalls >= 4,
      `Expected getInstanceHistory to query ns_sagas in store=${storeBackend} mode, got ${executeCalls}`,
    );
  }
});
