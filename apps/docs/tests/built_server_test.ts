import { assertEquals, assertRejects } from '@std/assert';
import { requestPage, stopProcess } from '../tasks/built-server.ts';

/** Run a script that prints one line when it is ready. */
async function start(script: string): Promise<Deno.ChildProcess> {
  const process = new Deno.Command(Deno.execPath(), {
    args: ['eval', '--no-config', script],
    stdout: 'piped',
  }).spawn();
  const output = process.stdout.getReader();
  await output.read();
  await output.cancel();
  return process;
}

Deno.test('a process that ignores the signal is killed', async () => {
  const process = await start(
    'Deno.addSignalListener("SIGTERM", () => {}); setInterval(() => {}, 1000); console.log("ready");',
  );
  await stopProcess(process, 200);
  assertEquals((await process.status).signal, 'SIGKILL');
});

Deno.test('a process that has stopped already does not hide the error of the build', async () => {
  const process = await start('console.log("ready"); Deno.exit(3);');
  assertEquals((await process.status).code, 3);
  await stopProcess(process, 200);
});

Deno.test('a page that fails or hangs names its address', async () => {
  const hanging = Promise.withResolvers<Response>();
  const server = Deno.serve({ hostname: '127.0.0.1', port: 0, onListen: () => {} }, (request) => {
    const { pathname } = new URL(request.url);
    if (pathname === '/hangs') return hanging.promise;
    return new Response('page', { status: pathname === '/fails' ? 500 : 200 });
  });
  const origin = `http://127.0.0.1:${server.addr.port}`;
  try {
    assertEquals(await requestPage(`${origin}/works`, 5000), 'page');
    await assertRejects(
      () => requestPage(`${origin}/fails`, 5000),
      Error,
      `${origin}/fails answered with status 500.`,
    );
    await assertRejects(
      () => requestPage(`${origin}/hangs`, 200),
      Error,
      `${origin}/hangs did not answer within 0.2 s.`,
    );
  } finally {
    hanging.resolve(new Response());
    await server.shutdown();
  }
});
