import { assert, assertEquals, assertNotMatch, assertStringIncludes } from '@std/assert';
import { ChartProvider } from '../../src/runtime/chart-provider.tsx';
import { CHART_QUESTIONS } from '../../src/domain/questions.ts';
import { Scatter } from '../../src/plots/scatter.tsx';
import { Funnel } from '../../src/questions/funnel.tsx';
import { Goal } from '../../src/questions/goal.tsx';
import { Ranking } from '../../src/questions/ranking.tsx';
import { Share } from '../../src/questions/share.tsx';
import { Trend } from '../../src/questions/trend.tsx';
import type { ChartStatus } from '../../src/domain/root.ts';
import { benchmarks, many, type Part, sources, steps, teamsOverTime } from '../browser/data.ts';
import { FIGURES } from '../browser/figures.tsx';
import { MORE_FIGURES } from '../browser/more-figures.tsx';
import { count, handlersOf, html } from './fixtures.tsx';

const SHARE = { title: 'Sources', data: sources, name: 'name', value: 'count' } as const;
const GOAL = { title: 'Invitations', value: 86, goal: 120 } as const;
const RANKING = { title: 'Teams', data: teamsOverTime, name: 'team', value: 'members' } as const;
const FUNNEL = { title: 'Way', data: steps, name: 'name', value: 'count' } as const;
const SCATTER = {
  title: 'Benchmarks',
  data: benchmarks,
  name: 'name',
  x: 'milliseconds',
  y: 'megabytes',
  xLabel: 'Time',
  yLabel: 'Memory',
} as const;

/** The words of a page without its elements. */
const textOf = (page: string) => page.replace(/<[^>]*>/g, '|').replace(/\|+/g, '|');

Deno.test('every page of the browser tests has valid HTML and no handler of events', async (t) => {
  for (const [page, charts] of Object.entries({ ...FIGURES, ...MORE_FIGURES })) {
    for (const [name, Chart] of Object.entries(charts)) {
      await t.step(`${page}, ${name}`, () => {
        const text = html(<Chart />);
        assertNotMatch(text, /NaN|undefined|Infinity|\[object/);
        assertNotMatch(text, /type="range"|<button/);
        assertEquals(handlersOf(<Chart />), []);
      });
    }
  }
});

Deno.test('every form of a question writes its name, and the theme can choose it', () => {
  const charts = {
    share: () => <Share {...SHARE} />,
    goal: () => <Goal {...GOAL} pace={[1, null]} />,
    ranking: () => <Ranking {...RANKING} before='yearBefore' history={(row) => row.months} />,
    funnel: () => <Funnel {...FUNNEL} />,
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

Deno.test('a form without its data falls back to the first one', () => {
  const formOf = (page: string) => /data-form="(\w+)"/.exec(page)?.[1];
  assertEquals(formOf(html(<Goal {...GOAL} form='pace' />)), 'arc');
  for (const form of ['range', 'table', 'bump', 'trends'] as const) {
    assertEquals(formOf(html(<Ranking {...RANKING} form={form} />)), 'bars', form);
  }
});

Deno.test('every row of a ranking has its ring, up to eight', () => {
  for (const [rows, rings] of [[6, 6], [8, 8], [9, 8]]) {
    const data = Array.from({ length: rows }, (_, i) => ({ name: `Row ${i}`, count: 20 - i }));
    const page = html(<Ranking title='Rows' data={data} name='name' value='count' form='rings' />);
    assertEquals(count(page, 'data-part="track"'), rings);
    assertStringIncludes(page, `--count:${rings}`);
  }
});

Deno.test('the lines of a ranking have the names of their two moments below them', () => {
  const chart = (labels?: readonly [string, string]) =>
    html(<Ranking {...RANKING} history={(row) => row.months} labels={labels} form='trends' />);
  assertStringIncludes(
    chart(['May', 'October']),
    '<li data-part="ends" aria-hidden="true"><div><span>May</span><span>October</span></div></li>',
  );
  assertEquals(count(chart(), 'data-part="ends"'), 0);
});

Deno.test('the number inside a ring knows its length, so a long one gets smaller', () => {
  const data = [{ name: 'Open', count: 3990 }];
  const page = html(
    <Share
      {...SHARE}
      data={data}
      format={{ style: 'currency', currency: 'USD' }}
      form='arc'
    />,
  );
  assertStringIncludes(page, '--letters:9');
  // The unit of a short number has one letter or two, which depends on the language data.
  assertStringIncludes(
    html(<Share {...SHARE} data={[{ name: 'Open', count: 12e9 }]} form='ring' />),
    '--letters:4',
  );
  assertStringIncludes(html(<Goal {...GOAL} form='ring' />), '--letters:3');
});

Deno.test('a part below zero has its text and no area', () => {
  const data = [{ name: 'Paid', count: 30 }, { name: 'Refunds', count: -10 }, {
    name: 'Unknown',
    count: null,
  }];
  for (const form of CHART_QUESTIONS.share) {
    const page = html(<Share {...SHARE} data={data} form={form} />);
    // Only a row of columns keeps an empty place, without a drawn bar mark.
    assertEquals(count(page, 'data-part="part"'), form === 'columns' ? 3 : 1, form);
    if (form === 'columns') {
      assertEquals(count(page, 'data-fill="up"'), 1);
      assertNotMatch(page, /NaN/);
    }
    assertStringIncludes(page, '<b>-10</b><em>–</em>');
    assertStringIncludes(page, '<b>30</b><em>100%</em>');
    assertStringIncludes(page, '20');
  }
  const zeroCols = html(
    <Share {...SHARE} data={[{ name: 'A', count: 0 }, { name: 'B', count: 0 }]} form='columns' />,
  );
  assertEquals(count(zeroCols, 'data-fill="up"'), 0);
  assertNotMatch(zeroCols, /NaN/);
  const funnel = html(<Funnel {...FUNNEL} data={data} form='bars' />);
  assertEquals(count(funnel, 'data-part="stay"'), 1);
  assertStringIncludes(funnel, '<b>-10</b>');
});

Deno.test('two rows with the same name stay two rows', () => {
  const data = [{ team: 'Support', members: 4 }, { team: 'Support', members: 2 }];
  for (const form of ['bars', 'line', 'numbers', 'units', 'rings'] as const) {
    const page = html(<Ranking {...RANKING} data={data} form={form} />);
    assertEquals(count(page, '<bdi>Support</bdi>'), 2, form);
  }
  assertEquals(count(html(<Share {...SHARE} data={[sources[0], sources[0]]} />), '<li'), 2);
});

Deno.test('a part keeps its own color when the order of the parts changes', () => {
  const tones = { Software: 2, Travel: 5 } as const;
  const data = [{ name: 'Software', count: 9 }, { name: 'Travel', count: 4 }, {
    name: 'Other',
    count: 1,
  }];
  const tone = ({ name }: { name: string }) => tones[name as keyof typeof tones];
  for (const rows of [data, [data[1], data[0], data[2]]]) {
    const page = html(<Share {...SHARE} data={rows} tone={tone} />);
    // The mark and the row of the list agree. A part without its own color takes the next one.
    rows.forEach(({ name }, i) =>
      assertEquals(
        count(page, `data-i="${i}" data-tone="${tones[name as keyof typeof tones] ?? 3}"`),
        2,
        name,
      )
    );
  }
});

Deno.test('the percentages of Share add up to 100', () => {
  const partsOf = (counts: readonly number[]) => {
    const data = counts.map((count, i) => ({ name: `Part ${i}`, count }));
    return [...html(<Share {...SHARE} data={data} />).matchAll(/<em>([^<]+)<\/em>/g)]
      .map(([, text]) => text);
  };
  assertEquals(partsOf([1, 1, 1]), ['34%', '33%', '33%']);
  assertEquals(partsOf([17.4, 41.3, 41.3]), ['18%', '41%', '41%']);
  // A very small part keeps its own digits.
  assertEquals(partsOf([996, 4]), ['99.6%', '0.4%']);
  assertEquals(partsOf([0, 5]), ['0%', '100%']);
  // The other parts stay whole numbers that are right beside many small ones.
  assertEquals(partsOf([400, 95, 1, 1, 1, 1, 1]), ['80%', '19%', ...Array(5).fill('0.2%')]);
  assertEquals(partsOf([990, 5, 5]), ['99%', '0.5%', '0.5%']);
  assertEquals(partsOf([500, 496, 4]), ['50%', '50%', '0.4%']);
  assertEquals(partsOf([990, ...Array(10).fill(1)]), ['99%', ...Array(10).fill('0.1%')]);
});

Deno.test('a chart without a value is empty, and a chart of zeros is not', () => {
  const statusOf = (page: string) => /data-status="(\w+)"/.exec(page)?.[1];
  const none: Part[] = sources.map((row) => ({ ...row, count: null }));
  const broken: Part[] = sources.map((row) => ({ ...row, count: NaN }));
  const zeros = sources.map((row) => ({ ...row, count: 0 }));
  for (const data of [[], none, broken]) {
    assertEquals(statusOf(html(<Share {...SHARE} data={data} />)), 'empty');
    assertEquals(statusOf(html(<Funnel {...FUNNEL} data={data} />)), 'empty');
    assertEquals(statusOf(html(<Ranking {...FUNNEL} data={data} />)), 'empty');
  }
  assertEquals(statusOf(html(<Share {...SHARE} data={zeros} />)), 'ready');
  assertEquals(statusOf(html(<Funnel {...FUNNEL} data={zeros} />)), 'ready');
  assertEquals(statusOf(html(<Ranking {...FUNNEL} data={zeros} />)), 'ready');
  assertEquals(statusOf(html(<Goal {...GOAL} value={null} />)), 'empty');
  assertEquals(statusOf(html(<Goal {...GOAL} value={0} />)), 'ready');
  assertEquals(statusOf(html(<Scatter {...SCATTER} data={many(0)} />)), 'empty');
  const negative = benchmarks.map((row) => ({ ...row, milliseconds: -1 }));
  assertEquals(statusOf(html(<Scatter {...SCATTER} data={negative} scale='log' />)), 'empty');
  assertEquals(statusOf(html(<Scatter {...SCATTER} data={negative} />)), 'ready');
});

Deno.test('the states speak, keep the drawing and have no links', async (t) => {
  const states: readonly ChartStatus[] = ['ready', 'loading', 'empty', 'unavailable', 'partial'];
  const href = () => '/place';
  for (const status of states) {
    await t.step(status, () => {
      for (
        const chart of [
          <Share key='share' {...SHARE} status={status} href={href} />,
          <Goal key='goal' {...GOAL} status={status} />,
          <Ranking key='ranking' {...RANKING} status={status} href={href} />,
          <Funnel key='funnel' {...FUNNEL} status={status} href={href} />,
          <Scatter key='scatter' {...SCATTER} status={status} href={href} />,
        ]
      ) {
        const page = html(chart);
        const drawn = status === 'ready' || status === 'partial';
        assertStringIncludes(page, `data-status="${status}"`);
        assertEquals(page.includes('data-part="frame" aria-hidden="true"'), !drawn);
        assertEquals(page.includes('aria-busy="true"'), status === 'loading');
        assertEquals(page.includes('role="alert"'), status === 'unavailable');
        assertEquals(count(page, 'data-part="message"'), status === 'ready' ? 0 : 1);
        if (!drawn) assertNotMatch(page, /<a |<details/);
      }
    });
  }
});

Deno.test('a chart without a figure has no place for one, in any state', () => {
  for (const status of ['ready', 'loading', 'empty', 'unavailable'] as const) {
    const total = (figure?: false) =>
      html(<Share {...SHARE} form='waffle' figure={figure} status={status} />).includes(
        'data-part="total"',
      );
    assertEquals(total(), true, status);
    assertEquals(total(false), false, status);
  }
});

Deno.test('a goal says how much is reached, also above the goal and without one', () => {
  assertStringIncludes(
    html(<Goal {...GOAL} />),
    'aria-valuetext="72% of the goal, 86 of 120"',
  );
  const over = html(<Goal {...GOAL} value={150} />);
  assertStringIncludes(over, '125%');
  assertStringIncludes(over, 'aria-valuemax="150"');
  const none = html(<Goal {...GOAL} goal={0} form='bar' />);
  assertStringIncludes(none, '<strong data-part="value">–</strong>');
  // Blank states of figure and round forms never display an old value in the heading or centre.
  for (const status of ['ready', 'partial', 'loading', 'empty', 'unavailable'] as const) {
    const figure = html(<Goal {...GOAL} form='figure' status={status} />);
    const round = html(<Goal {...GOAL} form='ring' status={status} />);
    const shown = status === 'ready' || status === 'partial';
    assertEquals(figure.includes('86 of 120'), shown, status);
    assertEquals(figure.includes('72%'), shown, status);
    assertEquals(round.includes('<strong>72%</strong>'), shown, status);
    if (!shown) {
      assertStringIncludes(figure, '<strong data-part="value">–</strong>');
      assertStringIncludes(round, '<strong>–</strong>');
    }
  }
  // Extreme goal/max ratios suppress intermediate ruler and dial scale labels so they cannot collide.
  for (const form of ['ruler', 'dial'] as const) {
    const page = html(<Goal title='Budget' value={80} goal={100} max={10_000} form={form} />);
    const scale = /data-part="scale">(.*?)<\/div>/.exec(page)?.[1] ?? '';
    assertEquals(count(scale, '<span'), 1, form);
    assertStringIncludes(scale, '100');
  }
});

Deno.test('a small part and a part with something missing are not rounded away', () => {
  const data = [{ name: 'Most', count: 9_996 }, { name: 'Few', count: 4 }];
  const page = html(<Share {...SHARE} data={data} />);
  assertNotMatch(page, /<em>(0|100)%<\/em>/);
});

Deno.test('a ranking has the values of the drawing as words', () => {
  const page = html(
    <Ranking
      {...RANKING}
      before='yearBefore'
      history={(row) => row.months}
      labels={['Last year', 'Now']}
      form='bump'
    />,
  );
  assertStringIncludes(page, 'Last year – Now: 28, 30, 31, 36, 39, 42');
  const table = html(<Ranking {...RANKING} before='yearBefore' form='table' />);
  assertEquals(count(table, '<tr'), 7);
  assertStringIncludes(textOf(table), '|All 5|136|140|+2.9%|');
  const own = { all: '' };
  assertEquals(
    html(<Ranking {...RANKING} before='yearBefore' form='table' messages={own} />)
      .includes('<tfoot'),
    false,
  );
});

Deno.test('a loss funnel shows one decimal from the preceding step and keeps tiny rates visible', () => {
  const data = [676, 206, 36].map((count, i) => ({ name: `Step ${i}`, count }));
  const page = html(<Funnel {...FUNNEL} data={data} form='lost' />);
  assertEquals(page.match(/<em>[^<]*<\/em>/g), ['<em>30.5%</em>', '<em>17.5%</em>']);
  const sparse = [5000, 1].map((count, i) => ({ name: `Step ${i}`, count }));
  assertStringIncludes(html(<Funnel {...FUNNEL} data={sparse} form='lost' />), '<em>0.02%</em>');
});

Deno.test('a funnel has no part that stayed after a gap or after zero', () => {
  const data = [40, null, 10, 0, 5].map((value, i) => ({ name: `Step ${i}`, count: value }));
  const page = html(<Funnel {...FUNNEL} data={data} form='bars' />);
  assertEquals(page.match(/<em>[^<]*<\/em>/g), [
    '<em>–</em>',
    '<em>–</em>',
    '<em>0%</em>',
    '<em>–</em>',
  ]);
});

Deno.test('long numbers of steps beside each other are short, with all digits as words', () => {
  const data = steps.map((row) => ({ ...row, count: Number(row.count) * 1e7 }));
  const page = html(<Funnel {...FUNNEL} data={data} />);
  assertStringIncludes(page, '<span class="ns-plot-words">4,800,000,000</span>');
  assertStringIncludes(
    html(<Funnel {...FUNNEL} data={data} form='bars' />),
    '<b>4,800,000,000</b>',
  );
});

Deno.test('a trend speaks only with a label, and none draws nothing', () => {
  assertStringIncludes(html(<Trend values={[1, 2]} />), 'aria-hidden="true"');
  assertStringIncludes(html(<Trend values={[1, 2]} label='Up' />), 'role="img" aria-label="Up"');
  assertEquals(html(<Trend values={[1, 2]} form='none' />), '');
  assertStringIncludes(html(<Trend values={[]} suggest='bars' />), 'data-form="bars"');
});

Deno.test('a scatter plot draws every point and opens rows past 500 in groups', () => {
  const page = html(
    <Scatter
      {...SCATTER}
      data={many(2100)}
      href={(row) => `/benchmarks/${row.name}`}
    />,
  );
  assertEquals(count(page, 'data-part="point"'), 2100);
  assertEquals(count(page, 'data-part="more"'), 4);
  assertStringIncludes(page, 'The first 500 of 2,100 rows');
  assertStringIncludes(page, '<summary><bdi>501–1,000</bdi></summary>');
  assertStringIncludes(page, 'href="/benchmarks/Case 501"');
});

Deno.test('a scatter plot handles extreme finite inputs and filters invalid ratios cleanly', () => {
  const extreme = html(
    <Scatter
      title='Extremes'
      data={[
        { name: 'Low', milliseconds: -1e308, megabytes: -1e308, ours: true },
        { name: 'High', milliseconds: 1e308, megabytes: 1e308, ours: false },
      ]}
      name='name'
      x='milliseconds'
      y='megabytes'
      xLabel='X'
      yLabel='Y'
    />,
  );
  assertNotMatch(extreme, /NaN|Infinity/);
  const badRatios = html(
    <Scatter
      {...SCATTER}
      scale='log'
      ratios={[
        { value: 0, label: 'Zero' },
        { value: -2, label: 'Negative' },
        { value: NaN, label: 'Missing' },
        { value: Infinity, label: 'Endless' },
        { value: 1, label: 'One' },
      ]}
    />,
  );
  assertNotMatch(badRatios, /NaN|Infinity/);
  assertEquals(count(badRatios, '<path'), 1);
  // Extreme finite ratios on linear axes stay clipped inside finite SVG coordinates and span the height.
  const hugeRatio = html(
    <Scatter
      title='Steep ratio'
      data={[
        { name: 'Start', milliseconds: -1, megabytes: 0, ours: true },
        { name: 'End', milliseconds: 1, megabytes: 1, ours: false },
      ]}
      name='name'
      x='milliseconds'
      y='megabytes'
      xLabel='X'
      yLabel='Y'
      ratios={[{ value: 1e307, label: 'Steep' }, { value: -1e307, label: 'Down' }]}
    />,
  );
  assertNotMatch(hugeRatio, /NaN|Infinity/);
  const paths = [...hugeRatio.matchAll(/<path d="([^"]+)"/g)].map(([, d]) => d);
  assertEquals(paths, ['M500 0L500 -1000', 'M500 -1000L500 0']);
});

Deno.test('a row without a place in the plot stands in the table', () => {
  const data = [...benchmarks, { name: 'Broken', milliseconds: NaN, megabytes: 3, ours: false }];
  const page = html(<Scatter {...SCATTER} data={data} />);
  assertEquals(count(page, 'data-part="point"'), benchmarks.length);
  assertStringIncludes(page, '<span class="ns-plot-words">no value</span>');
});

Deno.test('a link of the app cannot run a script', () => {
  const href = () => 'javascript:alert(1)';
  for (
    const chart of [
      <Share key='share' {...SHARE} href={href} />,
      <Ranking key='ranking' {...RANKING} href={href} />,
      <Funnel key='funnel' {...FUNNEL} href={href} />,
      <Scatter key='scatter' {...SCATTER} href={href} />,
    ]
  ) {
    const page = html(chart);
    assert(!page.includes('javascript:') && !page.includes('<a '));
  }
});

Deno.test('a ranking in units starts at zero, and a value below it has only its text', () => {
  const data = [{ ...teamsOverTime[0], members: 10 }, { ...teamsOverTime[1], members: -5 }];
  const page = html(<Ranking {...RANKING} data={data} form='units' />);
  assertEquals(count(page, 'data-part="reach"'), 1);
  assertStringIncludes(page, '--from:0;--q:1');
  assertStringIncludes(page, '<b>-5</b>');
});

Deno.test('a lost step after a gap has no bar, because its part is unknown', () => {
  const data = [40, null, 10].map((people, i) => ({ step: `Step ${i + 1}`, people }));
  const page = html(
    <Funnel title='Steps' data={data} name='step' value='people' form='lost' />,
  );
  assertEquals(count(page, 'data-part="stay"'), 1);
});
