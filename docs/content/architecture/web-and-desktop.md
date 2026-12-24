---
type: concept
title: Web and desktop
status: shipped
task: Choose which page data to render on the server and which to update in the client
when: The same view runs in a browser or a desktop window
symbols:
  - '@netscript/fresh/builders#definePage'
  - '@netscript/fresh/query#QueryIsland'
  - '@netscript/fresh/vite#createNetScriptVitePlugin'
---

<!-- role: title -->

# Web and desktop

<!-- role: lede -->

A Fresh page can serve HTML, hydrate one query and replace a partial without rendering the whole
page again.

<!-- role: meta -->

[Fresh page](/explore/?view=system&scenario=service-placement&scale=network&node=fresh&path=service-placement)

<!-- role: section -->

## Fresh 3 pages

<!-- role: body -->

Start with Web Platform requests, responses and forms. Use `@std/*` for shared utilities. In
`@netscript/fresh/builders`, `definePage` binds a route contract to its data loaders and render
layers.

<!-- role: code -->
<!-- file: apps/my-app-web/routes/orders/[id].tsx -->

```ts
import { definePage } from '@netscript/fresh/builders';
import { z } from 'zod';
export const orderPage = definePage()
  .withRouteContract({
    pathSchema: z.object({ id: z.string() }),
  })
  .withMeta(() => ({ title: 'Order' }))
  .build();
```

<!-- role: section -->

## Render layers

<!-- role: body -->

Keep the initial query in the page loader. Use `QueryIsland` for a live SDK query. For work that can
finish after the first response, import `DeferPage`, `Deferred` and `DeferComponent` from
`@netscript/fresh/defer`. A form can replace a named partial. `@netscript/fresh-runtime` exposes the
`./nitro` adapter for server deployments.

<!-- role: figure -->
<!-- drawing: render-flow -->

The island updates the query while the surrounding HTML stays in place.

<!-- role: section -->

## Desktop releases

<!-- role: body -->

Use `bindDesktopRpcWindow` from `@netscript/fresh/desktop` to connect the page to the desktop host.
Package the application for the target operating system. Prepare a signed update manifest and serve
the release feed to `@netscript/sdk/auto-update`.

<!-- role: code -->
<!-- file: Terminal -->

```bash
netscript deploy desktop package --help
netscript deploy desktop release prepare --help
netscript deploy desktop release serve --help
```

<!-- role: section -->

## Fresh UI

<!-- role: body -->

`@netscript/fresh-ui` supplies 105 components, 12 blocks and 24 built-in presets. Copy individual
files into your project. Built-in style packs include `style-utility`, `style-cupertino`,
`style-tonal`, `style-fluent`, `style-liquid`, `style-bloom` and `style-brutal`.

<!-- role: body -->

[Choose a theme](/create/) and share it with an `ns2_` code. Run `netscript tokens init` to create
the DTCG sources and `netscript tokens build` to generate CSS, including `guest-tokens.css`. Use
`netscript tokens check` to check contrast after you
[change the theme](/guides/ui/change-the-theme/). Run `netscript tokens clean` to remove generated
files.

<!-- role: section -->

## Server-rendered charts

<!-- role: body -->

Register `createNetScriptVitePlugin()` in the app. `@netscript/charts` supplies 17 server-rendered
components. Twelve question components cover 80 question forms and five plot components take
explicit data. Use `@netscript/charts/a2ui` for charts in generated interfaces.

<!-- role: body -->

`ChartProvider` applies the settings in `ChartSettings`. Six of its seven fields correspond to the
six groups in `CHART_SETTINGS`, with 24 selectable values across the groups. The seventh field,
`forms`, selects the chart form for each question. Each theme brings these settings along. A page
names the form that suits its data with `suggest`, and the theme may choose another one.

<!-- role: next -->

- [Running an application](/architecture/running-an-application/)
