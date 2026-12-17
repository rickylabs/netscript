import type { CachedEntry as CacheEntryLike } from '@netscript/sdk/ports';
import type { ComponentChildren, ComponentType, JSX } from 'preact';
import type { z } from 'zod';
import type { DeferPolicyInput, DeferPolicyProfile } from '../../defer/policy.ts';
import type { FormConfig } from '../../form/runtime/config.ts';
import type { FormHandlerContext } from '../../form/runtime/handler-context.ts';
import type { FormValues } from '../../form/runtime/types.ts';
import type {
  AnyDefinePageTypeState,
  DefinePageAugmentedContextBase,
  DefinePageLayerContextBase,
  DefinePageLayerDataOf,
  DefinePageLayerDelivery,
  DefinePageLayerMap,
  DefinePageLayerProps,
  DefinePageLayoutContextBase,
  DefinePageMethod,
  DefinePagePathOf,
  DefinePageRenderContext,
  DefinePageRequestContext,
  DefinePageRouteFor,
  DefinePageSearchOf,
  DefinePageStateOf,
  EmptyRecord,
  HasPathParams,
  NormalizeDefinePageTypeState,
  UnknownRecord,
  ValidatedRouteHref,
} from './types.ts';
import type { DefinePageHooks } from './navigation/mod.ts';

/** @internal */
export type DefinePageResourceFactoryFor<
  TTypes extends AnyDefinePageTypeState,
  TOut,
  THasRoute extends boolean = false,
> = (
  ctx: DefinePageLayerContextBase<TTypes, THasRoute>,
) => TOut | Promise<TOut>;

/** Canonical resource factory accepted by `withResource()` and `withResources()`. */
export type DefinePageResourceFactory<
  TStateOrTypes = EmptyRecord,
  TResources extends UnknownRecord = EmptyRecord,
  TPath extends object = EmptyRecord,
  TSearch extends object = EmptyRecord,
  TOut = unknown,
> = DefinePageResourceFactoryFor<
  NormalizeDefinePageTypeState<
    TStateOrTypes,
    TResources,
    TPath,
    TSearch,
    EmptyRecord
  >,
  TOut,
  false
>;

/** @internal */
export type DefinePageLayerLoaderFor<
  TTypes extends AnyDefinePageTypeState,
  TProps extends DefinePageLayerProps,
  THasRoute extends boolean = false,
> = (
  ctx: DefinePageLayerContextBase<TTypes, THasRoute>,
) =>
  | TProps
  | CacheEntryLike<TProps>
  | null
  | undefined
  | Promise<TProps | CacheEntryLike<TProps> | null | undefined>;

/** Canonical async loader accepted by `definePage().withLayer(...)`. */
export type DefinePageLayerLoader<
  TStateOrTypes = EmptyRecord,
  TResources extends UnknownRecord = EmptyRecord,
  TPath extends object = EmptyRecord,
  TSearch extends object = EmptyRecord,
  TProps extends DefinePageLayerProps = EmptyRecord,
> = DefinePageLayerLoaderFor<
  NormalizeDefinePageTypeState<
    TStateOrTypes,
    TResources,
    TPath,
    TSearch,
    EmptyRecord
  >,
  TProps,
  false
>;

/** Resolve the props payload returned by a page layer loader. */
/** @internal */
export type ResolveDefinePageLayerLoaderOutput<TOutput> = TOutput extends
  CacheEntryLike<infer TProps> ? TProps
  : Exclude<TOutput, null | undefined>;

/** Infer the layer props produced by a page layer loader function. */
export type InferDefinePageLayerLoaderProps<TLoader extends (...args: never[]) => unknown> =
  Awaited<ReturnType<TLoader>> extends { readonly data: infer TProps }
    ? TProps extends object ? TProps : never
    : Exclude<Awaited<ReturnType<TLoader>>, null | undefined> extends infer TProps extends object
      ? TProps
    : never;

/** @internal */
export interface DefinePageLayerConfigFor<
  TTypes extends AnyDefinePageTypeState,
  TProps extends DefinePageLayerProps,
  THasRoute extends boolean = false,
> {
  loader?: DefinePageLayerLoaderFor<TTypes, TProps, THasRoute>;
  partial?: string | ((ctx: DefinePageLayerContextBase<TTypes, THasRoute>) => string);
  partialName?: string | ((ctx: DefinePageLayerContextBase<TTypes, THasRoute>) => string);
  fallback?: JSX.Element | ComponentType<Record<string, never>>;
  policy?: DeferPolicyInput | DeferPolicyProfile;
  params?: (ctx: DefinePageLayerContextBase<TTypes, THasRoute>) => Record<string, string>;
  layerDeps?: (
    ctx: Pick<DefinePageLayerContextBase<TTypes, THasRoute>, 'path' | 'search'>,
  ) => unknown;
  staleTime?: number;
  gcTime?: number;
  staleReloadMode?: 'blocking' | 'background';
  shouldReload?: boolean | ((ctx: DefinePageLayerContextBase<TTypes, THasRoute>) => boolean);
  delivery?: DefinePageLayerDelivery;
}

/** Canonical configuration object accepted by `definePage().withLayer(...)`. */
export type DefinePageLayerConfig<
  TStateOrTypes = EmptyRecord,
  TResources extends UnknownRecord = EmptyRecord,
  TPath extends object = EmptyRecord,
  TSearch extends object = EmptyRecord,
  TProps extends DefinePageLayerProps = EmptyRecord,
> = DefinePageLayerConfigFor<
  NormalizeDefinePageTypeState<
    TStateOrTypes,
    TResources,
    TPath,
    TSearch,
    EmptyRecord
  >,
  TProps,
  false
>;

/** @internal */
export type MakeHrefInput<TPath extends object, TSearch extends object> =
  HasPathParams<TPath> extends true ? { path: TPath; search?: Partial<TSearch> }
    : { path?: TPath; search?: Partial<TSearch> };

/** @internal */
export type MakeHrefArgs<TPath extends object, TSearch extends object> =
  HasPathParams<TPath> extends true ? [input: MakeHrefInput<TPath, TSearch>]
    : [input?: MakeHrefInput<TPath, TSearch>];

/** @internal */
export interface DefinePageRouteNav<
  TPath extends object = EmptyRecord,
  TSearch extends object = EmptyRecord,
> {
  makeHref(...args: MakeHrefArgs<TPath, TSearch>): ValidatedRouteHref;
}

/** @internal */
export type DefinePageRouteNavFor<TTypes extends AnyDefinePageTypeState> = DefinePageRouteNav<
  DefinePagePathOf<TTypes>,
  DefinePageSearchOf<TTypes>
>;

/** Build options accepted by `definePage().build(...)`. */
export interface DefinePageBuildOptions {
  /** Explicit route pattern when not using `withRoute(...)`. */
  routePattern?: string;
}

/** @internal */
export type DefinePageMethodHandlerFor<
  TTypes extends AnyDefinePageTypeState,
  THasRoute extends boolean = false,
> = (
  ctx: DefinePageLayerContextBase<TTypes, THasRoute>,
) => Response | { data: unknown } | Promise<Response | { data: unknown }>;

/** Canonical form configuration accepted by `definePage().withForm(...)`. */
export type DefinePageFormConfigFor<
  TTypes extends AnyDefinePageTypeState,
  THasRoute extends boolean = false,
  TSchema extends z.ZodTypeAny = z.ZodTypeAny,
  TOutput = unknown,
> = FormConfig<TTypes, THasRoute, TSchema, TOutput>;

/** Canonical handler function accepted by `definePage().withHandler(...)`. */
export type DefinePageMethodHandler<
  TStateOrTypes = EmptyRecord,
  TResources extends UnknownRecord = EmptyRecord,
  TPath extends object = EmptyRecord,
  TSearch extends object = EmptyRecord,
> = DefinePageMethodHandlerFor<
  NormalizeDefinePageTypeState<
    TStateOrTypes,
    TResources,
    TPath,
    TSearch,
    EmptyRecord
  >,
  false
>;

/** Canonical slot renderer exposed to page layouts. */
export type DefinePageSlot<TProps extends DefinePageLayerProps> = (() => JSX.Element | null) & {
  data?: TProps;
};

/** Canonical map of slot renderers exposed to page layouts. */
export type DefinePageSlots<TLayerData extends DefinePageLayerMap> = {
  [K in keyof TLayerData]: DefinePageSlot<TLayerData[K]>;
};

/** @internal */
export type DefinePageSlotsFor<TTypes extends AnyDefinePageTypeState> = DefinePageSlots<
  DefinePageLayerDataOf<TTypes>
>;

/** @internal */
export type DefinePageRuntimeContextBase<
  TTypes extends AnyDefinePageTypeState,
  THasRoute extends boolean = false,
> = DefinePageAugmentedContextBase<TTypes, THasRoute> & {
  slots: DefinePageSlotsFor<TTypes>;
};

/** Metadata descriptor accepted by `definePage().withMeta(...)`. */
export interface DefinePageMetaDescriptor {
  /** Document `<title>` string. */
  title?: string;
  /** Meta description content. */
  description?: string;
  /** Canonical URL for `<link rel="canonical">`. */
  canonicalUrl?: string;
  /** Robots directive string. */
  robots?: string;
  /** Additional `<meta>` tag descriptors. */
  meta?: Array<{ name?: string; property?: string; content: string }>;
  /** Additional `<link>` tag descriptors. */
  links?: Array<{ rel: string; href: string; title?: string; type?: string }>;
  /** Optional JSON-LD structured-data payload or list. */
  jsonLd?: unknown | unknown[];
}

/** @internal */
export type DefinePageMetaResolverFor<
  TTypes extends AnyDefinePageTypeState,
  THasRoute extends boolean = false,
> = (
  ctx: DefinePageLayoutContextBase<TTypes, THasRoute>,
) => DefinePageMetaDescriptor | Promise<DefinePageMetaDescriptor>;

/** Canonical metadata resolver accepted by `definePage().withMeta(...)`. */
export type DefinePageMetaResolver<
  TStateOrTypes = EmptyRecord,
  TResources extends UnknownRecord = EmptyRecord,
  TPath extends object = EmptyRecord,
  TSearch extends object = EmptyRecord,
  TLayerData extends DefinePageLayerMap = EmptyRecord,
> = DefinePageMetaResolverFor<
  NormalizeDefinePageTypeState<
    TStateOrTypes,
    TResources,
    TPath,
    TSearch,
    TLayerData
  >,
  false
>;

/** @internal */
export type DefinePageHeaderResolverFor<
  TTypes extends AnyDefinePageTypeState,
  THasRoute extends boolean = false,
> = (
  ctx: DefinePageLayoutContextBase<TTypes, THasRoute>,
) => HeadersInit | Promise<HeadersInit>;

/** Canonical header resolver accepted by `definePage().withHeader(...)`. */
export type DefinePageHeaderResolver<
  TStateOrTypes = EmptyRecord,
  TResources extends UnknownRecord = EmptyRecord,
  TPath extends object = EmptyRecord,
  TSearch extends object = EmptyRecord,
  TLayerData extends DefinePageLayerMap = EmptyRecord,
> = DefinePageHeaderResolverFor<
  NormalizeDefinePageTypeState<
    TStateOrTypes,
    TResources,
    TPath,
    TSearch,
    TLayerData
  >,
  false
>;

/** @internal */
export type DefinePageLayoutFor<
  TTypes extends AnyDefinePageTypeState,
  THasRoute extends boolean = false,
> = (
  slots: DefinePageSlotsFor<TTypes>,
  ctx: DefinePageLayoutContextBase<TTypes, THasRoute>,
) => ComponentChildren;

/** Canonical layout function accepted by `definePage().withLayout(...)`. */
export type DefinePageLayout<
  TStateOrTypes = EmptyRecord,
  TResources extends UnknownRecord = EmptyRecord,
  TPath extends object = EmptyRecord,
  TSearch extends object = EmptyRecord,
  TLayerData extends DefinePageLayerMap = EmptyRecord,
> = DefinePageLayoutFor<
  NormalizeDefinePageTypeState<
    TStateOrTypes,
    TResources,
    TPath,
    TSearch,
    TLayerData
  >,
  false
>;

/** @internal */
export type DefinePageHandlersFor<TTypes extends AnyDefinePageTypeState> = Partial<
  Record<
    DefinePageMethod,
    (
      ctx:
        | DefinePageRequestContext<DefinePageStateOf<TTypes>>
        | DefinePageRenderContext<DefinePageStateOf<TTypes>>,
    ) => Response | { data: unknown } | Promise<Response | { data: unknown }>
  >
>;

/** Canonical handler map returned on `definePage().build().handler`. */
export type DefinePageHandlers<
  TStateOrTypes = EmptyRecord,
  TResources extends UnknownRecord = EmptyRecord,
  TPath extends object = EmptyRecord,
  TSearch extends object = EmptyRecord,
> = DefinePageHandlersFor<
  NormalizeDefinePageTypeState<
    TStateOrTypes,
    TResources,
    TPath,
    TSearch,
    EmptyRecord
  >
>;

/** @internal */
export interface DefinePageDefinitionFor<TTypes extends AnyDefinePageTypeState> {
  readonly $types?: TTypes;
  page: (ctx: DefinePageRequestContext<DefinePageStateOf<TTypes>>) => Promise<JSX.Element>;
  readonly default: (
    ctx: DefinePageRequestContext<DefinePageStateOf<TTypes>>,
  ) => Promise<JSX.Element>;
  handler?: DefinePageHandlersFor<TTypes>;
}

/** Canonical unrouted page definition returned by `definePage().build()`. */
export type DefinePageDefinition<
  TStateOrTypes = EmptyRecord,
  TResources extends UnknownRecord = EmptyRecord,
  TPath extends object = EmptyRecord,
  TSearch extends object = EmptyRecord,
  TLayerData extends DefinePageLayerMap = EmptyRecord,
> = DefinePageDefinitionFor<
  NormalizeDefinePageTypeState<
    TStateOrTypes,
    TResources,
    TPath,
    TSearch,
    TLayerData
  >
>;

/** @internal */
export interface DefinePageRoutedDefinitionFor<TTypes extends AnyDefinePageTypeState>
  extends DefinePageDefinitionFor<TTypes> {
  readonly nav: DefinePageRouteNavFor<TTypes>;
  readonly route: DefinePageRouteFor<TTypes>;
  readonly hooks: DefinePageHooks<DefinePageRoutedDefinitionFor<TTypes>>;
}

/** Canonical routed page definition returned by `definePage().build(...)` with a route. */
export type DefinePageRoutedDefinition<
  TStateOrTypes = EmptyRecord,
  TResources extends UnknownRecord = EmptyRecord,
  TPath extends object = EmptyRecord,
  TSearch extends object = EmptyRecord,
  TLayerData extends DefinePageLayerMap = EmptyRecord,
> = DefinePageRoutedDefinitionFor<
  NormalizeDefinePageTypeState<
    TStateOrTypes,
    TResources,
    TPath,
    TSearch,
    TLayerData
  >
>;

/** @internal */
export type DefinePageBuildResultFor<TBuildOptions, TTypes extends AnyDefinePageTypeState> =
  TBuildOptions extends string | { routePattern: string } ? DefinePageRoutedDefinitionFor<TTypes>
    : DefinePageDefinitionFor<TTypes>;

/** @internal */
export type DefinePageBuildResult<
  TBuildOptions,
  TStateOrTypes = EmptyRecord,
  TResources extends UnknownRecord = EmptyRecord,
  TPath extends object = EmptyRecord,
  TSearch extends object = EmptyRecord,
  TLayerData extends DefinePageLayerMap = EmptyRecord,
> = DefinePageBuildResultFor<
  TBuildOptions,
  NormalizeDefinePageTypeState<
    TStateOrTypes,
    TResources,
    TPath,
    TSearch,
    TLayerData
  >
>;

/** Minimal component contract accepted by page and partial builders. */
export interface ComponentLike<TProps extends object> {
  /** Render the component with the provided props. */
  (props: TProps): ComponentChildren;
}

/** Minimal cache-entry shape accepted by page layer loaders. */
export interface DefinePageCacheEntry<T> {
  /** Cached payload. */
  readonly data: T;
  /** Unix epoch timestamp in milliseconds. */
  readonly cachedAt: number;
}

/** Infer the input object accepted by a schema-like value. */
export type DefinePageSchemaInput<TSchema, TFallback extends object> = TSchema extends undefined
  ? TFallback
  : TSchema extends { readonly _input: infer TInput extends object } ? TInput
  : TSchema extends { safeParse(input: infer TInput extends object): unknown } ? TInput
  : TFallback;

/** Canonical form handler context exposed to `definePage().withForm(...)` callbacks. */
export type DefinePageFormHandlerContext<
  TStateOrTypes = EmptyRecord,
  TResources extends UnknownRecord = EmptyRecord,
  TPath extends object = EmptyRecord,
  TSearch extends object = EmptyRecord,
  TLayerData extends DefinePageLayerMap = EmptyRecord,
  TValues extends FormValues = FormValues,
  TOutput = unknown,
  THasRoute extends boolean = false,
> = FormHandlerContext<
  NormalizeDefinePageTypeState<
    TStateOrTypes,
    TResources,
    TPath,
    TSearch,
    TLayerData
  >,
  THasRoute,
  TValues,
  TOutput
>;
