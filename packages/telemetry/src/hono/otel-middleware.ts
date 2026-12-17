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
import { SpanStatusCode, trace } from '@opentelemetry/api';
import {
  hasActiveGlobalMeterProvider,
  hasActiveGlobalTracerProvider,
} from '../adapters/otel/tracer-state.ts';
import { claimNativeServer, compactHttpConfig } from './compact-http.ts';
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
  const hasExplicitTracer = upstreamConfig.tracerProvider !== undefined ||
    upstreamConfig.tracer !== undefined;
  const hasExplicitMeter = upstreamConfig.meterProvider !== undefined;
  let metricsOnly: HonoTracingMiddleware | undefined;
  let middleware: HonoTracingMiddleware | undefined;
  const ensureMiddleware = (): HonoTracingMiddleware => {
    middleware ??= httpInstrumentationMiddleware({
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
      ? metricsOnly ??= httpInstrumentationMiddleware({
        ...upstreamConfig,
        serviceName,
        disableTracing: true,
      })
      : ensureMiddleware();
    return activeMiddleware(context, async () => {
      // A custom Deno host may have installed a local span. Without an
      // ingress capture, Deno alone owns its server attributes and status.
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
