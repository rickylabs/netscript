---
layout: layouts/base.vto
title: Theme your app
description: How the Studio Utility theme reaches every page, how to switch or tune a preset, and how a new page inherits the app chrome and theme.
templateEngine: [vento, md]
order: 104
---

# Theme your app

A scaffolded Fresh app has one theme and one chrome, and every page gets both. New apps start on
Studio Utility: ink on neutral gray, sharp corners, hairline rules, and compact density.

Paths are relative to the Fresh app, such as `apps/dashboard/`. In a workspace with several apps,
add `--app <name>` to the `ui:*` and `tokens` commands. For routes, islands, and registry
components, see [Customize Fresh UI](/web-layer/how-to/customize-fresh-ui/).

## How the theme reaches every page

Generated files hold the values, and the app shell stamps the selected preset on `<html>`.

```tree
apps/dashboard/
├── client.ts                     # [owned] imports assets/styles.css on every route
├── navigation.ts                 # [owned] top-bar links and chrome opt-outs
├── tokens.config.json            # [owned] the selected preset
├── tokens/semantic.tokens.json   # [owned] your alias overrides
├── lib/theme.ts                  # [owned] reads theme-preset.json and fonts.json
├── assets/
│   ├── styles.css                # [owned] Tailwind, tokens, component CSS
│   ├── tokens.css                # [generated] the --ns-* tokens, light and dark
│   ├── theme-bridge.css          # [generated] Tailwind utilities such as bg-ns-surface
│   ├── theme-preset.json         # [generated] the preset's language, density, and flavor
│   ├── fonts.json                # [generated] font stylesheet URLs
│   └── tokens.json               # [generated] the token catalog behind /design/tokens
└── routes/
    ├── _app.tsx                  # [owned] stamps the theme on <html>
    └── _layout.tsx               # [owned] the app chrome
```

1. `client.ts` imports `assets/styles.css`, so every route loads the tokens, the Tailwind
   utilities, and the component CSS.
2. `routes/_app.tsx` wraps every page. It reads `assets/theme-preset.json` through `lib/theme.ts`,
   stamps the attributes below on `<html>`, and links the stylesheets of the fonts. The addresses
   are in `fontImports` of `theme-preset.json` when you chose own fonts, otherwise in `fonts.json`.
3. `assets/tokens.css` selects on those attributes, so one stamp restyles the whole app.
4. A script in `<head>` sets `data-scheme` before first paint, from `ns-theme` in `localStorage` or
   else the OS preference. `ThemeToggle` flips `data-scheme` and writes `ns-theme`, keeping the
   language.

| Attribute | Value |
| --- | --- |
| `data-theme` | The design language, such as `studio`. |
| `data-flavor` | The Studio flavor, such as `utility`. Absent for other languages. |
| `data-density` | `compact` or `comfortable`. The preset fixes it. |
| `data-scheme` | `light` or `dark`. |

> [!WARNING]
> There is no per-page theme. `tokens.css` holds only the configured preset plus NS One
> compatibility, so `data-theme` or token values on a page wrapper restyle at most that subtree, and
> no other page follows. There is no `data-ns-theme` attribute or `assets/themes/` folder. Change
> the preset or the tokens instead.

## Pick a preset

A preset sets a design language: type, colors, shape, and density. NetScript ships 24, and the
[design system](/design-system/) shows each one.

| Group | Preset ids |
| --- | --- |
| Studio themes | `studio-utility` (default), `studio-cloud`, `studio-workshop`, `studio-playful`, `studio-ledger`, `studio-atelier`, `studio-signal` |
| More styles | `ledger`, `signal`, `glass`, `tonal`, `fluent`, `brutal`, `filigrane`, `pixel`, `tactile`, `bloom`, `cupertino`, `liquid`, `terminal` |
| Platform themes and NS One | `macos-27`, `apple-classic`, `fluent-2-web`, `ns-one` |

Switch the whole app with `ui:apply`:

```sh
netscript ui:apply --preset studio-cloud
```

The command rebuilds the generated files, records the preset in `tokens.config.json`, and installs
the theme's `DESIGN.md` and `SKILL.md` under `.agents/skills/fresh-ui-theme-<preset-id>/`. It keeps
your `tokens/semantic.tokens.json` and leaves your components as they are. An unknown preset fails
before any file changes.

`--preset` accepts four forms:

| Form | Example |
| --- | --- |
| A preset id | `studio-cloud` |
| A [theme code](#use-a-theme-code): a preset with your colors and icon set | `ns2_studio-cloud.primary-0f7a5a.icons-sharp` |
| A share link: an HTTPS URL with a `?preset=` code, decoded locally | `https://example.com/?preset=ns2_studio-cloud` |
| An HTTPS URL to preset JSON or to a `registry:theme` item | `https://example.com/themes/acme.json` |

A new app takes the same flag:

```sh
netscript init my-app --preset studio-cloud
```

To compare presets first, run `netscript tokens build --previews`, start the app in development,
and open `/design/tokens?preset=<id>`.

> [!NOTE]
> Switch presets with `ui:apply`, not `ui:add theme-<id>`. The second command copies the theme's
> files but leaves `tokens.config.json` on the old preset, so the next `tokens build` restores it.

## Set your brand color

`ui:theme` sets one color, and buttons, tints, borders, the focus ring, and charts follow from it:

```sh
netscript ui:theme --primary "#0f7a5a"
```

Buttons keep the color in light mode. Where it has too little contrast, for example as link text,
the command takes the closest shade that passes the WCAG AA check and lists it. Dark mode makes a
color lighter that is hard to see on a dark page. Pass `--primary-dark <color>` to set that color
yourself. `--gray` sets the hue of the grays, `--tint` how strong that hue is, and `--ground` how
light the page and the cards are. All three apply in light and dark mode.

The first series of a chart and the shades of a heat map take your color. With a gray, the heat map
keeps the first other series that has a hue. If another series looks too much like your color, it
gets the color that the first one had before, or another shade.

Use `--sidebar` and `--topbar` to set the colors of `SidebarShell` navigation and its top bar.
`--errors` changes the color of error messages, invalid fields and delete buttons. The CLI warns
when a custom brand color resembles the error color.

`--scheme` sets the start mode in `assets/theme-preset.json`. With JavaScript, saved preferences
override the start mode. A visitor who selects the system setting follows the device on every visit.

Use these flags to change shape and spacing.

```sh
netscript ui:theme --corners large --button-corners round --density airy --shadows offset --borders thick --lines ink
```

`--corners` sets how round all parts are. `--card-corners`, `--button-corners` and `--field-corners`
change one of them. `--radius` is the earlier name of `--corners`. `--density` sets the height of
controls and the space in and between parts. `--shadows` sets the shadows of cards, controls and
menus. `--borders` sets the width of borders, and `--lines` how strong the borders of cards and the
lines in tables are. The borders of fields stay visible with every value.

The command keeps the settings of earlier runs and records them in `components.json`. `--reset`
drops them. If an earlier version without this record set the color, pass all your settings once more.

## Choose component forms

A form changes how one group of components looks. For example, give buttons a raised lower
edge and progress bars a measuring scale. In the [theme builder](/create/), open **Components**
and choose **Buttons** and **Progress**. To make the same changes in your app, run

```sh
netscript ui:theme --buttons lip --meters ruler
```

On an unchanged Studio Utility app, `netscript ui:preset read` now prints
`ns2_studio-utility.buttons-lip.meters-ruler`. You can use the same names and values in theme JSON.

You can set charts and component forms together. For example, run
`netscript ui:theme --chart time=bars --buttons lip` to show time series as bars and give buttons a
raised edge. Changing the chart later keeps your button choice.

| Flag | Forms |
| --- | --- |
| `--buttons` | `line`, `raised`, `soft`, `lip`, `outline`, `cell`, `under`, `keys` |
| `--fields` | `box`, `raised`, `sunk`, `inside`, `rows`, `under`, `notch` |
| `--checks` | `box`, `tint`, `inset`, `round`, `cross`, `pen`, `bracket` |
| `--switches` | `pill`, `square`, `rocker`, `check`, `segment`, `hair`, `lamp` |
| `--choices` | `rows`, `cards`, `joined`, `tiles`, `table`, `words`, `invert` |
| `--tabs` | `box`, `line`, `folder`, `pills`, `cells`, `words`, `keys` |
| `--badges` | `soft`, `outline`, `dot`, `tag`, `icon`, `bar`, `italic`, `bracket` |
| `--menus` | `ink`, `inset`, `band`, `tiles`, `sheet`, `index`, `caret` |
| `--dialogs` | `plain`, `footer`, `band`, `center`, `split`, `page`, `frame` |
| `--messages` | `dark`, `card`, `block`, `tint`, `bar`, `rule`, `log` |
| `--paging` | `plain`, `boxes`, `joined`, `round`, `field`, `folio`, `keys` |
| `--meters` | `thin`, `round`, `thick`, `fat`, `ruler`, `hair`, `blocks` |
| `--steps` | `bars`, `circles`, `arrows`, `pips`, `cells`, `numerals`, `marks` |
| `--dates` | `squares`, `range`, `grid`, `rounds`, `load`, `type`, `bars` |
| `--avatars` | `plain`, `round`, `solid`, `tone`, `serif`, `none` |
| `--empty` | `text`, `stack`, `dashed`, `disc`, `rows`, `line`, `prompt` |
| `--focus` | `offset`, `ring`, `edge`, `halo`, `inset`, `line`, `dash` |

The CLI writes just the forms you chose to `assets/styles.css`, before your own styles. It records
your choices in `components.json` and in the `forms` object in `assets/theme-preset.json`.
`netscript tokens build` keeps them. `netscript ui:theme --reset` removes all your theme settings,
including forms. To clear one choice, reset its row in the builder and apply the new theme code.

New apps set an attribute such as `data-form-buttons="lip"` on `<html>`. If you maintain an older
app, expose `preset.forms` in `lib/theme.ts` and set `data-form-<name>` for each entry on `<html>`
in `routes/_app.tsx`. A closer wrapper takes precedence. For example, wrap a toolbar in
`<div data-form-buttons="">` to keep the preset's buttons there. Browsers without CSS `@scope`
keep the preset's styles.

## Choose fonts

Four flags of `ui:theme` choose fonts from a catalog:

| Flag | Sets the font of |
| --- | --- |
| `--body` | Text, menus and forms. Headings, labels and numbers follow where the theme has the same font for them. |
| `--heading` | Page titles and, in most themes, large figures |
| `--label-font` | Field labels, badges and small titles. In some themes, buttons keep the text font. |
| `--number-font` | Numbers in charts and numeric columns of data tables |

```sh
netscript ui:theme --body figtree --heading newsreader --number-font geist-mono
```

An unknown id prints the ids that the flag takes. `--body` takes only fonts with a bold weight,
because text needs one. A weight of the theme that a font does not have becomes the closest one it
has. Code keeps the monospace font of the theme.

The command writes the fonts into `assets/tokens.css`, and the addresses of their stylesheets into
`assets/theme-preset.json`. The browser of each visitor then loads the stylesheets and the fonts from
Google Fonts. In an older app, the command tells you how to update `lib/theme.ts` and, if present,
`routes/(design)/design/(_shared)/theme.ts` to load the chosen fonts.

To serve a font from your own app, or to take one outside the catalog, put the file in `static/` and
declare it in `assets/styles.css`:

```css
@font-face {
  font-family: 'Acme Sans';
  src: url('/fonts/acme-sans.woff2') format('woff2');
  font-weight: 300 800;
  font-display: swap;
}
```

Then pass the family to `--font`. It sets the font of text, headings, labels and large figures:

```sh
netscript ui:theme --font "Acme Sans"
```

## Use a theme code

A theme code is one word for a whole look: a preset and the settings that differ from it. The
[theme builder](/create/) makes a code while you choose. `ui:preset read` prints the code of an app:

```sh
netscript ui:preset read
```

```text
ns2_studio-cloud.primary-0f7a5a.icons-sharp
```

A new app and an existing app take the same code:

```sh
netscript init my-app --preset ns2_studio-cloud.primary-0f7a5a.icons-sharp
netscript ui:apply --preset ns2_studio-cloud.primary-0f7a5a.icons-sharp
```

| Setting | Value | Without it |
| --- | --- | --- |
| `primary` | Brand color, six hex digits without `#` | The color of the preset |
| `primary-dark` | Brand color in dark mode, six hex digits without `#` | `primary`, made lighter where it is hard to see |
| `gray` | `neutral`, `slate`, `zinc`, `stone`, `sand`, `mauve`, `olive`, `mist`, `rose`, or `hue-0` to `hue-359` | The neutral gray of the preset |
| `tint` | `low`, `medium`, or `high` | `medium` |
| `ground` | `white`, `soft`, `tinted`, `paper`, or `deep` | The page and card lightness of the preset |
| `sidebar` | `page`, `light`, `dark`, or `brand` | The sidebar of the preset |
| `topbar` | `page`, `light`, `dark`, or `brand` | The top bar of the preset |
| `scheme` | `device`, `light`, or `dark`, for a visitor who has not chosen a mode | `device` |
| `errors` | `orange`, `crimson`, or `magenta` | The error color of the preset |
| `body` | Font for text, such as `figtree`. [The other fonts](#choose-fonts) can follow it. | The font of the preset |
| `heading` | Font for page titles, such as `newsreader` | `body` where the preset has one font for both, otherwise the font of the preset |
| `label-font` | Font for labels, such as `space-mono` | The same rule as `heading` |
| `number-font` | Font for numbers in tables and charts, such as `geist-mono` | The same rule as `heading` |
| `corners` | `sharp`, `small`, `medium`, `large`, or `round` | The corners of the preset |
| `card-corners` | `sharp`, `small`, `medium`, `large`, or `round` | `corners`, otherwise the corners of the preset |
| `button-corners` | `sharp`, `small`, `medium`, `large`, or `round` | `corners`, otherwise the corners of the preset |
| `field-corners` | `sharp`, `small`, `medium`, `large`, or `round` | `corners`, otherwise the corners of the preset |
| `density` | `dense`, `compact`, `comfortable`, `chunky`, or `airy` | The density of the preset |
| `shadows` | `none`, `menus`, `soft`, `float`, `deep`, `offset`, or `block` | The shadows of the preset |
| `borders` | `thin`, `medium`, or `thick` | The border width of the preset |
| `lines` | `quiet`, `clear`, or `ink` | The lines of the preset |
| [Component forms](#choose-component-forms), such as `buttons` and `meters` | One form per group | The style of the preset |
| `icons` | `lucide`, `sharp`, `geometric`, or `minimal` | `lucide` |

The settings can have any order. An unknown preset, setting, or value fails before any file changes,
and the message lists what you can use.

A code replaces the brand settings of the app. A preset id keeps them, and the command calculates
their shades again for the new preset. It can do this for settings with a record in `components.json`.
If `ui:apply` stops because there is no record, run `netscript ui:theme` with your settings first.

A code does not hold a custom `--font` stack. `ui:preset read` names it when the app has one, and
prints an older `radius` entry in `components.json` as `corners`.

The icon set is recorded in `components.json`. To draw it, wrap your layout in
[`IconProvider`](/reference/fresh-ui/#icon-primitive).

`netscript ui:preset url <code>` prints a link that opens a code in the theme builder, and
`ui:preset decode <code>` prints its choices as JSON. Codes that start with `ns1_` still work.

## Edit a theme as JSON

In the [theme builder](/create/), choose **Download JSON** to save your theme. Choose **Import**
to open a local file or paste its contents. A document holds a version, a built-in theme ID and
the settings you changed. An empty settings object restores the original theme.

```json
{
  "version": 2,
  "theme": "studio-cloud",
  "settings": {
    "primary": "#0f7a5a",
    "icons": "sharp"
  }
}
```

Run `netscript ui:preset list` to get all the starting documents. Run `netscript ui:preset list --schema`
to get the JSON Schema for your editor. The following commands start from Studio Cloud, preview the edits and apply them to your app.

```sh
netscript ui:preset build studio-cloud --settings '{"primary":"#0f7a5a","icons":"sharp"}' > theme.json
netscript ui:preset build theme.json --preview
netscript ui:preset build theme.json --code
netscript ui:apply --preset theme.json
```

The preview link opens the JSON in your browser. The browser keeps the document in the URL
fragment and reads local files without uploading them. Anyone with the link can see the choices.
If the link also has a `?preset=` code, the JSON in `#theme=` takes precedence.
To edit an existing code, use it in place of `studio-cloud`. Overrides keep the other settings.
Remove a setting from the file to inherit it from the theme.

With MCP, call `list_themes` and pass one of the returned documents as `base` to `build_theme`.
Set `settings` to the overrides you want. The result includes the edited `document`, its
`code` and a `previewUrl`. The tools leave files in your project unchanged.

## Fine-tune a preset

An override reassigns a semantic role to another token of the same type. Create
`tokens/semantic.tokens.json` with `{ "semantic": {} }`. If the app has a `tokens.config.json`, which
`ui:apply` and `init --preset` write, add `"override": "tokens/semantic.tokens.json"` to it, because
`tokens build` ignores an override the config does not name. `ui:apply` keeps that key when you
switch presets. An app without a `tokens.config.json` needs nothing more: `tokens build` finds the
file.

`netscript tokens init` is not the way in after `ui:apply`. It refuses to run without `--force`,
which replaces `tokens/source/` and resets the override file.

Edit the override file. This example gives Studio Utility a blue primary, with text that reads at
4.5:1 or better in both schemes, and pill-shaped controls. `radius-control` shapes buttons, progress
bars, and other controls, and Studio Utility sets it to 0:

```json
{
  "semantic": {
    "primary": { "$type": "color", "$value": "{semantic.blue-11}" },
    "primary-fg": { "$type": "color", "$value": "{semantic.gray-1}" },
    "primary-hover": { "$type": "color", "$value": "{semantic.blue-12}" },
    "primary-stroke": { "$type": "color", "$value": "{semantic.blue-12}" },
    "radius-control": { "$type": "dimension", "$value": "{semantic.radius-full}" }
  }
}
```

Then run `netscript tokens build`. An override can only alias an existing semantic role. A raw value
such as `#0057ff`, an unknown role, or a changed type fails before any file is replaced. One
override covers light and dark, because ramp steps resolve per scheme. The build does not check
contrast, so check text on `primary` in both schemes yourself. Each preset shapes through its own
roles: in Studio Utility, `radius-md` and `radius-lg` follow roles that are already 0. Every build
replaces the generated files, so keep edits in the override file. The
[`tokens` reference](/reference/cli/commands/#tokens-fresh-application-design-tokens) has the
details.

## Registry theme items

The Fresh UI registry publishes each preset as a `registry:theme` item named `theme-<preset-id>`,
such as `theme-studio-utility`. An item carries the six theme files in `assets/` and that theme's
`DESIGN.md` and `SKILL.md`, which `ui:apply` and `ui:add` place under
`.agents/skills/fresh-ui-theme-<preset-id>/`. `netscript ui:list` shows the items, and
`netscript init` copies the `theme-studio-utility` files into a new app.

Your own registry can publish `registry:theme` and `registry:base` items, and
`ui:apply --preset <url>` applies one. The [`ui:*` reference](/reference/cli/commands/#ui-fresh-ui-registry)
lists the registry commands.

## Add a page that inherits the chrome and theme

```sh
netscript ui:add page status
```

The command writes `routes/status/index.tsx`, registers a typed route in `router.ts`, and links the
page in `navigation.ts`. The generated layout holds the page's own content and no theme or frame
code:

```tsx
// routes/status/index.tsx
export const statusPage = definePage()
  .withRoute(appRoutes['status'])
  .withMeta(() => ({ title: 'Status' }))
  .withLayer('status', StatusContent, () => ({}))
  .withLayout((slots) => (
    <main class='ns-shell ns-section ns-stack ns-stack--lg'>
      <PageHeader>
        <PageHeader.Main>
          <PageHeader.Intro>
            <h1>Status</h1>
          </PageHeader.Intro>
        </PageHeader.Main>
      </PageHeader>
      {slots.status()}
    </main>
  ))
  .build();
```

Fresh applies the shell and the layout to every page under `routes/`, so a hand-written page gets
the same result:

| Source | What the page inherits |
| --- | --- |
| `routes/_app.tsx` | The `<html>` shell: theme attributes, fonts, the scheme script, and the skip link. |
| `assets/styles.css` through `client.ts` | The tokens, Tailwind utilities, and component CSS. |
| `routes/_layout.tsx` | The top bar: brand, the `appNavigation` links, and `ThemeToggle`. |

The links in the top bar are the `appNavigation` list in `navigation.ts`. `ui:add page` links
one-segment pages for you. Pass `--nav` (or `--nav "Daily reports"` to set the label) to link a nested
page such as `reports/daily`, or `--no-nav` to skip the link. `netscript ui:remove page <path>`
removes the page, its route registration, and its link; add `--dry-run` to preview.

A page that needs its own frame, such as a sign-in screen, adds its route prefix to
`chromelessRoutePrefixes` in `navigation.ts`. The `/design` showcase does this: it renders its own
sidebar layout.

Keep the page to its own content:

- Give it one `<main>`, then a `PageHeader` with one `<h1>`, then sections built from
  `@app/components/ui/mod.ts`.
- Lay out with `ns-shell`, `ns-section`, `ns-stack`, and `ns-cluster`, or with Tailwind utilities
  such as `bg-ns-surface`, `text-ns-muted-fg`, and `p-ns-4`.
- Use no hex colors or pixel values. A literal does not follow the preset or the dark scheme.
- Never copy a header, navigation, or `ThemeToggle` into a page. Duplicated chrome drifts and breaks
  client navigation. Edit `navigation.ts` or `_layout.tsx` instead.

## Sandboxed guest tokens and MCP Apps styles

Every Style Dictionary token build also derives standalone outputs for sandboxed guest iframes and
MCP Apps (`io.modelcontextprotocol/ui`) from the same DTCG and Figma token graph:

- `guest-tokens.css` (`netscript/guest-css`) emits curated `--ns-*` semantic variables for `:root`
  (light) and `[data-scheme='dark'], [data-theme='dark']` (dark) with standalone sRGB hex fallbacks
  and `@supports` `oklch` / `color-mix` progressive enhancement — zero dangling `var(--ns-*)`
  references so isolated `srcdoc` widgets inherit the active theme without loading host stylesheets.
- `mcp-ui-styles.json` (`netscript/mcp-ui-styles`) maps semantic roles to all 76 standard
  `McpUiStyleVariableKey` variables across both `light` and `dark` schemes for every shipped preset.

Request guest artifacts on app builds via `buildTokens({ target: 'app', guestTokens: true })` (or
look up pre-built preset maps at runtime with `resolveMcpUiHostStyles(theme, colorScheme)` from
`@netscript/fresh-ui/tokens`). Because Figma exports and `tokens/semantic.tokens.json` overrides
feed the same build, updating a brand color or radius re-themes the host app, A2UI surfaces, and
sandboxed MCP App frames together.

## Upgrade an older app

See [Upgrade an app to tokens v2](/web-layer/how-to/upgrade-tokens-v2/) to adopt the theme
attributes and migrate earlier component copies.

## Check your work

In development, open `/design/components` and `/design/tokens` to see the components and tokens
under the active preset. Then open the pages you changed, flip `ThemeToggle`, and check light and
dark, including the empty, loading, and error states.

## Next steps

Edit routes, add islands, and install more components in
[Customize Fresh UI](/web-layer/how-to/customize-fresh-ui/). For how the pieces fit, see
[Fresh UI & design](/web-layer/fresh-ui/) and the [`@netscript/fresh-ui` reference](/reference/fresh-ui/).
