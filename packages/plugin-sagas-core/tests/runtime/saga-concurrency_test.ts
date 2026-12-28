import { assertEquals, assertRejects } from '@std/assert';

import { defineSaga, schedule, send } from '../../mod.ts';
import {
  type CascadedMessage,
  type SagaCorrelationKey,
  type SagaMessage,
  SagasError,
  type SagaState,
} from '../../src/domain/mod.ts';
import { createSagaEngine, createSagaRuntime } from '../../src/runtime/mod.ts';

Deno.test('native runtime rejects overlapping publishes for the same concurrency key', async () => {
  let handled = 0;
  let nestedPublish: Promise<void> | undefined;
  const runtime = createSagaRuntime();
  const definition = defineSaga('same-key-concurrency')
    .state<SagaState>({})
    .concurrency({ limit: 1 })
    .on<string, unknown>('work.requested', () => {
      handled += 1;
      if (handled === 1) {
        nestedPublish = runtime.publish({
          type: 'work.requested',
          payload: {},
          concurrencyKey: 'tenant-a',
        });
        nestedPublish.catch(() => undefined);
      }
      return [];
    })
    .build();

  await runtime.start();
  try {
    await runtime.register([definition]);
    await runtime.publish({
      type: 'work.requested',
      payload: {},
      concurrencyKey: 'tenant-a',
    });

    const rejected = requireNestedPublish(nestedPublish);
    await assertRejects(
      () => rejected,
      SagasError,
      'Saga concurrency limit reached for key same-key-concurrency:tenant-a.',
    );
    assertEquals(handled, 1);
  } finally {
    await runtime.stop('concurrency test complete');
  }
});

Deno.test('native runtime allows overlapping publishes for different concurrency keys', async () => {
  let handled = 0;
  let nestedPublish: Promise<void> | undefined;
  const runtime = createSagaRuntime();
  const definition = defineSaga('different-key-concurrency')
    .state<SagaState>({})
    .concurrency({ limit: 1 })
    .on<string, unknown>('work.requested', () => {
      handled += 1;
      if (handled === 1) {
        nestedPublish = runtime.publish({
          type: 'work.requested',
          payload: {},
          concurrencyKey: 'tenant-b',
        });
      }
      return [];
    })
    .build();

  await runtime.start();
  try {
    await runtime.register([definition]);
    await runtime.publish({
      type: 'work.requested',
      payload: {},
      concurrencyKey: 'tenant-a',
    });
    await requireNestedPublish(nestedPublish);

    assertEquals(handled, 2);
  } finally {
    await runtime.stop('concurrency test complete');
  }
});

Deno.test('native bridge carries cascaded send concurrency keys into saga messages', async () => {
  let observedConcurrencyKey: string | undefined;
  const runtime = createSagaRuntime();
  const definition = defineSaga('cascaded-concurrency')
    .state<SagaState>({})
    .on<string, unknown>('work.requested', (_saga, event) => {
      observedConcurrencyKey = event.concurrencyKey;
      return [];
    })
    .build();

  await runtime.start();
  try {
    await runtime.register([definition]);
    await runtime.dispatchCascaded([
      send('work.requested', {}, { concurrencyKey: 'tenant-a' }),
    ]);

    assertEquals(observedConcurrencyKey, 'tenant-a');
  } finally {
    await runtime.stop('concurrency test complete');
  }
});

Deno.test('native engine carries cascaded send concurrency keys into saga messages', async () => {
  let observedConcurrencyKey: string | undefined;
  const engine = createSagaEngine();
  await engine.register([
    defineSaga('engine-cascaded-concurrency')
      .state<SagaState>({})
      .on<string, unknown>('work.requested', (_saga, event) => {
        observedConcurrencyKey = event.concurrencyKey;
        return [];
      })
      .build(),
  ]);
  await engine.start();
  try {
    await engine.dispatchCascaded([send('work.requested', {}, { concurrencyKey: 'tenant-a' })]);
    assertEquals(observedConcurrencyKey, 'tenant-a');
  } finally {
    await engine.stop('engine concurrency test complete');
  }
});

Deno.test('a cascade keeps the flow id and returns scheduled messages to the scheduling instance', async () => {
  const scheduled: CascadedMessage<'scheduled'>[] = [];
  const received: SagaMessage[] = [];
  const runtime = createSagaRuntime({
    native: {
      scheduler: {
        id: 'recording-scheduler',
        start: () => Promise.resolve(),
        stop: () => Promise.resolve(),
        scheduleCascaded: (message) => {
          scheduled.push(message);
          return Promise.resolve();
        },
      },
    },
  });
  const definition = defineSaga('cascaded-correlation')
    .state<SagaState>({})
    .on<string, unknown>('work.requested', (_saga, event) => {
      received.push(event);
      return [
        schedule({ type: 'work.expired', payload: {} }, 1_000),
        send('work.followed', {}, { idempotencyKey: `follow-${received.length}` }),
      ];
    })
    .on<string, unknown>('work.followed', (_saga, event) => {
      received.push(event);
      return [];
    })
    .build();
  await runtime.start();
  try {
    await runtime.register([definition]);
    const correlationKey = 'work-1' as SagaCorrelationKey;
    await runtime.publish({
      type: 'work.requested',
      payload: {},
      correlationKey,
      correlationId: 'request-9',
    });
    await runtime.publish({ type: 'work.requested', payload: {}, correlationKey });

    assertEquals(
      scheduled.map(({ message }) =>
        'type' in message ? [message.correlationKey, message.correlationId] : []
      ),
      [['work-1', 'request-9'], ['work-1', undefined]],
    );
    assertEquals(
      received.filter(({ type }) => type === 'work.followed').map((item) => item.correlationId),
      ['request-9', undefined],
    );
  } finally {
    await runtime.stop('cascade correlation test complete');
  }
});

function requireNestedPublish(promise: Promise<void> | undefined): Promise<void> {
  if (!promise) {
    throw new Error('Expected nested publish to be created.');
  }
  return promise;
}
