// Nitro mounts this handler directly from server/api/stream.ts, outside the Fresh router.
import { createNitroServiceHandler } from '@netscript/fresh/server';
import { record } from '../../utils.ts';

const stream: ReturnType<typeof createNitroServiceHandler> = createNitroServiceHandler({
  name: 'stream',
  app: {
    async fetch(request) {
      const message = await request.text();
      const path = new URL(request.url).pathname;
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          request.signal.addEventListener('abort', () => record('stream-aborted'), { once: true });
          controller.enqueue(new TextEncoder().encode(`data: ${path} ${message}\n\n`));
        },
      });
      return new Response(body, { headers: { 'content-type': 'text/event-stream' } });
    },
  },
  stop: () => Promise.resolve(),
});

export default stream;
