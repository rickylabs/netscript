/**
 * RPC and error handler primitives for service endpoints.
 *
 * @example
 * ```typescript
 * import type { Hono } from 'hono';
 * import { createNotFoundHandler, createRPCHandler, type ServiceRouter } from '@netscript/service';
 *
 * declare const app: Hono;
 * declare const router: ServiceRouter;
 *
 * const rpcHandler = createRPCHandler(router);
 *
 * app.use('/api/rpc/*', async (c) => {
 *   const { matched, response } = await rpcHandler.handle(c.req.raw, { prefix: '/api/rpc' });
 *   return matched ? response : c.notFound();
 * });
 *
 * app.notFound(createNotFoundHandler('users'));
 * ```
 *
 * @module
 */

import { env } from 'node:process';
import { RPCHandler } from '@orpc/server/fetch';
import { OpenAPIHandler } from '@orpc/openapi/fetch';
import {
  CORSHandlerPlugin,
  type CORSHandlerPluginOptions,
  GetMethodCsrfProtectionHandlerPlugin,
  HeadMethodHandlerPlugin,
  RequestCompressionHandlerPlugin,
  RequestLimitHandlerPlugin,
  ResponseCompressionHandlerPlugin,
  ResponseHeadersHandlerPlugin,
  SignalSyncHandlerPlugin,
  TimeoutHandlerPlugin,
} from '@orpc/server/plugins';
import { ZodToJsonSchemaConverter } from '@orpc/zod';
import { SmartCoercionHandlerPlugin } from '@orpc/json-schema';
import { codecStatuses, handlerStatusMap } from './error-statuses.ts';
import { createServiceLogger } from '@netscript/logger';
import { LoggingPlugin } from '@netscript/logger/orpc';
import { ErrorHandlingPlugin, TracingPlugin } from '@netscript/telemetry/orpc';
import { createOverloadResponse, isEmfileError } from '../builder/runtime-limits.ts';
import { PROCEDURE_RESPONSE_HEADERS_SYMBOL } from '../middleware/procedure-pipeline.ts';
import type {
  FetchHandler,
  ServiceErrorHandler,
  ServiceHandlerPlugin,
  ServiceNotFoundHandler,
  ServiceRouter,
} from '../types.ts';
import { openApiValidation, procedureErrors } from './openapi-validation.ts';
import { isOrpcRouter } from './orpc-router.ts';
import { type RawRequestContext, readJsonFast } from './request-json.ts';
import {
  appendVaryToken,
  ProtocolGuardHandlerPlugin,
  RPC_PROTOCOL_HEADER,
  RPC_PROTOCOL_HEADER_LOWER,
  rpcMethods,
} from './rpc-protocol-guard.ts';

export { type RawRequestContext, readJsonFast };

/**
 * Configuration options for RPC handlers.
 */
export interface RPCHandlerConfig {
  /** Service name for telemetry */
  serviceName?: string;
  /** Additional oRPC plugins */
  plugins?: ServiceHandlerPlugin[];
  /** Compress eligible unary responses when the caller accepts gzip or deflate. Off by default. */
  responseCompression?: {
    /** Minimum payload bytes. Defaults to 1024. */
    threshold?: number;
  };
  /** Accept compressed requests and enforce a decoded body limit. Off by default. */
  requestCompression?: {
    /** Maximum decoded request bytes, including for uncompressed requests. */
    maxBodySize: number;
  };
  /** Process-wide oRPC trace propagation in verbose mode. Omitted directions default to true. */
  propagation?: {
    /** Read incoming trace context. */
    extract?: boolean;
    /** Write outgoing trace context. */
    inject?: boolean;
  };
  /** Enable request tracing (default: true) */
  tracing?: boolean;
  /** Compact creates one procedure span. Omission preserves verbose upstream instrumentation. */
  traceDetail?: 'compact' | 'verbose';
  /** Enable error handling plugin (default: true) */
  errorHandling?: boolean;
  /** Enable request deduplication for GET requests (default: true) */
  deduplication?: boolean;
  /** Limit the error handling plugin's 4xx warnings to these codes. An empty list disables warnings. */
  warnOnlyCodes?: string[];
  /** Enable logging plugin (default: true) */
  logging?: boolean;
  /** Enable debug mode for verbose logging (default: NETSCRIPT_DEBUG env var) */
  debug?: boolean;
  /** Extra field-name fragments redacted from debug-mode RPC input logs (`LoggingPlugin`). */
  redactFields?: readonly string[];
  /** Override HTTP error statuses for codecs and telemetry. Include custom statuses from lazy routers. */
  errorStatusMap?: Readonly<Record<string, number>>;
  /**
   * Enable oRPC `ResponseHeadersHandlerPlugin` so procedure middleware (such as
   * `withProcedureRateLimit()`) can emit HTTP response headers like `Retry-After`
   * without breaking application-owned non-`Headers` `resHeaders` context fields.
   * Defaults to `false` unless opted in (enabled automatically by `ServiceBuilder`
   * when procedure rate limits are configured).
   */
  responseHeaders?: boolean;
  /** Enable standalone CORS. Services using withCors() leave this off. */
  cors?: boolean | CORSHandlerPluginOptions<object>;
  /** Allow GET for declared GET and HEAD queries. Disable for SameSite=None cookies. */
  allowGetRpc?: boolean;
  /** Abort a streaming procedure when the consumer disconnects. Defaults to true. */
  signalSync?: boolean;
  /** Milliseconds until the call returns a result or a stream. Disabled by default. */
  timeout?: number;
  /** Maximum lifetime in milliseconds once a stream opens. Disabled by default. */
  streamingTimeout?: number;
  /**
   * Enable oRPC `SmartCoercionHandlerPlugin` in `createOpenAPIHandler` (default: `true`).
   * Pass `false` to bypass recursive smart coercion when request payloads already
   * match schema types directly.
   */
  smartCoercion?: boolean;
  /** Opt into a minimal error body and status for invalid OpenAPI inputs only. */
  validationStatus?: 400 | 422;
}

/**
 * Creates the standard set of oRPC plugins.
 *
 * @example
 * ```typescript
 * const plugins = createRPCPlugins({
 *   serviceName: 'users',
 *   tracing: true,
 *   errorHandling: true,
 * });
 * ```
 */
export function createRPCPlugins(config: RPCHandlerConfig): ServiceHandlerPlugin[] {
  const plugins: ServiceHandlerPlugin[] = [];

  if (
    config.signalSync !== false &&
    !config.plugins?.some((p) => p instanceof SignalSyncHandlerPlugin)
  ) {
    plugins.push(new SignalSyncHandlerPlugin<object>());
  }
  const { timeout, streamingTimeout } = config;
  if (timeout !== undefined || streamingTimeout !== undefined) {
    for (const [key, value] of Object.entries({ timeout, streamingTimeout })) {
      if (value !== undefined && (!Number.isInteger(value) || value < 1 || value > 2_147_483_647)) {
        throw new RangeError(`${key} must be an integer between 1 and 2147483647 milliseconds`);
      }
    }
    plugins.push(new TimeoutHandlerPlugin<object>({ timeout, streamingTimeout }));
  }

  if (config.requestCompression) {
    const { maxBodySize } = config.requestCompression;
    if (!Number.isSafeInteger(maxBodySize) || maxBodySize <= 0) {
      throw new RangeError('requestCompression.maxBodySize must be a positive safe integer');
    }
    plugins.push(
      new RequestCompressionHandlerPlugin<object>(),
      new RequestLimitHandlerPlugin<object>({ maxBodySize }),
    );
  }
  if (config.responseCompression) {
    const { threshold = 1024 } = config.responseCompression;
    if (!Number.isSafeInteger(threshold) || threshold < 0) {
      throw new RangeError('responseCompression.threshold must be a non-negative safe integer');
    }
    plugins.push(new ResponseCompressionHandlerPlugin<object>({ threshold }), {
      name: 'netscript-vary-encoding',
      after: ['~response-compression'],
      init(options) {
        // Identity representations also vary when the client omits Accept-Encoding.
        return {
          ...options,
          routingInterceptors: [async ({ next }) => {
            const result = await next();
            if (result.matched) appendVaryToken(result.response.headers, 'Accept-Encoding');
            return result;
          }, ...options.routingInterceptors ?? []],
        };
      },
    });
  }

  // Tracing plugin
  if (config.tracing !== false && config.serviceName) {
    plugins.push(
      new TracingPlugin({
        serviceName: config.serviceName,
        recordInputKeys: true,
        traceDetail: config.traceDetail,
        propagation: config.propagation,
        errorStatusMap: config.errorStatusMap,
      }),
    );
  }

  // Error handling plugin
  if (config.errorHandling !== false && config.serviceName) {
    plugins.push(
      new ErrorHandlingPlugin({
        serviceName: config.serviceName,
        warnOnlyCodes: config.warnOnlyCodes,
        errorStatusMap: config.errorStatusMap,
      }),
    );
  }

  // Logging plugin
  if (config.logging !== false && config.serviceName) {
    plugins.push(
      new LoggingPlugin({
        serviceName: config.serviceName,
        debug: config.debug,
        redactFields: config.redactFields,
        errorStatusMap: config.errorStatusMap,
      }),
    );
  }

  // Response headers plugin (enabled when opted in, e.g. by ServiceBuilder.withProcedureRateLimit()).
  // Skip adding a second instance if the caller already supplied ResponseHeadersHandlerPlugin in config.plugins.
  const hasCallerResponseHeadersHandlerPlugin = config.plugins?.some(
    (plugin) => plugin instanceof ResponseHeadersHandlerPlugin,
  ) ?? false;
  if (config.responseHeaders === true && !hasCallerResponseHeadersHandlerPlugin) {
    plugins.push(createSafeResponseHeadersHandlerPlugin());
  }

  // Standalone CORS is opt-in.
  if (config.cors) {
    plugins.push(new CORSHandlerPlugin(config.cors === true ? {} : config.cors));
  }

  // Add any custom plugins
  if (config.plugins) {
    plugins.push(...config.plugins);
  }

  return plugins;
}

/**
 * Creates an oRPC RPC handler for type-safe client communication.
 *
 * @example
 * ```typescript
 * import type { Hono } from 'hono';
 * import type { ServiceRouter } from '@netscript/service';
 *
 * declare const app: Hono;
 * declare const router: ServiceRouter;
 *
 * const rpcHandler = createRPCHandler(router, { serviceName: 'users' });
 *
 * app.use('/api/rpc/*', async (c, next) => {
 *   const { matched, response } = await rpcHandler.handle(c.req.raw, {
 *     prefix: '/api/rpc',
 *     context: {},
 *   });
 *   if (matched) return c.newResponse(response.body, response);
 *   return await next();
 * });
 * ```
 */
export function createRPCHandler<T extends ServiceRouter>(
  router: T,
  config?: RPCHandlerConfig,
): FetchHandler {
  if (!isOrpcRouter(router)) {
    throw new TypeError('Service router must be an object');
  }

  const errorStatusMap = handlerStatusMap(router, config?.errorStatusMap);
  const allowGet = config?.allowGetRpc !== false;
  const allowMethods = rpcMethods(allowGet);
  let cors = config?.cors;
  if (
    cors && typeof cors === 'object' && cors.allowHeaders &&
    !cors.allowHeaders.some((key) => key.trim().toLowerCase() === RPC_PROTOCOL_HEADER_LOWER)
  ) {
    cors = { ...cors, allowHeaders: [...cors.allowHeaders, RPC_PROTOCOL_HEADER] };
  }
  const guard = new ProtocolGuardHandlerPlugin(router, { allowMethods });
  const plugins = [
    guard,
    new HeadMethodHandlerPlugin<object>(),
    ...(cors ? [guard.preflight()] : []),
    ...(allowGet ? [new GetMethodCsrfProtectionHandlerPlugin<object>()] : []),
    ...createRPCPlugins({ ...config, cors, errorStatusMap }),
    procedureErrors(),
  ];
  return new RPCHandler(router, {
    plugins,
    allowMethods,
    errorStatuses: codecStatuses(errorStatusMap),
  });
}

/**
 * Creates an oRPC OpenAPI handler for REST-style API access.
 * Includes SmartCoercionHandlerPlugin for automatic query string type coercion.
 *
 * @example
 * ```typescript
 * import type { Hono } from 'hono';
 * import type { ServiceRouter } from '@netscript/service';
 *
 * declare const app: Hono;
 * declare const router: ServiceRouter;
 *
 * const openApiHandler = createOpenAPIHandler(router, { serviceName: 'users' });
 *
 * app.use('/api/*', async (c, next) => {
 *   const { matched, response } = await openApiHandler.handle(c.req.raw, {
 *     prefix: '/api',
 *     context: {},
 *   });
 *   if (matched) return c.newResponse(response.body, response);
 *   return await next();
 * });
 * ```
 */
export function createOpenAPIHandler<T extends ServiceRouter>(
  router: T,
  config?: RPCHandlerConfig,
): FetchHandler {
  if (!isOrpcRouter(router)) {
    throw new TypeError('Service router must be an object');
  }

  const errorStatusMap = handlerStatusMap(router, config?.errorStatusMap);
  const plugins = createRPCPlugins({ ...config, errorStatusMap });
  if (config?.smartCoercion !== false) {
    plugins.push(new SmartCoercionHandlerPlugin({ converters: [new ZodToJsonSchemaConverter()] }));
  }
  const validation = config?.validationStatus === undefined
    ? undefined
    : openApiValidation(config.validationStatus);
  return new OpenAPIHandler(router, {
    errorStatuses: codecStatuses(errorStatusMap),
    ...validation,
    plugins: [
      new HeadMethodHandlerPlugin<object>(),
      ...plugins,
      ...validation?.plugins ?? [procedureErrors()],
    ],
  });
}

/**
 * Creates a 404 Not Found handler for unmatched routes.
 *
 * @example
 * ```typescript
 * import type { Hono } from 'hono';
 *
 * declare const app: Hono;
 *
 * app.notFound(createNotFoundHandler('users'));
 * ```
 */
export function createNotFoundHandler(serviceName: string): ServiceNotFoundHandler {
  return (c): Response => {
    return c.json(
      {
        error: 'NOT_FOUND',
        message: `Route not found on ${serviceName} service`,
        path: c.req.path,
      },
      404,
    );
  };
}

/**
 * Creates a global error handler for uncaught exceptions.
 *
 * @example
 * ```typescript
 * import type { Hono } from 'hono';
 *
 * declare const app: Hono;
 *
 * app.onError(createErrorHandler('users'));
 * ```
 */
export function createErrorHandler(serviceName: string): ServiceErrorHandler {
  const logger = createServiceLogger(serviceName);

  return (err, c): Response => {
    if (isEmfileError(err)) {
      logger.warn('Shedding load due to file descriptor exhaustion (EMFILE)', {
        error: err.message,
      });
      return createOverloadResponse(
        'FD_EXHAUSTION',
        'Service temporarily unavailable due to file descriptor exhaustion; retry shortly',
      );
    }

    logger.error('Unhandled service error', {
      error: err.message,
      stack: err.stack,
    });

    return c.json(
      {
        error: 'INTERNAL_ERROR',
        message: env.DENO_ENV === 'development' ? err.message : 'Internal server error',
      },
      500,
    );
  };
}

type UpstreamResponseHeadersInitOptions = Parameters<
  InstanceType<typeof ResponseHeadersHandlerPlugin>['init']
>[0];

type UpstreamRootInterceptor = NonNullable<
  UpstreamResponseHeadersInitOptions['routingInterceptors']
>[number];

function createSafeResponseHeadersHandlerPlugin(): ServiceHandlerPlugin {
  const upstream = new ResponseHeadersHandlerPlugin();

  return {
    name: 'netscript-response-headers',
    before: upstream.before,
    init(handlerOptions) {
      const upstreamInterceptor = upstream.init({}).routingInterceptors?.[0];
      if (!upstreamInterceptor) return handlerOptions;

      const safeInterceptor: UpstreamRootInterceptor = async (interceptorOptions) => {
        const ctx = interceptorOptions.context as Record<PropertyKey, unknown> | undefined;
        const callerResHeaders = ctx?.resHeaders;
        if (callerResHeaders === undefined || callerResHeaders instanceof Headers) {
          return await upstreamInterceptor(interceptorOptions);
        }

        const privateHeaders = new Headers();
        const nextContext = Object.assign({}, interceptorOptions.context, {
          [PROCEDURE_RESPONSE_HEADERS_SYMBOL]: privateHeaders,
        });
        const result = await interceptorOptions.next({
          ...interceptorOptions,
          context: nextContext,
        });

        if (!result.matched) {
          return result;
        }

        let hasHeaders = false;
        const mergedHeaders: Record<string, string | string[] | undefined> = {
          ...result.response.headers,
        };
        for (const [key, value] of privateHeaders) {
          hasHeaders = true;
          const existing = mergedHeaders[key];
          if (Array.isArray(existing)) {
            mergedHeaders[key] = [...existing, value];
          } else if (existing !== undefined) {
            mergedHeaders[key] = [existing, value];
          } else {
            mergedHeaders[key] = value;
          }
        }

        if (!hasHeaders) {
          return result;
        }

        return {
          ...result,
          response: {
            ...result.response,
            headers: mergedHeaders,
          },
        };
      };

      return {
        ...handlerOptions,
        routingInterceptors: [safeInterceptor, ...handlerOptions.routingInterceptors ?? []],
      };
    },
  };
}
