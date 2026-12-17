/** Definition compatibility types for page builders.
 *
 * @module
 */

import type { EmptyRecord, PageLayerMap, PageRenderable, UnknownRecord } from './shared-types.ts';
import type {
  PageContext,
  PageLayoutContext,
  PageRenderContext,
  PageRequestContext,
} from './context-types.ts';
import type { PageMethod } from './form-types.ts';
import type { PageRouteReference } from './route-types.ts';
import type { DefinePageDefinitionFor, DefinePageRoutedDefinitionFor } from '../catalog.ts';
import type { DefinePageTypeState } from '../types.ts';

/**
 * Slot function exposed to layouts for a resolved layer.
 *
 * @deprecated{removal: 0.2} Use `DefinePageSlot` from `'@netscript/fresh/builders'`.
 */
export type PageSlot<TProps extends object> = (() => PageRenderable) & {
  /** Resolved layer data when available. */
  data?: TProps;
};

/**
 * Slot map exposed to layouts.
 *
 * @deprecated{removal: 0.2} Use `DefinePageSlots` from `'@netscript/fresh/builders'`.
 */
export type PageSlots<TLayerData extends PageLayerMap> = {
  [K in keyof TLayerData]: PageSlot<TLayerData[K]>;
};

/**
 * Metadata descriptor accepted by `withMeta()`.
 *
 * @deprecated{removal: 0.2} Use `DefinePageMetaDescriptor` from `'@netscript/fresh/builders'`.
 */
export interface PageMetaDescriptor {
  /** Document title. */
  readonly title?: string;
  /** Document description. */
  readonly description?: string;
  /** Canonical URL for the page. */
  readonly canonicalUrl?: string;
  /** Robots directive. */
  readonly robots?: string;
  /** Additional meta tags. */
  readonly meta?: ReadonlyArray<
    { readonly name?: string; readonly property?: string; readonly content: string }
  >;
  /** Additional link tags. */
  readonly links?: ReadonlyArray<
    { readonly rel: string; readonly href: string; readonly title?: string; readonly type?: string }
  >;
  /** Optional JSON-LD payload. */
  readonly jsonLd?: unknown | readonly unknown[];
}

/**
 * Metadata resolver accepted by `withMeta()`.
 *
 * @deprecated{removal: 0.2} Use `DefinePageMetaResolver` from `'@netscript/fresh/builders'`.
 */
export type PageMetaResolver<
  TState = EmptyRecord,
  TResources extends UnknownRecord = EmptyRecord,
  TPath extends object = EmptyRecord,
  TSearch extends object = EmptyRecord,
  TLayerData extends PageLayerMap = EmptyRecord,
  THasRoute extends boolean = false,
> = (
  ctx: PageLayoutContext<TState, TResources, TPath, TSearch, TLayerData, THasRoute>,
) => PageMetaDescriptor | Promise<PageMetaDescriptor>;

/**
 * Header resolver accepted by `withHeader()`.
 *
 * @deprecated{removal: 0.2} Use `DefinePageHeaderResolver` from `'@netscript/fresh/builders'`.
 */
export type PageHeaderResolver<
  TState = EmptyRecord,
  TResources extends UnknownRecord = EmptyRecord,
  TPath extends object = EmptyRecord,
  TSearch extends object = EmptyRecord,
  TLayerData extends PageLayerMap = EmptyRecord,
  THasRoute extends boolean = false,
> = (
  ctx: PageLayoutContext<TState, TResources, TPath, TSearch, TLayerData, THasRoute>,
) => HeadersInit | Promise<HeadersInit>;

/**
 * Layout function accepted by `withLayout()`.
 *
 * @deprecated{removal: 0.2} Use `DefinePageLayout` from `'@netscript/fresh/builders'`.
 */
export type PageLayout<
  TState = EmptyRecord,
  TResources extends UnknownRecord = EmptyRecord,
  TPath extends object = EmptyRecord,
  TSearch extends object = EmptyRecord,
  TLayerData extends PageLayerMap = EmptyRecord,
  THasRoute extends boolean = false,
> = (
  slots: PageSlots<TLayerData>,
  ctx: PageLayoutContext<TState, TResources, TPath, TSearch, TLayerData, THasRoute>,
) => PageRenderable;

/**
 * Built page handlers returned by `build()`.
 *
 * @deprecated{removal: 0.2} Use `DefinePageHandlers` from `'@netscript/fresh/builders'`.
 */
export type PageHandlers<TState = EmptyRecord> = Partial<
  Record<
    PageMethod,
    (
      ctx: PageRequestContext<TState> | PageRenderContext<TState>,
    ) => Response | { data: unknown } | Promise<Response | { data: unknown }>
  >
>;

/**
 * Build options accepted by `page.build(...)`.
 *
 * @deprecated{removal: 0.2} Use `DefinePageBuildOptions` from `'@netscript/fresh/builders'`.
 */
export interface PageBuildOptions {
  /** Explicit route pattern when not using `withRoute(...)`. */
  readonly routePattern?: string;
}

/**
 * Unrouted page definition returned by `build()` without a route.
 *
 * @deprecated{removal: 0.2} Use `DefinePageDefinition` from `'@netscript/fresh/builders'`.
 */
export type PageDefinition<
  TState = EmptyRecord,
  TResources extends UnknownRecord = EmptyRecord,
  TPath extends object = EmptyRecord,
  TSearch extends object = EmptyRecord,
  TLayerData extends PageLayerMap = EmptyRecord,
> = DefinePageDefinitionFor<
  DefinePageTypeState<TState, TResources, TPath, TSearch, TLayerData>
>;

/**
 * Hook bundle returned on routed page definitions.
 *
 * @deprecated{removal: 0.2} Use `DefinePageHooks` from `'@netscript/fresh/builders'`.
 */
export interface PageHooks<
  TState = EmptyRecord,
  TResources extends UnknownRecord = EmptyRecord,
  TPath extends object = EmptyRecord,
  TSearch extends object = EmptyRecord,
  TLayerData extends PageLayerMap = EmptyRecord,
> {
  /** Read the full routed page context. */
  useContext(): PageContext<TState, TResources, TPath, TSearch, TLayerData, true> & {
    readonly slots: PageSlots<TLayerData>;
  };
  /** Read the current Fresh route state. */
  useState(): TState;
  /** Read all resolved resources. */
  useResources(): TResources;
  /** Read one resolved resource by key. */
  useResource<TKey extends keyof TResources & string>(key: TKey): TResources[TKey];
  /** Read all resolved layer data. */
  useLayers(): Partial<TLayerData>;
  /** Read one optional layer payload. */
  useLayer<TLayer extends keyof TLayerData & string>(id: TLayer): TLayerData[TLayer] | undefined;
  /** Read one required layer payload. */
  useRequiredLayer<TLayer extends keyof TLayerData & string>(id: TLayer): TLayerData[TLayer];
  /** Read all layer render slots. */
  useSlots(): PageSlots<TLayerData>;
  /** Read the bound typed route. */
  useRoute(): PageRouteReference<TPath, TSearch> & {
    readonly path: TPath;
    readonly search: TSearch;
  };
  /** Read the current path state. */
  usePath(): TPath;
  /** Read the current search state. */
  useSearch(): TSearch;
}

/**
 * Routed page definition returned by `build()` with route metadata.
 *
 * @deprecated{removal: 0.2} Use `DefinePageRoutedDefinition` from `'@netscript/fresh/builders'`.
 */
export type RoutedPageDefinition<
  TState = EmptyRecord,
  TResources extends UnknownRecord = EmptyRecord,
  TPath extends object = EmptyRecord,
  TSearch extends object = EmptyRecord,
  TLayerData extends PageLayerMap = EmptyRecord,
> = DefinePageRoutedDefinitionFor<
  DefinePageTypeState<TState, TResources, TPath, TSearch, TLayerData>
>;
