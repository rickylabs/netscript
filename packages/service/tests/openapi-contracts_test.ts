import { accessMeta, routeMeta } from '@netscript/contracts';
import { Hono } from 'hono';
import { assertEquals, assertStringIncludes } from '@std/assert';
import { eventIterator, os } from '@orpc/server';
import { typeboxSchema } from '@netscript/contracts/typebox';
import { configure, type LogRecord, resetLogging } from '@netscript/logger';
import Type from 'npm:typebox@^1.4.10';
import { z } from 'zod';
import { createOpenAPISpec, createService } from '../mod.ts';
import { createOpenAPIGenerator } from '@netscript/sdk';

Deno.test('service and SDK preserve the input and output of Zod and TypeBox schemas', async () => {
  const zod = z.object({ text: z.string() });
  const box = typeboxSchema(Type.Object({ text: Type.String() }));
  const router = os.router({
    zod: os.meta(routeMeta({ method: 'POST', path: '/zod' })).input(zod).output(zod).handler((
      { input },
    ) => input),
    box: os.meta(routeMeta({ method: 'POST', path: '/box' })).input(box).output(box).handler((
      { input },
    ) => input),
  });
  const app = createService(router, { name: 'mixed' }).withOpenAPI().build();
  const response = await app.request('/api/openapi.json');
  assertEquals(response.status, 200);
  const expected = { type: 'object', properties: { text: { type: 'string' } }, required: ['text'] };
  for (
    const doc of [
      await response.json(),
      structuredClone(await createOpenAPIGenerator().generate(router)),
    ]
  ) {
    for (const path of ['/zod', '/box']) {
      const operation = doc.paths[path].post;
      assertEquals(operation.requestBody.content['application/json'].schema, expected);
      // Zod strips unknown fields on output. TypeBox keeps the schema's open object.
      assertEquals(
        operation.responses['200'].content['application/json'].schema,
        path === '/zod' ? { ...expected, additionalProperties: false } : expected,
      );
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
    const box = typeboxSchema(Type.String());
    const supported = os.router({
      mixed: os.meta(routeMeta({ method: 'POST', path: '/mixed' })).input(
        eventIterator(box, z.string()),
      )
        .output(eventIterator(z.string(), box)).handler(async function* () {
          yield 'ok';
          return 'done';
        }),
      box: os.meta(routeMeta({ method: 'GET', path: '/box' })).output(eventIterator(box)).handler(
        async function* () {
          yield 'ok';
        },
      ),
    });
    const app = createService(supported, { name: 'streams' }).withOpenAPI().build();
    const response = await app.request('/api/openapi.json');
    assertEquals(response.status, 200);
    const doc = await response.json();
    const operation = doc.paths['/mixed'].post;
    for (const body of [operation.requestBody, operation.responses['200']]) {
      const variants = body.content['text/event-stream'].schema.oneOf;
      assertEquals(variants[0].properties.data.type, 'string');
      assertEquals(variants[1].properties.data.type, 'string');
    }
    assertEquals(records, []);
    const router = os.router({
      custom: os.meta(routeMeta({ method: 'POST', path: '/items' })).input(schema).handler(() =>
        true
      ),
    });
    createService(router, { name: 'mixed' }).withOpenAPI().build();
    createOpenAPISpec(
      os.router({
        stream: os.meta(routeMeta({ method: 'GET', path: '/events' })).output(eventIterator(schema))
          .handler(
            async function* () {
              yield 'ok';
            },
          ),
        done: os.meta(routeMeta({ method: 'POST', path: '/done' })).output(
          eventIterator(box, schema),
        )
          .handler(async function* () {
            yield 'ok';
            return true;
          }),
        upload: os.meta(routeMeta({ method: 'POST', path: '/upload' })).input(eventIterator(schema))
          .handler(
            () => true,
          ),
      }),
      { title: 'standalone', version: '1' },
    );
    assertEquals(
      records.map((r) => [r.level, r.properties.route, r.properties.strategy, r.properties.vendor]),
      [['warning', '/items', 'input', 'custom'], ['warning', '/events', 'output', 'custom'], [
        'warning',
        '/done',
        'output',
        'custom',
      ], ['warning', '/upload', 'input', 'custom']],
    );
    for (const record of records) {
      for (const key of ['route', 'strategy', 'vendor']) {
        assertStringIncludes(record.message.join(''), String(record.properties[key]));
      }
    }
  } finally {
    await resetLogging();
  }
});

Deno.test('lazy OpenAPI routes retain access and warn once per handler including output error data', async () => {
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
    const unsupported = {
      '~standard': {
        version: 1 as const,
        vendor: 'custom',
        validate: (value: unknown) => ({ value }),
      },
    };
    const op = (path: '/eager' | '/deferred') =>
      os.meta(routeMeta({ method: 'POST', path }))
        .input(unsupported)
        .errors({ BAD_REQUEST: { data: unsupported }, CONFLICT: { data: z.string() } })
        .meta(accessMeta({
          authentication: 'required',
          authorization: { scopes: ['items:read'], roles: ['operator'] },
        }))
        .handler(() => true);
    let imported = false;
    const router = os.router({
      now: op('/eager'),
      later: os.lazy(async () => {
        await Promise.resolve();
        imported = true;
        return { default: { entry: op('/deferred') } };
      }),
    });
    const app = new Hono().get(
      '/doc',
      createOpenAPISpec(router, { title: 'deferred', version: '1' }),
    );
    const warnings = () =>
      records.map((r) => [r.properties.route, r.properties.strategy, r.properties.vendor]);
    assertEquals(imported, false);
    assertEquals(warnings(), [['/eager', 'input', 'custom'], ['/eager', 'output', 'custom']]);
    const request = async () => {
      const response = await app.request('/doc');
      assertEquals(response.status, 200);
      const doc = await response.json();
      for (const path of ['/eager', '/deferred']) {
        const route = doc.paths[path].post;
        assertEquals(route.security, [{ bearerAuth: ['items:read'] }]);
        assertEquals(route['x-netscript-roles'], ['operator']);
        assertEquals(route.responses['400'] !== undefined, true);
      }
    };
    await Promise.all([request(), request()]);
    await request();
    assertEquals(imported, true);
    assertEquals(warnings(), [['/eager', 'input', 'custom'], ['/eager', 'output', 'custom'], [
      '/deferred',
      'input',
      'custom',
    ], ['/deferred', 'output', 'custom']]);
  } finally {
    await resetLogging();
  }
});
