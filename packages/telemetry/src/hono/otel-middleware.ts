/**
 * Hono OpenTelemetry middleware integration.
 *
 * This adapter owns HTTP SERVER span creation, lifecycle, route naming, and
 * W3C propagation for NetScript services. It is adapted from `@hono/otel` 1.4.1
 * (MIT; see THIRD_PARTY_NOTICES.md) because the upstream package reads Hono 4's
 * route helper with its own Hono copy, which cannot read Hono 5 request
 * context. NetScript resolves the route through the active Hono version's
 * public helper when available and falls back to Hono 4's request getters.
 *
 * @module
 */

import {
  type Attributes,
  context as otelContext,
  type Exception,
  type MeterProvider,
  metrics,
  propagation,
  type Span,
  SpanKind,
  SpanStatusCode,
  type TimeInput,
  trace,
  type Tracer,
  type TracerProvider,
  ValueType,
} from '@opentelemetry/api';
import {
  ATTR_ERROR_TYPE,
  ATTR_HTTP_REQUEST_HEADER,
  ATTR_HTTP_REQUEST_METHOD,
  ATTR_HTTP_RESPONSE_HEADER,
  ATTR_HTTP_RESPONSE_STATUS_CODE,
  ATTR_HTTP_ROUTE,
  ATTR_SERVICE_NAME,
  ATTR_SERVICE_VERSION,
  ATTR_URL_FULL,
  ERROR_TYPE_VALUE_OTHER,
} from '@opentelemetry/semantic-conventions';
import { METRIC_HTTP_SERVER_ACTIVE_REQUESTS } from '@opentelemetry/semantic-conventions/incubating';
import type { Context as HonoContext } from 'hono';
import { routePath as hono5RoutePath } from 'hono/route';
import {
  hasActiveGlobalMeterProvider,
  hasActiveGlobalTracerProvider,
} from '../adapters/otel/tracer-state.ts';
import { claimNativeServer, compactHttpConfig } from './compact-http.ts';
import { isTelemetryEnabled } from '../config/mod.ts';

const HONO_INSTRUMENTATION_SCOPE: { readonly name: string; readonly version: string } = {
  name: '@netscript/telemetry',
  version: '1.0.0',
};

interface NormalizedHonoInstrumentationConfig extends HonoTracingMiddlewareOptions {
  readonly requestHeaderSet: ReadonlySet<string>;
  readonly responseHeaderSet: ReadonlySet<string>;
}

/** Structural Hono request surface shared by Hono 4 and Hono 5 contexts. */
export interface HonoRequestLike {
  readonly raw: Request;
  readonly url: string;
  readonly method: string;
  readonly path?: string;
  header(): Record<string, string>;
  header(name: string): string | undefined;
}

/** Structural Hono context surface shared by Hono 4 and Hono 5 contexts. */
export interface HonoContextLike {
  readonly req: HonoRequestLike;
  readonly res: Response;
  readonly error?: unknown;
}

/** Middleware returned by {@linkcode createHonoTracingMiddleware}. */
export type HonoTracingMiddleware = (
  context: HonoContextLike,
  next: () => Promise<void>,
) => Promise<Response | void>;

/**
 * Options for NetScript's Hono tracing middleware.
 */
export interface HonoTracingMiddlewareOptions {
  /** Service name recorded as `service.name` and `rpc.service`. */
  readonly serviceName: string;
  /** Compact mode reuses Deno's native inbound span when available. */
  readonly traceDetail?: 'compact' | 'verbose';

  /**
   * Optional prefix for NetScript-owned attributes.
   *
   * @default "" (no prefix)
   */
  readonly attributePrefix?: string;
  readonly tracerProvider?: TracerProvider;
  readonly meterProvider?: MeterProvider;
  readonly tracer?: Tracer;
  readonly captureRequestHeaders?: string[];
  readonly captureResponseHeaders?: string[];
  readonly captureActiveRequests?: boolean;
  readonly getTime?: () => TimeInput;
  readonly disableTracing?: boolean;
  readonly spanNameFactory?: (c: HonoContext) => string;
  readonly getRoute?: (c: HonoContext) => string | undefined;
  readonly getUrlFull?: (c: HonoContext) => string | undefined;
  readonly serviceVersion?: string;
}

function normalizeConfig(
  config: HonoTracingMiddlewareOptions,
): NormalizedHonoInstrumentationConfig {
  const requestHeaders = [...(config.captureRequestHeaders ?? [])];
  const responseHeaders = [...(config.captureResponseHeaders ?? [])];
  return {
    ...config,
    captureActiveRequests: config.captureActiveRequests ?? true,
    captureRequestHeaders: requestHeaders,
    captureResponseHeaders: responseHeaders,
    requestHeaderSet: new Set(requestHeaders.map((name) => name.toLowerCase())),
    responseHeaderSet: new Set(responseHeaders.map((name) => name.toLowerCase())),
  };
}

function errorTypeOf(error: unknown): string {
  return error instanceof Error
    ? error.constructor?.name || error.name || ERROR_TYPE_VALUE_OTHER
    : ERROR_TYPE_VALUE_OTHER;
}

function toException(error: unknown): Exception {
  if (error instanceof Error || typeof error === 'string') return error;
  if (typeof error === 'object' && error !== null) return error as Exception;
  return String(error);
}

function errorMessage(error: unknown): string | undefined {
  if (error === undefined) return undefined;
  const exception = toException(error);
  if (typeof exception === 'string') return exception;
  return typeof exception.message === 'string' ? exception.message : undefined;
}

function resolveTracer(config: NormalizedHonoInstrumentationConfig): Tracer | undefined {
  if (config.tracer) return config.tracer;
  const provider = config.tracerProvider ?? trace.getTracerProvider();
  return provider.getTracer(HONO_INSTRUMENTATION_SCOPE.name, HONO_INSTRUMENTATION_SCOPE.version);
}

function getMeter(config: NormalizedHonoInstrumentationConfig) {
  return (config.meterProvider ?? metrics.getMeterProvider()).getMeter(
    HONO_INSTRUMENTATION_SCOPE.name,
    HONO_INSTRUMENTATION_SCOPE.version,
  );
}

function createRequestDurationTracker(config: NormalizedHonoInstrumentationConfig) {
  const histogram = getMeter(config).createHistogram('http.server.request.duration', {
    description: 'Duration of HTTP requests in seconds',
    unit: 's',
    valueType: ValueType.DOUBLE,
    advice: {
      explicitBucketBoundaries: [
        0.005,
        0.01,
        0.025,
        0.05,
        0.075,
        0.1,
        0.25,
        0.5,
        0.75,
        1,
        2.5,
        5,
        7.5,
        10,
      ],
    },
  });
  return {
    record(duration: number, attrs: Attributes): void {
      histogram.record(duration, attrs);
    },
  };
}

function createActiveRequestsTracker(config: NormalizedHonoInstrumentationConfig) {
  const counter = getMeter(config).createUpDownCounter(METRIC_HTTP_SERVER_ACTIVE_REQUESTS, {
    description: 'Number of active (in-flight) HTTP server requests',
    unit: '{request}',
    valueType: ValueType.DOUBLE,
  });
  return {
    increment(attrs: Attributes): void {
      counter.add(1.0, attrs);
    },
    decrement(attrs: Attributes): void {
      counter.add(-1.0, attrs);
    },
  };
}

/**
 * Resolve the matched route pattern in both Hono 4 and Hono 5.
 *
 * Hono 5 removed `c.req.routePath` and `c.req.matchedRoutes` in favor of
 * `routePath(c, -1)` from `hono/route`; that helper uses a package-private
 * match-result symbol from Hono 5, so calling it with a Hono 4 context throws
 * and falls back to Hono 4's `c.req` getters.
 */
function resolvedRoutePath(context: HonoContextLike): string {
  try {
    const path = hono5RoutePath(context as unknown as HonoContext, -1);
    if (typeof path === 'string' && path.length > 0) return path;
  } catch {
    // Hono 4 contexts do not carry Hono 5's match-result symbol.
  }
  const req = context.req as unknown as {
    readonly routePath?: unknown;
    readonly matchedRoutes?: ReadonlyArray<{ readonly path?: string }>;
  };
  try {
    if (typeof req.routePath === 'string' && req.routePath.length > 0) return req.routePath;
  } catch {
    // Ignore request getter errors from custom context wrappers.
  }
  try {
    const routes = req.matchedRoutes;
    if (Array.isArray(routes)) {
      const last = routes.at(-1)?.path;
      if (typeof last === 'string' && last.length > 0) return last;
    }
  } catch {
    // Ignore request getter errors from custom context wrappers.
  }
  return '';
}

function createHttpInstrumentationMiddleware(
  userConfig: HonoTracingMiddlewareOptions,
): HonoTracingMiddleware {
  const config = normalizeConfig(userConfig);
  const tracer = config.disableTracing ? undefined : resolveTracer(config);

  const spanName = (c: HonoContextLike): string => {
    if (config.spanNameFactory) {
      return config.spanNameFactory(c as unknown as HonoContext);
    }
    return `${c.req.method} ${resolvedRoutePath(c)}`;
  };
  const urlFull = (c: HonoContextLike): string => {
    if (config.getUrlFull) {
      try {
        const resolved = config.getUrlFull(c as unknown as HonoContext);
        if (typeof resolved === 'string' && resolved.length > 0) return resolved;
      } catch {
        // Ignore user resolver failures and fall back to the raw URL.
      }
    }
    return c.req.url;
  };

  const activeReqs = config.captureActiveRequests ? createActiveRequestsTracker(config) : undefined;
  const requestDuration = createRequestDurationTracker(config);

  return async (c, next): Promise<Response | void> => {
    const parent = propagation.extract(otelContext.active(), c.req.header());
    const method = c.req.method;
    const stableAttrs: Attributes = {
      [ATTR_HTTP_REQUEST_METHOD]: method,
      [ATTR_SERVICE_NAME]: config.serviceName,
      [ATTR_SERVICE_VERSION]: config.serviceVersion,
    };

    activeReqs?.increment(stableAttrs);
    const monotonicStartTime = performance.now();

    const deferredRequestHeaderAttributes: Record<string, string> = {};
    for (const [rawName, value] of Object.entries(c.req.header())) {
      const name = rawName.toLowerCase();
      if (config.requestHeaderSet.has(name)) {
        deferredRequestHeaderAttributes[ATTR_HTTP_REQUEST_HEADER(name)] = value;
      }
    }

    const contextError = (): unknown => c.error;

    const finalize = (span: Span | undefined, error: unknown, escaped: boolean): void => {
      const status = escaped ? undefined : c.res.status;
      const failed = status === undefined || status >= 500;
      let errorType: string | undefined;
      if (failed) {
        errorType = status === undefined || error !== undefined
          ? errorTypeOf(error)
          : String(status);
      }

      try {
        if (span) {
          if (status !== undefined) {
            for (const [name, value] of c.res.headers.entries()) {
              const lower = name.toLowerCase();
              if (config.responseHeaderSet.has(lower)) {
                span.setAttribute(ATTR_HTTP_RESPONSE_HEADER(lower), value);
              }
            }
            span.setAttribute(ATTR_HTTP_RESPONSE_STATUS_CODE, status);
          }
          if (errorType !== undefined) span.setAttribute(ATTR_ERROR_TYPE, errorType);
          if (failed) {
            if (status === undefined || error !== undefined) {
              try {
                span.recordException(toException(error));
              } catch {
                // Ignore errors when recording exceptions.
              }
            }
            span.setStatus({
              code: SpanStatusCode.ERROR,
              message: errorMessage(error),
            });
          }
        }
      } finally {
        activeReqs?.decrement(stableAttrs);
        let finalRoute = resolvedRoutePath(c);
        if (config.getRoute) {
          try {
            const resolved = config.getRoute(c as unknown as HonoContext);
            if (typeof resolved === 'string' && resolved.length > 0) finalRoute = resolved;
          } catch {
            // Ignore user resolver failures and keep the matched route pattern.
          }
        }
        span?.setAttribute(ATTR_HTTP_ROUTE, finalRoute);
        span?.updateName(spanName(c));
        const duration = (performance.now() - monotonicStartTime) / 1000;
        requestDuration.record(duration, {
          ...stableAttrs,
          [ATTR_HTTP_ROUTE]: finalRoute,
          ...(status !== undefined && { [ATTR_HTTP_RESPONSE_STATUS_CODE]: status }),
          ...(errorType !== undefined && { [ATTR_ERROR_TYPE]: errorType }),
        });
      }
    };

    if (!tracer) {
      try {
        await next();
        finalize(undefined, contextError(), false);
      } catch (error) {
        finalize(undefined, error, true);
        throw error;
      }
      return;
    }

    return await tracer.startActiveSpan(
      spanName(c),
      {
        kind: SpanKind.SERVER,
        startTime: config.getTime?.(),
        attributes: {
          ...stableAttrs,
          [ATTR_URL_FULL]: urlFull(c),
          [ATTR_HTTP_ROUTE]: resolvedRoutePath(c),
        },
      },
      parent,
      async (span) => {
        try {
          for (const [key, value] of Object.entries(deferredRequestHeaderAttributes)) {
            span.setAttribute(key, value);
          }
          await next();
          finalize(span, contextError(), false);
        } catch (error) {
          finalize(span, error, true);
          throw error;
        } finally {
          span.end(config.getTime?.());
        }
      },
    );
  };
}

/**
 * Create Hono HTTP tracing middleware compatible with Hono 4 and Hono 5.
 *
 * @param options - NetScript service name plus transparent Hono instrumentation options.
 * @returns A Hono middleware handler.
 *
 * @example
 * ```ts
 * import type { Hono } from "hono";
 * import { createHonoTracingMiddleware } from "@netscript/telemetry/hono";
 *
 * declare const app: Hono;
 *
 * app.use("*", createHonoTracingMiddleware({ serviceName: "users" }));
 * ```
 */
export function createHonoTracingMiddleware(
  options: HonoTracingMiddlewareOptions,
): HonoTracingMiddleware {
  const { attributePrefix = '', serviceName, traceDetail, ...upstreamConfig } = options;
  const compact = traceDetail === 'compact';
  const hasExplicitTracer = upstreamConfig.tracerProvider !== undefined ||
    upstreamConfig.tracer !== undefined;
  const hasExplicitMeter = upstreamConfig.meterProvider !== undefined;
  let metricsOnly: HonoTracingMiddleware | undefined;
  let middleware: HonoTracingMiddleware | undefined;
  const ensureMiddleware = (): HonoTracingMiddleware => {
    middleware ??= createHttpInstrumentationMiddleware({
      ...upstreamConfig,
      ...(compact && upstreamConfig.disableTracing !== true && compactHttpConfig(upstreamConfig)),
      serviceName,
    });
    return middleware;
  };

  return (context, next) => {
    const telemetryEnabled = isTelemetryEnabled();
    const tracingActive = upstreamConfig.disableTracing !== true &&
      (hasExplicitTracer || telemetryEnabled || hasActiveGlobalTracerProvider());
    const metricsActive = hasExplicitMeter || telemetryEnabled || hasActiveGlobalMeterProvider();
    if (!tracingActive && !metricsActive) {
      return next();
    }

    const reuse = compact && tracingActive && !hasExplicitTracer
      ? claimNativeServer(context.req.raw)
      : undefined;
    const activeMiddleware = reuse
      ? metricsOnly ??= createHttpInstrumentationMiddleware({
        ...upstreamConfig,
        serviceName,
        disableTracing: true,
      })
      : ensureMiddleware();
    return activeMiddleware(context, async () => {
      const server = !tracingActive || reuse === 'unmanaged'
        ? undefined
        : reuse ?? trace.getActiveSpan();
      server?.setAttributes({
        [`${attributePrefix}netscript.http.service`]: serviceName,
        [`${attributePrefix}netscript.http.method`]: context.req.method,
        [`${attributePrefix}rpc.service`]: serviceName,
      });

      try {
        await next();
      } catch (error) {
        if (compact) server?.setStatus({ code: SpanStatusCode.ERROR });
        throw error;
      } finally {
        if (compact && server && context.res.status >= 500) {
          server.setStatus({ code: SpanStatusCode.ERROR });
        }
        server?.setAttribute(`${attributePrefix}netscript.http.status_code`, context.res.status);
      }
    });
  };
}
