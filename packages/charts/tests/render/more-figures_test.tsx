import { assert, assertEquals, assertNotMatch, assertStringIncludes } from '@std/assert';
import { CHART_QUESTIONS } from '../../src/domain/questions.ts';
import type { ChartStatus } from '../../src/domain/root.ts';
import { Flow } from '../../src/plots/flow.tsx';
import { Radar } from '../../src/plots/radar.tsx';
import { Swarm } from '../../src/plots/swarm.tsx';
import { Cohort } from '../../src/questions/cohort.tsx';
import { Compare } from '../../src/questions/compare.tsx';
import { Days } from '../../src/questions/days.tsx';
import { Hours } from '../../src/questions/hours.tsx';
import { Rows } from '../../src/questions/rows.tsx';
import { ChartProvider } from '../../src/runtime/chart-provider.tsx';
import { plans, returns, routes, signIns, teamsOverTime, ways, week } from '../browser/data.ts';
import { count, html } from './fixtures.tsx';

const HOURS = { title: 'Hours', data: week, row: 'day', column: 'hour', value: 'signIns' } as const;
const COHORT = {
  title: 'Back',
  data: returns,
  row: 'start',
  column: 'week',
  value: 'active',
} as const;
const DAYS = { title: 'Days', data: signIns(30), day: 'day', value: 'signIns' } as const;
const COMPARE = {
  title: 'Teams',
  data: teamsOverTime,
  name: 'team',
  value: 'members',
  before: 'yearBefore',
} as const;
const ROWS = {
  title: 'Plans',
  data: plans,
  name: 'plan',
  parts: [{ value: 'yearly', label: 'Yearly' }, { value: 'monthly', label: 'Monthly' }],
} as const;
const RADAR = {
  title: 'Quality',
  measures: ['Speed', 'Uptime', 'Support'],
  series: [{ name: 'Now', values: [0.5, 1, 0] }],
} as const;
const FLOW = { title: 'Ways', links: ways } as const;
const SWARM = { title: 'Times', groups: [{ name: 'Now', values: [1, 2, 4] }] } as const;

const statusOf = (page: string) => /data-status="(\w+)"/.exec(page)?.[1];
/** The words of a page without its elements. */
const textOf = (page: string) => page.replace(/<[^>]*>/g, '|').replace(/\|+/g, '|');

Deno.test('the theme can choose every form of the charts with rows and columns', () => {
  const charts = {
    hours: () => <Hours {...HOURS} />,
    cohort: () => <Cohort {...COHORT} />,
    days: () => <Days {...DAYS} />,
    compare: () => <Compare {...COMPARE} />,
    rows: () => <Rows {...ROWS} />,
  };
  for (const [question, chart] of Object.entries(charts)) {
    for (const form of CHART_QUESTIONS[question as keyof typeof charts]) {
      const page = html(
        <ChartProvider settings={{ forms: { [question]: form } }}>{chart()}</ChartProvider>,
      );
      assertStringIncludes(page, `data-form="${form}"`);
    }
  }
});

Deno.test('a chart without a value is empty, and a chart of zeros is not', () => {
  for (const value of [null, NaN, Infinity]) {
    const none = () => value;
    for (
      const chart of [
        <Hours key='hours' {...HOURS} value={none} />,
        <Cohort key='cohort' {...COHORT} value={none} />,
        <Days key='days' {...DAYS} value={none} />,
        <Compare key='compare' {...COMPARE} value={none} before={none} />,
        <Rows key='rows' {...ROWS} parts={[{ value: none, label: 'None' }]} />,
        <Radar key='radar' {...RADAR} series={[{ name: 'Now', values: [value] }]} />,
        <Flow key='flow' {...FLOW} links={[{ from: 'a', to: 'b', value }]} />,
      ]
    ) {
      assertEquals(statusOf(html(chart)), 'empty');
    }
  }
  assertEquals(
    statusOf(html(<Swarm {...SWARM} groups={[{ name: 'Now', values: [NaN] }]} />)),
    'empty',
  );
  const zero = () => 0;
  assertEquals(statusOf(html(<Hours {...HOURS} value={zero} />)), 'ready');
  assertEquals(statusOf(html(<Days {...DAYS} value={zero} />)), 'ready');
  assertEquals(statusOf(html(<Compare {...COMPARE} value={zero} before={zero} />)), 'ready');
  const parts = [{ value: zero, label: 'Zero' }];
  assertEquals(statusOf(html(<Rows {...ROWS} parts={parts} />)), 'ready');
  // A logarithm has no place for zero.
  assertEquals(
    statusOf(html(<Rows {...ROWS} parts={parts} form='steps' scale='log' />)),
    'empty',
  );
});

Deno.test('the states speak, keep the drawing and have no links', async (t) => {
  const states: readonly ChartStatus[] = ['ready', 'loading', 'empty', 'unavailable', 'partial'];
  const href = () => '/place';
  for (const status of states) {
    await t.step(status, () => {
      for (
        const chart of [
          <Hours key='hours' {...HOURS} status={status} />,
          <Cohort key='cohort' {...COHORT} status={status} />,
          <Days key='days' {...DAYS} status={status} href={href} />,
          <Compare key='compare' {...COMPARE} status={status} href={href} />,
          <Rows key='rows' {...ROWS} status={status} href={href} />,
          <Radar key='radar' {...RADAR} status={status} />,
          <Flow key='flow' {...FLOW} status={status} />,
          <Swarm key='swarm' {...SWARM} status={status} />,
        ]
      ) {
        const page = html(chart);
        const drawn = status === 'ready' || status === 'partial';
        assertStringIncludes(page, `data-status="${status}"`);
        assertEquals(page.includes('data-part="frame" aria-hidden="true"'), !drawn);
        assertEquals(page.includes('role="alert"'), status === 'unavailable');
        assertEquals(count(page, 'data-part="message"'), status === 'ready' ? 0 : 1);
        if (!drawn) assertNotMatch(page, /<a |<details|tabindex/i);
      }
    });
  }
});

Deno.test('very large and very small numbers keep every mark inside of the drawing', async (t) => {
  const extremes = [1e308, 1.7e308, 1.6e308, 5e-324, 0, 1e308, 1e-300];
  const value = (_row: unknown, i = 0) => extremes[i % extremes.length];
  const data = extremes.map((own, i) => ({
    name: `Row ${i}`,
    column: `Column ${i % 2}`,
    day: new Date(Date.UTC(2026, 0, i + 1)),
    own,
    before: value(null, i + 3),
    below: -own,
  }));
  const check = (name: string, page: string) => {
    assertNotMatch(page, /NaN|undefined/, name);
    for (
      const [, variable, text] of page.matchAll(/--(x|y|q|from|left|right|h|end|part):([^;"]+)/g)
    ) {
      const number = Number(text);
      assert(number >= -0.001 && number <= 1.001, `${name}: --${variable} is ${text}`);
    }
    for (const [, path] of page.matchAll(/ d="([^"]*)"/g)) {
      assertNotMatch(path, /Infinity|e\+/, name);
    }
  };
  for (const column of ['own', 'below'] as const) {
    const base = { title: 'Extremes', data, value: column } as const;
    const charts = [
      ...CHART_QUESTIONS.hours.map((form) => (
        <Hours key={form} {...base} row='name' column='column' form={form} />
      )),
      ...CHART_QUESTIONS.cohort.map((form) => (
        <Cohort key={form} {...base} row='name' column='column' form={form} />
      )),
      ...CHART_QUESTIONS.days.map((form) => <Days key={form} {...base} day='day' form={form} />),
      ...CHART_QUESTIONS.compare.map((form) => (
        <Compare key={form} {...base} name='name' before='before' form={form} />
      )),
      ...(['linear', 'log'] as const).flatMap((scale) =>
        CHART_QUESTIONS.rows.map((form) => (
          <Rows
            key={form}
            title='Extremes'
            data={data}
            name='name'
            parts={[{ value: column, label: 'Own' }, { value: 'before', label: 'Before' }]}
            form={form}
            scale={scale}
          />
        ))
      ),
      <Swarm
        key='swarm'
        title='Extremes'
        groups={[{ name: 'All', values: data.map((row) => row[column]) }]}
      />,
    ];
    for (const chart of charts) {
      const page = html(chart);
      const name = `${column} ${/data-chart="(\w+)"/.exec(page)?.[1]} ${chart.props.form ?? ''}`;
      await t.step(name, () => {
        check(name, page);
      });
    }
  }
  const links = extremes.map((own, i) => ({ from: `${i % 2}`, to: `to ${i}`, value: own }));
  check('flow', html(<Flow title='Extremes' links={links} />));
  check('radar', html(<Radar {...RADAR} series={[{ name: 'All', values: [1e308, -1e308, 0] }]} />));
});

Deno.test('an hour that a clock change repeats has two places', () => {
  const data = ['01:00', '02:00', '02:00', '03:00'].map((hour, i) => ({
    day: 'Sun',
    hour,
    signIns: i + 1,
  }));
  data.push({ day: 'Mon', hour: '02:00', signIns: 9 });
  const page = html(<Hours {...HOURS} data={data} form='sheet' />);
  assertEquals(count(page, '<bdi>02</bdi>'), 2);
  assertStringIncludes(textOf(page), '|Sun|1|2|3|4|10|');
  assertStringIncludes(textOf(page), '|Mon|–|9|–|–|9|');
  // In a cohort, the same place twice is a mistake, and the later row applies.
  const twice = [...returns, { start: '4 May', week: 'Start', active: 0.5 }];
  assertEquals(count(html(<Cohort {...COHORT} data={twice} />), '<bdi>Start</bdi>'), 1);
});

Deno.test('a matrix has every value as text, in the drawing or in a table', () => {
  const cells = html(<Hours {...HOURS} />);
  assertStringIncludes(cells, '<details data-part="data">');
  assertStringIncludes(cells, '<table data-part="matrix" aria-hidden="true"');
  assertStringIncludes(textOf(cells), '|164|');
  const sheet = html(<Hours {...HOURS} form='sheet' />);
  assertNotMatch(sheet, /<details/);
  // Cells with short numbers have the table with all digits too.
  const long = html(<Cohort {...COHORT} value={(row) => Number(row.active) * 1e9} />);
  assertStringIncludes(long, '<details');
  assertStringIncludes(textOf(long), '1,000,000,000');
});

Deno.test('a day stands on the calendar of the time zone', () => {
  // This moment is already the first of May in Zurich.
  const data = [{ day: new Date('2026-04-30T22:30:00Z'), signIns: 3 }];
  const day = (timeZone: string) =>
    /datetime="([\d-]+)"/i.exec(html(<Days {...DAYS} data={data} timeZone={timeZone} />))?.[1];
  assertEquals(day('Europe/Zurich'), '2026-05-01');
  assertEquals(day('America/New_York'), '2026-04-30');
  assertEquals(
    /datetime="([\d-]+)"/i.exec(
      html(
        <ChartProvider timeZone='Europe/Zurich'>
          <Days {...DAYS} data={data} />
        </ChartProvider>,
      ),
    )?.[1],
    '2026-05-01',
  );
});

Deno.test('a week starts as the region of the language has it', () => {
  const first = (locale: string) =>
    /data-part="week"[^>]*><span>([^<]+)/.exec(html(<Days {...DAYS} locale={locale} />))?.[1];
  assertEquals(first('en-US'), 'Sun');
  assertEquals(first('en-GB'), 'Mon');
  assertEquals(first('de-CH'), 'Mo');
});

Deno.test('a missing day keeps its place, and days in any order are sorted', () => {
  const data = [3, 1].map((day) => ({ day: new Date(Date.UTC(2026, 5, day)), signIns: day }));
  const page = html(<Days {...DAYS} data={data} />);
  assertEquals([...page.matchAll(/datetime="([\d-]+)"/gi)].map(([, day]) => day), [
    '2026-06-01',
    '2026-06-02',
    '2026-06-03',
  ]);
  assertEquals(count(page, 'data-none'), 1);
});

Deno.test('a negative part of a row has no area, and the table shows its value', () => {
  const data = [{ plan: 'Team', yearly: 100, monthly: -40, trial: 0 }];
  for (const form of ['stack', 'share'] as const) {
    const page = html(<Rows {...ROWS} data={data} form={form} />);
    assertEquals(count(page, 'data-part="reach"'), 1, form);
    assertStringIncludes(page, '--from:0;--q:1');
    assertStringIncludes(textOf(page), '|Team|100|-40|60|');
  }
});

Deno.test('a row longer than the scale is cut, and a logarithmic scale has powers of ten', () => {
  const parts = [{ value: 'p50', label: 'p50' }, { value: 'p99', label: 'p99' }] as const;
  const steps = { title: 'Routes', data: routes, name: 'route', parts, form: 'steps' } as const;
  assertEquals(count(html(<Rows {...steps} max={300} />), 'data-cut'), 1);
  assertEquals(count(html(<Rows {...steps} />), 'data-cut'), 0);
  const log = html(<Rows {...steps} scale='log' />);
  for (const tick of ['10', '100', '1K']) assertStringIncludes(log, `<bdi>${tick}</bdi>`);
});

Deno.test('a comparison without one of its values has a dash and no change', () => {
  const data = [
    { team: 'New', members: 4, yearBefore: null, months: [] },
    { team: 'From zero', members: 4, yearBefore: 0, months: [] },
    { team: 'Support', members: 6, yearBefore: 4, months: [] },
  ];
  const change = html(<Compare {...COMPARE} data={data} form='change' />);
  assertEquals(count(change, 'data-part="reach"'), 1);
  assertEquals(count(change, '<bdi>–</bdi>'), 2);
  assertStringIncludes(change, '<bdi>+50%</bdi>');
  const waterfall = textOf(html(<Compare {...COMPARE} data={data} form='waterfall' />));
  assertStringIncludes(waterfall, '|Before|4|New|–|From zero|+4|Support|+2|Now|10|');
});

Deno.test('a circle of links ends, and every link has a text', () => {
  const links = [
    { from: 'a', to: 'b', value: 3 },
    { from: 'b', to: 'a', value: 2 },
    { from: 'b', to: 'b', value: 1 },
    { from: 'b', to: 'c', value: 0 },
  ];
  const page = html(<Flow {...FLOW} links={links} />);
  assertEquals(count(page, 'data-part="band"'), 1);
  for (const text of ['a to b: 3', 'b to a: 2', 'b to b: 1', 'b to c: 0']) {
    assertStringIncludes(page, `<li>${text}</li>`);
  }
});

Deno.test('a radar with a gap has no area, and its table says so', () => {
  const series = [{ name: 'Now', values: [0.5, null, 0.7] }];
  const page = html(<Radar {...RADAR} series={series} />);
  assertEquals(count(page, 'data-part="shape"'), 0);
  assertEquals(count(page, 'data-part="dot"'), 2);
  assertStringIncludes(page, '<span class="ns-plot-words">no value</span>');
});

Deno.test('a swarm has a dot for each value and the true median', () => {
  const page = html(<Swarm {...SWARM} groups={[{ name: 'Now', values: [4, 1, NaN, 2, 3] }]} />);
  assertEquals(count(page, 'h.01'), 4);
  assertStringIncludes(page, '4 values from 1 to 4, median 2.5');
});

Deno.test('a link of the app cannot run a script', () => {
  const href = () => 'javascript:alert(1)';
  for (
    const chart of [
      <Days key='days' {...DAYS} href={href} />,
      <Compare key='compare' {...COMPARE} href={href} />,
      <Compare key='slope' {...COMPARE} href={href} form='slope' />,
      <Rows key='rows' {...ROWS} href={href} />,
    ]
  ) {
    const page = html(chart);
    assert(!page.includes('javascript:') && !page.includes('<a '));
  }
});
