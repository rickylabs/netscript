import { assertEquals } from '@std/assert';
import { os } from '@orpc/server';
import { typeboxSchema } from '@netscript/contracts/typebox';
import { configure, type LogRecord, resetLogging } from '@netscript/logger';
import Type from 'npm:typebox@^1.4.7';
import { z } from 'zod';
import { createService } from '../mod.ts';
import { createOpenAPIGenerator } from '@netscript/sdk';

Deno.test('service and SDK preserve equivalent Zod and TypeBox request and response bodies', async () => {
  const zod = z.object({ text: z.string() });
  const box = typeboxSchema(Type.Object({ text: Type.String() }));
  const router = os.router({
    zod: os.route({ method: 'POST', path: '/zod' }).input(zod).output(zod).handler(({ input }) =>
      input
    ),
    box: os.route({ method: 'POST', path: '/box' }).input(box).output(box).handler(({ input }) =>
      input
    ),
  });
  const app = createService(router, { name: 'mixed' }).withOpenAPI().build();
  const response = await app.request('/api/openapi.json');
  assertEquals(response.status, 200);
  const expected = { type: 'object', properties: { text: { type: 'string' } }, required: ['text'] };
  for (const doc of [await response.json(), await createOpenAPIGenerator().generate(router)]) {
    for (const path of ['/zod', '/box']) {
      const operation = doc.paths[path].post;
      assertEquals(operation.requestBody.content['application/json'].schema, expected);
      assertEquals(operation.responses['200'].content['application/json'].schema, expected);
    }
  }
});

Deno.test('service warns at registration with the route and missing converter direction', async () => {
  const records: LogRecord[] = [];
  await configure({
    reset: true,
    sinks: { memory: (record: LogRecord) => records.push(record) },
    loggers: [
      { category: ['netscript'], sinks: ['memory'], lowestLevel: 'warning' },
      { category: ['logtape', 'meta'], sinks: [], lowestLevel: 'warning' },
    ],
  });
  try {
    const schema = {
      '~standard': {
        version: 1 as const,
        vendor: 'custom',
        validate: (value: unknown) => ({ value }),
      },
    };
    const router = os.router({
      custom: os.route({ method: 'POST', path: '/items' }).input(schema).handler(() => true),
    });
    createService(router, { name: 'mixed' }).withOpenAPI().build();
    assertEquals(
      records.map((r) => [r.level, r.properties.route, r.properties.strategy, r.properties.vendor]),
      [['warning', '/items', 'input', 'custom']],
    );
  } finally {
    await resetLogging();
  }
});
