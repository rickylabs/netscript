import { assertEquals } from '@std/assert';
import { delay } from '@std/async';
import { TracedQueue } from '@netscript/telemetry/instrumentation';
import { DenoKvAdapter } from '../adapters/deno-kv.adapter.ts';
import type { MessageEnvelope } from '../adapters/_envelope.ts';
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
