// deno-lint-ignore-file jsx-key -- nothing renders this list, so its elements need no keys
/**
 * The types of the columns. `deno test` checks them: a `@ts-expect-error` without an error under it
 * is an error itself, so this file only compiles when every wrong column is refused.
 */
import { Between, Brush, Groups, Strip } from '../../src/axis/marks/mod.ts';
import { createChart } from '../../src/axis/create-chart.ts';
import { createMark } from '../../src/axis/create-mark.ts';
import type { ChartContent } from '../../src/domain/content.ts';
import type { ChartSettings, FormOf } from '../../src/domain/questions.ts';
import { Flow } from '../../src/plots/flow.tsx';
import { Radar } from '../../src/plots/radar.tsx';
import { Scatter } from '../../src/plots/scatter.tsx';
import { Spans } from '../../src/plots/spans.tsx';
import { Swarm } from '../../src/plots/swarm.tsx';
import { Cohort } from '../../src/questions/cohort.tsx';
import { Compare } from '../../src/questions/compare.tsx';
import { Days } from '../../src/questions/days.tsx';
import { Funnel } from '../../src/questions/funnel.tsx';
import { Goal } from '../../src/questions/goal.tsx';
import { Hours } from '../../src/questions/hours.tsx';
import { OverTime } from '../../src/questions/over-time.tsx';
import { Ranking } from '../../src/questions/ranking.tsx';
import { Rows } from '../../src/questions/rows.tsx';
import { Share } from '../../src/questions/share.tsx';
import { Spread } from '../../src/questions/spread.tsx';
import { Trend } from '../../src/questions/trend.tsx';

interface Day {
  day: Date;
  /** A decimal number of a database, as text. */
  amount: `${number}`;
  invitations: number;
  answers: number | null;
  team: string;
  open: boolean;
  /** A column that the query does not fill yet. */
  later: null;
}

const data: Day[] = [];
const Sent = createChart<Day>();
const Release = createMark<{ at: Date }>('Release', () => null);
const root = { title: 'Invitations', data, x: 'day' } as const;
const rows = { title: 'Invitations', data, name: 'team', value: 'invitations' } as const;
const points = {
  ...rows,
  x: 'invitations',
  y: 'answers',
  xLabel: 'Sent',
  yLabel: 'Answered',
} as const;
const overTime = { ...root, y: 'invitations', label: 'Sent' } as const;

/** Never called. The compiler reads it. */
export const columns = (): ChartContent[] => [
  // A number, a number that can be missing, and a decimal number as text are values.
  <Sent.Line y='invitations' label='Sent' />,
  <Sent.Area y='answers' label='Answers' />,
  <Sent.Bar y='amount' label='Amount' before={{ y: 'invitations', label: 'Before' }} />,
  // @ts-expect-error The row has no such column.
  <Sent.Line y='invitation' label='Sent' />,
  // @ts-expect-error A name is not a value.
  <Sent.Line y='team' label='Team' />,
  // @ts-expect-error A moment is not a value.
  <Sent.Bar y='day' label='Day' />,
  // @ts-expect-error A yes or a no is not a value.
  <Sent.Bar y='open' label='Open' />,
  // @ts-expect-error A column without any value is not a value.
  <Sent.Bar y='later' label='Later' />,
  // @ts-expect-error The earlier value is a column too.
  <Sent.Bar y='amount' label='Amount' before={{ y: 'team', label: 'Before' }} />,
  // @ts-expect-error A series needs a name for the legend and for a screen reader.
  <Sent.Line y='invitations' />,
  // @ts-expect-error The sum of names does not exist.
  <Sent.Total y='team' label='Team' />,

  // The position is a moment, a number or a name.
  <Sent.Root {...root}>{null}</Sent.Root>,
  <Sent.Root {...root} x='team'>{null}</Sent.Root>,
  // @ts-expect-error A yes or a no is not a position.
  <Sent.Root {...root} x='open'>{null}</Sent.Root>,
  // @ts-expect-error The row has no such column.
  <Sent.Root {...root} x='date'>{null}</Sent.Root>,
  // @ts-expect-error A chart needs a title.
  <Sent.Root data={data} x='day'>{null}</Sent.Root>,
  // @ts-expect-error The rows have another type.
  <Sent.Root {...root} data={[{ day: new Date() }]}>{null}</Sent.Root>,

  <Between<Day> y='invitations' than='answers' />,
  // @ts-expect-error A name is not a value.
  <Between<Day> y='invitations' than='team' />,
  // @ts-expect-error A name is not a value.
  <Brush<Day> y='team' />,
  // @ts-expect-error The row has no such column.
  <Strip<Day> y='declined' label='Declined' />,
  // @ts-expect-error The row has no such column.
  <Groups<Day> by={(row) => row.week} />,
  // @ts-expect-error The mark needs its moment.
  <Release />,

  <OverTime {...overTime} before={{ y: 'answers', label: 'Answers' }} />,
  // @ts-expect-error A name is not a value.
  <OverTime {...overTime} y='team' />,
  // @ts-expect-error The row has no such column.
  <OverTime {...overTime} x='date' />,
  // @ts-expect-error The question has no such form.
  <OverTime {...overTime} form='pie' />,
  // @ts-expect-error A part is a column too.
  <OverTime {...overTime} parts={[{ y: 'team', label: 'Team' }]} />,
  // @ts-expect-error A spread takes the steps of bin().
  <Spread title='Time until an answer' data={[1, 2, 3]} label='Invitations' />,

  // A name is a column with text, and a value one with numbers. Both can be a function.
  <Share {...rows} />,
  <Share {...rows} name={(row) => `Team ${row.team}`} value={(row) => row.answers} />,
  <Ranking {...rows} value='amount' before='answers' sure='answers' />,
  <Funnel {...rows} value='answers' />,
  <Scatter {...points} y={(row) => row.answers} />,
  <Goal title='Seats' value='12.50' goal={20} pace={[4, null]} />,
  <Trend values={[1, null, '2.5']} />,
  // @ts-expect-error A moment is not a name.
  <Share {...rows} name='day' />,
  // @ts-expect-error A name is not a value.
  <Share {...rows} value='team' />,
  // @ts-expect-error The row has no such column.
  <Share {...rows} value='members' />,
  // @ts-expect-error The function returns a name.
  <Share {...rows} value={(row) => row.team} />,
  // @ts-expect-error The question has no such form.
  <Share {...rows} form='pie' />,
  <Share {...rows} tone={(row) => row.team === 'Support' ? 1 : 'quiet'} />,
  // @ts-expect-error The theme has eight colors.
  <Share {...rows} tone={() => 9} />,
  // @ts-expect-error A yes or a no is not a value.
  <Ranking {...rows} value='open' />,
  // @ts-expect-error A name is not an earlier value.
  <Ranking {...rows} before='team' />,
  // @ts-expect-error The history is a list of values.
  <Ranking {...rows} history={(row) => row.invitations} />,
  // @ts-expect-error A value is not a name.
  <Funnel {...rows} name='invitations' />,
  // @ts-expect-error The rows have another type.
  <Funnel {...rows} data={[{ team: 'Support' }]} />,
  // @ts-expect-error A name is not a value.
  <Scatter {...points} x='team' />,
  // @ts-expect-error Both axes need a name.
  <Scatter {...rows} x='invitations' y='answers' />,
  // @ts-expect-error A text that is no number is not a value.
  <Goal title='Seats' value='many' goal={20} />,
  // @ts-expect-error A goal needs its value.
  <Goal title='Seats' goal={20} />,
  // @ts-expect-error A yes or a no is not a value.
  <Trend values={[true]} />,

  // A matrix has two names, a calendar a moment, and a comparison two values.
  <Hours {...rows} row='team' column={(row) => row.team} />,
  <Cohort {...rows} row='team' column='team' value='amount' />,
  <Days {...rows} day='day' focus={(row) => row.team === 'Support'} />,
  <Days {...rows} day={(row) => new Date(row.team)} />,
  <Compare {...rows} before='answers' />,
  <Rows {...rows} parts={[{ value: 'answers', label: 'Answers' }]} />,
  <Radar title='Quality' measures={['Speed']} series={[{ name: 'Now', values: [null] }]} />,
  <Flow title='Ways' links={[{ from: 'a', to: 'b', value: 1 }]} />,
  <Swarm title='Times' groups={[{ name: 'Now', values: [1] }]} />,
  <Spans {...rows} start='day' end={(row) => row.day} now={new Date(0)} detail='team' />,
  // @ts-expect-error A moment is not a name.
  <Hours {...rows} row='day' column='team' />,
  // @ts-expect-error A value is not a name.
  <Cohort {...rows} row='team' column='invitations' />,
  // @ts-expect-error The question has no such form.
  <Cohort {...rows} row='team' column='team' form='clock' />,
  // @ts-expect-error A name is not a day.
  <Days {...rows} day='team' />,
  // @ts-expect-error The function returns a text.
  <Days {...rows} day={(row) => row.team} />,
  // @ts-expect-error A comparison needs the earlier value.
  <Compare {...rows} />,
  // @ts-expect-error A moment is not a value.
  <Compare {...rows} before='day' />,
  // @ts-expect-error A name is not a part.
  <Rows {...rows} parts={[{ value: 'team', label: 'Team' }]} />,
  // @ts-expect-error A theme has eight colors.
  <Flow title='Ways' links={[]} tone={() => 9} />,
  // @ts-expect-error A text is not a value.
  <Radar title='Quality' measures={['Speed']} series={[{ name: 'Now', values: ['1'] }]} />,
  // @ts-expect-error A name is not a day.
  <Spans {...rows} start='day' end='team' />,
  // @ts-expect-error A row needs its last day.
  <Spans {...rows} start='day' />,
  // @ts-expect-error A theme has eight colors.
  <Spans {...rows} start='day' end='day' tone={() => 9} />,
  // @ts-expect-error A single value is not a missing one.
  <Swarm title='Times' groups={[{ name: 'Now', values: [null] }]} />,
];

/** A form and a setting are names that the package knows. */
export const forms: FormOf<'spread'>[] = ['bars', 'curve', 'mirror', 'bands', 'dots'];
// @ts-expect-error The setting has no such value.
export const marks: ChartSettings = { marks: 'shiny' };
// @ts-expect-error The question has no such form.
export const form: ChartSettings = { forms: { time: 'dots' } };

Deno.test('wrong columns, forms and settings do not compile', () => {});
