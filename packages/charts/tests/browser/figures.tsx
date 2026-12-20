import { Funnel, type FunnelProps } from '@netscript/charts/funnel';
import { Goal, type GoalProps } from '@netscript/charts/goal';
import { CHART_QUESTIONS, type FormOf } from '@netscript/charts/questions';
import { Ranking, type RankingProps } from '@netscript/charts/ranking';
import { Scatter, type ScatterProps } from '@netscript/charts/scatter';
import { Share, type ShareProps } from '@netscript/charts/share';
import { Trend } from '@netscript/charts/trend';
import type { VNode } from 'preact';
import {
  type Benchmark,
  benchmarks,
  many,
  type Part,
  sources,
  steps,
  type Team,
  teamsOverTime,
} from './data.ts';

const part = { name: 'name', value: 'count' } as const;
const share: ShareProps<Part> = {
  title: 'Members by source',
  description: 'Since January',
  data: sources,
  unit: 'members',
  href: (row) => `/sources/${row.name}`,
  ...part,
};
const goal: GoalProps = {
  title: 'Invitations this week',
  value: 86,
  goal: 120,
  pace: [14, 31, 55, 86, null, null, null],
};
const ranking: RankingProps<Team> = {
  title: 'Members by team',
  data: teamsOverTime,
  name: 'team',
  value: 'members',
  before: 'yearBefore',
  history: (row) => row.months,
  labels: ['Last year', 'This year'],
  focus: (row) => row.team === 'Support' ? 1 : row.team === 'Sales' ? 2 : undefined,
  href: (row) => `/teams/${row.team}`,
};
const funnel: FunnelProps<Part> = { title: 'From invitation to member', data: steps, ...part };
const scatter: ScatterProps<Benchmark> = {
  title: 'Time and memory',
  description: 'Benchmarks of Acme',
  data: benchmarks,
  name: 'name',
  x: 'milliseconds',
  y: 'megabytes',
  xLabel: 'Time in ms',
  yLabel: 'Memory in MB',
};
const logarithmic: Partial<ScatterProps<Benchmark>> = {
  scale: 'log',
  focus: (row) => row.ours ? 1 : undefined,
  sign: (row) => row.ours ? 'circle' : 'square',
  ratios: [{ value: 1, label: '1 MB per ms' }, { value: 10, label: '10 MB per ms' }],
  href: (row) => `/benchmarks/${row.name}`,
};

/** A number with its trend, as it stands in a table. */
const trends = (form: FormOf<'trend'>) => () => (
  <p class='metric' data-form={form}>
    <span>{form}</span>
    <Trend
      values={[12, 15, 11, 18, 21, 19, 26, 24]}
      before={[10, 12, 12, 13, 15, 14, 18, 17]}
      form={form}
      tone={1}
      label={`Invitations, ${form}`}
    />
    <b>24</b>
  </p>
);

const forms = <Name extends string>(names: readonly Name[], chart: (name: Name) => () => VNode) =>
  Object.fromEntries(names.map((name) => [name, chart(name)]));

const shares = (props: ShareProps<Part>) => (form: FormOf<'share'>) => () => (
  <Share {...props} form={form} title={`${props.title}, ${form}`} />
);
const goals = (props: GoalProps) => (form: FormOf<'goal'>) => () => (
  <Goal {...props} form={form} title={`${props.title}, ${form}`} />
);
const rankings = (props: RankingProps<Team>) => (form: FormOf<'ranking'>) => () => (
  <Ranking {...props} form={form} title={`${props.title}, ${form}`} />
);
const funnels = (props: FunnelProps<Part>) => (form: FormOf<'funnel'>) => () => (
  <Funnel {...props} form={form} title={`${props.title}, ${form}`} />
);

/** Every form of one set of data, under a name for each question. */
const all = (more: {
  readonly share?: Partial<ShareProps<Part>>;
  readonly goal?: Partial<GoalProps>;
  readonly ranking?: Partial<RankingProps<Team>>;
  readonly funnel?: Partial<FunnelProps<Part>>;
}): Readonly<Record<string, () => VNode>> =>
  Object.fromEntries(
    Object.entries({
      share: more.share && forms(CHART_QUESTIONS.share, shares({ ...share, ...more.share })),
      goal: more.goal && forms(CHART_QUESTIONS.goal, goals({ ...goal, ...more.goal })),
      ranking: more.ranking &&
        forms(CHART_QUESTIONS.ranking, rankings({ ...ranking, ...more.ranking })),
      funnel: more.funnel && forms(CHART_QUESTIONS.funnel, funnels({ ...funnel, ...more.funnel })),
    }).flatMap(([question, charts]) =>
      Object.entries(charts ?? {}).map(([form, chart]) => [`${question} ${form}`, chart])
    ),
  );

const LONG = 'The members of the engineering department at Acme';
const teams = teamsOverTime;
/** The same question in each state. The titles have one length, so the heights are equal. */
const STATES = ['ready', 'loading', 'empty', 'unavailable', 'partial'] as const;

/** The pages with the charts that have no time axis. */
export const FIGURES: Readonly<Record<string, Readonly<Record<string, () => VNode>>>> = {
  /** The theme chooses the forms. */
  figures: {
    trend: () => (
      <p class='metric'>
        <Trend values={[12, 15, 11, 18, 21, 19, 26, 24]} label='Invitations' />
      </p>
    ),
    share: () => <Share {...share} />,
    goal: () => <Goal {...goal} />,
    ranking: () => <Ranking {...ranking} />,
    funnel: () => <Funnel {...funnel} />,
    scatter: () => <Scatter {...scatter} {...logarithmic} />,
  },
  trend: {
    ...forms(CHART_QUESTIONS.trend, trends),
    gaps: () => <Trend values={[3, null, 5, -2, null, 4]} form='bars' label='With gaps' />,
    gapsLine: () => <Trend values={[3, null, 5, -2, null, 4]} form='line' label='Line, gaps' />,
    one: () => <Trend values={[3]} form='line' label='One value' />,
    noValue: () => <Trend values={[]} form='line' label='No value' />,
  },
  share: forms(CHART_QUESTIONS.share, shares(share)),
  goal: forms(CHART_QUESTIONS.goal, goals(goal)),
  ranking: {
    ...forms(CHART_QUESTIONS.ranking, rankings(ranking)),
    sure: () => (
      <Ranking
        {...ranking}
        title='Paid amounts'
        before={undefined}
        focus={undefined}
        sure='yearBefore'
        keys={['Billed', 'Paid']}
        replay='Replay'
        form='bars'
      />
    ),
    sureUnits: () => (
      <Ranking
        {...ranking}
        title='Paid amounts in units'
        focus={undefined}
        sure='yearBefore'
        keys={['Billed', 'Paid']}
        form='units'
      />
    ),
  },
  funnel: forms(CHART_QUESTIONS.funnel, funnels(funnel)),
  scatter: {
    linear: () => <Scatter {...scatter} title='Linear' />,
    log: () => <Scatter {...scatter} {...logarithmic} title='Logarithmic' />,
    many: () => (
      <Scatter
        {...scatter}
        {...logarithmic}
        title='Many'
        data={many(900)}
      />
    ),
    one: () => <Scatter {...scatter} title='One point' data={benchmarks.slice(0, 1)} />,
    gaps: () => (
      <Scatter
        {...scatter}
        title='Without a place'
        data={[...benchmarks, { name: 'No value', milliseconds: NaN, megabytes: 3, ours: false }]}
      />
    ),
  },
  'long figures': all({
    share: {
      title: `${LONG} and where they came from`,
      unit: `members of ${LONG}`,
      data: sources.map((row) => ({
        ...row,
        name: `${LONG} with ${row.name}`,
        count: Number(row.count) * 1e7,
      })),
    },
    goal: {
      title: `${LONG} and their invitations`,
      value: 86_000_000,
      goal: 120_000_000,
      pace: [2e7, 5e7, 8.6e7, null],
    },
    ranking: {
      title: `${LONG} and their teams`,
      data: teams.map((row) => ({
        ...row,
        team: `${LONG} in ${row.team}`,
        members: Number(row.members) * 1e7,
        yearBefore: Number(row.yearBefore) * 1e7,
      })),
      labels: ['In the year before', 'In this year'],
    },
    funnel: {
      title: `${LONG} and their way`,
      data: steps.map((row) => ({
        ...row,
        name: `${row.name} by ${LONG}`,
        count: Number(row.count) * 1e5,
      })),
    },
  }),
  /** Parts below zero, the same name twice, missing values and zeros. */
  'hard figures': {
    ...all({
      share: {
        title: 'Below zero',
        data: [...sources, { name: 'Refunds', count: -20 }, { name: 'Unknown', count: null }],
      },
      goal: { title: 'Over the goal', value: 150, pace: [40, 90, 150] },
      ranking: {
        title: 'Two with one name',
        data: teams.map((row, i) => ({
          ...row,
          team: i < 2 ? 'Support' : row.team,
          members: [42, 31, null, -12, 0][i] ?? null,
          yearBefore: [42, null, 4, -20, 3][i] ?? null,
        })),
      },
      funnel: {
        title: 'More and none',
        data: [40, 60, null, 10, 0].map((count, i) => ({ name: `Step ${i + 1}`, count })),
      },
    }),
    goalHighMaxRuler: () => (
      <Goal title='High max, ruler' value={80} goal={100} max={10_000} form='ruler' />
    ),
    goalHighMaxDial: () => (
      <Goal title='High max, dial' value={80} goal={100} max={10_000} form='dial' />
    ),
  },
  'zero figures': all({
    share: { title: 'Nothing', data: sources.map((row) => ({ ...row, count: 0 })) },
    goal: { title: 'Nothing', value: 0, pace: [0, null] },
    ranking: { title: 'Nothing', data: teams.map((row) => ({ ...row, members: 0 })) },
    funnel: { title: 'Nothing', data: steps.map((row) => ({ ...row, count: 0 })) },
  }),
  /** Twelve parts and rows, more than the theme has colors. */
  'many figures': all({
    share: {
      title: 'Twelve',
      data: Array.from({ length: 12 }, (_, i) => ({ name: `Part ${i + 1}`, count: 60 - 5 * i })),
    },
    ranking: {
      title: 'Twelve',
      data: Array.from({ length: 12 }, (_, i) => ({ ...teams[i % 5], members: 60 - 5 * i })),
    },
  }),
  'figure states': Object.fromEntries(
    STATES.flatMap((status) => {
      const title = status;
      const state = { status, title } as const;
      const none = status === 'empty';
      return [
        [`share ${status}`, () => <Share {...share} {...state} />],
        [`goal ${status}`, () => <Goal {...goal} {...state} value={none ? null : 86} />],
        [`ranking ${status}`, () => <Ranking {...ranking} {...state} />],
        [`funnel ${status}`, () => <Funnel {...funnel} {...state} />],
        [`scatter ${status}`, () => <Scatter {...scatter} {...state} />],
      ];
    }),
  ),
  'no figures': {
    share: () => <Share {...share} data={[]} />,
    goal: () => <Goal {...goal} value={null} />,
    ranking: () => <Ranking {...ranking} data={[]} />,
    funnel: () => <Funnel {...funnel} data={[]} />,
    scatter: () => <Scatter {...scatter} data={[]} />,
  },
};
