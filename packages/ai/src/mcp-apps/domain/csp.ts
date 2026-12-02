/**
 * Strict MCP Apps Content Security Policy builders separating the outer cookieless sandbox
 * proxy origin from the opaque-origin inner `srcdoc` guest frame.
 *
 * @module
 */

import {
  buildPermissionsAllowAttribute,
  normalizeGuestCspOrigin,
  normalizeHostFrameAncestorOrigin,
} from './origin-policy.ts';
import { McpUiError, type McpUiResourceCsp } from './types.ts';

const DEFAULT_MAX_ORIGINS_PER_DIRECTIVE = 8;
const SAFE_NONCE_RE = /^[A-Za-z0-9+/_-]{16,128}={0,2}$/;

/** Options for {@link sanitizeMcpUiCsp}. */
export interface SanitizeMcpUiCspOptions {
  /** Origins forbidden inside guest CSP (always include host origin and sandbox proxy origin). */
  readonly disallowedOrigins?: readonly string[];
  /** Maximum origins accepted per CSP directive key (default `8`). */
  readonly maxOriginsPerDirective?: number;
}

/** Options for {@link buildProxyCspHeader}. */
export interface BuildProxyCspHeaderOptions {
  /** Explicit host origins allowed to frame the outer sandbox proxy (`frame-ancestors`). */
  readonly allowedHostOrigins: readonly string[];
  /** Cryptographic per-response nonce gating the proxy bootstrap script. */
  readonly scriptNonce: string;
}

/** Options for {@link buildDirectResourceCspHeader}. */
export interface BuildDirectResourceCspHeaderOptions {
  /** Explicit host origins allowed to frame the resource (`frame-ancestors`). */
  readonly allowedHostOrigins: readonly string[];
  /** Optional resource-declared CSP allowlists (sanitized defensively). */
  readonly validatedCsp?: McpUiResourceCsp;
  /** Disallowed origins rejected inside guest directives. */
  readonly disallowedOrigins?: readonly string[];
}

/**
 * Validate and sanitize resource-declared `_meta.ui.csp` origin allowlists.
 *
 * Enforces bounded HTTPS-only origins (default <= 8 per directive), rejecting wildcards,
 * whitespace/delimiters, `http:`, loopback/link-local/private IPs, port `0`, credentials,
 * paths/queries, and any caller-supplied `disallowedOrigins` (host + proxy origins).
 */
export function sanitizeMcpUiCsp(
  declaredCsp: McpUiResourceCsp | undefined,
  options: SanitizeMcpUiCspOptions = {},
): McpUiResourceCsp {
  if (!declaredCsp) return Object.freeze({});
  const maxPerKey = options.maxOriginsPerDirective ?? DEFAULT_MAX_ORIGINS_PER_DIRECTIVE;
  const disallowed = new Set<string>();
  for (const raw of options.disallowedOrigins ?? []) {
    try {
      disallowed.add(new URL(raw).origin);
    } catch {
      disallowed.add(raw);
    }
  }

  const sanitizeList = (list: readonly string[] | undefined, key: string): readonly string[] => {
    if (!list || list.length === 0) return Object.freeze([]);
    if (list.length > maxPerKey) {
      throw new McpUiError(
        `Guest CSP "${key}" exceeds maximum allowed origins (${maxPerKey}).`,
        'MCP_UI_CSP_LIMIT_EXCEEDED',
      );
    }
    const dedup = new Set<string>();
    for (const raw of list) dedup.add(normalizeGuestCspOrigin(raw, disallowed));
    return Object.freeze([...dedup]);
  };

  return Object.freeze({
    ...(declaredCsp.connectDomains
      ? { connectDomains: sanitizeList(declaredCsp.connectDomains, 'connectDomains') }
      : {}),
    ...(declaredCsp.resourceDomains
      ? { resourceDomains: sanitizeList(declaredCsp.resourceDomains, 'resourceDomains') }
      : {}),
    ...(declaredCsp.frameDomains
      ? { frameDomains: sanitizeList(declaredCsp.frameDomains, 'frameDomains') }
      : {}),
    ...(declaredCsp.baseUriDomains
      ? { baseUriDomains: sanitizeList(declaredCsp.baseUriDomains, 'baseUriDomains') }
      : {}),
  });
}

/**
 * Build the HTTP `Content-Security-Policy` header for the outer cookieless sandbox proxy document.
 *
 * Uses nonce-gated `'self'` scripts (never `'unsafe-inline'`), zero network (`connect-src 'none'`),
 * and explicit `frame-ancestors` host origins.
 */
export function buildProxyCspHeader(options: BuildProxyCspHeaderOptions): string {
  if (options.allowedHostOrigins.length === 0) {
    throw new McpUiError(
      'buildProxyCspHeader requires at least one explicit allowedHostOrigins entry.',
      'MCP_UI_INVALID_HOST_ORIGIN',
    );
  }
  if (!SAFE_NONCE_RE.test(options.scriptNonce)) {
    throw new McpUiError(
      'Proxy CSP scriptNonce must be a 16–128 character base64/URL-safe token.',
      'MCP_UI_INVALID_NONCE',
    );
  }
  const origins = [...new Set(options.allowedHostOrigins.map(normalizeHostFrameAncestorOrigin))];
  return [
    "default-src 'none'",
    `script-src 'self' 'nonce-${options.scriptNonce}'`,
    "style-src 'self'",
    "connect-src 'none'",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
    `frame-ancestors ${origins.join(' ')}`,
  ].join('; ');
}

/** Build the directive string injected inside the opaque-origin inner `srcdoc` guest frame ONLY. */
export function buildGuestCspDirectives(
  validatedCsp?: McpUiResourceCsp,
  options: SanitizeMcpUiCspOptions = {},
): string {
  const safe = sanitizeMcpUiCsp(validatedCsp, options);
  const res = safe.resourceDomains && safe.resourceDomains.length > 0
    ? ` ${safe.resourceDomains.join(' ')}`
    : '';
  const connect = safe.connectDomains && safe.connectDomains.length > 0
    ? safe.connectDomains.join(' ')
    : "'none'";
  const frame = safe.frameDomains && safe.frameDomains.length > 0
    ? safe.frameDomains.join(' ')
    : "'none'";
  const baseUri = safe.baseUriDomains && safe.baseUriDomains.length > 0
    ? safe.baseUriDomains.join(' ')
    : "'self'";
  const fontAndMedia = safe.resourceDomains && safe.resourceDomains.length > 0
    ? safe.resourceDomains.join(' ')
    : "'none'";

  return [
    "default-src 'none'",
    "object-src 'none'",
    "form-action 'none'",
    `base-uri ${baseUri}`,
    `frame-src ${frame}`,
    `connect-src ${connect}`,
    `script-src 'unsafe-inline'${res}`,
    `style-src 'unsafe-inline'${res}`,
    `img-src data:${res}`,
    `font-src ${fontAndMedia}`,
    `media-src ${fontAndMedia}`,
    "worker-src 'none'",
  ].join('; ');
}

/**
 * Build the `<meta http-equiv="Content-Security-Policy">` tag injected inside the opaque-origin
 * inner `srcdoc` guest document ONLY (never on the outer proxy document).
 */
export function buildGuestCspMeta(
  validatedCsp?: McpUiResourceCsp,
  options: SanitizeMcpUiCspOptions = {},
): string {
  const directives = buildGuestCspDirectives(validatedCsp, options);
  return `<meta http-equiv="Content-Security-Policy" content="${directives}">`;
}

/**
 * Build the HTTP `Content-Security-Policy` header for legacy direct-resource responses,
 * enforcing `sandbox allow-scripts` so direct top-level navigation also runs in an opaque origin.
 */
export function buildDirectResourceCspHeader(options: BuildDirectResourceCspHeaderOptions): string {
  if (options.allowedHostOrigins.length === 0) {
    throw new McpUiError(
      'buildDirectResourceCspHeader requires at least one explicit allowedHostOrigins entry.',
      'MCP_UI_INVALID_HOST_ORIGIN',
    );
  }
  const origins = [...new Set(options.allowedHostOrigins.map(normalizeHostFrameAncestorOrigin))];
  const guest = buildGuestCspDirectives(options.validatedCsp, {
    disallowedOrigins: options.disallowedOrigins,
  });
  return `sandbox allow-scripts; frame-ancestors ${origins.join(' ')}; ${guest}`;
}

export { buildPermissionsAllowAttribute };
