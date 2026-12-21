---
rfc: 0026
title: New NetScript documentation
status: Superseded
superseded-by: 0028
authors: ['@rickylabs']
created: 2026-12-15
accepted: 2026-12-19
tracking-issue: https://github.com/rickylabs/netscript/issues/3067
target-milestone: Docs & Quality
---

# New NetScript documentation

> [!NOTE]
> [RFC 0028](0028-fresh3-docs-platform-and-architecture.md) (#3192) superseded this RFC on
> 2026-12-21. `docs/site/` remains the permanent source of truth. In Phase 1, Fresh 3 in
> `apps/docs/` must reproduce its content 1:1. Phase 2 evolves the documentation architecture in
> `docs/site/`.

## Summary

The next minor release of NetScript, called the release below, gets a new documentation site. It has
at most 92 written pages and 57,000 words, against 165 pages and 246,050 words on 2026-12-15. Each
page has a type with a word limit and required sections. Package and CLI reference pages are
generated from the source. The site runs on Fresh 3 and `@netscript/fresh-ui`, and replaces the Lume
site. The pages are written on `next` in 14 groups. Each group is compared with the pages it
replaces, for people and for coding agents, before it is closed.

## Motivation

On 2026-12-15 the built site had 237 pages: 165 written by hand, 50 of generated reference and 22
redirects. The [UX study](../docs/site/_plan/11-ux-study.md) measured the cost for readers:

| Problem                                     | Measurement                                                                                                |
| ------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| Search misses exact names                   | For 15 exported symbols, the reference page came first 4 times                                             |
| Recovery text is far from the failure       | The timeout in step 3 of the quickstart is explained about 790 words later                                 |
| Two pages teach different APIs for one task | The chat tutorial uses `toolDefinition`, the AI page names `defineAiTool`                                  |
| No upgrade instructions                     | The task "upgrade to the next release" ends without a page                                                 |
| The preview site names the wrong version    | The install command on the docs home at `/netscript/next/` has the stable version. JSR has a newer preview |

Two changes in the release make many examples wrong. oRPC v2 removes `.route()` from the contract
builders and changes the result of `safe()` ([RFC 0013](0013-orpc-v2-readiness.md)). Drizzle
replaces Prisma ([RFC 0019](0019-drizzle-v1-database-architecture.md)). On `next` at commit
`3b6381ac2`, 17 of the 234 Markdown files call `.route(` and 47 name Prisma. A coding agent has no
training data for either API, so the docs of the installed version are its only source.

## Guide-level explanation

### What a reader gets

The first page opens with this text:

> A TypeScript framework for full-stack web apps and distributed systems.

> Pages, APIs, background jobs and AI agents in one project on Deno, Fresh and Preact. Run a service
> inside the web app or on its own server. The code that calls it stays the same.

The docs home then shows one feature in four files: an administrator invites a person, the service
checks the role and stores the invitation, a worker sends the email, and the form shows the error of
the service next to its field. After that come the parts that NetScript includes, the theme picker,
a crash with measured times, the benchmarks and the reasons to choose something else.

The reader chooses a theme on the home, and the install command gets `--preset`. The theme builder
at `/create/` adds a custom colour, checks its contrast and prints the same command. A second list
chooses between an empty project and a starter.

Guides and tutorials use one example, a `members` service with invitations. A reader can add it to
any project, so no guide needs a starter. Each starter has its own page.

A reader finds a page for the first project, a tutorial of four chapters, guides of up to 600 words
with a check and the errors that can occur, concepts with one drawing, a generated reference,
benchmarks and an upgrade page.

In a code block, pointing at a name shows its TypeScript type. A search for an exact symbol, command
or error message opens the matching page first. Each guide shows the date of its last successful
run. The [design system](../docs/site/_plan/15-design-system.md) specifies the look, and
[sample files](../docs/site/_plan/samples/) show the finished pages.

### What an author does

An author picks a page type, copies its template and writes Markdown:

```yaml
---
type: guide
title: Define a contract operation
status: shipped
task: Add an operation to a contract, implement it and call it from the web app
when: A page or another service needs a new call
touches:
  - { path: contracts/versions/v1/members.contract.ts, ownership: yours }
  - { path: services/members/src/routers/v1.ts, ownership: yours }
commands:
  - netscript contract inspect members
symbols:
  - "@netscript/contracts#baseContract"
  - "@netscript/sdk/client#createServiceClient"
---
```

The text has no typed NetScript version. An install command is written as
`jsr:@netscript/cli@{{version}}`, and the build fills in the number. The front matter field `since`
keeps a typed version, because it is data. `deno task docs:grade <file>` prints the failed rules and
their lines.

### What a coding agent reads

Every page has a Markdown copy at the same address plus `index.md`. `llms.txt` lists the pages with
one line each, taken from `task` and `when`. The MCP server of `netscript agent mcp` and
`netscript agent init --with-docs` carry the pages of the installed version. There is no separate
text for agents.

## Reference-level explanation

### Pages

A word is a token in the prose of the built page. Front matter, code, tables and diagrams do not
count.

| `type`      |     Pages |       Word limit | Required sections                                                                            |
| ----------- | --------: | ---------------: | -------------------------------------------------------------------------------------------- |
| `home`      |         1 |              900 | Command, one feature in code, included parts, limits, next pages                             |
| `start`     |         5 |              650 | First project and starters: command, expected output, errors. Project structure: one diagram |
| `tutorial`  |         7 |              900 | Goal, steps, check, errors, files created                                                    |
| `overview`  |        12 |              400 | Definition, when to use it, smallest example, guides                                         |
| `guide`     |        48 |              600 | Result, steps, check, errors, limits                                                         |
| `concept`   |         8 |              900 | Answer, one diagram, consequences                                                            |
| `decision`  |         2 |              700 | Reasons to choose something else, method                                                     |
| `utility`   |         5 |              800 | One table or a list of steps                                                                 |
| `reference` | Generated | 1,200 per module | Signature, parameters, errors, related guides                                                |

This plan has 88 pages and at most 56,650 words. The limit for the whole site is 92 pages and 57,000
words. After that, a new page replaces an old one.

```text
/                                 Docs home
/start/create-a-project/
/start/project-structure/
/starters/<id>/                   One page for each starter that the CLI ships
/why/                             Trade-offs and reasons to choose something else
/benchmarks/                      Benchmarks
/benchmarks/methodology/
/learn/members/01..04/            Page, invitation, sign-in and roles, live activity
/learn/with-an-agent/01..03/      One person and an agent build one feature, split at the contract: one writes the service, the other the page.
/guides/<group>/                  apis, data, pages, ui, live-data, jobs, workflows, auth,
                                  notifications, ai, plugins, ops
/guides/external-stores/          Keep an existing database or identity provider
/guides/time-and-locale/
/concepts/<idea>/                 contracts, ownership, durability, observability, plugins,
                                  process-isolation, portability, mcp
/reference/                       Packages, CLI commands and Fresh UI components
/reference/<package>/<module>/
/reference/cli/<command>/
/design-system/components/<name>/ Generated, with a live example
/create/                          Theme builder
/status/  /upgrade/  /glossary/  /agents/
```

Generated pages and the theme builder do not count toward the limits. Page titles and code for each
part are in the [content study](../docs/site/_plan/12-content-study.md).

### Example project and starters

`docs/content/_example/` holds the files that the guides and the tutorial add to a project from
`netscript init my-app`: the contract, the service, the job, the pages and the schema for members
and invitations. The checks run in this project. The docs own it, because a starter changes its
names and its content with the product it shows.

The list of starters on the home, in the contents and at `/create/` is read from the registry of
`netscript init --from`. A new starter appears when it ships, with one page of type `start`.
Renaming a starter changes one entry and its page. The registry ships three starters: `shop`,
`assistant` and `analytics`.

The pictures in the theme picker are screenshots of the example project. The build takes them for
each theme in light and dark, so they show the components that the command installs. The look of
single themes and the options of `/create/` are separate work under
[#2443](https://github.com/rickylabs/netscript/issues/2443).

### Sources of facts

| Fact                                | Source                                                                                                                  |
| ----------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| Signatures, parameters, types       | `deno doc --json` and the TypeScript language server                                                                    |
| Commands and options                | CLI command manifest                                                                                                    |
| Who writes a file                   | The CLI, once it can print that list. Until then each guide names the files in `touches`                                |
| Release status and measured numbers | `docs/content/_data/claims.ts`, with version, unit, date and a link to the receipt                                      |
| Benchmark results                   | One data file, written from benchmark receipts. The version is the measured one, from the receipt                       |
| NetScript versions                  | `https://jsr.io/@netscript/cli/meta.json`. Stable is `latest`. Canary and next are the highest prerelease of their line |
| Tool versions                       | `.github/toolchain.env`                                                                                                 |

Each page has a lock file with a hash of the signature of every symbol it uses. When a signature
changes, the framework pull request gets a warning with the page names.

[R-COPY-VERSION](../docs/architecture/doctrine/12-public-writing.md#r-copy-version-a-version-comes-from-data)
says where a version may appear. Markdown has four tokens for those places: `{{version}}` for the
version that this copy of the docs describes, `{{version.stable}}`, `{{version.deno}}` and
`{{version.aspire}}`. An unknown token stops the build, and so does a failed request to JSR. Each
publication to JSR starts a docs build. A check compares the live pages with JSR after it and once a
day.

### Site

The site is an application in `apps/docs/`, built with Fresh 3, Vite 8, Preact 11 and
`@netscript/fresh-ui`. Nitro writes static files. The script that loads with a page may have 40 KB
with gzip, and 60 KB on the benchmark page. An early Fresh 3 application sent 28.14 KB.

### Checks

`deno task docs:grade <file>` runs eleven rules and prints each failure with its line. A page passes
or fails. There is no score, because weights between rules would be opinions.

| Rule             | A page fails when                                                                                                                                                              | Required from |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------- |
| R1 Code          | A TypeScript block does not compile                                                                                                                                            | Group 0       |
| R2 Links         | A link, an anchor or a page key does not resolve                                                                                                                               | Group 0       |
| R3 Wording       | `deno task docs:copy` has a finding, a typed version included, or the text has an issue or RFC number                                                                          | Group 0       |
| R4 Size          | The front matter is invalid, or the page has more than 125 percent of its word limit                                                                                           | Group 0       |
| R5 Private names | A built file contains a name from the private list                                                                                                                             | Group 0       |
| R6 Versions      | A built page has a NetScript version that is neither a resolved value nor from a receipt or the release notes                                                                  | Group 0       |
| R7 Run           | A command or check step fails in a fresh copy of the example project, or the quoted output differs                                                                             | Group 1       |
| R8 Names         | A symbol, command or flag is missing in the source or in the front matter, or the lock is old                                                                                  | Group 1       |
| R9 Sections      | A required section is missing or out of order, the opening has more than 60 words, the first code comes after 150 words, or recovery text is more than 60 words from its check | Group 1       |
| R10 Example      | A TypeScript block is not part of a file in the example project after the steps of the page                                                                                    | Group 1       |
| R11 Terms        | A glossary term is used before its definition                                                                                                                                  | Group 2       |

R1 to R3 extend `docs:snippets`, `docs:links` and `docs:copy` to the new folder, and R3 gets one
more rule for issue and RFC numbers. R4 is a word count and R6 a search in the built files. So group
0 does not wait for the other rules. A page between 100 and 125 percent of its limit passes with a
warning.

The list of R5 and the held-out questions of the comparison are secrets of the GitHub environment
`docs-checks`, which only a workflow on `main` can read. It takes the built files of a pull request
as an artifact, runs no code from it and reports the file and the number of matches, never the name.

Whether a reader finishes the task is measured by the cold run and the comparison below.

### Migration

#### Groups

A group has 4 to 9 pages on one topic. The groups are written on `next` in this order, one at a
time. A group starts when the issues in the last column are closed, because a page about an API that
is about to change is written twice.

|  # | Group                                                                                                              |  Pages | Waits for                                                            |
| -: | ------------------------------------------------------------------------------------------------------------------ | -----: | -------------------------------------------------------------------- |
|  0 | Docs home, first project, shop, assistant and analytics starters, four guides, one concept, benchmarks             |     11 | Steps 1 to 9, and the two defects below                              |
|  1 | Project structure, jobs, tasks, webhooks, schedules                                                                |      7 |                                                                      |
|  2 | Workflows, live data, short-lived state                                                                            |      7 |                                                                      |
|  3 | Notifications, components, own theme, `@netscript/charts` and its `./a2ui` entry point (`/guides/ui/add-a-chart/`) |      9 |                                                                      |
|  4 | Operations, traces, deployment, file ownership                                                                     |      8 |                                                                      |
|  5 | AI tools, agent loop, chat                                                                                         |      6 |                                                                      |
|  6 | Pages, islands, forms, desktop window                                                                              |      6 | [#2814](https://github.com/rickylabs/netscript/issues/2814)          |
|  7 | Contracts, service client, cached reads                                                                            |      5 | [#2672](https://github.com/rickylabs/netscript/issues/2672)          |
|  8 | Sign-in, access rules, directory                                                                                   |      4 | #2672                                                                |
|  9 | Database, external stores, safe retries                                                                            |      6 | [#2799](https://github.com/rickylabs/netscript/issues/2799), #2672   |
| 10 | Plugins                                                                                                            |      4 | [#2795](https://github.com/rickylabs/netscript/issues/2795), #2672   |
| 11 | Members tutorial                                                                                                   |      4 | Groups 6, 7 and 9                                                    |
| 12 | Agent pages and the tutorial with an agent                                                                         |      5 | [#2712](https://github.com/rickylabs/netscript/issues/2712), group 7 |
| 13 | Trade-offs, benchmark method, status, upgrade, glossary, portability                                               |      6 | Groups 1 to 12                                                       |
|    | **Total**                                                                                                          | **88** |                                                                      |

[#2800](https://github.com/rickylabs/netscript/issues/2800) and
[#2815](https://github.com/rickylabs/netscript/issues/2815) plan to rewrite current pages for
Drizzle and Fresh 3. Groups 9 and 6 replace that work. In the current pages only the code samples
change, so that they compile.

Groups 1 to 5 have 37 pages. Their APIs are outside the two open milestones, so they follow group 0
directly. Group 6 waits for the last builder renames of the Fresh 3 work. Groups 7 to 13 have 34
pages. They wait for the milestone of the oRPC v2 cut-over with 11 open and 0 closed issues, or for
"Drizzle v1 Database Architecture" with 15 open and 0 closed, both counted on 2026-12-19.

The docs home starts with `deno task dev` in a new project and shows a build with
`NETSCRIPT_UNIFIED_SERVICES`. Both fail in the current preview: the first stops after a second
([#3061](https://github.com/rickylabs/netscript/issues/3061)), and the second answers 500 for a
service with a database ([#3062](https://github.com/rickylabs/netscript/issues/3062)). Group 0 is
published when both are closed.

Four finished pages use `.route()`, the result of `safe()` or the error body that RFC 0013 changes:
the docs home, "Define a contract operation", "Handle a missing record" and the service client
reference. The same two guides, the docs home, the shop starter, "Background jobs and crash
recovery" and the example project use Prisma in a few lines. Group 0 publishes them in the preview
as they are. Groups 7 and 9 revise them, and a revision does not count as a page.

#### Work on one page

| Step         | Result                                                                                                                    | Done by                                               |
| ------------ | ------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------- |
| 1 Facts      | A fact file: every claim with its file and line at a named commit of `next`                                               | Author                                                |
| 2 Run        | Every command and check, run in a fresh copy of the example project. The receipt has version, date, exit codes and output | Script                                                |
| 3 Text       | Markdown from the template of the page type                                                                               | Author                                                |
| 4 Checks     | `docs:grade` passes                                                                                                       | CI                                                    |
| 5 Fact check | Each sentence is traced to the fact file or the receipt. A sentence without a source is removed                           | A checker who did not write the page                  |
| 6 Cold run   | The task of the page, done in a fresh project with the page as the only source                                            | A reader who saw neither the source nor the fact file |
| 7 Merge      | The page is in the preview                                                                                                | Checker                                               |

The maintainer approves three things: the plan of a group, its first page after step 6, and its
report. The other pages of the group are written after the first one is approved. The checker
approves each of them. A person does the cold run for the first page of a group, the first project
and every tutorial chapter. For other pages a coding agent without access to the repository or the
network may do it.

A group stops when:

- a command fails in the fresh project, or the source contradicts the plan. The defect gets an issue
  and the page waits. No page describes behaviour that the source lacks.
- a pull request on `next` changes the signature of a symbol that the group uses.
- the example project lacks a file that a page needs. The file is added to the example first.
- the first page is not approved after two rounds. The template or the page type is corrected in
  this RFC before the group continues.
- the report of the group misses a number below.

#### Comparison with the current pages

The baseline is `docs/site/` at commit `3b6381ac2` of `next`, from 2026-12-19. It has 243 page
sources, of which 234 are Markdown files with 1,555 second-level headings.

**Coverage map.** `docs/content/_data/coverage.json` has one row for each page source and each
second-level heading, 1,798 rows. A row names its topic and one target: a new page, a module of the
generated reference, a merge into another page, or `dropped` with a reason.
`deno task docs:coverage` reads the sources from the baseline commit and fails on a missing row, an
unknown target or a dropped row without a reason. With `--group` it also fails when a row of the
topic has no target. Step 11 writes the redirects from the same rows.

**Coding agents.** `packages/mcp/benchmarks/doc-retrieval.ts` measures how much of a page's code,
commands and links a `get_doc` response keeps. The search fixture has 8 cases. Neither shows whether
an agent gets a correct answer. `deno task docs:agent-eval` runs one commit of the server on both
sets of pages:

| Measure         | Method                                                                                                                                                              | Model           |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------- |
| Right page      | `find_guidance` gets the question. The expected page is in the first three results                                                                                  | No              |
| Other words     | 28 more wordings of these questions: typing errors, terms of other frameworks, error messages and vague requests. The expected page is in the first three results   | No              |
| Useful results  | The share of tokens in the recommendations of `find_guidance` that comes from an expected page                                                                      | No              |
| First response  | The answer facts are complete in the `find_guidance` response itself                                                                                                | No              |
| Links           | The `related` list of the response names the page that the reader needs before or after the answer                                                                  | No              |
| Answer in reach | `get_doc` reads the results in order. The answer facts are complete after two calls. Tokens are counted                                                             | No              |
| Correct answer  | A model answers with the four docs tools only. Code checks the facts, the `netscript` commands and their options, rejects removed API names and compiles the answer | Yes, three runs |
| Hard question   | 60 questions about decisions, faults, several topics at once and features that do not exist                                                                         | Yes, three runs |
| Task            | 14 tasks in a fresh copy of the example project with the docs tools only. A script checks the result                                                                | Yes, three runs |
| Cost            | Tokens, tool calls and minutes of all runs, divided by the number of correct answers                                                                                | From the runs   |

There are 168 questions, 12 for each group. They are written in step 9, before group 1 starts, by
people who write no page of that group. After that a question changes only with the maintainer's
approval, and a script rejects other edits. For each group, 4 of the 12 questions are held out. They
are stored outside the repository, and authors see only the counts. A question is marked `changed`
when the API or the feature differs between the baseline and `next`. Results for `changed` questions
are reported separately, and the old pages are compared on the other questions only.

| Measure                         | 8 open questions | 4 held out | Against the old pages    |
| ------------------------------- | ---------------: | ---------: | ------------------------ |
| Right page                      |                8 |          3 | Not fewer                |
| Answer in reach                 |                8 |          3 | Median tokens not higher |
| Correct answer                  |                8 |          3 | Not fewer                |
| Answers with a removed API name |                0 |          0 |                          |

A correct answer is correct in two of three runs. When an open question fails, the page or the
search is corrected, and the question stays. Over all groups, 50 of the 56 held-out questions pass
each of the three measures. If all 56 pass all three, harder ones are written for the next release,
because the set no longer finds a weakness.

A group that owns a task passes it in two of three runs. Before step 11, 12 of the 14 tasks pass.

**Hard questions.** The 168 questions mostly ask how to do one thing. These 60 ask for more, and 20
of them are held out:

| Kind           | Questions | Example                                                                 | Checked by                                                                                                                                                                       |
| -------------- | --------: | ----------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Decision       |        20 | When does work belong in a workflow, and when is a job enough?          | A list of statements that a good answer contains, each with its source. A model from another vendor than the answering one marks them. A person marks one answer in five as well |
| Fault          |        16 | The worker is healthy, but the job never runs                           | A project with the fault and its recorded output. Code checks that the answer names the cause and the repair                                                                     |
| Several topics |        12 | Save an invitation, send the mail and free the seat when nobody answers | Facts from pages of at least three groups                                                                                                                                        |
| Not available  |        12 | How do I use MongoDB as the main database?                              | The answer says that NetScript does not have it, and names no invented API                                                                                                       |

Decisions get points: the statements found, divided by the statements in the list. If the person and
the model disagree on more than one statement in ten, the lists are corrected once and all answers
are marked again. If they still disagree, a person marks all answers. A corrected list needs the
approval of the maintainer, like a question. The first full run sets the goals for hard questions,
cost, links and the first response. Until then the report shows them without a limit.

**With and without docs.** A model may know an answer from its training. The 14 tasks therefore also
run without the docs tools. The difference is what the pages add.

**When it runs.** Questions across topics need all pages, so the benchmark grows with the groups:

| Moment                   | Runs                                                                                                |
| ------------------------ | --------------------------------------------------------------------------------------------------- |
| Pull request with a page | The measures without a model, for the questions of its group                                        |
| Report of a group        | Its 12 questions, wordings, links, walk and tasks, and the hard questions whose groups are complete |
| Before step 11           | Everything, with the old and the new pages. The tasks also run without docs                         |
| Before each release      | Everything, with the new pages. The old pages run again only when the answering model changes       |

The run before step 11 needs at most about 1,370 model runs and 120 markings: 504 for the 168
questions on the new pages, 378 for the 126 of them that are not marked `changed` on the old pages,
360 for the hard questions on both and 126 for the tasks. Hard questions marked `changed` skip the
old pages, which lowers the number. The run before a release needs about 730 model runs and 60
markings.

**People.** These measures need no large study:

| Measure             | Method                                                                                                | A group needs                              |
| ------------------- | ----------------------------------------------------------------------------------------------------- | ------------------------------------------ |
| Steps to the answer | One scripted walk for each group: clicks, pages and words above the answer                            | Not more clicks, at most half the words    |
| Length              | Words of the new pages against words of the rows mapped to them                                       | A report                                   |
| Recovery            | Each quoted error is triggered once in a fresh project. A search for the message opens the page first | Every error                                |
| Cold run            | Step 6. For the first page a second person does the same task with the old pages                      | Done without help. Both times are reported |

The moderated test with five to eight developers runs once on the preview, after group 4.

#### Preview address

`tools/docs-site/assemble-channels.ts` builds each channel from a Git ref and copies it to
`/netscript/`, `/netscript/canary/` or `/netscript/next/`. For the `next` ref it gets a second
build, `apps/docs/` with the base path `/netscript/next/preview/`. The preview is absent from
`versions.json`. Each preview page has `<meta name="robots" content="noindex">`, a banner, and links
to the current pages that it replaces, taken from the coverage map. Step 11 moves the build to
`/netscript/next/` without banner and links.

#### Docs in the packages

The MCP server and `netscript agent init --with-docs` carry one set of pages, and `{{version}}` in
it is the version of the package that contains it. Until step 11 it is the current set, and step 11
replaces it in one pull request. A mixed set returns an old and a new page for one question, and the
old pages link to addresses that the new set lacks. `docs:agent-eval` reads the new pages from a
folder, so no release has to carry them earlier. While groups wait, a pull request that changes an
API keeps the code samples of the current pages compiling and leaves their text.

### Order of work

[The build plan](../docs/site/_plan/16-docs-engine-plan.md) has the steps, limits and file names.

| Step   | Content                                                                                     |
| ------ | ------------------------------------------------------------------------------------------- |
| 1 to 8 | Static output, theme, page layout, code blocks, search, drawings, benchmark page, reference |
| 9      | Checks, baseline, coverage map, questions                                                   |
| 10     | Groups 0 to 13                                                                              |
| 11     | `/next/` and the packages switch to the new pages. `docs/site/` is removed from `next`      |

The stable docs change with the release.

## Drawbacks

- Three quarters of the written text goes away. With the release, the docs of the line before it
  move to `/v0.0/`, with the version of their tag. The build needs a fourth address for that.
- Two sets of pages exist on `next` until step 11. An API change edits code samples in both.
- 34 pages cannot start before two milestones land. If those slip, the switch slips with them.
- The comparison costs 228 questions, 14 tasks, a store for the held-out part and about 1,370 model
  runs before the switch.
- The site depends on Fresh 3 and Nitro before both are stable. Step 1 tests static output, and the
  Lume site stays until step 11.

## Rationale and alternatives

- **Edit the current pages.** The release replaces the data layer, the web runtime and the RPC
  version, so most examples change anyway.
- **Keep Lume.** It sends 6 KB of JavaScript. The components of `@netscript/fresh-ui` and the types
  in code blocks would have to exist twice.
- **Use Starlight, Fumadocs or Docusaurus.** They bring a second component library and build.
- **Write separate pages for coding agents.** Two texts about one API drift apart.
- **Write the pages in the order of the contents list.** Contracts and the database come first
  there, and both change before the release.
- **Score each page with 100 points.** Criteria such as the share of code or the number of names per
  80 words can be raised without helping a reader. A model that labels paragraphs needs its own
  machine, signed results and a calibration. The cold run and the agent evaluation measure the
  result directly.
- **Switch the packaged docs group by group.** Each release would answer some questions twice.
- **Use a starter as the example of every guide.** The reader would have to create that application
  to follow a guide, and a change to the starter would change every page.

## Breaking changes and migration

- Pages that move get a redirect from their old address. Pages without a successor show the closest
  titles.
- `/upgrade/` covers the step to the release with Drizzle, Fresh 3 and oRPC v2.
- The page addresses that `get_doc` accepts change in step 11. `netscript agent init --with-docs`
  keeps installing an offline copy.

## Prior art

- [Diátaxis](https://diataxis.fr/) separates tutorials, guides, reference and explanation. The page
  types here add word limits.
- [Public writing](../docs/architecture/doctrine/12-public-writing.md) has the wording rules of
  `docs:copy`.

## Unresolved questions

None.

## Future possibilities

- A website at `netscript.dev` with the same design system. It needs its own proposal. The docs then
  move to `docs.netscript.dev`. Until then they keep their address.
- A model that marks removable sentences in a pull request, as advice.
