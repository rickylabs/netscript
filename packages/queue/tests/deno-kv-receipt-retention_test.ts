import { assertEquals } from '@std/assert';
import { delay } from '@std/async';
import { TracedQueue } from '@netscript/telemetry/instrumentation';
import { DenoKvAdapter } from '../adapters/deno-kv.adapter.ts';
import { PostgresAdapter, type PostgresQueueClient } from '../adapters/postgres.adapter.ts';
import { RedisAdapter } from '../adapters/redis.adapter.ts';
import type { RedisLeases } from '../adapters/_redis-lease.ts';
import { RedisListener } from '../adapters/_redis-listener.ts';
import type { RedisLease } from '../adapters/_redis-lease-state.ts';
import { createEnvelope, type MessageEnvelope } from '../adapters/_envelope.ts';
import { QueueReceiptRetainedError } from '../ports/errors.ts';

async function withTempKvPath(run: (path: string) => Promise<void>): Promise<void> {
  const dir = await Deno.makeTempDir({ prefix: 'queue-kv-retain-receipt-' });
  try {
    await run(`${dir}/kv.sqlite`);
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
}

async function until(
  condition: () => boolean | Promise<boolean>,
  timeoutMs = 5_000,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!(await condition())) {
    if (Date.now() > deadline) throw new Error('Condition did not hold before the deadline.');
    await delay(10);
  }
}

function extractEnvelope(value: unknown): MessageEnvelope<unknown> | undefined {
  if (typeof value !== 'object' || value === null) return undefined;
  const candidate = '__fedify_payload__' in value
    ? (value as { __fedify_payload__?: unknown }).__fedify_payload__
    : value;
  if (typeof candidate === 'object' && candidate !== null && 'deliveryCount' in candidate) {
    return candidate as MessageEnvelope<unknown>;
  }
  return undefined;
}

Deno.test('DenoKvAdapter and TracedQueue retain native receipt on QueueReceiptRetainedError with zero counted requeues', async () => {
  await withTempKvPath(async (path) => {
    const rawKv = await Deno.openKv(path);
    const enqueuedDeliveryCounts: number[] = [];
    const proxiedKv = new Proxy(rawKv, {
      get(target, prop, receiver) {
        if (prop === 'enqueue') {
          return (value: unknown, options?: { delay?: number }) => {
            const env = extractEnvelope(value);
            if (env) enqueuedDeliveryCounts.push(env.deliveryCount);
            return target.enqueue(value, options);
          };
        }
        const member = Reflect.get(target, prop, receiver);
        return typeof member === 'function' ? member.bind(target) : member;
      },
    });

    const adapter = DenoKvAdapter.withKv<string>(proxiedKv, 'retain-receipt');
    const queue = new TracedQueue(adapter, { queueName: 'retain-receipt' });
    const observedDeliveries: number[] = [];
    const observedIds = new Set<string>();
    const controller = new AbortController();

    const listening = queue.listen(
      (_message, ctx) => {
        observedDeliveries.push(ctx.deliveryCount);
        observedIds.add(ctx.messageId);
        if (observedDeliveries.length === 1) {
          return Promise.reject(new QueueReceiptRetainedError('quarantine write refused'));
        }
        return Promise.resolve();
      },
      { concurrency: 1, signal: controller.signal },
    );

    try {
      await queue.enqueue('settlement-work');
      await until(() => observedDeliveries.length >= 2, 10_000);
      await delay(150);
      assertEquals(
        enqueuedDeliveryCounts,
        [0],
        'QueueReceiptRetainedError must never issue a counted requeue enqueue',
      );
      assertEquals(
        observedDeliveries,
        [1, 1],
        'native Deno KV redelivery must retain original deliveryCount without charging an attempt',
      );
      assertEquals(observedIds.size, 1);
    } finally {
      controller.abort();
      await listening;
      await queue.stop();
      rawKv.close();
    }
  });
});

Deno.test('DenoKvAdapter recovers from native backoffSchedule exhaustion via keysIfUndelivered without dropping the receipt', async () => {
  await withTempKvPath(async (path) => {
    const rawKv = await Deno.openKv(path);
    const proxiedKv = new Proxy(rawKv, {
      get(target, prop, receiver) {
        if (prop === 'enqueue') {
          return (value: unknown, options?: Record<string, unknown>) =>
            target.enqueue(value, { ...options, backoffSchedule: [15] });
        }
        if (prop === 'atomic') {
          return () => {
            const atomic = target.atomic();
            return new Proxy(atomic, {
              get(aTarget, aProp, aReceiver) {
                if (aProp === 'enqueue') {
                  return (value: unknown, options?: Record<string, unknown>) => {
                    aTarget.enqueue(value, { ...options, backoffSchedule: [15] });
                    return aReceiver;
                  };
                }
                const member = Reflect.get(aTarget, aProp, aReceiver);
                return typeof member === 'function' ? member.bind(aTarget) : member;
              },
            });
          };
        }
        const member = Reflect.get(target, prop, receiver);
        return typeof member === 'function' ? member.bind(target) : member;
      },
    });

    const adapter = DenoKvAdapter.withKv<string>(proxiedKv, 'exhaust-recover');
    const observedDeliveries: number[] = [];
    const controller = new AbortController();

    const listening = adapter.listen(
      (_message, ctx) => {
        observedDeliveries.push(ctx.deliveryCount);
        // Reject through initial delivery + 1 native retry (exhausting backoffSchedule: [15]).
        if (observedDeliveries.length <= 2) {
          return Promise.reject(new QueueReceiptRetainedError('outage beyond native retries'));
        }
        return Promise.resolve();
      },
      { concurrency: 1, signal: controller.signal },
    );

    try {
      await adapter.enqueue('survives-exhaustion');
      await until(() => observedDeliveries.length >= 3, 10_000);
      assertEquals(observedDeliveries, [1, 1, 1]);
    } finally {
      controller.abort();
      await listening;
      await adapter.stop();
      rawKv.close();
    }
  });
});

Deno.test('PostgresAdapter keeps listener alive across QueueReceiptRetainedError uncounted refunds', async () => {
  interface Row {
    messageId: string;
    payload: unknown;
    headers: Record<string, string>;
    deliveryCount: number;
    enqueuedAt: Date;
    locked: boolean;
  }
  const rows = new Map<string, Row>();
  const client: PostgresQueueClient = {
    query<R extends Record<string, unknown>>(text: string, values: readonly unknown[] = []) {
      const sql = text.replace(/\s+/g, ' ').trim();
      if (sql.startsWith('CREATE ')) return Promise.resolve({ rows: [] });
      if (sql.startsWith('INSERT INTO')) {
        rows.set(String(values[1]), {
          messageId: String(values[1]),
          payload: JSON.parse(String(values[2])),
          headers: JSON.parse(String(values[3])) as Record<string, string>,
          deliveryCount: Number(values[4]),
          enqueuedAt: new Date(String(values[5])),
          locked: false,
        });
        return Promise.resolve({ rows: [] });
      }
      if (sql.startsWith('UPDATE') && sql.includes('RETURNING message_id')) {
        const next = [...rows.values()].find((r) => !r.locked);
        if (!next) return Promise.resolve({ rows: [] });
        next.locked = true;
        next.deliveryCount += 1;
        return Promise.resolve({
          rows: [{
            message_id: next.messageId,
            payload: next.payload,
            headers: next.headers,
            delivery_count: next.deliveryCount,
            locked_by: String(values[1]),
            enqueued_at: next.enqueuedAt,
          } as unknown as R],
        });
      }
      if (sql.startsWith('UPDATE') && sql.includes('SET locked_at = NULL')) {
        const row = rows.get(String(values[1]));
        if (row) {
          row.locked = false;
          if (values[4] === true) row.deliveryCount = Math.max(0, row.deliveryCount - 1);
        }
        return Promise.resolve({ rows: [] });
      }
      if (sql.startsWith('DELETE FROM')) {
        rows.delete(String(values[1]));
        return Promise.resolve({ rows: [] });
      }
      throw new Error(`Unexpected SQL: ${sql}`);
    },
  };

  const adapter = new PostgresAdapter<string>({ client, queueName: 'pg-retain', pollInterval: 10 });
  const observedDeliveries: number[] = [];
  const controller = new AbortController();
  await adapter.enqueue('pg-work');

  const listening = adapter.listen(
    (_message, ctx) => {
      observedDeliveries.push(ctx.deliveryCount);
      if (observedDeliveries.length <= 3) {
        return Promise.reject(new QueueReceiptRetainedError('kv write fault'));
      }
      controller.abort();
      return Promise.resolve();
    },
    { signal: controller.signal },
  );

  await listening;
  assertEquals(observedDeliveries, [1, 1, 1, 1]);
  assertEquals(rows.size, 0);
});

Deno.test('RedisAdapter keeps RedisListener alive across QueueReceiptRetainedError uncounted refunds', async () => {
  const adapter = new RedisAdapter<string>('redis://127.0.0.1:0', 'redis-retain');
  const pending: MessageEnvelope<string>[] = [createEnvelope('redis-work')];
  const settleCalls: Array<{ requeue?: boolean; preserveDeliveryCount?: boolean } | undefined> = [];
  const fakeLeases = {
    ready: () => Promise.resolve(),
    claim: () => {
      const next = pending.shift();
      if (!next) return Promise.resolve(null);
      return Promise.resolve({
        envelope: { ...next, deliveryCount: next.deliveryCount + 1 },
        receipt: 'r-1',
        raw: JSON.stringify(next),
      } as unknown as RedisLease<string>);
    },
    settle: (
      claim: RedisLease<string>,
      options?: { requeue?: boolean; preserveDeliveryCount?: boolean },
    ) => {
      settleCalls.push(options);
      if (options?.requeue) {
        pending.push({
          ...claim.envelope,
          deliveryCount: options.preserveDeliveryCount
            ? claim.envelope.deliveryCount - 1
            : claim.envelope.deliveryCount,
        });
      }
      return Promise.resolve();
    },
    extend: () => Promise.resolve(true),
    stop: () => {},
  } as unknown as RedisLeases<string>;

  const handleEncodedMessage = (
    adapter as unknown as {
      handleEncodedMessage: (
        claim: RedisLease<string>,
        handler: (msg: string, ctx: { deliveryCount: number }) => Promise<void>,
        leases: RedisLeases<string>,
        signal?: AbortSignal,
      ) => Promise<void>;
    }
  ).handleEncodedMessage.bind(adapter);

  const observedDeliveries: number[] = [];
  const listener: RedisListener<string> = new RedisListener<string>(
    fakeLeases,
    { concurrency: 1, pollIntervalMs: 10, delayedPollIntervalMs: 1_000, drainTimeout: 5_000 },
    (claim, signal) =>
      handleEncodedMessage(
        claim,
        (_msg, ctx) => {
          observedDeliveries.push(ctx.deliveryCount);
          if (observedDeliveries.length <= 2) {
            return Promise.reject(new QueueReceiptRetainedError('kv write fault'));
          }
          listener.stop();
          return Promise.resolve();
        },
        fakeLeases,
        signal,
      ),
  );

  await listener.run(() => {});
  assertEquals(observedDeliveries, [1, 1, 1]);
  assertEquals(settleCalls, [
    { requeue: true, preserveDeliveryCount: true },
    { requeue: true, preserveDeliveryCount: true },
    undefined,
  ]);
});
