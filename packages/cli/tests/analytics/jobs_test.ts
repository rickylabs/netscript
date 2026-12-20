import { assertEquals, assertRejects } from '@std/assert';
import type { JobHandlerDefinition } from '@netscript/plugin-workers-core';
import { renderAnalytics } from './rendered-analytics.ts';

interface RpcOptions {
  context: { signal: AbortSignal };
}

interface StoreEventModule {
  createStoreEventJob(ports: {
    events: { store(input: unknown, options: RpcOptions): Promise<{ stored: boolean }> };
  }): JobHandlerDefinition<unknown>;
}

interface BuildTotalsModule {
  createBuildTotalsJob(ports: {
    totals: {
      build(
        input: undefined,
        options: RpcOptions,
      ): Promise<{ rebuilt: number; deletedSalts: number }>;
    };
  }): JobHandlerDefinition<Record<string, never>>;
}

const event = {
  siteId: 1,
  eventId: crypto.randomUUID(),
  occurredAt: '2026-03-10T10:00:00.000Z',
  day: '2026-03-10',
  visitorHash: 'a'.repeat(32),
  kind: 'pageview',
  path: '/',
  name: null,
  source: null,
  country: null,
  device: 'desktop',
  browser: 'Chrome',
  properties: null,
};

Deno.test('the jobs call the service and stop with it when they are cancelled', async () => {
  await using jobs = await renderAnalytics();
  const { createStoreEventJob } = await jobs.load<StoreEventModule>('workers/jobs/store-event.ts');
  const { createBuildTotalsJob } = await jobs.load<BuildTotalsModule>(
    'workers/jobs/build-totals.ts',
  );
  const seen: unknown[] = [];
  /** A service that answers, or that waits until the call is cancelled. */
  const answer = <T>(value: T, { context: { signal } }: RpcOptions, called?: () => void) =>
    called
      ? new Promise<T>((_, reject) => {
        signal.addEventListener('abort', () => reject(signal.reason));
        called();
      })
      : Promise.resolve(value);
  const run = {
    store: (signal: AbortSignal, called?: () => void) =>
      createStoreEventJob({
        events: {
          store(input, options) {
            seen.push(input);
            return answer({ stored: true }, options, called);
          },
        },
      })({ id: 'store-1', payload: event, signal }),
    build: (signal: AbortSignal, called?: () => void) =>
      createBuildTotalsJob({
        totals: {
          build(_input, options) {
            seen.push('build');
            return answer({ rebuilt: 1, deletedSalts: 2 }, options, called);
          },
        },
      })({ id: 'build-1', payload: {}, signal }),
  };

  for (const job of [run.store, run.build]) {
    assertEquals((await job(new AbortController().signal)).success, true);
  }
  assertEquals(seen.splice(0), [event, 'build']);

  const stopped = new Error('The job was cancelled.');
  for (const job of [run.store, run.build]) {
    // A job that was cancelled before its start does not call the service at all.
    await assertRejects(async () => await job(AbortSignal.abort(stopped)), Error, stopped.message);
    assertEquals(seen, []);
    const controller = new AbortController();
    // A job that is waiting for the answer of the service stops with the call.
    await assertRejects(
      async () => await job(controller.signal, () => controller.abort(stopped)),
      Error,
      stopped.message,
    );
    assertEquals(seen.splice(0).length, 1);
  }
});
