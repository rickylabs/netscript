/**
 * Fluent builder entry point for `@netscript/fresh`.
 *
 * Route contracts live on `@netscript/fresh/route` and form types live on
 * `@netscript/fresh/form`. Legacy `Page*` aliases remain exported with
 * `@deprecated{removal: 0.2}` through `0.1.0`.
 *
 * @module
 */

import {
  definePage as definePageImpl,
  type DefinePageRootBuilder,
  type EmptyRecord,
} from './define-page/mod.ts';
import {
  type DefinedPartialRoute,
  defineStatsPartial as defineStatsPartialImpl,
  type DefineStatsPartialOptions,
} from './define-partial.tsx';

export type {
  BoundGetLinkPropsInput,
  BoundLinkProps,
  ComponentLike,
  CurrentRouteState,
  DefinePageBuilder,
  DefinePageBuildOptions,
  DefinePageCacheEntry,
  DefinePageDefinition,
  DefinePageFormConfigFor,
  DefinePageFormHandlerContext,
  DefinePageHandlers,
  DefinePageHeaderResolver,
  DefinePageHooks,
  DefinePageLayerConfig,
  DefinePageLayerContext,
  DefinePageLayerDelivery,
  DefinePageLayerLoader,
  DefinePageLayerMap,
  DefinePageLayout,
  DefinePageLayoutContext,
  DefinePageMetaDescriptor,
  DefinePageMetaResolver,
  DefinePageMethod,
  DefinePageMethodHandler,
  DefinePageRenderContext,
  DefinePageRequestContext,
  DefinePageResourceFactory,
  DefinePageRootBuilder,
  DefinePageRoutedDefinition,
  DefinePageSchemaInput,
  DefinePageSlot,
  DefinePageSlots,
  DefinePageTelemetryConfig,
  EmptyRecord,
  FreshLinkAriaRole,
  FreshLinkAttributes,
  FreshPartialLinkAttributes,
  GetLinkPropsInput,
  InferDefinePageLayerLoaderProps,
  InferRoutePath,
  InferRouteSearch,
  InferSchemaOutput,
  LinkProps,
  PathParamInput,
  PathParamSchema,
  RouteSearchUpdate,
  SchemaParseFailure,
  SchemaParseResult,
  SchemaParseSuccess,
  SearchParamInput,
  SearchParamSchema,
  SearchParamValue,
  Simplify,
  TypedRoutePathInput,
  TypedRoutePathOf,
  TypedRouteSearchOf,
  TypedRouteTarget,
  UnknownRecord,
} from './define-page/mod.ts';

export type {
  DefinedPartialRoute,
  DefinePartialOptions,
  DefineRoutedPartialOptions,
  DefineStatsPartialOptions,
  PartialRouteContext,
  PartialRouteHandler,
  PartialRouteHandlers,
} from './define-partial.tsx';

export type * from './define-page/page-compat.ts';

/** Start a new typed page builder chain. */
export function definePage<TState = EmptyRecord>(): DefinePageRootBuilder<TState> {
  return definePageImpl<TState>();
}

/** Define a framework-owned partial route backed by an async loader. */
export { definePartial } from './define-partial.tsx';

/** Define a stats-only partial route backed by a context-free query function. */
export function defineStatsPartial<TProps extends object, TContext, THandler = undefined>(
  options: DefineStatsPartialOptions<TProps, TContext, THandler>,
): DefinedPartialRoute<TContext, THandler> {
  return defineStatsPartialImpl(options);
}
