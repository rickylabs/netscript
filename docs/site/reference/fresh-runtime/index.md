---
layout: layouts/base.vto
title: '@netscript/fresh-runtime'
---

# `@netscript/fresh-runtime`

The web runtime of NetScript handles requests with typed routes and middleware. It renders Preact
pages on the server and hydrates their islands in the browser.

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
| `nitroPreset`, `NitroOptions` | Select the `deno-server`, `node-server`, or `bun` preset, output location, and optional `fetchEntry` output. |
| `fileApp` | Assemble file routes under the generated server's shell and asset map. |
| `boot`, `BootState`, `IslandStateEntry` | Hydrate islands and connect the serialized signals and events to their DOM markers. |

Use the generated build and start tasks in an app. The build supplies the internal entrypoints
and writes the deployment under `.output/`.

### Production server entrypoints

By default, a `deno-server`, `node-server`, or `bun` build writes `.output/server/index.mjs`,
which starts the Nitro listener on module evaluation, handles `SIGINT` and `SIGTERM`, and backs
the generated `start` task.

Enable `fetchEntry: true` in `nitroPreset({ fetchEntry: true })`, `fresh({ fetchEntry: true })`,
or `createNetScriptVitePlugin({ unifiedRuntime: { fetchEntry: true } })` to emit a second,
non-listening entrypoint alongside `server/index.mjs` in the same Nitro build, plus sibling
TypeScript declarations in `.output/server/fetch.d.mts` referenced via
`// @ts-self-types="./fetch.d.mts"`:

| File | Export | Listener behavior |
| --- | --- | --- |
| `.output/server/index.mjs` | `{}` | Starts the HTTP server on module evaluation, installs `SIGINT` and `SIGTERM` shutdown hooks, and backs the generated `start` task. |
| `.output/server/fetch.mjs` | `default { fetch, close, [Symbol.asyncDispose] }` plus named `fetch` and `close` | Opens no socket, installs no signal handlers, writes no log output, mutates no globals, and loads the Nitro application dynamically on the first request. |

Both entrypoints share the same compiled Nitro and Fresh bundle. `.output/server/fetch.mjs` serves
pages, islands, public assets with identical cache headers and ETags, Fresh API routes, Nitro
`server/` routes and middleware, server hooks, error responses, and streaming SSR. Each build binds
public asset reads to its own chunk `import.meta.url` instead of a global variable, so the entry
works from any working directory, on Windows `file:` URLs, and when one host loads multiple built
apps side by side. Single-file builds (`inlineDynamicImports: true` or `output.file`), static
builds, and builds that already define a `fetch` entry reject `fetchEntry: true` with an error.

Run `.output/server/fetch.mjs` with `deno serve` (grant read access to `.output` and the required
environment variables; add any app-specific variables or paths your routes read):

```bash
deno serve --allow-read=.output --allow-env=NO_COLOR,TERM,NETSCRIPT_FRESH_SSR_PASSES --host 127.0.0.1 --port 0 --unstable-no-legacy-abort .output/server/fetch.mjs
```

### Guarding static assets and owning the listener

Nitro serves compiled public assets (including `/assets/*`) before Fresh route middleware runs. To
enforce authentication on static assets as well as pages and APIs, import `.output/server/fetch.mjs`
and validate the caller's session with the host verifier before delegating to `app.fetch`:

```ts no-check: imports build output ./.output/server/fetch.mjs
import app from './.output/server/fetch.mjs';

interface HostSession {
  readonly userId: string;
  readonly expiresAt: number;
}

declare function verifyHostSession(token: string): Promise<HostSession | null>;

function readCookie(header: string | null, name: string): string | null {
  if (!header) return null;
  for (const part of header.split(';')) {
    const eq = part.indexOf('=');
    if (eq === -1) continue;
    if (part.slice(0, eq).trim() === name) {
      const value = part.slice(eq + 1).trim();
      return value.length > 0 ? value : null;
    }
  }
  return null;
}

const server = Deno.serve(
  { hostname: '127.0.0.1', port: 0 },
  async (req, info) => {
    const token = readCookie(req.headers.get('cookie'), '__Host-session');
    const session = token ? await verifyHostSession(token) : null;
    if (!session || session.expiresAt <= Date.now()) {
      return new Response('Unauthorized', { status: 401 });
    }
    return app.fetch(req, info);
  },
);

Deno.addSignalListener('SIGTERM', async () => {
  await server.shutdown();
  await app.close();
});
```

Forward the original `Request` and `Deno.ServeHandlerInfo` (`app.fetch(req, info)`) without cloning
the request so `Deno.upgradeWebSocket(ctx.req)` and request cancellation stay intact.

### Host responsibilities for startup, `waitUntil`, WebSockets, and shutdown

| Capability | With `.output/server/index.mjs` | With `.output/server/fetch.mjs` |
| --- | --- | --- |
| Startup and plugin errors | Runs Nitro plugins at module import. | Loads the Nitro app on the first request and caches one startup outcome. If a plugin throws or rejects, every request fails with the same error and no unhandled rejection escapes. |
| `ctx.waitUntil(promise)` | `srvx` defines `request.waitUntil` and awaits tracked tasks on server close. | Preserves a host-supplied `request.waitUntil`. If absent, `server/fetch.mjs` tracks tasks internally and awaits them in `app.close()`. |
| Shutdown hooks (`close` and unified-service disposal) | `srvx` invokes Nitro `close` hooks on `SIGINT` and `SIGTERM`. | The host calls `await server.shutdown()` then `await app.close()` (or `await using`). `close()` has no time limit: it rejects new requests, waits until active handlers return a `Response` and fallback `waitUntil` tasks settle (not for open response streams or WebSockets), and runs Nitro `close` hooks once. The host sets its own shutdown deadline. `deno serve` stops the listener on exit without calling `app.close()`. |
| WebSocket upgrades | Handled by the preset server adapter. | On `deno-server`, forwarding `(req, info)` supports `Deno.upgradeWebSocket(ctx.req)` and Nitro `crossws` upgrades when enabled. On `node-server` and `bun`, the host wires `http.Server` `upgrade` events or `Bun.serve({ websocket })`. |
