import { strictEqual as assertEquals } from 'node:assert';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';

const root = new URL('../', import.meta.url);

async function run(args: string[], cwd: string | URL) {
  const command = new Deno.Command(Deno.execPath(), { cwd, args: ['eval', ...args] });
  const output = await command.output();
  const decoder = new TextDecoder();
  assertEquals(output.code, 0, decoder.decode(output.stderr) + decoder.decode(output.stdout));
  return decoder.decode(output.stdout);
}

/** Compile the published entrypoints and run Chromium against the generated SSR and assets. */
export async function browserFixture(
  files: Record<string, string>,
  scenario: string,
  options: {
    control?: boolean;
    installEntry?: string;
  } = {},
): Promise<void> {
  const dir = await Deno.makeTempDir();
  try {
    for (const [name, contents] of Object.entries(files)) {
      const file = join(dir, name);
      await Deno.mkdir(dirname(file), { recursive: true });
      await Deno.writeTextFile(file, contents);
    }
    if (options.installEntry) {
      // Freeze the disposable consumer's linked packages before the build.
      // Keep Vite-only virtual entries out of this native Deno install.
      const install = await new Deno.Command(Deno.execPath(), {
        cwd: dir,
        args: ['install', '--cached-only', '--lockfile-only', '--entrypoint', options.installEntry],
      }).output();
      assertEquals(install.code, 0, new TextDecoder().decode(install.stderr));
    }
    await run([
      '--frozen',
      `
      import {createBuilder} from 'vite';
      import {fresh} from '@netscript/fresh-runtime/vite';
      let changed = false;
      const control = {name: 'test-only-render-control', enforce:'pre', transform(code, id) {
        if (!id.endsWith('/client/islands.ts') || !code.includes('hydrate(')) return;
        changed=true;
        return 'import {render as controlRender} from "preact";' + code.replace('hydrate(', 'controlRender(');
      }};
      const builder = await createBuilder({root:Deno.args[0], configFile:false,
        plugins:[Deno.args[1] === 'control' && control, fresh()]});
      await builder.buildApp();
      if (Deno.args[1] === 'control' && !changed) throw new Error('Control missed the hydration call');
    `,
      dir,
      options.control ? 'control' : 'actual',
    ], root);
    // Isolate the browser driver from the published package and workspace dependency graph.
    const log = await run([
      '--no-config',
      '--no-lock',
      '--unstable-no-legacy-abort',
      `
        import {chromium} from 'npm:playwright-core@1.63.0';
        import assert from 'node:assert/strict';
        import { serveFixture } from '${import.meta.url}';
        await using server=await serveFixture(Deno.cwd());
        const browser = await chromium.launch({executablePath:Deno.env.get('CHROMIUM')});
        const url = 'http://127.0.0.1:'+server.addr.port;
        const errors=[];
        try {
          const page=await browser.newPage();
          page.setDefaultTimeout(5000);
          page.on('pageerror', error=>errors.push(error.message));
          ${scenario}
          assert.deepEqual(errors,[]);
        }finally{await browser.close()}
      `,
    ], dir);
    if (log.trim()) console.log(log.trim());
  } finally {
    await Deno.remove(dir, { recursive: true });
  }
}

/** The isolated driver owns the fixture listener and opts in to native disconnect signals. */
export async function serveFixture(dir: string): Promise<Deno.HttpServer<Deno.NetAddr>> {
  const out = join(dir, '.output');
  const ssr = (await import(pathToFileURL(join(out, 'server/_ssr/ssr.mjs')).href)).default;
  return Deno.serve({ hostname: '127.0.0.1', port: 0, onListen() {} }, async (req) => {
    const path = new URL(req.url).pathname;
    if (path.startsWith('/assets/')) {
      return new Response(await Deno.readFile(join(out, 'public', path)), {
        headers: {
          'Content-Type': path.endsWith('.css') ? 'text/css' : 'text/javascript',
        },
      });
    }
    if (path === '/favicon.ico') return new Response(null, { status: 204 });
    return ssr.fetch(req);
  });
}
