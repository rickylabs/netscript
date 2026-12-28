# Fresh runtime

Archetype #3 owns the web runtime. Eleven concrete entrypoints include seven root values, sixteen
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
6. Production builds through `nitroPreset()` emit `.output/server/index.mjs` by default. With
   `fetchEntry: true`, the same Nitro pass also emits `.output/server/fetch.mjs` (non-listening
   `{ fetch, close, [Symbol.asyncDispose] }` with `// @ts-self-types="./fetch.d.mts"` and sibling
   `fetch.d.mts`). Importing `server/fetch.mjs` opens no socket, evaluates no application code,
   mutates no globals, and registers no signal handlers; the Nitro app loads dynamically on the
   first request with a single cached startup outcome. Public assets bind to each bundle's own
   chunk `import.meta.url`. `close()` has no time limit: it rejects new requests, waits until
   active handlers return a response and tracked `waitUntil` tasks settle (not for open response
   streams or WebSockets), and runs Nitro `close` hooks once; the host sets its own shutdown
   deadline.

## Render boundaries

The renderer installs chained Preact hooks once. Each hook reads its render context from
`AsyncLocalStorage`. The active context tracks partial names, island indices, signals and events.
Unrelated Preact renders have no active context. The server imports Preact's compatibility
renderer through the package's scoped Preact 11 graph. Existing Fresh 2 peers remain separate.

The default renderer buffers the document. Preact serializes head contributions during the same
render as the page. With `stream: true`, the first full shell includes synchronous metadata.
The renderer holds the closing tags until `allReady`, then emits late Suspense metadata as
`data-fresh-head` templates and one boot trailer. The host signal and downstream reader
cancellation reach the Preact producer. Deno hosts use `--unstable-no-legacy-abort`.

A suspended subtree commits only the fallback until its retry succeeds. The server tracks
island ownership by VNode ancestry and commits region names from emitted markup. It discards
bindings from interrupted attempts. A failed boundary keeps its fallback and lets healthy
islands boot. Shell failures still reject the stream. Hosts can subscribe to the
`netscript.fresh.render.error` diagnostics channel to observe renderer errors.

A same-origin partial fetch receives a head delta and outermost named regions. Each region
keeps its nested markers. Only bindings inside those regions enter the partial payload. If the
page has no regions, the original document and full bindings are reused. A marked export must
resolve through the configured asset map. The serializer accepts explicit island props, event
factories and signals. It never automatically includes request state or handler data. The build
transform generates the asset map at startup. Only a same-origin fetch with explicit browser
fetch metadata can use the query flag alone. An explicit `Fresh-Partial` header takes precedence
and only the value `true` requests a partial response. A request with neither the header nor the
query flag always gets the page, so its response varies only on `Fresh-Partial`. The responses to
the other requests also vary on the fetch metadata.

## Browser ownership

The initial boot hydrates bounded marker ranges. A matching island key and component identity
within a replacement region preserve the root and receive the new props. Removal unmounts the
component and releases signal and event subscriptions. Boot returns an idempotent disposer.
A non-persisted page exit releases its navigation listeners and active reads.

Links inside `f-client-nav` use the Navigation API when available. The fetched URL can differ
from the history URL through `f-partial`. Returned boundary names determine request conflicts.
A region or `f-no-scroll` preserves both scroll coordinates. A page swap resets them and
traversal between managed entries restores the saved position. Back and Forward across
an island's own `history.pushState()` entry stay local to the browser.
One same-origin `f-intent="prefetch"` response can be
claimed by the matching navigation during a 750 ms window. Reduced-data preferences disable
speculation. Unclaimed reads drain without populating a response cache.

A page can ask for the partial of a link with the event `intent.prefetch.request`. It gets a copy
of the answer. The original stays in memory until its abort signal fires, a managed submission
starts or ends, or one click takes it. An error is never kept. The click takes the answer in the
`navigate` event, before the address changes, because a page may give its answers up at that point.

A browser can also load a whole page ahead, for example through a speculation rule, and marks the
request with `Sec-Purpose: prefetch`. Such a page never leads to another origin: the server answers
its redirect with an empty 503 and `no-store`, without a cookie or any other header of the app. The
browser gives the answer up, and the click asks again. A redirect to another origin also varies on
`Sec-Purpose`, so a shared cache does not give the redirect of a click to a page that is loaded
ahead.

A managed form submits its identifier as the idempotency key. The browser drains stale
responses. A newer page navigation or an overlapping region update supersedes the pending
result. Reading a separate region leaves the submission active. A validation response can
update the region and preserve editable values.

After a successful POST, a handler can return a local 302 or 303. For a same-origin
`Fresh-Partial: true` fetch the server finishes middleware, keeps the cookies and returns
204 with the destination in `Fresh-Redirect`. The browser opens that URL with a separate GET.
It sends neither the form body nor the submission key again. Native forms keep their HTTP
redirects. Managed submissions never follow a 307 or 308 automatically.

An interrupted command sets `data-fresh-state="uncertain"`. The client never retries the write
automatically. Server-side idempotency remains the application's responsibility.
