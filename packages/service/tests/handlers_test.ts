import { codecStatuses, handlerStatusMap } from '../src/primitives/error-statuses.ts';
import { openapi } from '@orpc/openapi';
import { accessMeta, routeMeta } from '@netscript/contracts';
import { assertEquals } from '@std/assert';
import { os } from '@orpc/server';
import { Hono } from 'hono';
import { z } from 'zod';
import {
  createErrorHandler,
  createNotFoundHandler,
  createOpenAPIHandler,
  createOpenAPISpec,
  createRPCHandler,
  createRPCPlugins,
  createService,
} from '../mod.ts';

interface OpenAPIParameter {
  readonly in?: string;
  readonly name?: string;
  readonly schema?: { readonly type?: string };
}

interface OpenAPIAccessOperation {
  readonly operationId?: string;
  readonly security?: readonly Readonly<Record<string, readonly string[]>>[];
  readonly summary?: string;
  readonly 'x-netscript-roles'?: readonly string[];
  readonly 'x-user-field'?: string;
}

interface OpenAPIAccessSpec {
  readonly components?: {
    readonly securitySchemes?: Readonly<Record<string, unknown>>;
  };
  readonly paths?: Readonly<
    Record<string, { readonly get?: OpenAPIAccessOperation }>
  >;
}

interface RpcContextBuilder {
  buildRpcContext(
    context: { get(key: string): unknown; req: { header(name: string): string | undefined } },
    traceContext: boolean,
  ): Record<string, unknown>;
}

Deno.test('createOpenAPIHandler coerces a docs-shaped numeric query parameter', async () => {
  const router = os.router({
    board: os
      .meta(routeMeta({ method: 'GET', path: '/issues/board' }))
      .input(z.object({ cycleId: z.number() }))
      .output(z.object({ cycleId: z.number() }))
      .handler(({ input }) => ({ cycleId: input.cycleId })),
  });
  const handler = createOpenAPIHandler(router);
  const docs = new Hono();
  docs.get(
    '/api/openapi.json',
    createOpenAPISpec(router, { title: 'Issue API', version: '1.0.0' }),
  );

  const specResponse = await docs.request('/api/openapi.json');
  const spec = await specResponse.json() as {
    readonly paths?: Record<
      string,
      { readonly get?: { readonly parameters?: OpenAPIParameter[] } }
    >;
  };
  const cycleId = spec.paths?.['/issues/board']?.get?.parameters?.find((parameter) =>
    parameter.name === 'cycleId'
  );

  const result = await handler.handle(
    new Request('http://localhost/api/issues/board?cycleId=1'),
    { prefix: '/api' },
  );

  assertEquals(specResponse.status, 200);
  assertEquals(cycleId?.in, 'query');
  assertEquals(cycleId?.schema?.type, 'number');
  assertEquals(result.matched, true);
  assertEquals(result.response?.status, 200);
  assertEquals(await result.response?.json(), { cycleId: 1 });
});

Deno.test('createOpenAPISpec projects distinct access declarations without rewriting operations', async () => {
  const router = os.router({
    publicStatus: os
      .meta(routeMeta({ method: 'GET', path: '/status/public' }))
      .output(z.object({ ok: z.boolean() }))
      .meta(accessMeta({ authentication: 'none' }))
      .handler(() => ({ ok: true })),
    requiredStatus: os
      .meta(routeMeta({
        method: 'GET',
        path: '/status/required',
        operationId: 'status.required.custom',
      }))
      .meta(openapi.spec((operation) => ({
        ...operation,
        summary: 'Preserved required summary',
        'x-user-field': 'preserved',
      })))
      .output(z.object({ ok: z.boolean() }))
      .meta(accessMeta({
        authentication: 'required',
        authorization: { scopes: ['status:read'], roles: ['operator'] },
      }))
      .handler(() => ({ ok: true })),
    optionalStatus: os
      .meta(routeMeta({ method: 'GET', path: '/status/optional' }))
      .output(z.object({ ok: z.boolean() }))
      .meta(accessMeta({ authentication: 'optional' }))
      .handler(() => ({ ok: true })),
    unspecifiedStatus: os
      .meta(routeMeta({ method: 'GET', path: '/status/unspecified' }))
      .output(z.object({ ok: z.boolean() }))
      .handler(() => ({ ok: true })),
  });
  const docs = new Hono();
  docs.get(
    '/api/openapi.json',
    createOpenAPISpec(router, { title: 'Access API', version: '1.0.0' }),
  );

  const response = await docs.request('/api/openapi.json');
  const spec = await response.json() as OpenAPIAccessSpec;
  const publicOperation = spec.paths?.['/status/public']?.get;
  const requiredOperation = spec.paths?.['/status/required']?.get;
  const optionalOperation = spec.paths?.['/status/optional']?.get;
  const unspecifiedOperation = spec.paths?.['/status/unspecified']?.get;

  assertEquals(response.status, 200);
  assertEquals(publicOperation?.security, []);
  assertEquals(requiredOperation?.security, [{ bearerAuth: ['status:read'] }]);
  assertEquals(requiredOperation?.['x-netscript-roles'], ['operator']);
  assertEquals(requiredOperation?.operationId, 'status.required.custom');
  assertEquals(requiredOperation?.summary, 'Preserved required summary');
  assertEquals(requiredOperation?.['x-user-field'], 'preserved');
  assertEquals(optionalOperation?.security, [{}, { bearerAuth: [] }]);
  assertEquals(Object.hasOwn(unspecifiedOperation ?? {}, 'security'), false);
  assertEquals(spec.components?.securitySchemes?.bearerAuth, {
    type: 'http',
    scheme: 'bearer',
  });
});

Deno.test('RPC context includes only configured trace headers with string values', () => {
  const builder = createService({}, { name: 'trace-context' }) as unknown as RpcContextBuilder;
  const requestContext = (headers: Readonly<Record<string, string>>) => ({
    get: (_key: string) => undefined,
    req: { header: (name: string) => headers[name] },
  });

  const parentOnly = builder.buildRpcContext(
    requestContext({ traceparent: '00-parent-span-01' }),
    true,
  );
  assertEquals(parentOnly.traceHeaders, { traceparent: '00-parent-span-01' });
  assertEquals(Object.hasOwn(parentOnly.traceHeaders as object, 'tracestate'), false);

  const stateOnly = builder.buildRpcContext(requestContext({ tracestate: 'vendor=value' }), true);
  assertEquals(stateOnly.traceHeaders, { tracestate: 'vendor=value' });
  assertEquals(Object.hasOwn(stateOnly.traceHeaders as object, 'traceparent'), false);

  const disabled = builder.buildRpcContext(
    requestContext({ traceparent: '00-parent-span-01', tracestate: 'vendor=value' }),
    false,
  );
  assertEquals(Object.hasOwn(disabled, 'traceHeaders'), false);

  const withoutHeaders = builder.buildRpcContext(requestContext({}), true);
  assertEquals(Object.hasOwn(withoutHeaders, 'traceHeaders'), false);
});

Deno.test('createNotFoundHandler returns service-scoped not found response', async () => {
  const app = new Hono();
  app.notFound(createNotFoundHandler('users'));
  const response = await app.request('/unknown');
  const body = await response.json();

  assertEquals(response.status, 404);
  assertEquals(body.error, 'NOT_FOUND');
  assertEquals(body.path, '/unknown');
});

Deno.test('createErrorHandler returns production-safe error response', async () => {
  const app = new Hono();
  app.onError(createErrorHandler('users'));
  app.get('/boom', () => {
    throw new Error('boom');
  });
  const response = await app.request('/boom');
  const body = await response.json();

  assertEquals(response.status, 500);
  assertEquals(body.error, 'INTERNAL_ERROR');
});

Deno.test('OpenAPI compact input gives route parameters precedence over query parameters', async () => {
  const router = os.router({
    user: os.meta(routeMeta({ method: 'GET', path: '/users/{id}' }))
      .input(z.object({ id: z.string() }))
      .output(z.object({ id: z.string() }))
      .handler(({ input }) => input),
  });
  const result = await createOpenAPIHandler(router).handle(
    new Request('http://localhost/api/users/route-id?id=query-id'),
    { prefix: '/api' },
  );
  assertEquals(result.matched, true);
  assertEquals(result.response?.status, 200);
  assertEquals(await result.response?.json(), { id: 'route-id' });
});

Deno.test('OpenAPI preserves Zod 4.6 numeric and string constraints', async () => {
  const router = os.router({
    bounded: os.meta(routeMeta({ method: 'GET', path: '/bounded' }))
      .input(z.object({ count: z.number().min(0).max(23).int(), name: z.string().min(2).max(8) }))
      .output(z.boolean())
      .handler(() => true),
  });
  const app = new Hono();
  app.get('/spec', createOpenAPISpec(router, { title: 'Bounds', version: '1' }));
  const response = await app.request('/spec');
  const spec = await response.json();
  const params = spec.paths['/bounded'].get.parameters;
  const count = params.find((param: { name: string }) => param.name === 'count');
  const name = params.find((param: { name: string }) => param.name === 'name');
  assertEquals(count.schema.minimum, 0);
  assertEquals(count.schema.maximum, 23);
  assertEquals(name.schema.minLength, 2);
  assertEquals(name.schema.maxLength, 8);
});

Deno.test('createRPCPlugins exposes named return-based plugins and forwards errorStatusMap', async () => {
  const plugins = createRPCPlugins({
    serviceName: 'orders',
    errorStatusMap: { ORDER_LOCKED: 409 },
  });
  const names = plugins.map((plugin) => plugin.name).filter((name): name is string =>
    Boolean(name)
  );
  assertEquals(names, [
    '~signal-sync',
    'netscript-tracing',
    'netscript-error-handling',
    'netscript-logging',
  ]);

  const router = os.router({
    locked: os.handler(() => {
      throw Object.assign(new Error('Order locked'), { code: 'ORDER_LOCKED' });
    }),
    unknown: os.handler(() => {
      throw Object.assign(new Error('Unexpected backend error'), { code: 'CUSTOM_INFRA_FAILURE' });
    }),
  });
  const handler = createRPCHandler(router, {
    serviceName: 'orders',
    logging: false,
    errorStatusMap: { ORDER_LOCKED: 409 },
  });

  const lockedResult = await handler.handle(
    new Request('http://localhost/api/rpc/locked', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'X-NetScript-RPC-Protocol': 'orpc-v2' },
      body: JSON.stringify({ json: {} }),
    }),
    { prefix: '/api/rpc' },
  );
  assertEquals(lockedResult.matched, true);
  assertEquals(lockedResult.response?.status, 409);
  await lockedResult.response?.body?.cancel();

  const unknownResult = await handler.handle(
    new Request('http://localhost/api/rpc/unknown', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'X-NetScript-RPC-Protocol': 'orpc-v2' },
      body: JSON.stringify({ json: {} }),
    }),
    { prefix: '/api/rpc' },
  );
  assertEquals(unknownResult.matched, true);
  assertEquals(unknownResult.response?.status, 500);
  await unknownResult.response?.body?.cancel();
});

Deno.test('codec error statuses preserve built-ins and support ordinary object inspection', () => {
  const statuses = codecStatuses(handlerStatusMap({ foo: os.handler(() => true) }));
  assertEquals(String(statuses), '[object Object]');
  assertEquals(Object.hasOwn(statuses, 'toString'), false);
  assertEquals(Object.hasOwn(statuses, Symbol.toPrimitive), false);
  assertEquals(statuses.PAYLOAD_TOO_LARGE, 413);
  assertEquals(statuses.TOO_MANY_REQUESTS, 429);
  assertEquals(Object.hasOwn(statuses, 'UNMAPPED_ERROR'), true);
  assertEquals(statuses.UNMAPPED_ERROR, 500);
});

Deno.test('OpenAPI projects prefixed QUERY access and the service status overrides', async () => {
  const query = os
    .meta(routeMeta({ method: 'QUERY', prefix: '/plugin', path: '/items' }))
    .meta(accessMeta({ authentication: 'required', authorization: { roles: ['operator'] } }))
    .meta(openapi.spec((operation) => ({ ...operation, operationId: 'listFromPlugin' })))
    .errors({ ORDER_LOCKED: {} })
    .handler(({ errors }) => {
      throw errors.ORDER_LOCKED();
    });
  const app = createService({ query }, { name: 'orders' })
    .withRPC({ errorStatusMap: { ORDER_LOCKED: 409 } })
    .withOpenAPI().build();
  const spec = await (await app.request('/api/openapi.json')).json();
  const operation = spec.paths['/plugin/items'].query;
  assertEquals(operation.operationId, 'listFromPlugin');
  assertEquals(operation.security, [{ bearerAuth: [] }]);
  assertEquals(operation['x-netscript-roles'], ['operator']);
  assertEquals(Object.hasOwn(operation.responses, '409'), true);
  assertEquals(Object.hasOwn(operation.responses, '500'), false);
});
