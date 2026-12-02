/**
 * Origin validation and Permission Policy attribute helpers for MCP Apps sandboxes.
 *
 * @module
 */

import { McpUiError, type McpUiResourcePermissionsInput } from './types.ts';
import { normalizeMcpUiPermissions } from './visibility.ts';

const CONTROL_OR_CSP_DELIM_RE = /[\s;,'"<>\\]/;

function isDisallowedGuestHostname(rawHostname: string): boolean {
  const host = rawHostname.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.+$/, '');
  if (
    host === 'localhost' || host.endsWith('.localhost') ||
    host === '::1' || host === '::' || /^fe[89ab][0-9a-f]:/.test(host) ||
    host.startsWith('fc') || host.startsWith('fd') || host.startsWith('::ffff:')
  ) {
    return true;
  }
  const ipv4Match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (ipv4Match) {
    const a = Number(ipv4Match[1]);
    const b = Number(ipv4Match[2]);
    const c = Number(ipv4Match[3]);
    if (
      a === 0 || a === 10 || a === 127 || a >= 224 ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 192 && b === 0 && c === 0) ||
      (a === 198 && (b === 18 || b === 19)) ||
      (a === 100 && b >= 64 && b <= 127)
    ) {
      return true;
    }
  }
  return false;
}

/** Validate a guest CSP origin (strictly HTTPS, no wildcards/loopback/private IPs/paths/credentials). */
export function normalizeGuestCspOrigin(raw: string, disallowed: ReadonlySet<string>): string {
  if (
    raw.length === 0 || raw.length > 256 || raw.includes('*') ||
    CONTROL_OR_CSP_DELIM_RE.test(raw)
  ) {
    throw new McpUiError(
      `Hostile or malformed CSP origin "${raw}" rejected.`,
      'MCP_UI_INVALID_CSP_ORIGIN',
    );
  }
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new McpUiError(`Unparseable CSP origin "${raw}" rejected.`, 'MCP_UI_INVALID_CSP_ORIGIN');
  }
  if (url.protocol !== 'https:') {
    throw new McpUiError(
      `Guest CSP origin "${raw}" must use https: protocol.`,
      'MCP_UI_INVALID_CSP_ORIGIN',
    );
  }
  if (url.username || url.password || url.port === '0') {
    throw new McpUiError(
      `Guest CSP origin "${raw}" contains forbidden credentials or port 0.`,
      'MCP_UI_INVALID_CSP_ORIGIN',
    );
  }
  if ((url.pathname !== '/' && url.pathname !== '') || url.search !== '' || url.hash !== '') {
    throw new McpUiError(
      `Guest CSP entry "${raw}" must be a bare origin without path, query, or hash.`,
      'MCP_UI_INVALID_CSP_ORIGIN',
    );
  }
  if (isDisallowedGuestHostname(url.hostname)) {
    throw new McpUiError(
      `Guest CSP origin "${raw}" targets a forbidden local or private host.`,
      'MCP_UI_INVALID_CSP_ORIGIN',
    );
  }
  const canonical = url.origin;
  if (disallowed.has(canonical)) {
    throw new McpUiError(
      `Guest CSP origin "${canonical}" is explicitly disallowed (host or proxy origin).`,
      'MCP_UI_DISALLOWED_CSP_ORIGIN',
    );
  }
  return canonical;
}

/** Validate an explicit host `frame-ancestors` origin (clean `http:` or `https:` origin, never `*`). */
export function normalizeHostFrameAncestorOrigin(raw: string): string {
  if (
    raw.length === 0 || raw.length > 256 || raw.includes('*') ||
    CONTROL_OR_CSP_DELIM_RE.test(raw)
  ) {
    throw new McpUiError(
      `Invalid frame-ancestors host origin "${raw}".`,
      'MCP_UI_INVALID_HOST_ORIGIN',
    );
  }
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new McpUiError(
      `Unparseable frame-ancestors host origin "${raw}".`,
      'MCP_UI_INVALID_HOST_ORIGIN',
    );
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    throw new McpUiError(
      `frame-ancestors host origin "${raw}" must use http: or https:.`,
      'MCP_UI_INVALID_HOST_ORIGIN',
    );
  }
  if (
    url.username || url.password || url.port === '0' ||
    (url.pathname !== '/' && url.pathname !== '') || url.search !== '' || url.hash !== ''
  ) {
    throw new McpUiError(
      `frame-ancestors host origin "${raw}" must be a clean origin.`,
      'MCP_UI_INVALID_HOST_ORIGIN',
    );
  }
  return url.origin;
}

/**
 * Build the iframe `allow` Permission Policy attribute string (default deny-all).
 *
 * When `hostGrant` is supplied, delegates ONLY the intersection of requested resource permissions
 * and host-approved grants. `clipboard-read` is always denied.
 */
export function buildPermissionsAllowAttribute(
  permissions?: McpUiResourcePermissionsInput,
  hostGrant?: McpUiResourcePermissionsInput,
): string {
  const requested = normalizeMcpUiPermissions(permissions);
  const granted = hostGrant !== undefined ? normalizeMcpUiPermissions(hostGrant) : undefined;
  const allow = (key: keyof typeof requested): string => {
    const isReq = Object.hasOwn(requested, key);
    const isAllowed = granted === undefined ? isReq : isReq && Object.hasOwn(granted, key);
    return isAllowed ? "'self'" : "'none'";
  };

  return [
    `camera ${allow('camera')}`,
    `microphone ${allow('microphone')}`,
    `geolocation ${allow('geolocation')}`,
    "clipboard-read 'none'",
    `clipboard-write ${allow('clipboardWrite')}`,
  ].join('; ');
}
