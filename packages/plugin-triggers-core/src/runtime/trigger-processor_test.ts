import { assertEquals, assertInstanceOf, assertRejects } from '@std/assert';
import { defineWebhook, enqueueJob } from '../builders/mod.ts';
import {
  TriggerDeduplicatedError,
  type TriggerEvent,
  type TriggerEventId,
  type TriggerId,
  TriggerKindNotImplementedError,
  TriggersError,
} from '../domain/mod.ts';
import type {
  TriggerDlqEntry,
  TriggerDlqPort,
  TriggerIdempotencyClaim,
  TriggerIdempotencyKeyInput,
  TriggerIdempotencyPort,
} from '../ports/mod.ts';
import { TriggerProcessor } from './trigger-processor.ts';
import { MemoryKvAdapter } from '@netscript/kv';
import { KvTriggerIdempotencyStore } from '../stores/kv-trigger-runtime-stores.ts';

Deno.test('TriggerProcessor applies definition keys to claims, handlers and dispatched actions', async () => {
  await using kv = new MemoryKvAdapter();
  const seen: Array<string | undefined> = [];
  const definition = {
    ...defineWebhook(
      (event) => {
        seen.push(event.idempotencyKey);
        return Promise.resolve([enqueueJob({ id: 'scheduled-job' as never })]);
      },
      { id: 'stripe-payments', path: '/webhooks/stripe', verifier: 'memory' },
    ),
    deduplication: {
      ttlMs: 60_000,
      payloadHashFallback: true,
      key: () => 'definition-key',
    },
  };
  const processor = new TriggerProcessor({
    idempotency: new KvTriggerIdempotencyStore({ kv }),
    dlq: new MemoryDlq(),
    dispatchAction: (_action, event) => {
      seen.push(event.idempotencyKey);
      return Promise.resolve();
    },
  });
  try {
    await processor.process(webhookEvent({ idempotencyKey: 'adapter-key' }), definition);
    await assertRejects(
      () => processor.process(webhookEvent({ idempotencyKey: 'other-adapter-key' }), definition),
      TriggerDeduplicatedError,
    );
    assertEquals(seen, ['definition-key', 'definition-key']);
  } finally {
    await processor.stop();
  }
});

Deno.test('TriggerProcessor preserves the event key when the definition callback returns undefined', async () => {
  await using kv = new MemoryKvAdapter();
  const seen: Array<string | undefined> = [];
  const definition = {
    ...defineWebhook((event) => {
      seen.push(event.idempotencyKey);
      return Promise.resolve([]);
    }, { id: 'stripe-payments', path: '/webhooks/stripe', verifier: 'memory' }),
    deduplication: { ttlMs: 60_000, payloadHashFallback: true, key: () => undefined },
  };
  const processor = new TriggerProcessor({
    idempotency: new KvTriggerIdempotencyStore({ kv }),
    dlq: new MemoryDlq(),
  });
  try {
    await processor.process(webhookEvent({ idempotencyKey: 'first-slot' }), definition);
    await processor.process(webhookEvent({ idempotencyKey: 'next-slot' }), definition);
    assertEquals(seen, ['first-slot', 'next-slot']);
  } finally {
    await processor.stop();
  }
});

Deno.test('TriggerProcessor dispatches handler actions once', async () => {
  const idempotency = new MemoryIdempotency();
  const dlq = new MemoryDlq();
  const dispatched: unknown[] = [];
  const processor = new TriggerProcessor({
    idempotency,
    dlq,
    dispatchAction: (action) => {
      dispatched.push(action);
      return Promise.resolve();
    },
    now: fixedNow,
  });
  const job = { id: 'send-email' as never };
  const definition = defineWebhook(
    () => Promise.resolve([enqueueJob(job)]),
    { id: 'stripe-payments', path: '/webhooks/stripe', verifier: 'memory' },
  );

  const result = await processor.process(webhookEvent(), definition);

  assertEquals(result.status, 'completed');
  assertEquals(result.actionsDispatched, 1);
  assertEquals(dispatched.length, 1);
  assertEquals(idempotency.completed.length, 1);
});

Deno.test('TriggerProcessor rejects duplicate idempotency claims', async () => {
  const processor = new TriggerProcessor({
    idempotency: new MemoryIdempotency(false),
    dlq: new MemoryDlq(),
    now: fixedNow,
  });
  const definition = defineWebhook(
    () => Promise.resolve([]),
    { id: 'stripe-payments', path: '/webhooks/stripe', verifier: 'memory' },
  );

  await assertRejects(
    () => processor.process(webhookEvent(), definition),
    TriggerDeduplicatedError,
  );
});

Deno.test('TriggerProcessor moves exhausted retry failures to DLQ', async () => {
  const dlq = new MemoryDlq();
  const processor = new TriggerProcessor({
    idempotency: new MemoryIdempotency(),
    dlq,
    now: fixedNow,
  });
  const definition = {
    ...defineWebhook(
      async () => {
        await Promise.resolve();
        throw TriggersError.nonRetryable('boom');
      },
      { id: 'stripe-payments', path: '/webhooks/stripe', verifier: 'memory' },
    ),
    retry: {
      maxAttempts: 1,
      initialDelayMs: 1,
      maxDelayMs: 1,
      backoffMultiplier: 1,
      jitter: false,
    },
  };

  const result = await processor.process(webhookEvent(), definition);

  assertEquals(result.status, 'dlq');
  assertEquals(dlq.entries.length, 1);
  assertEquals(dlq.entries[0].attempts, 1);
});

Deno.test('TriggerProcessor applies jitter to retry delay', async () => {
  let attempts = 0;
  const processor = new TriggerProcessor({
    idempotency: new MemoryIdempotency(),
    dlq: new MemoryDlq(),
    now: fixedNow,
    random: () => 0,
  });
  const definition = {
    ...defineWebhook(
      async () => {
        await Promise.resolve();
        attempts += 1;
        if (attempts === 1) {
          throw TriggersError.retryable('try again');
        }
        return [];
      },
      { id: 'stripe-payments', path: '/webhooks/stripe', verifier: 'memory' },
    ),
    retry: {
      maxAttempts: 2,
      initialDelayMs: 5_000,
      maxDelayMs: 5_000,
      backoffMultiplier: 1,
      jitter: true,
    },
  };

  const startedAt = performance.now();
  const result = await processor.process(webhookEvent(), definition);

  assertEquals(result.status, 'completed');
  assertEquals(attempts, 2);
  assertEquals(performance.now() - startedAt < 100, true);
});

Deno.test('TriggerProcessor rejects reserved trigger kinds', async () => {
  const processor = new TriggerProcessor({
    idempotency: new MemoryIdempotency(),
    dlq: new MemoryDlq(),
    now: fixedNow,
  });
  const definition = {
    id: 'manual-test' as TriggerId<'manual-test'>,
    kind: 'manual' as const,
    durability: 't1' as const,
    auditRequired: true,
    handler: () => Promise.resolve([]),
  };

  const error = await assertRejects(
    () => processor.process(webhookEvent(), definition),
    TriggerKindNotImplementedError,
  );
  assertInstanceOf(error, TriggerKindNotImplementedError);
});

Deno.test('TriggerProcessor queues burst traffic up to concurrency limit without dropping events', async () => {
  await using kv = new MemoryKvAdapter();
  let active = 0;
  let maxActive = 0;
  let handled = 0;
  const dlq = new MemoryDlq();
  const definition = defineWebhook(
    async () => {
      active += 1;
      maxActive = Math.max(maxActive, active);
      await new Promise((resolve) => setTimeout(resolve, 10));
      active -= 1;
      handled += 1;
      return [];
    },
    { id: 'burst-orders', path: '/webhooks/orders', verifier: 'memory', concurrency: { limit: 4 } },
  );
  const processor = new TriggerProcessor({
    idempotency: new KvTriggerIdempotencyStore({ kv }),
    dlq,
  });
  try {
    const results = await Promise.all(
      Array.from({ length: 24 }, (_, index) =>
        processor.process(
          webhookEvent({
            id: `evt_burst_${index}` as TriggerEventId,
            triggerId: 'burst-orders' as TriggerId,
            idempotencyKey: `burst-${index}`,
          }),
          definition,
        )),
    );
    assertEquals(handled, 24);
    assertEquals(maxActive <= 4, true);
    assertEquals(maxActive > 1, true);
    assertEquals(results.every((result) => result.status === 'completed'), true);
    assertEquals(dlq.entries.length, 0);
  } finally {
    await processor.stop();
  }
});

Deno.test('TriggerProcessor renews active idempotency leases while a handler runs past lease TTL', async () => {
  await using kv = new MemoryKvAdapter();
  const idempotency = new KvTriggerIdempotencyStore({ kv, activeTtlMs: 120 });
  const peerIdempotency = new KvTriggerIdempotencyStore({ kv, activeTtlMs: 120 });
  const processor = new TriggerProcessor({
    idempotency,
    dlq: new MemoryDlq(),
    leaseRenewalIntervalMs: 30,
  });
  let duplicateCheckClaimed: boolean | undefined;
  const event = webhookEvent({ idempotencyKey: 'long-handler-1' });
  const definition = defineWebhook(
    async () => {
      await new Promise((resolve) => setTimeout(resolve, 200));
      duplicateCheckClaimed = (await peerIdempotency.resolveKey({ event })).claimed;
      return [];
    },
    { id: 'stripe-payments', path: '/webhooks/stripe', verifier: 'memory' },
  );
  try {
    const result = await processor.process(event, definition);
    assertEquals(result.status, 'completed');
    assertEquals(duplicateCheckClaimed, false);
  } finally {
    await processor.stop();
  }
});

Deno.test('TriggerProcessor keeps renewing active leases during stop() drain so peers cannot double-run', async () => {
  await using kv = new MemoryKvAdapter();
  const idempotency = new KvTriggerIdempotencyStore({ kv, activeTtlMs: 120 });
  const peerIdempotency = new KvTriggerIdempotencyStore({ kv, activeTtlMs: 120 });
  const processor = new TriggerProcessor({
    idempotency,
    dlq: new MemoryDlq(),
    leaseRenewalIntervalMs: 30,
  });
  const started = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const event = webhookEvent({ idempotencyKey: 'drain-renew-1' });
  const definition = defineWebhook(
    async () => {
      started.resolve();
      await release.promise;
      return [];
    },
    { id: 'stripe-payments', path: '/webhooks/stripe', verifier: 'memory' },
  );

  const running = processor.process(event, definition);
  await started.promise;
  const stopping = processor.stop();
  // Wait longer than activeTtlMs while stop() is actively draining the handler.
  await new Promise((resolve) => setTimeout(resolve, 210));
  const peerClaimedDuringDrain = (await peerIdempotency.resolveKey({ event })).claimed;
  release.resolve();
  const result = await running;
  await stopping;

  assertEquals(result.status, 'completed');
  assertEquals(peerClaimedDuringDrain, false);
});

Deno.test('TriggerProcessor continues renewing leases after a transient renew() rejection', async () => {
  let renewAttempts = 0;
  let leaseExpiresAt = Date.now() + 120;
  const idempotency: TriggerIdempotencyPort = {
    activeClaimTtlMs: 120,
    resolveKey(input) {
      if (Date.now() < leaseExpiresAt && renewAttempts > 0) {
        return Promise.resolve({
          claimed: false,
          key: input.event.idempotencyKey ?? 'k',
          source: 'caller',
          alreadyCompleted: false,
        });
      }
      leaseExpiresAt = Date.now() + 120;
      return Promise.resolve({
        claimed: true,
        key: input.event.idempotencyKey ?? 'k',
        source: 'caller',
      });
    },
    renew() {
      renewAttempts += 1;
      if (renewAttempts === 1) {
        return Promise.reject(new Error('transient-store-hiccup'));
      }
      leaseExpiresAt = Date.now() + 120;
      return Promise.resolve(true);
    },
    markCompleted: () => Promise.resolve(),
    release: () => Promise.resolve(),
  };

  const processor = new TriggerProcessor({
    idempotency,
    dlq: new MemoryDlq(),
    leaseRenewalIntervalMs: 30,
  });
  const event = webhookEvent({ idempotencyKey: 'transient-renew-1' });
  const definition = defineWebhook(
    async () => {
      await new Promise((resolve) => setTimeout(resolve, 180));
      return [];
    },
    { id: 'stripe-payments', path: '/webhooks/stripe', verifier: 'memory' },
  );

  try {
    const result = await processor.process(event, definition);
    assertEquals(result.status, 'completed');
    assertEquals(renewAttempts >= 3, true);
    assertEquals(Date.now() < leaseExpiresAt, true);
  } finally {
    await processor.stop();
  }
});

Deno.test('TriggerProcessor does not emit trigger:started for deduplicated events and preserves dlq terminalStatus', async () => {
  await using kv = new MemoryKvAdapter();
  const idempotency = new KvTriggerIdempotencyStore({ kv });
  const published: string[] = [];
  const processor = new TriggerProcessor({
    idempotency,
    dlq: new MemoryDlq(),
    eventSubscription: {
      publish: (msg) => {
        published.push(msg.type);
        return Promise.resolve();
      },
      subscribe: () => (async function* () {})(),
    },
  });
  const event = webhookEvent({ idempotencyKey: 'dlq-status-1' });
  const definition = defineWebhook(
    () => Promise.reject(TriggersError.nonRetryable('permanent failure')),
    { id: 'stripe-payments', path: '/webhooks/stripe', verifier: 'memory' },
  );

  try {
    const first = await processor.process(event, definition);
    assertEquals(first.status, 'dlq');
    assertEquals(published, ['trigger:started']);

    let duplicateError: unknown;
    try {
      await processor.process(event, definition);
    } catch (error) {
      duplicateError = error;
    }
    assertEquals(duplicateError instanceof TriggerDeduplicatedError, true);
    const dedup = duplicateError as TriggerDeduplicatedError;
    assertEquals(dedup.alreadyCompleted, true);
    assertEquals(dedup.terminalStatus, 'dlq');
    // Deduplicated call must not publish a second trigger:started event.
    assertEquals(published, ['trigger:started']);
  } finally {
    await processor.stop();
  }
});

Deno.test('TriggerProcessor bounds data errors at maxAttempts and gives outages and unknown DbErrors all attempts', async () => {
  const processor = new TriggerProcessor({
    idempotency: new MemoryIdempotency(),
    dlq: new MemoryDlq(),
  });
  const retryPolicy = {
    maxAttempts: 3,
    initialDelayMs: 1,
    maxDelayMs: 1,
    backoffMultiplier: 1,
    jitter: false,
  };

  let outageAttempts = 0;
  const outageDef = defineWebhook(
    () => {
      outageAttempts += 1;
      if (outageAttempts < 3) {
        return Promise.reject(
          Object.assign(new Error('db.connection.unavailable'), {
            name: 'DbError',
            code: 'db.connection.unavailable',
            retryable: true,
          }),
        );
      }
      return Promise.resolve([]);
    },
    { id: 'db-outage', path: '/webhooks/outage', verifier: 'memory', retry: retryPolicy },
  );

  let unknownAttempts = 0;
  const unknownDef = defineWebhook(
    () => {
      unknownAttempts += 1;
      if (unknownAttempts < 3) {
        return Promise.reject(
          Object.assign(new Error('db.query.failed'), {
            name: 'DbError',
            code: 'db.query.failed',
            retryable: false,
          }),
        );
      }
      return Promise.resolve([]);
    },
    { id: 'db-unknown', path: '/webhooks/unknown', verifier: 'memory', retry: retryPolicy },
  );

  let dataAttempts = 0;
  const dataDef = defineWebhook(
    () => {
      dataAttempts += 1;
      return Promise.reject(
        Object.assign(new Error('db.query.invalid_input'), {
          name: 'DbError',
          code: 'db.query.invalid_input',
          retryable: false,
        }),
      );
    },
    { id: 'db-data', path: '/webhooks/data', verifier: 'memory', retry: retryPolicy },
  );

  try {
    const recovered = await processor.process(
      webhookEvent({ idempotencyKey: 'db-outage-1', triggerId: 'db-outage' as TriggerId }),
      outageDef,
    );
    assertEquals(recovered.status, 'completed');
    assertEquals(outageAttempts, 3);

    const recoveredUnknown = await processor.process(
      webhookEvent({ idempotencyKey: 'db-unknown-1', triggerId: 'db-unknown' as TriggerId }),
      unknownDef,
    );
    assertEquals(recoveredUnknown.status, 'completed');
    assertEquals(unknownAttempts, 3);

    const terminal = await processor.process(
      webhookEvent({ idempotencyKey: 'db-data-1', triggerId: 'db-data' as TriggerId }),
      dataDef,
    );
    assertEquals(terminal.status, 'dlq');
    assertEquals(dataAttempts, 3);
  } finally {
    await processor.stop();
  }
});

class MemoryIdempotency implements TriggerIdempotencyPort {
  readonly completed: string[] = [];
  readonly released: string[] = [];
  readonly #claim: boolean;

  constructor(claim = true) {
    this.#claim = claim;
  }

  resolveKey(input: TriggerIdempotencyKeyInput): Promise<TriggerIdempotencyClaim> {
    return Promise.resolve({
      claimed: this.#claim,
      key: input.event.idempotencyKey ?? 'payload-hash',
      source: input.event.idempotencyKey ? 'caller' : 'payload-hash',
    });
  }

  markCompleted(key: string, _ttlMs: number): Promise<void> {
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

function webhookEvent(overrides: Partial<TriggerEvent<'webhook'>> = {}): TriggerEvent<'webhook'> {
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
    ...overrides,
  };
}

function fixedNow(): Date {
  return new Date('2026-05-17T00:00:00.000Z');
}
