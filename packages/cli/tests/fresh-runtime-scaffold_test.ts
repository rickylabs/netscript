import { assert, assertEquals } from '@std/assert';
import { fromFileUrl, join, resolve, toFileUrl } from '@std/path';
import { showcaseHeadModule } from '../src/kernel/adapters/showcase/showcase-files.ts';
import { renderTemplateAssetSync } from '../src/kernel/adapters/templates/template-asset.ts';
import { TEMPLATE_KEYS } from '../src/kernel/assets/manifest.ts';
import { SCAFFOLD_APP_IMPORTS } from '../src/kernel/constants/scaffold/scaffold-app-catalog.ts';
import { createFixture } from './showcase-ai/fixture.ts';
import { generateAppDenoJson } from '../src/kernel/adapters/templates/app/generate-app-deno-json.ts';
import { netscriptJsrSpecifier } from '../src/kernel/constants/jsr-specifiers.ts';
import { generateDenoJson } from '../src/kernel/templates/workspace/deno-json.ts';
import { LocalImportResolver } from '../src/maintainer/adapters/local-import-resolver.ts';
import { JsrImportResolver } from '../src/public/adapters/jsr-import-resolver.ts';

const repository = fromFileUrl(new URL('../../../', import.meta.url));
const runtime = '@netscript/fresh-runtime';

Deno.test('local and staged JSR apps resolve one runtime through the Fresh server export', async () => {
  const manifest = JSON.parse(
    await Deno.readTextFile(join(repository, 'packages/fresh-runtime/deno.json')),
  );
  const fixture = await Deno.makeTempDir({ prefix: 'fresh-runtime-app-' });
  try {
    const probe = join(fixture, 'probe.ts');
    await Deno.writeTextFile(
      probe,
      `
import { createDefine, Head } from '@netscript/fresh-runtime';
import { Head as component } from '@netscript/fresh-runtime/runtime';
import { fresh } from '@netscript/fresh-runtime/vite';
import { createDefine as viaServer } from '@netscript/fresh/server';
if (createDefine !== viaServer || Head !== component || typeof fresh !== 'function') {
  throw new Error('Different runtime identities');
}
console.log(JSON.stringify([
  import.meta.resolve('@netscript/fresh-runtime'),
  import.meta.resolve('@netscript/fresh-runtime/runtime'),
  import.meta.resolve('@netscript/fresh-runtime/vite'),
  import.meta.resolve('@netscript/fresh/server'),
]));
`,
    );
    for (const importMode of ['local', 'jsr'] as const) {
      const root = JSON.parse(generateDenoJson({
        name: 'test',
        appName: 'portal',
        workspaceMembers: ['apps/portal'],
        importMode,
        packagesAsWorkspaceMembers: importMode === 'local',
      }));
      if (importMode === 'jsr') {
        assert(root.minimumDependencyAge.exclude.includes('jsr:' + runtime));
      } else assert(root.workspace.includes('./packages/fresh-runtime'));
      const options = { projectName: 'test', appName: 'portal', importMode };
      const app = JSON.parse(
        generateAppDenoJson({ ...options, jsrResolver: new JsrImportResolver() }),
      );
      const fallback = JSON.parse(generateAppDenoJson(options));
      const expected: string[] = [];
      for (const suffix of ['', '/runtime', '/vite']) {
        const target = manifest.exports['.' + suffix];
        const local = '../../packages/fresh-runtime/' + target.slice(2);
        const key = runtime + suffix;
        assertEquals(new LocalImportResolver().resolveImport(key), local);
        assertEquals(
          app.imports[key],
          importMode === 'jsr' ? netscriptJsrSpecifier('fresh-runtime', suffix) : local,
        );
        assertEquals(fallback.imports[key], app.imports[key]);
        expected.push(toFileUrl(resolve(repository, 'packages/fresh-runtime', target)).href);
      }
      expected.push(toFileUrl(join(repository, 'packages/fresh/src/runtime/server/mod.ts')).href);
      // Stage exact JSR references against the matching workspace members offline.
      // Preserve app-relative local paths when relocating the map to a temp directory.
      const imports = Object.fromEntries(
        Object.entries<string>(app.imports)
          .filter(([key]) =>
            key === '@netscript/fresh' || key === '@netscript/fresh/server' || key === runtime ||
            key.startsWith(runtime + '/')
          )
          .map((
            [key, value],
          ) => [
            key,
            value.startsWith('.')
              ? toFileUrl(resolve(repository, 'apps/portal', value)).href
              : value,
          ]),
      );
      const map = join(fixture, 'imports.json');
      await Deno.writeTextFile(map, JSON.stringify({ imports }));
      const output = await new Deno.Command(Deno.execPath(), {
        args: [
          'run',
          '--frozen',
          '--cached-only',
          '-A',
          '--config',
          join(repository, 'deno.json'),
          '--import-map',
          map,
          probe,
        ],
        cwd: repository,
      }).output();
      assertEquals(output.code, 0, new TextDecoder().decode(output.stderr));
      assertEquals(JSON.parse(new TextDecoder().decode(output.stdout)), expected, importMode);
    }
  } finally {
    await Deno.remove(fixture, { recursive: true });
  }
});

Deno.test('the generated assistant replaces the shell title via the active Head collector', async () => {
  const fixture = await createFixture();
  try {
    const legacy = Object.hasOwn(SCAFFOLD_APP_IMPORTS, 'fresh');
    const page = await Deno.readTextFile(join(fixture.root, 'apps/portal/routes/ai.tsx'));
    const embedded = renderTemplateAssetSync(TEMPLATE_KEYS.showcaseChatPage, {
      projectName: 'northwind',
      appName: 'portal',
      showcaseHead: showcaseHeadModule(),
    });
    assertEquals(page, embedded);
    const next = renderTemplateAssetSync(TEMPLATE_KEYS.showcaseChatPage, {
      projectName: 'northwind',
      appName: 'portal',
      showcaseHead: showcaseHeadModule({}),
    });
    assert(next.includes("import { Head } from '@netscript/fresh-runtime/runtime'"));
    await fixture.write('apps/portal/routes/next.tsx', next);
    await fixture.write(
      'title.ts',
      `
import { App } from '@netscript/fresh-runtime';
import { h } from 'preact';
import { NorthwindAssistant } from './apps/portal/routes/next.tsx';
function shell({ Component }) {
  return h('html', null, h('head', null, h('title', null, 'Shell')), h('body', null, h(Component, null)));
}
async function render(app) {
  const response = await app.handler()(new Request('http://localhost/ai'));
  const html = await response.text();
  if (response.status !== 200 || !html.includes('Connect your AI provider')) throw new Error(html);
  const titles = [...html.matchAll(/<title>(.*?)<\\/title>/g)].map(match => match[1]);
  if (titles.length !== 1 || titles[0] !== 'northwind — Northwind assistant') throw new Error(html);
}
const data = { state: 'connect-provider' };
await render(new App({ app: shell }).route('/ai', { page: () => h(NorthwindAssistant, { data }) }));
${
        legacy
          ? `
import { App as FreshApp } from 'fresh';
import { NorthwindAssistant as Current } from './apps/portal/routes/ai.tsx';
const app = new FreshApp();
app.appWrapper(shell);
app.get('/ai', ctx => ctx.render(h(Current, { data })));
await render(app);
`
          : ''
      }
`,
    );
    const output = await new Deno.Command(Deno.execPath(), {
      cwd: fixture.root,
      args: ['run', '--no-lock', '-A', 'title.ts'],
    }).output();
    assertEquals(output.code, 0, new TextDecoder().decode(output.stderr));
  } finally {
    await fixture.close();
  }
});
