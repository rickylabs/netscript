import { assert, assertEquals, assertStringIncludes, assertThrows } from '@std/assert';
import { Between, Brush, Strip } from '../../src/axis/marks/mod.ts';
import { createChart } from '../../src/axis/create-chart.ts';
import { createMark } from '../../src/axis/create-mark.ts';
import type { Day } from '../browser/data.ts';
import { html, SENT } from './fixtures.tsx';

const Chart = createChart<Day>();
const root = { title: 'Invitations', data: SENT.data, x: 'day' } as const;

Deno.test('a mark of an app gets a place on the axes', () => {
  const Release = createMark<{ at: Date; name: string }>(
    'Release',
    ({ chart, at, name }) => <b style={chart.place(at, 20)}>{name}</b>,
  );
  const page = html(
    <Chart.Root {...root}>
      <Chart.Line y='invitations' label='Sent' />
      <Release at={SENT.data[3].day} name='Version 2' />
    </Chart.Root>,
  );
  assertStringIncludes(page, 'Version 2');
  assertStringIncludes(page, '--u:0.1;');
});

Deno.test('marks in a fragment, a list and a condition are read like others', () => {
  const lines = (
    <>
      <Chart.Line y='invitations' label='Sent' />
      {[<Chart.Line key='before' y='monthBefore' label='Month before' />]}
    </>
  );
  const page = html(
    <Chart.Root {...root}>
      {lines}
      {false}
      {null}
    </Chart.Root>,
  );
  assertEquals(page.match(/data-part="legend"/g)?.length, 1);
  assertStringIncludes(page, 'Month before');
});

Deno.test('a gap between two lines is in the legend when it has a name', () => {
  const keysOf = (label?: string) => {
    const page = html(
      <Chart.Root {...root}>
        <Chart.Line y='invitations' label='Sent' />
        <Chart.Line y='monthBefore' label='Month before' />
        <Between<Day> y='invitations' than='monthBefore' label={label} />
      </Chart.Root>,
    );
    const legend = /data-part="legend".*?<\/div>/s.exec(page)?.[0] ?? '';
    return [...legend.matchAll(/data-kind="(\w+)"/g)].map(([, kind]) => kind);
  };
  assertEquals(keysOf(), ['line', 'line']);
  assertEquals(keysOf('Open'), ['line', 'line', 'between']);
});

Deno.test('the marked value has its label before anyone points at a chart', () => {
  const labelOf = (rest?: 'peak' | 'last') => {
    const page = html(
      <Chart.Root {...root} rest={rest}>
        <Chart.Line y='invitations' label='Sent' />
      </Chart.Root>,
    );
    assert(!page.includes('data-part="readout"'));
    return /data-part="marked".*?data-part="text">(.*?)<\/span>/.exec(page)?.[1]
      .replace(/<[^>]*>/g, '');
  };
  assertEquals(labelOf('peak'), '53 Tue, May 26');
  assertEquals(labelOf('last'), `${SENT.data.at(-1)?.invitations} Sun, May 31`);
  assertEquals(labelOf(), undefined);
});

Deno.test('the last value can be missing, and then the one before it has the label', () => {
  const data = SENT.data.map((row, i) => i > 28 ? { ...row, invitations: NaN } : row);
  const page = html(
    <Chart.Root {...root} data={data} rest='last'>
      <Chart.Line y='invitations' label='Sent' />
    </Chart.Root>,
  );
  assertStringIncludes(page, 'Fri, May 29');
});

Deno.test('the total has the change to another column', () => {
  const data = [{ ...SENT.data[0], invitations: 30, monthBefore: 20 }];
  const page = html(
    <Chart.Root {...root} data={data}>
      <Chart.Total y='invitations' versus='monthBefore' label='on the month before' />
      <Chart.Bar y='invitations' label='Sent' />
    </Chart.Root>,
  );
  assertStringIncludes(page, '+50%');
  assertStringIncludes(page, 'on the month before');
});

Deno.test('an error names the component and the next step', () => {
  const Release = createMark<object>('Release', () => null);
  function Legend() {
    return <p>Sent</p>;
  }
  assertThrows(
    () => html(<Chart.Line y='invitations' label='Sent' />),
    Error,
    '<Line> stands outside a chart. Put it into the Root of a chart, or make the component ' +
      'around it with createMark().',
  );
  assertThrows(() => html(<Release />), Error, '<Release> stands outside a chart.');
  assertThrows(
    () =>
      html(
        <Chart.Root {...root}>
          <Legend />
        </Chart.Root>,
      ),
    Error,
    '<Legend> is not a mark, and a chart only holds marks. Make it with createMark(), or put it ' +
      'beside the chart.',
  );
  assertThrows(
    () =>
      html(
        <Chart.Root {...root}>
          <p>Sent</p>
        </Chart.Root>,
      ),
    Error,
    '<p> is not a',
  );
  assertThrows(
    () =>
      html(
        <Chart.Root {...root}>
          <Between<Day> y='invitations' than='monthBefore' />
          <Chart.Line y='invitations' label='Sent' />
        </Chart.Root>,
      ),
    Error,
    `<Between> found no line of the column "monthBefore". Add a Line or an Area with y='monthBefore'.`,
  );
});

/** The ids that a page has more than once. */
const repeated = (page: string) => {
  const ids = [...page.matchAll(/ id="([^"]*)"/g)].map(([, id]) => id);
  return ids.filter((id, i) => ids.indexOf(id) !== i);
};

Deno.test('every mark between two lines has ids of its own', () => {
  const page = html(
    <Chart.Root {...root}>
      <Between<Day> y='invitations' than='monthBefore' />
      <Between<Day> y='invitations' than='members' />
      <Between<Day> y='members' than='monthBefore' />
      <Chart.Line y='invitations' label='Sent' />
      <Chart.Line y='monthBefore' label='Month before' />
      <Chart.Line y='members' label='Members' />
    </Chart.Root>,
  );
  assertEquals(page.match(/<clipPath/g)?.length, 12);
  assertEquals(repeated(page), []);
});

Deno.test('two charts with the same title have ids of their own', () => {
  const chart = (data = SENT.data, id?: string) => (
    <Chart.Root {...root} data={data} id={id}>
      <Chart.Area y='invitations' label='Sent' />
    </Chart.Root>
  );
  assertEquals(
    repeated(html(
      <>
        {chart()}
        {chart(SENT.data.slice(1))}
        {chart(SENT.data, 'first')}
        {chart(SENT.data, 'second chart')}
      </>,
    )),
    [],
  );
  // The server and the browser render the same chart one by one.
  assertEquals(html(chart()), html(chart()));
  assertStringIncludes(html(chart(SENT.data, 'second chart')), 'id="second-chart');
});

Deno.test('a negative value under the axis and in the overview stays inside its strip', () => {
  const data = SENT.data.map((row, i) => ({ ...row, declined: i % 2 ? -4 : 8 }));
  const page = html(
    <Chart.Root {...root} data={data}>
      <Chart.Bar y='invitations' label='Sent' />
      <Strip<Day> y='declined' label='Declined' />
      <Brush<Day> y='declined' />
    </Chart.Root>,
  );
  for (const [, value] of page.matchAll(/--(?:h|full|left):([^;"]*)/g)) {
    assert(Number(value) >= 0, value);
  }
  for (const [, path] of page.matchAll(/data-part="brush".*?<path d="([^"]*)"/g)) {
    const heights = path.match(/-?[\d.]+ (-?[\d.]+)/g)!.map((pair) => Number(pair.split(' ')[1]));
    assert(heights.every(Number.isFinite), path);
  }
});
