/**
 * Pure, zero-dependency fail-closed URI and CSP origin validators for `a2ui-catalog` and
 * `mcp-app-resource` contributions, aligned with `@netscript/contracts/mcp` (`ui-validators.ts`).
 *
 * @module
 */

import { ContributionContractError } from '@netscript/devtools-core';
import type { A2uiCatalogUri, McpAppResourceUri } from '../contracts/v1/kinds.ts';

const WHITESPACE_CHAR = /\s/;
const ALLOWED_CSP_ORIGIN_RE = /^(https?|wss?):\/\/([^/?#@\\]+)$/;
const RESOURCE_AUTHORITY_RE = /^[A-Za-z0-9._-]+(?::[0-9]+)?$/;
const VALID_PERCENT_ENCODING_RE = /%[0-9A-Fa-f]{2}/g;
const IPV4_LITERAL_RE = /^\d{1,3}(?:\.\d{1,3}){3}$/;
const IPV6_BRACKETED_RE = /^\[[0-9A-Fa-f:.]+\]$/;
const VALID_PORT_RE = /^[1-9][0-9]{0,4}$/;
const ASCII_HOSTNAME_RE = /^[a-z0-9.-]+$/;
const HOST_LABEL_RE = /^[\p{L}\p{N}\p{M}](?:[\p{L}\p{N}\p{M}-]*[\p{L}\p{N}\p{M}])?$/u;

export function invalidAgentUi(message: string, subject?: string): ContributionContractError {
  return new ContributionContractError('invalid-contribution', message, subject);
}

/**
 * Normalize a validated `a2ui://`, `https://`, or `ui://` URI for duplicate-claim detection.
 * Scheme and authority are compared case-insensitively per RFC 3986; path segments remain
 * case-sensitive.
 */
export function normalizeAgentUiUriKey(uri: string): string {
  const schemeEnd = uri.indexOf('://');
  if (schemeEnd === -1) return uri;
  const authorityStart = schemeEnd + 3;
  const pathStart = uri.indexOf('/', authorityStart);
  if (pathStart === -1) return uri.toLowerCase();
  return `${uri.slice(0, pathStart).toLowerCase()}${uri.slice(pathStart)}`;
}

export function describeAgentUiValue(value: unknown): string {
  switch (typeof value) {
    case 'string':
      return JSON.stringify(value);
    case 'number':
    case 'boolean':
    case 'bigint':
    case 'undefined':
      return String(value);
    case 'symbol':
      return 'a symbol';
    case 'function':
      return 'a function';
    default:
      if (value === null) return 'null';
      return Array.isArray(value) ? 'an array' : 'an object';
  }
}

function isAsciiOnly(value: string): boolean {
  for (let i = 0; i < value.length; i++) {
    if (value.charCodeAt(i) > 0x7f) return false;
  }
  return true;
}

export function hasDisallowedUriChars(value: string): boolean {
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (code <= 0x20 || code === 0x7f) return true;
  }
  return WHITESPACE_CHAR.test(value);
}

function hasInvalidOrWhitespacePercentEncoding(value: string): boolean {
  const withoutValid = value.replace(VALID_PERCENT_ENCODING_RE, '');
  if (withoutValid.includes('%')) return true;
  let decoded: string;
  try {
    decoded = decodeURIComponent(value);
  } catch {
    return true;
  }
  return hasDisallowedUriChars(decoded);
}

function isValidPortString(rawPort: string): boolean {
  if (!VALID_PORT_RE.test(rawPort)) return false;
  const portNum = Number(rawPort);
  return Number.isInteger(portNum) && portNum >= 1 && portNum <= 65535;
}

function isValidPathSegments(pathPart: string): boolean {
  const segments = pathPart.split('/');
  for (const seg of segments) {
    if (seg.length === 0) return false;
    let decodedSeg: string;
    try {
      decodedSeg = decodeURIComponent(seg);
    } catch {
      return false;
    }
    if (
      decodedSeg === '.' ||
      decodedSeg === '..' ||
      decodedSeg.includes('/') ||
      decodedSeg.includes('\\')
    ) {
      return false;
    }
  }
  return true;
}

function isValidResourceSchemeUri(uri: unknown, scheme: 'ui://' | 'a2ui://'): boolean {
  if (
    typeof uri !== 'string' ||
    !uri.startsWith(scheme) ||
    uri.length <= scheme.length ||
    hasDisallowedUriChars(uri) ||
    uri.includes('#') ||
    uri.includes('?') ||
    uri.includes('\\') ||
    uri.includes('@') ||
    hasInvalidOrWhitespacePercentEncoding(uri)
  ) {
    return false;
  }
  const rest = uri.slice(scheme.length);
  const slashIndex = rest.indexOf('/');
  const authority = slashIndex === -1 ? rest : rest.slice(0, slashIndex);
  if (
    authority.length === 0 ||
    !RESOURCE_AUTHORITY_RE.test(authority) ||
    authority === '.' ||
    authority === '..'
  ) {
    return false;
  }
  const colonIndex = authority.indexOf(':');
  if (colonIndex !== -1) {
    if (authority.indexOf(':', colonIndex + 1) !== -1) return false;
    if (!isValidPortString(authority.slice(colonIndex + 1))) return false;
  }
  return slashIndex === -1 || isValidPathSegments(rest.slice(slashIndex + 1));
}

function isValidHostnameAndPort(
  authority: string,
  scheme: string,
  allowWildcard: boolean,
): boolean {
  if (authority.startsWith('[')) {
    const closeBracket = authority.indexOf(']');
    if (closeBracket === -1) return false;
    const rawHost = authority.slice(0, closeBracket + 1);
    if (!IPV6_BRACKETED_RE.test(rawHost)) return false;
    const rest = authority.slice(closeBracket + 1);
    if (rest.length > 0 && (!rest.startsWith(':') || !isValidPortString(rest.slice(1)))) {
      return false;
    }
    let parsed: URL;
    try {
      parsed = new URL(`${scheme}://${authority}`);
    } catch {
      return false;
    }
    return parsed.protocol === `${scheme}:` &&
      parsed.username.length === 0 &&
      parsed.password.length === 0 &&
      parsed.pathname === '/' &&
      parsed.search.length === 0 &&
      parsed.hash.length === 0 &&
      parsed.hostname.startsWith('[');
  }

  const isWildcard = authority.startsWith('*.');
  if (isWildcard && !allowWildcard) return false;
  const afterWildcard = isWildcard ? authority.slice(2) : authority;
  if (
    afterWildcard.length === 0 ||
    afterWildcard.includes('*') ||
    afterWildcard.includes('[') ||
    afterWildcard.includes(']')
  ) {
    return false;
  }

  const firstColon = afterWildcard.indexOf(':');
  if (firstColon !== -1 && afterWildcard.indexOf(':', firstColon + 1) !== -1) return false;
  const rawHost = firstColon === -1 ? afterWildcard : afterWildcard.slice(0, firstColon);
  const rawPort = firstColon === -1 ? undefined : afterWildcard.slice(firstColon + 1);
  if (rawPort !== undefined && !isValidPortString(rawPort)) return false;
  if (rawHost.length === 0) return false;

  const hostBody = rawHost.endsWith('.') ? rawHost.slice(0, -1) : rawHost;
  if (hostBody.length === 0) return false;
  const labels = hostBody.split('.');
  for (const label of labels) {
    if (!HOST_LABEL_RE.test(label)) return false;
  }
  if (isWildcard && (labels.length < 2 || IPV4_LITERAL_RE.test(hostBody))) return false;

  let parsed: URL;
  try {
    parsed = new URL(`${scheme}://${afterWildcard}`);
  } catch {
    return false;
  }
  if (
    parsed.protocol !== `${scheme}:` ||
    parsed.username.length > 0 ||
    parsed.password.length > 0 ||
    parsed.pathname !== '/' ||
    parsed.search.length > 0 ||
    parsed.hash.length > 0 ||
    parsed.hostname.length === 0 ||
    !ASCII_HOSTNAME_RE.test(parsed.hostname)
  ) {
    return false;
  }
  if (isAsciiOnly(rawHost) && parsed.hostname !== rawHost.toLowerCase()) return false;
  if (isWildcard) {
    const parsedBody = parsed.hostname.endsWith('.')
      ? parsed.hostname.slice(0, -1)
      : parsed.hostname;
    if (IPV4_LITERAL_RE.test(parsedBody) || !parsedBody.includes('.')) return false;
  }
  return true;
}

function isValidHttpsCatalogUri(uri: unknown): uri is `https://${string}` {
  if (
    typeof uri !== 'string' ||
    !uri.startsWith('https://') ||
    uri.length <= 'https://'.length ||
    hasDisallowedUriChars(uri) ||
    uri.includes('#') ||
    uri.includes('?') ||
    uri.includes('\\') ||
    uri.includes('@') ||
    hasInvalidOrWhitespacePercentEncoding(uri)
  ) {
    return false;
  }
  const rest = uri.slice('https://'.length);
  const slashIndex = rest.indexOf('/');
  const authority = slashIndex === -1 ? rest : rest.slice(0, slashIndex);
  if (!isValidHostnameAndPort(authority, 'https', false)) return false;
  return slashIndex === -1 || isValidPathSegments(rest.slice(slashIndex + 1));
}

export function isValidCspOrigin(entry: unknown): entry is string {
  if (typeof entry !== 'string' || entry.length === 0 || hasDisallowedUriChars(entry)) {
    return false;
  }
  const match = ALLOWED_CSP_ORIGIN_RE.exec(entry);
  if (!match) return false;
  const [, scheme, authority] = match;
  return Boolean(scheme && authority) && isValidHostnameAndPort(authority, scheme, true);
}

/**
 * Report whether `value` is a valid A2UI v1.0 catalog URI — either a standard `https://` A2UI 1.0
 * catalog URL or a custom NetScript plugin `a2ui://` catalog URI — rejecting insecure schemes,
 * credentials, queries, fragments, wildcards, whitespace/control characters, invalid
 * percent-encoding, and path traversal segments.
 *
 * @param value Candidate catalog URI.
 * @returns `true` when `value` is a valid {@linkcode A2uiCatalogUri}.
 * @example Validate an A2UI catalog URI
 * ```ts
 * import { isValidA2uiCatalogUri } from '@netscript/plugin-frontend-core';
 *
 * console.log(isValidA2uiCatalogUri('a2ui://acme/catalog/v1')); // true
 * console.log(isValidA2uiCatalogUri('https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json')); // true
 * console.log(isValidA2uiCatalogUri('http://a2ui.org/catalog.json')); // false
 * ```
 */
export function isValidA2uiCatalogUri(value: unknown): value is A2uiCatalogUri {
  return isValidResourceSchemeUri(value, 'a2ui://') || isValidHttpsCatalogUri(value);
}

/**
 * Assert that `value` is a valid A2UI v1.0 catalog URI (`https://...` standard A2UI 1.0 catalog
 * URL or `a2ui://...` custom plugin catalog URI).
 *
 * @param value Candidate catalog URI.
 * @param subject Contribution or plugin identifier named in errors.
 * @returns The validated {@linkcode A2uiCatalogUri}.
 * @throws {ContributionContractError} With code `'invalid-contribution'` when invalid.
 * @example Assert an A2UI catalog URI
 * ```ts
 * import { assertValidA2uiCatalogUri } from '@netscript/plugin-frontend-core';
 *
 * const uri = assertValidA2uiCatalogUri('a2ui://acme/catalog/v1', 'acme-catalog');
 * console.log(uri);
 * ```
 */
export function assertValidA2uiCatalogUri(value: unknown, subject?: string): A2uiCatalogUri {
  if (!isValidA2uiCatalogUri(value)) {
    const prefix = subject ? `"${subject}" ` : '';
    throw invalidAgentUi(
      `${prefix}catalogUri ${
        describeAgentUiValue(value)
      } must use the "a2ui://" or "https://" scheme with a valid authority and no whitespace, credentials, query, fragment, or dot-traversal segments`,
      subject,
    );
  }
  return value;
}

/**
 * Report whether `value` is a valid `ui://` MCP App resource URI, matching NetScript's
 * `@netscript/contracts/mcp` resource URI rules.
 *
 * @param value Candidate MCP App resource URI.
 * @returns `true` when `value` is a valid {@linkcode McpAppResourceUri}.
 * @example Validate an MCP App resource URI
 * ```ts
 * import { isValidMcpAppResourceUri } from '@netscript/plugin-frontend-core';
 *
 * console.log(isValidMcpAppResourceUri('ui://acme-whiteboard/editor')); // true
 * console.log(isValidMcpAppResourceUri('https://acme.example/editor')); // false
 * ```
 */
export function isValidMcpAppResourceUri(value: unknown): value is McpAppResourceUri {
  return isValidResourceSchemeUri(value, 'ui://');
}

/**
 * Assert that `value` is a valid `ui://` MCP App resource URI.
 *
 * @param value Candidate MCP App resource URI.
 * @param subject Contribution or plugin identifier named in errors.
 * @returns The validated {@linkcode McpAppResourceUri}.
 * @throws {ContributionContractError} With code `'invalid-contribution'` when invalid.
 * @example Assert an MCP App resource URI
 * ```ts
 * import { assertValidMcpAppResourceUri } from '@netscript/plugin-frontend-core';
 *
 * const uri = assertValidMcpAppResourceUri('ui://acme-whiteboard/editor', 'whiteboard');
 * console.log(uri);
 * ```
 */
export function assertValidMcpAppResourceUri(
  value: unknown,
  subject?: string,
): McpAppResourceUri {
  if (!isValidMcpAppResourceUri(value)) {
    const prefix = subject ? `"${subject}" ` : '';
    throw invalidAgentUi(
      `${prefix}resourceUri ${
        describeAgentUiValue(value)
      } must use the "ui://" scheme with a non-empty authority and no whitespace, credentials, query, fragment, or dot-traversal segments`,
      subject,
    );
  }
  return value;
}
