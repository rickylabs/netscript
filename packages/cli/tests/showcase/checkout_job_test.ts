import { assertEquals, assertExists, assertRejects } from '@std/assert';
import type { SagaDefinition, SagaInstanceId, SagaMessage } from '@netscript/plugin-sagas-core';
import { SagaEngine } from '@netscript/plugin-sagas-core/runtime';
import { MemorySagaStore } from '@netscript/plugin-sagas-core/testing';
import type { JobHandlerDefinition } from '@netscript/plugin-workers-core';
import { type RenderedShop, renderJobs } from './rendered-shop.ts';

type Step = 'reserve' | 'pay' | 'place' | 'cancel';
interface Outcome {
  status: 'open' | 'reserved' | 'paid' | 'placed' | 'cancelling' | 'cancelled';
  problem: string | null;
}
interface Ports {
  checkout: {
    advance(input: { id: number; step: Step; problem?: string }): Promise<Outcome>;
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
const AFTER = { reserve: 'reserved', pay: 'paid', place: 'placed', cancel: 'cancelled' } as const;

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
        return Promise.resolve({ status: AFTER[step], problem: null });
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
    const result = await advance(input);
    if (input.step === 'pay') return { status: 'reserved', problem: DECLINED };
    if (input.step === 'cancel') reason = input.problem;
    return result;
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

Deno.test('a run that comes too late cannot undo the orders of another run', async () => {
  await using shop = await renderJobs();
  const { ports, steps, run, instance } = await setup(shop);
  const { advance } = ports.checkout;
  const slow = Promise.withResolvers<void>();
  const waiting = Promise.withResolvers<void>();
  ports.checkout.advance = async (input) => {
    const first = !steps.includes('6 pay');
    const result = await advance(input);
    if (input.step !== 'pay' || !first) {
      // The shop has the orders, so nothing can undo the checkout any more.
      return input.step === 'cancel' ? { status: 'placed', problem: null } : result;
    }
    waiting.resolve();
    await slow.promise;
    return { status: 'reserved', problem: 'The checkout took too long.' };
  };
  const late = run({ checkoutId: 6 });
  await waiting.promise;
  assertEquals((await run({ checkoutId: 6 })).success, true);
  slow.resolve();
  assertEquals((await late).success, true);
  assertEquals(steps, ['6 reserve', '6 pay', '6 pay', '6 place']);
  const saga = await instance('checkout-6');
  assertEquals([saga?.metadata.status, saga?.state.problem], ['completed', undefined]);
});

Deno.test('an order counts although another run has reported a problem', async () => {
  await using shop = await renderJobs();
  const { ports, steps, run, instance } = await setup(shop);
  const { advance } = ports.checkout;
  ports.checkout.advance = async (input) => {
    const result = await advance(input);
    if (input.step === 'place') return { status: 'paid', problem: 'The checkout took too long.' };
    return input.step === 'cancel' ? { status: 'placed', problem: null } : result;
  };
  assertEquals((await run({ checkoutId: 7 })).success, true);
  assertEquals(steps, ['7 reserve', '7 pay', '7 place', '7 cancel']);
  const saga = await instance('checkout-7');
  assertEquals([saga?.metadata.status, saga?.state.problem], ['completed', undefined]);
});

Deno.test('a run continues from the status that another run has reached', async () => {
  await using shop = await renderJobs();
  const { ports, steps, run, instance } = await setup(shop);
  const { advance } = ports.checkout;
  // The answer to the first step says that the payment is already there.
  ports.checkout.advance = async (input) => {
    const result = await advance(input);
    return input.step === 'reserve' ? { status: 'paid', problem: null } : result;
  };
  assertEquals((await run({ checkoutId: 8 })).success, true);
  assertEquals(steps, ['8 reserve', '8 place']);
  // Another run has already undone this one.
  ports.checkout.advance = () => Promise.resolve({ status: 'cancelled', problem: DECLINED });
  assertEquals((await run({ checkoutId: 9 })).success, true);
  const saga = await instance('checkout-9');
  assertEquals([saga?.metadata.status, saga?.state.problem], ['failed', DECLINED]);
});

Deno.test('a message that is behind the checkout changes nothing', async () => {
  await using shop = await renderJobs();
  const { ports, instance } = await setup(shop);
  const tell = (step: string) =>
    ports.sagas.publish({
      type: `checkout.${step}`,
      payload: { checkoutId: 10, ...(step === 'failed' && { problem: DECLINED }) },
      correlationId: 'checkout-10',
      idempotencyKey: step,
    });
  const next = async () => (await instance('checkout-10'))?.state.next;
  await tell('started');
  await tell('failed');
  for (const late of ['reserved', 'paid']) {
    await tell(late);
    assertEquals(await next(), 'cancel');
  }
  await tell('cancelled');
  await tell('failed');
  const saga = await instance('checkout-10');
  assertEquals([saga?.metadata.status, saga?.state.next], ['failed', undefined]);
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
