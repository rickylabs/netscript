import { assertEquals, assertRejects } from '@std/assert';
import { MemoryKvAdapter } from '@netscript/kv';
import { FakeTime } from 'jsr:@std/testing@^1/time';
import {
  KvTriggerEventStore,
  KvTriggerIdempotencyStore,
} from '@netscript/plugin-triggers-core/stores';
import { defineWebhook, enqueueJob } from '@netscript/plugin-triggers-core/builders';
import { defineJob } from '@netscript/plugin-workers-core';
import type { JobMessage } from '@netscript/plugin-workers-core/runtime';
import type {
  TriggerActionResult,
  TriggerEvent,
  TriggerEventId,
  TriggerId,
} from '@netscript/plugin-triggers-core/domain';
import { TriggersError } from '@netscript/plugin-triggers-core/domain';
import type {
  TriggerDlqEntry,
  TriggerDlqPort,
  TriggerIdempotencyClaim,
  TriggerIdempotencyKeyInput,
  TriggerIdempotencyPort,
} from '@netscript/plugin-triggers-core/ports';
import { createRuntimeTriggerProcessor } from './trigger-runtime-processor.ts';
import {
  MemoryTriggerDeferScheduler,
  MemoryTriggerEnabledStateStore,
  TriggerTestClock,
} from '@netscript/plugin-triggers-core/testing';

Deno.test('runtime processor schedules defer actions without routing them to DLQ', async () => {
  const idempotency = new MemoryIdempotency();
  const dlq = new MemoryDlq();
  const queue = new RecordingJobQueue();
  const clock = new TriggerTestClock(fixedNow());
  const deferScheduler = new MemoryTriggerDeferScheduler(clock);
  const job = defineJob('send-receipt')
    .handler(() => ({ success: true }))
    .build();
  const definition = defineWebhook(
    (event): Promise<readonly TriggerActionResult[]> =>
      Promise.resolve(
        event.attempt === 0
          ? [{ kind: 'defer', until: '2026-05-17T00:05:00.000Z' }]
          : [enqueueJob(job, { payload: { replayed: true } })],
      ),
    { id: 'stripe-payments', path: '/webhooks/stripe', verifier: 'memory' },
  );
  const processor = await createRuntimeTriggerProcessor({
    idempotency,
    dlq,
    jobQueue: queue as never,
    deferScheduler,
    definitions: [definition],
    clock,
  });

  const result = await processor.process(webhookEvent(), definition);

  assertEquals(result.status, 'deferred');
  assertEquals(result.actionsDispatched, 1);
  assertEquals(dlq.entries.length, 0);
  assertEquals((await deferScheduler.list()).length, 1);
  assertEquals(queue.messages.length, 0);
  clock.advanceTo(new Date('2026-05-17T00:05:00.000Z'));
  assertEquals((await deferScheduler.fireDue()).map((entry) => entry.status), ['replayed']);
  assertEquals((await deferScheduler.list()).length, 0);
  assertEquals(queue.messages.length, 1);
  assertEquals(queue.messages[0].payload, { replayed: true });
  assertEquals(idempotency.completed[0], 'evt_1');
  assertEquals(idempotency.completed.length, 2);
  assertEquals(idempotency.released.length, 0);
  await processor.stop();
});

Deno.test('deferred replay settles the original event and expires both event indexes after repeated deferral', async () => {
  using time = new FakeTime(fixedNow());
  await using kv = new MemoryKvAdapter();
  const clock = new TriggerTestClock(fixedNow());
  const store = new KvTriggerEventStore({ kv, kvRetentionDays: 1, now: () => clock.now() });
  const scheduler = new MemoryTriggerDeferScheduler(clock);
  const definition = defineWebhook(
    (event): Promise<readonly TriggerActionResult[]> =>
      Promise.resolve(
        event.attempt < 2
          ? [{ kind: 'defer', until: new Date(clock.now().getTime() + 300_000).toISOString() }]
          : [],
      ),
    { id: 'stripe-payments', path: '/webhooks/stripe', verifier: 'memory' },
  );
  const processor = await createRuntimeTriggerProcessor({
    kv,
    eventStore: store,
    kvRetentionDays: 1,
    idempotency: new MemoryIdempotency(),
    dlq: new MemoryDlq(),
    jobQueue: new RecordingJobQueue() as never,
    deferScheduler: scheduler,
    definitions: [definition],
    clock,
  });
  try {
    const event = webhookEvent();
    await store.save(event);
    const first = await processor.process(event, definition);
    await store.updateStatus(event.id, first.status);
    clock.advanceTo(new Date(clock.now().getTime() + 300_000));
    assertEquals((await scheduler.fireDue()).map((entry) => entry.status), ['replayed']);
    assertEquals((await store.load(event.id))?.status, 'completed');
    const pending = await scheduler.list();
    assertEquals(pending.length, 1);
    assertEquals((await store.load(pending[0]!.event.id))?.status, 'deferred');
    clock.advanceTo(new Date(clock.now().getTime() + 300_000));
    assertEquals((await scheduler.fireDue()).map((entry) => entry.status), ['replayed']);
    assertEquals((await store.list()).map((entry) => entry.status), [
      'completed',
      'completed',
      'completed',
    ]);
    time.tick(86_400_001);
    assertEquals(await store.list(), []);
    const indexes = [];
    for await (const entry of kv.list({ prefix: ['triggers', 'by-trigger'] })) {
      indexes.push(entry.key);
    }
    assertEquals(indexes, []);
  } finally {
    await processor.stop();
  }
});

Deno.test('runtime processor stamps idempotency key onto enqueued worker job body', async () => {
  const idempotency = new MemoryIdempotency();
  const dlq = new MemoryDlq();
  const queue = new RecordingJobQueue();
  const clock = new TriggerTestClock(fixedNow());
  const processor = await createRuntimeTriggerProcessor({
    idempotency,
    dlq,
    jobQueue: queue as never,
    deferScheduler: new MemoryTriggerDeferScheduler(clock),
    clock,
  });
  const job = defineJob('send-receipt')
    .handler(() => ({ success: true }))
    .build();
  const definition = defineWebhook(
    () =>
      Promise.resolve([
        enqueueJob(job, {
          idempotencyKey: 'action-key',
          payload: { receiptId: 'r_1' },
        }),
      ]),
    { id: 'stripe-payments', path: '/webhooks/stripe', verifier: 'memory' },
  );

  const result = await processor.process(webhookEvent(), definition);

  assertEquals(result.status, 'completed');
  assertEquals(queue.messages.length, 1);
  assertEquals(queue.messages[0].idempotencyKey, 'action-key');
  assertEquals(queue.options[0]?.deduplicationId, 'action-key');
  await processor.stop();
});

Deno.test('runtime processor rejects a trigger disabled in the authoritative state store', async () => {
  const enabledState = new MemoryTriggerEnabledStateStore();
  const definition = defineWebhook(
    () => Promise.resolve([]),
    { id: 'stripe-payments', path: '/webhooks/stripe', verifier: 'memory' },
  );
  await enabledState.setEnabled(definition.id, false);
  const clock = new TriggerTestClock(fixedNow());
  const processor = await createRuntimeTriggerProcessor({
    idempotency: new MemoryIdempotency(),
    dlq: new MemoryDlq(),
    enabledState,
    deferScheduler: new MemoryTriggerDeferScheduler(clock),
    clock,
  });

  await assertRejects(
    () => processor.process(webhookEvent(), definition),
    TriggersError,
    'Trigger stripe-payments is disabled.',
  );
  await processor.stop();
});

Deno.test('runtime processor reads TRIGGER_CONCURRENCY and recovers crashed pending events once leases expire', async () => {
  await using kv = new MemoryKvAdapter();
  const previousEnv = Deno.env.get('TRIGGER_CONCURRENCY');
  Deno.env.set('TRIGGER_CONCURRENCY', '3');
  try {
    const eventStore = new KvTriggerEventStore({ kv, kvRetentionDays: 7 });
    const crashedIdempotency = new KvTriggerIdempotencyStore({ kv, activeTtlMs: 80 });
    const pendingEvents = Array.from({ length: 6 }, (_, index): TriggerEvent<'webhook'> => ({
      ...webhookEvent(),
      id: `evt_crash_${index}` as TriggerEventId,
      idempotencyKey: `crash-key-${index}`,
      status: 'pending',
    }));
    // Simulate a crashed process that saved 6 pending events and died holding active leases.
    for (const event of pendingEvents) {
      await eventStore.save(event);
      const claimed = await crashedIdempotency.resolveKey({ event });
      assertEquals(claimed.claimed, true);
    }

    let active = 0;
    let maxActive = 0;
    let handled = 0;
    const definition = defineWebhook(
      async () => {
        active += 1;
        maxActive = Math.max(maxActive, active);
        await new Promise((resolve) => setTimeout(resolve, 20));
        active -= 1;
        handled += 1;
        return [];
      },
      { id: 'stripe-payments', path: '/webhooks/stripe', verifier: 'memory' },
    );
    const recoveredProcessor = await createRuntimeTriggerProcessor({
      kv,
      kvRetentionDays: 7,
      eventStore,
      definitions: [definition],
      activeClaimTtlMs: 80,
      recoverySweepIntervalMs: 40,
    });
    try {
      const deadline = Date.now() + 2_000;
      while (Date.now() < deadline) {
        const current = await eventStore.list({ status: 'completed' });
        if (current.length === pendingEvents.length) break;
        await new Promise((resolve) => setTimeout(resolve, 25));
      }
      assertEquals(handled, pendingEvents.length);
      assertEquals(maxActive <= 3, true);
      assertEquals((await eventStore.list({ status: 'completed' })).length, pendingEvents.length);
      assertEquals((await eventStore.list({ status: 'pending' })).length, 0);
    } finally {
      await recoveredProcessor.stop();
    }
  } finally {
    if (previousEnv === undefined) Deno.env.delete('TRIGGER_CONCURRENCY');
    else Deno.env.set('TRIGGER_CONCURRENCY', previousEnv);
  }
});

class MemoryIdempotency implements TriggerIdempotencyPort {
  readonly completed: string[] = [];
  readonly released: string[] = [];

  resolveKey(input: TriggerIdempotencyKeyInput): Promise<TriggerIdempotencyClaim> {
    return Promise.resolve({
      claimed: true,
      key: input.event.idempotencyKey ?? 'payload-hash',
      source: input.event.idempotencyKey ? 'caller' : 'payload-hash',
    });
  }

  markCompleted(key: string): Promise<void> {
    this.completed.push(key);
    return Promise.resolve();
  }

  release(key: string): Promise<void> {
    this.released.push(key);
    return Promise.resolve();
  }
}

class MemoryDlq implements TriggerDlqPort {
  readonly entries: TriggerDlqEntry[] = [];

  enqueue(entry: TriggerDlqEntry): Promise<void> {
    this.entries.push(entry);
    return Promise.resolve();
  }

  list(): Promise<readonly TriggerDlqEntry[]> {
    return Promise.resolve(this.entries);
  }

  replay(_eventId: TriggerEventId): Promise<void> {
    return Promise.resolve();
  }
}

class RecordingJobQueue {
  readonly messages: JobMessage[] = [];
  readonly options: { deduplicationId?: string }[] = [];

  enqueue(message: JobMessage, options?: { deduplicationId?: string }): Promise<void> {
    this.messages.push(message);
    this.options.push(options ?? {});
    return Promise.resolve();
  }
}

function webhookEvent(): TriggerEvent<'webhook'> {
  return {
    id: 'evt_1' as TriggerEventId,
    triggerId: 'stripe-payments' as TriggerId,
    kind: 'webhook',
    status: 'pending',
    payload: {
      body: { type: 'payment_intent.succeeded' },
      headers: {},
      method: 'POST',
      path: '/webhooks/stripe',
    },
    attempt: 0,
    detectedAt: fixedNow().toISOString(),
    updatedAt: fixedNow().toISOString(),
    idempotencyKey: 'evt_1',
  };
}

function fixedNow(): Date {
  return new Date('2026-05-17T00:00:00.000Z');
}
