import { assert, assertEquals } from '@std/assert';
import { fromFileUrl, join, resolve, toFileUrl } from '@std/path';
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
