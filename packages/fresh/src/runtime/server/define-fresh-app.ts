import { mountUnifiedServices, type UnifiedService } from './nitro-service-handler.ts';
import { App, type FreshConfig, type Middleware } from './fresh-compat.ts';
import { installDefaultServerCache } from './default-server-cache.ts';
import {
  type FreshQueryCacheInvalidationOptions,
  registerQueryCacheInvalidationRoute,
} from './query-cache-invalidation.ts';
import { createFreshAppTelemetryMiddleware } from './fresh-app-telemetry.ts';

/** Attribute value accepted by Fresh app telemetry bootstrap options. */
export type FreshAppTelemetryAttribute = string | number | boolean;

/** Telemetry bootstrap options applied to `defineFreshApp` request spans. */
export interface FreshAppTelemetryOptions {
  /** Service name attached to Fresh app request spans. */
  serviceName?: string;
  /** Static attributes attached to Fresh app request spans. */
  attributes?: Record<string, FreshAppTelemetryAttribute>;
}

/** Adapter callback that registers file-system routes on a Fresh app. */
export type FreshAppFsRoutes<State extends object> = (app: App<State>, pattern?: string) => void;

/** Factory callback that constructs the Fresh app instance. */
export type FreshAppFactory<State extends object> = (
  freshConfig?: FreshConfig<State>,
) => App<State>;

/**
 * Contract for NetScript-managed Fresh app bootstrap.
 */
export interface DefineFreshAppOptions<State extends object> {
  /**
   * Stable app identifier used as the default telemetry service name.
   */
  name?: string;
  /**
   * Already-started services keyed by name. Register each app once in the
   * composition root. Build with unifiedRuntime to drain them on Nitro close.
   * Service mounts run after preConfigure and before Fresh static files,
   * telemetry and middleware. Configure authentication on the service itself.
   * Omitting this option keeps the split HTTP deployment unchanged.
   */
  unifiedServices?: Readonly<Record<string, UnifiedService>>;
  /**
   * Reuse an existing Fresh app instance instead of constructing a new one.
   */
  app?: App<State>;
  /**
   * Fresh app constructor configuration.
   */
  freshConfig?: FreshConfig<State>;
  /**
   * Adapter seam for replacing Fresh app construction.
   */
  createApp?: FreshAppFactory<State>;
  /**
   * Optional application middleware for static files. False skips the middleware.
   * Set Vite publicDir to false to exclude the host's static directory from the build.
   */
  staticFiles?: Middleware<State> | false;
  /**
   * App-level middleware registered before file-system routes.
   */
  middleware?: Middleware<State>[];
  /**
   * Lifecycle hook called before static files, middleware, and routes.
   */
  preConfigure?: (app: App<State>) => void;
  /**
   * Final bootstrap customization hook for advanced app setup.
   */
  configure?: (app: App<State>) => void;
  /**
   * Adapter seam for file-system route registration. `false` disables it; a
   * string mounts default file-system routes at that pattern.
   */
  fsRoutes?: FreshAppFsRoutes<State> | false | string;
  /**
   * Configure request telemetry defaults. `false` disables request spans.
   */
  telemetry?: boolean | FreshAppTelemetryOptions;
  /**
   * Configure the standard server query-cache invalidation route. `false`
   * disables it; the route is registered at its default path when omitted
   * (unless `serverCache` is disabled).
   */
  queryCacheInvalidation?: FreshQueryCacheInvalidationOptions | false;
  /**
   * Install the default KV-backed `@netscript/sdk/cache` provider (`cacheQuery`)
   * on startup. Set to `false` for frontends that do not use server-side KV
   * caching (combine with `unifiedRuntime.serverCache: false` in Vite to prune
   * `_ssr/kv.mjs` from production SSR bundles). Defaults to `true`.
   */
  serverCache?: boolean;
}

/** Return a disposable application when mounting started services. */
export function defineFreshApp<State extends object>(
  options: DefineFreshAppOptions<State> & {
    unifiedServices: Readonly<Record<string, UnifiedService>>;
  },
): App<State> & AsyncDisposable;
/**
 * Create a NetScript-managed Fresh app with the baseline bootstrap defaults.
 *
 * This function keeps the default Fresh bootstrap unchanged while exposing
 * optional adapter seams for app construction, static middleware, lifecycle
 * setup, file-system routes, and request telemetry defaults. Calling it
 * explicitly installs the shared server cache provider; importing this module
 * alone does not mutate the provider registry.
 */
export function defineFreshApp<State extends object>(
  options?: DefineFreshAppOptions<State>,
): App<State>;
export function defineFreshApp<State extends object>(
  options: DefineFreshAppOptions<State> = {},
): App<State> {
  let serverCacheEnabled = false;
  if (options.serverCache !== false) {
    serverCacheEnabled = installDefaultServerCache();
    if (!serverCacheEnabled && options.serverCache === true) {
      throw new Error(
        'defineFreshApp({ serverCache: true }) conflicts with Vite unifiedRuntime.serverCache: false.',
      );
    }
  }

  const app = options.app ?? options.createApp?.(options.freshConfig) ??
    new App<State>(options.freshConfig);

  options.preConfigure?.(app);

  // A direct service request owns its request context and server span.
  if (options.unifiedServices) mountUnifiedServices(app, options.unifiedServices);

  // Vite and Nitro serve the static directory. Preserve explicit middleware ordering.
  if (options.staticFiles) app.use(options.staticFiles);

  if (options.telemetry !== false) {
    app.use(createFreshAppTelemetryMiddleware(options));
  }

  if (options.middleware && options.middleware.length > 0) {
    app.use(...options.middleware);
  }

  if (
    options.queryCacheInvalidation !== false &&
    (serverCacheEnabled || options.queryCacheInvalidation !== undefined)
  ) {
    registerQueryCacheInvalidationRoute(app, options.queryCacheInvalidation);
  }

  options.configure?.(app);
  registerFsRoutes(app, options);

  return app;
}

function registerFsRoutes<State extends object>(
  app: App<State>,
  options: DefineFreshAppOptions<State>,
): void {
  if (options.fsRoutes === false) {
    app.fsRoutes(false);
    return;
  }

  const pattern = typeof options.fsRoutes === 'string' ? options.fsRoutes : undefined;

  if (typeof options.fsRoutes === 'function') {
    // A custom registrar owns the mount. It can call fsRoutes(prefix) to
    // explicitly opt back into Vite's generated file router.
    app.fsRoutes(false);
    options.fsRoutes(app, pattern);
    return;
  }

  if (pattern) {
    app.fsRoutes(pattern);
  } else {
    app.fsRoutes();
  }
}
