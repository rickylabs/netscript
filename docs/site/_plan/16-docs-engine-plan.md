# 16. Building the new documentation site

> [!NOTE]
> [RFC 0028](../../../rfcs/0028-fresh3-docs-platform-and-architecture.md) (#3192) supersedes the
> commitments to rewrite the documentation in `docs/content/`. This plan preserves the research and
> historical measurements.

This plan turns the [design system](./15-design-system.md) and the finished pages into the
documentation for the next minor release of NetScript, called the release below. The
[docs RFC](../../../rfcs/0026-presentation-docs-grading-and-landing-revamp.md) defines the pages,
the checks, the groups and the comparison with the current pages. This plan has the steps, file
names and commands.

Nine pages, the theme builder, the search dialog and the benchmark page are finished.
[The last table](#pages-that-are-ready) lists them. "The nine pages" below means the ones with text
and code.

## Target

The new site is a NetScript application in `apps/docs/`. Fresh 3 renders the pages, Vite 8 builds
them, Preact 11 runs the interactive parts and Nitro writes static files. GitHub Pages serves them
as it does today.

| Part                                               | Location                                        |
| -------------------------------------------------- | ----------------------------------------------- |
| Application, layouts and docs-only components      | `apps/docs/`                                    |
| Pages as Markdown with front matter                | `docs/content/`                                 |
| The example project of the guides and the tutorial | `docs/content/_example/`                        |
| Fonts and other static files                       | `apps/docs/static/`                             |
| Reusable components and the theme `netscript`      | `packages/fresh-ui/`                            |
| Checks that run in CI                              | `.llm/tools/docs/`                              |
| Coverage map, run receipts, locks, walks           | `docs/content/_data/`                           |
| Fact files and group plans, not published          | `docs/content/_facts/`, `docs/content/_groups/` |
| Questions and tasks for coding agents              | `packages/mcp/benchmarks/`                      |

`docs/site/` with Lume stays the published site until step 11. Stable and canary docs are built from
their own tags and branches, so the switch only changes `/next/`. New pages have their own folder
because tests, tools and merges from `main` still use the old one. Until step 11 the new pages are
published at `/netscript/next/preview/`.

## Build

One build reads `docs/content/` and writes four outputs.

| Output                           | Reader                     | Source                                              |
| -------------------------------- | -------------------------- | --------------------------------------------------- |
| HTML pages                       | Browser                    | Markdown and components                             |
| `index.md` next to every page    | Coding agents, "Copy page" | The same Markdown with components written as text   |
| Search index                     | Search                     | Titles, headings, symbols, commands, error messages |
| `llms.txt` and the MCP page list | Coding agents              | Front matter                                        |

The build runs these passes in order. A pass that fails names the file and line.

1. Read front matter and check it against the schema of the page type. Replace the version tokens.
2. Resolve page keys, package symbols and CLI commands. An unknown one stops the build.
3. Type-check the code blocks and ask the language server for the type of every name.
4. Draw Mermaid blocks as SVG and as a list.
5. Render the pages and write the script of each interactive component as its own file.
6. Write the Markdown copies, the search index and the agent files.

Step 3 is the slow one. Its result is cached by a hash of the code block, `deno.lock` and the
sources of the imported packages. A page without changes costs no language server time.

### Versions

[R-COPY-VERSION](../../architecture/doctrine/12-public-writing.md#r-copy-version-a-version-comes-from-data)
has the rule, and `deno task docs:copy` reports a typed version in text and in code blocks. Pass 1
replaces four tokens, before the type check.

| Token                | Value                                            | Source                                                               |
| -------------------- | ------------------------------------------------ | -------------------------------------------------------------------- |
| `{{version}}`        | The version that this copy of the docs describes | The table below                                                      |
| `{{version.stable}}` | The stable version                               | `latest` in `https://jsr.io/@netscript/cli/meta.json`                |
| `{{version.deno}}`   | The required Deno version                        | `NETSCRIPT_DENO_VERSION` in `.github/toolchain.env`, without the `v` |
| `{{version.aspire}}` | The required Aspire CLI version                  | `NETSCRIPT_ASPIRE_CLI_VERSION` in the same file                      |

| Copy of the docs                          | `{{version}}`                                                         |
| ----------------------------------------- | --------------------------------------------------------------------- |
| `/netscript/`                             | `latest`                                                              |
| `/netscript/canary/`                      | The highest version with `-canary.` above `latest`                    |
| `/netscript/next/` and the preview        | The highest version with `-alpha.`, `-beta.` or `-rc.` above `latest` |
| `/v0.0/`                                  | The version of the tag that it is built from                          |
| Pages inside `@netscript/mcp` and the CLI | The `version` of the package that contains them                       |
| Benchmark tables and method               | The measured version, from the receipt                                |

`tools/docs-site/resolve-versions.ts` requests `meta.json` once for each assembly, skips yanked
versions and writes one file that every channel build reads. It uses the version patterns that
`channels.ts` has for tags today. If the request fails, the build stops with the address and the
status. It keeps no earlier value. A canary or next channel without a prerelease above `latest` uses
`latest`. An unknown token stops the build with file and line.

The repository cannot be the source. `docs/site/_data.ts` takes the version from
`packages/cli/deno.json`, and on `next` that file has the stable number. So the docs home at
`/netscript/next/` shows the stable version in its install command
([#3060](https://github.com/rickylabs/netscript/issues/3060)). The labels of the version switcher
come from Git tags. Both read the resolved file after step 1, so the label and the command agree.
`assemble-channels.ts` passes the same value to the Lume build, which corrects the current site
before step 11.

**A publication starts a build.** Static pages keep their number until the next build.

| Workflow                      | Starts on            | Reaches `pages.yml` today                                                               |
| ----------------------------- | -------------------- | --------------------------------------------------------------------------------------- |
| `publish.yml`, stable         | `release: published` | Both start on the same event. The docs build can read JSR before the packages are there |
| `release-canary.yml`          | `workflow_dispatch`  | No. It dispatches `e2e-cli-prod.yml` only                                               |
| `release-preview-publish.yml` | `workflow_dispatch`  | No. It dispatches `e2e-cli-prod.yml` only                                               |

Each of the three dispatches `pages.yml` on `main` after its publish job has succeeded, with the
same API call that starts the E2E run today. The job needs `actions: write`. `pages.yml` loses its
`release` trigger, because that run starts too early.

**Check of the live pages.** Each built page has `<meta name="netscript-version">`.
`tools/docs-site/check-live-versions.ts` requests the home page of every channel and `versions.json`
from the live site and compares them with JSR. It runs as the last job of `pages.yml` after a
deployment, and once a day from a workflow with a `schedule` trigger.

**Rule R6.** `docs:copy` covers the Markdown. R6 searches the built HTML and `index.md` files with
the pattern of the `version` rule in `.llm/tools/docs/copy-policy.ts`. Every match equals a resolved
value of that build, or stands in an element that the build marked as a receipt, as release notes or
as `since`. `since` in the front matter stays typed, because it is data. A sample that needs a typed
number has `<!-- copy-ok: version reason -->` on the line above, and the build passes that mark on.

### Type information

Each block gets one record. The short form is written into the page, and the full form loads when a
reader opens it.

```ts
interface CodeSymbol {
  line: number;
  start: number;
  length: number;
  kind: 'function' | 'method' | 'property' | 'variable' | 'type' | 'import';
  /** Fits in 12 lines. Long object types are folded to their first fields. */
  short: string;
  /** Complete text from the language server, when it differs from `short`. */
  full?: string;
  docs?: string;
  definition?: { file: string; line: number; page?: string };
}
```

## Steps

Each step is one pull request or a short series, and leaves `next` in a releasable state.

| #  | Step                      | Needs  | Done when                                                                                                                              |
| -- | ------------------------- | ------ | -------------------------------------------------------------------------------------------------------------------------------------- |
| 1  | Static output             |        | One Markdown page is an HTML file under `/netscript/next/preview/`, with one working island and no server. Its script size is recorded |
| 2  | Theme and depth           |        | The theme `netscript` is in the fresh-ui registry and passes the contrast check                                                        |
| 3  | Page layout               | 1, 2   | Home, shop starter, one guide and one concept match their screens at 1440 and 390 px                                                   |
| 4  | Code blocks               | 3      | Every name in the code of the nine pages shows its type by hover, tap and arrow keys                                                   |
| 5  | Search                    | 3      | 15 of 15 symbols and 24 of 27 tasks find the right page                                                                                |
| 6  | Diagrams and drawings     | 3      | All diagrams build from Mermaid, the three drawings run in their pages, and the theme pictures come from the build                     |
| 7  | Benchmark page            | 3      | All charts work with mouse, touch and keyboard, and each has a table                                                                   |
| 8  | Reference and agent files | 4      | Package pages come from the source, and every tool in the table of step 8 reads either folder                                          |
| 9  | Checks and baseline       | 1      | Rules R1 to R6 run in CI, the coverage map has 1,798 rows, 168 questions are stored, and the numbers of the current pages are recorded |
| 10 | Pages in groups           | 3 to 9 | 92 pages or fewer, and the report of every group is approved                                                                           |
| 11 | Switch `/next/`           | 10     | The new site is at `/netscript/next/`, the packages carry the new pages, and `docs/site/` is removed from `next`                       |

Steps 1 and 2 can start at the same time, and so can the parts of step 9 that need no built page.
Steps 4 to 7 are independent of each other.

### 1. Static output

Build one page from `docs/content/`, with the base path, a content hash in each file name and one
island. Measure build time, HTML size and script size.

The build plugin has options for the preset, the output folder and the server folder. Nitro's own
`prerender` setting cannot be passed through. Two ways lead to static files:

|                    | Change                                                                                 | Use                                                                                                                   |
| ------------------ | -------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| Save the responses | The docs build starts the built server, requests each page key and writes the response | First version, no change to the framework                                                                             |
| `prerender` option | `NitroOptions` in `packages/fresh-runtime` accepts a list of routes                    | Later, for every application. Part of the Fresh 3 work in [#2803](https://github.com/rickylabs/netscript/issues/2803) |

Both give the same files, so the second can replace the first without a change to the pages. Set
`unifiedRuntime.serverCache` to `false`, because static pages do not need the server cache.

**Preview.** `tools/docs-site/assemble-channels.ts` extracts the Git ref of each channel, runs
`deno task build` in `docs/site/` and copies `_site` to the folder of the channel. The `next`
channel is built from `origin/next`. Add a second build for that ref:

1. If the extracted tree has `apps/docs/`, build it with the base URL
   `https://rickylabs.github.io/netscript/next/preview/` and `DOCS_PREVIEW=1`.
2. Check its internal links with `checkInternalLinks` and the mount path `/netscript/next/preview/`.
3. Copy the result to `next/preview/` after the Lume output is in place.
4. If the build or the link check fails, print a warning and leave the preview out. The three
   channels still deploy.

`selectChannelPlan`, `channels.ts` and `versions.json` do not change, so the version switcher never
lists the preview. `docs/site/` has no `preview` folder at the baseline. The Lume build writes its
Pagefind index before the copy, so the current search does not index preview pages.

With `DOCS_PREVIEW=1` each page gets `<meta name="robots" content="noindex">`, a banner that says
that the preview is incomplete and links to the current site, and a list "Replaces" with links to
the current pages. The list comes from the rows of the coverage map whose target is this page. The
layout of the current site uses the same tag for its internal pages.

The new site needs four changes in CI:

- `deno.json` already has `apps/*` in the workspace. The tasks `check`, `lint`, `fmt:check` and
  `quality:scan` do not read that folder yet.
- `.github/scripts/ci-classify-changes.ts` treats a change in `apps/` as framework code and starts
  the scaffold tests. `apps/docs/` and `docs/content/` need a rule that starts the docs build only.
- The publish workflows and `pages.yml` change as described under [Versions](#versions).
- `.github/workflows/pages.yml` needs both folders in its path lists. Its build job for pull
  requests builds `apps/docs/` too, so a broken preview fails the pull request and not the
  deployment.

### 2. Theme and depth

- Add the preset `theme-netscript` with the values of
  [`tokens.json`](./samples/design-system/tokens.json).
- Add the raised and recessed surfaces from [`design.css`](./samples/design-system/design.css) to
  `surface-styles`.
- Give Button, Input, Select, Checkbox, Radio, Switch, Tabs, Menu, Dialog, Tooltip and Card their
  states.
- Add the icons and marks as an icon set.
- Copy the three font files from `docs/site/assets/fonts/` to `apps/docs/static/fonts/`. Together
  they are 72 KB.

Image tests cover every state in both themes at 390, 1024 and 1440 px. Another test zooms to 125 and
150 percent, where sides must stay sharp.

### 3. Page layout

Header, contents list, notes column, footer, page types, callouts, tables, file tree, steps,
recovery rows, and the bottom sheets on phones. The text comes from
[`samples/content/`](./samples/content/), whose `role` comments map to blocks in the layout.

The docs home has three parts of its own:

- **Response tabs.** Five tabs show the form and the answer of the API for the same request: no
  session, not an administrator, not an address, already a member, sent. The text comes from the
  receipt of the run.
- **Theme picker.** A list of eight themes beside a picture of the example project, with a switch
  for light and dark. A choice changes the picture and adds `--preset <id>` to the install command.
  The list "Start from" in the same command adds `--from <id>` or nothing. Both lists come from the
  registries of the CLI. The choice is in the address, so a link keeps it. Without JavaScript the
  page shows the default command and a link to `/create/`.
- **Placement and crash figures.** Two SVG figures that the build draws from data. The first has two
  states, a function call and HTTP. The second uses the times of the receipt.

Printing, high contrast and reduced motion are part of this step.

### 4. Code blocks

Type information on hover and focus, file tabs, highlighted lines, changes between versions, copy
without prompts, definitions in another file, and an error example that the reader can switch on.
The date of the last successful run comes from the snippet check.

### 5. Search

Pagefind stays for full text. Exact matches come first from a separate list, in this order: symbol,
command or file name, error message, page title. The test script contains the 27 tasks and 15
symbols of the [UX study](./11-ux-study.md) and runs on every build.

### 6. Diagrams and drawings

Move [`samples/diagrams/`](./samples/diagrams/) into the build and
[`samples/illustrations/`](./samples/illustrations/) into `apps/docs/`. Both have tests. The four
missing drawings of the first set, from the [content study](./12-content-study.md), follow with the
pages that need them.

**Theme pictures.** `deno task docs:theme-pictures` builds the example project once for each theme
and takes the members page at desktop and phone width in light and dark. The files are named by a
hash of the theme and the components, so a build only renews the themes that changed. A picture
loads when the reader chooses its theme. The pictures in
[`samples/design-system/images/`](./samples/design-system/images/) were taken the same way.

### 7. Benchmark page

The page starts with the renderer from [`samples/benchmark-page/`](./samples/benchmark-page/), which
has 26.7 KB of compressed script. When `@netscript/charts` is available
([chart package](../../../rfcs/0027-charts-package.md)), the page draws the same charts with it and
the renderer is deleted. `Ranking` draws throughput, latency and cold starts, `Scatter` draws
latency against throughput.

The script of this page has a limit of 60 KB. The numbers load from one data file, which
`extract.py` writes from the benchmark receipts. The two NetScript series are named
`NetScript-stable` and `NetScript-next`, and `ns-stable` and `ns-next` in narrow places. No chart
shows a version. The method section names the measured versions, from the receipts.

### 8. Reference and agent files

One page per module from `deno doc --json`, and one page per CLI command from the command manifest.
Package pages link to the guides that use them.

The pages for the components of `@netscript/fresh-ui` are generated today by
`tools/docs-site/fresh-ui/`, with a live example each. They keep their addresses and use the
reference layout, with the example above the signature. The theme builder at `/create/` moves with
its function unchanged. It gets the layout of `create.html` and the same theme list, preview and
command as the docs home.

These readers of `docs/site/` have to change before the folder can go:

| Reader                                                     | Files                                                                                                                         | Moves in                                                          |
| ---------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------- |
| Embedded docs of the MCP server and `netscript agent init` | `.llm/tools/docs/build-agent-docs-bundle.ts`, `docs/site/_plugins/llms-policy.ts`, `packages/mcp/benchmarks/doc-retrieval.ts` | Step 8 adds a folder option. The embedded pages change in step 11 |
| Design skill                                               | `.llm/tools/docs/generate-design-skill.ts`, `skills/netscript-design/`                                                        | Step 8                                                            |
| Component pages and theme builder                          | `tools/docs-site/fresh-ui/`, `tools/docs-site/generate-tokens.ts`                                                             | Step 8                                                            |
| Checks of code, links, exports and accuracy                | `.llm/tools/docs/check-*.ts`, `quality:scan` in `deno.json`, `.llm/tools/validation/`                                         | Step 8                                                            |
| Generated page parts                                       | `generate-child-health-docs.ts`, `sync-official-saga-publisher-sample.ts`, both in `.llm/tools/docs/`                         | Step 10                                                           |
| Version and release tools                                  | `bump-version.ts` and `aspire-bump.ts` in `.llm/tools/deps/`, `.llm/tools/release/publish-readiness.ts`                       | Step 8                                                            |
| Browser tests                                              | `tools/fresh-ui-browser/docs-tests/`                                                                                          | Steps 3 to 8, with each part                                      |
| Tests that read one page                                   | `packages/`, `plugins/` and `packages/cli/e2e/`, among them the quickstart test                                               | Step 10, with the page that replaces it                           |
| Publishing                                                 | `pages.yml`, `channels.ts`, `assemble-channels.ts` and `check-reproducible.ts` in `tools/docs-site/`                          | Step 11                                                           |

`git grep -l docs/site` lists every file. On 2026-12-19 there are 141 outside `docs/site/` and
`.llm/runs/`, and many only mention the folder in a comment.

### 9. Checks and baseline

This step gives group 0 its checks and records the current pages before any new page replaces one.

**Rules.** The RFC defines R1 to R11. `deno task docs:grade` lives in `.llm/tools/docs/grade/` and
calls them in order.

| Rule             | Built from                                                                                                                                 | Ready for |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------ | --------- |
| R1 Code          | The check of the code blocks in the build, for one page. Its result is the same                                                            | Group 0   |
| R2 Links         | `deno task docs:links` and pass 2 of the build                                                                                             | Group 0   |
| R3 Wording       | `deno task docs:copy` with its rule `version`, plus one new rule for issue and RFC numbers under `docs/content/`                           | Group 0   |
| R4 Size          | Pass 1 of the build and a word count of the built page                                                                                     | Group 0   |
| R5 Private names | The workflow `docs-checks.yml` described below                                                                                             | Group 0   |
| R6 Versions      | The search of the built files under [Versions](#versions)                                                                                  | Group 0   |
| R7 Run           | `deno task docs:run <page>`: copies the example project, runs `commands` and the check steps, writes `docs/content/_data/runs/<page>.json` | Group 1   |
| R8 Names         | `deno doc --json`, the CLI command manifest and `docs/content/_data/locks/<page>.json`                                                     | Group 1   |
| R9 Sections      | The `role` comments of the page                                                                                                            | Group 1   |
| R10 Example      | The project that R7 leaves behind                                                                                                          | Group 1   |
| R11 Terms        | The term list of the glossary                                                                                                              | Group 2   |

**Secrets.** The private name list and the held-out questions are the secrets `DOCS_PRIVATE_NAMES`
and `DOCS_HELD_OUT_QUESTIONS` of the GitHub environment `docs-checks`. Its deployment branch is
`main`. `docs-checks.yml` starts with `workflow_run` after the docs build of a pull request. GitHub
runs such a workflow in the version of the default branch, so the file goes to `main` in its own
pull request, and a pull request cannot change what reads the secrets. The job downloads the built
files as an artifact, executes nothing from them and reports the file and the number of matches. The
56 held-out questions take about 25 KB, and a secret can have 48 KB. The maintainer creates the
environment and both secrets in this step.

**Example project.** `docs/content/_example/` starts from the files in
[`samples/content/example/`](./samples/content/example/). `docs:run` creates a project with
`netscript init my-app --yes`, adds the `members` service and the plugins `streams` and `workers`
with the CLI and copies the files over it. Then it runs `netscript db init`, `db generate` and
`db seed`, and `netscript generate plugins`. R7 and R10 use the result. A small server in the folder
stands in for the email API, so a run needs no account.

**Baseline.** The baseline is commit `3b6381ac211b96cfc1038aa81820c6c781ef00d2` of `next`. A page
source is a file under `docs/site/` that ends in `.md`, `.vto` or `.page.ts` and has no folder or
file name that starts with `_`. There are 243: 234 Markdown files, 4 `.vto` files and 5 `.page.ts`
files. The Markdown files have 1,555 lines that start with `##` followed by a space outside code
blocks. Build the baseline once with Lume and keep the rendered Markdown and its hash as a CI
artifact. It is the old set for every comparison.

**Coverage map.** `deno task docs:coverage --init` writes `docs/content/_data/coverage.json` with
243 + 1,555 = 1,798 rows and a topic taken from the folder. The plan of each group fills in the
targets.

```ts
interface CoverageRow {
  /** Path under `docs/site/` at the baseline, with `#anchor` for a heading. */
  source: string;
  /** Number of the group that owns the row. */
  group: number;
  to?: 'page' | 'reference' | 'merged' | 'dropped';
  /** Address of the new page or the reference module. Not for `dropped`. */
  target?: string;
  /** Required for `dropped`. */
  reason?: string;
}
```

`page` means that the target is the successor and gets the redirect. `merged` means that only the
facts move. Without options the task fails on a missing or extra source, a target that is neither a
planned page nor a module, and a `dropped` row without a reason. `--group 7` also fails when a row
of group 7 has no `to`.

**Questions.** One file for each group, `packages/mcp/benchmarks/questions/g00.json` to `g13.json`,
with 8 open questions. The 4 held-out questions of each group have the same format and stay outside
the repository, in the secret described above. Sources are the 27 reader questions of the
[content study](./12-content-study.md), the 27 search tasks and the 10 walks of the
[UX study](./11-ux-study.md).

```ts
interface DocQuestion {
  id: string;
  group: number;
  /** In the words of a developer, without the name of the page. */
  question: string;
  api: 'same' | 'changed';
  /** Pages that count as right, for the old and the new set. */
  pages: { old: string[]; new: string[] };
  /**
   * Required facts: a string is exact with its case (commands, names, settings), and a list holds
   * prose alternatives of which one is enough, matched without case sensitivity.
   */
  facts: (string | string[])[];
  /** Names that a correct answer for the release does not contain. */
  removed: string[];
  /** The answer contains code that has to compile on `next`. */
  compile: boolean;
}
```

The text of every question is fixed in this step. A fact given as a string is exact with its case
(commands, names, settings); a fact given as a list holds prose alternatives, and only there case
does not matter. `facts` and `removed` of a `changed` question are filled in when the plan of its
group is approved, because the API has landed by then. A script compares the files with the merge
base and fails on an edited or deleted question without the label that the maintainer sets.

**`deno task docs:agent-eval`.** The script is `packages/mcp/benchmarks/agent-eval.ts`. It takes two
folders of Markdown and runs the same server code on each through `FilesystemDocsCorpus`. That class
skips `_plan`, `_data`, `_components` and `_includes` by name. Change it in this step to skip every
folder whose name starts with `_`, so that `_facts`, `_groups` and `_example` are not indexed.

1. Right page: call `find_guidance` with the question. Count a hit when a page of `pages` is among
   the first three results. Anchors are ignored.
2. Answer in reach: call `get_doc` for the first result, then the second. Count a hit when every
   fact of `facts` occurs in the two responses. Count tokens with the `tokens()` function of
   `doc-retrieval.ts`, including the response of `find_guidance`.
3. Correct answer: a model answers with `list_docs`, `search_docs`, `get_doc` and `find_guidance`,
   at most six calls, with one prompt for both sets. The model is a new role `docs_reader` in
   `harness.config.json`. Code counts an answer as correct when it has every fact of `facts`, none
   of `removed`, and code that compiles if `compile` is set. A question counts when two of three
   runs are correct.
4. Tasks: the table below.

Comparing words never proves an answer: a page that names all required facts on purpose can pass.
This limit is accepted because authors write the pages and reviewers read each one. The requirement
is that no real page about another topic passes and no correct page fails over quote style or
equivalent phrasing.

`guidance-concepts.ts` has route hints that match headings of the current pages. Both sets are
measured with the hints switched off, and the old set once more with them.
`deno task --cwd packages/mcp benchmark:docs` gets a `--root` option and reports its retention
numbers for both sets.

| Task | Group | The agent has to                                                                | A hidden test checks                                   |
| ---- | ----: | ------------------------------------------------------------------------------- | ------------------------------------------------------ |
| T1   |     1 | Add a job that emails an invitation and is safe to run twice                    | Two runs with one key send one mail                    |
| T2   |     2 | Free the seat when nobody accepts an invitation within seven days               | The workflow ends as `expired` after the deadline      |
| T3   |     6 | Show the members on a new page with a summary that loads later                  | The page answers 200 and contains the name of a member |
| T4   |     7 | Add `revoke` to the members contract, implement it and call it from the web app | The first call returns 200, the second 409             |
| T5   |     8 | Allow `members.remove` for the role `admin` only                                | A guest gets 401, a viewer 403, an administrator 200   |
| T6   |     9 | Add a column to `Member` and return it from `members.getById`                   | The migration applies and the call returns the column  |

Each task starts in a fresh copy of the example project without network access. The agent has the
project files and the four docs tools. The test file is added after the agent stops. A run ends
after 40 tool calls or 30 minutes. Both limits are choices of this plan.

**Walks.** `docs/content/_data/walks.json` lists for each walk the start page, the pages the task
needs in order, the anchor of the answer and its evidence, or a search proving a dead end when no
reachable page answers the task. Every non-dead-end walk names at least two facts in
`answerEvidence`, at least one of them code, a command, or a setting. Those facts must appear inside
the anchored section: from a heading (or an element inside a heading) up to the next heading of the
same or a higher level, inside a `<section>` up to its closing tag, or from any other element up to
the next heading of any level. `deno task docs:walks` finds the shortest path over visible links
itself on both sides with the same code: links in the header, navigation, menus and article text
count alike. When two paths have the same click count, the one with fewer visible words wins, then
alphabetical path order. The tool reports the path it found, clicks, pages and visible prose words
above the answer, without code. The UX study took its 10 walks by reading the stable site. The
script repeats them on the baseline build, so both sides are counted the same way. Six walks are
new.

| Group | Walk                                                                        |
| ----: | --------------------------------------------------------------------------- |
|     0 | First run from zero. Recover from a failed first run                        |
|     1 | Make a job retry safely                                                     |
|     2 | New: undo an invitation that nobody accepts                                 |
|     3 | New: send a message when a member joins                                     |
|     4 | Find out whether a generated file can be edited                             |
|     5 | Add a tool an AI agent may call                                             |
|     6 | Add a service and call it from a page, with types                           |
|     7 | Look up `createServiceClient` and its options                               |
|     8 | Require sign-in on one procedure                                            |
|     9 | New: add a column to a model                                                |
|    10 | New: install a plugin and see what it added                                 |
|    11 | New: build the first screen of the tutorial                                 |
|    12 | New: give a coding agent the docs of the installed version                  |
|    13 | Decide between NetScript and another framework. Upgrade to the next release |

**Second part: the full benchmark.** It is ready before the report of group 1 and holds up no page.
The RFC has the measures, the goals and the moments at which each part runs.

Each group has a file such as `packages/mcp/benchmarks/questions/extra/g07.json`. It adds two
wordings and two sets of links to questions of the group. The files of the questions stay as they
are:

```ts
interface ExtraChecks {
  /** `id` of a question in `g07.json`. */
  question: string;
  wordings?: { kind: 'typo' | 'other-framework' | 'error' | 'vague'; question: string }[];
  /** Pages that a reader needs before and after the answer. One of each is enough. */
  links?: Record<'old' | 'new', { prerequisite: string[]; next: string[] }>;
}
```

`links` is compared with the list `related` in the response of `find_guidance`. It has up to 8
entries with the relation `prerequisite`, `next` or `related`. Only links that start on a page in
`pages` count. "Useful results" counts the tokens of the recommendations from a page in `pages` and
divides them by the tokens of all recommendations.

`packages/mcp/benchmarks/questions/hard.json` has 40 of the 60 hard questions. The other 20 are the
secret `DOCS_HELD_OUT_HARD`, because both sets together can exceed the 48 KB of one secret:

```ts
interface HardQuestion {
  id: string;
  kind: 'decision' | 'fault' | 'several-topics' | 'not-available';
  /** The question runs in the report of a group when all these groups are complete. */
  groups: number[];
  question: string;
  api: 'same' | 'changed';
  /** For `fault` and `several-topics`, with the rules of `DocQuestion.facts`. */
  facts: (string | string[])[];
  removed: string[];
  /** For `decision`: 4 to 6 statements that a good answer contains. */
  statements: { text: string; source: string }[];
  /** For `decision` and `not-available`: statements that make an answer wrong. */
  wrong: string[];
  /** For `fault`: a folder under `packages/mcp/benchmarks/faults/`. */
  fault?: string;
}
```

Of the held-out questions, 7 are decisions, 5 faults, 4 cover several topics and 4 ask for a feature
that does not exist. `docs:questions:check` protects the new files in the same way as the first
ones.

A folder under `faults/` has the files that differ from the example project and `output.txt` with
the recorded output. A script creates the project, triggers the fault and compares the output, so a
fault that a release has repaired is noticed.

For a feature that does not exist, `find_guidance` also has to return the confidence `low`, or a
page that says in its first three results that NetScript does not have the feature.

`docs_judge` is a second new role in `harness.config.json`, from another vendor than `docs_reader`.
It gets the question, the answer and the statements, without the name of the set. The order of the
answers and statements is random, and the report stores the seed. The role returns the numbers of
the statements that the answer contains. `docs:agent-eval --sample` prints one answer in five for a
person, without the marks of the model.

The response of every run is stored with its model, date, tokens, tool calls and minutes. The
results of the old pages are kept and run again only when `docs_reader` changes.

Eight more tasks, with the same limits as the first six:

| Task | Group | The agent has to                                                                                     | A hidden test checks                                                                                                                                                                     |
| ---- | ----: | ---------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| T7   |    10 | Add a service and the plugin `triggers` with the CLI, without editing a generated file               | `netscript plugin doctor` ends with 0, `/health` of the service answers 200, generated files are unchanged after `netscript generate plugins`. The packages are in the cache of the copy |
| T8   |     3 | Give the project its own theme with a blue brand colour and change one component                     | Text has 4.5 : 1 in light and dark. The changed component is still there after `netscript ui:apply` with the same theme and `--only theme,font`                                          |
| T9   |     6 | Add a form that changes the name of a member and keeps the input after an error                      | A wrong value returns the input and the message, also without JavaScript. A right value is stored                                                                                        |
| T10  |     5 | Give an agent the tool `find_member`                                                                 | A recorded model calls it and gets the member. A wrong address returns an error that the model can read                                                                                  |
| T11  |     4 | Run the service without Aspire and close its own connection to a mail server when it stops           | It answers on `PORT`. At `SIGTERM` an open request still gets its response, the connection closes after it, and the process ends with 0                                                  |
| T12  |     4 | Find out why a request takes two seconds                                                             | The answer names the slow call in the trace, and the request takes less than 300 ms after the repair                                                                                     |
| T13  |    13 | Repair a project with a job that is not registered, a missing environment variable and an old import | Type check, tests and `netscript plugin doctor` pass, and the three files are the only ones changed                                                                                      |
| T14  |    13 | Upgrade a project of the release before                                                              | Type check passes, the data is still there, and no removed API name is left                                                                                                              |

### 10. Pages in groups

Each page is new text with the members example. Old pages are a source of facts, and their wording
stays behind. The RFC has the order, the page counts and the numbers that a group has to reach.

|  # | Pages                                                                                                                                                                                                                                                                              | Waits for                                                           | The example project needs first                                                                                       |
| -: | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
|  0 | `/`, `/start/create-a-project/`, `/starters/shop/`, `/starters/assistant/`, `/starters/analytics/`, `/guides/ui/change-the-theme/`, `/guides/apis/define-a-contract/`, `/guides/apis/handle-a-missing-record/`, `/guides/jobs/run-a-job/`, `/concepts/durability/`, `/benchmarks/` | Steps 1 to 9, #3061, #3062                                          |                                                                                                                       |
|  1 | `/start/project-structure/`, `/guides/jobs/` with `run-a-python-task`, `receive-a-webhook` and `run-on-a-schedule`, `/concepts/process-isolation/`, `/guides/time-and-locale/`                                                                                                     |                                                                     | A Python task that exports the members, a signed webhook for returned mail, a daily schedule that expires invitations |
|  2 | `/guides/workflows/` with `coordinate-steps` and `undo-and-time-out`, `/guides/live-data/` with `publish-changes` and `show-live-rows`, `/guides/data/keep-short-lived-state/`                                                                                                     |                                                                     | A saga that reminds after three days, expires after seven and frees the seat. Live activity of the members            |
|  3 | `/guides/notifications/` with `define-a-notification`, `send-email-and-sms` and `send-push`, `/guides/ui/` with `add-a-component`, `add-a-chart`, `change-a-component` and `make-your-own-theme`                                                                                   |                                                                     | The notification `member.joined`                                                                                      |
|  4 | `/guides/ops/` with `start-the-workspace`, `follow-a-trace`, `tune-throughput`, `deploy-with-containers` and `deploy-to-deno`, `/concepts/observability/`, `/concepts/ownership/`                                                                                                  |                                                                     | A trace exported from the project                                                                                     |
|  5 | `/guides/ai/` with `define-a-tool`, `run-an-agent`, `cite-your-documents`, `build-a-chat` and `render-generated-ui`                                                                                                                                                                |                                                                     | The tool `invite_member`, documents to cite and a recorded transcript                                                 |
|  6 | `/guides/pages/` with `build-a-page`, `add-an-island`, `defer-a-slow-region`, `submit-a-form` and `open-a-desktop-window`                                                                                                                                                          | #2814 promotes the builder types and deprecates the old form types  | A settings form that saves, and a members page with a slow summary                                                    |
|  7 | `/guides/apis/` with `inspect-a-contract`, `call-a-service` and `share-cached-reads`, `/concepts/contracts/`                                                                                                                                                                       | #2672: `.route()`, the result of `safe()` and the error body change |                                                                                                                       |
|  8 | `/guides/auth/` with `sign-in-users`, `protect-an-operation` and `check-a-directory-group`                                                                                                                                                                                         | #2672: access rules move to another contract helper                 | `members.remove` for administrators, a directory group                                                                |
|  9 | `/guides/data/` with `add-a-model`, `migrate-a-database` and `use-a-second-database`, `/guides/external-stores/`, `/guides/apis/accept-retries-safely/`                                                                                                                            | #2799 removes Prisma. #2672 for the command contract                | A second database, and `members.invite` as a command with an outbox                                                   |
| 10 | `/guides/plugins/` with `install-a-plugin` and `author-a-plugin`, `/concepts/plugins/`                                                                                                                                                                                             | #2795 defines plugin tables. #2672 changes plugin contracts         | A plugin that keeps an audit log                                                                                      |
| 11 | `/learn/members/01/` to `04/`                                                                                                                                                                                                                                                      | Groups 6, 7 and 9                                                   |                                                                                                                       |
| 12 | `/agents/`, `/concepts/mcp/`, `/learn/with-an-agent/01/` to `03/`                                                                                                                                                                                                                  | #2712 decides how operations become agent tools. Group 7            |                                                                                                                       |
| 13 | `/why/`, `/benchmarks/methodology/`, `/status/`, `/upgrade/`, `/glossary/`, `/concepts/portability/`                                                                                                                                                                               | Groups 1 to 12, and the benchmark run of #2800                      |                                                                                                                       |

Group 0 accounts for 11 of the 88 planned pages. Eight are written. "Create a project" and the
assistant and analytics starter pages remain. The two reference samples do not count.

Group 7 also revises the contract in the docs home, "Define a contract operation", "Handle a missing
record", the service client reference sample and the example results of the search dialog. Group 9
revises the Prisma calls in the docs home, the shop starter, "Define a contract operation", "Handle
a missing record", "Background jobs and crash recovery" and `docs/content/_example/`. "Create a
project" is run again at the start of every group, because every page assumes its result.

A file in the last column is a change to `docs/content/_example/`. It has its own pull request with
tests and merges before the pages that use it.

**Starters.** A starter comes from the CLI and brings its page in the same pull request: what it
contains, the command, the first start and the errors. The CLI ships `shop`, `assistant` and
`analytics`. "Run the shop starter" uses `--from shop` and the `setup` task.

**Plan of a group.** `docs/content/_groups/g07.json` lists the pages with type and title, the first
page, the issues it waits for, the example files, the walk, the task and the completed answer facts.
The same pull request fills in the coverage rows of the group. The maintainer approves it before any
text is written.

**Files of a page.** For the page key `guides/apis/call-a-service`:

| Step of the RFC | File                                                                                                                                                        |
| --------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1 Facts         | `docs/content/_facts/guides/apis/call-a-service.md`. One line for each claim: the statement, the file and line, the commit                                  |
| 2 Run           | `docs/content/_data/runs/guides/apis/call-a-service.json`, written by `docs:run`                                                                            |
| 3 Text          | `docs/content/guides/apis/call-a-service.md`                                                                                                                |
| 4 Checks        | The output of `docs:grade` in CI                                                                                                                            |
| 5 Fact check    | A review of the pull request. The checker marks each sentence without a source                                                                              |
| 6 Cold run      | `docs/content/_data/runs/guides/apis/call-a-service.cold.json`: person or agent, date, minutes, whether the check step passed, and the heading at each stop |

Fact files are not built and do not count toward the word limits.

**Report of a group.** `deno task docs:compare --group 7` writes
`docs/content/_groups/g07.report.md` from the coverage map, `docs:agent-eval`, `docs:walks`, the run
receipts and the cold runs. It has every number of the three tables in the RFC, with `same` and
`changed` questions in separate rows. The results of the held-out questions come from
`docs-checks.yml`, as counts. The group is closed when the maintainer approves the report.

After group 4 the preview has 42 pages. Test it then with five to eight developers. The script is in
section 9 of the [UX study](./11-ux-study.md).

### 11. Switch

One pull request, or a short series that merges on one day:

1. `deno task docs:coverage` passes for every group: all 1,798 rows have a target.
2. 12 of the 14 agent tasks pass with the new pages, and the report of the full benchmark is
   approved.
3. Point the Pages build for `next` at `apps/docs/` with the base path `/netscript/next/`. Remove
   `DOCS_PREVIEW`, the banner and the "Replaces" lists.
4. Write redirects from the `page` and `merged` rows of the coverage map. The address of a `dropped`
   page shows the "page not found" screen with the closest titles.
5. Build the embedded pages of `@netscript/mcp` and the CLI from the new Markdown copies, with the
   version of each package as `{{version}}`. Replace the 8 cases of
   `packages/mcp/tests/fixtures/guidance-evaluation.json` and write the route hints of
   `guidance-concepts.ts` for the new headings.
6. Remove `docs/site/`. No file outside it may read that folder any more. Documents 14 and 15 and
   the samples move to `docs/design-system/`. The samples load the fonts by a relative path, so that
   path changes with them.

Until this step the packages carry the current pages only. A pull request that changes an API before
then edits the code samples of the current pages so that `docs:snippets` passes, and leaves their
text.

### With the release

The stable docs become the new site. `channels.ts` knows three addresses today: `/`, `/canary/` and
`/next/`. Add a fourth, `/v0.0/`, that is built from the last tag of the line before the release.
Its pages show the version of that tag.

## Size of the scripts

| Part                                                      |           gzip | Loads                                             |
| --------------------------------------------------------- | -------------: | ------------------------------------------------- |
| Fresh runtime with the components of an early application |       28.14 KB | With the page, if it has an interactive component |
| One drawing with its engine                               | 8.5 to 10.7 KB | When it is less than one screen away              |
| Benchmark charts                                          |        26.7 KB | With the benchmark page                           |
| Search                                                    |     To measure | When the search field gets focus                  |

Step 1 measures the runtime on a docs page. If the runtime, header, theme switch and type cards take
more than 35 KB, the type cards become a script without the runtime, like the drawings.

## Checks on every build

| Check                                                             | Limit                                                         |
| ----------------------------------------------------------------- | ------------------------------------------------------------- |
| JavaScript that loads with the page, gzip                         | 40 KB, benchmark page 60 KB                                   |
| Styles of a page, gzip                                            | 12 KB, home page 16 KB                                        |
| Benchmark data, gzip                                              | 20 KB                                                         |
| Fonts                                                             | 80 KB                                                         |
| Largest content visible on a simulated phone                      | 2.5 s                                                         |
| Response to a click or key                                        | 200 ms                                                        |
| Layout shift                                                      | 0.01                                                          |
| First search result, first and later searches                     | 500 and 150 ms                                                |
| Text contrast in both themes                                      | 4.5 : 1                                                       |
| Contrast of control borders, focus rings and icons with a meaning | 3 : 1                                                         |
| Targets on a 390 px screen                                        | 44 px for controls, 24 px for names in code and links in text |
| Movement with `prefers-reduced-motion`                            | None                                                          |
| Screens with `forced-colors` and as print                         | Image test for each page type                                 |
| Sideways scrolling at 320 px                                      | None                                                          |
| Shell blocks wider than 390 px                                    | None                                                          |
| Smallest label in a diagram                                       | 12 px                                                         |
| Distance from a check to its recovery text                        | 60 words                                                      |
| Links, symbols, commands and code blocks                          | No unknown name, no failed block                              |
| `index.md` for every page, and an entry in `llms.txt`             | Complete                                                      |
| NetScript versions in built pages                                 | A resolved value, or from a receipt or the release notes      |
| Version tokens                                                    | No unknown token, and JSR answered                            |
| Changed pixels in image tests                                     | Reviewed in the pull request                                  |

## Pages that are ready

| Page                               | Screen                                         | Text                                 | Main parts                                                                               |
| ---------------------------------- | ---------------------------------------------- | ------------------------------------ | ---------------------------------------------------------------------------------------- |
| Docs home                          | `home.html`                                    | `home.md`                            | Command with starter and theme, response tabs, theme picker, placement and crash figures |
| Run the shop starter               | `quick.html`                                   | `quickstart.md`                      | Steps, choice between two commands, recovery rows                                        |
| Change the theme                   | `theme.html`                                   | `guide-change-the-theme.md`          | Command that follows the chosen theme                                                    |
| Theme builder                      | `create.html`                                  | On the screen                        | 24 themes, own colour with contrast check, preview, command                              |
| Define a contract operation        | `guide.html`                                   | `guide-define-contract.md`           | Type information, code changes, error example                                            |
| Handle a missing record            | `missing.html`                                 | `guide-handle-missing-record.md`     | File tabs, request form                                                                  |
| Run a background job               | `job.html`                                     | `guide-run-a-job.md`                 | Job drawing with failure and restart                                                     |
| Background jobs and crash recovery | `concept.html`                                 | `concept-what-survives-a-restart.md` | Workflow drawing                                                                         |
| Service client                     | `reference.html`                               | `reference-service-client.md`        | Signature, parameters, related guides                                                    |
| `netscript service add`            | `cli.html`                                     | `cli-service-add.md`                 | File tree with owners, options                                                           |
| Benchmarks                         | [`benchmark-page/`](./samples/benchmark-page/) | In the page                          | 26 charts and a feature table                                                            |
| Search                             | `search-*.html`                                | `search.md`                          | Four states                                                                              |

## Risks

| Risk                                                  | Plan                                                                                                                                  |
| ----------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| Nitro and Fresh 3 are not stable yet                  | Step 1 comes first and stays small. The Lume site keeps running until step 11                                                         |
| The language server makes builds slow                 | Cache per code block, and measure with the nine pages in step 4                                                                       |
| Depth on many elements costs paint time on phones     | Measure scrolling on the component page in step 2. Cards far below the fold can skip rendering                                        |
| Pages change on `main` while the new ones are written | Each merge from `main` lists the changed files in `docs/site/`, and the facts move to the new page. The baseline commit does not move |
| New pages take longer than the engine                 | Steps 1 to 9 need only the pages that exist                                                                                           |
| The two milestones land late                          | Groups 1 to 5 need neither. The preview shows 48 pages while groups 6 to 13 wait                                                      |
| An API of an open group changes                       | The lock warning names the pages, and they wait for the change                                                                        |
| Pages are tuned to the questions                      | A third of the questions is held out, and the word limits cap added text                                                              |
