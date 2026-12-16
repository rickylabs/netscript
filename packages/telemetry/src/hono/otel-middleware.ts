/**
 * Hono OpenTelemetry middleware integration.
 *
 * This adapter delegates HTTP SERVER span creation, lifecycle, route naming,
 * and W3C propagation to Hono's first-party `@hono/otel` middleware. NetScript
 * only enriches the active span with framework-owned attributes.
 *
 * @module
 */

import { httpInstrumentationMiddleware } from '@hono/otel';
import { type AttributeValue, isSpanContextValid, SpanStatusCode, trace } from '@opentelemetry/api';
import {
  hasActiveGlobalMeterProvider,
  hasActiveGlobalTracerProvider,
} from '../adapters/otel/tracer-state.ts';
import { getOtelEnvVars, isTelemetryEnabled } from '../config/mod.ts';

type UpstreamHonoOtelConfig = NonNullable<Parameters<typeof httpInstrumentationMiddleware>[0]>;

/** Middleware returned by {@linkcode createHonoTracingMiddleware}. */
export type HonoTracingMiddleware = ReturnType<typeof httpInstrumentationMiddleware>;

/**
 * Options for NetScript's Hono tracing middleware.
 */
export interface HonoTracingMiddlewareOptions extends Omit<UpstreamHonoOtelConfig, 'serviceName'> {
  /** Service name forwarded to `@hono/otel` and recorded as `rpc.service`. */
  readonly serviceName: string;
  /** Compact mode reuses Deno's native inbound span when available. */
  readonly traceDetail?: 'compact' | 'verbose';

  /**
   * Optional prefix for NetScript-owned attributes.
   *
   * @default "" (no prefix)
   */
  readonly attributePrefix?: string;
}

/**
 * Create Hono HTTP tracing middleware backed by Hono's first-party OTel package.
 *
 * @param options - NetScript service name plus transparent `@hono/otel` options.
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
  const native = compact && getOtelEnvVars().OTEL_DENO === 'true';
  const hasExplicitTracer = upstreamConfig.tracerProvider !== undefined ||
    upstreamConfig.tracer !== undefined;
  const hasExplicitMeter = upstreamConfig.meterProvider !== undefined;
  let metricsOnly: HonoTracingMiddleware | undefined;
  let middleware: HonoTracingMiddleware | undefined;
  const ensureMiddleware = (): HonoTracingMiddleware => {
    middleware ??= httpInstrumentationMiddleware({
      ...upstreamConfig,
      ...(compact && { getUrlFull: () => '[redacted]' }),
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

    // Deno.serve already owns the incoming server span. Keep Hono metrics
    // without creating a second SERVER. An unrelated ambient span must not
    // override the parent supplied by a different incoming trace.
    const inbound = native && tracingActive && !hasExplicitTracer
      ? trace.getActiveSpan()?.spanContext()
      : undefined;
    const incoming = inbound && context.req.header('traceparent');
    const reuse = inbound && !inbound.isRemote && isSpanContextValid(inbound) &&
      (!incoming || incoming.slice(3, 35) === inbound.traceId);
    const activeMiddleware = reuse
      ? metricsOnly ??= httpInstrumentationMiddleware({
        ...upstreamConfig,
        serviceName,
        disableTracing: true,
      })
      : ensureMiddleware();
    return activeMiddleware(context, async () => {
      if (tracingActive) {
        setActiveHonoAttributes({
          attributes: {
            [`${attributePrefix}netscript.http.service`]: serviceName,
            [`${attributePrefix}netscript.http.method`]: context.req.method,
            [`${attributePrefix}rpc.service`]: serviceName,
          },
        });
      }

      try {
        await next();
      } catch (error) {
        if (compact && tracingActive) {
          trace.getActiveSpan()?.setStatus({ code: SpanStatusCode.ERROR });
        }
        throw error;
      } finally {
        if (compact && tracingActive && context.res.status >= 400) {
          trace.getActiveSpan()?.setStatus({ code: SpanStatusCode.ERROR });
        }
        if (tracingActive) {
          setActiveHonoAttributes({
            attributes: {
              [`${attributePrefix}netscript.http.status_code`]: context.res.status,
            },
          });
        }
      }
    });
  };
}

function setActiveHonoAttributes(
  options: {
    readonly attributes: Readonly<Record<string, AttributeValue | undefined>>;
  },
): void {
  const span = trace.getActiveSpan();
  if (!span) {
    return;
  }

  span.setAttributes(options.attributes);
}
