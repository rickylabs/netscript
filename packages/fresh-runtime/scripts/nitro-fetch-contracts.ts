import { assert, assertEquals } from '@std/assert';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { captureListeningPort, withBuiltApp } from './nitro-fetch-fixture.ts';

/** Verify node-server polyfill order, Nitro enabled WebSockets, and private Nitro internal names. */
export async function verifyPolyfillOrderWebsocketsAndNitroContracts(): Promise<void> {
  // 1. Node polyfill ordering on node-server index.mjs and Response preservation on fetch.mjs.
  await withBuiltApp(
    async ({ out }) => {
      const beforeResp = globalThis.Response;
      const mod = (await import(pathToFileURL(join(out, 'server/fetch.mjs')).href)).default;
      const res = await mod.fetch(new Request('https://example.org/hello.txt'));
      assertEquals(res.status, 200);
      assertEquals(await res.text(), '0123456789abcdefghij');
      assert(globalThis.Response === beforeResp, 'node-server fetch.mjs mutated Response in Deno');
      await mod.close();

      const child = new Deno.Command('node', {
        args: [join(out, 'server/index.mjs')],
        env: { NITRO_HOST: '127.0.0.1', NITRO_PORT: '0', CI: '', TEST: '' },
        stdout: 'piped',
        stderr: 'piped',
      }).spawn();
      const outCap = captureListeningPort(child.stdout, /127\.0\.0\.1:(\d+)/);
      const drainErr = new Response(child.stderr).text();
      try {
        await outCap.port;
        child.kill('SIGTERM');
        await child.status;
        const log = await outCap.log;
        const match = /RESP_CHECK:(\{[^\n]+\})/.exec(log);
        assert(match, 'Missing RESP_CHECK output from node-server index.mjs:\n' + log);
        assertEquals(JSON.parse(match[1]), {
          same: true,
          topName: 'NodeResponse',
          setupName: 'NodeResponse',
        });
      } finally {
        try {
          child.kill('SIGKILL');
        } catch {
          // already stopped
        }
        await Promise.allSettled([child.status, outCap.log, drainErr]);
      }
    },
    {
      preset: 'node-server',
      extraFiles: {
        'server/plugins/00-response-check.ts': `
          const topResp = globalThis.Response;
          export default () => {
            const setupResp = globalThis.Response;
            console.log('RESP_CHECK:' + JSON.stringify({
              same: topResp === setupResp,
              topName: topResp?.name,
              setupName: setupResp?.name,
            }));
          };
        `,
      },
    },
  );

  // 2. Enabled Nitro WebSocket (`features: { websocket: true }`) via crossws/adapters/deno.
  await withBuiltApp(
    async ({ out }) => {
      const mod = (await import(pathToFileURL(join(out, 'server/fetch.mjs')).href)).default;
      const server = Deno.serve({ hostname: '127.0.0.1', port: 0, onListen() {} }, mod.fetch);
      try {
        const ws = new WebSocket(`ws://127.0.0.1:${server.addr.port}/ws-nitro`);
        const echoed = await new Promise<string>((resolve, reject) => {
          const timer = setTimeout(
            () => reject(new Error('Nitro crossws WebSocket timed out')),
            5000,
          );
          const done = (fn: () => void) => {
            clearTimeout(timer);
            fn();
          };
          ws.onopen = () => ws.send('hello');
          ws.onmessage = (event) => {
            ws.close();
            done(() => resolve(String(event.data)));
          };
          ws.onerror = () => done(() => reject(new Error('Nitro crossws WebSocket failed')));
        });
        assertEquals(echoed, 'nitro-ws:hello');
        await new Promise<void>((resolve) => {
          if (ws.readyState === WebSocket.CLOSED) resolve();
          else ws.addEventListener('close', () => resolve(), { once: true });
        });
      } finally {
        await server.shutdown();
        await mod.close();
      }
    },
    {
      nitro: { features: { websocket: true } },
      extraFiles: {
        'server/routes/ws-nitro.ts': `
          export default (event) => {
            event.req[Symbol.for('crossws.hooks')] = {
              message(peer, message) {
                peer.send('nitro-ws:' + message.text());
              },
            };
            return new Response(null);
          };
        `,
      },
    },
  );

  // 3. Private Nitro internal contract guard — fails loudly with clear remediation if Nitro changes.
  const nitroVitePath = new URL(import.meta.resolve('nitro/vite')).pathname;
  const nitroRoot = dirname(dirname(nitroVitePath));
  const [appSrc, asyncPluginsSrc, commonSrc] = await Promise.all([
    Deno.readTextFile(join(nitroRoot, 'dist/runtime/internal/app.mjs')),
    Deno.readTextFile(join(nitroRoot, 'dist/runtime/internal/async-plugins.mjs')),
    Deno.readTextFile(join(nitroRoot, 'dist/_build/common.mjs')),
  ]);
  const hint = 'Update packages/fresh-runtime/src/build/fetch-entry.ts for the upgraded Nitro.';
  assert(
    appSrc.includes('useNitroApp') && appSrc.includes('resolveWebsocketHooks'),
    `Nitro internal contract changed: expected useNitroApp & resolveWebsocketHooks in dist/runtime/internal/app.mjs. ${hint}`,
  );
  assert(
    asyncPluginsSrc.includes('app.ready = ready;') && asyncPluginsSrc.includes('ready.then();'),
    `Nitro internal contract changed: expected app.ready = ready and ready.then(); in dist/runtime/internal/async-plugins.mjs. ${hint}`,
  );
  for (
    const marker of [
      '"#nitro/virtual/public-assets-node"',
      "'#nitro/virtual/public-assets-data'",
      '"#nitro/virtual/polyfills"',
      '"nitro:server-main"',
      'globalThis.__nitro_main__ = import.meta.url;',
    ]
  ) {
    assert(
      commonSrc.includes(marker),
      `Nitro internal contract changed: missing ${marker} in dist/_build/common.mjs. ${hint}`,
    );
  }
}
