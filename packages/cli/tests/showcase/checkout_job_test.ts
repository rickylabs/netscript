import { assertEquals, assertExists, assertRejects } from '@std/assert';
import type { SagaDefinition, SagaInstanceId, SagaMessage } from '@netscript/plugin-sagas-core';
import { SagaEngine } from '@netscript/plugin-sagas-core/runtime';
import { MemorySagaStore } from '@netscript/plugin-sagas-core/testing';
import type { JobHandlerDefinition } from '@netscript/plugin-workers-core';
import { type RenderedShop, renderJobs } from './rendered-shop.ts';

type Step = 'reserve' | 'pay' | 'place' | 'cancel';
interface Ports {
  checkout: {
    advance(input: { id: number; step: Step; problem?: string }): Promise<
      { problem: string | null }
    >;
    unfinished(): Promise<{ ids: number[] }>;
  };
  sagas: {
    publish(message: SagaMessage & { correlationId: string }): Promise<{ published: boolean }>;
    getInstance(
      input: { correlationId: string },
    ): Promise<{ status: string; state: Readonly<Record<string, unknown>> }>;
  };
}
interface JobModule {
  createCheckoutJob(ports: Ports): JobHandlerDefinition<{ checkoutId?: number }>;
}
interface SagaModule {
  checkoutSaga: SagaDefinition;
}

const DECLINED = 'The payment was declined.';

/** The real job and the real saga, with a shop that keeps the steps it was asked for. */
async function setup(shop: RenderedShop) {
  const { createCheckoutJob } = await shop.load<JobModule>('workers/jobs/checkout.ts');
  const { checkoutSaga } = await shop.load<SagaModule>('sagas/checkout/checkout-saga.ts');
  const store = new MemorySagaStore();
  const engine = new SagaEngine({ store });
  await engine.start();
  await engine.register([checkoutSaga]);

  const instances = new Map<string, SagaInstanceId>();
  const instance = async (correlationId: string) => {
    const id = instances.get(correlationId);
    return id && await store.load(id);
  };
  const steps: string[] = [];
  const ports: Ports = {
    checkout: {
      advance: ({ id, step }) => {
        steps.push(`${id} ${step}`);
        return Promise.resolve({ problem: null });
      },
      unfinished: () => Promise.resolve({ ids: [] }),
    },
    sagas: {
      async publish(message) {
        const [handled] = await engine.handle(message);
        instances.set(message.correlationId, handled!.instanceId);
        return { published: true };
      },
      async getInstance({ correlationId }) {
        const run = await instance(correlationId);
        if (!run) throw Object.assign(new Error('Not found'), { status: 404 });
        return { status: run.metadata.status, state: run.state };
      },
    },
  };
  const run = (payload: { checkoutId?: number }) =>
    Promise.resolve(
      createCheckoutJob(ports)({ id: 'run', payload, signal: new AbortController().signal }),
    );
  return { ports, steps, run, instance };
}

Deno.test('a checkout reserves the stock, takes the payment and creates the orders', async () => {
  await using shop = await renderJobs();
  const { steps, run, instance } = await setup(shop);
  assertEquals((await run({ checkoutId: 1 })).success, true);
  assertEquals(steps, ['1 reserve', '1 pay', '1 place']);
  assertEquals((await instance('checkout-1'))?.metadata.status, 'completed');
  // A repeated job finds a finished checkout and does nothing.
  assertEquals((await run({ checkoutId: 1 })).success, true);
  assertEquals(steps.length, 3);
});

Deno.test('a declined payment undoes the checkout and creates no order', async () => {
  await using shop = await renderJobs();
  const { ports, steps, run, instance } = await setup(shop);
  const { advance } = ports.checkout;
  let reason: string | undefined;
  ports.checkout.advance = async (input) => {
    await advance(input);
    if (input.step === 'cancel') reason = input.problem;
    return { problem: input.step === 'pay' ? DECLINED : null };
  };
  // The checkout ended as it should, so the job does not fail and does not run again.
  assertEquals((await run({ checkoutId: 2 })).success, true);
  assertEquals(steps, ['2 reserve', '2 pay', '2 cancel']);
  assertEquals(reason, DECLINED);
  const saga = await instance('checkout-2');
  assertEquals([saga?.metadata.status, saga?.state.problem], ['failed', DECLINED]);
});

Deno.test('a stopped checkout continues with the step that did not end', async () => {
  await using shop = await renderJobs();
  const { ports, steps, run } = await setup(shop);
  const { advance } = ports.checkout;
  let stopped = false;
  ports.checkout.advance = async (input) => {
    const result = await advance(input);
    if (input.step === 'pay' && !stopped) {
      stopped = true;
      throw new Error('The shop stopped.');
    }
    return result;
  };
  await assertRejects(() => run({ checkoutId: 3 }), Error, 'The shop stopped.');
  assertEquals((await run({ checkoutId: 3 })).success, true);
  assertEquals(steps, ['3 reserve', '3 pay', '3 pay', '3 place']);
});

Deno.test('one broken checkout does not keep the others waiting', async () => {
  await using shop = await renderJobs();
  const { ports, steps, run, instance } = await setup(shop);
  const { advance } = ports.checkout;
  ports.checkout.unfinished = () => Promise.resolve({ ids: [4, 5] });
  ports.checkout.advance = (input) =>
    input.id === 4 ? Promise.reject(new Error('Broken')) : advance(input);
  await assertRejects(() => run({}), AggregateError, '1 of 2 checkouts');
  assertEquals(steps, ['5 reserve', '5 pay', '5 place']);
  assertExists((await instance('checkout-5'))?.state.placed);
});
