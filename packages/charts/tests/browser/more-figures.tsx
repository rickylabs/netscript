import { Cohort, type CohortProps } from '@netscript/charts/cohort';
import { Compare, type CompareProps } from '@netscript/charts/compare';
import { Days, type DaysProps } from '@netscript/charts/days';
import { Flow, type FlowProps } from '@netscript/charts/flow';
import { Hours, type HoursProps } from '@netscript/charts/hours';
import { CHART_QUESTIONS, type ChartQuestion, type FormOf } from '@netscript/charts/questions';
import { Radar, type RadarProps } from '@netscript/charts/radar';
import { Rows, type RowsProps } from '@netscript/charts/rows';
import { Spans, type SpansProps } from '@netscript/charts/spans';
import { Swarm, type SwarmProps } from '@netscript/charts/swarm';
import type { VNode } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import {
  type Bill,
  bills,
  BILLS_READ,
  durations,
  type Hour,
  type Plan,
  plans,
  type Return,
  returns,
  type Route,
  routes,
  type SignIns,
  signIns,
  type Team,
  teamsOverTime,
  ways,
  week,
} from './data.ts';

type Charts = Readonly<Record<string, () => VNode>>;

const hours: HoursProps<Hour> = {
  title: 'Sign-ins by hour',
  description: 'A week in May',
  data: week,
  row: 'day',
  column: 'hour',
  value: 'signIns',
  every: 3,
};
const cohort: CohortProps<Return> = {
  title: 'Members who come back',
  data: returns,
  row: 'start',
  column: 'week',
  value: 'active',
  format: { style: 'percent' },
};
const days: DaysProps<SignIns> = {
  title: 'Sign-ins by day',
  description: 'June',
  data: signIns(30),
  day: 'day',
  value: 'signIns',
  href: (row) => `/reports/${row.day.toISOString().slice(0, 10)}`,
};
const compare: CompareProps<Team> = {
  title: 'Members by team',
  data: teamsOverTime,
  name: 'team',
  value: 'members',
  before: 'yearBefore',
  labels: ['Last year', 'This year'],
  href: (row) => `/teams/${row.team}`,
};
const rows: RowsProps<Plan> = {
  title: 'Members by plan',
  data: plans,
  name: 'plan',
  parts: [
    { value: 'yearly', label: 'Yearly' },
    { value: 'monthly', label: 'Monthly' },
    { value: 'trial', label: 'Trial' },
  ],
  href: (row) => `/plans/${row.plan}`,
};
const reach: RowsProps<Route> = {
  title: 'Time to answer by route',
  description: 'Milliseconds',
  data: routes,
  name: 'route',
  parts: [
    { value: 'p50', label: 'p50' },
    { value: 'p90', label: 'p90' },
    { value: 'p99', label: 'p99' },
  ],
  form: 'steps',
};
const radar: RadarProps = {
  title: 'Service quality',
  measures: ['Speed', 'Uptime', 'Support', 'Documentation', 'Price', 'Security'],
  series: [
    { name: 'This year', values: [0.9, 0.98, 0.7, 0.8, 0.6, 0.85] },
    { name: 'Last year', values: [0.6, 0.95, 0.5, 0.4, 0.7, 0.8] },
  ],
};
const flow: FlowProps = {
  title: 'What happens to invitations',
  links: ways,
  tone: (name) => name === 'Joined' ? 1 : name === 'Declined' ? 2 : undefined,
};
const swarm: SwarmProps = {
  title: 'Time to answer',
  description: 'Milliseconds',
  groups: [
    { name: 'Stable', values: durations(90, 60, 12.9), tone: 'quiet' },
    { name: 'Next', values: durations(90, 34, 7.7) },
    { name: 'With a cache', values: durations(40, 12, 4.1) },
  ],
};

const spans: SpansProps<Bill> = {
  title: 'Open invoices',
  description: 'Until the due date',
  data: bills,
  name: 'customer',
  start: 'issued',
  end: 'due',
  value: 'amount',
  now: BILLS_READ,
  detail: (row) => row.due < BILLS_READ ? 'late' : 'on time',
  href: (row) => `/invoices/${row.customer}`,
  format: { style: 'currency', currency: 'EUR' },
};

const formsOf = <Question extends ChartQuestion>(
  question: Question,
  title: string,
  chart: (more: { form: FormOf<Question>; title: string }) => VNode,
): Charts =>
  Object.fromEntries(
    CHART_QUESTIONS[question].map((form) => [
      `${question} ${form}`,
      () => chart({ form: form as FormOf<Question>, title: `${title}, ${form}` }),
    ]),
  );

/** Every form of the charts with rows and columns. */
const all = (more: {
  readonly hours?: Partial<HoursProps<Hour>>;
  readonly cohort?: Partial<CohortProps<Return>>;
  readonly days?: Partial<DaysProps<SignIns>>;
  readonly compare?: Partial<CompareProps<Team>>;
  readonly rows?: Partial<RowsProps<Plan>>;
}): Charts => ({
  ...more.hours &&
    formsOf('hours', 'By hour', (own) => <Hours {...hours} {...more.hours} {...own} />),
  ...more.cohort &&
    formsOf('cohort', 'Back', (own) => <Cohort {...cohort} {...more.cohort} {...own} />),
  ...more.days && formsOf('days', 'By day', (own) => <Days {...days} {...more.days} {...own} />),
  ...more.compare &&
    formsOf('compare', 'Moments', (own) => <Compare {...compare} {...more.compare} {...own} />),
  ...more.rows && formsOf('rows', 'Parts', (own) => <Rows {...rows} {...more.rows} {...own} />),
});

const LONG = 'The members of the engineering department at Acme';
const STATES = ['ready', 'loading', 'empty', 'unavailable', 'partial'] as const;
/** Each chart with some properties in common. */
const each = (more: { readonly title?: string; readonly status?: typeof STATES[number] }) => ({
  hours: () => <Hours {...hours} {...more} />,
  cohort: () => <Cohort {...cohort} {...more} />,
  days: () => <Days {...days} {...more} />,
  compare: () => <Compare {...compare} {...more} />,
  rows: () => <Rows {...rows} {...more} />,
  radar: () => <Radar {...radar} {...more} />,
  flow: () => <Flow {...flow} {...more} />,
  swarm: () => <Swarm {...swarm} {...more} />,
  spans: () => <Spans {...spans} {...more} />,
});
/** Counts as high as the ones of a large company. */
const large = (value: number | null) => value === null ? null : value * 1e6 + 345_678;

/** The theme chooses the forms. */
export const EVERY_FIGURE: Charts = each({});

/** The pages with the other charts that have no time axis. */
export const MORE_FIGURES: Readonly<Record<string, Charts>> = {
  hours: {
    ...all({ hours: {} }),
    numbers: () => <Hours {...hours} title='Numbers' values form='cells' />,
    dotNumbers: () => <Hours {...hours} title='Dots and numbers' values form='dots' />,
  },
  cohort: {
    ...all({ cohort: {} }),
    noNumbers: () => <Cohort {...cohort} title='No numbers' values={false} form='cells' />,
    noNumberDots: () => <Cohort {...cohort} title='No numbers, dots' values={false} form='dots' />,
  },
  days: {
    ...all({ days: {} }),
    quarter: () => (
      <Days {...days} title='A quarter' data={signIns(91)} href={undefined} form='month' />
    ),
    week: () => <Days {...days} title='A week' data={signIns(7)} form='strip' />,
    focus: () => (
      <Days
        {...days}
        title='Focus'
        focus={(row) => Number(row.signIns) > 400}
        form='month'
      />
    ),
  },
  compare: all({ compare: {} }),
  rows: {
    ...all({ rows: {} }),
    reach: () => <Rows {...reach} />,
    reachLog: () => (
      <Rows
        {...reach}
        title='Logarithmic'
        scale='log'
        focus={(row) => row.route === '/search' ? 1 : undefined}
      />
    ),
    reachMax: () => <Rows {...reach} title='Cut' max={400} ticks={[0, 100, 200, 400]} />,
    reachShown: () => <Rows {...reach} title='Shown' shown={0} />,
    focus: () => (
      <Rows
        {...rows}
        title='Focus'
        focus={(row) => row.plan === 'Team' ? 2 : undefined}
      />
    ),
  },
  plots: {
    radar: () => <Radar {...radar} />,
    radarMany: () => (
      <Radar
        {...radar}
        title='Ten measures'
        measures={Array.from({ length: 10 }, (_, i) => `Measure ${i + 1}`)}
        series={[
          { name: 'Team', values: Array.from({ length: 10 }, (_, i) => 0.3 + 0.06 * i) },
          { name: 'Company', values: Array.from({ length: 10 }, (_, i) => 0.9 - 0.04 * i) },
          { name: 'School', values: Array.from({ length: 10 }, () => 0.5) },
        ]}
      />
    ),
    flow: () => <Flow {...flow} />,
    flowLevels: () => (
      <Flow
        title='Five levels'
        links={[
          ...ways,
          { from: 'Joined', to: 'Active', value: 480 },
          { from: 'Joined', to: 'Left', value: 130 },
          { from: 'Active', to: 'Invites others', value: 90 },
          { from: 'Active', to: 'Works alone', value: 390 },
        ]}
      />
    ),
    flowWords: () => (
      <Flow
        title='Long words'
        links={[
          { from: 'Beacon Robotics', to: 'Collected', value: 18_705 },
          { from: 'Other customers', to: 'Collected', value: 1_480 },
          { from: 'Collected', to: 'Left over', value: 15_871 },
          { from: 'Collected', to: 'Infrastructure', value: 3_680 },
          { from: 'Collected', to: 'Other categories', value: 634 },
        ]}
      />
    ),
    swarm: () => <Swarm {...swarm} />,
    swarmMax: () => <Swarm {...swarm} title='With an end' max={60} />,
    spans: () => <Spans {...spans} />,
    spansFrom: () => (
      <Spans
        {...spans}
        title='From June on'
        from={new Date(Date.UTC(2026, 5, 1))}
      />
    ),
    spansDone: () => (
      <Spans
        {...spans}
        title='Without today'
        now={undefined}
        detail={undefined}
        tone={(row) => row.amount && row.amount > 4000 ? 2 : undefined}
      />
    ),
  },
  'long rows': {
    ...all({
      hours: {
        title: LONG,
        data: week.map((row) => ({
          ...row,
          day: `${row.day} in the first week`,
          signIns: large(row.signIns),
        })),
      },
      cohort: {
        data: returns.map((row) => ({
          start: `Members of ${row.start}`,
          week: `${row.week} of the first year`,
          active: large(row.active),
        })),
        format: {},
      },
      days: { data: signIns(30).map((row) => ({ ...row, signIns: large(row.signIns) })) },
      compare: {
        data: teamsOverTime.map((row) => ({
          ...row,
          team: `${LONG} in ${row.team}`,
          members: large(row.members),
          yearBefore: large(row.yearBefore),
        })),
        labels: ['In the year before', 'In this year'],
      },
      rows: {
        data: plans.map(({ plan, yearly, monthly, trial }) => ({
          plan: `${LONG} with ${plan}`,
          yearly: large(yearly),
          monthly: large(monthly),
          trial: large(trial),
        })),
      },
    }),
    radar: () => (
      <Radar
        {...radar}
        measures={radar.measures.map((name) => `${name} of the engineering department`)}
      />
    ),
    flow: () => (
      <Flow
        title={LONG}
        links={ways.map(({ from, to, value }) => ({
          from: `${from} by the engineering department`,
          to: `${to} by the engineering department`,
          value: value * 1e6 + 345_678,
        }))}
      />
    ),
    swarm: () => (
      <Swarm
        title={LONG}
        groups={[{ name: LONG, values: durations(60, 4e7, 3.3) }]}
      />
    ),
    spans: () => (
      <Spans
        {...spans}
        title={LONG}
        data={bills.map((row) => ({
          ...row,
          customer: `${LONG} for ${row.customer}`,
          amount: large(row.amount),
        }))}
        detail={() => '128 days late'}
      />
    ),
  },
  /** Parts below zero, the same name twice, missing values, a repeated hour and a circle. */
  'hard rows': {
    ...all({
      hours: {
        data: [
          ...week.slice(0, 27),
          { day: 'Tue', hour: '02:00', signIns: 90 },
          { day: 'Tue', hour: '03:00', signIns: -4 },
          { day: 'Tue', hour: '04:00', signIns: null },
        ],
      },
      cohort: {
        data: [...returns.slice(0, 9), { start: '18 May', week: 'Start', active: -0.2 }],
      },
      days: {
        data: [
          ...signIns(9),
          { day: new Date(Date.UTC(2026, 5, 3)), signIns: -20 },
          { day: new Date(Date.UTC(2026, 5, 5)), signIns: null },
        ],
      },
      compare: {
        data: teamsOverTime.map((row, i) => ({
          ...row,
          team: i < 2 ? 'Support' : row.team,
          members: [42, 31, null, -12, 0][i] ?? null,
          yearBefore: [42, null, 4, -20, 3][i] ?? null,
        })),
      },
      rows: {
        data: [
          ...plans.slice(0, 2),
          { plan: 'Team', yearly: 100, monthly: -40, trial: null },
          { plan: 'Unknown', yearly: null, monthly: null, trial: null },
        ],
      },
    }),
    radar: () => (
      <Radar
        title='Gaps'
        measures={['Speed', 'Uptime', 'Support', 'Price']}
        series={[
          { name: 'Team', values: [0.4, null, 1.4, 0.8] },
          { name: 'Company', values: [null, 0.5, null, -1] },
        ]}
      />
    ),
    flow: () => (
      <Flow
        title='A circle'
        links={[...ways, { from: 'Declined', to: 'Sent', value: 40 }, {
          from: 'Sent',
          to: 'Lost',
          value: 0,
        }]}
      />
    ),
    swarm: () => (
      <Swarm
        title='Few values'
        groups={[
          { name: 'One', values: [12] },
          { name: 'None', values: [] },
          { name: 'Below zero', values: [-8, NaN, 3, 3, 3] },
        ]}
      />
    ),
    /** One day long, reversed, without a day, without a value and below zero. */
    spans: () => (
      <Spans
        {...spans}
        data={[
          bills[0],
          { ...bills[0], due: bills[0].issued },
          { ...bills[1], issued: bills[1].due, due: bills[1].issued },
          { ...bills[2], due: new Date(NaN) },
          { ...bills[3], amount: null },
          { ...bills[3], amount: -40 },
          { ...bills[4], amount: 0 },
        ]}
      />
    ),
  },
  'zero rows': {
    ...all({
      hours: { data: week.map((row) => ({ ...row, signIns: 0 })) },
      cohort: { data: returns.map((row) => ({ ...row, active: 0 })) },
      days: { data: signIns(30).map((row) => ({ ...row, signIns: 0 })) },
      compare: { data: teamsOverTime.map((row) => ({ ...row, members: 0, yearBefore: 0 })) },
      rows: { data: plans.map(({ plan }) => ({ plan, yearly: 0, monthly: 0, trial: 0 })) },
    }),
    swarm: () => <Swarm title='Zeros' groups={[{ name: 'Zeros', values: [0, 0, 0] }]} />,
    spans: () => <Spans {...spans} data={bills.map((row) => ({ ...row, amount: 0 }))} />,
  },
  /** More rows than a column has room for, and one row alone. */
  'many rows': {
    ...all({
      compare: {
        data: Array.from({ length: 16 }, (_, i) => ({
          ...teamsOverTime[i % 5],
          team: `Team ${i + 1}`,
        })),
      },
      rows: { data: plans.slice(0, 1) },
      cohort: { data: returns.slice(0, 1) },
    }),
    spans: () => (
      <Spans
        {...spans}
        data={Array.from({ length: 24 }, (_, i) => ({
          customer: `Customer ${i + 1}`,
          issued: new Date(Date.UTC(2025, i, 5)),
          due: new Date(Date.UTC(2025, i + 1 + i % 3, 5)),
          amount: 400 + 370 * (i % 7),
        }))}
      />
    ),
    spansOne: () => <Spans {...spans} title='One invoice' data={bills.slice(3, 4)} />,
    one: () => <Compare {...compare} title='One' data={teamsOverTime.slice(0, 1)} form='slope' />,
    oneFall: () => (
      <Compare {...compare} title='One step' data={teamsOverTime.slice(0, 1)} form='waterfall' />
    ),
    twelve: () => (
      <Compare
        {...compare}
        title='Twelve'
        data={Array.from({ length: 12 }, (_, i) => ({
          ...teamsOverTime[i % 5],
          team: `Team ${i + 1}`,
        }))}
        form='columns'
      />
    ),
  },
  'row states': Object.fromEntries(
    STATES.flatMap((status) =>
      Object.entries(each({ status, title: status }))
        .map(([name, chart]) => [`${name} ${status}`, chart])
    ),
  ),
  'no rows': {
    hours: () => <Hours {...hours} data={[]} />,
    cohort: () => <Cohort {...cohort} data={[]} />,
    days: () => <Days {...days} data={[]} />,
    compare: () => <Compare {...compare} data={[]} />,
    rows: () => <Rows {...rows} data={[]} />,
    radar: () => <Radar {...radar} series={[]} />,
    flow: () => <Flow {...flow} links={[]} />,
    swarm: () => <Swarm {...swarm} groups={[]} />,
    spans: () => <Spans {...spans} data={[]} />,
  },
  'switch zone': {
    days() {
      const [ready, setReady] = useState(false);
      const [explicit, setExplicit] = useState(false);
      useEffect(() => setReady(true), []);
      return (
        <div>
          {ready && (
            <button type='button' onClick={() => setExplicit((value) => !value)}>
              Toggle time zone
            </button>
          )}
          <Days
            title='Zone switch'
            data={[{ day: new Date('2026-06-01T22:00:00Z'), signIns: 120 }]}
            day='day'
            value='signIns'
            form='month'
            locale='en-GB'
            timeZone={explicit ? 'Pacific/Honolulu' : undefined}
          />
        </div>
      );
    },
  },
};
