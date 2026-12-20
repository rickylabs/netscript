---
layout: layouts/base.vto
title: "@netscript/charts"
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

| Export | Entrypoint | Purpose |
| --- | --- | --- |
| `@netscript/charts` | `./mod.ts` | [Compose a chart](#compose-a-chart), [own marks](#own-marks) and [settings](#settings-and-texts) |
| `@netscript/charts/over-time` | `./src/questions/over-time.tsx` | [`OverTime`](#overtime): one measure over time |
| `@netscript/charts/spread` | `./src/questions/spread.tsx` | [`Spread`](#spread): how values are distributed |
| `@netscript/charts/trend` | `./src/questions/trend.tsx` | [`Trend`](#trend): a small drawing beside a number |
| `@netscript/charts/share` | `./src/questions/share.tsx` | [`Share`](#share): the parts of a whole |
| `@netscript/charts/goal` | `./src/questions/goal.tsx` | [`Goal`](#goal): a value against its goal |
| `@netscript/charts/ranking` | `./src/questions/ranking.tsx` | [`Ranking`](#ranking): the rows of a list against each other |
| `@netscript/charts/funnel` | `./src/questions/funnel.tsx` | [`Funnel`](#funnel): how many stay at each step |
| `@netscript/charts/scatter` | `./src/plots/scatter.tsx` | [`Scatter`](#scatter): two measures of many things |
| `@netscript/charts/marks` | `./src/axis/marks/mod.ts` | [Extra marks](#extra-marks) for a composed chart |
| `@netscript/charts/questions` | `./src/domain/mod.ts` | [Forms, settings and the state machine](#forms-and-the-state-machine), without Preact |

## OverTime

| Symbol | Kind | Description |
| --- | --- | --- |
| `OverTime` | function | Draws one measure over time in one of twelve forms |
| `OverTimeProps` | interface | Rows, columns, the earlier period, the goal, the visible part, live data and the form |
| `Measure` | interface | A column with its name |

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

With 150 visible rows or more, a form with bars warns in development, because a line is easier to
read.

The highest value has a label that never stands on the data. `rest='last'` names the last value
instead. The goal has its label in the legend.

## Spread

| Symbol | Kind | Description |
| --- | --- | --- |
| `Spread` | function | Draws a distribution in one of five forms, with the median in the heading |
| `SpreadProps` | interface | The steps, the name of what is counted and the form |
| `bin` | function | Counts values in equal steps from zero. Values from `max` on go into one last step |
| `Bin` | interface | One step: its lower end, its upper end and the number of values |

Steps can have different widths. A bar is as wide as its step, and its height is the number of
values.

## Trend

| Symbol | Kind | Description |
| --- | --- | --- |
| `Trend` | function | Draws a few values in one of six forms. `none` draws nothing |
| `TrendProps` | interface | The values, the earlier period, the form that suits the number, a text for screen readers and the color |

The drawing is as wide as its container. It has no heading, no table and no `title`. Without
`label`, screen readers skip it, because the number beside it is text.

`ruler` and `meter` fill the part that `part` names. Without `part`, they show the last value on a
scale from zero to the highest one.

## Share

| Symbol | Kind | Description |
| --- | --- | --- |
| `Share` | function | Draws the parts of a whole in one of nine forms, with a list of all values |
| `ShareProps` | interface | The rows, their names and values, the unit, the total and the links |

A value below zero has no area. Its row in the list has the number and a dash, and the total
contains it. `total` replaces the sum that the chart computes, for example with the exact sum from a
database.

## Goal

| Symbol | Kind | Description |
| --- | --- | --- |
| `Goal` | function | Draws a value against its goal in one of eight forms |
| `GoalProps` | interface | The value, the goal, the end of the scale, the totals on the way and the form |

`max` sets the end of the scale in `ruler` and `dial`. `pace` holds the total after each step until
the goal is due, with `null` for the steps ahead. Without it, the form `pace` draws `arc`.

## Ranking

| Symbol | Kind | Description |
| --- | --- | --- |
| `Ranking` | function | Draws the rows of a list in one of nine forms |
| `RankingProps` | interface | The rows, an earlier value, the values over time, the confirmed part, the colors and the links |

Rows keep their order. `range` and `table` need `before`, and `bump` and `trends` need `history`.
Without the property, the chart draws `bars`. `replay` adds a button that lets the bars grow again.
It stands only in an island.

## Funnel

| Symbol | Kind | Description |
| --- | --- | --- |
| `Funnel` | function | Draws the steps of a process in one of six forms |
| `FunnelProps` | interface | The steps, their names and values, and the links |

Every step has its value and the part that stayed from the step before. `lost` also shows how many
left.

## Scatter

| Symbol | Kind | Description |
| --- | --- | --- |
| `Scatter` | function | Draws one point for each row on two axes |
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

## Compose a chart

| Symbol | Kind | Description |
| --- | --- | --- |
| `createChart` | function | Returns the parts of a chart for one type of row |
| `ChartParts` | interface | `Root`, `Area`, `Line`, `Bar`, `Stack`, `Group`, `Rule`, `Note`, `Total` and `Readout` |
| `RootProps` | interface | The rows, the horizontal column, the end of each row, the visible part, live data and the scale |
| `ChartProps` | interface | The title, the id, the heading, the status and the texts that every chart accepts |
| `ChartStatus` | type | `ready`, `loading`, `empty`, `unavailable` or `partial` |
| `SeriesProps` | interface | What every series has: its column, its name and its tone |
| `AreaProps` | interface | Properties of an area |
| `LineProps` | interface | Properties of a line |
| `BarProps` | interface | Properties of bars |
| `RuleProps` | interface | Properties of a straight line at one value |
| `NoteProps` | interface | Properties of a text at one position |
| `TotalProps` | interface | Properties of the number in the heading |
| `Tone` | type | `quiet`, or the number of a chart color from 1 to 8 |
| `ReadoutPoint` | interface | The position under the pointer, for a readout of the app |
| `ReadoutRow` | interface | One line of the readout |
| `Position` | type | A `Date`, a `number` or a name |
| `Amount` | type | A `number`, or a decimal number as text |
| `PositionColumn` | type | The columns of a row that can be the horizontal axis |
| `NumberColumn` | type | The columns of a row that hold numbers. `./marks` exports the type too |
| `NameColumn` | type | The columns of a row that hold a name |
| `RowName` | type | A column with names, or a function that returns the name of a row |
| `RowAmount` | type | A column with numbers, or a function that returns the value of a row |
| `useChartLink` | function | Connects charts in an island, so that they mark the same position |

The ids of a chart come from its title, its form and its values. Two charts of a page that have all
of them in common need their own `id`.

## Own marks

| Symbol | Kind | Description |
| --- | --- | --- |
| `createMark` | function | Makes a mark of the app that a chart can hold |
| `MarkContext` | interface | `place(x, y)` and `range(from, to)` return the style of a position, and `id` is unique in the page |
| `ChartMark` | type | A component that stands inside a chart |
| `ChartContent` | type | Content of a chart: marks, text or other Preact children |
| `MarkStyle` | type | The style that `place` and `range` return |

## Settings and texts

| Symbol | Kind | Description |
| --- | --- | --- |
| `ChartProvider` | function | Gives settings, language, time zone and texts to every chart of an app, also in islands |
| `ChartScope` | function | Changes them for one part of a page or an island |
| `ChartProviderProps` | interface | Properties of both |
| `ChartSettings` | interface | The settings of a theme: `marks`, `axis`, `grid`, `readout`, `curve`, `highlight` and `forms` |
| `ChartSetting` | type | The values of one setting |
| `ChartQuestion` | type | The key of a question, such as `time` |
| `FormOf` | type | The forms of one question |
| `ChartMessages` | interface | The texts of the package, with their placeholders |

`ChartProvider` stands in the app shell. A deferred part is rendered without the shell, so its
charts need a `ChartScope` with the same settings.

## Extra marks

| Symbol | Kind | Description |
| --- | --- | --- |
| `Between` | const | Fills the area between two lines |
| `BetweenProps` | interface | The two columns |
| `Groups` | const | Names groups of rows under the axis |
| `GroupsProps` | interface | The function that names the group of a row, and the measure to add up |
| `Strip` | const | Draws a second measure as small bars under the axis |
| `StripProps` | interface | The column, its name and the bars that stay strong |
| `Brush` | const | Shows all rows in small, with two handles for the visible part |
| `BrushProps` | interface | The column that the overview draws |

Write the type of the row in front of the properties, as in `<Brush<Day> y='invitations' />`. Without
it, the compiler cannot check the column. The totals of `Groups` and the measure of `Strip` are in
the table below the chart too. The name and the total of a group cover its rows in view.

## Forms and the state machine

| Symbol | Kind | Description |
| --- | --- | --- |
| `CHART_QUESTIONS` | const | Every question with its forms. The first form is the default |
| `CHART_SETTINGS` | const | Every setting with its values. The first value is the default |
| `createChartLink` | function | Holds the state of one reader for one or more charts |
| `ChartLink` | interface | The present state, a function to send an event and a function to listen |
| `ChartState` | type | `idle`, `inspecting`, `pinned` or `comparing` |
| `ChartEvent` | type | `point`, `press`, `leave` or `escape` |
| `nextChartState` | function | The next state for an event. It reads nothing from the document |

`CHART_QUESTIONS` also lists questions whose component does not exist yet.
