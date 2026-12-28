---
layout: layouts/base.vto
title: '@netscript/fresh'
---

# `@netscript/fresh`

Fresh runtime extensions for NetScript apps: the app factory, page and partial builders, typed route
contracts, managed forms, defer primitives, durable-stream and AI clients, and island query hooks.
The root entrypoint holds only the page-loader cache helpers; import every other capability from its
sub-path.

## Sub-path exports

| Export                          | Entrypoint                          | Purpose                                                                                                                          |
| ------------------------------- | ----------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| `@netscript/fresh`              | `./mod.ts`                          | [Page-loader cache helpers](#root-entrypoint).                                                                                   |
| `@netscript/fresh/server`       | `./src/runtime/server/mod.ts`       | [Fresh app factory and streaming SSR](#netscriptfreshserver).                                                                    |
| `@netscript/fresh/desktop`      | `./src/runtime/desktop/mod.ts`      | Desktop-gated oRPC window binding and lifecycle contracts.                                                                       |
| `@netscript/fresh/builders`     | `./src/application/builders/mod.ts` | [Fluent page and partial builders](#netscriptfreshbuilders).                                                                     |
| `@netscript/fresh/route`        | `./src/application/route/mod.ts`    | [Typed route contracts and navigation](#netscriptfreshroute).                                                                    |
| `@netscript/fresh/navigation`   | `./src/runtime/navigation/mod.ts`   | [Last-intent partial-navigation coordinator and keyed boundaries](#netscriptfreshnavigation).                                    |
| `@netscript/fresh/defer`        | `./src/application/defer/mod.ts`    | [Deferred rendering primitives](#netscriptfreshdefer).                                                                           |
| `@netscript/fresh/defer/island` | `./src/application/defer/island.ts` | Client deferred-refresh coordinator and policy contracts.                                                                        |
| `@netscript/fresh/form`         | `./src/application/form/mod.ts`     | [Managed forms and validation](#netscriptfreshform).                                                                             |
| `@netscript/fresh/error`        | `./src/diagnostics/error/mod.ts`    | [Error normalization and display](#netscriptfresherror).                                                                         |
| `@netscript/fresh/streams`      | `./src/runtime/streams/mod.ts`      | [Durable streams client SDK](#netscriptfreshstreams).                                                                            |
| `@netscript/fresh/ai`           | `./src/runtime/ai/mod.ts`           | [Durable-chat connections, One-Projection Law A2UI/MCP-App folding, history redaction, and proxies](#netscriptfreshai).          |
| `@netscript/fresh/ai/sandbox`   | `./src/runtime/ai/sandbox.ts`       | [Two-origin MCP Apps sandbox proxy, server-held invocation grants, and A2UI action/approval handlers](#netscriptfreshaisandbox). |
| `@netscript/fresh/query`        | `./src/application/query/mod.ts`    | [Island TanStack Query hooks](#netscriptfreshquery).                                                                             |
| `@netscript/fresh/query/ssr` | `./src/application/query-ssr/mod.ts` | [Request-scoped loader queries](#netscriptfreshqueryssr). |
| `@netscript/fresh/interactive`  | `./src/runtime/interactive/mod.ts`  | [Suspense promise helpers](#netscriptfreshinteractive).                                                                          |
| `@netscript/fresh/vite`         | `./src/application/vite/vite.ts`    | [NetScript Fresh Vite plugin](#netscriptfreshvite).                                                                              |
| `@netscript/fresh/testing`      | `./src/testing/mod.ts`              | [Test fixtures](#netscriptfreshtesting).                                                                                         |

## Root entrypoint

Cross-cutting page-loader cache helpers.

### Functions and components

| Symbol                      | Kind     | Signature                                             | Description                                                                                   |
| --------------------------- | -------- | ----------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| `hasAllCacheEntries`        | function | `hasAllCacheEntries(entries: ReadonlyArray): boolean` | Return `true` when every supplied entry is present.                                           |
| `minCachedAt`               | function | `minCachedAt(entries: ReadonlyArray)`                 | Return the oldest `cachedAt` timestamp across the supplied entries.                           |
| `projectCachedItemFromList` | function | `projectCachedItemFromList(listEntry, predicate)`     | Project a single cached item from a cached list response while preserving the list timestamp. |

### Types

| Symbol                | Kind      | Description                                                          |
| --------------------- | --------- | -------------------------------------------------------------------- |
| `CacheEntryLike`      | interface | Cached-entry shape shared by page loaders and partial orchestration. |
| `CachedListEntryLike` | interface | Cached list-entry shape used when projecting a single list item.     |

## `@netscript/fresh/server`

Server-only utilities: the NetScript-managed Fresh app factory and Preact streaming SSR primitives.

### Functions and components

| Symbol                    | Kind     | Signature                                                           | Description                                                                |
| ------------------------- | -------- | ------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| `StreamErrorBoundary`     | function | `StreamErrorBoundary(props: StreamErrorBoundaryProps): object`      | Preact class component that catches rendering errors within its subtree.   |
| `createStreamingResponse` | function | `createStreamingResponse(vnode: StreamingRenderable, _): Response`  | Create a streaming HTTP `Response` from a Preact VNode tree.               |
| `defineFreshApp`          | function | `defineFreshApp(_): App`                                            | Create a NetScript-managed Fresh app with the baseline bootstrap defaults. |
| `renderToStream`          | function | `renderToStream(vnode: StreamingRenderable, _): StreamRenderResult` | Render a Preact VNode tree to a `ReadableStream` with Suspense streaming.  |

### Types

| Symbol                       | Kind       | Description                                                                |
| ---------------------------- | ---------- | -------------------------------------------------------------------------- |
| `App`                        | class      | Create an application instance that passes the incoming `Request`          |
| `DefineFreshAppOptions`      | interface  | Contract for NetScript-managed Fresh app bootstrap.                        |
| `FreshAppFactory`            | type alias | Factory callback that constructs the Fresh app instance.                   |
| `FreshAppFsRoutes`           | type alias | Adapter callback that registers file-system routes on a Fresh app.         |
| `FreshAppTelemetryAttribute` | type alias | Attribute value accepted by Fresh app telemetry bootstrap options.         |
| `FreshAppTelemetryOptions`   | interface  | Service identity and static attributes for `defineFreshApp` request spans. |
| `FreshConfig`                | interface  |                                                                            |
| `Middleware`                 | type alias | A middleware function is the basic building block of Fresh. It allows you  |
| `RouteConfig`                | interface  | Fresh route configuration emitted by pages and framework partial routes.   |
| `StreamBoundaryRenderable`   | type alias | Renderable content accepted by streaming error boundaries.                 |
| `StreamErrorBoundaryProps`   | interface  | Props for {@link StreamErrorBoundary}.                                     |
| `StreamRenderOptions`        | interface  | Options for streaming HTML rendering.                                      |
| `StreamRenderResult`         | interface  | Result of a streaming render operation.                                    |
| `StreamingRenderStream`      | interface  | Readable stream returned by the Preact streaming renderer.                 |
| `StreamingRenderable`        | type alias | Renderable Preact tree accepted by Fresh streaming helpers.                |
| `StreamingRenderer`          | type alias | Renderer port used by `renderToStream` to create an HTML byte stream.      |

## `@netscript/fresh/builders`

Fluent, typed page and partial builder surface (`definePage`, `definePartial`). Form types live on
`@netscript/fresh/form`, route contracts live on `@netscript/fresh/route`, and error payloads live on
`@netscript/fresh/error`. Legacy `Page*`, `PartialRouteConfig`, `RoutedPageDefinition`, and
`./builders` form convenience aliases remain exported with `@deprecated{removal: 0.2}` through
`0.1.0`.

### Functions and components

| Symbol               | Kind     | Signature                                                                     | Description                                                                |
| -------------------- | -------- | ----------------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| `definePage`         | function | `definePage(): DefinePageRootBuilder`                                         | Start a new typed page builder chain.                                      |
| `definePartial`      | function | `definePartial(options: DefinePartialOptions): DefinedPartialRoute`           | Define a framework-owned partial route backed by an async loader.          |
| `defineStatsPartial` | function | `defineStatsPartial(options: DefineStatsPartialOptions): DefinedPartialRoute` | Define a stats-only partial route backed by a context-free query function. |

### Canonical types

| Symbol                            | Kind       | Description                                                                         |
| --------------------------------- | ---------- | ----------------------------------------------------------------------------------- |
| `BoundGetLinkPropsInput`          | type alias | Input accepted by a route-bound `getLinkProps(...)` helper without `to`.            |
| `BoundLinkProps`                  | type alias | Props accepted by a route-bound `Link` component without `to`.                      |
| `ComponentLike`                   | interface  | Minimal component contract accepted by page and partial builders.                   |
| `CurrentRouteState`               | interface  | Current parsed route path and search state returned by route hooks.                 |
| `DefinePageBuildOptions`          | interface  | Build options accepted by `definePage().build(...)`.                                |
| `DefinePageBuilder`               | interface  | Canonical fluent page builder surface.                                              |
| `DefinePageCacheEntry`            | interface  | Minimal cache-entry shape accepted by page layer loaders.                           |
| `DefinePageDefinition`            | type alias | Canonical unrouted page definition returned by `definePage().build()`.              |
| `DefinePageFormConfigFor`         | type alias | Canonical form configuration accepted by `definePage().withForm(...)`.              |
| `DefinePageFormHandlerContext`    | type alias | Canonical form handler context exposed to `definePage().withForm(...)` callbacks.   |
| `DefinePageHandlers`              | type alias | Canonical handler map returned on `definePage().build().handler`.                   |
| `DefinePageHeaderResolver`        | type alias | Canonical header resolver accepted by `definePage().withHeader(...)`.               |
| `DefinePageHooks`                 | interface  | Hook bundle returned on routed page definitions produced by `definePage().build()`. |
| `DefinePageLayerConfig`           | type alias | Canonical configuration object accepted by `definePage().withLayer(...)`.           |
| `DefinePageLayerContext`          | type alias | Canonical runtime context shared by page loaders and method handlers.               |
| `DefinePageLayerDelivery`         | type alias | Delivery mode for a page layer.                                                     |
| `DefinePageLayerLoader`           | type alias | Canonical async loader accepted by `definePage().withLayer(...)`.                   |
| `DefinePageLayerMap`              | type alias | Layer props map keyed by layer id.                                                  |
| `DefinePageLayout`                | type alias | Canonical layout function accepted by `definePage().withLayout(...)`.               |
| `DefinePageLayoutContext`         | type alias | Canonical runtime context exposed to page layouts, metadata, and header resolvers.  |
| `DefinePageMetaDescriptor`        | interface  | Metadata descriptor accepted by `definePage().withMeta(...)`.                       |
| `DefinePageMetaResolver`          | type alias | Canonical metadata resolver accepted by `definePage().withMeta(...)`.               |
| `DefinePageMethod`                | type alias | HTTP methods accepted by `definePage().withHandler(...)`.                           |
| `DefinePageMethodHandler`         | type alias | Canonical handler function accepted by `definePage().withHandler(...)`.             |
| `DefinePageRenderContext`         | interface  | Request context variant exposed when a page handler can call `ctx.render(...)`.     |
| `DefinePageRequestContext`        | interface  | Typed request context exposed to page builders.                                     |
| `DefinePageResourceFactory`       | type alias | Canonical resource factory accepted by `withResource()` and `withResources()`.      |
| `DefinePageRootBuilder`           | interface  | Canonical root page builder returned by `definePage()`.                             |
| `DefinePageRoutedDefinition`      | type alias | Canonical routed page definition returned by `definePage().build(...)` with route.  |
| `DefinePageSchemaInput`           | type alias | Infer the input object accepted by a schema-like value.                             |
| `DefinePageSlot`                  | type alias | Canonical slot renderer exposed to page layouts.                                    |
| `DefinePageSlots`                 | type alias | Canonical map of slot renderers exposed to page layouts.                            |
| `DefinePageTelemetryConfig`       | interface  | Typed telemetry configuration accepted by `definePage().withTelemetry(...)`.        |
| `DefinePartialOptions`            | interface  | Options for creating a framework-owned partial route.                               |
| `DefineRoutedPartialOptions`      | interface  | Options for binding a partial to a generated route reference.                       |
| `DefineStatsPartialOptions`       | interface  | Options for creating a stats-only partial route.                                    |
| `DefinedPartialRoute`             | interface  | Materialized partial route contract returned by `definePartial()`.                  |
| `EmptyRecord`                     | type alias | Empty object shape used by page builders without typed state.                       |
| `FreshLinkAriaRole`               | type alias | Roles permitted on a navigation anchor across supported Preact versions.            |
| `FreshLinkAttributes`             | interface  | Fresh-compatible anchor attributes accepted by typed link helpers.                  |
| `FreshPartialLinkAttributes`      | interface  | Fresh-compatible partial navigation anchor attributes.                              |
| `GetLinkPropsInput`               | type alias | Input accepted by `getLinkProps(...)` for a typed route target.                     |
| `InferDefinePageLayerLoaderProps` | type alias | Infer the layer props produced by a page layer loader function.                     |
| `InferRoutePath`                  | type alias | Infer the typed path state from a route target.                                     |
| `InferRouteSearch`                | type alias | Infer the typed search state from a route target.                                   |
| `InferSchemaOutput`               | type alias | Infer the output object carried by a schema-like value.                             |
| `LinkProps`                       | type alias | Props accepted by the typed `Link` navigation component.                            |
| `PartialRouteContext`             | type alias | Request context exposed to a route-bound partial loader or handler.                 |
| `PartialRouteHandler`             | type alias | Method handler accepted by a route-bound partial.                                   |
| `PartialRouteHandlers`            | type alias | Method-handler map accepted by a route-bound partial.                               |
| `PathParamInput`                  | type alias | Raw path-parameter input keyed by dynamic segment name.                             |
| `PathParamSchema`                 | type alias | Minimal path-parameter schema contract accepted by `definePage()`.                  |
| `RouteSearchUpdate`               | type alias | Partial search-parameter update object or updater callback.                         |
| `SchemaParseFailure`              | interface  | Failed parse result returned by path and search parameter schemas.                  |
| `SchemaParseResult`               | type alias | Result returned by path and search parameter schemas.                               |
| `SchemaParseSuccess`              | interface  | Successful parse result returned by path and search parameter schemas.              |
| `SearchParamInput`                | type alias | Raw search-parameter input keyed by query parameter name.                           |
| `SearchParamSchema`               | type alias | Minimal search-parameter schema contract accepted by `definePage()`.                |
| `SearchParamValue`                | type alias | Raw search-parameter value accepted by route helpers.                               |
| `Simplify`                        | type alias | Flatten mapped and intersected object types for cleaner IntelliSense.               |
| `TypedRoutePathInput`             | type alias | Conditional path-parameter input required when a route has dynamic path segments.   |
| `TypedRoutePathOf`                | type alias | Extract the typed path state from a `TypedRouteTarget`.                             |
| `TypedRouteSearchOf`              | type alias | Extract the typed search state from a `TypedRouteTarget`.                           |
| `TypedRouteTarget`                | interface  | Minimal route target carrying pattern, optional schemas, and compile-time params.   |
| `UnknownRecord`                   | type alias | Generic object map used by resources and layer registries.                          |

### Deprecated `0.1.0` compatibility aliases (`@deprecated{removal: 0.2}`)

Legacy `Page*`, `PartialRouteConfig`, `RoutedPageDefinition`, `SchemaInput`, `SchemaOutput`, and
the 33 form convenience re-exports (`RuntimeFormState`, `FormReplyHelpers`, `FieldDescriptor`, etc.)
remain exported from `@netscript/fresh/builders` through `0.1.0` for backwards compatibility and are
scheduled for removal in `0.2.0`. Import canonical `DefinePage*` types from
`@netscript/fresh/builders`, form types from `@netscript/fresh/form`, route contracts (including
`PairedRouteTarget` and `RouteReference`) from `@netscript/fresh/route`, defer policies from
`@netscript/fresh/defer`, `RouteConfig` from `@netscript/fresh/server`, and `ErrorPrimitives` from
`@netscript/fresh/error`.

## `@netscript/fresh/route`

Explicit, typed route-contract surface: route contracts, path and search schemas, and navigation
helpers.

### Functions and components

| Symbol                   | Kind     | Signature                                                                                                                     | Description                                                            |
| ------------------------ | -------- | ----------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| `bindRoutePattern`       | function | `bindRoutePattern(contract: DefineRouteContract, routePattern: string, metadata?: RouteReferenceOptions): BoundRouteContract` | Bind a route contract to a concrete Fresh route pattern.               |
| `createRouteReference`   | function | `createRouteReference(routePattern: TRoutePattern, metadata?: RouteReferenceOptions): RouteReference`                         | Build a route reference directly from a Fresh route pattern.           |
| `defineEnumPathParam`    | function | `defineEnumPathParam(paramName: TParamName, values: TValues): EnumPathParamDefinition`                                        | Create a reusable enum-backed path param helper.                       |
| `defineRouteContract`    | function | `defineRouteContract(_): DefineRouteContract`                                                                                 | Define a typed route contract around optional path and search schemas. |
| `enumPathParamSchema`    | function | `enumPathParamSchema(paramName: TParamName, values: TValues): PathParamSchema`                                                | Create an enum-backed path schema for a single dynamic route segment.  |
| `fallback`               | function | `fallback(schema: TSchema, defaultValue: SchemaFieldOutput): TSchema`                                                         | Apply a fallback value to a Zod search-param field.                    |
| `paginationSearchSchema` | function | `paginationSearchSchema(_): PaginationSearchSchema`                                                                           | Create a pagination-aware search schema with typed defaults.           |

### Types

| Symbol                          | Kind       | Description                                                                     |
| ------------------------------- | ---------- | ------------------------------------------------------------------------------- |
| `BoundRouteContract`            | type alias | Bound route reference created from a route contract and concrete route pattern. |
| `DefineRouteContract`           | interface  | Public route contract produced by `defineRouteContract()`.                      |
| `DefineRouteContractOptions`    | interface  | Contract options for defining typed route path and search schemas.              |
| `EmptyRecord`                   | type alias | Empty object shape used by route helpers without typed params.                  |
| `EnumPathParamDefinition`       | interface  | Enum-backed path param definition returned by `defineEnumPathParam()`.          |
| `FreshLinkAttributes`           | interface  | Fresh-compatible anchor attributes returned by route helpers.                   |
| `FreshPartialLinkAttributes`    | interface  | Fresh-compatible partial link attributes returned by paired routes.             |
| `InferRouteContractPath`        | type alias | Infer the typed path state carried by a route contract or route reference.      |
| `InferRouteContractSearch`      | type alias | Infer the typed search state carried by a route contract or route reference.    |
| `InferRoutePatternPath`         | type alias | Infer typed path params directly from a Fresh route pattern.                    |
| `InferRoutePatternPathSegments` | type alias | Infer typed path params from the stripped Fresh route pattern.                  |
| `InferRoutePatternSegment`      | type alias | Infer one typed path segment from a Fresh route pattern segment.                |
| `PaginationSearchBaseShape`     | interface  | Base schema shape returned by `paginationSearchSchema()`.                       |
| `PaginationSearchSchema`        | interface  | Public facade for pagination-aware query string parsing.                        |
| `PaginationSearchSchemaOptions` | interface  | Options for the default pagination search schema.                               |
| `PaginationSearchState`         | interface  | Typed output produced by pagination search schemas.                             |
| `PairedRouteHrefArgs`           | type alias | Variadic args accepted by paired route href builders.                           |
| `PairedRouteHrefInput`          | type alias | Input accepted by paired page/partial route helpers.                            |
| `PairedRouteLinkPropsInput`     | type alias | Input accepted by paired-route `getLinkProps()`.                                |
| `PairedRouteTarget`             | interface  | Combined page/partial route helper returned by `route.withPartial(...)`.        |
| `PathParamInput`                | type alias | Raw path input keyed by dynamic segment name.                                   |
| `PathParamSchema`               | interface  | Minimal schema contract accepted for route path params.                         |
| `RouteContractTypeCarrier`      | interface  | Public type carrier used by route contracts and route references.               |
| `RouteHrefArgs`                 | type alias | Variadic args accepted by route href builders.                                  |
| `RouteHrefInput`                | type alias | Input accepted by `route.nav.makeHref()`.                                       |
| `RouteLinkComponentProps`       | type alias | Props accepted by the route-bound Fresh link component.                         |
| `RouteLinkPropsInput`           | type alias | Input accepted by `route.getLinkProps()`.                                       |
| `RouteNavigation`               | interface  | Minimal typed route navigation API exposed to consumers.                        |
| `RoutePathInput`                | type alias | Path input accepted by route href builders.                                     |
| `RouteReference`                | interface  | Stable route reference returned by route contracts and generated manifests.     |
| `RouteReferenceKind`            | type alias | Route metadata classification used by generated route manifests.                |
| `RouteReferenceOptions`         | interface  | Optional metadata attached to generated route references.                       |
| `RouteSearchUpdate`             | type alias | Input used when partially updating typed search state.                          |
| `SchemaField`                   | interface  | Structural schema contract accepted by pagination search helpers.               |
| `SchemaFieldOutput`             | type alias | Infer the output carried by a schema-like field.                                |
| `SchemaOutput`                  | type alias | Infer the output object carried by a route schema.                              |
| `SchemaParseFailure`            | interface  | Failed schema parse result.                                                     |
| `SchemaParseResult`             | type alias | Result returned by route path and search schemas.                               |
| `SchemaParseSuccess`            | interface  | Successful schema parse result.                                                 |
| `SearchParamInput`              | type alias | Raw search input keyed by query param name.                                     |
| `SearchParamSchema`             | interface  | Minimal schema contract accepted for route search params.                       |
| `SearchParamValue`              | type alias | Primitive search-param value accepted by route helpers.                         |
| `ShapeOutput`                   | type alias | Infer the resolved object output carried by a pagination schema shape.          |
| `StripLeadingSlash`             | type alias | Strip a leading slash from a Fresh route pattern.                               |
| `ValidatedRouteHref`            | type alias | Stable href string returned by validated route navigation helpers.              |

## `@netscript/fresh/navigation`

The [Fresh runtime](/reference/fresh-runtime/) orders page and region updates. It reads a
superseded response to completion and discards its changes. A newer page invalidates older
requests. Independent regions can finish in either order.

Use the coordinator to navigate or observe [committed routes](/web-layer/route/#observing-route-changes).
It leaves the browser's `fetch` and history methods intact. The last handle's `dispose()` detaches
the observer and waits for the partial responses it saw start, including speculative reads.
The document keeps handling links after the observer detaches.

`KeyedPartial` gives the Fresh boundary a Preact key derived from its name. Switching the name
remounts the region so that state from the previous region cannot follow it.

### Functions and components

| Symbol                                | Kind     | Signature                                                             | Description                                                              |
| ------------------------------------- | -------- | --------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| `installPartialNavigationCoordinator` | function | `installPartialNavigationCoordinator(): PartialNavigationCoordinator` | Install the coordinator for the current document and return its handle.  |
| `KeyedPartial`                        | function | `KeyedPartial(props: KeyedPartialProps): ComponentChild`              | Render a native Fresh partial boundary keyed by name for remount safety. |

### Types

| Symbol                         | Kind       | Description                                                                     |
| ------------------------------ | ---------- | ------------------------------------------------------------------------------- |
| `PartialNavigationCoordinator` | interface  | Coordinator handle: applies route changes and disposes, awaiting in-flight EOF. |
| `RouteChange`                  | interface  | An accepted history mutation: `kind` (push/replace/pop), `url`, and `state`.    |
| `KeyedPartialProps`            | interface  | Props for `KeyedPartial`: partial `name` and `mode`.                            |
| `ComponentChild`               | type alias | Structural child type, avoiding a hard Preact type dependency.                  |
| `ComponentChildren`            | type alias | One or many `ComponentChild` values.                                            |

## `@netscript/fresh/defer`

Deferred rendering primitives: server and island defer wrappers, policy resolution, and telemetry
spans.

### Functions and components

| Symbol                         | Kind     | Signature                                                                             | Description                                                                             |
| ------------------------------ | -------- | ------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| `DeferComponent`               | function | `DeferComponent(props: DeferComponentProps): object`                                  | Hidden client-side form that revalidates deferred regions when policy allows it.        |
| `DeferPage`                    | function | `DeferPage(props: DeferPageProps): object`                                            | Render a deferred region with optional server prewarm and telemetry hooks.              |
| `Deferred`                     | function | `Deferred(props: DeferredProps): DeferredRenderable`                                  | Promise-prop consumer for RFC-style deferred data.                                      |
| `buildDeferFormState`          | function | `buildDeferFormState(searchParams?: string, partialSearchParams?: string)`            | Build the hidden form state used by the defer island.                                   |
| `decideDeferClientAction`      | function | `decideDeferClientAction(input: DeferClientDecisionInput): DeferClientDecision`       | Decide whether the client island should submit or skip its deferred refresh form.       |
| `emitDeferCacheReadSpan`       | function | `emitDeferCacheReadSpan(input: DeferCacheReadSpanInput): Promise`                     | Emit a span for reading a defer region from cache.                                      |
| `emitDeferClientDecisionSpan`  | function | `emitDeferClientDecisionSpan(attributes: FreshDeferTelemetryAttributes): Promise`     | Emit a span for a client-side defer decision.                                           |
| `emitDeferPrewarmDispatchSpan` | function | `emitDeferPrewarmDispatchSpan(input: DeferPrewarmSpanInput, run): Promise`            | Emit a span that wraps a defer prewarm dispatch operation.                              |
| `emitStreamRenderSpan`         | function | `emitStreamRenderSpan(input: StreamRenderSpanInput, run): Promise`                    | Emit an OpenTelemetry span that wraps a streaming SSR render.                           |
| `resolveDeferPolicy`           | function | `resolveDeferPolicy(policy, staleTimeOverrideMs, staleStrategy): DeferPolicyResolved` | Resolve user policy input, stale overrides, and legacy strategy into a complete policy. |
| `resolveDetailDeferConfig`     | function | `resolveDetailDeferConfig(hasCompleteCache: boolean)`                                 | Resolve the detail-page stale window and defer policy for the current cache state.      |
| `sanitizeDeferSearchParams`    | function | `sanitizeDeferSearchParams(searchParams?: string)`                                    | Remove Fresh transport-only query parameters from a serialized query string.            |

### Constants

| Symbol                        | Kind  | Type               | Description                                                               |
| ----------------------------- | ----- | ------------------ | ------------------------------------------------------------------------- |
| `DEFER_POLICY`                | const |                    | Conventional defer policy profiles used by generated pages.               |
| `DEFER_STALE_MS`              | const |                    | Conventional stale windows used by generated CRUD pages.                  |
| `DETAIL_FORCE_REFRESH_POLICY` | const | `DeferPolicyInput` | Detail-page policy that preserves immediate consistency after navigation. |

### Types

| Symbol                          | Kind       | Description                                                                            |
| ------------------------------- | ---------- | -------------------------------------------------------------------------------------- |
| `DeferCacheReadSpanInput`       | interface  | Input attributes used by a defer cache-read span.                                      |
| `DeferClientDecision`           | interface  | Client-side deferred refresh decision.                                                 |
| `DeferClientDecisionInput`      | interface  | Inputs used to decide whether a deferred region should refresh on the client.          |
| `DeferClientDecisionReason`     | type alias | Reasons the client island can choose to submit or skip a deferred refresh.             |
| `DeferComponentProps`           | interface  | Props consumed by the hidden client-side defer form.                                   |
| `DeferPagePolicyInput`          | interface  | Policy overrides accepted by the page wrapper.                                         |
| `DeferPagePolicyProfile`        | type alias | Named defer policy profiles accepted by the page wrapper.                              |
| `DeferPageProps`                | interface  | Props for the `DeferPage` server wrapper.                                              |
| `DeferPageRenderable`           | type alias | Renderable content accepted by deferred page slots.                                    |
| `DeferPageRequestContextLike`   | interface  | Fresh request fields consumed by `DeferPage` without depending on app-local ctx types. |
| `DeferPolicyInput`              | interface  | Policy overrides that tune when deferred regions refresh.                              |
| `DeferPolicyProfile`            | type alias | Named policy profiles for deferred rendering freshness behavior.                       |
| `DeferPolicyResolved`           | interface  | Fully resolved defer policy used by server and island renderers.                       |
| `DeferPrewarmResult`            | interface  | Result metrics captured by a defer prewarm dispatch.                                   |
| `DeferPrewarmSpanInput`         | interface  | Input attributes used by a defer prewarm dispatch span.                                |
| `DeferredProps`                 | interface  | Props for the `Deferred` Suspense helper.                                              |
| `DeferredRenderFunction`        | type alias | Render function used to turn resolved deferred data into content.                      |
| `DeferredRenderable`            | type alias | Renderable content accepted by deferred Suspense slots.                                |
| `FreshDeferTelemetryAttributes` | type alias | Attribute map accepted by Fresh defer telemetry helpers.                               |
| `LegacyStaleStrategy`           | type alias | Legacy stale strategy accepted by older defer call sites.                              |
| `StreamRenderSpanInput`         | interface  | Input for a streaming render telemetry span.                                           |
| `StreamRenderSpanResult`        | interface  | Result metrics captured after the streaming render completes.                          |

## `@netscript/fresh/form`

Managed forms: CSRF, intents, progressive enhancement, pagination, and Standard Schema validation.

### Functions and components

| Symbol                          | Kind     | Signature                                                                                                                     | Description                                                                    |
| ------------------------------- | -------- | ----------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| `Form`                          | function | `Form(props: FormProps): object`                                                                                              | Render a managed form element with submission and CSRF hidden inputs.          |
| `FormRegion`                    | function | `FormRegion(props: FormRegionProps): object`                                                                                  | Render a Fresh partial boundary for form-driven updates.                       |
| `applyCollectionStrategy`       | function | `applyCollectionStrategy(props: TProps, strategy)`                                                                            | Apply collection update navigation metadata to intent button props.            |
| `applyIntentOperation`          | function | `applyIntentOperation(intent, values: TValues): TValues`                                                                      | Apply a collection intent to the submitted values.                             |
| `buildPaginationState`          | function | `buildPaginationState(searchParams: URLSearchParams, total: number, hasMore: boolean, defaultLimit: number): PaginationState` | Build a complete pagination state from URLSearchParams and query results.      |
| `collectionIntent`              | function | `collectionIntent(action, name: string, _): string`                                                                           | Serialize a collection intent into the native field value shape.               |
| `createEmptyFormErrors`         | function | `createEmptyFormErrors(): FormErrors`                                                                                         | Create an empty form error map.                                                |
| `createFormEnhancementSnapshot` | function | `createFormEnhancementSnapshot(state: RuntimeFormState): FormEnhancementSnapshot`                                             | Create a serializable client enhancement snapshot from runtime form state.     |
| `createStandardSchemaAdapter`   | function | `createStandardSchemaAdapter(schema: TSchema): FormSchemaAdapter`                                                             | Create a form schema adapter from any Standard Schema v1 compatible schema.    |
| `firstFieldError`               | function | `firstFieldError(errors: FormErrors, field: Extract)`                                                                         | Return the first error message for a field, if present.                        |
| `formDataToRawValues`           | function | `formDataToRawValues(formData: FormData): Record`                                                                             | Parse a `FormData` instance into a nested object.                              |
| `generateCsrfToken`             | function | `generateCsrfToken(): string`                                                                                                 | Generate a new CSRF token for a rendered form.                                 |
| `generateSubmissionId`          | function | `generateSubmissionId(): string`                                                                                              | Create a new form submission identifier.                                       |
| `getSubmissionHiddenInputProps` | function | `getSubmissionHiddenInputProps(submissionId: string)`                                                                         | Return the hidden input props for carrying an idempotent submission id.        |
| `normalizeFormValues`           | function | `normalizeFormValues(rawValues: Record): Partial`                                                                             | Normalize raw form values by converting empty strings to `undefined`.          |
| `parseFormIntent`               | function | `parseFormIntent(rawValues: Record)`                                                                                          | Parse an encoded form intent from raw posted values.                           |
| `readCsrfToken`                 | function | `readCsrfToken(request: Request)`                                                                                             | Read the current CSRF token, treating malformed cookies as a missing token.    |
| `resolveFormState`              | function | `resolveFormState(data: unknown, _): FormState`                                                                               | Resolve form state from route handler data.                                    |
| `resolvePagination`             | function | `resolvePagination(searchParams: URLSearchParams, defaultLimit: number): PaginationInput`                                     | Resolve pagination input from URLSearchParams.                                 |
| `setCsrfCookie`                 | function | `setCsrfCookie(headers: Headers, token: string, requestUrl?: URL): void`                                                      | Set the CSRF cookie on response headers.                                       |
| `submitIntent`                  | function | `submitIntent(_): string`                                                                                                     | Serialize a submit intent into the native field value shape.                   |
| `toFormErrors`                  | function | `toFormErrors(error: FormSchemaValidationError): FormErrors`                                                                  | Convert a Zod-like validation error into the canonical `FormErrors<T>` shape.  |
| `useFormEnhancement`            | function | `useFormEnhancement(snapshot: FormEnhancementSnapshot, _): FormEnhancementState`                                              | Manage progressive form enhancement state and client-side validation handlers. |
| `verifyCsrfToken`               | function | `verifyCsrfToken(cookieToken, formToken): boolean`                                                                            | Verify that the submitted token matches the cookie token.                      |

### Constants

| Symbol                     | Kind  | Type                | Description                                                                 |
| -------------------------- | ----- | ------------------- | --------------------------------------------------------------------------- |
| `CSRF_COOKIE_NAME`         | const | `ns_form_csrf`      | Cookie used to persist the current CSRF token between GET and POST.         |
| `CSRF_FIELD_NAME`          | const | `__csrf__`          | Hidden input field used to submit the CSRF token with the form payload.     |
| `INTENT_FIELD_NAME`        | const | `__intent__`        | Field name reserved for encoded form intents.                               |
| `SUBMISSION_ID_FIELD_NAME` | const | `__submission_id__` | Hidden field used to round-trip a submission identifier through form POSTs. |

### Types

| Symbol                         | Kind       | Description                                                                |
| ------------------------------ | ---------- | -------------------------------------------------------------------------- |
| `CollectionDescriptor`         | interface  | Descriptor for a collection field and its item intent buttons.             |
| `CollectionItem`               | interface  | Descriptor for one item in a collection field.                             |
| `CollectionKeyInputProps`      | interface  | Props for a hidden collection-key input.                                   |
| `CollectionKeyMap`             | type alias | Stable collection item keys by collection field path.                      |
| `ControlProps`                 | interface  | Props applied to an input, select, textarea, or compatible control.        |
| `DescriptionProps`             | interface  | Props applied to a field description element.                              |
| `EnhancedFormProps`            | interface  | Form element props after progressive enhancement handlers are attached.    |
| `ErrorFormReplyInit`           | interface  | Input used to construct an errored form reply.                             |
| `ErrorProps`                   | interface  | Props applied to a field error element.                                    |
| `FieldConstraints`             | interface  | HTML constraint attributes derived from a schema field.                    |
| `FieldDescriptor`              | interface  | Descriptor for one form field and its generated props.                     |
| `FieldDescriptorMap`           | type alias | Field descriptors keyed by form value path.                                |
| `FormCollectionStrategy`       | type alias | Client/server ownership policy for a collection field.                     |
| `FormCollectionStrategyMode`   | type alias | Progressive enhancement strategy for collection fields.                    |
| `FormContent`                  | type alias | Renderable content accepted by form helper components.                     |
| `FormCsrfInputProps`           | interface  | Props for the hidden CSRF token input.                                     |
| `FormElementProps`             | interface  | Props applied to the root form element.                                    |
| `FormEnhancementOptions`       | interface  | Options used to progressively enhance a rendered form.                     |
| `FormEnhancementSnapshot`      | interface  | Snapshot consumed by progressive enhancement code for one form.            |
| `FormEnhancementState`         | interface  | Runtime state returned by the progressive form enhancement hook.           |
| `FormErrorMessages`            | type alias | Ordered validation messages for a field or form.                           |
| `FormErrors`                   | type alias | Field-level error map produced by validation or error normalization.       |
| `FormFieldErrors`              | type alias | Canonical field and form error map for submitted values.                   |
| `FormFieldPath`                | type alias | Dot-path name for a field in nested form values.                           |
| `FormIntent`                   | interface  | Structured representation of an encoded form intent.                       |
| `FormIntentResult`             | interface  | Result returned after applying an encoded form intent.                     |
| `FormPageInvalidateContext`    | interface  | Deprecated (`@deprecated{removal: 0.2}`) invalidation context; use `definePage().withForm({ invalidate })`. |
| `FormPageMode`                 | type alias | Mode used by page-owned create/edit forms.                                                                  |
| `FormPageProps`                | interface  | Deprecated (`@deprecated{removal: 0.2}`) transitional page-form props; use `RuntimeFormState`.              |
| `FormProps`                    | interface  | Props accepted by the managed form component.                              |
| `FormRegionProps`              | interface  | Props accepted by the form partial-region helper.                          |
| `FormReplyHelpers`             | interface  | Factory helpers for constructing typed form submission results.            |
| `FormReplyInit`                | interface  | Base input used to construct a form reply state.                           |
| `FormSchemaAdapter`            | interface  | Validation boundary abstraction for forms.                                 |
| `FormSchemaParseFailure`       | interface  | Failed schema parse result normalized for the form runtime.                |
| `FormSchemaParseResult`        | type alias | Adapter-safe parse result used by the canonical form runtime.              |
| `FormSchemaParseSuccess`       | interface  | Successful schema parse result.                                            |
| `FormSchemaValidationError`    | interface  | Minimal contract for a validation error that can be flattened into         |
| `FormState`                    | interface  | Lightweight form state used by the currently shipped helper surface.       |
| `FormStateLike`                | type alias | Server or client snapshot state accepted by the managed form component.    |
| `FormSubmissionErrorResult`    | interface  | Errored form submission state.                                             |
| `FormSubmissionInitialResult`  | interface  | Initial form submission state.                                             |
| `FormSubmissionInvalidResult`  | interface  | Invalid form submission state.                                             |
| `FormSubmissionRedirectResult` | interface  | Redirect form submission state.                                            |
| `FormSubmissionResult`         | type alias | Union of all form submission result states.                                |
| `FormSubmissionSuccessResult`  | interface  | Successful form submission state.                                          |
| `FormValues`                   | type alias | Generic constraint for form value objects.                                 |
| `IntentButtonProps`            | interface  | Props for an intent submit button generated by a form field helper.        |
| `InvalidFormReplyInit`         | interface  | Input used to construct an invalid form reply.                             |
| `LabelProps`                   | interface  | Props applied to a field label.                                            |
| `PaginationInput`              | interface  | Parsed pagination input derived from URLSearchParams.                      |
| `PaginationState`              | interface  | Full pagination state including total count and original search params.    |
| `RedirectFormReplyInit`        | interface  | Input used to construct a redirect form reply.                             |
| `RuntimeFormState`             | interface  | Runtime state passed to a form layer component.                            |
| `SchemaIntrospector`           | interface  | Vendor-specific schema metadata extractor.                                 |
| `StandardSchemaInput`          | type alias | Infer the input value type from a Standard Schema.                         |
| `StandardSchemaIssue`          | interface  | Validation issue reported by a Standard Schema compatible library.         |
| `StandardSchemaOutput`         | type alias | Infer the output value type from a Standard Schema.                        |
| `StandardSchemaPathSegment`    | type alias | Path segment shape accepted by Standard Schema issues.                     |
| `StandardSchemaResult`         | type alias | Validation result returned by a Standard Schema compatible schema.         |
| `StandardSchemaV1`             | interface  | Structural Standard Schema v1 contract consumed by the form adapter.       |
| `SuccessFormReplyInit`         | interface  | Input used to construct a successful form reply.                           |

## `@netscript/fresh/error`

Explicit error-handling surface: normalized error payloads, loader fallbacks, and error display
components.

### Functions and components

| Symbol                      | Kind     | Signature                                                     | Description                                                                      |
| --------------------------- | -------- | ------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| `ErrorDisplay`              | function | `ErrorDisplay(props: ErrorDisplayProps): ErrorDisplayContent` | Render normalized Fresh error data with an overridable presentation slot.        |
| `InlineError`               | function | `InlineError(props): ErrorDisplayContent`                     | Render normalized Fresh error data in a compact inline layout.                   |
| `classifyErrorType`         | function | `classifyErrorType(status: number): ErrorType`                | Classify an HTTP status code into the Fresh error taxonomy.                      |
| `errorHandler`              | function | `errorHandler(loader, fallback: T)`                           | Wrap a loader and return fallback data when it throws.                           |
| `extractData`               | function | `extractData(result: LoaderResult): T`                        | Extract success data after the caller has checked `hasError()`.                  |
| `extractDataWithFallback`   | function | `extractDataWithFallback(result: LoaderResult): T`            | Extract fallback data from an errored loader result.                             |
| `extractErrorData`          | function | `extractErrorData(error: unknown): ErrorData`                 | Extract a normalized Fresh error payload from any thrown value.                  |
| `extractErrorWithFallback`  | function | `extractErrorWithFallback(result: LoaderResult)`              | Extract normalized error data and fallback data from an errored loader result.   |
| `getDefaultMessage`         | function | `getDefaultMessage(status: number): string`                   | Return the default user-facing message for a known HTTP status code.             |
| `hasError`                  | function | `hasError(result: LoaderResult): result is`                   | Return whether a loader result contains normalized error data and fallback data. |
| `isRetryable`               | function | `isRetryable(status: number, type: ErrorType): boolean`       | Return whether a status and type combination should offer retry affordances.     |
| `safeParseData`             | function | `safeParseData(result: LoaderResult)`                         | Return success data or `null` when the loader result contains an error.          |
| `safeParseDataWithFallback` | function | `safeParseDataWithFallback(result: LoaderResult): T`          | Return success data or fallback data from a loader result.                       |

### Types

| Symbol                | Kind       | Description                                                                   |
| --------------------- | ---------- | ----------------------------------------------------------------------------- |
| `ErrorData`           | interface  | Normalized error payload for loaders, handlers, and error displays.           |
| `ErrorDisplayContent` | type alias | Renderable content accepted and returned by Fresh error display helpers.      |
| `ErrorDisplayProps`   | interface  | Props accepted by the default Fresh error display component.                  |
| `ErrorPrimitives`     | interface  | Shared error-display payload used by package-owned and app-owned error views. |
| `ErrorType`           | type alias | HTTP-derived error category used by Fresh error rendering helpers.            |
| `LoaderResult`        | type alias | Loader result returned by `errorHandler()`.                                   |

## `@netscript/fresh/streams`

Client SDK for end-to-end durable streams backed by a TanStack DB StreamDB.

### Functions and components

| Symbol                               | Kind     | Signature                                                                                                                     | Description                                                                                                                                     |
| ------------------------------------ | -------- | ----------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| `createNetScriptStreamDB`            | function | `createNetScriptStreamDB(options: NetScriptStreamDBOptions): NetScriptStreamDB`                                               | Create a NetScript-configured TanStack DB-backed StreamDB.                                                                                      |
| `createNetScriptStreamEventSourceV1` | function | `createNetScriptStreamEventSourceV1(options: CreateNetScriptStreamEventSourceOptionsV1): NetScriptStreamEventSourceBindingV1` | Create a schema-validated native `EventSource` binding in direct (`streamPath`) or authorizing proxy (`proxyUrl`) single-offset-authority mode. |
| `useLiveQuery`                       | function | `useLiveQuery(queryFactory: NetScriptLiveQueryFactory, deps?): NetScriptLiveQueryResult`                                      | Run a TanStack DB live query through the NetScript Fresh streams surface.                                                                       |
| `useLiveSuspenseQuery`               | function | `useLiveSuspenseQuery(queryFactory: NetScriptLiveQueryFactory, deps?): NetScriptLiveQueryResult`                              | Run a TanStack DB suspense live query through the NetScript Fresh streams surface.                                                              |

### Types

| Symbol                                      | Kind       | Description                                                                                                          |
| ------------------------------------------- | ---------- | -------------------------------------------------------------------------------------------------------------------- |
| `CreateNetScriptStreamEventSourceOptionsV1` | type alias | Mutually exclusive direct (`streamPath`/`baseUrl`) or proxy (`proxyUrl`) options with single authoritative `offset`. |
| `NetScriptEventSourceFactoryV1`             | type alias | Factory seam for constructing native `EventSource` or compatible test doubles.                                       |
| `NetScriptStreamEventSourceBindingV1`       | interface  | Disposable `EventSource` binding plus the resolved SSE URL it consumes.                                              |
| `NetScriptLiveQueryFactory`                 | type alias | Function that builds a live query from the upstream query builder.                                                   |
| `NetScriptLiveQueryResult`                  | interface  | Result returned by NetScript live-query wrappers.                                                                    |
| `NetScriptStateSchema`                      | type alias | NetScript-owned state schema accepted by the stream DB factory.                                                      |
| `NetScriptStreamDB`                         | interface  | Stream database handle: `collections`, `preload`, `status`, `onStatusChange`, `restart`, `stop` and `dispose`.       |
| `NetScriptStreamDBFactory`                  | type alias | Factory port used to create a durable stream DB handle.                                                              |
| `NetScriptStreamDBFactoryInput`             | interface  | Input passed to the underlying stream DB factory port.                                                               |
| `NetScriptStreamDBFailure`                  | interface  | Cause of the status `failed`: `error` and `restartable`.                                                             |
| `NetScriptStreamDBOptions`                  | interface  | Options for `createNetScriptStreamDB`.                                                                               |
| `NetScriptStreamDBReconnectOptions`         | interface  | Finite retry policy: `maxRetries`, `initialDelayMs` and `maxDelayMs`.                                                |
| `NetScriptStreamDBStatus`                   | type alias | Status of the default consumer, also passed to `onStatusChange` listeners.                                           |
| `NetScriptStreamStateDefinition`            | type alias | NetScript-owned durable stream state definition.                                                                     |

## `@netscript/fresh/ai`

Browser-safe durable-chat connections, One-Projection Law reducers (`projectChatSnapshot`),
canonical A2UI v1.0 / MCP App durable chunk encoders (`netscript.chat.a2ui` /
`netscript.chat.mcp_app`), Turn 2+ model-history redaction (`projectHistoryForModel`), session
responses, and chat stream proxies.

### Functions and constants

| Symbol                           | Kind     | Signature                                                                  | Description                                                                                                    |
| -------------------------------- | -------- | -------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| `createNetScriptChatConnection`  | function | `createNetScriptChatConnection(options): NetScriptChatConnection`          | Open a live durable chat session connection with idempotent teardown.                                          |
| `toNetScriptChatResponse`        | function | `toNetScriptChatResponse(options): Promise<Response>`                      | Persist client messages and assistant chunks into a durable chat session response.                             |
| `resolveChatSnapshot`            | function | `resolveChatSnapshot(options): Promise<NetScriptChatSnapshot>`             | Materialize a durable chat session for SSR first paint through `projectChatSnapshot`.                          |
| `projectChatSnapshot`            | function | `projectChatSnapshot(messages, options?): { messages, renderParts }`       | Single deterministic projection reducer shared by seed and live paths (text, tool, `a2ui-surface`, `mcp-app`). |
| `createNetScriptChatStreamProxy` | function | `createNetScriptChatStreamProxy(options): NetScriptChatStreamProxyHandler` | Build a Fresh route handler proxying durable chat streams with optional revocable authorization.               |
| `createChatA2uiChunk`            | function | `createChatA2uiChunk(payload)`                                             | Encode a canonical `netscript.chat.a2ui` durable stream `CUSTOM` chunk.                                        |
| `createAgentA2uiEncoder`         | function | `createAgentA2uiEncoder({ messageId }): AgentA2uiEncoder`                  | Turn the A2UI chunks of an agent loop into `netscript.chat.a2ui` chunks for one assistant message.             |
| `createChatMcpAppChunk`          | function | `createChatMcpAppChunk(payload)`                                           | Encode a canonical `netscript.chat.mcp_app` durable stream `CUSTOM` chunk.                                     |
| `projectHistoryForModel`         | function | `projectHistoryForModel(messages, options?)`                               | Strip `'host-only'` A2UI `dataModel` values and raw error messages before Turn 2+ LLM history conversion.      |
| `NETSCRIPT_CHAT_A2UI_CHUNK`      | constant | `'netscript.chat.a2ui'`                                                    | Canonical durable stream `CUSTOM` chunk name for A2UI v1.0 surface events.                                     |
| `NETSCRIPT_CHAT_MCP_APP_CHUNK`   | constant | `'netscript.chat.mcp_app'`                                                 | Canonical durable stream `CUSTOM` chunk name for MCP App attachments.                                          |
| `NetScriptChatProducerError`     | class    | `class NetScriptChatProducerError extends Error`                           | Typed error thrown when a fenced chat writer loses epoch ownership.                                            |

### Key types

`RenderPart`, `ProjectChatSnapshotOptions`, `TypedResultA2uiProjector`, `ChatA2uiCustomPayload`,
`ChatA2uiStreamStatus`, `AgentA2uiEncoder`, `AgentA2uiEncoderOptions`, `ChatMcpAppCustomPayload`,
`DurableA2uiSurfacePart`, `DurableA2uiSurfaceState`, `DurableMcpAppPart`,
`ProjectHistoryForModelOptions`,
`NetScriptChatSnapshot`, `NetScriptChatConnection`, `NetScriptChatProducer`.

## `@netscript/fresh/ai/sandbox`

Server-only two-origin MCP Apps (`2026-01-26`) sandbox proxy, server-held App Invocation Grants,
delegated MCP tool/resource call handler, and A2UI v1.0 Surface Capability Ledger + atomic Approval
Intent action handler.

### Functions and constants

| Symbol                               | Kind     | Signature                                                                                 | Description                                                                                                                                                           |
| ------------------------------------ | -------- | ----------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `createMcpSandboxHandler`            | function | `createMcpSandboxHandler(options): (req: Request) => Promise<Response>`                   | Serve a cookieless two-origin double-iframe proxy (`mode: 'proxy'`) or hardened `sandbox allow-scripts` direct resource (`mode: 'direct-resource'`).                  |
| `createMcpAppCallHandler`            | function | `createMcpAppCallHandler(options): (req: Request) => Promise<Response>`                   | Handle authorized MCP App `tools/call` and `resources/read` requests with body cap, CSRF, server-held grants, `_meta.ui.visibility`, and delegated `resolveClient`.   |
| `createA2uiActionHandler`            | function | `createA2uiActionHandler(options): (req: Request) => Promise<Response>`                   | Handle authorized A2UI v1.0 `RendererToAgentMessage` POSTs with body cap, CSRF, Surface Capability Ledger, `functionCallId` correlation, and atomic Approval Intents. |
| `mintMcpAppInvocationGrant`          | function | `mintMcpAppInvocationGrant(input): McpAppInvocationGrant`                                 | Mint a frozen server-held invocation grant scoping `serverId`, `resourceUri`, `allowedTools`, and principal/session binding.                                          |
| `createInMemoryMcpAppGrantStore`     | function | `createInMemoryMcpAppGrantStore(options?): McpAppGrantStore`                              | Create an expiring in-memory store for server-held MCP App invocation grants.                                                                                         |
| `signMcpAppGrantToken`               | function | `signMcpAppGrantToken(grant, secret): Promise<string>`                                    | Sign an invocation grant using HMAC-SHA256.                                                                                                                           |
| `verifyMcpAppGrantToken`             | function | `verifyMcpAppGrantToken(token, secret, options?): Promise<McpAppInvocationGrant \| null>` | Verify an HMAC-SHA256 grant token with constant-time comparison and expiry check.                                                                                     |
| `createInMemoryA2uiCapabilityLedger` | function | `createInMemoryA2uiCapabilityLedger(options?): A2uiSurfaceCapabilityLedger`               | Track offered A2UI surface actions/functions and pending `functionCallId` ownership per principal/tenant/session.                                                     |
| `mintA2uiApprovalIntent`             | function | `mintA2uiApprovalIntent(input): Promise<A2uiApprovalIntent>`                              | Mint a `'pending'` single-use approval intent bound to a deterministic SHA-256 `canonicalArgsHash`.                                                                   |
| `createInMemoryApprovalIntentStore`  | function | `createInMemoryApprovalIntentStore(options?): A2uiApprovalIntentStore`                    | Atomically consume single-use approval intents (`pending -> consumed`) with concurrent duplicate protection.                                                          |
| `canonicalizeForHash`                | function | `canonicalizeForHash(value): string`                                                      | Deterministically serialize JSON with sorted keys for approval argument binding.                                                                                      |
| `computeCanonicalArgsHash`           | function | `computeCanonicalArgsHash(value): Promise<string>`                                        | Compute lowercase hex SHA-256 digest over canonicalized JSON arguments.                                                                                               |
| `DEFAULT_MAX_JSON_BODY_BYTES`        | constant | `65536`                                                                                   | Default raw UTF-8 HTTP JSON body byte cap enforced before `JSON.parse`.                                                                                               |

### Key types

`McpSandboxHandlerOptions`, `McpSandboxProxyOptions`, `McpSandboxDirectResourceOptions`,
`McpAppCallHandlerOptions`, `McpAppCallDelegatedClient`, `McpAppInvocationGrant`,
`McpAppGrantStore`, `A2uiActionHandlerOptions`, `A2uiSurfaceCapabilityLedger`, `A2uiApprovalIntent`,
`A2uiApprovalIntentStore`, `SandboxPrincipal`, `SandboxAuthorizeHook`, `SandboxCsrfOptions`.

## `@netscript/fresh/query`

TanStack Query hooks and hydration helpers scoped to Fresh islands.

### Functions and components

| Symbol                           | Kind     | Signature                                                                                        | Description                                                                                |
| -------------------------------- | -------- | ------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------ |
| `HydrationBoundary`              | function | `HydrationBoundary(props: HydrationBoundaryProps): object`                                       | Hydrate the island QueryClient from direct state or a JSON script tag.                     |
| `QueryHydrationScript`           | function | `QueryHydrationScript(props: QueryHydrationScriptProps): object`                                 | Render a JSON script tag containing dehydrated query state.                                |
| `QueryIsland`                    | function | `QueryIsland(props: QueryIslandProps): object`                                                   | Island-level TanStack Query provider.                                                      |
| `dehydrateQueryClient` | function | `dehydrateQueryClient(client, options?): DehydratedState` | Serialize successful queries with the oRPC v2 codec. Request clients exclude mutations. |
| `getIslandQueryClient` | function | `getIslandQueryClient(): IslandQueryClient` | Get the tab's shared client. Throws on the server. |
| `hydrateFromDehydrated` | function | `hydrateFromDehydrated(client, state, options?): void` | Validate and decode a complete snapshot before writing to the cache. |
| `resetIslandQueryClient`         | function | `resetIslandQueryClient(): void`                                                                 | Reset the browser island `QueryClient` singleton.                                                                 |
| `useInfiniteQuery`               | function | `useInfiniteQuery(options: IslandInfiniteQueryOptions): IslandInfiniteQueryResult`               | Run an island infinite query through the canonical NetScript Fresh query surface.          |
| `useIsFetching`                  | function | `useIsFetching(filters?: IslandQueryFilters): number`                                            | Count active island queries matching the optional filters.                                 |
| `useIsMutating`                  | function | `useIsMutating(filters?: IslandQueryFilters): number`                                            | Count active island mutations matching the optional filters.                               |
| `useIslandInfiniteQuery`         | function | `useIslandInfiniteQuery(options: IslandInfiniteQueryOptions): IslandInfiniteQueryResult`         | Run an island infinite query through the shared NetScript Fresh QueryClient.               |
| `useIslandMutation`              | function | `useIslandMutation(options: IslandMutationOptions): IslandMutationResult`                        | Run an island mutation through the shared NetScript Fresh QueryClient.                     |
| `useIslandQuery`                 | function | `useIslandQuery(options: IslandQueryOptions): IslandQueryResult`                                 | Run an island query through the shared NetScript Fresh QueryClient.                        |
| `useIslandSuspenseInfiniteQuery` | function | `useIslandSuspenseInfiniteQuery(options: IslandInfiniteQueryOptions): IslandInfiniteQueryResult` | Run a suspense island infinite query through the shared NetScript Fresh QueryClient.       |
| `useIslandSuspenseQuery`         | function | `useIslandSuspenseQuery(options: IslandQueryOptions): IslandSuspenseQueryResult`                 | Run a suspense island query through the shared NetScript Fresh QueryClient.                |
| `useLiveQuery`                   | function | `useLiveQuery(queryFactory: IslandLiveQueryFactory, deps?): IslandLiveQueryResult`               | Run an island live query through the NetScript Fresh query surface.                        |
| `useLiveSuspenseQuery`           | function | `useLiveSuspenseQuery(queryFactory: IslandLiveQueryFactory, deps?): IslandLiveQueryResult`       | Run an island suspense live query through the NetScript Fresh query surface.               |
| `useMutation`                    | function | `useMutation(options: IslandMutationOptions): IslandMutationResult`                              | Run an island mutation through the canonical NetScript Fresh query surface.                |
| `useQuery`                       | function | `useQuery(options: IslandQueryOptions): IslandQueryResult`                                       | Run an island query through the canonical NetScript Fresh query surface.                   |
| `useQueryClient`                 | function | `useQueryClient(): IslandQueryClient`                                                            | Return the active island QueryClient handle.                                               |
| `useSuspenseInfiniteQuery`       | function | `useSuspenseInfiniteQuery(options: IslandInfiniteQueryOptions): IslandInfiniteQueryResult`       | Run an island suspense infinite query through the canonical NetScript Fresh query surface. |
| `useSuspenseQuery`               | function | `useSuspenseQuery(options: IslandQueryOptions): IslandSuspenseQueryResult`                       | Run an island suspense query through the canonical NetScript Fresh query surface.          |

### Constants

| Symbol                              | Kind  | Type                        | Description                                                  |
| ----------------------------------- | ----- | --------------------------- | ------------------------------------------------------------ |
| `DEFAULT_QUERY_HYDRATION_SCRIPT_ID` | const | `__netscript_query_state__` | Default script id used for serialized NetScript query state. |

### Types

| Symbol                       | Kind       | Description                                                        |
| ---------------------------- | ---------- | ------------------------------------------------------------------ |
| `DehydratedState`            | interface  | State produced by server-side query dehydration.                   |
| `HydrationBoundaryProps`     | interface  | Props for `HydrationBoundary`.                                     |
| `InitialDataFor`             | type alias | Extract initial data from a query-options object.                  |
| `IslandInfiniteQueryOptions` | interface  | Options accepted by `useIslandInfiniteQuery`.                      |
| `IslandInfiniteQueryResult`  | interface  | Result of an island infinite query hook call.                      |
| `IslandLiveQueryFactory`     | type alias | Function that builds a live query from the upstream query builder. |
| `IslandLiveQueryResult`      | interface  | Result returned by NetScript live-query wrappers.                  |
| `IslandMutationOptions`      | interface  | Options accepted by `useIslandMutation`.                           |
| `IslandMutationResult`       | interface  | Result of an island mutation hook call.                            |
| `IslandQueryClient`          | interface  | Client handle returned by the island query-client factory.         |
| `IslandQueryFilters`         | interface  | Filters accepted by query/mutation activity counters.              |
| `IslandQueryOptions`         | interface  | Options accepted by `useIslandQuery`.                              |
| `IslandQueryResult`          | interface  | Result of an island query hook call.                               |
| `IslandSuspenseQueryResult`  | interface  | Result of a suspense island query hook call.                       |
| `LoaderData`                 | type alias | Resolve the awaited return value from a Fresh route loader.        |
| `QueryHydrationScriptProps`  | interface  | Props for `QueryHydrationScript`.                                  |
| `QueryIslandChildren`        | type alias | Renderable children accepted by the query island provider.         |
| `QueryIslandProps`           | interface  | Props for the `QueryIsland` wrapper.                               |
| `QueryJsonValue`             | type alias | JSON-compatible value accepted by island query hydration helpers.  |
| `QueryKey`                   | type alias | Stable query key shape used by NetScript Fresh query wrappers.     |

## `@netscript/fresh/query/ssr`

Each loader owns a query cache. See [loader cancellation](/web-layer/query/#limit-the-lifetime-of-loader-queries).

### Functions and components

| Symbol | Kind | Signature | Description |
| --- | --- | --- | --- |
| `createSsrQueryClient` | function | `createSsrQueryClient(options?): SsrQueryClient` | Create a request client and dispose it with `await using` or `dispose()`. |
| `withSsrQueryClient` | function | `withSsrQueryClient(options?, run): Promise<TResult>` | Run a loader and dispose its client even when it throws. |

### Types

| Symbol | Kind | Description |
| --- | --- | --- |
| `SsrQueryClient` | type | Request client with a cancellation signal and asynchronous disposal. |
| `SsrQueryClientOptions` | interface | Parent signal, deadline, freshness, cache retention, and serializer settings. |
| `SsrQueryFnClient` | type | TanStack client passed to a query function. |
| `DehydrateQueryClientOptions` | interface | Serializer settings and optional metadata and mutation inclusion. |
| `DehydratedStateCodec` | type | Wire format identifier for serialized query data. |
| `HydrateFromDehydratedOptions` | interface | Serializer settings for restoring query data. |

## `@netscript/fresh/interactive`

Browser-facing interactive helpers using the Suspense throw-promise protocol.

### Functions and components

| Symbol            | Kind     | Signature                            | Description                                                      |
| ----------------- | -------- | ------------------------------------ | ---------------------------------------------------------------- |
| `resolvedPromise` | function | `resolvedPromise(value: T): Promise` | Create a promise already primed as fulfilled for `usePromise()`. |
| `usePromise`      | function | `usePromise(promise: Promise): T`    | Read a promise using the Suspense throw-promise protocol.        |

## `@netscript/fresh/vite`

The NetScript Fresh Vite plugin for aliases, env mapping, and route manifest generation.

### Functions and components

| Symbol                      | Kind     | Signature                                           | Description                                                                           |
| --------------------------- | -------- | --------------------------------------------------- | ------------------------------------------------------------------------------------- |
| `createNetScriptVitePlugin` | function | `createNetScriptVitePlugin(_): NetScriptVitePlugin` | Create the NetScript Fresh Vite plugin for aliases, env mapping, and route manifests. |

### Types

| Symbol                          | Kind      | Description                                                                   |
| ------------------------------- | --------- | ----------------------------------------------------------------------------- |
| `NetScriptRouteManifestOptions` | interface | Options controlling the NetScript route manifest generator.                   |
| `NetScriptViteAlias`            | interface | Resolved Vite alias entry generated or accepted by the NetScript Vite plugin. |
| `NetScriptViteEnvMapping`       | interface | Environment variable mapping injected into `import.meta.env`.                 |
| `NetScriptVitePlugin`           | interface | Package-owned view of the Vite plugin hooks used by NetScript Fresh.          |
| `NetScriptVitePluginOptions`    | interface | Options accepted by the NetScript Fresh Vite plugin.                          |

## `@netscript/fresh/testing`

Testing fixtures: mock route contexts and defer policies for consumer tests.

### Functions and components

| Symbol                   | Kind     | Signature                                     | Description                                                                |
| ------------------------ | -------- | --------------------------------------------- | -------------------------------------------------------------------------- |
| `createMockDeferPolicy`  | function | `createMockDeferPolicy(_)`                    | Create a defer policy fixture accepted by defer-region helpers.            |
| `createMockRouteContext` | function | `createMockRouteContext(_): MockRouteContext` | Create a minimal page context fixture for route, loader, and layout tests. |

### Types

| Symbol                    | Kind       | Description                                                      |
| ------------------------- | ---------- | ---------------------------------------------------------------- |
| `MockDeferPolicyInput`    | interface  | Mock defer policy override accepted by defer test fixtures.      |
| `MockDeferPolicyProfile`  | type alias | Mock defer policy profile names accepted by defer test fixtures. |
| `MockRouteContext`        | interface  | Mock route context returned by `createMockRouteContext()`.       |
| `MockRouteContextOptions` | interface  | Options used to construct a route context fixture.               |
