import { assertEquals, assertRejects } from '@std/assert';
import { MemoryKvAdapter } from '@netscript/kv';
import type { WatchPrefixOptions } from '@netscript/kv';
import { KvJobRegistry, type RegistryKvStore } from '../../src/registry/mod.ts';
import { type ExecutionChange, KvExecutionState } from '../../src/state/mod.ts';

const POLL = { pollInterval: 10 };

Deno.test('watchExecutions reports the changes that another store instance writes', async () => {
  await using kv = new MemoryKvAdapter();
  const changes = await new KvExecutionState({ kv }).watchExecutions(POLL);
  const writer = new KvExecutionState({ kv });
  try {
    const created = await writer.create({ jobId: 'import', triggeredBy: 'manual' });
    const completed = await writer.complete(created.id, { status: 'completed' });
    await writer.delete(created.id);

    assertEquals(await take(changes, 3), [
      { type: 'updated', executionId: created.id, execution: created },
      { type: 'updated', executionId: created.id, execution: completed! },
      { type: 'deleted', executionId: created.id },
    ]);
  } finally {
    await changes.return();
  }
});

Deno.test('watchExecutions reports executions saved through the job registry', async () => {
  await using kv = new MemoryKvAdapter();
  await using other = new MemoryKvAdapter();
  const record = await new KvExecutionState({ kv: other }).create({
    jobId: 'import',
    triggeredBy: 'manual',
  });
  const state = new KvExecutionState({ kv });
  const changes = await state.watchExecutions(POLL);
  try {
    await new KvJobRegistry({ kv }).saveExecution(record);
    assertEquals(await take(changes, 1), [
      { type: 'updated', executionId: record.id, execution: record },
    ]);
    assertEquals(await state.get(record.id), record);
  } finally {
    await changes.return();
  }
});

Deno.test('watchExecutions ignores entries below the prefix that are not execution records', async () => {
  await using kv = new MemoryKvAdapter();
  const state = new KvExecutionState({ kv });
  const changes = await state.watchExecutions(POLL);
  try {
    await kv.set(['workers', 'executions', 'by-job', 'import', 'a'], 'a');
    await kv.delete(['workers', 'executions', 'by-job', 'import', 'a']);
    await kv.set(['workers', 'executions', 'count'], 3);
    const created = await state.create({ jobId: 'import', triggeredBy: 'manual' });
    assertEquals((await take(changes, 1))[0].executionId, created.id);
  } finally {
    await changes.return();
  }
});

Deno.test('watchExecutions stops the store watch when it is returned before the first read', async () => {
  await using kv = new MemoryKvAdapter();
  let signal: AbortSignal | undefined;
  const watchPrefix = kv.watchPrefix.bind(kv);
  kv.watchPrefix = <T>(prefix: Parameters<typeof watchPrefix>[0], options?: WatchPrefixOptions) => {
    signal = options?.signal;
    return watchPrefix<T>(prefix, options);
  };
  const changes = await new KvExecutionState({ kv }).watchExecutions(POLL);
  assertEquals(signal?.aborted, false);
  await changes.return();
  assertEquals(signal?.aborted, true);
  assertEquals((await changes.next()).done, true);
});

Deno.test('watchExecutions ends without an error when its signal aborts', async () => {
  await using kv = new MemoryKvAdapter();
  const abort = new AbortController();
  const state = new KvExecutionState({ kv });
  const changes = await state.watchExecutions({ ...POLL, signal: abort.signal });
  const pending = changes.next();
  abort.abort();
  assertEquals((await pending).done, true);

  const late = await state.watchExecutions({ ...POLL, signal: abort.signal });
  assertEquals((await late.next()).done, true);
});

Deno.test('watchExecutions rejects when the store cannot watch', async () => {
  await using memory = new MemoryKvAdapter();
  const kv: RegistryKvStore = {
    get: memory.get.bind(memory),
    set: memory.set.bind(memory),
    delete: memory.delete.bind(memory),
    list: memory.list.bind(memory),
  };
  await assertRejects(
    () => new KvExecutionState({ kv }).watchExecutions(),
    Error,
    'requires a KV store that can watch',
  );
});

async function take(
  changes: AsyncGenerator<ExecutionChange, void, void>,
  count: number,
): Promise<ExecutionChange[]> {
  const result: ExecutionChange[] = [];
  while (result.length < count) {
    const next = await changes.next();
    if (next.done) break;
    result.push(next.value);
  }
  return result;
}
