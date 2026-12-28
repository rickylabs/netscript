import { assert, assertEquals, assertThrows } from '@std/assert';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { configureFetchEntryBuild, FETCH_ENTRY_ID } from '../src/build/fetch-entry.ts';
import { captureListeningPort, withBuiltApp } from './nitro-fetch-fixture.ts';

const decoder = new TextDecoder();

interface TestPlugin {
  outputOptions?: {
    handler(output: Record<string, unknown>): Record<string, unknown>;
  };
  buildStart?(this: { emitFile(file: unknown): string }): void;
  transform?(code: string, id: string): { code: string; map: null } | null;
  renderChunk?: {
    handler(code: string, chunk: { fileName: string }): { code: string; map: null } | null;
  };
  generateBundle?: {
    handler(outputOptions: unknown, bundle: Record<string, Record<string, unknown>>): void;
  };
}

function attachPlugin(options: Record<string, unknown>): TestPlugin {
  const rolldown: { plugins: unknown[] } = { plugins: [] };
  configureFetchEntryBuild({ options }, { rolldown });
  return rolldown.plugins[0] as TestPlugin;
}

function makeFetchChunk(code: string): Record<string, unknown> {
  return {
    type: 'chunk',
    fileName: 'fetch.mjs',
    name: 'fetch',
    isEntry: true,
    facadeModuleId: FETCH_ENTRY_ID,
    code,
  };
}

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

  // 3. Throwing captureError in waitUntil and non-number __netscript_fetch_init__ counter.
  await withBuiltApp(
    async ({ dir, out }) => {
      const probe = join(dir, 'wait-capture-boom.ts');
      await Deno.writeTextFile(
        probe,
        `
        let unhandled = 0;
        addEventListener('unhandledrejection', () => { unhandled++; });
        import app from ${JSON.stringify(pathToFileURL(join(out, 'server/fetch.mjs')).href)};
        (globalThis as Record<string, unknown>).__netscript_fetch_init__ = 'bad';
        const res = await app.fetch(new Request('https://example.org/wait-boom'));
        const body = await res.text();
        await app.close();
        await new Promise((r) => setTimeout(r, 20));
        console.log(JSON.stringify({
          status: res.status,
          body,
          unhandled,
          captureCalls: (globalThis as Record<string, unknown>).__captureCalls ?? 0,
          flagPresent: '__netscript_fetch_init__' in globalThis,
        }));
        `,
      );
      const run = await new Deno.Command(Deno.execPath(), {
        args: ['run', '--no-lock', '--allow-read', '--allow-env', probe],
        stdout: 'piped',
        stderr: 'piped',
        signal: AbortSignal.timeout(15_000),
      }).output();
      const stderr = decoder.decode(run.stderr);
      assertEquals(run.code, 0, `captureError child failed (${run.code}): ${stderr}`);
      assert(stderr.includes('[nitro] Unhandled waitUntil error:'), stderr);
      assert(
        !/Uncaught|CAPTURE_BOOM/i.test(stderr),
        `Leaked rejection from captureError: ${stderr}`,
      );
      const summary = JSON.parse(decoder.decode(run.stdout).trim().split('\n').at(-1)!);
      assertEquals(summary, {
        status: 200,
        body: 'queued',
        unhandled: 0,
        captureCalls: 1,
        flagPresent: false,
      });
    },
    {
      extraFiles: {
        'server/plugins/01-capture-boom.ts': `
          export default (nitro) => {
            nitro.captureError = () => {
              globalThis.__captureCalls = (globalThis.__captureCalls || 0) + 1;
              throw new Error('CAPTURE_BOOM');
            };
          };
        `,
        'routes/wait-boom.ts': `
          export const handlers = {
            GET(ctx) {
              ctx.waitUntil(Promise.reject(new Error('WAIT_BOOM')));
              return new Response('queued');
            },
          };
        `,
      },
    },
  );

  // 4. Build-time fail-fast on mutated private Nitro places, missing Rolldown, and ./fetch.mjs.
  assertThrows(
    () => configureFetchEntryBuild({ options: {} }, {}),
    Error,
    'requires Rolldown',
  );

  const pathPlugin = attachPlugin({ plugins: ['p.ts'], serveStatic: true });
  assertThrows(
    () => pathPlugin.outputOptions!.handler({ entryFileNames: './fetch.mjs' }),
    Error,
    '"fetch.mjs"',
  );
  const fnOut = pathPlugin.outputOptions!.handler({ entryFileNames: () => './fetch.mjs' });
  const wrappedFn = fnOut.entryFileNames as (info: {
    name: string;
    facadeModuleId: string | null;
  }) => string;
  assertEquals(wrappedFn({ name: 'fetch', facadeModuleId: FETCH_ENTRY_ID }), 'fetch.mjs');
  assertThrows(
    () => wrappedFn({ name: 'user', facadeModuleId: '/user.ts' }),
    Error,
    '"fetch.mjs"',
  );

  const emitCtx = { emitFile: () => 'ref' };
  const normalFetch = 'globalThis.__nitro_main__ = import.meta.url; export {};';

  // 4a. async-plugins.mjs not seen (renamed) and changed marker inside async-plugins.mjs.
  const noAsyncPlugin = attachPlugin({ plugins: ['p.ts'], serveStatic: true });
  noAsyncPlugin.buildStart!.call(emitCtx);
  assertEquals(
    noAsyncPlugin.transform!('ready.then();', '/x/runtime/internal/async-plugins-v2.mjs'),
    null,
  );
  assertThrows(
    () =>
      noAsyncPlugin.transform!('ready.then(() => {});', '/x/runtime/internal/async-plugins.mjs'),
    Error,
    'expected "ready.then();"',
  );
  noAsyncPlugin.renderChunk!.handler('const s = __NETSCRIPT_SERVER_DIR_REL__;', {
    fileName: '_chunks/app.mjs',
  });
  assertThrows(
    () => noAsyncPlugin.generateBundle!.handler({}, { 'fetch.mjs': makeFetchChunk(normalFetch) }),
    Error,
    'did not see runtime/internal/async-plugins.mjs',
  );

  // 4b. Public assets placeholder not seen.
  const noAssetsPlugin = attachPlugin({ plugins: ['p.ts'], serveStatic: true });
  noAssetsPlugin.buildStart!.call(emitCtx);
  noAssetsPlugin.transform!('ready.then();', '/x/runtime/internal/async-plugins.mjs');
  assertEquals(
    noAssetsPlugin.renderChunk!.handler('export const x = 1;', { fileName: '_chunks/app.mjs' }),
    null,
  );
  assertThrows(
    () => noAssetsPlugin.generateBundle!.handler({}, { 'fetch.mjs': makeFetchChunk(normalFetch) }),
    Error,
    'did not see #nitro/virtual/public-assets-node placeholder',
  );

  // 4c. __nitro_main__ still present in fetch.mjs (behind banner or ??=).
  for (
    const mutated of [
      '/* banner */\nglobalThis.__nitro_main__ = import.meta.url; export {};',
      'globalThis.__nitro_main__ ??= import.meta.url; export {};',
    ]
  ) {
    const mainPlugin = attachPlugin({ plugins: ['p.ts'], serveStatic: true });
    mainPlugin.buildStart!.call(emitCtx);
    mainPlugin.transform!('ready.then();', '/x/runtime/internal/async-plugins.mjs');
    mainPlugin.renderChunk!.handler('const s = __NETSCRIPT_SERVER_DIR_REL__;', {
      fileName: '_chunks/app.mjs',
    });
    assertThrows(
      () => mainPlugin.generateBundle!.handler({}, { 'fetch.mjs': makeFetchChunk(mutated) }),
      Error,
      'still references __nitro_main__',
    );
  }

  // 4d. Zero-plugin app builds cleanly without async-plugins.mjs.
  const zeroPlugin = attachPlugin({ plugins: [], serveStatic: true });
  zeroPlugin.buildStart!.call(emitCtx);
  zeroPlugin.renderChunk!.handler('const s = __NETSCRIPT_SERVER_DIR_REL__;', {
    fileName: '_chunks/app.mjs',
  });
  const okBundle = { 'fetch.mjs': makeFetchChunk(normalFetch) };
  zeroPlugin.generateBundle!.handler({}, okBundle);
  assertEquals(okBundle['fetch.mjs'].code, '// @ts-self-types="./fetch.d.mts"\nexport {};');

  // 4e. Without Node static assets Nitro emits no placeholder, and an unset serveStatic means none.
  for (const serveStatic of [undefined, false, 'inline']) {
    const noStaticPlugin = attachPlugin({ plugins: [], serveStatic });
    noStaticPlugin.buildStart!.call(emitCtx);
    noStaticPlugin.generateBundle!.handler({}, { 'fetch.mjs': makeFetchChunk(normalFetch) });
  }

  // 5. Private Nitro internal contract guard — fails loudly with clear remediation if Nitro changes.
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
