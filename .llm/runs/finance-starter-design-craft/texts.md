# Old and new texts of the pages

Every text that a user of the starter reads and that this branch adds or removes, by file. A part in
`${…}` is a value of the page.

## app/components/finance-lists.tsx

**Added:** ${first} to ${Math.min(total, page * size)} of ${total} ${name} | Clear | Pages of ${name}

## app/components/finance-parts.tsx

**Added:** The ${name} could not be loaded | The delivery is queued again | The draft is saved | The endpoint is created | The endpoint is deleted | The endpoint is saved | The expense is approved | The expense is rejected | The expense is submitted | The finance service did not answer. Reload the page in a moment. | The invitation is saved | The invitation is withdrawn | The invoice is issued | The invoice is void | The member has another role | The member is removed | The payment is recorded | The payout is recorded | The role is created | The role is deleted | The role is saved | The test event is queued | This ${name} does not exist

## app/components/invoice-print.tsx

**Added:** Amount due | Billed to | Draft invoice | Due | Lines of the invoice | Not issued yet | Void invoice

## app/components/permission-denied.tsx
**Removed:** Back to start | This page requires the | Your current role does not grant access to this page.

**Added:** Go to ${first.label}

## app/components/side-panel.tsx

**Added:** Cancel | Close

## app/islands/CopyButton.tsx

**Added:** Copied | Copy it by hand

## app/islands/CsvPicker.tsx

**Added:** ${chosen.name} is larger than ${MAX_KB} KB. Split it into smaller files. | ${refusedRows === 1 ? 'This row' : 'These rows'} will be rejected. ${ good === 1 ? 'The other row' : | ${refusedRows} rows have values to correct | Drop a CSV file or choose one | Empty | First ${SHOWN} of ${rows} rows | Import | Import ${good} rows | Import 1 row | No row can be imported. Correct the file, then choose it again. | Only CSV files can be imported. | Optional columns | Remove the file | Required columns | Rows in this file | Some columns are missing | The file cannot be imported | The file could not be read. | The file has ${rows.length} rows. Split it into files of up to ${MAX_IMPORT_ROWS} rows. | The file has no rows below its first line. | To correct: | Up to ${MAX_IMPORT_ROWS} rows and ${MAX_KB} KB | Use a sample file | What the file contains

## app/islands/InvoiceLines.tsx

**Added:** Add line | Advisory retainer | An amount such as 1200.00 | An amount such as 96.00 | Lines | Remove line ${index + 1} | Unit price in ${currency}

## app/islands/MagicLinkConfirm.tsx
**Removed:** Link could not be verified | Open this page from the sign-in link in your email, or paste the token below if JavaScript is disabled. | Paste token from your sign-in link | Verification token | Your sign-in token is ready. Confirm below to start your session.

## app/islands/CashFlowChart.tsx
This file replaces `OverviewCharts.tsx`.

**Removed:** Billed invoice volume by customer. | Collected payments | Invoiced amount | No customer invoices in this period. | No invoiced or collected amounts in this period. | Totals across the selected reporting window.

**Added:** Against invoices | Cash flow | Difference ${new Intl.NumberFormat(locale, format).format(gap)} | In and out | No invoices or payments in this period. | No payments in this period. | Paid out | View of the cash flow

## app/components/overview-charts.tsx
**Removed:** Approved, awaiting, and paid operating expenses. | Expenses by category | No expenses recorded in this period.

**Added:** Days until customers pay | Expenses of this period without the rejected ones | 6 months ago | Invoiced in this period | Invoices paid in the last six months | Money in and out | No expenses in this period. | No invoices in this period. | No paid invoices yet. | No payments in this period. | Now | Paid invoices | Spending by category | more collected than paid out | more paid out than collected | days (median) | The stronger part is the middle half: {from} to {to} days | The stronger part has {share} of the invoices: {range} days

## app/components/open-invoices.tsx

**Added:** All invoices | Every issued invoice is paid. | From the issue date to the due date | Open invoices | ${count} more open invoices | ${days} days late | due in ${days} days | due today

## app/islands/PrintButton.tsx

**Added:** Print

## app/islands/RoleList.tsx

**Added:** Edit role | No access

## app/islands/auth/MagicLinkConfirm.tsx

**Added:** The link did not work | The link in your email fills this field. | Token from the link | Your link is ready. Select the button to sign in.

## app/islands/auth/SignInMethods.tsx

**Added:** Acme’s invoices, expenses and payments. | Already have an account? | An owner assigns your role after you sign up. | At least 8 characters. | Create an account | Create your account | Email code | Email link | How you sign in | New here? | Sample accounts | Sign in | Sign in to ${props.brand} | Sign-in failed | The account was not created | We send you a 6-digit code. It expires in 10 minutes. | We send you a link. It works once and expires in 10 minutes.

## app/routes/audit.tsx
**Removed:** Action | Actor | All entities | Append-only ledger of financial, role, import, and webhook changes. | Append-only record | Audit entries are recorded in the same transaction as each change and cannot be edited or deleted. | Audit log could not be loaded. | Broaden your filters to inspect earlier activity. | Entity | Filter | Import batch | No matching audit entries | Search | Summary | Summary, email, or entity ID | Team member | Unavailable

**Added:** All | By | Change | Choose another kind of record. | Delivery | Each one is saved together with the change it records. | Entries cannot be edited or deleted | Entry | Export | Export to CSV | Exports | Invitation | Kind of record | No matching entries | Text, email or record | The audit log could not be loaded | Try another text, email or record, or clear the search. | Type

## app/routes/auth/no-access.tsx
**Removed:** Email verification required | No team role assigned | Pending invitations are claimed automatically only after you verify your email via an email code or magic link. | You are signed in as

**Added:** An invitation counts only for a confirmed address. Sign out, then sign in with an email code or an email link. | Confirm your email first | You have no role yet

## app/routes/auth/sign-in-magic.tsx
**Removed:** Back to sign in

**Added:** Use another way to sign in

## app/routes/auth/sign-in.tsx
**Removed:** A 6-digit sign-in code was sent to | Choose another sign-in method | Email and password | Email stays on this computer during development. | Full name | Local development accounts | Local development inbox | Magic link | Open the inbox | Open the inbox on this computer and follow the magic link. | Seeded accounts such as | Sign-in problem | Use your password, a 6-digit email code, or a single-use magic link. All three sign into the same Acme account and role.

**Added:** Approver | Auditor | Bookkeeper | Controller | During development, no email leaves this computer. | Open inbox | Owner | Read it in the local inbox | Send a new code | Send a new link | We sent a 6-digit code to

## app/routes/expenses/detail.tsx
**Removed:** Action refused | Approval history | Approval workflow | Approved by ${expense.decidedByName ?? 'approver'} | Awaiting a different approver | Date incurred | Decision note | Expense not found | Invalid expense ID. | Not found | Paid out | Pending | Ready for payout | Receipt checked against budget | Record approval decision | Record outbound payout | Recorded | Rejected by ${expense.decidedByName ?? 'approver'} | Requires approval first | Review | Reviewed by | Self-approval is blocked | Step | The expense could not be loaded. | This expense does not exist.

**Added:** ${expense.merchant}, ${dateText(expense.incurredOn, locale)} | ${expense.submittedByName} will see your reason. The ${ formatMoney(amountCents, currency, locale) } will not be paid. | After approval | Approval of the expense | Approver’s note | Decision | Expense date | History | Not decided yet | Note (optional) | Nothing to pay | Paid on | Paid with | Ready to pay | Reason (required) | Reason for the rejection | Record the payout | Reject “${expense.title}”? | Sent to the approvers | Someone else must approve this | Submit a new expense | Submitted for approval | The change was refused | The payout was not recorded | Waiting for an approver to decide. | Your decision

## app/routes/expenses/index.tsx
**Removed:** All statuses | Expenses could not be loaded. | No expenses found | Submit an expense or adjust your filters. | Team expenses routed through dual-control approval before payout. | Title, merchant, or category

**Added:** Awaiting payout | Choose another status. | Description or merchant | No expenses yet | No matching expenses | Paid in the last 30 days | Status of the expenses | Submitted expenses appear here. | The expenses could not be loaded | Try another description or merchant, or clear the search.

## app/routes/expenses/new.tsx
**Removed:** Alpine Rail | Back to expenses | Customer workshop rail ticket | Enter a positive decimal amount (for example 145.00). | Notes | Optional receipt reference | Submission failed | Submit for approval | Submitted expenses enter the approval workflow and must be approved by a different team member. | Title

**Added:** Another team member must approve it before it is paid. | Enter the amount as a number, for example 145.00. | Northline Rail | Note for the approver | The expense was not submitted | The project, the people or the reason | Train to the client workshop

## app/routes/imports/batch.tsx
**Removed:** ${statusLabel(batch.kind)} import · Attempt #${batch.attemptCount} | Batch summary | Created | Import batch ${batch.id} progress | Import batch not found | Import batch | {{projectName}} | Imported once | Invalid batch ID. | Line results | Raw CSV line | Rejected lines | Retry batch | Retry refused | Stored as #${row.entityId} | The import batch could not be loaded. | This import batch does not exist. | Total rows

**Added:** ${statusLabel(batch.kind)}, ${batch.createdByName}, ${ shortTimeText(batch.createdAt, locale) } | Attempt ${batch.attemptCount} | Correct ${rows.length === 1 ? 'it' : 'them'} in the file, then import the file again. | Every row is valid | First attempt | Import in progress | Import not found | Import the corrected file | Import | {{projectName}} | Imported rows | Importing the file again does not add ${ batch.importedCount === 1 ? 'it' : 'them' } twice | No row was saved. Check that every quotation mark in the file is closed, then import the corrected file. | None of these rows were saved | None so far | Open the ${record.name.toLowerCase()} | Problem | Re-run import | Rejected rows | Row to fix | Rows read | Rows to fix | Saved | The file could not be read | The import was not started | The row was rejected. | This import does not exist. | This page updates on its own. | This row was not saved | Waiting to start | of ${batch.totalRows} in the file

## app/routes/imports/index.tsx
**Removed:** Batch | Batch ${b.id} progress | CSV content | Dataset | Download CSV | Export CSV | File name | Generate CSV export | Generate a spreadsheet-safe export for any ledger your role can read. Audit log exports include the latest 1,000 entries. | INV-2026-4101,Linden Health,finance@linden.example,USD,2026-07-15,Quarterly retainer,1450.00 | INV-2026-4102,Invalid Line,not-an-email,USD,bad-date,Broken line,-25.00 | Idempotent CSV batch imports with per-line error reporting and formula-safe CSV exports. | Import CSV batch | Imported / Rejected | Kind | Progress | Queue a CSV batch above. | Queue import | Record type | Request refused

**Added:** Audit log (latest 1,000) | Cells that look like formulas are exported as text. | Download ${EXPORT_TEXT[kind]} | Export again | File | Files are read in the background. Records that already exist are skipped. | INV-2026-4101,Linden Health,finance@linden.example,USD,2027-01-15,Quarterly retainer,1450.00 | INV-2026-4102,Marlow Studio,not-an-email,USD,15.01.2027,Workshop,-25.00 | Import a file | Imported files | Imported files appear here. | Not exported yet | Preparing the file | Rows read of ${batch.fileName} | Team lunch,Office,Restaurant Kreis,USD,2026-12-31,free | The files could not be loaded | The import history could not be loaded | The last export failed. Export it again. | The request was refused | Train to the client workshop,Travel,Alpine Rail,USD,2026-12-14,86.00

## app/routes/invoices/detail.tsx
**Removed:** ${invoice.customerName} (${invoice.customerEmail}) | Enter a valid positive payment amount. | Invalid invoice ID. | Invoice not found | Line items | Line total | No payments recorded yet. | Qty | Record inbound payment | Recorded payments | The invoice could not be loaded. | This invoice does not exist. | Voided from back office

**Added:** ${customerName} will no longer owe ${total}. This cannot be undone. | A payment of ${formatMoney(paidCents, currency, locale)} is already recorded. | A void invoice cannot be issued or paid. Its number stays in the list. | Amount in ${invoice.currency} | Bank statement reference | Draft total | From | Issue the invoice before you record a payment. | Never issued | Nothing is paid yet | Nothing owed | Paid part of the invoice | Payments for this invoice | Payments for this invoice appear here. | Received on | Record a payment | See the reason in the audit log | The customer owes this amount once you issue the invoice. | The payment was not recorded | This draft for ${total} can no longer be issued. This cannot be undone. | This invoice cannot be voided | This invoice is void. No payment is due. | To | Void ${number}? | Void this invoice

## app/routes/invoices/index.tsx
**Removed:** Balance | Create an invoice or broaden your filter. | Draft, issued, overdue, and settled customer invoices. | Invoice number or customer | Invoices could not be loaded. | No invoices found | Number

**Added:** ${daysText(-days)} overdue | A new invoice starts as a draft. | ${formatMoney(total, currency, locale)} by due date | Due ${dateText(invoice.dueDate, locale)} | Due in ${daysText(days)} | Due later | Due today | Due within 14 days | No invoices yet | No matching invoices | Not issued | Number or customer | Status of the invoices | The invoices could not be loaded | Try another number or customer, or clear the search.

## app/routes/invoices/new.tsx
**Removed:** Back to invoices | Could not create invoice | Create a draft invoice. Issue it on the detail page when ready to collect payment. | Create draft invoice | Customer email | Customer name | Enter a positive decimal unit amount (for example 1200.00). | Line item description | Monthly advisory retainer | Optional payment instructions | Quantity must be a positive whole number. | Unit amount

**Added:** Billing email | Enter a whole number as the quantity of line ${wrongQuantity + 1}. | Enter the tax as an amount, for example 96.00. | Enter the unit price of line ${wrongPrice + 1} as an amount, for example 1200.00. | Note to the customer | Payment instructions or a purchase order number | Save draft | Saved as a draft. The customer owes nothing until you issue it. | Set to ${TERM_DAYS} days from today. | The invoice was not saved

## app/routes/overview.tsx
**Removed:** ${report.overdueInvoiceCount} overdue invoice(s) | Additional currencies present | Audit activity appears here. | Financial summary for Acme. | New activity | No change | No entries yet | No expenses await approval. | Pending approvals | Pending expense approvals | Prior ${days}d: ${formatMoney(report.collectedCents.before, ccy, locale)} | Prior ${days}d: ${formatMoney(report.invoicedCents.before, ccy, locale)} | Queue clear | Recent audit entries | Reporting currency: ${ccy}. Last ${days} days compared with the prior ${days} days. | Service unavailable | Submitter | The overview report could not be loaded. Reload the page in a moment.

**Added:** ${formatMoney(lateCents, currency, locale)} in ${invoices} | ${rangeText(report, locale)}, in ${currency} | Approved, unpaid | Every change appears here. | Latest activity | New expenses appear here. | No activity yet | No open expenses | No overdue invoices | Nothing in the ${days} days before | Open expenses | Promise | Records in other currencies | The open invoices could not be loaded | The overview could not be loaded

## app/routes/payments.tsx
**Removed:** All directions | Apply | Direction | Enter a valid positive amount. | Filter direction | Inbound | Inbound invoice settlements and outbound payouts for approved expenses. | Issued invoice | Outbound | Paid at | Payment ledger | Payment refused | Payments could not be loaded. | Record inbound invoice payment | Record outbound expense payout | Target

**Added:** ${expense.title}, ${ formatMoney(expense.amountCents, expense.currency, locale) } | ${invoice.number}, ${invoice.customerName}, ${ formatMoney(invoice.balanceCents, invoice.currency, locale) } | Bank transfer reference | Choose an expense | Choose an invoice | Choose another direction. | Direction of the payments | Full open balance | In the currency of the invoice. Leave it empty if the customer paid in full. | Invoice or expense | Money in | Money in minus money out | Money out | Money that a customer paid on an issued invoice. | Name, record or reference | Net cash flow | No matching payments | Record a payout | The payments could not be loaded | Try another name, invoice, expense or reference, or clear the search.

## app/routes/team.tsx
**Removed:** Assign granular finance permissions, create custom roles, and inspect linked sign-in providers. | Change role | Create custom role | Create invitation | Delete | Expires | In use | Invite team member | Invited users receive their role automatically once their email is verified. | Remove | Reviews invoices, payments, and exports | Revoke | Role for ${member.email} | Role name | Save | Select any subset of permissions that your own role holds. | Sign-in methods | System | Team and roles | Team members | Treasury Analyst | Update refused

**Added:** ${role.memberCount} members | Area | Assign another owner first. Then you can change this role or remove this member. | Built in | Changes apply to every member with this role. | Create a role | Delete role | Delete “${role.name}”? | Give every member another role before you delete this one. | Invite a member | Invite member | Manage | Member since | Members of the team | No email is sent. The person gets the role when they sign in or create an account with this address. | No member has this role. | Open invitations | Person | Remove ${member.name}? | Remove member | Roles and permissions | Signs in with | Takes effect when they open their next page. | The invitation was not saved | The only owner of this team | The role was not saved | The team could not be loaded | They lose access to every page. You can invite them again. | Treasury analyst | Valid until | Views and exports invoices and payments | Withdraw | You can only grant permissions that you have yourself.

## app/routes/webhooks.tsx
**Removed:** Actions | Add HTTPS webhook endpoint | Add an HTTPS webhook endpoint. | Create endpoint | Delivery ID | Done | Endpoint | Endpoints | HTTPS URL | Invalid | Local development webhook receiver | Loopback-only receiver active during local development. Verifies HMAC-SHA256 signatures against the local receiver secret. | No endpoints | No local webhook requests received yet. Click Send test above. | Pause | Recent deliveries | Resume | Reveal | Secret | Send a test event or issue an invoice to trigger a signed delivery. | Signed event endpoints, delivery history, and local development receiver. | Signing secret for endpoint #${revealedSecret.webhookId}

**Added:** : '' }The receiver runs with the development server and checks every signature. | A public HTTPS address. Private network addresses are not allowed. | Accounting system | Add an endpoint | Add endpoint | Add the address of a system that should receive events. | Address | Copy it now. It is hidden again when you leave this page. | Copy secret | Delete endpoint | Delete “${name}”? | Deliveries | Each endpoint has its own signing secret. You can show it after saving. | Events | Hidden | It receives no further events, and its secret cannot be used again. | Its delivery history is deleted with it. | Latest payload: ${latest.event} | No endpoints yet | No response yet | Not checked | Not checked yet | Not confirmed | Not verified | Nothing received since the server started | Received by the local endpoint | Received events | Response | Rotate the signing secret? | Send | Send a test or issue an invoice to see deliveries here. | Send a test to the local endpoint. A restart clears this list. | Send now | Send signed events to other systems when a record changes. | Show secret | Signing secret | The current secret stops working immediately. Give the receiver the new secret. | The deliveries could not be loaded | The endpoint was not saved | The endpoints could not be loaded | The next event uses the new settings. | The receiver uses it to check each delivery.

## app/server/money-format.ts
**Removed:** Create roles and assign members | Create, issue, and void invoices | Manage webhooks and secrets | Run and retry imports | View team and roles | View webhooks and deliveries

**Added:** Choose today or an earlier day. | Contractors | Create | Create, issue and void invoices | Infrastructure | Legal | Manage endpoints and secrets | Manage roles and members | Marketing | Office | Other | Run and re-run imports | Software | Training | View | View endpoints and deliveries | View members and roles

## app/server/cashflow.ts
**Added:** Collected | Earlier balance | Left over | Other categories | Other customers | Paid out
