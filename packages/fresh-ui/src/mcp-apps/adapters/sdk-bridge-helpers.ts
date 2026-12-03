/**
 * `@modelcontextprotocol/ext-apps@2.0.4/app-bridge` payload normalization and iframe attribute helpers.
 *
 * @module
 */

import type { AppBridge, McpUiHostContext } from '@modelcontextprotocol/ext-apps/app-bridge';
import {
  buildPermissionsAllowAttribute,
  type McpUiResourceCsp,
  type McpUiResourcePermissions,
  normalizeMcpUiPermissions,
} from '@netscript/ai/mcp-apps';
import { resolveMcpUiHostStyles } from '../../../token-config.ts';
import { validateTwoOriginSandboxUrl } from '../domain/policy-intersection.ts';
import type { McpAppFrameProps, McpAppToolCallResult } from '../domain/types.ts';

/** Outer two-origin sandbox proxy iframe `sandbox` tokens (normative MCP Apps `2026-01-26`). */
export const MCP_APP_OUTER_PROXY_SANDBOX = 'allow-scripts allow-same-origin';

/** Inner opaque-origin `srcdoc` guest iframe `sandbox` token (NEVER `allow-same-origin`). */
export const MCP_APP_INNER_GUEST_SANDBOX = 'allow-scripts';

type SdkCallToolResult = Awaited<ReturnType<NonNullable<AppBridge['oncalltool']>>>;
type SdkReadResourceResult = Awaited<ReturnType<NonNullable<AppBridge['onreadresource']>>>;
type SdkListResourcesResult = Awaited<ReturnType<NonNullable<AppBridge['onlistresources']>>>;
type SdkSandboxReadyParams = Parameters<AppBridge['sendSandboxResourceReady']>[0];

/** Pure iframe attributes computed by {@link computeMcpAppFrameAttributes}. */
export interface McpAppFrameIframeAttributes {
  /** Stable Preact `key` forcing clean remount & fresh `AppBridge` on proxy/resource change. */
  readonly key: string;
  /** Validated two-origin sandbox proxy URL. */
  readonly src: string;
  /** Accessible iframe title. */
  readonly title: string;
  /** Normative outer proxy sandbox attribute (`allow-scripts allow-same-origin`). */
  readonly sandbox: string;
  /** Deny-all-by-default Permissions-Policy `allow` attribute. */
  readonly allow: string;
  /** Strict referrer policy (`no-referrer`). */
  readonly referrerpolicy: 'no-referrer';
}

/** Resolve the current host origin from an explicit override or `globalThis.location.origin`. */
export function resolveCurrentHostOrigin(explicitHostOrigin?: string): string | undefined {
  if (explicitHostOrigin !== undefined) return explicitHostOrigin;
  if (typeof globalThis.location?.origin === 'string') {
    return globalThis.location.origin;
  }
  return undefined;
}

/** Detect transient user activation from `navigator.userActivation.isActive`. */
export function hasTransientUserActivation(): boolean {
  const nav = typeof navigator !== 'undefined'
    ? (navigator as { readonly userActivation?: { readonly isActive?: boolean } })
    : undefined;
  return nav?.userActivation?.isActive === true;
}

/** Build a 76-key `McpUiHostContext` from lightweight `@netscript/fresh-ui/token-config`. */
export function buildMcpUiHostContext(
  theme: string,
  colorScheme: 'light' | 'dark',
  customBundle: McpAppFrameProps['customStylesBundle'],
): McpUiHostContext {
  const resolved = resolveMcpUiHostStyles(theme, colorScheme, customBundle);
  return {
    theme: colorScheme,
    styles: {
      variables: { ...resolved.variables },
    },
  };
}

/** Convert NetScript sanitized CSP to `ext-apps` `sendSandboxResourceReady` CSP shape. */
export function toSdkCsp(csp: McpUiResourceCsp): SdkSandboxReadyParams['csp'] {
  return {
    ...(csp.connectDomains ? { connectDomains: [...csp.connectDomains] } : {}),
    ...(csp.resourceDomains ? { resourceDomains: [...csp.resourceDomains] } : {}),
    ...(csp.frameDomains ? { frameDomains: [...csp.frameDomains] } : {}),
    ...(csp.baseUriDomains ? { baseUriDomains: [...csp.baseUriDomains] } : {}),
  };
}

/** Convert NetScript normalized permissions to `ext-apps` `sendSandboxResourceReady` permissions. */
export function toSdkPermissions(
  permissions: McpUiResourcePermissions,
): SdkSandboxReadyParams['permissions'] {
  return {
    ...(permissions.camera ? { camera: {} } : {}),
    ...(permissions.microphone ? { microphone: {} } : {}),
    ...(permissions.geolocation ? { geolocation: {} } : {}),
    ...(permissions.clipboardWrite ? { clipboardWrite: {} } : {}),
  };
}

/** Convert a NetScript {@link McpAppToolCallResult} into an MCP SDK `CallToolResult`. */
export function toSdkToolResult(result: McpAppToolCallResult): SdkCallToolResult {
  const content: SdkCallToolResult['content'] = [];
  for (const block of result.content) {
    if (block.type === 'text' && typeof block.text === 'string') {
      content.push({ type: 'text', text: block.text });
    } else if (
      block.type === 'image' &&
      typeof block.data === 'string' &&
      typeof block.mimeType === 'string'
    ) {
      content.push({ type: 'image', data: block.data, mimeType: block.mimeType });
    } else if (
      block.type === 'audio' &&
      typeof block.data === 'string' &&
      typeof block.mimeType === 'string'
    ) {
      content.push({ type: 'audio', data: block.data, mimeType: block.mimeType });
    } else {
      content.push({ type: 'text', text: JSON.stringify(block) });
    }
  }
  return {
    content,
    ...(result.structuredContent ? { structuredContent: { ...result.structuredContent } } : {}),
    ...(result.isError !== undefined ? { isError: result.isError } : {}),
  };
}

/** Convert a generic resource-read payload into an MCP SDK `ReadResourceResult`. */
export function toSdkReadResourceResult(
  result: { readonly contents: readonly Readonly<Record<string, unknown>>[] },
): SdkReadResourceResult {
  const contents: SdkReadResourceResult['contents'] = [];
  for (const entry of result.contents) {
    if (typeof entry.uri !== 'string') continue;
    const mimeType = typeof entry.mimeType === 'string' ? entry.mimeType : undefined;
    if (typeof entry.text === 'string') {
      contents.push({ uri: entry.uri, text: entry.text, ...(mimeType ? { mimeType } : {}) });
    } else if (typeof entry.blob === 'string') {
      contents.push({ uri: entry.uri, blob: entry.blob, ...(mimeType ? { mimeType } : {}) });
    }
  }
  return { contents };
}

/** Convert a generic resource-list payload into an MCP SDK `ListResourcesResult`. */
export function toSdkListResourcesResult(
  result: { readonly resources: readonly Readonly<Record<string, unknown>>[] },
): SdkListResourcesResult {
  const resources: SdkListResourcesResult['resources'] = [];
  for (const entry of result.resources) {
    if (typeof entry.uri !== 'string' || typeof entry.name !== 'string') continue;
    resources.push({
      uri: entry.uri,
      name: entry.name,
      ...(typeof entry.description === 'string' ? { description: entry.description } : {}),
      ...(typeof entry.mimeType === 'string' ? { mimeType: entry.mimeType } : {}),
    });
  }
  return { resources };
}

function hashResourceHtml(html: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < html.length; i += 1) {
    hash ^= html.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

/**
 * Compute deterministic, validated iframe attributes for `McpAppFrame`.
 * Returns `{ ok: false, reason }` if `sandboxProxyUrl` fails two-origin validation.
 */
export function computeMcpAppFrameAttributes(
  props: Pick<
    McpAppFrameProps,
    'sandboxProxyUrl' | 'resourceUri' | 'resourceHtml' | 'permissions' | 'title' | 'hostOrigin'
  >,
):
  | { readonly ok: true; readonly origin: string; readonly attributes: McpAppFrameIframeAttributes }
  | { readonly ok: false; readonly reason: string } {
  const validation = validateTwoOriginSandboxUrl(
    props.sandboxProxyUrl,
    resolveCurrentHostOrigin(props.hostOrigin),
  );
  if (!validation.ok) return validation;
  const normalizedPermissions = normalizeMcpUiPermissions(props.permissions);
  const allow = buildPermissionsAllowAttribute(normalizedPermissions);
  const htmlKey = props.resourceHtml !== undefined
    ? `|${hashResourceHtml(props.resourceHtml)}`
    : '';
  const key = `${validation.origin}|${props.resourceUri ?? ''}|${allow}${htmlKey}`;
  return {
    ok: true,
    origin: validation.origin,
    attributes: {
      key,
      src: validation.url,
      title: props.title ?? 'MCP App',
      sandbox: MCP_APP_OUTER_PROXY_SANDBOX,
      allow,
      referrerpolicy: 'no-referrer',
    },
  };
}
