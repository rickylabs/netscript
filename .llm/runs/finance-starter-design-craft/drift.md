# Drift log

## D1: design and code were built together

The mission lists the design first and the code after it. The screens were built in the running app and
imported into Figma from there. Both reviews still grade the Figma exports, and no page went into a
review that did not exist as a design. Every correction of a review is in both places.

## D2: changes outside the templates of the starter

- `packages/fresh-ui`: options on `secret-field`, `code-block`, `responsive-table`, and corrections in
  `alert-dialog`, `form-control-styles`, `input-group`, `item` and `sheet`.
- `packages/fresh-ui`: `FieldGroup` has `error`, for a group in which nothing is chosen. The `bloom`
  and `brutal` top bars take the line and the padding from the block with the account.
- `packages/charts`: `tone` on `Share`, `label` on `Between`, a readout that names its series, and
  `figure={false}` for a heading without a value. A chart without data hides its legend and keeps the
  space.
- `starters/analytics/app/islands/TrafficCharts.tsx.template`: the path of the icon beside "Visitors"
  was drawn outside its box. Nothing else changes in that starter.
- `components/text-field`, `reports.css`, `sign-in.css`: shared starter files.
- `registry/styles/tonal/layout-objects.css`: the account block in the rail keeps its layout.
- `reports.css`: weights of the rows, which the shop starter shares.
- Reference pages and the guide of the documentation for each new option.
- The CSS size budgets rise. The reason stands at each constant.

## D3: texts of the service

The audit log and the import page show texts that the service writes. Some of them are clearer now.
The records, the permissions and the events are the same. `csv.ts` names the problem when a file has
an open quotation mark. The entries of payments and decisions name the amount. The refusals of a role
name and of a private webhook address say what to enter instead, so `roles_test.ts.template` looks
for "built-in role" in place of "reserved".

The first version of the new import page checked a file by simpler rules than the service. Both now
use one module, `contracts/versions/v1/finance-import.ts`, which reads the file and knows the rule of
each column. The browser loads it without the database schema. The service accepts and refuses the
same files as before, and its messages are the same.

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
