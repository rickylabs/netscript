import { assert, assertEquals, assertFalse, assertStringIncludes, assertThrows } from '@std/assert';
import { h, hydrate, render as renderDom } from 'preact';
import { useEffect } from 'preact/hooks';
import { render as renderToString } from 'npm:preact-render-to-string@^6.8.4';
import {
  A2UI_BASIC_CATALOG_ID,
  type A2uiCatalogDefinition,
  type A2uiComponentNode,
  type A2uiSurfaceStore,
  type ActionMessage,
  BASIC_CATALOG_DEFINITION,
  createA2uiSurfaceStore,
  createOriginCheckedLinkPolicy,
  type ErrorMessage,
} from '@netscript/ai/a2ui';
import {
  A2UI_MCP_CATALOG_ID,
  createMcpCatalogFunctionRuntime,
  MCP_CATALOG_DEFINITION,
} from '@netscript/ai/a2ui/mcp';
import {
  A2uiSurface,
  BASIC_CATALOG_COMPONENT_ENTRIES,
  createA2uiComponentRegistry,
  createFreshUiA2uiRegistry,
  FRESH_UI_A2UI_CATALOG,
  FRESH_UI_A2UI_CATALOG_ID,
  FRESH_UI_CATALOG_COMPONENT_ENTRIES,
  type FreshUiTableProps,
} from '../src/a2ui/mod.ts';
import { createMcpAppComponent } from '../src/mcp-apps/mod.ts';
import { flushPreactTicks, installMinimalDom } from './_fixtures/minimal-dom.ts';

Deno.test('AP-24 component registry keys strictly by (catalogId, componentName) and rejects prototype names', () => {
  const registry = createFreshUiA2uiRegistry();
  assertEquals(BASIC_CATALOG_COMPONENT_ENTRIES.length, 18);
  assertEquals(FRESH_UI_CATALOG_COMPONENT_ENTRIES.length, 101);
  for (const retired of ['Chart', 'ChartBlock', 'Donut']) {
    assertFalse(registry.has(FRESH_UI_A2UI_CATALOG_ID, retired));
  }
  assert(registry.has(A2UI_BASIC_CATALOG_ID, 'Text'));
  assert(registry.has(A2UI_BASIC_CATALOG_ID, 'Modal'));
  assert(registry.has(FRESH_UI_A2UI_CATALOG_ID, 'Badge'));
  assert(registry.has(FRESH_UI_A2UI_CATALOG_ID, 'StatsGrid'));
  assertEquals(registry.resolve(A2UI_BASIC_CATALOG_ID, 'constructor'), undefined);
  assertEquals(registry.resolve(A2UI_BASIC_CATALOG_ID, '__proto__'), undefined);
  assertEquals(registry.resolve('https://unknown.example/catalog.json', 'Text'), undefined);

  assertThrows(
    () =>
      createA2uiComponentRegistry([{
        catalogId: A2UI_BASIC_CATALOG_ID,
        componentName: 'constructor',
        renderer: () => h('div', null),
      }]),
    RangeError,
  );
});

Deno.test('A2uiSurface SSR renders all 18 Basic Catalog v1.0 components plus Fresh-UI and McpApp', () => {
  const store = createA2uiSurfaceStore({
    catalogs: [FRESH_UI_A2UI_CATALOG, MCP_CATALOG_DEFINITION],
    linkPolicy: createOriginCheckedLinkPolicy({
      privilegedOrigins: ['https://admin.acme.example'],
    }),
  });

  const result = store.processMessage({
    version: '1.0',
    createSurface: {
      surfaceId: 'all-catalogs',
      catalogId: A2UI_BASIC_CATALOG_ID,
      components: [
        {
          id: 'root',
          component: 'Column',
          children: [
            'txt',
            'imgOk',
            'imgBad',
            'ico',
            'vid',
            'aud',
            'row',
            'list',
            'card',
            'tabs',
            'modal',
            'div',
            'btn',
            'tf',
            'cb',
            'cp',
            'sl',
            'dt',
            'freshBadge',
            'freshAlert',
            'freshCode',
            'freshStats',
            'mcpEmbedded',
          ],
        },
        {
          id: 'txt',
          component: 'Text',
          text: { '@path': '/heading' },
          variant: 'body',
          '@accessibility': { label: 'Main heading', live: 'polite' },
        },
        {
          id: 'imgOk',
          component: 'Image',
          url: 'https://cdn.acme.example/photo.png',
          description: 'Safe image',
        },
        {
          id: 'imgBad',
          component: 'Image',
          url: 'https://admin.acme.example/secret.png',
          description: 'Blocked privileged image',
        },
        { id: 'ico', component: 'Icon', name: 'check' },
        { id: 'vid', component: 'Video', url: 'https://cdn.acme.example/demo.mp4' },
        {
          id: 'aud',
          component: 'AudioPlayer',
          url: 'https://cdn.acme.example/clip.mp3',
          description: 'Audio clip',
        },
        { id: 'row', component: 'Row', children: ['rowLeaf'] },
        { id: 'rowLeaf', component: 'Text', text: 'In row', variant: 'caption' },
        { id: 'list', component: 'List', children: { componentId: 'listItem', path: '/items' } },
        { id: 'listItem', component: 'Text', text: { '@path': 'label' } },
        { id: 'card', component: 'Card', child: 'cardBody' },
        { id: 'cardBody', component: 'Text', text: 'Card content' },
        { id: 'tabs', component: 'Tabs', tabs: [{ title: 'Overview', child: 'tabBody' }] },
        { id: 'tabBody', component: 'Text', text: 'Tab body' },
        { id: 'modal', component: 'Modal', trigger: 'modalTrig', content: 'modalBody' },
        { id: 'modalTrig', component: 'Text', text: 'Open dialog' },
        { id: 'modalBody', component: 'Text', text: 'Inside dialog' },
        { id: 'div', component: 'Divider', axis: 'horizontal' },
        {
          id: 'btn',
          component: 'Button',
          child: 'btnText',
          action: { event: { name: 'submit' } },
          variant: 'primary',
        },
        { id: 'btnText', component: 'Text', text: 'Submit' },
        {
          id: 'tf',
          component: 'TextField',
          label: 'Email',
          value: { '@path': '/email' },
          checks: [{
            condition: { '@call': 'required', args: { value: { '@path': '/email' } } },
            message: 'Email is required',
          }],
        },
        { id: 'cb', component: 'CheckBox', label: 'Agree', value: { '@path': '/agree' } },
        {
          id: 'cp',
          component: 'ChoicePicker',
          label: 'Plan',
          value: { '@path': '/plans' },
          options: [{ label: 'Pro', value: 'pro' }],
        },
        { id: 'sl', component: 'Slider', label: 'Scale', value: { '@path': '/scale' }, max: 10 },
        { id: 'dt', component: 'DateTimeInput', label: 'When', value: { '@path': '/when' } },
        {
          id: 'freshBadge',
          '@catalogId': FRESH_UI_A2UI_CATALOG_ID,
          component: 'Badge',
          variant: 'success',
          emphasis: 'subtle',
          label: 'Healthy',
        },
        {
          id: 'freshAlert',
          '@catalogId': FRESH_UI_A2UI_CATALOG_ID,
          component: 'Alert',
          variant: 'info',
          title: 'Deploy ready',
        },
        {
          id: 'freshCode',
          '@catalogId': FRESH_UI_A2UI_CATALOG_ID,
          component: 'CodeBlock',
          lang: 'ts',
          code: 'const ok = true;',
        },
        {
          id: 'freshStats',
          '@catalogId': FRESH_UI_A2UI_CATALOG_ID,
          component: 'StatsGrid',
          variant: 'default',
          items: [{ label: 'Latency', value: '18ms' }],
        },
        {
          id: 'mcpEmbedded',
          '@catalogId': A2UI_MCP_CATALOG_ID,
          component: 'McpApp',
          htmlContent: 'ui://acme/chart',
          title: 'Live Chart',
        },
      ],
      dataModel: {
        heading: 'Dashboard Ready',
        items: [{ label: 'Alpha' }, { label: 'Beta' }],
        email: '',
        agree: true,
        plans: ['pro'],
        scale: 5,
        when: '2026-12-03',
      },
    },
  });
  assert(result.ok, `Expected valid surface, got errors: ${JSON.stringify(result.errors)}`);

  const mcpEntry = createMcpAppComponent({
    sandboxProxyUrl: 'https://sandbox.acme.example/proxy',
    hostOrigin: 'https://app.acme.example',
    resolveResource: (uri) => uri === 'ui://acme/chart' ? { html: '<div>chart</div>' } : undefined,
  });
  const registry = createFreshUiA2uiRegistry({ extraEntries: [mcpEntry] });

  const html = renderToString(
    h(A2uiSurface, {
      store,
      surfaceId: 'all-catalogs',
      catalogs: [FRESH_UI_A2UI_CATALOG, MCP_CATALOG_DEFINITION],
      registry,
      linkPolicy: createOriginCheckedLinkPolicy({
        privilegedOrigins: ['https://admin.acme.example'],
      }),
    }),
  );

  assertStringIncludes(html, 'Dashboard Ready');
  assertStringIncludes(html, 'aria-label="Main heading"');
  assertStringIncludes(html, 'aria-live="polite"');
  assertStringIncludes(html, 'https://cdn.acme.example/photo.png');
  assertStringIncludes(html, 'data-a2ui-blocked-url="true"');
  assertFalse(html.includes('https://admin.acme.example/secret.png'));
  assertStringIncludes(html, '<dialog');
  assertStringIncludes(html, 'role="tablist"');
  assertStringIncludes(html, 'Email is required');
  assertStringIncludes(html, 'Alpha');
  assertStringIncludes(html, 'Beta');
  assertStringIncludes(html, 'class="ns-badge"');
  assertStringIncludes(html, 'class="ns-alert"');
  assertStringIncludes(html, 'class="ns-code-block"');
  assertStringIncludes(html, 'class="ns-stats-grid"');
  assertStringIncludes(html, 'data-mcp-app-origin="https://sandbox.acme.example"');
});

Deno.test('A2uiSurface DOM hydration updates bound leaves via @preact/signals without remounting or re-rendering siblings', async () => {
  const dom = installMinimalDom();
  try {
    let siblingMounts = 0;
    let siblingUnmounts = 0;
    let siblingRenders = 0;
    let counterRenders = 0;

    const SiblingMonitor = ({ label }: { readonly label: string }) => {
      siblingRenders += 1;
      useEffect(() => {
        siblingMounts += 1;
        return () => {
          siblingUnmounts += 1;
        };
      }, []);
      return h('span', { 'data-sibling': 'true' }, label);
    };

    const customCatalogId = 'https://acme.example/a2ui/monitor/v1';
    const customCatalog: A2uiCatalogDefinition = {
      catalogId: customCatalogId,
      components: {
        SiblingProbe: {
          name: 'SiblingProbe',
          properties: { label: { type: 'string', allowBinding: true } },
        },
        CounterLeaf: {
          name: 'CounterLeaf',
          properties: { value: { type: 'string', allowBinding: true } },
        },
      },
    };

    const store = createA2uiSurfaceStore({ catalogs: [customCatalog] });
    const init = store.processMessage({
      version: '1.0',
      createSurface: {
        surfaceId: 'reactive-1',
        catalogId: A2UI_BASIC_CATALOG_ID,
        components: [
          { id: 'root', component: 'Column', children: ['counter', 'sibling'] },
          {
            id: 'counter',
            '@catalogId': customCatalogId,
            component: 'CounterLeaf',
            value: { '@path': '/count' },
          },
          {
            id: 'sibling',
            '@catalogId': customCatalogId,
            component: 'SiblingProbe',
            label: { '@path': '/siblingLabel' },
          },
        ],
        dataModel: { count: '1', siblingLabel: 'Stable sibling' },
      },
    });
    assert(init.ok);

    const registry = createFreshUiA2uiRegistry({
      extraEntries: [
        {
          catalogId: customCatalogId,
          componentName: 'SiblingProbe',
          renderer: (props, ctx) => {
            const label = String(ctx.readDynamicValue(props.label) ?? '');
            return h(SiblingMonitor, { label });
          },
        },
        {
          catalogId: customCatalogId,
          componentName: 'CounterLeaf',
          renderer: (props, ctx) => {
            counterRenders += 1;
            const val = String(ctx.readDynamicValue(props.value) ?? '');
            return h('span', { 'data-counter': 'true' }, val);
          },
        },
      ],
    });

    // Hydrate into minimal DOM container and flush connect effect.
    hydrate(
      h(A2uiSurface, {
        store,
        surfaceId: 'reactive-1',
        catalogs: [customCatalog],
        registry,
      }),
      dom.container,
    );
    await flushPreactTicks();

    assertEquals(siblingMounts, 1);
    assertEquals(siblingUnmounts, 0);
    assertEquals(siblingRenders, 1);
    assertEquals(counterRenders, 1);
    const counterEl = dom.container.querySelector((el) =>
      el.getAttribute('data-counter') === 'true'
    );
    assertEquals(counterEl?.textContent, '1');

    // Update ONLY /count via updateDataModel -> counter updates, sibling NEVER remounts or re-renders!
    store.processMessage({
      version: '1.0',
      updateDataModel: { surfaceId: 'reactive-1', path: '/count', value: '42' },
    });
    await flushPreactTicks();

    assertEquals(counterEl?.textContent, '42');
    assertEquals(counterRenders, 2, 'Bound leaf should re-render on its path change');
    assertEquals(siblingMounts, 1, 'Sibling must NEVER remount on updateDataModel');
    assertEquals(siblingUnmounts, 0, 'Sibling must NEVER unmount on updateDataModel');
    assertEquals(siblingRenders, 1, 'Sibling bound to unchanged path must NOT re-render');

    renderDom(null, dom.container);
  } finally {
    dom.restore();
  }
});

Deno.test('A2uiSurface enforces allowedCallers, requiresUserActivation, and OriginCheckedLinkPolicy on actions', async () => {
  const dom = installMinimalDom();
  try {
    const errors: ErrorMessage[] = [];
    const actions: ActionMessage[] = [];
    const openedUrls: string[] = [];

    const customCatalogId = 'https://acme.example/a2ui/sec/v1';
    const customCatalog: A2uiCatalogDefinition = {
      catalogId: customCatalogId,
      functions: {
        agentSecretFn: {
          name: 'agentSecretFn',
          returnType: 'void',
          requiredArgs: [],
          allowedCallers: 'agent',
        },
      },
    };

    const linkPolicy = createOriginCheckedLinkPolicy({
      privilegedOrigins: ['https://admin.acme.example'],
    });
    const store = createA2uiSurfaceStore({
      catalogs: [customCatalog],
      linkPolicy,
      onOpenUrl: (url) => openedUrls.push(url),
    });

    const created = store.processMessage({
      version: '1.0',
      createSurface: {
        surfaceId: 'sec-1',
        catalogId: A2UI_BASIC_CATALOG_ID,
        components: [
          {
            id: 'root',
            component: 'Column',
            children: ['agentBtn', 'openSafeBtn', 'openPrivBtn', 'eventBtn'],
          },
          {
            id: 'agentBtn',
            component: 'Button',
            child: 'agentTxt',
            action: { functionCall: { '@call': 'agentSecretFn', catalogId: customCatalogId } },
          },
          { id: 'agentTxt', component: 'Text', text: 'Agent only' },
          {
            id: 'openSafeBtn',
            component: 'Button',
            child: 'openSafeTxt',
            action: {
              functionCall: {
                '@call': 'openUrl',
                catalogId: A2UI_BASIC_CATALOG_ID,
                args: { url: 'https://docs.acme.example/guide' },
              },
            },
          },
          { id: 'openSafeTxt', component: 'Text', text: 'Open docs' },
          {
            id: 'openPrivBtn',
            component: 'Button',
            child: 'openPrivTxt',
            action: {
              functionCall: {
                '@call': 'openUrl',
                catalogId: A2UI_BASIC_CATALOG_ID,
                args: { url: 'https://admin.acme.example/delete' },
              },
            },
          },
          { id: 'openPrivTxt', component: 'Text', text: 'Open admin' },
          {
            id: 'eventBtn',
            component: 'Button',
            child: 'eventTxt',
            action: {
              event: { name: 'ticket.confirm', context: { ticketId: { '@path': '/id' } } },
            },
          },
          { id: 'eventTxt', component: 'Text', text: 'Confirm' },
        ],
        dataModel: { id: 'T-99' },
      },
    });
    assert(created.ok);

    renderDom(
      h(A2uiSurface, {
        store,
        surfaceId: 'sec-1',
        catalogs: [BASIC_CATALOG_DEFINITION, customCatalog],
        linkPolicy,
        onAction: (msg) => {
          actions.push(msg);
        },
        onError: (err) => {
          errors.push(err);
        },
      }),
      dom.container,
    );
    await flushPreactTicks();

    const buttons = dom.container.querySelectorAll((el) => el.localName === 'button');
    assertEquals(buttons.length, 4);

    // 1. Agent-only function rejected with CALLER_NOT_ALLOWED
    buttons[0]!.click({ isTrusted: true });
    await flushPreactTicks();
    assertEquals(errors.at(-1)?.error.code, 'CALLER_NOT_ALLOWED');

    // 2. openUrl WITHOUT user activation rejected with USER_ACTIVATION_REQUIRED
    buttons[1]!.click({ isTrusted: false });
    await flushPreactTicks();
    assertEquals(errors.at(-1)?.error.code, 'USER_ACTIVATION_REQUIRED');
    assertEquals(openedUrls.length, 0);

    // 3. openUrl WITH user activation on safe external URL succeeds
    buttons[1]!.click({ isTrusted: true });
    await flushPreactTicks();
    assertEquals(openedUrls, ['https://docs.acme.example/guide']);

    // 4. openUrl WITH user activation targeting privileged origin is STILL blocked by linkPolicy
    buttons[2]!.click({ isTrusted: true });
    await flushPreactTicks();
    assertEquals(openedUrls, ['https://docs.acme.example/guide']);
    assertEquals(errors.at(-1)?.error.code, 'FUNCTION_EXECUTION_FAILED');

    // 5. Event action resolves dynamic context cleanly
    buttons[3]!.click({ isTrusted: true });
    await flushPreactTicks();
    assertEquals(actions.length, 1);
    assertEquals(actions[0]?.action.name, 'ticket.confirm');
    assertEquals(actions[0]?.action.context, { ticketId: 'T-99' });

    renderDom(null, dom.container);
  } finally {
    dom.restore();
  }
});

Deno.test('A2uiSurface enforces maxDepth, maxNodes, cycle protection, delayed root, and unknown component fallback', () => {
  // Delayed root
  const delayedStore = createA2uiSurfaceStore();
  delayedStore.processMessage({
    version: '1.0',
    createSurface: {
      surfaceId: 'delayed',
      catalogId: A2UI_BASIC_CATALOG_ID,
      components: [{ id: 'child1', component: 'Text', text: 'Pending' }],
    },
  });
  assertStringIncludes(
    renderToString(h(A2uiSurface, { store: delayedStore, surfaceId: 'delayed' })),
    'data-a2ui-state="waiting-root"',
  );

  // Max depth & max nodes
  const deepStore = createA2uiSurfaceStore();
  deepStore.processMessage({
    version: '1.0',
    createSurface: {
      surfaceId: 'deep',
      catalogId: A2UI_BASIC_CATALOG_ID,
      components: [
        { id: 'root', component: 'Column', children: ['c1'] },
        { id: 'c1', component: 'Column', children: ['c2'] },
        { id: 'c2', component: 'Column', children: ['leaf'] },
        { id: 'leaf', component: 'Text', text: 'Too deep' },
      ],
    },
  });
  const depthHtml = renderToString(
    h(A2uiSurface, { store: deepStore, surfaceId: 'deep', maxDepth: 2 }),
  );
  assertStringIncludes(depthHtml, 'data-a2ui-fallback="max-depth"');
  assertFalse(depthHtml.includes('Too deep'));

  const nodesHtml = renderToString(
    h(A2uiSurface, { store: deepStore, surfaceId: 'deep', maxNodes: 2 }),
  );
  assertStringIncludes(nodesHtml, 'data-a2ui-fallback="max-nodes"');

  // Unknown component fallback (empty registry)
  const unknownHtml = renderToString(
    h(A2uiSurface, {
      store: deepStore,
      surfaceId: 'deep',
      registry: createA2uiComponentRegistry([]),
    }),
  );
  assertStringIncludes(unknownHtml, 'data-a2ui-fallback="unknown-component"');

  // Cycle protection fallback (A -> B -> A)
  const cyclicNodes = new Map([
    ['root', { id: 'root', component: 'Card', child: 'b' }],
    ['b', { id: 'b', component: 'Card', child: 'root' }],
  ]);
  const cyclicStore: A2uiSurfaceStore = {
    processMessage: () => ({ ok: true, errors: [] }),
    processMessages: () => ({ ok: true, errors: [] }),
    getSurface: () => ({
      surfaceId: 'cycle-1',
      catalogId: A2UI_BASIC_CATALOG_ID,
      sendDataModel: false,
      isRootReady: true,
      components: cyclicNodes,
      dataModel: {},
    }),
    listSurfaces: () => ['cycle-1'],
    evaluateDynamicValue: (_s, value) => value,
    executeRendererFunctionCall: (call) => ({
      version: '1.0',
      rendererFunctionResponse: { functionCallId: call.functionCallId, value: null },
    }),
    subscribe: () => () => {},
  };
  const cycleHtml = renderToString(h(A2uiSurface, { store: cyclicStore, surfaceId: 'cycle-1' }));
  assertStringIncludes(cycleHtml, 'data-a2ui-fallback="cycle"');
});

Deno.test('A2uiSurface template ChildList updates reactively via @preact/signals when array changes', async () => {
  const dom = installMinimalDom();
  try {
    const store = createA2uiSurfaceStore();
    const created = store.processMessage({
      version: '1.0',
      createSurface: {
        surfaceId: 'tpl-1',
        catalogId: A2UI_BASIC_CATALOG_ID,
        components: [
          { id: 'root', component: 'List', children: { componentId: 'rowItem', path: '/rows' } },
          { id: 'rowItem', component: 'Text', text: { '@path': 'title' } },
        ],
        dataModel: { rows: [{ title: 'First' }] },
      },
    });
    assert(created.ok);

    renderDom(h(A2uiSurface, { store, surfaceId: 'tpl-1' }), dom.container);
    await flushPreactTicks();
    assertStringIncludes(dom.container.textContent, 'First');

    store.processMessage({
      version: '1.0',
      updateDataModel: {
        surfaceId: 'tpl-1',
        path: '/rows',
        value: [{ title: 'First' }, { title: 'Second' }],
      },
    });
    await flushPreactTicks();
    assertStringIncludes(dom.container.textContent, 'Second');

    renderDom(null, dom.container);
  } finally {
    dom.restore();
  }
});

Deno.test('A2uiSurface blocks agentOnly functions, runs rendererOnly MCP updateDataModel locally, and catches invalid event contexts', async () => {
  const dom = installMinimalDom();
  try {
    const customCatalogId = 'https://acme.example/a2ui/callers/v1';
    const customCatalog: A2uiCatalogDefinition = {
      catalogId: customCatalogId,
      components: {},
      functions: {
        secretAgentFn: {
          name: 'secretAgentFn',
          allowedCallers: 'agentOnly',
          returnType: 'void',
        },
      },
    };
    const storeRef: { current?: A2uiSurfaceStore } = {};
    const mcpRuntime = createMcpCatalogFunctionRuntime({
      onDataModelWrite: (surfaceId, path, value) => {
        storeRef.current?.processMessage({
          version: '1.0',
          updateDataModel: { surfaceId, path, value },
        });
      },
    });
    const store = createA2uiSurfaceStore({
      catalogs: [MCP_CATALOG_DEFINITION, customCatalog],
      customFunctions: {
        [A2UI_MCP_CATALOG_ID]: {
          updateDataModel: (args, evalCtx) =>
            mcpRuntime.invokeSync('updateDataModel', args, {
              ...evalCtx,
              surfaceId: 'caller-test',
            }),
        },
      },
    });
    storeRef.current = store;

    const created = store.processMessage({
      version: '1.0',
      createSurface: {
        surfaceId: 'caller-test',
        catalogId: A2UI_BASIC_CATALOG_ID,
        components: [
          {
            id: 'root',
            component: 'Column',
            children: ['agentBtn', 'localBtn', 'badCtxBtn', 'valText'],
          },
          { id: 'agentLbl', component: 'Text', text: 'Agent Only' },
          {
            id: 'agentBtn',
            component: 'Button',
            child: 'agentLbl',
            action: { functionCall: { '@call': 'secretAgentFn', catalogId: customCatalogId } },
          },
          { id: 'localLbl', component: 'Text', text: 'Local Update' },
          {
            id: 'localBtn',
            component: 'Button',
            child: 'localLbl',
            action: {
              functionCall: {
                '@call': 'updateDataModel',
                catalogId: A2UI_MCP_CATALOG_ID,
                args: { updates: { '/x': 'updated-locally' } },
              },
            },
          },
          { id: 'badLbl', component: 'Text', text: 'Bad Ctx' },
          {
            id: 'badCtxBtn',
            component: 'Button',
            child: 'badLbl',
            action: { event: { name: 'bad', context: { danger: { '@path': '/__proto__' } } } },
          },
          { id: 'valText', component: 'Text', text: { '@path': '/x' } },
        ],
        dataModel: { x: 'init' },
      },
    });
    assert(created.ok, JSON.stringify(created.errors));

    const errors: ErrorMessage[] = [];
    const agentCalls: unknown[] = [];
    renderDom(
      h(A2uiSurface, {
        store,
        surfaceId: 'caller-test',
        catalogs: [BASIC_CATALOG_DEFINITION, MCP_CATALOG_DEFINITION, customCatalog],
        onCallAgentFunction: (msg) => {
          agentCalls.push(msg);
        },
        onError: (err) => errors.push(err),
      }),
      dom.container,
    );
    await flushPreactTicks();

    const buttons = dom.container.querySelectorAll((el) => el.localName === 'button');
    assertEquals(buttons.length, 3);

    // 1. agentOnly MUST be rejected with CALLER_NOT_ALLOWED and never forwarded
    buttons[0]!.click({ isTrusted: true });
    await flushPreactTicks();
    assertEquals(agentCalls.length, 0);
    assert(errors.some((e) => e.error.code === 'CALLER_NOT_ALLOWED'));

    // 2. rendererOnly MCP updateDataModel MUST run locally without calling onCallAgentFunction
    buttons[1]!.click({ isTrusted: true });
    await flushPreactTicks();
    assertEquals(agentCalls.length, 0);
    assertEquals(store.getSurface('caller-test')?.dataModel.x, 'updated-locally');

    // 3. Invalid event context (/__proto__) MUST emit ACTION_CONTEXT_INVALID instead of unhandled rejection
    buttons[2]!.click({ isTrusted: true });
    await flushPreactTicks();
    assert(errors.some((e) => e.error.code === 'ACTION_CONTEXT_INVALID'));

    renderDom(null, dom.container);
  } finally {
    dom.restore();
  }
});

Deno.test('A2uiSurface chrome preserves original-case surface ID once, streaming skeleton uses role=status, error state uses role=alert, and renderers emit canonical Fresh-UI anatomy', () => {
  const store = createA2uiSurfaceStore({ catalogs: [FRESH_UI_A2UI_CATALOG] });
  store.processMessage({
    version: '1.0',
    createSurface: {
      surfaceId: 'ops-canary',
      catalogId: A2UI_BASIC_CATALOG_ID,
      components: [{ id: 'pending', component: 'Text', text: 'Pending' }],
    },
  });

  const streamingHtml = renderToString(
    h(A2uiSurface, { store, surfaceId: 'ops-canary', showChrome: true, presentation: 'express' }),
  );
  assertStringIncludes(streamingHtml, 'data-a2ui-state="waiting-root"');
  assertStringIncludes(streamingHtml, 'data-a2ui-presentation="express"');
  assertStringIncludes(streamingHtml, 'data-part="surface-id">ops-canary</code>');
  assertEquals(streamingHtml.split('>ops-canary<').length - 1, 1);
  assertStringIncludes(streamingHtml, 'role="status"');
  assertStringIncludes(streamingHtml, 'aria-live="polite"');

  const errorHtml = renderToString(
    h(A2uiSurface, {
      store,
      surfaceId: 'ops-canary',
      showChrome: true,
      surfaceError: { code: 'STREAM_INTERRUPTED', message: 'Stream lost.' },
      onRetry: () => {},
    }),
  );
  assertStringIncludes(errorHtml, 'data-a2ui-state="error"');
  assertStringIncludes(errorHtml, 'role="alert"');
  assertStringIncludes(errorHtml, 'STREAM_INTERRUPTED');
  assertStringIncludes(errorHtml, 'Retry');

  // Verify canonical Fresh-UI classes on Button, Progress, Alert (danger->destructive), Badge dot
  const readyStore = createA2uiSurfaceStore({ catalogs: [FRESH_UI_A2UI_CATALOG] });
  const ok = readyStore.processMessage({
    version: '1.0',
    createSurface: {
      surfaceId: 'ui-canon',
      catalogId: A2UI_BASIC_CATALOG_ID,
      components: [
        { id: 'root', component: 'Column', children: ['b', 'p', 'a', 'bg'] },
        { id: 'b', '@catalogId': FRESH_UI_A2UI_CATALOG_ID, component: 'Button', label: 'Run' },
        {
          id: 'p',
          '@catalogId': FRESH_UI_A2UI_CATALOG_ID,
          component: 'Progress',
          value: 40,
          max: 100,
        },
        {
          id: 'a',
          '@catalogId': FRESH_UI_A2UI_CATALOG_ID,
          component: 'Alert',
          variant: 'destructive',
          title: 'Fault',
        },
        {
          id: 'bg',
          '@catalogId': FRESH_UI_A2UI_CATALOG_ID,
          component: 'Badge',
          variant: 'info',
          label: 'Running',
        },
      ],
    },
  });
  assert(ok.ok, JSON.stringify(ok.errors));
  const canonHtml = renderToString(
    h(A2uiSurface, { store: readyStore, surfaceId: 'ui-canon', catalogs: [FRESH_UI_A2UI_CATALOG] }),
  );
  assertStringIncludes(canonHtml, 'class="ns-btn"');
  assertStringIncludes(canonHtml, 'role="progressbar"');
  assertStringIncludes(canonHtml, 'class="ns-progress__track"');
  assertStringIncludes(
    canonHtml,
    'data-scope="alert" data-part="root" data-a2ui-component="Alert" data-variant="destructive"',
  );
  assertStringIncludes(canonHtml, 'class="ns-badge__dot"');

  // Wire-format catalog inputs: PageHeader child title + actions slot, indeterminate Progress,
  // ToolCallCard open: "true", unchecked CheckBox, and DataTable status column vs ordinary text column.
  const wireStore = createA2uiSurfaceStore({ catalogs: [FRESH_UI_A2UI_CATALOG] });
  const wireOk = wireStore.processMessage({
    version: '1.0',
    createSurface: {
      surfaceId: 'wire-1',
      catalogId: A2UI_BASIC_CATALOG_ID,
      components: [
        { id: 'root', component: 'Column', children: ['hdr', 'al', 'prog', 'tc', 'cb', 'tbl'] },
        { id: 'hdrEye', component: 'Text', text: 'Release Ops' },
        { id: 'hdrTitle', component: 'Text', text: 'Resolved Header Title' },
        { id: 'hdrDesc', component: 'Text', text: 'Canary rollout controls' },
        { id: 'hdrAct', '@catalogId': FRESH_UI_A2UI_CATALOG_ID, component: 'Button', label: 'Go' },
        { id: 'alIcon', component: 'Icon', name: 'wrench' },
        { id: 'alTitle', component: 'Text', text: 'Rollout Alert' },
        {
          id: 'hdr',
          '@catalogId': FRESH_UI_A2UI_CATALOG_ID,
          component: 'PageHeader',
          eyebrow: 'hdrEye',
          title: 'hdrTitle',
          description: 'hdrDesc',
          actions: ['hdrAct'],
        },
        {
          id: 'al',
          '@catalogId': FRESH_UI_A2UI_CATALOG_ID,
          component: 'Alert',
          variant: 'warning',
          icon: 'alIcon',
          title: 'alTitle',
        },
        {
          id: 'prog',
          '@catalogId': FRESH_UI_A2UI_CATALOG_ID,
          component: 'Progress',
          label: 'Syncing',
        },
        {
          id: 'tc',
          '@catalogId': FRESH_UI_A2UI_CATALOG_ID,
          component: 'ToolCallCard',
          name: 'ops.check',
          status: 'running',
          open: 'true',
          summary: 'Inspecting pods',
        },
        {
          id: 'cb',
          component: 'CheckBox',
          label: 'Auto rollback',
          value: false,
        },
        {
          id: 'tbl',
          '@catalogId': FRESH_UI_A2UI_CATALOG_ID,
          component: 'DataTable',
          label: 'Build results',
          columns: [
            { key: 'note', header: 'Note' },
            { key: 'status', header: 'Status', cell: 'status' },
          ],
          rows: [{ note: 'Running', status: 'Running' }],
        },
      ],
    },
  });
  assert(wireOk.ok, JSON.stringify(wireOk.errors));
  const wireHtml = renderToString(
    h(A2uiSurface, { store: wireStore, surfaceId: 'wire-1', catalogs: [FRESH_UI_A2UI_CATALOG] }),
  );
  assertStringIncludes(
    wireHtml,
    '<div class="ns-page-header__eyebrow" data-part="eyebrow"><p class="ns-a2ui-text"',
  );
  assertStringIncludes(wireHtml, 'Release Ops');
  assertStringIncludes(wireHtml, '>Build results</caption>');
  assertStringIncludes(wireHtml, 'Resolved Header Title');
  assertStringIncludes(
    wireHtml,
    '<div class="ns-page-header__description" data-part="description"><p class="ns-a2ui-text"',
  );
  assertStringIncludes(wireHtml, 'Canary rollout controls');
  assert(!wireHtml.includes('<p class="ns-page-header__eyebrow"'));
  assert(!wireHtml.includes('<p class="ns-page-header__description"'));
  assert(!wireHtml.includes('>hdrTitle<'));
  assertStringIncludes(wireHtml, 'data-part="icon" aria-hidden="true"><span class="ns-a2ui-icon"');
  assertStringIncludes(wireHtml, 'ns-page-header__actions');
  assertStringIncludes(wireHtml, '>Go<');
  assertStringIncludes(wireHtml, 'data-state="loading"');
  assert(!wireHtml.includes('aria-valuenow='));
  assert(!wireHtml.includes('width:0%'));
  assertStringIncludes(wireHtml, '<details class="ns-tool-call"');
  assertStringIncludes(wireHtml, ' open>');
  assert(!wireHtml.includes('data-part="indicator" aria-hidden="true">✓<'));
  assertStringIncludes(wireHtml, 'data-variant="info" data-emphasis="subtle"');
  assertEquals(wireHtml.split('class="ns-badge"').length - 1, 2); // ToolCallCard + status cell only
});

Deno.test('A2UI Table keeps columns only for row and accepts existing stacked layouts', () => {
  for (const layout of ['row', 'auto', 'stacked', undefined] as const) {
    const store = createA2uiSurfaceStore({ catalogs: [FRESH_UI_A2UI_CATALOG] });
    const props: FreshUiTableProps = layout === undefined ? {} : { layout };
    const result = store.processMessage({
      version: '1.0',
      createSurface: {
        surfaceId: 'ranking',
        catalogId: FRESH_UI_A2UI_CATALOG_ID,
        components: [{ id: 'root', component: 'Table', ...props }],
      },
    });
    assert(result.ok, JSON.stringify(result.errors));
    const html = renderToString(
      h(A2uiSurface, { store, surfaceId: 'ranking', catalogs: [FRESH_UI_A2UI_CATALOG] }),
    );
    assertStringIncludes(html, 'data-a2ui-component="Table"');
    assertEquals(html.includes('data-layout="row"'), layout === 'row');
  }
});

Deno.test('A2uiSurface transitions chrome to error state with role=alert on fatal root render failure while preserving child fallbacks and retry recovery', async () => {
  const dom = installMinimalDom();
  try {
    let shouldThrow = true;
    const customRegistry = createFreshUiA2uiRegistry({
      extraEntries: [
        {
          catalogId: A2UI_BASIC_CATALOG_ID,
          componentName: 'FlakyRoot',
          renderer: () => {
            if (shouldThrow) throw new Error('boom-root');
            return h('div', { class: 'recovered-root' }, 'Recovered Root');
          },
        },
        {
          catalogId: A2UI_BASIC_CATALOG_ID,
          componentName: 'BrokenChild',
          renderer: () => {
            throw new Error('boom-child');
          },
        },
      ],
    });
    const fakeStore = (rootComp: string, childComp?: string): A2uiSurfaceStore => {
      const comps = new Map<string, A2uiComponentNode>();
      comps.set(
        'root',
        childComp
          ? { id: 'root', component: rootComp, children: ['c1'] }
          : { id: 'root', component: rootComp },
      );
      if (childComp) comps.set('c1', { id: 'c1', component: childComp });
      return {
        processMessage: () => ({ ok: true, errors: [] }),
        processMessages: () => ({ ok: true, errors: [] }),
        getSurface: () => ({
          surfaceId: 'err-1',
          catalogId: A2UI_BASIC_CATALOG_ID,
          sendDataModel: false,
          isRootReady: true,
          components: comps,
          dataModel: {},
        }),
        listSurfaces: () => ['err-1'],
        evaluateDynamicValue: (_s, v) => v,
        executeRendererFunctionCall: (call) => ({
          version: '1.0',
          rendererFunctionResponse: { functionCallId: call.functionCallId, value: null },
        }),
        subscribe: () => () => {},
      };
    };

    const errors: ErrorMessage[] = [];
    let retries = 0;
    const store = fakeStore('FlakyRoot');
    renderDom(
      h(A2uiSurface, {
        store,
        surfaceId: 'err-1',
        showChrome: true,
        registry: customRegistry,
        onError: (e) => errors.push(e),
        onRetry: () => {
          retries += 1;
          shouldThrow = false;
        },
      }),
      dom.container,
    );
    await flushPreactTicks();

    const surfaceEl = dom.container.querySelector((el) =>
      el.getAttribute('data-part') === 'surface'
    );
    assertEquals(surfaceEl?.getAttribute('data-a2ui-state'), 'error');
    assert(errors.some((e) => e.error.code === 'RENDER_ERROR'));
    assertStringIncludes(dom.container.textContent, 'Error');
    assertStringIncludes(dom.container.textContent, 'boom-root');
    const retryBtn = dom.container.querySelector((el) => el.localName === 'button');
    assert(retryBtn, 'Expected Retry button on fatal root render error');
    retryBtn.click();
    await flushPreactTicks();
    assertEquals(retries, 1);
    assertEquals(surfaceEl?.getAttribute('data-a2ui-state'), 'ready');
    assertStringIncludes(dom.container.textContent, 'Recovered Root');

    // Recoverable child throw must keep surface ready and render child fallback
    const childHtml = renderToString(
      h(A2uiSurface, {
        store: fakeStore('Column', 'BrokenChild'),
        surfaceId: 'err-1',
        showChrome: true,
        registry: customRegistry,
      }),
    );
    assertStringIncludes(childHtml, 'data-a2ui-state="ready"');
    assertStringIncludes(childHtml, 'data-a2ui-fallback="render-error"');

    renderDom(null, dom.container);
  } finally {
    dom.restore();
  }
});

Deno.test('A2UI Stepper renders ordered steps with status, duration and optional descriptions', () => {
  for (const description of [true, false]) {
    const store = createA2uiSurfaceStore({ catalogs: [FRESH_UI_A2UI_CATALOG] });
    const result = store.processMessage({
      version: '1.0',
      createSurface: {
        surfaceId: 'deploy',
        catalogId: FRESH_UI_A2UI_CATALOG_ID,
        components: [{
          id: 'root',
          component: 'Stepper',
          description,
          steps: [
            { id: 'build', title: 'Build', status: 'complete', duration: '5 s' },
            { id: 'test', title: 'Test', status: 'current', description: 'Running tests' },
            { id: 'release', title: 'Release', status: 'current' },
          ],
        }],
      },
    });
    assert(result.ok, JSON.stringify(result.errors));
    const html = renderToString(
      h(A2uiSurface, {
        store,
        surfaceId: 'deploy',
        registry: createFreshUiA2uiRegistry(),
        catalogs: [FRESH_UI_A2UI_CATALOG],
      }),
    );
    assertStringIncludes(html, '<ol');
    assertStringIncludes(html, 'data-status="complete"');
    assertEquals(html.match(/aria-current="step"/g)?.length, 1);
    assertStringIncludes(html, 'data-status="upcoming"');
    assertStringIncludes(html, '>5 s<');
    assertStringIncludes(html, '>Build<');
    assert(html.indexOf('>Build<') < html.indexOf('>Test<'));
    assertEquals(html.includes('Running tests'), description);
    assertFalse(html.includes('>true<') || html.includes('>false<'));
  }
});
