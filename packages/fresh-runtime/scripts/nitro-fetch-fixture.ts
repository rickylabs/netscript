import { assert, assertEquals, assertStringIncludes } from '@std/assert';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { build } from './graph-fixture.ts';

const decoder = new TextDecoder();

/** Drain a child stream to EOF while resolving as soon as the listening port line appears. */
export function captureListeningPort(
  stream: ReadableStream<Uint8Array>,
  pattern: RegExp,
): { port: Promise<number>; log: Promise<string> } {
  const ready = Promise.withResolvers<number>();
  let matched = false;
  const log = (async () => {
    const reader = stream.getReader();
    let buf = '';
    try {
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        if (!matched) {
          const match = pattern.exec(buf);
          if (match) {
            matched = true;
            ready.resolve(Number(match[1]));
          }
        }
      }
      buf += decoder.decode();
      if (!matched) ready.reject(new Error('Process exited before listening:\n' + buf));
      return buf;
    } catch (error) {
      if (!matched) ready.reject(error);
      return buf;
    }
  })();
  return { port: ready.promise, log };
}

async function writeFixture(dir: string): Promise<void> {
  const files: Record<string, string> = {
    'deno.json': JSON.stringify({ imports: {} }),
    'public/hello.txt': '0123456789abcdefghij',
    'server/api/demo.ts': "export default () => 'custom-server-dir';",
    'server/middleware/marker.ts':
      "export default (event) => { event.res.headers.set('x-nitro-mw', 'active'); };",
    'server/plugins/lifecycle.ts': `
      export default (nitro) => {
        console.log('NITRO_PLUGIN_INIT_SIDE_EFFECT');
        nitro.hooks.hook('response', (res) => {
          res.headers.set('x-nitro-hook', 'ran');
        });
        nitro.hooks.hook('close', () => {
          const events = (globalThis.__lifecycleEvents ??= []);
          events.push('nitro:close');
        });
      };
    `,
    'entry.server.tsx': `
      import { App } from '@netscript/fresh-runtime';
      export default new App({
        stream: true,
        app: ({ children }) => <html><head /><body data-shell="entry">{children}</body></html>,
      });
    `,
    'routes/_middleware.ts': `
      export default (ctx) => {
        if (ctx.url.pathname === '/protected' && ctx.req.headers.get('x-session') !== 'valid') {
          return new Response('Route Unauthorized', { status: 401 });
        }
        ctx.state.label = 'fresh-mw';
        return ctx.next();
      };
    `,
    'routes/_layout.tsx': 'export default ({ Component }) => <main><Component /></main>;',
    'routes/(_islands)/Counter.tsx': `
      import { useState } from 'preact/hooks';
      export default function Counter({ initial }: { initial: number }) {
        const [n, setN] = useState(initial);
        return <button onClick={() => setN(n + 1)}>Value {n}</button>;
      }
    `,
    'routes/index.tsx': `
      import Counter from './(_islands)/Counter.tsx';
      import { Head } from '@netscript/fresh-runtime/runtime';
      export default function Home({ state }: { state: { label: string } }) {
        return <><Head><title>Home</title></Head><p>{state.label}</p><Counter initial={7} /></>;
      }
    `,
    'routes/protected.ts': "export const handlers = { GET: () => new Response('secret-page') };",
    'routes/api/item.ts':
      "export const handlers = { GET: () => Response.json({ ok: true, kind: 'fresh-api' }) };",
    'routes/boom.ts': `
      import { HttpError } from '@netscript/fresh-runtime/errors';
      export const handlers = { GET() { throw new HttpError(418, 'teapot'); } };
    `,
    'routes/stream.tsx': `
      import { Suspense } from 'preact/compat';
      export default function Stream() {
        let ready = false;
        const pending = Promise.resolve().then(() => { ready = true; });
        function Later() {
          if (!ready) throw pending;
          return <strong>stream complete</strong>;
        }
        return <Suspense fallback="pending"><Later /></Suspense>;
      }
    `,
    'routes/slow.tsx': `
      import { Suspense } from 'preact/compat';
      const blocked = new Promise(() => {});
      function Stuck() {
        throw blocked;
      }
      export default function Slow({ req }: { req: Request }) {
        req.signal.addEventListener('abort', () => {
          console.log('FRESH_STREAM_ABORTED');
        }, { once: true });
        return <Suspense fallback="waiting"><Stuck /></Suspense>;
      }
    `,
    'routes/ws.ts': `
      export const handlers = {
        GET(ctx) {
          const { socket, response } = Deno.upgradeWebSocket(ctx.req);
          socket.onmessage = (event) => socket.send('echo:' + event.data);
          return response;
        },
      };
    `,
    'routes/runtime-info.ts': `
      export const handlers = {
        GET(ctx) {
          const rt = ctx.runtime as
            | { name?: string; deno?: { info?: { remoteAddr?: { hostname?: string } } } }
            | undefined;
          return Response.json({
            name: rt?.name ?? null,
            hostname: rt?.deno?.info?.remoteAddr?.hostname ?? null,
          });
        },
      };
    `,
    'routes/wait-until.ts': `
      export const handlers = {
        GET(ctx) {
          const events = (globalThis.__lifecycleEvents ??= []);
          ctx.waitUntil(new Promise<void>((resolve) => {
            setTimeout(() => {
              events.push('waitUntil:done');
              resolve();
            }, 40);
          }));
          return new Response('scheduled');
        },
      };
    `,
    'extra/ping.ts': "export const handlers = { GET: () => new Response('extra-ok') };",
  };
  for (const [rel, content] of Object.entries(files)) {
    const file = join(dir, rel);
    await Deno.mkdir(dirname(file), { recursive: true });
    await Deno.writeTextFile(file, content);
  }
}

/** Build a real `deno-server` fixture app and pass its output paths to a test callback. */
export async function withBuiltApp(
  run: (ctx: { dir: string; out: string; assetUrl: string }) => Promise<void>,
): Promise<void> {
  const dir = await Deno.makeTempDir({ prefix: 'fresh-nitro-fetch-' });
  try {
    await writeFixture(dir);
    const result = await build(dir, 'deno-server');
    assert(result.success, result.log);
    const out = join(dir, '.output');
    const manifest: Record<string, { name?: string; file: string }> = JSON.parse(
      await Deno.readTextFile(join(out, 'public/.vite/manifest.json')),
    );
    const boot = Object.values(manifest).find((entry) => entry.name === 'fresh.boot');
    assert(boot, 'Missing fresh.boot in client manifest');
    await run({ dir, out, assetUrl: '/' + boot.file });
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
}

/** Verify verbatim notices on disk and through server/fetch.mjs (plus optional Nitro API). */
export async function verifyFetchEntryBasics(
  out: string,
  notices: Uint8Array,
  checkDemo = false,
): Promise<void> {
  for (const path of ['THIRD_PARTY_NOTICES.md', 'public/THIRD_PARTY_NOTICES.txt']) {
    assertEquals(await Deno.readFile(join(out, path)), notices);
  }
  assertStringIncludes(
    await Deno.readTextFile(join(out, 'server/fetch.d.mts')),
    'export declare function fetch',
  );
  const fetchEntry = (await import(pathToFileURL(join(out, 'server/fetch.mjs')).href)).default;
  const noticeRes = await fetchEntry.fetch(
    new Request('https://example.org/THIRD_PARTY_NOTICES.txt'),
  );
  assertEquals(noticeRes.status, 200);
  assertEquals(new Uint8Array(await noticeRes.arrayBuffer()), notices);
  if (checkDemo) {
    const demoRes = await fetchEntry.fetch(new Request('https://example.org/api/demo'));
    assertEquals(await demoRes.text(), 'custom-server-dir');
  }
  await fetchEntry.close();
}

/** Verify importing server/fetch.mjs triggers zero side effects and requires no --allow-net. */
export async function verifyImportZeroSideEffects(): Promise<void> {
  await withBuiltApp(async ({ dir, out }) => {
    const fetchPath = join(out, 'server/fetch.mjs');
    const fetchCode = await Deno.readTextFile(fetchPath);
    assertStringIncludes(fetchCode, 'import.meta.url');
    assert(!fetchCode.includes(dir), 'fetch.mjs must not embed filesystem string paths');

    const probe = join(dir, 'import-probe.ts');
    await Deno.writeTextFile(
      probe,
      `
      import process from 'node:process';
      const signals = ['SIGINT', 'SIGTERM', 'unhandledRejection', 'uncaughtException'] as const;
      const before = Object.fromEntries(signals.map((s) => [s, process.listenerCount(s)]));
      const mod = await import(Deno.args[0]);
      const after = Object.fromEntries(signals.map((s) => [s, process.listenerCount(s)]));
      await mod.default.close();
      await mod.default[Symbol.asyncDispose]();
      console.log(JSON.stringify({
        before,
        after,
        hasFetch: typeof mod.default?.fetch === 'function',
        hasClose: typeof mod.default?.close === 'function',
        hasDispose: typeof mod.default?.[Symbol.asyncDispose] === 'function',
        sameFetch: mod.fetch === mod.default?.fetch,
        sameClose: mod.close === mod.default?.close,
      }));
      `,
    );

    const allowed = await new Deno.Command(Deno.execPath(), {
      args: [
        'run',
        '--no-lock',
        '--allow-read=' + dir,
        '--allow-env=NO_COLOR,TERM',
        probe,
        pathToFileURL(fetchPath).href,
      ],
      stdout: 'piped',
      stderr: 'piped',
      signal: AbortSignal.timeout(15_000),
    }).output();
    const stderr = decoder.decode(allowed.stderr);
    const stdout = decoder.decode(allowed.stdout).trim();
    assertEquals(allowed.code, 0, stderr);
    assertEquals(stderr, '', 'Importing fetch.mjs must not write to stderr');
    assert(!stdout.includes('NITRO_PLUGIN_INIT_SIDE_EFFECT'), 'Importing must not run plugins');
    const parsed = JSON.parse(stdout);
    assertEquals(parsed.after, parsed.before, 'Importing fetch.mjs must not register handlers');
    assertEquals(parsed.hasFetch, true);
    assertEquals(parsed.hasClose, true);
    assertEquals(parsed.hasDispose, true);
    assertEquals(parsed.sameFetch, true);
    assertEquals(parsed.sameClose, true);

    const indexRun = await new Deno.Command(Deno.execPath(), {
      args: [
        'run',
        '--no-lock',
        '--allow-read=' + dir,
        '--allow-env',
        probe,
        pathToFileURL(join(out, 'server/index.mjs')).href,
      ],
      env: { NITRO_HOST: '127.0.0.1', NITRO_PORT: '0' },
      stdout: 'piped',
      stderr: 'piped',
      signal: AbortSignal.timeout(15_000),
    }).output();
    assert(indexRun.code !== 0, 'Expected index.mjs import without --allow-net to fail');
    assertStringIncludes(decoder.decode(indexRun.stderr), 'Requires net access');
  });
}

/** Verify `deno serve` runs server/fetch.mjs from a different working directory. */
export async function verifyDenoServeCli(): Promise<void> {
  await withBuiltApp(async ({ out, assetUrl }) => {
    const otherCwd = await Deno.makeTempDir({ prefix: 'fresh-nitro-serve-' });
    const child = new Deno.Command(Deno.execPath(), {
      cwd: otherCwd,
      args: [
        'serve',
        '--no-lock',
        '--allow-read',
        '--allow-env',
        '--allow-net=127.0.0.1',
        '--unstable-no-legacy-abort',
        '--host',
        '127.0.0.1',
        '--port',
        '0',
        join(out, 'server/fetch.mjs'),
      ],
      stdout: 'piped',
      stderr: 'piped',
    }).spawn();
    const err = captureListeningPort(child.stderr, /http:\/\/127\.0\.0\.1:(\d+)/);
    const drainOut = new Response(child.stdout).text();
    try {
      const port = await err.port;
      const origin = `http://127.0.0.1:${port}`;
      const get = (path: string) => fetch(origin + path, { headers: { connection: 'close' } });
      const [page, asset, pub, api] = await Promise.all([
        get('/'),
        get(assetUrl),
        get('/hello.txt'),
        get('/api/demo'),
      ]);
      assertEquals(page.status, 200);
      assertStringIncludes(await page.text(), '<title>Home</title>');
      assertEquals(asset.status, 200);
      assertEquals(asset.headers.get('cache-control'), 'public, max-age=31536000, immutable');
      await asset.body?.cancel();
      assertEquals(pub.status, 200);
      assertEquals(await pub.text(), '0123456789abcdefghij');
      assertEquals(api.status, 200);
      assertEquals(await api.text(), 'custom-server-dir');
      child.kill('SIGTERM');
      const status = await child.status;
      assertEquals(status.code, 0, await err.log);
    } finally {
      try {
        child.kill('SIGKILL');
      } catch {
        // already stopped
      }
      await Promise.allSettled([child.status, drainOut, err.log]);
      await Deno.remove(otherCwd, { recursive: true });
    }
  });
}
