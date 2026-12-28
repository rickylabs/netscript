import { assert, assertEquals, assertRejects } from '@std/assert';
import { toFileUrl } from '@std/path/to-file-url';
import { createTestSqliteDatabase } from '@netscript/database-drizzle-sqlite/testing';
import { DenoKvAdapter, getKv, resetKv } from '@netscript/kv';
import { defineSaga } from '@netscript/plugin-sagas-core';
import type { SagaCorrelationKey, SagaInstanceId } from '@netscript/plugin-sagas-core/domain';
import type { SagaRuntime } from '@netscript/plugin-sagas-core/runtime';
import { resolveSagaProjectionBackend } from '@netscript/plugin-sagas-core/stores';
import { MemoryQueueAdapter } from '@netscript/queue/testing';
import {
  createDrizzleSqliteSagaTransitionStore,
  nsSagasSpace as sqliteSpace,
} from '../../database/sqlite/mod.ts';
import { startSagaRunner } from '../../src/runtime/saga-runner.ts';
import createSagasService from '../../services/src/main.ts';

for (const backend of ['kv', 'database'] as const) {
  for (const source of ['env', 'appsettings'] as const) {
    Deno.test(`canonical runner ${backend} from ${source} matches API selection and persists replay`, async () => {
      await resetKv();
      const kv = await getKv({ provider: 'deno-kv', path: ':memory:', skipServiceDiscovery: true });
      assert(kv instanceof DenoKvAdapter);
      const rawKv = await kv.getRawKv();
      await using testDb = await createTestSqliteDatabase({ spaces: [sqliteSpace] });
      const directory = await Deno.makeTempDir();
      const bootstrap = toFileUrl(`${directory}/bootstrap.ts`).href;
      // A capable Drizzle handle must not determine the backend: the selector does.
      const env: Record<string, string> = source === 'env' ? { NETSCRIPT_SAGA_STORE: backend } : {};
      const opposite = backend === 'kv' ? 'database' : 'kv';
      const appsettings = { Sagas: { Store: { Backend: source === 'env' ? opposite : backend } } };
      await Deno.writeTextFile(
        `${directory}/bootstrap.ts`,
        `
        let handle;
        export function setHandle(next) { handle = next; }
        export const calls = { context: 0, db: 0 };
        export async function createPluginServiceContext() {
          calls.context++;
          return { env: ${JSON.stringify(env)}, appsettings: ${JSON.stringify(appsettings)},
            db: { getClient() { calls.db++; return Promise.resolve(handle); } } };
        }
      `,
      );
      const { setHandle, calls } = await import(bootstrap) as {
        setHandle: (handle: unknown) => void;
        calls: { context: number; db: number };
      };
      let queryReads = 0;
      const wrappedHandle = {
        spaces: {
          ns_sagas: {
            descriptor: testDb.db.spaces.ns_sagas.descriptor,
            execute<T>(
              work: (db: unknown) => Promise<T>,
              options?: { readonly signal?: AbortSignal; readonly operationName?: string },
            ): Promise<T> {
              queryReads++;
              return testDb.db.spaces.ns_sagas.execute(work as never, options);
            },
          },
        },
        withSpaces: testDb.db.withSpaces.bind(testDb.db),
      };
      setHandle(wrappedHandle);

      let running: SagaRuntime | undefined;
      const listener = Promise.withResolvers<void>();
      const definition = defineSaga('backend-counter').state({ count: 0 })
        .on('Increment', (saga) => {
          saga.state.count++;
          return [];
        }).build();
      let supervisor: Awaited<ReturnType<typeof startSagaRunner>> | undefined;
      let api: Awaited<ReturnType<typeof createSagasService>> | undefined;
      const registryEnv = Deno.env.get('SAGAS_REGISTRY_MODULE');
      Deno.env.set(
        'SAGAS_REGISTRY_MODULE',
        'data:application/typescript,export const definitions = [];',
      );
      try {
        supervisor = await startSagaRunner({
          deliveryQueue: new MemoryQueueAdapter(),
          readEnv: (name) =>
            name === 'NETSCRIPT_PLUGIN_SERVICE_BOOTSTRAP_MODULE'
              ? bootstrap
              : name === 'NETSCRIPT_SAGA_PROJECTION' && backend === 'database'
              ? 'none'
              : undefined,
          importer: () => Promise.resolve({ definitions: [definition] }),
          supervisor: {
            delivery: {
              start: (runtime) => {
                running = runtime;
                return Promise.resolve();
              },
              wait: () => listener.promise,
              stop: () => {
                listener.resolve();
                return Promise.resolve();
              },
            },
          },
        });
        // This is the exact selector used by createSagasService for its default query backend.
        assertEquals(resolveSagaProjectionBackend({ env, appsettings }), backend);
        assertEquals(calls.context, 1);
        assertEquals(calls.db, backend === 'database' ? 1 : 0);
        assertEquals(supervisor.snapshot().childHealth.state, 'ready');
        assert(running);
        const message = {
          type: 'Increment',
          payload: {},
          correlationKey: 'one' as SagaCorrelationKey,
          idempotencyKey: 'backend-delivery',
        };
        await running.publish(message);
        await running.publish(message);
        const instanceId = 'backend-counter:one' as SagaInstanceId;
        const kvState = await kv.get<{ state: { count: number } }>(['sagas', 'state', instanceId]);
        const dbStore = createDrizzleSqliteSagaTransitionStore(testDb.db as never);
        const dbState = await dbStore.load<{ count: number }>(instanceId);
        assertEquals(kvState?.value.state.count, backend === 'kv' ? 1 : undefined);
        assertEquals(dbState?.state.count, backend === 'database' ? 1 : undefined);
        assertEquals(dbState?.metadata.version, backend === 'database' ? 1 : undefined);
        assertEquals(calls.context, 1);

        queryReads = 0;
        let apiDbCalls = 0;
        api = await createSagasService({
          env: { ...env, PORT: '0' },
          appsettings,
          db: {
            getClient: () => {
              apiDbCalls++;
              return Promise.resolve(wrappedHandle);
            },
          },
          contracts: undefined,
          kv,
          logger: undefined,
        });
        const response = await api.app.request('/api/v1/sagas/instances');
        assertEquals(response.status, 200);
        await response.json();
        assertEquals(apiDbCalls, backend === 'database' ? 1 : 0);
        assertEquals(queryReads > 0, backend === 'database');
      } finally {
        await api?.stop();
        await supervisor?.stop();
        try {
          if (supervisor) {
            await assertRejects(
              async () => await rawKv.get(['shutdown-probe']),
              Deno.errors.BadResource,
            );
          }
        } finally {
          await resetKv();
        }
        if (registryEnv === undefined) Deno.env.delete('SAGAS_REGISTRY_MODULE');
        else Deno.env.set('SAGAS_REGISTRY_MODULE', registryEnv);
        await Deno.remove(directory, { recursive: true });
      }
    });
  }
}

for (
  const { value, error } of [
    { value: 'sqlite', error: 'Invalid saga store backend' },
    { value: 'prisma', error: 'nextAction' },
    {
      value: 'database',
      error: 'Drizzle saga store backend requires a database handle with the ns_sagas space.',
    },
  ]
) {
  Deno.test(`canonical runner rejects ${value} selector before delivery`, async () => {
    let started = false;
    await assertRejects(
      () =>
        startSagaRunner({
          deliveryQueue: new MemoryQueueAdapter(),
          projection: false,
          readEnv: (name) => name === 'NETSCRIPT_SAGA_STORE' ? value : undefined,
          importer: () => Promise.resolve({ definitions: [] }),
          supervisor: {
            delivery: {
              start: () => {
                started = true;
                return Promise.resolve();
              },
              stop: () => Promise.resolve(),
              wait: () => new Promise<void>(() => undefined),
            },
          },
        }),
      Error,
      error,
    );
    assertEquals(started, false);
  });
}

Deno.test('canonical database backend rejects missing ns_sagas space despite projection none', async () => {
  const bootstrap = `data:application/typescript,${
    encodeURIComponent(`
    export function createPluginServiceContext() {
      return Promise.resolve({ env: { NETSCRIPT_SAGA_STORE: 'database', NETSCRIPT_SAGA_PROJECTION: 'none' },
        db: { getClient: () => Promise.resolve({ spaces: {} }) } });
    }
  `)
  }`;
  await assertRejects(
    () =>
      startSagaRunner({
        deliveryQueue: new MemoryQueueAdapter(),
        readEnv: (name) =>
          name === 'NETSCRIPT_PLUGIN_SERVICE_BOOTSTRAP_MODULE' ? bootstrap : undefined,
        importer: () => Promise.resolve({ definitions: [] }),
      }),
    Error,
    'Drizzle saga store backend requires a database handle with the ns_sagas space.',
  );
});

for (const source of ['unconfigured', 'project', 'processor', 'env overrides project'] as const) {
  Deno.test(`direct runner ${source} starts KV without a bootstrap`, async () => {
    await resetKv();
    const kv = await getKv({ provider: 'deno-kv', path: ':memory:', skipServiceDiscovery: true });
    assert(kv instanceof DenoKvAdapter);
    const directory = await Deno.makeTempDir();
    const settings = {
      Sagas: {
        Store: { Backend: source === 'env overrides project' ? 'database' : 'kv' },
        Projection: { Backend: 'none' },
      },
    };
    if (source !== 'unconfigured') {
      await Deno.writeTextFile(
        `${directory}/appsettings.json`,
        JSON.stringify(
          source === 'processor'
            ? { NetScript: { BackgroundProcessors: { sagas: settings } } }
            : settings,
        ),
      );
    }
    const listener = Promise.withResolvers<void>();
    let runtime: SagaRuntime | undefined;
    let bootstrapReads = 0;
    let supervisor: Awaited<ReturnType<typeof startSagaRunner>> | undefined;
    try {
      supervisor = await startSagaRunner({
        cwd: () => directory,
        readEnv: (name) => {
          if (name === 'NETSCRIPT_PLUGIN_SERVICE_BOOTSTRAP_MODULE') bootstrapReads++;
          return name === 'NETSCRIPT_SAGA_STORE' && source === 'env overrides project'
            ? 'kv'
            : undefined;
        },
        deliveryQueue: new MemoryQueueAdapter(),
        importer: () =>
          Promise.resolve({
            definitions: [
              defineSaga('direct-counter').state({ count: 0 })
                .on('Increment', (saga) => {
                  saga.state.count++;
                  return [];
                }).build(),
            ],
          }),
        supervisor: {
          delivery: {
            start: (running) => {
              runtime = running;
              return Promise.resolve();
            },
            wait: () => listener.promise,
            stop: () => {
              listener.resolve();
              return Promise.resolve();
            },
          },
        },
      });
      assertEquals(bootstrapReads, 1);
      assertEquals(supervisor.snapshot().childHealth.state, 'ready');
      assert(runtime);
      await runtime.publish({
        type: 'Increment',
        payload: {},
        correlationKey: 'direct' as SagaCorrelationKey,
      });
      assertEquals(
        (await kv.get<{ state: { count: number } }>(['sagas', 'state', 'direct-counter:direct']))
          ?.value.state.count,
        1,
      );
    } finally {
      await supervisor?.stop();
      await resetKv();
      await Deno.remove(directory, { recursive: true });
    }
  });
}

for (const backend of ['database', 'prisma', 'sqlite'] as const) {
  Deno.test(`direct runner honors project ${backend} selection before delivery`, async () => {
    const directory = await Deno.makeTempDir();
    await Deno.writeTextFile(
      `${directory}/appsettings.json`,
      JSON.stringify({ Sagas: { Store: { Backend: backend } } }),
    );
    let started = false;
    let supervisor: Awaited<ReturnType<typeof startSagaRunner>> | undefined;
    await resetKv();
    await getKv({ provider: 'deno-kv', path: ':memory:', skipServiceDiscovery: true });
    const listener = Promise.withResolvers<void>();
    try {
      await assertRejects(
        async () => {
          supervisor = await startSagaRunner({
            cwd: () => directory,
            readEnv: () => undefined,
            projection: false,
            deliveryQueue: new MemoryQueueAdapter(),
            importer: () => Promise.resolve({ definitions: [] }),
            supervisor: {
              delivery: {
                start: () => {
                  started = true;
                  return Promise.resolve();
                },
                wait: () => listener.promise,
                stop: () => {
                  listener.resolve();
                  return Promise.resolve();
                },
              },
            },
          });
        },
        Error,
        backend === 'database'
          ? 'Drizzle saga store backend requires a database handle with the ns_sagas space.'
          : backend === 'prisma'
          ? 'nextAction'
          : 'Invalid saga store backend',
      );
      assertEquals(started, false);
    } finally {
      await supervisor?.stop();
      await resetKv();
      await Deno.remove(directory, { recursive: true });
    }
  });
}
