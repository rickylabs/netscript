/** A saga runner over each durable store, fed by the queue behind the HTTP publish endpoint. */
import { DenoKvAdapter } from '@netscript/kv';
import { createTestSqliteDatabase } from '@netscript/database-drizzle-sqlite/testing';
import type {
  SagaDefinition,
  SagaInstanceId,
  SagaTransitionRecord,
} from '@netscript/plugin-sagas-core/domain';
import type { SagaStorePort } from '@netscript/plugin-sagas-core/runtime';
import { KvSagaStore } from '@netscript/plugin-sagas-core/stores';
import { MemoryQueueAdapter } from '@netscript/queue/testing';
import {
  createDrizzleSqliteSagaTransitionStore,
  nsSagasSpace as sqliteSpace,
} from '../../database/sqlite/mod.ts';
import {
  createSagaDeliveryPublisher,
  type SagaDeliveryMessage,
  type SagaDeliveryPublisher,
} from '../../src/runtime/saga-delivery.ts';
import { startSagaRunner } from '../../src/runtime/saga-runner.ts';

/** A durable store and the transitions it kept for one instance. */
export type StoreFixture = Readonly<{
  store: SagaStorePort;
  transitions(instanceId: string): Promise<readonly SagaTransitionRecord[]>;
}>;

/** The two durable store families: the KV store and a Drizzle store on SQLite. */
export const STORES: Readonly<
  Record<string, (run: (fixture: StoreFixture) => Promise<void>) => Promise<void>>
> = {
  'KV store': async (run) => {
    const kv = new DenoKvAdapter(await Deno.openKv(':memory:'));
    try {
      await run({
        store: new KvSagaStore({ kv }),
        transitions: async (instanceId) => {
          const records: SagaTransitionRecord[] = [];
          for await (
            const entry of kv.list<SagaTransitionRecord>({ prefix: ['sagas'] })
          ) {
            if (entry.key.includes(instanceId) && isTransition(entry.value)) {
              records.push(entry.value);
            }
          }
          return records.sort((left, right) => left.version - right.version);
        },
      });
    } finally {
      await kv.close();
    }
  },
  'Drizzle store': async (run) => {
    await using database = await createTestSqliteDatabase({ spaces: [sqliteSpace] });
    const store = createDrizzleSqliteSagaTransitionStore(database.db);
    await run({
      store,
      transitions: (instanceId) => store.transitions(instanceId as SagaInstanceId),
    });
  },
};

/** Run the shipped runner over a store and hand out the publisher the API uses. */
export async function withSagaRunner(
  definition: unknown,
  store: SagaStorePort,
  run: (publisher: SagaDeliveryPublisher) => Promise<void>,
): Promise<void> {
  // The memory queue has no deduplication window, so every accepted request reaches the engine.
  const queue = new MemoryQueueAdapter<SagaDeliveryMessage>({ pollInterval: 1 });
  const supervisor = await startSagaRunner({
    deliveryQueue: queue,
    projection: false,
    readEnv: () => undefined,
    cwd: () => '/consumer/sagas-http-project',
    importer: () => Promise.resolve({ definitions: [definition as SagaDefinition] }),
    runtimeOptions: { native: { store } },
  });
  try {
    await run(createSagaDeliveryPublisher({ queue }));
  } finally {
    await supervisor.stop('sagas HTTP fixture complete');
  }
}

function isTransition(value: unknown): value is SagaTransitionRecord {
  return typeof value === 'object' && value !== null && 'transition' in value;
}
