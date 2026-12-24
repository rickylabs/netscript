# Drift log

## D1: design and code were built together

The mission lists the design first and the code after it. The screens were built in the running app and
imported into Figma from there. Both reviews still grade the Figma exports, and no page went into a
review that did not exist as a design. Every correction of a review is in both places.

## D2: changes outside the templates of the starter

- `packages/fresh-ui`: options on `secret-field`, `code-block`, `responsive-table`, and corrections in
  `alert-dialog`, `form-control-styles`, `input-group`, `item` and `sheet`.
- `packages/charts`: options on `Share` and `Between`, a readout that names its series, a figure that
  can hide its value.
- `starters/analytics/app/islands/TrafficCharts.tsx.template`: one line that follows a chart option.
- `components/text-field`, `reports.css`, `sign-in.css`: shared starter files.
- The CSS size budgets rise. The reason stands at each constant.

## D3: texts of the service

The audit log and the import page show texts that the service writes. Some of them are clearer now.
The records, the permissions and the events are the same. `csv.ts` names the problem when a file has
an open quotation mark. The entries of payments and decisions name the amount.

## D4: one more field in the contract

`Payment` has the field `partyName`: the customer of the invoice or the merchant of the expense. The
list of payments shows it, so that each row says who paid or was paid. No other field changes.

## D5: sample data

The seed writes its payments with the type "payment" in the audit log, as the service does. One more
rejected expense and one draft invoice exist so that each state has a page.
