import { assertEquals, assertThrows } from '@std/assert';
import { TriggersError } from '../domain/mod.ts';
import { defineFileWatch, defineScheduledTrigger, defineWebhook } from './mod.ts';

Deno.test('trigger builders preserve optional name and enabled fields', () => {
  const webhook = defineWebhook(() => Promise.resolve([]), {
    id: 'webhook-orders',
    path: '/orders',
    verifier: 'memory',
    name: 'Orders Webhook',
    enabled: false,
  });
  const scheduled = defineScheduledTrigger(() => Promise.resolve([]), {
    id: 'scheduled-orders',
    cron: '0 * * * *',
    name: 'Orders Schedule',
    enabled: true,
  });
  const fileWatch = defineFileWatch(() => Promise.resolve([]), {
    id: 'file-orders',
    paths: ['/var/orders'],
    patterns: ['*.json'],
    on: ['create'],
    name: 'Orders File Watch',
    enabled: false,
  });

  assertEquals(webhook.name, 'Orders Webhook');
  assertEquals(webhook.enabled, false);
  assertEquals(scheduled.name, 'Orders Schedule');
  assertEquals(scheduled.enabled, true);
  assertEquals(fileWatch.name, 'Orders File Watch');
  assertEquals(fileWatch.enabled, false);
  assertEquals(Object.isFrozen(webhook), true);
  assertEquals(Object.isFrozen(scheduled), true);
  assertEquals(Object.isFrozen(fileWatch), true);
});

Deno.test('trigger builders preserve concurrency, retry, circuitBreaker, and deduplication policies', () => {
  const webhook = defineWebhook(() => Promise.resolve([]), {
    id: 'webhook-burst',
    path: '/burst',
    verifier: 'memory',
    concurrency: { limit: 24 },
    retry: {
      maxAttempts: 5,
      initialDelayMs: 50,
      maxDelayMs: 500,
      backoffMultiplier: 2,
      jitter: false,
    },
    circuitBreaker: {
      failureThreshold: 3,
      cooldownMs: 1_000,
      probeIntervalMs: 500,
    },
    deduplication: {
      ttlMs: 30_000,
      payloadHashFallback: true,
    },
  });

  assertEquals(webhook.concurrency?.limit, 24);
  assertEquals(webhook.retry?.maxAttempts, 5);
  assertEquals(webhook.circuitBreaker?.failureThreshold, 3);
  assertEquals(webhook.deduplication?.ttlMs, 30_000);
  assertEquals(Object.isFrozen(webhook.concurrency), true);

  assertThrows(
    () =>
      defineWebhook(() => Promise.resolve([]), {
        id: 'invalid-concurrency',
        path: '/invalid',
        verifier: 'memory',
        concurrency: { limit: 0 },
      }),
    TriggersError,
    'positive integer',
  );
});
