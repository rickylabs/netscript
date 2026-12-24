import { assert, assertEquals, assertStringIncludes, assertThrows } from '@std/assert';
import { adaptRenderUiPayloadToA2ui } from '@netscript/fresh-ui/ai/render-ui';
import { render as renderToString } from 'preact-render-to-string';
import {
  A2uiSurface,
  composeA2uiCatalogs,
  createFreshUiA2uiRegistry,
  FRESH_UI_A2UI_CATALOG,
} from '@netscript/fresh-ui/a2ui';
import {
  CHARTS_A2UI_CATALOG,
  CHARTS_CATALOG_COMPONENT_ENTRIES,
  CHARTS_CATALOG_ID,
  createChartsA2uiRegistry,
} from '../src/a2ui/mod.ts';
import { CHART_QUESTIONS, type ChartQuestion } from '../src/domain/questions.ts';
import { chartProps } from '../src/a2ui/props.ts';

const catalogs = composeA2uiCatalogs(FRESH_UI_A2UI_CATALOG, CHARTS_A2UI_CATALOG);
const registry = createFreshUiA2uiRegistry().extend(CHARTS_CATALOG_COMPONENT_ENTRIES);
const data = [
  { label: 'Basel', value: 42, old: 34, date: '2026-06-01', until: '2026-06-08' },
  { label: 'Bern', value: 28, old: 19, date: '2026-06-02', until: '2026-06-20' },
];
const named = { data, name: 'label', value: 'value' };
const matrix = { data, row: 'label', column: 'date', value: 'value' };
const time = { data, x: 'date', y: 'value', label: 'Orders' };
const samples: Record<string, Record<string, unknown>> = {
  OverTime: time,
  Spread: { data: [{ from: 0, to: 2, count: 5 }], label: 'Hours' },
  Trend: { values: [1, 2, 3], label: 'Orders', form: 'line' },
  Share: named,
  Goal: { value: 42, goal: 50 },
  Ranking: named,
  Funnel: named,
  Scatter: { data, name: 'label', x: 'old', y: 'value', xLabel: 'Old', yLabel: 'New' },
  Hours: matrix,
  Cohort: matrix,
  Days: { data, day: 'date', value: 'value' },
  Compare: { ...named, before: 'old' },
  Rows: { data, name: 'label', parts: [{ value: 'value', label: 'Orders' }] },
  Radar: { measures: ['A', 'B', 'C'], series: [{ name: 'Basel', values: [1, 2, 3] }] },
  Flow: { links: [{ from: 'Basel', to: 'Bern', value: 42 }] },
  Swarm: { groups: [{ name: 'Basel', values: [14, 28, 42] }] },
  Spans: { ...named, start: 'date', end: 'until', now: '2026-06-10' },
};
function surface(component: string, props: Record<string, unknown>) {
  return renderToString(
    <A2uiSurface
      catalogs={catalogs}
      registry={registry}
      surfaceId='sales'
      messages={[{
        version: '1.0',
        createSurface: {
          surfaceId: 'sales',
          catalogId: CHARTS_CATALOG_ID,
          components: [{ id: 'root', component, ...props }],
          dataModel: { metrics: { rows: data, title: 'Daily orders' } },
        },
      }]}
    />,
  );
}

Deno.test('catalog composition deduplicates equal definitions and rejects conflicts', () => {
  assertEquals(catalogs.length, 2);
  assertEquals(composeA2uiCatalogs(...catalogs, CHARTS_A2UI_CATALOG), catalogs);
  assertThrows(() =>
    composeA2uiCatalogs(CHARTS_A2UI_CATALOG, { ...CHARTS_A2UI_CATALOG, title: 'Another' })
  );
  assertEquals(createChartsA2uiRegistry().list().length, 17);
  assertEquals(createChartsA2uiRegistry(createFreshUiA2uiRegistry()).list(), registry.list());
  assertEquals(Object.keys(samples).sort(), Object.keys(CHARTS_A2UI_CATALOG.components!).sort());
});
for (const [component, props] of Object.entries(samples)) {
  Deno.test('A2uiSurface renders ' + component, () => {
    const html = surface(component, { title: 'Orders', ...props });
    assertStringIncludes(html, 'class="ns-plot"');
    const chart = ['OverTime', 'Spread'].includes(component) ? 'axes' : component.toLowerCase();
    assertStringIncludes(html, 'data-chart="' + chart + '"');
    if (CHARTS_A2UI_CATALOG.components![component].properties!.form) {
      const key = (component === 'OverTime' ? 'time' : component.toLowerCase()) as ChartQuestion;
      assertStringIncludes(html, 'data-form="' + (props.form ?? CHART_QUESTIONS[key][0]) + '"');
    }
    if (component === 'Trend') assertStringIncludes(html, 'role="img"');
    else {
      assertStringIncludes(html, '<figure');
      assertStringIncludes(html, 'Orders');
      if (
        ['OverTime', 'Spread', 'Rows', 'Hours', 'Cohort', 'Scatter', 'Radar'].includes(component)
      ) assertStringIncludes(html, '<table');
      else if (component === 'Goal') assertStringIncludes(html, 'role="meter"');
      else assert(/<(ul|ol)\b/.test(html));
    }
    assert(!/NaN|Infinity|Invalid Date|render-error/.test(html));
  });
}
Deno.test('Ranking accepts render_ui label and value rows and dynamic paths', () => {
  for (
    const props of [{
      name: 'label',
      value: 'value',
      title: 'Daily orders',
      data: [{ label: 'Basel', value: 42 }],
    }, { ...named, title: { '@path': '/metrics/title' }, data: { '@path': '/metrics/rows' } }]
  ) {
    const html = surface('Ranking', props);
    for (const text of ['Daily orders', 'Basel', '42']) assertStringIncludes(html, text);
  }
});

function decode(name: string, props: Record<string, unknown>) {
  return chartProps(CHARTS_A2UI_CATALOG.components![name], props, (value) => value);
}
Deno.test('dates and view endpoints start on the local day and preserve offsets', () => {
  for (
    const [timeZone, date, instant] of [
      ['UTC', '2026-06-01', '2026-06-01T00:00Z'],
      ['Europe/Zurich', '2026-06-01', '2026-05-31T22:00Z'],
      ['America/New_York', '2026-06-01', '2026-06-01T04:00Z'],
      ['America/New_York', '2026-03-08', '2026-03-08T05:00Z'],
      ['America/New_York', '2026-11-01', '2026-11-01T04:00Z'],
      ['Europe/Zurich', '2026-03-29', '2026-03-28T23:00Z'],
      ['America/Havana', '2026-03-08', '2026-03-08T05:00Z'],
      ['UTC', '0050-06-01', '0050-06-01T00:00Z'],
      ['UTC', '0000-02-29', '0000-02-29T00:00Z'],
    ] as const
  ) {
    const view = [date, '2026-06-01T14:30:00+02:00'];
    const values = [...view, '2026-06-01T12:30:00Z', '2026-02-30', 'not-a-date', ''];
    for (const name of ['Days', 'OverTime']) {
      const props = {
        ...samples[name],
        timeZone,
        view,
        data: values.map((date, i) => ({ date, value: i + 1 })),
      };
      const result = decode(name, props);
      const exact = new Date('2026-06-01T12:30Z');
      assertEquals((result.data as { date: unknown }[]).map((row) => row.date), [
        new Date(instant),
        exact,
        exact,
        null,
        null,
        null,
      ]);
      if (name === 'OverTime') assertEquals(result.view, [new Date(instant), exact]);
      const html = surface(name, { title: 'Orders', ...props });
      assertStringIncludes(html, '<figure');
      assert(!/NaN|Invalid Date/.test(html));
    }
  }
  assertEquals(decode('OverTime', { ...time, view: ['2026-02-30', '2026-03-01'] }).view, undefined);
  const spans = decode('Spans', {
    ...samples.Spans,
    timeZone: 'Europe/Zurich',
    now: '2026-06-10',
    from: 'not-a-date',
    data: [{ date: '2026-06-01', until: '2026-02-30' }, { date: 7, until: '2026-06-02' }],
  });
  assertEquals(spans.data, [
    { date: new Date('2026-05-31T22:00Z'), until: null },
    { date: null, until: new Date('2026-06-01T22:00Z') },
  ]);
  assertEquals([spans.now, spans.from], [new Date('2026-06-09T22:00Z'), undefined]);
  // One column can be both ends of a row.
  const oneDay = decode('Spans', { ...samples.Spans, end: 'date' }).data as { date: Date }[];
  assertEquals(oneDay[0].date, new Date('2026-06-01T00:00Z'));
  const earlyZurich = decode('Days', {
    ...samples.Days,
    timeZone: 'Europe/Zurich',
    data: [{ date: '0050-06-01', value: 1 }, { date: '0000-02-29', value: 2 }],
  }).data as { date: Date }[];
  assertEquals(earlyZurich[0].date.getUTCFullYear(), 50);
  assertEquals(earlyZurich[1].date.getUTCFullYear(), 0);
  assertEquals(earlyZurich[1].date.toISOString().slice(0, 10), '0000-02-28');
});

Deno.test('positional arrays preserve gaps and reject misaligned labels; live rejects nonpositive windows', () => {
  const sparse: unknown[] = [1, , 3];
  const trend = decode('Trend', {
    values: [1, 'bad', 3],
    before: sparse,
  });
  assertEquals(trend.values, [1, null, 3]);
  assertEquals(trend.before, [1, null, 3]);

  const goal = decode('Goal', { value: 10, goal: 50, pace: [10, 'bad', 30] });
  assertEquals(goal.pace, [10, null, 30]);

  const radar = decode('Radar', {
    title: 'Profiles',
    measures: ['A', 'B', 'C'],
    series: [{ name: 'Team', values: [0.5, 'bad', 0.9], text: ['a', 123, 'c'] }],
  });
  const series = radar.series as { values: unknown[]; text?: unknown[] }[];
  assertEquals(series[0].values, [0.5, null, 0.9]);
  assertEquals(series[0].text, undefined);
  assertEquals(
    decode('Radar', {
      title: 'Profiles',
      measures: ['A', 123, 'C'],
      series: [{ name: 'Team', values: [0.5, 0.6, 0.9] }],
    }).measures,
    [],
  );

  for (const live of [0, -1000, NaN, Infinity]) {
    const props = decode('OverTime', { ...time, live });
    assertEquals(props.live, undefined);
    const html = surface('OverTime', { ...time, title: 'Invitations', live });
    assert(!/NaN|Infinity|render-error/.test(html));
  }
  assertEquals(decode('OverTime', { ...time, live: 60_000 }).live, 60_000);

  for (const name of ['OverTime', 'Days'] as const) {
    const field = name === 'OverTime' ? 'x' : 'day';
    const props = decode(name, {
      ...samples[name],
      [field]: '__proto__',
      data: [{ date: '2026-06-01', value: 1 }],
    });
    const row = (props.data as Record<string, unknown>[])[0];
    assertEquals(Object.hasOwn(row, ''), false);
  }
});

Deno.test('malformed data, prototype names and injected slots stay inert', () => {
  for (const name of Object.keys(samples)) {
    for (const data of [undefined, null, {}, 'bad', [null, { value: Infinity }, { value: NaN }]]) {
      const html = surface(name, {
        ...samples[name],
        title: 'Orders',
        data,
        locale: '!',
        timeZone: 'bad',
        href: 'https://example.org',
        actions: 'Injected',
      });
      assert(!/href=|Injected|NaN|Infinity|Invalid Date|render-error/.test(html), name);
    }
  }
  for (const key of ['__proto__', 'constructor', 'prototype']) {
    const props = {
      ...named,
      title: '<script>alert(1)</script>',
      name: key,
      data: [{ [key]: 'Injected', value: 42 }],
      href: 'javascript:alert(1)',
      form: key,
    };
    const html = surface('Ranking', props);
    const clean = decode('Ranking', props);
    assertEquals(clean.name, '');
    assertEquals(clean.form, undefined);
    assertEquals(clean.href, undefined);
    assert(!Object.hasOwn((clean.data as object[])[0], key));
    const fallback = surface('Ranking', {
      ...named,
      title: 'Orders',
      href: 'https://example.org',
    });
    assertStringIncludes(fallback, 'data-form="bars"');
    assert(!/<script|href=/.test(fallback));
    assert(!/<script|Injected|href=/.test(html));
  }
});

Deno.test('renderer defaults missing arrays and drops non-wire props and invalid enums', () => {
  for (const name of Object.keys(samples)) {
    const html = surface(name, {});
    assert(!/render-error|Invalid Date|NaN|Infinity/.test(html));
  }
  for (const data of [null, undefined, {}, 'bad']) {
    assertEquals(decode('Ranking', { data }).data, []);
  }
  const props = decode('OverTime', {
    ...time,
    form: 'unknown',
    status: 'unknown',
    rest: 'bad',
    curve: 'bad',
    scale: 'bad',
    format: {},
    onView: 'send',
    groups: { by: 'date' },
    link: {},
    children: 'bad',
    actions: 'bad',
    footer: 'bad',
    parts: [{ y: 'value', label: 'Orders', short: 'bad' }],
  });
  assertEquals(Object.keys(props).sort(), ['data', 'label', 'parts', 'title', 'x', 'y']);
  assertEquals(Object.keys((props.parts as object[])[0]).sort(), ['label', 'y']);
  assertEquals((props.data as { date: Date }[])[0].date, new Date('2026-06-01T00:00Z'));
  assertEquals(
    (decode('Ranking', { data: [{ value: NaN }, { value: Infinity }] }).data as {
      value: unknown;
    }[]).map((row) => row.value),
    [null, null],
  );
});

Deno.test('a legacy chart uses the composed chart catalog only when the app opts in', () => {
  for (const chartCatalogId of [undefined, CHARTS_CATALOG_ID]) {
    const message = adaptRenderUiPayloadToA2ui({
      component: 'chart',
      title: 'City orders',
      props: { data },
    }, { surfaceId: 'sales', chartCatalogId });
    const html = renderToString(
      <A2uiSurface
        catalogs={catalogs}
        registry={registry}
        surfaceId='sales'
        messages={[message]}
      />,
    );
    assertStringIncludes(html, 'City orders');
    assertStringIncludes(html, 'Basel');
    assertStringIncludes(html, '42');
    assertEquals(html.includes('data-chart="ranking"'), Boolean(chartCatalogId));
    if (!chartCatalogId) assertStringIncludes(html, 'Basel: 42');
  }
});
