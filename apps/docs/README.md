# Documentation site

This app builds the pages in [`docs/content/`](../../docs/content/) into static HTML. It uses Fresh,
Vite and `@netscript/fresh-ui`. Its pages are published as a preview at `/netscript/next/preview/`.

```bash
deno task dev      # serve the pages while you write
deno task build    # write the static site to dist/
deno task verify   # type check, lint, format, tests, build and links
```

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
- **Contents list.** Each page is in one group of `docs/content/_data/contents.json`. A group
  without a page does not appear, and a section without a page is plain text in the header.
- **Blocks.** A comment such as `<!-- role: lede -->` names the role of the block below it, and the
  layout places the block. The roles are in [`content/roles.ts`](./content/roles.ts). Guides, start
  pages and tutorials also have the role `step`, which numbers a section.

Five roles have a fixed form:

| Role          | Form                                                                                                                                            |
| ------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| `margin-note` | Stands beside the block above it, and below it on a narrow screen                                                                               |
| `callout`     | Begins with a sentence in bold, which is its title                                                                                              |
| `recovery`    | One paragraph with `**Message:**`, `**Cause:**` and `**Fix:**`                                                                                  |
| `tree`        | A list of files. `` `main.ts`: Yours `` names the owner, which is `Yours`, `Entry added` or `Generated`. The text below the list is the caption |
| `next`        | A list in which each entry begins with a link to a page                                                                                         |

An error stops the build and names the file and the line.

## Markdown copies and the reference

The build writes files for coding agents beside the HTML:

| File         | Content                                                                         |
| ------------ | ------------------------------------------------------------------------------- |
| `index.md`   | The Markdown copy of a page, in the folder of its `index.html`                  |
| `llms.txt`   | The pages by task, then the modules of the packages and the commands of the CLI |
| `pages.json` | The list of pages in the form of the tool `list_docs` of the MCP server         |

The build compares each copy with its HTML. A heading, a code block, a link or a name in code that
only one of them has stops the build.

The reference has one page for each exported module and one for each command. It comes from
`deno doc` and from the command definitions of the CLI, so correct a text in the JSDoc comment or in
the command. Its pages have a Markdown copy and no HTML yet. A page in `docs/content/` with the same
address replaces the generated one.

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
`assets/fonts.css` loads the fonts that the theme names from `static/fonts/`.

## How the build works

1. `content/` reads the front matter, replaces the tokens and resolves the links. `content/site.ts`
   lists the passes in their order. A new pass is a function in that list and needs no change to a
   page.
2. Vite and Nitro build the app. `components/layout.tsx` places the blocks between the header, the
   contents list and the footer of `components/frame.tsx`. `tasks/styles.ts` leaves out the styles
   of the other themes and the values that no rule reads.
3. `tasks/build.ts` starts the built server, requests every page and saves the responses in `dist/`.
   A page that loads more than the limits in `tasks/page-weight.ts` stops the build.
4. `tasks/agent-files.ts` writes the Markdown copies, `llms.txt` and `pages.json`.

The scripts in `client/` open the menu, switch the theme, copy code and mark the section that the
reader sees. Without them, the menu and "On this page" are links to the same lists on the page.

`deno task verify` needs no browser. The browser tests build the site themselves. Run them in
`tools/fresh-ui-browser`:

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
