import { assertEquals, assertThrows } from 'jsr:@std/assert@^1';

import { resolveSagaStoreBackend } from './saga-store-backend.ts';

Deno.test('resolveSagaStoreBackend reads NETSCRIPT_SAGA_STORE', () => {
  assertEquals(
    resolveSagaStoreBackend({ env: { NETSCRIPT_SAGA_STORE: 'database' } }),
    'database',
  );
  assertEquals(
    resolveSagaStoreBackend({ env: { NETSCRIPT_SAGA_STORE: 'kv' } }),
    'kv',
  );
});

Deno.test('resolveSagaStoreBackend fails closed on legacy prisma with nextAction', () => {
  const err = assertThrows(
    () => resolveSagaStoreBackend({ env: { NETSCRIPT_SAGA_STORE: 'prisma' } }),
    Error,
    'nextAction:',
  );
  assertEquals(err.message.includes('NETSCRIPT_SAGA_STORE=database'), true);
  assertEquals(err.message.includes('netscript db adopt'), true);

  assertThrows(
    () =>
      resolveSagaStoreBackend({
        appsettings: { sagas: { store: { backend: 'prisma' } } },
      }),
    Error,
    'nextAction:',
  );
});

Deno.test('resolveSagaStoreBackend reads appsettings sagas.store.backend', () => {
  assertEquals(
    resolveSagaStoreBackend({
      appsettings: { sagas: { store: { backend: 'kv' } } },
    }),
    'kv',
  );
});

Deno.test('resolveSagaStoreBackend gives env precedence over appsettings', () => {
  assertEquals(
    resolveSagaStoreBackend({
      env: { NETSCRIPT_SAGA_STORE: 'database' },
      appsettings: { sagas: { store: { backend: 'kv' } } },
    }),
    'database',
  );
});

Deno.test('resolveSagaStoreBackend rejects invalid backend', () => {
  assertThrows(
    () => resolveSagaStoreBackend({ env: { NETSCRIPT_SAGA_STORE: 'sqlite' } }),
    Error,
    'expected kv or database',
  );
});

Deno.test('resolveSagaStoreBackend requires explicit selection', () => {
  assertThrows(
    () => resolveSagaStoreBackend(),
    Error,
    'Saga store backend is required',
  );
});

Deno.test('resolveSagaStoreBackend uses a caller default only when selection is absent', () => {
  assertEquals(resolveSagaStoreBackend({ defaultBackend: 'kv' }), 'kv');
  assertEquals(
    resolveSagaStoreBackend({
      defaultBackend: 'kv',
      appsettings: { Sagas: { Store: { Backend: 'database' } } },
    }),
    'database',
  );
  assertEquals(
    resolveSagaStoreBackend({
      defaultBackend: 'database',
      env: { NETSCRIPT_SAGA_STORE: 'kv' },
    }),
    'kv',
  );
  assertThrows(
    () =>
      resolveSagaStoreBackend({
        defaultBackend: 'kv',
        env: { NETSCRIPT_SAGA_STORE: 'sqlite' },
      }),
    Error,
    'Invalid saga store backend',
  );
  assertThrows(
    () =>
      resolveSagaStoreBackend({
        defaultBackend: 'kv',
        appsettings: { Sagas: { Store: { Backend: 'sqlite' } } },
      }),
    Error,
    'Invalid saga store backend',
  );
});
