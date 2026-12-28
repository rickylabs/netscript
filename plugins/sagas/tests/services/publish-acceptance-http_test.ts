/** The answer of `POST /publish` is the acceptance of the message, not the stream event. */
import { assert, assertEquals } from '@std/assert';
import { stub } from '@std/testing/mock';
import { AsyncLocalStorageContextManager } from 'npm:@opentelemetry/context-async-hooks@^3.2.0';
import {
  InMemorySpanExporter,
  SimpleSpanProcessor,
  TracerProvider,
} from 'npm:@opentelemetry/sdk-trace@^3.2.0';
import { context as otelContext, trace } from 'npm:@opentelemetry/api@^1.10.0';
import { defineSaga } from '@netscript/plugin-sagas-core';
import { getKv } from '@netscript/kv';
import { publishSagaMessage } from '../../services/src/routers/v1-handlers.ts';
import { postPublish, waitFor, withMemoryKv, withSagaApi } from './saga-http-fixture.ts';
import { STORES, withSagaRunner } from './saga-runner-fixture.ts';

const payment = {
  type: 'payment.requested',
  payload: { card: '4242424242424242' },
  correlationId: 'payment-1',
  idempotencyKey: 'pay-1',
};
const accepted = {
  published: true,
  messageType: 'payment.requested',
  correlationId: 'payment-1',
};

/** Make every append to the event journal fail. */
async function corruptJournal(): Promise<void> {
  await (await getKv()).set(['saga', 'event-feed', 'v1', 'head'], { format: 99 });
}

function captureErrors() {
  const lines: string[] = [];
  const errors = stub(console, 'error', (...line) => {
    lines.push(line.map((part) => typeof part === 'string' ? part : Deno.inspect(part)).join(' '));
  });
  return { lines, [Symbol.dispose]: () => errors.restore() };
}

for (const [name, withStore] of Object.entries(STORES)) {
  Deno.test(`${name}: a failed event write answers the acceptance and a retry runs once`, () =>
    withMemoryKv(() =>
      withStore(({ store, transitions }) => {
        let handled = 0;
        const definition = defineSaga('payments')
          .state({ requested: 0 })
          .on('payment.requested', (saga) => {
            handled++;
            saga.state = { requested: saga.state.requested + 1 };
            return [];
          })
          .on('payment.audited', () => [])
          .build();
        return withSagaRunner(definition, store, (publisher) =>
          withSagaApi({ sagaRuntime: publisher }, async (api) => {
            using errors = captureErrors();
            await corruptJournal();
            assertEquals(await postPublish(api, payment), { status: 200, body: accepted });
            await waitFor(() =>
              handled === 1
            );

            await (await getKv()).delete(['saga', 'event-feed', 'v1', 'head']);
            assertEquals(await postPublish(api, payment), { status: 200, body: accepted });
            // The runner handles messages in order: once the audit is stored, the retry was handled.
            await postPublish(api, { type: 'payment.audited', correlationId: 'payment-1' });
            let stored: readonly string[] = [];
            const poll = setInterval(async () => {
              stored = (await transitions('payments:payment-1')).map((item) =>
                item.transition.message.type
              );
            }, 5);
            try {
              await waitFor(() => stored.includes('payment.audited'));
            } finally {
              clearInterval(poll);
            }
            assertEquals(stored, ['payment.requested', 'payment.audited']);
            assertEquals(handled, 1);

            const failures = errors.lines.filter((line) => line.includes('stream event'));
            assertEquals(failures.length, 1);
            assert(failures[0].includes('payment.requested'));
            assertEquals(errors.lines.some((line) => line.includes('4242')), false);
          }));
      })
    ));
}

Deno.test('a failed event write is a span event of the request and not a failed request', () =>
  withMemoryKv(async () => {
    const exporter = new InMemorySpanExporter();
    const provider = new TracerProvider({
      spanProcessors: [new SimpleSpanProcessor({ exporter })],
    });
    otelContext.setGlobalContextManager(new AsyncLocalStorageContextManager().enable());
    using _errors = captureErrors();
    try {
      await corruptJournal();
      const span = provider.getTracer('sagas-test').startSpan('POST /publish');
      const result = await otelContext.with(
        trace.setSpan(otelContext.active(), span),
        () => publishSagaMessage(payment, { runtime: { publish: () => Promise.resolve() } }),
      );
      span.end();
      assertEquals(result, accepted);
      const [finished] = exporter.getFinishedSpans();
      assertEquals(
        finished.events.map(({ name, attributes }) => ({ name, attributes })),
        [{
          name: 'event.write_failed',
          attributes: {
            'netscript.saga.event.type': 'payment.requested',
            'error.type': 'SagaEventFeedError',
          },
        }],
      );
      assertEquals(finished.status.code, 0);
    } finally {
      otelContext.disable();
      await provider.shutdown();
    }
  }));

Deno.test('an event write that never settles is given up at the publish deadline', async () => {
  using errors = captureErrors();
  const pending = Promise.withResolvers<void>();
  const startedAt = performance.now();
  const result = await publishSagaMessage(payment, {
    runtime: { publish: () => Promise.resolve() },
    writeEvent: () => pending.promise,
    timeoutMs: 50,
  });
  assertEquals(result, accepted);
  assert(performance.now() - startedAt < 2_000);
  assertEquals(errors.lines.length, 1);
  pending.reject(new Error('late native writer failure'));
});

Deno.test('a caller that disconnects after acceptance does not cancel the event write', async () => {
  const controller = new AbortController();
  const entered = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  let written = false;
  const operation = publishSagaMessage(payment, {
    runtime: { publish: () => Promise.resolve() },
    writeEvent: async () => {
      entered.resolve();
      await release.promise;
      written = true;
    },
    signal: controller.signal,
  });
  await entered.promise;
  controller.abort(new Error('client went away'));
  release.resolve();
  assertEquals(await operation, accepted);
  assertEquals(written, true);
});
