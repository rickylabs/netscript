import { assert, assertEquals, assertStringIncludes } from '@std/assert';
import workspace from '../../../../../../../deno.json' with { type: 'json' };
const preactSpecifier = `npm:preact@${workspace.catalog.preact}`;
const { h } = await import(preactSpecifier);
const { renderToString } = await import(
  `npm:preact-render-to-string@${workspace.catalog['preact-render-to-string']}`
);
import {
  QUERY_RESULT_COMPONENTS,
  QUERY_RESULT_TEMPLATE,
  QUERY_STATE_COMPONENTS,
  QUERY_STATE_TEMPLATE,
  queryResultTemplate,
} from './query-result-template.ts';

/** The registry sources `netscript init` copies into `components/ui/`, keyed by export. */
const REGISTRY_MODULES: Readonly<Record<string, string>> = {
  Alert: 'alert.tsx',
  Badge: 'badge.tsx',
  Button: 'button.tsx',
  EmptyState: 'empty-state.tsx',
  ResponsiveTable: 'responsive-table.tsx',
  Skeleton: 'skeleton.tsx',
};

/**
 * Evaluate the emitted components against the real Fresh UI registry primitives, the way a
 * generated island imports them from the app's UI barrel.
 */
async function emittedModule(): Promise<Record<string, (props: object) => unknown>> {
  const registry = new URL(
    '../../../../../../fresh-ui/registry/components/ui/',
    import.meta.url,
  );
  const imports = [...QUERY_STATE_COMPONENTS, ...QUERY_RESULT_COMPONENTS]
    .filter((name) => !name.startsWith('type '))
    .map((name) =>
      `import { ${name} } from ${JSON.stringify(new URL(REGISTRY_MODULES[name], registry).href)};`
    )
    .join('\n');
  const source =
    `/** @jsx h */\n/** @jsxFrag Fragment */\nimport { h, Fragment, type VNode } from ${
      JSON.stringify(preactSpecifier)
    };\nimport type { ResponsiveTableColumn } from ${
      JSON.stringify(new URL('responsive-table.tsx', registry).href)
    };\n${imports}\n${QUERY_STATE_TEMPLATE}\n${
      queryResultTemplate('minor')
    }\nexport { QueryFailure, QueryLoading, QueryResult };`;
  return await import('data:text/tsx,' + encodeURIComponent(source));
}

/** Exercise the emitted component, including values hidden by the collapsed details control. */
async function renderer() {
  const module = await emittedModule();
  return (value: unknown, amountUnit?: 'minor' | 'major') =>
    renderToString(h(module.QueryResult, { value, amountUnit }));
}

Deno.test('a default query has no order fields or statuses', () => {
  assert(!/amount|currency|awaiting_payment|shipped|refunded|paid/i.test(QUERY_RESULT_TEMPLATE));
});

Deno.test('query result preserves envelope collections and extended rich fields', async () => {
  const render = await renderer();
  const row = {
    id: 7,
    reference: 'REC-7',
    name: 'Actual record',
    ownerName: 'Ada Test',
    ownerEmail: 'ada@example.test',
    amount: 100,
    currency: 'USD',
    status: 'paid',
    createdAt: new Date('2026-11-01T00:00:00Z'),
    customNote: 'Retain this field',
  };
  const html = render({
    page: 1,
    total: 1,
    totalPages: 1,
    limit: 25,
    items: [row],
    customEnvelope: 'Keep envelope',
  });
  for (
    const text of [
      'Actual record',
      'Retain this field',
      'Keep envelope',
      'REC-7',
      'ada@example.test',
      '<time',
      'Page 1',
      '1 record',
    ]
  ) assertStringIncludes(html, text);
  assert(!html.includes('No details available'));
});

Deno.test('query amounts convert only with an explicit unit and malformed currencies never throw', async () => {
  const render = await renderer();
  const row = { reference: 'R-1', ownerName: 'Test', amount: 100, currency: 'USD' };
  assertStringIncludes(render([row]), '100 USD');
  assertStringIncludes(render([row], 'major'), '$100.00');
  assertStringIncludes(render([row], 'minor'), '$1.00');
  for (const currency of ['credits', '', '12!']) {
    assertStringIncludes(render([{ ...row, currency }], 'minor'), '100');
  }
});

Deno.test('rich-looking rows and pagination preserve structured values in presentation fields', async () => {
  const render = await renderer();
  const row = {
    reference: 'R-2',
    ownerName: 'Test',
    amount: 100,
    currency: 'USD',
    name: { localized: 'Structured name' },
    ownerEmail: { privateLabel: 'Structured contact' },
  };
  const html = render({
    page: 1,
    total: 1,
    totalPages: 1,
    limit: { reason: 'Unusual metadata' },
    items: [row],
  });
  for (const text of ['Structured name', 'Structured contact', 'Unusual metadata']) {
    assertStringIncludes(html, text);
  }
  assert(!html.includes('[object Object]'));
});

Deno.test('pagination presents boolean navigation metadata while retaining unknown values', async () => {
  const render = await renderer();
  const page = {
    page: 1,
    total: 40,
    totalPages: 2,
    limit: 25,
    items: [],
    hasNext: true,
    hasPrev: false,
  };
  const html = render(page);
  assertStringIncludes(html, 'More records available');
  assert(!html.includes('has Next'));
  assert(!html.includes('has Prev'));
  assertStringIncludes(render({ ...page, hasNext: false, hasPrev: true }), 'End of results');
  assertStringIncludes(
    render({ ...page, hasNext: { reason: 'Custom navigation metadata' } }),
    'Custom navigation metadata',
  );
});

Deno.test('cancellation is neutral while actual failures retain destructive semantics', async () => {
  const render = await renderer();
  const cancelled = render([{ status: 'cancelled' }]);
  const failed = render([{ status: 'failed' }]);
  assertStringIncludes(cancelled, 'data-variant="muted"');
  assert(!cancelled.includes('destructive'));
  assertStringIncludes(failed, 'data-variant="destructive"');
});

Deno.test('record lists render through ResponsiveTable with labelled cells and status badges', async () => {
  const render = await renderer();
  const html = render([
    { id: 1, title: 'First', status: 'paid' },
    { id: 2, title: 'Second', status: 'failed' },
  ]);
  assertStringIncludes(html, 'class="ns-responsive-table"');
  assertStringIncludes(html, 'data-label="title"');
  assertStringIncludes(html, 'data-priority="primary"');
  assertStringIncludes(html, 'data-scope="badge"');
  assertStringIncludes(html, '>Paid<');
  assertEquals(html.match(/data-part="row"/g)?.length, 3);
  assert(!html.includes('workspace-query-table'));
});

Deno.test('rich records keep the owner, amount and details columns inside ResponsiveTable', async () => {
  const render = await renderer();
  const html = render([{
    id: 3,
    reference: 'REC-3',
    ownerName: 'Ada Test',
    ownerEmail: 'ada@example.test',
    amount: 4200,
    currency: 'USD',
    status: 'running',
    createdAt: '2026-11-01T00:00:00Z',
    region: 'EU',
  }], 'minor');
  for (
    const text of [
      'data-label="Owner"',
      'data-align="end"',
      'data-variant="info"',
      '$42.00',
      'More fields',
      'EU',
    ]
  ) assertStringIncludes(html, text);
});

Deno.test('an empty list renders the EmptyState primitive', async () => {
  const render = await renderer();
  const html = render([]);
  assertStringIncludes(html, 'data-scope="empty-state"');
  assertStringIncludes(html, 'No records yet');
  assertStringIncludes(html, 'role="status"');
});

Deno.test('loading announces a status over a decorative table skeleton', async () => {
  const module = await emittedModule();
  const html = renderToString(h(module.QueryLoading, { label: 'Loading records…' }));
  assertStringIncludes(html, 'role="status"');
  assertStringIncludes(html, 'aria-busy="true"');
  assertStringIncludes(html, 'class="sr-only">Loading records…<');
  assertStringIncludes(html, 'data-scope="skeleton"');
  assertStringIncludes(html, 'data-variant="table"');
});

Deno.test('failure renders a destructive Alert whose action retries the query', async () => {
  const module = await emittedModule();
  let retries = 0;
  const failure = h(module.QueryFailure, {
    message: 'Unable to load records.',
    retrying: false,
    onRetry: () => retries++,
  });
  const html = renderToString(failure);
  assertStringIncludes(html, 'role="alert"');
  assertStringIncludes(html, 'data-variant="destructive"');
  assertStringIncludes(html, 'Unable to load records.');
  assertStringIncludes(html, 'data-scope="button"');
  assertStringIncludes(html, 'Try again');
  const alert = (failure as { type: (props: object) => { props: { action: unknown } } }).type(
    failure.props,
  );
  const action = alert.props.action as { props: { onClick: () => void } };
  action.props.onClick();
  assertEquals(retries, 1);
  const busy = renderToString(
    h(module.QueryFailure, { message: 'x', retrying: true, onRetry: () => {} }),
  );
  assertStringIncludes(busy, 'aria-busy="true"');
});
