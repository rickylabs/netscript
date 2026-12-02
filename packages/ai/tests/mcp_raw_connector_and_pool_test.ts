import { assertEquals, assertRejects } from '@std/assert';
import {
  createMcpTransportPool,
  createMcpTransportPoolFromTransports,
  createRawHttpMcpConnector,
  registerMcpTools,
  StreamableHttpMcpTransport,
} from '../mcp.ts';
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
  const sentCaps =
    ((srv.requests[0]!.body?.params as Record<string, unknown>)?._meta as Record<string, unknown>)
      ?.clientCapabilities;
  assertEquals(supportsMcpAppsUiExtension(sentCaps), false);

  // Per-call capability override can opt into MCP Apps UI extension
  await conn.listTools({
    context: {
      clientCapabilities: {
        extensions: { [MCP_APPS_EXTENSION_ID]: { mimeTypes: [MCP_APP_RESOURCE_MIME_TYPE] } },
      },
    },
  });
  const overrideCaps =
    ((srv.requests[1]!.body?.params as Record<string, unknown>)?._meta as Record<string, unknown>)
      ?.clientCapabilities;
  assertEquals(supportsMcpAppsUiExtension(overrideCaps), true);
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

  // Cold callTool before connect() still enforces visibility fail-closed (auto-discovers first)
  const deniedCold = await assertRejects(
    () => pool.callTool('crm__refresh_secret_panel', {}, { context: { caller: 'model' } }),
    McpUiError,
  );
  assertEquals(deniedCold.code, 'MCP_UI_TOOL_VISIBILITY_DENIED');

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
