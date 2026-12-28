# Fresh UI documentation

`deno task --cwd docs/site build` enumerates every `registry:component` and `registry:block` in
`packages/fresh-ui/registry.json`. It generates a page and Markdown twin for each item, plus the
static `/create/` builder. No page list needs updating when a registry component arrives.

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
against MCP's imported `DOC_CONTENT_BUDGET` (12,288 bytes). The generated catalog and bundles are
build artifacts, not a second maintained component inventory. Tests include changed-input and
added-component controls.

## Theme builder

`/create/` shows the Acme shop as a real app and lets a visitor press its parts to change them. The
app has six screens (`screens/`): overview, orders, one order, analytics, fifteen tasks of a shop,
and an open command palette. `shop_test.ts` and `analytics_test.ts` check that the numbers on them
agree. The screens compose copy-mode registry components through `@app/components/ui/` and the
`SidebarToggle` island; `preview.css` adds only layout glue with `--ns-*` tokens.

The page draws its whole window itself, so neither docs site puts its own header, sidebar, script or
stylesheet around it: `layouts/stage.vto` in Lume, and `Article` without `Layout` in the Fresh app.

| Module                                      | Holds                                                                                               |
| ------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| `create/page.ts`, `create/render.tsx`       | The page for both docs sites. The generator draws it once, in its first state                       |
| `create/facts.ts`, `facts-build.ts`         | What the page knows about each theme before a request, and the facts that load with the list        |
| `create/client.tsx`                         | Takes over the drawn page, opens a shared look, connects the app in the frame                       |
| `create/state.ts`, `look.ts`                | The look with its history and locks, and the way from a change to the app, the code and the address |
| `create/actions.ts`                         | What the controls do                                                                                |
| `create/front.tsx`, `take.tsx`              | The dark front below the app, and the commands                                                      |
| `create/list/`                              | All settings in five groups, and the search. Loads when somebody opens it                           |
| `create/wall/`                              | The wall of themes, and the field for a code, a link or JSON. Loads when somebody opens it          |
| `create/edit/`                              | The editor in the app: marks on its parts, and the window with the choices of one part              |
| `create/app/`                               | Messages between the page and the app                                                               |
| `builder-state.ts`, `preset.ts`, `brand.ts` | History, locks and shuffle; theme codes, links and JSON; the theme function with its contrast check |

Every choice is a native radio group, so the keyboard needs no widgets of our own.

- **Parts.** `create/edit/parts.ts` lists the parts of the app that a visitor can press, the
  selector of each one and the settings that change it. The first setting opens. A part on another
  screen opens that screen. The samples in the window are real components, drawn with the current
  look.
- **Rows.** `create/list/rows.ts` lists the settings of each group with the words that find them. A
  row shows its value and a button that goes back to the theme.
- **Gray, tint and page.** These rows hold the settings `gray`, `tint` and `ground` of the theme
  code. The slider writes a gray of its own as `hue-0` to `hue-359`. The pictures of the choices
  come from `deriveSurfaceColors`, the function that also computes the theme (`surface-samples.ts`).
  For each theme the catalog also holds the choices that come closest to the grays of that theme. A
  lock needs them, because a theme has no such setting of its own.
- **Shape.** Corners, density, shadows, borders and lines work in the same way (`shape-samples.ts`).
- **Locks and shuffle.** Shuffle draws a theme, a main color and icons at random, and often a gray,
  a tint, a page, fonts and a shape with them. A locked setting keeps the value that it shows, also
  when that value came from the theme or follows from the main color. This holds for a theme from
  the wall, shuffle, a theme id and an earlier `ns1_` code. A full theme code replaces everything.
- **Colors that cannot be read.** `readColor` reads a color before it becomes a setting, so a
  setting always holds a hex value. Text that is not a color stays in its field with a message, and
  the look, the code and the history do not change.
- **Undo.** The history holds the theme and its settings. Moves of a color picker and of a slider
  are one step. Light or dark, the screen and the width belong to the app. They have no step, and a
  shared link leaves them out.
- **Contrast.** The last row of "Color" measures the registered pairs of colors: text, focus ring
  and fills. It says how many of them have enough contrast, and lists the pairs with their minimum.
  `brand_test.ts` runs the same check for every theme.
- **Files ahead of their use.** When the page is quiet, or when a visitor comes near the front,
  `create/ahead.ts` loads the scripts of the first change into the page and into the app, in one
  trip. The build writes their names on the script of the page. The next Shuffle is chosen and
  calculated before the press, and the theme of an arrow loads when the pointer or the focus gets
  there. A visitor who saves data gets each file with the change that needs it.
- **One moment.** A new theme, Shuffle, Undo, Redo and a look that somebody opens change the front
  and the app together. When the app needs longer than 300 ms, the front goes ahead, and its name
  stays quiet (`aria-busy`) until the app follows. After 20 seconds a message offers to load the page
  again. A page that opens with a link does the same after 2.5 seconds, because its app stays empty
  until then. A control for one value answers at once. Light or dark of the page never waits for a
  theme.
- **Files that the server refuses.** `lazy` in `create/load.ts` asks a second time, and after a
  failure the next use asks again. A part that does not come at all says so and offers another try.

One theme code holds the theme, the colors, the fonts, the shape, the forms, the charts and the
icons, so every command on the page has one argument. `src/tokens/theme/theme-code.ts` of Fresh UI
defines its format for the builder and the CLI. `preset.ts` loads before the first own setting, and
the CLI's codec of the earlier `ns1_` codes only for such a code.

The app loads the fonts of the chosen theme from `docs/site/assets/fonts/themes/`, with the weights
that a generated app imports, and sends no request to a font provider. `theme-fonts.ts` downloads
the files and writes one stylesheet per theme; run it after `registry/theme/fonts.json` changes. A
test compares the two. Native desktop and MCP host actions are represented by explicit browser
examples, with their host boundary documented.

A color or a shape of one's own runs `generateBrandTheme`, the function behind `netscript ui:theme`,
so the app shows the block that the command writes. `brand.ts` holds it together with Color.js,
about 160 KB of JavaScript (68 KB compressed), and loads before the first own setting. The function
reads the stylesheet that an app starts with, so the build also publishes each preset as
`presets/<id>.source.txt`, before the site compiles it. The page sends the accepted block to the
app, so the two cannot differ. It accepts every opaque color that is written as a value, so no
`var()`, `calc()` or `color-mix()`. Where the color has too little contrast, the function takes the
closest shade that passes, and the list says so. If the function does not load, the theme applies
without these settings, and the code keeps them.

The commands run the CLI with `deno run`: the newest version on the stable site, and the exact
version of the preview release on the others.

The iframe receives `ns-builder-state` messages. A theme, a color, and light or dark change only
stylesheets; a screen or an icon set renders again. It reports `ns-preview-ready`,
`ns-preview-failed` (the page tells the visitor), `ns-preview-drawn`, `ns-preview-screen`
(navigation in the app) and `ns-doc-preview-size` (component reference pages grow to their content).
`create/app/messages.ts` has the messages of the editor.

The preview document isolates component CSS from the docs shell. All theme and component assets are
static; publishing the built directory requires no application server.

### Pictures of the themes

The wall shows each theme as the real app, in light and dark, for a wide window and a phone. Run
this after the look of a theme or of the first screen changes, with the address of a running docs
site:

```sh
node tools/fresh-ui-browser/capture-themes.mjs http://127.0.0.1:4179/netscript/ [theme ...]
```

`check:fresh-ui` fails when a registered theme is missing on the page or has no picture.

## Payload policy

`payload-budgets.ts` keeps the component CSS ceiling and the builder ceilings together. The site
build's `check:fresh-ui` measures each step of the page with its static import closure, including
shared chunks: what the page loads by itself, what the first use of the app adds (the icon sets and
the default screen), what loads when the page is quiet, and then the window with the choices, the
list of settings and the wall of themes. Each has its own ceiling. The check also compares the
preview page with the screen that the build rendered, and limits the size of this HTML and of the
compact preset metadata. Gzip is measured per response. The test "the first screen loads only what
it shows" measures the same steps in the browser. The full documentation catalog, the preset codec
and component examples must remain absent from the first requests. Budget negative controls fail raw
and gzip independently.

`presets.json` contains only what the app in the frame needs to show a theme: its id, component
style, language, flavor, density and charts. `catalog.json` remains available for the reference
census, without a runtime dependency. Native Deno code splitting generates one lazy module per Acme
screen and per component example. All chunks and CSS are static deployment assets. Adding a
component needs its registry entry and an example, not a maintained preview inventory.

## Add a setting

1. Add the setting to the theme code in `src/tokens/theme/theme-code.ts` of Fresh UI, with the CLI
   commands that write it.
2. Add its row to `create/list/rows.ts`, with its choices in `create/list/choices.tsx`. If it
   changes one part of the app, set `inApp` and add it to `create/edit/parts.ts` instead. Add it to
   shuffle in `builder-shuffle.ts`. `create/create_test.ts` fails for a setting without a row, and
   for a part without its values.
3. Let the app draw it, so that the page shows what the commands write.

The preset names its component style. The preview loads the same stylesheets that `ui:apply` adds to
the app. Bloom, Brutal, Cupertino, Fluent, Liquid, Tactile and Tonal each have their own style.
Other presets use the shared Utility rules. A code with an unknown setting or value fails with a
message. The builder never drops a part of it.
