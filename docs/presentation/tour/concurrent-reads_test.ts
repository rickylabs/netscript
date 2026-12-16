import { assertEquals } from '@std/assert';
import { createSingleflight } from '@netscript/kv/singleflight';

// Reproduce the landing page's cold burst in one process. No database needed.
for (const accounts of [1, 2, 10]) {
  Deno.test(`100 concurrent reads start one loader for each of ${accounts} accounts`, async () => {
    const group = createSingleflight({ softTtlMs: 500, staleWhileRevalidateMs: 2_000 });
    const started: string[] = [];
    const gate = Promise.withResolvers<void>();
    async function readSummary(partition: string) {
      started.push(partition);
      await gate.promise;
      return partition;
    }
    function summary(partition: string) {
      const key = `orders:summary:${partition}`;
      return group.do(key, () => readSummary(partition));
    }
    const ids = Array.from({ length: 100 }, (_, i) => String(i % accounts));
    const responses = ids.map(summary);
    gate.resolve();
    assertEquals(await Promise.all(responses), ids);
    assertEquals(started.sort(), [...new Set(ids)].sort());
  });
}
