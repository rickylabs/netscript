import { assert, assertEquals, assertRejects } from '@std/assert';
import { CommandRelayError } from '@netscript/service/commands/relay';
import { defineJob, defineTask } from '../mod.ts';
import {
  type CommandJson,
  type CommandOutboxDelivery,
  createWorkerCommandClient,
  createWorkerCommandOutboxSink,
  type WorkerCommandTarget,
  type WorkerTriggerClient,
} from '../commands.ts';

const job = defineJob('send-invoice').entrypoint('job.ts').build();
const task = defineTask('archive-invoice').entrypoint('task.ts').build();
const targets = new Map<string, WorkerCommandTarget>([
  ['send', { kind: 'job', id: job.id }],
  ['archive', { kind: 'task', id: task.id }],
]);
const acceptedAt = '2026-01-02T03:04:05.678Z';
const trace = {
  traceparent: '00-' + 'a'.repeat(32) + '-' + 'b'.repeat(16) + '-01',
  tracestate: 'vendor=value',
};

function fixture(runId = '0b7c1f0e-6a68-4e2c-8a0a-0d5c1f7f2a11') {
  const requests: unknown[] = [];
  const signals: (AbortSignal | undefined)[] = [];
  const client: WorkerTriggerClient = {
    triggerJob(input, options) {
      requests.push(input);
      signals.push(options?.context.signal);
      return Promise.resolve({ jobId: input.id, triggered: true, runId, acceptedAt });
    },
    triggerTask(input, options) {
      requests.push(input);
      signals.push(options?.context.signal);
      return Promise.resolve({ taskId: input.id, triggered: true, runId, acceptedAt });
    },
  };
  const sink = createWorkerCommandOutboxSink({
    id: 'workers',
    targets,
    workers: createWorkerCommandClient(client),
  });
  return { requests, runId, signals, sink };
}

function delivery(topic: string, payload: CommandJson): CommandOutboxDelivery {
  return {
    id: 'message-1',
    destination: 'workers',
    topic,
    payload,
    dedupeKey: 'saga-step-1',
    correlationId: 'invoice-1',
    trace,
  };
}

Deno.test('the workers client gives the sink a receipt with the run id and a Date', async () => {
  const { requests, runId, signals, sink } = fixture();
  const { signal } = new AbortController();

  const receipts = [
    await sink.publish(delivery('send', { invoice: 1 }), signal),
    await sink.publish(delivery('archive', { invoice: 1 }), signal),
  ];

  const receipt = { identity: runId, acceptedAt: new Date(acceptedAt) };
  assertEquals(receipts, [receipt, receipt]);
  const metadata = { idempotencyKey: 'saga-step-1', correlationId: 'invoice-1', ...trace };
  assertEquals(requests, [
    { id: job.id, payload: { invoice: 1 }, ...metadata },
    { id: task.id, payload: { invoice: 1 }, ...metadata },
  ]);
  assertEquals(signals, [signal, signal]);
});

Deno.test('a command without payload triggers the job without payload', async () => {
  const { requests, sink } = fixture();
  await sink.publish(delivery('send', null));
  assert(!Object.hasOwn(Object(requests[0]), 'payload'));
});

Deno.test('a payload that is no object is refused before the workers service', async () => {
  const { requests, sink } = fixture();
  for (const topic of ['send', 'archive']) {
    for (const payload of ['text', 1, true, ['a']]) {
      const error = await assertRejects(
        () => sink.publish(delivery(topic, payload)),
        CommandRelayError,
      );
      assertEquals(error.failure, 'rejected');
    }
  }
  assertEquals(requests, []);
});

Deno.test('a workers service without a receipt does not settle the command', async () => {
  const withoutReceipt = {
    triggerJob: () => Promise.resolve({ jobId: job.id, triggered: true }),
    triggerTask: () => Promise.resolve({ taskId: task.id, triggered: true }),
  };
  const sink = createWorkerCommandOutboxSink({
    id: 'workers',
    targets,
    // @ts-expect-error A client whose answer has no run id is no workers client.
    workers: createWorkerCommandClient(withoutReceipt),
  });
  for (const topic of ['send', 'archive']) {
    const error = await assertRejects(
      () => sink.publish(delivery(topic, { invoice: 1 })),
      CommandRelayError,
    );
    assertEquals(error.failure, 'invalid_response');
  }
});
