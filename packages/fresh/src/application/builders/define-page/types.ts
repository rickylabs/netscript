import type { ComponentChildren } from 'preact';
import type { z } from 'zod';
import type { FormValues, RuntimeFormState } from '../../form/runtime/types.ts';
import type { RouteReference } from '../../route/_internal/contract-runtime.ts';
import type { InferRoutePath, InferRouteSearch, TypedRouteTarget } from './navigation/mod.ts';
import type {
  DefinePageRouteNavFor,
  DefinePageRuntimeContextBase,
  DefinePageSlotsFor,
} from './catalog.ts';

/** Generic object map used by resources and layer registries. */
export type UnknownRecord = Record<string, unknown>;
/** Empty object shape used by page builders without typed state. */
export type EmptyRecord = Record<string, never>;
/** @internal */
export type HasPathParams<TPath extends object> = [keyof TPath] extends [never] ? false
  : TPath extends EmptyRecord ? false
  : true;
/** @internal */
export type DefinePageLayerProps = object;
/** Layer props map keyed by layer id. */
export type DefinePageLayerMap = Record<string, DefinePageLayerProps>;
/** Raw search-parameter value accepted by route helpers. */
export type SearchParamValue = string | string[] | undefined;
/** Raw path-parameter input keyed by dynamic segment name. */
export type PathParamInput = Record<string, string | undefined>;
/** Raw search-parameter input keyed by query parameter name. */
export type SearchParamInput = Record<string, SearchParamValue>;

/** @internal Runtime parsing capability required by a route-bound builder. */
export interface RouteParserTarget {
  safeParsePath(input: PathParamInput): SchemaParseResult<object>;
  safeParseSearch(input: URLSearchParams | SearchParamInput): SchemaParseResult<object>;
}

/** @internal */
export interface PaginationSearchSchemaOptions {
  defaultLimit?: number;
  defaultSort?: string;
  defaultOrder?: 'asc' | 'desc';
}

/** @internal */
export interface PaginationSearchState {
  page: number;
  limit: number;
  offset: number;
  sortBy: string;
  sortOrder: 'asc' | 'desc';
}

/** Typed telemetry configuration accepted by `definePage().withTelemetry(...)`. */
export interface DefinePageTelemetryConfig {
  /** Enables or disables route telemetry. */
  enabled?: boolean;
  /** Optional explicit span name. */
  spanName?: string;
}

/** Delivery mode for a page layer. */
export type DefinePageLayerDelivery = 'blocking' | 'defer' | 'stream';

/** @internal */
export type ValidatedRouteHref = string & { readonly __validatedRouteHref: true };
/** Flatten mapped and intersected object types for cleaner IntelliSense. */
export type Simplify<T> = { [K in keyof T]: T[K] } & Record<PropertyKey, never>;
/** HTTP methods accepted by `definePage().withHandler(...)`. */
export type DefinePageMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE' | 'OPTIONS' | 'HEAD';

/** Typed request context exposed to page builders. */
export interface DefinePageRequestContext<TState = EmptyRecord> {
  /** Parsed request URL. */
  url: URL;
  /** Incoming Fetch API request. */
  req: Request;
  /** Raw route parameters extracted by Fresh. */
  params: Record<string, string | undefined>;
  /** Typed application state attached to the request. */
  state: TState;
  /** Whether the request targets a Fresh partial swap. */
  isPartial?: boolean;
  /** Optional route data attached by middleware or handlers. */
  data?: unknown;
}

/** Request context variant exposed when a page handler can call `ctx.render(...)`. */
export interface DefinePageRenderContext<TState = EmptyRecord>
  extends DefinePageRequestContext<TState> {
  /** Render the page body with Fresh response metadata. */
  render(
    body: ComponentChildren,
    init?: ResponseInit & { stream?: boolean },
  ): Response | Promise<Response>;
}

/** Successful parse result returned by path and search parameter schemas. */
export interface SchemaParseSuccess<TOutput> {
  /** Always `true` for successful parses. */
  success: true;
  /** Parsed output payload. */
  data: TOutput;
}

/** Failed parse result returned by path and search parameter schemas. */
export interface SchemaParseFailure {
  /** Always `false` for failed parses. */
  success: false;
  /** Optional parse error from the underlying validator. */
  error?: unknown;
}

/** Result returned by path and search parameter schemas. */
export type SchemaParseResult<TOutput> = SchemaParseSuccess<TOutput> | SchemaParseFailure;

/** @internal */
export interface SchemaLike<TInput = unknown, TOutput = TInput> {
  safeParse(input: TInput): SchemaParseResult<TOutput>;
}

/** @internal */
type InferSafeParseOutput<TSchema> = TSchema extends
  { safeParse: (...args: never[]) => infer TResult }
  ? Extract<TResult, SchemaParseSuccess<unknown>> extends SchemaParseSuccess<infer TOutput>
    ? TOutput
  : never
  : never;

/** Infer the output object carried by a schema-like value. */
export type InferSchemaOutput<TSchema> = TSchema extends { _output: infer TOutput } ? TOutput
  : [InferSafeParseOutput<TSchema>] extends [never] ? EmptyRecord
  : InferSafeParseOutput<TSchema>;

/** @internal */
export type ResolveSchemaOutput<TCurrent, TSchema> = InferSchemaOutput<TSchema> extends object
  ? InferSchemaOutput<TSchema>
  : TCurrent;

/** Minimal path-parameter schema contract accepted by `definePage()`. */
export type PathParamSchema<TOutput = unknown> = SchemaLike<PathParamInput, TOutput>;
/** Minimal search-parameter schema contract accepted by `definePage()`. */
export type SearchParamSchema<TOutput = unknown> = SchemaLike<SearchParamInput, TOutput>;

/**
 * Inline route-contract authoring input accepted by `definePage().withRouteContract({...})`.
 *
 * The `$route` field carries the raw Fresh route pattern that binds the inline
 * contract to a concrete route. It is normally inserted by the NetScript Vite
 * plugin codegen pass from the page module's path under `routes/`, so authors
 * write only the schema body.
 *
 * @internal
 */
export interface DefinePageRouteContractInput<
  TPathSchema = unknown,
  TSearchSchema = unknown,
> {
  /**
   * Raw Fresh route pattern (e.g. `"/orders/[id]"`) or a `routePatterns.<key>.$route`
   * accessor. Inserted by the generator when omitted in source.
   */
  $route?: string;
  /** Path-parameter schema for the route. */
  pathSchema?: TPathSchema & PathParamSchema;
  /** Search-parameter schema for the route. */
  searchSchema?: TSearchSchema & SearchParamSchema;
}

/** @internal */
export interface DefinePageTypeState<
  TState = EmptyRecord,
  TResources extends UnknownRecord = EmptyRecord,
  TPath extends object = EmptyRecord,
  TSearch extends object = EmptyRecord,
  TLayerData extends DefinePageLayerMap = EmptyRecord,
> {
  readonly __definePageTypeState: true;
  state: TState;
  resources: TResources;
  path: TPath;
  search: TSearch;
  layerData: TLayerData;
}

/** @internal */
export type AnyDefinePageTypeState = DefinePageTypeState<
  unknown,
  UnknownRecord,
  object,
  object,
  DefinePageLayerMap
>;
/** @internal */
export type DefinePageRootTypeState<TState = EmptyRecord> = DefinePageTypeState<
  TState,
  EmptyRecord,
  EmptyRecord,
  EmptyRecord,
  EmptyRecord
>;

/** @internal */
export type NormalizeDefinePageTypeState<
  TStateOrTypes = EmptyRecord,
  TResources extends UnknownRecord = EmptyRecord,
  TPath extends object = EmptyRecord,
  TSearch extends object = EmptyRecord,
  TLayerData extends DefinePageLayerMap = EmptyRecord,
> = TStateOrTypes extends AnyDefinePageTypeState ? TStateOrTypes
  : DefinePageTypeState<TStateOrTypes, TResources, TPath, TSearch, TLayerData>;

/** @internal */
export type DefinePageStateOf<TTypes extends AnyDefinePageTypeState> = TTypes['state'];
/** @internal */
export type DefinePageResourcesOf<TTypes extends AnyDefinePageTypeState> = TTypes['resources'];
/** @internal */
export type DefinePagePathOf<TTypes extends AnyDefinePageTypeState> = TTypes['path'];
/** @internal */
export type DefinePageSearchOf<TTypes extends AnyDefinePageTypeState> = TTypes['search'];
/** @internal */
export type DefinePageLayerDataOf<TTypes extends AnyDefinePageTypeState> = TTypes['layerData'];

/** @internal */
export interface DefinePageContract<
  TTypes extends AnyDefinePageTypeState = AnyDefinePageTypeState,
> {
  readonly $types: TTypes;
}

/** @internal */
export type DefinePageTypeCarrier = DefinePageContract | {
  readonly $types?: AnyDefinePageTypeState;
};

/** @internal */
export type InferDefinePageTypes<TValue extends DefinePageTypeCarrier> = TValue extends {
  readonly $types: infer TTypes extends AnyDefinePageTypeState;
} ? TTypes
  : TValue extends { readonly $types?: infer TTypes extends AnyDefinePageTypeState } ? TTypes
  : never;

/** @internal */
export type InferDefinePageState<TValue extends DefinePageTypeCarrier> = DefinePageStateOf<
  InferDefinePageTypes<TValue>
>;
/** @internal */
export type InferDefinePageResources<TValue extends DefinePageTypeCarrier> = DefinePageResourcesOf<
  InferDefinePageTypes<TValue>
>;
/** @internal */
export type InferDefinePagePath<TValue extends DefinePageTypeCarrier> = DefinePagePathOf<
  InferDefinePageTypes<TValue>
>;
/** @internal */
export type InferDefinePageSearch<TValue extends DefinePageTypeCarrier> = DefinePageSearchOf<
  InferDefinePageTypes<TValue>
>;
/** @internal */
export type InferDefinePageLayerData<TValue extends DefinePageTypeCarrier> = DefinePageLayerDataOf<
  InferDefinePageTypes<TValue>
>;
/** @internal */
export type InferDefinePageResource<
  TValue extends DefinePageTypeCarrier,
  TKey extends keyof InferDefinePageResources<TValue> & string,
> = InferDefinePageResources<TValue>[TKey];
/** @internal */
export type InferDefinePageLayerProps<
  TValue extends DefinePageTypeCarrier,
  TLayer extends keyof InferDefinePageLayerData<TValue> & string,
> = InferDefinePageLayerData<TValue>[TLayer];
/** @internal */
export type InferDefinePageHasRoute<TValue extends DefinePageTypeCarrier> = TValue extends {
  readonly route: unknown;
} ? true
  : false;
/** @internal */
export type InferDefinePageLayoutSlots<TValue extends DefinePageTypeCarrier> = DefinePageSlotsFor<
  InferDefinePageTypes<TValue>
>;
/** @internal */
export type InferDefinePageLayoutContext<TValue extends DefinePageTypeCarrier> =
  DefinePageLayoutContextBase<InferDefinePageTypes<TValue>, InferDefinePageHasRoute<TValue>>;
/** @internal */
export interface InferDefinePageLayoutProps<TValue extends DefinePageTypeCarrier> {
  readonly slots: InferDefinePageLayoutSlots<TValue>;
  readonly ctx: InferDefinePageLayoutContext<TValue>;
}
/** @internal */
export type InferDefinePageContext<TValue extends DefinePageTypeCarrier> =
  DefinePageRuntimeContextBase<InferDefinePageTypes<TValue>, InferDefinePageHasRoute<TValue>>;

/** @internal */
export type DefinePageWithResource<TTypes extends AnyDefinePageTypeState, K extends string, TOut> =
  DefinePageTypeState<
    DefinePageStateOf<TTypes>,
    Simplify<DefinePageResourcesOf<TTypes> & Record<K, TOut>>,
    DefinePagePathOf<TTypes>,
    DefinePageSearchOf<TTypes>,
    DefinePageLayerDataOf<TTypes>
  >;

/** @internal */
export type DefinePageWithResources<
  TTypes extends AnyDefinePageTypeState,
  TFactories extends Record<string, (...args: never[]) => unknown>,
> = DefinePageTypeState<
  DefinePageStateOf<TTypes>,
  Simplify<
    DefinePageResourcesOf<TTypes> & { [K in keyof TFactories]: Awaited<ReturnType<TFactories[K]>> }
  >,
  DefinePagePathOf<TTypes>,
  DefinePageSearchOf<TTypes>,
  DefinePageLayerDataOf<TTypes>
>;

/** @internal */
export type DefinePageWithPathParams<TTypes extends AnyDefinePageTypeState, TSchema> =
  DefinePageTypeState<
    DefinePageStateOf<TTypes>,
    DefinePageResourcesOf<TTypes>,
    ResolveSchemaOutput<DefinePagePathOf<TTypes>, TSchema>,
    DefinePageSearchOf<TTypes>,
    DefinePageLayerDataOf<TTypes>
  >;

/** @internal */
export type DefinePageWithSearchParams<TTypes extends AnyDefinePageTypeState, TSchema> =
  DefinePageTypeState<
    DefinePageStateOf<TTypes>,
    DefinePageResourcesOf<TTypes>,
    DefinePagePathOf<TTypes>,
    ResolveSchemaOutput<DefinePageSearchOf<TTypes>, TSchema>,
    DefinePageLayerDataOf<TTypes>
  >;

/** @internal */
export type DefinePageWithParams<
  TTypes extends AnyDefinePageTypeState,
  TPathSchema,
  TSearchSchema,
> = DefinePageTypeState<
  DefinePageStateOf<TTypes>,
  DefinePageResourcesOf<TTypes>,
  ResolveSchemaOutput<DefinePagePathOf<TTypes>, TPathSchema>,
  ResolveSchemaOutput<DefinePageSearchOf<TTypes>, TSearchSchema>,
  DefinePageLayerDataOf<TTypes>
>;

/** @internal */
export type DefinePageWithRoute<
  TTypes extends AnyDefinePageTypeState,
  TRoute extends TypedRouteTarget<object, object> & RouteParserTarget,
> = DefinePageTypeState<
  DefinePageStateOf<TTypes>,
  DefinePageResourcesOf<TTypes>,
  InferRoutePath<TRoute>,
  InferRouteSearch<TRoute>,
  DefinePageLayerDataOf<TTypes>
>;

/** @internal */
export type DefinePageWithRouteContract<
  TTypes extends AnyDefinePageTypeState,
  TPathSchema,
  TSearchSchema,
> = DefinePageTypeState<
  DefinePageStateOf<TTypes>,
  DefinePageResourcesOf<TTypes>,
  ResolveSchemaOutput<DefinePagePathOf<TTypes>, TPathSchema>,
  ResolveSchemaOutput<DefinePageSearchOf<TTypes>, TSearchSchema>,
  DefinePageLayerDataOf<TTypes>
>;

/** @internal */
export type DefinePageWithLayer<
  TTypes extends AnyDefinePageTypeState,
  K extends string,
  TProps extends DefinePageLayerProps,
> = DefinePageTypeState<
  DefinePageStateOf<TTypes>,
  DefinePageResourcesOf<TTypes>,
  DefinePagePathOf<TTypes>,
  DefinePageSearchOf<TTypes>,
  Simplify<DefinePageLayerDataOf<TTypes> & Record<K, TProps>>
>;

/** @internal */
export type DefinePageWithForm<
  TTypes extends AnyDefinePageTypeState,
  K extends string,
  TSchema extends z.ZodTypeAny,
> = DefinePageWithLayer<TTypes, K, RuntimeFormState<z.input<TSchema> & FormValues>>;

/** @internal */
export type DefinePageRouteFor<TTypes extends AnyDefinePageTypeState> = RouteReference<
  DefinePagePathOf<TTypes>,
  DefinePageSearchOf<TTypes>
>;

type DefinePageRouteContext<TTypes extends AnyDefinePageTypeState, THasRoute extends boolean> = {
  routePattern: string;
  pathSchema?: PathParamSchema<DefinePagePathOf<TTypes>>;
  searchSchema?: SearchParamSchema<DefinePageSearchOf<TTypes>>;
  nav: DefinePageRouteNavFor<TTypes>;
  route?: DefinePageRouteFor<TTypes>;
} & (THasRoute extends true ? { route: DefinePageRouteFor<TTypes> } : EmptyRecord);

/** @internal */
export type DefinePageAugmentedContextBase<
  TTypes extends AnyDefinePageTypeState,
  THasRoute extends boolean,
> =
  & DefinePageRequestContext<DefinePageStateOf<TTypes>>
  & DefinePageRouteContext<TTypes, THasRoute>
  & {
    signal: AbortSignal;
    path: DefinePagePathOf<TTypes>;
    search: DefinePageSearchOf<TTypes>;
    layerData: Partial<DefinePageLayerDataOf<TTypes>>;
    resource<K extends keyof DefinePageResourcesOf<TTypes> & string>(
      key: K,
    ): DefinePageResourcesOf<TTypes>[K];
    resources: DefinePageResourcesOf<TTypes>;
  };

/** @internal */
export type DefinePageLayerContextBase<
  TTypes extends AnyDefinePageTypeState,
  THasRoute extends boolean = false,
> = DefinePageAugmentedContextBase<TTypes, THasRoute>;

/** Canonical runtime context shared by page loaders and method handlers. */
export type DefinePageLayerContext<
  TStateOrTypes = EmptyRecord,
  TResources extends UnknownRecord = EmptyRecord,
  TPath extends object = EmptyRecord,
  TSearch extends object = EmptyRecord,
> = DefinePageLayerContextBase<
  NormalizeDefinePageTypeState<TStateOrTypes, TResources, TPath, TSearch, EmptyRecord>,
  false
>;
/** @internal */
export type DefinePageLayoutContextBase<
  TTypes extends AnyDefinePageTypeState,
  THasRoute extends boolean = false,
> = DefinePageAugmentedContextBase<TTypes, THasRoute>;
/** Canonical runtime context exposed to page layouts, metadata, and header resolvers. */
export type DefinePageLayoutContext<
  TStateOrTypes = EmptyRecord,
  TResources extends UnknownRecord = EmptyRecord,
  TPath extends object = EmptyRecord,
  TSearch extends object = EmptyRecord,
  TLayerData extends DefinePageLayerMap = EmptyRecord,
> = DefinePageLayoutContextBase<
  NormalizeDefinePageTypeState<TStateOrTypes, TResources, TPath, TSearch, TLayerData>,
  false
>;

export type {
  DefinePageBuildOptions,
  DefinePageBuildResult,
  DefinePageBuildResultFor,
  DefinePageDefinition,
  DefinePageDefinitionFor,
  DefinePageFormConfigFor,
  DefinePageHandlers,
  DefinePageHandlersFor,
  DefinePageHeaderResolver,
  DefinePageHeaderResolverFor,
  DefinePageLayerConfig,
  DefinePageLayerConfigFor,
  DefinePageLayerLoader,
  DefinePageLayerLoaderFor,
  DefinePageLayout,
  DefinePageLayoutFor,
  DefinePageMetaDescriptor,
  DefinePageMetaResolver,
  DefinePageMetaResolverFor,
  DefinePageMethodHandler,
  DefinePageMethodHandlerFor,
  DefinePageResourceFactory,
  DefinePageResourceFactoryFor,
  DefinePageRoutedDefinition,
  DefinePageRoutedDefinitionFor,
  DefinePageRouteNav,
  DefinePageRouteNavFor,
  DefinePageRuntimeContextBase,
  DefinePageSlot,
  DefinePageSlots,
  DefinePageSlotsFor,
  InferDefinePageLayerLoaderProps,
  MakeHrefArgs,
  MakeHrefInput,
  ResolveDefinePageLayerLoaderOutput,
} from './catalog.ts';
