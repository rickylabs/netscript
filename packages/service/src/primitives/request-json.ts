/**
 * Zero-double-buffering JSON request body reader for Hono and service routes.
 *
 * Reads directly from Web Platform `c.req.raw.json()` instead of Hono's
 * `c.req.json()` text/parse cache, eliminating redundant UTF-8 string decoding
 * and intermediate buffering after `createBodyLimitMiddleware()` has bounded
 * the stream.
 *
 * @example
 * ```ts
 * import { Hono } from 'hono';
 * import { readJsonFast } from '@netscript/service/http';
 *
 * const app = new Hono();
 * app.post('/events', async (c) => {
 *   const payload = await readJsonFast<{ ok: boolean }>(c);
 *   return c.json(payload);
 * });
 * ```
 *
 * @module
 */

/** Minimal structural context exposing the underlying Web Platform `Request`. */
export interface RawRequestContext {
  /** Underlying request wrapper containing the raw Web Platform `Request`. */
  readonly req: {
    /** Raw Web Platform `Request` instance. */
    readonly raw: Request;
  };
}

/**
 * Parses a JSON request body directly via `Request.prototype.json()`,
 * avoiding Hono's intermediate `c.req.text()` clone/cache on large payloads.
 *
 * Safe to invoke downstream of `createBodyLimitMiddleware()`, which replaces
 * `c.req.raw` with a size-bounded request when Transfer-Encoding is chunked.
 *
 * @param contextOrRequest Web Platform `Request` or Hono-compatible context with `req.raw`.
 * @returns Parsed JSON body resolved from `request.json()`.
 * @example
 * ```ts
 * import {
 *   readJsonFast,
 *   type RawRequestContext,
 * } from '@netscript/service/http';
 *
 * declare const c: RawRequestContext;
 * const body = await readJsonFast<{ id: string }>(c);
 * ```
 */
export function readJsonFast<T = unknown>(
  contextOrRequest: Request | RawRequestContext,
): Promise<T> {
  const request = contextOrRequest instanceof Request ? contextOrRequest : contextOrRequest.req.raw;
  return request.json() as Promise<T>;
}
