---
layout: layouts/base.vto
title: Customize A2UI and MCP Apps in Figma
nav_title: Customize agent UI
description: Adapt a Fresh UI library to your product, export a theme, and verify the same values in an A2UI surface and a sandboxed MCP App.
templateEngine: [vento, md]
order: 106
---

# Customize A2UI and MCP Apps in Figma

Use a canary approval and a traffic-split widget to test a product theme. The approval renders in
the host application. The widget renders in a separate document and receives its colors, type and
shape from the host.

NetScript includes the Figma theme export, URL preset installer, host token build, A2UI renderer and
MCP Apps style bundle. The Figma masters document the intended presentation. Check which slots the registry item in your installed version exposes
before wiring a custom component. See the
[editable walkthrough](https://www.figma.com/design/pGRLnkPPRZJZy74evNcQBr/?node-id=841-11) and
[component library](https://www.figma.com/design/pGRLnkPPRZJZy74evNcQBr/?node-id=827-11527).

## Set up one working frame

1. Duplicate the library into your team's Figma workspace to edit variables and main components. To assemble screens using the published values, enable the library in your design file and place its instances from Assets.
2. On the Figma page **Components · AI**, open the section **A2UI & MCP Apps · RFC 0014**. <!-- copy-ok: middot quotes the fixed Figma page and section names --> <!-- copy-ok: issue-or-rfc quotes the fixed Figma section name -->
   Place a **Tool approval card** instance in an auto-layout frame. Set `state=pending` and
   `risk=high`. Change the operation to one from your product. On a 390 px frame, use
   **Tool approval card / touch**.
3. Set the frame's variable modes together using one row below. Select **Scheme → Light**, duplicate the frame, then switch its twin to **Dark**. Compare the status ink, action label, focus indicator and panel edge.

| Preset | Router and language | Studio flavor | Base gray / accent | Density |
|---|---|---|---|---|
| Studio Utility | A / Theme → Studio | Utility | Neutral / Ink | Compact |
| Studio Cloud | A / Theme → Studio | Cloud | Slate / Blue | Comfortable |
| Tonal | A / Theme → Tonal | Utility | Mauve / Violet | Comfortable |
| Cupertino | B / Theme B → Cupertino | Utility | Slate / Blue | Comfortable |
| Terminal | B / Theme B → Terminal | Utility | Neutral / Lime | Compact |
| Brutal | A / Theme → Brutal | Utility | Sand / Orange | Comfortable |
| Pixel | A / Theme → Pixel | Utility | Sand / Orange | Comfortable |

To change anatomy, use **Swap instance** to select the corresponding family, for example **Terminal/Tool approval card**. Recheck the operation text, state and risk. Modes select the theme's values. The family supplies its structure, such as a terminal pane title or a hard offset shadow.

## Change a role and follow it into the guest

Open the Variables panel and follow **Scheme → destructive/text** through its Light alias. Inspect the Dark alias separately. Follow each chain through Theme set into Theme or Theme B. In your library copy, edit the value at the narrowest scope that should change. A common primitive affects every alias that points to it. Preserve collection names, role names, types, WEB names and alias structure when exporting values.

The high-risk badge uses `--ns-destructive-text` on the host. Inside the guest the corresponding key is `--color-text-danger`. Its quiet fill uses `--ns-destructive-subtle` on the host and `--color-background-danger` in the guest. Measure text against the actual fill. Aim for at least 4.5:1 for regular text and 3:1 for an essential boundary or status indicator. A low-contrast border can decorate a badge whose label and marker communicate its state.

| Change | Figma role | Host CSS role |
|---|---|---|
| Host chrome, viewport and dividing rule | Scheme `surface/surface`, `surface/bg`, `border/subtle` | `--ns-surface`, `--ns-bg`, `--ns-border-subtle` |
| Active stage indicator | Scheme `primary/stroke` | `--ns-primary-stroke` |
| Completed or failed stage | Scheme `success/text`, `destructive/text` | `--ns-success-text`, `--ns-destructive-text` |
| Operation or resource URI | Theme set `font/mono` with bound style, size, line height and tracking | `--ns-font-mono` |
| Card shape and padding | Theme set `radius/card`, Density `space/card/padding` | `--ns-radius-card`, `--ns-card-padding` |

For an app-specific family, duplicate its main set into your library. Keep its variant axes, values and layer names. Swap the nested Badge, Button and Input masters before overriding their copy. Test a long operation, a resolved decision and a live Dark switch. Give each touch action at least 44 × 44 px.

## Export and verify

Run **NetScript token round-trip** in your editable Figma library. Select the preset you customized and download its portable theme JSON. Put the file at a raw HTTPS URL your project can fetch. Pin the URL to an immutable revision for reproducible builds. From the consuming workspace, substitute that URL and your app name.

```sh
netscript ui:apply --app my-app-web --preset "$THEME_URL"
netscript tokens build --app my-app-web
```

The app's assets include `guest-tokens.css` and `mcp-ui-styles.json`. Give `McpAppFrame` your registered `theme` and `colorScheme`. When using imported or overridden tokens, pass the generated JSON object as `customStylesBundle`. The host selects the preset before sending the scheme as `hostContext.theme` and the concrete CSS values as `hostContext.styles.variables`.

The guest must apply these variables to its own document at initialization and on `ui/notifications/host-context-changed`. Its iframe has its own styles. For example, a guest can style its allocation panel with the following CSS.

```css
.traffic-split {
  background: var(--color-background-primary);
  color: var(--color-text-primary);
  font-family: var(--font-sans);
  border: var(--border-width-regular) solid var(--color-border-primary);
  border-radius: var(--border-radius-lg);
}

.traffic-split [data-part="failure"] {
  background: var(--color-background-danger);
  color: var(--color-text-danger);
}
```

Switch the host to Dark while the guest is open. Compare the guest's computed background and
foreground with the preset's `dark` entry in the generated bundle. Check that the draft allocation
and input focus survive. If the host changes but the widget stays light, inspect the selected preset,
the bundle passed at mount and the guest's context-change handler. See
[Theme your app](/web-layer/how-to/theme-your-app/) and
[A2UI and the MCP App host](/ai/a2ui/).

## Guest CSS variable reference

The bridge resolves the following 76 keys to standalone values. Font families gain CSS fallbacks and font styles become numeric weights. The Figma-backed presets build the shadow keys from the active color, offsets and blur. NS One uses its compatibility values.


### Colors

| Guest CSS variable | NetScript source | Figma variable or derivation |
|---|---|---|
| `--color-background-primary` | `--ns-bg` | `Scheme/surface/bg` |
| `--color-background-secondary` | `--ns-surface` | `Scheme/surface/surface` |
| `--color-background-tertiary` | `--ns-surface-raised` | `Scheme/surface/raised` |
| `--color-background-inverse` | `--ns-inverse` | `Scheme/surface/inverse` |
| `--color-background-ghost` | CSS literal | Protocol constant transparent |
| `--color-background-info` | `--ns-info-subtle` | `Scheme/info/subtle` |
| `--color-background-danger` | `--ns-destructive-subtle` | `Scheme/destructive/subtle` |
| `--color-background-success` | `--ns-success-subtle` | `Scheme/success/subtle` |
| `--color-background-warning` | `--ns-warning-subtle` | `Scheme/warning/subtle` |
| `--color-background-disabled` | `--ns-state-disabled-container` | `Scheme/state/disabled-container` |
| `--color-text-primary` | `--ns-fg` | `Scheme/text/fg` |
| `--color-text-secondary` | `--ns-muted-fg` | `Scheme/text/muted` |
| `--color-text-tertiary` | `--ns-fg-subtle` | `Scheme/text/subtle` |
| `--color-text-inverse` | `--ns-inverse-fg` | `Scheme/text/inverse` |
| `--color-text-ghost` | `--ns-muted-fg` | `Scheme/text/muted` |
| `--color-text-info` | `--ns-info-text` | `Scheme/info/text` |
| `--color-text-danger` | `--ns-destructive-text` | `Scheme/destructive/text` |
| `--color-text-success` | `--ns-success-text` | `Scheme/success/text` |
| `--color-text-warning` | `--ns-warning-text` | `Scheme/warning/text` |
| `--color-text-disabled` | `--ns-state-disabled-fg` | `Scheme/state/disabled-fg` |
| `--color-border-primary` | `--ns-border` | `Scheme/border/default` |
| `--color-border-secondary` | `--ns-border-subtle` | `Scheme/border/subtle` |
| `--color-border-tertiary` | `--ns-border-control` | `Scheme/border/control` |
| `--color-border-inverse` | `--ns-border-strong` | `Scheme/border/strong` |
| `--color-border-ghost` | CSS literal | Protocol constant transparent |
| `--color-border-info` | `--ns-info-border` | `Scheme/info/border` |
| `--color-border-danger` | `--ns-destructive-border` | `Scheme/destructive/border` |
| `--color-border-success` | `--ns-success-border` | `Scheme/success/border` |
| `--color-border-warning` | `--ns-warning-border` | `Scheme/warning/border` |
| `--color-border-disabled` | `--ns-border-subtle` | `Scheme/border/subtle` |
| `--color-ring-primary` | `--ns-ring` | `Scheme/border/ring` |
| `--color-ring-secondary` | `--ns-secondary` | `Scheme/secondary/default` |
| `--color-ring-inverse` | `--ns-inverse` | `Scheme/surface/inverse` |
| `--color-ring-info` | `--ns-info` | `Scheme/info/default` |
| `--color-ring-danger` | `--ns-destructive` | `Scheme/destructive/default` |
| `--color-ring-success` | `--ns-success` | `Scheme/success/default` |
| `--color-ring-warning` | `--ns-warning` | `Scheme/warning/default` |

### Type

| Guest CSS variable | NetScript source | Figma variable or derivation |
|---|---|---|
| `--font-sans` | `--ns-font-sans` | `Theme set/font/sans` |
| `--font-mono` | `--ns-font-mono` | `Theme set/font/mono` |
| `--font-weight-normal` | `--ns-weight-body` | `Theme set/type/body/style` |
| `--font-weight-medium` | `--ns-weight-label` | `Theme set/type/label/style` |
| `--font-weight-semibold` | `--ns-weight-strong` | `Theme set/type/strong/style` |
| `--font-weight-bold` | `--ns-weight-heading` | `Theme set/type/heading/style` with a minimum weight of 700 |
| `--font-text-xs-size` | `--ns-text-xs` | `Theme set/type/caption/size` |
| `--font-text-sm-size` | `--ns-text-sm` | `Theme set/type/small/size` |
| `--font-text-md-size` | `--ns-text-base` | `Theme set/type/body/size` |
| `--font-text-lg-size` | `--ns-text-lg` | `Theme set/type/heading/size` |
| `--font-heading-xs-size` | `--ns-text-sm` | `Theme set/type/small/size` |
| `--font-heading-sm-size` | `--ns-text-base` | `Theme set/type/body/size` |
| `--font-heading-md-size` | `--ns-text-lg` | `Theme set/type/heading/size` |
| `--font-heading-lg-size` | `--ns-text-xl` | `Theme set/type/title/size` |
| `--font-heading-xl-size` | `--ns-text-2xl` | `Theme set/type/display/size` |
| `--font-heading-2xl-size` | `--ns-text-3xl` | `Theme set/type/display/size` |
| `--font-heading-3xl-size` | `--ns-text-4xl` | `Theme set/type/display/size` |
| `--font-text-xs-line-height` | `--ns-leading-snug` | DTCG compatibility literal from tokens/legacy.json |
| `--font-text-sm-line-height` | `--ns-leading-normal` | DTCG compatibility literal from tokens/legacy.json |
| `--font-text-md-line-height` | `--ns-leading-normal` | DTCG compatibility literal from tokens/legacy.json |
| `--font-text-lg-line-height` | `--ns-leading-relaxed` | DTCG compatibility literal from tokens/legacy.json |
| `--font-heading-xs-line-height` | `--ns-leading-snug` | DTCG compatibility literal from tokens/legacy.json |
| `--font-heading-sm-line-height` | `--ns-leading-snug` | DTCG compatibility literal from tokens/legacy.json |
| `--font-heading-md-line-height` | `--ns-leading-snug` | DTCG compatibility literal from tokens/legacy.json |
| `--font-heading-lg-line-height` | `--ns-leading-tight` | DTCG compatibility literal from tokens/legacy.json |
| `--font-heading-xl-line-height` | `--ns-leading-tight` | DTCG compatibility literal from tokens/legacy.json |
| `--font-heading-2xl-line-height` | `--ns-leading-tight` | DTCG compatibility literal from tokens/legacy.json |
| `--font-heading-3xl-line-height` | `--ns-leading-tight` | DTCG compatibility literal from tokens/legacy.json |

### Borders

| Guest CSS variable | NetScript source | Figma variable or derivation |
|---|---|---|
| `--border-radius-xs` | `--ns-radius-checkbox` | `Theme set/radius/checkbox` |
| `--border-radius-sm` | `--ns-radius-sm` | `Theme set/radius/control` |
| `--border-radius-md` | `--ns-radius-md` | `Theme set/radius/input` |
| `--border-radius-lg` | `--ns-radius-lg` | `Theme set/radius/card` |
| `--border-radius-xl` | `--ns-radius-xl` | `Theme set/radius/card` |
| `--border-radius-full` | `--ns-radius-full` | DTCG compatibility literal from tokens/legacy.json |
| `--border-width-regular` | `--ns-border-width` | `Theme set/border/width` |

### Shadows

| Guest CSS variable | NetScript source | Figma variable or derivation |
|---|---|---|
| `--shadow-hairline` | `--ns-shadow-xs` | Theme set `shadow/x`, `shadow/y`, `shadow/blur`, `shadow/{l,d}/color` |
| `--shadow-sm` | `--ns-shadow-sm` | Theme set `shadow/x`, `shadow/y`, `shadow/blur`, `shadow/{l,d}/color` |
| `--shadow-md` | `--ns-shadow-md` | Theme set `shadow/x`, `shadow/y`, `shadow/blur`, `shadow/{l,d}/color` |
| `--shadow-lg` | `--ns-shadow-lg` | Theme set `shadow/x`, `shadow/y`, `shadow/blur`, `shadow/{l,d}/color` |
