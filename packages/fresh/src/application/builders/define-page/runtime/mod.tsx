// arch:barrel-ok A4-aggregate: assembles runtime pipeline from role modules.
import type { CachedEntry } from '@netscript/sdk';
import type { ComponentType, JSX } from 'preact';
import type { Suspense as PreactSuspense } from 'preact/compat';
import { DeferPage } from '../../../defer/DeferPage.tsx';
import { isCacheEntryStale } from '../../../cache-entries/cache-entry.ts';
import { wrapWithNavigationContext } from '../navigation/mod.ts';
import { type AnyRuntimePageConfig, withOptionalSpan } from './context.ts';
export { prepareRequestState } from './handlers.ts';
import { prepareRequestState } from './handlers.ts';
import {
  createLayerSlot,
  mergeHeaders,
  renderHead,
  renderLayerComponent,
  resolveFallback,
  toElement,
} from './render.tsx';
import type {
  AnyDefinePageTypeState,
  DefinePageLayerDataOf,
  DefinePageLayerProps,
  DefinePageLayoutContextBase,
  DefinePageRenderContext,
  DefinePageRequestContext,
  DefinePageSlot,
  DefinePageSlotsFor,
  DefinePageStateOf,
  PathParamSchema,
  UnknownRecord,
} from '../types.ts';
import type { RuntimeLayerResolution, RuntimePageConfig } from '../internal.ts';

function isCacheEntryLike(value: unknown): value is CachedEntry<UnknownRecord> {
  if (typeof value !== 'object' || value === null) {
    return false;
  }

  const candidate = value as Partial<CachedEntry<UnknownRecord>>;
  return typeof candidate.cachedAt === 'number' && 'data' in candidate;
}

function resolveLayerPartialSearchParams(
  searchParams: URLSearchParams,
  params: Record<string, string> | undefined,
): string | undefined {
  const resolved = new URLSearchParams(searchParams);

  for (const [key, value] of Object.entries(params ?? {})) {
    resolved.set(key, value);
  }

  const serialized = resolved.toString();
  return serialized.length > 0 ? serialized : undefined;
}

function buildLayerMemoKey(
  descriptorId: string,
  pathname: string,
  path: object,
  search: object,
  deps: unknown,
): string {
  return JSON.stringify({
    descriptorId,
    pathname,
    path,
    search,
    deps,
  });
}

let cachedSuspense: typeof PreactSuspense | undefined;

async function loadSuspense(): Promise<typeof PreactSuspense> {
  if (cachedSuspense === undefined) {
    const compat = await import('preact/compat');
    cachedSuspense = compat.Suspense;
  }
  return cachedSuspense;
}

function createStreamLayerElement(
  SuspenseComponent: typeof PreactSuspense,
  component: ComponentType<DefinePageLayerProps>,
  promise: Promise<unknown>,
  fallback: JSX.Element,
): JSX.Element {
  let state: 'pending' | 'resolved' | 'rejected' = 'pending';
  let resolvedData: UnknownRecord | undefined;
  let failure: unknown;
  // Attach handlers immediately so a loader rejection before render or after
  // stream cancellation never surfaces as an unhandled promise rejection.
  const settled = promise.then(
    (value) => {
      resolvedData = isCacheEntryLike(value)
        ? value.data
        : (value as UnknownRecord | null | undefined) ?? undefined;
      state = 'resolved';
    },
    (error) => {
      failure = error;
      state = 'rejected';
    },
  );
  const StreamRegion = () => {
    if (state === 'pending') throw settled;
    if (state === 'rejected') throw failure;
    return renderLayerComponent(component as ComponentType<UnknownRecord>, resolvedData);
  };
  return (
    <SuspenseComponent fallback={fallback}>
      <StreamRegion />
    </SuspenseComponent>
  );
}

export async function executePagePipeline<
  TTypes extends AnyDefinePageTypeState,
  THasRoute extends boolean,
>(
  config: RuntimePageConfig<TTypes, THasRoute>,
  ctx:
    | DefinePageRequestContext<DefinePageStateOf<TTypes>>
    | DefinePageRenderContext<DefinePageStateOf<TTypes>>,
  options?: { buffered?: boolean },
): Promise<{
  page: JSX.Element;
  layerData: Partial<DefinePageLayerDataOf<TTypes>>;
  headers?: Headers;
  status?: number;
}> {
  return await withOptionalSpan(
    config as AnyRuntimePageConfig,
    config.telemetry?.spanName ?? 'page.render',
    {
      'page.route': ctx.url.pathname,
      'page.layer_count': config.layers.length,
      'page.resource_count': config.resources.length,
      'page.has_layout': !!config.layout,
      'page.has_meta': !!config.meta,
    },
    async () => {
      const { runtimeCtx } = await prepareRequestState(config, ctx);
      const layerMemo = new Map<string, Promise<RuntimeLayerResolution>>();

      const layers = await Promise.all(
        config.layers.map((descriptor): Promise<RuntimeLayerResolution> => {
          const layerDepsContext = {
            path: runtimeCtx.path,
            search: runtimeCtx.search,
          } as Pick<DefinePageLayoutContextBase<TTypes, THasRoute>, 'path' | 'search'>;
          const deps = descriptor.config.layerDeps?.(layerDepsContext);
          const memoKey = buildLayerMemoKey(
            descriptor.id,
            ctx.url.pathname,
            runtimeCtx.path,
            runtimeCtx.search,
            deps,
          );

          const cached = layerMemo.get(memoKey);
          if (cached) {
            return cached;
          }

          const pending = withOptionalSpan(
            config as AnyRuntimePageConfig,
            `page.layer.${descriptor.id}`,
            {
              'page.route': ctx.url.pathname,
              'page.layer.id': descriptor.id,
              'page.layer.has_partial': !!descriptor.config.partial,
              'page.layer.has_loader': !!descriptor.config.loader,
              'page.layer.delivery': descriptor.config.delivery ?? 'blocking',
            },
            async () => {
              const shouldReload = typeof descriptor.config.shouldReload === 'function'
                ? descriptor.config.shouldReload(runtimeCtx)
                : descriptor.config.shouldReload ?? true;
              const shouldStream = Boolean(
                config.streaming && !options?.buffered && !ctx.isPartial &&
                  descriptor.config.delivery === 'stream',
              );

              if (shouldStream) {
                let loaderPromise: Promise<unknown>;
                if (descriptor.config.loader) {
                  try {
                    loaderPromise = Promise.resolve(descriptor.config.loader(runtimeCtx));
                  } catch (error) {
                    loaderPromise = Promise.reject(error);
                  }
                } else {
                  loaderPromise = Promise.resolve(undefined);
                }

                // Prevent an unhandled rejection if the loader fails while the
                // first streaming request is still dynamically importing
                // `preact/compat`.
                loaderPromise.catch(() => {});

                const SuspenseComponent = await loadSuspense();
                return {
                  id: descriptor.id,
                  data: undefined,
                  element: createStreamLayerElement(
                    SuspenseComponent,
                    descriptor.component,
                    loaderPromise,
                    resolveFallback(descriptor.config.fallback, descriptor.id),
                  ),
                };
              }

              const result = descriptor.config.loader
                ? await descriptor.config.loader(runtimeCtx)
                : undefined;
              const isCachedEntry = isCacheEntryLike(result);
              const isBlockingStale = isCachedEntry &&
                descriptor.config.staleReloadMode === 'blocking' &&
                isCacheEntryStale(result, descriptor.config.staleTime);
              const data = isBlockingStale
                ? undefined
                : isCachedEntry
                ? result.data
                : (result as UnknownRecord | null | undefined) ?? undefined;
              const renderStreamLayerInline = Boolean(
                config.streaming && descriptor.config.delivery === 'stream' && !isBlockingStale,
              );
              const component = data || renderStreamLayerInline
                ? renderLayerComponent(descriptor.component, data)
                : null;
              const shouldDefer = !shouldStream && !!descriptor.config.partial &&
                (descriptor.config.delivery ?? 'defer') === 'defer';

              if (shouldDefer && shouldReload) {
                const partial = typeof descriptor.config.partial === 'function'
                  ? descriptor.config.partial(runtimeCtx)
                  : descriptor.config.partial;
                const partialName = typeof descriptor.config.partialName === 'function'
                  ? descriptor.config.partialName(runtimeCtx)
                  : descriptor.config.partialName;
                if (!partial) {
                  return {
                    id: descriptor.id,
                    data,
                    element: component ??
                      (descriptor.config.fallback
                        ? resolveFallback(descriptor.config.fallback, descriptor.id)
                        : null),
                  };
                }
                const partialSearchParams = resolveLayerPartialSearchParams(
                  ctx.url.searchParams,
                  descriptor.config.params?.(runtimeCtx),
                );

                return {
                  id: descriptor.id,
                  data,
                  element: (
                    <DeferPage
                      action={ctx.url.pathname}
                      partial={partial}
                      partialSearchParams={partialSearchParams}
                      name={partialName ?? descriptor.id}
                      component={component ?? undefined}
                      fallback={resolveFallback(descriptor.config.fallback, descriptor.id)}
                      cachedAt={isBlockingStale || !isCachedEntry ? undefined : result.cachedAt}
                      staleTime={descriptor.config.staleTime}
                      staleStrategy={descriptor.config.staleReloadMode === 'background'
                        ? 'server-prewarm'
                        : 'none'}
                      policy={descriptor.config.policy ?? config.policy}
                      ctx={ctx}
                    />
                  ),
                };
              }

              return {
                id: descriptor.id,
                data,
                element: component ??
                  (descriptor.config.fallback
                    ? resolveFallback(descriptor.config.fallback, descriptor.id)
                    : null),
              };
            },
          );

          layerMemo.set(memoKey, pending);
          return pending;
        }),
      );

      const layerData: Partial<Record<string, UnknownRecord>> = {};
      const slots: Record<string, DefinePageSlot<UnknownRecord>> = {};

      for (const layer of layers) {
        layerData[layer.id] = layer.data;
        slots[layer.id] = createLayerSlot(layer.data, layer.element);
      }

      runtimeCtx.layerData = layerData as Partial<DefinePageLayerDataOf<TTypes>>;

      const pageBody = config.layout
        ? config.layout(slots as DefinePageSlotsFor<TTypes>, runtimeCtx)
        : layers.map((layer) => layer.element);
      const resolvedBody = wrapWithNavigationContext(
        pageBody,
        runtimeCtx.routePattern,
        config.pathSchema as PathParamSchema<object> | undefined,
        config.searchSchema,
        runtimeCtx as DefinePageLayoutContextBase<AnyDefinePageTypeState, boolean>,
        slots,
      );

      const meta = config.meta ? await config.meta(runtimeCtx) : undefined;
      const resolvedHeaders = config.headers.length === 0 ? undefined : mergeHeaders(
        await Promise.all(config.headers.map(async (descriptor) => {
          if (typeof descriptor === 'function') {
            return await descriptor(runtimeCtx);
          }
          return descriptor;
        })),
      );

      return {
        page: meta ? toElement(<>{renderHead(meta)}{resolvedBody}</>) : toElement(resolvedBody),
        layerData: layerData as Partial<DefinePageLayerDataOf<TTypes>>,
        headers: resolvedHeaders,
        status: config.status,
      };
    },
  );
}
