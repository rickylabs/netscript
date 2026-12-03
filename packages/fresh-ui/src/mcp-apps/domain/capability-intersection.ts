/**
 * Fail-closed CSP and Permission-Policy intersection helpers for declarative MCP Apps.
 *
 * @module
 */

import {
  type McpUiResourceCsp,
  type McpUiResourcePermissions,
  type McpUiResourcePermissionsInput,
  normalizeMcpUiPermissions,
  sanitizeMcpUiCsp,
} from '@netscript/ai/mcp-apps';

/** Intersect two string lists preserving requested order and deduplicating. */
export function intersectStringLists(
  requested: readonly string[] | undefined,
  granted: readonly string[] | undefined,
): readonly string[] {
  if (
    !Array.isArray(requested) || requested.length === 0 || !Array.isArray(granted) ||
    granted.length === 0
  ) {
    return Object.freeze([]);
  }
  const grantSet = new Set(granted);
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of requested) {
    if (typeof item === 'string' && grantSet.has(item) && !seen.has(item)) {
      seen.add(item);
      out.push(item);
    }
  }
  return Object.freeze(out);
}

function intersectOriginList(
  requested: readonly string[] | undefined,
  granted: readonly string[] | undefined,
): readonly string[] | undefined {
  const intersected = intersectStringLists(requested, granted);
  return intersected.length > 0 ? intersected : undefined;
}

function filterSafeRequestedOrigins(
  requested: readonly string[] | undefined,
  disallowedOrigins: readonly string[],
): readonly string[] | undefined {
  if (!Array.isArray(requested) || requested.length === 0) return undefined;
  const safe: string[] = [];
  for (const origin of requested) {
    try {
      const checked = sanitizeMcpUiCsp({ connectDomains: [origin] }, { disallowedOrigins });
      if (checked.connectDomains && checked.connectDomains.length > 0) {
        safe.push(checked.connectDomains[0]!);
      }
    } catch {
      // Drop hostile or invalid untrusted requested origin fail-closed.
    }
  }
  return safe.length > 0 ? safe : undefined;
}

/**
 * Compute `requested ∩ hostPolicy` for resource CSP allowlists after sanitizing both against
 * `disallowedOrigins` (never widening beyond host grants or allowing hostile origins).
 */
export function intersectMcpUiCsp(
  requested: McpUiResourceCsp | undefined,
  granted: McpUiResourceCsp | undefined,
  disallowedOrigins: readonly string[] = [],
): McpUiResourceCsp {
  if (!requested || !granted) return Object.freeze({});
  const safeGranted = sanitizeMcpUiCsp(granted, { disallowedOrigins });
  const connectDomains = intersectOriginList(
    filterSafeRequestedOrigins(requested.connectDomains, disallowedOrigins),
    safeGranted.connectDomains,
  );
  const resourceDomains = intersectOriginList(
    filterSafeRequestedOrigins(requested.resourceDomains, disallowedOrigins),
    safeGranted.resourceDomains,
  );
  const frameDomains = intersectOriginList(
    filterSafeRequestedOrigins(requested.frameDomains, disallowedOrigins),
    safeGranted.frameDomains,
  );
  const baseUriDomains = intersectOriginList(
    filterSafeRequestedOrigins(requested.baseUriDomains, disallowedOrigins),
    safeGranted.baseUriDomains,
  );
  return Object.freeze({
    ...(connectDomains ? { connectDomains } : {}),
    ...(resourceDomains ? { resourceDomains } : {}),
    ...(frameDomains ? { frameDomains } : {}),
    ...(baseUriDomains ? { baseUriDomains } : {}),
  });
}

/**
 * Compute `requested ∩ hostPolicy` for MCP App iframe permissions (strictly deny-all by default).
 */
export function intersectMcpUiPermissions(
  requested: McpUiResourcePermissionsInput | undefined,
  granted: McpUiResourcePermissionsInput | undefined,
): McpUiResourcePermissions {
  if (!requested || !granted) return Object.freeze({});
  const normReq = normalizeMcpUiPermissions(requested);
  const normGrant = normalizeMcpUiPermissions(granted);
  const out: {
    camera?: Readonly<Record<string, never>>;
    microphone?: Readonly<Record<string, never>>;
    geolocation?: Readonly<Record<string, never>>;
    clipboardWrite?: Readonly<Record<string, never>>;
  } = {};
  if (normReq.camera && normGrant.camera) out.camera = Object.freeze({});
  if (normReq.microphone && normGrant.microphone) out.microphone = Object.freeze({});
  if (normReq.geolocation && normGrant.geolocation) out.geolocation = Object.freeze({});
  if (normReq.clipboardWrite && normGrant.clipboardWrite) out.clipboardWrite = Object.freeze({});
  return Object.freeze(out);
}
