/** Commands of the relay that reach the real workers API through the real service client. @module */
import { assert, assertEquals, assertRejects } from '@std/assert';
import { MemoryKvAdapter } from '@netscript/kv';
import { createPluginService } from '@netscript/plugin/service';
import { defineJob } from '@netscript/plugin-workers-core';
import { workersContract } from '@netscript/plugin-workers-core/contracts/v1';
import {
  createWorkerCommandClient,
  createWorkerCommandOutboxSink,
} from '@netscript/plugin-workers-core/integration/commands';
import { KvJobRegistry, KvTaskRegistry } from '@netscript/plugin-workers-core/registry';
import { KvExecutionState } from '@netscript/plugin-workers-core/state';
import { KvWorkerIdempotencyStore } from '@netscript/plugin-workers-core/stores';
import { createServiceClient } from '@netscript/sdk/client';
import { type CommandJson, CommandRelayError } from '@netscript/service/commands/relay';
import { z } from 'zod';
import { router } from '../router.ts';
import { getJobQueue, type WorkersServiceRuntime } from '../routers/router-context.ts';

const KV_PATH_KEY = 'services__kv__sqlite__0';
const DISCOVERY_KEY = 'services__workers__http__0';

Deno.test({
  name: 'a command fails only when the workers API certainly refused it',
  // The router keeps its queues open for the life of the service process.
  sanitizeOps: false,
  sanitizeResources: false,
  async fn(t) {
    const previous = [KV_PATH_KEY, DISCOVERY_KEY].map((key) => [key, Deno.env.get(key)] as const);
    Deno.env.set(KV_PATH_KEY, ':memory:');
    await using kv = new MemoryKvAdapter();
    const runtime: WorkersServiceRuntime = {
      executionState: new KvExecutionState({ kv }),
      // A registry of its own knows that a schema is needed, not the schema: the API after a restart.
      jobRegistry: new KvJobRegistry({ kv }),
      taskRegistry: new KvTaskRegistry({ kv }),
      idempotency: new KvWorkerIdempotencyStore({ kv }),
    };
    await runtime.jobRegistry.registerJob({
      id: 'send-invoice',
      name: 'Send invoice',
      entrypoint: './send.ts',
      payloadSchema: z.object({ invoice: z.number() }),
    });
    await new KvJobRegistry({ kv }).registerJob({
      id: 'after-restart',
      name: 'After restart',
      entrypoint: './send.ts',
      payloadSchema: z.object({ invoice: z.number() }),
    });
    const app = createPluginService(router, {
      auth: { public: true, reason: 'Fixture for the trigger routes' },
      name: 'workers',
      version: '1.0.0',
      context: () => ({ workers: runtime }),
    }).build();

    const answer = (request: Request) => app.fetch(request);
    let front: (request: Request) => Response | Promise<Response> = answer;
    const server = Deno.serve(
      { hostname: '127.0.0.1', port: 0, onListen: () => {} },
      (request) => front(request),
    );
    Deno.env.set(DISCOVERY_KEY, `http://127.0.0.1:${server.addr.port}`);
    const sink = createWorkerCommandOutboxSink({
      id: 'workers',
      targets: new Map(
        ['send-invoice', 'after-restart', 'unknown'].map((topic) => {
          const { id } = defineJob(topic).entrypoint('./send.ts').build();
          return [topic, { kind: 'job', id }];
        }),
      ),
      workers: createWorkerCommandClient(
        createServiceClient({
          contract: workersContract,
          serviceName: 'workers',
          routerName: 'workers',
        }),
      ),
    });
    const publish = (topic: string, invoice: CommandJson = 1, dedupeKey = `${topic}-1`) =>
      sink.publish({
        id: 'message-1',
        destination: 'workers',
        topic,
        payload: { invoice },
        dedupeKey,
        correlationId: 'invoice-1',
      }, AbortSignal.timeout(20_000));
    const failure = async (...command: Parameters<typeof publish>) =>
      (await assertRejects(() => publish(...command), CommandRelayError)).failure;

    try {
      await t.step('an accepted command gives a receipt', async () => {
        const receipt = await publish('send-invoice');
        assert(receipt?.identity);
        assertEquals(await publish('send-invoice'), receipt);
      });
      await t.step('the answers of the API name the failure', async () => {
        assertEquals(await failure('unknown'), 'unavailable');
        assertEquals(await failure('after-restart'), 'unavailable');
        assertEquals(await failure('send-invoice', 'one', 'invoice-2'), 'rejected');
        // The key belongs to the first command.
        assertEquals(await failure('send-invoice', 2), 'rejected');
      });
      await t.step('an answer in front of the API leaves the command unsettled', async () => {
        for (const status of [500, 502, 503, 504]) {
          front = async (request) => {
            assertEquals((await answer(request)).status, 200);
            return new Response('upstream lost', { status });
          };
          assertEquals(await failure('send-invoice', 3, `invoice-${status}`), 'timeout');
        }
        for (
          const [status, expected] of [[401, 'misconfigured'], [403, 'misconfigured']] as const
        ) {
          front = () => new Response('no access', { status });
          assertEquals(await failure('send-invoice'), expected);
        }
      });
      await t.step('a lost connection leaves the command unsettled', async () => {
        await server.shutdown();
        assertEquals(await failure('send-invoice'), 'timeout');
      });
    } finally {
      await server.shutdown();
      await getJobQueue().stop();
      for (const [key, value] of previous) {
        if (value === undefined) Deno.env.delete(key);
        else Deno.env.set(key, value);
      }
    }
  },
});
