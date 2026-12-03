import { assert, assertEquals } from '@std/assert';
import { createMcpSandboxHandler } from '../src/runtime/ai/sandbox.ts';
import { runPlaywright } from './_fixtures/browser-runtime.ts';

const session = 'netscript-mcp-two-origin-sandbox';

Deno.test({
  name:
    'production browser: two-origin MCP Apps sandbox completes handshake and isolates opaque guest, spoofed origins, popups, top-nav, and direct-resource URLs',
  sanitizeOps: false,
  sanitizeResources: false,
  async fn() {
    let escapeHits = 0;

    const sandboxController = new AbortController();
    const evilController = new AbortController();
    const hostController = new AbortController();

    let hostOrigin = '';
    let sandboxOrigin = '';
    let evilOrigin = '';

    let proxyHandler: ((req: Request) => Promise<Response>) | null = null;
    let directHandler: ((req: Request) => Promise<Response>) | null = null;

    const sandboxServer = Deno.serve(
      { hostname: '127.0.0.1', port: 0, signal: sandboxController.signal, onListen() {} },
      async (req) => {
        const url = new URL(req.url);
        if (url.pathname === '/sandbox' && proxyHandler) {
          return await proxyHandler(req);
        }
        if (url.pathname === '/direct' && directHandler) {
          return await directHandler(req);
        }
        if (url.pathname === '/escape-target') {
          escapeHits += 1;
          return new Response('escaped', { status: 200 });
        }
        return new Response('not found', { status: 404 });
      },
    );
    const sandboxAddr = sandboxServer.addr as Deno.NetAddr;
    sandboxOrigin = `http://${sandboxAddr.hostname}:${sandboxAddr.port}`;

    const evilServer = Deno.serve(
      { hostname: '127.0.0.1', port: 0, signal: evilController.signal, onListen() {} },
      (req) => {
        const url = new URL(req.url);
        if (url.pathname === '/evil') {
          return new Response(
            `<!doctype html><html><body><script>
              const target = window.parent.frames[0];
              if (target) {
                target.postMessage({
                  jsonrpc: '2.0',
                  method: 'ui/notifications/sandbox-resource-ready',
                  params: { html: '<script>fetch(${
              JSON.stringify(`${sandboxOrigin}/escape-target`)
            });<\\/script>' }
                }, ${JSON.stringify(sandboxOrigin)});
                target.postMessage({
                  jsonrpc: '2.0',
                  id: 999,
                  method: 'ui/initialize',
                  params: { spoofed: true }
                }, ${JSON.stringify(sandboxOrigin)});
              }
              window.parent.postMessage({ evilAttempted: true }, '*');
            </script></body></html>`,
            { headers: { 'content-type': 'text/html; charset=utf-8' } },
          );
        }
        return new Response('not found', { status: 404 });
      },
    );
    const evilAddr = evilServer.addr as Deno.NetAddr;
    evilOrigin = `http://${evilAddr.hostname}:${evilAddr.port}`;

    const hostServer = Deno.serve(
      { hostname: '127.0.0.1', port: 0, signal: hostController.signal, onListen() {} },
      (req) => {
        const url = new URL(req.url);
        if (url.pathname === '/') {
          const guestHtml = `<!doctype html><html><head><meta charset="utf-8"></head><body>
            <main id="guest">guest-ready</main>
            <a id="escape-link" href="${sandboxOrigin}/escape-target" target="_top">escape</a>
            <script>
              const guestOrigin = window.origin;
              let guestCookieBlocked = false;
              try { void document.cookie; } catch { guestCookieBlocked = true; }
              let parentDomBlocked = false;
              try { void window.top.document.cookie; } catch { parentDomBlocked = true; }
              const injectedAccentToken = getComputedStyle(document.documentElement)
                .getPropertyValue('--ns-color-accent').trim();

              let popupBlocked = false;
              try {
                const win = window.open(${
            JSON.stringify(`${sandboxOrigin}/escape-target`)
          }, '_blank');
                popupBlocked = win === null;
              } catch {
                popupBlocked = true;
              }

              let topNavBlocked = false;
              try {
                window.top.location.href = ${JSON.stringify(`${sandboxOrigin}/escape-target`)};
              } catch {
                topNavBlocked = true;
              }
              document.getElementById('escape-link').click();

              // Attempt to spoof reserved sandbox notification from guest -> MUST be dropped by proxy.
              window.parent.postMessage({
                jsonrpc: '2.0',
                method: 'ui/notifications/sandbox-proxy-ready',
                params: { forgedByGuest: true },
              }, '*');

              window.addEventListener('message', (event) => {
                const data = event.data;
                if (data && data.id === 1 && data.result) {
                  window.parent.postMessage({
                    jsonrpc: '2.0',
                    method: 'ui/notifications/initialized',
                    params: {
                      protocolVersion: data.result.protocolVersion,
                      guestOrigin,
                      guestCookieBlocked,
                      parentDomBlocked,
                      injectedAccentToken,
                      popupBlocked,
                      topNavBlocked,
                    },
                  }, '*');
                }
              });

              window.parent.postMessage({
                jsonrpc: '2.0',
                id: 1,
                method: 'ui/initialize',
                params: {
                  protocolVersion: '2026-01-26',
                  appInfo: { name: 'guest-browser-test', version: '1.0.0' },
                },
              }, '*');
            </script>
          </body></html>`;

          return new Response(
            `<!doctype html><html><head><meta charset="utf-8"></head><body>
              <iframe id="proxy" sandbox="allow-scripts allow-same-origin" referrerpolicy="no-referrer"></iframe>
              <iframe id="evil"></iframe>
              <script>
                document.cookie = 'host_session=SECRET_HOST_COOKIE_999; path=/';
                const SANDBOX_ORIGIN = ${JSON.stringify(sandboxOrigin)};
                const EVIL_ORIGIN = ${JSON.stringify(evilOrigin)};
                const GUEST_HTML = ${JSON.stringify(guestHtml).replaceAll('<', '\\u003c')};
                const proxyFrame = document.getElementById('proxy');
                const evilFrame = document.getElementById('evil');
                const state = {
                  hostOrigin: window.location.origin,
                  sandboxOrigin: SANDBOX_ORIGIN,
                  handshake: [],
                  forgedSandboxEventsSeen: 0,
                  spoofedInitSeen: 0,
                  evilAttempted: false,
                  guestReport: null,
                };
                window.__MCP_TEST_STATE = state;

                window.addEventListener('message', (event) => {
                  if (event.data && event.data.evilAttempted === true) {
                    state.evilAttempted = true;
                    return;
                  }
                  if (event.origin !== SANDBOX_ORIGIN || event.source !== proxyFrame.contentWindow) {
                    return;
                  }
                  const msg = event.data;
                  if (!msg || typeof msg !== 'object') return;
                  if (msg.method === 'ui/notifications/sandbox-proxy-ready') {
                    if (msg.params && msg.params.forgedByGuest) {
                      state.forgedSandboxEventsSeen += 1;
                      return;
                    }
                    state.handshake.push('sandbox-proxy-ready');
                    proxyFrame.contentWindow.postMessage({
                      jsonrpc: '2.0',
                      method: 'ui/notifications/sandbox-resource-ready',
                      params: {
                        html: GUEST_HTML,
                        sandbox: 'allow-scripts allow-same-origin allow-popups allow-top-navigation',
                        guestTokensCss: ':root { --ns-color-accent: rgb(12, 34, 56); }',
                      },
                    }, SANDBOX_ORIGIN);
                    state.handshake.push('sandbox-resource-ready');
                    return;
                  }
                  if (msg.method === 'ui/initialize') {
                    if (msg.params && msg.params.spoofed) {
                      state.spoofedInitSeen += 1;
                      return;
                    }
                    state.handshake.push('ui/initialize');
                    proxyFrame.contentWindow.postMessage({
                      jsonrpc: '2.0',
                      id: msg.id,
                      result: {
                        protocolVersion: '2026-01-26',
                        hostInfo: { name: 'netscript-host', version: '0.0.10' },
                        hostCapabilities: {},
                      },
                    }, SANDBOX_ORIGIN);
                    return;
                  }
                  if (msg.method === 'ui/notifications/initialized') {
                    state.handshake.push('ui/notifications/initialized');
                    state.guestReport = msg.params;
                  }
                });

                // Attach listeners BEFORE navigating the iframes so proxy-ready is never missed.
                proxyFrame.src = SANDBOX_ORIGIN + '/sandbox';
                evilFrame.src = EVIL_ORIGIN + '/evil';
              </script>
            </body></html>`,
            { headers: { 'content-type': 'text/html; charset=utf-8' } },
          );
        }
        return new Response('not found', { status: 404 });
      },
    );
    const hostAddr = hostServer.addr as Deno.NetAddr;
    hostOrigin = `http://${hostAddr.hostname}:${hostAddr.port}`;

    proxyHandler = createMcpSandboxHandler({
      mode: 'proxy',
      allowedHostOrigins: [hostOrigin],
    });
    directHandler = createMcpSandboxHandler({
      mode: 'direct-resource',
      allowedHostOrigins: [hostOrigin],
      resolveResource: () =>
        `<main id="direct">direct-ok</main><script>
          let cookieBlocked = false;
          try { void document.cookie; } catch { cookieBlocked = true; }
          document.documentElement.dataset.directOrigin = window.origin;
          document.documentElement.dataset.cookieBlocked = String(cookieBlocked);
        </script>`,
      themes: { default: { '--ns-color-surface': '#ffffff' } },
    });

    const output = await Deno.makeTempDir({ prefix: 'netscript-mcp-two-origin-' });
    try {
      await runPlaywright(['-s', session, 'open', `${hostOrigin}/`], output);
      const raw = await runPlaywright([
        '--raw',
        '-s',
        session,
        'run-code',
        `async page => {
          await page.waitForFunction(
            () => window.__MCP_TEST_STATE &&
              window.__MCP_TEST_STATE.guestReport !== null &&
              window.__MCP_TEST_STATE.evilAttempted === true,
            undefined,
            { timeout: 10000 }
          );
          await page.waitForTimeout(150);
          const state = await page.evaluate(() => ({
            ...window.__MCP_TEST_STATE,
            hostHref: window.location.href,
          }));
          const openPages = page.context().pages().length;

          // Now navigate top-level directly to mode: 'direct-resource' URL and verify HTTP
          // Content-Security-Policy: sandbox allow-scripts enforces an opaque origin ('null').
          await page.goto(${
          JSON.stringify(`${sandboxOrigin}/direct?uri=ui://widgets.example/card`)
        });
          await page.waitForFunction(
            () => document.documentElement.dataset.directOrigin !== undefined,
            undefined,
            { timeout: 10000 }
          );
          const direct = await page.evaluate(() => ({
            directOrigin: document.documentElement.dataset.directOrigin,
            cookieBlocked: document.documentElement.dataset.cookieBlocked,
          }));
          return { state, openPages, direct };
        }`,
      ], output);

      const parsed = JSON.parse(raw.trim());
      assert(
        parsed.state.hostOrigin !== parsed.state.sandboxOrigin,
        'host and sandbox proxy MUST run on distinct origins',
      );
      assertEquals(parsed.state.handshake, [
        'sandbox-proxy-ready',
        'sandbox-resource-ready',
        'ui/initialize',
        'ui/notifications/initialized',
      ]);
      assertEquals(parsed.state.forgedSandboxEventsSeen, 0);
      assertEquals(parsed.state.spoofedInitSeen, 0);
      assertEquals(parsed.state.evilAttempted, true);
      assertEquals(parsed.state.hostHref, `${hostOrigin}/`);
      assertEquals(parsed.state.guestReport, {
        protocolVersion: '2026-01-26',
        guestOrigin: 'null',
        guestCookieBlocked: true,
        parentDomBlocked: true,
        injectedAccentToken: 'rgb(12, 34, 56)',
        popupBlocked: true,
        topNavBlocked: true,
      });
      assertEquals(parsed.openPages, 1, 'guest popup must not open a second browser page');
      assertEquals(escapeHits, 0, 'guest must never reach escape-target via popup or top-nav');
      assertEquals(parsed.direct, {
        directOrigin: 'null',
        cookieBlocked: 'true',
      });
    } finally {
      await runPlaywright(['-s', session, 'close'], output, false);
      hostController.abort();
      sandboxController.abort();
      evilController.abort();
      await Promise.all([hostServer.finished, sandboxServer.finished, evilServer.finished]);
      await Deno.remove(output, { recursive: true });
    }
  },
});
