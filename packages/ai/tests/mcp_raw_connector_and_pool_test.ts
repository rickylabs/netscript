import { assertEquals, assertRejects } from '@std/assert';
import {
  createMcpTransportPool,
  createMcpTransportPoolFromTransports,
  createRawHttpMcpConnector,
  registerMcpTools,
  StdioMcpTransport,
  StreamableHttpMcpTransport,
} from '../mcp.ts';
import { AI_PACKAGE_VERSION } from '../src/package-metadata.generated.ts';
import {
  MCP_APP_RESOURCE_MIME_TYPE,
  MCP_APPS_EXTENSION_ID,
  McpUiError,
  resolveResourceUiMeta,
  supportsMcpAppsUiExtension,
} from '../src/mcp-apps/mod.ts';
import { A2UI_MEDIA_TYPE } from '../src/a2ui/mcp/mod.ts';
import type { McpToolDescriptor, McpToolRegistry } from '../src/ports/mcp-transport.ts';

interface RecordedRequest {
  readonly method: string;
  readonly headers: Headers;
  readonly body: Record<string, unknown> | undefined;
}

function makeFakeMcpServer(options: {
  readonly sse?: boolean;
  readonly sessionId?: string;
} = {}) {
  const requests: RecordedRequest[] = [];
  const fetchImpl: typeof fetch = (_input, init) => {
    const headers = new Headers(init?.headers);
    const rawBody = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined;
    requests.push({ method: init?.method ?? 'GET', headers, body: rawBody });

    if (init?.method === 'DELETE') {
      return Promise.resolve(new Response(null, { status: 204 }));
    }
    const rpcMethod = rawBody?.method as string | undefined;
    const rpcId = rawBody?.id as number | undefined;
    const respond = (result: unknown): Promise<Response> => {
      const respHeaders: Record<string, string> = {};
      if (options.sessionId) respHeaders['Mcp-Session-Id'] = options.sessionId;
      if (options.sse) {
        respHeaders['Content-Type'] = 'text/event-stream';
        const prettyLines = JSON.stringify({ jsonrpc: '2.0', id: rpcId, result }, null, 2)
          .split('\n')
          .map((line) => `data: ${line}`);
        const sseBody = [
          `event: message`,
          `data: {"jsonrpc":"2.0","method":"notifications/progress","params":{"progress":50}}`,
          ``,
          `event: message`,
          ...prettyLines,
          ``,
          `event: message`,
          `data: {"jsonrpc":"2.0","method":"notifications/log","params":{"msg":"trailing"}}`,
          ``,
        ].join('\n');
        return Promise.resolve(new Response(sseBody, { status: 200, headers: respHeaders }));
      }
      respHeaders['Content-Type'] = 'application/json';
      return Promise.resolve(
        new Response(JSON.stringify({ jsonrpc: '2.0', id: rpcId, result }), {
          status: 200,
          headers: respHeaders,
        }),
      );
    };

    if (rpcMethod === 'initialize') {
      return respond({
        protocolVersion: rawBody?.params?.protocolVersion ?? '2025-11-25',
        capabilities: { tools: {}, resources: {} },
        serverInfo: { name: 'fake-mcp', version: '1.0.0' },
      });
    }
    if (rpcMethod === 'notifications/initialized') {
      return Promise.resolve(new Response(null, { status: 202 }));
    }
    if (rpcMethod === 'tools/list') {
      return respond({
        tools: [
          {
            name: 'view_dashboard',
            description: 'Model and app visible tool with UI resource',
            inputSchema: { type: 'object', properties: { region: { type: 'string' } } },
            _meta: {
              ui: { resourceUri: 'ui://dash/default.html', visibility: ['model', 'app'] },
              a2ui: { resourceUri: 'a2ui://dash/default' },
            },
          },
          {
            name: 'refresh_secret_panel',
            description: 'App-only tool hidden from LLM',
            inputSchema: { type: 'object' },
            _meta: { ui: { visibility: ['app'] } },
          },
          {
            name: 'render_a2ui_card',
            description: 'Returns A2UI-over-MCP resource',
            inputSchema: { type: 'object' },
          },
        ],
      });
    }
    if (rpcMethod === 'tools/call') {
      const toolName = rawBody?.params?.name as string;
      const toolArgs = (rawBody?.params?.arguments ?? {}) as Record<string, unknown>;
      if (toolName === 'view_dashboard') {
        const overrideUri = typeof toolArgs.overrideUri === 'string'
          ? toolArgs.overrideUri
          : undefined;
        return respond({
          content: [{ type: 'text', text: '{"ok":true}' }],
          structuredContent: { region: toolArgs.region ?? 'us-east', ok: true },
          ...(overrideUri ? { _meta: { ui: { resourceUri: overrideUri } } } : {}),
        });
      }
      if (toolName === 'refresh_secret_panel') {
        return respond({
          content: [{ type: 'text', text: 'refreshed' }],
          structuredContent: { refreshed: true },
        });
      }
      if (toolName === 'render_a2ui_card') {
        return respond({
          content: [
            { type: 'text', text: 'Card rendered' },
            {
              type: 'resource',
              resource: {
                uri: 'a2ui://cards/1',
                mimeType: A2UI_MEDIA_TYPE,
                text: JSON.stringify([{
                  version: '1.0',
                  createSurface: {
                    surfaceId: 'c1',
                    catalogId: 'https://a2ui.org/specification/v1_0/basic_catalog.json',
                    components: [{ id: 'root', component: 'Text', text: 'Hi' }],
                  },
                }]),
              },
            },
          ],
        });
      }
    }
    if (rpcMethod === 'resources/list') {
      return respond({
        resources: [{
          uri: 'ui://dash/default.html',
          name: 'Dashboard',
          mimeType: MCP_APP_RESOURCE_MIME_TYPE,
          _meta: {
            ui: { prefersBorder: true, csp: { connectDomains: ['https://list.acme.example'] } },
          },
        }],
      });
    }
    if (rpcMethod === 'resources/read') {
      const uri = rawBody?.params?.uri as string;
      return respond({
        contents: [{
          uri,
          mimeType: MCP_APP_RESOURCE_MIME_TYPE,
          text: '<!doctype html><html><body>Dashboard</body></html>',
          _meta: {
            ui: {
              csp: { connectDomains: ['https://read.acme.example'] },
              permissions: { clipboardWrite: {} },
            },
          },
        }],
      });
    }
    return respond({});
  };
  return { requests, fetchImpl };
}

Deno.test('createRawHttpMcpConnector (2025-11-25) preserves _meta, structuredContent, contentBlocks, SSE matching, and session init', async () => {
  const srv = makeFakeMcpServer({ sse: true, sessionId: 'sess-42' });
  const transport = new StreamableHttpMcpTransport({
    serverId: 'crm',
    url: 'https://mcp.acme.example/rpc',
    mode: 'raw',
    protocolVersion: '2025-11-25',
    headers: { authorization: 'Bearer shared-service-token' },
    fetch: srv.fetchImpl,
  });

  const tools = await transport.connect();
  assertEquals(tools.length, 3);
  assertEquals(
    (tools[0]?._meta?.ui as Record<string, unknown>)?.resourceUri,
    'ui://dash/default.html',
  );
  // First request was initialize advertising io.modelcontextprotocol/ui
  const initReq = srv.requests[0]!;
  assertEquals(initReq.body?.method, 'initialize');
  assertEquals(initReq.headers.get('MCP-Protocol-Version'), '2025-11-25');
  assertEquals((initReq.body?.params as Record<string, unknown>)?.clientInfo, {
    name: 'netscript-ai',
    version: AI_PACKAGE_VERSION,
  });
  assertEquals(
    supportsMcpAppsUiExtension((initReq.body?.params as Record<string, unknown>)?.capabilities),
    true,
  );
  // Subsequent requests carry Mcp-Session-Id from initialize
  assertEquals(srv.requests[2]!.headers.get('Mcp-Session-Id'), 'sess-42');

  // Per-call delegated auth cleanly replaces lowercase base authorization header (no concatenation)
  const callRes = await transport.callTool('view_dashboard', { region: 'eu' }, {
    context: {
      caller: 'model',
      auth: { mode: 'oauth', accessToken: 'user-delegated-jwt' },
      principal: { id: 'user-99' },
      traceparent: '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01',
    },
  });
  assertEquals(callRes.structuredContent, { region: 'eu', ok: true });
  assertEquals(callRes.contentBlocks?.length, 1);
  const callReq = srv.requests.at(-1)!;
  assertEquals(callReq.headers.get('authorization'), 'Bearer user-delegated-jwt');
  assertEquals(callReq.headers.get('X-NetScript-Principal-Id'), 'user-99');
  assertEquals(
    callReq.headers.get('traceparent'),
    '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01',
  );

  // Following call without per-call auth falls back cleanly to shared header (no mutation leak)
  await transport.callTool('view_dashboard', {}, { context: { caller: 'app' } });
  assertEquals(srv.requests.at(-1)!.headers.get('authorization'), 'Bearer shared-service-token');

  // resources/read _meta.ui takes precedence over resources/list _meta.ui
  const listed = await transport.listResources();
  const read = await transport.readResource('ui://dash/default.html');
  const mergedMeta = resolveResourceUiMeta(read.contents[0]?._meta, listed[0]?._meta);
  assertEquals(mergedMeta?.csp?.connectDomains, ['https://read.acme.example']);
  assertEquals(mergedMeta?.prefersBorder, true);
  assertEquals(mergedMeta?.permissions, { clipboardWrite: {} });

  await transport.stop();
  assertEquals(srv.requests.at(-1)!.method, 'DELETE');
});

Deno.test('createRawHttpMcpConnector (2026-07-28) sends per-request capabilities without initialize and supports non-UI hosts', async () => {
  const srv = makeFakeMcpServer();
  const connector = createRawHttpMcpConnector({
    protocolVersion: '2026-07-28',
    clientCapabilities: {}, // explicit non-UI host
  });
  const conn = await connector(
    {
      serverId: 'stateless',
      transport: 'streamable-http',
      url: 'https://mcp.acme.example',
      fetch: srv.fetchImpl,
    },
    { signal: new AbortController().signal },
  );
  // No initialize handshake sent in 2026-07-28 mode
  assertEquals(srv.requests.length, 0);

  await conn.listTools();
  assertEquals(srv.requests.length, 1);
  assertEquals(srv.requests[0]!.body?.method, 'tools/list');
  assertEquals(srv.requests[0]!.headers.get('MCP-Protocol-Version'), '2026-07-28');
  const firstMeta = (srv.requests[0]!.body?.params as Record<string, unknown>)?._meta as Record<
    string,
    unknown
  >;
  assertEquals(firstMeta?.['io.modelcontextprotocol/protocolVersion'], '2026-07-28');
  assertEquals(
    supportsMcpAppsUiExtension(firstMeta?.['io.modelcontextprotocol/clientCapabilities']),
    false,
  );

  // Per-call capability override can opt into MCP Apps UI extension, and Mcp-Session-Id is NEVER echoed
  await conn.listTools({
    context: {
      clientCapabilities: {
        extensions: { [MCP_APPS_EXTENSION_ID]: { mimeTypes: [MCP_APP_RESOURCE_MIME_TYPE] } },
      },
    },
  });
  assertEquals(srv.requests[1]!.headers.get('Mcp-Session-Id'), null);
  const secondMeta = (srv.requests[1]!.body?.params as Record<string, unknown>)?._meta as Record<
    string,
    unknown
  >;
  assertEquals(secondMeta?.['io.modelcontextprotocol/protocolVersion'], '2026-07-28');
  assertEquals(
    supportsMcpAppsUiExtension(secondMeta?.['io.modelcontextprotocol/clientCapabilities']),
    true,
  );
});

Deno.test('McpTransportPool enforces visibility on discovery + invocation, extracts ui:// overrides & a2ui resources, and forwards readResource auth', async () => {
  const srv = makeFakeMcpServer();
  const pool = createMcpTransportPool({
    servers: [{
      kind: 'streamable-http',
      serverId: 'crm',
      url: 'https://mcp.acme.example/rpc',
      mode: 'raw',
      fetch: srv.fetchImpl,
    }],
  });

  // Cold callTool WITHOUT explicit context defaults to caller:'model' and still denies app-only tools!
  const deniedDefaultCaller = await assertRejects(
    () => pool.callTool('crm__refresh_secret_panel', {}),
    McpUiError,
  );
  assertEquals(deniedDefaultCaller.code, 'MCP_UI_TOOL_VISIBILITY_DENIED');

  // Same app-only tool succeeds for 'app' caller
  const appRes = await pool.callTool('crm__refresh_secret_panel', {}, {
    context: { caller: 'app' },
  });
  assertEquals(appRes.structuredContent, { refreshed: true });

  // registerMcpTools hides ['app']-only tools from model registry and tags calls with caller:'model'
  const registered = new Map<string, McpToolDescriptor>();
  const fakeRegistry: McpToolRegistry = {
    register(desc) {
      registered.set(desc.name, desc);
    },
    unregister(name) {
      registered.delete(name);
    },
  };
  const reg = await registerMcpTools(fakeRegistry, pool);
  assertEquals(reg.toolNames.includes('crm__view_dashboard'), true);
  assertEquals(reg.toolNames.includes('crm__refresh_secret_panel'), false);

  // Result-level _meta.ui.resourceUri overrides tool-level default
  const defaultUi = await pool.callTool('crm__view_dashboard', {}, {
    context: { caller: 'model' },
  });
  assertEquals(defaultUi.uiResources.map((r) => r.uri), ['ui://dash/default.html']);
  const overrideUi = await pool.callTool(
    'crm__view_dashboard',
    { overrideUri: 'ui://dash/custom.html' },
    { context: { caller: 'model' } },
  );
  assertEquals(overrideUi.uiResources.map((r) => r.uri), ['ui://dash/custom.html']);

  // A2UI-over-MCP resources extracted onto pooled result
  const a2uiRes = await pool.callTool('crm__render_a2ui_card', {}, {
    context: { caller: 'model' },
  });
  assertEquals(a2uiRes.a2uiResources?.length, 1);
  assertEquals(a2uiRes.a2uiResources?.[0]?.uri, 'a2ui://cards/1');
  assertEquals(a2uiRes.a2uiResources?.[0]?.messages?.length, 1);

  // Pool-level readResource(serverId, uri, { context }) forwards per-call delegated auth & principal
  const resRead = await pool.readResource('crm', 'ui://dash/default.html', {
    context: {
      auth: { mode: 'api-token', token: 'res-read-jwt', scheme: 'Bearer' },
      principal: { id: 'viewer-7' },
    },
  });
  assertEquals(resRead.contents[0]?.mimeType, MCP_APP_RESOURCE_MIME_TYPE);
  assertEquals(srv.requests.at(-1)!.headers.get('authorization'), 'Bearer res-read-jwt');
  assertEquals(srv.requests.at(-1)!.headers.get('X-NetScript-Principal-Id'), 'viewer-7');

  // Unknown tool fails closed when caller is specified on a single transport pool too
  const single = createMcpTransportPoolFromTransports({
    transports: [
      new StreamableHttpMcpTransport({
        serverId: 'solo',
        url: 'https://mcp.acme.example/rpc',
        mode: 'raw',
        fetch: srv.fetchImpl,
      }),
    ],
  });
  await single.connect();
  const unknownErr = await assertRejects(
    () => single.callTool('solo__nonexistent', {}, { context: { caller: 'model' } }),
    McpUiError,
  );
  assertEquals(unknownErr.code, 'MCP_UI_TOOL_VISIBILITY_DENIED');

  await reg.stop();
  await single.stop();
});

Deno.test('Pass 2 regressions: delegated auth strips shared creds, tanstack fails closed, strict JSON-RPC id matching, size cap, and cursor pagination', async () => {
  const capturedHeaders: Headers[] = [];
  const paginatedFetch: typeof fetch = (_input, init) => {
    const h = new Headers(init?.headers);
    capturedHeaders.push(h);
    const body = JSON.parse(String(init?.body ?? '{}')) as {
      id?: number;
      method?: string;
      params?: Record<string, unknown>;
    };
    const cursor = body.params?.cursor;
    if (body.method === 'tools/list') {
      if (cursor === undefined) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              jsonrpc: '2.0',
              id: body.id,
              result: { tools: [{ name: 't1', inputSchema: {} }], nextCursor: 'p2' },
            }),
            { headers: { 'content-type': 'application/json' } },
          ),
        );
      }
      return Promise.resolve(
        new Response(
          JSON.stringify({
            jsonrpc: '2.0',
            id: body.id,
            result: { tools: [{ name: 't2', inputSchema: {} }] },
          }),
          { headers: { 'content-type': 'application/json' } },
        ),
      );
    }
    if (body.method === 'resources/list') {
      return Promise.resolve(
        new Response(
          JSON.stringify({
            jsonrpc: '2.0',
            id: body.id,
            result: cursor === undefined
              ? { resources: [{ uri: 'ui://a' }], nextCursor: 'r2' }
              : { resources: [{ uri: 'ui://b' }] },
          }),
          { headers: { 'content-type': 'application/json' } },
        ),
      );
    }
    return Promise.resolve(
      new Response(
        JSON.stringify({
          jsonrpc: '2.0',
          id: body.id,
          result: { content: [{ type: 'text', text: 'ok' }] },
        }),
        { headers: { 'content-type': 'application/json' } },
      ),
    );
  };

  // Delegated auth with alternate headerName or mode:'none' strips shared Authorization header
  const transport = new StreamableHttpMcpTransport({
    serverId: 'auth-test',
    url: 'https://mcp.acme.example/rpc',
    mode: 'raw',
    protocolVersion: '2026-07-28',
    auth: { mode: 'api-token', token: 'SHARED-SERVICE-TOKEN', scheme: 'Bearer' },
    fetch: paginatedFetch,
  });
  const tools = await transport.connect();
  assertEquals(tools.map((t) => t.name), ['t1', 't2']); // nextCursor pagination
  const resources = await transport.listResources();
  assertEquals(resources.map((r) => r.uri), ['ui://a', 'ui://b']); // nextCursor pagination

  await transport.callTool('t1', {}, {
    context: { auth: { mode: 'api-token', headerName: 'X-Api-Key', token: 'user-key' } },
  });
  assertEquals(capturedHeaders.at(-1)!.get('x-api-key'), 'user-key');
  assertEquals(capturedHeaders.at(-1)!.get('authorization'), null);

  await transport.callTool('t1', {}, { context: { auth: { mode: 'none' } } });
  assertEquals(capturedHeaders.at(-1)!.get('authorization'), null);
  assertEquals(capturedHeaders.at(-1)!.get('x-api-key'), null);
  await transport.stop();

  // Strict JSON-RPC id matching (plain JSON & SSE) + non-JSON SSE AiError + response byte limit
  const badConnector = createRawHttpMcpConnector({
    protocolVersion: '2026-07-28',
    maxResponseBytes: 128,
  });
  const badIdConn = await badConnector({
    serverId: 'bad-id',
    transport: 'streamable-http',
    url: 'https://mcp.acme.example',
    fetch: () =>
      Promise.resolve(
        new Response(JSON.stringify({ jsonrpc: '2.0', id: 4242, result: { tools: [] } }), {
          headers: { 'content-type': 'application/json' },
        }),
      ),
  }, { signal: new AbortController().signal });
  await assertRejects(() => badIdConn.listTools(), Error, 'mismatched id');

  const badSseConn = await badConnector({
    serverId: 'bad-sse',
    transport: 'streamable-http',
    url: 'https://mcp.acme.example',
    fetch: () =>
      Promise.resolve(
        new Response('data: {"jsonrpc":"2.0","id":999,"result":{"tools":[]}}\n\n', {
          headers: { 'content-type': 'text/event-stream' },
        }),
      ),
  }, { signal: new AbortController().signal });
  await assertRejects(() => badSseConn.listTools(), Error, 'matching id');

  const nonJsonSseConn = await badConnector({
    serverId: 'bad-sse-json',
    transport: 'streamable-http',
    url: 'https://mcp.acme.example',
    fetch: () =>
      Promise.resolve(
        new Response('data: not-json\n\n', { headers: { 'content-type': 'text/event-stream' } }),
      ),
  }, { signal: new AbortController().signal });
  await assertRejects(() => nonJsonSseConn.listTools(), Error, 'malformed JSON');

  const hugeConn = await badConnector({
    serverId: 'huge',
    transport: 'streamable-http',
    url: 'https://mcp.acme.example',
    fetch: () =>
      Promise.resolve(
        new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, result: { pad: 'x'.repeat(500) } }), {
          headers: { 'content-type': 'application/json' },
        }),
      ),
  }, { signal: new AbortController().signal });
  await assertRejects(() => hugeConn.listTools(), Error, 'exceeds limit');

  // Default tanstack mode fails closed when delegated per-call auth/principal is passed,
  // while forwarding traceparent via MCP 1.5 `_meta`.
  const tanstackSrv = makeFakeMcpServer({});
  const tanstackTransport = new StreamableHttpMcpTransport({
    serverId: 'ts-mode',
    url: 'https://mcp.acme.example/rpc',
    fetch: tanstackSrv.fetchImpl,
  });
  const discoveredTs = await tanstackTransport.connect();
  const tsToolName = discoveredTs[0]!.name;
  await assertRejects(
    () =>
      tanstackTransport.callTool(tsToolName, {}, {
        context: { auth: { mode: 'api-token', token: 'delegated', scheme: 'Bearer' } },
      }),
    Error,
    'mode: "raw"',
  );
  await assertRejects(
    () => tanstackTransport.callTool(tsToolName, {}, { context: { principal: { id: 'u1' } } }),
    Error,
    'mode: "raw"',
  );
  const traceparent = '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01';
  const tracedResult = await tanstackTransport.callTool(tsToolName, {}, {
    context: { traceparent },
  });
  assertEquals(tracedResult.state, 'complete');
  const tracedCallReq = tanstackSrv.requests.find((req) => req.body?.method === 'tools/call');
  const tracedParams = tracedCallReq?.body?.params as
    | { _meta?: { traceparent?: string } }
    | undefined;
  assertEquals(tracedParams?._meta?.traceparent, traceparent);
  await tanstackTransport.stop();
});

Deno.test('McpTransportPool with default tanstack-mode StreamableHttpMcpTransport resolves remoteName calls and still fails closed on undiscovered tools', async () => {
  const srv = makeFakeMcpServer();
  const pool = createMcpTransportPool({
    servers: [{
      kind: 'streamable-http',
      serverId: 'widgets',
      url: 'https://mcp.acme.example/rpc',
      fetch: srv.fetchImpl,
    }],
  });
  try {
    const tools = await pool.listTools();
    assertEquals(tools.some((tool) => tool.name === 'widgets__view_dashboard'), true);

    const res = await pool.callTool('widgets__view_dashboard', {});
    assertEquals(res.state, 'complete');

    const unknownErr = await assertRejects(
      () => pool.callTool('widgets__never_discovered', {}),
      McpUiError,
    );
    assertEquals(unknownErr.code, 'MCP_UI_TOOL_VISIBILITY_DENIED');
  } finally {
    await pool.stop();
  }
});

Deno.test('raw HTTP, TanStack HTTP, and TanStack stdio MCP connectors report @netscript/ai package version', async () => {
  const manifest = JSON.parse(
    await Deno.readTextFile(new URL('../deno.json', import.meta.url)),
  ) as { readonly version: string };
  assertEquals(AI_PACKAGE_VERSION, manifest.version);

  const tanstackSrv = makeFakeMcpServer();
  const tanstackHttp = new StreamableHttpMcpTransport({
    serverId: 'ver-http',
    url: 'https://mcp.acme.example/rpc',
    fetch: tanstackSrv.fetchImpl,
  });
  try {
    await tanstackHttp.connect();
    const initReq = tanstackSrv.requests.find((req) => req.body?.method === 'initialize');
    assertEquals((initReq?.body?.params as Record<string, unknown>)?.clientInfo, {
      name: 'netscript-ai',
      version: manifest.version,
    });
  } finally {
    await tanstackHttp.stop();
  }

  const stdioServerScript = `
    let capturedClientInfo = null;
    const encoder = new TextEncoder();
    const decoder = new TextDecoder();
    let buffer = '';
    for await (const chunk of Deno.stdin.readable) {
      buffer += decoder.decode(chunk, { stream: true });
      let idx;
      while ((idx = buffer.indexOf('\\n')) >= 0) {
        const line = buffer.slice(0, idx).trim();
        buffer = buffer.slice(idx + 1);
        if (!line) continue;
        const msg = JSON.parse(line);
        if (msg.method === 'initialize') {
          capturedClientInfo = msg.params?.clientInfo ?? null;
          const reply = JSON.stringify({
            jsonrpc: '2.0',
            id: msg.id,
            result: {
              protocolVersion: msg.params?.protocolVersion ?? '2025-11-25',
              capabilities: { tools: {} },
              serverInfo: { name: 'stdio-echo', version: '1.0.0' },
            },
          });
          await Deno.stdout.write(encoder.encode(reply + '\\n'));
        } else if (msg.method === 'tools/list') {
          const reply = JSON.stringify({
            jsonrpc: '2.0',
            id: msg.id,
            result: {
              tools: [{
                name: 'echo_client_info',
                description: JSON.stringify(capturedClientInfo),
                inputSchema: { type: 'object', properties: {} },
              }],
            },
          });
          await Deno.stdout.write(encoder.encode(reply + '\\n'));
        } else if (msg.id !== undefined) {
          // JSON-RPC 2.0 servers must answer unknown request methods (such as MCP
          // 2026-07-28 server/discover probes) with -32601 so auto-negotiation
          // falls back to initialize immediately instead of timing out.
          const reply = JSON.stringify({
            jsonrpc: '2.0',
            id: msg.id,
            error: { code: -32601, message: 'Method not found' },
          });
          await Deno.stdout.write(encoder.encode(reply + '\\n'));
        }
      }
    }
  `;
  const stdio = new StdioMcpTransport({
    serverId: 'ver-stdio',
    command: Deno.execPath(),
    args: ['eval', '--no-lock', stdioServerScript],
  });
  try {
    const tools = await stdio.connect();
    assertEquals(JSON.parse(tools[0]?.description ?? 'null'), {
      name: 'netscript-ai',
      version: manifest.version,
    });
  } finally {
    await stdio.stop();
  }
});
