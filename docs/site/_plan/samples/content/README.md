# Text of ten documentation pages

Each page was written against the preview on JSR and the source on `next`. The code samples pass the type
check against the published packages, and the quoted output comes from a run.

| File | Type | Screen | Words | Limit |
| --- | --- | --- | ---: | ---: |
| `home.md` | Docs home | `home.html` | 849 | 900 |
| `quickstart.md` | Quickstart | `quick.html` | 589 | 650 |
| `guide-define-contract.md` | Guide | `guide.html` | 560 | 600 |
| `guide-handle-missing-record.md` | Guide | `missing.html` | 451 | 600 |
| `guide-run-a-job.md` | Guide | `job.html` | 409 | 600 |
| `guide-change-the-theme.md` | Guide | `theme.html` | 373 | 600 |
| `concept-what-survives-a-restart.md` | Concept | `concept.html` | 805 | 900 |
| `reference-service-client.md` | Reference | `reference.html` | 398 | 1,200 |
| `cli-service-add.md` | Reference | `cli.html` | 366 | 1,200 |
| `search.md` | Labels and example results | `search-*.html` | 424 | None |

Words are prose only, without code and tables. The theme builder has its text on the screen,
`create.html`.

The screens are in [`../design-system/screens/`](../design-system/screens/). The benchmark page holds its
own text in [`../benchmark-page/`](../benchmark-page/).

## Example

[`example/`](./example/) has the files that the pages add to a project from `netscript init my-app`: an
administrator invites a person by email, and a worker sends the invitation. The files show the state
after "Define a contract operation". The docs home leaves out the `data` of the error to stay short.

`mail-server.ts` stands in for an email API. It refuses the first request with 503 and sends one email
for each idempotency key, so a retry can be seen without an account.

Only "Run the order starter" and the saga in "Background jobs and crash recovery" are about orders.

## Format

`{{version}}`, `{{version.stable}}`, `{{version.deno}}` and `{{version.aspire}}` are filled in by the build.
The screens show the values of 19 December 2026. No version is typed in a text.

A comment before each block names its role, such as `title`, `lede`, `code`, `result`, `recovery` or
`margin-note`. The layout places the block by its role.

- `<!-- file: path | focus: line 4 | point at: name -->` describes the code block below it: the file name
  in the header, the highlighted line and the name whose type is shown.
- `<!-- draw: ... -->` describes a figure for the designer. The line below it is the visible title.

## Keep when you edit

- Maya Rossi is already a member, and Jonas is invited. Addresses end in `.example` or `example.com`.
- Order 39 is the order that the reader fulfils in the starter. Its data ends at order 40.
- Ports change at each start. Samples say so in a comment.
- An error message is quoted exactly, so that search can find it.
- Run `deno task docs:copy <file>` and the snippet check after a change.
