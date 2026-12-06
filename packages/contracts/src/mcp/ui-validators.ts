/**
 * Browser-safe pure URI and CSP origin validators shared by `@netscript/contracts/mcp`.
 */

const WHITESPACE_CHAR = /\s/;
const ALLOWED_CSP_ORIGIN_RE = /^(https?|wss?):\/\/([^/?#@]+)$/;
const AUTHORITY_RE = /^[A-Za-z0-9._-]+(?::[0-9]+)?$/;
const VALID_PERCENT_ENCODING_RE = /%[0-9A-Fa-f]{2}/g;
const IPV4_LITERAL_RE = /^\d{1,3}(?:\.\d{1,3}){3}$/;

export function isPlainObject(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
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

function hasScheme<TScheme extends string>(
  value: string,
  scheme: TScheme,
): value is `${TScheme}${string}` {
  return value.startsWith(scheme);
}

/**
 * Validates that a URI uses the exact required scheme (`ui://` or `a2ui://`) with a non-empty
 * authority, valid path segments, and no whitespace, query, fragment, or encoded whitespace.
 */
export function assertValidResourceUri<TScheme extends 'ui://' | 'a2ui://'>(
  uri: unknown,
  scheme: TScheme,
  label: string,
): `${TScheme}${string}` {
  if (
    typeof uri !== 'string' ||
    !hasScheme(uri, scheme) ||
    uri.length <= scheme.length ||
    hasDisallowedUriChars(uri) ||
    uri.includes('#') ||
    uri.includes('?') ||
    uri.includes('\\') ||
    uri.includes('@') ||
    hasInvalidOrWhitespacePercentEncoding(uri)
  ) {
    throw new TypeError(
      `${label} must use the "${scheme}" scheme with a non-empty authority and no whitespace, query, or fragment (received ${
        JSON.stringify(uri)
      }).`,
    );
  }
  const rest = uri.slice(scheme.length);
  const slashIndex = rest.indexOf('/');
  const authority = slashIndex === -1 ? rest : rest.slice(0, slashIndex);
  if (
    authority.length === 0 ||
    !AUTHORITY_RE.test(authority) ||
    authority === '.' ||
    authority === '..'
  ) {
    throw new TypeError(
      `${label} must include a non-empty authority after "${scheme}" (received ${
        JSON.stringify(uri)
      }).`,
    );
  }
  if (slashIndex !== -1) {
    const pathPart = rest.slice(slashIndex + 1);
    const segments = pathPart.split('/');
    for (const seg of segments) {
      let decodedSeg = seg;
      try {
        decodedSeg = decodeURIComponent(seg);
      } catch {
        throw new TypeError(
          `${label} contains invalid percent-encoding (received ${JSON.stringify(uri)}).`,
        );
      }
      if (
        seg.length === 0 ||
        decodedSeg === '.' ||
        decodedSeg === '..' ||
        decodedSeg.includes('/') ||
        decodedSeg.includes('\\')
      ) {
        throw new TypeError(
          `${label} path must not contain empty or dot-traversal segments (received ${
            JSON.stringify(uri)
          }).`,
        );
      }
    }
  }
  return uri;
}

/**
 * Validates a CSP origin entry (`https:`, `http:`, `wss:`, `ws:` plus host and optional port).
 * Supports leading `*.` wildcard subdomains (e.g. `https://*.example.com`) per
 * `@modelcontextprotocol/ext-apps@2.0.4` `McpUiResourceCsp.resourceDomains`.
 */
export function assertValidCspOrigin(entry: unknown, key: string): string {
  if (typeof entry !== 'string' || entry.length === 0 || hasDisallowedUriChars(entry)) {
    throw new TypeError(
      `MCP UI resource csp.${key} entries must be valid origin strings (e.g. "https://api.example.com").`,
    );
  }
  const match = ALLOWED_CSP_ORIGIN_RE.exec(entry);
  if (!match) {
    throw new TypeError(
      `MCP UI resource csp.${key} entry ${
        JSON.stringify(entry)
      } must be an https:, http:, wss:, or ws: origin without path, query, fragment, or credentials.`,
    );
  }
  const [, scheme, authority] = match;
  const isWildcard = authority.startsWith('*.');
  const candidateAuthority = isWildcard ? authority.slice(2) : authority;
  if (candidateAuthority.length === 0 || candidateAuthority.includes('*')) {
    throw new TypeError(
      `MCP UI resource csp.${key} entry ${
        JSON.stringify(entry)
      } contains an invalid wildcard host.`,
    );
  }
  let parsed: URL;
  try {
    parsed = new URL(`${scheme}://${candidateAuthority}`);
  } catch {
    throw new TypeError(
      `MCP UI resource csp.${key} entry ${JSON.stringify(entry)} is not a valid origin.`,
    );
  }
  if (
    parsed.protocol !== `${scheme}:` ||
    parsed.username.length > 0 ||
    parsed.password.length > 0 ||
    parsed.pathname !== '/' ||
    parsed.search.length > 0 ||
    parsed.hash.length > 0 ||
    parsed.hostname.length === 0
  ) {
    throw new TypeError(
      `MCP UI resource csp.${key} entry ${
        JSON.stringify(entry)
      } must be an origin without path, query, fragment, or credentials.`,
    );
  }
  if (isWildcard) {
    const host = parsed.hostname;
    if (
      host.startsWith('[') ||
      IPV4_LITERAL_RE.test(host) ||
      !host.includes('.') ||
      host.startsWith('.') ||
      host.endsWith('.')
    ) {
      throw new TypeError(
        `MCP UI resource csp.${key} wildcard entry ${
          JSON.stringify(entry)
        } must target a multi-label domain (e.g. "https://*.example.com").`,
      );
    }
  }
  return entry;
}

export function validateOptionalString(value: unknown, field: string): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'string') {
    throw new TypeError(`${field} must be a string.`);
  }
  return value;
}
