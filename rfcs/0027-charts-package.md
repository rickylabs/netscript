---
rfc: 0027
title: Chart package
status: Accepted
authors: ['@rickylabs']
created: 2026-12-19
accepted: 2026-12-19
tracking-issue: https://github.com/rickylabs/netscript/issues/3088
target-milestone: Design System
---

# Chart package

## Summary

`@netscript/charts` draws the charts of NetScript apps, starters and documentation pages. It has
twelve components for questions such as "how does it change over time" and "which is first", four
components for special plots, and marks to compose other charts. The server sends a finished chart
as HTML, which is correct at every width before a script runs. A theme chooses the form, the axes
and the fills of all charts in one place. The package brings its own stylesheets, depends only on
Preact at runtime, and replaces `chart`, `chart-block` and `donut` in the `@netscript/fresh-ui`
registry.

## Motivation

The registry has three chart components. `chart` draws areas and lines, `chart-block` draws bars and
`donut` draws parts of a whole. They have these limits:

| Limit                                                                 | Effect                                            |
| --------------------------------------------------------------------- | ------------------------------------------------- |
| A point is `{ label, values }` with text as its position              | No time axis, no gaps between dates, no time zone |
| `chart` draws in a fixed space of 520 by 160 units                    | Text and lines shrink with the chart on a phone   |
| Negative values, stacks, logarithmic scales and live data are missing | An app draws them itself                          |
| Colours come from the theme, the form does not                        | Charts look alike in every theme                  |
| The contracts describe bars and columns only                          | An agent cannot generate other charts             |

[#1676](https://github.com/rickylabs/netscript/issues/1676) lists what dashboards need: correct HTML
from the server, values without a pointer, empty and partial states, and stacked parts that can be
read one by one. Pillar 2 of [#2784](https://github.com/rickylabs/netscript/issues/2784) lists the
kinds of charts.

Three parts of the next minor release wait for this package. The theme builder offers chart forms,
the shop starter has an Overview and an Analytics page, and the benchmark page has its own renderer
that no app can use.

## Guide-level explanation

### Add charts to an app

```bash
deno add jsr:@netscript/charts
```

An app created by `netscript init` already has the package. There is no stylesheet to import. The
NetScript Vite plugin adds the styles of the charts that the app uses to its CSS.

### Answer a question

Choose the component by the question of the reader. A column is named as text, and TypeScript
accepts only columns that can stand at that place.

```tsx
import { OverTime } from '@netscript/charts/over-time';

interface Day {
  day: Date;
  invitations: number;
  accepted: number;
  team: string;
}

export function Invitations({ days }: { days: Day[] }) {
  return (
    <OverTime
      title='Invitations'
      description='Sent each day'
      data={days}
      x='day'
      y='invitations'
      label='Sent'
      goal={{ value: 40, label: 'Goal 40' }}
      timeZone='Europe/Zurich'
    />
  );
}
```

`y='team'` and `y='invitation'` are type errors: the first column holds text, and the second does
not exist.

In a page, this is a complete chart with axes and a table of the values. In an island, readers can
also point at a value, pin it, compare two dates and hide a series. The code of the chart is the
same in both places.

| Component  | Question                                  | Forms, the first one is the default                                                       |
| ---------- | ----------------------------------------- | ----------------------------------------------------------------------------------------- |
| `OverTime` | How does it change over time?             | `area` `pair` `line` `bars` `slim` `diff` `stack` `brush` `weeks` `pills` `limit` `level` |
| `Trend`    | Up or down? A small chart beside a number | `fit` `line` `bars` `area` `ruler` `meter` `none`                                         |
| `Share`    | What is it made of?                       | `ring` `arc` `bar` `thin` `blocks` `waffle` `columns` `bubbles` `map`                     |
| `Goal`     | How close is the goal?                    | `arc` `ring` `bar` `ruler` `waffle` `dial` `figure` `pace`                                |
| `Hours`    | When does it happen?                      | `cells` `dots` `waves` `profile` `sheet` `clock`                                          |
| `Days`     | What happened on each day?                | `month` `strip`                                                                           |
| `Cohort`   | Who comes back?                           | `cells` `dots` `lines` `bars` `table` `units`                                             |
| `Funnel`   | Where do people leave?                    | `steps` `flow` `bars` `center` `lost` `rings`                                             |
| `Ranking`  | Which is first?                           | `bars` `line` `range` `bump` `trends` `table` `numbers` `units` `rings`                   |
| `Spread`   | How far apart are the values?             | `bars` `dots` `curve` `bands` `mirror`                                                    |
| `Compare`  | What changed between two moments?         | `range` `pairs` `bars` `columns` `waterfall` `slope` `change`                             |
| `Rows`     | What is each row made of?                 | `stack` `share` `steps`                                                                   |

`fit` takes the form that the component around the chart suggests, or `line`. `Scatter`, `Radar`,
`Flow`, `Swarm` and `Spans` have one form each. `Spans` shows how long each row runs, until when,
and how large it is, such as the open invoices of a company.

### Let the theme choose the form

Each theme has its own chart settings, which stand in `assets/theme-preset.json` of the app.
`ui:theme --chart` and a theme code change some of them. `ui:theme` and `ui:apply` write these
choices to one file that the app reads at run time. The app shell gives the chart settings to every
chart, together with the language and the time zone of the reader:

```tsx
// lib/theme/settings.ts
import type { ChartSettings } from '@netscript/charts';

export const charts = {
  marks: 'ticks',
  axis: 'none',
  grid: 'none',
  readout: 'dark',
  forms: { time: 'weeks', share: 'thin', goal: 'bar' },
} satisfies ChartSettings;
```

```tsx
// routes/_app.tsx
<ChartProvider settings={charts} locale='de-CH' timeZone='Europe/Zurich'>
  <Component />
</ChartProvider>;
```

A chart uses the first form that it finds in this order: its `form` property, the settings of the
theme, the form that fits the data, the first form of its question. `suggest` names the form that
fits the data, so a chart with `suggest` still changes with the theme. A form can need more than the
app has. `weeks` needs `groups`, for example. When the theme names a form that lacks its data, the
chart takes the one of `suggest`, and without `suggest` a simple form such as `bars`. An unknown
name falls through to the next step, so a code from a newer theme builder still gives a working
page.

### Change the look of charts

Set a variable for all charts, or write a rule. The styles of the package are in the cascade layer
`ns-chart`, so a rule of the app wins without a longer selector:

```css
:root {
  --ns-chart-bar-radius: 0;
  --ns-chart-height: 12rem;
}
.ns-plot [data-part='title'] {
  text-transform: uppercase;
}
```

The four settings that only CSS reads also work on any element. `<section data-chart-marks='hatch'>`
changes the fill of the charts inside it.

### Compose a chart

A chart that no component covers is made of marks. `createChart` fixes the type of a row once.

```tsx
import { createChart } from '@netscript/charts';

const SignUps = createChart<SignUpDay>();

<SignUps.Root data={days} x='day' title='Sign-ups' timeZone='Europe/Zurich'>
  <SignUps.Total y='signUps' versus='yearBefore' label='on the year before' />
  <SignUps.Area y='signUps' label='This year' />
  <SignUps.Line y='yearBefore' label='Year before' tone='quiet' dash />
  <SignUps.Rule y={400} label='Goal 400' />
</SignUps.Root>;
```

`OverTime` and `Spread` are made the same way, with no private access to the engine.

### Show live data

`live={60_000}` keeps the last minute in view. The window moves with the clock, and it stops while a
reader looks at a value or has pressed Pause. Charts that share a `link` mark the same moment:

```tsx
const link = useChartLink();

<Traffic.Root data={rows} x='at' live={60_000} link={link} title='Requests'>…</Traffic.Root>
<Traffic.Root data={rows} x='at' live={60_000} link={link} title='Response time'>…</Traffic.Root>
```

### Draw your own mark

```tsx
import { createMark } from '@netscript/charts';

export const Release = createMark<{ at: Date; name: string }>(
  'release',
  ({ chart, at, name }) => <span class='release' style={chart.place(at)}>{name}</span>,
);
```

`chart.place(x, y)` returns the style for a position on the axes, and `chart.range(from, to)` the
one for a part of the horizontal axis. The mark then follows every change of the axes without code
of its own.

## Reference-level explanation

### Package

`packages/charts` is an Archetype 4 package (Public DSL / Builder), like `packages/fresh-ui`. Three
points differ from the archetype, because its definitions are JSX:

- `createChart` returns typed components, and Preact builds the definition from them. There is no
  `defineChart()` and no frozen object.
- The folders follow the parts of a chart. There is no `application/builders/`.
- Each component has its own subpath.

Its only runtime dependency is `preact`. `./a2ui` also imports the types and the catalog functions
of `@netscript/fresh-ui`. Neither the code nor the registry of `@netscript/fresh-ui` imports the
package.

```text
packages/charts/
  mod.ts  deno.json  README.md
  src/domain/       questions, settings, row types, state machine
  src/model/        rows to axis units, ticks, paths, tiles, spring
  src/axis/         root, marks, readout, legend, table
  src/questions/    one file for each question
  src/plots/        scatter, radar, flow, swarm, spans
  src/styles/       CSS sources and the modules generated from them
  src/a2ui/         catalog entries and renderers
  tests/
```

| Export                                                                       | Content                                                                                    | Imports Preact |
| ---------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ | -------------- |
| `.`                                                                          | `createChart`, `createMark`, `useChartLink`, `ChartProvider`, `ChartScope` and their types | Yes            |
| `./marks`                                                                    | `Between`, `Groups`, `Strip`, `Brush`                                                      | Yes            |
| `./over-time`, `./trend`, `./share` and one subpath for each other component | The component and its property types                                                       | Yes            |
| `./questions`                                                                | `CHART_QUESTIONS`, `CHART_SETTINGS`, `FormOf`, the state machine                           | No             |
| `./a2ui`                                                                     | Catalog entries and renderers for the components                                           | Yes            |

The root export does not contain the seventeen components. An import of one of them never loads
another one, also in tools that do not remove unused code. `./questions` is data without Preact. The
theme builder, the CLI and the tests read their lists from it.

### Properties

Every component except `Trend` accepts `title`, `id`, `description`, `figure`, `note`, `actions`,
`footer`, `status`, `message`, `locale`, `format` and `messages`. `title` is required. Every
component with `form` also takes `suggest`.

| Component         | Required                                | Optional                                                                                                                                    |
| ----------------- | --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| `OverTime`        | `data` `x` `y` `label`                  | `before` `against` `goal` `parts` `count` `groups` `view` `onView` `live` `link` `scale` `curve` `rest` `timeZone` `name` `form` `children` |
| `Trend`           | `values`                                | `before` `part` `was` `label` `tone` `curve` `form`                                                                                         |
| `Share`           | `data` `name` `value`                   | `unit` `total` `href` `form`                                                                                                                |
| `Goal`            | `value` `goal`                          | `max` `pace` `form`                                                                                                                         |
| `Hours`, `Cohort` | `data` `row` `column` `value`           | `values` `every` `from` `form`                                                                                                              |
| `Days`            | `data` `day` `value`                    | `focus` `href` `timeZone` `form`                                                                                                            |
| `Funnel`          | `data` `name` `value`                   | `href` `form`                                                                                                                               |
| `Ranking`         | `data` `name` `value`                   | `before` `history` `sure` `keys` `labels` `focus` `replay` `href` `form`                                                                    |
| `Spread`          | `data` `label`                          | `form`                                                                                                                                      |
| `Compare`         | `data` `name` `value` `before`          | `labels` `href` `form`                                                                                                                      |
| `Rows`            | `data` `name` `parts`                   | `shown` `max` `ticks` `scale` `focus` `href` `form`                                                                                         |
| `Scatter`         | `data` `name` `x` `y` `xLabel` `yLabel` | `scale` `sign` `focus` `ratios` `href`                                                                                                      |
| `Radar`           | `measures` `series`                     |                                                                                                                                             |
| `Flow`            | `links`                                 | `tone`                                                                                                                                      |
| `Swarm`           | `groups`                                | `max`                                                                                                                                       |
| `Spans`           | `data` `name` `start` `end` `value`     | `now` `from` `detail` `tone` `href` `timeZone`                                                                                              |

A property that reads a row takes the name of a column. Charts without a value axis also accept a
function, such as `value={(row) => row.paid - row.refunded}`. Marks on axes accept only a name,
because the name identifies a series while the chart changes.

`pace` of `Goal` is a list with the total after each step until the goal is due, and `null` for the
steps ahead.

`Root` also accepts `xTo`, a column with the end of each row. Bars then cover parts of different
width, as the steps of `Spread` can have them.

### Stylesheets

JSR packages cannot import CSS. The package therefore holds each stylesheet as a generated module
whose name ends in `.sheet.ts` and whose default export is the CSS as text. A chart imports the
module of its own styles. `createNetScriptVitePlugin` replaces such a module of a `@netscript/`
package with an import of real CSS, in the client and in the server build. Vite then bundles, splits
and caches it like the CSS of the app, and no CSS text stays in the script.

The plugin follows these rules:

1. It recognises the module by its resolved id without the prefix `\0` and without a query. The id
   is a path in the workspace or under `.fresh/jsr/`, where Fresh keeps modules from JSR.
2. The stylesheet has an id of its own without `\0`, because the development server answers a link
   to such an id with HTML. The plugin resolves and loads the id before the resolver of Fresh sees
   it.
3. A change of a `.sheet.ts` file in a workspace invalidates the stylesheet, so the page updates
   without a reload.
4. Each stylesheet starts with the same `@layer ns-chart.base, ns-chart.axis, ns-chart.question;`
   and puts its rules into one of these layers. Vite loads the files in another order in development
   than in a build.

The positions of marks are computed in CSS, so styles and components must have the same version.
This is the reason to ship them together. Copied stylesheets, as `@netscript/fresh-ui` has them,
would keep an old version after an update of the package.

The root of a chart has the class `ns-plot` and `data-scope='plot'`. The registry component
`chart-block` uses the class `ns-chart`, and `chart` uses `data-scope='chart'`. An app can have both
during a migration.

### Scales in CSS

The server does not know the width of a chart. Other libraries draw after a script has measured the
container, or scale a fixed drawing together with its text. Here the browser computes the positions:

1. The model maps rows to axis units. A mark holds its place as numbers: `--u` on the horizontal
   axis, `--v` on the vertical axis. Only the names that the stylesheet needs for a movement are
   registered: `--ns-plot-u`, `--ns-plot-v` and `--ns-plot-grow`. A registered name applies to the
   whole page, so it carries the prefix of the package.
2. The frame holds the visible range as `--x0`, `--x1`, `--y0` and `--y1`.
3. CSS computes the position as `(u - x0) / (x1 - x0)` of the plot.

Bars, points and labels are HTML elements. A filled area is an HTML element with a `clip-path` that
stretches with it. A line is an SVG path with `vector-effect: non-scaling-stroke`, so its width
stays the same. Text is always HTML and never scales.

A zoom, a live window and a change of the value range write four numbers on one element. The marks
are not rendered again. The number of axis labels follows the width of the chart through container
queries.

### Labels

A label never lies on data and never covers it, in any form, at any width and in both directions of
text:

- The label of the value that a chart marks has one line: the value, then the date. It stands right
  above the mark when nothing in the plot is higher. Otherwise it stands in a row above the plot,
  with a thin line down to the mark.
- A note and a rule at a position of the horizontal axis have a row of their own above the plot. The
  rows depend on the marks and not on the data, so a chart keeps its height in every state.
- A rule at a value, such as a goal, has its label in the legend beside a sample of its line.
- While a reader looks at another value, the readout shows it and the first label steps back.
- The readout never covers the points that it describes. In a chart from 480 px wide, it stands
  beside them, takes at most 45 percent of the plot and shortens a long name. In a narrower chart,
  it stands above the plot, in the place of the legend. A container query chooses the place. The
  legend and the table have every name in full.
- The readout has every digit of a number. The change of a long number goes below it, and a number
  that is wider than the card goes on in the next line. While a reader compares two positions, a
  narrow chart needs more lines above its plot. It counts the characters of its texts and keeps this
  height free.
- The ticks of an axis of numbers are never closer to each other than the rows, and the text of a
  tick names its exact place. Steps that are 1 wide have whole numbers.
- The name or the total of a group that has no room is left out and never cut. The table has both.

### Data

- `x` names a column with `Date`, `number` or `string`. A string is a category in the order of the
  rows.
- Every other column holds `number` or a decimal number as text, such as `'1049.90'`. A single value
  keeps its exact digits in the readout and in the table. Sums and changes are computed as `number`.
  An app that needs an exact total passes it as `figure`.
- `null` is a gap. The line stops, a bar is left out, and the readout shows a dash. A missing value
  is never zero.
- A pointer within the width of a bar reads this bar, also when the bars have different widths.
  Between two bars, it reads the nearest one. Linked charts follow the same rule.
- `timeZone` decides where a day, a week or a month starts, also on the two days of a clock change.
- `view` shows a part of the axis. Rows outside it stay in the model, so a zoom needs no request.
- `format` takes `Intl.NumberFormatOptions`, and `locale` sets the language of numbers and dates.

| Data                                                      | Result                                                           |
| --------------------------------------------------------- | ---------------------------------------------------------------- |
| Rows in another order than time                           | The chart sorts a copy                                           |
| Two rows with the same position                           | The later row applies, with a warning in development             |
| One row                                                   | One point or bar in the middle, with its label                   |
| Every value is zero                                       | The baseline, with an axis from 0 to 1                           |
| Every value is `null`, or no row                          | The state `empty`                                                |
| Only zero and negative values with `scale='log'`          | The state `empty`                                                |
| A stack with `scale='log'`                                | A linear scale, with a warning in development                    |
| `NaN`, `Infinity`, text that is not a number              | A gap, with a warning in development                             |
| Zero or a negative value with `scale='log'`               | A gap. It does not change the ends of the axis                   |
| A negative part in `Share`, `Funnel` or a stack of `Rows` | No area. The text shows the value, with a warning in development |
| An hour that a clock change repeats                       | Both hours, each at its own position                             |
| An unknown time zone                                      | The `RangeError` of `Intl`                                       |
| The same name twice in `Ranking`                          | Two rows                                                         |
| A value between two gaps                                  | A dot of 6 px, in a line and in an area                          |
| `units` with a count that is not a multiple of it         | The last dot is cut to the part that is left, a third or more    |
| `units` with a negative value                             | Bars, with a warning in development                              |
| A group without any value                                 | No sum in the chart, and a dash in the table                     |
| A group that is partly in view                            | Its name, its place and its sum come from the rows in view       |

A bar is never wider than its part of the axis. The gap between two bars closes before a bar gets
thinner than 1 px. With 150 visible rows or more, a chart with bars warns in development that a line
is easier to read.

A series with more than 1,200 rows is drawn from the minimum and the maximum of each of 600
sections, so peaks stay. The table shows the first 500 rows of the visible part and says how many
there are. The app can offer the complete data as a file in `footer`. `Scatter` draws every point
and warns in development above 2,000.

### States of the data

`status` is `ready`, `loading`, `empty`, `unavailable` or `partial`. The chart keeps its size in all
of them. `loading` sets `aria-busy`, `unavailable` is announced as an alert, and a blank chart never
shows an old number. Without `status`, a chart with no rows is `empty`.

### Reading a chart

One machine holds the state for pointer, touch and keyboard:

| State        | Point at the pinned value | Point at another value | Press                                         | Leave    | Escape |
| ------------ | ------------------------- | ---------------------- | --------------------------------------------- | -------- | ------ |
| `idle`       |                           | `inspecting`           | `pinned`                                      | `idle`   | `idle` |
| `inspecting` |                           | `inspecting`           | `pinned`                                      | `idle`   | `idle` |
| `pinned`     | `pinned`                  | `comparing`            | `pinned`, or `inspecting` on the pinned value | `pinned` | `idle` |
| `comparing`  | `pinned`                  | `comparing`            | `pinned`, or `inspecting` on the pinned value | `pinned` | `idle` |

The state holds values of the axis and no pixels. A chart can therefore change its width, range or
data while a value is pinned, and linked charts with other rows find the same moment.
`@netscript/charts/questions` exports the transition function. It has no access to the document, so
tests cover the whole table.

Fresh stops a page whose component has an event handler outside an island. The chart adds its
handlers only in the browser, so the same component works in both places.

### Movement

Each chart has one critically damped spring. Every change starts from the present position with the
present speed, so a second click during a movement does not jump. Marks have stable keys. A bar for
12 May stays the same element when the range changes. With `prefers-reduced-motion`, the chart shows
the result at once, and a live chart moves once each second.

### Accessibility

- A chart is a `figure` named by its title. The table in `details` holds everything that the chart
  draws: the values of every series, the total of each stack, earlier values, the measure of `Strip`
  and the totals of `Groups`.
- Arrow keys, Home and End move through the values of an axis by a transparent range input. Its
  value text has the date, the series and the numbers. Enter pins a value and Escape releases it.
- Charts without a value axis have no pointer state. They write each value as text: in the drawing,
  in a list, in a real table, or for `Radar`, `Flow` and `Swarm` in a text that only screen readers
  get.
- The legend consists of checkboxes. A series differs from another one by its label and, for lines,
  by a dash or its end label, never by colour alone.
- Targets are at least 44 by 44 px with a coarse pointer.
- Positions use logical properties, and time runs from right to left in right-to-left text.
- Every text with words and numbers has its own direction, so it stays in order inside a page from
  right to left.
- With `forced-colors`, marks use system colours and keep their outlines. A line on a bar of the
  same colour has an edge in the colour of the surface.
- On paper, marks and the legend keep their colours with the default settings of the browser. The
  charts of a dark theme have dark marks on white.

`messages` replaces the texts of the package, such as "Loading", "Values as a table", "Pause" and
"No data yet". A text can have a placeholder, such as `{date}` in "Change since {date}". The
defaults are English. `ChartProvider` accepts the texts for all charts, so an app sets them once for
each language.

### Settings of a theme

| Setting     | Values                                             |
| ----------- | -------------------------------------------------- |
| `marks`     | `solid` `soft` `ticks` `squares` `hatch` `outline` |
| `axis`      | `left` `right` `inside` `none`                     |
| `grid`      | `lines` `dashed` `dots` `none`                     |
| `readout`   | `card` `dark` `flag` `note` `cross`                |
| `curve`     | `smooth` `straight` `step`                         |
| `highlight` | `none` `peak`                                      |
| `forms`     | One form for each question                         |

`ChartProvider` renders an element with `display: contents` and the attributes `data-chart-marks`,
`data-chart-axis`, `data-chart-grid` and `data-chart-readout`. The stylesheets read them, so a style
of a theme can select them too. For each attribute, the nearest element that has it applies. Each
one has its own `@scope` rules with the next element that has the same attribute as their limit, and
the default is outside `@scope`.

`forms`, `curve` and `highlight` change the HTML, so a chart needs them while it renders. Preact
context does not cross from a page into the script of an island. `ChartProvider` therefore writes
these three settings, `locale`, `timeZone` and `messages` as JSON with a fixed id in front of its
children. A chart in an island reads the context of the island first, then this JSON.

- `ChartProvider` stands once in the app shell. The shell stays in the document when a partial
  changes, also for a deferred island.
- `ChartScope` sets the same settings for a part of an island and writes no JSON. A page can use it
  around charts that are not in an island.
- A deferred part is rendered without the app shell, so the server does not know the settings there.
  Its charts need a `ChartScope` with the same values. The browser reads the JSON of the shell, and
  without the scope the form changes after the island loads.
- For a single chart, `form` is enough. It keeps that form in every theme.

In development, a chart compares its form with the HTML of the server after hydration and names the
cause in the console when they differ.

Colours, type and spacing come from the roles of the theme. The stylesheet reads `--ns-*` roles for
its defaults, and a theme can set a `--ns-chart-*` variable to change only the charts:

| Variable                                                                                   | Default                                                         |
| ------------------------------------------------------------------------------------------ | --------------------------------------------------------------- |
| `--ns-chart-1` to `--ns-chart-8`, `--ns-chart-grid`, `--ns-chart-axis`, `--ns-chart-track` | Exist today in every theme                                      |
| `--ns-chart-surface`, `--ns-chart-ink`, `--ns-chart-label`                                 | `--ns-card`, `--ns-card-fg`, `--ns-muted-fg`                    |
| `--ns-chart-up`, `--ns-chart-down`                                                         | `--ns-success-text`, `--ns-destructive-text`                    |
| `--ns-chart-late`, for the marks of late rows                                              | `--ns-destructive`                                              |
| `--ns-chart-bar-radius`, `--ns-chart-gap`                                                  | `--ns-radius-sm`, `--ns-space-3`                                |
| `--ns-chart-text`, `--ns-chart-title`, `--ns-chart-figure`                                 | `--ns-text-caption`, `--ns-text-label`, `--ns-text-kpi-sm`      |
| `--ns-chart-spring`                                                                        | `--ns-motion-easing-settle`                                     |
| `--ns-chart-flow`                                                                          | `1`, or `-1` from right to left                                 |
| `--ns-chart-bar`, `--ns-chart-line`, `--ns-chart-dash`, `--ns-chart-height`                | Share of the step, line width, dash pattern, height of the plot |

In a dark theme, the grid and the tracks get 8 percent of the text colour in addition, because a
chart stands on a card that is lighter than the page. They are then as visible as in a light theme.

The sequential and diverging ramps that exist in every theme colour `Hours`, `Days` and `Cohort`.

### Browsers

The drawing needs container queries, `:has()`, `subgrid`, `color-mix()` and registered custom
properties. All current browsers have them since 2024. Settings that apply to one part of a page
also need `@scope`. Without it, marks, axis, grid and readout have their defaults. Forms, variables
and colours still apply.

Without a script, every chart is complete except for pointing, pinning, zooming, hiding a series and
live movement. Without styles, the title, the number and the values remain.

### Security

- Positions are numbers in `style` attributes. An app with a content security policy needs
  `style-src-attr 'unsafe-inline'`. Scripts and stylesheets can stay strict, because the package
  adds neither inline. No text from the data goes into a `style` attribute.
- The JSON of `ChartProvider` is in a `script` element of the type `application/json`, which
  browsers do not run. Every `<` in it is written as `\u003c`, so a text cannot close the element.
- `href` accepts relative addresses, `http:`, `https:`, `mailto:` and `tel:`. A row with another
  address shows its name as text.
- The id of a chart is computed from its title, its form and its values, so the server and the
  browser get the same one. The ids of clip paths consist of this id and a counter. Names of columns
  are not part of them. Two charts of a page that have everything in common need the property `id`,
  and the package warns in development when an id repeats.

### Generated interfaces

`./a2ui` contains a JSON Schema and a renderer for each component. The contract format of
`@netscript/fresh-ui/contracts` has no types for rows, columns and ranges, so the entries are
written beside the components and a test compares them with the property types. An app passes this
catalog and the one of Fresh UI to `composeA2uiCatalogs`, which returns the list of catalogs for the
surface.

Columns are names, so a chart from an agent is plain JSON. Properties that take a function, and
`href`, are not in the catalog. The renderer turns ISO 8601 text into dates for `x` of `OverTime`,
`day` of `Days`, and `view`. A date without a time is the start of that day in `timeZone`. Text that
is not a date is a gap.

### Changes in other packages

| Package                              | Change                                                                                                                                                                                                                                                                                                        |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@netscript/fresh`                   | `createNetScriptVitePlugin` turns `.sheet.ts` modules of `@netscript/` packages into CSS                                                                                                                                                                                                                      |
| `@netscript/fresh-ui`, components    | `chart`, `chart-block` and `donut` leave the registry, the bundles `foundation`, `ai` and `data-display`, and the dependencies of `message`, `chat-render`, `render-ui` and `a2ui-surface`. `message` gets a property for the component that draws its chart block, and shows the values as a list without it |
| `@netscript/fresh-ui`, catalog       | The contracts and the A2UI renderers `Chart`, `ChartBlock` and `Donut` leave with their rules in `a2ui-surface.css`. An app that shows charts from an agent adds the catalog of `@netscript/charts`                                                                                                           |
| `tools/docs-site/fresh-ui`           | `chartsCss` and `CHART_CSS_ITEMS` are deleted. The test of both CSS budgets keeps `blocksCss`. `componentCss` goes down by the bytes of the three stylesheets                                                                                                                                                 |
| `@netscript/cli`                     | `init` adds the package and the provider, and connects `message` with `Ranking` and `OverTime`. `ui:theme` and `ui:apply` write the chart settings to `lib/theme/settings.ts`. New: `ui:migrate charts`                                                                                                       |
| Theme builder                        | Its list of settings reads `@netscript/charts/questions`                                                                                                                                                                                                                                                      |
| `docs/design-system/ARCHITECTURE.md` | `@netscript/charts` is an imported package with the layers L0 to L2 of charts, and not a pack of copied components. Dashboard blocks that contain charts stay in L4                                                                                                                                           |

The two deprecated ways to show a `render_ui` payload keep working. The block `chart` has rows with
a label and a value, and today it draws horizontal bars:

- `renderUiPayload` and `RenderUiSurface` show the title and a description list with the label and
  the value of each row. The bars leave with the rules of `.ns-chart`.
- `adaptRenderUiPayloadToA2ui` gets the option `chartCatalogId`. `@netscript/charts/a2ui` exports
  the value as `CHARTS_CATALOG_ID`. With it, the block becomes `Ranking` of that catalog, with
  `name: 'label'` and `value: 'value'`. `data` has the rows of the payload, or `[]` when they are
  missing or not an array. `title` is the one of the payload, or `Chart` when it has none. Without
  the option, the block becomes the `List` of the basic catalog, with one `Text` for the title and
  one for each row, such as `Basel: 42`.

`OverTime` is never chosen here, because the payload has no dates and no variant.

### Size and speed

Compressed with gzip, without Preact, measured in the package as Vite builds it for an app:

| Import                       | Script  | Limit in CI |
| ---------------------------- | ------- | ----------- |
| `createChart`                | 15.1 KB | 15.5 KB     |
| `./over-time`                | 17.0 KB | 17.5 KB     |
| `./spread`                   | 16.3 KB | 16.5 KB     |
| `./trend`                    | 1.7 KB  | 4.5 KB      |
| `./share`                    | 3.7 KB  | 4.5 KB      |
| `./goal`                     | 3.6 KB  | 4.5 KB      |
| `./funnel`                   | 2.9 KB  | 4.5 KB      |
| `./ranking`, with nine forms | 5.1 KB  | 5.2 KB      |
| `./hours`, with six forms    | 5.8 KB  | 6 KB        |
| `./cohort`, with six forms   | 5.4 KB  | 5.5 KB      |
| `./days`                     | 3.7 KB  | 4.5 KB      |
| `./compare`                  | 4.5 KB  | 4.5 KB      |
| `./rows`                     | 4.1 KB  | 4.5 KB      |
| `./scatter`                  | 6.0 KB  | 6 KB        |
| `./radar`                    | 2.9 KB  | 4.5 KB      |
| `./flow`                     | 3.5 KB  | 4.5 KB      |
| `./swarm`                    | 3.5 KB  | 4.5 KB      |
| `./spans`                    | 3.8 KB  | 4.5 KB      |
| Every stylesheet             | 30.3 KB | 31 KB       |

`Hours` and `Cohort` have higher limits than the other components without axis marks. Each of them
has six forms, and the forms with a drawing load the code for lines and for names along an edge.

The stylesheets cover narrow charts, forced colors and print for all seventeen components. Rules
that several components use stand once in `styles/figure`.

A page that uses no island sends no script for its charts.

A prototype of the plugin was tested in a new app with a copy of the package in its workspace:
`OverTime` and `Share` in a page, and `OverTime` in an island. The styles of these two components
were there in development and in the build, and the island kept the form of the theme after
hydration. A package from JSR and an island of a package were not part of this test. The first step
of the implementation covers them.

Rendering `OverTime` on the server took 7 ms for 500 rows, 28 ms for 10,000 rows and 99 ms for
100,000 rows. The HTML had 54 KB, 50 KB and 50 KB.

### Checks

| Check                                                                                                                                                                                                                                               | Covers                                                                        |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| State machine, ticks, time zones, gaps, logarithmic scale, reduction of long series                                                                                                                                                                 | Unit tests without a browser                                                  |
| A wrong column or a text column for numbers                                                                                                                                                                                                         | Compile tests                                                                 |
| No cut or overlapping text from 290 to 1,240 px, with five sets of settings                                                                                                                                                                         | Chromium, Firefox, WebKit                                                     |
| The readout beside its points and inside the chart, its texts inside the card, in every form at 290, 390, 480 and 1,240 px                                                                                                                          | Chromium, Firefox, WebKit                                                     |
| The colours of marks and legend on paper, light and dark                                                                                                                                                                                            | Chromium, Firefox, WebKit                                                     |
| No text on data in any form at 20 widths, left to right and right to left                                                                                                                                                                           | Chromium, Firefox, WebKit                                                     |
| Every form in light, dark, right to left, forced colours and each state                                                                                                                                                                             | Chromium, with pictures                                                       |
| Pointer, touch, keyboard, legend, zoom, linked charts, reduced motion                                                                                                                                                                               | Chromium, Firefox, WebKit. Touch not in Firefox, which has no emulation of it |
| A new app with the package from JSR and a chart in a page, in an island and in an island of a package: styles in development and in the build, equal HTML before and after hydration, partial navigation, strict policy for scripts and stylesheets | Scaffold suite and Chromium                                                   |
| Each row of the table of unusual data                                                                                                                                                                                                               | Unit tests                                                                    |
| The page without a script                                                                                                                                                                                                                           | Chromium, Firefox, WebKit                                                     |
| Axe with no finding                                                                                                                                                                                                                                 | Chromium                                                                      |
| Script time for each frame of two live charts                                                                                                                                                                                                       | Chromium, against a limit that the first run on the CI runner sets            |
| Sizes in the table above                                                                                                                                                                                                                            | Build                                                                         |

## Drawbacks

- NetScript maintains scales, time zones and chart interaction itself. A library would bring
  corrections from a larger group of users.
- Positions computed in CSS are unusual. A contributor must read the section on scales before a
  change to a mark.
- 79 forms need pictures in five sets of settings. A theme author sees the result of a setting only
  on the shared screens.
- The browser computes the style of each mark. A chart with several thousand visible elements is
  slower than one on a canvas. `OverTime` reduces its points for this reason. `Scatter` is made for
  up to 2,000.

## Rationale and alternatives

**TanStack Charts.** It has a good model of marks, and five ideas of this design come from it:
stable keys, a window that rolls with time, a cursor shared by value, pinning, and the minimum and
maximum of long series. The library, its Preact adapter and the tooltip have 33.9 KB compressed,
against 17.0 KB for `OverTime`. It computes the layout in script for a given width, so the HTML of
the server fits one width only. Its options are an object. Here, marks are JSX children, and a theme
changes them with CSS.

**Recharts, Visx, Chart.js.** Recharts and Visx need React compatibility and measure the container
in the browser. Chart.js draws on a canvas, which has no text for screen readers and no styles from
the theme.

**Copied components or stylesheets.** The design system plans `@netscript/charts` as a pack of
copied components. An app would then own about 1,400 lines of scale and interaction code, and a
correction would have to be merged into each app. Copied stylesheets have the same problem, because
the scales are in CSS, and `ui:update` skips a file that the app has edited. Variables, attributes
and the cascade layer give an app the same freedom without a copy.

**Extending the three registry components.** Their point type has no time and no numbers on the
horizontal axis. A new type breaks their users in the same way as a new component.

**No change.** The starters, the theme builder and the benchmark page would each keep their own
charts.

## Breaking changes and migration

The package is new. These items change in `@netscript/fresh-ui`:

| Today                                        | After                                                                                                                       |
| -------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| `chart` with `type='area'` or `'line'`       | `OverTime`, with a column for each series                                                                                   |
| `chart-block` with `variant='bar'`           | `Ranking`                                                                                                                   |
| `chart-block` with `variant='column'`        | `OverTime` with `form='bars'`. `x` can be a date or a name                                                                  |
| `donut`                                      | `Share`                                                                                                                     |
| The chart block of `message`                 | The same block. The app passes the component that draws it: `Ranking` for `bar`, `OverTime` with `form='bars'` for `column` |
| The block `chart` of `render_ui`             | `Ranking` with `chartCatalogId`, a list without it                                                                          |
| Blocks `donut` and `line` of the chat parser | The same format. The guide maps them to `Share` and `OverTime`                                                              |

An app keeps the files that it has copied, and they continue to work beside the package. The three
items leave the registry in the release that adds the package. `ui:add chart` then names the
replacement. `ui:migrate charts` adds the package, changes the imports, and lists each place where
the data needs a decision. The release notes show the table above with code.

## Prior art

- [Observable Plot](https://observablehq.com/plot/) composes a chart from marks over rows with named
  columns.
- [TanStack Charts](https://tanstack.com/charts/latest) is described above.
- [Ark UI](https://ark-ui.com/) and `@netscript/fresh-ui/interactive` separate the machine, the
  parts and the style.
- [Charts.css](https://chartscss.org/) styles a table as a chart without script. It has no time axis
  and no interaction.

## Unresolved questions

- The limit for script time in each frame. The first measurement ran on a server with other work on
  it, and needs a repetition on the CI runner.
- Reading order and wording with NVDA, VoiceOver and TalkBack. The roles and texts are tested, a
  person with a screen reader has not used the charts yet.

## Future possibilities

- A canvas layer for marks with more than 2,000 points, behind the same mark names.
- An image of a chart for an email or a report, drawn on the server.
- Maps, and a card that compares several totals.
- The same stylesheet modules for other packages that bring components.
