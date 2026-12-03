import { assert, assertEquals, assertStringIncludes, assertThrows } from '@std/assert';
import { createMcpSandboxHandler } from './sandbox.ts';

const sampleUri = 'ui://widgets.example/weather/card.js';

function sandboxUrl(uri: string, theme?: string): string {
  const url = new URL('https://app.test/api/mcp/sandbox');
  url.searchParams.set('uri', uri);
  if (theme) url.searchParams.set('theme', theme);
  return url.href;
}

Deno.test('injects active --ns-* design tokens before the resource body', async () => {
  const handler = createMcpSandboxHandler({
    resolveResource: () => '<main id="widget">Weather</main>',
    themes: {
      default: {
        '--ns-color-surface': '#ffffff',
        '--not-ns-token': 'ignored',
      },
    },
  });

  const response = await handler(new Request(sandboxUrl(sampleUri)));
  const body = await response.text();

  assertEquals(response.status, 200);
  assertStringIncludes(body, '<style data-netscript-theme-tokens>');
  assertStringIncludes(body, '--ns-color-surface: #ffffff;');
  assert(!body.includes('--not-ns-token'));
  assert(
    body.indexOf('</style>') < body.indexOf('<main id="widget">Weather</main>'),
    'theme style must be injected before the resource body',
  );
  assertStringIncludes(body, '<main id="widget">Weather</main>');
});

Deno.test('switches themes and falls back to the documented default theme', async () => {
  const handler = createMcpSandboxHandler({
    resolveResource: () => '<section>Widget</section>',
    themes: {
      default: { '--ns-color-text': '#111111' },
      dark: { '--ns-color-text': '#eeeeee' },
    },
  });

  const dark = await handler(new Request(sandboxUrl(sampleUri, 'dark')));
  const darkBody = await dark.text();
  assertEquals(dark.headers.get('x-netscript-theme'), 'dark');
  assertStringIncludes(darkBody, 'data-theme="dark"');
  assertStringIncludes(darkBody, '--ns-color-text: #eeeeee;');

  const fallback = await handler(new Request(sandboxUrl(sampleUri, 'unknown')));
  const fallbackBody = await fallback.text();
  assertEquals(fallback.headers.get('x-netscript-theme'), 'default');
  assertStringIncludes(fallbackBody, 'data-theme="default"');
  assertStringIncludes(fallbackBody, '--ns-color-text: #111111;');
});

Deno.test('falls back to the first record theme when the default theme is absent', async () => {
  const handler = createMcpSandboxHandler({
    resolveResource: () => '<section>Widget</section>',
    themes: {
      dark: { '--ns-color-text': '#eeeeee' },
    },
  });

  const response = await handler(new Request(sandboxUrl(sampleUri, 'unknown')));
  const body = await response.text();

  assertEquals(response.headers.get('x-netscript-theme'), 'dark');
  assertStringIncludes(body, 'data-theme="dark"');
  assertStringIncludes(body, '--ns-color-text: #eeeeee;');
});

Deno.test('enforces hardened direct-resource CSP with sandbox allow-scripts and no ui:// source', async () => {
  const handler = createMcpSandboxHandler({
    resolveResource: () => '<script>window.__ok = true;</script>',
    themes: { default: { '--ns-color-accent': 'oklch(65% 0.2 240)' } },
  });

  const response = await handler(new Request(sandboxUrl(sampleUri)));
  const body = await response.text();
  const csp = response.headers.get('content-security-policy');

  assertEquals(
    csp,
    "sandbox allow-scripts; frame-ancestors https://app.test; default-src 'none'; object-src 'none'; form-action 'none'; base-uri 'self'; frame-src 'none'; connect-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; font-src 'none'; media-src 'none'; worker-src 'none'",
  );
  assert(!csp?.includes('ui://'), 'direct-resource CSP must never emit invalid ui:// source');
  assertEquals(response.headers.get('cache-control'), 'no-store');
  assertEquals(response.headers.get('x-netscript-mcp-sandbox-mode'), 'direct-resource');
  assertStringIncludes(
    body,
    'http-equiv="Content-Security-Policy" content="default-src \'none\';',
  );
});

Deno.test('mode: proxy serves cookieless nonce-gated two-origin outer proxy and rejects wildcard hosts', async () => {
  assertThrows(() =>
    createMcpSandboxHandler({
      mode: 'proxy',
      allowedHostOrigins: ['*'],
    })
  );
  assertThrows(() =>
    createMcpSandboxHandler({
      mode: 'proxy',
      allowedHostOrigins: [],
    })
  );

  const handler = createMcpSandboxHandler({
    mode: 'proxy',
    allowedHostOrigins: ['https://app.acme.example'],
  });

  const postRes = await handler(new Request('https://sandbox.acme.example/', { method: 'POST' }));
  assertEquals(postRes.status, 405);

  const response = await handler(new Request('https://sandbox.acme.example/'));
  const body = await response.text();
  const csp = response.headers.get('content-security-policy') ?? '';

  assertEquals(response.status, 200);
  assertEquals(response.headers.get('x-frame-options'), null);
  assertEquals(response.headers.get('set-cookie'), null);
  assertEquals(response.headers.get('cache-control'), 'no-store');
  assertEquals(response.headers.get('x-netscript-mcp-sandbox-mode'), 'proxy');
  assertStringIncludes(csp, "default-src 'none'");
  assertStringIncludes(csp, "connect-src 'none'");
  assertStringIncludes(csp, "frame-src 'self'");
  assertStringIncludes(csp, 'frame-ancestors https://app.acme.example');
  assert(!csp.includes("'unsafe-inline'"), 'outer proxy CSP must use nonce, never unsafe-inline');
  assertStringIncludes(body, 'ui/notifications/sandbox-proxy-ready');
  assertStringIncludes(body, 'ui/notifications/sandbox-resource-ready');

  // Guest shell enforces server-validated HTTP sandbox CSP and fails closed on hostile origins.
  const guestUrl = new URL('https://sandbox.acme.example/');
  guestUrl.searchParams.set('__netscript_mcp_guest', '1');
  guestUrl.searchParams.set(
    'csp',
    JSON.stringify({ connectDomains: ['https://api.acme.example'] }),
  );
  const guestRes = await handler(new Request(guestUrl.href));
  const guestCsp = guestRes.headers.get('content-security-policy') ?? '';
  assertEquals(guestRes.status, 200);
  assertEquals(guestRes.headers.get('x-netscript-mcp-sandbox-mode'), 'guest-shell');
  assertStringIncludes(guestCsp, 'sandbox allow-scripts;');
  assertStringIncludes(
    guestCsp,
    'frame-ancestors https://sandbox.acme.example https://app.acme.example;',
  );
  assertStringIncludes(guestCsp, 'connect-src https://api.acme.example;');

  const hostileUrl = new URL('https://sandbox.acme.example/');
  hostileUrl.searchParams.set('__netscript_mcp_guest', '1');
  hostileUrl.searchParams.set(
    'csp',
    JSON.stringify({ connectDomains: ['https://app.acme.example'] }),
  );
  const hostileRes = await handler(new Request(hostileUrl.href));
  assertStringIncludes(
    hostileRes.headers.get('content-security-policy') ?? '',
    "connect-src 'none';",
  );
});

Deno.test('returns 400 for a missing or non-ui resource URI', async () => {
  const handler = createMcpSandboxHandler({
    resolveResource: () => '<p>must not resolve</p>',
    themes: { default: {} },
  });

  const missing = await handler(new Request('https://app.test/api/mcp/sandbox'));
  assertEquals(missing.status, 400);

  const nonUi = new URL('https://app.test/api/mcp/sandbox');
  nonUi.searchParams.set('uri', 'https://widgets.example/weather/card.js');
  const invalid = await handler(new Request(nonUi.href));
  assertEquals(invalid.status, 400);
});

Deno.test('returns 404 when the ui resource resolver misses', async () => {
  const handler = createMcpSandboxHandler({
    resolveResource: () => null,
    themes: { default: {} },
  });

  const response = await handler(new Request(sandboxUrl(sampleUri)));

  assertEquals(response.status, 404);
  assertEquals(response.headers.get('content-security-policy'), null);
});

Deno.test('passes the incoming request AbortSignal to the resource resolver', async () => {
  const controller = new AbortController();
  let resolverSignal: AbortSignal | undefined;

  const handler = createMcpSandboxHandler({
    resolveResource: (_uri, { signal }) => {
      resolverSignal = signal;
      return '<p>ok</p>';
    },
    themes: { default: {} },
  });

  const request = new Request(sandboxUrl(sampleUri), { signal: controller.signal });
  const response = await handler(request);

  assertEquals(response.status, 200);
  assert(resolverSignal !== undefined);
  assertEquals(resolverSignal, request.signal);
  assertEquals(resolverSignal!.aborted, false);
  controller.abort();
  assertEquals(resolverSignal!.aborted, true);
});
