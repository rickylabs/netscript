import { assert, assertEquals, assertStringIncludes } from '@std/assert';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  captureListeningPort,
  verifyDenoServeCli,
  verifyFetchEntryBasics,
  verifyImportZeroSideEffects,
  withBuiltApp,
} from './nitro-fetch-fixture.ts';
import { verifyAssetGuardLifecycleAndTypes } from './nitro-fetch-guard.ts';

export { verifyFetchEntryBasics };

const packageRoot = new URL('../', import.meta.url);
const decoder = new TextDecoder();

async function verifyParityAndStreamingWithIndex(): Promise<void> {
  await withBuiltApp(async ({ dir, out, assetUrl }) => {
    const otherCwd = await Deno.makeTempDir({ prefix: 'fresh-nitro-cwd-' });
    const hostScript = join(dir, 'deno-serve-host.ts');
    await Deno.writeTextFile(
      hostScript,
      `
      const mod = await import(Deno.args[0]);
      const server = Deno.serve(
        {
          hostname: '127.0.0.1',
          port: 0,
          onListen({ hostname, port }) {
            console.log('FETCH_HOST_READY http://' + hostname + ':' + port);
          },
        },
        mod.default.fetch,
      );
      const onTerm = async () => {
        Deno.removeSignalListener('SIGTERM', onTerm);
        await server.shutdown();
        await mod.default.close();
      };
      Deno.addSignalListener('SIGTERM', onTerm);
      `,
    );

    const indexProc = new Deno.Command(Deno.execPath(), {
      cwd: otherCwd,
      args: [
        'run',
        '--no-lock',
        '--allow-read',
        '--allow-env',
        '--allow-net=127.0.0.1',
        '--unstable-no-legacy-abort',
        join(out, 'server/index.mjs'),
      ],
      env: { NITRO_HOST: '127.0.0.1', NITRO_PORT: '0', CI: '', TEST: '' },
      stdout: 'piped',
      stderr: 'piped',
    }).spawn();

    const fetchProc = new Deno.Command(Deno.execPath(), {
      cwd: otherCwd,
      args: [
        'run',
        '--no-lock',
        '--allow-read',
        '--allow-env',
        '--allow-net=127.0.0.1',
        '--unstable-no-legacy-abort',
        hostScript,
        pathToFileURL(join(out, 'server/fetch.mjs')).href,
      ],
      stdout: 'piped',
      stderr: 'piped',
    }).spawn();

    const indexOut = captureListeningPort(indexProc.stdout, /127\.0\.0\.1:(\d+)/);
    const fetchOut = captureListeningPort(
      fetchProc.stdout,
      /FETCH_HOST_READY http:\/\/127\.0\.0\.1:(\d+)/,
    );
    const drainIndexErr = new Response(indexProc.stderr).text();
    const drainFetchErr = new Response(fetchProc.stderr).text();

    try {
      const [indexPort, fetchPort] = await Promise.all([indexOut.port, fetchOut.port]);
      const indexOrigin = `http://127.0.0.1:${indexPort}`;
      const fetchOrigin = `http://127.0.0.1:${fetchPort}`;

      const compare = async (path: string, init?: RequestInit) => {
        const headers = new Headers(init?.headers);
        headers.set('connection', 'close');
        const reqInit: RequestInit = { ...init, headers };
        const [a, b] = await Promise.all([
          fetch(indexOrigin + path, reqInit),
          fetch(fetchOrigin + path, reqInit),
        ]);
        const [bodyA, bodyB] = await Promise.all([a.text(), b.text()]);
        assertEquals(b.status, a.status, `${path} status mismatch`);
        assertEquals(bodyB, bodyA, `${path} body mismatch`);
        for (
          const h of [
            'content-type',
            'cache-control',
            'etag',
            'allow',
            'x-nitro-mw',
            'x-nitro-hook',
          ]
        ) {
          assertEquals(b.headers.get(h), a.headers.get(h), `${path} header ${h} mismatch`);
        }
        return { res: b, body: bodyB };
      };

      const home = await compare('/');
      assertEquals(home.res.status, 200);
      assertStringIncludes(home.body, '<title>Home</title>');
      assertStringIncludes(home.body, '<main><p>fresh-mw</p>');
      assertStringIncludes(home.body, '<!--fresh-island:0--><button>Value 7</button>');
      assertEquals(home.res.headers.get('x-nitro-mw'), 'active');
      assertEquals(home.res.headers.get('x-nitro-hook'), 'ran');

      const asset = await compare(assetUrl);
      assertEquals(asset.res.status, 200);
      assertEquals(asset.res.headers.get('cache-control'), 'public, max-age=31536000, immutable');
      const etag = asset.res.headers.get('etag');
      assert(etag);
      const notModified = await compare(assetUrl, { headers: { 'if-none-match': etag } });
      assertEquals(notModified.res.status, 304);

      const missingAsset = await compare('/assets/does-not-exist.js');
      assertEquals(missingAsset.res.status, 404);
      assertEquals(missingAsset.res.headers.get('cache-control'), 'no-store');

      const pub = await compare('/hello.txt');
      assertEquals(pub.body, '0123456789abcdefghij');
      const head = await compare('/hello.txt', { method: 'HEAD' });
      assertEquals(head.res.status, 200);
      assertEquals(head.body, '');
      await compare('/hello.txt', { headers: { Range: 'bytes=0-4' } });

      const notices = await compare('/THIRD_PARTY_NOTICES.txt');
      assertEquals(notices.res.status, 200);
      assertEquals(
        notices.body,
        await Deno.readTextFile(new URL('THIRD_PARTY_NOTICES.md', packageRoot)),
      );

      const nitroApi = await compare('/api/demo');
      assertEquals(nitroApi.body, 'custom-server-dir');
      const freshApi = await compare('/api/item');
      assertEquals(JSON.parse(freshApi.body), { ok: true, kind: 'fresh-api' });
      const methodNotAllowed = await compare('/api/item', { method: 'POST' });
      assertEquals(methodNotAllowed.res.status, 405);
      assertEquals(methodNotAllowed.res.headers.get('allow'), 'GET, HEAD');

      const missing = await compare('/missing-page');
      assertEquals(missing.res.status, 404);
      const boom = await compare('/boom');
      assertEquals(boom.res.status, 418);
      assertEquals(boom.body, 'teapot');

      const streamed = await compare('/stream');
      assertStringIncludes(streamed.body, 'pending');
      assertStringIncludes(streamed.body, '<strong>stream complete</strong>');

      const runtimeRes = await fetch(fetchOrigin + '/runtime-info', {
        headers: { connection: 'close' },
      });
      assertEquals(await runtimeRes.json(), { name: 'deno', hostname: '127.0.0.1' });

      const ws = new WebSocket(`ws://127.0.0.1:${fetchPort}/ws`);
      const echoed = await new Promise<string>((resolve, reject) => {
        ws.onopen = () => ws.send('ping');
        ws.onmessage = (event) => {
          ws.close();
          resolve(String(event.data));
        };
        ws.onerror = () => reject(new Error('WebSocket failed'));
      });
      assertEquals(echoed, 'echo:ping');
      await new Promise<void>((resolve) => {
        if (ws.readyState === WebSocket.CLOSED) resolve();
        else ws.addEventListener('close', () => resolve(), { once: true });
      });

      const abort = new AbortController();
      const slow = await fetch(fetchOrigin + '/slow', {
        signal: abort.signal,
        headers: { connection: 'close' },
      });
      const reader = slow.body!.getReader();
      assertStringIncludes(decoder.decode((await reader.read()).value), 'waiting');
      abort.abort();
      await reader.cancel().catch(() => {});
      const okAfterAbort = await fetch(fetchOrigin + '/api/demo', {
        headers: { connection: 'close' },
      });
      assertEquals(await okAfterAbort.text(), 'custom-server-dir');

      fetchProc.kill('SIGTERM');
      const fetchStatus = await fetchProc.status;
      assertEquals(fetchStatus.code, 0, await drainFetchErr);
      const fetchStdOut = await fetchOut.log;
      const fetchStdErr = await drainFetchErr;
      assertStringIncludes(fetchStdOut, 'FRESH_STREAM_ABORTED');
      assert(!/legacy|warning|locked|AbortError/i.test(fetchStdErr), fetchStdErr);
    } finally {
      try {
        indexProc.kill('SIGKILL');
      } catch {
        // already stopped
      }
      try {
        fetchProc.kill('SIGKILL');
      } catch {
        // already stopped
      }
      await Promise.allSettled([
        indexProc.status,
        fetchProc.status,
        indexOut.log,
        drainIndexErr,
        fetchOut.log,
        drainFetchErr,
      ]);
      await Deno.remove(otherCwd, { recursive: true });
    }
  });
}

/** End-to-end tests for the opt-in non-listening Nitro `server/fetch.mjs` entrypoint. */
export const nitroFetchTests: ReadonlyArray<readonly [string, () => Promise<void>]> = [
  [
    'Nitro server/fetch.mjs imports with zero side effects and no --allow-net or --allow-env',
    verifyImportZeroSideEffects,
  ],
  [
    'Nitro server/fetch.mjs matches index.mjs across pages, assets, APIs, hooks, streaming, abort and WebSockets',
    verifyParityAndStreamingWithIndex,
  ],
  [
    'Nitro server/fetch.mjs runs under the documented deno serve command from root and another cwd',
    verifyDenoServeCli,
  ],
  [
    'Nitro server/fetch.mjs guards static assets, drains close() safely and enforces @ts-self-types',
    verifyAssetGuardLifecycleAndTypes,
  ],
];
