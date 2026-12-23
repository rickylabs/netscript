import type { KvStore } from '@netscript/kv';
import {
  KvSagaStore,
  openSagaRuntimeKv,
  resolveSagaProjectionBackend,
  resolveSagaStoreBackend,
  type SagaStoreBackendResolutionInput,
} from '@netscript/plugin-sagas-core/stores';
import { createDrizzleSagaServiceDatabaseClient } from './drizzle-database-client.ts';
import type { SagaServiceContext, SagaServiceDatabaseClient } from './routers/v1-types.ts';
import {
  createMultiDialectDrizzleSagaTransitionStore,
  isMultiDialectDrizzleSagaDatabaseHandle,
} from '../../src/runtime/drizzle-dialect-dispatch.ts';

/** Read-side wiring, independent of the optional archive/query projection backend. */
export type SagaInstanceQuery = Readonly<{
  context: SagaServiceContext;
  database?: SagaServiceDatabaseClient;
}>;

/** Compose existing store and projection ports without requiring unused database delegates. */
export async function resolveSagaInstanceQuery(
  input: SagaStoreBackendResolutionInput,
  dependencies: Readonly<{
    loadDatabase: () => Promise<unknown>;
    openKv?: () => Promise<KvStore>;
  }>,
): Promise<SagaInstanceQuery> {
  const backend = resolveSagaStoreBackend({ ...input, defaultBackend: 'kv' });
  const projection = resolveSagaProjectionBackend(input);
  if (projection === 'database') {
    const dbClient = await dependencies.loadDatabase();
    if (!isMultiDialectDrizzleSagaDatabaseHandle(dbClient)) {
      throw new Error(
        'Drizzle saga projection requires a database handle with the ns_sagas space.',
      );
    }
    const sagaStore = backend === 'kv'
      ? new KvSagaStore({ kv: await (dependencies.openKv ?? openSagaRuntimeKv)() })
      : await createMultiDialectDrizzleSagaTransitionStore(dbClient);
    const db = createDrizzleSagaServiceDatabaseClient(dbClient.spaces.ns_sagas);
    return {
      context: { db, useKvProjection: false, sagaStore },
      database: db,
    };
  }
  const sagaStore = backend === 'kv'
    ? new KvSagaStore({ kv: await (dependencies.openKv ?? openSagaRuntimeKv)() })
    : await loadDrizzleStore(dependencies.loadDatabase);
  return {
    context: { db: emptySagaDatabaseClient, useKvProjection: projection === 'kv', sagaStore },
  };
}

async function loadDrizzleStore(loadDatabase: () => Promise<unknown>) {
  const dbClient = await loadDatabase();
  if (!isMultiDialectDrizzleSagaDatabaseHandle(dbClient)) {
    throw new Error(
      'Drizzle saga store backend requires a database handle with the ns_sagas space.',
    );
  }
  return await createMultiDialectDrizzleSagaTransitionStore(dbClient);
}

const emptySagaDatabaseClient: SagaServiceDatabaseClient = Object.freeze({
  sagaInstance: Object.freeze({
    findFirst: () => Promise.resolve(null),
    findMany: () => Promise.resolve([]),
    count: () => Promise.resolve(0),
  }),
  sagaExecutionHistory: Object.freeze({
    findMany: () => Promise.resolve([]),
    count: () => Promise.resolve(0),
  }),
});
