import { assert, assertEquals, assertExists, assertStringIncludes } from '@std/assert';
import { render } from 'npm:preact-render-to-string@^6.8.4';
import { h } from 'preact';
import { A2UI_BASIC_CATALOG_ID } from '@netscript/ai/a2ui';
import { freshUiRegistryManifest } from '../../registry.manifest.ts';
import A2uiSurfaceIsland, { postA2uiMessage } from '../../registry/islands/A2uiSurfaceIsland.tsx';
import McpAppFrameIsland, {
  invokeAuthorizedMcpTool,
} from '../../registry/islands/McpAppFrameIsland.tsx';
import McpUiWidget, { resolveMcpAppThemeProps } from '../../registry/islands/McpUiWidget.tsx';
import {
  ToolApprovalCard,
  type ToolApprovalState,
} from '../../registry/components/ui/tool-approval-card.tsx';
import { FlowDiagram } from '../../registry/components/ui/flow-diagram.tsx';
import { ToolCallCard } from '../../registry/components/ui/tool-call-card.tsx';

const AGENT_UI_REGISTRY_FILES = [
  'registry/islands/A2uiSurfaceIsland.tsx',
  'registry/islands/McpAppFrameIsland.tsx',
  'registry/islands/McpUiWidget.tsx',
  'registry/components/ui/tool-approval-card.tsx',
  'registry/components/ui/flow-diagram.tsx',
] as const;

Deno.test('agent-UI Registry v2 items have zero L2->L2 registry imports', async () => {
  for (const rel of AGENT_UI_REGISTRY_FILES) {
    const source = await Deno.readTextFile(new URL(`../../${rel}`, import.meta.url));
    const imports = [...source.matchAll(/from\s+['"]([^'"]+)['"]/g)].map((match) => match[1]);
    for (const specifier of imports) {
      assert(
        !specifier.startsWith('./') &&
          !specifier.includes('/components/ui/') &&
          !specifier.startsWith('@/components/ui/'),
        `${rel} must not import sibling L2 registry component: ${specifier}`,
      );
    }
  }
});

Deno.test('manifest exposes a2ui and mcp-apps collections with the new Registry v2 items', () => {
  const a2ui = freshUiRegistryManifest.collections.find((entry) => entry.name === 'a2ui');
  assertExists(a2ui);
  assertEquals(a2ui.items, ['theme-seed', 'a2ui-surface', 'tool-approval-card', 'flow-diagram']);

  const mcpApps = freshUiRegistryManifest.collections.find((entry) => entry.name === 'mcp-apps');
  assertExists(mcpApps);
  assertEquals(mcpApps.items, ['theme-seed', 'mcp-app-frame', 'mcp-ui-widget']);

  const ai = freshUiRegistryManifest.collections.find((entry) => entry.name === 'ai');
  assertExists(ai);
  for (const name of ['a2ui-surface', 'mcp-app-frame', 'tool-approval-card', 'flow-diagram']) {
    assert(ai.items.includes(name), `Expected ai collection to include ${name}`);
  }
});

Deno.test('A2uiSurfaceIsland renders A2UI v1.0 messages with Fresh UI registry', () => {
  const html = render(h(A2uiSurfaceIsland, {
    surfaceId: 's-1',
    messages: [
      {
        version: '1.0',
        createSurface: {
          surfaceId: 's-1',
          catalogId: A2UI_BASIC_CATALOG_ID,
        },
      },
      {
        version: '1.0',
        updateComponents: {
          surfaceId: 's-1',
          components: [{ id: 'root', component: 'Text', text: 'Cluster healthy' }],
        },
      },
    ],
  }));
  assertStringIncludes(html, 'data-scope="a2ui-surface"');
  assertStringIncludes(html, 'Cluster healthy');
});

Deno.test('McpAppFrameIsland and upgraded McpUiWidget render McpAppFrame SSR fallback cleanly', () => {
  const islandHtml = render(h(McpAppFrameIsland, {
    sandboxProxyUrl: 'https://sandbox.acme.example/mcp-sandbox',
    resourceHtml: '<!doctype html><html><body>Hi</body></html>',
    hostOrigin: 'https://app.acme.example',
    grantToken: 'grant-1',
  }));
  assertStringIncludes(islandHtml, 'data-scope="mcp-app-frame"');

  const upgradedWidgetHtml = render(h(McpUiWidget, {
    src: '/mcp/ui?uri=ui://widget/chart',
    theme: 'dark',
    title: 'Interactive Chart',
    sandboxProxyUrl: 'https://sandbox.acme.example/mcp-sandbox',
    resourceHtml: '<!doctype html><html><body>Chart</body></html>',
    mcpAppProps: { hostOrigin: 'https://app.acme.example' },
  }));
  assertStringIncludes(upgradedWidgetHtml, 'data-scope="mcp-ui-widget"');
  assertStringIncludes(upgradedWidgetHtml, 'ns-mcp-app-frame');
  assertStringIncludes(upgradedWidgetHtml, 'data-mcp-app-origin="https://sandbox.acme.example"');
  assert(
    !upgradedWidgetHtml.includes('/mcp/ui?uri='),
    'Expected McpAppFrame path when sandboxProxyUrl + resourceHtml are provided',
  );
});

Deno.test('ToolApprovalCard and FlowDiagram render accessible token-backed markup', () => {
  const approvalHtml = render(h(ToolApprovalCard, {
    intentId: 'intent-42',
    operation: 'deployments.rollback',
    summary: 'Roll back checkout service to revision 18.',
    resourceLabel: 'service/checkout',
    risk: 'high',
    state: 'pending',
  }));
  assertStringIncludes(approvalHtml, 'data-scope="tool-approval-card"');
  assertStringIncludes(approvalHtml, 'deployments.rollback');
  assertStringIncludes(approvalHtml, 'intent-42');
  assertStringIncludes(approvalHtml, 'Approve');

  const diagramHtml = render(h(FlowDiagram, {
    title: 'Approval Pipeline',
    nodes: [
      { id: 'plan', label: 'Plan', status: 'done' },
      { id: 'approve', label: 'Approve', subtitle: 'Single-use intent', status: 'active' },
      { id: 'deploy', label: 'Deploy', status: 'idle' },
    ],
    edges: [
      { from: 'plan', to: 'approve', label: 'propose' },
      { from: 'approve', to: 'deploy', label: 'execute' },
    ],
  }));
  assertStringIncludes(diagramHtml, 'data-scope="flow-diagram"');
  assertStringIncludes(diagramHtml, 'Approval Pipeline');
  assertStringIncludes(diagramHtml, 'Single-use intent');
  assertStringIncludes(diagramHtml, 'Plan → Approve (propose)');
});

Deno.test('invokeAuthorizedMcpTool preserves contentBlocks and structuredContent on string-content McpToolResult', async () => {
  const originalFetch = globalThis.fetch;
  try {
    globalThis.fetch = () =>
      Promise.resolve(
        new Response(
          JSON.stringify({
            ok: true,
            result: {
              content: 'Summary text',
              contentBlocks: [
                { type: 'text', text: 'Summary text' },
                { type: 'image', data: 'iVBORw0KGgo=', mimeType: 'image/png' },
              ],
              structuredContent: { rows: 3, status: 'ready' },
              state: 'ok',
            },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        ),
      );
    const result = await invokeAuthorizedMcpTool('/api/mcp-apps/call', 'grant-rich', {
      name: 'reports.summary',
      arguments: { period: '7d' },
    });
    assertEquals(result.isError, undefined);
    assertEquals(result.content, [
      { type: 'text', text: 'Summary text' },
      { type: 'image', data: 'iVBORw0KGgo=', mimeType: 'image/png' },
    ]);
    assertEquals(result.structuredContent, { rows: 3, status: 'ready' });
  } finally {
    globalThis.fetch = originalFetch;
  }
});

Deno.test('postA2uiMessage forwards X-NetScript-User-Activation only when userActivated is true', async () => {
  const originalFetch = globalThis.fetch;
  const capturedHeaders: Array<Record<string, string>> = [];
  try {
    globalThis.fetch = (_input, init) => {
      capturedHeaders.push((init?.headers ?? {}) as Record<string, string>);
      return Promise.resolve(
        new Response(JSON.stringify({ handled: true }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
      );
    };
    const payload = {
      version: '1.0' as const,
      callAgentFunction: {
        surfaceId: 's-1',
        functionCallId: 'c-1',
        callFunction: {
          '@call': 'deploy.rollback',
          args: {},
        },
      },
    };
    await postA2uiMessage('/api/a2ui/action', payload, 'csrf-1', true);
    await postA2uiMessage('/api/a2ui/action', payload, 'csrf-1', false);

    assertEquals(capturedHeaders[0]['x-netscript-user-activation'], '1');
    assertEquals(capturedHeaders[0]['x-csrf-token'], 'csrf-1');
    assertEquals(capturedHeaders[1]['x-netscript-user-activation'], undefined);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

Deno.test('McpUiWidget forwards named preset themes to McpAppFrame while keeping dark/light scheme mapping', () => {
  assertEquals(resolveMcpAppThemeProps('ns-one'), {
    theme: 'ns-one',
    colorScheme: 'light',
  });
  assertEquals(resolveMcpAppThemeProps('ns-one', { colorScheme: 'dark' }), {
    theme: 'ns-one',
    colorScheme: 'dark',
  });
  assertEquals(resolveMcpAppThemeProps('dark'), {
    colorScheme: 'dark',
  });
  assertEquals(resolveMcpAppThemeProps('light'), {
    colorScheme: 'light',
  });
  assertEquals(resolveMcpAppThemeProps('ns-one', { theme: 'studio-utility' }), {
    theme: 'studio-utility',
    colorScheme: 'light',
  });
});

Deno.test('ToolApprovalCard uses external CSS, distinct risk/status tones, hides terminal actions, and renders server resolution only when supplied', () => {
  const pendingHtml = render(h(ToolApprovalCard, {
    intentId: 'int_94f2a',
    operation: 'deployments.promote_canary',
    summary: 'Promote release v0.0.11-canary.1 in eu-west.',
    resourceLabel: 'eu-west',
    expiresAt: '2026-12-03T14:30:00Z',
    risk: 'medium',
    state: 'pending',
  }));
  assert(!pendingHtml.includes('style='), 'ToolApprovalCard must not emit inline style attributes');
  assert(!pendingHtml.includes('--ns-fg-muted'), 'Must never reference broken --ns-fg-muted token');
  assertStringIncludes(pendingHtml, 'data-part="icon"');
  assertStringIncludes(pendingHtml, 'data-part="risk-badge"');
  assertStringIncludes(pendingHtml, 'data-tone="warning"');
  assertStringIncludes(pendingHtml, 'data-part="status-badge"');
  assertStringIncludes(pendingHtml, 'data-tone="neutral"');
  assertStringIncludes(pendingHtml, 'Awaiting approval');
  assertStringIncludes(pendingHtml, '<dl class="ns-tool-approval-card__meta"');
  assertStringIncludes(pendingHtml, 'data-part="resource">eu-west</code>');
  assertStringIncludes(pendingHtml, 'datetime="2026-12-03T14:30:00Z">14:30 UTC</time>');

  const deleteNote = (state: ToolApprovalState) =>
    render(h(ToolApprovalCard, {
      operation: 'Delete note',
      summary: 'Delete the note "Packing list".',
      state,
      actions: h(
        'form',
        { method: 'post' },
        h('button', { name: 'decision', disabled: state === 'submitting' }, 'Delete'),
      ),
    }, h('p', null, 'Socks, charger')));
  const withActions = deleteNote('pending');
  assertStringIncludes(withActions, 'data-part="content"><p>Socks, charger</p></div>');
  assertStringIncludes(withActions, 'data-part="actions"><form method="post">');
  assert(!/data-part="(approve|reject|intent-id|meta)"/.test(withActions), 'only its own controls');
  const sending = deleteNote('submitting');
  assertStringIncludes(sending, 'data-status="submitting"');
  assertStringIncludes(sending, '<button name="decision" disabled>Delete</button>');
  for (const state of ['approved', 'rejected', 'expired'] as const) {
    const resolved = deleteNote(state);
    assert(!resolved.includes('data-part="actions"'), `${state}: no controls`);
    assertStringIncludes(resolved, '<p>Socks, charger</p>');
  }

  const submittingHtml = render(h(ToolApprovalCard, {
    intentId: 'int_sub',
    operation: 'deployments.rollback',
    summary: 'Rolling back canary.',
    risk: 'high',
    state: 'submitting',
  }));
  assertStringIncludes(submittingHtml, 'aria-busy="true"');
  assertStringIncludes(submittingHtml, 'data-part="spinner"');
  assertStringIncludes(submittingHtml, 'data-tone="info"');

  const approvedNoResolution = render(h(ToolApprovalCard, {
    intentId: 'int_done_1',
    operation: 'deployments.promote_canary',
    summary: 'Promoted.',
    state: 'approved',
  }));
  assert(!approvedNoResolution.includes('data-part="actions"'), 'Terminal state must hide actions');
  assert(
    !approvedNoResolution.includes('data-part="resolution"'),
    'Omit resolution when server omits fields',
  );

  const approvedWithResolution = render(h(ToolApprovalCard, {
    intentId: 'int_done_2',
    operation: 'deployments.promote_canary',
    summary: 'Promoted.',
    state: 'approved',
    resolvedBy: 'ops@netscript.dev',
    resolvedAt: '2026-12-03T12:18:04Z',
    auditId: 'aud_8812c',
    footnote: 'Traffic after approval · 100% canary',
  }));
  assertStringIncludes(approvedWithResolution, 'data-part="resolution"');
  assertStringIncludes(approvedWithResolution, 'ops@netscript.dev');
  assertStringIncludes(approvedWithResolution, 'datetime="2026-12-03T12:18:04Z">12:18 UTC</time>');
  assertStringIncludes(approvedWithResolution, 'aud_8812c');
  assertStringIncludes(
    approvedWithResolution,
    'data-part="footnote">Traffic after approval · 100% canary</p>',
  );
});

Deno.test('FlowDiagram derives root state, shows visible node status words, and builds dynamic legend from present statuses only', () => {
  const runningHtml = render(h(FlowDiagram, {
    title: 'Canary pipeline',
    nodes: [
      { id: 'a', label: 'Build', status: 'done', duration: '4.2 s' },
      { id: 'b', label: 'SLO Gate', status: 'active', duration: '1.8 s' },
      { id: 'c', label: 'Promote', status: 'idle' },
    ],
  }));
  assert(!runningHtml.includes('style='), 'FlowDiagram must not emit inline style attributes');
  assertStringIncludes(runningHtml, 'data-state="running"');
  assertStringIncludes(runningHtml, 'data-part="header"');
  assertStringIncludes(runningHtml, 'data-part="status-badge"');
  assertStringIncludes(runningHtml, 'data-part="node-status"');
  assertStringIncludes(runningHtml, '4.2 s');
  assertStringIncludes(runningHtml, 'data-part="legend"');
  assertStringIncludes(runningHtml, 'data-part="legend-item" data-status="active"');
  assert(!runningHtml.includes('data-part="legend-item" data-status="error"'));

  const errorHtml = render(h(FlowDiagram, {
    title: 'Canary pipeline',
    direction: 'vertical',
    nodes: [
      { id: 'a', label: 'Build', status: 'done' },
      { id: 'b', label: 'SLO Gate', status: 'error' },
    ],
  }));
  assertStringIncludes(errorHtml, 'data-state="error"');
  assertStringIncludes(errorHtml, 'data-direction="vertical"');
  assertStringIncludes(errorHtml, 'data-part="legend-item" data-status="error"');
  assert(!errorHtml.includes('data-part="legend-item" data-status="idle"'));
  assert(
    errorHtml.includes('<figure') &&
      errorHtml.includes('><figcaption class="ns-flow-diagram__header"'),
    'Expected <figcaption> as direct child of <figure> for accessible figure name',
  );
});

Deno.test('ToolApprovalCard wraps inline resource/version identifiers in nowrap code part and ToolCallCard aligns Running to info tone', () => {
  const stringSummaryHtml = render(h(ToolApprovalCard, {
    intentId: 'int_94f2a',
    operation: 'deployments.promote_canary',
    summary:
      'Promote the current release 0.0.11-canary.1 and v0.0.11-canary.1 to 12.5% traffic in eu-west-1.example via deployments.promote_canary.',
  }));
  assertStringIncludes(stringSummaryHtml, 'data-part="code">0.0.11-canary.1</code>');
  assertStringIncludes(stringSummaryHtml, 'data-part="code">v0.0.11-canary.1</code>');
  assertStringIncludes(stringSummaryHtml, 'data-part="code">eu-west-1.example</code>');
  assertStringIncludes(stringSummaryHtml, 'data-part="code">deployments.promote_canary</code>');
  assert(!stringSummaryHtml.includes('data-part="code">12.5</code>'));

  const segmentSummaryHtml = render(h(ToolApprovalCard, {
    intentId: 'int_94f2b',
    operation: 'deployments.promote_canary',
    summary: ['Promote ', { code: 'v0.0.11-canary.1' }, ' in ', { code: 'eu-west' }, '.'],
  }));
  assertStringIncludes(segmentSummaryHtml, 'data-part="code">v0.0.11-canary.1</code>');
  assertStringIncludes(segmentSummaryHtml, 'data-part="code">eu-west</code>');

  const runningToolCallHtml = render(h(ToolCallCard, {
    name: 'telemetry.verify_canary_slo',
    status: 'running',
  }));
  assertStringIncludes(runningToolCallHtml, 'data-variant="info"');
  assert(!runningToolCallHtml.includes('data-variant="warning"'));
});
