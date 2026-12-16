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
import { type AttributeValue, trace } from '@opentelemetry/api';
import {
  hasActiveGlobalMeterProvider,
  hasActiveGlobalTracerProvider,
} from '../adapters/otel/tracer-state.ts';
import { isTelemetryEnabled } from '../config/mod.ts';

type UpstreamHonoOtelConfig = NonNullable<Parameters<typeof httpInstrumentationMiddleware>[0]>;

/** Middleware returned by {@linkcode createHonoTracingMiddleware}. */
export type HonoTracingMiddleware = ReturnType<typeof httpInstrumentationMiddleware>;

/**
 * Options for NetScript's Hono tracing middleware.
 */
export interface HonoTracingMiddlewareOptions extends Omit<UpstreamHonoOtelConfig, 'serviceName'> {
  /** Service name forwarded to `@hono/otel` and recorded as `rpc.service`. */
  readonly serviceName: string;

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
  const { attributePrefix = '', serviceName, ...upstreamConfig } = options;
  const hasExplicitTracer = upstreamConfig.tracerProvider !== undefined ||
    upstreamConfig.tracer !== undefined;
  const hasExplicitMeter = upstreamConfig.meterProvider !== undefined;
  let middleware: HonoTracingMiddleware | undefined;
  const ensureMiddleware = (): HonoTracingMiddleware => {
    middleware ??= httpInstrumentationMiddleware({
      ...upstreamConfig,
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

    const activeMiddleware = ensureMiddleware();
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
      } finally {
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
