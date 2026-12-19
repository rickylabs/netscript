import { assertEquals, assertStringIncludes, assertThrows } from '@std/assert';
import { Between } from '../../src/axis/marks/mod.ts';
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

Deno.test('a readout of the app takes the place of the standard one', () => {
  const page = html(
    <Chart.Root {...root} rest='last'>
      <Chart.Line y='invitations' label='Sent' />
      <Chart.Readout>{({ row }) => <b>{`${row.members} of Acme`}</b>}</Chart.Readout>
    </Chart.Root>,
  );
  assertStringIncludes(page, `${SENT.data.at(-1)?.members} of Acme`);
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
    '<Line> stands outside of a chart. Put it directly inside of the Root of a chart, or make ' +
      'the component around it with createMark().',
  );
  assertThrows(() => html(<Release />), Error, '<Release> stands outside of a chart.');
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
