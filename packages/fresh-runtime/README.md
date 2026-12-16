# @netscript/fresh-runtime

Experimental Fresh 3 runtime contracts for NetScript. This first slice provides definitions for
route modules and HTTP errors. Existing applications continue to use `@netscript/fresh`.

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
| [Root](./mod.ts) | Call `createDefine<State>()` to type handlers, pages, middleware and layouts. |
| [Types](./src/entrypoints/types.ts) | Describe route configuration, request context and page data. |
| [Errors](./src/entrypoints/errors.ts) | Throw an HTTP error with a status and an optional message. |

## Lifecycle and permissions

Definitions are synchronous and stateless. Importing the package starts no server, schedules no
work and requires no Deno permissions. Applications can share definitions across requests. Keep
mutable state on the request context and use `ctx.req.signal` for cancellable work. A middleware
can return a response immediately or await `ctx.next()`.

Server startup, graceful shutdown, rendering and standalone `.output/` generation are planned
separately. This package currently provides no listener, delivery guarantee or retry policy.

## Docs

- `@netscript/fresh` provides the application builders and integrations.
- [Upstream baseline and maintenance](./UPSTREAM.md)
- [Third-party notices](./THIRD_PARTY_NOTICES.md)
