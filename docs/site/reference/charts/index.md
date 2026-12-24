---
layout: layouts/base.vto
title: '@netscript/charts'
description: Charts that the server draws as HTML, with marks, settings of a theme and live data.
---

# `@netscript/charts`

Charts for pages and islands. The server sends a finished chart as HTML, CSS computes every
position, and the settings of the theme choose the form. `createNetScriptVitePlugin()` from
[`@netscript/fresh/vite`](/reference/fresh/) turns the stylesheets of the package into CSS. It needs
`islandSpecifiers` or `unifiedRuntime` for that, and a generated app has both in `vite.config.ts`:

```ts
import { createNetScriptVitePlugin } from '@netscript/fresh/vite';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [createNetScriptVitePlugin({ islandSpecifiers: [] })],
});
```

## Sub-path exports

| Export                        | Entrypoint                      | Purpose                                                                                          |
| ----------------------------- | ------------------------------- | ------------------------------------------------------------------------------------------------ |
| `@netscript/charts`           | `./mod.ts`                      | [Compose a chart](#compose-a-chart), [own marks](#own-marks) and [settings](#settings-and-texts) |
| `@netscript/charts/a2ui`      | `./src/a2ui/mod.ts`             | [Charts in A2UI](#charts-in-a2ui)                                                                |
| `@netscript/charts/over-time` | `./src/questions/over-time.tsx` | [`OverTime`](#overtime): one measure over time                                                   |
| `@netscript/charts/spread`    | `./src/questions/spread.tsx`    | [`Spread`](#spread): how values are distributed                                                  |
| `@netscript/charts/trend`     | `./src/questions/trend.tsx`     | [`Trend`](#trend): a small drawing beside a number                                               |
| `@netscript/charts/share`     | `./src/questions/share.tsx`     | [`Share`](#share): the parts of a whole                                                          |
| `@netscript/charts/goal`      | `./src/questions/goal.tsx`      | [`Goal`](#goal): a value against its goal                                                        |
| `@netscript/charts/ranking`   | `./src/questions/ranking.tsx`   | [`Ranking`](#ranking): the rows of a list against each other                                     |
| `@netscript/charts/funnel`    | `./src/questions/funnel.tsx`    | [`Funnel`](#funnel): how many stay at each step                                                  |
| `@netscript/charts/hours`     | `./src/questions/hours.tsx`     | [`Hours`](#hours): when something happens                                                        |
| `@netscript/charts/cohort`    | `./src/questions/cohort.tsx`    | [`Cohort`](#cohort): who comes back                                                              |
| `@netscript/charts/days`      | `./src/questions/days.tsx`      | [`Days`](#days): a value for each day                                                            |
| `@netscript/charts/compare`   | `./src/questions/compare.tsx`   | [`Compare`](#compare): two moments of each row                                                   |
| `@netscript/charts/rows`      | `./src/questions/rows.tsx`      | [`Rows`](#rows): the parts of each row                                                           |
| `@netscript/charts/scatter`   | `./src/plots/scatter.tsx`       | [`Scatter`](#scatter): two measures of many things                                               |
| `@netscript/charts/radar`     | `./src/plots/radar.tsx`         | [`Radar`](#radar): a profile on several measures                                                 |
| `@netscript/charts/flow`      | `./src/plots/flow.tsx`          | [`Flow`](#flow): the ways between names                                                          |
| `@netscript/charts/swarm`     | `./src/plots/swarm.tsx`         | [`Swarm`](#swarm): every single value                                                            |
| `@netscript/charts/spans`     | `./src/plots/spans.tsx`         | [`Spans`](#spans): how long each row runs, and until when                                        |
| `@netscript/charts/marks`     | `./src/axis/marks/mod.ts`       | [Extra marks](#extra-marks) for a composed chart                                                 |
| `@netscript/charts/questions` | `./src/domain/mod.ts`           | [Forms, settings and the state machine](#forms-and-the-state-machine), without Preact            |

## Charts in A2UI

| Symbol                             | Kind     | Description                                                           |
| ---------------------------------- | -------- | --------------------------------------------------------------------- |
| `CHARTS_CATALOG_ID`                | constant | Catalog URI for the chart components in a `createSurface` message     |
| `CHARTS_A2UI_CATALOG`              | constant | Frozen A2UI v1.0 catalog schemas for all seventeen chart components   |
| `CHARTS_CATALOG_COMPONENT_ENTRIES` | constant | Frozen renderer entries for `A2uiComponentRegistry.extend()`          |
| `createChartsA2uiRegistry`         | function | Creates an immutable A2UI registry with all seventeen chart renderers |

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

## OverTime

| Symbol          | Kind      | Description                                                                           |
| --------------- | --------- | ------------------------------------------------------------------------------------- |
| `OverTime`      | function  | Draws one measure over time in one of twelve forms                                    |
| `OverTimeProps` | interface | Rows, columns, the earlier period, a measure in the other direction, the goal, the visible part, live data and the form |
| `Measure`       | interface | A column with its name                                                                |

```tsx
import { OverTime } from '@netscript/charts/over-time';

interface Day {
  day: Date;
  invitations: number;
}

const goal = { value: 40, label: 'Goal 40' };

export function Invitations({ days }: { days: Day[] }) {
  return (
    <OverTime
      title='Invitations'
      data={days}
      x='day'
      y='invitations'
      label='Sent'
      goal={goal}
    />
  );
}
```

`area` is the default form. `diff` needs `before`, `limit` and `level` need `goal`, `stack` needs
`parts`, and `weeks` needs `groups`. Without the property, the chart draws `area` or `bars`.

`against` is a measure whose values are zero or below, such as the members who left. It is drawn
like the first measure, and the forms that have no place for it become `area` or `bars`.

With 150 visible rows or more, a form with bars warns in development, because a line is easier to
read.

The highest value has a label that never stands on the data. `rest='last'` names the last value
instead. The goal has its label in the legend.

## Spread

| Symbol        | Kind      | Description                                                                        |
| ------------- | --------- | ---------------------------------------------------------------------------------- |
| `Spread`      | function  | Draws a distribution in one of five forms, with the median in the heading          |
| `SpreadProps` | interface | The steps, the name of what is counted and the form                                |
| `bin`         | function  | Counts values in equal steps from zero. Values from `max` on go into one last step |
| `Bin`         | interface | One step: its lower end, its upper end and the number of values                    |

Steps can have different widths. A bar is as wide as its step, and its height is the number of
values.

## Trend

| Symbol       | Kind      | Description                                                                                             |
| ------------ | --------- | ------------------------------------------------------------------------------------------------------- |
| `Trend`      | function  | Draws a few values in one of six forms. `none` draws nothing                                            |
| `TrendProps` | interface | The values, the earlier period, the form that suits the number, a text for screen readers and the color |

The drawing is as wide as its container. It has no heading, no table and no `title`. Without
`label`, screen readers skip it, because the number beside it is text.

`ruler` and `meter` fill the part that `part` names. Without `part`, they show the last value on a
scale from zero to the highest one.

## Share

| Symbol       | Kind      | Description                                                                 |
| ------------ | --------- | --------------------------------------------------------------------------- |
| `Share`      | function  | Draws the parts of a whole in one of nine forms, with a list of all values  |
| `ShareProps` | interface | The rows, their names, values and colors, the unit, the total and the links |

A value below zero has no area. Its row in the list has the number and a dash, and the total
contains it. `total` replaces the sum that the chart computes, for example with the exact sum from a
database.

The colors follow the order of the rows. `tone` returns the color of a part, so that a category
keeps its color when another one becomes the largest.

## Goal

| Symbol      | Kind      | Description                                                                   |
| ----------- | --------- | ----------------------------------------------------------------------------- |
| `Goal`      | function  | Draws a value against its goal in one of eight forms                          |
| `GoalProps` | interface | The value, the goal, the end of the scale, the totals on the way and the form |

`max` sets the end of the scale in `ruler` and `dial`. `pace` holds the total after each step until
the goal is due, with `null` for the steps ahead. Without it, the form `pace` draws `arc`.

## Ranking

| Symbol         | Kind      | Description                                                                                    |
| -------------- | --------- | ---------------------------------------------------------------------------------------------- |
| `Ranking`      | function  | Draws the rows of a list in one of nine forms                                                  |
| `RankingProps` | interface | The rows, an earlier value, the values over time, the confirmed part, the colors and the links |

Rows keep their order. `range` and `table` need `before`, and `bump` and `trends` need `history`.
Without the property, the chart draws `bars`. `labels` names the earlier and the later moment.
`replay` adds a button that lets the bars grow again. It stands only in an island.

## Funnel

| Symbol        | Kind      | Description                                      |
| ------------- | --------- | ------------------------------------------------ |
| `Funnel`      | function  | Draws the steps of a process in one of six forms |
| `FunnelProps` | interface | The steps, their names and values, and the links |

Every step has its value and the part that stayed from the step before. `lost` also shows how many
left.

## Hours

| Symbol       | Kind      | Description                                                                                           |
| ------------ | --------- | ----------------------------------------------------------------------------------------------------- |
| `Hours`      | function  | Draws a value for each hour of several days in one of six forms                                       |
| `HoursProps` | interface | The rows, the names of the days and hours, the value, the names along the edge and the lightest color |

An hour that occurs twice on one day has two columns next to each other, because the clocks can
change. `sheet` adds totals by hour and by day and highlights the unique peak cell. `clock` lists
the highest values beside the rings. `values` writes the numbers into `cells` and `dots`.

## Cohort

| Symbol        | Kind      | Description                                                                     |
| ------------- | --------- | ------------------------------------------------------------------------------- |
| `Cohort`      | function  | Shows how much of each group comes back in each period, in one of six forms     |
| `CohortProps` | interface | The rows, the names of the groups and periods, the value and the lightest color |

A period without a value is an empty place. `values={false}` leaves the numbers out of `cells` and
`dots`, and the table below the chart has them then.

## Days

| Symbol      | Kind      | Description                                                                             |
| ----------- | --------- | --------------------------------------------------------------------------------------- |
| `Days`      | function  | Draws a value for each day as a calendar or as one strip                                |
| `DaysProps` | interface | The rows, the column with the day, the days that stand out, the links and the time zone |

`timeZone` decides on which day a date falls. The chart shows up to 371 days and ends at the last
one. A day without a row is a missing value.

## Compare

| Symbol         | Kind      | Description                                              |
| -------------- | --------- | -------------------------------------------------------- |
| `Compare`      | function  | Draws two moments of each row in one of seven forms      |
| `CompareProps` | interface | The rows, the two values with their names, and the links |

`waterfall` starts with the sum of the earlier values and ends with the sum of the later ones. A row
without one of its two values has no step there. In a narrow chart, the bars of `columns` and
`waterfall` are horizontal.

## Rows

| Symbol      | Kind      | Description                                                                                        |
| ----------- | --------- | -------------------------------------------------------------------------------------------------- |
| `Rows`      | function  | Divides the bar of each row into parts in one of three forms                                       |
| `RowsProps` | interface | The rows, their parts, the shown number, the end of the scale, the ticks, the colors and the links |
| `RowPart`   | interface | The value of a part with its name                                                                  |

`stack` and `share` add the parts up. In `steps`, each value is the end of its part, such as p50,
p90 and p99, and this form can have a logarithmic scale.

## Scatter

| Symbol         | Kind      | Description                                                                                             |
| -------------- | --------- | ------------------------------------------------------------------------------------------------------- |
| `Scatter`      | function  | Draws one point for each row on two axes                                                                |
| `ScatterProps` | interface | The rows, the two measures with their names, the scale, the groups, the colors and the lines of a ratio |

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
    />
  );
}
```

The chart draws every point. With more than 2,000 it warns in development, because each point is an
element of the page. A name stands beside its point as long as it has room. In an island, the
pointer, a finger and the arrow keys read the others. The table has the first 500 rows.

## Radar

| Symbol        | Kind      | Description                                                     |
| ------------- | --------- | --------------------------------------------------------------- |
| `Radar`       | function  | Compares the profiles of a few things on three or more measures |
| `RadarProps`  | interface | The names of the measures and the series                        |
| `RadarSeries` | interface | The name, the values from 0 to 1, their texts and the color     |

Divide each value by the highest one of its measure. When the chart is narrow or has more than eight
measures, numbers stand at the corners, and a table below the drawing has the names and the values.

## Flow

| Symbol      | Kind      | Description                                             |
| ----------- | --------- | ------------------------------------------------------- |
| `Flow`      | function  | Draws the ways from each name to the next ones as bands |
| `FlowProps` | interface | The links and the color of each name                    |
| `FlowLink`  | interface | A way with its start, its end and its value             |

A band is as wide as its value. A link that leads back to a name before it has no band, with a
warning in development.

## Swarm

| Symbol       | Kind      | Description                                       |
| ------------ | --------- | ------------------------------------------------- |
| `Swarm`      | function  | Draws a dot for every value of one or more groups |
| `SwarmProps` | interface | The groups and the end of the scale               |
| `SwarmGroup` | interface | The name, the values and the color                |

A line marks the median of each group. Above 2,000 values, the console has a warning in development.
[`Spread`](#spread) counts them in steps.

## Spans

| Symbol       | Kind      | Description                                                             |
| ------------ | --------- | ----------------------------------------------------------------------- |
| `Spans`      | function  | Draws each row as a drop from its first day to its last one             |
| `SpansProps` | interface | The rows, their two days, their value, today, a detail, a color, a link |

```tsx
import { Spans } from '@netscript/charts/spans';

interface Invoice {
  customer: string;
  issued: Date;
  due: Date;
  balance: number;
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
    />
  );
}
```

The area of the round end is the value of the row. `now` draws a line through all rows, and a row
that ended before that day is late: it has the color of an error, and a hatched stretch leads from
its end to the line. `from` starts the scale later than the first day of the rows. `detail` writes a
few words below the value. The labels of the scale count from today in days or whole weeks. A
screen reader reads both days, and the text `late` in `messages` after the days of a late row.

## Compose a chart

| Symbol           | Kind      | Description                                                                                     |
| ---------------- | --------- | ----------------------------------------------------------------------------------------------- |
| `createChart`    | function  | Returns the parts of a chart for one type of row                                                |
| `ChartParts`     | interface | `Root`, `Area`, `Line`, `Bar`, `Stack`, `Group`, `Rule`, `Note`, `Total` and `Readout`          |
| `RootProps`      | interface | The rows, the horizontal column, the end of each row, the visible part, live data and the scale |
| `ChartProps`     | interface | The title, the id, the heading, the status and the texts that every chart accepts               |
| `ChartStatus`    | type      | `ready`, `loading`, `empty`, `unavailable` or `partial`                                         |
| `SeriesProps`    | interface | What every series has: its column, its name and its tone                                        |
| `AreaProps`      | interface | Properties of an area                                                                           |
| `LineProps`      | interface | Properties of a line                                                                            |
| `BarProps`       | interface | Properties of bars                                                                              |
| `RuleProps`      | interface | Properties of a straight line at one value                                                      |
| `NoteProps`      | interface | Properties of a text at one position                                                            |
| `TotalProps`     | interface | Properties of the number in the heading                                                         |
| `Tone`           | type      | `quiet`, or the number of a chart color from 1 to 8                                             |
| `ReadoutPoint`   | interface | The position under the pointer, for a readout of the app                                        |
| `ReadoutRow`     | interface | One line of the readout                                                                         |
| `Position`       | type      | A `Date`, a `number` or a name                                                                  |
| `Amount`         | type      | A `number`, or a decimal number as text                                                         |
| `PositionColumn` | type      | The columns of a row that can be the horizontal axis                                            |
| `NumberColumn`   | type      | The columns of a row that hold numbers. `./marks` exports the type too                          |
| `NameColumn`     | type      | The columns of a row that hold a name                                                           |
| `DayColumn`      | type      | The columns of a row that hold a `Date`                                                         |
| `RowDay`         | type      | A column with dates, or a function that returns the day of a row                                |
| `RowName`        | type      | A column with names, or a function that returns the name of a row                               |
| `RowAmount`      | type      | A column with numbers, or a function that returns the value of a row                            |
| `useChartLink`   | function  | Connects charts in an island, so that they mark the same position                               |

The ids of a chart come from its title, its form and its values. Two charts of a page that have all
of them in common need their own `id`.

## Own marks

| Symbol         | Kind      | Description                                                                                        |
| -------------- | --------- | -------------------------------------------------------------------------------------------------- |
| `createMark`   | function  | Makes a mark of the app that a chart can hold                                                      |
| `MarkContext`  | interface | `place(x, y)` and `range(from, to)` return the style of a position, and `id` is unique in the page |
| `ChartMark`    | type      | A component that stands inside a chart                                                             |
| `ChartContent` | type      | Content of a chart: marks, text or other Preact children                                           |
| `MarkStyle`    | type      | The style that `place` and `range` return                                                          |

## Settings and texts

| Symbol               | Kind      | Description                                                                                   |
| -------------------- | --------- | --------------------------------------------------------------------------------------------- |
| `ChartProvider`      | function  | Gives settings, language, time zone and texts to every chart of an app, also in islands       |
| `ChartScope`         | function  | Changes them for one part of a page or an island                                              |
| `ChartProviderProps` | interface | Properties of both                                                                            |
| `ChartSettings`      | interface | The settings of a theme: `marks`, `axis`, `grid`, `readout`, `curve`, `highlight` and `forms` |
| `ChartSetting`       | type      | The values of one setting                                                                     |
| `ChartQuestion`      | type      | The key of a question, such as `time`                                                         |
| `FormOf`             | type      | The forms of one question                                                                     |
| `ChartMessages`      | interface | The texts of the package, with their placeholders                                             |

Every question takes `suggest`, the form that suits its data, and `form`. A chart uses the first one
that it finds: its `form`, the form of the theme, its `suggest`, the first form of the question.
When a chart has no data for the form of the theme, such as `trends` without `history`, `suggest`
applies.

`ChartProvider` stands in the app shell. A deferred part is rendered without the shell, so its
charts need a `ChartScope` with the same settings.

## Extra marks

| Symbol         | Kind      | Description                                                           |
| -------------- | --------- | --------------------------------------------------------------------- |
| `Between`      | const     | Fills the area between two lines                                      |
| `BetweenProps` | interface | The two columns, and the name of the gap in the legend                |
| `Groups`       | const     | Names groups of rows under the axis                                   |
| `GroupsProps`  | interface | The function that names the group of a row, and the measure to add up |
| `Strip`        | const     | Draws a second measure as small bars under the axis                   |
| `StripProps`   | interface | The column, its name and the bars that stay strong                    |
| `Brush`        | const     | Shows all rows in small, with two handles for the visible part        |
| `BrushProps`   | interface | The column that the overview draws                                    |

Write the type of the row in front of the properties, as in `<Brush<Day> y='invitations' />`.
Without it, the compiler cannot check the column. The totals of `Groups` and the measure of `Strip`
are in the table below the chart too. The name and the total of a group cover its rows in view.

## Forms and the state machine

| Symbol            | Kind      | Description                                                             |
| ----------------- | --------- | ----------------------------------------------------------------------- |
| `CHART_QUESTIONS` | const     | Every question with its forms. The first form is the default            |
| `CHART_SETTINGS`  | const     | Every setting with its values. The first value is the default           |
| `createChartLink` | function  | Holds the state of one reader for one or more charts                    |
| `ChartLink`       | interface | The present state, a function to send an event and a function to listen |
| `ChartState`      | type      | `idle`, `inspecting`, `pinned` or `comparing`                           |
| `ChartEvent`      | type      | `point`, `press`, `leave` or `escape`                                   |
| `nextChartState`  | function  | The next state for an event. It reads nothing from the document         |
