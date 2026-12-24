# Worklog

## Design rounds

Two independent reviewers grade the exports of the Figma file, each out of 10. Each round shows them
their own earlier reports and the list of settled points.

| Round | Sonnet 5.6 | Must fix | Helium | Must fix |
| ----- | ---------- | -------- | ------ | -------- |
| 1     | 6.7        | 14       | 7.5    | 7        |
| 2     | 7.7        | 6        | 8.4    | 2        |
| 3     | 8.1        | 3        | 8.7    | 3        |
| 4     | 8.4        | 2        | 9.1    | 1        |
| 5     | 8.7        | 2        | 9.4    | 1        |
| 6     | 8.8        | 1        | 9.6    | 0        |
| 7     | 9.1        | 0        | 9.7    | 0        |

## Reviews of the running starter

Both reviewers grade pictures of the generated project: the own theme, all other themes, light and
dark, 1440, 1280, 1024, 768, 390 and 320 px, open panels and refused forms.

| Round | Commit      | Sonnet 5.6 | Blocking | Helium | Blocking |
| ----- | ----------- | ---------- | -------- | ------ | -------- |
| 1     | `8acfd1d9c` | 8.7        | 3        | 9.1    | 2        |
| 2     | `3720200a6` | 9.0        | 1        | 9.6    | 0        |
| 3     | `ee01b4a2f` | 9.2        | 0        | 9.7    | 0        |

## Evaluation of the implementation

Evaluator: Gemini 4 Neon, a separate session from another model family.

| Pass | Commit      | Verdict          | Blocking | Remarks |
| ---- | ----------- | ---------------- | -------- | ------- |
| 1    | `603bdc841` | CHANGES_REQUIRED | 2        | 5       |
| 2    | `ddfd4dee0` | PASS             | 0        | 1       |
| 3    | `064ab921f` | PASS             | 0        | 0       |
| 4    | `c1ea1aa79` | PASS             | 0        | 0       |

Pass 1 found that the import page and the service disagreed about eight kinds of files, and that two
new options were missing in the contract of the table and in the reference of the charts. Both
points and all five remarks are corrected. The browser walk now gives the import page five files
with known problems and expects the answer of the service for each.

Pass 2 confirmed every correction. Its remark is corrected too: the import button says how many rows
it imports only when it can be used. The same commit takes the place of a cell out of the attributes
of the table contract. It is a value of a column, and as an attribute it multiplied the variants of
the generated component library past their limit.

## First full hosted run

The full run on `dd5d5fbc7` found two problems of this change.

- The form field was not formatted. That failed the `quality` job, both runtime jobs and the test
  for copied files. `064ab921f` formats it.
- Two symbols stood in pages, where only the `Icon` component may draw one. The phone view of an
  invoice line now says "3 at $120.00". The minus sign of an amount moved to `lib/money-format.ts`,
  so `Amount` and `formatMoney` write the same sign.

One browser test of `packages/fresh-runtime` ran into its time limit of five seconds in the same
run: "withMeta renderer reaches the first head and late Suspense metadata reconciles once in
Chromium". This change does not touch that package.

All 44 checks passed on `c1ea1aa79`.

## New charts for the overview

The owner approved the starter with one change: the bars of the overview should become charts that
fit their data. A first draft with six forms was drawn in the running starter and shown to the owner
in all 11 themes, light and dark. The owner approved it, and the drawn drops of the open invoices
moved into `@netscript/charts` as `Spans`. `drift.md` D8 and D9 describe the result.

What the pictures and tests found on the way:

- A period of 90 days has 15 steps, and pairs of them left a last wave of half a length. Every wave
  now covers the same number of steps, with a test for it.
- The line "Difference" covered the area "Collected" and is gone.
- The figure in the middle of an arc covered the ring in the brutal theme.
- A row without a mark set the scale of the drops in `Spans`.

## Charts that follow the theme

The owner looked at the pictures of the new charts and asked why they look the same in every theme.
Each theme now has its own chart settings, and `suggest` keeps the choice of the page behind the one
of the theme. `drift.md` D12 describes the result. The overview was looked at in 15 themes and in
the look of the starter, each in light and in dark. That showed two faults, which are fixed:

- A hatching with a distance that is no whole number of pixels had lines of uneven width.
- A hatching broke up the small bars beside a figure.

The fifth review found three faults and five smaller points. All of them are solved:

- The months of a customer were in cents for a screen reader, beside an amount in dollars.
- The wide and the narrow money flow could have the same id.
- `ChartSettings` of Fresh UI named types that the package does not export.
- Tests were missing for a role that may read two of the three sources of the money flow, for the
  first moment of the six months and for a payment with a later date. The last two were also wrong.
- `Spans` did not say to a screen reader that a row is late.
- A theme whose form lacks its data now gives way to the form that the page suggests.

The sixth review found all points of the fifth one solved, and one new fault and one smaller point:

- Since a late simplification, the shared card gave its own color to the charts. That color is
  see-through in filigrane, Studio Utility and Studio Atelier, so the value under the pointer was
  not readable there. Such a card now names a solid color. A test reads the cards of all themes. The
  ground was measured in 20 themes, in light and in dark. In fluent, the readout was see-through
  before this change and is solid now.
- A chart with an unknown `form` and a theme whose form lacks its data now takes `suggest`.

The label of the crosshair stood beside the label of the axis, which was partly visible. It now
covers it.

The machine had about 5 GB of free memory, so the suites of Fresh UI ran in parts, one after the
other.

The seventh review passed on `aff3a5b49` without a remark. `publish:dry-run` for the whole workspace
ran out of memory on this machine, so it ran for the three changed packages one by one. The hosted
run covers the rest.

The state boards in Figma showed three more faults, which are fixed:

- While a chart loads, its bands had white gaps in the shape of the hidden labels.
- Without data, the place of the bubbles was a wide gray box. It is one round bubble now.
- "Open receivables" took the bubbles of the starter's own theme and pushed the list of invoices
  down. It is an arc in every theme now.

The first import of the new charts into Figma differed from the pages in four places: the curves of
the cash flow, the dots, the line of today and the outline of labels. A comparison of the pixels did
not find them, so every imported screen is now also compared by eye.

The eighth review passed on `3f57eb5bd` with two remarks, and both are solved. The names of a
loading money flow are now hidden with their ground, which stood on the bands in themes with
patterned marks. The round place of the bubbles fits a narrow column too. The pictures for it showed
one more fault: in a wide card, the message of an empty or loading money flow stood below the chart,
because `finance.css` changed the layout of the chart in every state.

The browser tests of the charts ran in Chromium: 231 of 233 passed. Two pages ran into their time
limit, because the machine was busy with other work, and passed alone.

The hosted run on `bc0caee46` failed in five jobs for three reasons, which are fixed in `0ac84cc51`:
a test of the landing page counts the kinds of charts, a fixture of Fresh expected the chart
settings of before, and the styles of the benchmark page were 0.1 KB over their limit.

Sonnet and Helium graded the new charts and all themes on 92 pictures. Sonnet gave the app 8.9 and
the design 9.0 with seven findings that must be fixed. Helium gave 9.2 and 9.5 with two, which are
also among the seven of Sonnet. All of them are corrected, and four smaller remarks as well.

The hosted run on `ae8d1b88e` failed in the browser tests of the charts, and `7ff068cd7` fixes both
reasons: the server and the browser counted a short unit differently, and the names of two moments
left a chart of 320 px. The run on `7ff068cd7` lost one job, whose download hung for ten minutes.

The ninth review passed on `25753b539` with three remarks, and all of them are solved: an empty
chart showed "days (median)" beside a dash, a rounded sum could differ from the headline by one
dollar, and a tick between two bars did not keep its distance.

Sonnet and Helium graded the corrected charts. Sonnet gave the app 9.0 and the design 9.1 with three
findings that must be fixed, and Helium gave 9.5 and 9.6 with one, which Sonnet had too:

- The last amount of the money flow was cut at 320 px, because its name has two lines.
- In themes with patterned marks, the smallest bands were the strongest, and the names cut the
  bands. On a wide chart, a name now stands before its mark when that covers fewer bands. A thin
  band is a calm line.
- "Infrastructure" broke inside the word in one theme.

Smaller remarks led to more changes: percentages add up to 100, hatched bars have more contrast, the
amounts of the receivables stand together, an empty chart has its message in the middle of its card,
and studio-utility and fluent have a form of their own where they looked like signal and ledger.

One remark was a guess of a reviewer and turned out to be a fault: in tonal, an amount of six digits
was cut on a phone, because the theme had a stronger rule for its size. The pictures before showed
90 days only. The size now follows the length of the amount, and a script measured the totals of 180
days in all themes at nine widths.

The tenth review read `268c5248a` and found two faults that must be fixed:

- With several parts below 1%, the other percentages were too low: 80% became 78%. The whole numbers
  now add up to the share of the parts that have whole numbers.
- The names beside the arc of the receivables could leave the card between 960 and 1,120 px. Their
  columns now get narrower when there is no room.

It also saw that thin bands kept a strong outline in the themes with outlines, which is solved. One
remark stays: a headline of $49.80 can stand above "Left over $49", because the parts of the flow
are whole amounts that add up to "Collected".

The hosted run on `268c5248a` found four checks that described the old charts, and all four are
corrected:

- A test of the brand theme had its own copy of the settings of studio-cloud. It now reads them from
  the theme.
- The browser check of the starter counted the line "6 months ago … Now" of the ranking as a
  customer.
- Two checks of the theme builder expected the line and the bars of the old themes, and no component
  code after a change of theme. A theme now has its own charts, so the checks name the form of each
  theme and expect the code.

The eleventh review read `dcf8c23bf` and asked for one change: the browser check of the first screen
reloaded a page that still had another theme in its address, so an early click was no longer tested.
Each part of the check now starts from a clean page, and a change of the style alone is tested
again.

Sonnet graded the charts a third time: 9.1 for the app and 9.2 for the design, with three findings
that must be fixed. All three are:

- In the theme with letters of equal width, "Collected" and "Infrastructure" broke inside the word
  at 320 px. The names now get up to half of a small chart, and a browser check looks at every word.
- Nothing said what the stronger part of "Days until customers pay" means in eight themes. `Spread`
  now says it in every form: "The stronger part is the middle half: 9 to 18 days."
- The sentence below the dots had no full stop and called squares dots. The library now says "Paid
  invoices per mark: 1."

Four of the smaller remarks led to changes too:

- A bar, blocks or squares in "Spending by category" have the whole width of the card.
- Patterned bands of the money flow have a light ground, so a narrow band stays in one piece.
- The names of the money flow have more space on the smallest phones, and weak dots are stronger.
- brutal shows its top customers as blocks, because it was close to studio-workshop.

The new pictures showed one more fault that no reviewer had named: in brutal, the smallest tile of
"Spending by category" cut its percentage in half. The rules for flat and tall tiles were weaker
than the rules of the map and never applied. They now stand inside the block of the map, and a
browser check looks at every tile at four widths. It fails with the old rules.

The hosted run on `a4f6e9c9c` found three faults of the last two commits, and all are corrected:

- Firefox has a dictionary, so it filled the first line of "Other categories" with "Other cate-" at
  290 px. Only words with 15 or more letters may be hyphenated in the money flow now.
- One browser check still expected the old sentence below the dots.
- An import of a test was no longer used.

The check of `packages/fresh-ui` failed in the same run because the registry stopped a download.

Helium and Sonnet graded the charts a fourth time. Helium gives 9.6 for the app and 9.7 for the
design and found nothing that must be fixed. Sonnet gives 9.1 for both, with one finding that must
be fixed:

- A dot or a column is strong as a whole, so the strong ones reached from 10 to 20 days while the
  sentence said 9 to 18. For dots and columns the sentence now names what is drawn: "The stronger
  part has 56% of the invoices: 10 to 20 days." A curve is cut at the exact place and keeps its
  sentence. With the box plot, all columns are equal, because the box has the exact half. Which
  columns are strong is now decided by numbers of values, so steps such as 0.1 cannot cause rounding
  errors.

Two smaller remarks led to changes:

- The weak bars of themes with soft marks have more color, and the box of studio-cloud shows its
  half.
- In a map, every tile that is too narrow or too flat for its percentage has none.

Helium asked for more space above "Collected" and "Paid out" in themes with a pattern. At five times
the size there are 7 px above the letters, so nothing changed. The other remarks concern colors of
single themes and go to the owners of these themes.

The twelfth review read `bce1e81c1` and asked for two changes of `Spread`. Both are done, with
tests:

- An empty step beside the strong columns counted as strong, so the sentence could name a range that
  was too wide. Only steps with values are strong now.
- A curve whose values lie mostly in the last step without an end has no strong part, but the
  sentence named one. It is left out there.

It also remarked that the package put a full stop after every sentence, also after a translation
with its own sign. Each message now has its own full stop.

Sonnet graded the charts a fifth time: 9.2 for the app and 9.2 for the design, with nothing that
must be fixed. Both reviewers are now above 9.0 without such a finding. Its six smaller remarks
changed nothing:

- The money flow could have its own layout on phones below 360 px. Every name and amount is readable
  there now.
- The sentence below the days could name only the result. It keeps the words "the stronger part",
  because the third grading asked what the strong marks mean.
- The box plot could have an axis for the numbers of its columns. The table of the chart has them.
- Pale marks in studio-cloud, uneven small tiles in brutal on a phone, and the red beside the rust
  in studio-workshop belong to these themes and go to their owners.

The thirteenth review read `e517d11a3` and passed without a finding or a remark. It rendered
`Spread` with 17 sets of values in five forms and compared every generated file with its source.
That commit also has the changes of `next`. The pull request lists the results of the final checks.

The branch then took in `next` with #3261, which also changes the styles of the charts. Both
branches had corrected the same two faults: the ground behind a row of bars and the flat parts of an
arc. The size rules of this branch and the strong weight of the theme from #3261 are both kept, and
`Spans` follows that weight too. The styles of all charts have 31.1 KB together, so their limit is
31.5 KB.

Pictures before and after the merge showed one new fault. Titles now follow the strong weight of the
theme, but the amounts beside the marks had a fixed weight of 550. In themes such as brutal and
studio-utility, small amounts were bolder than the large one. No text of a chart is bolder than the
strong text of the theme now, and a browser check covers it. The look of Alder itself did not
change.

The hosted run on `47c0c9b90` failed because of a new release of `@tanstack/openai-base`, which
concerns every branch. This branch has the newer packages from #3266, and `next` got the same change
with #3270.

The fourteenth review read the merge at `3a12d5666` and passed without a finding or a remark.

The fifteenth review read `f1b171c12` and passed with one remark that needed no change.

The hosted run on that commit stopped at the benchmark page of the docs, which loads at most 12 KB
of styles. On `next` it had 33 bytes left, and the merged chart styles needed 66 more. The rules of
the form `trends` now belong to the sheet of the small trends, which every ranking loads as well.
The page does not use this form, so it no longer waits for its rules. Rules for a list that the page
lost in #3200 are gone too. A scan of the published page at three widths and with all 117 controls
found nothing that uses them. The page now has 81 bytes left.

The sixteenth review read `f58098f43` and passed with one remark: a page that only shows `Trend`
loads 175 bytes more. This is intended. The hosted build measured 12,207 bytes for the benchmark
page, as calculated.

The branch then took in `next` with #3262 and #3267. Only one generated file had a conflict. #3267
leaves unused rules out of the styles of the docs, so the benchmark page now has 878 bytes left. The
hosted run also failed one test of the landing page, "near the lower edge of the window the preview
stands above its paragraph". It came with #3262 and failed on `feat/landing-drizzle-trace` too. That
branch has the correction in `f611c75dd`.

The branch took in `next` again with #3268, #3274 and #3275. Both sides had made the number in a
ring smaller when it is long. The way of #3268 is kept, because it uses the inner radius of the
ring, and the one of this branch is gone. Its count of the characters stays, so that a server that
writes 1B and a browser that writes 1bn agree. The stylesheet of the benchmark page is the new one
from #3275. The preview of the theme builder draws the charts of each theme, and with the new
analytics screen its script needs 63,313 bytes in the hosted build and 63,295 here. The limit is
63,400 now.

The seventeenth review read `4dd5fae5b` and found one fault. A browser test from #3268 measures a
ring on the analytics screen, but the default theme shows shares as blocks now, so the test waited
for a ring that never came. The test is about styles that arrive after a refused request, so it asks
for the ring in its address now. It failed here before the change and passes in all four windows
after it.
