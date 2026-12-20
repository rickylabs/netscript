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
- **Blocks.** A comment such as `<!-- role: lede -->` names the role of the block below it. The
  layout places the block.

An error stops the build and names the file and the line.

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
2. Vite and Nitro build the app. `components/layout.tsx` is the only file that defines the layout.
3. `tasks/build.ts` starts the built server, requests every page and saves the responses in `dist/`.
   A page that loads more than the limits in `tasks/page-weight.ts` stops the build.

| Variable             | Effect                                                                                                        |
| -------------------- | ------------------------------------------------------------------------------------------------------------- |
| `DOCS_SITE_BASE_URL` | Address of the site. The default is the address of the preview                                                |
| `DOCS_PREVIEW=1`     | Adds `noindex`, the banner and the list of replaced pages                                                     |
| `DOCS_CHANNEL`       | `stable`, `canary` or `next`, the default                                                                     |
| `DOCS_VERSIONS_FILE` | File with the published versions. Without it, `{{version}}` is the version of the CLI package in the checkout |

[`tools/docs-site/assemble-channels.ts`](../../tools/docs-site/assemble-channels.ts) sets them and
publishes the result with the other docs.
