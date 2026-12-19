---
type: guide
title: Change the theme
status: shipped
task: Give every page of an app another theme and set a colour on top of it
when: The app needs another look or the colour of a brand
touches:
  - { path: apps/my-app-web/tokens.config.json, ownership: yours }
  - { path: apps/my-app-web/assets/tokens.css, ownership: generated }
commands:
  - netscript ui:apply
  - netscript ui:theme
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
Components read their colours, corners, type and spacing from one token file. A theme replaces that file, so no component changes.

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
Updated 19 brand tokens in assets/tokens.css.
  primary: light #1f7a4d (fg #f0f0f3), dark #1f7a4d (fg #edeef0)
  contrast: 104/104 WCAG AA pairs passed (advisory best-effort static check — a pass does not guarantee rendered contrast).
```

<!-- role: body -->
The hover, focus, border and tint colours are derived from it. If text or a control would be hard to read in light or dark, the command writes nothing and lists the pairs. It checks the colours of the theme, not the CSS you add.

<!-- role: body -->
`--radius sharp`, `default` or `soft` changes the corners. `--font` sets the family, and you load the font file yourself.

<!-- role: section -->
## Check the result

<!-- role: body -->
Run `deno task dev` and open the web app. The primary buttons use your colour. Switch between light and dark in the top bar to see both.

<!-- role: subsection -->
### Errors

<!-- role: recovery -->
**Message:** `Error: Unsafe --primary color "#ffff00": failed WCAG AA contrast requirements:`
**Cause:** The lines below it name each pair. Yellow on the page background has 1.06:1, and a focus ring needs 3:1.
**Fix:** Choose a darker colour. The file did not change.

<!-- role: recovery -->
**Message:** `Error: Cannot preserve existing ui:theme brand block (scoped to "cupertino") when rebuilding assets/tokens.css for "tonal".`
**Cause:** You set a colour on one theme and now apply another.
**Fix:** Run `ui:apply` again with `--force`, then run `ui:theme` again. `--force` replaces the whole file.

<!-- role: recovery -->
**Message:** `Error: Unknown token preset: material; theme must name a registered built-in token preset`
**Cause:** No theme has this name.
**Fix:** Run `netscript ui:list`. Each theme is listed as `theme-` and its name.

<!-- role: section -->
## Limits

<!-- role: body -->
An app has one theme for all pages. Every theme uses the same components: it changes their colours, corners, type and spacing. The layout of a page stays.

<!-- role: next -->
- [Theme builder](/create/): compare all themes and try your own colour.
- [Create a project](/start/create-a-project/): choose the theme when you create the project.
