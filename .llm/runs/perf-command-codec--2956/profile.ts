// Run with deno run --frozen -A. Local CPU/allocation screen, no database or socket.
import { cpuUsage } from 'node:process';
import { getHeapStatistics } from 'node:v8';
import { z } from 'zod';
import {
  createCommandExecutor,
  defineCommand,
  jsonCodec,
} from '../../../packages/service/commands.ts';
import {
  createMemoryCommandStore,
  type MemoryCommandBusiness,
} from '../../../packages/service/commands-testing.ts';
import {
  envelope,
  ports,
} from '../../../packages/service/tests/_fixtures/command-executor-fixture.ts';

const schema = z.object({
  chirpId: z.int(),
  text: z.string(),
  history: z.array(z.object({ text: z.string(), flags: z.array(z.boolean()) })).optional(),
});
type Result = z.infer<typeof schema>;
const codec = jsonCodec(schema);

for (const shape of ['small', 'nested', 'near-limit']) {
  const value: Result = {
    chirpId: 42,
    text: shape === 'near-limit' ? 'x'.repeat(1_048_500) : 'A short post',
    ...(shape === 'nested'
      ? { history: Array.from({ length: 12 }, () => ({ text: 'previous', flags: [true, false] })) }
      : {}),
  };
  const persisted = codec.encode(value);
  const command = defineCommand<'chirps.create', { value: string }, Result, MemoryCommandBusiness>({
    name: 'chirps.create',
    definitionVersion: 1,
    idempotency: { scope: () => 'tenant', fingerprint: (input) => input, response: codec },
    records: { audit: 'forbidden', outbox: 'forbidden' },
    handle(ctx) {
      ctx.tx.set('row', 'created');
      return Promise.resolve(value);
    },
  });
  const executor = () => createCommandExecutor({ store: createMemoryCommandStore(), ...ports() });
  const existing = executor();
  await existing.execute(command, envelope);
  for (const mode of ['encode', 'decode', 'write', 'replay']) {
    const run = async (n: number) => {
      for (let i = 0; i < n; i++) {
        if (mode === 'encode') codec.encode(value);
        else if (mode === 'decode') codec.decode(persisted);
        else {
          const replay = mode === 'replay';
          const receipt = await (replay ? existing : executor()).execute(command, envelope);
          if (
            receipt.outcome !== (replay ? 'replayed' : 'applied') ||
            receipt.value.text !== value.text
          ) throw Error('wrong result');
        }
      }
    };
    const count = shape === 'near-limit' ? 2 : shape === 'nested' ? 100 : 700;
    await run(Math.ceil(count / 2));
    const bytes = getHeapStatistics().total_allocated_bytes;
    const start = performance.now();
    const cpu = cpuUsage();
    await run(count);
    const used = cpuUsage(cpu);
    const duration = performance.now() - start;
    const allocated = getHeapStatistics().total_allocated_bytes - bytes;
    console.log(
      JSON.stringify({
        shape,
        mode,
        count,
        cpuUs: (used.user + used.system) / count,
        bytes: allocated / count,
        opsSec: 1000 * count / duration,
      }),
    );
  }
}
