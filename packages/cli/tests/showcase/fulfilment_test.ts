import { assertEquals, assertRejects } from '@std/assert';
import type { JobHandlerDefinition } from '@netscript/plugin-workers-core';
import { renderJobs } from './rendered-shop.ts';

interface RpcOptions {
  context: { signal: AbortSignal };
}
interface Ports {
  fulfilment: {
    advance(
      input: { id: number; step: string },
      options: RpcOptions,
    ): Promise<{ reference: string; status: string }>;
  };
  sagas: {
    publish(input: unknown, options: RpcOptions): Promise<{ published: boolean }>;
    getInstance(input: unknown, options: RpcOptions): Promise<{ status: string }>;
  };
}
interface WorkerModule {
  createFulfilOrderJob(ports: Ports): JobHandlerDefinition<{ orderId: number }>;
}

const JOB = 'workers/jobs/fulfil-order.ts';

/** A shop and a saga that accept every step. It keeps the steps that the job asks for. */
function ports(): Ports & { steps: string[] } {
  const steps: string[] = [];
  let status = 'pending';
  const after: Record<string, string> = {
    start: 'awaiting_payment',
    confirm_payment: 'paid',
    ship: 'shipped',
  };
  return {
    steps,
    fulfilment: {
      advance({ step }) {
        steps.push(step);
        status = after[step]!;
        return Promise.resolve({ reference: 'SO-10482', status });
      },
    },
    sagas: {
      publish: () => Promise.resolve({ published: true }),
      getInstance: () => Promise.resolve({ status: 'completed' }),
    },
  };
}

Deno.test('fulfilment waits for the saga before it confirms the payment and ships', async () => {
  await using shop = await renderJobs();
  const module = await shop.load<WorkerModule>(JOB);
  const dependencies = ports();
  const { steps } = dependencies;
  let reads = 0;
  dependencies.sagas.getInstance = () => {
    assertEquals(steps, ['start']);
    // The saga does not exist yet, then it runs, then it is complete.
    reads++;
    if (reads === 1) return Promise.reject(Object.assign(new Error('Not found'), { status: 404 }));
    return Promise.resolve({ status: reads === 2 ? 'active' : 'completed' });
  };
  const progress: number[] = [];
  const result = await module.createFulfilOrderJob(dependencies)({
    id: 'fulfil',
    payload: { orderId: 40 },
    signal: new AbortController().signal,
    reportProgress(percent: number) {
      progress.push(percent);
      return Promise.resolve();
    },
  });
  assertEquals(result.success, true);
  assertEquals(steps, ['start', 'confirm_payment', 'ship']);
  assertEquals(progress, [25, 65, 85, 100]);
});

Deno.test('a repeated job for a shipped order changes nothing', async () => {
  await using shop = await renderJobs();
  const module = await shop.load<WorkerModule>(JOB);
  const dependencies = ports();
  dependencies.fulfilment.advance = ({ step }) => {
    assertEquals(step, 'start');
    return Promise.resolve({ reference: 'SO-10482', status: 'shipped' });
  };
  dependencies.sagas.publish = () => {
    throw new Error('A shipped order must not start the saga again');
  };
  const result = await module.createFulfilOrderJob(dependencies)({
    id: 'again',
    payload: { orderId: 40 },
    signal: new AbortController().signal,
  });
  assertEquals(result.success, true);
});

Deno.test('a repeated job continues with an order that is already paid', async () => {
  await using shop = await renderJobs();
  const module = await shop.load<WorkerModule>(JOB);
  const dependencies = ports();
  const { advance } = dependencies.fulfilment;
  dependencies.fulfilment.advance = async (input, options) => {
    const order = await advance(input, options);
    // The last run stopped after the payment, so these steps keep the state.
    return input.step === 'ship' ? order : { ...order, status: 'paid' };
  };
  const result = await module.createFulfilOrderJob(dependencies)({
    id: 'continued',
    payload: { orderId: 40 },
    signal: new AbortController().signal,
  });
  assertEquals(result.success, true);
  assertEquals(dependencies.steps, ['start', 'confirm_payment', 'ship']);
});

Deno.test('fulfilment does not confirm the payment when the saga refuses or fails', async () => {
  await using shop = await renderJobs();
  const module = await shop.load<WorkerModule>(JOB);
  for (
    const [sagas, message] of [
      [{ publish: () => Promise.resolve({ published: false }) }, 'did not accept'],
      [{ getInstance: () => Promise.resolve({ status: 'failed' }) }, 'saga failed'],
    ] as const
  ) {
    const dependencies = ports();
    Object.assign(dependencies.sagas, sagas);
    await assertRejects(
      () =>
        Promise.resolve(
          module.createFulfilOrderJob(dependencies)({
            id: 'refused',
            payload: { orderId: 40 },
            signal: new AbortController().signal,
          }),
        ),
      Error,
      message,
    );
    assertEquals(dependencies.steps, ['start']);
  }
});

Deno.test('fulfilment stops when the first call to the shop is cancelled', async () => {
  await using shop = await renderJobs();
  const module = await shop.load<WorkerModule>(JOB);
  const dependencies = ports();
  const controller = new AbortController();
  const started = Promise.withResolvers<void>();
  const steps: string[] = [];
  dependencies.fulfilment.advance = ({ step }, options) => {
    steps.push(step);
    assertEquals(options.context.signal, controller.signal);
    started.resolve();
    return new Promise((_resolve, reject) =>
      options.context.signal.addEventListener(
        'abort',
        () => reject(options.context.signal.reason),
        { once: true },
      )
    );
  };
  const execution = module.createFulfilOrderJob(dependencies)({
    id: 'cancelled-read',
    payload: { orderId: 40 },
    signal: controller.signal,
  });
  await started.promise;
  controller.abort(new DOMException('Cancelled test execution', 'AbortError'));
  await assertRejects(() => Promise.resolve(execution), DOMException, 'Cancelled test execution');
  assertEquals(steps, ['start']);
});

Deno.test('fulfilment does not confirm or ship after a cancelled saga publication', async () => {
  await using shop = await renderJobs();
  const module = await shop.load<WorkerModule>(JOB);
  const dependencies = ports();
  const controller = new AbortController();
  dependencies.sagas.publish = (_input, options) => {
    assertEquals(options.context.signal, controller.signal);
    controller.abort(new DOMException('Cancelled publication', 'AbortError'));
    // A remote endpoint can ignore cancellation and acknowledge late.
    return Promise.resolve({ published: true });
  };
  await assertRejects(
    () =>
      Promise.resolve(
        module.createFulfilOrderJob(dependencies)({
          id: 'cancelled-publish',
          payload: { orderId: 40 },
          signal: controller.signal,
        }),
      ),
    DOMException,
    'Cancelled publication',
  );
  assertEquals(dependencies.steps, ['start']);
});
