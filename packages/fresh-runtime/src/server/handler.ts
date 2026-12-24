// Adapted from @frsh/fresh dist/server/handler.js. See THIRD_PARTY_NOTICES.md.
import type {
  AppConfig,
  HandlerContext,
  Middleware,
  PageComponent,
  PageContent,
  RouteModule,
} from '../domain/types.ts';
import { MethodNotAllowedError, NotFoundError } from '../entrypoints/errors.ts';
import { partialVary } from './context.ts';
import { middlewareList, validateRoute } from './modules.ts';
import { renderPage } from './render-page.ts';

export type Dispatch<State> = (ctx: HandlerContext<State>) => Promise<Response>;
export type Endpoints<State> = Map<string, Dispatch<State>>;

/** Each invocation has its own continuation. State replacement is visible on unwind. */
export function compose<State>(
  chain: readonly Middleware<State>[],
  end: Dispatch<State>,
): Dispatch<State> {
  return (ctx) => {
    async function invoke(index: number): Promise<Response> {
      ctx.req.signal.throwIfAborted();
      if (index === chain.length) return await end(ctx);
      let called = false;
      return await chain[index]({
        ...ctx,
        get state() {
          return ctx.state;
        },
        set state(value) {
          ctx.state = value;
        },
        next(state = ctx.state) {
          if (called) return Promise.reject(new Error('next() already called'));
          called = true;
          ctx.state = state;
          return invoke(index + 1);
        },
      });
    }
    return invoke(0);
  };
}

export function select<State>(
  endpoints: Endpoints<State> | undefined,
  method: string,
): Dispatch<State> {
  return (ctx) => {
    if (!endpoints) throw new NotFoundError();
    const handler = endpoints.get(method) ??
      (method === 'HEAD' ? endpoints.get('GET') : undefined) ??
      endpoints.get('*');
    if (!handler) {
      const allowed = new Set(endpoints.keys());
      if (allowed.has('GET')) allowed.add('HEAD');
      throw new MethodNotAllowedError([...allowed]);
    }
    return handler(ctx);
  };
}

export function compileRoute<State, Data>(
  config: AppConfig<State>,
  route: RouteModule<State, Data>,
): Endpoints<State> {
  const handlers = validateRoute(route);
  const page = route.default ?? route.page;
  const middleware = middlewareList(route.middleware);
  const layouts = route.config?.skipInheritedLayouts ? [] : [...(route.layouts ?? [])];
  const app = route.config?.skipAppWrapper ? undefined : config.app;
  const endpoints: Endpoints<State> = new Map();
  const entries = typeof handlers === 'function'
    ? [['*', handlers] as const]
    : handlers
    ? Object.entries(handlers)
    : [['GET', undefined] as const];
  for (const [method, handler] of entries) {
    endpoints.set(
      method,
      compose(middleware, async (ctx) => {
        async function respond(
          render: PageComponent<Data, State>,
          data: Data,
          init: ResponseInit & { stream?: boolean },
          mode: boolean | 'document',
        ) {
          const { stream: initStream, ...responseInit } = init;
          const headers = new Headers(responseInit.headers);
          if (!headers.has('Content-Type') || ctx.isPartial) {
            headers.set('Content-Type', 'text/html; charset=utf-8');
          }
          const vary = headers.get('Vary')?.toLowerCase().split(/\s*,\s*/) ?? [];
          for (const field of partialVary(ctx.req.headers, ctx.url)) {
            if (!vary.includes('*') && !vary.includes(field.toLowerCase())) {
              headers.append('Vary', field);
            }
          }
          const stream = initStream ?? route.config?.stream ?? config.stream;
          const body = await renderPage(
            ctx,
            data,
            render,
            layouts,
            { ...config, app, stream },
            mode,
          );
          return new Response(body, { ...responseInit, headers });
        }
        const result = await handler?.(Object.assign(ctx, {
          render: (content: PageContent, init: ResponseInit & { stream?: boolean } = {}) =>
            respond(() => content, undefined as Data, init, !app && !page ? 'document' : false),
        }));
        if (result instanceof Response) return result;
        const init = { headers: result?.headers, status: result?.status };
        if (!page) return Response.json(result?.data ?? null, init);
        // A page-only route has no handler data, matching an omitted optional payload.
        return await respond(page, result?.data as Data, init, route.page !== undefined);
      }),
    );
  }
  return endpoints;
}
