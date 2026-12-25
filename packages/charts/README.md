# @netscript/charts

[![JSR](https://jsr.io/badges/@netscript/charts)](https://jsr.io/@netscript/charts)
[![CI](https://github.com/rickylabs/netscript/actions/workflows/ci.yml/badge.svg)](https://github.com/rickylabs/netscript/actions/workflows/ci.yml)
[![Docs](https://img.shields.io/badge/docs-rickylabs.github.io-blue)](https://rickylabs.github.io/netscript/)

**Charts for NetScript apps. The server sends a finished chart as HTML, CSS computes every position,
and the theme of the app chooses the form.**

A chart in a page needs no script. In an island, it also reads values under the pointer, hides
series, zooms and follows live data. `@netscript/charts` is an Archetype 4 Public DSL package: its
definitions are Preact components.

## Install

```bash
deno add jsr:@netscript/charts
```

The package brings its stylesheets. `createNetScriptVitePlugin()` from `@netscript/fresh/vite` turns
them into CSS when it builds the app, which needs `islandSpecifiers` or `unifiedRuntime`. The
`vite.config.ts` of a generated app has both. In another app, add the plugin with one of them:

```ts
// vite.config.ts
import { createNetScriptVitePlugin } from '@netscript/fresh/vite';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [createNetScriptVitePlugin({ islandSpecifiers: [] })],
});
```

Without this plugin, the charts have no styles.

## Quick example

`OverTime` takes the rows, the column with the dates and the column with the values. The compiler
rejects a column that the rows do not have, or that holds no numbers. The styles need the Vite
plugin from [Install](#install).

```tsx
import { OverTime } from '@netscript/charts/over-time';

interface Day {
  day: Date;
  invitations: number;
  yearBefore: number | null;
}

export function Invitations({ days }: { days: Day[] }) {
  return (
    <OverTime
      title='Invitations'
      data={days}
      x='day'
      y='invitations'
      label='Sent'
      before={{ y: 'yearBefore', label: 'Year before' }}
      goal={{ value: 40, label: 'Goal 40' }}
    />
  );
}
```

`against` takes a measure that goes the other way, such as the members who left. Its values are zero
or below, and it is drawn like the first measure:

```tsx
import { OverTime } from '@netscript/charts/over-time';

interface Week {
  week: Date;
  joined: number;
  left: number;
}

export const Members = ({ weeks }: { weeks: Week[] }) => (
  <OverTime
    title='Members'
    data={weeks}
    x='week'
    y='joined'
    label='Joined'
    against={{ y: 'left', label: 'Left', tone: 3 }}
  />
);
```

`Spread` shows how values are distributed. `bin` counts them in steps:

```tsx
import { bin, Spread } from '@netscript/charts/spread';

export function Answers({ hours }: { hours: number[] }) {
  return <Spread title='Time until an answer' data={bin(hours, 4, 48)} label='Invitations' />;
}
```

The steps can also come from a query, and they can have different widths. A bar is as wide as its
step, and its height is the number of values in it.

## Charts without a time axis

`Share`, `Ranking` and `Funnel` take rows, a column with names and a column with numbers. `name` and
`value` also accept a function.

```tsx
import { Funnel } from '@netscript/charts/funnel';
import { Ranking } from '@netscript/charts/ranking';
import { Share } from '@netscript/charts/share';

interface Source {
  source: string;
  members: number;
}
interface Team {
  team: string;
  members: number;
  lastYear: number;
}
interface Step {
  step: string;
  people: number;
}

export function Members(props: { sources: Source[]; teams: Team[]; steps: Step[] }) {
  return (
    <>
      <Share
        title='Members by source'
        data={props.sources}
        name='source'
        value='members'
        unit='members'
        href={({ source }) => `/members?source=${encodeURIComponent(source)}`}
      />
      <Ranking
        title='Members by team'
        data={props.teams}
        name='team'
        value={(team) => team.members}
        before='lastYear'
        labels={['Last year', 'This year']}
      />
      <Funnel title='From invitation to member' data={props.steps} name='step' value='people' />
    </>
  );
}
```

The colors of `Share` follow the order of the rows. `tone` gives a part its own color, so that a
category keeps it when another one becomes the largest:

```tsx
import { Share } from '@netscript/charts/share';

const TONES = { Software: 1, Travel: 2, Office: 3 } as const;

export function Spending({ rows }: { rows: { category: keyof typeof TONES; amount: number }[] }) {
  return (
    <Share
      title='Spending by category'
      data={rows}
      name='category'
      value='amount'
      tone={(row) => TONES[row.category]}
    />
  );
}
```

The heading of `Share` shows the total, except in the forms `ring` and `arc`, which have it in the
middle. `figure` puts another value there, and `figure={false}` leaves the heading without one.

`Goal` shows one value against its goal. `Trend` is a small drawing beside a number, and it has no
heading and no table:

```tsx
import { Goal } from '@netscript/charts/goal';
import { Trend } from '@netscript/charts/trend';

export function Invitations({ totals }: { totals: (number | null)[] }) {
  return (
    <>
      <Goal title='Invitations this week' value={86} goal={120} pace={totals} form='pace' />
      <p>
        24 new members <Trend values={[14, 17, 13, 20, 22, 24]} />
      </p>
    </>
  );
}
```

`pace` holds the total after each step until the goal is due, with `null` for the steps ahead. The
form `pace` draws these totals against a line that reaches the goal in equal steps.

## Hours, days and groups that come back

`Hours` and `Cohort` take one row for each value, with the name of its row and the name of its
column. `Days` takes a column with dates, and `timeZone` decides on which day a date falls.

```tsx
import { Cohort } from '@netscript/charts/cohort';
import { Days } from '@netscript/charts/days';
import { Hours } from '@netscript/charts/hours';

interface Hour {
  day: string;
  hour: string;
  signIns: number;
}
interface Day {
  day: Date;
  signIns: number;
}
interface Return {
  start: string;
  week: string;
  active: number;
}

export function Activity(props: { hours: Hour[]; days: Day[]; returns: Return[] }) {
  return (
    <>
      <Hours title='Sign-ins by hour' data={props.hours} row='day' column='hour' value='signIns' />
      <Days
        title='Sign-ins by day'
        data={props.days}
        day='day'
        value='signIns'
        timeZone='Europe/Zurich'
      />
      <Cohort
        title='Members who come back'
        data={props.returns}
        row='start'
        column='week'
        value='active'
        format={{ style: 'percent' }}
      />
    </>
  );
}
```

The strongest color has the highest value. `from` sets the value with the lightest color, and it is
zero without this property. `Cohort` writes the number into each cell, and `values={false}` leaves
it out. `Hours` has its numbers in the table below, and `values` writes them into the cells.

<a id="two-moments-and-parts-of-a-row"></a>

## Compare rows over time or by part

`Compare` shows each row at two moments. `Rows` divides the bar of each row into parts:

```tsx
import { Compare } from '@netscript/charts/compare';
import { Rows } from '@netscript/charts/rows';

interface Team {
  team: string;
  members: number;
  lastYear: number;
}
interface Route {
  route: string;
  p50: number;
  p90: number;
  p99: number;
}

export function Overview(props: { teams: Team[]; routes: Route[] }) {
  return (
    <>
      <Compare
        title='Members by team'
        data={props.teams}
        name='team'
        value='members'
        before='lastYear'
        labels={['Last year', 'This year']}
      />
      <Rows
        title='Time to answer by route'
        description='Milliseconds'
        data={props.routes}
        name='route'
        parts={[
          { value: 'p50', label: 'p50' },
          { value: 'p90', label: 'p90' },
          { value: 'p99', label: 'p99' },
        ]}
        form='steps'
        scale='log'
      />
    </>
  );
}
```

In the forms `stack` and `share`, the parts of a row add up. In the form `steps`, each value is the
end of its part, so the values of a row go from the lowest to the highest.

<a id="two-measures-of-many-things"></a>

## Plot one measure against another

`Scatter` draws one point for each row. `scale='log'` gives each power of ten the same room, and a
line in `ratios` joins the places where `y` is `x` times a value:

```tsx
import { Scatter } from '@netscript/charts/scatter';

interface Benchmark {
  name: string;
  milliseconds: number;
  megabytes: number;
}

export function Benchmarks({ rows }: { rows: Benchmark[] }) {
  return (
    <Scatter
      title='Time and memory'
      data={rows}
      name='name'
      x='milliseconds'
      y='megabytes'
      xLabel='Time in ms'
      yLabel='Memory in MB'
      scale='log'
      ratios={[{ value: 1, label: '1 MB per ms' }]}
    />
  );
}
```

A name stands beside its point when it has room there in a narrow, a middle and a wide chart. In an
island, the pointer, a finger and the arrow keys read every point. The table below the chart has all
of them without a script.

## Profiles, ways and single values

`Radar`, `Flow` and `Swarm` take lists of their own in place of rows and columns:

```tsx
import { Flow, type FlowLink } from '@netscript/charts/flow';
import { Radar } from '@netscript/charts/radar';
import { Swarm } from '@netscript/charts/swarm';

export function Service(props: { invitations: FlowLink[]; stable: number[]; next: number[] }) {
  return (
    <>
      <Radar
        title='Service quality'
        measures={['Speed', 'Uptime', 'Support', 'Docs', 'Price']}
        series={[
          { name: 'This year', values: [0.9, 0.98, 0.7, 0.8, 0.6] },
          { name: 'Last year', values: [0.6, 0.95, 0.5, 0.4, 0.7], tone: 'quiet' },
        ]}
      />
      <Flow
        title='What happens to invitations'
        links={props.invitations}
        tone={(name) => name === 'Joined' ? 1 : undefined}
      />
      <Swarm
        title='Time to answer'
        groups={[
          { name: 'Stable', values: props.stable, tone: 'quiet' },
          { name: 'Next', values: props.next },
        ]}
      />
    </>
  );
}
```

The values of `Radar` go from 0 in the middle to 1 at the rim, and `text` of a series replaces the
percentages beside the measures. A link of `Flow` has a `from`, a `to` and a `value`. `Swarm` draws
a dot for each value and a line at the median of each group.

<a id="things-with-a-start-and-an-end"></a>

## Show durations on a time axis

`Spans` shows how long each row runs, until when, and how large it is. It suits open invoices,
loans, orders and contracts:

```tsx
import { Spans } from '@netscript/charts/spans';

interface Invoice {
  customer: string;
  issued: Date;
  due: Date;
  balance: number;
  path: string;
}

export function OpenInvoices(props: { invoices: Invoice[]; today: Date }) {
  return (
    <Spans
      title='Open invoices'
      data={props.invoices}
      name='customer'
      start='issued'
      end='due'
      value='balance'
      now={props.today}
      detail={(row) => row.due < props.today ? 'late' : 'on time'}
      href={(row) => row.path}
      format={{ style: 'currency', currency: 'EUR' }}
    />
  );
}
```

A drop grows from the first day of a row to its last one, and the area of its round end is the
value. `now` draws a line through all rows. A row that ended before that day is late: it has the
color of an error, and a hatched stretch leads from its end to the line. A screen reader reads both
days, and the text `late` in `messages` after the days of a late row. The server and the browser
need the same `now`, so pass it from the page and do not read the clock in the component.

## Labels

A label never stands on the data. The chart names its highest value above the bar or the line. When
something else in the chart is higher, the label stands above the plot, with a thin line down to the
value. `rest='last'` names the last value instead. The label of a goal and of any other line at a
value stands in the legend. While a reader looks at another value, the first label steps back.

## Settings for all charts

`ChartProvider` stands once in the app shell. It gives every chart the settings of the theme, the
language and the time zone.

```tsx
import { ChartProvider, type ChartSettings } from '@netscript/charts';
import type { ComponentChildren } from 'preact';

const charts: ChartSettings = {
  marks: 'ticks',
  readout: 'dark',
  forms: { time: 'bars', spread: 'curve' },
};

export function Shell({ children }: { children: ComponentChildren }) {
  return (
    <ChartProvider settings={charts} locale='de-CH' timeZone='Europe/Zurich'>
      {children}
    </ChartProvider>
  );
}
```

| Setting     | Values, the first one is the default               | Changes                                                     |
| ----------- | -------------------------------------------------- | ----------------------------------------------------------- |
| `marks`     | `solid` `soft` `ticks` `squares` `hatch` `outline` | The fill of bars, areas and bands                           |
| `axis`      | `left` `right` `inside` `none`                     | The place of the labels of the value axis                   |
| `grid`      | `lines` `dashed` `dots` `none`                     | The lines behind the marks                                  |
| `readout`   | `card` `dark` `flag` `note` `cross`                | The box with the value under the pointer                    |
| `curve`     | `smooth` `straight` `step`                         | How a line connects its points, and the edge of a band      |
| `highlight` | `none` `peak`                                      | `peak` keeps only the highest bar strong in the form `bars` |
| `forms`     | One form for each question, such as `time`         | The form of the charts without `form`                       |

A chart uses the first value that it finds: its own property, the nearest `ChartScope`, the
provider, the default of the package. A name that the package does not know counts as missing. The
forms `weeks`, `pills` and `level` always keep the highest bar strong, with any `highlight`.

`suggest` names the form that suits the data of one chart. It applies when the theme has no form for
the question, so the chart still changes with the theme. `form` keeps one form in every theme.

```tsx
import { Share } from '@netscript/charts/share';

export const Plans = (props: { plans: { plan: string; seats: number }[] }) => (
  <Share title='Seats by plan' data={props.plans} name='plan' value='seats' suggest='bubbles' />
);
```

`Flow` and `Spans` have one form. They follow the theme with `marks` and `curve`.

### Islands and deferred parts

The script of an island cannot read the Preact context of the page. `ChartProvider` therefore writes
`curve`, `highlight`, `forms`, the language, the time zone and the texts into the page as JSON, and
charts in islands read them there.

A deferred part from `definePartial()` is rendered without the app shell. Its charts get the
settings on the server from a `ChartScope` with the same values. Without it, the server draws the
default form, the island changes it after it loads, and the browser console names the cause in
development.

```tsx
import { ChartScope, type ChartSettings } from '@netscript/charts';
import type { ComponentChildren } from 'preact';

export function DeferredCharts(props: { charts: ChartSettings; children: ComponentChildren }) {
  return <ChartScope settings={props.charts}>{props.children}</ChartScope>;
}
```

## Forms

| Component  | Forms                                                                                     |
| ---------- | ----------------------------------------------------------------------------------------- |
| `OverTime` | `area` `pair` `line` `bars` `slim` `diff` `stack` `brush` `weeks` `pills` `limit` `level` |
| `Hours`    | `cells` `dots` `waves` `profile` `sheet` `clock`                                          |
| `Days`     | `month` `strip`                                                                           |
| `Cohort`   | `cells` `dots` `lines` `bars` `table` `units`                                             |
| `Compare`  | `range` `pairs` `bars` `columns` `waterfall` `slope` `change`                             |
| `Rows`     | `stack` `share` `steps`                                                                   |
| `Spread`   | `bars` `dots` `curve` `bands` `mirror`                                                    |
| `Trend`    | `fit` `line` `bars` `area` `ruler` `meter` `none`                                         |
| `Share`    | `ring` `arc` `bar` `thin` `blocks` `waffle` `columns` `bubbles` `map`                     |
| `Goal`     | `arc` `ring` `bar` `ruler` `waffle` `dial` `figure` `pace`                                |
| `Ranking`  | `bars` `line` `range` `bump` `trends` `table` `numbers` `units` `rings`                   |
| `Funnel`   | `steps` `flow` `bars` `center` `lost` `rings`                                             |

`Scatter`, `Radar`, `Flow`, `Swarm` and `Spans` have one form each. `fit` leaves the choice to the
theme, then to `suggest`, then to `line`.

Some forms need a property. When the theme names such a form and the chart lacks the property, the
chart takes the form in `suggest`. Without `suggest`, or when the chart itself names the form, it
draws another one:

| Component  | Form             | Needs     | Form without it |
| ---------- | ---------------- | --------- | --------------- |
| `OverTime` | `diff`           | `before`  | `area`          |
| `OverTime` | `limit`          | `goal`    | `area`          |
| `OverTime` | `level`          | `goal`    | `bars`          |
| `OverTime` | `stack`          | `parts`   | `bars`          |
| `OverTime` | `weeks`          | `groups`  | `bars`          |
| `Goal`     | `pace`           | `pace`    | `arc`           |
| `Ranking`  | `range`, `table` | `before`  | `bars`          |
| `Ranking`  | `bump`, `trends` | `history` | `bars`          |

With `against`, `pair`, `diff` and `limit` become `area`, and `stack`, `weeks` and `level` become
`bars`.

## Charts from marks

`createChart` returns the parts of a chart for one type of row: `Root`, `Area`, `Line`, `Bar`,
`Stack`, `Group`, `Rule`, `Note`, `Total` and `Readout`. `OverTime` and `Spread` are made of the
same parts.

```tsx
import { createChart, createMark } from '@netscript/charts';
import { Brush } from '@netscript/charts/marks';

interface Day {
  day: Date;
  invitations: number;
  yearBefore: number;
}

const Sent = createChart<Day>();

// A mark of the app. `chart.place()` returns its style, so it follows every change of the axes.
const Release = createMark<{ at: Date; name: string }>(
  'release',
  ({ chart, at, name }) => <span style={chart.place(at)}>{name}</span>,
);

export default function InvitationsIsland({ days }: { days: Day[] }) {
  return (
    <Sent.Root data={days} x='day' title='Invitations' timeZone='Europe/Zurich'>
      <Sent.Total y='invitations' versus='yearBefore' label='on the year before' />
      <Sent.Area y='invitations' label='This year' />
      <Sent.Line y='yearBefore' label='Year before' tone='quiet' dash />
      <Sent.Rule y={40} label='Goal 40' />
      <Release at={new Date('2026-05-12')} name='New form' />
      <Brush<Day> y='invitations' />
    </Sent.Root>
  );
}
```

A mark from `./marks` takes the type of the row in front of its properties, as in `<Brush<Day> …>`.
Without it, the compiler cannot check the column.

| Mark from `./marks` | Draws                                                                    |
| ------------------- | ------------------------------------------------------------------------ |
| `Between`           | The area between two lines, with another fill where the second is higher |
| `Groups`            | A bracket with a name under the rows of a week, a month or a team        |
| `Strip`             | A row of small bars under the chart, for a second measure                |
| `Brush`             | An overview of all rows with two handles for the visible part            |

`Between` takes a `label`. The gap then has a hatched key in the legend, for example
`label='Not paid yet'`.

`live={60_000}` on `Root` or `OverTime` keeps the last minute in view. The window stops while a
reader looks at a value or has pressed Pause. Charts that get the same `link` from `useChartLink()`
mark the same position.

## Reading a value

| Input    | Read                  | Pin                         | Compare                   | Release                 |
| -------- | --------------------- | --------------------------- | ------------------------- | ----------------------- |
| Pointer  | Point at a position   | Click                       | Point at another position | Click outside the chart |
| Touch    | Tap a position        | Tap the same position again | Tap another position      | Tap outside the chart   |
| Keyboard | Arrow keys, Home, End | Enter or Space              | Arrow keys                | Escape                  |

A click on the pinned position releases the pin too. A pointer within the width of a bar reads this
bar, also when the bars have different widths. Between two bars, it reads the nearest one.

The readout never covers the position that it describes. In a chart from 480 px wide, it stands
beside the position and shortens a long name. In a narrower chart, it stands above the plot, in the
place of the legend. The legend and the table have every name in full. The readout has every digit
of a number, and the change of a long number stands below it.

The readout and the text for screen readers contain the same values. The table below the chart has
everything that the chart draws, also the total of each stack, the totals of `Groups` and the
measure of `Strip`.

## Data

- The horizontal column holds `Date`, `number` or `string`. A `string` is a name, and names keep the
  order of the rows. Rows with dates or numbers are sorted.
- The other columns hold a `number`, a decimal number as text such as `'1049.90'`, or `null`. Text
  keeps its digits in the readout and the table. Sums and changes are computed as `number`.
- `null` is a gap: the line stops, a bar is left out, and the readout shows a dash. `NaN`,
  `Infinity` and other text are gaps too, with a warning in development. A value between two gaps is
  a dot.
- `timeZone` decides where a day, a week and a month start. The default is `UTC`.
- A name that `Intl` does not know as a time zone throws its `RangeError`.
- When two rows have the same position, the last one applies, with a warning in development.
- `xTo` of `Root` names a column with the end of each row. Bars then have the width of their part of
  the axis.
- `units` of `Bar` draws dots in place of bars. When a count is not a multiple of `units`, the last
  dot is cut to the part that is left. A series with a negative value has bars, with a warning in
  development.
- The name and the total of a group in `Groups` cover its rows in view. A group without any value
  has no total, and a dash in the table.
- `scale='log'` leaves out zero and negative values. A stack always has a linear scale, because its
  parts add up, with a warning in development.

In the charts without a time axis:

- Rows keep their order, and two rows can have the same name.
- The parts of `Share` are areas, so a value below zero has its number and a dash, and no area. The
  total still contains it. Development has a warning.
- A part of `Share` or `Goal` below 1 percent or above 99 percent has more decimals, so 99.96% does
  not read 100%.
- The forms `units` and `rings` of `Ranking` only show amounts. A value below zero has its number
  and no mark, with a warning in development. The form `bars` draws it to the other side of zero.
- A goal of zero or less has no part that is reached. The chart shows a dash, with a warning in
  development.
- A point of `Scatter` without a number on one of its axes is missing in the drawing and stays in
  the table. With `scale='log'`, that is also a point at zero or below.
- An hour that occurs twice in one row of `Hours` has two columns next to each other, because the
  clocks can change on that day. In `Cohort`, the last value of a place applies, with a warning in
  development.
- `Days` shows every day from the first one to the last. A day without a row is a missing value.
  When two rows fall on the same day, the last one applies, with a warning in development.
- The week of `Days` starts on the day that is usual in the region of `locale`.
- A row of `Compare` without one of its two values has a dash. `waterfall` has no step for it, and
  its two totals do not contain the row.
- The parts of `Rows` are lengths, so a value below zero has no part in the bar. The total and the
  table contain it, with a warning in development. `scale='log'` only applies to the form `steps`.
- `max` of `Rows` and `Swarm` ends the scale. A longer row is cut with a gap in it, and a higher
  value of `Swarm` stands at the edge.
- A row of `Spans` without two days in order has a text and no drop, with a warning in development.
  That is also true for a value below zero. A row that starts before `from` begins at the edge.
- A value of `Radar` below 0 or above 1 stands in the middle or at the rim, with a warning in
  development.
- A link of `Flow` that leads back to a name before it has no band, and neither has a link without a
  value above zero. Both are in the text for screen readers, with a warning in development.
- `href` returns a relative address, or one with `http:`, `https:`, `mailto:` or `tel:`. A row with
  another address shows its name as text.

The ids in the HTML come from the title, the form and the values, so the server and the browser
compute the same ones. Two charts of a page that have all of them in common need their own `id`. Use
letters, digits, `_` and `-` in it. The chart writes `-` for every other character. In development,
the browser console names an id that repeats.

`status` is `ready`, `loading`, `empty`, `unavailable` or `partial`. The chart has the same height
in all of them. A chart without a value is `empty`.

### Limits

| Limit                                            | Value                                                                                  |
| ------------------------------------------------ | -------------------------------------------------------------------------------------- |
| Rows in the table below a chart                  | The first 500 of the visible part, with the total below it                             |
| Rows before a line is drawn from fewer points    | 1,200. The line keeps the lowest and highest of 600 parts                              |
| Visible rows with bars                           | Any number, with a warning in development from 150 on                                  |
| Names and totals of `Groups` without enough room | The chart leaves them out, and the table has them                                      |
| Steps that `bin` returns                         | 1,000, and one last step for all higher values                                         |
| Points of `Scatter`                              | All are drawn, with a warning in development above 2,000                               |
| Days in `Days`                                   | The last 371, with a warning in development                                            |
| Dots of `Swarm`                                  | All are drawn, with a warning in development above 2,000                               |
| Names beside the points of `Scatter`             | The ones with room. The table shows the first 500 rows, with the rest in groups of 500 |

The script of a component in the browser, compressed, without Preact, has these limits:

| Import                             | Limit   |
| ---------------------------------- | ------- |
| `createChart`                      | 15.5 KB |
| `OverTime`                         | 17.5 KB |
| `Spread`                           | 16.5 KB |
| `Trend`, `Share`, `Goal`, `Funnel` | 4.5 KB  |
| `Days`, `Compare`, `Rows`          | 4.5 KB  |
| `Radar`, `Flow`, `Swarm`, `Spans`  | 4.5 KB  |
| `Cohort`                           | 5.5 KB  |
| `Hours`                            | 6 KB    |
| `Ranking`                          | 5.2 KB  |
| `Scatter`                          | 6 KB    |

## Styles

The charts read the roles of the theme. Set one of these variables on any element around a chart to
change only the charts inside it:

| Variable                                                   | Default                                                      |
| ---------------------------------------------------------- | ------------------------------------------------------------ |
| `--ns-chart-1` to `--ns-chart-8`                           | The text color, when the theme does not set them             |
| `--ns-chart-surface`, `--ns-chart-ink`, `--ns-chart-label` | `--ns-card`, `--ns-card-fg`, `--ns-muted-fg`                 |
| `--ns-chart-grid`, `--ns-chart-axis`, `--ns-chart-track`   | 12, 40 and 9 percent of the text color                       |
| `--ns-chart-up`, `--ns-chart-down`                         | `--ns-success-text`, `--ns-destructive-text`                 |
| `--ns-chart-late`                                          | `--ns-destructive`, the marks of the late rows of `Spans`    |
| `--ns-chart-text`, `--ns-chart-title`, `--ns-chart-figure` | `--ns-text-caption`, `--ns-text-label`, `--ns-text-kpi-sm`   |
| `--ns-chart-strong`                                        | `--ns-weight-strong`, the weight of titles and key values    |
| `--ns-chart-height`                                        | `15rem`                                                      |
| `--ns-chart-gap`                                           | `--ns-space-3`                                               |
| `--ns-chart-bar-radius`                                    | `--ns-radius-sm`                                             |
| `--ns-chart-bar`                                           | `0.72`, the part of its room that a bar fills                |
| `--ns-chart-line`, `--ns-chart-dash`                       | `2px`, `3 4`                                                 |
| `--ns-chart-spring`                                        | `--ns-motion-easing-settle`, the easing of a movement in CSS |
| `--ns-chart-flow`                                          | `1`, or `-1` inside `dir='rtl'`: the direction of the axis   |

In a dark theme, the grid and the tracks get 8 percent more of the text color, so they stay as
visible as in a light one. On paper, the marks keep their colors without a setting in the print
dialog. The charts of a dark theme are printed with dark marks on white.

The rules are in the cascade layer `ns-chart`, so a rule of the app without a layer wins:

```css
.ns-plot [data-part='title'] {
  text-transform: uppercase;
}
```

The attributes `data-chart-marks`, `data-chart-axis`, `data-chart-grid` and `data-chart-readout`
change these four settings for the charts inside any element.

## Content security policy

The position of a mark is in its `style` attribute, so the policy of the page needs
`style-src-attr 'unsafe-inline'`. The stylesheets are files of the app, and the package runs no
inline script. The JSON of `ChartProvider` is data that no browser runs.

## Charts in A2UI

Pass `catalogs` and `registry` to `A2uiSurface`. Set `createSurface.catalogId` to
`CHARTS_CATALOG_ID` for a chart surface. In a Fresh UI surface, set `@catalogId` on the chart.

```ts
import {
  CHARTS_A2UI_CATALOG,
  CHARTS_CATALOG_ID,
  createChartsA2uiRegistry,
} from '@netscript/charts/a2ui';
import {
  composeA2uiCatalogs,
  createFreshUiA2uiRegistry,
  FRESH_UI_A2UI_CATALOG,
} from '@netscript/fresh-ui/a2ui';

const catalogs = composeA2uiCatalogs(FRESH_UI_A2UI_CATALOG, CHARTS_A2UI_CATALOG);
const registry = createChartsA2uiRegistry(createFreshUiA2uiRegistry());
const chart = {
  id: 'root',
  component: 'Ranking',
  '@catalogId': CHARTS_CATALOG_ID,
  title: 'Invitations by city',
  name: 'label',
  value: 'value',
  data: [{ label: 'Basel', value: 42 }],
};
```

All seventeen components accept JSON. Use column names for row values. To read rows from the data
model, set `data` to `{ "@path": "/metrics/rows" }`. The renderer ignores callbacks, `href`,
`format` and JSX slots. To extend a registry yourself, pass `CHARTS_CATALOG_COMPONENT_ENTRIES` to
`extend`.

Send ISO 8601 text for the `x` column and `view` endpoints of `OverTime` (`OverTime` also accepts
numbers), for the `day` column of `Days`, and for the `start` and `end` columns, `now` and `from` of
`Spans`. A date such as `2026-06-01` or a timestamp without an offset is resolved in `timeZone` (UTC
by default). A timestamp with an offset keeps its instant. Invalid dates leave gaps. An invalid
endpoint clears the range.

## Public surface

| Entry         | Exports                                                                                         |
| ------------- | ----------------------------------------------------------------------------------------------- |
| `.`           | `createChart`, `createMark`, `useChartLink`, `ChartProvider`, `ChartScope` and their types      |
| `./a2ui`      | Chart catalog and renderers for `A2uiSurface`                                                   |
| `./marks`     | `Between`, `Groups`, `Strip`, `Brush`                                                           |
| `./over-time` | `OverTime` and its types                                                                        |
| `./spread`    | `Spread`, `bin` and their types                                                                 |
| `./trend`     | `Trend` and its properties                                                                      |
| `./share`     | `Share` and its properties                                                                      |
| `./goal`      | `Goal` and its properties                                                                       |
| `./ranking`   | `Ranking` and its properties                                                                    |
| `./funnel`    | `Funnel` and its properties                                                                     |
| `./hours`     | `Hours` and its properties                                                                      |
| `./cohort`    | `Cohort` and its properties                                                                     |
| `./days`      | `Days` and its properties                                                                       |
| `./compare`   | `Compare` and its properties                                                                    |
| `./rows`      | `Rows` and its types                                                                            |
| `./radar`     | `Radar` and its types                                                                           |
| `./flow`      | `Flow` and its types                                                                            |
| `./swarm`     | `Swarm` and its types                                                                           |
| `./spans`     | `Spans` and its properties                                                                      |
| `./scatter`   | `Scatter` and its properties                                                                    |
| `./questions` | `CHART_QUESTIONS`, `CHART_SETTINGS` and the state machine of a reader. This entry has no Preact |

<a id="required-permissions"></a>

## Permissions

None. The package reads no file, no environment variable and no address.

## Docs

- **Reference**:
  [rickylabs.github.io/netscript/reference/charts/](https://rickylabs.github.io/netscript/reference/charts/)
- **Design of the package**:
  [charts package design](https://github.com/rickylabs/netscript/blob/main/rfcs/0027-charts-package.md)
- **API docs on JSR**: [jsr.io/@netscript/charts/doc](https://jsr.io/@netscript/charts/doc)

## Compatibility

The package depends on Preact. Only `./a2ui` also imports `@netscript/fresh-ui/a2ui`. Text from
right to left needs `dir='rtl'` on an element around the chart, and `dir='auto'` has no effect on a
chart.

## License

Apache-2.0, see [LICENSE](https://github.com/rickylabs/netscript/blob/main/LICENSE). Published to
JSR with cryptographically verified provenance.
