import { assert, assertEquals, assertStringIncludes } from '@std/assert';
import { join } from 'node:path';
import { withBuiltApp } from './nitro-fetch-fixture.ts';

const decoder = new TextDecoder();

/** Verify @ts-self-types positive/negative checks, host session auth, desktop bootstrap & close(). */
export async function verifyAssetGuardLifecycleAndTypes(): Promise<void> {
  await withBuiltApp(async ({ dir, assetUrl }) => {
    // 1. Positive and negative type checks driven by `// @ts-self-types="./fetch.d.mts"`.
    const typedHost = join(dir, 'typed-host.ts');
    await Deno.writeTextFile(
      typedHost,
      `
      import app, { close, fetch as handle } from './.output/server/fetch.mjs';
      export async function boot() {
        const s1 = Deno.serve({ hostname: '127.0.0.1', port: 0 }, app.fetch);
        const s2 = Deno.serve({ hostname: '127.0.0.1', port: 0 }, (req, info) => app.fetch(req, info));
        await s1.shutdown();
        await s2.shutdown();
        await app.close();
        await close();
        const res: Response = await handle(new Request('https://example.org/'));
        await using _owned = app;
        return res;
      }
      `,
    );
    const checkPos = await new Deno.Command(Deno.execPath(), {
      cwd: dir,
      args: ['check', '--no-lock', typedHost],
      stdout: 'piped',
      stderr: 'piped',
    }).output();
    assertEquals(checkPos.code, 0, decoder.decode(checkPos.stderr));

    const negativeCases: readonly [string, string][] = [
      ['bad-arg', "import app from './.output/server/fetch.mjs'; void app.fetch(42);"],
      [
        'bad-return',
        "import app from './.output/server/fetch.mjs'; const r: Promise<string> = app.fetch(new Request('https://example.org/')); void r;",
      ],
      ['bad-close-arg', "import app from './.output/server/fetch.mjs'; void app.close(1);"],
      ['bad-prop', "import app from './.output/server/fetch.mjs'; void app.nonExistent();"],
      [
        'bad-close-return',
        "import app from './.output/server/fetch.mjs'; async function f() { const n: number = await app.close(); return n; } void f;",
      ],
    ];
    for (const [name, source] of negativeCases) {
      const badFile = join(dir, `bad-${name}.ts`);
      await Deno.writeTextFile(badFile, source);
      const checkNeg = await new Deno.Command(Deno.execPath(), {
        cwd: dir,
        args: ['check', '--no-lock', badFile],
        stdout: 'piped',
        stderr: 'piped',
      }).output();
      assert(checkNeg.code !== 0, `Expected negative type check "${name}" to fail deno check`);
    }

    // 2. close() before first use: refuses later fetch() and never starts Nitro.
    const closeBeforeUse = join(dir, 'close-before-use.ts');
    await Deno.writeTextFile(
      closeBeforeUse,
      `
      import app from './.output/server/fetch.mjs';
      await app.close();
      let fetchError = '';
      try {
        await app.fetch(new Request('https://example.org/'));
      } catch (error) {
        fetchError = error instanceof Error ? error.message : String(error);
      }
      await app.close();
      await app[Symbol.asyncDispose]();
      console.log(JSON.stringify({
        fetchError,
        events: (globalThis as Record<string, unknown>).__lifecycleEvents ?? [],
      }));
      `,
    );
    const runEarly = await new Deno.Command(Deno.execPath(), {
      cwd: dir,
      args: ['run', '--no-lock', '--allow-read=' + dir, closeBeforeUse],
      stdout: 'piped',
      stderr: 'piped',
      signal: AbortSignal.timeout(15_000),
    }).output();
    assertEquals(runEarly.code, 0, decoder.decode(runEarly.stderr));
    const earlyOut = decoder.decode(runEarly.stdout).trim();
    assert(!earlyOut.includes('NITRO_PLUGIN_TOP_LEVEL_SIDE_EFFECT'));
    const early = JSON.parse(earlyOut);
    assertStringIncludes(early.fetchError, 'closed');
    assertEquals(early.events, []);

    // 3. Host session validator, desktop bootstrap, and close() draining active direct fetch().
    const harness = join(dir, 'guard-lifecycle.ts');
    await Deno.writeTextFile(
      harness,
      `
      import { timingSafeEqual } from 'node:crypto';
      import app from './.output/server/fetch.mjs';
      const assetUrl = Deno.args[0];

      // Contrast: direct app.fetch serves /assets/* before Fresh route middleware.
      const directAsset = await app.fetch(new Request('https://example.org' + assetUrl));
      const directProtected = await app.fetch(new Request('https://example.org/protected'));

      // Host-supplied waitUntil must not be overwritten.
      const hostTasks: Promise<unknown>[] = [];
      const customReq = new Request('https://example.org/wait-until');
      Object.defineProperty(customReq, 'waitUntil', {
        value(p: Promise<unknown>) { hostTasks.push(p); },
      });
      await (await app.fetch(customReq)).text();
      await Promise.all(hostTasks);

      const eqSecret = (a: string | null, b: string) => {
        if (!a) return false;
        const x = new TextEncoder().encode(a);
        const y = new TextEncoder().encode(b);
        return x.byteLength === y.byteLength && timingSafeEqual(x, y);
      };
      const readCookie = (header: string | null, name: string) => {
        if (!header) return null;
        for (const part of header.split(';')) {
          const eq = part.indexOf('=');
          if (eq !== -1 && part.slice(0, eq).trim() === name) {
            const v = part.slice(eq + 1).trim();
            return v.length > 0 ? v : null;
          }
        }
        return null;
      };
      let bootstrap: string | null = 'boot-once-token';
      const sessions = new Map<string, { expiresAt: number }>([
        ['valid-session-token', { expiresAt: Date.now() + 60_000 }],
        ['expired-session-token', { expiresAt: Date.now() - 1_000 }],
      ]);

      const server = Deno.serve(
        { hostname: '127.0.0.1', port: 0, onListen() {} },
        (req, info) => {
          const url = new URL(req.url);
          if (url.pathname === '/__desktop/session' && req.method === 'GET') {
            if (!bootstrap || !eqSecret(url.searchParams.get('token'), bootstrap)) {
              return new Response('Unauthorized', { status: 401 });
            }
            bootstrap = null;
            return new Response(null, {
              status: 303,
              headers: {
                location: '/',
                'cache-control': 'no-store',
                'set-cookie': '__desktop_session=valid-session-token; Path=/; HttpOnly; SameSite=Strict',
              },
            });
          }
          const token = readCookie(req.headers.get('cookie'), '__desktop_session');
          const session = token ? sessions.get(token) : undefined;
          if (!session || session.expiresAt <= Date.now()) {
            return new Response('Unauthorized', { status: 401 });
          }
          return app.fetch(req, info);
        },
      );
      const origin = 'http://127.0.0.1:' + server.addr.port;
      const probe = async (path: string, cookie?: string) => {
        const res = await fetch(origin + path, {
          redirect: 'manual',
          headers: { connection: 'close', ...(cookie ? { cookie } : {}) },
        });
        const status = res.status;
        const cc = res.headers.get('cache-control');
        const setCookie = res.headers.get('set-cookie');
        await res.body?.cancel();
        return { status, cc, setCookie };
      };
      const denied = {
        missingAsset: (await probe(assetUrl)).status,
        missingPublic: (await probe('/hello.txt')).status,
        emptyCookie: (await probe(assetUrl, '__desktop_session=')).status,
        decoySubstring: (await probe(assetUrl, 'other=__desktop_session=valid-session-token')).status,
        invalidToken: (await probe(assetUrl, '__desktop_session=forged')).status,
        expiredToken: (await probe(assetUrl, '__desktop_session=expired-session-token')).status,
      };
      const bootRes = await probe('/__desktop/session?token=boot-once-token');
      const replayBoot = await probe('/__desktop/session?token=boot-once-token');
      const cookiePair = bootRes.setCookie!.split(';')[0];
      const allowedPage = await probe('/', cookiePair);
      const allowedAsset = await probe(assetUrl, cookiePair);
      const allowedPublic = await probe('/hello.txt', cookiePair);
      await server.shutdown();

      // Active direct fetch during close(): new requests rejected, handler -> waitUntil -> nitro:close.
      (globalThis as Record<string, unknown>).__lifecycleEvents = [];
      const activeFetch = app.fetch(new Request('https://example.org/slow-wait-until'));
      await new Promise((resolve) => setTimeout(resolve, 20));
      const close1 = app.close();
      const close2 = app[Symbol.asyncDispose]();
      let rejectedDuringClose = '';
      try {
        await app.fetch(new Request('https://example.org/api/demo'));
      } catch (error) {
        rejectedDuringClose = error instanceof Error ? error.message : String(error);
      }
      const activeRes = await activeFetch;
      const activeBody = await activeRes.text();
      await Promise.all([close1, close2]);

      console.log(JSON.stringify({
        directAssetStatus: directAsset.status,
        directProtectedStatus: directProtected.status,
        hostTracked: hostTasks.length,
        denied,
        bootStatus: bootRes.status,
        bootSetCookie: bootRes.setCookie,
        replayStatus: replayBoot.status,
        allowedPageStatus: allowedPage.status,
        allowedAssetStatus: allowedAsset.status,
        allowedAssetCc: allowedAsset.cc,
        allowedPublicStatus: allowedPublic.status,
        rejectedDuringClose,
        activeBody,
        events: (globalThis as Record<string, unknown>).__lifecycleEvents,
      }));
      `,
    );

    const run = await new Deno.Command(Deno.execPath(), {
      cwd: dir,
      args: [
        'run',
        '--no-lock',
        '--allow-read',
        '--allow-env',
        '--allow-net=127.0.0.1',
        '--unstable-no-legacy-abort',
        harness,
        assetUrl,
      ],
      stdout: 'piped',
      stderr: 'piped',
      signal: AbortSignal.timeout(15_000),
    }).output();
    assertEquals(run.code, 0, decoder.decode(run.stderr));
    const lines = decoder.decode(run.stdout).trim().split('\n');
    const summary = JSON.parse(lines.at(-1)!);
    assertEquals(summary.directAssetStatus, 200);
    assertEquals(summary.directProtectedStatus, 401);
    assertEquals(summary.hostTracked, 1);
    assertEquals(summary.denied, {
      missingAsset: 401,
      missingPublic: 401,
      emptyCookie: 401,
      decoySubstring: 401,
      invalidToken: 401,
      expiredToken: 401,
    });
    assertEquals(summary.bootStatus, 303);
    assertStringIncludes(summary.bootSetCookie, 'HttpOnly');
    assertStringIncludes(summary.bootSetCookie, 'SameSite=Strict');
    assertEquals(summary.replayStatus, 401);
    assertEquals(summary.allowedPageStatus, 200);
    assertEquals(summary.allowedAssetStatus, 200);
    assertEquals(summary.allowedAssetCc, 'public, max-age=31536000, immutable');
    assertEquals(summary.allowedPublicStatus, 200);
    assertStringIncludes(summary.rejectedDuringClose, 'closed');
    assertEquals(summary.activeBody, 'slow-done');
    assertEquals(summary.events, [
      'handler:start',
      'handler:done',
      'waitUntil:done',
      'nitro:close',
    ]);
  });
}
