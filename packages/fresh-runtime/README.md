# @netscript/fresh-runtime

The NetScript-owned Fresh 3 web runtime on Vite 8, Nitro v3, and Preact 11: typed routing,
middleware, island hydration, and single-pass or streaming Preact SSR over the Fetch API.

Pair with `@netscript/fresh` for fluent `definePage()` builders, typed route contracts, managed
forms, defer policies, and query/stream islands.

## Install

```bash
deno add jsr:@netscript/fresh-runtime@<version>
```

Pin `<version>` to match your NetScript release. Inside a scaffolded NetScript workspace the import
map already wires the matching pinned `@netscript/fresh-runtime` entry.

## Quick start

Create one set of definitions for your application's request state. Each helper returns the
function or method table you pass in. The page infers its data from the handlers.

```ts
import { createDefine } from '@netscript/fresh-runtime';

const define = createDefine<{ name: string }>();
export const handlers = define.handlers({
  GET(ctx) {
    return { data: { greeting: `Hello, ${ctx.state.name}` } };
  },
});

export default define.page<typeof handlers>(({ data }) => data.greeting);
```

## Handle a request

The application owns its route table. The host supplies a request and controls the listener.

```ts
import { App } from '@netscript/fresh-runtime';

const app = new App({ createState: () => ({ trace: [] as string[] }) });
app.use((ctx) => {
  ctx.state.trace.push(ctx.req.method);
  return ctx.next();
});
app.get('/hello/:name', (ctx) => new Response(`Hello, ${ctx.params.name}`));
const response = await app.fetch(new Request('https://example.org/hello/Ada'));
```

Use `app.route(path, { handlers, default: Page })` to render a page. A handler returning a
`Response` bypasses rendering. A handler returning `{ data, status?, headers? }` feeds the page
or produces JSON if there is no page. Declare promise-returning pages and layouts as `async`.
Use synchronous components for Preact hooks.

## Guard a route

The middleware below lets authenticated requests continue and stops other requests with a
status-bearing error. The route opts out of its parent layouts.

```ts
import { createDefine } from '@netscript/fresh-runtime';
import { HttpError } from '@netscript/fresh-runtime/errors';
import type { RouteConfig } from '@netscript/fresh-runtime/types';

const define = createDefine<{ userId?: string }>();
export const config: RouteConfig = { skipInheritedLayouts: true };
export const guard = define.middleware((ctx) => {
  if (!ctx.state.userId) throw new HttpError(401);
  return ctx.next();
});
```

## Public surface

| Import | Use |
| --- | --- |
| [Root](./mod.ts) | Register an `App`, call `createDefine` or `defineConfig`, and render `Head` and `Partial`. |
| [Types](./src/entrypoints/types.ts) | Describe route configuration, request context and page data. |
| [Errors](./src/entrypoints/errors.ts) | Throw an HTTP error with a status and an optional message. |
| [Vite](./src/entrypoints/vite.ts) and [Nitro](./src/entrypoints/nitro.ts) | Build file routes and islands with `fresh()` or configure a standalone Nitro preset. |
| [Runtime](./src/entrypoints/runtime.ts) | Import browser-safe components for pages and islands. |
| [Signals](./src/entrypoints/signals.ts), [events](./src/entrypoints/events.ts) and [serializable](./src/entrypoints/serializable.ts) | Bind reactive values and reconstruct exported factories. |

<a id="lifecycle-and-permissions"></a>

## Permissions

- **Root `.` and `./internal/server`:** start no server and schedule no work on import, but read
  `NETSCRIPT_FRESH_SSR_PASSES` at module load and therefore require `--allow-env` under Deno.
- **`./types`, `./errors`, `./runtime`, `./signals`, `./events`, `./serializable`, `./internal/client`:**
  run in memory and require no Deno permissions.
- **`./vite` and `./nitro`:** require `--allow-env`, `--allow-read`, and `--allow-write` during
  builds.
- **Built `.output/server/fetch.mjs` (opt-in via `fetchEntry: true`):** opens no listener, runs no
  application code, mutates no globals, and registers no signal handlers on import; importing it
  requires only `--allow-read` with no `--allow-env` or `--allow-net`. Serving requests loads the
  Nitro app, reads `NO_COLOR`, `TERM`, and `NETSCRIPT_FRESH_SSR_PASSES`, and reads public assets
  from `.output/public/`; the host owns `--allow-net`.

## Lifecycle

Applications can share definitions across requests. Keep
mutable state on the request context and use `ctx.req.signal` for cancellable work. A middleware
can return a response immediately or await `ctx.next()`.

`app.fetch` and `app.handler()` are bound Fetch handlers. Use `ctx.waitUntil(promise)` when
the host supports extending a request's lifetime. The host owns startup and shutdown. The
generated client uses the internal client and server entries to hydrate islands and enable
opted-in partial navigation. The server implementation of `navigating().value` is always false.

Hydration preserves edits made before JavaScript arrives. A controlled input still takes its
value from component state on later renders. If pre-boot text must survive a subsequent update,
initialize the component's state from the input ref in a mount layout effect. The runtime does
not dispatch synthetic input events.

## Production server entrypoints

By default, a `deno-server`, `node-server`, or `bun` build writes `.output/server/index.mjs`,
which starts the Nitro server listener on module evaluation, handles `SIGINT` and `SIGTERM`, and
backs the generated `start` task.

Pass `fetchEntry: true` to `nitroPreset()` or `fresh()` (or `unifiedRuntime.fetchEntry: true` in
`@netscript/fresh/vite`) to also emit `.output/server/fetch.mjs` and sibling declarations in
`.output/server/fetch.d.mts` (linked by `// @ts-self-types="./fetch.d.mts"`) in the same Nitro
build. `.output/server/fetch.mjs` exports `default { fetch, close, [Symbol.asyncDispose] }` and
named `fetch` and `close` without opening a socket, running plugins, mutating globals, or writing
to stdout or stderr on import. Builds without `fetchEntry: true` keep the single-entry output
unchanged. Single-file builds (`inlineDynamicImports: true` or `output.file`), static builds, and
builds that already define a `fetch` entry reject `fetchEntry: true` with an error.

Both entries share the same compiled Nitro and Fresh application, serving pages, islands, public
assets with identical cache headers, API routes, Nitro middleware, server hooks, error responses,
and streaming SSR. Public assets resolve from each bundle's own chunk `import.meta.url` so
`.output/server/fetch.mjs` works from any working directory and when one host loads multiple built
apps side by side.

Run `.output/server/fetch.mjs` with `deno serve` (add any application-specific variables or paths
your routes read to `--allow-env` and `--allow-read`):

```bash
deno serve --allow-read=.output --allow-env=NO_COLOR,TERM,NETSCRIPT_FRESH_SSR_PASSES --host 127.0.0.1 --port 0 --unstable-no-legacy-abort .output/server/fetch.mjs
```

Nitro serves public assets before Fresh route middleware runs. To gate `/assets/*` and other static
files behind authentication, wrap `app.fetch` in the host and validate the session before
delegating.

Startup runs once on the first request and caches its outcome: if a Nitro plugin throws or rejects,
every request fails with the same error and no unhandled rejection escapes. When the host does not
define `request.waitUntil`, `server/fetch.mjs` tracks promises passed to `ctx.waitUntil()` and
awaits them in `app.close()`. A host-supplied `request.waitUntil` is preserved. `app.close()` has
no time limit: it rejects new requests, waits until active handlers return a response and fallback
`waitUntil` tasks settle (not for open response streams or WebSockets), and runs Nitro `close`
hooks once. Programmatic hosts set their own shutdown deadline and call `await server.shutdown()`
followed by `await app.close()`; `deno serve` stops the listener on `SIGINT` and `SIGTERM` without
calling `app.close()`. On `deno-server`, forwarding the original `Request` and
`Deno.ServeHandlerInfo` (`app.fetch(req, info)`) preserves `Deno.upgradeWebSocket(ctx.req)` and
Nitro WebSocket upgrades when enabled. On `node-server` and `bun`, WebSocket upgrades stay with
the host server (`http.Server` `upgrade` events or `Bun.serve({ websocket })`).

## Docs

- `@netscript/fresh` provides the application builders and integrations.
- [Routing, rendering and host responsibilities](./docs/architecture.md)
- [Upstream baseline and maintenance](./UPSTREAM.md)
- [Third-party notices](./THIRD_PARTY_NOTICES.md)
