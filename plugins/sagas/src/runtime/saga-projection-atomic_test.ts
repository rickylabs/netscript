import { assert, assertEquals, assertRejects, assertStrictEquals, assertThrows } from '@std/assert';
import { createTestSqliteDatabase } from '@netscript/database-drizzle-sqlite/testing';
import { defineSaga } from '@netscript/plugin-sagas-core';
import { SagaEngine } from '@netscript/plugin-sagas-core/runtime';
import { isSagaTransitionStore } from '@netscript/plugin-sagas-core/ports';
import type {
  SagaStorePort,
  SagaTransitionCommitRequest,
  SagaTransitionCommitResult,
} from '@netscript/plugin-sagas-core/ports';
import { MemorySagaStore } from '@netscript/plugin-sagas-core/testing';
import { workerJobEffect } from '@netscript/plugin-sagas-core/integration/workers';
import { defineJob } from '@netscript/plugin-workers-core';
import { z } from 'zod';
import { transitionRequest } from '../../../../packages/plugin-sagas-core/tests/transition-conformance.ts';
import {
  createDrizzlePostgresSagaProjection,
  createDrizzlePostgresSagaTransitionStore,
} from '../../database/postgres/mod.ts';
import {
  createDrizzleSqliteSagaProjection,
  nsSagasSpace as sqliteSpace,
} from '../../database/sqlite/mod.ts';
import { createDrizzleSagaServiceDatabaseClient } from '../../services/src/drizzle-database-client.ts';
import { createDurableSagaRuntime } from './create-durable-saga-runtime.ts';
import {
  createProjectingSagaStore as publicCreateProjectingSagaStore,
  type SagaTransitionStore,
} from './mod.ts';
import { createProjectingSagaStore, ProjectingSagaStore } from './saga-instance-projection.ts';
import type { SagaInstanceProjection } from './saga-instance-projection.ts';

function legacyStore(delegate: MemorySagaStore): SagaStorePort {
  return {
    id: 'legacy',
    load: delegate.load.bind(delegate),
    save: delegate.save.bind(delegate),
    appendTransition: delegate.appendTransition.bind(delegate),
    findByCorrelation: delegate.findByCorrelation.bind(delegate),
    saveCorrelation: delegate.saveCorrelation.bind(delegate),
    delete: delegate.delete.bind(delegate),
  };
}

Deno.test('atomic Drizzle registration preserves capability through projection with zero IO', async () => {
  let ioCalls = 0;
  const unexpectedIo = (): never => {
    ioCalls++;
    throw new Error('Probe must perform no database IO');
  };
  const space = { execute: unexpectedIo };
  const store = createDrizzlePostgresSagaTransitionStore({
    spaces: { ns_sagas: space },
    withSpaces: unexpectedIo,
  });
  const definition = defineSaga('agent-action-projection-probe').durableWorkerCommands()
    .state({ status: 'admitted' }).on('admit', () => []).build();
  const projection = createDrizzlePostgresSagaProjection(space);
  for (const configuredProjection of [undefined, projection]) {
    const durable = await createDurableSagaRuntime({ store, projection: configuredProjection });
    try {
      await durable.runtime.register([definition]);
      assert(isSagaTransitionStore(durable.store));
      if (!configuredProjection) assertStrictEquals(durable.store, store);
    } finally {
      await durable.dispose();
    }
  }
  const oldEngine = new SagaEngine({ store: new ProjectingSagaStore(store, projection) });
  const error = assertThrows(() => oldEngine.register([definition]), TypeError);
  assertEquals(
    error.message,
    'Saga store drizzle-postgres-saga-transition-store:projecting lacks atomic transition/outbox and replay capability.',
  );
  assertEquals(ioCalls, 0);
});

Deno.test('projected atomic runtime commits worker intent and state together, then projects and replays after restart', async () => {
  const delegate = new MemorySagaStore();
  const calls: SagaTransitionCommitRequest[] = [];
  const commit = delegate.commitTransition.bind(delegate);
  delegate.commitTransition = (request, signal) => {
    calls.push(request);
    return commit(request, signal);
  };
  let projected: SagaInstanceProjection | undefined;
  const projection = {
    upsert(value: SagaInstanceProjection): Promise<void> {
      assertEquals(delegate.commandIntents().length, 1);
      assertEquals(delegate.transitions(value.envelope.metadata.instanceId).length, 1);
      projected = value;
      return Promise.resolve();
    },
  };
  const job = defineJob('projection-job').payload(z.object({ documentId: z.string() })).entrypoint(
    'job.ts',
  ).build();
  const definition = defineSaga('document').durableWorkerCommands().state({ count: 0 })
    .on('start', (saga) => {
      saga.state.count++;
      return [
        workerJobEffect(job, { documentId: 'one' }, { destination: 'workers', topic: 'document' }),
      ];
    }).build();
  const message = {
    type: 'start',
    payload: {},
    correlationKey: transitionRequest().correlation.correlationKey,
    idempotencyKey: 'inbound-one',
  };
  for (let restart = 0; restart < 2; restart++) {
    const durable = await createDurableSagaRuntime({ store: delegate, projection });
    try {
      await durable.runtime.register([definition]);
      await durable.runtime.start();
      await durable.runtime.publish(message);
      assertEquals(delegate.commandIntents().length, 1);
      assertEquals(projected?.envelope.state.count, 1);
      assertEquals(projected?.envelope.metadata.version, 1);
      assertEquals(projected?.correlationKey, 'one');
      assertEquals(projected?.transition.transition.message.type, 'start');
    } finally {
      await durable.runtime.stop();
      await durable.dispose();
    }
  }
  assertEquals(calls.length, 1);
  assertEquals(calls[0].commands.length, 1);
  assertEquals(calls[0].envelope.state.count, 1);
  assertEquals(delegate.transitions(calls[0].correlation.instanceId).length, 1);
});

Deno.test('atomic wrapper forwards request, signal, capabilities and result; replay has no projection writes', async () => {
  const delegate = new MemorySagaStore();
  const request = transitionRequest();
  const signal = new AbortController().signal;
  const result: SagaTransitionCommitResult = { committed: true };
  const commit = delegate.commitTransition.bind(delegate);
  delegate.commitTransition = async (value, receivedSignal) => {
    assertStrictEquals(value, request);
    assertStrictEquals(receivedSignal, signal);
    const committed = await commit(value, receivedSignal);
    return committed.committed ? result : committed;
  };
  let projections = 0;
  const store = createProjectingSagaStore(delegate, {
    upsert: () => {
      projections++;
      return Promise.resolve();
    },
  });
  assert(isSagaTransitionStore(store));
  assertStrictEquals(store.transitionCommitCapabilities, delegate.transitionCommitCapabilities);
  assertStrictEquals(await store.commitTransition(request, signal), result);
  assertEquals(await store.commitTransition(request, signal), { committed: false });
  assertEquals(projections, 1);
  assertEquals(delegate.commandIntents().length, 1);
});

Deno.test('projection errors propagate after atomic commit and explicit recovery does not repeat commands', async () => {
  const delegate = new MemorySagaStore();
  const request = transitionRequest();
  const failure = new Error('projection unavailable');
  const store = createProjectingSagaStore(delegate, { upsert: () => Promise.reject(failure) });
  assert(isSagaTransitionStore(store));
  assertStrictEquals(await assertRejects(() => store.commitTransition(request)), failure);
  assertEquals(delegate.commandIntents().length, 1);
  assertEquals(await store.commitTransition(request), { committed: false });
  const envelope = await delegate.load(request.correlation.instanceId);
  assert(envelope);
  await using testDb = await createTestSqliteDatabase({ spaces: [sqliteSpace] });
  const recovered = createDrizzleSqliteSagaProjection(testDb.db.spaces.ns_sagas);
  await recovered.upsert({
    ...request.correlation,
    envelope,
    transition: delegate.transitions(request.correlation.instanceId)[0],
  });
  const client = createDrizzleSagaServiceDatabaseClient(testDb.db.spaces.ns_sagas);
  const row = await client.sagaInstance.findFirst({
    where: { sagaName: 'document', correlationId: 'one' },
  });
  assertEquals(row, {
    id: request.correlation.instanceId,
    sagaName: 'document',
    correlationId: 'one',
    version: 1,
    status: 'running',
    isCompleted: false,
    state: {
      projectionVersion: 2,
      sagaName: 'document',
      sagaId: 'document',
      instanceId: request.correlation.instanceId,
      correlationId: 'one',
      correlationKey: 'one',
      state: envelope.state,
      status: 'running',
      createdAt: new Date(0).toISOString(),
      updatedAt: new Date(0).toISOString(),
      version: 1,
      messageCount: 1,
      lastMessageType: 'start',
    },
    createdAt: new Date(0),
    updatedAt: new Date(0),
  });
  assertEquals(delegate.commandIntents().length, 1);
  assertEquals(delegate.transitions(request.correlation.instanceId).length, 1);
});

Deno.test('failed atomic commit never projects and projected legacy stores retain append timing and errors', async () => {
  const atomic = new MemorySagaStore();
  let projections = 0;
  const store = createProjectingSagaStore(atomic, {
    upsert: () => {
      projections++;
      return Promise.resolve();
    },
  });
  assert(isSagaTransitionStore(store));
  await assertRejects(
    () => store.commitTransition(transitionRequest(), AbortSignal.abort(new Error('cancelled'))),
    Error,
    'cancelled',
  );
  assertEquals(projections, 0);
  assertEquals(atomic.entries(), []);
  const delegate = new MemorySagaStore();
  const failure = new Error('legacy projection unavailable');
  const legacy = createProjectingSagaStore(legacyStore(delegate), {
    upsert: () => Promise.reject(failure),
  });
  assertEquals(isSagaTransitionStore(legacy), false);
  assertEquals(Reflect.has(legacy, 'commitTransition'), false);
  assertEquals(Reflect.has(legacy, 'transitionCommitCapabilities'), false);
  const request = transitionRequest();
  await legacy.saveCorrelation(request.correlation);
  await legacy.save(request.envelope);
  assertEquals(delegate.transitions(request.correlation.instanceId), []);
  assertStrictEquals(
    await assertRejects(() =>
      legacy.appendTransition(request.correlation.instanceId, request.record)
    ),
    failure,
  );
  assertEquals(delegate.transitions(request.correlation.instanceId).length, 1);
  assertEquals(await legacy.load(request.correlation.instanceId), request.envelope);
  assertEquals(
    await legacy.findByCorrelation(request.correlation.sagaId, request.correlation.correlationKey),
    request.correlation.instanceId,
  );
  await legacy.delete(request.correlation.instanceId);
  assertEquals(await legacy.load(request.correlation.instanceId), undefined);
});

Deno.test('public projecting factory preserves atomic types and refuses atomic types for granular delegates', () => {
  const atomicDelegate: SagaTransitionStore = new MemorySagaStore();
  const projection = { upsert: () => Promise.resolve() };
  const atomic = publicCreateProjectingSagaStore(atomicDelegate, projection);
  const atomicContract: SagaTransitionStore = atomic;
  const atomicAsStore: SagaStorePort = atomic;
  const commit: SagaTransitionStore['commitTransition'] = atomic.commitTransition;
  const capabilities: SagaTransitionStore['transitionCommitCapabilities'] =
    atomic.transitionCommitCapabilities;
  assertStrictEquals(atomicContract, atomicAsStore);
  assertStrictEquals(commit, atomic.commitTransition);
  assertStrictEquals(capabilities, atomicDelegate.transitionCommitCapabilities);

  const granularDelegate: SagaStorePort = legacyStore(new MemorySagaStore());
  const granular = publicCreateProjectingSagaStore(granularDelegate, projection);
  const granularContract: SagaStorePort = granular;
  // @ts-expect-error A granular delegate does not expose an atomic transition contract.
  const invalidAtomicContract: SagaTransitionStore = granular;
  // @ts-expect-error A granular result has no atomic commit method.
  const invalidCommit = granular.commitTransition;
  // @ts-expect-error A granular result has no atomic capability metadata.
  const invalidCapabilities = granular.transitionCommitCapabilities;
  assertStrictEquals(granularContract, invalidAtomicContract);
  assertEquals(invalidCommit, undefined);
  assertEquals(invalidCapabilities, undefined);
});
