import { assertEquals } from '@std/assert';
import { stderrTail } from './fixtures/transition-store/provider-process.ts';

Deno.test('child stderr is drained and only the final 8192 bytes survive arbitrary chunks', async () => {
  const bytes = new TextEncoder().encode('discarded-prefix' + 'x'.repeat(9000) + 'end-sentinel');
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(bytes.slice(0, 8500));
      controller.enqueue(bytes.slice(8500));
      controller.close();
    },
  });
  assertEquals(await stderrTail(stream), new TextDecoder().decode(bytes.slice(-8192)));
});
