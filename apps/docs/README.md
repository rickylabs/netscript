# Fresh documentation preview

Write articles in [docs/site](../../docs/site/). The preview and the main documentation share that
source, including Vento templates, generated references and examples. The preview adds System
Explorer and the interactive benchmark dashboard.

Run these tasks from this directory.

```bash
deno task dev
deno task build
deno task verify
```

The default mount is `https://rickylabs.github.io/netscript/next/preview/`. Set `DOCS_SITE_BASE_URL`
and `DOCS_CHANNEL` to build another mount. Pages sets `DOCS_PREVIEW=1` so search engines skip the
preview.

The build asks Lume to write a [manifest](../../tools/docs-site/manifest/contract.ts) and its files
in a temporary directory. Fresh captures each article through the built Nitro server. The build
copies assets, Markdown twins and both agent indexes to `dist/`, writes the redirects and indexes
the captured pages with Pagefind. It checks payload budgets before publishing. The temporary
compiler output is disposed when the command finishes. The main site's `_site/` stays in place.

Run `deno task test:manifest` to compare sample articles and check the mounted destinations. The
search checks in `verify` need the browser dependencies from
[tools/fresh-ui-browser](../../tools/fresh-ui-browser/). The browser suite exercises the live site
and the preview at separate addresses.

Export [theme.json](./theme.json) from the Theme Builder. The preview builds registry styles for
each page from that document. Edit article layout and diagrams under [assets](./assets/). The
[dashboard measurements](./content/benchmark-data.json) include detailed per-run metrics. The
benchmark tests compare shared values with the published PostgreSQL 18 tables.

The older Markdown parser and example checker still support the grading tools under
[.llm/tools/docs](../../.llm/tools/docs/). The preview build reads only the compiled corpus.
