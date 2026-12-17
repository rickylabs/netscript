---
layout: layouts/base.vto
title: '@netscript/fresh-runtime'
---

# `@netscript/fresh-runtime`

This experimental package provides the Fresh 3 runtime for NetScript's `next` branch.
Use a local app generated from the matching Fresh 3 checkout for both examples.

Start with [`@netscript/fresh`](/reference/fresh/) for a generated app, a form, or a typed route
reference. Use the runtime directly when you need to register a route, render a document,
or call an app from a test without opening a port.

## Try a request

A warehouse can receive orders for several stores. Keep the store identifier on each request so
two simultaneous lookups can share an app without sharing a store.

```ts
import { App } from '@netscript/fresh-runtime';

const app = new App({
  createState: (request) => ({ store: request.headers.get('X-Store') }),
});

app.get('/orders/:id', (ctx) => {
  if (!ctx.state.store) return new Response('Choose a store', { status: 400 });
  return Response.json({ store: ctx.state.store, order: ctx.params.id });
});

const request = new Request('https://example.org/orders/42', {
  headers: { 'X-Store': 'Geneva' },
});
const response = await app.fetch(request);
console.log(await response.json()); // { store: "Geneva", order: "42" }
```

Remove the header and the same route returns HTTP 400. This example illustrates request state.
For access control, derive the permitted store from the authenticated session on the server.

## Render a page

Save this file as `routes/orders/[id].tsx` inside the generated app so it uses the app's
Preact JSX settings. The app's state factory must supply a `store` string on each request.
Return a `Response` to finish a request immediately or a data object to supply a page.
The page gets its data type from the handler, so a change to a field name also changes
the type of `data`.

```tsx
import { createDefine } from '@netscript/fresh-runtime';
import { Head } from '@netscript/fresh-runtime/runtime';

const define = createDefine<{ store: string }>();

export const handlers = define.handlers({
  GET(ctx) {
    return { data: { store: ctx.state.store, order: ctx.params.id } };
  },
});

export default define.page<typeof handlers>(({ data }) => (
  <main>
    <Head><title>Order {data.order}</title></Head>
    <h1>Order {data.order}</h1>
    <p>Collection in {data.store}</p>
  </main>
));
```

Use a default export for a file route. To register the same page programmatically, pass
`{ handlers, default: Page }` to `app.route()`. Use synchronous components for Preact hooks
and declare asynchronous pages and layouts with `async`.

## Sub-path exports

| Export | Entrypoint | When to use it |
| --- | --- | --- |
| `@netscript/fresh-runtime` | `./mod.ts` | Create an app and register handlers. |
| `@netscript/fresh-runtime/types` | `./src/entrypoints/types.ts` | Type the request, route and page. |
| `@netscript/fresh-runtime/errors` | `./src/entrypoints/errors.ts` | Report an HTTP error. |
| `@netscript/fresh-runtime/runtime` | `./src/entrypoints/runtime.ts` | Render components shared by pages and islands. |
| `@netscript/fresh-runtime/signals` | `./src/entrypoints/signals.ts` | Share reactive values with browser controls. |
| `@netscript/fresh-runtime/events` | `./src/entrypoints/events.ts` | Bind a control to a signal. |
| `@netscript/fresh-runtime/serializable` | `./src/entrypoints/serializable.ts` | Reconstruct an exported factory result on the client. |
| `@netscript/fresh-runtime/vite` | `./src/entrypoints/vite.ts` | Build file routes and islands. |
| `@netscript/fresh-runtime/nitro` | `./src/entrypoints/nitro.ts` | Configure the production server output. |
| `@netscript/fresh-runtime/internal/client` | `./src/entrypoints/internal-client.ts` | Generated browser code only. |
| `@netscript/fresh-runtime/internal/server` | `./src/entrypoints/internal-server.ts` | Generated file router only. |

## App and request contracts

The root exports seven values. The route and middleware types live in `/types`. A request
can stop at middleware, return a response from a handler, or render a page through its layouts.

| Symbol | Role |
| --- | --- |
| `App` | Register middleware with `use`, mount routes and serve requests via `fetch` or `handler()`. |
| `defineConfig`, `AppConfig` | Configure per-request state, the app shell, streaming and client assets. |
| `createDefine`, `Define` | Bind handler, middleware, layout and page definitions to a shared state type. |
| `HandlerContext` | Read `req`, `params`, `url`, `state` and `isPartial`. Pass `req.signal` to cancellable work. |
| `Middleware` | Continue with `ctx.next()` or return an early response. |
| `HttpMethod`, `RequestHandler`, `Handler` | Type a single method, a function that receives the request context, or a table of handlers. |
| `HandlerResult`, `HandlerReturn` | Supply page data with optional status and headers, or return a complete response. |
| `PageData` | Infer data from a handler or its method table. |
| `PageProps`, `PageContent`, `PageComponent` | Read the page data and render content. A layout can render its nested `Component` or `children`. |
| `RouteConfig`, `RouteModule` | Configure the app wrapper and inherited layouts, then associate handlers, middleware and a page with a route. |
| `HttpError` | Set the HTTP status and optionally a message. |
| `NotFoundError`, `MethodNotAllowedError` | Report a missing route or a method mismatch with its allowed methods. |

## Rendering and interaction

With `stream: true`, a full document can start rendering before all suspended content resolves.
The runtime buffers partial responses so it can apply a complete set of named regions. See
[partials](/web-layer/partials/) for navigation and [forms](/web-layer/form/) for writes.

| Symbol | Role |
| --- | --- |
| `Head` | Contribute a title, metadata or links to the document head. |
| `Partial`, `PartialProps` | Name a region and choose replace, prepend or append. |
| `IS_BROWSER` | Deprecated browser flag. Prefer a platform check such as `typeof document !== 'undefined'`. |
| `navigating` | Read the navigation context. Its default value is idle. Use the [route observer](/web-layer/route/#observing-route-changes) for committed changes. |
| `signal`, `Signal`, `useSignal` | Create a subscribable value or retain one across renders in a component. |
| `toggle`, `add` | Flip a boolean or change a number with optional minimum and maximum limits. |
| `setValue`, `setFromProp` | Assign an explicit value or read a property from an event target. |
| `factory` | Record the arguments needed to reconstruct an exported factory's result in the browser. |

Hydration can preserve text typed before the browser code loads. A controlled input also needs
to adopt that text into component state before its next render. Test this by typing while the
script is delayed, then activating a different control in the same island.

## Build and generated code

| Symbol | Role |
| --- | --- |
| `fresh`, `FreshPluginOptions` | Configure the Vite plugin, including route exclusions, additional roots and island specifiers. |
| `nitroPreset`, `NitroOptions` | Select the Deno or Node server preset and output location. |
| `fileApp` | Assemble file routes under the generated server's shell and asset map. |
| `boot`, `BootState`, `IslandStateEntry` | Hydrate islands and connect the serialized signals and events to their DOM markers. |

Use the generated build and start tasks in an app. The build supplies the internal entrypoints
and writes the deployment under `.output/`. The host controls the listener and request lifetime.
