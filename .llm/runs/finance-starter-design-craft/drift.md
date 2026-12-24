# Drift log

## D1: design and code were built together

The mission lists the design first and the code after it. The screens were built in the running app
and imported into Figma from there. Both reviews still grade the Figma exports, and no page went
into a review that did not exist as a design. Every correction of a review is in both places.

## D2: changes outside the templates of the starter

- `packages/fresh-ui`: options on `secret-field`, `code-block`, `responsive-table`, and corrections
  in `alert-dialog`, `form-control-styles`, `input-group`, `item` and `sheet`.
- `packages/fresh-ui`: `FieldGroup` has `error`, for a group in which nothing is chosen. The `bloom`
  and `brutal` top bars take the line and the padding from the block with the account.
- `packages/charts`: `tone` on `Share`, `label` on `Between`, a readout that names its series, and
  `figure={false}` for a heading without a value. A chart without data hides its legend and keeps
  the space.
- `starters/analytics/app/islands/TrafficCharts.tsx.template`: the path of the icon beside
  "Visitors" was drawn outside its box. Nothing else changes in that starter.
- `components/text-field`, `reports.css`, `sign-in.css`: shared starter files.
- `registry/styles/tonal/layout-objects.css`: the account block in the rail keeps its layout.
- `reports.css`: weights of the rows, which the shop starter shares.
- Reference pages and the guide of the documentation for each new option.
- The CSS size budgets rise. The reason stands at each constant.

## D3: texts of the service

The audit log and the import page show texts that the service writes. Some of them are clearer now.
The records, the permissions and the events are the same. `csv.ts` names the problem when a file has
an open quotation mark. The entries of payments and decisions name the amount. The refusals of a
role name and of a private webhook address say what to enter instead, so `roles_test.ts.template`
looks for "built-in role" in place of "reserved".

The first version of the new import page checked a file by simpler rules than the service. Both now
use one module, `contracts/versions/v1/finance-import.ts`, which reads the file and knows the rule
of each column. The browser loads it without the database schema. The service accepts and refuses
the same files as before, and its messages are the same.

## D4: one more field in the contract

`Payment` has the field `partyName`: the customer of the invoice or the merchant of the expense. The
list of payments shows it, so that each row says who paid or was paid. No other field changes.

## D5: sample data

The seed writes its payments with the type "payment" in the audit log, as the service does. One more
rejected expense and one draft invoice exist so that each state has a page.

## D6: the addresses after a form

A form that succeeds now returns to its page with `?done=<name>`, and the page says what changed. A
form that is refused shows its fields again with the typed values. The end-to-end probe checks the
exact addresses and has one more refused payment.

## D7: changed expectations in the database test

`finance-database_test.ts.template` expects the sentences that the audit log now writes, for example
`Issued invoice INV-1 for $70,000.00.` instead of `70000.00 USD`. The test still reads the same
records and the same amounts.

## D8: the charts of the overview

The owner approved the design and asked for charts that fit their data better than bars. The
overview now has one form for each question:

| Question                                           | Form                                                                          |
| -------------------------------------------------- | ----------------------------------------------------------------------------- |
| Where did the money come from and where did it go? | `Flow` from the customers to the balance and the categories                   |
| When did it move?                                  | two smooth areas, above and below zero, or both running totals with their gap |
| Which invoices are open, and since when?           | `Spans`, one drop for each invoice from the issue date to the due date        |
| What do we spend on?                               | `Share` as bubbles                                                            |
| Who are the best customers, and do they stay?      | `Ranking` with six months for each                                            |
| How long do customers take to pay?                 | `Spread`, one dot for each paid invoice                                       |

`OverviewReport` has the new nullable field `moneyFlow`, and each entry of `topCustomers` has
`history`. The service fills `moneyFlow` only for a person who may read invoices, expenses and
payments. No earlier field changes. The seed has nine more paid expenses, and the list of categories
has "Contractors".

## D9: a new chart in `@netscript/charts`

No chart of the library showed how long something runs, until when, and how large it is. The owner
approved a draft of such a chart and its place in the library, so every app can use it. `Spans` is
the seventeenth chart, next to `Scatter`, `Radar`, `Flow` and `Swarm`. It has one form, so no theme
gets a new setting. It has an entry in the A2UI catalog, a section in the reference and in the
README of the package, and a row in each table of RFC 0027.

The size limit of all stylesheets rises from 29 KB to 30 KB. They have 29.6 KB now.

`finance_starter_test.ts` read one file with charts and looked for a drawing in it. It now reads
every file of the app: the logo is the only drawing, and each of the three files with charts takes
them from the library.

## D10: the arc of `Share`

The half circle of `Share form='arc'` was drawn too flat, because its body took the height of the
row and not the size of the arc. `packages/charts/src/styles/question/share.css` corrects it.

The figure in the middle of a ring or an arc took its size from the theme alone. In a theme with
large figures it covered the ring. It now stays within the size of the ring.

## D11: the signed-in person in a horizontal navigation

Two themes lay the navigation on top of the page. The name, the address and the button of the
signed-in person were higher than that bar. The bar now shows the initials and the button. The name
stays available to a screen reader.

## D12: every theme has its own charts

The owner looked at the starter in all themes and found that the charts looked the same in each one.
There were two reasons. The charts of the starter had a fixed `form`, and no theme had chart
settings.

- Every question of `@netscript/charts` now takes `suggest`, the form that suits its data. The order
  is the one that RFC 0027 already describes: `form`, the theme, `suggest`, the first form. The
  starter names its forms with `suggest`. When a chart has no data for the form of the theme,
  `suggest` applies too. "Open receivables" keeps its arc in every theme, because the list of the
  invoices stands below it and needs the room.
- `OverTime` takes `against`, a measure in the other direction. The cash flow of the starter used
  two hand-made areas for it, so no theme could change them.
- The areas of `OverTime`, the bands of `Flow` and the tails of `Spans` follow `marks`. `Flow` and
  `Spans` also follow `curve`.
- Each of the 24 themes has chart settings in
  `packages/fresh-ui/src/tokens/domain/preset-charts.ts`. They reach an app in
  `assets/theme-preset.json`. The choices of `ui:theme --chart` stand over them. An app that exists
  already draws its charts as before until it takes over `lib/theme.ts` and `routes/_app.tsx`.
- The preview of the theme builder draws the same charts.

The codes of the four starters now name the chart settings that they had without a word before, so
their own looks stay as they are. The charts of `shop`, `assistant` and `analytics` have a fixed
`form` and only follow the marks, the axis and the readout of another theme.

Two errors came to light. The ground of a figure filled a complete series of slim bars or pills when
both kinds of charts stood on one page. The current page in the navigation used the primary color as
text, which was hard to read in a theme with a light primary color.

The limits rise from 17 KB to 17.5 KB for the script of `OverTime` and from 30 KB to 31.5 KB for
all stylesheets.

Phone pictures of six themes showed three more. A long number was cut in a narrow card, so its size
now follows the width of the card and the length of the number. The names on the bands of a narrow
flow covered the pattern of a theme, so the bands are plain there. The period buttons were too wide
for 320 px in the tactile theme.

The preview of the theme builder showed two more at the usual resolution of a screen. The lines of a
hatching had different widths, because their distance was no whole number of pixels. The patterns of
a theme broke up the small bars beside a number, so those stay solid. The overview of the theme
builder was looked at in all seven component styles, light and dark.

The grading of all themes named more places, which are corrected:

- On a narrow phone, long names in the money flow were cut off. They have two lines now, and the
  level in the middle stands further to the end.
- The lines of `Ranking form='trends'` did not name their period. With `labels`, both moments stand
  below them. The starter names six months ago and now.
- The dates below bars had unequal distances when one of them would have stood at the middle of its
  bar and the next one not. All of them now stand at their moment in that case.
- `bloom` and `studio-atelier` had no values on the axis, so only the highest bar could be read.
- The rings of `Ranking` ran into each other from the seventh row on. They become thinner, and
  only the first eight rows have a ring. The list below names all rows.
- The number in a ring or an arc follows its own length too.
- The empty part of a small bar beside a number had the color of the card in `fluent`.
- `studio-atelier` has a red brand color, so invoices in time looked late. In themes with outlines,
  they are black or white now.
- The money flow rounds each customer and each category once, so its sums add up.
