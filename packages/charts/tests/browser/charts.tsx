import { createChart, createMark, useChartLink } from '@netscript/charts';
import { Between, Brush, Groups, Strip } from '@netscript/charts/marks';
import { OverTime, type OverTimeProps } from '@netscript/charts/over-time';
import { CHART_QUESTIONS, type FormOf } from '@netscript/charts/questions';
import { bin, Spread } from '@netscript/charts/spread';
import type { ComponentChildren, VNode } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { FIGURES } from './figures.tsx';
import { EVERY_FIGURE, MORE_FIGURES } from './more-figures.tsx';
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

/** Names that are longer than every chart. */
const LONG = 'Invitations that the members of the engineering department at Acme have';
const longNames: OverTimeProps<Day> = {
  ...invitations,
  label: `${LONG} sent`,
  before: { y: 'monthBefore', label: `${LONG} sent in the month before` },
  count: { y: 'declined', label: `${LONG} declined` },
  parts: [{ y: 'members', label: `${LONG} sent to members` }, {
    y: 'guests',
    label: `${LONG} sent to guests`,
  }],
};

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

const time = (props: OverTimeProps<Day>) => (form: FormOf<'time'>) => () => (
  <OverTime {...props} form={form} title={`Invitations, ${form}`} />
);
const spread = (label: string) => (form: FormOf<'spread'>) => () => (
  <Spread
    {...answers}
    label={label}
    data={bin(hours, 4, 48)}
    form={form}
    title={`Answers, ${form}`}
  />
);

/** A chart of numbers that charts often draw wrong. Each title names the numbers and the form. */
const hard = (
  name: string,
  numbers: readonly (number | null)[],
  form: FormOf<'time'>,
  goal?: number,
) =>
() => {
  const data = days(numbers.length).map((row, i) => {
    const sent = numbers[i];
    const members = sent === null ? null : Math.round(sent * 0.7);
    return {
      ...row,
      sent,
      before: sent === null ? null : Math.round(sent * 0.85),
      members,
      guests: sent === null ? null : sent - Number(members),
    };
  });
  return (
    <OverTime
      title={`${name}, ${form}`}
      data={data}
      x='day'
      y='sent'
      label='Sent'
      before={{ y: 'before', label: 'Month before' }}
      parts={[{ y: 'members', label: 'Members' }, { y: 'guests', label: 'Guests' }]}
      count={{ y: 'sent', label: 'Sent below the axis' }}
      goal={goal === undefined ? goal : { value: goal, label: `Goal ${goal}` }}
      form={form}
    />
  );
};
const GAPS = [20, null, 30, null, 10];
const MIXED = [-12, -4, 1, 7, 13];
/** Steps of different widths, as a query with its own limits gives them. */
const STEPS = [{ from: 0, to: 8, count: 100 }, { from: 8, to: 9, count: 10 }, {
  from: 9,
  to: 45,
  count: 4,
}];
/** Very long numbers, and the same number five times. None of the charts has a key. */
const plain = (
  title: string,
  numbers: readonly (number | `${number}` | null)[],
  more?: Partial<OverTimeProps<Day & { readonly sent: number | `${number}` | null }>>,
) =>
() => (
  <OverTime
    title={title}
    data={days(numbers.length).map((row, i) => ({ ...row, sent: numbers[i] }))}
    x='day'
    y='sent'
    label={`${LONG} sent`}
    form='line'
    {...more}
  />
);
const HUGE = [1, 4, 1e12, 2, 3];
const teamsOf = {
  by: ({ day }: Day) => `Team ${Math.floor(day.getUTCDate() / 2)}`,
  total: 'sent',
} as const;
/** Values between gaps that move when a reader asks for twice as many. */
function Doubled(): VNode {
  const [times, setTimes] = useState(1);
  const numbers = GAPS.map((sent) => sent && sent * times);
  const button = (
    <button type='button' onClick={islandOnly(() => setTimes(2))}>
      Double
    </button>
  );
  return plain('Gaps, doubled', numbers, { actions: button })();
}
/** How many answers came in each step of some width. */
const steps = (title: string, width: number, form: FormOf<'spread'>) => () => (
  <Spread
    title={title}
    label='Answers'
    data={[100, 1, 0, 4].map((count, i) => ({ from: i * width, to: (i + 1) * width, count }))}
    form={form}
  />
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
  time: forms(CHART_QUESTIONS.time, time(invitations)),
  spread: forms(CHART_QUESTIONS.spread, spread(answers.label)),
  'long names': {
    ...forms(CHART_QUESTIONS.time, time(longNames)),
    ...Object.fromEntries(
      CHART_QUESTIONS.spread.map((form) => [`spread ${form}`, spread(`${LONG} answered`)(form)]),
    ),
  },
  /** Few rows, missing and negative values, steps of different widths and many rows. */
  hard: {
    oneBar: hard('One', [12], 'bars', 8),
    onePoint: hard('One', [12], 'area', 8),
    twoBars: hard('Two', [12, 2], 'bars', 8),
    twoPoints: hard('Two', [12, 2], 'line', 8),
    gapsSlim: hard('Gaps', GAPS, 'slim', 8),
    gapsPills: hard('Gaps', GAPS, 'pills', 8),
    gapsStack: hard('Gaps', GAPS, 'stack', 8),
    gapsLimit: hard('Gaps', GAPS, 'limit', 8),
    mixedSlim: hard('Mixed', MIXED, 'slim', 8),
    mixedPills: hard('Mixed', MIXED, 'pills', 8),
    mixedStack: hard('Mixed', MIXED, 'stack', 8),
    negativeLevel: hard('Negative', [-5, -10, -12, -7], 'level', -8),
    manyBars: hard('Many', days(400).map((row) => row.invitations), 'bars', 8),
    manySlim: hard('Many', days(400).map((row) => row.invitations), 'slim', 8),
    manyPills: hard('Many', days(400).map((row) => row.invitations), 'pills', 8),
    steps: () => <Spread title='Steps' label='Invitations' data={STEPS} form='bars' />,
  },
  /** Long numbers, groups without a value or partly in view, single values and small counts. */
  unusual: {
    huge: plain('Huge', HUGE),
    exact: plain('Exact', [1, 2, '12345678901234567890.30', 4, 8]),
    same: plain('Same', [7, 7, 7, 7, 7]),
    hugeStack: hard('Huge', HUGE, 'stack'),
    hugeBars: hard('Huge', HUGE, 'bars'),
    missing: plain('Missing group', [null, null, 3, 5, 4], {
      form: 'weeks',
      groups: teamsOf,
      label: 'Sent',
    }),
    partial: plain('Partial group', [1, 2, 3, 4, 5], {
      form: 'weeks',
      groups: teamsOf,
      label: 'Sent',
      view: [days(1)[0].day, days(3)[2].day],
    }),
    gapsLine: hard('Gaps', GAPS, 'line'),
    gapsArea: hard('Gaps', GAPS, 'area'),
    doubled: Doubled,
    units: () => (
      <Teams.Root
        title='Below zero'
        data={teams.map((row, i) => ({ ...row, seats: [-4, 2, 0, 4, 1][i] }))}
        x='team'
      >
        <Teams.Bar y='seats' label='Seats' units={1} />
      </Teams.Root>
    ),
    ...Object.fromEntries(
      CHART_QUESTIONS.spread.map((form) => [form, steps(`Whole, ${form}`, 1, form)]),
    ),
    quarters: steps('Quarters', 0.25, 'bars'),
    quarterCurve: steps('Quarters, curve', 0.25, 'curve'),
  },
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
  ...FIGURES,
  ...MORE_FIGURES,
  figures: { ...FIGURES.figures, ...EVERY_FIGURE },
  /** Two charts that nothing tells apart. */
  twice: {
    first: () => <OverTime {...invitations} />,
    second: () => <OverTime {...invitations} />,
  },
};
