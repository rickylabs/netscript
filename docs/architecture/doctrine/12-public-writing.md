# 12. Public Writing

Axioms governed: A1, A2, A14.

The published surface is the product, and its text is part of that surface. A heading, a button
label or an error message is reviewed like an exported type: it names the right thing, it is
correct, and the source proves it.

This chapter sets the rules for every word a user can read. `deno task docs:copy` (F-21) checks the
rules that a script can decide. A reviewer checks the rest.

## Where it applies

| In scope                                                           | Out of scope                                |
| ------------------------------------------------------------------ | ------------------------------------------- |
| Documentation pages, package and plugin READMEs, JSDoc             | `.llm/runs/` and other run artifacts        |
| The website, slides, Figma screens and share images                | Commit messages and code comments           |
| CLI output, error messages, interface labels, tooltips             | Doctrine and harness files (structure only) |
| Chart labels, captions, illustrations, `alt` text and `aria-label` |                                             |
| Release notes and announcements                                    |                                             |

## The reader

Write for a software architect with fifteen years of production experience. They know queues,
isolation levels, JWTs, back-pressure and p99 latency. They are deciding whether NetScript can run a
system they will be on call for, and they will check your claims against the source.

Before a page is done, read it as that person and ask of each sentence:

1. What would I check here, and does the page tell me where?
2. Could this sentence stand unchanged in another framework's documentation? If it could, delete it.
3. Does the sentence only connect, summarise, reassure or sell? If it does, delete it.

## Rules

### R-COPY-FACT. State what a named thing does

The subject of a sentence is a component, a process, a command or the reader. The verb says what
happens. Conditions and numbers are in the same sentence.

| Write                                                                                                                  | Do not write                                          |
| ---------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------- |
| After 500 ms one caller refreshes the result. Other callers can use the previous value for up to two more seconds.     | Smart caching keeps your app fast under pressure.     |
| A worker that crashes leaves the message in the queue. Another worker can take it when the visibility timeout expires. | Your jobs are always safe, even when things go wrong. |
| The default policy is three retries with a fixed delay of 1 second.                                                    | Built-in resilience with intelligent retries.         |

### R-COPY-SOURCE. Publish nothing that has no source

Every claim comes from code, a test, a measurement or a specification that the author has read. Keep
the file and line in the author's notes or in the pull request.

- Do not invent features, defaults, limits, quotes, customers, adoption figures or benchmark
  results.
- Show output from a real run. A type shown in a hover card comes from the language server.
- Example data uses `Acme` and invented people with `.example` addresses, so nobody takes it for a
  customer.
- Compile code samples with `deno task docs:snippets`.
- When the source does not answer a question, leave the claim out and report the gap.

### R-COPY-HEADING. A heading names its subject

A reader who sees only the headings knows what the page covers.

| Write                              | Do not write                         | Reason                       |
| ---------------------------------- | ------------------------------------ | ---------------------------- |
| Call the members service over HTTP | One member, two doors                | A riddle                     |
| Delivery guarantees                | What happens when things go wrong?   | A question                   |
| Choose a queue provider            | Four decisions before you write code | A count used as a teaser     |
| Requests per second                | How busy it can get                  | A technical term paraphrased |
| Auth backends                      | The three backends                   | A count of what follows      |
| How the contract connects layers   | One contract, four moves             | Two counts as a slogan       |
| Offline sign-in                    | This also works offline              | Needs the text around it     |
| Generated clients                  | Without the glue code                | Names what is missing        |
| Commands and packages              | Things to look up                    | A placeholder for a subject  |

`docs:copy` reads headings in Markdown and HTML, and the titles, captions and labels of components.
It reports:

- A question or an exclamation mark at the end.
- A count from two to twelve and a plural at the start. A set that the API names is a subject, such
  as "The six diagnosis states". "One trace across processes" states a fact and is allowed.
- Two counts side by side.
- A first word that points back: `or`, `and`, `but`, `also`, `so`, `then`, `it`, `this`, `these`. The
  heading also stands alone in the table of contents.
- `Without`, `no more` or `beyond` as the first word.
- `something`, `anything`, `things` or `stuff`.
- A period at the end of a heading below the first level. The title of a page can be a sentence.

A renamed heading keeps its address: `## Auth backends {#the-three-backends}`. A README has no such
syntax, so put `<a id="the-three-backends"></a>` above the heading.

### R-COPY-TERM. Use the engineering term, the same one every time

- Write throughput, p99 latency, cold start, idempotency key, dead letter queue, visibility timeout.
  Explain an unusual term once. Do not replace it with a simpler image.
- One thing has one name on every page: worker, queue, message, job, attempt, saga, timer, offset.
- Take the name from the API. If the code says `createDurableStream`, the page says durable stream.

### R-COPY-NUMBER. A number has a unit and a condition

Write "three retries", "a visibility timeout of 60 seconds", "requests per second at 1 vCPU with 16
connections". A comparison names both sides, the workload, the hardware and the versions, and links
to the method and the raw results. Include results in which NetScript is slower.

### R-COPY-VERSION. A version comes from data

A typed version is wrong after the next release. Text says "the stable version", "the preview" or
nothing. A version appears only where the reader needs one, and the build fills it in:

| Place                                                     | Source                                                   |
| --------------------------------------------------------- | -------------------------------------------------------- |
| Version switcher, install commands, notice about previews | JSR: the latest version of the line that the page covers |
| Docs inside a package                                     | The version of that package                              |
| Tools that the reader installs                            | `.github/toolchain.env`                                  |
| Date and version of the last successful run               | The receipt of that run                                  |
| Method of a benchmark                                     | The receipt of the measurement, never the latest version |

- A README has no build step. Its install command names the package without a version.
- Benchmark charts and tables label the framework `NetScript` without a release version or
  channel suffix. New results then change the data and no label.
- Release notes and upgrade steps name versions, because the version is their subject.

### R-COPY-PLAIN. Do not sell, apologise or perform

The facts carry the page. Remove these wherever they appear:

- Praise for the product: `seamless`, `effortless`, `powerful`, `robust`, `cutting-edge`,
  `enterprise-grade`, `world-class`, `groundbreaking`, `transformative`, `holistic`, `pivotal`,
  `paramount`.
- Words from advertising: `unlock`, `unleash`, `empower`, `elevate`, `supercharge`, `leverage`,
  `foster`, `reimagine`, `synergy`, `tapestry`, `testament`. "Elevate the privileges" and "elevated
  latency" are engineering terms.
- Words that judge the reader: `simply`, `easily`, `obviously`, `of course`.
- An introduction that announces the page: `In this guide, we will`, `Let's dive in`, `This page
  explains`. Start with the subject: "A saga keeps its state in PostgreSQL."
- A stock transition: `when it comes to`, `here's the kicker`, `think of it as`, `at the end of the
  day,`, `in summary,`.
- Contrast used for effect: `not just a queue`, `It is not X. It is Y.`, `No agents. No daemons.
  Just one process.` State the true half.
- A division of labor as a pitch: `You write the job. We run it.` Say in one sentence what the
  component does with the input.
- Rhetorical questions, exclamation marks, emoji, and a closing line that repeats the point, such as
  `That's it.`, `Nothing else.` or `Done.`
- Three parallel clauses written for rhythm: `store it, run it and retry it`.
- Software described as a person: a contract that promises, a service that knows.
- A dash, a middot or a bullet character used as punctuation. Use a period, a comma, a colon or a
  table.

### R-COPY-POSITION. Describe NetScript by what it ships

NetScript is a TypeScript framework with batteries included: pages and interface components, typed
services, an SDK with caching, jobs and tasks, sagas, durable streams, triggers, notifications,
authentication and directory access, AI, plugins and telemetry.

- Do not describe it as a wrapper around the libraries it uses, or as one contract from which
  everything follows.
- Show the path an application takes: one process first, then services, workers and events when the
  load or the team needs them.

Two texts are fixed. Use them unchanged, and change them only with a maintainer's agreement:

> A TypeScript framework for full-stack web apps and distributed systems.

> Pages, APIs, background jobs and AI agents in one project on Deno, Fresh and Preact. Run a service
> inside the web app or on its own server. The code that calls it stays the same.

An example shows the framework and not one kind of application. Guides, the docs home and READMEs
use members and invitations, which every application with sign-in has. The content of a starter,
such as orders, appears on the page of that starter.

### R-COPY-LENGTH. Say it once

- One idea in a sentence, and one sentence for an idea. Present tense.
- An opening paragraph has at most 60 words, a caption 25, a margin note 35. `docs:copy` counts the
  first paragraph of a page and the lead of its hero. Move the rest into the next paragraph, with
  every default and limit.
- Compare with a table. List steps in the order in which the reader does them.
- A label is the shortest text that is still correct: "Dead letters", not "Failed messages go here".
- An illustration can be understood without the paragraph beside it.

### R-COPY-PRIVATE. Publish the result, not the process

Public text contains no reviewer names, review rounds, finding numbers, decisions, tool names or
internal links. It names no private project or customer (AP-26).

`docs:copy` reports issue and pull request numbers, and RFCs of this repository (`RFC 0017`). A
published standard such as RFC 8291 is a source, and a page can cite it. Under `docs/content/` a
standard also needs a `copy-ok` reason.

### R-COPY-PRODUCTION. Keep public surfaces production-ready; track defects and gaps in issues

Public-facing content never degrades the perceived quality of the framework. Bugs, caveats,
unfinished-roadmap disclaimers, workarounds for defects, provisional issue notices, and room for
improvement belong in GitHub issues or internal notes, never in public documentation, READMEs,
website copy, or interface text.

- When reading source reveals a bug, an incomplete capability, or a missing documentation section,
  file a documented GitHub issue (and record internal tracking in `.llm/runs/` or
  `.llm/harness/debt/arch-debt.md`) instead of adding a caveat or "known limitation" note to a
  public page.
- State deliberate architectural boundaries and operational envelopes (payload caps, retention
  windows, timeouts, supported runtimes and databases, explicit error codes) as calm engineering
  facts, never as apologies, defect disclaimers, or "not yet supported" notes.
- Do not cite open issue numbers (`provisional until #...`, `tracked in #...`) or internal design
  anchors in public copy.
- `docs:copy` reports `not yet supported`, `not yet verified`, `is unverified`, `coming soon`,
  `work in progress`, `known limitation` and `provisional until`. It does not report a condition of the
  program, such as "when the file is not yet present".
- Removing a caveat does not remove a fact. When the product has a boundary, state it: "Hops and
  CIDRs are not verified."

## What a feature page must answer

A page that only says what a feature is has failed. Take each answer from the source:

| Topic       | The page says                                                                                         |
| ----------- | ----------------------------------------------------------------------------------------------------- |
| Definition  | What it is in one sentence: "A job is a TypeScript function that a worker process runs from a queue." |
| Guarantees  | Delivery, ordering, idempotency, atomicity and isolation, and who owns each one                       |
| Defaults    | Timeouts, retries, concurrency, sizes and ports, with the option that changes each                    |
| Failure     | What happens when the process stops, the database is down, a token expires or a client reconnects     |
| Limits      | Payload size, retention, concurrency bounds, and supported databases and runtimes                     |
| Operation   | Health endpoint, spans and metrics, the command that inspects it, what to alert on                    |
| Cost        | Extra processes, tables and round trips                                                               |
| Alternative | When another feature, or none, is the better choice                                                   |

## Error messages

An error message says what failed, with which value, and what to do next.

| Write                                                                       | Do not write                    |
| --------------------------------------------------------------------------- | ------------------------------- |
| Port 3001 is in use by process 4182. Stop it, or set `PORT` to a free port. | `Oops! Something went wrong.`   |
| `members.invite` needs the role `admin`. The session has `viewer`.          | You are not allowed to do that. |

## How the rules are enforced

1. The author follows the procedure in `.agents/skills/netscript-writing/SKILL.md`: collect facts,
   write, check, compare with the source.
2. `deno task docs:copy` fails when a file has more findings than
   `.llm/tools/docs/copy-baseline.json` allows. A file that is not in the baseline allows none. The
   numbers in the baseline only go down. It reads the READMEs, `docs/content`, `docs/site`,
   `docs/presentation`, the visible text of Vento components, and the strings of
   `apps/docs/content/*.ts`.
3. `deno task docs:snippets`, `docs:links` and `docs:accuracy` check code, links and API claims.
4. The author makes a second pass with `.agents/skills/slop-sense/`, for the patterns that need
   judgement. Its score is a measurement and not a gate.
5. A reviewer who did not write the text reads it as the architect described above. A sentence the
   reviewer cannot trace to a source is a defect, like a failing test.

An exception needs a reason in the file, on the line or the line above:

```md
<!-- copy-ok: minimiser quotes the upstream documentation -->
```

In TypeScript the same exception is a comment: `// copy-ok: minimiser quotes the upstream menu`.

## Checklist

- [ ] Every claim, default and number has a source that the author has read.
- [ ] The headings alone describe the page.
- [ ] Nothing could stand unchanged in another framework's documentation.
- [ ] No version number is typed. Each one comes from JSR, the toolchain file or a receipt.
- [ ] Terms match the API and stay the same on every page.
- [ ] The feature page answers the eight topics; any product or docs gap is filed as a GitHub
  issue, never written as a public caveat, bug disclaimer, or provisional note.
- [ ] No bugs, caveats, internal issue references, or "room for improvement" disclaimers appear in
  public-facing text (`R-COPY-PRODUCTION`).
- [ ] `deno task docs:copy` passes without a higher number in the baseline.
