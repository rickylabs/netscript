# Documentation site

This app builds the pages in [`docs/content/`](../../docs/content/) into static HTML. It uses Fresh,
Vite and `@netscript/fresh-ui`. Its pages are published as a preview at `/netscript/next/preview/`.

```bash
deno task dev      # serve the pages while you write
deno task build    # write the static site to dist/
deno task verify   # type check, lint, format, tests, build and links
```

## Check the Lume articles in Fresh

Run `deno task test:manifest` from this directory. It compiles [the Lume site](../../docs/site/) at
the preview address and captures the [selected routes](./content/manifest-loader.ts) through the
built Fresh server. It compares the HTML and Markdown, checks links from search and Explorer, and
writes the combined preview to `.generated/manifest-preview/`. The other routes keep their existing
Fresh or Lume renderer. The task leaves `dist/` and the Lume site's `_site/` alone.

To inspect the [manifest](../../tools/docs-site/manifest/contract.ts) separately, set
`DOCS_SITE_BASE_URL` and `DOCS_CHANNEL` and run `deno task compile:manifest`. The build writes
`.llm/tmp/docs-manifest.json` under the repository root. Its `outputDirectory` names the sibling
folder with the compiled files. Keep both together. Set `DOCS_SITE_MANIFEST` to the JSON path when
running `deno task build` with the same address and release.

## Write a page

The path of a Markdown file is its address: `docs/content/guides/ui/change-the-theme.md` is at
`/guides/ui/change-the-theme/`. Files in a folder that starts with `_` are not pages.

- **Front matter.** Each page has `type`, `title`, `status`, `task` and `when`. Guides and tutorials
  also list the files that their steps change in `touches`. The schema is in
  [`content/front-matter.ts`](./content/front-matter.ts).
- **Versions.** Write `{{version}}`, `{{version.stable}}`, `{{version.deno}}` or
  `{{version.aspire}}`. The build fills in the numbers. Any other name between double braces is an
  error. In a code sample, put spaces around the content of the braces, as in `style={{ color }}`. A
  name that starts with `version` is an error with spaces too.
- **Links.** Link to a page by its address or by its Markdown file. A planned page without a file is
  listed in `docs/content/_data/planned-pages.json`, with its address on the current site.
- **Contents list.** List each written page except the home page in one group of
  `docs/content/_data/contents.json`. The header skips empty sections. The build adds the reference
  index, packages, commands and components to the Reference section.
- **Blocks.** A comment such as `<!-- role: lede -->` names the role of the block below it, and the
  layout places the block. The roles are in [`content/roles.ts`](./content/roles.ts). Guides, start
  pages and tutorials also have the role `step`, which numbers a section.

Six roles have a fixed form:

| Role          | Form                                                                                                                                            |
| ------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| `margin-note` | Stands beside the block above it, and below it on a narrow screen                                                                               |
| `callout`     | Begins with a sentence in bold, which is its title                                                                                              |
| `recovery`    | One paragraph with `**Message:**`, `**Cause:**` and `**Fix:**`. `**Symptom:**` replaces the message when the reader sees no error               |
| `facts`       | A list of values such as `**Lease:** 60 s, renewed every 20 s`. The text after the first comma is the detail                                    |
| `tree`        | A list of files. `` `main.ts`: Yours `` names the owner, which is `Yours`, `Entry added` or `Generated`. The text below the list is the caption |
| `next`        | A list in which each entry begins with a link to a page                                                                                         |

An error stops the build and names the file and the line.

## Add a drawing

A block with the role `figure` and a note such as `<!-- drawing: crash -->` gets a drawing, and its
text becomes the caption. The build draws it as SVG in several sizes, and the page shows the largest
one that fits. The data comes from a recorded run in `docs/content/_data/runs/`.

| Note                                                       | Shows                                                                   |
| ---------------------------------------------------------- | ----------------------------------------------------------------------- |
| `drawing: crash`                                           | A job whose worker dies. A name after a comma labels the mail server    |
| `drawing: placement, inside` and `drawing: placement, own` | A service inside the web app, and on its own server                     |
| `drawing: benchmark`                                       | One bar for each framework                                              |
| `drawing: order`                                           | An order before and after its job                                       |
| `drawing: answers`                                         | The form and the answer of the API for five requests                    |
| `drawing: themes`                                          | The list of `docs/content/_data/themes.json` beside a picture of an app |

A drawing is a component in [`components/drawings/`](./components/drawings/) and a reader of its
data in [`content/drawings.ts`](./content/drawings.ts).

The note `choices: theme` adds a list of themes to a command, and `choices: starter and theme` adds
the starters too. The starters and the names of the themes come from the CLI. The choice changes the
command and the address of the page, such as `/?theme=cupertino&from=shop`.

## Change the home page

The sections in `docs/content/index.md` use the layouts `placement`, `index`, `explorer`, `examples`
and `links`. Each Explorer path has four node links interleaved with three connection links, a
caption and three view links. Each example has a `tab` label, a heading, a checked code block, two
paragraphs and a link. [The renderer](./components/home.tsx) reads the same blocks as the Markdown
export.

## Show code

A code block has the role `code`, and the comment below the role says what the block shows:

````markdown
<!-- role: code -->
<!-- file: services/members/src/routers/invite.ts | focus: line 1 -->

```ts
await jobs.triggerJob({ id: 'send-invitation', payload: invitation });
return invitation;
```
````

| Note      | Effect                                                                                                                      |
| --------- | --------------------------------------------------------------------------------------------------------------------------- |
| `file`    | Path of the file in the example project, or `Terminal`, or `Signature`. Text in parentheses after a path is not shown       |
| `focus`   | Marks lines of the block, as in `line 4`, `lines 4 to 9` or `lines 4 and 9`                                                 |
| `version` | Two blocks with this note show the change between two versions of a file, with the values as their names                    |
| `case`    | Blocks with this note are cases of one example, and the reader switches between them. The first one compiles                |
| `error`   | The code of the compiler error that this case shows, such as `TS2345`. The build prints the current message of the compiler |
| `cause`   | One sentence below that message                                                                                             |

Several blocks with a `file` in one `role: code` become tabs. Without JavaScript, they stand one
below the other. A block with the role `result` below a command is its output.

The build compiles every TypeScript block in the example project. Any error stops the build and
names the line of the page:

```text
docs/content/guides/apis/define-a-contract.md:47 TS2551 [ERROR]: Property 'strin' does not exist …
```

- **A part of a file.** The build finds the same code in the file of the example project and
  compiles the complete file. When a step changes a function or a constant, the block replaces the
  declaration with the same name, and the next block of the page sees the new one.
- **A file of the reader.** A block with `import` or `export` can show a file that the example
  project does not have.
- **A signature.** A block named `Signature` shows a function of the list `symbols` in the front
  matter. The build compares it with the function that the package exports.
- **No check.** Write the reason behind the language: `` ```ts no-check: The page leaves out … ``.
  The block then has no types.

[`docs/content/_example/`](../../docs/content/_example/) holds the files of the example project that
the pages show. The CLI of the checkout creates the rest of it: a project with a database and the
service `members`. The first build does this and takes up to a minute longer. Later builds use the
copy in `.generated/`, until the CLI, the Prisma schema or `deno.lock` changes.

`deno task docs:grade <page>` at the root of the repository runs the same check for one page.

## Markdown copies and the reference

The build writes files for coding agents beside the HTML:

| File         | Content                                                                         |
| ------------ | ------------------------------------------------------------------------------- |
| `index.md`   | The Markdown copy of a page, in the folder of its `index.html`                  |
| `llms.txt`   | The pages by task, then the modules of the packages and the commands of the CLI |
| `pages.json` | The list of pages in the form of the tool `list_docs` of the MCP server         |

The build compares each copy with its HTML. A heading, a code block, a link or a name in code that
only one of them has stops the build.

The index at `/reference/` links directly to every published module, command and Fresh UI component.
The build generates one page per exported module of a published package and one per command. It
reads `deno doc` output and the CLI command definitions. Edit the JSDoc comment or the command to
change its description. When a written page has the same address, the complete module stays
available under `/exports/` and the complete command under `/generated/`. Each address serves HTML
and has an `index.md` copy.

The Fresh UI registry supplies the examples at `/design-system/components/`. Each example runs in
its own frame. Only `/create/` loads the theme builder controls and their styles.

```bash
deno task reference                          # names without a description, for each package
deno task reference --list @netscript/sdk    # those names with their file and line
deno task reference @netscript/sdk/client    # the generated page of a module
deno task reference "netscript service add"  # the generated page of a command
```

`symbols` and `commands` in the front matter of a page must name an export and a command that exist.

`.generated/reference/` keeps the records of a package until its files, a workspace package that it
imports or `deno.lock` change.

## Theme

The site uses the theme `netscript` from `@netscript/fresh-ui`. `client.ts` loads its tokens and the
styles of each component that a page uses. To use another component, import two files there, in this
order: the styles of the component and the file with the same name in
[`registry/styles/netscript/`](../../packages/fresh-ui/registry/styles/netscript/), if there is one.
The styles of a part that only some pages have are in `assets/parts/`. `tasks/page-styles.ts` writes
them into the pages that need them, so a page without a drawing does not load its styles.
`assets/fonts.css` loads the fonts that the theme names from `static/fonts/`.

## How the build works

1. `content/` reads the front matter, replaces the tokens and resolves the links. `content/site.ts`
   lists the passes in their order. A new pass is a function in that list and needs no change to a
   page.
2. Vite and Nitro build the app. `components/layout.tsx` places the blocks between the header, the
   contents list and the footer of `components/frame.tsx`. `tasks/styles.ts` leaves out the styles
   of the other themes and the values that no rule reads.
3. `tasks/build.ts` starts the built server, requests every page and saves the responses in `dist/`.
   A page that loads more than the limits in `tasks/page-weight.ts` stops the build. The home page
   has a higher limit for its styles, and the theme builder has its own limits in
   `tools/docs-site/fresh-ui/payload-budgets.ts`.
4. Pagefind indexes the main content of the HTML files. `tasks/search.ts` writes `search.json` for
   names, commands, files, messages, titles and headings. While the preview has only part of the
   documentation, the index also reads selected topics from `docs/site/`. Those links say “Current
   docs”. The build checks the queries in `tasks/search-study.json`.
5. `tasks/agent-files.ts` writes the Markdown copies, `llms.txt` and `pages.json`.

The scripts in `client/` open the menu, switch the theme, copy code, write the chosen starter and
theme into a command, and mark the section that the reader sees. Without them, the menu and "On this
page" are links to the same lists on the page.

`deno task verify` checks the search results and measures the median time of five first and later
searches in Chromium. In `tools/fresh-ui-browser`, run `npm ci --ignore-scripts` and
`npx playwright install chromium` before the first check. Set `DOCS_SCREENSHOTS` to a folder to save
the search screens. Run the other browser tests in that same project:

```bash
npx playwright test --config docs.playwright.config.ts documentation
```

| Variable             | Effect                                                                                                        |
| -------------------- | ------------------------------------------------------------------------------------------------------------- |
| `DOCS_SITE_BASE_URL` | Address of the site. The default is the address of the preview                                                |
| `DOCS_PREVIEW=1`     | Adds `noindex`, the banner and the list of replaced pages                                                     |
| `DOCS_CHANNEL`       | `stable`, `canary` or `next`, the default                                                                     |
| `DOCS_VERSIONS_FILE` | File with the published versions. Without it, `{{version}}` is the version of the CLI package in the checkout |

[`tools/docs-site/assemble-channels.ts`](../../tools/docs-site/assemble-channels.ts) sets them and
publishes the result with the other docs.

## Diagrams and drawings

Use a `mermaid` fence for a flowchart, state diagram, sequence diagram or entity relationship
diagram. The build writes the SVG and an ordered list. A screen reader gets the list, as does a
reader whose screen is too narrow for the drawing. The same list goes into `index.md`.

For an interactive drawing, put `jobs`, `workflow` or `stream` in a `drawing` fence. Each can appear
once on a page. The [test page](tests/fixtures/figures.md) shows all three. With reduced motion or
without JavaScript the reader sees a still and the explanation of each step.

## Pictures of the members page

From the repository root, install the browser tools with
`npm ci --ignore-scripts --prefix tools/fresh-ui-browser` and install Chromium with
`npm exec --prefix tools/fresh-ui-browser -- playwright install chromium`. Run
`deno task docs:theme-pictures` before building the site. It writes four pictures per theme to
`apps/docs/static/theme-pictures/`. A second run reuses complete sets with the same markup, styles
and capture settings.

Load `theme-pictures/picture.js` as a module on the page with the picker. Set `data-theme-picture`
on the image to the selected preset ID. The image follows the page’s colour scheme unless the picker
sets `data-scheme` on the image. An empty preset loads no picture.
