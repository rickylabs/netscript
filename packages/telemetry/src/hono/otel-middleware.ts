/**
 * Hono OpenTelemetry middleware integration.
 *
 * This adapter owns HTTP SERVER span creation, lifecycle, route naming, and
 * W3C propagation for NetScript services. It is adapted from `@hono/otel` 1.4.1
 * (MIT; see THIRD_PARTY_NOTICES.md) because the upstream package reads Hono 4's
 * route helper with its own Hono copy, which cannot read Hono 5 request
 * context. The service and this adapter use the same pinned Hono release.
 *
 * @module
 */

import {
  context as otelContext,
  metrics,
  propagation,
  SpanKind,
  SpanStatusCode,
  trace,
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
  METRIC_HTTP_SERVER_REQUEST_DURATION,
} from '@opentelemetry/semantic-conventions';
import { METRIC_HTTP_SERVER_ACTIVE_REQUESTS } from '@opentelemetry/semantic-conventions/incubating';
import type { Context as HonoContext } from 'hono';
import { routePath } from 'hono/route';
import {
  hasActiveGlobalMeterProvider,
  hasActiveGlobalTracerProvider,
} from '../adapters/otel/tracer-state.ts';
import type {
  Attributes,
  Context,
  SpanOptions,
  SpanStatus,
  TimeInput,
} from '../application/mod.ts';
import type { Counter, Histogram, MetricInstrumentOptions } from '../ports/mod.ts';
import { claimNativeServer } from './compact-http.ts';
import { isTelemetryEnabled } from '../config/mod.ts';

const SCOPE = '@netscript/telemetry';
const headerGetter = {
  keys: (headers: Headers) => Array.from(headers.keys()),
  get: (headers: Headers, key: string) => headers.get(key) ?? undefined,
};

function matchedRoute(context: HonoContext): string {
  return routePath(context, -1);
}

/** Operations used by the HTTP adapter on an active server span. */
export interface HonoTracingSpan {
  /** Add a header or a response status. */
  setAttribute(name: string, value: string | number): void;
  /** Add service and request attributes. */
  setAttributes(attributes: Attributes): void;
  /** Mark a failed request. */
  setStatus(status: SpanStatus): void;
  /** Record a failure in verbose mode. */
  recordException(error: Error | string): void;
  /** Apply the resolved operation name. */
  updateName(name: string): void;
  /** Finish a span created by this middleware. */
  end(time?: TimeInput): void;
}

/** Middleware returned by {@linkcode createHonoTracingMiddleware}. */
export type HonoTracingMiddleware = (
  context: HonoContext,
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
  /** Provider for HTTP spans when no tracer is supplied. */
  readonly tracerProvider?: {
    getTracer(name: string): NonNullable<HonoTracingMiddlewareOptions['tracer']>;
  };
  /** Provider for HTTP request metrics. */
  readonly meterProvider?: {
    getMeter(name: string): {
      createHistogram(name: string, options?: MetricInstrumentOptions): Histogram;
      createUpDownCounter(name: string, options?: MetricInstrumentOptions): Counter;
    };
  };
  /** Explicit tracer. Takes precedence over the tracer provider. */
  readonly tracer?: {
    startActiveSpan<T>(
      name: string,
      options: SpanOptions,
      parent: Context,
      run: (span: HonoTracingSpan) => T,
    ): T;
  };
  /** Request header names to record on the span. Defaults to none. */
  readonly captureRequestHeaders?: string[];
  /** Response header names to record on the span. Defaults to none. */
  readonly captureResponseHeaders?: string[];
  /** Track the number of requests in progress. Defaults to true. */
  readonly captureActiveRequests?: boolean;
  /** Clock for span start and end times. */
  readonly getTime?: () => TimeInput;
  /** Skip HTTP spans while keeping request metrics. */
  readonly disableTracing?: boolean;
  /** Choose a span name from the current Hono context. */
  readonly spanNameFactory?: (c: HonoContext) => string;
  /** Override the matched route used for span and metric attributes. */
  readonly getRoute?: (c: HonoContext) => string | undefined;
  /** Choose the URL recorded in verbose mode. Compact mode always redacts it. */
  readonly getUrlFull?: (c: HonoContext) => string | undefined;
  /** Version to include in HTTP telemetry. */
  readonly serviceVersion?: string;
}

function errorTypeOf(error: unknown): string {
  return error instanceof Error
    ? error.constructor?.name || error.name || ERROR_TYPE_VALUE_OTHER
    : ERROR_TYPE_VALUE_OTHER;
}

/**
 * Create HTTP tracing middleware for the Hono release used by the service.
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
  const { attributePrefix = '', serviceName, traceDetail } = options;
  const compact = traceDetail === 'compact';
  const hasExplicitTracer = options.tracerProvider !== undefined || options.tracer !== undefined;
  const requestHeaders = new Set(options.captureRequestHeaders?.map((name) => name.toLowerCase()));
  const responseHeaders = new Set(
    options.captureResponseHeaders?.map((name) => name.toLowerCase()),
  );
  let instruments: ReturnType<typeof createInstruments> | undefined;

  return (context, next) => {
    const enabled = isTelemetryEnabled();
    const tracing = !options.disableTracing &&
      (hasExplicitTracer || enabled || hasActiveGlobalTracerProvider());
    const metering = options.meterProvider || enabled || hasActiveGlobalMeterProvider();
    if (!tracing && !metering) return next();

    const reuse = compact && tracing && !hasExplicitTracer
      ? claimNativeServer(context.req.raw)
      : undefined;
    const method = context.req.method;
    const route = resolveValue(matchedRoute, context, '');
    const attrs: Attributes = {
      [ATTR_HTTP_REQUEST_METHOD]: method,
      [ATTR_SERVICE_NAME]: serviceName,
    };
    if (options.serviceVersion !== undefined) attrs[ATTR_SERVICE_VERSION] = options.serviceVersion;
    const provider = metering ? options.meterProvider ?? metrics.getMeterProvider() : undefined;
    if (provider && instruments?.provider !== provider) {
      instruments = createInstruments(provider, options.captureActiveRequests);
    }
    // Keep both counter updates on the same meter even if the global provider changes mid-request.
    const meter = provider ? instruments : undefined;
    const name = (pattern: string) =>
      resolveValue(options.spanNameFactory, context, pattern ? method + ' ' + pattern : method);

    const dispatch = async (server?: HonoTracingSpan, owned = false): Promise<void> => {
      const started = performance.now();
      meter?.active?.add(1, attrs);
      let escaped = true;
      let failure: unknown;
      try {
        server?.setAttributes({
          [attributePrefix + 'netscript.http.service']: serviceName,
          [attributePrefix + 'netscript.http.method']: method,
          [attributePrefix + 'rpc.service']: serviceName,
        });
        await next();
        escaped = false;
        failure = context.error;
      } catch (error) {
        failure = error;
        throw error;
      } finally {
        meter?.active?.add(-1, attrs);
        const status = escaped ? undefined : context.res.status;
        const failed = status === undefined || status >= 500;
        const finalRoute = resolveValue(
          options.getRoute,
          context,
          resolveValue(matchedRoute, context, route),
        );
        const result: Attributes = {};
        if (finalRoute) result[ATTR_HTTP_ROUTE] = finalRoute;
        if (status !== undefined) {
          result[ATTR_HTTP_RESPONSE_STATUS_CODE] = status;
          server?.setAttribute(attributePrefix + 'netscript.http.status_code', status);
        }
        if (failed) {
          result[ATTR_ERROR_TYPE] = escaped || failure !== undefined
            ? errorTypeOf(failure)
            : String(status);
          const message = failure instanceof Error ? failure.message : failure;
          server?.setStatus(
            !compact && typeof message === 'string'
              ? { code: SpanStatusCode.ERROR, message }
              : { code: SpanStatusCode.ERROR },
          );
          if (!compact && failure !== undefined) {
            server?.recordException(failure instanceof Error ? failure : String(failure));
          }
        }
        if (owned && server) {
          server.setAttributes(result);
          server.updateName(name(finalRoute));
          if (!escaped) {
            for (const key of responseHeaders) {
              const value = context.res.headers.get(key);
              if (value !== null) server.setAttribute(ATTR_HTTP_RESPONSE_HEADER(key), value);
            }
          }
        }
        meter?.duration.record((performance.now() - started) / 1000, { ...attrs, ...result });
      }
    };

    // Never finish a Deno-owned span or enrich an unrelated active span.
    if (!tracing || reuse === 'unmanaged') return dispatch();
    if (reuse) return dispatch(reuse);

    const tracer: NonNullable<HonoTracingMiddlewareOptions['tracer']> = options.tracer ??
      (options.tracerProvider ?? trace.getTracerProvider()).getTracer(SCOPE);
    const headers = context.req.raw.headers;
    const parent = propagation.extract(otelContext.active(), headers, headerGetter);
    return tracer.startActiveSpan(
      name(route),
      {
        kind: SpanKind.SERVER,
        startTime: options.getTime?.(),
        attributes: {
          ...attrs,
          [ATTR_URL_FULL]: compact
            ? '[redacted]'
            : resolveValue(options.getUrlFull, context, context.req.url),
          ...(route ? { [ATTR_HTTP_ROUTE]: route } : {}),
        },
      },
      parent,
      async (span) => {
        try {
          for (const key of requestHeaders) {
            const value = headers.get(key);
            if (value !== null) span.setAttribute(ATTR_HTTP_REQUEST_HEADER(key), value);
          }
          await dispatch(span, true);
        } finally {
          span.end(options.getTime?.());
        }
      },
    );
  };
}

function resolveValue(
  resolver: ((context: HonoContext) => string | undefined) | undefined,
  context: HonoContext,
  fallback: string,
): string {
  try {
    const value = resolver?.(context);
    return typeof value === 'string' && value.length > 0 ? value : fallback;
  } catch {
    // A failed custom resolver must not interrupt request handling.
    return fallback;
  }
}

function createInstruments(
  provider: NonNullable<HonoTracingMiddlewareOptions['meterProvider']>,
  captureActiveRequests: boolean | undefined,
) {
  const meter = provider.getMeter(SCOPE);
  const durationOptions = {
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
  };
  const duration = meter.createHistogram(METRIC_HTTP_SERVER_REQUEST_DURATION, durationOptions);
  const active = captureActiveRequests === false
    ? undefined
    : meter.createUpDownCounter(METRIC_HTTP_SERVER_ACTIVE_REQUESTS, {
      description: 'Number of active HTTP server requests',
      unit: '{request}',
    });
  return { provider, duration, active };
}
