import { assert, assertEquals, assertStringIncludes } from '@std/assert';
import { createMemoryRateLimitStore } from '../src/rate-limit/mod.ts';
import { accessMeta, baseContract, routeMeta } from '@netscript/contracts';
import {
  createContractAuthorizer,
  createContractOverlayAuthorizer,
  createStaticCredentialAuthenticator,
} from '../src/auth/mod.ts';
import { mcpMeta } from '@netscript/contracts/mcp';
import { implement, ORPCError, os } from '@orpc/server';
import { z } from 'zod';
import {
  CLIENT_CAPABILITIES_META_KEY,
  CLIENT_INFO_META_KEY,
  createMcpHandler,
  McpServer,
  PROTOCOL_VERSION_META_KEY,
} from '@modelcontextprotocol/server';
import { createService } from '../mod.ts';
import { createServiceMcpRegistrar, type ServiceMcpRegistrar } from '../src/mcp/mod.ts';

async function call(
  catalog: ServiceMcpRegistrar,
  name: string,
  responseMode: 'json' | 'auto' = 'json',
  progress = false,
  token?: string,
) {
  const handler = createMcpHandler(async () => {
    const server = new McpServer({ name: 'tools', version: '1.0.0' });
    await catalog.register(server, {
      context: () => token ? { headers: { authorization: 'Bearer ' + token } } : {},
    });
    return server;
  }, { responseMode });
  const version = '2026-07-28';
  try {
    const response = await handler.fetch(
      new Request('http://localhost/mcp', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          accept: 'application/json, text/event-stream',
          'mcp-protocol-version': version,
          'mcp-method': 'tools/call',
          'mcp-name': name,
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          method: 'tools/call',
          params: {
            name,
            arguments: {},
            _meta: {
              [PROTOCOL_VERSION_META_KEY]: version,
              [CLIENT_INFO_META_KEY]: { name: 'test', version: '1.0.0' },
              [CLIENT_CAPABILITIES_META_KEY]: {},
              ...(progress ? { progressToken: 1 } : {}),
            },
          },
        }),
      }),
    );
    const text = await response.text();
    assertEquals(response.status, 200, text);
    const messages = response.headers.get('content-type')?.includes('event-stream')
      ? text.split('\n').filter((line) => line.startsWith('data:') && line.slice(5).trim()).map(
        (line) => JSON.parse(line.slice(5)),
      )
      : [JSON.parse(text)];
    const result = messages.find((item) => item.id === 1)?.result;
    assert(result, text.slice(0, 300));
    return result;
  } finally {
    await handler.close();
  }
}

const tool = os.meta(mcpMeta({ enabled: true }));

Deno.test('MCP guards UTF-8 payloads, complete results and schema-less errors on the real server', async () => {
  const service = await createService({
    small: tool.handler(() => ({ value: 'ok' })),
    large: os.meta(mcpMeta({ enabled: true, maxResultBytes: 32 })).output(
      z.object({ value: z.string() }),
    ).handler(() => ({ value: 'é'.repeat(18) })),
    mirror: tool.handler(() => ({ value: 'x'.repeat(310) })),
    bad: tool.handler(() => {
      throw new ORPCError('BAD_REQUEST', { message: 'z'.repeat(10000) });
    }),
  }, { name: 'sizes' }).withRPC().start();
  try {
    const catalog = createServiceMcpRegistrar(service, {
      maxResultBytes: 400,
      maxWireResultBytes: 512,
    });
    assertEquals((await call(catalog, 'small')).structuredContent, { value: 'ok' });
    for (const name of ['large', 'mirror']) {
      const result = await call(catalog, name);
      assertEquals(result.isError, true);
      assertStringIncludes(result.content[0].text, 'TOOL_RESULT_TOO_LARGE');
    }
    const bad = await call(catalog, 'bad');
    assertEquals(bad.isError, true);
    assertEquals(JSON.parse(bad.content[0].text).data, { truncated: true });
    assert(JSON.stringify(bad).length < 512);
  } finally {
    await service.stop();
  }
});

Deno.test('MCP counts binary siblings and cancels an unread stream on deadline', async () => {
  let cancelled = false;
  const stream = new ReadableStream<Uint8Array>({
    cancel() {
      cancelled = true;
    },
  });
  const service = await createService({
    nested: tool.handler(() => ({ one: [new Blob(['1234'])], two: new Blob(['5678']) })),
    stalled: tool.handler(() => stream),
  }, { name: 'binary' }).withRPC().start();
  try {
    const off = createServiceMcpRegistrar(service);
    assertStringIncludes(
      (await call(off, 'nested')).content[0].text,
      'TOOL_BINARY_RESULT_DISABLED',
    );
    const on = createServiceMcpRegistrar(service, {
      allowBinaryResults: true,
      maxBinaryBytes: 7,
      timeoutMs: 100,
    });
    assertStringIncludes(
      (await call(on, 'nested')).content[0].text,
      'TOOL_BINARY_RESULT_TOO_LARGE',
    );
    assertEquals(JSON.parse((await call(on, 'stalled')).content[0].text).code, 'TIMEOUT');
    assert(cancelled);
    assert(!stream.locked);
  } finally {
    await service.stop();
  }
});

Deno.test('MCP counts every yield, closes infinite producers and caps JSON and SSE progress', async () => {
  let closed = 0;
  const service = await createService({
    empty: tool.handler(async function* () {
      yield* [];
    }),
    endless: os.meta(mcpMeta({ enabled: true, maxProgressEvents: 2 })).handler(async function* () {
      try {
        while (true) yield 'payload';
      } finally {
        closed++;
      }
    }),
  }, { name: 'progress' }).withRPC().start();
  try {
    const catalog = createServiceMcpRegistrar(service);
    assertStringIncludes(
      (await call(catalog, 'empty')).content[0].text,
      'TOOL_EMPTY_STREAM_RESULT',
    );
    assertStringIncludes(
      (await call(catalog, 'endless')).content[0].text,
      'TOOL_PROGRESS_LIMIT_EXCEEDED',
    );
    assertEquals(closed, 1);
    for (const mode of ['json', 'auto'] as const) {
      const single = createServiceMcpRegistrar(service, { maxProgressEventBytes: 6 });
      const cumulative = createServiceMcpRegistrar(service, { maxExchangeProgressBytes: 10 });
      assertStringIncludes(
        (await call(single, 'endless', mode, true)).content[0].text,
        'TOOL_PROGRESS_EVENT_TOO_LARGE',
      );
      assertStringIncludes(
        (await call(cumulative, 'endless', mode, true)).content[0].text,
        'TOOL_PROGRESS_BYTES_EXCEEDED',
      );
    }
    assertEquals(closed, 5);
  } finally {
    await service.stop();
  }
});

for (const mode of ['strict', 'overlay', 'authn'] as const) {
  Deno.test('MCP checks credentials on invocation under ' + mode + ' policy', async () => {
    const marked = baseContract.meta(mcpMeta({ enabled: true }));
    const routes = {
      open: marked.meta(accessMeta({ authentication: 'none' })),
      read: marked.meta(
        accessMeta({
          authentication: 'required',
          ...(mode === 'authn' ? {} : { authorization: { scopes: ['items:read'] } }),
        }),
      ),
    };
    let calls = 0;
    const contract = implement(routes);
    const router = contract.router({
      open: contract.open.handler(() => ({ ok: true })),
      read: contract.read.handler(() => ({ calls: ++calls })),
    });
    const builder = createService(router, { name: 'library' }).withRPC().withAuthn({
      authenticator: createStaticCredentialAuthenticator({
        credentials: {
          writer: { subject: 'writer', scopes: ['items:write'] },
          reader: { subject: 'reader', scopes: ['items:read'] },
        },
      }),
    });
    if (mode !== 'authn') {
      builder.withAuthz({
        authorizer: mode === 'strict'
          ? createContractAuthorizer(routes)
          : createContractOverlayAuthorizer(routes),
      });
    }
    const service = await builder.start();
    try {
      const catalog = createServiceMcpRegistrar(service, {
        filterToolsForPrincipal: true,
        principal: { subject: 'reader', scopes: ['items:read'] },
      });
      assertEquals((await call(catalog, 'open')).structuredContent, { ok: true });
      assertStringIncludes((await call(catalog, 'read')).content[0].text, 'UNAUTHORIZED');
      if (mode !== 'authn') {
        assertStringIncludes(
          (await call(catalog, 'read', 'json', false, 'writer')).content[0].text,
          'FORBIDDEN',
        );
      }
      assertEquals(calls, 0);
      assertEquals((await call(catalog, 'read', 'json', false, 'reader')).structuredContent, {
        calls: 1,
      });
    } finally {
      await service.stop();
    }
  });
}

Deno.test('MCP preserves nested procedures and stops dispatch when the service drains', async () => {
  let calls = 0;
  const service = await createService({
    nested: { read: tool.handler(() => ({ calls: ++calls })) },
  }, { name: 'drain' }).withRPC().start();
  const catalog = createServiceMcpRegistrar(service);
  try {
    assertEquals((await call(catalog, 'nested_read')).structuredContent, { calls: 1 });
  } finally {
    await service.stop();
  }
  assertEquals((await call(catalog, 'nested_read')).isError, true);
  assertEquals(calls, 1);
});

Deno.test('MCP stops waiting on noncooperative unary work and releases late streams', async () => {
  const late = Promise.withResolvers<ReadableStream>();
  const cancelled = Promise.withResolvers<void>();
  const service = await createService({
    slow: tool.handler(() => late.promise),
  }, { name: 'unary' }).withRPC().start();
  try {
    const catalog = createServiceMcpRegistrar(service, { timeoutMs: 70 });
    const result = await call(catalog, 'slow');
    assertEquals(JSON.parse(result.content[0].text).code, 'TIMEOUT');
    late.resolve(
      new ReadableStream({
        cancel() {
          cancelled.resolve();
        },
      }),
    );
    await cancelled.promise;
  } finally {
    await service.stop();
  }
});

Deno.test('MCP bounds error data and rejects cyclic, deep and nested stream values', async () => {
  const cycle: Record<string, unknown> = {};
  cycle.self = cycle;
  let stopped = false;
  const service = await createService({
    bad: os.meta(mcpMeta({ enabled: true, maxResultBytes: 64 })).handler(() => {
      throw new ORPCError('BAD_REQUEST', { message: 'bad', data: { private: 'x'.repeat(500) } });
    }),
    cyclic: tool.handler(() => cycle),
    deep: tool.handler(() => ({ next: { next: { end: 1 } } })),
    nested: tool.handler(() => ({
      stream: new ReadableStream({
        cancel() {
          stopped = true;
        },
      }),
    })),
  }, { name: 'protected-output' }).withRPC().start();
  try {
    const catalog = createServiceMcpRegistrar(service, {
      maxTraversalDepth: 2,
      allowBinaryResults: true,
    });
    const error = await call(catalog, 'bad');
    assertEquals(error.isError, true);
    assertEquals(JSON.parse(error.content[0].text).data, { truncated: true });
    assert(!error.content[0].text.includes('private'));
    assert(new TextEncoder().encode(error.content[0].text).byteLength <= 64);
    for (const name of ['cyclic', 'deep', 'nested']) {
      const result = await call(catalog, name);
      assertEquals(result.isError, true);
      assertEquals(
        JSON.parse(result.content[0].text).code,
        name === 'nested' ? 'TOOL_BINARY_RESULT_DISABLED' : 'INTERNAL_SERVER_ERROR',
      );
    }
    assert(stopped);
  } finally {
    await service.stop();
  }
});

Deno.test('MCP infers destructive operations and charges the procedure rate limit once', async () => {
  let count = 0;
  const backing = createMemoryRateLimitStore();
  const service = await createService({
    remove: tool.meta(routeMeta({ method: 'DELETE', path: '/item' })).handler(() => ({ ok: true })),
  }, { name: 'one-charge' }).withProcedureRateLimit({
    store: {
      consume(req) {
        count++;
        return backing.consume(req);
      },
    },
    limit: 2,
    windowMs: 60000,
    key: () => 'item',
  }).withRPC().start();
  try {
    const catalog = createServiceMcpRegistrar(service);
    assertEquals(catalog.tools[0].annotations?.destructiveHint, true);
    assertEquals((await call(catalog, 'remove')).structuredContent, { ok: true });
    assertEquals(count, 1);
  } finally {
    await service.stop();
  }
});
