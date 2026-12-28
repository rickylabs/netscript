import type * as Preact from 'preact';

/** Renderable children, derived from Preact's Fragment to follow the installed JSX runtime. */
export type PageContent = ReturnType<(typeof Preact)['Fragment']>;

/** Control which parents wrap a file-system route. */
export interface RouteConfig {
  /** Render the route without the root app shell. */
  skipAppWrapper?: boolean;
  /** Render the route without layouts inherited from parent directories. */
  skipInheritedLayouts?: boolean;
  /** Override app-level streaming for this route. Partial responses remain buffered. */
  stream?: boolean;
}

/** Request-local inputs shared by middleware and route handlers. */
export interface HandlerContext<State> {
  /** Original request, including the host's cancellation signal. */
  readonly req: Request;
  /** Host-specific request metadata when provided by the Fetch adapter. */
  readonly runtime?: unknown;
  /** Parsed request URL. */
  readonly url: URL;
  /** Dynamic route segments keyed by parameter name. */
  readonly params: Readonly<Record<string, string>>;
  /** Mutable state owned by this request. */
  state: State;
  /** Whether the server accepted a partial navigation request. */
  readonly isPartial: boolean;
  /** Continue through the remaining middleware and handler. */
  next(state?: State): Promise<Response>;
  /** Ask the host to track work beyond response delivery. */
  waitUntil(work: Promise<unknown>): void;
  /** Create a redirect response, defaulting to HTTP 302. */
  redirect(destination: string, status?: number): Response;
}

/** A handler can pass data and response metadata to the page renderer. */
export interface HandlerResult<Data = unknown> {
  /** Data available on the page's props. */
  data: Data;
  /** Headers for the rendered response. */
  headers?: HeadersInit;
  /** HTTP status for the rendered response. */
  status?: number;
}

/** A direct response bypasses page rendering. */
export type HandlerReturn<Data = unknown> = Response | HandlerResult<Data>;

/** HTTP methods supported by a route's method table. */
export type HttpMethod = 'GET' | 'HEAD' | 'POST' | 'PUT' | 'DELETE' | 'PATCH' | 'OPTIONS';

/** A handler for one method or all methods on a route. */
export type RequestHandler<State, Data = unknown> = (
  ctx: HandlerContext<State> & {
    /** Render a complete document or supply the page body to the file route's layout and app shell. */
    render(content: PageContent, init?: ResponseInit & { stream?: boolean }): Promise<Response>;
  },
) => HandlerReturn<Data> | Promise<HandlerReturn<Data>>;

/** Dispatch a request to a single handler or to a method table. */
export type Handler<State, Data = unknown> =
  | RequestHandler<State, Data>
  | Partial<Record<HttpMethod, RequestHandler<State, Data>>>;

/** Middleware can stop dispatch with a response or call `ctx.next()`. */
export type Middleware<State> = (ctx: HandlerContext<State>) => Response | Promise<Response>;

/** Inputs for a page, app shell or layout. */
export interface PageProps<Data, State> extends HandlerContext<State> {
  /** Data returned by the matching handler. */
  readonly data: Data;
  /** Render the nested layout or page. */
  readonly Component: () => PageContent;
  /** The same child tree for shells using the children convention. */
  readonly children?: PageContent;
}

/** Render a page synchronously or asynchronously. */
export type PageComponent<Data, State> = (
  props: PageProps<Data, State>,
) => PageContent | Promise<PageContent>;

/** Extract the renderable data from a handler or the union of its methods. */
export type PageData<H> = H extends (...args: never[]) => infer R
  ? Extract<Awaited<R>, HandlerResult>['data']
  : H extends object ? PageData<H[keyof H]>
  : never;

/** Typed identity functions for route modules sharing the same request state. */
export interface Define<State> {
  /** Preserve each handler's return type for inference in `page<typeof handlers>`. */
  handlers<Data = unknown, H extends Handler<State, Data> = Handler<State, Data>>(handlers: H): H;
  /** Define a page, optionally deriving its data from a handler or method table. */
  page<H extends Handler<State> = Handler<State>, Data = PageData<H>>(
    render: PageComponent<Data, State>,
  ): PageComponent<Data, State>;
  /** Type a middleware function or ordered chain without wrapping it. */
  middleware<M extends Middleware<State> | readonly Middleware<State>[]>(middleware: M): M;
  /** Define a layout that wraps the nested component. */
  layout(render: PageComponent<unknown, State>): PageComponent<unknown, State>;
}

/**
 * Bind route definitions to the application's request state without wrapping user code.
 *
 * @returns Identity functions typed with the request state.
 *
 * @example
 * ```ts
 * import { createDefine } from '@netscript/fresh-runtime';
 * const define = createDefine<{ user: string }>();
 * const handlers = define.handlers({ GET: (ctx) => ({ data: ctx.state.user }) });
 * const page = define.page<typeof handlers>(({ data }) => data.toUpperCase());
 * ```
 */
export function createDefine<State>(): Define<State> {
  return {
    handlers: (handlers) => handlers,
    page: (render) => render,
    middleware: (middleware) => middleware,
    layout: (render) => render,
  };
}

/** A validated file route or a route registered directly with the application. */
export interface RouteModule<State, Data = unknown> {
  /** A method table or a handler shared by every method. */
  handlers?: Handler<State, Data>;
  /** @deprecated Use handlers instead. */
  handler?: Handler<State, Data>;
  /** Render the page with the selected handler's data. */
  default?: PageComponent<Data, State>;
  /** @deprecated Use a default page export instead. */
  page?: PageComponent<Data, State>;
  /** Run inside application middleware, before selecting the route handler. */
  middleware?: Middleware<State> | readonly Middleware<State>[];
  /** Layouts in outermost-first order. */
  layouts?: readonly PageComponent<unknown, State>[];
  /** Override the inherited shell and layout policy. */
  config?: RouteConfig;
}

/** Server configuration shared by all routes in an application. */
export interface AppConfig<State = Record<string, unknown>> {
  /** Allocate request state. The default is a new empty object per request. */
  createState?: (request: Request) => State;
  /** Root document shell. Defaults to a minimal HTML document. */
  app?: PageComponent<unknown, State>;
  /** Stream full documents through Preact. Partial responses are buffered. */
  stream?: boolean;
  /** Map logical island modules and fresh/internal/client to client entry URLs. */
  assets?: Readonly<Record<string, string>>;
}

/** Name a region that a partial response can update. */
export interface PartialProps {
  /** Unique marker-safe name within the page. */
  name: string;
  /** How the client should apply the new content. Defaults to replace. */
  mode?: 'replace' | 'append' | 'prepend';
  /** Server-rendered region content. */
  children?: PageContent;
}
