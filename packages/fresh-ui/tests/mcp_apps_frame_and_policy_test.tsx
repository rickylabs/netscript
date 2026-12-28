import { assert, assertEquals, assertFalse, assertStringIncludes } from '@std/assert';
import { h, render as renderDom } from 'preact';
import { render as renderToString } from 'npm:preact-render-to-string@^6.8.4';
import { AppBridge } from '@modelcontextprotocol/ext-apps/app-bridge';
import { createA2uiSurfaceStore, createOriginCheckedLinkPolicy } from '@netscript/ai/a2ui';
import { A2UI_MCP_CATALOG_ID, MCP_CATALOG_DEFINITION } from '@netscript/ai/a2ui/mcp';
import { MCP_UI_STYLE_VARIABLE_KEYS } from '../token-config.ts';
import { A2uiSurface, createFreshUiA2uiRegistry, mountA2uiInMcpApp } from '../src/a2ui/mod.ts';
import { FRESH_UI_PACKAGE_VERSION } from '../src/package-metadata.generated.ts';
import {
  buildHtmlWidgetSrcdoc,
  computeMcpAppFrameAttributes,
  createMcpAppComponent,
  type HostMessageEventTarget,
  HTML_WIDGET_ZERO_NETWORK_CSP,
  HtmlWidgetFrame,
  MCP_APP_OUTER_PROXY_SANDBOX,
  McpAppFrame,
  OriginCheckedPostMessageTransport,
  resolveEffectiveMcpAppGrant,
  type TransportRejectionEvent,
  validateTwoOriginSandboxUrl,
} from '../src/mcp-apps/mod.ts';
import { flushPreactTicks, installMinimalDom } from './_fixtures/minimal-dom.ts';

function createMockHostEventBus(): {
  readonly hostWindow: HostMessageEventTarget;
  readonly dispatch: (event: MessageEvent) => void;
} {
  const listeners = new Set<(event: MessageEvent) => void>();
  return {
    hostWindow: {
      addEventListener(_type, listener) {
        listeners.add(listener);
      },
      removeEventListener(_type, listener) {
        listeners.delete(listener);
      },
    },
    dispatch(event) {
      for (const listener of [...listeners]) listener(event);
    },
  };
}

function makeMessageEvent(
  data: unknown,
  origin: string,
  source: unknown,
): MessageEvent {
  return { data, origin, source } as MessageEvent;
}

Deno.test('Declarative McpApp.htmlContent is denied by default unless allowModelHtmlApps: true', () => {
  const store = createA2uiSurfaceStore({ catalogs: [MCP_CATALOG_DEFINITION] });
  const created = store.processMessage({
    version: '1.0',
    createSurface: {
      surfaceId: 'mcp-deny-1',
      catalogId: A2UI_MCP_CATALOG_ID,
      components: [
        {
          id: 'root',
          component: 'McpApp',
          htmlContent: '<html><body><script>alert(1)</script></body></html>',
          allowedTools: ['delete_prod_db'],
        },
      ],
    },
  });
  assert(created.ok);

  const policyErrors: string[] = [];
  const registry = createFreshUiA2uiRegistry({
    extraEntries: [
      createMcpAppComponent({
        sandboxProxyUrl: 'https://sandbox.acme.example/proxy',
        hostOrigin: 'https://app.acme.example',
        onError: (err) => policyErrors.push(err.code),
      }),
    ],
  });

  const html = renderToString(
    h(A2uiSurface, {
      store,
      surfaceId: 'mcp-deny-1',
      catalogs: [MCP_CATALOG_DEFINITION],
      registry,
    }),
  );

  assertStringIncludes(html, 'data-a2ui-mcp-app-denied="MODEL_HTML_APPS_DISABLED"');
  assertFalse(html.includes('<iframe'), 'Denied McpApp.htmlContent must mount ZERO iframes');
  assertEquals(policyErrors, ['MODEL_HTML_APPS_DISABLED']);
});

Deno.test('resolveEffectiveMcpAppGrant strictly intersects allowedTools, allowedFunctions, data.paths, csp, and permissions', () => {
  const decision = resolveEffectiveMcpAppGrant(
    {
      resourceUri: 'ui://acme/editor',
      allowedTools: ['read_rows', 'drop_table', 'read_rows'],
      allowedFunctions: ['transformData', 'evilFn'],
      data: {
        paths: {
          publicSummary: '/summary',
          hostSecret: '/internal/secret',
          unlisted: '/other',
        },
      },
      csp: {
        connectDomains: ['https://api.acme.example', 'https://evil.attacker.example'],
        resourceDomains: ['https://cdn.acme.example', 'http://localhost:8080'],
      },
      permissions: {
        clipboardWrite: true,
        camera: true,
      },
    },
    {
      sandboxProxyUrl: 'https://sandbox.acme.example/proxy',
      hostOrigin: 'https://app.acme.example',
      resolveResource: (uri) =>
        uri === 'ui://acme/editor'
          ? {
            html: '<div>trusted resource</div>',
            csp: {
              connectDomains: ['https://api.acme.example', 'https://extra.acme.example'],
              resourceDomains: ['https://cdn.acme.example'],
            },
            permissions: { clipboardWrite: {}, camera: {} },
          }
          : undefined,
      allowedTools: ['read_rows', 'write_note'],
      allowedFunctions: ['transformData'],
      allowedDataPaths: ['/summary', '/internal/secret'],
      allowedCsp: {
        connectDomains: ['https://api.acme.example'],
        resourceDomains: ['https://cdn.acme.example'],
      },
      allowedPermissions: { clipboardWrite: true },
    },
    // Surface visibility manifest marks ONLY /summary as guest-readable (NOT /internal/secret).
    new Set(['/summary']),
  );

  assert(decision.allowed);
  assertEquals(decision.grant.source, 'trusted-resource');
  assertEquals(decision.grant.allowedTools, ['read_rows']);
  assertEquals(decision.grant.allowedFunctions, ['transformData']);
  assertEquals(decision.grant.dataPaths, { publicSummary: '/summary' });
  assertEquals(decision.grant.csp, {
    connectDomains: ['https://api.acme.example'],
    resourceDomains: ['https://cdn.acme.example'],
  });
  assertEquals(decision.grant.permissions, { clipboardWrite: {} });
});

Deno.test('McpAppFrame fails closed on same-origin sandboxProxyUrl and preserves h("iframe", { key }) contract', () => {
  // Same-origin MUST fail closed
  const sameOrigin = validateTwoOriginSandboxUrl(
    'https://app.acme.example/sandbox',
    'https://app.acme.example',
  );
  assertFalse(sameOrigin.ok);

  const blockedHtml = renderToString(
    h(McpAppFrame, {
      sandboxProxyUrl: 'https://app.acme.example/sandbox',
      hostOrigin: 'https://app.acme.example',
      resourceHtml: '<div>app</div>',
    }),
  );
  assertStringIncludes(blockedHtml, 'data-mcp-app-state="blocked"');
  assertFalse(blockedHtml.includes('<iframe'));

  // Waiting state while resourceHtml is undefined
  const waitingHtml = renderToString(
    h(McpAppFrame, {
      sandboxProxyUrl: 'https://sandbox.acme.example/proxy',
      hostOrigin: 'https://app.acme.example',
    }),
  );
  assertStringIncludes(waitingHtml, 'data-mcp-app-state="waiting-resource"');
  assertFalse(waitingHtml.includes('<iframe'));

  // Valid two-origin frame attributes & keyed VNode check
  const attrsA = computeMcpAppFrameAttributes({
    sandboxProxyUrl: 'https://sandbox.acme.example/proxy',
    hostOrigin: 'https://app.acme.example',
    resourceUri: 'ui://acme/v1',
  });
  const attrsB = computeMcpAppFrameAttributes({
    sandboxProxyUrl: 'https://sandbox.acme.example/proxy',
    hostOrigin: 'https://app.acme.example',
    resourceUri: 'ui://acme/v2',
  });
  assert(attrsA.ok && attrsB.ok);
  assertEquals(attrsA.attributes.sandbox, MCP_APP_OUTER_PROXY_SANDBOX);
  assertEquals(attrsA.attributes.referrerpolicy, 'no-referrer');
  assert(attrsA.attributes.key !== attrsB.attributes.key);

  // Render VNode directly to verify `h('iframe', { key })` produces a real keyed iframe VNode!
  const dom = installMinimalDom();
  try {
    renderDom(
      h(McpAppFrame, {
        sandboxProxyUrl: 'https://sandbox.acme.example/proxy',
        hostOrigin: 'https://app.acme.example',
        resourceUri: 'ui://acme/v1',
        resourceHtml: '<div>ok</div>',
      }),
      dom.container,
    );
    const iframeEl = dom.container.querySelector((el) => el.localName === 'iframe');
    assert(iframeEl !== null);
    assertEquals(iframeEl.getAttribute('sandbox'), MCP_APP_OUTER_PROXY_SANDBOX);
    assertEquals(iframeEl.getAttribute('referrerpolicy'), 'no-referrer');
    assertEquals(iframeEl.getAttribute('data-mcp-app-origin'), 'https://sandbox.acme.example');
    renderDom(null, dom.container);
  } finally {
    dom.restore();
  }
});

Deno.test('OriginCheckedPostMessageTransport + AppBridge enforces origin/source, reserved methods, maxOutstandingRequests, 76-key styles, clamping, and open-link', async () => {
  const sandboxOrigin = 'https://sandbox.acme.example';
  const sent: { readonly msg: unknown; readonly targetOrigin: string }[] = [];
  const rejections: TransportRejectionEvent[] = [];
  const iframeWindow = {
    postMessage(msg: unknown, targetOrigin: string): void {
      sent.push({ msg, targetOrigin });
    },
  };
  const wrongWindow = {
    postMessage(): void {},
  };

  const bus = createMockHostEventBus();
  const transport = new OriginCheckedPostMessageTransport({
    sandboxOrigin,
    targetWindow: iframeWindow,
    hostWindow: bus.hostWindow,
    maxOutstandingRequests: 2,
    onRejectedMessage: (rej) => rejections.push(rej),
  });

  const { resolveMcpUiHostStyles } = await import('../token-config.ts');
  const resolved76 = resolveMcpUiHostStyles('studio-utility', 'dark');
  assertEquals(Object.keys(resolved76.variables).length, 76);

  const bridge = new AppBridge(
    null,
    { name: 'netscript-test-host', version: '0.0.10' },
    { openLinks: {}, serverTools: {} },
    { hostContext: { theme: 'dark', styles: { variables: { ...resolved76.variables } } } },
  );

  let proxyReadyCount = 0;
  let initializedCount = 0;
  const clampedHeights: number[] = [];
  const openedLinks: string[] = [];
  const linkPolicy = createOriginCheckedLinkPolicy({
    privilegedOrigins: ['https://admin.acme.example'],
  });

  // Deferred resolvers for testing maxOutstandingRequests
  const pendingToolResolvers: (() => void)[] = [];
  bridge.oncalltool = () =>
    new Promise((resolve) => {
      pendingToolResolvers.push(() => resolve({ content: [{ type: 'text', text: 'done' }] }));
    });

  bridge.onsandboxready = () => {
    proxyReadyCount += 1;
    void bridge.sendSandboxResourceReady({ html: '<div>guest</div>', sandbox: 'allow-scripts' });
  };
  bridge.oninitialized = () => {
    initializedCount += 1;
  };
  bridge.onsizechange = (params) => {
    if (typeof params.height === 'number') {
      clampedHeights.push(Math.min(2000, Math.max(100, Math.round(params.height))));
    }
  };
  bridge.onopenlink = (params) => {
    const decision = linkPolicy.evaluate({
      url: params.url,
      source: 'model',
      requireUserActivation: true,
      userActivated: false,
    });
    if (!decision.allowed) return Promise.resolve({ isError: true });
    openedLinks.push(decision.url);
    return Promise.resolve({ isError: false });
  };

  await bridge.connect(transport);

  // 1. Wrong source dropped
  bus.dispatch(
    makeMessageEvent(
      { jsonrpc: '2.0', method: 'ui/notifications/sandbox-proxy-ready', params: {} },
      sandboxOrigin,
      wrongWindow,
    ),
  );
  assertEquals(rejections.at(-1)?.code, 'SOURCE_MISMATCH');
  assertEquals(proxyReadyCount, 0);

  // 2. Wrong origin dropped
  bus.dispatch(
    makeMessageEvent(
      { jsonrpc: '2.0', method: 'ui/notifications/sandbox-proxy-ready', params: {} },
      'https://evil.attacker.example',
      iframeWindow,
    ),
  );
  assertEquals(rejections.at(-1)?.code, 'ORIGIN_MISMATCH');
  assertEquals(proxyReadyCount, 0);

  // 3. Guest-forged reserved sandbox-resource-ready inbound dropped
  bus.dispatch(
    makeMessageEvent(
      {
        jsonrpc: '2.0',
        method: 'ui/notifications/sandbox-resource-ready',
        params: { html: '<script>pwn</script>' },
      },
      sandboxOrigin,
      iframeWindow,
    ),
  );
  assertEquals(rejections.at(-1)?.code, 'RESERVED_SANDBOX_METHOD');

  // 4. Prototype-polluting payload dropped pre-serialization
  const protoPayload = JSON.parse(
    '{"jsonrpc":"2.0","method":"ping","params":{"__proto__":{"a":1}}}',
  );
  bus.dispatch(makeMessageEvent(protoPayload, sandboxOrigin, iframeWindow));
  assertEquals(rejections.at(-1)?.code, 'INVALID_PAYLOAD');

  // 5. Genuine sandbox-proxy-ready -> host sends sandbox-resource-ready strictly to sandboxOrigin
  bus.dispatch(
    makeMessageEvent(
      { jsonrpc: '2.0', method: 'ui/notifications/sandbox-proxy-ready', params: {} },
      sandboxOrigin,
      iframeWindow,
    ),
  );
  await flushPreactTicks();
  assertEquals(proxyReadyCount, 1);
  assertEquals(sent.length, 1);
  assertEquals(sent[0]?.targetOrigin, sandboxOrigin);

  // 6. Complete ui/initialize -> response carries ALL 76 McpUiStyleVariableKey variables!
  bus.dispatch(
    makeMessageEvent(
      {
        jsonrpc: '2.0',
        id: 1,
        method: 'ui/initialize',
        params: {
          appInfo: { name: 'demo-guest', version: '1.0.0' },
          appCapabilities: {},
          protocolVersion: '2026-01-26',
        },
      },
      sandboxOrigin,
      iframeWindow,
    ),
  );
  await flushPreactTicks();
  const initResp = sent.find((item) =>
    typeof item.msg === 'object' && item.msg !== null &&
    (item.msg as Record<string, unknown>).id === 1
  );
  assert(initResp !== undefined, 'Expected ui/initialize JSON-RPC response');
  assertEquals(initResp.targetOrigin, sandboxOrigin);
  const hostVars = (initResp.msg as Record<
    string,
    Record<string, Record<string, Record<string, Record<string, string>>>>
  >).result
    ?.hostContext?.styles?.variables;
  assert(hostVars !== undefined);
  for (const key of MCP_UI_STYLE_VARIABLE_KEYS) {
    assert(
      typeof hostVars[key] === 'string' && hostVars[key].length > 0,
      `Missing style key ${key}`,
    );
  }

  // 7. Complete ui/notifications/initialized
  bus.dispatch(
    makeMessageEvent(
      { jsonrpc: '2.0', method: 'ui/notifications/initialized', params: {} },
      sandboxOrigin,
      iframeWindow,
    ),
  );
  await flushPreactTicks();
  assertEquals(initializedCount, 1);

  // 8. Bound concurrent outstanding requests (maxOutstandingRequests = 2 -> 3rd rejected with -32000)
  bus.dispatch(
    makeMessageEvent(
      { jsonrpc: '2.0', id: 't1', method: 'tools/call', params: { name: 'a', arguments: {} } },
      sandboxOrigin,
      iframeWindow,
    ),
  );
  bus.dispatch(
    makeMessageEvent(
      { jsonrpc: '2.0', id: 't2', method: 'tools/call', params: { name: 'b', arguments: {} } },
      sandboxOrigin,
      iframeWindow,
    ),
  );
  bus.dispatch(
    makeMessageEvent(
      { jsonrpc: '2.0', id: 't3', method: 'tools/call', params: { name: 'c', arguments: {} } },
      sandboxOrigin,
      iframeWindow,
    ),
  );
  assertEquals(rejections.at(-1)?.code, 'MAX_OUTSTANDING_REQUESTS');
  assertEquals(transport.outstandingRequestCount, 2);
  const t3Err = sent.find((item) =>
    typeof item.msg === 'object' && item.msg !== null &&
    (item.msg as Record<string, unknown>).id === 't3'
  );
  assertEquals(
    ((t3Err?.msg as Record<string, Record<string, unknown>>)?.error)?.code,
    -32000,
  );

  // Resolve t1 & t2 -> budget frees back to 0!
  await flushPreactTicks();
  assertEquals(pendingToolResolvers.length, 2);
  for (const resolve of pendingToolResolvers) resolve();
  await flushPreactTicks();
  assertEquals(transport.outstandingRequestCount, 0);

  // 9. ui/open-link without user activation returns { isError: true }
  bus.dispatch(
    makeMessageEvent(
      {
        jsonrpc: '2.0',
        id: 'link1',
        method: 'ui/open-link',
        params: { url: 'https://docs.acme.example' },
      },
      sandboxOrigin,
      iframeWindow,
    ),
  );
  await flushPreactTicks();
  assertEquals(openedLinks.length, 0);
  const linkResp = sent.find((item) =>
    typeof item.msg === 'object' && item.msg !== null &&
    (item.msg as Record<string, unknown>).id === 'link1'
  );
  assertEquals(
    ((linkResp?.msg as Record<string, Record<string, unknown>>)?.result)?.isError,
    true,
  );

  // 10. ui/notifications/size-changed clamps extreme heights
  bus.dispatch(
    makeMessageEvent(
      { jsonrpc: '2.0', method: 'ui/notifications/size-changed', params: { height: 99999 } },
      sandboxOrigin,
      iframeWindow,
    ),
  );
  await flushPreactTicks();
  assertEquals(clampedHeights, [2000]);

  await bridge.close();
});

Deno.test('HtmlWidgetFrame is disabled by default and enforces opaque sandbox, zero-network CSP, and 32 KiB cap when opted in', () => {
  // Default: disabled, ZERO iframes!
  const disabledHtml = renderToString(
    h(HtmlWidgetFrame, { html: '<div>Hello</div>' }),
  );
  assertStringIncludes(disabledHtml, 'data-html-widget-state="disabled"');
  assertFalse(disabledHtml.includes('<iframe'));

  // Opted in: opaque sandbox="allow-scripts" (NEVER allow-same-origin) + zero-network CSP
  const activeHtml = renderToString(
    h(HtmlWidgetFrame, {
      html: '<svg><circle r="10"/></svg>',
      allowUntrustedHtmlWidgets: true,
      guestTokensCss: ':root { --ns-accent: #0055ff; }',
      colorScheme: 'dark',
    }),
  );
  assertStringIncludes(activeHtml, 'data-html-widget-state="active"');
  assertStringIncludes(activeHtml, 'sandbox="allow-scripts"');
  assertFalse(activeHtml.includes('allow-same-origin'));
  assertStringIncludes(activeHtml, HTML_WIDGET_ZERO_NETWORK_CSP);
  assertStringIncludes(activeHtml, '--ns-accent: #0055ff;');

  // Exceeding 32 KiB cap is rejected with zero iframe
  const oversized = 'x'.repeat(33_000);
  const rejectedHtml = renderToString(
    h(HtmlWidgetFrame, { html: oversized, allowUntrustedHtmlWidgets: true }),
  );
  assertStringIncludes(rejectedHtml, 'data-html-widget-state="rejected"');
  assertFalse(rejectedHtml.includes('<iframe'));
});

Deno.test('resolveEffectiveMcpAppGrant rejects unresolved ui:// URIs even with allowModelHtmlApps: true and decodes opted-in url_encoded HTML', () => {
  const missingUi = resolveEffectiveMcpAppGrant(
    { htmlContent: 'ui://acme/nonexistent' },
    {
      sandboxProxyUrl: 'https://sandbox.acme.example/proxy',
      hostOrigin: 'https://app.acme.example',
      allowModelHtmlApps: true,
      resolveResource: () => undefined,
    },
  );
  assertFalse(missingUi.allowed);
  assertEquals(missingUi.code, 'MISSING_RESOURCE_CONTENT');

  const malformedEncoded = resolveEffectiveMcpAppGrant(
    { htmlContent: 'url_encoded:%E0%A4%A' },
    {
      sandboxProxyUrl: 'https://sandbox.acme.example/proxy',
      hostOrigin: 'https://app.acme.example',
      allowModelHtmlApps: true,
    },
  );
  assertFalse(malformedEncoded.allowed);
  assertEquals(malformedEncoded.code, 'INVALID_HTML_CONTENT');

  const optedIn = resolveEffectiveMcpAppGrant(
    {
      htmlContent: 'url_encoded:%3Cdiv%3Eopted-in%3C%2Fdiv%3E',
      allowedTools: ['safe_tool', 'forbidden_tool'],
    },
    {
      sandboxProxyUrl: 'https://sandbox.acme.example/proxy',
      hostOrigin: 'https://app.acme.example',
      allowModelHtmlApps: true,
      allowedTools: ['safe_tool'],
    },
  );
  assert(optedIn.allowed);
  assertEquals(optedIn.grant.source, 'model-html');
  assertEquals(optedIn.grant.html, '<div>opted-in</div>');
  assertEquals(optedIn.grant.allowedTools, ['safe_tool']);
});

Deno.test('OriginCheckedPostMessageTransport rejects duplicate in-flight request IDs and distinguishes number vs string IDs', async () => {
  const { hostWindow, dispatch } = createMockHostEventBus();
  const sent: Array<{ data: unknown; targetOrigin: string }> = [];
  const targetWindow = {
    postMessage(data: unknown, targetOrigin: string) {
      sent.push({ data, targetOrigin });
    },
  };
  const rejections: TransportRejectionEvent[] = [];
  const delivered: unknown[] = [];

  const transport = new OriginCheckedPostMessageTransport({
    sandboxOrigin: 'https://sandbox.acme.example',
    targetWindow,
    hostWindow,
    maxOutstandingRequests: 32,
    onRejectedMessage: (r) => rejections.push(r),
  });
  transport.onmessage = (msg) => delivered.push(msg);
  await transport.start();

  // Fill all 32 slots with distinct IDs 0..31
  for (let i = 0; i < 32; i += 1) {
    dispatch(
      makeMessageEvent(
        { jsonrpc: '2.0', id: i, method: 'tools/call', params: { name: 'ping' } },
        'https://sandbox.acme.example',
        targetWindow,
      ),
    );
  }
  assertEquals(delivered.length, 32);
  assertEquals(transport.outstandingRequestCount, 32);

  // Reusing in-flight ID 0 MUST be rejected with -32600 and NEVER delivered
  for (let i = 0; i < 10; i += 1) {
    dispatch(
      makeMessageEvent(
        { jsonrpc: '2.0', id: 0, method: 'tools/call', params: { name: 'ping' } },
        'https://sandbox.acme.example',
        targetWindow,
      ),
    );
  }
  assertEquals(delivered.length, 32);
  assertEquals(rejections.filter((r) => r.code === 'DUPLICATE_REQUEST_ID').length, 10);
  const dupError = sent.at(-1)?.data as { error?: { code?: number } };
  assertEquals(dupError.error?.code, -32600);
  await transport.close();

  // Separate transport with maxOutstandingRequests: 1 verifies numeric 7 vs string "7" do not collide
  const bus2 = createMockHostEventBus();
  const sent2: Array<{ data: unknown; targetOrigin: string }> = [];
  const target2 = {
    postMessage(data: unknown, targetOrigin: string) {
      sent2.push({ data, targetOrigin });
    },
  };
  const delivered2: unknown[] = [];
  const rejections2: TransportRejectionEvent[] = [];
  const t2 = new OriginCheckedPostMessageTransport({
    sandboxOrigin: 'https://sandbox.acme.example',
    targetWindow: target2,
    hostWindow: bus2.hostWindow,
    maxOutstandingRequests: 1,
    onRejectedMessage: (r) => rejections2.push(r),
  });
  t2.onmessage = (msg) => delivered2.push(msg);
  await t2.start();

  bus2.dispatch(
    makeMessageEvent(
      { jsonrpc: '2.0', id: 7, method: 'tools/call', params: { name: 'ping' } },
      'https://sandbox.acme.example',
      target2,
    ),
  );
  bus2.dispatch(
    makeMessageEvent(
      { jsonrpc: '2.0', id: '7', method: 'tools/call', params: { name: 'ping' } },
      'https://sandbox.acme.example',
      target2,
    ),
  );
  assertEquals(delivered2.length, 1);
  assertEquals(rejections2[0]?.code, 'MAX_OUTSTANDING_REQUESTS');
  assertEquals((sent2.at(-1)?.data as { error?: { code?: number } }).error?.code, -32000);

  // Replying to numeric 7 frees slot 7 so string "7" now succeeds
  await t2.send({ jsonrpc: '2.0', id: 7, result: {} });
  assertEquals(t2.outstandingRequestCount, 0);
  bus2.dispatch(
    makeMessageEvent(
      { jsonrpc: '2.0', id: '7', method: 'tools/call', params: { name: 'ping' } },
      'https://sandbox.acme.example',
      target2,
    ),
  );
  assertEquals(delivered2.length, 2);
  await t2.close();
});

Deno.test('McpApp policy hardens prototype inheritance, mixed-case ui://, malformed CSP, writableDataPaths, key hash, and HtmlWidget script escape', () => {
  // Prototype-inherited allowModelHtmlApps: true MUST be ignored
  const inheritedProto = Object.create({ allowModelHtmlApps: true }) as {
    sandboxProxyUrl: string;
    hostOrigin: string;
  };
  inheritedProto.sandboxProxyUrl = 'https://sandbox.acme.example/proxy';
  inheritedProto.hostOrigin = 'https://app.acme.example';
  const protoResult = resolveEffectiveMcpAppGrant(
    { htmlContent: '<div>smuggle</div>' },
    inheritedProto,
  );
  assertFalse(protoResult.allowed);
  assertEquals(protoResult.code, 'MODEL_HTML_APPS_DISABLED');

  // Mixed-case, padded, and url_encoded ui:// URIs MUST go through resolver and fail closed if missing
  for (
    const variant of [
      'UI://acme/missing',
      '  ui://acme/missing',
      'url_encoded:ui%3A%2F%2Facme%2Fmissing',
    ]
  ) {
    const res = resolveEffectiveMcpAppGrant(
      { htmlContent: variant },
      {
        sandboxProxyUrl: 'https://sandbox.acme.example/proxy',
        hostOrigin: 'https://app.acme.example',
        allowModelHtmlApps: true,
        resolveResource: () => undefined,
      },
    );
    assertFalse(res.allowed);
    assertEquals(res.code, 'MISSING_RESOURCE_CONTENT');
  }

  // Malformed array-like CSP and separate writableDataPaths narrowing do not throw
  const malformedCsp: { connectDomains?: readonly string[] } = {};
  Reflect.set(malformedCsp, 'connectDomains', { length: 1, 0: 'https://api.acme.example' });
  const narrowed = resolveEffectiveMcpAppGrant(
    {
      resourceUri: 'ui://acme/app',
      data: { paths: { view: '/public/view', edit: '/public/edit' } },
      csp: malformedCsp,
    },
    {
      sandboxProxyUrl: 'https://sandbox.acme.example/proxy',
      hostOrigin: 'https://app.acme.example',
      allowedDataPaths: ['/public/view', '/public/edit'],
      writableDataPaths: ['/public/edit'],
      allowedCsp: { connectDomains: ['https://api.acme.example'] },
      resolveResource: () => ({ html: '<div>ok</div>' }),
    },
    new Set(['/public/view', '/public/edit']),
  );
  assert(narrowed.allowed);
  assertEquals(narrowed.grant.dataPaths, { view: '/public/view', edit: '/public/edit' });
  assertEquals(narrowed.grant.writableDataPaths, { edit: '/public/edit' });
  assertEquals(narrowed.grant.csp.connectDomains, undefined);

  // Changing resourceHtml changes computeMcpAppFrameAttributes key so iframe remounts cleanly
  const k1 = computeMcpAppFrameAttributes({
    sandboxProxyUrl: 'https://sandbox.acme.example/proxy',
    hostOrigin: 'https://app.acme.example',
    resourceUri: 'ui://acme/app',
    resourceHtml: '<div>v1</div>',
  });
  const k2 = computeMcpAppFrameAttributes({
    sandboxProxyUrl: 'https://sandbox.acme.example/proxy',
    hostOrigin: 'https://app.acme.example',
    resourceUri: 'ui://acme/app',
    resourceHtml: '<div>v2</div>',
  });
  assert(k1.ok && k2.ok);
  assert(k1.attributes.key !== k2.attributes.key);

  // buildHtmlWidgetSrcdoc escapes </script> in mountId
  const built = buildHtmlWidgetSrcdoc({
    html: '<p>safe</p>',
    mountId: 'evil</script><script>alert(1)</script>',
  });
  assert(built.ok);
  assertFalse(built.srcdoc.includes('evil</script>'));
  assertStringIncludes(built.srcdoc, 'evil\\u003c/script>');
});

Deno.test('McpApp guest write suppresses echo on active bridge and delivers fresh data on remount', async () => {
  // Verify live McpApp guest write updates store without echoing tool-input, AND remount sends fresh value
  const dom = installMinimalDom();
  try {
    const store = createA2uiSurfaceStore({ catalogs: [MCP_CATALOG_DEFINITION] });
    const created = store.processMessage({
      version: '1.0',
      createSurface: {
        surfaceId: 'sync-1',
        catalogId: A2UI_MCP_CATALOG_ID,
        components: [
          {
            id: 'root',
            component: 'McpApp',
            htmlContent: 'ui://acme/counter',
            data: { paths: { count: '/count' } },
          },
        ],
        dataModel: { count: 4 },
      },
    });
    assert(created.ok);

    const registry = createFreshUiA2uiRegistry({
      extraEntries: [
        createMcpAppComponent({
          sandboxProxyUrl: 'https://sandbox.acme.example/proxy',
          hostOrigin: 'https://app.acme.example',
          allowedDataPaths: ['/count'],
          resolveResource: (uri) =>
            uri === 'ui://acme/counter' ? { html: '<div>counter</div>' } : undefined,
        }),
      ],
    });

    const bus = createMockHostEventBus();
    const origAdd = globalThis.addEventListener;
    const origRemove = globalThis.removeEventListener;
    const origCreateElement = dom.document.createElement;
    const origCreateElementNS = dom.document.createElementNS;
    let activeSent: Array<{ data: Record<string, unknown>; targetOrigin: string }> = [];
    let activeContentWindow: { postMessage(data: unknown, targetOrigin: string): void } | undefined;

    const attachIframeWindow = (
      tag: string,
      el: ReturnType<typeof origCreateElement>,
    ): ReturnType<typeof origCreateElement> => {
      if (tag.toLowerCase() === 'iframe') {
        activeSent = [];
        activeContentWindow = {
          postMessage(data: unknown, targetOrigin: string) {
            activeSent.push({ data: data as Record<string, unknown>, targetOrigin });
          },
        };
        el.contentWindow = activeContentWindow;
      }
      return el;
    };

    Object.defineProperty(globalThis, 'addEventListener', {
      configurable: true,
      writable: true,
      value: (type: string, listener: EventListenerOrEventListenerObject) => {
        if (type === 'message' && typeof listener === 'function') {
          bus.hostWindow.addEventListener('message', listener as (event: MessageEvent) => void);
          return;
        }
        origAdd.call(globalThis, type, listener);
      },
    });
    Object.defineProperty(globalThis, 'removeEventListener', {
      configurable: true,
      writable: true,
      value: (type: string, listener: EventListenerOrEventListenerObject) => {
        if (type === 'message' && typeof listener === 'function') {
          bus.hostWindow.removeEventListener('message', listener as (event: MessageEvent) => void);
          return;
        }
        origRemove.call(globalThis, type, listener);
      },
    });
    (dom.document as { createElement: typeof origCreateElement }).createElement = (tag: string) =>
      attachIframeWindow(tag, origCreateElement(tag));
    (dom.document as { createElementNS: typeof origCreateElementNS }).createElementNS = (
      ns: string,
      tag: string,
    ) => attachIframeWindow(tag, origCreateElementNS(ns, tag));

    try {
      const mountAndInitialize = async (): Promise<{
        readonly sent: Array<{ data: Record<string, unknown>; targetOrigin: string }>;
        readonly dispatchFromGuest: (data: unknown) => void;
      }> => {
        renderDom(
          h(A2uiSurface, {
            store,
            surfaceId: 'sync-1',
            registry,
            guestReadablePaths: new Set(['/count']),
          }),
          dom.container,
        );
        await flushPreactTicks();

        const iframe = dom.container.querySelector((el) => el.localName === 'iframe');
        assert(iframe && activeContentWindow, 'Expected mounted McpApp iframe with contentWindow');
        const sent = activeSent;
        const win = activeContentWindow;

        const dispatchFromGuest = (data: unknown) => {
          bus.dispatch(makeMessageEvent(data, 'https://sandbox.acme.example', win));
        };

        dispatchFromGuest({
          jsonrpc: '2.0',
          method: 'ui/notifications/sandbox-proxy-ready',
          params: {},
        });
        await flushPreactTicks();
        dispatchFromGuest({
          jsonrpc: '2.0',
          id: 1,
          method: 'ui/initialize',
          params: {
            protocolVersion: '2026-01-26',
            appInfo: { name: 'counter', version: '1.0.0' },
            appCapabilities: {},
          },
        });
        await flushPreactTicks();
        dispatchFromGuest({ jsonrpc: '2.0', method: 'ui/notifications/initialized', params: {} });
        await flushPreactTicks();

        return { sent, dispatchFromGuest };
      };

      const session1 = await mountAndInitialize();
      const initialToolInputs = session1.sent.filter((m) =>
        m.data.method === 'ui/notifications/tool-input'
      );
      assertEquals(initialToolInputs.length, 1);
      assertEquals(
        ((initialToolInputs[0]!.data.params as Record<string, unknown>).arguments as Record<
          string,
          unknown
        >).data,
        { count: 4 },
      );

      // Guest writes count = 5 via ui/update-model-context
      session1.dispatchFromGuest({
        jsonrpc: '2.0',
        id: 2,
        method: 'ui/update-model-context',
        params: { structuredContent: { count: 5 } },
      });
      await flushPreactTicks();

      // Store MUST reflect 5, and active bridge MUST NOT echo tool-input back
      assertEquals(store.getSurface('sync-1')?.dataModel.count, 5);
      const afterGuestWriteInputs = session1.sent.filter((m) =>
        m.data.method === 'ui/notifications/tool-input'
      );
      assertEquals(afterGuestWriteInputs.length, 1);

      // Host external update count = 6 MUST push to active bridge
      store.processMessage({
        version: '1.0',
        updateDataModel: { surfaceId: 'sync-1', path: '/count', value: 6 },
      });
      await flushPreactTicks();
      const afterHostUpdateInputs = session1.sent.filter((m) =>
        m.data.method === 'ui/notifications/tool-input'
      );
      assertEquals(afterHostUpdateInputs.length, 2);
      assertEquals(
        ((afterHostUpdateInputs[1]!.data.params as Record<string, unknown>).arguments as Record<
          string,
          unknown
        >).data,
        { count: 6 },
      );

      // Guest writes count = 7, then frame unmounts and remounts -> remounted guest MUST receive fresh 7!
      session1.dispatchFromGuest({
        jsonrpc: '2.0',
        id: 3,
        method: 'ui/update-model-context',
        params: { structuredContent: { count: 7 } },
      });
      await flushPreactTicks();
      assertEquals(store.getSurface('sync-1')?.dataModel.count, 7);

      // Unmount and remount
      renderDom(null, dom.container);
      await flushPreactTicks();
      const session2 = await mountAndInitialize();
      const remountToolInputs = session2.sent.filter((m) =>
        m.data.method === 'ui/notifications/tool-input'
      );
      assertEquals(remountToolInputs.length, 1);
      assertEquals(
        ((remountToolInputs[0]!.data.params as Record<string, unknown>).arguments as Record<
          string,
          unknown
        >).data,
        { count: 7 },
      );

      renderDom(null, dom.container);
    } finally {
      Object.defineProperty(globalThis, 'addEventListener', {
        configurable: true,
        writable: true,
        value: origAdd,
      });
      Object.defineProperty(globalThis, 'removeEventListener', {
        configurable: true,
        writable: true,
        value: origRemove,
      });
    }
  } finally {
    dom.restore();
  }
});

Deno.test('McpAppFrame wraps all states in shared host chrome, never asserts Sandboxed before initialized, surfaces blocked error code visibly, and sizes iframe via CSS custom property', () => {
  const blocked = renderToString(
    h(McpAppFrame, {
      sandboxProxyUrl: 'https://console.netscript.app/mcp-sandbox',
      hostOrigin: 'https://console.netscript.app',
      resourceUri: 'ui://netscript/traffic-split',
      resourceHtml: '<div>blocked</div>',
    }),
  );
  assertStringIncludes(blocked, 'data-part="chrome"');
  assertStringIncludes(blocked, 'data-part="source-row"');
  assertStringIncludes(blocked, 'ui://netscript/traffic-split');
  assertStringIncludes(blocked, 'INVALID_SANDBOX_PROXY_URL');
  assertStringIncludes(blocked, 'data-part="error-notice"');
  assertFalse(blocked.includes('data-part="trust"'));
  assertFalse(blocked.includes('Sandboxed'));
  assertFalse(blocked.includes('data-part="display-toggle"'));
  assertFalse(blocked.includes('data-part="token-sync"'));
  assertEquals(blocked.split('M20 13c0 5-3.5 7.5-7.66 8.95').length - 1, 1);

  const waiting = renderToString(
    h(McpAppFrame, {
      sandboxProxyUrl: 'https://sandbox.netscript.app/mcp-sandbox',
      hostOrigin: 'https://console.netscript.app',
      resourceUri: 'ui://netscript/traffic-split',
    }),
  );
  assertStringIncludes(waiting, 'data-part="chrome"');
  assertStringIncludes(waiting, 'data-part="loading-skeleton"');
  assertStringIncludes(waiting, 'Verifying origin…');
  assertFalse(waiting.includes('data-part="trust"'));
  assertFalse(waiting.includes('Sandboxed'));
  assertFalse(waiting.includes('data-part="display-toggle"'));

  const mounting = renderToString(
    h(McpAppFrame, {
      sandboxProxyUrl: 'https://sandbox.netscript.app/mcp-sandbox',
      hostOrigin: 'https://console.netscript.app',
      resourceUri: 'ui://netscript/traffic-split',
      resourceHtml: '<div>guest</div>',
      initialHeight: 360,
    }),
  );
  assertStringIncludes(mounting, '<dialog open');
  assertStringIncludes(mounting, 'data-display-mode="inline"');
  assertStringIncludes(mounting, '--ns-mcp-app-height: 360px');
  assertStringIncludes(mounting, 'Connecting…');
  assertFalse(mounting.includes('data-part="trust"'));
  assertFalse(mounting.includes('Sandboxed'));
});

Deno.test('McpAppFrame binds verification to guest identity, recovers from INVALID_HOST_STYLES, and defaults guest display-mode requests to inline', async () => {
  const dom = installMinimalDom();
  const bus = createMockHostEventBus();
  const origAdd = globalThis.addEventListener;
  const origRemove = globalThis.removeEventListener;
  const origCreateElement = dom.document.createElement;
  const origCreateElementNS = dom.document.createElementNS;
  let activeSent: Array<{ data: Record<string, unknown>; targetOrigin: string }> = [];
  let activeWin: { postMessage(data: unknown, targetOrigin: string): void } | undefined;

  const attachIframe = (
    tag: string,
    el: ReturnType<typeof origCreateElement>,
  ): ReturnType<typeof origCreateElement> => {
    if (tag.toLowerCase() === 'iframe') {
      activeSent = [];
      activeWin = {
        postMessage(data: unknown, targetOrigin: string) {
          activeSent.push({ data: data as Record<string, unknown>, targetOrigin });
        },
      };
      el.contentWindow = activeWin;
    }
    return el;
  };

  Object.defineProperty(globalThis, 'addEventListener', {
    configurable: true,
    writable: true,
    value: (type: string, listener: EventListenerOrEventListenerObject) => {
      if (type === 'message' && typeof listener === 'function') {
        bus.hostWindow.addEventListener('message', listener as (event: MessageEvent) => void);
        return;
      }
      origAdd.call(globalThis, type, listener);
    },
  });
  Object.defineProperty(globalThis, 'removeEventListener', {
    configurable: true,
    writable: true,
    value: (type: string, listener: EventListenerOrEventListenerObject) => {
      if (type === 'message' && typeof listener === 'function') {
        bus.hostWindow.removeEventListener('message', listener as (event: MessageEvent) => void);
        return;
      }
      origRemove.call(globalThis, type, listener);
    },
  });
  (dom.document as { createElement: typeof origCreateElement }).createElement = (tag: string) =>
    attachIframe(tag, origCreateElement(tag));
  (dom.document as { createElementNS: typeof origCreateElementNS }).createElementNS = (
    ns: string,
    tag: string,
  ) => attachIframe(tag, origCreateElementNS(ns, tag));

  try {
    // 1. Mount + initialize guest A
    renderDom(
      h(McpAppFrame, {
        sandboxProxyUrl: 'https://sandbox-a.example/proxy',
        hostOrigin: 'https://app.example',
        resourceUri: 'ui://acme/a',
        resourceHtml: '<div>A</div>',
      }),
      dom.container,
    );
    await flushPreactTicks();
    assert(activeWin, 'Expected guest A iframe');
    const winA = activeWin;
    const sendA = (data: unknown) =>
      bus.dispatch(makeMessageEvent(data, 'https://sandbox-a.example', winA));
    sendA({ jsonrpc: '2.0', method: 'ui/notifications/sandbox-proxy-ready', params: {} });
    await flushPreactTicks();
    sendA({
      jsonrpc: '2.0',
      id: 1,
      method: 'ui/initialize',
      params: {
        protocolVersion: '2026-01-26',
        appInfo: { name: 'a', version: '1.0.0' },
        appCapabilities: {},
      },
    });
    await flushPreactTicks();
    sendA({ jsonrpc: '2.0', method: 'ui/notifications/initialized', params: {} });
    await flushPreactTicks();

    const dialogEl = () => dom.container.querySelector((el) => el.localName === 'dialog');
    assertEquals(dialogEl()?.getAttribute('data-mcp-app-state'), 'initialized');
    assertStringIncludes(dom.container.textContent, 'Sandboxed · sandbox-a.example');

    // 2. Guest fullscreen request WITHOUT onRequestDisplayMode MUST stay inline and return inline
    sendA({
      jsonrpc: '2.0',
      id: 2,
      method: 'ui/request-display-mode',
      params: { mode: 'fullscreen' },
    });
    await flushPreactTicks();
    const dmResp = activeSent.find((m) => m.data.id === 2);
    assertEquals((dmResp?.data.result as { mode?: string } | undefined)?.mode, 'inline');
    assertEquals(dialogEl()?.getAttribute('data-display-mode'), 'inline');

    // 3. Replace guest A -> guest B on same instance: MUST synchronously reset to mounting (never flash Sandboxed)
    renderDom(
      h(McpAppFrame, {
        sandboxProxyUrl: 'https://sandbox-b.example/proxy',
        hostOrigin: 'https://app.example',
        resourceUri: 'ui://acme/b',
        resourceHtml: '<div>B</div>',
      }),
      dom.container,
    );
    assertEquals(dialogEl()?.getAttribute('data-mcp-app-state'), 'mounting');
    assertFalse(dom.container.textContent.includes('Sandboxed'));
    assertEquals(
      dom.container.querySelector((el) => el.getAttribute('data-part') === 'display-toggle'),
      null,
    );
    await flushPreactTicks();

    // 4. Transition to INVALID_HOST_STYLES, then recover on same instance with valid theme + resource
    renderDom(
      h(McpAppFrame, {
        sandboxProxyUrl: 'https://sandbox-b.example/proxy',
        hostOrigin: 'https://app.example',
        resourceUri: 'ui://acme/b',
        resourceHtml: '<div>B</div>',
        theme: 'nonexistent-theme-preset',
      }),
      dom.container,
    );
    await flushPreactTicks();
    assertEquals(dialogEl()?.getAttribute('data-mcp-app-state'), 'error');
    assertEquals(dialogEl()?.getAttribute('data-mcp-app-error'), 'INVALID_HOST_STYLES');
    assertEquals(dom.container.querySelector((el) => el.localName === 'iframe'), null);

    renderDom(
      h(McpAppFrame, {
        sandboxProxyUrl: 'https://sandbox-b.example/proxy',
        hostOrigin: 'https://app.example',
        resourceUri: 'ui://acme/c',
        resourceHtml: '<div>C</div>',
        theme: 'studio-utility',
      }),
      dom.container,
    );
    await flushPreactTicks();
    assertEquals(dialogEl()?.getAttribute('data-mcp-app-state'), 'mounting');
    assert(
      dom.container.querySelector((el) => el.localName === 'iframe'),
      'Expected iframe after recovery',
    );
    assert(activeWin, 'Expected contentWindow on recovered iframe');
    const winC = activeWin;
    const sendC = (data: unknown) =>
      bus.dispatch(makeMessageEvent(data, 'https://sandbox-b.example', winC));
    sendC({ jsonrpc: '2.0', method: 'ui/notifications/sandbox-proxy-ready', params: {} });
    await flushPreactTicks();
    sendC({
      jsonrpc: '2.0',
      id: 1,
      method: 'ui/initialize',
      params: {
        protocolVersion: '2026-01-26',
        appInfo: { name: 'c', version: '1.0.0' },
        appCapabilities: {},
      },
    });
    await flushPreactTicks();
    sendC({ jsonrpc: '2.0', method: 'ui/notifications/initialized', params: {} });
    await flushPreactTicks();
    assertEquals(dialogEl()?.getAttribute('data-mcp-app-state'), 'initialized');

    // 5. Initialized -> INVALID_HOST_STYLES -> restore valid theme on SAME resource:
    //    new iframe MUST synchronously start in mounting (no Sandboxed/toggle flash).
    renderDom(
      h(McpAppFrame, {
        sandboxProxyUrl: 'https://sandbox-b.example/proxy',
        hostOrigin: 'https://app.example',
        resourceUri: 'ui://acme/c',
        resourceHtml: '<div>C</div>',
        theme: 'nonexistent-theme-preset',
      }),
      dom.container,
    );
    await flushPreactTicks();
    assertEquals(dialogEl()?.getAttribute('data-mcp-app-state'), 'error');
    assertEquals(dom.container.querySelector((el) => el.localName === 'iframe'), null);

    renderDom(
      h(McpAppFrame, {
        sandboxProxyUrl: 'https://sandbox-b.example/proxy',
        hostOrigin: 'https://app.example',
        resourceUri: 'ui://acme/c',
        resourceHtml: '<div>C</div>',
        theme: 'studio-utility',
      }),
      dom.container,
    );
    assertEquals(dialogEl()?.getAttribute('data-mcp-app-state'), 'mounting');
    assertFalse(dom.container.textContent.includes('Sandboxed'));
    assertEquals(
      dom.container.querySelector((el) => el.getAttribute('data-part') === 'display-toggle'),
      null,
    );
    await flushPreactTicks();
    assert(activeWin, 'Expected fresh contentWindow on restored same-resource iframe');
    const winC2 = activeWin;
    const sendC2 = (data: unknown) =>
      bus.dispatch(makeMessageEvent(data, 'https://sandbox-b.example', winC2));
    sendC2({ jsonrpc: '2.0', method: 'ui/notifications/sandbox-proxy-ready', params: {} });
    await flushPreactTicks();
    sendC2({
      jsonrpc: '2.0',
      id: 1,
      method: 'ui/initialize',
      params: {
        protocolVersion: '2026-01-26',
        appInfo: { name: 'c', version: '1.0.0' },
        appCapabilities: {},
      },
    });
    await flushPreactTicks();
    sendC2({ jsonrpc: '2.0', method: 'ui/notifications/initialized', params: {} });
    await flushPreactTicks();
    assertEquals(dialogEl()?.getAttribute('data-mcp-app-state'), 'initialized');

    // 6. Same-origin proxy pathname change MUST invalidate readiness and key synchronously.
    const kPathA = computeMcpAppFrameAttributes({
      sandboxProxyUrl: 'https://sandbox-b.example/proxy',
      hostOrigin: 'https://app.example',
      resourceUri: 'ui://acme/c',
      resourceHtml: '<div>C</div>',
    });
    const kPathB = computeMcpAppFrameAttributes({
      sandboxProxyUrl: 'https://sandbox-b.example/proxy-v2',
      hostOrigin: 'https://app.example',
      resourceUri: 'ui://acme/c',
      resourceHtml: '<div>C</div>',
    });
    assert(kPathA.ok && kPathB.ok && kPathA.attributes.key !== kPathB.attributes.key);
    renderDom(
      h(McpAppFrame, {
        sandboxProxyUrl: 'https://sandbox-b.example/proxy-v2',
        hostOrigin: 'https://app.example',
        resourceUri: 'ui://acme/c',
        resourceHtml: '<div>C</div>',
        theme: 'studio-utility',
      }),
      dom.container,
    );
    assertEquals(dialogEl()?.getAttribute('data-mcp-app-state'), 'mounting');
    assertFalse(dom.container.textContent.includes('Sandboxed'));
    assertEquals(
      dom.container.querySelector((el) => el.getAttribute('data-part') === 'display-toggle'),
      null,
    );

    renderDom(null, dom.container);
  } finally {
    Object.defineProperty(globalThis, 'addEventListener', {
      configurable: true,
      writable: true,
      value: origAdd,
    });
    Object.defineProperty(globalThis, 'removeEventListener', {
      configurable: true,
      writable: true,
      value: origRemove,
    });
    dom.restore();
  }
});

Deno.test('McpAppFrame and mountA2uiInMcpApp report @netscript/fresh-ui package version during ui/initialize', async () => {
  const manifest = JSON.parse(
    await Deno.readTextFile(new URL('../deno.json', import.meta.url)),
  ) as { readonly version: string };
  assertEquals(FRESH_UI_PACKAGE_VERSION, manifest.version);

  // 1. McpAppFrame hostInfo in ui/initialize response
  const dom = installMinimalDom();
  const bus = createMockHostEventBus();
  const origAdd = globalThis.addEventListener;
  const origRemove = globalThis.removeEventListener;
  const origCreateElement = dom.document.createElement.bind(dom.document);
  const origCreateElementNS = dom.document.createElementNS.bind(dom.document);
  const hostSent: Array<{ data: Record<string, unknown>; targetOrigin: string }> = [];
  let activeWin: { postMessage: (data: unknown, targetOrigin: string) => void } | null = null;
  const attachWin = <T extends { localName?: string; contentWindow?: unknown }>(
    tag: string,
    el: T,
  ): T => {
    if (tag.toLowerCase() === 'iframe') {
      activeWin = {
        postMessage: (data: unknown, targetOrigin: string) => {
          hostSent.push({ data: data as Record<string, unknown>, targetOrigin });
        },
      };
      el.contentWindow = activeWin;
    }
    return el;
  };
  Object.defineProperty(globalThis, 'addEventListener', {
    configurable: true,
    writable: true,
    value: (type: string, listener: EventListenerOrEventListenerObject) => {
      if (type === 'message' && typeof listener === 'function') {
        bus.hostWindow.addEventListener('message', listener as (event: MessageEvent) => void);
        return;
      }
      origAdd.call(globalThis, type, listener);
    },
  });
  Object.defineProperty(globalThis, 'removeEventListener', {
    configurable: true,
    writable: true,
    value: (type: string, listener: EventListenerOrEventListenerObject) => {
      if (type === 'message' && typeof listener === 'function') {
        bus.hostWindow.removeEventListener('message', listener as (event: MessageEvent) => void);
        return;
      }
      origRemove.call(globalThis, type, listener);
    },
  });
  (dom.document as { createElement: typeof origCreateElement }).createElement = (tag: string) =>
    attachWin(tag, origCreateElement(tag));
  (dom.document as { createElementNS: typeof origCreateElementNS }).createElementNS = (
    ns: string,
    tag: string,
  ) => attachWin(tag, origCreateElementNS(ns, tag));

  try {
    renderDom(
      h(McpAppFrame, {
        sandboxProxyUrl: 'https://sandbox.acme.example/proxy',
        hostOrigin: 'https://app.acme.example',
        resourceUri: 'ui://acme/ver',
        resourceHtml: '<div>version</div>',
      }),
      dom.container,
    );
    await flushPreactTicks();
    assert(activeWin);
    const dispatchFromGuest = (data: unknown) =>
      bus.dispatch(makeMessageEvent(data, 'https://sandbox.acme.example', activeWin));
    dispatchFromGuest({
      jsonrpc: '2.0',
      method: 'ui/notifications/sandbox-proxy-ready',
      params: {},
    });
    await flushPreactTicks();
    dispatchFromGuest({
      jsonrpc: '2.0',
      id: 77,
      method: 'ui/initialize',
      params: {
        protocolVersion: '2026-01-26',
        appInfo: { name: 'probe-guest', version: '1.0.0' },
        appCapabilities: {},
      },
    });
    await flushPreactTicks();
    const initReply = hostSent.find((entry) => entry.data.id === 77);
    assert(initReply, 'Expected ui/initialize JSON-RPC response from McpAppFrame');
    assertEquals((initReply.data.result as Record<string, unknown>)?.hostInfo, {
      name: 'netscript-fresh-ui',
      version: manifest.version,
    });
    renderDom(null, dom.container);
  } finally {
    Object.defineProperty(globalThis, 'addEventListener', {
      configurable: true,
      writable: true,
      value: origAdd,
    });
    Object.defineProperty(globalThis, 'removeEventListener', {
      configurable: true,
      writable: true,
      value: origRemove,
    });
    dom.restore();
  }

  // 2. mountA2uiInMcpApp appInfo in outgoing ui/initialize request
  const guestDom = installMinimalDom();
  const guestBus = createMockHostEventBus();
  const guestAdd = globalThis.addEventListener;
  const guestRemove = globalThis.removeEventListener;
  const origParent = Object.getOwnPropertyDescriptor(globalThis, 'parent');
  const origWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const origResizeObserver = Object.getOwnPropertyDescriptor(globalThis, 'ResizeObserver');
  const origRaf = Object.getOwnPropertyDescriptor(globalThis, 'requestAnimationFrame');
  const guestPosted: Record<string, unknown>[] = [];
  const fakeParent = {
    postMessage(data: unknown): void {
      const msg = data as Record<string, unknown>;
      guestPosted.push(msg);
      if (msg.method === 'ui/initialize') {
        queueMicrotask(() => {
          guestBus.dispatch(
            makeMessageEvent(
              {
                jsonrpc: '2.0',
                id: msg.id,
                result: {
                  protocolVersion: '2026-01-26',
                  hostInfo: { name: 'probe-host', version: '1.0.0' },
                  hostCapabilities: {},
                  hostContext: {},
                },
              },
              'https://host.acme.example',
              fakeParent,
            ),
          );
        });
      }
    },
  };
  Object.defineProperty(globalThis, 'requestAnimationFrame', {
    configurable: true,
    writable: true,
    value: () => 0,
  });
  Object.defineProperty(globalThis, 'ResizeObserver', {
    configurable: true,
    writable: true,
    value: class {
      observe(): void {}
      disconnect(): void {}
    },
  });
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    writable: true,
    value: globalThis,
  });
  Object.defineProperty(globalThis, 'parent', {
    configurable: true,
    writable: true,
    value: fakeParent,
  });
  Object.defineProperty(globalThis, 'addEventListener', {
    configurable: true,
    writable: true,
    value: (type: string, listener: EventListenerOrEventListenerObject) => {
      if (type === 'message' && typeof listener === 'function') {
        guestBus.hostWindow.addEventListener('message', listener as (event: MessageEvent) => void);
        return;
      }
      guestAdd.call(globalThis, type, listener);
    },
  });
  Object.defineProperty(globalThis, 'removeEventListener', {
    configurable: true,
    writable: true,
    value: (type: string, listener: EventListenerOrEventListenerObject) => {
      if (type === 'message' && typeof listener === 'function') {
        guestBus.hostWindow.removeEventListener(
          'message',
          listener as (event: MessageEvent) => void,
        );
        return;
      }
      guestRemove.call(globalThis, type, listener);
    },
  });
  try {
    const guestContainer: unknown = guestDom.container;
    const mounted = await mountA2uiInMcpApp({
      container: guestContainer as Element,
      autoConnect: true,
    });
    const initRequest = guestPosted.find((entry) => entry.method === 'ui/initialize');
    assert(initRequest, 'Expected outgoing ui/initialize request from mountA2uiInMcpApp');
    assertEquals((initRequest.params as Record<string, unknown>)?.appInfo, {
      name: 'netscript-a2ui-mcp-app',
      version: manifest.version,
    });
    await flushPreactTicks();
    await mounted.unmount();
    await flushPreactTicks();
  } finally {
    if (origRaf) Object.defineProperty(globalThis, 'requestAnimationFrame', origRaf);
    else Reflect.deleteProperty(globalThis, 'requestAnimationFrame');
    if (origResizeObserver) Object.defineProperty(globalThis, 'ResizeObserver', origResizeObserver);
    else Reflect.deleteProperty(globalThis, 'ResizeObserver');
    if (origWindow) Object.defineProperty(globalThis, 'window', origWindow);
    else Reflect.deleteProperty(globalThis, 'window');
    if (origParent) Object.defineProperty(globalThis, 'parent', origParent);
    else Reflect.deleteProperty(globalThis, 'parent');
    Object.defineProperty(globalThis, 'addEventListener', {
      configurable: true,
      writable: true,
      value: guestAdd,
    });
    Object.defineProperty(globalThis, 'removeEventListener', {
      configurable: true,
      writable: true,
      value: guestRemove,
    });
    guestDom.restore();
  }
});
