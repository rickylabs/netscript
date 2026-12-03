/**
 * Origin validation and Permission Policy attribute helpers for MCP Apps sandboxes.
 *
 * @module
 */

import { McpUiError, type McpUiResourcePermissionsInput } from './types.ts';
import { normalizeMcpUiPermissions } from './visibility.ts';

const CONTROL_OR_CSP_DELIM_RE = /[\s;,'"<>\\]/;

function isDisallowedIpv4(a: number, b: number, c: number): boolean {
  return (
    a === 0 || a === 10 || a === 127 || a >= 224 ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 192 && b === 0 && c === 0) ||
    (a === 198 && (b === 18 || b === 19)) ||
    (a === 100 && b >= 64 && b <= 127)
  );
}

function parseIpv6Hextets(raw: string): readonly number[] | null {
  let addr = raw;
  const zoneIdx = addr.indexOf('%');
  if (zoneIdx !== -1) addr = addr.slice(0, zoneIdx);

  // Convert trailing embedded IPv4 (e.g. ::ffff:127.0.0.1) to two hex groups.
  const lastColon = addr.lastIndexOf(':');
  if (lastColon !== -1 && addr.slice(lastColon + 1).includes('.')) {
    const v4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(addr.slice(lastColon + 1));
    if (!v4) return null;
    const nums = [Number(v4[1]), Number(v4[2]), Number(v4[3]), Number(v4[4])];
    if (nums.some((n) => n < 0 || n > 255)) return null;
    const hi = ((nums[0]! << 8) | nums[1]!).toString(16);
    const lo = ((nums[2]! << 8) | nums[3]!).toString(16);
    addr = `${addr.slice(0, lastColon + 1)}${hi}:${lo}`;
  }

  const halves = addr.split('::');
  if (halves.length > 2) return null;
  const parsePart = (part: string): number[] | null => {
    if (part === '') return [];
    const groups = part.split(':');
    const out: number[] = [];
    for (const g of groups) {
      if (!/^[0-9a-f]{1,4}$/.test(g)) return null;
      out.push(parseInt(g, 16));
    }
    return out;
  };

  const left = parsePart(halves[0]!);
  if (!left) return null;
  if (halves.length === 1) return left.length === 8 ? left : null;
  const right = parsePart(halves[1]!);
  if (!right) return null;
  const missing = 8 - (left.length + right.length);
  if (missing < 1) return null;
  return [...left, ...new Array<number>(missing).fill(0), ...right];
}

function isDisallowedIpv6(host: string): boolean {
  const h = parseIpv6Hextets(host);
  if (!h) return true; // Fail closed on unparseable IPv6 literals.
  const h0 = h[0]!;
  const h1 = h[1]!;
  const h2 = h[2]!;
  const h3 = h[3]!;
  const h4 = h[4]!;
  const h5 = h[5]!;

  // ::/96 (unspecified ::, loopback ::1, and deprecated IPv4-compatible ::a.b.c.d / ::7f00:1)
  if (h0 === 0 && h1 === 0 && h2 === 0 && h3 === 0 && h4 === 0 && h5 === 0) return true;
  // ::ffff:0:0/96 (IPv4-mapped) & ::ffff:0:0:0/96 (IPv4-translated)
  if (h0 === 0 && h1 === 0 && h2 === 0 && h3 === 0 && h4 === 0 && h5 === 0xffff) return true;
  if (h0 === 0 && h1 === 0 && h2 === 0 && h3 === 0 && h4 === 0xffff && h5 === 0) return true;
  // 64:ff9b::/96 & 64:ff9b:1::/48 (NAT64 well-known and local-use prefixes)
  if (
    h0 === 0x0064 && h1 === 0xff9b &&
    (h2 === 0x0001 || (h2 === 0 && h3 === 0 && h4 === 0 && h5 === 0))
  ) {
    return true;
  }
  // fc00::/7 (ULA), fe80::/10 (link-local), fec0::/10 (site-local), ff00::/8 (multicast)
  if ((h0 & 0xfe00) === 0xfc00) return true;
  if ((h0 & 0xffc0) === 0xfe80 || (h0 & 0xffc0) === 0xfec0) return true;
  if ((h0 & 0xff00) === 0xff00) return true;
  // 100::/64 (discard-only), 2001:db8::/32 (documentation), and 2001::/32 (Teredo)
  if (h0 === 0x0100 && h1 === 0 && h2 === 0 && h3 === 0) return true;
  if (h0 === 0x2001 && (h1 === 0x0db8 || h1 === 0x0000)) return true;
  // 2002::/16 (6to4 embedding IPv4 in h1:h2)
  if (h0 === 0x2002 && isDisallowedIpv4(h1 >> 8, h1 & 0xff, h2 >> 8)) return true;
  return false;
}

function isDisallowedGuestHostname(rawHostname: string): boolean {
  const host = rawHostname.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.+$/, '');
  if (
    host === 'localhost' || host.endsWith('.localhost') ||
    host === 'metadata.google.internal' || host === 'metadata.goog'
  ) {
    return true;
  }
  if (host.includes(':')) return isDisallowedIpv6(host);
  const ipv4Match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (ipv4Match) {
    return isDisallowedIpv4(Number(ipv4Match[1]), Number(ipv4Match[2]), Number(ipv4Match[3]));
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
 * Build the iframe `allow` Permission Policy attribute string (fail-closed default deny-all).
 *
 * Delegates ONLY the intersection of requested resource `permissions` and explicit `hostGrant`
 * (`hostGrant` defaults to `{}` — deny-all when omitted). Granted permissions emit bare feature
 * names (HTML Permissions Policy default `'src'`, matching `@modelcontextprotocol/ext-apps` so
 * cross-origin proxy and sandboxed guest iframes receive delegated permissions), while ungranted
 * permissions emit `'none'`. `clipboard-read` is always denied.
 */
export function buildPermissionsAllowAttribute(
  permissions?: McpUiResourcePermissionsInput,
  hostGrant: McpUiResourcePermissionsInput = {},
): string {
  const requested = normalizeMcpUiPermissions(permissions);
  const granted = normalizeMcpUiPermissions(hostGrant);
  const entry = (feature: string, key: keyof typeof requested): string => {
    const isAllowed = Object.hasOwn(requested, key) && Object.hasOwn(granted, key);
    return isAllowed ? feature : `${feature} 'none'`;
  };

  return [
    entry('camera', 'camera'),
    entry('microphone', 'microphone'),
    entry('geolocation', 'geolocation'),
    "clipboard-read 'none'",
    entry('clipboard-write', 'clipboardWrite'),
  ].join('; ');
}
