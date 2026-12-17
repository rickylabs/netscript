// arch:barrel-ok A4-aggregate: public define-page surface composed from role modules.
export * from './types.ts';
export * from './builder/mod.tsx';
export * from './search-params.ts';
export type {
  ComponentLike,
  DefinePageCacheEntry,
  DefinePageFormHandlerContext,
  DefinePageSchemaInput,
} from './catalog.ts';
export {
  type BoundGetLinkPropsInput,
  type BoundLinkProps,
  createDefinePageHooks,
  type CurrentRouteState,
  type DefinePageHooks,
  type FreshLinkAriaRole,
  type FreshLinkAttributes,
  type FreshPartialLinkAttributes,
  type GetLinkPropsInput,
  type InferRoutePath,
  type InferRouteSearch,
  type LinkProps,
  type RouteSearchUpdate,
  type TypedRoutePathInput,
  type TypedRoutePathOf,
  type TypedRouteSearchOf,
  type TypedRouteTarget,
  usePagePath,
  usePageRoute,
  usePageSearch,
} from './navigation/mod.ts';
