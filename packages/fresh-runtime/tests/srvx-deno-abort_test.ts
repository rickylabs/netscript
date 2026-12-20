import { assert, assertEquals, assertStringIncludes } from '@std/assert';
import { h } from 'preact';
import { Suspense } from 'preact/compat';
import { serve } from 'srvx/deno';
import { App } from '@netscript/fresh-runtime';

async function exercise() {
  const abort = Promise.withResolvers<void>();
  const blocked = Promise.withResolvers<void>();
  let completed: AbortSignal | undefined;
  const app = new App({ stream: true })
    .route('/slow', {
      default: ({ req }) => {
        req.signal.addEventListener('abort', () => abort.resolve(), { once: true });
        return h(
          Suspense,
          { fallback: 'waiting' },
          h(() => {
            throw blocked.promise;
          }, null),
        );
      },
    })
    .get('/ok', ({ req }) => {
      completed = req.signal;
      return new Response('ready');
    });
  const server = serve({ hostname: '127.0.0.1', port: 0, silent: true, fetch: app.fetch });
  await server.ready();
  const client = new AbortController();
  try {
    const res = await fetch(new URL('/slow', server.url), { signal: client.signal });
    const reader = res.body!.getReader();
    assertStringIncludes(new TextDecoder().decode((await reader.read()).value), 'waiting');
    client.abort();
    await abort.promise;
    const done = await fetch(new URL('/ok', server.url));
    assertEquals(await done.text(), 'ready');
    assertEquals(completed?.aborted, false);
    console.log('srvx abort delivered, normal response completed');
  } finally {
    client.abort();
    await server.close();
  }
}

if (import.meta.main) await exercise();
else {Deno.test('srvx/deno propagates disconnect through a locked Suspense stream without legacy warnings', async () => {
    const child = await new Deno.Command(Deno.execPath(), {
      args: ['run', '--frozen', '--allow-all', '--unstable-no-legacy-abort', import.meta.url],
      signal: AbortSignal.timeout(12000),
    }).output();
    const stderr = new TextDecoder().decode(child.stderr);
    assertEquals(child.code, 0, stderr);
    assert(!/legacy|warning|locked|TypeError|AbortError|request.signal/i.test(stderr), stderr);
    assertStringIncludes(new TextDecoder().decode(child.stdout), 'srvx abort delivered');
  });}
