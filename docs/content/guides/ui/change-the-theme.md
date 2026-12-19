---
type: guide
title: Change the theme
status: shipped
task: Give every page of an app another theme and set a colour on top of it
when: The app needs another look or the colour of a brand
touches:
  - { path: apps/my-app-web/tokens.config.json, ownership: yours }
  - { path: apps/my-app-web/assets/tokens.css, ownership: generated }
  - { path: apps/my-app-web/components.json, ownership: yours }
commands:
  - netscript ui:apply
  - netscript ui:theme
  - netscript ui:preset
  - netscript ui:list
---

<!-- role: eyebrow -->
Components and themes

<!-- role: title -->
# Change the theme

<!-- role: lede -->
Give every page of your app another theme, then set your own colour on top of it.

<!-- role: meta -->
You need a NetScript project and the `netscript` command installed. Run the commands in the project folder, here `my-app`.

<!-- role: body -->
Components read their colours, corners, type and spacing from `assets/tokens.css`. `ui:apply` builds that file again for the new theme, so no component changes.

<!-- role: section -->
## Choose a theme

<!-- role: body -->
Compare all 24 in the [theme builder](/create/) and copy the name. Cupertino is based on Apple's interface, Tonal on Material 3 and Fluent on Windows 11.

<!-- role: code -->
<!-- file: Terminal | focus: line 1 | point at: --preset -->
```bash
netscript ui:apply --preset cupertino
```

<!-- role: result -->
```text
Applied UI preset; component style: style-utility.
Built assets/tokens.css
Built assets/theme-bridge.css
Built assets/tokens.json
Built assets/fonts.json
Built assets/theme-preset.json
Built assets/guest-tokens.css
Built assets/mcp-ui-styles.json
```

<!-- role: margin-note -->
The paths are inside `apps/my-app-web`. The name of the theme is saved in `tokens.config.json`.

<!-- role: section -->
## Set your own colour

<!-- role: code -->
<!-- file: Terminal | focus: line 1 | point at: --primary -->
```bash
netscript ui:theme --primary '#1f7a4d'
```

<!-- role: result -->
```text
Updated 31 brand tokens in assets/tokens.css.
  primary: light #1f7a4d (fg #f0f0f3), dark #1f7a4d (fg #edeef0)
  other shades, because these roles would have too little contrast with this color:
  - [light] --ns-primary-text: #137346 instead of #1f7a4d (4.5:1)
  - [dark] --ns-ring: #298254 instead of #1f7a4d (3:1)
  - [dark] --ns-primary-text: #55aa7a instead of #1f7a4d (4.5:1)
  contrast: 104/104 WCAG AA pairs passed (advisory best-effort static check — a pass does not guarantee rendered contrast).
```

<!-- role: body -->
The hover, focus, border and tint colours are derived from it. Where your colour has too little contrast, as link text for example, the command takes the closest shade that passes WCAG AA and lists it. The check covers `assets/tokens.css`, not your other CSS files.

<!-- role: body -->
Dark mode uses the same colour. The command makes it lighter if its contrast with the dark page is below 2.2:1, or below 3:1 for a grey. `--primary-dark` sets the colour yourself.

<!-- role: body -->
`--radius sharp`, `default` or `soft` changes the corners. `--font` sets the family, and you load the font file yourself.

<!-- role: body -->
The command records your settings in `components.json`. They stay when you run `ui:theme` again or apply another theme by its name. `ui:theme --reset` removes them.

<!-- role: section -->
## Copy a theme to another app

<!-- role: body -->
A theme code holds the theme, the colours that you set with `ui:theme`, and the icon set. Print the code of an app:

<!-- role: code -->
<!-- file: Terminal | focus: line 1 | point at: ui:preset read -->
```bash
netscript ui:preset read
```

<!-- role: result -->
```text
ns2_cupertino.primary-1f7a4d
```

<!-- role: body -->
Pass it to `ui:apply --preset` in an existing app, or to `init --preset` for a new one. A code replaces all settings of the app. Corners and font are not part of it, so they go back to the theme. Without an icon set in the code, the app uses Lucide.

<!-- role: section -->
## Check the result

<!-- role: body -->
Run `deno task dev` and open the web app. The primary buttons use your colour. Switch between light and dark in the top bar to see both.

<!-- role: subsection -->
### Errors

<!-- role: recovery -->
**Message:** `Error: Invalid --primary color "#1f7a4d80": the color must be opaque (alpha = 1) so button labels and focus rings remain legible.`
**Cause:** The last two digits make the colour translucent.
**Fix:** Pass six digits: `#1f7a4d`.

<!-- role: recovery -->
**Message:** ``Error: Cannot preserve existing ui:theme brand block (scoped to "cupertino") when rebuilding assets/tokens.css for "tonal". Re-run with --force to replace assets/tokens.css (and re-apply `netscript ui:theme` if needed).``
**Cause:** `assets/tokens.css` has your colour, but `components.json` has no record of it. Earlier versions of `ui:theme` did not write one.
**Fix:** Run `ui:theme` once more with all your settings, then `ui:apply` again.

<!-- role: recovery -->
**Message:** `Error: Unknown token preset: material; theme must name a registered built-in token preset`
**Cause:** No theme has this name.
**Fix:** Run `netscript ui:list`. It prints all components and themes. The name of a theme is the part after `theme-`.

<!-- role: section -->
## Limits

<!-- role: body -->
An app has one theme for all pages. Every theme uses the same components: it changes their colours, corners, type and spacing. The layout of a page stays.

<!-- role: next -->
- [Theme builder](/create/): compare all themes and try your own colour.
- [Create a project](/start/create-a-project/): choose the theme when you create the project.
