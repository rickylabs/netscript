/** Triggers through the real router, the queue on Deno KV and the real Worker. @module */
import { assert, assertEquals, assertNotEquals } from '@std/assert';
import { delay } from '@std/async';
import { DenoKvAdapter } from '@netscript/kv';
import { createPluginService } from '@netscript/plugin/service';
import type { JobContext, JobResult } from '@netscript/plugin-workers-core/runtime';
import { KvJobRegistry, KvTaskRegistry } from '@netscript/plugin-workers-core/registry';
import { KvExecutionState } from '@netscript/plugin-workers-core/state';
import { KvWorkerIdempotencyStore } from '@netscript/plugin-workers-core/stores';
import { KvDeadLetterStore } from '@netscript/queue/adapters/kv-dead-letter-store';
import { Worker } from '../../../worker/worker.ts';
import { router } from '../router.ts';
import {
  getJobQueue,
  getTaskQueue,
  type WorkersServiceRuntime,
} from '../routers/router-context.ts';

const KV_PATH_KEY = 'services__kv__sqlite__0';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

interface Receipt {
  readonly jobId?: string;
  readonly taskId?: string;
  readonly triggered: boolean;
  readonly runId: string;
  readonly acceptedAt: string;
}

Deno.test({
  name: 'workers API triggers: receipt, idempotency key and the run a worker records',
  // The router keeps its queues open for the life of the service process.
  sanitizeOps: false,
  sanitizeResources: false,
  async fn(t) {
    const previousPath = Deno.env.get(KV_PATH_KEY);
    // The router and the worker share each queue object, so that memory is enough.
    Deno.env.set(KV_PATH_KEY, ':memory:');
    const native = await Deno.openKv(':memory:');
    const kv = new DenoKvAdapter(native);
    let confirmations = true;
    const loseConfirmation = (value: unknown) => {
      if (!confirmations && Reflect.get(Object(value), 'enqueued')) {
        throw new Error('confirmation lost');
      }
    };
    const runtime: WorkersServiceRuntime = {
      executionState: new KvExecutionState({ kv }),
      jobRegistry: new KvJobRegistry({ kv }),
      taskRegistry: new KvTaskRegistry({ kv }),
      idempotency: new KvWorkerIdempotencyStore({
        kv: {
          get: (key) => kv.get(key),
          has: (key) => kv.has(key),
          delete: (key) => kv.delete(key),
          set: (key, value, options) => {
            loseConfirmation(value);
            return kv.set(key, value, options);
          },
          atomic: (checks, mutations) => {
            for (const mutation of mutations) {
              if (mutation.type === 'set') loseConfirmation(mutation.value);
            }
            return kv.atomic(checks, mutations);
          },
        },
      }),
    };
    const app = createPluginService(router, {
      auth: { public: true, reason: 'Fixture for the trigger routes' },
      name: 'workers',
      version: '1.0.0',
      context: () => ({ workers: runtime }),
    }).build();

    const jobRuns: unknown[] = [];
    const taskRuns: unknown[] = [];
    const job = await runtime.jobRegistry.registerJob({
      id: 'send-invoice',
      name: 'Send invoice',
      entrypoint: './send.ts',
      maxRetries: 0,
    });
    const task = await runtime.taskRegistry.registerTask({
      id: 'archive-invoice',
      name: 'Archive invoice',
      type: 'deno',
      entrypoint: './archive.ts',
      maxRetries: 0,
    });
    const runJob = ({ payload }: JobContext): JobResult => {
      jobRuns.push(payload);
      return Reflect.get(Object(payload), 'fail')
        ? { success: false, error: 'refused' }
        : { success: true };
    };

    const startWorker = () => {
      const worker = new Worker({
        workerId: 'trigger-test',
        queue: getJobQueue(),
        taskQueue: getTaskQueue(),
        registry: {
          get: async (id) => {
            const registered = await runtime.jobRegistry.get(id);
            return registered && { ...registered, handler: runJob };
          },
        },
        taskRegistry: runtime.taskRegistry,
        executionState: new KvExecutionState({ kv, workerId: 'trigger-test' }),
        taskExecutor: {
          execute: (_task, { env }) => {
            const payload = JSON.parse(Reflect.get(Object(env), 'TASK_PAYLOAD'));
            taskRuns.push(payload);
            return Promise.resolve({ success: !payload.fail, duration: 1 });
          },
        },
        idempotency: runtime.idempotency,
        deadLetters: new KvDeadLetterStore({ queueName: 'job-failures', denoKv: native }),
      });
      const running = worker.start();
      return { stop: async () => (await worker.stop(), await running) };
    };

    const call = async (path: string, body?: unknown) => {
      const response = await app.request(`/api/v1/workers/${path}`, {
        method: body === undefined ? 'GET' : 'POST',
        headers: { 'content-type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      return { status: response.status, body: await response.json() };
    };
    const trigger = async (path: string, body: unknown): Promise<Receipt> => {
      const response = await call(`${path}/trigger`, body);
      assertEquals(response.status, 200, JSON.stringify(response.body));
      return response.body;
    };
    const finished = async (runId: string) => {
      const deadline = Date.now() + 20_000;
      while (Date.now() < deadline) {
        const execution = await runtime.executionState.get(runId);
        if (execution?.completedAt) return execution;
        await delay(20);
      }
      throw new Error(`Run ${runId} did not finish`);
    };

    let worker: ReturnType<typeof startWorker> | undefined;
    try {
      const invoice = { invoice: 1 };

      await t.step('the receipt names a run and gives an ISO time', async () => {
        for (const path of [`jobs/${job.id}`, `tasks/${task.id}`]) {
          const receipt = await trigger(path, { payload: invoice });
          assert(UUID.test(receipt.runId), receipt.runId);
          assertEquals(new Date(receipt.acceptedAt).toISOString(), receipt.acceptedAt);
        }
      });

      const keyed = { payload: invoice, idempotencyKey: 'invoice-1' };
      let jobReceipt: Receipt;
      let taskReceipt: Receipt;
      const executionPaths = () => [
        `executions/${job.id}/${jobReceipt.runId}`,
        `task-executions/${task.id}/${taskReceipt.runId}`,
      ];
      await t.step('a repeated key gives the same receipt', async () => {
        jobReceipt = await trigger(`jobs/${job.id}`, keyed);
        taskReceipt = await trigger(`tasks/${task.id}`, keyed);
        assertNotEquals(jobReceipt.runId, taskReceipt.runId);
        assertEquals(await trigger(`jobs/${job.id}`, keyed), jobReceipt);
        assertEquals(await trigger(`tasks/${task.id}`, keyed), taskReceipt);
      });

      await t.step('a key with another payload is a validation error on that field', async () => {
        for (const path of [`jobs/${job.id}`, `tasks/${task.id}`]) {
          const { status, body } = await call(`${path}/trigger`, {
            ...keyed,
            payload: { invoice: 2 },
          });
          assertEquals(status, 422);
          assertEquals(Object.keys(body.data.fieldErrors), ['idempotencyKey']);
        }
      });

      await t.step('an empty or oversized key is refused', async () => {
        for (const idempotencyKey of ['', 'k'.repeat(257)]) {
          const { status } = await call(`jobs/${job.id}/trigger`, { idempotencyKey });
          assertEquals(status, 400);
        }
      });

      await t.step('the run is unknown until a worker takes the message', async () => {
        for (const path of executionPaths()) assertEquals((await call(path)).status, 404);
      });

      await t.step('the worker records the run under the id of the receipt', async () => {
        worker = startWorker();
        await finished(jobReceipt.runId);
        await finished(taskReceipt.runId);
        const executions = await Promise.all(executionPaths().map((path) => call(path)));
        assertEquals(executions.map(({ status, body }) => [status, body.id, body.status]), [
          [200, jobReceipt.runId, 'completed'],
          [200, taskReceipt.runId, 'completed'],
        ]);
      });

      await t.step('a key runs once, also when it comes back after the run', async () => {
        assertEquals(await trigger(`jobs/${job.id}`, keyed), jobReceipt);
        assertEquals(await trigger(`tasks/${task.id}`, keyed), taskReceipt);
        // A later trigger has to come out of the queue behind any repeated message.
        const lastJob = await trigger(`jobs/${job.id}`, { payload: { last: true } });
        const lastTask = await trigger(`tasks/${task.id}`, { payload: { last: true } });
        await finished(lastJob.runId);
        await finished(lastTask.runId);
        const once = [invoice, invoice, { last: true }];
        assertEquals([jobRuns, taskRuns], [once, once]);
      });

      await t.step('two messages of one key are one run', async () => {
        jobRuns.length = taskRuns.length = 0;
        confirmations = false;
        for (const path of [`jobs/${job.id}`, `tasks/${task.id}`]) {
          const twice = { payload: invoice, idempotencyKey: 'invoice-2' };
          const receipt = await trigger(path, twice);
          assertEquals(await trigger(path, twice), receipt);
          await finished(receipt.runId);
          await finished((await trigger(path, { payload: { last: true } })).runId);
        }
        confirmations = true;
        const once = [invoice, { last: true }];
        assertEquals([jobRuns, taskRuns], [once, once]);
      });

      await t.step('a run the worker refuses can still be read', async () => {
        await runtime.jobRegistry.disable(job.id);
        await runtime.taskRegistry.update(task.id, { enabled: false });
        for (
          const [path, error] of [
            [`jobs/${job.id}`, `Job '${job.id}' is disabled`],
            [`tasks/${task.id}`, `Task '${task.id}' is disabled`],
          ]
        ) {
          const execution = await finished((await trigger(path, { payload: invoice })).runId);
          assertEquals([execution.status, execution.error], ['failed', error]);
        }
      });

      await t.step('a failed run keeps its outcome when its message comes twice', async () => {
        await runtime.jobRegistry.enable(job.id);
        await runtime.taskRegistry.update(task.id, { enabled: true });
        const before = [jobRuns.length, taskRuns.length];
        confirmations = false;
        for (const path of [`jobs/${job.id}`, `tasks/${task.id}`]) {
          const twice = { payload: { fail: true }, idempotencyKey: 'invoice-3' };
          const receipt = await trigger(path, twice);
          const failed = await finished(receipt.runId);
          assertEquals(failed.status, 'failed');
          assertEquals(await trigger(path, twice), receipt);
          // A later trigger comes out of the queue behind the repeated message.
          await finished((await trigger(path, { payload: { last: true } })).runId);
          assertEquals(await runtime.executionState.get(receipt.runId), failed);
        }
        confirmations = true;
        assertEquals([jobRuns.length, taskRuns.length], before.map((count) => count + 2));
      });

      await t.step('a repeated key finds its run also when the target is gone', async () => {
        await runtime.jobRegistry.unregister(job.id);
        await runtime.taskRegistry.unregister(task.id);
        assertEquals(await trigger(`jobs/${job.id}`, keyed), jobReceipt);
        assertEquals(await trigger(`tasks/${task.id}`, keyed), taskReceipt);
        for (const path of [`jobs/${job.id}`, `tasks/${task.id}`]) {
          const other = { ...keyed, idempotencyKey: 'invoice-4' };
          assertEquals((await call(`${path}/trigger`, other)).status, 404);
        }
      });
    } finally {
      await worker?.stop();
      await getJobQueue().stop();
      await getTaskQueue().stop();
      native.close();
      if (previousPath === undefined) Deno.env.delete(KV_PATH_KEY);
      else Deno.env.set(KV_PATH_KEY, previousPath);
    }
  },
});
