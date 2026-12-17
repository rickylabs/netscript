import { assert, assertEquals, assertStringIncludes } from '@std/assert';
import { fromFileUrl, join } from '@std/path';
import { walk } from '@std/fs/walk';
import { cp } from 'node:fs/promises';
import { DenoFileSystem } from '../src/kernel/adapters/runtime/file-system/deno-file-system.ts';
import { SCAFFOLD_WORKSPACE_PACKAGES } from '../src/kernel/constants/scaffold/scaffold-workspace-packages.ts';
import { createUiMigrateCommand } from '../src/public/features/ui/migrate/migrate-ui-command.ts';

const repoRoot = fromFileUrl(new URL('../../../', import.meta.url));
const fixtureDir = fromFileUrl(new URL('./fixtures/fresh2-app/', import.meta.url));

async function stageFixture(appDir: string, localBase: string): Promise<Map<string, string>> {
  const originals = new Map<string, string>();
  const normalizedRoot = localBase.replace(/\/+$/, '').replaceAll('\\', '/');
  for await (const entry of walk(fixtureDir, { includeDirs: false })) {
    const rel = entry.path
      .slice(fixtureDir.length)
      .replaceAll('\\', '/')
      .replace(/\.fixture$/, '');
    const dest = join(appDir, rel);
    await Deno.mkdir(join(dest, '..'), { recursive: true });
    const content = (await Deno.readTextFile(entry.path)).replaceAll(
      '__NETSCRIPT_ROOT__',
      normalizedRoot,
    );
    await Deno.writeTextFile(dest, content);
    originals.set(rel, content);
  }
  return originals;
}

function reservePort(): number {
  const listener = Deno.listen({ hostname: '127.0.0.1', port: 0 });
  const { port } = listener.addr as Deno.NetAddr;
  listener.close();
  return port;
}

async function waitForHttp(url: string, child: Deno.ChildProcess): Promise<Response> {
  for (let attempt = 0; attempt < 120; attempt++) {
    const exited = await Promise.race([
      child.status,
      new Promise<undefined>((resolve) => setTimeout(resolve, 100)),
    ]);
    if (exited) throw new Error(`Migrated server exited early with code ${exited.code}`);
    try {
      return await fetch(url);
    } catch {
      // Server still booting.
    }
  }
  throw new Error(`Timed out waiting for migrated server at ${url}`);
}

async function runCmd(
  args: string[],
  cwd: string,
  env?: Record<string, string>,
): Promise<{ ok: boolean; code: number; stdout: string; stderr: string }> {
  const out = await new Deno.Command(Deno.execPath(), {
    args,
    cwd,
    env,
    stdout: 'piped',
    stderr: 'piped',
  }).output();
  const dec = new TextDecoder();
  return {
    ok: out.success,
    code: out.code,
    stdout: dec.decode(out.stdout),
    stderr: dec.decode(out.stderr),
  };
}

async function verifyBrowserHydrationIfAvailable(origin: string, cwd: string): Promise<boolean> {
  let probe: Deno.CommandOutput;
  try {
    probe = await new Deno.Command('playwright-cli', {
      args: ['--version'],
      cwd,
      stdout: 'piped',
      stderr: 'piped',
    }).output();
  } catch (error) {
    if (error instanceof Deno.errors.NotFound) return false;
    throw error;
  }
  if (!probe.success) return false;

  const session = 's6b-' + crypto.randomUUID().slice(0, 8);
  const runPw = async (args: string[], check = true) => {
    const res = await new Deno.Command('playwright-cli', {
      args,
      cwd,
      stdout: 'piped',
      stderr: 'piped',
    }).output();
    const out = new TextDecoder().decode(res.stdout);
    const err = new TextDecoder().decode(res.stderr);
    if (check && (!res.success || out.startsWith('### Error'))) {
      throw new Error(`playwright-cli ${args.join(' ')} failed:\n${out}\n${err}`);
    }
    return out;
  };

  try {
    await runPw(['-s', session, 'open', 'about:blank']);
    const raw = await runPw([
      '--raw',
      '-s',
      session,
      'run-code',
      `async page => {
        const errors = [];
        page.on('pageerror', e => errors.push(e.message));
        page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
        await page.route('**/favicon.ico', r => r.fulfill({ status: 204 }));
        await page.goto(${JSON.stringify(origin)});
        const btn = page.locator('#counter-btn');
        const before = await btn.textContent();
        await btn.click();
        await page.waitForFunction(() => document.querySelector('#counter-btn')?.textContent === 'Count: 6', null, { timeout: 5000 });
        await btn.click();
        await page.waitForFunction(() => document.querySelector('#counter-btn')?.textContent === 'Count: 7', null, { timeout: 5000 });
        return {
          before,
          after: await btn.textContent(),
          errors,
        };
      }`,
    ]);
    assertEquals(JSON.parse(raw), {
      before: 'Count: 5',
      after: 'Count: 7',
      errors: [],
    });
    return true;
  } finally {
    await runPw(['-s', session, 'close'], false);
  }
}

Deno.test('RFC 0017 S6b: Fresh 2 customized app migrates idempotently and boots standalone .output/', async () => {
  const workspace = await Deno.makeTempDir({ prefix: 'netscript-s6b-migrate-' });
  const app = join(workspace, 'apps', 'web');
  const fs = new DenoFileSystem();
  try {
    const rootManifest = JSON.parse(await Deno.readTextFile(join(repoRoot, 'deno.json')));
    for (const pkg of SCAFFOLD_WORKSPACE_PACKAGES) {
      await cp(join(repoRoot, 'packages', pkg), join(workspace, 'packages', pkg), {
        recursive: true,
        filter: (src) =>
          !/[\\/](?:node_modules|\.fresh|\.nitro|\.output|tests)(?:[\\/]|$)/.test(src),
      });
    }
    const localMembers = SCAFFOLD_WORKSPACE_PACKAGES.map((pkg) => `./packages/${pkg}`);
    await Deno.writeTextFile(
      join(workspace, 'deno.json'),
      JSON.stringify(
        {
          workspace: ['./apps/web', ...localMembers],
          nodeModulesDir: 'auto',
          catalog: rootManifest.catalog,
          imports: rootManifest.imports,
          exclude: ['**/_fresh/*'],
        },
        null,
        2,
      ) + '\n',
    );
    const originals = await stageFixture(app, '../..');

    // Negative control: unmigrated Fresh 2 app fails type-checking under Fresh 3 / Preact 11.
    const preCheck = await runCmd(
      ['check', '--no-lock', '--cached-only', 'routes/index.tsx'],
      app,
    );
    assert(!preCheck.ok, 'Expected unmigrated Fresh 2 fixture to fail check before codemod');

    const runMigrate = async (args: string[]) => {
      const lines: string[] = [];
      const command = createUiMigrateCommand({
        fs,
        resolveUiAppRoot: () => Promise.resolve(workspace),
        print: (line) => lines.push(line),
      });
      await command.parse(args);
      return lines;
    };

    // 1. Dry-run leaves every file byte-identical.
    const preactDry = await runMigrate([
      'preact11',
      '--project-root',
      workspace,
      '--app',
      'web',
      '--dry-run',
    ]);
    const freshDry = await runMigrate([
      'fresh3',
      '--project-root',
      workspace,
      '--app',
      'web',
      '--dry-run',
    ]);
    assert(
      preactDry.some((line) => line.startsWith('would migrate\tcomponents/ui/sidebar-shell.tsx')),
    );
    assert(freshDry.some((line) => line.startsWith('would migrate\tvite.config.ts')));
    for (const [rel, expected] of originals) {
      assertEquals(await Deno.readTextFile(join(app, rel)), expected, `dry-run modified ${rel}`);
    }

    // 2. Apply preact11 and fresh3 codemods.
    const preactApply = await runMigrate(['preact11', '--project-root', workspace, '--app', 'web']);
    const freshApply = await runMigrate(['fresh3', '--project-root', workspace, '--app', 'web']);
    assert(preactApply.some((line) => line.startsWith('migrated\tislands/Counter.tsx')));
    assert(freshApply.some((line) => line.startsWith('migrated\troutes/index.tsx')));
    assert(freshApply.some((line) => line.startsWith('migrated\tutils.ts')));

    // 3. Second apply is strictly idempotent (0 diffs).
    const preactRepeat = await runMigrate([
      'preact11',
      '--project-root',
      workspace,
      '--app',
      'web',
    ]);
    const freshRepeat = await runMigrate(['fresh3', '--project-root', workspace, '--app', 'web']);
    assertEquals(preactRepeat.at(-1), 'Migrated 0 files.');
    assertEquals(freshRepeat.at(-1), 'Migrated 0 files.');

    // Verify key migrated artifacts directly.
    const migratedRoute = await Deno.readTextFile(join(app, 'routes/index.tsx'));
    assertStringIncludes(migratedRoute, "from '@netscript/fresh-runtime/errors'");
    assertStringIncludes(migratedRoute, 'export const handlers =');
    assertStringIncludes(migratedRoute, "typeof document !== 'undefined'");
    assert(!migratedRoute.includes("'fresh'"));
    const migratedMiddleware = await Deno.readTextFile(join(app, 'routes/_middleware.ts'));
    assertStringIncludes(migratedMiddleware, 'export const handler:');
    assertStringIncludes(migratedMiddleware, "from '@netscript/fresh-runtime/types'");
    const migratedSidebar = await Deno.readTextFile(join(app, 'components/ui/sidebar-shell.tsx'));
    assertStringIncludes(migratedSidebar, "<div key={item.id} role='listitem'>");
    assert(!migratedSidebar.includes('JSX.HTMLAttributes'));

    // 4. Install dependencies and verify deno check + Vite/Nitro production build.
    const install = await runCmd(['install'], workspace, { DENO_FROZEN: '0' });
    assert(install.ok, `deno install failed:\n${install.stderr}\n${install.stdout}`);

    const check = await runCmd(
      [
        'check',
        '--unstable-kv',
        '--frozen',
        'utils.ts',
        'vite.config.ts',
        'components/ui/sidebar-shell.tsx',
        'islands/Counter.tsx',
        'routes/_app.tsx',
        'routes/_middleware.ts',
        'routes/_layout.tsx',
        'routes/index.tsx',
      ],
      app,
    );
    assert(check.ok, `deno check failed:\n${check.stderr}\n${check.stdout}`);

    const build = await runCmd(['task', 'build'], app);
    assert(build.ok, `vite build failed:\n${build.stderr}\n${build.stdout}`);
    const entry = join(app, '.output/server/index.mjs');
    assert(await fs.exists(entry), 'Missing standalone .output/server/index.mjs');

    // 5. Boot standalone .output/ server and verify HTTP SSR, middleware, HttpError 404, and hydration.
    const port = reservePort();
    const origin = `http://127.0.0.1:${port}`;
    const server = new Deno.Command(Deno.execPath(), {
      args: ['run', '-A', '--unstable-no-legacy-abort', '.output/server/index.mjs'],
      cwd: app,
      env: { PORT: String(port), HOST: '127.0.0.1' },
      stdout: 'piped',
      stderr: 'piped',
    }).spawn();
    try {
      const home = await waitForHttp(origin + '/', server);
      const html = await home.text();
      assertEquals(home.status, 200, html.slice(0, 512));
      assertEquals(home.headers.get('x-custom-middleware'), 'fresh2-migrated');
      assertStringIncludes(html, 'data-custom-app="fresh2-fixture"');
      assertStringIncludes(html, 'data-custom-layout="true"');
      assertStringIncludes(html, 'fresh2-middleware-ok');
      assertStringIncludes(html, 'Count: 5');
      assertStringIncludes(html, 'fresh-island:');

      const missing = await fetch(origin + '/?missing=1');
      const missingBody = await missing.text();
      assertEquals(missing.status, 404, missingBody);

      await verifyBrowserHydrationIfAvailable(origin + '/', workspace);
    } finally {
      try {
        server.kill('SIGTERM');
      } catch {
        // Already exited.
      }
      await server.output();
    }
  } finally {
    await Deno.remove(workspace, { recursive: true });
  }
});
