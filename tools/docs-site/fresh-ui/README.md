# Fresh UI documentation

`deno task --cwd docs/site build` enumerates every `registry:component` and `registry:block`
in `packages/fresh-ui/registry.json`. It generates a page and Markdown twin for each item, plus
the static `/create/` builder. No page list needs updating when a registry component arrives.

`generate.ts` prepares registry template sources in `.llm/tmp/fresh-ui-docs/`, merges their declared
consumer import mappings, runs native `deno doc --json --private`, and bundles actual components
with Preact. `examples.ts` supplies rich examples; other items derive their minimal example from
the documented props. The same expression is compiled into the live preview and shown as usage.
Required props that cannot be derived fail the build with an actionable error; add a rich example
for those components. `catalog.ts` is the generated-data contract. S3 contracts supply behavior,
keyboard and token roles; implementation props are kept separate from planned design values.

The build calls the freshness checker after rendering. To verify an existing build independently:

```sh
deno task docs:components:check
```

It compares the input digest, registry census, HTML/Markdown presence, and actual UTF-8 page sizes
against MCP's imported `DOC_CONTENT_BUDGET` (12,288 bytes). The generated catalog and bundles are build artifacts, not a
second maintained component inventory. Tests include changed-input and added-component controls.

## Theme builder

`/create/` is a two-pane builder: a sticky control panel beside a large live preview of five
Acme screens (`screens/`: overview, orders, one order, fifteen tasks of a shop, and an open
command palette). `shop_test.ts` checks that the numbers on them agree. The screens compose copy-mode registry components through `@app/components/ui/`
and the `SidebarToggle` island; `preview.css` adds only layout glue with `--ns-*` tokens.

Every control is a native radio group inside an exclusive `<details name>` disclosure, so the panel
is keyboard operable without custom widgets. Theme cards carry their build-time code, label and
facets as data attributes, and their thumbnails read the preset's resolved light and dark colors
from inline `--sw-*` properties. The default page and the link of a theme therefore need no catalog
request. The accent, base gray, radius, density and type pickers select the closest shipped preset
with the chosen value (same design language first, then the most matching facets); the CLI cannot
reproduce arbitrary combinations, so the builder never invents one. The icon picker is live: the
preview renders through `IconProvider`, and a non-default set joins the code. Scheme and screen are preview-only choices; share links
intentionally omit `screen` and `scheme` so a shared URL remains a portable preset.

One theme code holds the theme, the colors and the icon set, so every command on the page has one
argument. `src/tokens/theme/theme-code.ts` of Fresh UI defines its format for the builder and the CLI.
A code replaces every choice; a theme card or a theme id keeps the colors. `preset.ts` loads with the
first own setting, and the CLI's codec of the earlier `ns1_` codes only for such a code.
`COMPONENT_STYLES` is the style
extension seam; Utility is the sole shipped anatomy, and the component style and menu pickers show a
designed "coming with the style" state until real registry styles exist. The
preview loads the fonts of the chosen theme from `docs/site/assets/fonts/themes/`, with the weights
that a generated app imports, and sends no request to a font provider. `theme-fonts.ts` downloads
the files and writes one stylesheet per theme; run it after `registry/theme/fonts.json` changes. A
test compares the two. Native desktop and MCP host actions are represented by explicit
browser examples, with their host boundary documented.

"Your color" runs `generateBrandTheme`, the function behind `netscript ui:theme`, so the preview
shows the block that the command writes. `brand.ts` holds it together with Color.js, about 95 KB of
JavaScript, and loads with the first color, together with `brand-panel.ts`, which shows the result
in the panel. The function reads the stylesheet that an app starts with, so the build also publishes each preset as `presets/<id>.source.txt`, before the site compiles
it. The builder sends the accepted block to the preview, so the two cannot differ. It
accepts every opaque color that is written as a value, so no `var()`, `calc()` or `color-mix()`.
Where the color has too little contrast, the function takes the closest shade that passes, and the
panel lists these shades. If the function does not load, the theme applies without the color. The
code holds the color in hex, however it was entered.

The commands run the CLI with `deno run`, at the newest published version of the docs channel.

The preview iframe receives `ns-builder-state` messages. A theme, a color, and light or dark change
only stylesheets; a screen or an icon set renders again. It reports `ns-preview-ready`,
`ns-preview-failed` (the builder tells the reader), `ns-preview-screen` (in-preview navigation) and
`ns-doc-preview-size` (component reference pages grow to their content). `check:fresh-ui` and `generate_test.ts` fail when a
registered theme, flavor or icon set is missing from the builder; the browser census renders every
preset in light and dark.

The preview document isolates component CSS from the docs shell. All theme and component assets
are static; publishing the built directory requires no application server.

## Payload policy

`payload-budgets.ts` keeps the component CSS ceiling and the builder ceilings together. The site
build's `check:fresh-ui` measures two static import closures, including shared chunks: the builder
with the preview bootstrap, and what the first use of the preview adds (Preact, the icon sets and the
default screen). Each has its own ceiling. The check also compares the preview page with the screen
that the build rendered, and limits the size of this HTML and of the compact preset metadata. Gzip
is measured per response. The browser budget test also counts the docs shell scripts and every actual script request from the iframe.
The docs search palette script loads on the first search, so it is never an initial request.
The full documentation catalog, preset codec and unrelated component examples must remain absent
from initial requests. Budget negative controls fail raw and gzip independently.

`presets.json` contains only preset identity, precomputed codes and displayed token values.
`catalog.json` remains available for the reference census, without a runtime dependency. Native
Deno code splitting generates one lazy module per Acme screen and per component example; the
builder page skips the docs tab and table-of-contents scripts. All chunks and CSS are static
deployment assets. Adding a component needs its registry entry and an example, not a maintained
preview inventory.

## Remaining independent pickers

Only Utility anatomy ships today. Add another style to `COMPONENT_STYLES` with its actual registry
entry and resolver mapping, then replace the "coming with the style" states and add parity tests.
Font family and menu style stay preset-owned until the CLI resolver and the static preview can
reproduce an independent value. Preserve round-trip import validation; never silently discard
unsupported axes.
