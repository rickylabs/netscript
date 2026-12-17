/**
 * Partial route helpers for `@netscript/fresh`.
 *
 * @module
 */

import type { RouteConfig } from '../../runtime/server/fresh-compat.ts';
import { Partial as FreshPartial } from '../../internal/fresh-compat.ts';
import { ErrorDisplay } from '../../diagnostics/error/ErrorDisplay.tsx';
import { errorHandler, hasError } from '../../diagnostics/error/handler.ts';
import type { ErrorPrimitives } from '../../diagnostics/error/primitives.ts';
import type { ComponentLike } from './define-page/catalog.ts';
import type {
  DefinePageMethod,
  DefinePageRequestContext,
  EmptyRecord,
} from './define-page/types.ts';
import type { RouteReference } from '../route/_internal/contract-runtime.ts';
import { resolvePathParams, resolveSearchParams } from './define-page/runtime/context.ts';
import {
  INCOMPLETE_ROUTE_REFERENCE_MESSAGE,
  isRouteReference,
} from './define-page/builder/route-support.ts';

/** Default Fresh route config used by framework partial routes. */
export const PARTIAL_ROUTE_CONFIG: RouteConfig = {
  skipAppWrapper: true,
  skipInheritedLayouts: true,
};

/** Materialized partial route contract returned by `definePartial()`. */
export interface DefinedPartialRoute<TContext, THandler = undefined> {
  /** Fresh route configuration for the partial. */
  config: RouteConfig;
  /** Optional Fresh handler attached to the partial route. */
  handler?: THandler;
  /** Render the partial for a Fresh request context. */
  page: (ctx: TContext) => Promise<unknown>;
  /** Default-export-compatible partial renderer. */
  readonly default: (ctx: TContext) => Promise<unknown>;
}

/** Options for creating a framework-owned partial route. */
export interface DefinePartialOptions<
  TProps extends object,
  TContext,
  THandler = undefined,
> {
  /** Stable partial name rendered into the response. */
  name: string;
  /** Load the component props for a request. */
  loader: (ctx: TContext) => Promise<TProps>;
  /** Component rendered inside the partial boundary. */
  component: ComponentLike<TProps>;
  /** Optional component rendered inside the default error shell. */
  errorComponent?: ComponentLike<ErrorPrimitives>;
  /** Optional override for the default partial error title. */
  errorTitle?: string;
  /** Optional Fresh handler attached to the partial route. */
  handler?: THandler;
  /** Optional Fresh route configuration merged with framework defaults. */
  config?: RouteConfig;
}

/** Request context exposed to a route-bound partial loader or handler. */
export type PartialRouteContext<
  TState,
  TPath extends object,
  TSearch extends object,
> = DefinePageRequestContext<TState> & {
  /** Parsed route path state. */
  readonly path: TPath;
  /** Parsed route search state. */
  readonly search: TSearch;
  /** Generated route reference bound to the partial. */
  readonly route: RouteReference<TPath, TSearch>;
};

/** Method handler accepted by a route-bound partial. */
export type PartialRouteHandler<TContext> = (
  ctx: TContext,
) => Response | { data: unknown } | Promise<Response | { data: unknown }>;

/** Method-handler map accepted by a route-bound partial. */
export type PartialRouteHandlers<TContext> = Partial<
  Record<DefinePageMethod, PartialRouteHandler<TContext>>
>;

/** Options for binding a partial to a generated route reference. */
export interface DefineRoutedPartialOptions<
  TProps extends object,
  TState,
  TPath extends object,
  TSearch extends object,
> extends
  Omit<
    DefinePartialOptions<
      TProps,
      PartialRouteContext<TState, TPath, TSearch>,
      PartialRouteHandlers<PartialRouteContext<TState, TPath, TSearch>>
    >,
    'handler'
  > {
  /** Generated reference that parses the partial's path and search state. */
  readonly route: RouteReference<TPath, TSearch>;
  /** Optional method handlers receiving the same parsed context as the loader. */
  readonly handler?: PartialRouteHandlers<PartialRouteContext<TState, TPath, TSearch>>;
}

const PARTIAL_ROUTE_METHODS: readonly DefinePageMethod[] = [
  'GET',
  'POST',
  'PUT',
  'PATCH',
  'DELETE',
  'OPTIONS',
  'HEAD',
];

function bindPartialRouteContext<
  TState,
  TPath extends object,
  TSearch extends object,
>(
  ctx: DefinePageRequestContext<TState>,
  route: RouteReference<TPath, TSearch>,
): PartialRouteContext<TState, TPath, TSearch> {
  return {
    ...ctx,
    path: resolvePathParams(route.pathSchema, ctx.params, route),
    search: resolveSearchParams(route.searchSchema, ctx.url.searchParams, route),
    route,
  };
}

function bindPartialRouteHandlers<
  TState,
  TPath extends object,
  TSearch extends object,
>(
  handlers: PartialRouteHandlers<PartialRouteContext<TState, TPath, TSearch>> | undefined,
  route: RouteReference<TPath, TSearch>,
): PartialRouteHandlers<DefinePageRequestContext<TState>> | undefined {
  if (!handlers) {
    return undefined;
  }

  const bound: PartialRouteHandlers<DefinePageRequestContext<TState>> = {};
  for (const method of PARTIAL_ROUTE_METHODS) {
    const handler = handlers[method];
    if (handler) {
      bound[method] = (ctx) => handler(bindPartialRouteContext(ctx, route));
    }
  }
  return bound;
}

function materializePartial<
  TProps extends object,
  TRequestContext,
  TLoaderContext,
  THandler,
>(
  options: {
    readonly name: string;
    readonly component: ComponentLike<TProps>;
    readonly errorComponent?: ComponentLike<ErrorPrimitives>;
    readonly errorTitle?: string;
    readonly config?: RouteConfig;
  },
  prepareContext: (ctx: TRequestContext) => TLoaderContext,
  loader: (ctx: TLoaderContext) => Promise<TProps>,
  handler: THandler | undefined,
): DefinedPartialRoute<TRequestContext, THandler> {
  const config = {
    ...options.config,
    ...PARTIAL_ROUTE_CONFIG,
  } satisfies RouteConfig;

  const page = async (ctx: TRequestContext): Promise<unknown> => {
    const loaderContext = prepareContext(ctx);
    const load = errorHandler(() => loader(loaderContext));
    const result = await load();

    if (hasError(result)) {
      const title = options.errorTitle ?? `Failed to load ${options.name}`;
      const ErrorComponent = options.errorComponent;

      return (
        <FreshPartial name={options.name}>
          <ErrorDisplay error={result.error} title={title}>
            {ErrorComponent ? (props) => <ErrorComponent {...props} /> : undefined}
          </ErrorDisplay>
        </FreshPartial>
      );
    }

    const Component = options.component;
    const data = result as TProps;

    return (
      <FreshPartial name={options.name}>
        <Component {...data} />
      </FreshPartial>
    );
  };

  return {
    config,
    handler,
    page,
    default: page,
  };
}

/** Define a partial route backed by an async loader and a display component. */
export function definePartial<
  TProps extends object,
  TPath extends object,
  TSearch extends object,
  TState = EmptyRecord,
>(
  options: DefineRoutedPartialOptions<TProps, TState, TPath, TSearch>,
): DefinedPartialRoute<
  DefinePageRequestContext<TState>,
  PartialRouteHandlers<DefinePageRequestContext<TState>>
>;
/** Define a partial route backed by an async loader and a display component. */
export function definePartial<
  TProps extends object,
  TContext,
  THandler = undefined,
>(
  options: DefinePartialOptions<TProps, TContext, THandler>,
): DefinedPartialRoute<TContext, THandler>;
export function definePartial<
  TProps extends object,
  TContext,
  THandler,
  TState,
  TPath extends object,
  TSearch extends object,
>(
  options:
    | DefinePartialOptions<TProps, TContext, THandler>
    | DefineRoutedPartialOptions<TProps, TState, TPath, TSearch>,
):
  | DefinedPartialRoute<TContext, THandler>
  | DefinedPartialRoute<
    DefinePageRequestContext<TState>,
    PartialRouteHandlers<DefinePageRequestContext<TState>>
  > {
  if ('route' in options) {
    const { route } = options;
    if (!isRouteReference(route)) {
      throw new TypeError(INCOMPLETE_ROUTE_REFERENCE_MESSAGE);
    }
    return materializePartial(
      options,
      (ctx: DefinePageRequestContext<TState>) => bindPartialRouteContext(ctx, route),
      options.loader,
      bindPartialRouteHandlers(options.handler, route),
    );
  }

  return materializePartial(options, (ctx: TContext) => ctx, options.loader, options.handler);
}

/** Options for creating a stats-only partial backed by a query function. */
export interface DefineStatsPartialOptions<
  TProps extends object,
  TContext,
  THandler = undefined,
> extends Omit<DefinePartialOptions<TProps, TContext, THandler>, 'loader'> {
  /** Resolve the context-free stats payload. */
  query: () => Promise<TProps>;
}

/** Define a partial route whose data source does not need the Fresh request context. */
export function defineStatsPartial<
  TProps extends object,
  TContext,
  THandler = undefined,
>(
  options: DefineStatsPartialOptions<TProps, TContext, THandler>,
): DefinedPartialRoute<TContext, THandler> {
  return definePartial({
    ...options,
    loader: () => options.query(),
  });
}
