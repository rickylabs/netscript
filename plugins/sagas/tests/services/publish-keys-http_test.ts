/** `POST /publish` carries the correlation key, the correlation id and the concurrency key. */
import { assertEquals } from '@std/assert';
import { defineSaga, schedule } from '@netscript/plugin-sagas-core';
import type { SagaMessage } from '@netscript/plugin-sagas-core/domain';
import { createSagaRuntime } from '@netscript/plugin-sagas-core/runtime';
import { MemorySagaStore } from '@netscript/plugin-sagas-core/testing';
import type { SagaRuntimeMessage } from '../../services/src/routers/v1-types.ts';
import { postPublish, waitFor, withMemoryKv, withSagaApi } from './saga-http-fixture.ts';
import { STORES, withSagaRunner } from './saga-runner-fixture.ts';

const booking = defineSaga('bookings')
  .state({ reserved: 0, expired: false })
  .on('seat.reserved', (saga) => {
    saga.state = { ...saga.state, reserved: saga.state.reserved + 1 };
    return [schedule({ type: 'booking.expired', payload: {} }, '1ms')];
  })
  .on('booking.expired', (saga) => {
    saga.state = { ...saga.state, expired: true };
    return [];
  })
  .build();

for (const [name, withStore] of Object.entries(STORES)) {
  Deno.test(`${name}: the three keys of a publish request reach the stored transition`, () =>
    withMemoryKv(() =>
      withStore(({ store, transitions }) =>
        withSagaRunner(
          booking,
          store,
          (publisher) =>
            withSagaApi({ sagaRuntime: publisher, sagaStore: store }, async (api) => {
              assertEquals(
                await postPublish(api, {
                  type: 'seat.reserved',
                  payload: { seat: 1 },
                  correlationKey: 'booking-1',
                  correlationId: 'request-9',
                  concurrencyKey: 'venue-1',
                  idempotencyKey: 'reserve-1',
                }),
                {
                  status: 200,
                  body: {
                    published: true,
                    messageType: 'seat.reserved',
                    correlationId: 'request-9',
                    correlationKey: 'booking-1',
                  },
                },
              );

              let stored: readonly SagaMessage[] = [];
              const poll = setInterval(async () => {
                stored = (await transitions('bookings:booking-1')).map((item) =>
                  item.transition.message
                );
              }, 5);
              try {
                await waitFor(() => stored.length === 2);
              } finally {
                clearInterval(poll);
              }
              const [reserved, expired] = stored;
              assertEquals(reserved.correlationKey, 'booking-1');
              assertEquals(reserved.correlationId, 'request-9');
              assertEquals(reserved.concurrencyKey, 'venue-1');
              // The scheduled message names no key: it returns to the instance that scheduled it.
              assertEquals(expired.type, 'booking.expired');
              assertEquals(expired.correlationKey, 'booking-1');
              assertEquals(expired.correlationId, 'request-9');

              const byKey = await api.request('/api/v1/sagas/instances/bookings/booking-1');
              const { state } = await byKey.json();
              assertEquals(byKey.status, 200);
              assertEquals(state, { reserved: 1, expired: true });
              const byId = await api.request('/api/v1/sagas/instances/bookings/request-9');
              await byId.body?.cancel();
              assertEquals(byId.status, 404);
            }),
        )
      )
    ));
}

Deno.test('the engine limits concurrent HTTP publishes by the concurrencyKey of the request', () =>
  withMemoryKv(async () => {
    const release = Promise.withResolvers<void>();
    let entered = 0;
    class HeldStore extends MemorySagaStore {
      override async commitTransition(
        ...input: Parameters<MemorySagaStore['commitTransition']>
      ): ReturnType<MemorySagaStore['commitTransition']> {
        entered++;
        await release.promise;
        return await super.commitTransition(...input);
      }
    }
    const runtime = createSagaRuntime({ native: { store: new HeldStore() } });
    await runtime.register([
      defineSaga('venue')
        .state({})
        // Without a key on the message every booking has its own slot.
        .concurrency<SagaMessage>({ limit: 1, key: (message) => String(message.correlationKey) })
        .on('seat.reserved', () => [])
        .build(),
    ]);
    await runtime.start();
    const reserve = (correlationKey: string, concurrencyKey: string) => ({
      type: 'seat.reserved',
      correlationKey,
      correlationId: correlationKey,
      concurrencyKey,
    });
    try {
      await withSagaApi({ sagaRuntime: runtime }, async (api) => {
        const first = postPublish(api, reserve('booking-1', 'venue-1'));
        await waitFor(() => entered === 1);
        const second = postPublish(api, reserve('booking-2', 'venue-1'));
        const sameKey = await Promise.race([
          second.then(({ status }) => status),
          waitFor(() => entered === 2).then(() => 'handled at the same time'),
        ]);
        const third = postPublish(api, reserve('booking-3', 'venue-2'));
        const otherKey = await Promise.race([
          third.then(({ status }) => status),
          waitFor(() => entered === 2).then(() => 'handled at the same time'),
        ]);
        release.resolve();
        const statuses = (await Promise.all([first, second, third])).map(({ status }) => status);

        assertEquals([sameKey, otherKey], [500, 'handled at the same time']);
        assertEquals(statuses, [200, 500, 200]);
      });
    } finally {
      release.resolve();
      await runtime.stop('concurrency key test complete');
    }
  }));

for (
  const [title, body, expected, response] of [
    [
      'correlationId alone still routes the message and is echoed alone',
      { correlationId: 'order-1' },
      { correlationKey: 'order-1' },
      { correlationId: 'order-1' },
    ],
    [
      'correlationKey alone routes the message and is echoed alone',
      { correlationKey: 'order-1' },
      { correlationKey: 'order-1' },
      { correlationKey: 'order-1' },
    ],
    ['a request without keys carries none', {}, {}, {}],
  ] as const
) {
  Deno.test(`publish over HTTP: ${title}`, () =>
    withMemoryKv(async () => {
      const received: SagaRuntimeMessage[] = [];
      await withSagaApi({
        sagaRuntime: {
          publish: (message) => {
            received.push(message);
            return Promise.resolve();
          },
        },
      }, async (api) => {
        assertEquals(await postPublish(api, { type: 'order.created', ...body }), {
          status: 200,
          body: { published: true, messageType: 'order.created', ...response },
        });
      });
      assertEquals(received.length, 1);
      const { correlationKey, correlationId, concurrencyKey } = received[0];
      assertEquals(
        JSON.parse(JSON.stringify({ correlationKey, correlationId, concurrencyKey })),
        expected,
      );
    }));
}
