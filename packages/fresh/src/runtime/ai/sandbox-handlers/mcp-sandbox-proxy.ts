/**
 * Two-origin MCP Apps (`io.modelcontextprotocol/ui`, `2026-01-26`) double-iframe outer sandbox
 * proxy response builder.
 *
 * Deployed on a dedicated cookieless origin distinct from the host app origin. Enforces:
 * - Outer proxy HTTP `Content-Security-Policy` built from `buildProxyCspHeader`
 *   (`frame-ancestors <allowedHostOrigins>`, per-response cryptographic nonce, `connect-src 'none'`,
 *   `frame-src 'self'`, zero `'unsafe-inline'`, zero `X-Frame-Options: SAMEORIGIN`, zero cookies,
 *   `Cache-Control: no-store`).
 * - Stateless HTTP inner guest shell (`?__netscript_mcp_guest=1`) served with server-validated
 *   `buildDirectResourceCspHeader` (`sandbox allow-scripts; frame-ancestors <proxy> <hosts>; ...`)
 *   so the inner opaque-origin guest enforces its own strict HTTP + `<meta>` CSP without inheriting
 *   the outer proxy's restrictive `script-src`/`style-src`/`connect-src`.
 *
 * @module
 */

import {
  buildDirectResourceCspHeader,
  buildProxyCspHeader,
  type McpUiResourceCsp,
  type McpUiResourcePermissionsInput,
  normalizeMcpUiPermissions,
  sanitizeMcpUiCsp,
} from '@netscript/ai/mcp-apps';
import {
  buildGuestShellHtml,
  buildProxyBootstrapScript,
  GUEST_CSP_QUERY_PARAM,
  GUEST_SHELL_QUERY_PARAM,
} from './mcp-sandbox-proxy-scripts.ts';

const CSP_HEADER = 'Content-Security-Policy';
const MAX_GUEST_CSP_PARAM_CHARS = 4_096;

/** Options configuring the two-origin MCP Apps double-iframe outer sandbox proxy. */
export interface McpSandboxProxyOptions {
  /** Explicitly select two-origin double-iframe proxy mode (default when `resolveResource` is omitted). */
  readonly mode?: 'proxy';
  /**
   * Explicit host origins permitted to embed this sandbox proxy (`frame-ancestors` and postMessage
   * origin allowlist). Wildcards (`*`) are rejected fail-closed.
   */
  readonly allowedHostOrigins: readonly string[];
  /**
   * Additional origins disallowed inside inner guest CSP directives (the active host origin and
   * this proxy's own origin are always disallowed automatically).
   */
  readonly disallowedGuestOrigins?: readonly string[];
  /**
   * Host-policy ceiling of permissions that may be delegated to inner guest frames.
   * Defaults to deny-all (`{}`). `clipboardRead` is always denied.
   */
  readonly allowedPermissions?: McpUiResourcePermissionsInput;
  /**
   * Optional default `guest-tokens.css` injected into the inner guest `<head>` when the host does
   * not supply per-mount `guestTokensCss` in `ui/notifications/sandbox-resource-ready`.
   */
  readonly defaultGuestTokensCss?: string;
}

function generateScriptNonce(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
}

function normalizeOriginList(rawList: readonly string[]): readonly string[] {
  const out: string[] = [];
  for (const raw of rawList) {
    try {
      const parsed = new URL(raw);
      if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
        out.push(parsed.origin);
      }
    } catch {
      // buildProxyCspHeader validates allowedHostOrigins strictly and throws on invalid entries.
    }
  }
  return [...new Set(out)];
}

function parseRequestedGuestCsp(rawParam: string | null): McpUiResourceCsp | undefined {
  if (!rawParam || rawParam.length > MAX_GUEST_CSP_PARAM_CHARS) return undefined;
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawParam);
  } catch {
    return undefined;
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return undefined;
  const rec = parsed as Readonly<Record<string, unknown>>;
  const asStringList = (v: unknown): readonly string[] | undefined =>
    Array.isArray(v) ? v.filter((entry): entry is string => typeof entry === 'string') : undefined;
  return {
    ...(asStringList(rec.connectDomains)
      ? { connectDomains: asStringList(rec.connectDomains) }
      : {}),
    ...(asStringList(rec.resourceDomains)
      ? { resourceDomains: asStringList(rec.resourceDomains) }
      : {}),
    ...(asStringList(rec.frameDomains) ? { frameDomains: asStringList(rec.frameDomains) } : {}),
    ...(asStringList(rec.baseUriDomains)
      ? { baseUriDomains: asStringList(rec.baseUriDomains) }
      : {}),
  };
}

/**
 * Create the two-origin MCP Apps (`2026-01-26`) outer double-iframe sandbox proxy handler.
 *
 * Validates `allowedHostOrigins` eagerly at startup so misconfigured or wildcard origins fail fast.
 */
export function createMcpSandboxProxyHandler(
  options: McpSandboxProxyOptions,
): (request: Request) => Promise<Response> {
  // Eagerly validate allowedHostOrigins using canonical buildProxyCspHeader rules (rejects empty / '*').
  buildProxyCspHeader({
    allowedHostOrigins: options.allowedHostOrigins,
    scriptNonce: generateScriptNonce(),
  });

  const normalizedHosts = normalizeOriginList(options.allowedHostOrigins);
  const normalizedDisallowed = normalizeOriginList(options.disallowedGuestOrigins ?? []);
  const normalizedPermissions = normalizeMcpUiPermissions(options.allowedPermissions);
  const allowedPermissionsFlags: Readonly<Record<string, boolean>> = {
    camera: Object.hasOwn(normalizedPermissions, 'camera'),
    microphone: Object.hasOwn(normalizedPermissions, 'microphone'),
    geolocation: Object.hasOwn(normalizedPermissions, 'geolocation'),
    clipboardWrite: Object.hasOwn(normalizedPermissions, 'clipboardWrite'),
  };
  const defaultGuestTokensCss = options.defaultGuestTokensCss ?? '';
  const bootstrapScript = buildProxyBootstrapScript({
    allowedHostOrigins: normalizedHosts,
    disallowedGuestOrigins: normalizedDisallowed,
    allowedPermissions: allowedPermissionsFlags,
    defaultGuestTokensCss,
  });

  return (request: Request): Promise<Response> => {
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      return Promise.resolve(
        new Response('Method Not Allowed', {
          status: 405,
          headers: { allow: 'GET, HEAD', 'cache-control': 'no-store' },
        }),
      );
    }

    const requestUrl = new URL(request.url);
    if (requestUrl.searchParams.get(GUEST_SHELL_QUERY_PARAM) === '1') {
      const proxyOrigin = requestUrl.origin;
      const disallowedOrigins = [...normalizedHosts, ...normalizedDisallowed, proxyOrigin];
      let validatedCsp: McpUiResourceCsp = {};
      try {
        validatedCsp = sanitizeMcpUiCsp(
          parseRequestedGuestCsp(requestUrl.searchParams.get(GUEST_CSP_QUERY_PARAM)),
          { disallowedOrigins },
        );
      } catch {
        validatedCsp = {};
      }
      const guestCspHeader = buildDirectResourceCspHeader({
        allowedHostOrigins: [proxyOrigin, ...normalizedHosts],
        validatedCsp,
        disallowedOrigins,
      });
      const guestShellHtml = buildGuestShellHtml(proxyOrigin);
      return Promise.resolve(
        new Response(request.method === 'HEAD' ? null : guestShellHtml, {
          status: 200,
          headers: {
            [CSP_HEADER]: guestCspHeader,
            'content-type': 'text/html; charset=utf-8',
            'cache-control': 'no-store',
            'referrer-policy': 'no-referrer',
            'x-content-type-options': 'nosniff',
            'x-netscript-mcp-sandbox-mode': 'guest-shell',
          },
        }),
      );
    }

    const scriptNonce = generateScriptNonce();
    const baseCsp = buildProxyCspHeader({
      allowedHostOrigins: normalizedHosts,
      scriptNonce,
    });
    const csp = `${baseCsp}; frame-src 'self'`;

    const html = [
      '<!doctype html>',
      '<html>',
      '<head>',
      '<meta charset="utf-8">',
      '<meta name="viewport" content="width=device-width, initial-scale=1">',
      '<meta name="referrer" content="no-referrer">',
      '</head>',
      '<body>',
      `<script nonce="${scriptNonce}">${bootstrapScript}</script>`,
      '</body>',
      '</html>',
    ].join('');

    return Promise.resolve(
      new Response(request.method === 'HEAD' ? null : html, {
        status: 200,
        headers: {
          [CSP_HEADER]: csp,
          'content-type': 'text/html; charset=utf-8',
          'cache-control': 'no-store',
          'referrer-policy': 'no-referrer',
          'x-content-type-options': 'nosniff',
          'cross-origin-resource-policy': 'cross-origin',
          'x-netscript-mcp-sandbox-mode': 'proxy',
        },
      }),
    );
  };
}
