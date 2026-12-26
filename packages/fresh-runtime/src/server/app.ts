import { addRoute, createRouter, findRoute } from 'rou3';
import type { AppConfig, Middleware, RequestHandler, RouteModule } from '../domain/types.ts';
import { HttpError, MethodNotAllowedError } from '../entrypoints/errors.ts';
import { postRedirect, prefetchRedirect, requestContext } from './context.ts';
import { compileRoute, compose, type Endpoints, select } from './handler.ts';
import { middlewareList } from './modules.ts';

/** Define a server configuration while retaining its request state type. */
export function defineConfig<State>(config: AppConfig<State>): AppConfig<State> {
  return config;
}

function pathKey(path: string): string {
  if (!path.startsWith('/')) throw new TypeError('Route paths must start with /');
  return path.replace(/\/+$/, '') || '/';
}

interface Scope<State> {
  prefix: string;
  fn: Middleware<State>;
}

type Compile<State> = (config: AppConfig<State>) => Endpoints<State>;

function join(prefix: string, path: string): string {
  return prefix === '/' ? path : path === '/' ? prefix : prefix + path;
}

function scoped<State>({ prefix, fn }: Scope<State>): Middleware<State> {
  if (prefix === '/') return fn;
  return (ctx) => {
    const path = ctx.url.pathname;
    return path === prefix || path.startsWith(prefix + '/') ? fn(ctx) : ctx.next();
  };
}

/**
 * Register a Fresh application and serve it as a Fetch handler.
 *
 * @example
 * ```ts
 * import { App } from '@netscript/fresh-runtime';
 * const app = new App().get('/hello/:name', (ctx) => new Response(ctx.params.name));
 * const response = await app.fetch(new Request('https://example.org/hello/Ada'));
 * ```
 */
export class App<State extends object = Record<string, unknown>> {
  #config: AppConfig<State>;

  /** @internal Rendering options inherited by the generated file router. */
  renderingDefaults(): Readonly<AppConfig<State>> {
    const { app, stream, assets } = this.#config;
    return { app, stream, assets };
  }

  #filePrefix: string | false = '/';

  /** Mount Vite-discovered routes under a literal prefix, or disable the automatic mount. */
  fsRoutes(prefix: string | false = '/'): this {
    if (prefix && /[:*?{}()]/.test(prefix)) throw new TypeError('Expected a literal prefix');
    this.#filePrefix = prefix === false ? false : pathKey(prefix);
    return this;
  }

  /** @internal Build a router per Vite generation. The entry module can survive a file-route reload. */
  bindAssets(assets: Readonly<Record<string, string>>): {
    app: App<State>;
    prefix: string | false;
  } {
    const app = new App<State>({ ...this.#config, assets: { ...this.#config.assets, ...assets } });
    app.#filePrefix = this.#filePrefix;
    app.#middleware = [...this.#middleware];
    for (const { path, endpoints, chain, compile } of this.#registrations) {
      // Rebind root handlers to this manifest. Mounted children own their rendering config.
      app.#register(path, compile ?? endpoints, chain);
    }
    return { app, prefix: this.#filePrefix };
  }

  #router = createRouter<Endpoints<State>>();
  #routes = new Map<string, Endpoints<State>>();
  #middleware: Scope<State>[] = [];
  #registrations: {
    path: string;
    endpoints: Endpoints<State>;
    chain: Scope<State>[];
    compile?: Compile<State>;
  }[] = [];

  /** Create a router. No sockets are opened. */
  constructor(config: AppConfig<State> = {}) {
    if (config.app !== undefined && typeof config.app !== 'function') {
      throw new TypeError('Invalid app shell');
    }
    if (config.createState !== undefined && typeof config.createState !== 'function') {
      throw new TypeError('Invalid state factory');
    }
    this.#config = { ...config };
  }

  /** Install middleware in registration order, optionally under a literal path prefix. */
  use(...middleware: Middleware<State>[]): this;
  /** Mount a child router or middleware under a literal path prefix. */
  use(prefix: string, child: App<State> | Middleware<State>, ...rest: Middleware<State>[]): this;
  use(...args: (string | App<State> | Middleware<State>)[]): this {
    const prefix = typeof args[0] === 'string' ? pathKey(args[0]) : '/';
    if (typeof args[0] === 'string') args.shift();
    if (/[:*?{}()]/.test(prefix)) throw new TypeError('Expected a literal prefix');
    if (args[0] instanceof App) {
      if (args.length > 1) throw new TypeError('Mount one subrouter at a time');
      return this.#mount(prefix, args[0]);
    }
    for (const fn of middlewareList(args as Middleware<State>[])) {
      this.#middleware.push({ prefix, fn });
    }
    return this;
  }

  // Import patterns into the same trie so a broad parent route cannot shadow a child.
  // Only routes belonging to the child run its middleware. State belongs to the root request.
  #mount(prefix: string, child: App<State>): this {
    if (child === this) throw new TypeError('Cannot mount an app on itself');
    for (const { path, endpoints, chain } of child.#registrations) {
      // Rebase literal child scopes too. Otherwise a nested /private guard could be skipped.
      const scopes = [...child.#middleware, ...chain].map((scope) => ({
        prefix: join(prefix, scope.prefix),
        fn: scope.fn,
      }));
      this.#register(join(prefix, path), endpoints, scopes);
    }
    return this;
  }

  #register(
    path: string,
    source: Endpoints<State> | Compile<State>,
    chain: Scope<State>[] = [],
  ): this {
    const key = pathKey(path);
    const original = typeof source === 'function' ? source(this.#config) : source;
    const middleware = chain.map(scoped);
    const endpoints: Endpoints<State> = new Map();
    for (const [method, fn] of original) {
      endpoints.set(method, chain.length ? compose(middleware, fn) : fn);
    }
    const existing = this.#routes.get(key);
    if (existing) {
      for (const method of endpoints.keys()) {
        if (existing.has(method)) throw new TypeError(`Duplicate route: ${method} ${key}`);
      }
      for (const [method, fn] of endpoints) existing.set(method, fn);
    } else {
      addRoute(this.#router, '', key, endpoints);
      this.#routes.set(key, endpoints);
    }
    this.#registrations.push({
      path: key,
      endpoints: original,
      chain,
      compile: typeof source === 'function' ? source : undefined,
    });
    return this;
  }

  /** Register a route module, including optional page, layouts and middleware. */
  route<Data = unknown>(path: string, route: RouteModule<State, Data>): this {
    return this.#register(path, (config) => compileRoute(config, route));
  }

  /** Handle GET and, unless explicitly registered, HEAD. */
  get(path: string, handler: RequestHandler<State>): this {
    return this.route(path, { handlers: { GET: handler } });
  }

  /** Handle POST. */
  post(path: string, handler: RequestHandler<State>): this {
    return this.route(path, { handlers: { POST: handler } });
  }

  /** Handle methods with no more specific handler on this path. */
  all(path: string, handler: RequestHandler<State>): this {
    return this.route(path, { handlers: handler });
  }

  /** Serve one request. The bound function can be passed directly to a Fetch host. */
  readonly fetch: (request: Request) => Promise<Response> = async (request) => {
    let response: Response;
    try {
      request.signal.throwIfAborted();
      const url = new URL(request.url);
      const match = findRoute(this.#router, '', url.pathname);
      const state = this.#config.createState?.(request) ?? {} as State;
      const ctx = requestContext(request, url, match?.params, state);
      response = await compose(this.#middleware.map(scoped), select(match?.data, request.method))(
        ctx,
      );
      response = ctx.isPartial
        ? postRedirect(request, response)
        : prefetchRedirect(request, response);
    } catch (error) {
      request.signal.throwIfAborted();
      if (!(error instanceof HttpError)) throw error;
      const headers = new Headers();
      if (error instanceof MethodNotAllowedError) headers.set('Allow', error.allowed.join(', '));
      response = new Response(error.message, { status: error.status, headers });
    }
    if (request.method !== 'HEAD' || !response.body) return response;
    await response.body.cancel();
    return new Response(null, response);
  };

  /** Return the bound request handler without starting a listener. */
  handler(): (request: Request) => Promise<Response> {
    return this.fetch;
  }
}
