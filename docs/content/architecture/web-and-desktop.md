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

[Fresh page](/explore/?scale=network&node=fresh)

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

Keep the initial query in the page loader. Use `QueryIsland` for a live SDK query and `defer` for
work that can finish after the first response. A form can replace a named partial.
`@netscript/fresh-runtime` exposes the `./nitro` adapter for server deployments.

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

Copy individual files from `@netscript/fresh-ui` into your project. Of 166 registry items, 117 are
UI items, with 105 components and 12 blocks. The five style packs are `style-cupertino`,
`style-tonal`, `style-fluent`, `style-liquid` and `style-utility`.

<!-- role: body -->

[Choose a theme](/create/) from 24 presets excluding the seed. Exchange themes with `ns2_` codes.
Use `netscript tokens` to import or export DTCG guest tokens and
[change the theme](/guides/ui/change-the-theme/) in your application.

<!-- role: section -->

## Server-rendered charts

<!-- role: body -->

Register `createNetScriptVitePlugin()` in the app. `@netscript/charts` supplies 16 server-rendered
components. Twelve question components cover 80 question forms and four plot components take
explicit data. `ChartProvider` exposes 24 settings. Use `./a2ui` for charts in generated interfaces.

<!-- role: next -->

- [Running an application](/architecture/running-an-application/)
