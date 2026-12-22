import { assertEquals, assertNotEquals } from 'jsr:@std/assert@^1';

import { MemoryKvAdapter } from '@netscript/kv';
import type { TriggerEvent, TriggerEventId, TriggerId } from '../domain/mod.ts';
import {
  KvTriggerDlqStore,
  KvTriggerEventStore,
  KvTriggerIdempotencyStore,
} from './kv-trigger-runtime-stores.ts';
import { MemoryTriggerIdempotencyStore } from '../testing/memory-trigger-idempotency-store.ts';

for (const adapter of ['kv', 'memory'] as const) {
  Deno.test(`${adapter} trigger payload fallback scopes identical payloads to the trigger`, async () => {
    await using kv = new MemoryKvAdapter();
    const store = adapter === 'kv'
      ? new KvTriggerIdempotencyStore({ kv })
      : new MemoryTriggerIdempotencyStore();
    const event = webhookEvent();
    const first = await store.resolveKey({ event });
    const other = await store.resolveKey({
      event: { ...event, triggerId: 'other-trigger' as TriggerId },
    });
    assertEquals(first.claimed, true);
    assertEquals(other.claimed, true);
    assertNotEquals(first.key, other.key);
    assertEquals(first.source, 'payload-hash');
    assertEquals((await store.resolveKey({ event })).claimed, false);
    await store.markCompleted(first.key, 60_000);
    assertEquals((await store.resolveKey({ event })).claimed, false);
  });
}

Deno.test('KV caller and header key precedence remains explicit', async () => {
  await using kv = new MemoryKvAdapter();
  const store = new KvTriggerIdempotencyStore({ kv });
  assertEquals(
    await store.resolveKey({
      event: webhookEvent({ idempotencyKey: 'caller-key' }),
      requestHeaders: { 'x-idempotency-key': 'header-key' },
    }),
    { key: 'caller-key', source: 'caller', claimed: true },
  );
  assertEquals(
    await store.resolveKey({
      event: webhookEvent(),
      requestHeaders: { 'x-idempotency-key': 'header-key', 'idempotency-key': 'other-header' },
    }),
    { key: 'header-key', source: 'request-header', claimed: true },
  );
});

Deno.test('KvTriggerEventStore persists, lists, updates, and loads events with MemoryKvAdapter', async () => {
  const kv = new MemoryKvAdapter();
  const store = new KvTriggerEventStore({ kv, prefix: prefix() });
  const event = webhookEvent();

  await store.save(event);
  await store.updateStatus(event.id, 'completed', { handler: 'ok' });

  const loaded = await store.load(event.id);
  assertEquals(loaded?.status, 'completed');
  assertEquals(loaded?.metadata, { handler: 'ok' });
  assertEquals((await store.list({ triggerId: event.triggerId })).length, 1);
  assertEquals(await store.list({ status: 'pending' }), []);
  await kv.close();
});

Deno.test('KvTriggerIdempotencyStore rejects duplicate active and completed claims with MemoryKvAdapter', async () => {
  const kv = new MemoryKvAdapter();
  const store = new KvTriggerIdempotencyStore({ kv, prefix: prefix() });
  const event = webhookEvent({ idempotencyKey: 'request-1' });

  const first = await store.resolveKey({ event });
  const duplicate = await store.resolveKey({ event });
  await store.markCompleted(first.key, 60_000);
  const completed = await store.resolveKey({ event });
  await store.release(first.key);

  assertEquals(first.claimed, true);
  assertEquals(duplicate.claimed, false);
  assertEquals(duplicate.alreadyCompleted, false);
  assertEquals(completed.claimed, false);
  assertEquals(completed.alreadyCompleted, true);
  await kv.close();
});

Deno.test('KvTriggerIdempotencyStore reclaims expired active leases and fences stale releases', async () => {
  await using kv = new MemoryKvAdapter();
  let currentTime = Date.parse('2026-06-20T10:00:00.000Z');
  const now = () => new Date(currentTime);
  const storePrefix = prefix();
  const firstHolder = new KvTriggerIdempotencyStore({
    kv,
    prefix: storePrefix,
    now,
    activeTtlMs: 1_000,
  });
  const secondHolder = new KvTriggerIdempotencyStore({
    kv,
    prefix: storePrefix,
    now,
    activeTtlMs: 1_000,
  });
  const event = webhookEvent({ idempotencyKey: 'lease-1' });

  const initial = await firstHolder.resolveKey({ event });
  assertEquals(initial.claimed, true);

  // Renew before expiry keeps the lease alive past the original deadline.
  currentTime += 600;
  assertEquals(await firstHolder.renew(initial.key), true);
  currentTime += 600;
  assertEquals((await secondHolder.resolveKey({ event })).claimed, false);

  // Once the lease expires without renewal, another holder atomically reclaims it.
  currentTime += 1_000;
  const reclaimed = await secondHolder.resolveKey({ event });
  assertEquals(reclaimed.claimed, true);

  // Stale holder's late release/renew/markCompleted must not disturb the new lease holder.
  assertEquals(await firstHolder.renew(initial.key), false);
  await firstHolder.release(initial.key);
  await firstHolder.markCompleted(initial.key, 60_000, 'completed');
  const stillHeld = await firstHolder.resolveKey({ event });
  assertEquals(stillHeld.claimed, false);
  assertEquals(stillHeld.alreadyCompleted, false);

  // New holder settling as 'dlq' persists terminalStatus across subsequent lookups.
  await secondHolder.markCompleted(reclaimed.key, 60_000, 'dlq');
  const settled = await firstHolder.resolveKey({ event });
  assertEquals(settled.claimed, false);
  assertEquals(settled.alreadyCompleted, true);
  assertEquals(settled.terminalStatus, 'dlq');
});

Deno.test('KvTriggerDlqStore enqueues, lists, filters, and replays entries with MemoryKvAdapter', async () => {
  const kv = new MemoryKvAdapter();
  const store = new KvTriggerDlqStore({
    kv,
    prefix: prefix(),
    now: () => new Date('2026-06-20T10:00:00.000Z'),
  });
  const event = webhookEvent();
  const entry = {
    id: event.id,
    triggerId: event.triggerId,
    event,
    reason: 'handler failed',
    failedAt: '2026-06-20T10:00:00.000Z',
    attempts: 3,
  };

  await store.enqueue(entry);

  assertEquals(await store.list({ triggerId: event.triggerId }), [entry]);
  assertEquals(await store.list({ since: new Date('2026-06-20T09:00:00.000Z') }), [entry]);

  await store.replay(event.id);

  assertEquals(await store.list(), []);
  await kv.close();
});

function prefix(): readonly ['test-triggers', string] {
  return ['test-triggers', crypto.randomUUID()];
}

function webhookEvent(
  overrides: Partial<TriggerEvent<'webhook'>> = {},
): TriggerEvent<'webhook'> {
  const now = '2026-06-20T10:00:00.000Z';
  return {
    id: 'evt_1' as TriggerEventId,
    triggerId: 'stripe-payments' as TriggerId,
    kind: 'webhook',
    status: 'pending',
    payload: {
      body: { ok: true },
      headers: {},
      method: 'POST',
      path: '/api/v1/webhooks/stripe-payments',
    },
    attempt: 0,
    detectedAt: now,
    updatedAt: now,
    ...overrides,
  };
}
