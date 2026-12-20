import { assertEquals } from '@std/assert';
import type { JobHandlerDefinition } from '@netscript/plugin-workers-core';
import { renderJobs } from './rendered-analytics.ts';

interface RpcOptions {
  context: { signal: AbortSignal };
}

interface StoreEventsModule {
  createStoreEventsJob(ports: {
    events: {
      store(
        input: unknown,
        options: RpcOptions,
      ): Promise<{ stored: number; skipped: number; dirtyDays: number }>;
    };
  }): JobHandlerDefinition<{ events: unknown[] }>;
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

Deno.test('store-events and build-totals jobs forward calls with the job abort signal', async () => {
  await using jobs = await renderJobs();
  const storeModule = await jobs.load<StoreEventsModule>('workers/jobs/store-events.ts');
  const buildModule = await jobs.load<BuildTotalsModule>('workers/jobs/build-totals.ts');

  const controller = new AbortController();
  const seen: string[] = [];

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
    referrer: null,
    country: null,
    device: 'desktop',
    browser: 'Chrome',
    language: null,
    timeZone: null,
    properties: null,
  };

  const storeResult = await storeModule.createStoreEventsJob({
    events: {
      store(input, options) {
        assertEquals(options.context.signal, controller.signal);
        seen.push(`store:${(input as { events: unknown[] }).events.length}`);
        return Promise.resolve({ stored: 1, skipped: 0, dirtyDays: 1 });
      },
    },
  })({
    id: 'store-1',
    payload: { events: [event] },
    signal: controller.signal,
  });

  const buildResult = await buildModule.createBuildTotalsJob({
    totals: {
      build(_input, options) {
        assertEquals(options.context.signal, controller.signal);
        seen.push('build');
        return Promise.resolve({ rebuilt: 1, deletedSalts: 2 });
      },
    },
  })({
    id: 'build-1',
    payload: {},
    signal: controller.signal,
  });

  assertEquals(storeResult.success, true);
  assertEquals(buildResult.success, true);
  assertEquals(seen, ['store:1', 'build']);
});
