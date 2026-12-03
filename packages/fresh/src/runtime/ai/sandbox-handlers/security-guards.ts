/**
 * Shared fail-closed HTTP security guards for `@netscript/fresh/ai/sandbox` routes:
 * raw byte-capped JSON parsing before `JSON.parse`, CSRF checks, principal authentication,
 * deterministic canonical args hashing, and constant-time comparison.
 *
 * @module
 */

import { validateBridgePayload } from '@netscript/ai/mcp-apps';

/** Default maximum HTTP JSON request body size in UTF-8 bytes (`64 KiB`). */
export const DEFAULT_MAX_JSON_BODY_BYTES = 65_536;

const JSON_CONTENT_TYPE = 'application/json; charset=utf-8';
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

/** Authenticated principal returned by a route's `authorize` hook. */
export interface SandboxPrincipal {
  /** Stable authenticated principal identifier. */
  readonly principalId: string;
  /** Optional tenant / workspace identifier. */
  readonly tenantId?: string;
  /** Optional authenticated session / chat thread identifier. */
  readonly sessionId?: string;
  /** Optional granted scopes/roles. */
  readonly scopes?: readonly string[];
}

/** Return value accepted from {@link SandboxAuthorizeHook}. */
export type SandboxAuthorizeResult = SandboxPrincipal | Response | null | undefined;

/** Mandatory request authentication hook for production sandbox call/action routes. */
export type SandboxAuthorizeHook = (
  request: Request,
) => SandboxAuthorizeResult | Promise<SandboxAuthorizeResult>;

/** CSRF verification configuration for mutating sandbox endpoints. */
export interface SandboxCsrfOptions {
  /** Explicit host origins permitted on `Origin` headers in addition to the request's own origin. */
  readonly allowedOrigins?: readonly string[];
  /** Optional cryptographic CSRF token check (for example double-submit or synchronizer token). */
  readonly verifyCsrfToken?: (request: Request) => boolean | Promise<boolean>;
  /** Require an explicit matching `Origin` header even when no `Cookie` header is present. */
  readonly requireForAllRequests?: boolean;
}

/** Build a `no-store` JSON response. */
export function sandboxJsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': JSON_CONTENT_TYPE,
      'cache-control': 'no-store',
    },
  });
}

function normalizeOrigin(raw: string): string | null {
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    return parsed.origin;
  } catch {
    return null;
  }
}

/**
 * Verify CSRF invariants (`Sec-Fetch-Site`, `Origin`, and optional cryptographic token hook).
 *
 * Enforces strict origin matching whenever cookies are present, when `Sec-Fetch-Site` or `Origin`
 * headers are supplied, when `verifyCsrfToken` is configured, or when `requireForAllRequests` is
 * enabled. Returns a `403` `Response` on rejection or `null` when permitted.
 */
export async function verifyCsrfRequest(
  request: Request,
  options: SandboxCsrfOptions = {},
): Promise<Response | null> {
  const hasCookie = request.headers.has('cookie');
  const secFetchSite = request.headers.get('sec-fetch-site')?.trim().toLowerCase() ?? null;
  const originHeader = request.headers.get('origin')?.trim() ?? null;
  const requestOrigin = normalizeOrigin(request.url);

  const allowedOrigins = new Set<string>();
  if (requestOrigin) allowedOrigins.add(requestOrigin);
  for (const raw of options.allowedOrigins ?? []) {
    const normalized = normalizeOrigin(raw);
    if (normalized) allowedOrigins.add(normalized);
  }

  if (secFetchSite !== null) {
    if (secFetchSite === 'cross-site') {
      return sandboxJsonResponse(
        { ok: false, error: 'Cross-site request blocked by CSRF guard.' },
        403,
      );
    }
    if ((hasCookie || options.requireForAllRequests) && secFetchSite !== 'same-origin') {
      return sandboxJsonResponse(
        { ok: false, error: 'CSRF check requires same-origin fetch.' },
        403,
      );
    }
  }

  if (originHeader !== null) {
    const normalizedOrigin = normalizeOrigin(originHeader);
    if (normalizedOrigin === null || !allowedOrigins.has(normalizedOrigin)) {
      return sandboxJsonResponse(
        { ok: false, error: 'Origin header rejected by CSRF guard.' },
        403,
      );
    }
  } else if (hasCookie || options.requireForAllRequests) {
    return sandboxJsonResponse(
      { ok: false, error: 'Missing Origin header for authenticated request.' },
      403,
    );
  }

  if (options.verifyCsrfToken) {
    let tokenOk = false;
    try {
      tokenOk = await options.verifyCsrfToken(request);
    } catch {
      tokenOk = false;
    }
    if (!tokenOk) {
      return sandboxJsonResponse({ ok: false, error: 'Invalid or missing CSRF token.' }, 403);
    }
  }

  return null;
}

/**
 * Authenticate the incoming request via `authorize`, failing closed with `401` on `null`,
 * `undefined`, empty `principalId`, or thrown exceptions.
 */
export async function runSandboxAuthorize(
  authorize: SandboxAuthorizeHook,
  request: Request,
): Promise<
  | { readonly ok: true; readonly principal: SandboxPrincipal }
  | { readonly ok: false; readonly response: Response }
> {
  let result: SandboxAuthorizeResult;
  try {
    result = await authorize(request);
  } catch {
    return {
      ok: false,
      response: sandboxJsonResponse({ ok: false, error: 'Unauthorized.' }, 401),
    };
  }
  if (result instanceof Response) {
    return { ok: false, response: result };
  }
  if (!result || typeof result.principalId !== 'string' || result.principalId.trim().length === 0) {
    return {
      ok: false,
      response: sandboxJsonResponse({ ok: false, error: 'Unauthorized.' }, 401),
    };
  }
  return { ok: true, principal: result };
}

/**
 * Read and parse a JSON HTTP body while enforcing a hard raw UTF-8 byte ceiling **before**
 * invoking `JSON.parse`, then validating structural bounds and prototype-key hygiene via
 * `validateBridgePayload`.
 */
export async function readBoundedJsonBody(
  request: Request,
  maxBytes: number = DEFAULT_MAX_JSON_BODY_BYTES,
): Promise<
  | { readonly ok: true; readonly value: unknown }
  | { readonly ok: false; readonly response: Response }
> {
  const limit = Number.isFinite(maxBytes) && maxBytes > 0
    ? Math.trunc(maxBytes)
    : DEFAULT_MAX_JSON_BODY_BYTES;

  const contentLength = request.headers.get('content-length');
  if (contentLength !== null) {
    const declared = Number(contentLength);
    if (Number.isFinite(declared) && declared > limit) {
      return {
        ok: false,
        response: sandboxJsonResponse(
          { ok: false, error: `Request body exceeds maximum size of ${limit} bytes.` },
          413,
        ),
      };
    }
  }

  const chunks: Uint8Array[] = [];
  let totalBytes = 0;

  if (request.body) {
    const reader = request.body.getReader();
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
          totalBytes += value.byteLength;
          if (totalBytes > limit) {
            await reader.cancel();
            return {
              ok: false,
              response: sandboxJsonResponse(
                { ok: false, error: `Request body exceeds maximum size of ${limit} bytes.` },
                413,
              ),
            };
          }
          chunks.push(value);
        }
      }
    } catch {
      return {
        ok: false,
        response: sandboxJsonResponse({ ok: false, error: 'Failed to read request body.' }, 400),
      };
    }
  } else {
    const buf = new Uint8Array(await request.arrayBuffer());
    if (buf.byteLength > limit) {
      return {
        ok: false,
        response: sandboxJsonResponse(
          { ok: false, error: `Request body exceeds maximum size of ${limit} bytes.` },
          413,
        ),
      };
    }
    chunks.push(buf);
    totalBytes = buf.byteLength;
  }

  const combined = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.byteLength;
  }

  let parsed: unknown;
  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(combined);
    parsed = JSON.parse(text);
  } catch {
    return {
      ok: false,
      response: sandboxJsonResponse({ ok: false, error: 'Expected a valid UTF-8 JSON body.' }, 400),
    };
  }

  try {
    validateBridgePayload(parsed, { maxBytes: limit });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Request payload failed validation.';
    return {
      ok: false,
      response: sandboxJsonResponse({ ok: false, error: message }, 400),
    };
  }

  return { ok: true, value: parsed };
}

function canonicalizeNode(value: unknown, seen: WeakSet<object>, depth: number): string {
  if (depth > 32) {
    throw new Error('Canonicalization depth limit exceeded.');
  }
  if (value === null || value === undefined) return 'null';
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new Error('Non-finite number cannot be canonicalized.');
    return JSON.stringify(Object.is(value, -0) ? 0 : value);
  }
  if (typeof value === 'string') return JSON.stringify(value);
  if (typeof value !== 'object') {
    throw new Error(`Unsupported value type "${typeof value}" in canonical hash input.`);
  }
  if (seen.has(value)) {
    throw new Error('Cyclic value cannot be canonicalized.');
  }
  seen.add(value);
  try {
    if (Array.isArray(value)) {
      const items = value.map((item) => canonicalizeNode(item, seen, depth + 1));
      return `[${items.join(',')}]`;
    }
    const record = value as Readonly<Record<string, unknown>>;
    const keys = Object.keys(record).filter((k) => !FORBIDDEN_KEYS.has(k)).sort();
    const parts: string[] = [];
    for (const key of keys) {
      const entry = record[key];
      if (entry === undefined) continue;
      parts.push(`${JSON.stringify(key)}:${canonicalizeNode(entry, seen, depth + 1)}`);
    }
    return `{${parts.join(',')}}`;
  } finally {
    seen.delete(value);
  }
}

/** Deterministically serialize a JSON value with lexicographically sorted object keys. */
export function canonicalizeForHash(value: unknown): string {
  return canonicalizeNode(value, new WeakSet(), 0);
}

/** Compute a lowercase hex SHA-256 digest over the deterministic canonical form of `value`. */
export async function computeCanonicalArgsHash(value: unknown): Promise<string> {
  const canonical = canonicalizeForHash(value);
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(canonical));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** Constant-time string comparison for fixed-format digests and MAC tokens. */
export function timingSafeEqualString(a: string, b: string): boolean {
  const encoder = new TextEncoder();
  const ab = encoder.encode(a);
  const bb = encoder.encode(b);
  if (ab.byteLength !== bb.byteLength) return false;
  let diff = 0;
  for (let i = 0; i < ab.byteLength; i += 1) {
    diff |= ab[i]! ^ bb[i]!;
  }
  return diff === 0;
}
