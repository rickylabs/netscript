/**
 * Fail-closed two-origin sandbox URL validation and declarative A2UI `McpApp` capability
 * grant resolution (`requested ∩ hostPolicy`).
 *
 * @module
 */

import { decodeMcpAppHtmlContent } from '@netscript/ai/a2ui/mcp';
import type { McpUiResourceCsp, McpUiResourcePermissionsInput } from '@netscript/ai/mcp-apps';
import {
  intersectMcpUiCsp,
  intersectMcpUiPermissions,
  intersectStringLists,
} from './capability-intersection.ts';
import type { McpAppDeclarativeRequest, McpAppGrantDecision, McpAppHostPolicy } from './types.ts';

export { intersectMcpUiCsp, intersectMcpUiPermissions };

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

/** Result of {@link validateTwoOriginSandboxUrl}. */
export type TwoOriginValidationResult =
  | { readonly ok: true; readonly url: string; readonly origin: string }
  | { readonly ok: false; readonly reason: string };

/**
 * Validate that `sandboxProxyUrl` is a valid `http:` or `https:` URL with no embedded credentials
 * whose origin is **strictly distinct** from `hostOrigin` (MCP Apps `2026-01-26` two-origin rule).
 */
export function validateTwoOriginSandboxUrl(
  sandboxProxyUrl: string,
  hostOrigin: string | undefined,
): TwoOriginValidationResult {
  if (typeof sandboxProxyUrl !== 'string' || sandboxProxyUrl.trim().length === 0) {
    return { ok: false, reason: 'sandboxProxyUrl must be a non-empty absolute URL.' };
  }
  let parsed: URL;
  try {
    parsed = new URL(sandboxProxyUrl);
  } catch {
    return { ok: false, reason: 'sandboxProxyUrl is not a valid absolute URL.' };
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return {
      ok: false,
      reason:
        `sandboxProxyUrl protocol "${parsed.protocol}" is not allowed; expected https: or http:.`,
    };
  }
  if (parsed.username !== '' || parsed.password !== '') {
    return { ok: false, reason: 'sandboxProxyUrl must not embed credentials.' };
  }
  if (parsed.origin === 'null') {
    return { ok: false, reason: 'sandboxProxyUrl must resolve to a concrete origin.' };
  }
  if (hostOrigin && hostOrigin !== 'null') {
    let normalizedHostOrigin: string;
    try {
      normalizedHostOrigin = new URL(hostOrigin).origin;
    } catch {
      normalizedHostOrigin = hostOrigin;
    }
    if (parsed.origin === normalizedHostOrigin) {
      return {
        ok: false,
        reason:
          `sandboxProxyUrl origin "${parsed.origin}" must be strictly distinct from host origin "${normalizedHostOrigin}".`,
      };
    }
  }
  return { ok: true, url: parsed.toString(), origin: parsed.origin };
}

function intersectDataPaths(
  requestedPaths: Readonly<Record<string, string>> | undefined,
  hostAllowedPaths: readonly string[] | undefined,
  surfaceGuestReadablePaths: ReadonlySet<string> | undefined,
): Readonly<Record<string, string>> {
  if (!requestedPaths || !hostAllowedPaths || hostAllowedPaths.length === 0) {
    return Object.freeze({});
  }
  const hostSet = new Set(hostAllowedPaths);
  const out: Record<string, string> = {};
  for (const [alias, pointer] of Object.entries(requestedPaths)) {
    if (FORBIDDEN_KEYS.has(alias) || typeof pointer !== 'string' || !pointer.startsWith('/')) {
      continue;
    }
    if (!hostSet.has(pointer)) continue;
    if (surfaceGuestReadablePaths !== undefined && !surfaceGuestReadablePaths.has(pointer)) {
      continue;
    }
    out[alias] = pointer;
  }
  return Object.freeze(out);
}

const UI_SCHEME_PREFIX = /^\s*ui:\/\//i;

function extractUiResourceUri(value: string | undefined): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  if (UI_SCHEME_PREFIX.test(trimmed)) return trimmed;
  if (trimmed.toLowerCase().startsWith('url_encoded:')) {
    try {
      const decoded = decodeMcpAppHtmlContent(trimmed).trim();
      if (UI_SCHEME_PREFIX.test(decoded)) return decoded;
    } catch {
      // Malformed percent-encoding falls through to INVALID_HTML_CONTENT handling below.
    }
  }
  return undefined;
}

/**
 * Resolve a model-authored A2UI `McpApp` declarative request against host-owned policy grants.
 *
 * - `htmlContent` is **rejected by default** unless `hostPolicy.allowModelHtmlApps === true`
 *   (checked strictly as an own property on `hostPolicy`).
 * - Trusted `ui://` resources resolved via `hostPolicy.resolveResource` mount independently of
 *   `allowModelHtmlApps`; unresolved `ui://` URIs fail closed as `MISSING_RESOURCE_CONTENT`.
 * - Every requested capability (`allowedTools`, `allowedFunctions`, `data.paths`, `csp`,
 *   `permissions`) is strictly intersected (`requested ∩ hostPolicy`).
 */
export function resolveEffectiveMcpAppGrant(
  requested: McpAppDeclarativeRequest,
  hostPolicy: McpAppHostPolicy,
  surfaceGuestReadablePaths?: ReadonlySet<string>,
): McpAppGrantDecision {
  const sandboxCheck = validateTwoOriginSandboxUrl(
    hostPolicy.sandboxProxyUrl,
    hostPolicy.hostOrigin,
  );
  if (!sandboxCheck.ok) {
    return { allowed: false, code: 'INVALID_SANDBOX_PROXY_URL', message: sandboxCheck.reason };
  }

  let html: string | undefined;
  let source: 'trusted-resource' | 'model-html' = 'trusted-resource';
  let resourceCsp: McpUiResourceCsp | undefined;
  let resourcePermissions: McpUiResourcePermissionsInput | undefined;

  const candidateResourceUri = extractUiResourceUri(requested.resourceUri) ??
    extractUiResourceUri(requested.htmlContent);

  if (candidateResourceUri) {
    const normalizedUri = `ui://${candidateResourceUri.slice(5)}`;
    const resolved = hostPolicy.resolveResource?.(normalizedUri);
    if (resolved) {
      html = resolved.html;
      source = 'trusted-resource';
      resourceCsp = resolved.csp;
      resourcePermissions = resolved.permissions;
    } else {
      return {
        allowed: false,
        code: 'MISSING_RESOURCE_CONTENT',
        message:
          `Trusted MCP App resource "${normalizedUri}" could not be resolved by host policy.`,
      };
    }
  }

  if (html === undefined && typeof requested.htmlContent === 'string') {
    const allowInline = Object.hasOwn(hostPolicy, 'allowModelHtmlApps') &&
      hostPolicy.allowModelHtmlApps === true;
    if (!allowInline) {
      return {
        allowed: false,
        code: 'MODEL_HTML_APPS_DISABLED',
        message:
          'Inline model-authored McpApp.htmlContent is denied by default; set allowModelHtmlApps: true on the host policy to opt in.',
      };
    }
    try {
      html = decodeMcpAppHtmlContent(requested.htmlContent);
      source = 'model-html';
    } catch (error) {
      return {
        allowed: false,
        code: 'INVALID_HTML_CONTENT',
        message: error instanceof Error ? error.message : 'Invalid McpApp.htmlContent payload.',
      };
    }
  }

  if (html === undefined) {
    return {
      allowed: false,
      code: 'MISSING_RESOURCE_CONTENT',
      message: 'No authorized MCP App HTML resource is available for this McpApp node.',
    };
  }

  const disallowedOrigins = [
    ...(hostPolicy.disallowedOrigins ?? []),
    sandboxCheck.origin,
    ...(hostPolicy.hostOrigin ? [hostPolicy.hostOrigin] : []),
  ];

  let effectiveCsp = intersectMcpUiCsp(
    resourceCsp ?? requested.csp,
    hostPolicy.allowedCsp,
    disallowedOrigins,
  );
  if (resourceCsp && requested.csp) {
    effectiveCsp = intersectMcpUiCsp(requested.csp, effectiveCsp, disallowedOrigins);
  }
  let effectivePermissions = intersectMcpUiPermissions(
    resourcePermissions ?? requested.permissions,
    hostPolicy.allowedPermissions,
  );
  if (resourcePermissions && requested.permissions) {
    effectivePermissions = intersectMcpUiPermissions(effectivePermissions, requested.permissions);
  }

  const allowedTools = intersectStringLists(requested.allowedTools, hostPolicy.allowedTools);
  const allowedFunctions = intersectStringLists(
    requested.allowedFunctions,
    hostPolicy.allowedFunctions,
  );
  const dataPaths = intersectDataPaths(
    requested.data?.paths,
    hostPolicy.allowedDataPaths,
    surfaceGuestReadablePaths,
  );
  const writableDataPaths = hostPolicy.writableDataPaths !== undefined
    ? intersectDataPaths(
      dataPaths,
      hostPolicy.writableDataPaths,
      surfaceGuestReadablePaths,
    )
    : dataPaths;

  return {
    allowed: true,
    grant: Object.freeze({
      html,
      source,
      allowedTools,
      allowedFunctions,
      dataPaths,
      writableDataPaths,
      csp: effectiveCsp,
      permissions: effectivePermissions,
    }),
  };
}
