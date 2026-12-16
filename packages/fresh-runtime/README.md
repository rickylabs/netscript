# @netscript/fresh-runtime

Experimental Fresh 3 runtime for NetScript. Register routes, run middleware and render Preact
pages through the Fetch API. Existing applications continue to use `@netscript/fresh`.

## Install

Within the NetScript workspace, Deno resolves this package by name. Once the package is published,
install it with `deno add jsr:@netscript/fresh-runtime` alongside the matching NetScript release.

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

## Lifecycle and permissions

Importing the package starts no server, schedules no work and requires no Deno permissions.
Applications can share definitions across requests. Keep
mutable state on the request context and use `ctx.req.signal` for cancellable work. A middleware
can return a response immediately or await `ctx.next()`.

`app.fetch` and `app.handler()` are bound Fetch handlers. Use `ctx.waitUntil(promise)` when
the host supports extending a request's lifetime. The host owns startup and shutdown. Client
boot, browser navigation and standalone output generation are separate work. The server
implementation of `navigating().value` is always false.

## Docs

- `@netscript/fresh` provides the application builders and integrations.
- [Routing, rendering and host responsibilities](./docs/architecture.md)
- [Upstream baseline and maintenance](./UPSTREAM.md)
- [Third-party notices](./THIRD_PARTY_NOTICES.md)
