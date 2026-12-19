# Text of ten documentation pages

Each page was written against the preview on JSR and the source on `next`. The code samples pass the type
check against the published packages, and the quoted output comes from a run.

| File | Type | Address | Screen | Words | Limit |
| --- | --- | --- | --- | ---: | ---: |
| `home.md` | Docs home | `/` | `home.html` | 860 | 900 |
| `quickstart.md` | Quickstart | `/starters/showcase/` | `quick.html` | 589 | 650 |
| `guide-define-contract.md` | Guide | `/guides/apis/define-a-contract/` | `guide.html` | 560 | 600 |
| `guide-handle-missing-record.md` | Guide | `/guides/apis/handle-a-missing-record/` | `missing.html` | 451 | 600 |
| `guide-run-a-job.md` | Guide | `/guides/jobs/run-a-job/` | `job.html` | 409 | 600 |
| `guide-change-the-theme.md` | Guide | `/guides/ui/change-the-theme/` | `theme.html` | 373 | 600 |
| `concept-what-survives-a-restart.md` | Concept | `/concepts/durability/` | `concept.html` | 805 | 900 |
| `reference-service-client.md` | Reference | Generated | `reference.html` | 383 | 1,200 |
| `cli-service-add.md` | Reference | Generated | `cli.html` | 366 | 1,200 |
| `search.md` | Labels and example results | None | `search-*.html` | 429 | None |

Words are prose only, without code and tables. The theme builder has its text on the screen,
`create.html`.

The screens are in [`../design-system/screens/`](../design-system/screens/). The benchmark page holds its
own text in [`../benchmark-page/`](../benchmark-page/).

## Example

[`example/`](./example/) has the files that the pages add to a project from `netscript init my-app`: an
administrator invites a person by email, and a worker sends the invitation. The files show the state
after "Define a contract operation". The CLI writes the rest of the
project, such as `services/members/src/routers/v1.ts`, which lists the handlers.

`mail-server.ts` stands in for an email API. It refuses the first request with 503 and sends one email
for each idempotency key, so a retry can be seen without an account. "Run a background job" sends with a
plain `fetch` and its own `mail.ts`, because that reader may have no email provider.

Only "Run the order starter" and the saga in "Background jobs and crash recovery" are about orders.

## Format

`{{version}}`, `{{version.stable}}`, `{{version.deno}}` and `{{version.aspire}}` are filled in by the build.
The screens show the values of 19 December 2026. No version is typed in a text.

A comment before each block names its role, such as `title`, `lede`, `code`, `result`, `recovery` or
`margin-note`. The layout places the block by its role.

- `<!-- file: path | focus: line 4 | point at: name -->` describes the code block below it: the file name
  in the header, the highlighted line and the name whose type is shown.
- `<!-- draw: ... -->` describes a figure for the designer. The line below it is the visible title.

Links to another file in this folder end in `.md`. A link to a page that has no text here is its
address on the site.

## Keep when you edit

- Maya Rossi is already a member, and Jonas is invited. Addresses end in `.example` or `example.com`.
- Order 39 is the order that the reader fulfils in the starter. Its data ends at order 40.
- Ports change at each start. Samples say so in a comment.
- An error message is quoted exactly, so that search can find it.
- Run `deno task docs:copy <file>` and the snippet check after a change.
