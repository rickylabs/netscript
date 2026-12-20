# 15. Design system of the documentation

This page specifies the visual design of the docs and maps every part to code. The design file is
[NetScript in Figma](https://www.figma.com/design/2EezdibaxSmfcVh5bXvL26). The folders below hold the
same design as files that open in a browser.

| Folder | Content |
| --- | --- |
| [`samples/design-system/`](./samples/design-system/) | Tokens, icons, marks, 69 components and 17 screens |
| [`samples/content/`](./samples/content/) | The text of ten pages and the files of the example |
| [`samples/illustrations/`](./samples/illustrations/) | Three interactive drawings and their engine |
| [`samples/diagrams/`](./samples/diagrams/) | Mermaid sources drawn with NetScript shapes |
| [`samples/benchmark-page/`](./samples/benchmark-page/) | The benchmark page with its data, 26 chart types and a feature table |

[`16-docs-engine-plan.md`](./16-docs-engine-plan.md) lists the steps that build it. The
[UX study](./11-ux-study.md) came first. Where its sizes differ, this page applies.

## Tokens

[`tokens.json`](./samples/design-system/tokens.json) holds 91 colour tokens with a light and a dark
value, the name in Figma and the short name that the samples use. 26 of them are `--ns-*` tokens that
`@netscript/fresh-ui` already has. The theme gives them new values. Two groups are new:

- `--ns-depth-*`, 27 tokens for surfaces, borders, sides and inner edges.
- `--ns-plot-*`, 38 tokens for chart marks and scales.

| Role | Token | Light | Dark |
| --- | --- | --- | --- |
| Page | `--ns-bg` | `#f9f9f8` | `#0f1113` |
| Raised surface | `--ns-depth-plate` | `#ffffff` | `#1a1d21` |
| Recessed surface | `--ns-depth-well` | `#f1f1ef` | `#0a0b0d` |
| Layer above the page | `--ns-depth-float` | `#ffffff` | `#22262b` |
| Text | `--ns-fg` | `#17181b` | `#f4f4f2` |
| Secondary text | `--ns-muted-fg` | `#50545b` | `#bfc3ca` |
| Border of a control | `--ns-depth-control` | `#85898f` | `#737a84` |
| Orange | `--ns-brand` | `#f54b1b` | `#ff6741` |
| Orange text | `--ns-accent-text` | `#aa300d` | `#ff936c` |

Black and white carry the interface. Orange marks focus, the current item and the live path of a
drawing. Solid orange covers less than one percent of a page. Green, amber and red report results and
always come with an icon.

Dark values are chosen one by one. Text stays light on dark and borders stay darker than text, so no
role is an inversion of the light theme.

## Type

Host Grotesk sets text and controls. Fragment Mono sets code, file names and values that a reader
types. The three files are in `docs/site/assets/fonts/`. Ligatures are off in code, so every character
matches the source.

| Style | Size and line | Weight | Tracking | Use |
| --- | --- | --- | --- | --- |
| Display | 64 / 66 | 500 | -0.034em | Home and benchmark page |
| Title | 44 / 50 | 500 | -0.028em | Page title |
| Title, phone | 34 / 40 | 500 | -0.024em | Page title below 768 px |
| Number | 36 / 42 | 500 | -0.025em | Headline value of a chart |
| Section | 28 / 36 | 500 | -0.02em | Second-level heading |
| Heading | 23 / 30 | 500 | -0.016em | Third-level heading and drawing title |
| Lead | 20 / 31 | 400 | -0.008em | Introduction of a page |
| Subhead | 20 / 28 | 500 | -0.012em | Dialog title |
| Minor | 17 / 24 | 500 | -0.004em | Chart title |
| Body | 17 / 28 | 400 | 0 | Running text, up to 68 characters per line |
| Compact | 15 / 23 | 400 | 0 | Tables and callouts |
| Navigation | 15 / 22 | 500 | 0 | Header and contents list |
| Control | 14 / 20 | 500 | 0 | Buttons, tabs and labels |
| Caption | 14 / 20 | 400 | 0 | Text below figures |
| Code | 14 / 23 | 400 | -0.01em | Code blocks |
| Code, small | 13 / 20 | 400 | -0.01em | File names, file tree, code on phones |
| Tick | 12 / 18 | 400 | -0.01em | Keys and line numbers |

Inline code uses the size and line height of the text around it. Headings use
`text-wrap: balance` and body text `text-wrap: pretty`.

## Elevation

The NetScript mark is an N with a left and a bottom side. Every raised surface has the same two sides.

| Level | Depth | Use |
| --- | --- | --- |
| Recessed | Inner edge of 3 px at the top and right | Code, search, text input |
| Page | None | Text and tables |
| Rest | 3 px | Buttons, cards, charts |
| Hover | 6 px | The surface under the pointer |
| Drawing | 8 px | Objects in illustrations |
| Layer | Shadow, no sides | Menus, dialogs, hover cards |

The sides start 2 px outside the face and end in 45 degree cuts. The border belongs to the face, so
the gap is 2 px with and without a border. The sheet `components.html` counts from the inside of the
border and shows 3 px beside a button without one. The sides are two positioned pseudo-elements with a
`clip-path`, so they take no space in the layout and need no image. `design.css` contains the exact
polygons under `.sl` and `.sb`.

A switch track has the colour of a recessed surface and a border of 1 px. It has no inner edge of 3 px,
because its thumb stands 2 px from the border. The thumb of a disabled switch has the same colour on
and off (2.53:1 against the recessed track in light mode and 3.09:1 in dark mode; disabled controls
are exempt from WCAG 1.4.11, and keeping the shared faint thumb preserves the light surface palette).

A text field and a text area have a border of 1 px in the colour of control borders. The inner edge of
3 px lies inside of it.

The colour of the sides carries a meaning:

| Tone | Left and bottom side | Use |
| --- | --- | --- |
| Quiet | `left-quiet`, `bottom-quiet` | Secondary actions, cards |
| Full | `left`, `bottom` | Hover and drawings |
| Signal | `left-signal`, `bottom-signal` | The current item |
| Ink | `left-ink`, `bottom-ink` | The main action of a view |

Rules that a review checks:

1. A raised surface contains no other raised surface. Divide it with lines.
2. A view has one main action.
3. Corners are square. Cuts are 45 degrees.
4. One view shows one large mark.

## States and motion

Every movement uses `cubic-bezier(0.2, 0, 0, 1)`.

| Movement | Duration | Result |
| --- | --- | --- |
| Press | 80 ms | The surface goes flat |
| Menu, popover, tooltip | 120 ms | A tooltip waits 300 ms before it opens |
| Hover, icon change, theme | 180 ms | The surface rises from 3 to 6 px |
| Drawer, bottom sheet, card to page | 240 ms | The edge that opens leads |
| Drawings | 600 ms to 2 s | Each step sets its own time |

Focus adds a ring of 2 px with a gap of 2 px, in both themes. An icon that changes meaning, such as
copy to check, is replaced along a 45 degree cut. With `prefers-reduced-motion`, nothing moves:
colours and icons change at once and a drawing shows one finished step at a time.

## Layout

| Width | Columns | Change |
| --- | --- | --- |
| From 1200 px | Contents 240, gap 48, article 744, gap 24, notes 360 | Code types, figures and notes use the right column |
| 768 to 1199 px | Contents 208, article 744 | Notes move into the article |
| Below 768 px | Article, 16 px margins | Contents and type details open in a bottom sheet |

Running text inside the article is at most 592 px wide. Wide tables and figures use article and notes
together. Spacing is a multiple of 4 px. Controls are 36, 44 or 52 px high, and targets on touch
screens are at least 44 px.

The benchmark page uses twelve columns with a gap of 24 px inside 1392 px.

## Icons and marks

[`icons.json`](./samples/design-system/icons.json) has 96 icons on a 24 px grid with square
joints. The stroke is 1.5 px on screen at every size, so `stroke-width` is 36 divided by the icon size. [`marks.json`](./samples/design-system/marks.json) has 23 marks, the
NetScript mark `signal` and one for each of 22 parts of the framework. Each has three paths: face, left
side and bottom side.

A mark labels a part of the framework and is at least 32 px high. Below that size an icon replaces it.
The header shows the signature and the footer closes the page with the mark at 128 px, or 72 px on
phones.

## Components

`components.html` shows each family in each state, in light and dark. The elements carry
`data-component` and `data-variant` attributes. The table maps them to `@netscript/fresh-ui`. Names in
lower case are registry items, names with a capital are exports of `@netscript/fresh-ui/interactive`.

| Design | Base in fresh-ui | Work |
| --- | --- | --- |
| Button, Icon button, Split button | `button`, `icon-button`, `button-group` | Sides, sizes 36, 44 and 52 px |
| Field, Text area, Select, Inline select, Stepper, Slider | `input`, `textarea`, `select`, `form-field`, `slider` | Inner edges, number stepper, a list inside a chart key |
| Checkbox, Radio, Switch, Choice card | `checkbox`, `radio-group`, `switch` | Diamond marker for radio, choice card is new |
| Segment, Chip, Tab, File tab, Header tab | `toggle-group`, `toggle`, `Tabs` | Line and raised styles, a segment that opens a list |
| Badge, Callout, Banner, Toast | `badge`, `alert`, `inline-notice`, `toast` | Tones |
| Progress, Step, Step number, Skeleton | `progress`, `stepper`, `skeleton` | Tones |
| Page state | `empty-state` | Offline, failed and missing variants |
| Tooltip, Popover, Menu, Menu item | `Tooltip`, `Popover`, `ActionMenu`, `menu-items` | Layer surface |
| Dialog, Drawer, Bottom sheet | `Dialog`, `Drawer` | Sheet from the bottom on phones |
| Accordion, Recovery row | `Accordion` | Recovery row is new: message, cause, fix |
| Page number, Pager card | `pagination`, `item` | Pager card with depth |
| Nav item, Page menu, Header, Footer | `sidebar-shell`, `navigation-menu` | New shell |
| Contents item | `toc` | Orange line at the section in view |
| Version, Version menu, Theme switch | `ActionMenu`, `theme-toggle` | Keeps the page when the version changes |
| Search field, Search result | `search`, `command-palette` | Scopes, groups, error messages |
| Key, Avatar, Copy field | `kbd`, `avatar`, `input-group` | Tones |
| Tree row | `file-tree` | Who writes the file, shown at the right |
| Column head | `data-table` | Sort arrow |
| Quick info, Completions, Definition | None | New. Filled by the docs build |
| Code changes, Try a change | `code-block` | New views on two sources |
| Parameter, Last run, Feedback, Release entry | None | New |
| Request form | `form-field`, `button` | New. Calls the local example app |
| Theme option | `item` | New. A picture of the typeface, accent and corner of one theme |
| Player, Drawing step | None | Part of the illustration engine |
| Legend item, Chart tooltip | `chart` | Part of the chart set |
| Diagram step | None | New. List form of a diagram |

A component that other applications can use goes to the fresh-ui registry: theme, depth, controls,
layers, search, file tree and charts. A component that only makes sense with the docs build stays in
`apps/docs`: Quick info, Try a change, Last run, Request form and the diagram list.

## Code

- The build asks the TypeScript language service for the type of each name in a block and writes the
  answer into the page. Nothing is computed in the browser.
- The article shows a short form of the type. "Full type" opens the rest.
- A block is one stop for the Tab key. The arrow keys move between names.
- Added and removed lines have a sign in the margin, so the colour is never the only cue.
- Copy leaves out prompts and output.
- Shell lines are broken at options so that nothing scrolls sideways at 390 px.

## Charts

All charts read from one data file and share the draw list in `samples/benchmark-page/src/core.js`.
NetScript uses orange and black. Other series use blue, ochre and violet in this order. Bars are raised
surfaces, areas are flat. Each chart has a title that states the measure, a table view, and the same
values for the keyboard and for screen readers. Hatching marks a value that the database limited.

The reader chooses the stack to compare with. The list is in the bar at the top of the page, and again
in the tabs or the key of each chart that shows this stack. A choice in one list changes every chart.

## Theme picker

The docs home and the theme builder share one picker: a list of themes, a picture of the members page in
the chosen theme, a switch for light and dark, and the command. A picture is a screenshot of the shipped
components. Below 768 px a select replaces the list.

The theme builder adds a field for an own colour. It shows the measured contrast in light and dark. A
colour that fails names the pair, and the command keeps the last colour that passed.

## Diagrams and drawings

An author writes Mermaid. The build draws it with the shapes of this system and adds the list form for
phones and screen readers. Raised boxes do work, recessed boxes store data, and a box with two pointed
ends is a question. A drawing that the reader operates uses the engine in
[`14-illustration-engine.md`](./14-illustration-engine.md).

A drawing shows parts of NetScript by name, with the values of the example application. It has to make
sense without the paragraph next to it.

## Accessibility

| Check | Target |
| --- | --- |
| Text contrast | 4.5 : 1, in both themes and on every surface that carries text |
| Contrast of borders and icons that carry meaning | 3 : 1 |
| Targets on touch screens | 44 px for controls, 24 px for names in code and links in text |
| Keyboard | Every function, in document order, with a visible ring |
| Without JavaScript | Text, code, tables, diagrams and the first step of each drawing |
| Reduced motion | No movement |
| High contrast | Borders of 2 px replace the sides, system colours everywhere |
| Print | Black on white, link addresses shown, accordions open, drawings as a list of steps |
