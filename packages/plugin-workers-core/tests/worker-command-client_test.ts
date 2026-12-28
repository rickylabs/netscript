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

/** Publish a job and a task command with a client that answers both the same way. */
async function failures(answer: () => Promise<unknown>): Promise<CommandRelayError[]> {
  const client = {
    triggerJob: async () => Object.assign({ jobId: job.id }, await answer()),
    triggerTask: async () => Object.assign({ taskId: task.id }, await answer()),
  };
  const sink = createWorkerCommandOutboxSink({
    id: 'workers',
    targets,
    // The cast stands for a service that breaks its contract.
    workers: createWorkerCommandClient(client as unknown as WorkerTriggerClient),
  });
  return await Promise.all(
    ['send', 'archive'].map((topic) =>
      assertRejects(() => sink.publish(delivery(topic, { invoice: 1 })), CommandRelayError)
    ),
  );
}

Deno.test('only a complete receipt settles the command', async () => {
  const receipt = { triggered: true, runId: 'run-1', acceptedAt };
  const answers = [
    { ...receipt, triggered: false },
    { ...receipt, triggered: undefined },
    { ...receipt, triggered: 'true' },
    { ...receipt, runId: undefined },
    { ...receipt, runId: '' },
    ...[undefined, null, 0, '', '1', 'soon', '2026-13-45T00:00:00Z'].map((at) => ({
      ...receipt,
      acceptedAt: at,
    })),
  ];
  for (const answer of answers) {
    const [first, second] = await failures(() => Promise.resolve(answer));
    assertEquals(
      [first.failure, second.failure],
      ['invalid_response', 'invalid_response'],
      JSON.stringify(answer),
    );
  }
});

Deno.test('a client that passes the answer on cannot settle a refused trigger', async () => {
  const receipt = { runId: 'run-1', acceptedAt: new Date(acceptedAt), triggered: false };
  const sink = createWorkerCommandOutboxSink({
    id: 'workers',
    targets,
    workers: {
      triggerJob: ({ jobId }) => Promise.resolve({ ...receipt, jobId }),
      triggerTask: ({ taskId }) => Promise.resolve({ ...receipt, taskId }),
    },
  });
  for (const topic of targets.keys()) {
    const error = await assertRejects(() => sink.publish(delivery(topic, {})), CommandRelayError);
    assertEquals(error.failure, 'invalid_response');
  }
});

Deno.test('an error of the workers service is a failure only when it is certain', async () => {
  const secret = 'postgres://internal-host refused invoice 1';
  const httpError = (fields: object) => Object.assign(new Error(secret), fields);
  const declared = { defined: true, code: 'SERVICE_UNAVAILABLE' };
  const cases: readonly (readonly [unknown, string])[] = [
    [httpError({ status: 400 }), 'rejected'],
    [httpError({ status: 422 }), 'rejected'],
    [httpError({ code: 'VALIDATION_ERROR' }), 'rejected'],
    [httpError({ status: 401 }), 'misconfigured'],
    [httpError({ status: 403 }), 'misconfigured'],
    [httpError({ response: { status: 403 } }), 'misconfigured'],
    [httpError({ status: 404 }), 'unavailable'],
    [httpError({ status: 429 }), 'unavailable'],
    [httpError({ ...declared, status: 503 }), 'unavailable'],
    [httpError(declared), 'unavailable'],
    // A proxy can answer after the workers API took the command.
    [httpError({ status: 503 }), 'timeout'],
    [httpError({ code: 'SERVICE_UNAVAILABLE', defined: false }), 'timeout'],
    [httpError({ status: 500 }), 'timeout'],
    [httpError({ status: 502 }), 'timeout'],
    [httpError({ status: 504 }), 'timeout'],
    [httpError({ status: 408 }), 'timeout'],
    [new TypeError(secret), 'timeout'],
    [new DOMException(secret, 'TimeoutError'), 'timeout'],
    [secret, 'timeout'],
  ];
  for (const [thrown, failure] of cases) {
    for (const error of await failures(() => Promise.reject(thrown))) {
      assertEquals(error.failure, failure, Deno.inspect(thrown));
      assertEquals(error.cause, undefined);
      assert(!Deno.inspect(error).includes(secret));
    }
  }
});

Deno.test('the client refuses an incomplete receipt without a sink too', async () => {
  const receipt = { jobId: job.id, triggered: true, runId: 'run-1', acceptedAt };
  for (
    const part of [
      { runId: '' },
      { runId: ' ' },
      { acceptedAt: '2026-01-01T99:00:00Z' },
      { acceptedAt: '2026-01-01T12:00:00' },
    ]
  ) {
    const workers = createWorkerCommandClient({
      triggerJob: () => Promise.resolve({ ...receipt, ...part }),
      triggerTask: () => Promise.reject(new Error('not used')),
    });
    const { dedupeKey: idempotencyKey, correlationId } = delivery('send', null);
    const error = await assertRejects(
      () =>
        workers.triggerJob({
          jobId: job.id,
          payload: null,
          idempotencyKey,
          correlationId,
          ...trace,
        }),
      CommandRelayError,
    );
    assertEquals(error.failure, 'invalid_response');
  }
});
