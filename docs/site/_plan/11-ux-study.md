# UX study for the next documentation site

All measurements were taken on 2026-12-19. This study covers the published NetScript docs, eleven
other documentation sites, and ten tasks walked on the NetScript pages. It supports the site tree and
page types in
[RFC 0026](../../../rfcs/0026-presentation-docs-grading-and-landing-revamp.md).

**No user interviews or moderated tests have been run yet.** The measurements and the walks are
evidence about the pages. Statements about what readers feel, want or misunderstand are hypotheses
until the test in section 9 has been run. Section 10 lists them.

## 1. Summary

- **Finding things is the main problem.** For 15 exported symbols, search put the reference page
  first 4 times. Ten times it was below fifth place or missing.
- **The same fact has several homes that disagree.** Two pages teach two different functions for
  defining an AI tool. Three pages spell the worker install command three ways.
- **Recovery comes too late.** The quickstart's troubleshooting list starts after 1,340 words and
  quotes one error message.
- **Code is hard to read on a phone.** On 15 pages at 390 px, 92 of 104 code blocks scroll sideways.
- **Some things should survive the rebuild.** The page sends 6 KB of JavaScript, barely shifts while
  loading, and has the shortest lines of the sites measured.

## 2. Who reads these docs

No analytics or interviews were available. The readers below come from the
[positioning brief](./01-positioning-brief.md) and the page types in the RFC. The last column is an
assumption in every row.

| Reader | Evidence in the repository | What they are trying to finish (assumption) |
| --- | --- | --- |
| Evaluator | The RFC has two decision pages | Decide in one sitting whether NetScript fits better than a named alternative |
| Builder, first day | Primary persona in the brief: a TypeScript engineer on a small or mid-size team | See a page in the browser, then add one service of their own |
| Builder, mid-task | The RFC has reference pages per module and command | Check one option, symbol or command and return to the editor |
| Reviewer | The RFC asks guides to show what a change breaks | Predict what a contract change breaks |
| Upgrader | The RFC requires "What upgrading applications must do" in release notes | Move one release forward without losing edits |
| Coding agent | The RFC has Markdown copies and an MCP page list | Fetch one exact, versioned answer as Markdown |

Two consequences follow. Most visits after the first day are probably lookups, so search and
reference need as much design work as the quickstart. The agent reader uses the same prose, so a
contradiction costs both readers.

## 3. Measured comparison

### Method

Each site was loaded in headless Chromium 159 with an empty cache, at 1440×900 and 390×844, on one
guide page with code. A second page per site was used for code features. Layout was measured twice and
gave the same values, apart from one blank Astro desktop load that was repeated. Times depend on one
machine and one network, so compare their order of magnitude, not their digits.

- **Characters per line** is the median of full lines in body paragraphs.
- **Content share** is the part of the first screen covered by article text, code, tables and images.
- **Levels** count group titles and nested lists, including closed groups. NetScript, Stripe, Hono and
  TanStack Query were counted by eye because their markup does not nest lists.
- **Later queries** is the average of the second and third search.
- **Muted text** is the lowest contrast ratio carried by at least 40 characters of text.
- **Small targets** leave out links inside sentences. WCAG's spacing exception was not applied, so the
  under-24 count is an upper bound for failures.

### Reading and navigation

| Site | Body size / line height | Characters per line, 1440 / 390 | Text column | H1, 1440 / 390 | Sidebar links in first view / rendered / in the HTML | Levels | Current page in view |
| --- | --- | --- | ---: | --- | --- | ---: | --- |
| [NetScript stable](https://rickylabs.github.io/netscript/web-layer/query-bridge/) | 16 / 26 px | 67 / 40 | 544 px | 48 / 36 px | 18 / 18 / 119 | 3 | Yes |
| [NetScript next](https://rickylabs.github.io/netscript/next/web-layer/query-bridge/) | 16 / 26 px | 67 / 40 | 544 px | 48 / 36 px | 18 / 18 / 119 | 3 | Yes |
| [Next.js](https://nextjs.org/docs/app/getting-started/fetching-data) | 16 / 28 px | 93 / 43 | 716 px | 40 / 40 px | 21 / 30 / 30 | 2 | Yes |
| [Astro](https://docs.astro.build/en/guides/content-collections/) | 16 / 28 px | 86 / 41 | 720 px | 42 / 35 px | 21 / 48 / 272 | 3 | No |
| [Tailwind CSS](https://tailwindcss.com/docs/theme) | 14 / 28 px | 95 / 48 | 672 px | 30 / 30 px | 19 / 198 / 198 | 2 | Yes |
| [Stripe](https://docs.stripe.com/webhooks) | 16 / 26 px | 94 / 38 | 799 px | 32 / 32 px | 17 / 42 / 42 | 4 | Yes |
| [Cloudflare](https://developers.cloudflare.com/queues/configuration/batching-retries/) | 16 / 28 px | 80 / 43 | 648 px | 35 / 35 px | 26 / 48 / 48 | 2 | Yes |
| [Deno](https://docs.deno.com/runtime/fundamentals/http_server/) | 16 / 24 px | 91 / 40 | 768 px | 36 / 32 px | 21 / 46 / 166 | 2 | Yes |
| [tRPC](https://trpc.io/docs/server/validators) | 16 / 27 px | 84 / 40 | 720 px | 36 / 30 px | 19 / 19 / 499 | 4 | Yes |
| [Hono](https://hono.dev/docs/guides/rpc) | 16 / 28 px | 81 / 38 | 688 px | 32 / 28 px | 13 / 13 / 93 | 2 | Yes |
| [TanStack Query](https://tanstack.com/query/latest/docs/framework/react/guides/queries) | 14 / 25 px | 90 / 51 | 660 px | 24 / 20 px | 20 / 52 / 52 | 2 | Yes |
| [Convex](https://docs.convex.dev/functions/query-functions) | 15 / 24 px | 100 / 44 | 770 px | 38 / 30 px | 21 / 55 / 59 | 2 | Yes |
| [Effect v3](https://effect.website/docs/v3/getting-started/creating-effects) | 16 / 28 px | 109 / 42 | 832 px | 49 / 39 px | 10 / 10 / 13 | 2 | Yes |

### First screen, touch, contrast, code and speed

| Site | Content share, 1440 / 390 | First code block, 1440 / 390 | Targets under 24 / under 44 px at 390 | Contrast: body / muted / most common border | Code features, of 6 | Search: first query / later queries | JavaScript | Layout shift |
| --- | --- | --- | --- | --- | --- | --- | ---: | ---: |
| NetScript stable | 26% / 62% | 827 / 1,087 px | 12 / 29 of 34 | 16.3 / 5.9 / 1.23 | 3: copy, file name, tabs | 1,246 / 484 ms | 6 KB | 0.002 |
| NetScript next | 23% / 57% | 887 / 1,173 px | 13 / 30 of 35 | 16.3 / 5.9 / 1.23 | 3: same | 1,257 / 455 ms | 6 KB | 0.002 |
| Next.js | 27% / 47% | 714 / 885 px | 30 / 72 of 80 | 13.2 / 3.9 / 1.19 | 3: copy, file name, tabs | 496 / 453 ms | 680 KB | 0 |
| Astro | 35% / 63% | 4,776 / 7,973 px | 43 / 93 of 101 | 11.7 / 5.7 / 1.51 | 5: copy, file name, highlight, diff, tabs | 167 / 44 ms | 37 KB | 0 |
| Tailwind CSS | 41% / 58% | 750 / 938 px | 31 / 38 of 38 | 10.3 / 7.6 / 1.30 | 3: copy, file name, highlight | 180 / 52 ms | 577 KB | 0 |
| Stripe | 36% / 65% | 1,255 / 1,959 px | 43 / 55 of 70 | 10.0 / 4.8 / 1.36 | 4: copy, file name, highlight, tabs | not reliable | 4,997 KB | 0 |
| Cloudflare | 24% / 44% | 2,326 / 3,329 px | 12 / 82 of 86 | 17.3 / 2.8 / 1.24 | 4: copy, file name, highlight, tabs | 1,525 / 1,428 ms | 294 KB | 0.124 |
| Deno | 33% / 58% | 486 / 706 px | 36 / 65 of 67 | 11.3 / 3.4 / 1.73 | 2: copy, file name | 681 / 424 ms | 52 KB | 0 |
| tRPC | 33% / 50% | 620 / 926 px | 9 / 66 of 71 | 17.7 / 4.8 / 1.27 | 4: copy, file name, tabs, type hover | 116 / 82 ms | 579 KB | 0 |
| Hono | 33% / 59% | 720 / 997 px | 1 / 4 of 9 | 15.8 / 3.5 / 1.24 | 3: copy, highlight, tabs | 167 / 39 ms | 135 KB | 0.037 |
| TanStack Query | 40% / 53% | 687 / 741 px | 35 / 54 of 64 | 10.1 / 4.6 / 1.28 | 1: copy | 86 / 131 ms | 783 KB | 0.001 |
| Convex | 36% / 62% | 359 / 496 px | 4 / 12 of 14 | 16.7 / 4.4 / 1.09 | 3: copy, file name, highlight | 922 / 481 ms | 2,312 KB | 0.007 |
| Effect v3 | 34% / 48% | 550 / 767 px | 42 / 98 of 101 | 13.5 / 7.3 / 1.21 | 3: copy, highlight, tabs | 1,605 / 1,451 ms | 408 KB | 0.001 |

The six code features are copy, file name, highlighted line, diff, tabs and type hover. Counts are
lower bounds, since only two pages were audited per site (NetScript's and Hono's tabs were confirmed
on a third). Every site opened search from the keyboard in 131 ms or less. Stripe did not respond to
Ctrl+K in this test but did to the Meta key. JavaScript is the desktop transfer in the first 2.5
seconds after load. Effect rendered dark although a light scheme was requested.

### What it means

1. **Keep the short lines.** NetScript's median is 67 characters. The other sites run from 80 to 109.
   [WCAG 1.4.8](https://www.w3.org/TR/WCAG22/#visual-presentation) (level AAA) sets 80 as its maximum.
   [Material 3](https://m3.material.io/foundations/layout/breakpoints/large-extra-large) also asks
   designers to "pay attention to typographic elements such as line length" on large layouts.
2. **Use the width for code and types, not longer prose.** NetScript gives the article 26% of the
   first desktop screen, among the lowest shares. Blank space beside a 544 px column causes much of
   that.
3. **Bring code up.** The first block starts at 827 px on a 900 px screen, so two lines show. On the
   phone it starts 243 px below the fold. The pages cover different topics, so this is weaker evidence
   than the typography.
4. **Type information is a gap almost everyone leaves open.** Only tRPC showed types inside its
   examples. For a framework whose argument is typed contracts, this is the code feature to build
   first.
5. **Protect the low page weight.** Six of the eleven other sites send more than 500 KB of script. The
   rebuild will add some, so it needs a budget before it starts.
6. **Touch targets need work everywhere.** In NetScript, 12 of 34 standalone targets are under 24 px in
   one dimension. Breadcrumbs (14 px high) and footer links (20 px high) account for most of them.

## 4. Task walks

Each task starts at the stable home page and follows the links a newcomer would see. Words are all
visible text above the answer, including tables and callouts but not code. They assume reading from
the top, so they are upper bounds. Commands were read, not run.

| # | Task | Clicks | Pages | Words before the answer | Result |
| --- | --- | ---: | ---: | ---: | --- |
| 1 | First run from zero | 1, plus 2 external installs | 2 | 1,291 | Reached. 14 command lines in 6 blocks before the page check |
| 2 | Add a service and call it from a page, with types | 6 | 7 | 3,759 | One dead end. The page code is in tutorial chapter 6 |
| 3 | Find out whether a generated file can be edited | 1 | 2 | 305 for the tree; 1,984 for `register-services.mts` | Reached, with conflicting labels |
| 4 | Recover from a failed first run | 1 | 2 | 1,372 | Partly. One quoted error; a missing Aspire command is not covered |
| 5 | Make a job retry safely | 4 | 5 | 1,956 | Reached, split across two pages |
| 6 | Add a tool an AI agent may call | 4 by menu, 1 by search | 5 / 2 | 4,865 / 226 | Two routes, two different APIs |
| 7 | Look up `createServiceClient` and its options | 1 by search | 2 | 613 | Found in a guide. The reference page ranks seventh |
| 8 | Decide between NetScript and Encore or Next.js | 2 | 3 | 685 | Reached. The best walk |
| 9 | Require sign-in on one procedure | 2 | 3 | 2,866 | Reached under "Protect a plugin API" |
| 10 | Upgrade from one NetScript release to the next | none | none | none | Dead end. No page exists |

### Findings, ranked by how badly they stop the reader

**1. No upgrade page (task 10).** Searches for "upgrade", "upgrade netscript", "changelog" and "release
notes" returned no NetScript upgrade page. The closest is
[Upgrade to Aspire 17](https://rickylabs.github.io/netscript/orchestration-runtime/how-to/upgrade-aspire-17/).
The release is pre-1.0 and `/why/` tells readers that "APIs move".

**2. Recovery is far from the failure (tasks 1 and 4).** In the
[quickstart](https://rickylabs.github.io/netscript/quickstart/), step 3 shows `aspire start`. The
callout below it recommends `deno task aspire:start`, because that wrapper allows 300 seconds for the
first run. A reader who copies the block gets the command without that allowance. The timeout message "A task was
canceled" is explained about 790 words later, and searching for it puts the quickstart ninth of ten.

**3. Two APIs for one job (task 6).** The
[chat tutorial](https://rickylabs.github.io/netscript/tutorials/chat/04-tool-call/) defines a tool with
`toolDefinition` from `@tanstack/ai`. The [AI engine page](https://rickylabs.github.io/netscript/ai/engine/)
names `defineAiTool` from `@netscript/ai/tools` in prose, and its first example is 3,062 words into the
reference page. Neither page mentions the other way.

**4. The chain from service to page is broken (task 2).**
[Add a service](https://rickylabs.github.io/netscript/services-sdk/how-to/add-a-service/) generates a
typed client at `apps/<app>/lib/users.ts`. Its next step,
[Discover services](https://rickylabs.github.io/netscript/services-sdk/how-to/discover-services/),
writes the client by hand at `web/src/clients/users.ts` and never renders a page. The quickstart says
to connect the generated page's query loader to the data layer, without code or a link.

**5. Ownership is stated five ways (task 3).** The home page says "You own every file" above a section
that explains `[generated]` files. The quickstart defines three tags, then uses six in its tree: owned,
generated, guidance, generated history, CLI-managed and owned config. Further rules sit on three other
pages. Searching "generated files" returns three design-system component pages first.

**6. Safe retries need two pages, and the first example is unsafe (task 5).**
[Background jobs](https://rickylabs.github.io/netscript/background-processing/workers/) opens with a
job that charges a customer and passes no idempotency key to the payment call. The warning about
repeated charges comes after the example. The retry policy is on another page.

**7. Reference pages do not answer the lookup (task 7).** The `defineJobHandler` entry reads "Define a
worker job handler", with no signature or options. The
[reference index](https://rickylabs.github.io/netscript/reference/) explains how page addresses are
formed instead of listing the packages.

**8. Sign-in for your own service is filed under plugins (task 9).** The access rule appears 2,532
words into a 3,097-word page, under a heading about plugin APIs.

### Where confidence drops

These do not stop a task, but each gives the reader a reason to doubt the page.

- The stable site's version switcher reads "main". Its menu lists "Stable main", "Canary main" and
  "Next next". On the next site, the quickstart still installs `0.0.11`.
- Raw `[!NOTE]` and `[!WARNING]` markers show as text on 14 of 345 crawled pages, 34 times in total.
- The worker plugin is installed as `@netscript/plugin-workers`, `worker --name workers` and
  `workers --name workers` on three pages.
- The home page's install command omits the flag that the quickstart says is needed on a release day.
- The search hint shows ⌘K on Linux too.

### Search, tested separately

| Query set | Right page first | In the first three | Below fifth or missing |
| --- | ---: | ---: | ---: |
| 27 task queries, such as "retry" or "docker" | 13 | 14 | 11 |
| 15 exported symbols, reference page expected | 4 | 5 | 10 |

The expected pages were chosen for this study, so treat the numbers as a baseline for NetScript rather
than a score against other sites. "Upgrade" counts as missing, because its first result is about
upgrading Aspire. Accepting that page would make the first row 14, 15 and 10. Two causes are visible. Word stemming matches "retry" to "retrieval",
so a MySQL adapter page ranks second of 81 results. Tutorials also outrank reference: for
`defineJobHandler`, the reference page is last of 17.

## 5. Reading model by page type

Page types and word ceilings come from the RFC. People "often start by viewing content in reading
order", so Apple advises placing "the most important items near the top and leading side"
([Layout](https://developer.apple.com/design/human-interface-guidelines/layout)).

| Type (word ceiling) | Eye meets first, second, third | On screen at 1440×900 | On screen at 390×844 |
| --- | --- | --- | --- |
| Docs home (650) | What NetScript is; the install command; task tiles | All three, with at least six tiles | Definition, command, first two tiles |
| Quickstart (650) | What you will have; prerequisites with a check command; step 1 | All three, plus the step list in the pane | Outcome, prerequisites, start of step 1 |
| Tutorial (900) | What this chapter adds; files it touches; first step | Outcome, file list, first code block | Outcome, file list, first step title |
| Overview (400) | Definition in two sentences; when to use it or not; smallest example | The whole use-or-not table and the example | Definition and the use-or-not list |
| Guide (600) | Task as a title; what you need; first code block | Title, needs, at least 8 lines of code | Title, needs, at least 3 lines of code |
| Concept (900) | The claim in one sentence; the diagram; the first consequence | Claim and full diagram | Claim and the first steps of the vertical diagram |
| Decision (700) | Who should not use it; who should; trade-off table | Both lists and the table's first rows | "Not a fit if" and "A fit if" |
| Utility (800) | What changed or applies to you; the table; details | Summary and at least 8 rows | Summary and at least 4 rows |
| Reference (1,200 per module) | Symbol name and import line; signature; options table | All three for the first symbol | Name, import, signature |

Guides follow one order: need, do, check, recover, next. A check shows the command and the expected
output. Recovery sits directly under the check that can fail.

## 6. Layout and navigation

### Page grid at 1440 px

| Part | Width | Reason |
| --- | ---: | --- |
| Margins and gaps | 4 × 24 px | Material's large layouts use 24 dp margins and spacers |
| Sidebar | 240 px | At 13 px, 109 of 118 current labels fit on one line and the rest on two |
| Article | 744 px | With 32 px padding and a 40 px gutter, code gets 84 characters; 90% of lines on the measured page fit |
| Prose inside the article | 592 px | 79 characters at the current font and size |
| Companion pane | 360 px | Material's fixed supporting-pane width for expanded windows |

Body text stays 16/26 px. Material recommends a line height "around 1.5 times the type size" for body
copy ([Applying type](https://m3.material.io/styles/typography/applying-type)). At this window size
Material's default pane is 412 dp. The narrower 360 px is a deliberate exception that keeps code lines
whole. Below 1,200 px the pane becomes a drawer. Below 840 px the sidebar does too.

### Navigation

- **Two levels, no more.** Apple says "show no more than two levels of hierarchy in a sidebar"
  ([Sidebars](https://developer.apple.com/design/human-interface-guidelines/sidebars)). Level one is
  the job, level two is the page. The current Recipes level goes away.
- **One group open at a time.** In Guides, eleven job titles plus about six open pages need roughly 544 px at
  32 px per row, so the list fits without scrolling. On load, the current page is always in view.
- **Version switcher.** It shows channel and number, such as "Stable 0.0.11". Switching keeps the same
  page. If that page does not exist there, the site says so and offers the closest one. Install
  commands always match the version shown. A notice for older or preview docs takes 40 px or less.
- **Next and previous.** Tutorials always have both. Guides link to the next guide in the same job.
  Reference has neither. Today's guide pages end without them.
- **On this page.** At 1440 px it is the pane's default content. At 390 px it is one 48 px bar under the
  header that names the current section.

### Companion pane

Material describes this layout for cases where "the secondary content is only meaningful in relation to
the primary content"
([Supporting pane](https://m3.material.io/foundations/layout/canonical-examples/supporting-pane)). A type
signature meets that test. A pop-up does the job less well: in the current prototype capture, the type
card hides the end of the line it explains.

| State | Trigger | Pane shows |
| --- | --- | --- |
| Contents | Default, or Escape | Section list, page actions |
| Symbol | Click, tap or Enter on a token | Name, kind, signature, options, the file that defines it, link to reference |
| File | Select a file name or tree row | Owner, the command that writes it, what happens to your edits |
| Pinned | Pin button | The same symbol while the reader scrolls or opens another page |
| Not available | Token without type data | "No type information for this name", with a search link |

Selecting a symbol never moves the article. Focus moves into the pane only on Enter, and Escape returns
it to the same token. The contents list stays one action away. On a phone the pane is a bottom sheet,
half the screen high, which Material suggests "for keeping focus on the primary pane".

## 7. Search, code and diagrams

### Search

- **One entry point, visible scope.** Apple says people like "one clearly identified location" and asks
  designers to "clearly display the current scope" ([Searching](https://developer.apple.com/design/human-interface-guidelines/searching)).
  Scopes are All, Guides, Reference and CLI. Design-system components get their own scope and leave All
  unless the title matches exactly.
- **Ranking order.** Exact symbol, then exact command or file name, then exact error text, then title,
  heading and body. A symbol goes to its reference entry, a file name to its ownership row, and an error
  message to its recovery step. Identifiers are never stemmed.
- **States.** Before typing: recent pages with a clear button, and four common tasks. While loading: the
  input works and results fill in. No results: the query, scopes that do have matches, up to three
  similarly spelled symbols, and a way to report the gap. Error: a retry button and the site map.
- **Speed.** Today's first query takes 1,246 ms and later ones about 480 ms. Load the index when the
  field gets focus or the pointer reaches it.
- **Keyboard.** Show Ctrl K or ⌘K by platform. Arrows move, Enter opens, Escape closes and restores
  focus. The result count is announced. Material asks for "a clear status indicator" while search has focus
  ([Search](https://m3.material.io/components/search/guidelines)).
- **Phone and offline.** Search fills the screen, Material's default for compact windows. Offline, it
  searches pages already saved on the device and says so.

### Code

| Action | Mouse | Keyboard | Touch |
| --- | --- | --- | --- |
| See a type | Hover for a one-line signature | Arrow keys move between tokens, signature shown on focus | Tap |
| Inspect it | Click | Enter | Tap opens the sheet |
| Keep it | Pin button in the pane | P | Pin button |
| Go to definition | Modifier-click, or the pane link | F12, or the pane link | Pane link |
| See an error | Underline plus an inline message | Same; the block's summary names the error | Same |
| See completions | Shown as a static list where the lesson needs it | Same | Same |
| Copy | Button, always visible | Tab to the button | Button, 44 px (42×24 today) |

- A code block is one Tab stop. Arrow keys move inside it and Tab leaves it. Making every token a stop
  would be worse than today, where 30 Tab presses separate the top of a page from its article for
  readers who do not use the skip link.
- The hover card can be dismissed, hovered and kept open, as
  [WCAG 1.4.13](https://www.w3.org/TR/WCAG22/#content-on-hover-or-focus) requires. It never covers the
  line it explains.
- Code lines are about 22 px high now. Phones need 24 px so that a token row meets the minimum target
  height. A "Symbols in this example" list gives the same access in 44 px rows.
- Shell commands wrap on phones, and Copy still yields one line. TypeScript scrolls sideways with a
  visible cue and a wrap switch.
- Type data is produced when the site is built. Example code stays readable without JavaScript.

### File tree and ownership

Use three labels everywhere: **yours**, **generated** and **guidance**. Each has a word and a shape,
since Apple warns against "relying solely on color"
([Color](https://developer.apple.com/design/human-interface-guidelines/color)). Every code block's file
name links to its row in one generated table, which answers three questions: who writes this file, which
command rewrites it, and what happens to my edits.

### Diagrams on small screens

The worker diagram is 640 px wide inside a 350 px frame, with labels rendered at 9.1 px. Below 640 px,
show a vertical version or a numbered list with the same steps. Labels never render below 12 px. No
diagram scrolls sideways. The caption states the conclusion, and the text alternative lists the steps.

### Feedback and recovery

- Show "Copied" in place and announce it.
- End guides with "Did this work?" and two buttons. "No" asks which step failed and whether the output
  differed. The report includes the page, version and step, and the reader sees it before sending.
- Keep motion short and optional. Apple's guidance is to "make motion optional"
  ([Motion](https://developer.apple.com/design/human-interface-guidelines/motion)). With reduced motion
  set, the pane and sheet change without animation.
- A missing page offers the closest titles and the same page in other versions.

## 8. Requirements and targets

### Accessibility

Success criteria link to [WCAG 2.2](https://www.w3.org/TR/WCAG22/).

| Requirement | Number | Source |
| --- | --- | --- |
| Text and code contrast, light and dark | 4.5:1 or more; aim for 5:1, since code is at 4.51:1 now | 1.4.3 |
| Control borders, focus rings, selected markers | 3:1 or more | 1.4.11 |
| Pointer targets | 24×24 px minimum | 2.5.8 |
| Primary targets on phones: menu, search, copy, pager, sheet | 44×44 px | 2.5.5 (AAA) |
| Focus ring | 2 px, never hidden by the header or sheet | 2.4.11, 2.4.13 (AAA) |
| Reflow | No page-level sideways scrolling at 320 px | 1.4.10 |
| Prose width | 80 characters or fewer | 1.4.8 (AAA) |
| Copy, search count and pane changes | Announced without moving focus | 4.1.3 |
| Skip link | First Tab stop, as today | 2.4.1 |

The current site already passes reflow on the 15 pages checked. Light hairlines at 1.23:1 may divide
content, but they cannot be the only sign of a control.

### Targets for the new site

The target numbers are design decisions made from today's baseline.

| Measure | Today | Target | Test |
| --- | --- | --- | --- |
| Reference page first for an exact symbol | 4 of 15 | 15 of 15 | Scripted queries on every build |
| Right page in the first three task results | 14 of 27 | 24 of 27 | Same script, expected pages kept in the repository |
| First search result, first query / later | 1,246 / 484 ms | 500 / 150 ms | Headless browser, median of five runs |
| Words before the first visible result in the quickstart | 1,291 | 400 | Count on the built page |
| Distance from a check to its recovery text | about 790 words in the case above | 60 words | Page structure check |
| Quoted error messages in the quickstart | 1 | 8 | Page check, each triggered once in a clean environment |
| First code block on a guide, 1440 / 390 | 827 / 1,087 px | 600 / 760 px | Headless measurement of all guides |
| Content share at 1440 px | 26% | 40% | Same method as section 3 |
| Prose line length, median / 90th percentile | 67 / 73 | 65 to 75 / 80 | Same method |
| Standalone targets under 24 px at 390 px | 12 of 34 | 0 | Headless measurement of all page types |
| Shell blocks that scroll sideways at 390 px | not split out; 92 of 104 for all blocks | 0 | Headless measurement |
| Smallest diagram label at 390 px | 9.1 px | 12 px | Headless measurement |
| JavaScript before any interaction | 6 KB | 40 KB | Network budget in the build |
| Layout shift | 0.002 | 0.01 or less | Headless measurement |
| Raw markup shown as text | 34 times | 0 | Crawl of the built site |
| Different labels for file ownership | 6 | 3 | Check against the ownership table |
| Service-to-page task | 6 clicks, 3,759 words | 2 clicks, 600 words | Repeat the walk; then the test below |

An early Fresh 3 application sent 28.14 KB of compressed script. A
40 KB budget leaves room for the pane.

## 9. User test plan

### Moderated session: 45 minutes, 5 to 8 developers

Recruit people who write TypeScript at work. At least two should never have used Deno, two should have
run background jobs in production, and one should use a screen reader or only a keyboard. Nobody on the
project should take part. Use a working prototype with real content. Half start at 1440 px, and everyone
does one task on a phone. Change the task order between sessions.

| Time | Part | Script |
| --- | --- | --- |
| 0–5 | Start | "We are testing the pages, not you. Please say what you are looking for and what you expect before you click. May I record this?" Ask what they built last and which docs they used. |
| 5–8 | First look | Show the docs home for ten seconds, then hide it. "What is this? Who is it for? What could you do there?" |
| 8–15 | Task A, recovery | "You ran the second quickstart step and got this message." Hand over a real error. "Show me what you would do." |
| 15–23 | Task B, build | "You have a users service. Show its list on a page. Tell me when you know which files to change." |
| 23–29 | Task C, lookup | "Find every option `createServiceClient` accepts." Note whether they use search, hover or the menu. |
| 29–34 | Task D, ownership | Point at a generated file. "Can you edit this? What happens if you do?" |
| 34–39 | Task E, on a phone | "A job charges a card and sometimes runs twice. Find out how to prevent a second charge." |
| 39–45 | Close | "Where were you least sure? What did you expect that was not there? Would you use this at work next month, and why?" |

After each task ask: "How easy was that, from 1 to 7?" and "How sure are you that your answer is right?"
Record success without help, time, first click, searches typed, pages opened, and wrong answers given
with confidence. Help only after three minutes without progress, and count that as a failure.

The design is ready when each task succeeds without help for at least 4 of 5 people (6 of 8), median ease
is 5 or higher, and nobody is confidently wrong about file ownership. A problem that stops two people is
fixed before launch. With this few participants, report counts, not percentages.

### Unmoderated first-click test: 5 minutes

Show one still image per question and record the first click and its time. Aim for 30 or more responses.

| Screen | Question | Correct area |
| --- | --- | --- |
| Docs home | You want to run NetScript for the first time. Where do you click? | Quickstart tile or install command |
| Guide | You need the types accepted by this function. Where do you click? | The token in the code |
| Guide, phone | You want to jump to the recovery steps. Where do you tap? | The "On this page" bar |
| File tree | You want to know whether this file is safe to edit. Where do you click? | The file row or its label |
| Any page | You are still on version 0.0.11. Where do you check that these docs match? | Version switcher |

Finish with one open question: "What was unclear?" A screen passes when 70% of first clicks are correct
and the median is under 10 seconds. Both limits are ours, not an industry standard.

## 10. Limits and hypotheses

**Not established by this study:**

- Readers will notice that code tokens can be selected, and will prefer a pane to a pop-up.
- The reader groups in section 2, and the belief that most later visits are lookups.
- Conflicting commands and labels reduce trust. The conflicts are facts. Their effect is assumed.
- Higher content share and earlier code help people finish sooner.
- Two levels of navigation are enough for 92 pages.
- "Yours", "generated" and "guidance" are understood without explanation.

**Not measured reliably:**

- Stripe's search time. Suggested questions appeared before page results, so the timer caught the wrong
  item.
- Dark themes, apart from Effect's default. Contrast values are for the theme each page loaded.
- Server and network speed, screen-reader output, and real devices.
- Whether the quickstart commands work on a clean machine.

Only one or two guide pages per site were opened. A site may offer code features that those pages do not
use.
