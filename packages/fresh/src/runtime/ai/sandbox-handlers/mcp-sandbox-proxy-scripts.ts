/**
 * Inline browser bootstrap scripts for the two-origin MCP Apps outer proxy and stateless
 * opaque-origin guest shell.
 *
 * Kept strictly separate from HTTP header construction so each module stays concise and focused.
 *
 * @module
 */

import {
  MCP_UI_SANDBOX_PROXY_READY_METHOD,
  MCP_UI_SANDBOX_RESOURCE_READY_METHOD,
} from '@netscript/ai/mcp-apps';

/** Query parameter selecting the stateless opaque-origin inner guest shell. */
export const GUEST_SHELL_QUERY_PARAM = '__netscript_mcp_guest';

/** Query parameter carrying server-revalidated guest CSP allowlists to the guest shell. */
export const GUEST_CSP_QUERY_PARAM = 'csp';

/** Serialize JSON safely for embedding inside an HTML `<script>` element. */
export function serializeSafeInlineJson(value: unknown): string {
  return JSON.stringify(value)
    .replaceAll('<', '\\u003c')
    .replaceAll('>', '\\u003e')
    .replaceAll('&', '\\u0026')
    .replaceAll('\u2028', '\\u2028')
    .replaceAll('\u2029', '\\u2029');
}

/** Build the stateless opaque-origin guest shell HTML document served for `?__netscript_mcp_guest=1`. */
export function buildGuestShellHtml(proxyOrigin: string): string {
  const serializedProxyOrigin = serializeSafeInlineJson(proxyOrigin);
  return [
    '<!doctype html>',
    '<html><head><meta charset="utf-8"><meta name="referrer" content="no-referrer"></head>',
    '<body><script>',
    `(() => {`,
    `  'use strict';`,
    `  if (window.parent === window) return;`,
    `  const PROXY_ORIGIN = ${serializedProxyOrigin};`,
    `  const mountToken = window.location.hash ? window.location.hash.slice(1) : '';`,
    `  if (!mountToken) return;`,
    `  let mounted = false;`,
    `  function onMount(event) {`,
    `    if (mounted) return;`,
    `    if (event.source !== window.parent || event.origin !== PROXY_ORIGIN) return;`,
    `    const data = event.data;`,
    `    if (!data || typeof data !== 'object' || data.__netscriptGuestMount !== mountToken || typeof data.doc !== 'string') return;`,
    `    mounted = true;`,
    `    window.removeEventListener('message', onMount);`,
    `    document.open();`,
    `    document.write(data.doc);`,
    `    document.close();`,
    `  }`,
    `  window.addEventListener('message', onMount);`,
    `  window.parent.postMessage({ __netscriptGuestShellReady: mountToken }, PROXY_ORIGIN);`,
    `})();`,
    '</script></body></html>',
  ].join('');
}

/** Build the nonce-gated outer proxy bootstrap script. */
export function buildProxyBootstrapScript(config: {
  readonly allowedHostOrigins: readonly string[];
  readonly disallowedGuestOrigins: readonly string[];
  readonly allowedPermissions: Readonly<Record<string, boolean>>;
  readonly defaultGuestTokensCss: string;
}): string {
  const serializedConfig = serializeSafeInlineJson(config);
  const proxyReadyMethod = serializeSafeInlineJson(MCP_UI_SANDBOX_PROXY_READY_METHOD);
  const resourceReadyMethod = serializeSafeInlineJson(MCP_UI_SANDBOX_RESOURCE_READY_METHOD);

  return `(() => {
  'use strict';
  if (window.parent === window) {
    return;
  }
  const CONFIG = ${serializedConfig};
  const PROXY_READY_METHOD = ${proxyReadyMethod};
  const RESOURCE_READY_METHOD = ${resourceReadyMethod};
  const SANDBOX_PREFIX = 'ui/notifications/sandbox-';
  const GUEST_PARAM = ${serializeSafeInlineJson(GUEST_SHELL_QUERY_PARAM)};
  const CSP_PARAM = ${serializeSafeInlineJson(GUEST_CSP_QUERY_PARAM)};
  const MAX_HTML_CHARS = 2000000;
  const MAX_CSP_ORIGINS = 8;
  const DELIM_RE = /[\\s;,'"<>\\\\]/;
  const ALLOWED_HOSTS = new Set(CONFIG.allowedHostOrigins);

  let activeHostOrigin = null;
  let innerFrame = null;
  let pendingMount = null;

  document.documentElement.style.margin = '0';
  document.documentElement.style.padding = '0';
  document.documentElement.style.width = '100%';
  document.documentElement.style.height = '100%';
  document.body.style.margin = '0';
  document.body.style.padding = '0';
  document.body.style.width = '100%';
  document.body.style.height = '100%';
  document.body.style.overflow = 'hidden';

  function isPlainObject(v) {
    return v !== null && typeof v === 'object' && !Array.isArray(v);
  }

  function randomToken() {
    const bytes = new Uint8Array(16);
    crypto.getRandomValues(bytes);
    return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  }

  function isPrivateOrLocalHost(hostname) {
    const h = hostname.toLowerCase().replace(/^\\[|\\]$/g, '').replace(/\\.+$/, '');
    if (h === 'localhost' || h.endsWith('.localhost') || h === 'metadata.google.internal' || h === 'metadata.goog') {
      return true;
    }
    if (h.includes(':')) return true;
    const m = /^(\\d{1,3})\\.(\\d{1,3})\\.(\\d{1,3})\\.(\\d{1,3})$/.exec(h);
    if (!m) return false;
    const a = Number(m[1]), b = Number(m[2]), c = Number(m[3]);
    return a === 0 || a === 10 || a === 127 || a >= 224 ||
      (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) || (a === 192 && b === 0 && c === 0) ||
      (a === 198 && (b === 18 || b === 19)) || (a === 100 && b >= 64 && b <= 127);
  }

  function sanitizeOrigins(list, disallowed) {
    if (!Array.isArray(list)) return [];
    const out = [];
    const seen = new Set();
    for (const raw of list) {
      if (out.length >= MAX_CSP_ORIGINS) break;
      if (typeof raw !== 'string' || raw.length === 0 || raw.length > 256 || raw.includes('*') || DELIM_RE.test(raw)) {
        continue;
      }
      let url;
      try { url = new URL(raw); } catch { continue; }
      if (url.protocol !== 'https:') continue;
      if (url.username || url.password || url.port === '0') continue;
      if ((url.pathname !== '/' && url.pathname !== '') || url.search !== '' || url.hash !== '') continue;
      if (isPrivateOrLocalHost(url.hostname)) continue;
      if (disallowed.has(url.origin) || seen.has(url.origin)) continue;
      seen.add(url.origin);
      out.push(url.origin);
    }
    return out;
  }

  function sanitizeGuestCspObject(declaredCsp, hostOrigin) {
    const disallowed = new Set(CONFIG.disallowedGuestOrigins);
    if (hostOrigin) disallowed.add(hostOrigin);
    if (window.location && window.location.origin && window.location.origin !== 'null') {
      disallowed.add(window.location.origin);
    }
    const csp = isPlainObject(declaredCsp) ? declaredCsp : {};
    return {
      connectDomains: sanitizeOrigins(csp.connectDomains, disallowed),
      resourceDomains: sanitizeOrigins(csp.resourceDomains, disallowed),
      frameDomains: sanitizeOrigins(csp.frameDomains, disallowed),
      baseUriDomains: sanitizeOrigins(csp.baseUriDomains, disallowed),
    };
  }

  function buildGuestCspContent(safeCsp) {
    const resSuffix = safeCsp.resourceDomains.length > 0 ? ' ' + safeCsp.resourceDomains.join(' ') : '';
    const fontMedia = safeCsp.resourceDomains.length > 0 ? safeCsp.resourceDomains.join(' ') : "'none'";
    return [
      "default-src 'none'",
      "object-src 'none'",
      "form-action 'none'",
      'base-uri ' + (safeCsp.baseUriDomains.length > 0 ? safeCsp.baseUriDomains.join(' ') : "'self'"),
      'frame-src ' + (safeCsp.frameDomains.length > 0 ? safeCsp.frameDomains.join(' ') : "'none'"),
      'connect-src ' + (safeCsp.connectDomains.length > 0 ? safeCsp.connectDomains.join(' ') : "'none'"),
      "script-src 'unsafe-inline'" + resSuffix,
      "style-src 'unsafe-inline'" + resSuffix,
      'img-src data:' + resSuffix,
      'font-src ' + fontMedia,
      'media-src ' + fontMedia,
      "worker-src 'none'",
    ].join('; ');
  }

  function buildAllowAttr(requestedPermissions) {
    const req = isPlainObject(requestedPermissions) ? requestedPermissions : {};
    const grant = CONFIG.allowedPermissions || {};
    const check = (feature, key) => {
      const requested = Object.prototype.hasOwnProperty.call(req, key) && req[key] !== false && req[key] !== undefined;
      return requested && grant[key] === true ? feature : feature + " 'none'";
    };
    return [
      check('camera', 'camera'),
      check('microphone', 'microphone'),
      check('geolocation', 'geolocation'),
      "clipboard-read 'none'",
      check('clipboard-write', 'clipboardWrite'),
    ].join('; ');
  }

  function escapeAttr(str) {
    return str.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }

  function escapeStyle(css) {
    return css.replace(/<\\/style/gi, '<\\\\/style');
  }

  function buildGuestDocument(html, cspContent, tokensCss) {
    const metaTag = '<meta http-equiv="Content-Security-Policy" content="' + escapeAttr(cspContent) + '">';
    const styleTag = tokensCss
      ? '<style data-netscript-guest-tokens>' + escapeStyle(tokensCss) + '</style>'
      : '';
    const injection = metaTag + styleTag;
    const headOpen = /<head(\\s[^>]*)?>/i.exec(html);
    if (headOpen) {
      const insertAt = headOpen.index + headOpen[0].length;
      return html.slice(0, insertAt) + injection + html.slice(insertAt);
    }
    const htmlOpen = /<html(\\s[^>]*)?>/i.exec(html);
    if (htmlOpen) {
      const insertAt = htmlOpen.index + htmlOpen[0].length;
      return html.slice(0, insertAt) + '<head>' + injection + '</head>' + html.slice(insertAt);
    }
    return '<!doctype html><html><head><meta charset="utf-8">' + injection + '</head><body>' + html + '</body></html>';
  }

  function mountGuest(params, hostOrigin) {
    if (!isPlainObject(params) || typeof params.html !== 'string' || params.html.length > MAX_HTML_CHARS) {
      return;
    }
    const safeCsp = sanitizeGuestCspObject(params.csp, hostOrigin);
    const cspContent = buildGuestCspContent(safeCsp);
    const allowAttr = buildAllowAttr(params.permissions);
    const tokensCss = typeof params.guestTokensCss === 'string' && params.guestTokensCss.length <= 262144
      ? params.guestTokensCss
      : CONFIG.defaultGuestTokensCss;
    const guestDoc = buildGuestDocument(params.html, cspContent, tokensCss);
    const mountToken = randomToken();

    if (innerFrame && innerFrame.parentNode) {
      innerFrame.parentNode.removeChild(innerFrame);
    }
    const shellUrl = new URL(window.location.pathname, window.location.origin);
    shellUrl.searchParams.set(GUEST_PARAM, '1');
    if (
      safeCsp.connectDomains.length > 0 || safeCsp.resourceDomains.length > 0 ||
      safeCsp.frameDomains.length > 0 || safeCsp.baseUriDomains.length > 0
    ) {
      shellUrl.searchParams.set(CSP_PARAM, JSON.stringify(safeCsp));
    }
    shellUrl.hash = mountToken;

    const iframe = document.createElement('iframe');
    iframe.setAttribute('sandbox', 'allow-scripts');
    iframe.setAttribute('referrerpolicy', 'no-referrer');
    iframe.setAttribute('allow', allowAttr);
    iframe.setAttribute('title', typeof params.title === 'string' && params.title.length > 0 ? params.title : 'MCP App Guest');
    iframe.style.border = '0';
    iframe.style.width = '100%';
    iframe.style.height = '100%';
    iframe.style.display = 'block';
    pendingMount = { token: mountToken, doc: guestDoc, frame: iframe };
    innerFrame = iframe;
    iframe.src = shellUrl.href;
    document.body.appendChild(iframe);
  }

  window.addEventListener('message', (event) => {
    if (event.source === window.parent) {
      if (!ALLOWED_HOSTS.has(event.origin)) return;
      if (activeHostOrigin === null) {
        activeHostOrigin = event.origin;
      } else if (event.origin !== activeHostOrigin) {
        return;
      }
      const data = event.data;
      if (!isPlainObject(data)) return;
      const method = typeof data.method === 'string' ? data.method : '';
      if (method === RESOURCE_READY_METHOD) {
        mountGuest(data.params, activeHostOrigin);
        return;
      }
      if (method.startsWith(SANDBOX_PREFIX)) {
        return;
      }
      if (innerFrame && innerFrame.contentWindow && pendingMount === null) {
        innerFrame.contentWindow.postMessage(data, '*');
      }
      return;
    }

    if (innerFrame && event.source === innerFrame.contentWindow) {
      if (event.origin !== 'null' || activeHostOrigin === null) return;
      const data = event.data;
      if (!isPlainObject(data)) return;

      if (
        pendingMount !== null &&
        pendingMount.frame === innerFrame &&
        typeof data.__netscriptGuestShellReady === 'string' &&
        data.__netscriptGuestShellReady === pendingMount.token
      ) {
        const mount = pendingMount;
        pendingMount = null;
        innerFrame.contentWindow.postMessage(
          { __netscriptGuestMount: mount.token, doc: mount.doc },
          '*',
        );
        return;
      }

      const method = typeof data.method === 'string' ? data.method : '';
      if (method.startsWith(SANDBOX_PREFIX)) {
        return;
      }
      window.parent.postMessage(data, activeHostOrigin);
    }
  });

  const readyMessage = { jsonrpc: '2.0', method: PROXY_READY_METHOD, params: {} };
  let referrerOrigin = null;
  if (document.referrer) {
    try {
      const parsed = new URL(document.referrer).origin;
      if (ALLOWED_HOSTS.has(parsed)) referrerOrigin = parsed;
    } catch {
      referrerOrigin = null;
    }
  }
  if (referrerOrigin !== null) {
    activeHostOrigin = referrerOrigin;
    window.parent.postMessage(readyMessage, referrerOrigin);
  } else {
    for (const hostOrigin of CONFIG.allowedHostOrigins) {
      window.parent.postMessage(readyMessage, hostOrigin);
    }
  }
})();`;
}
