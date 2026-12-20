# Northwind Orders

Compare the same six orders in two themes. The screen uses the registry components, the preset
sheets and the fonts from the example site. The CSS in this directory arranges the screen and
tries out component styles. Choosing a preset in an app does not yet install those rules.

| Theme | Original frames | Desktop size |
| --- | --- | --- |
| Cupertino | [Light](https://www.figma.com/design/pGRLnkPPRZJZy74evNcQBr/?node-id=30-22) and [dark](https://www.figma.com/design/pGRLnkPPRZJZy74evNcQBr/?node-id=32-169) | 1280 × 1366 |
| Tonal | [Light](https://www.figma.com/design/pGRLnkPPRZJZy74evNcQBr/?node-id=23-277) and [dark](https://www.figma.com/design/pGRLnkPPRZJZy74evNcQBr/?node-id=25-295) | 1280 × 1876 |

The frames show the desktop layouts. At 390 px, the tests check that all four filters fit and
every order keeps its eight fields. The order number opens the editor. On a phone the page starts with three orders and a button to load more. The page holds edits and
new orders in memory until you reload. Export saves the filtered rows as JSON. Links to other
screens open the documentation site.

## Run the comparison

Use the [browser test setup](../README.md) for Playwright and Chromium. The Orders tests use
local files and need no scaffold or server. From `tools/fresh-ui-browser`, run these commands.

```sh
deno run --allow-read --allow-write=test-results --allow-run=deno northwind/build.ts
node_modules/.bin/playwright test -c northwind/playwright.config.ts
```

The build reads `packages/charts` in this checkout. If the checkout predates that package,
pass the local path to the charts package as the last argument to the build command.

Open any of the four HTML files in `test-results/northwind/`. The tests write eight screen captures
and four more with the phone editor open beside them. The Cupertino desktop capture adds `?window=macos` to show the window controls in
the frame. These controls are inert in a browser. The Tonal desktop capture focuses the tracking
field. Tab to the next field to see the focus move.

## What the comparison checks

The tests measure the sidebar, toolbar, cards, plots, table rows and form against the desktop
frames. They also check the charts, run axe and exercise filtering, sorting, editing, validation,
export and order creation. The screenshots make it possible to inspect type, borders and shadows
that a box measurement cannot catch.

A separate test removes the example stylesheet and checks the chart colour, height and visibility
in the registry card alone. The four small lines and the larger area use `@netscript/charts`. The figures and labels come
from the frames. The plotted observations are sample data. The files in `art/` are masks for
icons, badges and the progress indicator from the same frames. The theme supplies their colours.
