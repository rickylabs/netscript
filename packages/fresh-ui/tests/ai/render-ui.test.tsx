import { assert, assertEquals, assertFalse, assertStringIncludes } from '@std/assert';
import { type ComponentChildren, h } from 'preact';
import { render as renderToString } from 'npm:preact-render-to-string@^6.8.4';
import { createA2uiSurfaceStore } from '@netscript/ai/a2ui';
import {
  adaptRenderUiPayloadToA2ui,
  RENDER_UI_MAX_DEPTH,
  type RenderUiFallbackReason,
  renderUiPayload,
  RenderUiSurface,
} from '../../src/ai/render-ui.tsx';
import {
  A2uiSurface,
  FRESH_UI_A2UI_CATALOG,
  FRESH_UI_A2UI_CATALOG_ID,
} from '../../src/a2ui/mod.ts';

function nestedStack(depth: number): ComponentChildren {
  if (depth === 0) {
    return { type: 'metric', props: { label: 'Leaf', value: 'ok' } };
  }
  return { type: 'stack', props: { children: [nestedStack(depth - 1)] } };
}

function nestedArray(depth: number): unknown {
  let value: unknown = { type: 'metric', props: { label: 'Leaf', value: 'ok' } };
  for (let index = 0; index < depth; index++) {
    value = [value];
  }
  return value;
}

function serialize(value: unknown): string {
  return JSON.stringify(value, (_key, entry) => {
    if (typeof entry === 'function') return `[function ${entry.name}]`;
    if (typeof entry === 'symbol') return String(entry);
    return entry;
  });
}

Deno.test('renderUiPayload renders nested layout, viz, and data blocks', () => {
  const tree: unknown = renderUiPayload({
    component: 'section',
    title: 'Operations',
    props: {
      children: [
        {
          type: 'grid',
          props: {
            children: [
              {
                type: 'metric',
                props: { label: 'Requests', value: 42, detail: 'last minute' },
              },
              {
                type: 'chart',
                props: { data: [{ label: 'OK', value: 40 }, { label: 'Retry', value: 2 }] },
              },
              {
                type: 'table',
                title: 'Services',
                props: {
                  columns: [{ key: 'name', header: 'Service' }, {
                    key: 'status',
                    header: 'Status',
                  }],
                  rows: [{ name: 'api', status: 'healthy' }],
                },
              },
            ],
          },
        },
      ],
    },
  });
  const serialized = serialize(tree);

  assertStringIncludes(serialized, 'data-render-ui-type=\\"section\\"');
  assertStringIncludes(serialized, 'data-render-ui-type=\\"grid\\"');
  assertStringIncludes(serialized, 'data-render-ui-type=\\"metric\\"');
  assertStringIncludes(serialized, 'data-render-ui-type=\\"chart\\"');
  assertStringIncludes(serialized, 'data-render-ui-type=\\"table\\"');
});

Deno.test('renderUiPayload truncates payloads beyond the configured max depth', () => {
  const tree: unknown = renderUiPayload({
    component: 'stack',
    props: { children: [nestedStack(RENDER_UI_MAX_DEPTH + 2)] },
  });
  const fallbackAttribute =
    `data-render-ui-fallback=\\"${'max-depth' satisfies RenderUiFallbackReason}\\"`;

  assertStringIncludes(serialize(tree), fallbackAttribute);
});

Deno.test('renderUiPayload bounds nested arrays by the max depth guard', () => {
  const tree: unknown = renderUiPayload({
    component: 'stack',
    props: { children: nestedArray(50) },
  });
  const fallbackAttribute =
    `data-render-ui-fallback=\\"${'max-depth' satisfies RenderUiFallbackReason}\\"`;

  assertStringIncludes(serialize(tree), fallbackAttribute);
});

Deno.test('renderUiPayload falls back for unknown types without emitting raw markup', async () => {
  const raw = '<script>alert("owned")</script><img src=x onerror=alert(1)>';
  const tree: unknown = renderUiPayload({
    component: 'section',
    props: {
      children: [{
        type: 'marquee',
        props: { children: raw },
      }],
    },
  });
  const serialized = serialize(tree);

  assertStringIncludes(serialized, 'data-render-ui-fallback=\\"unknown-type\\"');
  assertFalse(serialized.includes(raw), 'fallback must not carry raw payload markup');

  const source = await Deno.readTextFile(new URL('../../src/ai/render-ui.tsx', import.meta.url));
  assertFalse(source.includes('dangerouslySetInnerHTML'));
  assertFalse(source.includes('__html'));
  assertStringIncludes(source, 'data-render-ui-fallback');
});

Deno.test('documented renderer imports match public subpath export map and fail on root', async () => {
  const rootMod = await import('../../mod.ts');
  const renderUiMod = await import('../../src/ai/render-ui.tsx');

  // Verify subpath exports the symbols
  assert(
    'renderUiPayload' in renderUiMod,
    'subpath @netscript/fresh-ui/ai/render-ui must export renderUiPayload',
  );
  assert(
    'RenderUiSurface' in renderUiMod,
    'subpath @netscript/fresh-ui/ai/render-ui must export RenderUiSurface',
  );

  // Verify root mod does NOT export the symbols
  assertFalse(
    'renderUiPayload' in (rootMod as object),
    'root @netscript/fresh-ui must NOT export renderUiPayload',
  );
  assertFalse(
    'RenderUiSurface' in (rootMod as object),
    'root @netscript/fresh-ui must NOT export RenderUiSurface',
  );

  // Inspect source files for documented snippet imports
  const sourcePath = new URL('../../src/ai/render-ui.tsx', import.meta.url);
  const sourceText = await Deno.readTextFile(sourcePath);

  const docRefPath = new URL('../../../../docs/site/reference/fresh-ui/index.md', import.meta.url);
  const docRefText = await Deno.readTextFile(docRefPath);

  for (
    const [location, text] of [['src/ai/render-ui.tsx', sourceText], [
      'docs/site/reference/fresh-ui/index.md',
      docRefText,
    ]] as const
  ) {
    const rootMatches = [
      ...text.matchAll(
        /import\s+\{[^}]*\b(renderUiPayload|RenderUiSurface)\b[^}]*\}\s+from\s+["']@netscript\/fresh-ui["']/g,
      ),
    ];
    assertEquals(
      rootMatches.length,
      0,
      `${location}: renderer symbols must not be imported from root @netscript/fresh-ui`,
    );

    const subpathMatches = [
      ...text.matchAll(
        /import\s+\{[^}]*\b(renderUiPayload|RenderUiSurface)\b[^}]*\}\s+from\s+["']@netscript\/fresh-ui\/ai\/render-ui["']/g,
      ),
    ];
    assert(
      subpathMatches.length > 0,
      `${location}: must contain valid imports from @netscript/fresh-ui/ai/render-ui`,
    );
  }
});

Deno.test('renderUiPayload compatibility adapter preserves all 8 legacy block types, invalid-node fallback, and @deprecated marker', async () => {
  const fullPayload = {
    component: 'section',
    title: 'All Eight Blocks',
    props: {
      children: [
        {
          type: 'stack',
          props: {
            children: [
              {
                type: 'grid',
                props: {
                  children: [
                    { type: 'metric', props: { label: 'Uptime', value: '99.99%', detail: '30d' } },
                    {
                      type: 'chart',
                      title: 'Load',
                      props: { data: [{ label: 'CPU', value: 65 }] },
                    },
                  ],
                },
              },
              {
                type: 'card',
                title: 'Card Block',
                props: {
                  children: [
                    {
                      type: 'list',
                      title: 'Items',
                      props: { items: ['One', 'Two'] },
                    },
                    {
                      type: 'table',
                      title: 'Rows',
                      props: {
                        columns: [{ key: 'k', header: 'Key' }],
                        rows: [{ k: 'alpha' }],
                      },
                    },
                  ],
                },
              },
              { invalidWithoutType: true },
            ],
          },
        },
      ],
    },
  };

  const rendered = serialize(RenderUiSurface({ payload: fullPayload }));
  for (const block of ['section', 'stack', 'grid', 'metric', 'chart', 'card', 'list', 'table']) {
    assertStringIncludes(
      rendered,
      `data-render-ui-type=\\"${block}\\"`,
      `Missing legacy block type ${block}`,
    );
  }
  assertStringIncludes(
    rendered,
    `data-render-ui-fallback=\\"${'invalid-node' satisfies RenderUiFallbackReason}\\"`,
  );

  // Verify A2UI v1.0 compatibility translation validates cleanly in A2uiSurfaceStore and renders via A2uiSurface
  const adapted = adaptRenderUiPayloadToA2ui(fullPayload, { surfaceId: 'legacy-1' });
  assertEquals(adapted.version, '1.0');
  assertEquals(adapted.createSurface.surfaceId, 'legacy-1');
  assertEquals(adapted.createSurface.catalogId, FRESH_UI_A2UI_CATALOG_ID);
  assert(adapted.createSurface.components.length >= 8);

  const store = createA2uiSurfaceStore({ catalogs: [FRESH_UI_A2UI_CATALOG] });
  const ingested = store.processMessage(adapted);
  assert(
    ingested.ok,
    `Expected adapted surface to validate cleanly: ${JSON.stringify(ingested.errors)}`,
  );
  const a2uiHtml = renderToString(h(A2uiSurface, { store, surfaceId: 'legacy-1' }));
  assertFalse(a2uiHtml.includes('data-a2ui-state="empty"'));
  for (
    const comp of ['Panel', 'Column', 'Row', 'StatsGrid', 'Card', 'List', 'DataTable']
  ) {
    assertStringIncludes(a2uiHtml, `data-a2ui-component="${comp}"`);
  }
  assertStringIncludes(a2uiHtml, 'Load');
  assertStringIncludes(a2uiHtml, 'CPU: 65');
  assertStringIncludes(a2uiHtml, '99.99%');
  assertStringIncludes(a2uiHtml, 'One');
  // Verify N1: adapted table preserves caption, column headers, and row cells
  assertStringIncludes(a2uiHtml, 'Rows');
  assertStringIncludes(a2uiHtml, 'data-part="header">Key</th>');
  assertStringIncludes(a2uiHtml, 'data-part="cell-value">alpha</span>');
  // Verify NB2: StatsGrid slot wrappers never nest <p> inside <p>
  assertFalse(a2uiHtml.includes('<p class="ns-stats-grid__value"><p'));
  assertFalse(a2uiHtml.includes('<p class="ns-stats-grid__detail"><p'));

  // Verify @deprecated marker exists in render-ui.tsx
  const source = await Deno.readTextFile(new URL('../../src/ai/render-ui.tsx', import.meta.url));
  assertStringIncludes(source, '@deprecated');
});

Deno.test('legacy charts show a description list and opt into the app chart catalog', () => {
  const data = [{ label: 'Basel', value: 42 }];
  const payload = { component: 'chart', title: 'Orders', props: { data } };
  for (
    const html of [
      renderToString(<RenderUiSurface payload={payload} />),
      renderToString(<>{renderUiPayload(payload)}</>),
    ]
  ) {
    assertStringIncludes(html, 'Orders');
    assertStringIncludes(html, '<dt>Basel</dt><dd>42</dd>');
    assertFalse(html.includes('ns-chart'));
  }
  const chartCatalogId = 'https://example.com/charts';
  for (const input of [data, null, 'invalid', undefined]) {
    const adapted = adaptRenderUiPayloadToA2ui({
      component: 'chart',
      props: { data: input },
    }, { chartCatalogId });
    assertEquals(adapted.createSurface.components, [{
      id: 'root',
      '@catalogId': chartCatalogId,
      component: 'Ranking',
      title: 'Chart',
      name: 'label',
      value: 'value',
      data: input === data ? data : [],
    }]);
  }
});
