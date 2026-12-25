# Fresh UI documentation

`deno task --cwd docs/site build` enumerates every `registry:component` and `registry:block`
in `packages/fresh-ui/registry.json`. It generates a page and Markdown twin for each item, plus
the static `/create/` builder. No page list needs updating when a registry component arrives.

`generate.ts` prepares registry template sources in `.llm/tmp/fresh-ui-docs/`, merges their declared
consumer import mappings, runs native `deno doc --json --private`, and bundles actual components
with Preact. `examples.ts` supplies rich examples; other items derive their minimal example from
the documented props. `usage.ts` puts each example into a module with the state, data and imports that
it uses, and formats all modules with one run of `deno fmt`. The live preview compiles the module that
the page shows.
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

`/create/` shows the settings beside a live preview of six Acme screens (`screens/`): overview,
orders, one order, analytics, fifteen tasks of a shop, and an open command palette. `shop_test.ts`
and `analytics_test.ts` check that the numbers on them agree. The screens compose copy-mode registry components through
`@app/components/ui/` and the `SidebarToggle` island; `preview.css` adds only layout glue with
`--ns-*` tokens. On a wide screen the preview is laid out at 1,040 px or more and drawn smaller, so it
shows the desktop layout. Up to 1,100 px the settings follow the preview. A part of the preview
stays visible above them, from the title of the screen on, and a bar at the bottom holds a link to the
settings, undo, the choice of the command and the copy button.

| Module                       | Holds                                                                                              |
| ---------------------------- | -------------------------------------------------------------------------------------------------- |
| `builder-page.ts`            | The HTML of the page, from the catalog. `SETTING_GROUPS` lists the groups and rows of the settings |
| `builder-state.ts`           | History, locks and shuffle. Plain functions without a document                                     |
| `builder-search.ts`          | Finds matching settings and restores the panel when cleared. Loads on the first search             |
| `builder-panel.ts`           | One open group at a time, the search field, the list of all themes and the code field              |
| `builder-narrow.ts`          | The order of the page on a narrow screen, and the part of the preview that stays visible           |
| `builder.ts`                 | Connects the page, the state and the preview                                                       |
| `brand.ts`, `brand-panel.ts` | The check of the colors, and its result in the panel                                               |

Every choice is a native radio group inside a `<details>` row, so the keyboard operates the panel
without custom widgets. Theme cards carry their code, label and values as data attributes, and their
thumbnails read the resolved light and dark colors of the preset from inline `--sw-*` properties, and
the corners, gaps, borders and hard shadow of its cards from `--th-*`. The
default page and the link of a theme therefore need no catalog request.

- **Rows.** A row shows its current value. A button puts a changed setting back to the value of the
  theme, and the header of a group with more settings counts its changes. A new setting needs an entry in
  `SETTING_GROUPS`. `generate_test.ts` fails when a setting of the theme code has no row.
- **Gray, tint and page.** These rows hold the settings `gray`, `tint` and `ground` of the theme
  code. The slider writes a gray of its own as `hue-0` to `hue-359`. The pictures of the choices come
  from `deriveSurfaceColors`, the function that also computes the theme: the generator calls it and
  stores the colors in the catalog (`surface-samples.ts`). For each theme it also stores the choices
  that come closest to the grays of that theme. A lock needs them, because a theme has no such
  setting of its own.
- **Shape.** Corners, density, shadows, borders and lines work in the same way. `shape-samples.ts`
  makes their pictures with the functions that compute the theme, and finds the values that come
  closest to each theme. A row shows the picture of the value in use.
- **Locks and shuffle.** Shuffle draws a theme, a brand color and an icon set at random, and often a
  gray, a tint, a page, fonts and a shape with them. A locked row
  keeps the value that it shows, also when that value came from the theme or follows from the brand
  color. The lock writes it into the code as soon as another theme or brand color would change it.
  This holds for a theme card, shuffle, a theme id and an earlier `ns1_` code. A full theme code
  replaces everything.
- **Invalid colors.** `readColor` reads a color before it becomes a setting, so a setting always
  holds a hex value. Text that is not a color stays in its field with a message, and the look, the
  code and the history do not change.
- **Undo.** The history holds the theme and its settings. Moves of a color picker and of the hue slider
  are one step.
  Light or dark, the screen and the width belong to the preview. They have no step, and a shared link
  leaves them out.
- **Contrast.** "Check the contrast" measures the registered color pairs of the theme: text, focus
  ring and fills. The line then says how many of them have enough contrast, and the table below it
  shows each one with its minimum. The check loads when the reader opens it. `brand_test.ts` runs the
  same check for every theme.
- **Commands.** "Use this theme" holds the command for a new app, the one for an existing app and a
  prompt for a coding agent. The bar copies the one that is chosen there.

One theme code holds the theme, the colors and the icon set, so every command on the page has one
argument. `src/tokens/theme/theme-code.ts` of Fresh UI defines its format for the builder and the CLI.
A code replaces every choice; a theme card or a theme id keeps the other settings. `preset.ts` loads with the
first own setting, and the CLI's codec of the earlier `ns1_` codes only for such a code.

The preview loads the fonts of the chosen theme from `docs/site/assets/fonts/themes/`, with the
weights that a generated app imports, and sends no request to a font provider. `theme-fonts.ts`
downloads the files and writes one stylesheet per theme; run it after `registry/theme/fonts.json`
changes. A test compares the two. Native desktop and MCP host actions are represented by explicit
browser examples, with their host boundary documented.

Every setting of the color group runs `generateBrandTheme`, the function behind `netscript ui:theme`,
so the preview shows the block that the command writes. `brand.ts` holds it together with Color.js,
about 130 KB of JavaScript (57 KB compressed), and loads with the first own setting, together with `brand-panel.ts`, which shows the result
in the panel. The function reads the stylesheet that an app starts with, so the build also publishes each preset as `presets/<id>.source.txt`, before the site compiles
it. The builder sends the accepted block to the preview, so the two cannot differ. It
accepts every opaque color that is written as a value, so no `var()`, `calc()` or `color-mix()`.
Where the color has too little contrast, the function takes the closest shade that passes, and the
panel lists these shades. If the function does not load, the theme applies without these settings,
and the code keeps them. The code holds a color in hex, however it was entered.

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

## Add a setting

1. Add the setting to the theme code in `src/tokens/theme/theme-code.ts` of Fresh UI, with the CLI
   commands that write it.
2. Add its row to `SETTING_GROUPS` and to its group in `builder-page.ts`, with a lock and a button
   that goes back to the theme. Add it to shuffle in `builder-state.ts`.
3. Let the preview draw it, so that the page shows what the commands write.

The preset names its component style. The preview loads the same stylesheets that `ui:apply` adds
to the app. Bloom, Brutal, Cupertino, Fluent, Liquid, Tactile and Tonal each have their own style. Other presets
use the shared Utility rules.
A code with an unknown setting or value fails with a message. The builder never drops a part of it.
