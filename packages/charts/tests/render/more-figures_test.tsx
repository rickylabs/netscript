import {
  assert,
  assertEquals,
  assertMatch,
  assertNotMatch,
  assertStringIncludes,
} from '@std/assert';
import type { VNode } from 'preact';
import { CHART_QUESTIONS } from '../../src/domain/questions.ts';
import type { ChartStatus } from '../../src/domain/root.ts';
import { Flow } from '../../src/plots/flow.tsx';
import { Radar } from '../../src/plots/radar.tsx';
import { Spans } from '../../src/plots/spans.tsx';
import { Swarm } from '../../src/plots/swarm.tsx';
import { Cohort } from '../../src/questions/cohort.tsx';
import { Compare } from '../../src/questions/compare.tsx';
import { Days } from '../../src/questions/days.tsx';
import { Hours } from '../../src/questions/hours.tsx';
import { Rows } from '../../src/questions/rows.tsx';
import { ChartProvider, ChartScope } from '../../src/runtime/chart-provider.tsx';
import {
  bills,
  BILLS_READ,
  plans,
  returns,
  routes,
  signIns,
  teamsOverTime,
  ways,
  week,
} from '../browser/data.ts';
import { count, html } from './fixtures.tsx';

const HOURS = {
  title: 'Hours',
  data: week,
  row: 'day',
  column: 'hour',
  value: 'signIns',
} as const;
const COHORT = {
  title: 'Back',
  data: returns,
  row: 'start',
  column: 'week',
  value: 'active',
} as const;
const DAYS = {
  title: 'Days',
  data: signIns(30),
  day: 'day',
  value: 'signIns',
} as const;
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
  parts: [{ value: 'yearly', label: 'Yearly' }, {
    value: 'monthly',
    label: 'Monthly',
  }],
} as const;
const RADAR = {
  title: 'Quality',
  measures: ['Speed', 'Uptime', 'Support'],
  series: [{ name: 'Now', values: [0.5, 1, 0] }],
} as const;
const FLOW = { title: 'Ways', links: ways } as const;
const SWARM = {
  title: 'Times',
  groups: [{ name: 'Now', values: [1, 2, 4] }],
} as const;
const SPANS = {
  title: 'Open invoices',
  data: bills,
  name: 'customer',
  start: 'issued',
  end: 'due',
  value: 'amount',
  now: BILLS_READ,
} as const;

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
        <ChartProvider settings={{ forms: { [question]: form } }}>
          {chart()}
        </ChartProvider>,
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
        <Radar
          key='radar'
          {...RADAR}
          series={[{ name: 'Now', values: [value] }]}
        />,
        <Flow key='flow' {...FLOW} links={[{ from: 'a', to: 'b', value }]} />,
        <Spans key='spans' {...SPANS} value={none} />,
        <Spans key='days' {...SPANS} end={() => new Date(NaN)} />,
      ]
    ) {
      assertEquals(statusOf(html(chart)), 'empty');
    }
  }
  assertEquals(
    statusOf(
      html(<Swarm {...SWARM} groups={[{ name: 'Now', values: [NaN] }]} />),
    ),
    'empty',
  );
  const zero = () => 0;
  assertEquals(statusOf(html(<Hours {...HOURS} value={zero} />)), 'ready');
  assertEquals(statusOf(html(<Days {...DAYS} value={zero} />)), 'ready');
  assertEquals(statusOf(html(<Spans {...SPANS} value={zero} />)), 'ready');
  assertEquals(
    statusOf(html(<Compare {...COMPARE} value={zero} before={zero} />)),
    'ready',
  );
  const parts = [{ value: zero, label: 'Zero' }];
  assertEquals(statusOf(html(<Rows {...ROWS} parts={parts} />)), 'ready');
  // A logarithm has no place for zero.
  assertEquals(
    statusOf(html(<Rows {...ROWS} parts={parts} form='steps' scale='log' />)),
    'empty',
  );
});

Deno.test('the states speak, keep the drawing and have no links', async (t) => {
  const states: readonly ChartStatus[] = [
    'ready',
    'loading',
    'empty',
    'unavailable',
    'partial',
  ];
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
          <Spans key='spans' {...SPANS} status={status} href={href} />,
        ]
      ) {
        const page = html(chart);
        const drawn = status === 'ready' || status === 'partial';
        assertStringIncludes(page, `data-status="${status}"`);
        assertEquals(
          page.includes('data-part="frame" aria-hidden="true"'),
          !drawn,
        );
        assertEquals(page.includes('role="alert"'), status === 'unavailable');
        assertEquals(
          count(page, 'data-part="message"'),
          status === 'ready' ? 0 : 1,
        );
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
      const [, variable, text] of page.matchAll(
        /--(x|y|q|from|to|now|size|left|right|h|end|part):([^;"]+)/g,
      )
    ) {
      const number = Number(text);
      assert(
        number >= -0.001 && number <= 1.001,
        `${name}: --${variable} is ${text}`,
      );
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
            parts={[{ value: column, label: 'Own' }, {
              value: 'before',
              label: 'Before',
            }]}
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
      <Spans key='spans' {...base} name='name' start='day' end='day' now={data[3].day} />,
    ];
    for (const chart of charts) {
      const page = html(chart);
      const name = `${column} ${/data-chart="(\w+)"/.exec(page)?.[1]} ${chart.props.form ?? ''}`;
      await t.step(name, () => {
        check(name, page);
      });
    }
  }
  const links = extremes.map((own, i) => ({
    from: `${i % 2}`,
    to: `to ${i}`,
    value: own,
  }));
  check('flow', html(<Flow title='Extremes' links={links} />));
  check(
    'radar',
    html(
      <Radar
        {...RADAR}
        series={[{ name: 'All', values: [1e308, -1e308, 0] }]}
      />,
    ),
  );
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
  assertEquals(
    count(html(<Cohort {...COHORT} data={twice} />), '<bdi>Start</bdi>'),
    1,
  );
});

Deno.test('a matrix has every value as text, in the drawing or in a table', () => {
  const cells = html(<Hours {...HOURS} />);
  assertStringIncludes(cells, '<details data-part="data">');
  assertStringIncludes(cells, '<table data-part="matrix" aria-hidden="true"');
  assertStringIncludes(textOf(cells), '|164|');
  const sheet = html(<Hours {...HOURS} form='sheet' />);
  assertNotMatch(sheet, /<details/);
  // Cells with short numbers have the table with all digits too.
  const long = html(
    <Cohort {...COHORT} value={(row) => Number(row.active) * 1e9} />,
  );
  assertStringIncludes(long, '<details');
  assertStringIncludes(textOf(long), '1,000,000,000');
});

Deno.test('a day stands on the calendar of the time zone', () => {
  // This moment is already the first of May in Zurich.
  const data = [{ day: new Date('2026-04-30T22:30:00Z'), signIns: 3 }];
  const day = (timeZone: string) =>
    /datetime="([\d-]+)"/i.exec(
      html(<Days {...DAYS} data={data} timeZone={timeZone} />),
    )?.[1];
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
    /data-part="week"[^>]*><span>([^<]+)/.exec(
      html(<Days {...DAYS} locale={locale} />),
    )?.[1];
  assertEquals(first('en-US'), 'Sun');
  assertEquals(first('en-GB'), 'Mon');
  assertEquals(first('de-CH'), 'Mo');
});

Deno.test('a missing day keeps its place, and days in any order are sorted', () => {
  const data = [3, 1].map((day) => ({
    day: new Date(Date.UTC(2026, 5, day)),
    signIns: day,
  }));
  const page = html(<Days {...DAYS} data={data} />);
  assertEquals(
    [...page.matchAll(/datetime="([\d-]+)"/gi)].map(([, day]) => day),
    [
      '2026-06-01',
      '2026-06-02',
      '2026-06-03',
    ],
  );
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
  const parts = [{ value: 'p50', label: 'p50' }, {
    value: 'p99',
    label: 'p99',
  }] as const;
  const steps = {
    title: 'Routes',
    data: routes,
    name: 'route',
    parts,
    form: 'steps',
  } as const;
  assertEquals(count(html(<Rows {...steps} max={300} />), 'data-cut'), 1);
  assertEquals(count(html(<Rows {...steps} />), 'data-cut'), 0);
  const log = html(<Rows {...steps} scale='log' />);
  for (const tick of ['10', '100', '1K']) {
    assertStringIncludes(log, `<bdi>${tick}</bdi>`);
  }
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
  const waterfall = textOf(
    html(<Compare {...COMPARE} data={data} form='waterfall' />),
  );
  assertStringIncludes(
    waterfall,
    '|Before|4|New|–|From zero|+4|Support|+2|Now|10|',
  );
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

Deno.test('a very low band has no pattern, and one level in the middle leans on a phone', () => {
  const links = [
    { from: 'a', to: 'b', value: 1000 },
    { from: 'b', to: 'c', value: 999 },
    { from: 'b', to: 'd', value: 1 },
  ];
  const page = html(<Flow {...FLOW} links={links} />);
  assertEquals(count(page, 'data-thin'), 1);
  assertStringIncludes(page, '--lean:0.2');
  assertNotMatch(html(<Flow {...FLOW} links={links.slice(0, 1)} />), /--lean/);
});

Deno.test('a flow knows the longest word of its last names, which stays whole on a phone', () => {
  const links = [
    { from: 'A very long company name', to: 'Collected', value: 3 },
    { from: 'Collected', to: 'Infrastructure costs', value: 2 },
    { from: 'Collected', to: 'Other', value: 1 },
  ];
  const page = html(<Flow {...FLOW} links={links} />);
  assertMatch(page, /data-part="flow"[^>]*--word:14;/);
  assertMatch(page, /data-last="true"[^>]*--word:5;/);
});

Deno.test('a band and the tail of a row follow the curve of the theme', () => {
  const pathOf = (chart: VNode, curve?: 'smooth' | 'straight' | 'step') =>
    / d="([^"]+)"/.exec(html(<ChartScope settings={{ curve }}>{chart}</ChartScope>))?.[1] ?? '';
  for (const chart of [<Flow key='flow' {...FLOW} />, <Spans key='spans' {...SPANS} />]) {
    assertMatch(pathOf(chart), /C/);
    assertEquals(pathOf(chart, 'smooth'), pathOf(chart));
    for (const curve of ['straight', 'step'] as const) {
      const path = pathOf(chart, curve);
      assert(path && !path.includes('C'), `${curve}: ${path}`);
    }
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
  const page = html(
    <Swarm {...SWARM} groups={[{ name: 'Now', values: [4, 1, NaN, 2, 3] }]} />,
  );
  assertEquals(count(page, 'h.01'), 4);
  assertStringIncludes(page, '4 values from 1 to 4, median 2.5');
});

Deno.test('a row that ended before today is late, and its text has both days', () => {
  const page = html(<Spans {...SPANS} detail={(row) => row.customer.toUpperCase()} />);
  assertEquals(count(page, 'data-late'), 2);
  assertEquals(count(page, 'data-part="wait"'), 2);
  // Every row has the line of today, and the one due today is not late.
  assertEquals(count(page, 'data-part="now"'), 5);
  assertEquals(count(page, 'data-tone="1"'), 3);
  assertStringIncludes(textOf(page), '|Globex|5,200|GLOBEX| May 15, 2026 to June 13, 2026, late|');
  assertStringIncludes(page, 'data-strong');
  assertStringIncludes(textOf(page), '|Today|');
  // Only a row that ended before today is read aloud as late, with or without a detail.
  assertEquals(count(page, ', late<'), 2);
  const words = { span: '{from} bis {to}', late: 'überfällig' };
  const german = html(<Spans {...SPANS} locale='de-CH' messages={words} />);
  assertStringIncludes(textOf(german), '| 15. Mai 2026 bis 13. Juni 2026, überfällig|');

  const done = html(<Spans {...SPANS} now={undefined} />);
  assertNotMatch(done, /data-late|data-part="(now|wait)"|Today|, late/);
  // The scale starts after today, so neither the line nor a stretch to it has a place.
  const later = html(<Spans {...SPANS} from={new Date(Date.UTC(2026, 6, 1))} />);
  assertEquals(count(later, 'data-late'), 2);
  assertNotMatch(later, /data-part="(now|wait)"|Today|NaN|undefined/);
});

Deno.test('the area of a drop is its value, and a row without two days in order has none', () => {
  const [first] = bills;
  const data = [
    { ...first, amount: 400 },
    { ...first, amount: 100 },
    { ...first, issued: first.due, due: first.issued },
    { ...first, due: new Date(NaN) },
    { ...first, amount: null },
    { ...first, amount: -5 },
  ];
  const page = html(<Spans {...SPANS} data={data} />);
  assertEquals(count(page, 'data-part="body"'), 2);
  const sizes = [...page.matchAll(/--size:([^;"]+)/g)].map(([, size]) => Number(size));
  assertEquals(sizes, [1, 0.5, 0, 0, 0, 0]);
  // The texts stay, so no row is lost.
  assertEquals(count(page, 'data-part="lane"'), 6);
  assertStringIncludes(textOf(page), '|-5|');
});

Deno.test('a row keeps the color that the app gives it', () => {
  const page = html(<Spans {...SPANS} tone={(row) => row.amount === 5200 ? 3 : undefined} />);
  assertEquals(count(page, 'data-tone="3"'), 1);
  assertEquals(count(page, 'data-late'), 2);
  assertEquals(count(page, 'data-tone'), 4);
});

Deno.test('a link of the app cannot run a script', () => {
  const href = () => 'javascript:alert(1)';
  for (
    const chart of [
      <Days key='days' {...DAYS} href={href} />,
      <Compare key='compare' {...COMPARE} href={href} />,
      <Compare key='slope' {...COMPARE} href={href} form='slope' />,
      <Rows key='rows' {...ROWS} href={href} />,
      <Spans key='spans' {...SPANS} href={href} />,
    ]
  ) {
    const page = html(chart);
    assert(!page.includes('javascript:') && !page.includes('<a '));
  }
});

Deno.test('Rows logarithmic steps survive extreme values and max bounds without throwing', () => {
  const parts = [{ value: 'a', label: 'A' }, {
    value: 'b',
    label: 'B',
  }] as const;
  const cases = [
    { data: [{ name: 'Low', a: 1e-300, b: 1e-299 }], max: 1e308 },
    { data: [{ name: 'High', a: 1e308, b: 1.5e308 }], max: 1e-300 },
    {
      data: [{ name: 'Full', a: Number.MIN_VALUE, b: Number.MAX_VALUE }],
      max: Number.MAX_VALUE,
    },
  ];
  for (const { data, max } of cases) {
    const page = html(
      <Rows
        title='Extreme log'
        data={data}
        name='name'
        parts={parts}
        form='steps'
        scale='log'
        max={max}
      />,
    );
    assertNotMatch(page, /NaN|Infinity|undefined/);
  }
});

Deno.test('Compare waterfall draws non-zero negative totals and handles extreme finite changes', () => {
  const totalQsOf = (page: string) =>
    [...page.matchAll(/data-total(?:="[^"]*")?[\s\S]*?--q:([^;"]+)/g)].map((
      [, q],
    ) => Number(q));

  const neg = [{ team: 'Loss', members: -50, yearBefore: -100, months: [] }];
  const negQs = totalQsOf(
    html(<Compare {...COMPARE} data={neg} form='waterfall' />),
  );
  assertEquals(negQs.length, 2);
  assert(
    negQs[0] > 0.9 && negQs[1] > 0.4,
    `expected both negative totals visible: ${negQs}`,
  );

  const equalNeg = [{
    team: 'Flat',
    members: -50,
    yearBefore: -50,
    months: [],
  }];
  const equalQs = totalQsOf(
    html(<Compare {...COMPARE} data={equalNeg} form='waterfall' />),
  );
  assert(
    equalQs.length === 2 && equalQs.every((q) => q > 0.9),
    `equal negative totals: ${equalQs}`,
  );

  const crossing = [{ team: 'Flip', members: 50, yearBefore: -50, months: [] }];
  const crossQs = totalQsOf(
    html(<Compare {...COMPARE} data={crossing} form='waterfall' />),
  );
  assert(
    crossQs.length === 2 && crossQs.every((q) => q > 0.4),
    `crossing totals: ${crossQs}`,
  );

  const extreme = [
    { team: 'Up', members: 1e308, yearBefore: -1e308, months: [] },
    { team: 'Down', members: -1e308, yearBefore: 1e308, months: [] },
  ];
  const changePage = html(
    <Compare {...COMPARE} data={extreme} form='change' />,
  );
  assertStringIncludes(changePage, '<bdi>+200%</bdi>');
  assertStringIncludes(changePage, '<bdi>−200%</bdi>');
  assertNotMatch(changePage, /∞|Infinity|NaN/);

  const waterfallExtreme = html(
    <Compare {...COMPARE} data={extreme} form='waterfall' />,
  );
  assertNotMatch(waterfallExtreme, /∞|Infinity|NaN/);
});

Deno.test('all-negative and negative-with-zero data produce no amount marks', () => {
  for (const vals of [[-10, -5], [-10, 0]]) {
    const hData = vals.map((v, i) => ({
      day: 'Mon',
      hour: `0${i}:00`,
      signIns: v,
    }));
    for (const form of ['dots', 'cells', 'profile', 'waves', 'sheet', 'clock'] as const) {
      const page = html(<Hours {...HOURS} data={hData} form={form} />);
      assert(
        !page.includes('data-tint='),
        `Hours ${form} negative tint for ${vals}`,
      );
      assert(
        !page.includes('data-peak='),
        `Hours ${form} negative peak for ${vals}`,
      );
      if (form === 'waves') {
        assert(!page.includes('data-part="dot"'), `Hours waves negative peak dot for ${vals}`);
      }
      for (const [, q] of page.matchAll(/--q:([^;"]+)/g)) {
        assertEquals(Number(q), 0, `Hours ${form} negative mark for ${vals}`);
      }
    }
    const cData = vals.map((v, i) => ({
      start: 'May',
      week: `W${i}`,
      active: v,
    }));
    for (const form of ['dots', 'bars', 'cells'] as const) {
      const page = html(<Cohort {...COHORT} data={cData} form={form} />);
      assert(
        !page.includes('data-tint='),
        `Cohort ${form} negative tint for ${vals}`,
      );
      for (const [, q] of page.matchAll(/--q:([^;"]+)/g)) {
        assertEquals(Number(q), 0, `Cohort ${form} negative mark for ${vals}`);
      }
    }
    const dData = vals.map((v, i) => ({
      day: new Date(Date.UTC(2026, 5, i + 1)),
      signIns: v,
    }));
    const monthPage = html(<Days {...DAYS} data={dData} form='month' />);
    assert(
      !monthPage.includes('data-tint='),
      `Days month negative tint for ${vals}`,
    );
    assert(
      !monthPage.includes('data-peak='),
      `Days month negative peak for ${vals}`,
    );
    const stripPage = html(<Days {...DAYS} data={dData} form='strip' />);
    assert(
      !stripPage.includes('data-fill="up"'),
      `Days strip negative fill for ${vals}`,
    );
  }
});

Deno.test('a name of Flow with fewer ways to it than from it stands before its mark', () => {
  const page = html(
    <Flow
      {...FLOW}
      links={[
        { from: 'Site', to: 'All', value: 50 },
        { from: 'Partners', to: 'All', value: 30 },
        { from: 'Events', to: 'All', value: 20 },
        { from: 'All', to: 'Kept', value: 60 },
        { from: 'All', to: 'Lost', value: 40 },
        { from: 'Lost', to: 'Price', value: 25 },
        { from: 'Lost', to: 'Moved', value: 15 },
      ]}
    />,
  );
  const nodes = page.split('data-part="node"').slice(1);
  const before = nodes.filter((node) => /^[^>]*data-before/.test(node))
    .map((node) => /<bdi>([^<]+)/.exec(node)?.[1]);
  assertEquals(before, ['Site', 'Partners', 'Events', 'Lost']);
});

Deno.test('Hours profile, sheet, Rows and Flow preserve geometry when sums overflow', () => {
  const hData = [
    { day: 'Mon', hour: '00:00', signIns: 1e308 },
    { day: 'Mon', hour: '01:00', signIns: 1e308 },
    { day: 'Tue', hour: '00:00', signIns: 1e308 },
  ];
  const profile = html(<Hours {...HOURS} data={hData} form='profile' />);
  assertNotMatch(profile, /∞|Infinity|NaN/);
  const rowQs = [
    ...profile.slice(profile.indexOf('data-axis="end"')).matchAll(
      /--q:([^;"]+)/g,
    ),
  ].map(([, q]) => Number(q));
  assertEquals(rowQs, [1, 0.5]);

  const sheet = html(<Hours {...HOURS} data={hData} form='sheet' />);
  assertNotMatch(sheet, /∞|Infinity|NaN/);

  const rData = [{ plan: 'Huge', yearly: 1e308, monthly: 1e308, trial: 0 }];
  assertNotMatch(
    html(<Rows {...ROWS} data={rData} form='stack' />),
    /∞|Infinity|NaN/,
  );

  const fLinks = [
    { from: 'A', to: 'B', value: 1e308 },
    { from: 'A', to: 'C', value: 1e308 },
  ];
  assertNotMatch(html(<Flow {...FLOW} links={fLinks} />), /∞|Infinity|NaN/);
});

Deno.test('Hours profile geometry matches signed group totals with mixed signs', () => {
  const mixed = [
    { day: 'Mon', hour: '00:00', signIns: 10 },
    { day: 'Mon', hour: '01:00', signIns: -10 },
    { day: 'Tue', hour: '00:00', signIns: 10 },
    { day: 'Tue', hour: '01:00', signIns: 0 },
  ];
  const profile = html(<Hours {...HOURS} data={mixed} form='profile' />);
  const byRow = profile.slice(profile.indexOf('data-axis="end"'));
  const rowQs = [...byRow.matchAll(/--q:([^;"]+)/g)].map(([, q]) => Number(q));
  assertEquals(rowQs, [0, 1]);
  assertEquals(count(byRow, 'data-part="reach"'), 1);
  assertStringIncludes(byRow, '<b>0</b>');
  assertStringIncludes(byRow, '<b>10</b>');

  // Scaling before summation would turn (1 + 2 - 3) / 10 into 5.55e-17 and create a false peak.
  const exactZero = [
    { day: 'Mon', hour: '00:00', signIns: 1 },
    { day: 'Mon', hour: '01:00', signIns: 2 },
    { day: 'Mon', hour: '02:00', signIns: -3 },
    { day: 'Tue', hour: '00:00', signIns: -10 },
    { day: 'Tue', hour: '01:00', signIns: 0 },
    { day: 'Tue', hour: '02:00', signIns: 0 },
  ];
  const zeroProfile = html(<Hours {...HOURS} data={exactZero} form='profile' />);
  const zeroRows = zeroProfile.slice(zeroProfile.indexOf('data-axis="end"'));
  const zeroQs = [...zeroRows.matchAll(/--q:([^;"]+)/g)].map(([, q]) => Number(q));
  assertEquals(zeroQs, [0, 0]);
  assertEquals(count(zeroRows, 'data-part="reach"'), 0);
  assert(!zeroRows.includes('data-peak='), `false peak on exact-zero total: ${zeroRows}`);
});

Deno.test('Days preserves early (0..99) and BC calendar years without truncation or century shift', () => {
  const y99 = new Date(0);
  y99.setUTCFullYear(99, 5, 1);
  const page99 = html(
    <Days {...DAYS} data={[{ day: y99, signIns: 4 }]} locale='en-GB' timeZone='UTC' />,
  );
  assertStringIncludes(page99, 'datetime="0099-06-01"');
  assert(!page99.includes('1999-06-01'));

  const y0 = new Date(0);
  y0.setUTCFullYear(0, 5, 1);
  const page0 = html(
    <Days {...DAYS} data={[{ day: y0, signIns: 4 }]} locale='en-GB' timeZone='UTC' />,
  );
  assertStringIncludes(page0, 'datetime="0000-06-01"');
  assertStringIncludes(page0, '1 BC');

  const yNeg1 = new Date(0);
  yNeg1.setUTCFullYear(-1, 5, 1);
  const pageNeg1 = html(
    <Days {...DAYS} data={[{ day: yNeg1, signIns: 4 }]} locale='en-GB' timeZone='UTC' />,
  );
  assertStringIncludes(pageNeg1, 'datetime="-000001-06-01"');
  assert(!pageNeg1.includes('datetime="-000001-06"'));
  assertStringIncludes(pageNeg1, '2 BC');
});
