# Fresh runtime

Archetype #3 owns the web runtime. The public surface consists of seven root values, sixteen
contracts in `./types` and three HTTP error classes in `./errors`. The package has no dependency
on the upstream Fresh npm package. Its comparison point and license obligations live in the
[upstream ledger](../UPSTREAM.md).

## Public type references

Route modules import types from `@netscript/fresh-runtime/types`. From the repository root,
run `deno task doc:lint --root packages/fresh-runtime --public-siblings --pretty`.
This checks all eleven manifest entrypoints together and reports the results for each one
in isolation. A standalone check can flag a type exported by another entrypoint. The package
check rejects references to types missing from the public graph. Missing documentation and
other errors still fail the check. The runtime tests also verify the seven root names and
sixteen route contracts.

## Request lifecycle

1. Register routes and middleware before serving requests. A mount through `app.use('/api', child)`
   takes a snapshot of the child's routes and middleware. Its literal prefixes are relative to
   the mount point. A mounted route keeps the child's shell and rendering options.
   Generated file routes inherit streaming and the default shell from the server entry.
   A file-level `_app` takes precedence. Generated assets override matching configured asset keys.
2. The root application creates fresh request state. The router selects the most specific path,
   then a method, GET for an implicit HEAD, or the all-method fallback. Unsupported methods return
   405 with an Allow header. Parameters are decoded once after matching. A malformed escape
   in a parameter produces 400.
3. The application, mounted and route middleware run in order. Each continuation can run once.
   `next(state)` replaces the whole state. An outer middleware sees the replacement on unwind.
   HTTP errors become responses. Unexpected exceptions and cancellation propagate to the host.
4. A direct response skips the page. Render results pass through the page, inherited layouts and
   app shell. A synchronous component runs inside Preact. An async server component can await
   data and return a component tree. A shell can render `Component` or `children`.
5. The host owns the request signal, any `waitUntil` implementation, the listener and graceful
   shutdown. The router starts no background worker and supplies no retry or durability policy.

## Render boundaries

The renderer installs chained Preact hooks once. Each hook reads its render context from
`AsyncLocalStorage`. The active context tracks partial names, island indices, signals and events.
Unrelated Preact renders have no active context. The server imports Preact's compatibility
renderer through the package's scoped Preact 11 graph. Existing Fresh 2 peers remain separate.

The default renderer buffers the document. With `stream: true`, Preact streams full documents
through a transform that holds the opening head and closing body for metadata and boot state.
Use a document shell with a head to flush early. Late Suspense head reconciliation and
host-specific stream cancellation still require the subsequent kernel work.

A same-origin partial fetch receives a head delta and outermost named regions. Each region
keeps its nested markers. Only bindings inside those regions enter the partial payload. If the
page has no regions, the original document and full bindings are reused. A marked export must
resolve through the configured asset map. The serializer accepts explicit island props, event
factories and signals. It never automatically includes request state or handler data. The build
transform, generated asset map and client hydration belong to the build and client slices.
