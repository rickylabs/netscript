/**
 * MCP `ui://` sandbox response handler for `@netscript/fresh/ai/sandbox`.
 *
 * Supports two modes:
 * - **`mode: 'proxy'` (recommended MCP Apps `2026-01-26` default):** Serves a dedicated,
 *   cookieless outer double-iframe sandbox proxy on a distinct origin from the host app.
 * - **`mode: 'direct-resource'` (hardened compatibility mode):** Serves a registered `ui://`
 *   resource selected by `?uri=`, injects active `--ns-*` tokens, and enforces HTTP
 *   `Content-Security-Policy: sandbox allow-scripts; frame-ancestors ...` so even direct
 *   top-level browser navigation executes inside an opaque sandboxed origin.
 *
 * @module
 */

import {
  buildDirectResourceCspHeader,
  buildGuestCspDirectives,
  type McpUiResourceCsp,
} from '@netscript/ai/mcp-apps';
import {
  createMcpSandboxProxyHandler,
  type McpSandboxProxyOptions,
} from './sandbox-handlers/mcp-sandbox-proxy.ts';

export type { McpSandboxProxyOptions };

const DEFAULT_THEME_NAME = 'default';
const UI_RESOURCE_QUERY_PARAM = 'uri';
const THEME_QUERY_PARAM = 'theme';
const CSP_HEADER = 'Content-Security-Policy';

/** Resolved MCP `ui://` resource body with optional resource-level `_meta.ui.csp`. */
export interface McpSandboxResolvedResource {
  /** HTML body of the `ui://` resource. */
  readonly body: string;
  /** Optional resource-level `_meta.ui.csp` origin allowlists. */
  readonly csp?: McpUiResourceCsp;
}

/** Direct `ui://` resource serving options (`mode: 'direct-resource'`). */
export interface McpSandboxDirectResourceOptions {
  /** Select hardened direct-resource mode (inferred automatically when `resolveResource` is set). */
  readonly mode?: 'direct-resource';
  /**
   * Resolve a registered MCP `ui://` resource body.
   *
   * The incoming request's `AbortSignal` is passed through so a client disconnect can cancel
   * registry/database work before the response is built.
   */
  readonly resolveResource: (
    uri: string,
    context: {
      readonly request: Request;
      readonly signal: AbortSignal;
    },
  ) =>
    | string
    | McpSandboxResolvedResource
    | null
    | undefined
    | Promise<string | McpSandboxResolvedResource | null | undefined>;
  /**
   * Theme-token source keyed by theme name, or a resolver invoked per request.
   * Only `--ns-*` custom properties are injected into the sandbox document.
   */
  readonly themes:
    | Readonly<Record<string, Readonly<Record<string, string>>>>
    | ((
      themeName: string,
      context: {
        readonly request: Request;
        readonly signal: AbortSignal;
      },
    ) =>
      | Readonly<Record<string, string>>
      | null
      | undefined
      | Promise<Readonly<Record<string, string>> | null | undefined>);
  /** Theme used when `?theme=` is absent or unknown. Defaults to `"default"`. */
  readonly defaultThemeName?: string;
  /**
   * Explicit host origins permitted to embed direct resources (`frame-ancestors`).
   * When omitted, falls back to the request's own origin.
   */
  readonly allowedHostOrigins?: readonly string[];
  /** Additional origins disallowed inside direct-resource guest CSP directives. */
  readonly disallowedGuestOrigins?: readonly string[];
}

/** Options for {@link createMcpSandboxHandler}. */
export type McpSandboxHandlerOptions = McpSandboxProxyOptions | McpSandboxDirectResourceOptions;

type McpSandboxThemeSource = McpSandboxDirectResourceOptions['themes'];
type McpSandboxThemeTokens = Readonly<Record<string, string>>;

function isDirectResourceOptions(
  options: McpSandboxHandlerOptions,
): options is McpSandboxDirectResourceOptions {
  return options.mode !== 'proxy' && 'resolveResource' in options &&
    typeof options.resolveResource === 'function';
}

function toResourceUri(request: Request): string | null {
  const uri = new URL(request.url).searchParams.get(UI_RESOURCE_QUERY_PARAM);
  if (!uri?.startsWith('ui://')) return null;
  return uri;
}

function requestedThemeName(request: Request): string | null {
  const value = new URL(request.url).searchParams.get(THEME_QUERY_PARAM);
  return value && value.trim().length > 0 ? value : null;
}

function normalizeResource(
  resource: string | McpSandboxResolvedResource,
): McpSandboxResolvedResource {
  if (typeof resource === 'string') {
    return { body: resource };
  }
  return resource;
}

async function resolveThemeTokens(
  themes: McpSandboxThemeSource,
  requested: string | null,
  defaultThemeName: string,
  request: Request,
): Promise<{ readonly themeName: string; readonly tokens: McpSandboxThemeTokens }> {
  if (typeof themes !== 'function') {
    if (requested !== null && themes[requested]) {
      return { themeName: requested, tokens: themes[requested] };
    }
    if (themes[defaultThemeName]) {
      return { themeName: defaultThemeName, tokens: themes[defaultThemeName] };
    }
    const [firstName, firstTokens] = Object.entries(themes)[0] ?? [defaultThemeName, {}];
    return { themeName: firstName, tokens: firstTokens };
  }

  const resolve = async (name: string): Promise<McpSandboxThemeTokens | null | undefined> => {
    return await themes(name, { request, signal: request.signal });
  };

  if (requested !== null) {
    const tokens = await resolve(requested);
    if (tokens) return { themeName: requested, tokens };
  }

  const fallback = await resolve(defaultThemeName);
  return { themeName: defaultThemeName, tokens: fallback ?? {} };
}

function escapeHtmlAttribute(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('"', '&quot;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;');
}

function escapeStyleText(value: string): string {
  return value.replace(/<\/style/gi, '<\\/style');
}

function tokenStyle(themeName: string, tokens: McpSandboxThemeTokens): string {
  const declarations = Object.entries(tokens)
    .filter(([name]) => /^--ns-[a-zA-Z0-9_-]+$/.test(name))
    .map(([name, value]) => `  ${name}: ${escapeStyleText(value)};`);
  return [
    `:root {`,
    `  color-scheme: light dark;`,
    ...declarations,
    `}`,
    `[data-theme="${escapeStyleText(themeName)}"] {`,
    ...declarations,
    `}`,
  ].join('\n');
}

function renderDirectResourceDocument(input: {
  readonly resourceBody: string;
  readonly themeName: string;
  readonly inlineStyle: string;
  readonly metaCsp: string;
}): string {
  const themeName = escapeHtmlAttribute(input.themeName);
  const metaCsp = escapeHtmlAttribute(input.metaCsp);
  return [
    '<!doctype html>',
    `<html data-theme="${themeName}">`,
    '<head>',
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    `<meta http-equiv="${CSP_HEADER}" content="${metaCsp}">`,
    `<style data-netscript-theme-tokens>${input.inlineStyle}</style>`,
    '</head>',
    '<body>',
    input.resourceBody,
    '</body>',
    '</html>',
  ].join('');
}

/**
 * Build a Fresh-compatible MCP Apps sandbox route handler.
 *
 * - Pass `{ allowedHostOrigins }` (or `{ mode: 'proxy', allowedHostOrigins }`) to serve the
 *   recommended two-origin MCP Apps `2026-01-26` outer double-iframe proxy on a cookieless origin.
 * - Pass `{ resolveResource, themes }` (legacy `mode: 'direct-resource'`) to serve a `ui://`
 *   resource directly with active `--ns-*` tokens and HTTP
 *   `Content-Security-Policy: sandbox allow-scripts; frame-ancestors ...` direct-URL isolation.
 *
 * @param options Two-origin proxy options or direct-resource options.
 * @returns A request handler suitable for Fresh route exports.
 *
 * @example
 * ```ts
 * import { createMcpSandboxHandler } from '@netscript/fresh/ai/sandbox';
 *
 * export const handler = {
 *   GET: createMcpSandboxHandler({
 *     mode: 'proxy',
 *     allowedHostOrigins: ['https://app.acme.example'],
 *   }),
 * };
 * ```
 */
export function createMcpSandboxHandler(
  options: McpSandboxHandlerOptions,
): (req: Request) => Promise<Response> {
  if (!isDirectResourceOptions(options)) {
    return createMcpSandboxProxyHandler(options);
  }

  if (options.allowedHostOrigins) {
    // Validate explicit allowedHostOrigins eagerly at startup.
    buildDirectResourceCspHeader({
      allowedHostOrigins: options.allowedHostOrigins,
      disallowedOrigins: options.disallowedGuestOrigins,
    });
  }

  const defaultThemeName = options.defaultThemeName ?? DEFAULT_THEME_NAME;

  return async (request: Request): Promise<Response> => {
    const resourceUri = toResourceUri(request);
    if (resourceUri === null) {
      return new Response('Expected a `ui://` resource URI in `?uri=`.', {
        status: 400,
        headers: { 'cache-control': 'no-store' },
      });
    }

    const resolved = await options.resolveResource(resourceUri, {
      request,
      signal: request.signal,
    });
    if (resolved == null) {
      return new Response('MCP UI resource not found.', {
        status: 404,
        headers: { 'cache-control': 'no-store' },
      });
    }

    const resource = normalizeResource(resolved);
    const theme = await resolveThemeTokens(
      options.themes,
      requestedThemeName(request),
      defaultThemeName,
      request,
    );
    const inlineStyle = tokenStyle(theme.themeName, theme.tokens);
    const requestOrigin = new URL(request.url).origin;
    const allowedHostOrigins = options.allowedHostOrigins && options.allowedHostOrigins.length > 0
      ? options.allowedHostOrigins
      : [requestOrigin];
    const disallowedOrigins = [
      ...(options.disallowedGuestOrigins ?? []),
      ...allowedHostOrigins,
      requestOrigin,
    ];
    const headerCsp = buildDirectResourceCspHeader({
      allowedHostOrigins,
      validatedCsp: resource.csp,
      disallowedOrigins,
    });
    const metaCsp = buildGuestCspDirectives(resource.csp, { disallowedOrigins });
    const body = renderDirectResourceDocument({
      resourceBody: resource.body,
      themeName: theme.themeName,
      inlineStyle,
      metaCsp,
    });

    return new Response(body, {
      status: 200,
      headers: {
        [CSP_HEADER]: headerCsp,
        'content-type': 'text/html; charset=utf-8',
        'cache-control': 'no-store',
        'referrer-policy': 'no-referrer',
        'x-content-type-options': 'nosniff',
        'x-netscript-mcp-resource': resourceUri,
        'x-netscript-mcp-sandbox-mode': 'direct-resource',
        'x-netscript-theme': theme.themeName,
      },
    });
  };
}
