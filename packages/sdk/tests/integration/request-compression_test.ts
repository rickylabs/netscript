import { baseContract, routeMeta } from '@netscript/contracts';
import { assert, assertEquals, assertThrows } from '@std/assert';
import { z } from 'zod';
import { createServiceClient } from '../../src/client/mod.ts';

const options = {
  serviceName: 'example',
  contract: {
    write: baseContract.meta(routeMeta({ method: 'POST' })).input(z.object({ text: z.string() })),
  },
  resolveServiceUrl: () => 'https://example.test',
};

Deno.test('HTTP request compression is opt-in and observes the configured threshold', async () => {
  const original = globalThis.fetch;
  try {
    for (const encoding of [undefined, 'gzip', 'deflate', 'deflate-raw'] as const) {
      const client = () =>
        createServiceClient({
          ...options,
          transportPolicy: {
            requestCompression: encoding ? { threshold: 256, encoding } : undefined,
          },
        });
      for (const text of ['small', 'a'.repeat(4000)]) {
        const expected = text.length > 256 ? encoding : undefined;
        const seen: unknown[] = [];
        globalThis.fetch = async (url, init) => {
          const request = new Request(url, init);
          assertEquals(request.headers.get('content-encoding'), expected ?? null);
          assert(request.body);
          const body = expected
            ? new Response(request.body.pipeThrough(new DecompressionStream(expected)))
            : request;
          seen.push((await body.json()).json);
          return Response.json({ json: true });
        };
        await client().write({ text });
        assertEquals(seen, [{ text }]);
      }
    }
  } finally {
    globalThis.fetch = original;
  }
});

Deno.test('invalid HTTP compression budgets fail at construction', () => {
  for (const threshold of [-1, 1.2, NaN, Infinity]) {
    assertThrows(
      () =>
        createServiceClient({ ...options, transportPolicy: { requestCompression: { threshold } } }),
      RangeError,
    );
  }
});
