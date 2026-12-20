import { createChart, createMark, useChartLink } from '@netscript/charts';
import { Between, Brush, Groups, Strip } from '@netscript/charts/marks';
import { OverTime, type OverTimeProps } from '@netscript/charts/over-time';
import { CHART_QUESTIONS, type FormOf } from '@netscript/charts/questions';
import { bin, Spread } from '@netscript/charts/spread';
import type { ComponentChildren, VNode } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { type Day, days, hours, recent, teams } from './data.ts';

const month = days(31);
const year = days(500);
const Chart = createChart<Day>();
const Teams = createChart<typeof teams[number]>();
const Server = createChart<ReturnType<typeof recent>[number]>();

/** Everything that a form of `OverTime` can need. */
const invitations: OverTimeProps<Day> = {
  title: 'Invitations',
  description: 'Sent each day',
  data: month,
  x: 'day',
  y: 'invitations',
  label: 'Sent',
  before: { y: 'monthBefore', label: 'Month before' },
  goal: { value: 40, label: 'Goal 40' },
  count: { y: 'declined', label: 'Declined' },
  parts: [{ y: 'members', label: 'Members' }, { y: 'guests', label: 'Guests' }],
  groups: {
    by: (row) => `Week ${row.week}`,
    short: ([row]) => `W${row.week}`,
    total: 'invitations',
  },
};
const answers = { title: 'Time until an answer', description: 'In hours', label: 'Invitations' };

const Release = createMark<{ at: Date; children: ComponentChildren }>(
  'release',
  ({ chart, at, children }) => (
    <b data-own style={{ ...chart.place(at, 44), whiteSpace: 'nowrap' }}>{children}</b>
  ),
);

/** A chart with buttons for its range. */
function Ranges(): VNode {
  const [count, setCount] = useState(31);
  const year = days(92);
  return (
    <Chart.Root
      title='Range'
      data={year}
      x='day'
      view={[year[92 - count].day, year[91].day]}
      actions={[7, 31, 92].map((wish) => (
        <button
          key={wish}
          type='button'
          onClick={islandOnly(() => setCount(wish))}
        >
          {wish}
        </button>
      ))}
    >
      <Chart.Total y='invitations' versus='monthBefore' label='on the month before' />
      <Chart.Bar y='invitations' label='Sent' before={{ y: 'monthBefore', label: 'Before' }} />
      <Chart.Line y='declined' label='Declined' tone={2} dash />
    </Chart.Root>
  );
}

/** Two charts of one server that share their position. */
function Linked(): VNode {
  const link = useChartLink();
  const [rows, setRows] = useState(() => recent(Date.UTC(2026, 4, 12, 8), 40));
  useEffect(() => {
    const read = () => setRows(recent(Date.now(), 40));
    read();
    const timer = setInterval(read, 2000);
    return () => clearInterval(timer);
  }, []);
  return (
    <>
      <Server.Root title='Requests' data={rows} x='at' live={60_000} link={link}>
        <Server.Bar y='requests' label='Requests' />
      </Server.Root>
      <Server.Root title='Response time' data={rows} x='at' live={60_000} link={link}>
        <Server.Area y='duration' label='Milliseconds' tone={2} />
      </Server.Root>
    </>
  );
}

/** A page whose server calls the component must not have event handlers. */
function islandOnly<Handler>(handler: Handler): Handler | undefined {
  return typeof document === 'undefined' ? undefined : handler;
}

const time = (form: FormOf<'time'>) => () => (
  <OverTime {...invitations} form={form} title={`Invitations, ${form}`} />
);
const spread = (form: FormOf<'spread'>) => () => (
  <Spread {...answers} data={bin(hours, 4, 48)} form={form} title={`Answers, ${form}`} />
);
const forms = <Name extends string>(names: readonly Name[], chart: (name: Name) => () => VNode) =>
  Object.fromEntries(names.map((name) => [name, chart(name)]));

/** The charts of each page. The browser hydrates every chart by itself, like an island. */
export const PAGES: Readonly<Record<string, Readonly<Record<string, () => VNode>>>> = {
  /** The theme chooses the forms. */
  theme: {
    time: () => <OverTime {...invitations} />,
    spread: () => <Spread {...answers} data={bin(hours, 4, 48)} />,
  },
  time: forms(CHART_QUESTIONS.time, time),
  spread: forms(CHART_QUESTIONS.spread, spread),
  marks: {
    ranges: Ranges,
    composed: () => (
      <Chart.Root title='Composed' data={month} x='day' rest='last'>
        <Between<Day> y='invitations' than='monthBefore' />
        <Chart.Area y='invitations' label='Sent' />
        <Chart.Line y='monthBefore' label='Month before' tone='quiet' dash />
        <Chart.Rule y={30} label='Usual' />
        <Release at={month[12].day}>New form</Release>
        <Chart.Note x={month[20].day}>Holiday</Chart.Note>
        <Strip<Day> y='declined' label='Declined' focus={(row) => row.declined > 8} />
        <Groups<Day> by={(row) => `Week ${row.week}`} short={([row]) => `W${row.week}`} />
        <Brush<Day> y='invitations' />
      </Chart.Root>
    ),
    teams: () => (
      <Teams.Root title='Seats' data={teams} x='team'>
        <Teams.Bar y='seats' label='Seats' values='all' />
      </Teams.Root>
    ),
    group: () => (
      <Chart.Root title='Group' data={month.slice(0, 7)} x='day'>
        <Chart.Group>
          <Chart.Bar y='members' label='Members' />
          <Chart.Bar y='guests' label='Guests' />
        </Chart.Group>
      </Chart.Root>
    ),
    stack: () => (
      <Chart.Root title='Stack' data={month} x='day'>
        <Chart.Stack>
          <Chart.Area y='members' label='Members' />
          <Chart.Area y='guests' label='Guests' />
        </Chart.Stack>
      </Chart.Root>
    ),
    log: () => (
      <Chart.Root title='Log' data={month} x='day' scale='log'>
        <Chart.Line y='invitations' label='Sent' />
        <Chart.Line y='declined' label='Declined' />
      </Chart.Root>
    ),
    gaps: () => (
      <Chart.Root
        title='Gaps'
        data={month.map((row, i) => i > 8 && i < 12 ? { ...row, invitations: NaN } : row)}
        x='day'
      >
        <Chart.Area y='invitations' label='Sent' />
      </Chart.Root>
    ),
  },
  states: {
    loading: () => <OverTime {...invitations} title='Loading' status='loading' />,
    empty: () => <OverTime {...invitations} title='Empty' data={[]} />,
    unavailable: () => <OverTime {...invitations} title='Unavailable' status='unavailable' />,
    partial: () => <OverTime {...invitations} title='Partial' status='partial' />,
  },
  linked: { linked: Linked },
  /** Enough rows to see how much work one movement of a pointer makes. */
  long: {
    long: () => (
      <Chart.Root title='Long' data={year} x='day' rest='peak'>
        <Chart.Bar y='invitations' label='Sent' before={{ y: 'monthBefore', label: 'Before' }} />
        <Chart.Line y='members' label='Members' tone={2} />
        <Strip<Day> y='declined' label='Declined' />
      </Chart.Root>
    ),
  },
  /** The app draws the value under the pointer. */
  own: {
    own: () => (
      <Chart.Root title='Own' data={month} x='day'>
        <Chart.Line y='invitations' label='Sent' />
        <Chart.Readout>{({ row }) => <b>{`${row.members} of Acme`}</b>}</Chart.Readout>
      </Chart.Root>
    ),
  },
  /** Two charts that nothing tells apart. */
  twice: {
    first: () => <OverTime {...invitations} />,
    second: () => <OverTime {...invitations} />,
  },
};
