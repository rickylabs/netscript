import { assertEquals, assertRejects } from '@std/assert';
import createSagasService from '../../services/src/main.ts';

Deno.test('Prisma projection API rejects missing host delegates before listening or registry loading', async () => {
  let dbCalls = 0;
  await assertRejects(
    () =>
      createSagasService({
        env: { PORT: '0', NETSCRIPT_SAGA_PROJECTION: 'prisma' },
        db: {
          getClient: () => {
            dbCalls++;
            return Promise.resolve({ user: {} });
          },
        },
        contracts: undefined,
        kv: undefined,
        logger: undefined,
      }),
    Error,
    'Sagas database client is missing required Prisma delegates.',
  );
  assertEquals(dbCalls, 1);
});

Deno.test('the saga factory validates auth before reading environment or opening a listener', async () => {
  const { startSagasService } = await import('../../services/mod.ts');
  await assertRejects(() => startSagasService(undefined as never, {} as never), TypeError);
});

Deno.test('saga storage settings cannot hide project authentication or override an invalid policy', async () => {
  const projectRoot = await Deno.makeTempDir();
  const settingsPath = projectRoot + '/appsettings.json';
  const guarded = { NetScript: { Plugins: { auth: {} } } };
  const context = {
    projectRoot,
    env: { NETSCRIPT_INSTALLATION_SECRET_FILE: projectRoot + '/missing.secret' },
    db: { getClient: () => Promise.reject(new Error('Unexpected database access')) },
    contracts: undefined,
    kv: undefined,
    logger: undefined,
  };
  const storage = { Sagas: { Store: { Backend: 'kv' } } };
  try {
    await Deno.writeTextFile(settingsPath, JSON.stringify(guarded));
    for (
      const appsettings of [
        storage,
        { sagas: { store: { backend: 'kv' } } },
        { SagaStore: { Backend: 'kv' } },
        { SagasStore: { Backend: 'kv' } },
      ]
    ) {
      await assertRejects(
        () => createSagasService({ ...context, appsettings }),
        Deno.errors.NotFound,
        'missing.secret',
      );
    }
    await Deno.writeTextFile(settingsPath, JSON.stringify({ NetScript: { Plugins: {} } }));
    await assertRejects(
      () => createSagasService({ ...context, appsettings: { ...storage, ...guarded } }),
      Deno.errors.NotFound,
      'missing.secret',
    );
    await assertRejects(
      () => createSagasService({ ...context, appsettings: { ...storage, NetScript: null } }),
      Error,
      'NetScript',
    );
    await Deno.remove(settingsPath);
    await assertRejects(
      () => createSagasService({ ...context, appsettings: storage }),
      Deno.errors.NotFound,
      'appsettings.json',
    );
  } finally {
    await Deno.remove(projectRoot, { recursive: true });
  }
});
