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
   stamps the attributes below on `<html>`, and links the font stylesheets from `assets/fonts.json`.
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

`ui:theme` sets one color, and buttons, tints, borders, and the focus ring follow from it:

```sh
netscript ui:theme --primary "#0f7a5a"
```

Buttons keep the color in light mode. Where it has too little contrast, for example as link text,
the command takes the closest shade that passes the WCAG AA check and lists it. Dark mode makes a
color lighter that is hard to see on a dark page. Pass `--primary-dark <color>` to set that color
yourself. `--gray` sets the hue of the grays, `--tint` how strong that hue is, and `--ground` how
light the page and the cards are. All three count for light and dark mode.

Eight flags shape corners, spacing, shadows, borders and lines:

```sh
netscript ui:theme --corners large --button-corners round --density airy --shadows offset --borders thick --lines ink
```

`--corners` sets every corner role (`sharp`, `small`, `medium`, `large`, or `round`). Checkboxes
stay at most `6px` so they do not look like radio buttons, and a top bar gets corners only when it
floats in that preset. `--card-corners`, `--button-corners` and `--field-corners` override one part
and win over `--corners`. `--radius` (`sharp`, `default`, `soft`) stays as an alias of `--corners`
(`sharp`, `medium`, `large`) and cannot be combined with `--corners`. `--density` sets heights,
paddings and gaps (`dense`, `compact`, `comfortable`, `chunky`, or `airy`) and updates `density` in
`assets/theme-preset.json` so `data-density` on `<html>` matches. `--shadows` sets card, control,
menu and floating topbar shadows (`none`, `menus`, `soft`, `float`, `deep`, `offset`, or `block`).
`--borders` sets border width (`thin` 1px, `medium` 1.5px, or `thick` 2px). `--lines` sets the
contrast of card borders and rules (`quiet`, `clear`, or `ink`) while keeping field and checkbox
borders at least 3:1.

Four flags choose fonts: `--body` for text, `--heading` for headings, `--label-font` for labels and
`--number-font` for numbers in tables.

```sh
netscript ui:theme --body figtree --heading newsreader --number-font geist-mono
```

Each flag takes the id of a font in the catalog. An unknown id prints the list. The command writes
the fonts into `assets/tokens.css` and the stylesheets to load into `assets/theme-preset.json`. If a
font does not have a weight of the theme, it takes the closest weight of that font. Code keeps the
monospace font of the theme. For a font outside the catalog, pass its family to `--font` and load
the font yourself. In an app from an earlier version, `lib/theme.ts` can need one more line to load
the fonts. The command then prints this line.

The command keeps the settings of earlier runs and records them in `components.json`. `--reset`
drops them. If an earlier version without this record set the color, pass all your settings once more.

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
| `body` | Font for text, an id of the catalog such as `figtree` | The font of the preset |
| `heading` | Font for headings, such as `newsreader` | The font of the preset |
| `label-font` | Font for labels, such as `space-mono` | The font of the preset |
| `number-font` | Font for numbers in tables, such as `geist-mono` | The font of the preset |
| `corners` | `sharp`, `small`, `medium`, `large`, or `round` | The corners of the preset |
| `card-corners` | `sharp`, `small`, `medium`, `large`, or `round`; wins over `corners` | `corners` or the preset |
| `button-corners` | `sharp`, `small`, `medium`, `large`, or `round`; wins over `corners` | `corners` or the preset |
| `field-corners` | `sharp`, `small`, `medium`, `large`, or `round`; wins over `corners` | `corners` or the preset |
| `density` | `dense`, `compact`, `comfortable`, `chunky`, or `airy` | The density of the preset |
| `shadows` | `none`, `menus`, `soft`, `float`, `deep`, `offset`, or `block` | The shadows of the preset |
| `borders` | `thin`, `medium`, or `thick` | The border width of the preset |
| `lines` | `quiet`, `clear`, or `ink` | The line contrast of the preset |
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
