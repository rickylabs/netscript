import { assertEquals, assertMatch, assertThrows } from '@std/assert';
import {
  assertToolCallableByCaller,
  buildDirectResourceCspHeader,
  buildGuestCspMeta,
  buildPermissionsAllowAttribute,
  buildProxyCspHeader,
  clampWidgetDimensions,
  createDimensionThrottle,
  filterModelVisibleTools,
  isSandboxControlMethod,
  LEGACY_UI_RESOURCE_META_KEY,
  MCP_APP_RESOURCE_MIME_TYPE,
  MCP_APPS_EXTENSION_ID,
  MCP_APPS_PROTOCOL_VERSION,
  MCP_UI_STYLE_VARIABLE_KEYS,
  mcpUiBridgeMessageSchema,
  McpUiError,
  mcpUiResourceMetaSchema,
  mcpUiToolMetaSchema,
  normalizeMcpUiPermissions,
  parseBridgePayloadJson,
  parseMcpUiResourceMeta,
  parseMcpUiToolMeta,
  resolveResourceUiMeta,
  resolveToolUiResourceUri,
  resolveToolVisibility,
  sanitizeMcpUiCsp,
  supportsMcpAppsUiExtension,
  validateBridgePayload,
  validateMcpUiBridgeMessage,
} from '../src/mcp-apps/mod.ts';

Deno.test('@netscript/ai/mcp-apps exposes exact 76 style variable keys and zero runtime npm dependencies', async () => {
  assertEquals(MCP_APPS_EXTENSION_ID, 'io.modelcontextprotocol/ui');
  assertEquals(MCP_APPS_PROTOCOL_VERSION, '2026-01-26');
  assertEquals(MCP_APP_RESOURCE_MIME_TYPE, 'text/html;profile=mcp-app');
  assertEquals(LEGACY_UI_RESOURCE_META_KEY, 'ui/resourceUri');
  assertEquals(MCP_UI_STYLE_VARIABLE_KEYS.length, 76);
  assertEquals(new Set(MCP_UI_STYLE_VARIABLE_KEYS).size, 76);

  // Import-graph check: neither @netscript/ai/mcp-apps nor @netscript/ai/a2ui/mcp pulls any npm runtime dep
  for (const entry of ['src/mcp-apps/mod.ts', 'src/a2ui/mcp/mod.ts']) {
    const cmd = new Deno.Command(Deno.execPath(), {
      args: ['info', '--json', entry],
      cwd: new URL('../', import.meta.url),
      stdout: 'piped',
      stderr: 'piped',
    });
    const out = await cmd.output();
    assertEquals(out.code, 0);
    const info = JSON.parse(new TextDecoder().decode(out.stdout)) as {
      modules?: readonly { specifier?: string }[];
    };
    const npmSpecifiers = (info.modules ?? [])
      .map((m) => m.specifier ?? '')
      .filter((s) => s.startsWith('npm:'));
    assertEquals(npmSpecifiers, []);
  }
});

Deno.test('MCP Apps enforces tool-level vs resource-level metadata separation, visibility at discovery & invocation, and capability negotiation', async () => {
  // Tool-level metadata: resourceUri + legacy fallback, default visibility ['model', 'app'], ignores csp/permissions
  const modernTool = parseMcpUiToolMeta({
    ui: {
      resourceUri: 'ui://acme/chart',
      visibility: ['app'],
      csp: { connectDomains: ['https://ignored.example'] },
      permissions: { camera: true },
    },
  });
  assertEquals(modernTool, { resourceUri: 'ui://acme/chart', visibility: ['app'] });
  assertEquals(
    resolveToolUiResourceUri({ 'ui/resourceUri': 'ui://legacy/view' }),
    'ui://legacy/view',
  );
  assertEquals(resolveToolVisibility(undefined), ['model', 'app']);

  // Rejects invalid visibility literal ('both') and non-ui:// URI
  assertThrows(
    () => parseMcpUiToolMeta({ ui: { visibility: ['both'] } }),
    McpUiError,
    'Invalid tool _meta.ui.visibility',
  );
  assertThrows(
    () => parseMcpUiToolMeta({ ui: { resourceUri: 'https://evil.example/x' } }),
    McpUiError,
    'ui://',
  );

  // StandardSchemaV1 wrappers validate cleanly
  const toolSchemaRes = await mcpUiToolMetaSchema['~standard'].validate({
    ui: { resourceUri: 'ui://a/b', visibility: ['model'] },
  });
  assertEquals('value' in toolSchemaRes, true);
  const resSchemaRes = await mcpUiResourceMetaSchema['~standard'].validate({
    ui: { prefersBorder: true, permissions: { clipboardWrite: true } },
  });
  assertEquals('value' in resSchemaRes, true);
  if ('value' in resSchemaRes) {
    assertEquals(resSchemaRes.value.permissions, { clipboardWrite: {} });
  }

  // Discovery filter + invocation guard
  const tools = [
    { name: 'public_tool' },
    { name: 'model_only', _meta: { ui: { visibility: ['model'] } } },
    { name: 'app_only', _meta: { ui: { visibility: ['app'], resourceUri: 'ui://a/b' } } },
    { name: 'hidden_tool', _meta: { ui: { visibility: [] } } },
  ];
  assertEquals(filterModelVisibleTools(tools).map((t) => t.name), ['public_tool', 'model_only']);
  assertToolCallableByCaller(tools[2]!, 'app');
  const denied = assertThrows(() => assertToolCallableByCaller(tools[2]!, 'model'), McpUiError);
  assertEquals(denied.code, 'MCP_UI_TOOL_VISIBILITY_DENIED');

  // Resource-level metadata: resources/read authoritative, falling back to resources/list per field
  const resolved = resolveResourceUiMeta(
    { ui: { prefersBorder: false, csp: { connectDomains: ['https://api.acme.example'] } } },
    {
      ui: {
        prefersBorder: true,
        domain: 'sandbox.acme.example',
        permissions: { clipboardWrite: true },
      },
    },
  );
  assertEquals(resolved, {
    prefersBorder: false,
    domain: 'sandbox.acme.example',
    csp: { connectDomains: ['https://api.acme.example'] },
    permissions: { clipboardWrite: {} },
  });
  assertEquals(normalizeMcpUiPermissions({ camera: true, microphone: false, geolocation: {} }), {
    camera: {},
    geolocation: {},
  });
  assertEquals(parseMcpUiResourceMeta({ ui: { prefersBorder: true } })?.prefersBorder, true);

  // Capability negotiation (2025-11-25 init & 2026-07-28 per-request vs non-UI host)
  assertEquals(
    supportsMcpAppsUiExtension({
      extensions: { 'io.modelcontextprotocol/ui': { mimeTypes: ['text/html;profile=mcp-app'] } },
    }),
    true,
  );
  assertEquals(supportsMcpAppsUiExtension({}), false);
  assertEquals(supportsMcpAppsUiExtension({ extensions: { other: {} } }), false);
});

Deno.test('MCP Apps CSP & Permission Policy builders reject hostile origins and isolate proxy vs guest', () => {
  const safe = sanitizeMcpUiCsp(
    {
      connectDomains: ['https://api.acme.example'],
      resourceDomains: ['https://cdn.acme.example'],
    },
    { disallowedOrigins: ['https://host.acme.example', 'https://sandbox.acme.example'] },
  );
  assertEquals(safe.connectDomains, ['https://api.acme.example']);

  // Hostile CSP origins rejected fail-closed
  for (
    const hostile of [
      'https://*.acme.example',
      '*',
      'http://api.acme.example',
      'https://localhost',
      'https://sub.localhost',
      'https://127.0.0.1',
      'https://0.0.0.0',
      'https://169.254.169.254',
      'https://10.0.0.1',
      'https://192.168.1.5',
      'https://[::1]',
      'https://api.acme.example:0',
      'https://user:pass@api.acme.example',
      'https://api.acme.example/path',
      'https://api.acme.example; script-src *',
      'https://host.acme.example',
      'https://sandbox.acme.example',
    ]
  ) {
    assertThrows(
      () =>
        sanitizeMcpUiCsp(
          { connectDomains: [hostile] },
          { disallowedOrigins: ['https://host.acme.example', 'https://sandbox.acme.example'] },
        ),
      McpUiError,
    );
  }

  // Max 8 origins per directive
  assertThrows(
    () =>
      sanitizeMcpUiCsp({
        connectDomains: Array.from({ length: 9 }, (_, i) => `https://s${i}.acme.example`),
      }),
    McpUiError,
    'exceeds maximum allowed origins',
  );

  // Separate Proxy CSP vs Guest CSP vs Direct-Resource CSP
  const proxyCsp = buildProxyCspHeader({
    allowedHostOrigins: ['https://app.acme.example'],
    scriptNonce: 'nonce1234567890abcdef',
  });
  assertMatch(proxyCsp, /script-src 'self' 'nonce-nonce1234567890abcdef'/);
  assertMatch(proxyCsp, /connect-src 'none'/);
  assertMatch(proxyCsp, /frame-ancestors https:\/\/app\.acme\.example/);
  assertEquals(proxyCsp.includes('unsafe-inline'), false);

  const guestMeta = buildGuestCspMeta(safe);
  assertMatch(guestMeta, /^<meta http-equiv="Content-Security-Policy" content="/);
  assertMatch(guestMeta, /connect-src https:\/\/api\.acme\.example/);
  assertMatch(guestMeta, /script-src 'unsafe-inline' https:\/\/cdn\.acme\.example/);
  assertMatch(guestMeta, /frame-src 'none'/);
  assertMatch(guestMeta, /worker-src 'none'/);

  const directCsp = buildDirectResourceCspHeader({
    allowedHostOrigins: ['https://app.acme.example'],
    validatedCsp: safe,
  });
  assertMatch(directCsp, /^sandbox allow-scripts; frame-ancestors https:\/\/app\.acme\.example;/);

  // Permissions: fail-closed deny-all default (even without hostGrant) + bare feature names on intersection
  assertEquals(
    buildPermissionsAllowAttribute(),
    "camera 'none'; microphone 'none'; geolocation 'none'; clipboard-read 'none'; clipboard-write 'none'",
  );
  assertEquals(
    buildPermissionsAllowAttribute({ camera: true, clipboardWrite: true }),
    "camera 'none'; microphone 'none'; geolocation 'none'; clipboard-read 'none'; clipboard-write 'none'",
  );
  assertEquals(
    buildPermissionsAllowAttribute(
      { camera: true, clipboardWrite: true },
      { clipboardWrite: {} },
    ),
    "camera 'none'; microphone 'none'; geolocation 'none'; clipboard-read 'none'; clipboard-write",
  );

  // Public domains starting with fc/fd are allowed; IPv4-compatible & NAT64 IPv6 are blocked
  const pubCsp = sanitizeMcpUiCsp({
    connectDomains: ['https://fcm.googleapis.com', 'https://fdic.gov', 'https://fd.io'],
  });
  assertEquals(pubCsp.connectDomains, [
    'https://fcm.googleapis.com',
    'https://fdic.gov',
    'https://fd.io',
  ]);
  for (
    const ipv6Hostile of [
      'https://[::7f00:1]',
      'https://[64:ff9b::7f00:1]',
      'https://[2001::1]',
      'https://metadata.google.internal',
    ]
  ) {
    const err = assertThrows(
      () => sanitizeMcpUiCsp({ connectDomains: [ipv6Hostile] }),
      McpUiError,
    );
    assertEquals(err.code, 'MCP_UI_INVALID_CSP_ORIGIN');
  }

  // Malformed tool _meta.ui hides ONLY that tool without breaking discovery of healthy tools
  const mixed = filterModelVisibleTools([
    { name: 'healthy' },
    { name: 'broken', _meta: { ui: { visibility: ['both'] } } },
    { name: 'app_only', _meta: { ui: { visibility: ['app'] } } },
  ]);
  assertEquals(mixed.map((t) => t.name), ['healthy']);
});

Deno.test('MCP Apps pre-serialization bridge guards reject cycles, depth/node/byte bombs, prototype keys, and clamp dimensions', async () => {
  // Cyclic object rejected BEFORE serialization without stack overflow
  const cyclic: Record<string, unknown> = { a: 1 };
  cyclic.self = cyclic;
  const cycErr = assertThrows(() => validateBridgePayload(cyclic), McpUiError);
  assertEquals(cycErr.code, 'MCP_UI_PAYLOAD_CYCLE');

  // Depth limit (default 10)
  let deep: Record<string, unknown> = { leaf: 1 };
  for (let i = 0; i < 12; i++) deep = { nested: deep };
  const depthErr = assertThrows(() => validateBridgePayload(deep), McpUiError);
  assertEquals(depthErr.code, 'MCP_UI_PAYLOAD_DEPTH_EXCEEDED');

  // Node & byte caps (plus pre-parse byte cap)
  const manyNodes = Array.from({ length: 3000 }, (_, i) => i);
  const nodeErr = assertThrows(() => validateBridgePayload(manyNodes), McpUiError);
  assertEquals(nodeErr.code, 'MCP_UI_PAYLOAD_NODES_EXCEEDED');
  const hugeJson = JSON.stringify({ data: 'x'.repeat(70_000) });
  const byteErr = assertThrows(() => parseBridgePayloadJson(hugeJson), McpUiError);
  assertEquals(byteErr.code, 'MCP_UI_PAYLOAD_BYTES_EXCEEDED');

  // Prototype-pollution keys rejected
  for (
    const badJson of ['{"__proto__":{"polluted":true}}', '{"constructor":{}}', '{"prototype":{}}']
  ) {
    const protoErr = assertThrows(() => parseBridgePayloadJson(badJson), McpUiError);
    assertEquals(protoErr.code, 'MCP_UI_PAYLOAD_FORBIDDEN_KEY');
  }

  // Sandbox control classifier + JSON-RPC validation
  assertEquals(isSandboxControlMethod('ui/notifications/sandbox-proxy-ready'), true);
  assertEquals(isSandboxControlMethod('ui/notifications/sandbox-resource-ready'), true);
  assertEquals(isSandboxControlMethod('ui/notifications/size-changed'), false);

  const validMsg = validateMcpUiBridgeMessage({
    jsonrpc: '2.0',
    id: 1,
    method: 'ui/open-link',
    params: { url: 'https://docs.acme.example' },
  });
  assertEquals(validMsg.method, 'ui/open-link');
  const badMsgRes = await mcpUiBridgeMessageSchema['~standard'].validate({
    jsonrpc: '2.0',
    method: 'ui/open-link',
    params: {},
  });
  assertEquals('issues' in badMsgRes, true);

  // Arrays with named own properties or own __proto__ key are rejected
  const sneakyArr = [1] as unknown as Record<string, unknown>;
  sneakyArr.payload = 'x'.repeat(100_000);
  assertThrows(() => validateBridgePayload(sneakyArr), McpUiError);
  const protoArr: unknown[] = [];
  Object.defineProperty(protoArr, '__proto__', { value: { polluted: true }, enumerable: true });
  const arrProtoErr = assertThrows(() => validateBridgePayload(protoArr), McpUiError);
  assertEquals(arrProtoErr.code, 'MCP_UI_PAYLOAD_FORBIDDEN_KEY');

  // Huge dense/sparse arrays fail in O(1) with MCP_UI_PAYLOAD_NODES_EXCEEDED before key enumeration
  const hugeDense = new Array(20_000_000).fill(0);
  const startHuge = performance.now();
  const hugeArrErr = assertThrows(() => validateBridgePayload(hugeDense), McpUiError);
  const elapsedHugeMs = performance.now() - startHuge;
  assertEquals(hugeArrErr.code, 'MCP_UI_PAYLOAD_NODES_EXCEEDED');
  assertEquals(elapsedHugeMs < 500, true);
  const hugeSparse = new Array(5_000_000);
  const sparseErr = assertThrows(() => validateBridgePayload(hugeSparse), McpUiError);
  assertEquals(sparseErr.code, 'MCP_UI_PAYLOAD_NODES_EXCEEDED');

  // Bridge message validator accepts JSON-RPC responses, ping, and notifications/message
  assertEquals(
    validateMcpUiBridgeMessage({ jsonrpc: '2.0', id: 7, result: { ok: true } }).result,
    { ok: true },
  );
  assertEquals(
    validateMcpUiBridgeMessage({
      jsonrpc: '2.0',
      id: 'req-1',
      error: { code: -32601, message: 'Method not found' },
    }).error?.code,
    -32601,
  );
  assertEquals(
    validateMcpUiBridgeMessage({ jsonrpc: '2.0', id: 1, method: 'ping' }).method,
    'ping',
  );
  assertEquals(
    validateMcpUiBridgeMessage({
      jsonrpc: '2.0',
      method: 'notifications/message',
      params: { level: 'info', data: 'ready' },
    }).method,
    'notifications/message',
  );

  // Dimension clamping & leading+trailing resize throttle preserves final burst size
  assertEquals(clampWidgetDimensions({ width: 50, height: 9999 }), { width: 200, height: 2000 });
  const throttle = createDimensionThrottle({ minDeltaPx: 5, throttleMs: 100 });
  assertEquals(throttle.accept({ width: 400, height: 300 }, 1000), { width: 400, height: 300 });
  assertEquals(throttle.accept({ width: 500, height: 900 }, 1050), null); // queued trailing update
  assertEquals(throttle.remainingMs(1050), 50);
  assertEquals(throttle.flush(1050), null);
  assertEquals(throttle.flush(1100), { width: 500, height: 900 }); // trailing final size delivered!
  assertEquals(throttle.flush(1100), null);
  assertEquals(throttle.accept({ width: 502, height: 902 }, 1250), null); // delta < 5px
  assertEquals(throttle.accept({ width: 520, height: 900 }, 1250), { width: 520, height: 900 });
});
