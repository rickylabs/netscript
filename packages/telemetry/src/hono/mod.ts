/**
 * Hono tracing middleware helpers for {@linkcode @netscript/telemetry}.
 */

export {
  createHonoTracingMiddleware,
  type HonoTracingMiddleware,
  type HonoTracingMiddlewareOptions,
} from './otel-middleware.ts';
export { captureDenoServerSpan } from './compact-http.ts';
