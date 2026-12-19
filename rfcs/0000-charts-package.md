---
rfc: 0000
title: Chart package
status: Draft
authors: ['@rickylabs']
created: 2026-12-19
tracking-issue: https://github.com/rickylabs/netscript/issues/3088
target-milestone: Design System
---

# Chart package

## Summary

`@netscript/charts` draws the charts of NetScript apps, starters and documentation pages. It has
twelve components for questions such as "how does it change over time" and "which is first", four
components for special plots, and marks to compose other charts. The server sends a finished chart
as HTML, which is correct at every width before a script runs. A theme chooses the form, the axes
and the fills of all charts in one place. The package depends only on Preact and replaces `chart`,
`chart-block` and `donut` in the `@netscript/fresh-ui` registry.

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
netscript ui:add @netscript/charts/over-time
```

The command adds `@netscript/charts` to the imports of the app and copies its stylesheets into
`assets/`. An app created by `netscript init` already has both.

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

In a page, this is a complete chart with axes, a legend and a table of the values. In an island,
readers can also point at a value, pin it, compare two dates and hide a series. The code of the
chart is the same in both places.

| Component  | Question                                  | Forms, the first one is the default                                                       |
| ---------- | ----------------------------------------- | ----------------------------------------------------------------------------------------- |
| `OverTime` | How does it change over time?             | `area` `pair` `line` `bars` `slim` `diff` `stack` `brush` `weeks` `pills` `limit` `level` |
| `Trend`    | Up or down? A small chart beside a number | `line` `bars` `area` `ruler` `meter` `none`                                               |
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

`Scatter`, `Radar`, `Flow` and `Swarm` have one form each.

### Let the theme choose the form

`ui:theme` writes the chart settings of the app to a file. The layout gives them to every chart:

```tsx
// lib/theme/charts.ts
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
<ChartProvider settings={charts}>
  <Component />
</ChartProvider>;
```

A chart uses the first form that it finds in this order: the `form` property, the settings of the
theme, the form that fits the data, the default of its question. A form can need more than the app
has. `weeks` needs `groups`, for example, and without them `OverTime` draws `bars`. An unknown name
falls through to the next step, so a code from a newer theme builder still gives a working page.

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

`chart.place(x, y)` returns the style for a position on the axes. The mark then follows every change
of the axes without code of its own.

## Reference-level explanation

### Package

`packages/charts` is an Archetype 4 package (Public DSL / Builder), like `packages/fresh-ui`. Its
only runtime dependency is `preact`. `./registry` and `./a2ui` also import types and the catalog
compiler from `@netscript/fresh-ui`. The dependency has one direction: `@netscript/fresh-ui` never
imports the package.

```text
packages/charts/
  mod.ts  deno.json  README.md  contracts.json
  src/domain/       questions, settings, row types, state machine
  src/model/        rows to axis units, ticks, paths, tiles, spring
  src/axis/         root, marks, readout, legend, table
  src/questions/    up to twelve files, one for each question
  src/plots/        scatter, radar, flow, swarm
  src/registry/     registry pack and its generated content
  src/a2ui/         catalog entries
  styles/           base.css, axis.css and one file for each component
  tests/
```

| Export                                                                       | Content                                                                      | Imports Preact |
| ---------------------------------------------------------------------------- | ---------------------------------------------------------------------------- | -------------- |
| `.`                                                                          | `createChart`, `createMark`, `useChartLink`, `ChartProvider` and their types | Yes            |
| `./marks`                                                                    | `Between`, `Groups`, `Strip`, `Brush`                                        | Yes            |
| `./over-time`, `./trend`, `./share` and one subpath for each other component | The component and its property types                                         | Yes            |
| `./questions`                                                                | `CHART_QUESTIONS`, `CHART_SETTINGS`, `FormOf`, the state machine             | No             |
| `./registry`                                                                 | `CHART_REGISTRY_PACK`                                                        | No             |
| `./a2ui`                                                                     | Catalog and renderers for the question components                            | Yes            |

The root export does not contain the sixteen components. An import of one of them never loads
another one, also in tools that do not remove unused code. `./questions` is data without Preact.
`THEME_SETTINGS` of the theme builder, the CLI and the tests read their lists from it.

### Code and stylesheets

| Part                                     | Delivery                                                     | Reason                                                                          |
| ---------------------------------------- | ------------------------------------------------------------ | ------------------------------------------------------------------------------- |
| Components, marks, state machine, scales | Package import                                               | A correction to reading, keyboard or time zones reaches an app with the version |
| Stylesheets                              | Registry pack, copied by `ui:add` and renewed by `ui:update` | An app and a theme edit CSS, as with every other component                      |

This changes the entry for `@netscript/charts` in `docs/design-system/ARCHITECTURE.md`. The package
ships layers L0 and L1, and its pack ships the stylesheets of L3. Dashboard blocks that contain
charts stay in L4. The CLI registers the pack and loads it when an item names it. The budget
`chartsCss` moves from `packages/fresh-ui` to the package.

The positions of marks are computed in CSS, so a stylesheet and the package must fit. `base.css`
sets `--ns-chart-contract: 1`. In development, the chart compares this number with its own and
writes the `ui:update` command to the console when they differ. The number changes only when an
existing stylesheet would draw a wrong value.

### Scales in CSS

The server does not know the width of a chart. Other libraries draw after a script has measured the
container, or scale a fixed drawing together with its text. Here the browser computes the positions:

1. The model maps rows to axis units. A mark holds its place as registered numbers: `--u` on the
   horizontal axis, `--v` on the vertical axis.
2. The frame holds the visible range as `--x0`, `--x1`, `--y0` and `--y1`.
3. CSS computes the position as `(u - x0) / (x1 - x0)` of the plot.

Bars, points and labels are HTML elements. A filled area is an HTML element with a `clip-path` that
stretches with it. A line is an SVG path with `vector-effect: non-scaling-stroke`, so its width
stays the same. Text is always HTML and never scales.

A zoom, a live window and a change of the value range write four numbers on one element. The marks
are not rendered again. The number of axis labels follows the width of the chart through container
queries.

### Data

- `x` names a column with `Date`, `number` or `string`. A string is a category in the order of the
  rows.
- Every other column holds `number` or a decimal number as text, such as `'1049.90'`. Text keeps its
  exact digits in the readout and in the table.
- `null` is a gap. The line stops, and the readout shows a dash. A missing value is never zero.
- `timeZone` decides where a day, a week or a month starts, also on the two days of a clock change.
- `scale='log'` accepts positive values. Other values are gaps.
- `view` shows a part of the axis. Rows outside of it stay in the model, so a zoom needs no request.
- `format` takes `Intl.NumberFormatOptions`, and `locale` sets the language of numbers and dates.

A series with more than 1,200 rows is drawn from fewer points. It is reduced to the minimum and the
maximum of each of 600 sections, so peaks stay. The table shows 500 rows and says how many there
are. The app can offer the complete data as a file in `footer`.

### States of the data

`status` is `ready`, `loading`, `empty`, `unavailable` or `partial`. The chart keeps its size in all
of them. `loading` sets `aria-busy`, `unavailable` is announced as an alert, and a blank chart never
shows an old number. Without `status`, a chart with no rows is `empty`.

### Reading a chart

One machine holds the state for pointer, touch and keyboard:

| State        | Point at a value              | Press                                       | Leave    | Escape |
| ------------ | ----------------------------- | ------------------------------------------- | -------- | ------ |
| `idle`       | `inspecting`                  | `pinned`                                    | `idle`   | `idle` |
| `inspecting` | `inspecting`                  | `pinned`                                    | `idle`   | `idle` |
| `pinned`     | `comparing`, on another value | `pinned`, or `inspecting` on the same value | `pinned` | `idle` |
| `comparing`  | `comparing`                   | `pinned`                                    | `pinned` | `idle` |

The state holds values of the axis and no pixels. A chart can therefore change its width, range or
data while a value is pinned, and linked charts with other rows find the same moment.
`@netscript/charts/questions` exports the transition function. It has no access to the document, so
tests cover the whole table.

### Movement

Each chart has one critically damped spring. Every change starts from the present position with the
present speed, so a second click during a movement does not jump. Marks have stable keys. A bar for
12 May stays the same element when the range changes. With `prefers-reduced-motion`, the chart shows
the result at once, and a live chart moves once each second.

### Accessibility

- A chart is a `figure` named by its title. The table in `details` holds the values of every series.
- Arrow keys, Home and End move through the values by a transparent range input, whose value text
  has the date, the series and the numbers. Enter pins a value and Escape releases it.
- The legend consists of checkboxes. A series differs from another one by its label and, for lines,
  by a dash or its end label, never by colour alone.
- Targets are at least 44 by 44 px with a coarse pointer.
- Positions use logical properties, and time runs from right to left in right-to-left text.
- With `forced-colors`, marks use system colours and keep their outlines.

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
of a theme can select them too. The nearest provider applies. The rules use `@scope` with the next
provider as their limit.

Preact context does not cross from a page into the script of an island. `ChartProvider` therefore
also writes `forms`, `curve` and `highlight` as JSON into the page. A chart in an island reads the
context first and then the JSON of the outermost provider, so the server and the browser choose the
same form.

Colours, type and spacing come from the roles of the theme. The stylesheet reads `--ns-*` roles for
its defaults, and a theme can set a `--ns-chart-*` variable to change only the charts:

| Variable                                                                                   | Default                                                         |
| ------------------------------------------------------------------------------------------ | --------------------------------------------------------------- |
| `--ns-chart-1` to `--ns-chart-8`, `--ns-chart-grid`, `--ns-chart-axis`, `--ns-chart-track` | Exist today in every theme                                      |
| `--ns-chart-surface`, `--ns-chart-ink`, `--ns-chart-label`                                 | `--ns-card`, `--ns-card-fg`, `--ns-muted-fg`                    |
| `--ns-chart-up`, `--ns-chart-down`                                                         | `--ns-success-text`, `--ns-destructive-text`                    |
| `--ns-chart-bar-radius`, `--ns-chart-gap`                                                  | `--ns-radius-sm`, `--ns-space-3`                                |
| `--ns-chart-text`, `--ns-chart-title`, `--ns-chart-figure`                                 | `--ns-text-caption`, `--ns-text-label`, `--ns-text-kpi-sm`      |
| `--ns-chart-spring`                                                                        | `--ns-motion-easing-settle`                                     |
| `--ns-chart-bar`, `--ns-chart-line`, `--ns-chart-dash`, `--ns-chart-height`                | Share of the step, line width, dash pattern, height of the plot |

The sequential and diverging ramps that exist in every theme colour `Hours`, `Days` and `Cohort`.

### Browsers

The drawing needs container queries, `:has()`, `subgrid`, `color-mix()` and registered custom
properties. All current browsers have them since 2024. Two newer features have a replacement:

| Feature            | Without it                                                                       |
| ------------------ | -------------------------------------------------------------------------------- |
| Anchor positioning | The readout stands inside the plot and changes sides at the middle               |
| `@scope`           | Marks, axis, grid and readout have their defaults, forms and colours still apply |

Without a script, every chart is complete except for pointing, pinning, zooming, hiding a series and
live movement. Without styles, the title, the number and the table remain.

### Generated interfaces

`contracts.json` describes the sixteen components in the format of `@netscript/fresh-ui/contracts`.
`./a2ui` compiles the catalog from it and provides the renderers. `composeA2uiCatalogs` joins this
catalog with the one of Fresh UI. Columns are names, so a chart from an agent is plain JSON. For the
`x` column of `OverTime`, the renderer turns ISO 8601 text into dates. Properties that take a
function are not in the catalog.

### Size and speed

Measured on 2026-12-19 with a working version of every component above, bundled with esbuild and
compressed with gzip, without Preact:

| Import                                                                                                        | Script        | Limit in CI |
| ------------------------------------------------------------------------------------------------------------- | ------------- | ----------- |
| `createChart`                                                                                                 | 12.2 KB       | 14 KB       |
| `./over-time`                                                                                                 | 13.6 KB       | 15.5 KB     |
| `./share`, `./goal`, `./trend`, `./funnel`, `./rows`, `./compare` and the other components without axis marks | 1.7 to 3.8 KB | 4.5 KB each |
| Every component                                                                                               | 24.1 KB       | 28 KB       |
| Every stylesheet                                                                                              | 18.4 KB       | 21 KB       |

A page that uses no island sends no script for its charts.

Rendering `OverTime` on the server took 7 ms for 500 rows, 28 ms for 10,000 rows and 99 ms for
100,000 rows. The HTML had 54 KB, 50 KB and 50 KB.

### Checks

| Check                                                                               | Covers                                                             |
| ----------------------------------------------------------------------------------- | ------------------------------------------------------------------ |
| State machine, ticks, time zones, gaps, logarithmic scale, reduction of long series | Unit tests without a browser                                       |
| A wrong column or a text column for numbers                                         | Compile tests                                                      |
| No cut or overlapping text from 290 to 1,240 px, with five sets of settings         | Chromium, Firefox, WebKit                                          |
| Every form in light, dark, right to left, forced colours and each state             | Chromium, with pictures                                            |
| Pointer, touch, keyboard, legend, zoom, linked charts, reduced motion               | Chromium, Firefox, WebKit                                          |
| HTML of the server and the first render in an island are equal                      | Chromium, with and without settings                                |
| The page without a script and without anchor positioning                            | Chromium                                                           |
| Axe with no finding                                                                 | Chromium                                                           |
| Script time for each frame of two live charts                                       | Chromium, against a limit that the first run on the CI runner sets |
| Sizes in the table above                                                            | Build                                                              |

## Drawbacks

- NetScript maintains scales, time zones and chart interaction itself. A library would bring
  corrections from a larger group of users.
- Positions computed in CSS are unusual. A contributor must read the section on scales before a
  change to a mark.
- 79 forms need pictures in five sets of settings. A theme author sees the result of a setting only
  on the shared screens.
- The browser computes the style of each mark. A chart with several thousand visible elements is
  slower than one on a canvas. `OverTime` reduces its points for this reason, and `Scatter` is
  limited to 2,000 points.

## Rationale and alternatives

**TanStack Charts.** It has a good model of marks, and five ideas of this design come from it:
stable keys, a window that rolls with time, a cursor shared by value, pinning, and the minimum and
maximum of long series. The library, its Preact adapter and the tooltip have 33.9 KB compressed,
against 13.6 KB for `OverTime`. It computes the layout in script for a given width, so the HTML of
the server fits one width only. Its options are an object. Here, marks are JSX children, and a theme
changes them with CSS.

**Recharts, Visx, Chart.js.** Recharts and Visx need React compatibility and measure the container
in the browser. Chart.js draws on a canvas, which has no text for screen readers and no styles from
the theme.

**Copied components only.** The design system plans `@netscript/charts` as a pack of copied
components. An app would then own about 1,400 lines of scale and interaction code, and a correction
would have to be merged into each app. Only the stylesheets are copied for this reason.

**Extending the three registry components.** Their point type has no time and no numbers on the
horizontal axis. A new type breaks their users in the same way as a new component.

**No change.** The starters, the theme builder and the benchmark page would each keep their own
charts.

## Breaking changes and migration

The package is new. These items change in `@netscript/fresh-ui`:

| Today                                       | After                                                                                        |
| ------------------------------------------- | -------------------------------------------------------------------------------------------- |
| `chart` with `type='area'` or `'line'`      | `OverTime`, with a column for each series                                                    |
| `chart-block` with `variant='bar'`          | `Ranking`                                                                                    |
| `chart-block` with `variant='column'`       | `OverTime` for dates, `Compare` for names                                                    |
| `donut`                                     | `Share`                                                                                      |
| `message` with chart, donut and line blocks | Draws the same blocks with `Ranking`, `Share` and `OverTime`. The format of the blocks stays |

An app keeps the files that it has copied, and they continue to work. The three items leave the
registry in the release that adds the package. `ui:add chart` then names the replacement.
`ui:migrate charts` adds the package, changes the imports, and lists each place where the data needs
a decision. The release notes show the table above with code.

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
- The contrast of text on the cells of `Days` with `forced-colors`.

## Future possibilities

- A canvas layer for marks with more than 2,000 points, behind the same mark names.
- An image of a chart for an email or a report, drawn on the server.
- Maps, and a card that compares several totals.
- A command that copies the source of one component into the app, for a team that wants to own it.
